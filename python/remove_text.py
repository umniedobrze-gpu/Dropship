"""
Remove burned-in text (subtitles, captions, watermarks, stickers) from a product clip or photo.
The text is REMOVED, never blurred:

  1. crop  — when every text region sits in a strip at the very top/bottom (or left/right) edge,
             that strip is cut off: zero artefacts (the film is cropped to 9:16 anyway).
  2. lama  — big-lama (AI inpainting) draws plausible background where the text was.
             Needs PyTorch (`pip install torch`); the model (~200 MB) downloads once to
             ~/.cache/dropship/big-lama.pt. Uses the NVIDIA GPU when available.
  3. telea — OpenCV inpainting, only as a last resort (smudgy on large text).

Input JSON: {"regions": [{"t0": 0.0, "t1": 1.5, "box": [x0, y0, x1, y1]}, ...]}  (box normalised 0–1)
Usage: python remove_text.py --in clip.mp4 --regions r.json --out clean.mp4 [--backend auto|lama|telea] [--pad 0.012] [--no-crop]
Last stdout line: {"ok": true, "method": "crop|lama|telea", ...}
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ssl_fix import use_system_certificates  # noqa: E402

use_system_certificates()

import cv2
import numpy as np

LAMA_URL = "https://github.com/enesmsahin/simple-lama-inpainting/releases/download/v0.1.0/big-lama.pt"
IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".bmp")


def ffmpeg_bin():
    return os.environ.get("FFMPEG_PATH") or "ffmpeg"


# ---------------------------------------------------------------- crop

def crop_plan(regions, max_cut=0.2):
    """If all text lies in edge strips, return the kept rectangle (x0, y0, x1, y1) normalised."""
    if not regions:
        return None
    top = bottom = left = right = 0.0
    for r in regions:
        x0, y0, x1, y1 = r["box"]
        cands = []
        if y1 <= max_cut + 0.02:
            cands.append(("top", y1))
        if y0 >= 1 - max_cut - 0.02:
            cands.append(("bottom", 1 - y0))
        if x1 <= max_cut:
            cands.append(("left", x1))
        if x0 >= 1 - max_cut:
            cands.append(("right", 1 - x0))
        if not cands:
            return None
        side, amount = min(cands, key=lambda c: c[1])
        if side == "top":
            top = max(top, amount)
        elif side == "bottom":
            bottom = max(bottom, amount)
        elif side == "left":
            left = max(left, amount)
        else:
            right = max(right, amount)
    m = 0.012  # small safety margin
    keep = (left + m if left else 0, top + m if top else 0, 1 - (right + m if right else 0), 1 - (bottom + m if bottom else 0))
    if keep[2] - keep[0] < 0.7 or keep[3] - keep[1] < 0.7:
        return None
    return keep


def do_crop(inp, out, keep, is_image):
    x0, y0, x1, y1 = keep
    vf = f"crop=trunc(iw*{x1 - x0:.4f}/2)*2:trunc(ih*{y1 - y0:.4f}/2)*2:trunc(iw*{x0:.4f}):trunc(ih*{y0:.4f})"
    if is_image:
        cmd = [ffmpeg_bin(), "-y", "-loglevel", "error", "-i", inp, "-vf", vf, "-frames:v", "1", out]
    else:
        cmd = [ffmpeg_bin(), "-y", "-loglevel", "error", "-i", inp, "-vf", vf, "-c:v", "libx264", "-crf", "17",
               "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "aac", out]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr[-400:])


# ---------------------------------------------------------------- inpainting

def load_lama():
    try:
        import torch  # type: ignore
    except Exception:
        return None, "brak PyTorch (pip install torch)"
    path = os.path.join(os.path.expanduser("~"), ".cache", "dropship", "big-lama.pt")
    if not os.path.exists(path) or os.path.getsize(path) < 100_000_000:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        print("Pobieram model LaMa (~200 MB, jednorazowo)…", file=sys.stderr)
        tmp = path + ".part"
        urllib.request.urlretrieve(LAMA_URL, tmp)
        os.replace(tmp, path)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = torch.jit.load(path, map_location=device)
    model.eval()
    model.to(device)

    def run(frame_bgr, mask):
        h, w = frame_bgr.shape[:2]
        # work on a crop around the mask (faster, keeps full resolution where it matters)
        ys, xs = np.where(mask > 0)
        if not len(ys):
            return frame_bgr
        m = 64
        y0, y1 = max(0, ys.min() - m), min(h, ys.max() + m + 1)
        x0, x1 = max(0, xs.min() - m), min(w, xs.max() + m + 1)
        img = cv2.cvtColor(frame_bgr[y0:y1, x0:x1], cv2.COLOR_BGR2RGB)
        msk = mask[y0:y1, x0:x1]
        ch, cw = img.shape[:2]
        # big-lama works best around ≤ 1024 px on the long side
        scale = min(1.0, 1024 / max(ch, cw))
        if scale < 1:
            img_s = cv2.resize(img, (int(cw * scale), int(ch * scale)), interpolation=cv2.INTER_AREA)
            msk_s = cv2.resize(msk, (int(cw * scale), int(ch * scale)), interpolation=cv2.INTER_NEAREST)
        else:
            img_s, msk_s = img, msk
        sh, sw = img_s.shape[:2]
        ph, pw = (8 - sh % 8) % 8, (8 - sw % 8) % 8
        img_p = np.pad(img_s, ((0, ph), (0, pw), (0, 0)), mode="reflect")
        msk_p = np.pad(msk_s, ((0, ph), (0, pw)), mode="constant")
        with torch.inference_mode():
            t_img = torch.from_numpy(img_p).permute(2, 0, 1).float().unsqueeze(0).to(device) / 255.0
            t_msk = (torch.from_numpy(msk_p).float().unsqueeze(0).unsqueeze(0).to(device) > 0).float()
            res = model(t_img, t_msk)[0].permute(1, 2, 0).clamp(0, 1).cpu().numpy()
        res = (res[:sh, :sw] * 255).astype(np.uint8)
        if scale < 1:
            res = cv2.resize(res, (cw, ch), interpolation=cv2.INTER_CUBIC)
        res = cv2.cvtColor(res, cv2.COLOR_RGB2BGR)
        out = frame_bgr.copy()
        # paste only the masked pixels back (feathered edge), the rest stays untouched
        soft = cv2.GaussianBlur(msk.astype(np.float32) / 255.0, (0, 0), 1.5)[..., None]
        out[y0:y1, x0:x1] = (res * soft + frame_bgr[y0:y1, x0:x1] * (1 - soft)).astype(np.uint8)
        return out

    return run, "cuda" if device.type == "cuda" else "cpu"


def telea(frame_bgr, mask):
    r = max(5, int(min(frame_bgr.shape[:2]) * 0.012))
    return cv2.inpaint(frame_bgr, mask, r, cv2.INPAINT_TELEA)


def build_mask(h, w, boxes, pad):
    mask = np.zeros((h, w), np.uint8)
    px, py = int(w * pad) + 4, int(h * pad) + 4
    for x0, y0, x1, y1 in boxes:
        a = (max(0, int(x0 * w) - px), max(0, int(y0 * h) - py))
        b = (min(w - 1, int(x1 * w) + px), min(h - 1, int(y1 * h) + py))
        if b[0] > a[0] and b[1] > a[1]:
            cv2.rectangle(mask, a, b, 255, -1)
    return mask


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--regions", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--backend", default="auto", choices=["auto", "lama", "telea"])
    ap.add_argument("--pad", type=float, default=0.012)
    ap.add_argument("--no-crop", action="store_true")
    a = ap.parse_args()

    regions = json.load(open(a.regions, encoding="utf-8")).get("regions", [])
    is_image = os.path.splitext(a.inp)[1].lower() in IMG_EXT

    # 1) crop when the text is only at the edges
    keep = None if a.no_crop else crop_plan(regions)
    if keep:
        do_crop(a.inp, a.out, keep, is_image)
        print(json.dumps({"ok": True, "method": "crop", "keep": [round(k, 4) for k in keep]}))
        return

    # 2) / 3) inpainting
    fn, method, note = None, "telea", ""
    if a.backend in ("auto", "lama"):
        fn, note = load_lama()
        if fn:
            method = "lama"
        elif a.backend == "lama":
            print(json.dumps({"ok": False, "error": f"LaMa niedostępna: {note}"}))
            sys.exit(2)
    if not fn:
        fn = telea

    if is_image:
        img = cv2.imread(a.inp, cv2.IMREAD_COLOR)
        if img is None:
            print(json.dumps({"ok": False, "error": "nie można odczytać obrazu"}))
            sys.exit(1)
        mask = build_mask(img.shape[0], img.shape[1], [r["box"] for r in regions], a.pad)
        cv2.imwrite(a.out, fn(img, mask) if mask.any() else img)
        print(json.dumps({"ok": True, "method": method, "device": note if method == "lama" else None, "frames": 1}))
        return

    cap = cv2.VideoCapture(a.inp)
    if not cap.isOpened():
        print(json.dumps({"ok": False, "error": "nie można otworzyć wideo"}))
        sys.exit(1)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    tmp = tempfile.NamedTemporaryFile(suffix=".avi", delete=False).name
    writer = cv2.VideoWriter(tmp, cv2.VideoWriter_fourcc(*"MJPG"), fps, (w, h))
    n = masked = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = n / fps
        boxes = [r["box"] for r in regions if r["t0"] - 1e-6 <= t <= r["t1"] + 1e-6]
        if boxes:
            frame = fn(frame, build_mask(frame.shape[0], frame.shape[1], boxes, a.pad))
            masked += 1
        writer.write(frame)
        n += 1
        if n % 30 == 0:
            print(f"klatka {n}", file=sys.stderr, flush=True)
    cap.release()
    writer.release()

    cmd = [ffmpeg_bin(), "-y", "-loglevel", "error", "-i", tmp, "-i", a.inp, "-map", "0:v:0", "-map", "1:a:0?",
           "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", a.out]
    r = subprocess.run(cmd, capture_output=True, text=True)
    os.unlink(tmp)
    if r.returncode != 0:
        print(json.dumps({"ok": False, "error": r.stderr[-400:]}))
        sys.exit(1)
    print(json.dumps({"ok": True, "method": method, "device": note if method == "lama" else None, "frames": n, "masked_frames": masked}))


if __name__ == "__main__":
    main()
