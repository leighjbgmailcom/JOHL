#!/usr/bin/env bash
# Puts the league's end-of-game horn (audio/horn.mp3) on the end of a
# Rinkside Report, a second after Arnie's sign-off.
#
#   tools/recap/add_horn.sh speech.mp3 out.mp3
#
# make_audio.sh does this for you; run it by hand only on a recording
# that doesn't have the horn yet (running it twice gives two horns).
# make_arnie.py knows the horn is there (HORN_GAP_MS below must match its
# HORN_GAP) and keeps Arnie's mouth shut while it plays.
set -euo pipefail

IN=${1:?usage: add_horn.sh <speech.mp3|wav> <out.mp3>}
OUT=${2:?usage: add_horn.sh <speech.mp3|wav> <out.mp3>}
HERE=$(cd "$(dirname "$0")" && pwd)
HORN="$HERE/../../audio/horn.mp3"
HORN_GAP_MS=1000  # seconds of quiet between "...the Rinkside Report." and the horn
HORN_LEVEL=1dB    # the horn is all noise; this sits it just above Arnie's voice

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
ffmpeg -hide_banner -loglevel error -y -i "$IN" -ar 44100 -ac 1 "$TMP/speech.wav"
ffmpeg -hide_banner -loglevel error -y -i "$HORN" -af "volume=$HORN_LEVEL,adelay=${HORN_GAP_MS}:all=1" -ar 44100 -ac 1 "$TMP/horn.wav"
ffmpeg -hide_banner -loglevel error -y -i "$TMP/speech.wav" -i "$TMP/horn.wav" \
    -filter_complex "[0:a][1:a]concat=n=2:v=0:a=1" -ar 44100 -ac 1 -b:a 96k "$OUT"
