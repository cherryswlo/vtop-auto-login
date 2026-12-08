"""Train the captcha model.

  python train.py --data DATA_DIR --steps 6000 [--init model.pt] [--real-weight 0.5]

DATA_DIR has raw/NNNNN.jpg and labels/labels.txt ("NNNNN LABEL" per line). Labels whose id ends in
a digit in --holdout (default "7") are held out as the real test set. Batches mix synthetic and
real (augmented) images.
"""
import argparse, os, random
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from torch.utils.data import DataLoader, IterableDataset

import synth
from model import ALPHABET, Net, decode, encode, to_tensor

ap = argparse.ArgumentParser()
ap.add_argument("--data", required=True)
ap.add_argument("--steps", type=int, default=6000)
ap.add_argument("--batch", type=int, default=64)
ap.add_argument("--lr", type=float, default=1e-3)
ap.add_argument("--init")
ap.add_argument("--out", default="model.pt")
ap.add_argument("--real-weight", type=float, default=0.0, help="fraction of each batch from real labeled data")
ap.add_argument("--holdout", default="7")
ap.add_argument("--labels", default="labels/labels.txt")
args = ap.parse_args()

dev = "mps" if torch.backends.mps.is_available() else "cpu"


def load_labels():
    rows = []
    with open(os.path.join(args.data, args.labels)) as f:
        for line in f:
            parts = line.split()
            if len(parts) == 2 and len(parts[1]) == 6 and all(c in ALPHABET for c in parts[1]):
                rows.append((parts[0], parts[1]))
    test = [r for r in rows if r[0][-1] in args.holdout]
    train = [r for r in rows if r[0][-1] not in args.holdout]
    return train, test


def load_img(i):
    return Image.open(os.path.join(args.data, "raw", f"{i}.jpg")).convert("RGB")


def augment(img):
    # small shift / scale / brightness changes
    dx, dy = random.randint(-3, 3), random.randint(-2, 2)
    s = random.uniform(0.94, 1.06)
    img = img.transform(img.size, Image.AFFINE, (s, random.uniform(-0.03, 0.03), dx, 0, s, dy),
                        resample=Image.BILINEAR, fillcolor=(242, 244, 243))
    a = np.asarray(img, dtype=np.float32) * random.uniform(0.9, 1.1) + random.uniform(-10, 10)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


class Mixed(IterableDataset):
    def __init__(self, real):
        self.real = real

    def __iter__(self):
        torch.set_num_threads(1)
        info = torch.utils.data.get_worker_info()
        random.seed((info.id if info else 0) * 9973 + os.getpid())
        imgs = {i: load_img(i) for i, _ in self.real}
        while True:
            if self.real and random.random() < args.real_weight:
                i, text = random.choice(self.real)
                img = augment(imgs[i])
            else:
                img, text = synth.render()
            yield to_tensor(img), torch.tensor(encode(text))


def collate(batch):
    x = torch.stack([b[0] for b in batch])
    y = torch.cat([b[1] for b in batch])
    return x, y


def evaluate(model, rows):
    if not rows:
        return None
    model.eval()
    ok = chars = 0
    with torch.no_grad():
        x = torch.stack([to_tensor(load_img(i)) for i, _ in rows]).to(dev)
        logits = model(x).cpu()
    wrong = []
    for (i, t), lg in zip(rows, logits):
        pred, conf = decode(lg)
        ok += pred == t
        chars += sum(a == b for a, b in zip(pred, t)) if len(pred) == 6 else 0
        if pred != t:
            wrong.append((i, t, pred, round(conf, 2)))
    model.train()
    return ok / len(rows), chars / (6 * len(rows)), wrong


def main():
    train_rows, test_rows = load_labels()
    print(f"real labeled: train={len(train_rows)} test={len(test_rows)} device={dev}", flush=True)
    model = Net().to(dev)
    if args.init:
        model.load_state_dict(torch.load(args.init, map_location=dev))
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, total_steps=args.steps, pct_start=0.05)
    dl = DataLoader(Mixed(train_rows), batch_size=args.batch, num_workers=6, collate_fn=collate,
                    persistent_workers=True, prefetch_factor=4)
    it = iter(dl)
    for step in range(1, args.steps + 1):
        x, y = next(it)
        x = x.to(dev)
        logp = model(x).log_softmax(1).permute(2, 0, 1)  # T x N x C
        T, N = logp.shape[0], logp.shape[1]
        loss = F.ctc_loss(logp.cpu(), y, torch.full((N,), T, dtype=torch.long), torch.full((N,), 6, dtype=torch.long),
                          blank=0, zero_infinity=True)
        opt.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 5)
        opt.step()
        sched.step()
        if step % 250 == 0 or step == args.steps:
            ev = evaluate(model, test_rows)
            msg = f"step {step} loss {loss.item():.3f}"
            if ev:
                msg += f" real-test captcha {ev[0]:.3f} char {ev[1]:.3f}"
            print(msg, flush=True)
            torch.save(model.state_dict(), args.out)
    ev = evaluate(model, test_rows)
    if ev:
        print("wrong:", ev[2][:30])


if __name__ == "__main__":
    main()
