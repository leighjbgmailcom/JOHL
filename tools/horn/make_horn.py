#!/usr/bin/env python3
"""Makes the JOHL end-of-game horn from scratch: audio/horn.mp3.

    python3 tools/horn/make_horn.py

Nothing is sampled or downloaded. The sound is built here out of plain
sine waves, so the league owns it outright: no licence, no credit needed.

It's tuned to match the horn on the Movember special: one low, steady
B-flat (about 119 Hz) held for 1.2 seconds, full on almost at once and
cut off clean, with the bright brassy band between about 1,800 and 3,100
Hz that gives an arena horn its blat. OVERTONES is the strength of each
harmonic of that note, measured off that video (the loudness around
1x, 2x, 3x ... the note); only those numbers were kept, not the sound.

Used on the site (js/horn.js) when a game goes Final, and at the end of
every Rinkside Report after Arnie's sign-off (tools/recap/add_horn.sh).
Needs python3, numpy and ffmpeg.
"""
import os, subprocess, tempfile, wave
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "audio", "horn.mp3")
SR = 44100
NOTE = 119.25     # Hz, a low B-flat
LENGTH = 1.19     # seconds, start to cut-off
ATTACK = 0.012    # seconds to full blast
RELEASE = 0.03    # seconds to silence once it's let go

# Strength of harmonics 1, 2, 3, ... (the bright band, harmonics 15 to
# 26, is as strong as the note itself). Stops just under 7 kHz.
OVERTONES = [
    0.53, 0.92, 0.30, 0.05, 0.14, 0.07, 0.07, 0.06, 0.05, 0.03,
    0.01, 0.08, 0.06, 0.15, 0.31, 0.54, 0.16, 0.79, 1.00, 0.89,
    0.44, 0.64, 0.65, 0.18, 0.41, 0.30, 0.12, 0.15, 0.14, 0.15,
    0.08, 0.08, 0.05, 0.05, 0.02, 0.11, 0.14, 0.10, 0.13, 0.09,
    0.07, 0.15, 0.20, 0.13, 0.07, 0.11, 0.13, 0.20, 0.11, 0.08,
    0.10, 0.08, 0.10, 0.13, 0.10, 0.07, 0.07, 0.06,
]


def main():
    n = int(SR * (LENGTH + RELEASE))
    t = np.arange(n) / SR
    rng = np.random.default_rng(7)
    # Dead steady, as a horn is, but with the tiny flutter of real air
    # through a reed so it doesn't sound like a test tone.
    flutter = 1 + 0.0015 * np.sin(2 * np.pi * 6.1 * t) + 0.0008 * np.sin(2 * np.pi * 13.7 * t + 1.0)
    phase = 2 * np.pi * np.cumsum(NOTE * flutter) / SR
    sig = np.zeros(n)
    for k, amp in enumerate(OVERTONES, start=1):
        if amp <= 0:
            continue
        # each overtone wobbles a little in strength on its own
        shimmer = 1 + 0.08 * np.sin(2 * np.pi * rng.uniform(2, 7) * t + rng.uniform(0, 6.3))
        sig += amp * shimmer * np.sin(k * phase + rng.uniform(0, 6.3))
    # A breath of air noise under it, in the bright band.
    noise = np.convolve(rng.standard_normal(n), np.hanning(9) / 4.5, mode="same")
    sig += 0.06 * noise * np.max(np.abs(sig))
    # Hits full volume almost at once, holds, cuts off clean.
    env = np.clip(t / ATTACK, 0, 1)
    env *= np.where(t < LENGTH, 1.0, np.clip(1 - (t - LENGTH) / RELEASE, 0, 1))
    sig *= env
    sig = sig / np.max(np.abs(sig)) * 0.89
    # The same in both ears. (Offsetting one side "for width" cancels part of
    # the bright band when it's mixed down to mono, as the recaps are.)
    stereo = (np.stack([sig, sig], 1) * 32767).astype(np.int16)

    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "horn.wav")
        with wave.open(wav, "wb") as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes(stereo.tobytes())
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", wav, "-b:a", "128k", OUT], check=True)
    print("Wrote", OUT)


if __name__ == "__main__":
    main()
