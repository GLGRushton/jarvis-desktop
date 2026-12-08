#!/usr/bin/env sh
# Downloads openWakeWord's "hey jarvis" models (release v0.5.1) and checks their SHA-256.
#
# The models are CC BY-NC-SA 4.0 (openWakeWord's code is Apache-2.0), so they are not committed.
# The URLs and hashes must match crates/wake/src/models.rs.
#
# Usage: scripts/fetch-wake-models.sh [directory]   (default: crates/wake/models)
set -eu

dir="${1:-$(dirname "$0")/../crates/wake/models}"
base="https://github.com/dscripka/openWakeWord/releases/download/v0.5.1"
mkdir -p "$dir"

fetch() {
    name="$1"
    sum="$2"
    if [ -f "$dir/$name" ] && echo "$sum  $dir/$name" | sha256sum -c --status; then
        echo "ok      $name"
        return
    fi
    curl -fsSL --max-time 120 -o "$dir/$name.part" "$base/$name"
    if ! echo "$sum  $dir/$name.part" | sha256sum -c --status; then
        rm -f "$dir/$name.part"
        echo "SHA-256 mismatch for $name; refusing it" >&2
        exit 1
    fi
    mv "$dir/$name.part" "$dir/$name"
    echo "fetched $name"
}

fetch melspectrogram.onnx ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f
fetch embedding_model.onnx 70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f
fetch hey_jarvis_v0.1.onnx 94a13cfe60075b132f6a472e7e462e8123ee70861bc3fb58434a73712ee0d2cb
