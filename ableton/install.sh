#!/usr/bin/env bash
# Install the Maschine_MK1_Linux Remote Script and the "ableton" mk1-midi
# profile, and switch to that profile. Re-run after editing either; restart
# Live afterwards.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOOL="$HERE/../tools/mk1_profile.py"
USER_LIB="${ABLETON_USER_LIBRARY:-$HOME/Music/Ableton/User Library}"
DEST="$USER_LIB/Remote Scripts/Maschine_MK1_Linux"
CFG="${XDG_CONFIG_HOME:-$HOME/.config}/mk1-midi/config.json"

mkdir -p "$DEST"
rm -rf "$DEST/__pycache__"
rm -f "$DEST/"*.py   # drop modules removed/renamed in the repo
cp "$HERE/Maschine_MK1_Linux/"*.py "$DEST/"
echo "Remote Script installed to: $DEST"

# Earlier versions merged these settings into config.json itself, backing it
# up first. Put the user's own values back once: the profile carries them now.
if [ -f "$CFG.pre-ableton" ]; then
    python3 "$TOOL" restore "$CFG.pre-ableton" "$HERE/profile.json"
    mv "$CFG.pre-ableton" "$CFG.pre-ableton.restored"
fi

python3 "$TOOL" install ableton "$HERE/profile.json"

cat <<'MSG'

Next, in Live: Settings > Link, Tempo & MIDI
  Control Surface: Maschine_MK1_Linux   Input: MIDI Out   Output: LED Feedback In
  MIDI Ports: "MIDI Out" input: Track + Remote on; "LED Feedback In" output: Remote on
(Restart Live first if the script is not listed yet.)
Switch profiles from the MK1 MIDI menu in the top bar or Quick Settings.
MSG
