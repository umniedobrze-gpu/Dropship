"""
Sample frames of a clip (or load a photo) for overlaid-text detection, using OpenCV only —
the ffmpeg bundled with Remotion has no `fps` filter, so this must not depend on ffmpeg.

Usage: python extract_frames.py --in clip.mp4 --out-dir DIR [--step 0.5] [--max 60] [--width 640]
Prints JSON: {"ok": true, "frames": [{"t": 0.0, "file": "DIR/f_0000.jpg"}, ...], "duration": 12.3}
"""
import argparse
import json
import os
import sys

import cv2

IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".bmp")


def resize(img, width):
    h, w = img.shape[:2]
    if w <= width:
        return img
    return cv2.resize(img, (width, int(h * width / w) // 2 * 2), interpolation=cv2.INTER_AREA)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--step", type=float, default=0.5)
    ap.add_argument("--max", type=int, default=60)
    ap.add_argument("--width", type=int, default=640)
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)

    if os.path.splitext(a.inp)[1].lower() in IMG_EXT:
        img = cv2.imread(a.inp, cv2.IMREAD_COLOR)
        if img is None:
            print(json.dumps({"ok": False, "error": "nie można odczytać obrazu"}))
            sys.exit(1)
        f = os.path.join(a.out_dir, "img.jpg")
        cv2.imwrite(f, resize(img, max(a.width, 1024)), [cv2.IMWRITE_JPEG_QUALITY, 88])
        print(json.dumps({"ok": True, "frames": [{"t": 0.0, "file": f}], "duration": 0}))
        return

    cap = cv2.VideoCapture(a.inp)
    if not cap.isOpened():
        print(json.dumps({"ok": False, "error": "nie można otworzyć wideo"}))
        sys.exit(1)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    duration = count / fps if count else 0
    step = max(a.step, duration / a.max) if duration else a.step
    frames = []
    n = 0
    next_t = 0.0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = n / fps
        if t + 1e-6 >= next_t:
            f = os.path.join(a.out_dir, f"f_{len(frames):04d}.jpg")
            cv2.imwrite(f, resize(frame, a.width), [cv2.IMWRITE_JPEG_QUALITY, 85])
            frames.append({"t": round(t, 3), "file": f})
            next_t += step
            if len(frames) >= a.max:
                break
        n += 1
    cap.release()
    print(json.dumps({"ok": True, "frames": frames, "duration": duration or n / fps, "step": step}))


if __name__ == "__main__":
    main()
