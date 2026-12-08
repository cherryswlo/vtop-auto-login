"""Append reviewed labels: take the model's guesses for ids START..END, apply corrections, drop skips.

Usage: python accept.py GUESSES LABELS START END [ID=LABEL ...] [-ID ...]
"""
import sys
guesses, labels, start, end = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
fix, skip = {}, set()
for a in sys.argv[5:]:
    if a.startswith("-"):
        skip.add(int(a[1:]))
    else:
        k, v = a.split("=")
        fix[int(k)] = v
have = {l.split()[0] for l in open(labels) if l.strip()}
out = []
for line in open(guesses):
    i, g, _ = line.split()
    n = int(i)
    if start <= n <= end and n not in skip and i not in have:
        lab = fix.get(n, g)
        assert len(lab) == 6, (i, lab)
        out.append(f"{i} {lab}\n")
open(labels, "a").writelines(out)
print(f"added {len(out)} (fixed {len(fix)}, skipped {len(skip)})")
