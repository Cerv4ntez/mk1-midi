#!/usr/bin/env bash
# Install the Maschine MK1 controller mapping for Mixxx and the "mixxx"
# mk1-midi profile, and switch to that profile.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOOL="$HERE/../tools/mk1_profile.py"
FILES=("Maschine_MK1_mk1-midi.midi.xml" "Maschine-MK1-mk1-midi-scripts.js")

# Mixxx 2.4/2.5 on Linux keep user mappings in ~/.mixxx/controllers/; the
# Flatpak keeps its ~/.mixxx under ~/.var/app/org.mixxx.Mixxx/.
dirs=("$HOME/.mixxx/controllers/")
[ -d "$HOME/.var/app/org.mixxx.Mixxx" ] && dirs+=("$HOME/.var/app/org.mixxx.Mixxx/.mixxx/controllers/")
for dir in "${dirs[@]}"; do
    for f in "${FILES[@]}"; do
        install -Dm644 "$HERE/$f" "$dir$f"
    done
    echo "Mapping installed to: $dir"
done

python3 "$TOOL" install mixxx "$HERE/profile.json"

cat <<'MSG'

Next, in Mixxx: Preferences > Controllers
  pick "MIDI Out" in the list on the left (Mixxx shows ALSA port names only;
  restart Mixxx if it is missing), tick "Enabled", choose the mapping
  "Maschine MK1 (mk1-midi)" under Load Mapping, and click OK.
The LEDs stay dark for now: Mixxx cannot pair the "LED Feedback In" output with
the "MIDI Out" input (see "LED feedback" in mixxx/README.md).
Switch profiles from the MK1 MIDI menu in the top bar or Quick Settings.
MSG
