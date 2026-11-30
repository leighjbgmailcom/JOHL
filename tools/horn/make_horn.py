#!/usr/bin/env python3
"""Makes the JOHL end-of-game horn from scratch: audio/horn.mp3.

    python3 tools/horn/make_horn.py

Nothing is sampled or downloaded. The sound is built here out of plain
sine waves (a low, buzzy three-note chord like an arena air horn, with a
quick swell, a short ring-out and a touch of rink echo), so the league
owns it outright: no licence, no credit needed.

Used on the site (js/horn.js) when a game goes Final, and at the end of
every Rinkside Report after Arnie's sign-off (tools/recap/make_audio.sh).
Needs python3, numpy and ffmpeg.
"""
import os, subprocess, tempfile, wave
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "audio", "horn.mp3")
SR = 44100
LENGTH = 2.6      # seconds the horn is held
RELEASE = 0.35    # ring-out after it's let go




def main():
    n = int(SR * (LENGTH + RELEASE))
    t = np.arange(n) / SR
    # The pitch blooms up into tune over the first fifth of a second, and
    # wavers a hair the whole time, the way a real compressed-air horn does.
    bloom = 1 - 0.035 * np.exp(-t / 0.07)
    waver = 1 + 0.003 * np.sin(2 * np.pi * 5.3 * t)
    chord = [(116.5, 1.0), (146.8, 0.8), (174.6, 0.65), (233.1, 0.35)]   # B-flat, D, F, B-flat
    sig = np.zeros(n)
    rng = np.random.default_rng(7)
    for f, a in chord:
        inst = f * bloom * waver * (1 + rng.uniform(-0.004, 0.004))   # a little out of tune with itself
        ph = 2 * np.pi * np.cumsum(inst) / SR
        sig += a * sum((1.0 / k ** 0.85) * (1.25 if k % 2 else 0.8) * np.sin(k * ph) for k in range(1, 28))
    # Swell in, hold, let go.
    env = np.minimum(1, t / 0.06) ** 1.5
    env *= np.where(t < LENGTH, 1.0, np.exp(-(t - LENGTH) / 0.09))
    sig *= env
    # Soften the very top so it's loud without being shrill.
    k = int(SR * 0.00012)
    sig = np.convolve(sig, np.ones(max(1, k)) / max(1, k), mode="same")
    sig = np.tanh(sig / np.max(np.abs(sig)) * 1.8)    # a bit of honk
    # Rink echo: a few quiet reflections off the far boards.
    out = sig.copy()
    for delay, gain in [(0.083, 0.28), (0.151, 0.18), (0.237, 0.12), (0.341, 0.07)]:
        d = int(SR * delay)
        out[d:] += gain * sig[:-d]
    tail = np.zeros(int(SR * 0.4))
    out = np.concatenate([out, tail])
    out = out / np.max(np.abs(out)) * 0.89
    left = out
    right = np.concatenate([np.zeros(int(SR * 0.0007)), out[:-int(SR * 0.0007)]])   # a little width
    stereo = (np.stack([left, right], 1) * 32767).astype(np.int16)

    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "horn.wav")
        with wave.open(wav, "wb") as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes(stereo.tobytes())
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", wav,
                        "-af", "lowpass=f=4200,afade=t=out:st=%.2f:d=0.3" % (LENGTH + RELEASE + 0.1), "-b:a", "128k", OUT], check=True)
    print("Wrote", OUT)


if __name__ == "__main__":
    main()
