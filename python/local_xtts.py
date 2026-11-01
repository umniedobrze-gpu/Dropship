"""Local XTTS-v2 synthesis on GPU (optional provider "local-xtts").

Requires: pip install -r python/requirements-local.txt  (coqui-tts + CUDA PyTorch)
LICENSE WARNING: XTTS-v2 weights are under the Coqui Public Model License (non-commercial).
Using them for commercial videos is NOT allowed without a commercial license.

Usage:
  python local_xtts.py --check
  python local_xtts.py --text-file in.txt --speaker-wav ref.wav --language pl --out out.wav [--device cuda]
Exit codes: 0 ok, 2 dependency/config missing, 3 synthesis failed, 4 insufficient GPU.
"""
import argparse
import json
import os
import sys


def check(device: str) -> int:
    info = {}
    try:
        import torch
        info["torch"] = torch.__version__
        info["cuda"] = torch.cuda.is_available()
        if torch.cuda.is_available():
            p = torch.cuda.get_device_properties(0)
            info["gpu"] = p.name
            info["vramMiB"] = p.total_memory // (1024 * 1024)
    except ImportError:
        print(json.dumps({"ok": False, "reason": "PyTorch nie jest zainstalowany"}))
        return 2
    try:
        import TTS  # noqa: F401  (coqui-tts package installs the TTS module)
    except ImportError:
        print(json.dumps({"ok": False, "reason": "coqui-tts nie jest zainstalowany", **info}))
        return 2
    if device == "cuda" and not info.get("cuda"):
        print(json.dumps({"ok": False, "reason": "CUDA niedostępna", **info}))
        return 4
    # XTTS-v2 inference needs ~4 GB VRAM in fp32; keep headroom for faster-whisper alignment.
    if device == "cuda" and info.get("vramMiB", 0) < 5000:
        print(json.dumps({"ok": False, "reason": "Za mało VRAM (<5 GB)", **info}))
        return 4
    print(json.dumps({"ok": True, **info}))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--text-file")
    ap.add_argument("--speaker-wav")
    ap.add_argument("--language", default="pl")
    ap.add_argument("--out")
    ap.add_argument("--device", default="cuda")
    a = ap.parse_args()
    if a.check:
        return check(a.device)
    if not (a.text_file and a.out and a.speaker_wav):
        print("missing --text-file/--out/--speaker-wav", file=sys.stderr)
        return 2
    if not os.path.exists(a.speaker_wav):
        print(f"speaker reference not found: {a.speaker_wav}", file=sys.stderr)
        return 2
    os.environ.setdefault("COQUI_TOS_AGREED", "0")
    try:
        from TTS.api import TTS
        tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2").to(a.device)
        text = open(a.text_file, encoding="utf-8").read().strip()
        tts.tts_to_file(text=text, speaker_wav=a.speaker_wav, language=a.language, file_path=a.out)
    except Exception as e:  # noqa: BLE001
        print(f"xtts error: {type(e).__name__}: {e}", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
