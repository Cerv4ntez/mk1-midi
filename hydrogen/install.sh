#!/usr/bin/env bash
# Set up Hydrogen for the Maschine MK1: MIDI ports, feedback and the mapping in
# hydrogen.conf, plus the "hydrogen" mk1-midi profile, which it switches to.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOOL="$HERE/../tools/mk1_profile.py"

python3 "$HERE/apply_hydrogen_config.py"
python3 "$TOOL" install hydrogen "$HERE/profile.json"

cat <<'MSG'

Start Hydrogen: the pads play the drumkit (pad 1 = first instrument), and the
mapping is listed in hydrogen/README.md. Check Preferences > MIDI System if the
MIDI driver is not ALSA.
Switch profiles from the MK1 MIDI menu in the top bar or Quick Settings.
MSG
