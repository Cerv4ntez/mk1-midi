#!/usr/bin/env bash
# Install the Maschine MK1 tool for Renoise and the "renoise" mk1-midi profile,
# and switch to that profile.
#   ./install.sh            copy the tool into ~/.renoise/V*/Scripts/Tools/
#   ./install.sh --zip [DIR] only build com.cerv4ntez.MaschineMK1.xrnx (a zip)
#                           in DIR (default: the current directory), to drag
#                           onto Renoise
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TOOL="$HERE/../tools/mk1_profile.py"
NAME="com.cerv4ntez.MaschineMK1.xrnx"
SRC="$HERE/$NAME"
FILES=(manifest.xml main.lua)

if [ "${1:-}" = "--zip" ]; then
    out="$(cd "${2:-.}" && pwd)/$NAME"
    rm -f "$out"
    # Renoise wants the folder's contents at the top of the zip, not the folder
    (cd "$SRC" && python3 -m zipfile -c "$out" "${FILES[@]}")
    echo "Built $out - drag it onto the Renoise window to install it."
    exit 0
fi

# Tools live in ~/.renoise/V<version>/Scripts/Tools/. Install into every
# version that has one; else into the newest version folder; else nowhere.
shopt -s nullglob
dirs=("$HOME"/.renoise/V*/Scripts/Tools/)
versions=("$HOME"/.renoise/V*/)
shopt -u nullglob
if [ ${#dirs[@]} -eq 0 ] && [ ${#versions[@]} -gt 0 ]; then
    newest="$(printf '%s\n' "${versions[@]}" | sort -V | tail -n 1)"
    dirs=("${newest}Scripts/Tools/")
fi
if [ ${#dirs[@]} -eq 0 ]; then
    echo "No ~/.renoise/V*/ folder found: start Renoise once and run this again,"
    echo "or drag the folder $SRC onto the Renoise window."
else
    for dir in "${dirs[@]}"; do
        # file by file, so the tool's saved preferences.xml stays
        for f in "${FILES[@]}"; do
            install -Dm644 "$SRC/$f" "$dir$NAME/$f"
        done
        echo "Tool installed to: $dir$NAME"
    done
fi

python3 "$TOOL" install renoise "$HERE/profile.json"

cat <<'MSG'

Next, in Renoise:
  If it was running: Tools > Reload All Tools (or restart Renoise).
  Edit > Preferences > MIDI: set In Device A to the Maschine MK1 "MIDI Out"
  port so the pads play and record notes. The tool opens that port for the
  buttons and knobs, and "LED Feedback In" for the LEDs, by itself.
  Tools > Maschine MK1 > Enabled / Reconnect switch the tool on and off and
  look for the ports again.
Switch profiles from the MK1 MIDI menu in the top bar or Quick Settings.
MSG
