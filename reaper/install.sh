#!/usr/bin/env bash
# Install the mk1-midi control surface script for REAPER, make REAPER start it
# from Scripts/__startup.lua, and install and switch to the "reaper" profile.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOOL="$HERE/../tools/mk1_profile.py"
CONF="${XDG_CONFIG_HOME:-$HOME/.config}"
RES="$CONF/REAPER"                       # REAPER's resource path on Linux
SCRIPT="mk1-midi_control_surface.lua"
DEST="$RES/Scripts/mk1-midi"
STARTUP="$RES/Scripts/__startup.lua"
BEGIN="-- >>> mk1-midi control surface (added by mk1-midi reaper/install.sh)"
END="-- <<< mk1-midi control surface"

install -Dm644 "$HERE/$SCRIPT" "$DEST/$SCRIPT"
echo "Script installed to: $DEST/$SCRIPT"

# Add (or refresh) our block in __startup.lua; everything else stays as it is.
mkdir -p "$(dirname "$STARTUP")"
touch "$STARTUP"
tmp="$(mktemp "$STARTUP.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
awk -v b="$BEGIN" -v e="$END" '
    $0 == b { skip = 1; next }
    $0 == e { skip = 0; next }
    !skip
' "$STARTUP" > "$tmp"
# no blank line pile-up when the block is replaced
if [ -s "$tmp" ] && [ -n "$(tail -c1 "$tmp")" ]; then echo >> "$tmp"; fi
cat >> "$tmp" <<LUA
$BEGIN
do
  local path = reaper.GetResourcePath() .. "/Scripts/mk1-midi/$SCRIPT"
  local id = reaper.AddRemoveReaScript(true, 0, path, true)
  if id ~= 0 then reaper.Main_OnCommand(id, 0) else dofile(path) end
end
$END
LUA
chmod --reference="$STARTUP" "$tmp" 2>/dev/null || chmod 644 "$tmp"
mv "$tmp" "$STARTUP"
trap - EXIT
echo "REAPER will start it from: $STARTUP"

python3 "$TOOL" install reaper "$HERE/profile.json"

cat <<'MSG'

Next, in REAPER: Options > Preferences > Audio > MIDI Inputs / MIDI Outputs
  Input "Maschine MK1 MIDI Out": enable it ("Enable input" so the pads can be
    recorded; "Enabled for control only" is enough for the buttons and knobs).
  Output "Maschine MK1 Feedback LED Feedback In": enable it.
Then restart REAPER (or run it now: Actions > Show action list > New action >
  Load ReaScript... > Scripts/mk1-midi/mk1-midi_control_surface.lua).
For the pads, arm a MIDI track with input "MIDI Out" (or All MIDI inputs).
Switch profiles from the MK1 MIDI menu in the top bar or Quick Settings.
MSG
