"""Render a workspace's calm hold clips (English + Hinglish) and its English opening line in the cloned voice.

Writes <twin-dir>/fillers/{en-IN,hi-IN}_N.pcm (16 kHz mono s16le), <twin-dir>/greeting.pcm and greeting.json. The wording is
the workspace's own data (pass it in), so nothing client-specific lives in the code.

    PYTHONPATH=. python scripts/make_twin_fillers.py --twin-dir /tmp/ratha_twin --greeting "Hello, this is Asha from Acme. How can I help?"
"""
import argparse
import array
import asyncio
import json
import sys
from pathlib import Path

from app.services import sales_twin_profile as twin
from app.services.vobiz_voice_session import _SarvamTTS, sanitize_for_tts

BACKCHANNEL_EN = ["Mm-hmm.", "Okay.", "Right.", "Got it."]
BACKCHANNEL_HI = ["Haan ji.", "Okay.", "Achha."]
BACKCHANNEL_MIN_S = 0.3          # shorter is a clipped fragment, not a word
BACKCHANNEL_MAX_S = 0.9          # longer than this talks over the caller
BACKCHANNEL_GAIN = 0.5           # -6 dB: sits under the caller's voice
BACKCHANNEL_TEMPERATURE = 0.3

DEFAULT_EN = ["Sure, just one second while I check that.", "Okay, let me check that for you."]
DEFAULT_HI = ["Haan ji, ek second, main check kar raha hoon.", "Theek hai, ek minute, abhi dekhta hoon."]


async def _render(tts: _SarvamTTS, text: str, voice_id: str, language: str, tries: int = 3) -> bytes:
    """The cloned voice sometimes drags a short line out; render a few times and keep the shortest (a hold clip must be brief)."""
    takes = [b"".join([c async for c in tts.stream(sanitize_for_tts(text), voice_id, language)]) for _ in range(tries)]
    return min((t for t in takes if t), key=len, default=b"")


def _trim_and_soften(pcm: bytes) -> bytes:
    """Keep only the first spoken burst (the clone often adds extra mumbling after a one-word line), fade it out, and lower the
    level by 6 dB. 16 kHz mono s16le in and out."""
    a = array.array("h")
    a.frombytes(pcm[: len(pcm) // 2 * 2])
    if not a:
        return b""
    win = 800                                           # 50 ms
    env = [max(abs(x) for x in a[i:i + win]) for i in range(0, len(a), win)]
    peak = max(env) or 1
    start = next((i for i, e in enumerate(env) if e > peak * 0.15), 0)
    end = start
    quiet_gap = lambda i: all(e <= peak * 0.12 for e in env[i:i + 3])                   # noqa: E731 -- 150 ms of near-silence
    while end + 1 < len(env) and not quiet_gap(end + 1):
        end += 1
    a = a[max(0, start * win - 160): min(len(a), (end + 1) * win)]
    fade = min(len(a) // 3, 640)                        # 40 ms fade-out so the cut does not click
    out = array.array("h", (int(x * BACKCHANNEL_GAIN) for x in a))
    for i in range(fade):
        out[len(out) - 1 - i] = int(out[len(out) - 1 - i] * (i / fade))
    return out.tobytes()


async def _backchannels(d: Path, voice_id: str, pace: float, en: list[str], hi: list[str]) -> None:
    tts, out = _SarvamTTS(pace, BACKCHANNEL_TEMPERATURE), d / "backchannels"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.pcm"):
        old.unlink()
    try:
        for language, lines in (("en-IN", en), ("hi-IN", hi)):
            for i, text in enumerate(lines, 1):
                takes = [_trim_and_soften(await _render(tts, text, voice_id, language, tries=1)) for _ in range(8)]
                ok = [t for t in takes if BACKCHANNEL_MIN_S <= len(t) / 32000 <= BACKCHANNEL_MAX_S]     # the clone is random: keep a good take
                if not ok:
                    print(f"SKIPPED {language} {text!r}: no take between {BACKCHANNEL_MIN_S}s and {BACKCHANNEL_MAX_S}s")
                    continue
                pcm = min(ok, key=lambda t: abs(len(t) / 32000 - 0.5))
                secs = len(pcm) / 32000
                (out / f"{language}_{i}.pcm").write_bytes(pcm)
                print(f"backchannels/{language}_{i}.pcm  {secs:.2f}s  {text}")
    finally:
        await tts.close()


async def main(args) -> int:
    d = Path(args.twin_dir)
    profile = twin.load_profile(d)
    if not profile.voice_id:
        print("No cloned voice id found in sarvam_voice.json", file=sys.stderr)
        return 2
    if args.backchannels_only:
        await _backchannels(d, profile.voice_id, profile.tts_pace, args.bc_en or BACKCHANNEL_EN, args.bc_hi or BACKCHANNEL_HI)
        return 0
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
    ap.add_argument("--backchannels-only", action="store_true", help="render only the short 'mm-hmm' clips")
    ap.add_argument("--bc-en", action="append", help="English backchannel (repeatable)")
    ap.add_argument("--bc-hi", action="append", help="Hinglish backchannel (repeatable)")
    ap.add_argument("--en", action="append", help="English hold line (repeatable)")
    ap.add_argument("--hi", action="append", help="Hinglish hold line (repeatable)")
    sys.exit(asyncio.run(main(ap.parse_args())))
