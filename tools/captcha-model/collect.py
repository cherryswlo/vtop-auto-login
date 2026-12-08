"""Download unlabeled VTOP captchas for training.

Usage: python3 collect.py OUT_DIR COUNT
Polite: one request at a time with a short pause, new session every 200 images.
"""
import base64, http.cookiejar, os, re, sys, time, urllib.request

BASE = "https://vtop.vitap.ac.in/vtop"
out, count = sys.argv[1], int(sys.argv[2])
os.makedirs(out, exist_ok=True)

def session():
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.addheaders = [("User-Agent", "Mozilla/5.0 vtop-auto-login-dataset")]
    op.open(BASE + "/open/page", timeout=20).read()
    return op

op, have = None, len(os.listdir(out))
i = have
while i < count:
    try:
        if op is None or (i - have) % 200 == 0:
            op = session()
        html = op.open(BASE + "/get/new/captcha", timeout=20).read().decode("utf-8", "replace")
        m = re.search(r"data:image/jpeg;base64,([A-Za-z0-9+/=]+)", html)
        if not m:
            op = None; time.sleep(3); continue
        open(os.path.join(out, f"{i:05d}.jpg"), "wb").write(base64.b64decode(m.group(1)))
        i += 1
        if i % 100 == 0: print(i, flush=True)
        time.sleep(0.35)
    except Exception as e:
        print("err", e, flush=True); op = None; time.sleep(5)
