#!/usr/bin/env bash
# Puts the horn from the Movember special (tools/recap/horn-movember.mp3,
# cut straight from that video) on the end of a Rinkside Report, 0.4
# seconds after Arnie's sign-off, the same as on the video.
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
HORN="$HERE/horn-movember.mp3"
HORN_GAP_MS=385   # milliseconds of quiet (the clip starts 25 ms before the blast) between "...the Rinkside Report." and the horn, as on the Movember video
HORN_LEVEL=2dB    # about 9 dB under Arnie's voice, as on the Movember video

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
ffmpeg -hide_banner -loglevel error -y -i "$IN" -ar 44100 -ac 1 "$TMP/speech.wav"
ffmpeg -hide_banner -loglevel error -y -i "$HORN" -af "volume=$HORN_LEVEL,adelay=${HORN_GAP_MS}:all=1" -ar 44100 -ac 1 "$TMP/horn.wav"
ffmpeg -hide_banner -loglevel error -y -i "$TMP/speech.wav" -i "$TMP/horn.wav" \
    -filter_complex "[0:a][1:a]concat=n=2:v=0:a=1" -ar 44100 -ac 1 -b:a 96k "$OUT"
