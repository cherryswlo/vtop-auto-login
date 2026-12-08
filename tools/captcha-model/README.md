# Captcha model

Trains the small network in `../../captcha-model.js` that reads VTOP's built-in captcha
(200x40 JPEG, 6 characters from A-Z and 2-9 without I and O; the page uppercases whatever you type).

Model: 4 conv layers + 2 column-wise layers, CTC output (`model.py`), about 350k weights,
stored as int8 (~460 KB). `../../captcha-solver.js` runs the same maths in plain JavaScript.

## Retraining (if VIT changes the captcha)

```bash
python3 -m venv ~/vtop-captcha-data/venv
~/vtop-captcha-data/venv/bin/pip install torch numpy pillow
PY=~/vtop-captcha-data/venv/bin/python
```

1. Collect unlabeled captchas from VTOP's public refresh endpoint (polite: ~1 request/second):
   `python3 collect.py ~/vtop-captcha-data/raw 3000`
2. Check `synth.py` still looks like the real thing: `$PY synth.py /tmp/synth.png`, then tweak it.
3. Pre-train on synthetic captchas:
   `$PY train.py --data ~/vtop-captcha-data --steps 6000 --holdout 0123456789 --out ~/vtop-captcha-data/synth.pt`
4. Label real captchas: `$PY predict_sheet.py ~/vtop-captcha-data/synth.pt ~/vtop-captcha-data 0 400 ~/vtop-captcha-data/review`
   draws the model's guesses next to each image. Fix the wrong ones and save them as
   `~/vtop-captcha-data/labels/labels.txt` (`NNNNN LABEL` per line).
5. Fine-tune on synthetic + real (ids ending in 7 are held out as the test set):
   `$PY train.py --data ~/vtop-captcha-data --init ~/vtop-captcha-data/synth.pt --real-weight 0.5 --steps 4000 --out ~/vtop-captcha-data/model.pt`
6. Export and check the JavaScript gives the same answers:
   `$PY export.py ~/vtop-captcha-data/model.pt ../../captcha-model.js`
   `$PY parity.py ~/vtop-captcha-data/model.pt ~/vtop-captcha-data/raw 100`
