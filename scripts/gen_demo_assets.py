#!/usr/bin/env python3
"""Regenerate the local demo covers and placeholder melodies in ui/.

These files are only used when the UI is opened outside Android (demo mode)
and keep the repository free of third-party audio/image assets.
"""

from __future__ import annotations

import math
import random
import struct
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UI = ROOT / "ui"
COVERS = UI / "covers"


def cover(number: int, palette: tuple[str, str, str], title: str, accent: str) -> str:
    a, b, c = palette
    rnd = random.Random(number * 97)
    petals = "".join(
        f'<ellipse cx="{rnd.randint(20, 380)}" cy="{rnd.randint(20, 380)}" '
        f'rx="{rnd.randint(6, 16)}" ry="{rnd.randint(3, 8)}" '
        f'fill="#ffffff" opacity="{rnd.uniform(0.08, 0.3):.2f}" '
        f'transform="rotate({rnd.randint(0, 180)} {rnd.randint(20, 380)} {rnd.randint(20, 380)})"/>'
        for _ in range(18)
    )
    stars = "".join(
        f'<circle cx="{rnd.randint(10, 390)}" cy="{rnd.randint(10, 390)}" '
        f'r="{rnd.uniform(0.8, 2.4):.1f}" fill="#ffffff" opacity="{rnd.uniform(0.3, 0.8):.2f}"/>'
        for _ in range(26)
    )
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
  <defs>
    <linearGradient id="bg{number}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="{a}"/>
      <stop offset="55%" stop-color="{b}"/>
      <stop offset="100%" stop-color="{c}"/>
    </linearGradient>
    <radialGradient id="moon{number}" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#fff7fd" stop-opacity=".95"/>
      <stop offset="70%" stop-color="{accent}" stop-opacity=".35"/>
      <stop offset="100%" stop-color="{accent}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="note{number}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="60%" stop-color="{accent}"/>
      <stop offset="100%" stop-color="#7df5ff"/>
    </linearGradient>
  </defs>
  <rect width="400" height="400" fill="url(#bg{number})"/>
  <circle cx="{110 + number * 45}" cy="{120 + number * 22}" r="150" fill="url(#moon{number})"/>
  <circle cx="330" cy="330" r="170" fill="{accent}" opacity=".12"/>
  <g opacity=".9">{petals}</g>
  {stars}
  <g transform="translate(200 210)">
    <circle r="96" fill="none" stroke="#ffffff" stroke-opacity=".18" stroke-width="2"/>
    <circle r="74" fill="none" stroke="#ffffff" stroke-opacity=".12" stroke-width="2" stroke-dasharray="5 9"/>
    <path d="M-22 58V-42l64-14v72a21 21 0 11-14-20V-18l-36 8v68a21 21 0 11-14-20z" fill="url(#note{number})" opacity=".92"/>
    <text x="94" y="-74" font-family="system-ui, sans-serif" font-size="30" fill="#ffffff" opacity=".85">♪</text>
    <text x="-116" y="86" font-family="system-ui, sans-serif" font-size="26" fill="#ffffff" opacity=".7">♫</text>
  </g>
  <text x="22" y="372" font-family="system-ui, sans-serif" font-size="14" letter-spacing="3"
        fill="#ffffff" opacity=".65">{title.upper()}</text>
</svg>
"""


def tone(freq: float, t: float, duration: float) -> float:
    attack = min(1.0, t / 0.025)
    release = min(1.0, (duration - t) / 0.16)
    envelope = max(0.0, min(attack, release))
    vibrato = 1.0 + 0.004 * math.sin(2 * math.pi * 5.2 * t)
    value = math.sin(2 * math.pi * freq * vibrato * t)
    value += 0.32 * math.sin(2 * math.pi * freq * 2 * t)
    value += 0.12 * math.sin(2 * math.pi * freq * 3 * t)
    return value * envelope


def write_wave(path: Path, notes: list[int], step: float = 0.38, pad_root: int = -9) -> None:
    rate = 22050
    total_seconds = len(notes) * step + 1.4
    frames = int(rate * total_seconds)
    samples = [0.0] * frames
    for index, semitone in enumerate(notes):
        freq = 440.0 * (2 ** (semitone / 12))
        start = int(index * step * rate)
        length = int((step * 1.15) * rate)
        for offset in range(length):
            if start + offset >= frames:
                break
            samples[start + offset] += 0.38 * tone(freq, offset / rate, step * 1.15)
    pad_freq = 440.0 * (2 ** (pad_root / 12))
    for frame in range(frames):
        t = frame / rate
        fade = min(1.0, t / 0.6) * min(1.0, (total_seconds - t) / 1.2)
        samples[frame] += 0.07 * math.sin(2 * math.pi * pad_freq * t) * fade
        samples[frame] += 0.04 * math.sin(2 * math.pi * pad_freq * 1.5 * t) * fade
    peak = max(1.0, max(abs(value) for value in samples))
    with wave.open(str(path), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(rate)
        output.writeframes(
            b"".join(
                struct.pack("<h", int(max(-1.0, min(1.0, value / peak * 0.92)) * 32767))
                for value in samples
            )
        )


def main() -> None:
    COVERS.mkdir(parents=True, exist_ok=True)
    covers = [
        (("#ff9be1", "#b06ad8", "#471a72"), "midnight sakura", "#ffb3ec"),
        (("#7df5ff", "#4f7df0", "#171b5c"), "neon heartbeat", "#9ae6ff"),
        (("#ffb46b", "#ff6fa5", "#5a1c66"), "sunset candy", "#ffc89b"),
        (("#a78bfa", "#5b3fd0", "#150b3d"), "glass dreams", "#c4b5fd"),
    ]
    for index, (palette, title, accent) in enumerate(covers, start=1):
        (COVERS / f"cover-{index}.svg").write_text(cover(index, palette, title, accent), encoding="utf-8")

    # Three short looping melodies, written as note offsets from A4.
    write_wave(
        UI / "demo-1.wav",
        [0, 4, 7, 12, 7, 4, 0, -3, 0, 4, 9, 12, 9, 4, 2, 0, 4, 7, 12, 16, 12, 7],
    )
    write_wave(
        UI / "demo-2.wav",
        [-5, -1, 2, 7, 2, -1, -5, -8, -5, -1, 4, 7, 4, -1, 0, 2, 7, 12, 7, 2],
        step=0.34,
        pad_root=-14,
    )
    write_wave(
        UI / "demo-3.wav",
        [-9, -5, 0, 4, 7, 4, 0, -5, -7, -3, 0, 5, 9, 5, 0, -3, 0, 4, 7, 12, 7, 4, 0, -5],
        step=0.36,
        pad_root=-16,
    )
    print("Generated covers and demo audio under", UI)


if __name__ == "__main__":
    main()
