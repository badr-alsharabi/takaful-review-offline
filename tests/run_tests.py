# -*- coding: utf-8 -*-
"""اختبارات فعلية لأداة المراجعة في Chromium حقيقي بحجم هاتف صغير.
التشغيل:  python3 tests/run_tests.py   (يتطلب playwright + Chromium)
"""
import hashlib, io, json, os, subprocess, sys, time, zipfile, traceback
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public")
PORT = 8765
URL = "http://localhost:%d/index.html" % PORT
FIX = os.environ.get("TK_FIX", "/tmp/tk")
OUT = os.environ.get("TK_OUT", "/tmp/tk/out")
os.makedirs(OUT, exist_ok=True)
SHOT1, SHOT2, WAV = FIX + "/shot1.png", FIX + "/shot2.png", FIX + "/voice.wav"
results = []
external_requests = []


def rec(name, ok, detail=""):
    results.append({"test": name, "result": "PASS" if ok else "FAIL", "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + (" — " + detail if detail else ""), flush=True)


def sha(b):
    return hashlib.sha256(b).hexdigest()


READ_DB = """async()=>{return await new Promise((res,rej)=>{const r=indexedDB.open('takaful-review-v1');
r.onerror=()=>rej(r.error);r.onsuccess=async()=>{const db=r.result;const out={};
 for(const s of ['answers','atts','meta','backups','clarifications']){out[s]=await new Promise(rs=>{const q=db.transaction(s).objectStore(s).getAll();q.onsuccess=()=>rs(q.result)})}
const mapped=[];for(const a of out.atts){const ab=await a.blob.arrayBuffer();const h=await crypto.subtle.digest('SHA-256',ab);
mapped.push({id:a.id,itemId:a.itemId,kind:a.kind,mime:a.mime,name:a.name,size:a.blob.size,pins:a.pins,strokes:a.strokes,caption:a.caption,compareWith:a.compareWith,sha:[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('')})}
out.atts=mapped;out.backups=out.backups.map(b=>({id:b.id,size:b.size}));db.close();res(out)}})}"""


def read_db(page):
    return page.evaluate(READ_DB)


def eventually(fn, timeout=8.0, step=0.2):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
            if last:
                return last
        except Exception as e:  # noqa
            last = None
        time.sleep(step)
    return last


def new_ctx(b, **kw):
    ctx = b.new_context(viewport={"width": 360, "height": 640}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="ar-SA",
                        user_agent="Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
                        permissions=["microphone", "camera"], accept_downloads=True, **kw)
    ctx.on("request", lambda r: external_requests.append(r.url) if not r.url.startswith(("http://localhost", "data:", "blob:")) else None)
    return ctx


def new_page(ctx):
    p = ctx.new_page()
    p.on("dialog", lambda d: d.accept())
    p.on("pageerror", lambda e: print("PAGEERROR", e, flush=True))
    return p


def open_home(p):
    p.goto(URL)
    p.wait_for_selector("#btn-continue")


def goto_item(p, iid):
    p.evaluate("id=>{location.hash='#/item/'+encodeURIComponent(id)}", iid)
    p.wait_for_selector("#item-card")


def run_test(name, fn):
    try:
        fn()
    except Exception as e:  # noqa
        rec(name, False, "استثناء: " + repr(e)[:300])
        traceback.print_exc()


def main():
    srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--directory", ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    state = {}
    try:
        with sync_playwright() as pw:
            chromium = os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium")
            b = pw.chromium.launch(executable_path=chromium, args=["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
            ctxA = new_ctx(b)
            A = new_page(ctxA)

            # ───── 1) فتح الأداة على شاشة هاتف صغيرة
            def t1():
                open_home(A)
                m = A.evaluate("""()=>({sw:document.documentElement.scrollWidth,iw:innerWidth,dir:document.documentElement.dir,lang:document.documentElement.lang,
                  btns:[...document.querySelectorAll('#view .btn')].map(b=>Math.round(b.getBoundingClientRect().height)),
                  hasTitle:document.body.innerText.includes('مراجعة المشروع'),hasName:document.body.innerText.includes('TAKAFUL | تكافل')})""")
                ok = m["sw"] <= m["iw"] + 1 and m["dir"] == "rtl" and min(m["btns"]) >= 44 and m["hasTitle"] and m["hasName"]
                rec("1. فتح الأداة على شاشة هاتف صغيرة (٣٦٠×٦٤٠)", ok, "scrollWidth=%s/innerWidth=%s، dir=%s، أصغر ارتفاع زر=%spx" % (m["sw"], m["iw"], m["dir"], min(m["btns"])))
                A.screenshot(path=OUT + "/tool-home.png")
                for sel in ["#btn-continue", "#btn-answers", "#btn-export", "#btn-import"]:
                    if not A.query_selector(sel):
                        rec("1b. أزرار الصفحة الرئيسية التسعة: " + sel, False, "مفقود")
                has = all(A.query_selector(s) for s in ["#pct", "#n-reviewed", "#n-pending", ".progress"])
                rec("1b. الصفحة الرئيسية تعرض الاسم والعنوان والنسبة والعدادين وأزرار المتابعة/الإجابات/التصدير/الاستيراد", has)
            run_test("1", t1)

            # ───── 2) التنقل بين الأقسام والبحث
            def t2():
                A.click("a[data-nav=list]")
                A.wait_for_selector("details.sec")
                nsec = A.locator("details.sec").count()
                A.locator("details.sec summary").first.click()
                rows = A.locator("details.sec[open] .item-row").count()
                A.locator("details.sec[open] .item-row").first.click()
                A.wait_for_selector("#item-title")
                t_first = A.inner_text("#item-title")
                A.click("#btn-next"); A.wait_for_function("t=>document.querySelector('#item-title').innerText!==t", arg=t_first)
                t_second = A.inner_text("#item-title")
                A.click("#btn-prev"); A.wait_for_function("t=>document.querySelector('#item-title').innerText===t", arg=t_first)
                A.click("a[data-nav=list]"); A.wait_for_selector("#search")
                A.fill("#search", "المصروفات")
                found = A.locator(".item-row", has_text="المصروفات والرصيد").count()
                A.fill("#search", "")
                A.screenshot(path=OUT + "/tool-list.png")
                rec("2. الانتقال بين الأقسام (فتح/إغلاق) والسابق/التالي والبحث", nsec == 9 and rows > 0 and t_first != t_second and found == 1,
                    "أقسام=%d، عناصر القسم الأول=%d، بحث «المصروفات» وجد=%d" % (nsec, rows, found))
            run_test("2", t2)

            # ───── 3) حفظ قرار وملاحظة
            def t3():
                goto_item(A, "fi-expenses")
                A.click(".dbtn[data-dec=modify]")
                A.fill("#note", "أريد تسجيل المصروفات بأنواعها ✍️ سطر ثانٍ\nسطر ثالث")
                ok = eventually(lambda: [a for a in read_db(A)["answers"] if a["id"] == "fi-expenses" and a["decision"] == "modify" and "سطر ثالث" in a["note"]])
                chip = A.get_attribute("#savechip", "data-state"); chiptxt = A.inner_text("#savechip")
                rec("3. حفظ قرار وملاحظة تلقائياً دون زر حفظ (IndexedDB)", bool(ok) and chip == "saved", "الحالة=%s، الرسالة=«%s»" % (chip, chiptxt))
            run_test("3", t3)

            # ───── 4) إغلاق وإعادة فتح
            def t4():
                A.close()
                P = new_page(ctxA); state["A"] = P
                open_home(P)
                rv = P.get_attribute("#n-reviewed", "data-n")
                goto_item(P, "fi-expenses")
                note = P.input_value("#note"); on = P.get_attribute(".dbtn[data-dec=modify]", "aria-checked")
                rec("4. إغلاق الصفحة وإعادة فتحها واستعادة الإجابات", rv == "1" and "سطر ثالث" in note and on == "true", "تمت المراجعة=%s، الملاحظة مستعادة=%s" % (rv, "سطر ثالث" in note))
            run_test("4", t4)
            A = state.get("A", A)

            # ───── 5) صورة
            def t5():
                goto_item(A, "sc-dash")
                with A.expect_file_chooser() as fc:
                    A.click("#btn-img")
                fc.value.set_files(SHOT1)
                A.wait_for_selector(".att[data-kind=image]")
                A.fill(".att[data-kind=image] input[type=text]", "لقطة اللوحة")
                orig = open(SHOT1, "rb").read()
                d = eventually(lambda: [x for x in read_db(A)["atts"] if x["kind"] == "image" and x["caption"] == "لقطة اللوحة"])
                state["img1"] = d[0] if d else None
                A.reload(); A.wait_for_selector(".att[data-kind=image] img.thumb")
                nat = A.evaluate("()=>{const i=document.querySelector('.att img.thumb');return i.complete?i.naturalWidth:-1}")
                if nat <= 0:
                    time.sleep(0.5); nat = A.evaluate("()=>document.querySelector('.att img.thumb').naturalWidth")
                cap = A.input_value(".att[data-kind=image] input[type=text]")
                same = bool(d) and d[0]["sha"] == sha(orig)
                rec("5. إرفاق صورة واستعادتها (المحتوى نفسه وليس الاسم)", same and nat == 600 and cap == "لقطة اللوحة", "تطابق SHA-256 للأصل=%s، عرض الصورة بعد إعادة التحميل=%s، الوصف=%s" % (same, nat, cap))
            run_test("5", t5)

            # ───── 6) تسجيل صوتي
            def t6():
                goto_item(A, "sc-dash")
                A.click("#btn-rec"); A.wait_for_selector("#btn-stop")
                time.sleep(2.2)
                A.click("#btn-stop")
                A.wait_for_selector(".att[data-kind=audio]")
                d = eventually(lambda: [x for x in read_db(A)["atts"] if x["kind"] == "audio" and x["size"] > 500])
                with A.expect_file_chooser() as fc:
                    A.click("#btn-aud")
                fc.value.set_files(WAV)
                eventually(lambda: A.locator(".att[data-kind=audio]").count() == 2)
                dbs = read_db(A)
                aud = [x for x in dbs["atts"] if x["kind"] == "audio"]
                wav = [x for x in aud if x["mime"] == "audio/wav" or x["name"].endswith(".wav")]
                state["rec_sha"] = [x["sha"] for x in aud if x not in wav]
                A.reload(); A.wait_for_selector(".att[data-kind=audio] audio")
                ready = A.evaluate("""async()=>{const as=[...document.querySelectorAll('.att audio')];
                  await Promise.all(as.map(a=>new Promise(r=>{if(a.readyState>=1)return r();a.addEventListener('loadedmetadata',r);a.addEventListener('error',r);setTimeout(r,4000)})));
                  return as.map(a=>({rs:a.readyState,err:!!a.error}))}""")
                ok = bool(d) and len(aud) == 2 and len(wav) == 1 and wav[0]["sha"] == sha(open(WAV, "rb").read()) and all(r["rs"] >= 1 and not r["err"] for r in ready)
                rec("6. إرفاق تسجيل صوتي (تسجيل من الأداة + ملف موجود) واستعادته", ok, "حجم التسجيل=%s بايت، ملف wav مطابق=%s، جاهزية المشغل=%s" % (d[0]["size"] if d else None, bool(wav) and wav[0]["sha"] == sha(open(WAV, "rb").read()), ready))
            run_test("6", t6)

            # ───── 6b) تسجيل غير مدعوم → رسالة وإرفاق موجود
            def t6b():
                ctx2 = new_ctx(b)
                p2 = new_page(ctx2)
                p2.add_init_script("Object.defineProperty(navigator,'mediaDevices',{value:undefined})")
                open_home(p2); goto_item(p2, "sc-dash")
                has_note = p2.locator("#mic-note").count() == 1 and p2.locator("#btn-rec").count() == 0 and p2.locator("#btn-aud").count() == 1
                rec("6b. عند عدم دعم المتصفح للتسجيل: رسالة واضحة مع بقاء إرفاق تسجيل موجود", has_note, p2.inner_text("#mic-note")[:120] if p2.locator("#mic-note").count() else "")
                ctx2.close()
            run_test("6b", t6b)

            # ───── 7) العلامات على الصورة
            def t7():
                goto_item(A, "sc-dash")
                with A.expect_file_chooser() as fc:
                    A.click("#btn-img")
                fc.value.set_files(SHOT2)
                eventually(lambda: A.locator(".att[data-kind=image]").count() == 2)
                dbs = read_db(A)
                imgs = {x["name"]: x for x in dbs["atts"] if x["kind"] == "image"}
                a1 = [x for x in dbs["atts"] if x["kind"] == "image" and x["caption"] == "لقطة اللوحة"][0]
                a2 = [x for x in dbs["atts"] if x["kind"] == "image" and x["id"] != a1["id"]][0]
                state["a1"], state["a2"] = a1, a2
                A.evaluate("id=>{location.hash='#/annotate/'+id}", a1["id"])
                A.wait_for_selector("#stage img")
                A.wait_for_function("()=>document.querySelector('#stage img').complete")
                eventually(lambda: A.evaluate("()=>{const i=document.querySelector('#stage img'),c=document.querySelector('#stage canvas');return i&&c&&i.clientWidth>100&&c.clientWidth>100&&Math.abs(i.clientWidth-c.clientWidth)<2}"))
                box = A.locator("#stage").bounding_box()
                A.locator("#stage").click(position={"x": box["width"] * 0.25, "y": box["height"] * 0.40})
                A.wait_for_selector("#pin-element")
                A.fill("#pin-element", "زر الحفظ"); A.fill("#pin-problem", "صغير جداً"); A.fill("#pin-change", "كبّره وغيّر لونه")
                d = eventually(lambda: [x for x in read_db(A)["atts"] if x["id"] == a1["id"] and x["pins"] and x["pins"][0]["change"] == "كبّره وغيّر لونه"])
                pin = d[0]["pins"][0] if d else None
                pos_ok = pin and abs(pin["x"] - 0.25) < 0.02 and abs(pin["y"] - 0.40) < 0.02
                # القلم: اللون والسماكة ومسار الرسم يُحفظان كنقاط نسبية مستقلة عن الصورة.
                A.click("#pen-mode")
                A.locator('input[type="color"]').evaluate("e=>{e.value='#0066cc';e.dispatchEvent(new Event('input',{bubbles:true}))}")
                A.locator('input[type="range"]').evaluate("e=>{e.value='8';e.dispatchEvent(new Event('input',{bubbles:true}))}")
                A.wait_for_function("()=>{const c=document.querySelector('#stage canvas');return c&&c.width>100&&c.height>100&&c.style.pointerEvents==='auto'}")
                A.locator("#stage canvas").scroll_into_view_if_needed()
                cbox = A.locator("#stage canvas").bounding_box()
                A.mouse.move(cbox["x"] + 20, cbox["y"] + 25); A.mouse.down()
                A.mouse.move(cbox["x"] + 90, cbox["y"] + 80, steps=6); A.mouse.up()
                stroke_one = eventually(lambda: [x for x in read_db(A)["atts"] if x["id"] == a1["id"] and len(x.get("strokes", [])) == 1])
                stroke = stroke_one[0]["strokes"][0] if stroke_one else None
                A.mouse.move(cbox["x"] + 35, cbox["y"] + 110); A.mouse.down(); A.mouse.move(cbox["x"] + 110, cbox["y"] + 140, steps=4); A.mouse.up()
                eventually(lambda: [x for x in read_db(A)["atts"] if x["id"] == a1["id"] and len(x.get("strokes", [])) == 2])
                A.click("#pen-undo")
                stroke_undo = eventually(lambda: [x for x in read_db(A)["atts"] if x["id"] == a1["id"] and len(x.get("strokes", [])) == 1])
                A.click("#pen-mode")
                A.click("#commit-clarifications")
                A.wait_for_function("()=>document.querySelector('#toast').textContent.includes('تم الحفظ ونقل')")
                clar1 = eventually(lambda: [x for x in read_db(A)["clarifications"] if x["attachmentId"] == a1["id"]])
                A.click("#commit-clarifications")
                A.wait_for_function("()=>document.querySelector('#toast').textContent.includes('معتمدة بالفعل')")
                clar_repeat = read_db(A)["clarifications"]
                A.fill("#pin-change", "كبّره وغيّر لونه بعد مراجعة ثانية")
                A.click("#commit-clarifications")
                A.wait_for_function("()=>document.querySelector('#toast').textContent.includes('تم الحفظ ونقل')")
                clar_edit = read_db(A)["clarifications"]
                # التكبير: الموضع النسبي يبقى ثابتاً
                A.click("#zoom-in"); A.click("#zoom-in")
                rel = A.evaluate("""()=>{const i=document.querySelector('#stage img').getBoundingClientRect(),p=document.querySelector('.pin').getBoundingClientRect();
                  return {x:(p.left+p.width/2-i.left)/i.width,y:(p.top+p.height/2-i.top)/i.height,w:i.width}}""")
                zoom_ok = abs(rel["x"] - 0.25) < 0.02 and abs(rel["y"] - 0.40) < 0.02 and rel["w"] > box["width"] * 1.8
                A.click("#zoom-out"); A.click("#zoom-out")
                A.screenshot(path=OUT + "/tool-annotate.png")
                # إعادة التحميل
                A.reload(); A.wait_for_selector(".pin")
                A.click(".pin"); A.wait_for_selector("#pin-element")
                persisted = A.locator(".pin").count() == 1 and A.input_value("#pin-element") == "زر الحفظ" and A.input_value("#pin-problem") == "صغير جداً"
                drawing_persisted = eventually(lambda: [x for x in read_db(A)["atts"] if x["id"] == a1["id"] and len(x.get("strokes", [])) == 1 and x["strokes"][0]["color"] == "#0066cc"])
                # نقل
                A.click("#pin-move")
                box = A.locator("#stage").bounding_box()
                A.locator("#stage").click(position={"x": box["width"] * 0.6, "y": box["height"] * 0.7})
                d2 = eventually(lambda: [x for x in read_db(A)["atts"] if x["id"] == a1["id"] and abs(x["pins"][0]["x"] - 0.6) < 0.02 and abs(x["pins"][0]["y"] - 0.7) < 0.02])
                # علامة ثانية ثم حذفها
                box = A.locator("#stage").bounding_box()
                A.locator("#stage").click(position={"x": box["width"] * 0.8, "y": box["height"] * 0.2})
                A.wait_for_selector("#pin-del")
                two = eventually(lambda: [x for x in read_db(A)["atts"] if x["id"] == a1["id"] and len(x["pins"]) == 2])
                A.click("#pin-del")
                one = eventually(lambda: [x for x in read_db(A)["atts"] if x["id"] == a1["id"] and len(x["pins"]) == 1])
                # الأصل لم يتغير
                after = [x for x in read_db(A)["atts"] if x["id"] == a1["id"]][0]
                orig_same = after["sha"] == sha(open(SHOT1, "rb").read()) and after["sha"] == a1["sha"]
                A.click("#next-to-decision")
                A.wait_for_selector("#item-card")
                decision_open = A.locator("#note").count() == 1 and A.locator("#decisions .dbtn").count() == 4
                A.click('.dbtn[data-dec="agree"]')
                answer_saved = eventually(lambda: [x for x in read_db(A)["answers"] if x["id"] == "sc-dash" and x["decision"] == "agree"])
                committed_after_next = eventually(lambda: [c for c in read_db(A)["clarifications"] if c["attachmentId"] == a1["id"] and c["pins"] and abs(c["pins"][0]["x"] - 0.6) < 0.03 and len(c["strokes"]) == 1])
                A.evaluate("id=>{location.hash='#/annotate/'+id}", a1["id"]); A.wait_for_selector("#pin-element")
                A.reload(); A.wait_for_selector("#pin-element")
                pin_after_next = A.input_value("#pin-element") == "زر الحفظ"
                A.wait_for_function("()=>{const c=document.querySelector('#stage canvas');return c&&c.width>0&&c.height>0}")
                drawing_visible_after_next = A.evaluate("()=>{const c=document.querySelector('#stage canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;for(let i=3;i<d.length;i+=4)if(d[i])return true;return false}")
                rec("7a. وضع علامة مرقمة وربطها باسم العنصر والمشكلة والتعديل وحفظها واستعادتها", bool(pos_ok) and persisted, "الإحداثيات المحفوظة=%s" % (json.dumps(pin) if pin else None))
                rec("7b. قلم حر بلون وسماكة محددين، التراجع عن آخر خط، ثم الاستعادة بعد إعادة الفتح", bool(stroke) and stroke["color"] == "#0066cc" and stroke["width"] == 8 and len(stroke["points"]) >= 2 and bool(stroke_undo) and bool(drawing_persisted), "لون=%s، سماكة=%s، نقاط=%s، استعادة=%s" % (stroke and stroke["color"], stroke and stroke["width"], len(stroke["points"]) if stroke else 0, bool(drawing_persisted)))
                rec("7c. اعتماد التحديدات وحفظ العلامات والرسومات في سجل التوضيحات", bool(clar1) and len(clar_repeat) == 1 and len(clar_edit) == 1 and clar_edit[0]["pins"][0]["change"] == "كبّره وغيّر لونه بعد مراجعة ثانية" and len(clar_edit[0]["strokes"]) == 1, "سجل واحد بعد الاعتماد المتكرر وتعديل الشرح=%s" % (len(clar_edit) == 1 and clar_edit[0]["pins"][0]["change"] == "كبّره وغيّر لونه بعد مراجعة ثانية"))
                rec("7d. الإحداثيات النسبية تبقى في مكانها عند التكبير (٢٠٠٪)", zoom_ok, "موضع العلامة النسبي بعد التكبير x=%.3f y=%.3f، عرض الصورة=%.0fpx" % (rel["x"], rel["y"], rel["w"]))
                rec("7e. نقل علامة وإضافة أخرى وحذفها", bool(d2) and bool(two) and bool(one))
                rec("7f. الصورة الأصلية تبقى دون تغيير (SHA-256 مطابق بعد كل العلامات)", orig_same)
                rec("7g. زر التالي يحفظ التحديدات وينقل إلى الملاحظة والقرار ثم يستعيد الرسم بعد إعادة الفتح", bool(decision_open) and bool(answer_saved) and bool(committed_after_next) and pin_after_next and drawing_visible_after_next, "decision=%s، سجل التوضيحات=%s، رسم ظاهر=%s" % (decision_open, bool(committed_after_next), drawing_visible_after_next))
                # مقارنة
                A.evaluate("id=>{location.hash='#/annotate/'+id}", a1["id"]); A.wait_for_selector("#cmp-select")
                A.select_option("#cmp-select", a2["id"])
                A.wait_for_selector("#cmp-view")
                n_imgs = A.locator("#cmp-view img").count()
                labels = A.inner_text("#cmp-view")
                A.screenshot(path=OUT + "/tool-compare.png", full_page=True)
                rec("7h. عرض الشكل الحالي والمقترح جنباً إلى جنب", n_imgs == 2 and "الشكل الحالي" in labels and "الشكل المقترح" in labels)
            run_test("7", t7)

            # ───── 8) التصدير
            def t8():
                open_home(A)
                A.click("#btn-export"); A.wait_for_selector("#exp-download")
                with A.expect_download() as dl:
                    A.click("#exp-download")
                path = OUT + "/export.zip"
                dl.value.save_as(path)
                z = zipfile.ZipFile(path)
                names = z.namelist()
                bad = z.testzip()
                rj = json.loads(z.read("review.json").decode("utf-8"))
                dbs = read_db(A)
                must = ["review.json", "README.txt", "report.html", "attachments-index.csv"]
                have_must = all(m in names for m in must)
                all_att = True; hashes_ok = True
                for a in rj["attachments"]:
                    if a["file"] not in names:
                        all_att = False; continue
                    data = z.read(a["file"])
                    dbh = [x for x in dbs["atts"] if x["id"] == a["id"]]
                    if not dbh or sha(data) != dbh[0]["sha"]:
                        hashes_ok = False
                state["export_path"] = path; state["export_json"] = rj
                html = z.read("report.html").decode("utf-8")
                csvt = z.read("attachments-index.csv").decode("utf-8-sig")
                clar_ok = len(rj.get("clarifications", [])) == len(dbs["clarifications"]) == 1 and rj["clarifications"][0]["strokes"] and rj["clarifications"][0]["pins"][0]["change"] == "كبّره وغيّر لونه بعد مراجعة ثانية"
                ok = bad is None and have_must and all_att and hashes_ok and clar_ok and len(rj["attachments"]) == len(dbs["atts"]) == 4 and len(rj["items"]) == 73 and "المصروفات والرصيد" in html and "لقطة اللوحة" in csvt and "<circle" in html
                rec("8. تصدير ZIP والتأكد من وجود كل الملفات والمرفقات فعلياً بداخله", ok,
                    "ملفات=%d، مرفقات=%d (مطابقة SHA-256=%s)، سجل التوضيحات مطابق=%s، عناصر=%d، testzip=%s" % (len(names), len(rj["attachments"]), hashes_ok, clar_ok, len(rj["items"]), bad))
                A.screenshot(path=OUT + "/tool-export.png")
            run_test("8", t8)

            # ───── 8b) إنشاء PDF مستقل من المصدر المحلي الموحد
            def t8b():
                open_home(A)
                with A.expect_download(timeout=120000) as dl:
                    A.click("#btn-pdf")
                    A.wait_for_function("()=>window.__lastPdf && window.__lastPdf.pages >= 73", timeout=120000)
                path = OUT + "/guide.pdf"; dl.value.save_as(path)
                pdf = open(path, "rb").read()
                pages = pdf.count(b"/Type /Page /Parent")
                no_forms = b"/AcroForm" not in pdf and b"/Widget" not in pdf
                has_images = b"/Subtype /Image" in pdf and b"/DCTDecode" in pdf
                ok = pdf.startswith(b"%PDF-1.4") and pages >= 73 and no_forms and has_images
                state["pdf_path"] = path
                rec("8b. إنشاء PDF مستقل من المصدر نفسه (صور محلية وعلامات مرسومة، للقراءة فقط)", ok,
                    "حجم=%d بايت، صفحات=%d، صور مضمّنة=%s، لا خانات/نماذج=%s" % (len(pdf), pages, has_images, no_forms))
            run_test("8b", t8b)

            # ───── 9) الاستيراد على جهاز/متصفح جديد
            def t9():
                ctxB = new_ctx(b); B = new_page(ctxB); state["B_ctx"] = ctxB
                open_home(B)
                with B.expect_file_chooser() as fc:
                    B.click("#btn-import")
                fc.value.set_files(state["export_path"])
                B.wait_for_selector("#imp-summary")
                summary = B.inner_text("#imp-summary")
                B.click("#imp-go")
                B.wait_for_selector("#btn-continue")
                dbs = read_db(B)
                dba = read_db(A)
                a_ans = {a["id"]: (a["decision"], a["note"]) for a in dba["answers"]}
                b_ans = {a["id"]: (a["decision"], a["note"]) for a in dbs["answers"]}
                a_att = sorted((x["id"], x["sha"], x["caption"], json.dumps(x["pins"], sort_keys=True)) for x in dba["atts"])
                b_att = sorted((x["id"], x["sha"], x["caption"], json.dumps(x["pins"], sort_keys=True)) for x in dbs["atts"])
                a_clar = sorted((x["id"], json.dumps(x["pins"], sort_keys=True), json.dumps(x["strokes"], sort_keys=True)) for x in dba["clarifications"])
                b_clar = sorted((x["id"], json.dumps(x["pins"], sort_keys=True), json.dumps(x["strokes"], sort_keys=True)) for x in dbs["clarifications"])
                goto_item(B, "sc-dash")
                n_cards = B.locator(".att").count()
                goto_item(B, "sc-dash")
                log_ok = "سجل التوضيحات المعتمد" in B.inner_text("#clarification-card")
                ok = a_ans == b_ans and a_att == b_att and a_clar == b_clar and n_cards == 4 and log_ok
                rec("9. استيراد ZIP على جهاز جديد واستعادة الإجابات والمرفقات والعلامات وسجل التوضيحات", ok, "إجابات=%s، المرفقات=%s، التوضيحات (علامات+رسوم)=%s، بطاقات=%d" % (a_ans == b_ans, a_att == b_att, a_clar == b_clar and log_ok, n_cards))
                B.close()
            run_test("9", t9)

            # ───── 10) ملفات تالفة أو ناقصة
            def t10():
                before = read_db(A)
                base = open(state["export_path"], "rb").read()
                z = zipfile.ZipFile(io.BytesIO(base))
                cases = {}
                cases["مقطوع (٦٠٪ من الملف)"] = base[: int(len(base) * 0.6)]
                cases["نص عادي وليس ZIP"] = "hello not a zip".encode() * 50
                b1 = io.BytesIO()
                with zipfile.ZipFile(b1, "w") as zz: zz.writestr("other.txt", "x")
                cases["ZIP بلا review.json"] = b1.getvalue()
                b2 = io.BytesIO()
                with zipfile.ZipFile(b2, "w") as zz: zz.writestr("review.json", json.dumps({"schema": "other/9", "items": [], "attachments": []}))
                cases["مخطط غير مدعوم"] = b2.getvalue()
                b3 = io.BytesIO()
                with zipfile.ZipFile(b3, "w") as zz: zz.writestr("review.json", "{ هذا ليس JSON")
                cases["review.json تالف"] = b3.getvalue()
                # تلاعب ببايت داخل مرفق
                info = [i for i in z.infolist() if i.filename.startswith("attachments/")][0]
                off = info.header_offset + 30 + len(info.filename.encode()) + len(info.extra) + 5
                tam = bytearray(base); tam[off] ^= 0xFF
                cases["مرفق معدّل بايتاً واحداً"] = bytes(tam)
                # مرفق محذوف من الحزمة
                b4 = io.BytesIO()
                with zipfile.ZipFile(b4, "w") as zz:
                    for i in z.infolist():
                        if i is not info: zz.writestr(i.filename, z.read(i.filename))
                cases["مرفق مفقود"] = b4.getvalue()
                all_ok = True; details = []
                for name, data in cases.items():
                    p = OUT + "/bad.zip"; open(p, "wb").write(data)
                    open_home(A)
                    with A.expect_file_chooser() as fc:
                        A.click("#btn-import")
                    fc.value.set_files(p)
                    A.wait_for_selector("#imp-error, #imp-summary", timeout=8000)
                    errtxt = A.inner_text("#imp-error") if A.locator("#imp-error").count() else None
                    rejected = errtxt is not None and A.locator("#imp-go, #imp-merge, #imp-replace").count() == 0
                    details.append("%s ⇐ %s" % (name, (errtxt or "قُبل خطأً!")[:60]))
                    if not rejected: all_ok = False
                    A.click("#imp-close") if A.locator("#imp-close").count() else A.keyboard.press("Escape")
                after = read_db(A)
                unchanged = json.dumps(before["answers"], sort_keys=True) == json.dumps(after["answers"], sort_keys=True) and [x["sha"] for x in before["atts"]] == [x["sha"] for x in after["atts"]]
                rec("10. التعامل مع ملف تالف أو ناقص (٧ حالات) دون تغيير أي بيانات", all_ok and unchanged, " | ".join(details) + " | البيانات لم تتغير=%s" % unchanged)
            run_test("10", t10)

            # ───── 11) منع فقدان الإجابات عند الاستيراد (دمج / استبدال)
            def t11():
                open_home(A)
                goto_item(A, "fi-expenses"); A.click(".dbtn[data-dec=agree]")
                eventually(lambda: [a for a in read_db(A)["answers"] if a["id"] == "fi-expenses" and a["decision"] == "agree"])
                goto_item(A, "ac-tech2"); A.click(".dbtn[data-dec=disagree]")
                eventually(lambda: [a for a in read_db(A)["answers"] if a["id"] == "ac-tech2" and a["decision"] == "disagree"])
                open_home(A)
                # دمج
                with A.expect_file_chooser() as fc:
                    A.click("#btn-import")
                fc.value.set_files(state["export_path"])
                A.wait_for_selector("#imp-merge")
                warned = "لن أستبدلها" in A.inner_text("#modal")
                A.click("#imp-merge"); A.wait_for_selector("#btn-continue")
                dbm = read_db(A)
                ans = {a["id"]: a["decision"] for a in dbm["answers"]}
                merge_ok = ans.get("fi-expenses") == "agree" and ans.get("ac-tech2") == "disagree" and len(dbm["atts"]) == 4
                # استبدال مع نسخة احتياطية
                with A.expect_file_chooser() as fc:
                    A.click("#btn-import")
                fc.value.set_files(state["export_path"])
                A.wait_for_selector("#imp-replace")
                with A.expect_download() as dl:
                    A.click("#imp-replace")
                bpath = OUT + "/backup-before-import.zip"; dl.value.save_as(bpath)
                A.wait_for_selector("#btn-continue")
                dbr = read_db(A)
                ans2 = {a["id"]: a["decision"] for a in dbr["answers"]}
                bj = json.loads(zipfile.ZipFile(bpath).read("review.json").decode())
                bk = {i["id"]: i["decision"] for i in bj["items"]}
                replace_ok = ans2.get("fi-expenses") == "modify" and "ac-tech2" not in ans2 and bk.get("ac-tech2") == "disagree" and bk.get("fi-expenses") == "agree" and any(x["id"] == "last-before-import" for x in dbr["backups"])
                rec("11a. الدمج لا يحذف شيئاً ويُبقي الأحدث + تنبيه صريح بوجود مراجعة", warned and merge_ok, "تنبيه ظهر=%s، fi-expenses=%s، ac-tech2=%s، مرفقات=%d" % (warned, ans.get("fi-expenses"), ans.get("ac-tech2"), len(dbm["atts"])))
                rec("11b. الاستبدال يُنزّل نسخة احتياطية تحوي الإجابات القديمة ويحفظها داخل الأداة", replace_ok, "بعد الاستبدال fi-expenses=%s، النسخة الاحتياطية تحوي ac-tech2=%s" % (ans2.get("fi-expenses"), bk.get("ac-tech2")))
            run_test("11", t11)

            # ───── 12) فشل الحفظ يُعلن بوضوح
            def t12():
                open_home(A); goto_item(A, "ac-nogen")
                A.evaluate("()=>{window.__origPut=TKDB.put;TKDB.put=()=>Promise.reject(new DOMException('full','QuotaExceededError'))}")
                A.click(".dbtn[data-dec=agree]")
                A.wait_for_function("()=>document.querySelector('#savechip').dataset.state==='error'")
                warn = A.inner_text("#warn"); chip = A.inner_text("#savechip")
                shown = A.is_visible("#warn")
                A.evaluate("()=>{TKDB.put=window.__origPut}")
                A.click(".dbtn[data-dec=disagree]")
                A.wait_for_function("()=>document.querySelector('#savechip').dataset.state==='saved'")
                cleared = not A.is_visible("#warn")
                rec("12. فشل الحفظ (امتلاء المساحة): تحذير واضح ولا يوهم بالحفظ، ثم يزول عند النجاح", shown and "مساحة" in warn and "لم يُحفظ" in chip and cleared, "الشارة=«%s»" % chip)
                A.screenshot(path=OUT + "/tool-save-error.png")
            run_test("12", t12)

            # ───── 12b) إعادة التعيين بموافقتين، مع الاحتفاظ بأصول الأداة والبنود
            def t12b():
                open_home(A)
                before = read_db(A)
                A.evaluate("()=>{window.__confirmCount=0;window.confirm=()=>{window.__confirmCount++;return false}}")
                A.click("#btn-reset")
                first_count = A.evaluate("()=>window.__confirmCount")
                after_cancel1 = read_db(A)
                A.evaluate("()=>{window.__confirmCount=0;window.confirm=()=>{window.__confirmCount++;return window.__confirmCount===1}}")
                A.click("#btn-reset")
                second_count = A.evaluate("()=>window.__confirmCount")
                after_cancel2 = read_db(A)
                canceled_ok = first_count == 1 and second_count == 2 and len(after_cancel1["answers"]) == len(before["answers"]) and len(after_cancel2["atts"]) == len(before["atts"])
                A.evaluate("()=>{window.confirm=()=>true}")
                A.click("#btn-reset")
                A.wait_for_function("()=>TK.S.answers.size===0&&TK.S.atts.size===0&&TK.S.clarifications.size===0")
                after = read_db(A)
                preserved = A.evaluate("async()=>({items:TK.D.items.length,sections:TK.D.sections.length,image:(await fetch('assets/screens/screen-dashboard.webp')).ok,buttons:!!document.querySelector('#btn-continue')})")
                cleared = not after["answers"] and not after["atts"] and not after["clarifications"] and not after["backups"]
                rec("12b. إعادة التعيين تتطلب موافقتين؛ الإلغاء يبقي البيانات والقبول يحذف التقدم فقط", canceled_ok and cleared and preserved["items"] == 73 and preserved["sections"] == 9 and preserved["image"] and preserved["buttons"],
                    "الإلغاء حفظ البيانات=%s، التقدم محذوف=%s، البنود=%d، الأقسام=%d، الصورة والأداة باقية=%s" % (canceled_ok, cleared, preserved["items"], preserved["sections"], preserved["image"] and preserved["buttons"]))
            run_test("12b", t12b)

            # ───── 13) دون إنترنت بعد أول تشغيل
            def t13():
                ctxO = new_ctx(b); O = new_page(ctxO)
                open_home(O)
                O.evaluate("()=>navigator.serviceWorker.ready.then(()=>true)")
                eventually(lambda: O.evaluate("()=>caches.keys().then(k=>k.length>0)"), 8)
                O.reload(); O.wait_for_selector("#btn-continue")
                ctxO.set_offline(True)
                O.reload(); O.wait_for_selector("#btn-continue", timeout=8000)
                O.click("a[data-nav=list]"); O.wait_for_selector("details.sec")
                ok = O.locator("details.sec").count() == 9
                rec("13. الأداة تعمل دون إنترنت بعد أول تشغيل (Service Worker)", ok)
                ctxO.close()
            run_test("13", t13)

            # ───── 14) لا اتصال بأي خادم خارجي
            rec("14. لا طلبات شبكة خارجية أثناء كل الاختبارات (الخصوصية)", len(external_requests) == 0, "طلبات خارجية=%d %s" % (len(external_requests), external_requests[:3]))
            b.close()
    finally:
        srv.terminate()
    json.dump(results, open(OUT + "/results.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    p = sum(1 for r in results if r["result"] == "PASS"); f = len(results) - p
    print("\nSUMMARY: %d PASS / %d FAIL" % (p, f))


if __name__ == "__main__":
    main()
