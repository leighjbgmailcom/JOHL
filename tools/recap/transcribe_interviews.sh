#!/usr/bin/env bash
# Writes out what the players said in their post-game interviews.
#
#   tools/recap/transcribe_interviews.sh links.json out_dir
#
# links.json is the result of  select private.interview_links('YYYY-MM-DD');
# saved to a file: [ {"id": 12, "url": "https://..."}, ... ]. Each clip is
# downloaded, turned into 16 kHz mono WAV with ffmpeg, and written out by
# Whisper (base.en) running here with sherpa-onnx -- free, nothing is sent
# to an outside speech service. One text file per clip: out_dir/<id>.txt.
#
# The speech engine and model are downloaded from their GitHub releases
# the first time, into $RECAP_ASR_CACHE (default ~/.cache/johl-asr,
# about 250 MB). Needs curl, tar, ffmpeg and python3.
set -euo pipefail

LINKS=${1:?usage: transcribe_interviews.sh <links.json> <out_dir>}
OUT=${2:?usage: transcribe_interviews.sh <links.json> <out_dir>}

CACHE=${RECAP_ASR_CACHE:-$HOME/.cache/johl-asr}
ENGINE_VERSION=1.12.14
ENGINE=sherpa-onnx-v$ENGINE_VERSION-linux-x64-static
MODEL=sherpa-onnx-whisper-base.en

mkdir -p "$CACHE" "$OUT"
if [ ! -x "$CACHE/$ENGINE/bin/sherpa-onnx-offline" ]; then
    echo "Downloading the speech engine..." >&2
    curl -sSL -o "$CACHE/engine.tar.bz2" "https://github.com/k2-fsa/sherpa-onnx/releases/download/v$ENGINE_VERSION/$ENGINE.tar.bz2"
    tar xjf "$CACHE/engine.tar.bz2" -C "$CACHE" && rm "$CACHE/engine.tar.bz2"
fi
if [ ! -f "$CACHE/$MODEL/base.en-encoder.int8.onnx" ]; then
    echo "Downloading the speech model..." >&2
    curl -sSL -o "$CACHE/model.tar.bz2" "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$MODEL.tar.bz2"
    tar xjf "$CACHE/model.tar.bz2" -C "$CACHE" && rm "$CACHE/model.tar.bz2"
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
M="$CACHE/$MODEL"

python3 -I -c '
import json, sys
for item in json.load(open(sys.argv[1])):
    if item.get("url"):
        print(int(item["id"]), item["url"])
' "$LINKS" | while read -r id url; do
    curl -sSL -o "$WORK/$id.clip" "$url" || { echo "$id: download failed" >&2; continue; }
    ffmpeg -hide_banner -loglevel error -y -i "$WORK/$id.clip" -ar 16000 -ac 1 "$WORK/$id.wav" \
        || { echo "$id: could not read the audio" >&2; continue; }
    "$CACHE/$ENGINE/bin/sherpa-onnx-offline" \
        --whisper-encoder="$M/base.en-encoder.int8.onnx" \
        --whisper-decoder="$M/base.en-decoder.int8.onnx" \
        --tokens="$M/base.en-tokens.txt" \
        --num-threads=2 "$WORK/$id.wav" 2>&1 \
      | python3 -I -c '
import json, sys
for line in sys.stdin:
    line = line.strip()
    if line.startswith("{") and "\"text\"" in line:
        print(json.loads(line)["text"].strip())
        break
' > "$OUT/$id.txt"
    echo "$id: $(wc -w < "$OUT/$id.txt") words"
done
