"""Check the JS solver gives the same answers as PyTorch. Usage: python parity.py model.pt RAW_DIR N"""
import json, os, subprocess, sys
import numpy as np
import torch
from PIL import Image
from model import Net, decode, to_tensor

m = Net(); m.load_state_dict(torch.load(sys.argv[1], map_location="cpu")); m.eval()
raw, n = sys.argv[2], int(sys.argv[3])
files = sorted(os.listdir(raw))[-n:]
cases = []
for f in files:
    img = Image.open(os.path.join(raw, f)).convert("RGB")
    with torch.no_grad():
        text, conf = decode(m(to_tensor(img)[None])[0])
    rgba = np.dstack([np.asarray(img), np.full((40, 200), 255, np.uint8)]).reshape(-1).tolist()
    cases.append({"f": f, "text": text, "conf": conf, "rgba": rgba})
here = os.path.dirname(os.path.abspath(__file__))
root = os.path.abspath(os.path.join(here, "..", ".."))
js = f"""
globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary');
const fs = require('fs');
eval(fs.readFileSync({json.dumps(root + '/captcha-model.js')}, 'utf8') + ';globalThis.VAL_CAPTCHA_MODEL=VAL_CAPTCHA_MODEL;');
const S = require({json.dumps(root + '/captcha-solver.js')});
const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
let same = 0; const t0 = Date.now();
for (const c of cases) {{
  const r = S.readPixels(Uint8ClampedArray.from(c.rgba), 200, 40);
  if (r.text === c.text) same++; else console.log('DIFF', c.f, 'torch', c.text, 'js', r.text);
  if (Math.abs(r.confidence - c.conf) > 0.05) console.log('conf', c.f, c.conf.toFixed(3), r.confidence.toFixed(3));
}}
console.log('same', same, '/', cases.length, 'ms per captcha', ((Date.now() - t0) / cases.length).toFixed(0));
"""
p = subprocess.run(["node", "-e", js], input=json.dumps(cases), text=True, capture_output=True)
print(p.stdout, p.stderr[-2000:])
