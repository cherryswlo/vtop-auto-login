"""Small CNN + CTC captcha reader. Kept simple so it can be re-implemented in plain JS (solver.js)."""
import numpy as np
import torch
import torch.nn as nn

# VTOP leaves out the look-alikes 0, 1, I and O. CTC class 0 is blank, class k is ALPHABET[k-1].
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
H, W = 40, 200


def block(cin, cout):
    return nn.Sequential(nn.Conv2d(cin, cout, 3, padding=1, bias=False), nn.BatchNorm2d(cout), nn.ReLU(inplace=True))


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.features = nn.Sequential(
            block(3, 32), nn.MaxPool2d(2),            # 20 x 100
            block(32, 64), nn.MaxPool2d(2),           # 10 x 50
            block(64, 96), block(96, 96), nn.MaxPool2d((2, 1)),  # 5 x 50
        )
        self.seq = nn.Sequential(
            nn.Conv1d(96 * 5, 128, 3, padding=1), nn.BatchNorm1d(128), nn.ReLU(inplace=True), nn.Dropout(0.2),
            nn.Conv1d(128, len(ALPHABET) + 1, 1),
        )

    def forward(self, x):  # x: N x 3 x 40 x 200, values 0..1
        f = self.features(x)
        n, c, h, w = f.shape
        f = f.reshape(n, c * h, w)
        return self.seq(f)  # N x 37 x 50 (logits per column)


def to_tensor(img):
    a = np.asarray(img.convert("RGB").resize((W, H)), dtype=np.float32) / 255.0
    return torch.from_numpy(a).permute(2, 0, 1)


def decode(logits):
    """Greedy CTC decode. logits: C x T. Returns (text, confidence).

    Confidence is the weakest character's best column probability (a character usually spans
    a few columns; the first one is often borderline, so we take the strongest).
    """
    p = logits.detach().softmax(0)
    best = p.argmax(0).tolist()
    out, confs, prev = [], [], 0
    for t, k in enumerate(best):
        if k != 0 and k != prev:
            out.append(ALPHABET[k - 1])
            confs.append(float(p[k, t]))
        elif k != 0 and k == prev:
            confs[-1] = max(confs[-1], float(p[k, t]))
        prev = k
    return "".join(out), (min(confs) if confs else 0.0)


def encode(text):
    return [ALPHABET.index(ch) + 1 for ch in text]
