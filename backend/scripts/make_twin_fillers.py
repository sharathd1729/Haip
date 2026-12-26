"""Render a workspace's calm hold clips (English + Hinglish) and its English opening line in the cloned voice.

Writes <twin-dir>/fillers/{en-IN,hi-IN}_N.pcm (16 kHz mono s16le), <twin-dir>/greeting.pcm and greeting.json. The wording is
the workspace's own data (pass it in), so nothing client-specific lives in the code.

    PYTHONPATH=. python scripts/make_twin_fillers.py --twin-dir /tmp/ratha_twin --greeting "Hello, this is Asha from Acme. How can I help?"
"""
import argparse
import asyncio
import json
import sys
from pathlib import Path

from app.services import sales_twin_profile as twin
from app.services.vobiz_voice_session import _SarvamTTS, sanitize_for_tts

DEFAULT_EN = ["Sure, just one second while I check that.", "Okay, let me check that for you."]
DEFAULT_HI = ["Haan ji, ek second, main check kar raha hoon.", "Theek hai, ek minute, abhi dekhta hoon."]


async def _render(tts: _SarvamTTS, text: str, voice_id: str, language: str) -> bytes:
    return b"".join([c async for c in tts.stream(sanitize_for_tts(text), voice_id, language)])


async def main(args) -> int:
    d = Path(args.twin_dir)
    profile = twin.load_profile(d)
    if not profile.voice_id:
        print("No cloned voice id found in sarvam_voice.json", file=sys.stderr)
        return 2
    tts, out = _SarvamTTS(profile.tts_pace), d / "fillers"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.pcm"):
        old.unlink()
    try:
        for language, lines in (("en-IN", args.en or DEFAULT_EN), ("hi-IN", args.hi or DEFAULT_HI)):
            for i, text in enumerate(lines, 1):
                pcm = await _render(tts, text, profile.voice_id, language)
                (out / f"{language}_{i}.pcm").write_bytes(pcm)
                print(f"{language}_{i}.pcm  {len(pcm) / 32000:.1f}s  {text}")
        if args.greeting:
            pcm = await _render(tts, args.greeting, profile.voice_id, "en-IN")
            (d / "greeting.pcm").write_bytes(pcm)
            (d / "greeting.json").write_text(json.dumps({"text": args.greeting, "language": "en-IN"}, ensure_ascii=False))
            print(f"greeting.pcm  {len(pcm) / 32000:.1f}s  {args.greeting}")
    finally:
        await tts.close()
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--twin-dir", required=True)
    ap.add_argument("--greeting", default="")
    ap.add_argument("--en", action="append", help="English hold line (repeatable)")
    ap.add_argument("--hi", action="append", help="Hinglish hold line (repeatable)")
    sys.exit(asyncio.run(main(ap.parse_args())))
