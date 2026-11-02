"""
Local overlaid-text detector (no API, no daily limits): EasyOCR finds text on sampled frames,
then a filter keeps what looks like text ADDED in editing — subtitles, captions, watermarks,
@usernames, prices/hashtags, stickers — and skips text that belongs to the filmed scene.

Overlay heuristics (video):
  * the region stays at the same place on screen over neighbouring samples (subtitles change words
    but keep their position; watermarks never move) — text on a moving product does not, or
  * it contains @, #, %, "zł", "http", ".pl/.com", or is large (≥ 3.5 % of the frame height).
Photos: text in the top/bottom bands of the frame or with the markers above.

Usage: python detect_text.py --in clip.mp4 [--step 0.5] [--max 60] [--min-conf 0.35]
Prints one JSON line: {"ok": true, "regions": [{"t0":..,"t1":..,"box":[x0,y0,x1,y1]}], "samples": N, "gpu": true}
"""
import argparse
import json
import os
import re
import sys
import warnings

warnings.filterwarnings("ignore")

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ssl_fix import use_system_certificates  # noqa: E402

use_system_certificates()

import cv2  # noqa: E402

IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".bmp")
MARKERS = re.compile(r"[@#%]|zł|zl\b|http|www\.|\.pl\b|\.com\b|tiktok|instagram|capcut", re.I)


def iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0


def sample(path, step, max_n):
    if os.path.splitext(path)[1].lower() in IMG_EXT:
        img = cv2.imread(path, cv2.IMREAD_COLOR)
        return ([(0.0, img)] if img is not None else []), True, step
    cap = cv2.VideoCapture(path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    dur = count / fps if count else 0
    step = max(step, dur / max_n) if dur else step
    out, n, nxt = [], 0, 0.0
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        t = n / fps
        if t + 1e-6 >= nxt:
            out.append((t, fr))
            nxt += step
            if len(out) >= max_n:
                break
        n += 1
    cap.release()
    return out, False, step


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--step", type=float, default=0.5)
    ap.add_argument("--max", type=int, default=60)
    ap.add_argument("--min-conf", type=float, default=0.35)
    a = ap.parse_args()

    try:
        import easyocr  # type: ignore
        import torch  # type: ignore
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": f"brak EasyOCR/PyTorch: {e}", "missing": True}))
        sys.exit(3)

    gpu = bool(torch.cuda.is_available())
    reader = easyocr.Reader(["pl", "en"], gpu=gpu, verbose=False)
    frames, is_image, step = sample(a.inp, a.step, a.max)
    if not frames:
        print(json.dumps({"ok": False, "error": "nie można odczytać pliku"}))
        sys.exit(1)

    # detect on a ≤ 960 px copy, boxes normalised to 0–1
    det = []  # per sample: list of (box, text, conf)
    for t, fr in frames:
        h, w = fr.shape[:2]
        s = min(1.0, 960 / max(h, w))
        small = cv2.resize(fr, (int(w * s), int(h * s))) if s < 1 else fr
        sh, sw = small.shape[:2]
        items = []
        for pts, text, conf in reader.readtext(small, paragraph=False):
            if conf < a.min_conf or len(re.sub(r"\W", "", text)) < 2:
                continue
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            items.append(([max(0, min(xs)) / sw, max(0, min(ys)) / sh, min(sw, max(xs)) / sw, min(sh, max(ys)) / sh], text, conf))
        det.append((t, items))

    regions = []
    for i, (t, items) in enumerate(det):
        for box, text, conf in items:
            height = box[3] - box[1]
            marker = bool(MARKERS.search(text))
            if is_image:
                in_band = box[1] < 0.22 or box[3] > 0.78
                keep = marker or in_band or height >= 0.05
            else:
                neigh = [det[j][1] for j in (i - 1, i + 1) if 0 <= j < len(det)]
                stable = any(iou(box, b2[0]) > 0.3 for n in neigh for b2 in n)
                keep = stable or marker or height >= 0.035
            if keep:
                t0 = 0.0 if is_image else max(0.0, t - step * 0.75)
                t1 = 1e9 if is_image else t + step * 0.75
                regions.append({"t0": round(t0, 3), "t1": round(t1, 3), "box": [round(v, 4) for v in box], "text": text[:40]})

    print(json.dumps({"ok": True, "regions": regions, "samples": len(det), "gpu": gpu, "step": step}, ensure_ascii=False))


if __name__ == "__main__":
    main()
