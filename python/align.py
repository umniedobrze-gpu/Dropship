"""Forced-ish alignment: word timestamps for an existing audio file using faster-whisper.

Whisper transcribes with word_timestamps=True; the recognized words are then mapped
onto the known script words (sequence matching), so captions always show the script
text even when recognition differs slightly.

Usage: python align.py --audio voice.wav --text-file script.txt --out words.json [--model small] [--device cuda] [--language pl]
Exit codes: 0 ok, 2 faster-whisper missing, 3 alignment failed.
"""
import argparse
import difflib
import json
import re
import sys


def norm(w: str) -> str:
    return re.sub(r"[^\w]", "", w.lower())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--text-file", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="small")
    ap.add_argument("--device", default="cuda")
    ap.add_argument("--language", default="pl")
    a = ap.parse_args()
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print("faster-whisper not installed: pip install faster-whisper", file=sys.stderr)
        return 2

    script_words = open(a.text_file, encoding="utf-8").read().split()
    try:
        compute = "float16" if a.device == "cuda" else "int8"
        model = WhisperModel(a.model, device=a.device, compute_type=compute)
        segments, _ = model.transcribe(a.audio, language=a.language, word_timestamps=True, initial_prompt=" ".join(script_words[:60]))
        rec = [w for s in segments for w in (s.words or [])]
    except Exception as e:  # noqa: BLE001
        print(f"alignment error: {e}", file=sys.stderr)
        return 3
    if not rec:
        print("no words recognized", file=sys.stderr)
        return 3

    sm = difflib.SequenceMatcher(a=[norm(w) for w in script_words], b=[norm(w.word) for w in rec], autojunk=False)
    times: list = [None] * len(script_words)
    for blk in sm.get_matching_blocks():
        for k in range(blk.size):
            r = rec[blk.b + k]
            times[blk.a + k] = (r.start, r.end)
    # Interpolate unmatched script words between matched neighbours.
    last_end = 0.0
    i = 0
    while i < len(times):
        if times[i] is not None:
            last_end = times[i][1]
            i += 1
            continue
        j = i
        while j < len(times) and times[j] is None:
            j += 1
        nxt = times[j][0] if j < len(times) else rec[-1].end
        span = max(0.05, nxt - last_end)
        step = span / (j - i)
        for k in range(i, j):
            times[k] = (last_end + step * (k - i), last_end + step * (k - i + 1))
        i = j
    out = [{"word": w, "startMs": round(t[0] * 1000), "endMs": round(t[1] * 1000)} for w, t in zip(script_words, times)]
    json.dump({"words": out}, open(a.out, "w", encoding="utf-8"), ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
