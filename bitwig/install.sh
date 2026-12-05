#!/usr/bin/env bash
# Install the Maschine MK1 controller script for Bitwig Studio and the "bitwig"
# mk1-midi profile, and switch to that profile. Re-run after editing either.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOOL="$HERE/../tools/mk1_profile.py"
SCRIPT="MaschineMK1-mk1-midi.control.js"
# Bitwig's user controller-script folder on Linux; set BITWIG_CONTROLLER_SCRIPTS
# if yours is elsewhere
SCRIPTS_DIR="${BITWIG_CONTROLLER_SCRIPTS:-$HOME/Bitwig Studio/Controller Scripts}"
DEST="$SCRIPTS_DIR/mk1-midi"

install -Dm644 "$HERE/$SCRIPT" "$DEST/$SCRIPT"
echo "Controller script installed to: $DEST/$SCRIPT"

python3 "$TOOL" install bitwig "$HERE/profile.json"

cat <<'MSG'

Next, in Bitwig Studio: Settings > Controllers > Add Controller
  Hardware Vendor: Native Instruments   Product: Maschine MK1 (mk1-midi)
  Input: Maschine MK1 MIDI Out   Output: Maschine MK1 Feedback LED Feedback In
(Restart Bitwig first if it is not listed yet.)
The pads are the note input "Maschine MK1 Pads" in a track's input chooser.
Switch profiles from the MK1 MIDI menu in the top bar or Quick Settings.
MSG
