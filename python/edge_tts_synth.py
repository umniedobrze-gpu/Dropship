"""Edge TTS helper: synthesizes MP3 and dumps WordBoundary timestamps as JSON.

Usage: python edge_tts_synth.py --text-file in.txt --voice pl-PL-MarekNeural --rate +8% --pitch +0Hz --out out.mp3 --meta out.json
Exit codes: 0 ok, 2 bad args / missing package, 3 network / service error.
"""
import argparse
import asyncio
import inspect
import json
import sys


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--text-file", required=True)
    ap.add_argument("--voice", required=True)
    ap.add_argument("--rate", default="+0%")
    ap.add_argument("--pitch", default="+0Hz")
    ap.add_argument("--out", required=True)
    ap.add_argument("--meta", required=True)
    args = ap.parse_args()

    try:
        import edge_tts
    except ImportError:
        print("edge-tts not installed: pip install edge-tts", file=sys.stderr)
        return 2

    with open(args.text_file, encoding="utf-8") as f:
        text = f.read().strip()

    kwargs = {"rate": args.rate, "pitch": args.pitch}
    # edge-tts >= 7 emits SentenceBoundary by default; ask for words explicitly when supported.
    if "boundary" in inspect.signature(edge_tts.Communicate.__init__).parameters:
        kwargs["boundary"] = "WordBoundary"
    comm = edge_tts.Communicate(text, args.voice, **kwargs)

    words = []
    sentence_events = []
    try:
        with open(args.out, "wb") as audio:
            async for chunk in comm.stream():
                kind = chunk.get("type")
                if kind == "audio":
                    audio.write(chunk["data"])
                elif kind == "WordBoundary":
                    start = chunk["offset"] / 10_000  # 100 ns ticks -> ms
                    words.append({"word": chunk["text"], "startMs": round(start), "endMs": round(start + chunk["duration"] / 10_000)})
                elif kind == "SentenceBoundary":
                    start = chunk["offset"] / 10_000
                    sentence_events.append({"text": chunk["text"], "startMs": round(start), "endMs": round(start + chunk["duration"] / 10_000)})
    except Exception as e:  # noqa: BLE001 - surface any service failure to the caller
        print(f"edge-tts error: {type(e).__name__}: {e}", file=sys.stderr)
        return 3

    with open(args.meta, "w", encoding="utf-8") as f:
        json.dump({"words": words, "sentences": sentence_events, "edgeTtsVersion": getattr(edge_tts, "__version__", "?")}, f, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
