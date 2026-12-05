#!/usr/bin/env bash
# Install the Maschine MK1 Generic MIDI map for Ardour and the "ardour"
# mk1-midi profile, and switch to that profile.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOOL="$HERE/../tools/mk1_profile.py"
CONF="${XDG_CONFIG_HOME:-$HOME/.config}"
MAP="Maschine_MK1_mk1-midi.map"

# every Ardour version that has been run (ardour8, ardour9, ...), or ardour9
shopt -s nullglob
dirs=("$CONF"/ardour[0-9]*/)
shopt -u nullglob
[ ${#dirs[@]} -eq 0 ] && dirs=("$CONF/ardour9/")
for dir in "${dirs[@]}"; do
    install -Dm644 "$HERE/$MAP" "${dir}midi_maps/$MAP"
    echo "MIDI map installed to: ${dir}midi_maps/$MAP"
done

python3 "$TOOL" install ardour "$HERE/profile.json"

cat <<'MSG'

Next, in Ardour: Edit > Preferences > Control Surfaces
  enable "Generic MIDI", then double-click it (or click "Show Protocol Settings"):
  Incoming MIDI on: Maschine MK1 MIDI Out   Outgoing MIDI on: Maschine MK1 Feedback LED Feedback In
  MIDI Bindings: "Maschine MK1 (mk1-midi)"   tick "Enable Feedback"
For the pads, connect "Maschine MK1 MIDI Out" to a MIDI track's input as usual.
Switch profiles from the MK1 MIDI menu in the top bar or Quick Settings.
MSG
