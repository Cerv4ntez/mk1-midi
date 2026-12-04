#!/usr/bin/env bash
# Install the Maschine_MK1_Linux Remote Script and apply the matching mk1-midi
# settings. Re-run after editing either; restart Live afterwards.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
USER_LIB="${ABLETON_USER_LIBRARY:-$HOME/Music/Ableton/User Library}"
DEST="$USER_LIB/Remote Scripts/Maschine_MK1_Linux"
CFG="${XDG_CONFIG_HOME:-$HOME/.config}/mk1-midi/config.json"

mkdir -p "$DEST"
rm -rf "$DEST/__pycache__"
rm -f "$DEST/"*.py   # drop modules removed/renamed in the repo
cp "$HERE/Maschine_MK1_Linux/"*.py "$DEST/"
echo "Remote Script installed to: $DEST"

if [ -f "$CFG" ] && [ ! -f "$CFG.pre-ableton" ]; then
    cp "$CFG" "$CFG.pre-ableton"
    echo "Backed up mk1-midi config to: $CFG.pre-ableton"
fi

# Merge our overrides into the running daemon's config (it saves it to disk).
python3 "$HERE/apply_mk1_config.py" "$HERE/mk1-midi-ableton.json"

cat <<'MSG'

Next, in Live: Settings > Link, Tempo & MIDI
  Control Surface: Maschine_MK1_Linux   Input: MIDI Out   Output: LED Feedback In
  MIDI Ports: "MIDI Out" input: Track + Remote on; "LED Feedback In" output: Remote on
(Restart Live first if the script is not listed yet.)
MSG
