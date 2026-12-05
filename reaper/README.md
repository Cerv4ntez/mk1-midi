# Maschine MK1 → REAPER

A control surface script for REAPER 7 (Linux), for the MK1 running under the mk1-midi
daemon. REAPER can't load control surface plug-ins from a script, so this is a Lua
ReaScript that keeps running in the background: it reads the MK1's CCs from REAPER's MIDI
input history and lights the buttons through the feedback port. You don't need any
extension (SWS, CSI, ReaLearn).

## Install

```bash
./install.sh     # copies the script, starts it with REAPER, switches to the "reaper" profile
```

The installer copies [mk1-midi_control_surface.lua](mk1-midi_control_surface.lua) to
`~/.config/REAPER/Scripts/mk1-midi/`. It also adds a block to
`~/.config/REAPER/Scripts/__startup.lua`, which REAPER runs at startup, so the script
starts with REAPER. The block sits between `-- >>> mk1-midi` and `-- <<< mk1-midi`
marker lines. If the file doesn't exist, the installer creates it. Running the installer
again replaces only the block and leaves the rest of the file alone.

Then in REAPER, open **Options → Preferences → Audio → MIDI Inputs / MIDI Outputs**
(double-click a device to change it):

| Device | Setting |
|---|---|
| Input `Maschine MK1` · `MIDI Out` | **Enable input**, so the pads can be recorded. **Enabled for control only** is enough for the buttons and knobs. |
| Output `Maschine MK1 Feedback` · `LED Feedback In` | **Enable output**, so the buttons light |

The names depend on REAPER's MIDI backend (for example
`Midi-Bridge:Maschine MK1: MIDI Out (capture)` through PipeWire). The script finds the
devices by name: the input name contains "maschine" and "midi out", the output name
contains "led feedback". If yours are named differently, change `INPUT_MATCH` /
`OUTPUT_MATCH` at the top of the script.

Restart REAPER. You can also start the script now: **Actions → Show action list → New
action → Load ReaScript…**, pick `Scripts/mk1-midi/mk1-midi_control_surface.lua` and run
it. To stop it, run it again: in REAPER's "already running" prompt choose **Terminate
instances**. The LEDs go dark when it stops. Once the script is in the action list, you
can add it to a toolbar, where the button shows whether the script is running. It writes
the devices it found (or didn't find) to the ReaScript console.

The pads aren't handled by the script. They send notes 36–51 like any keyboard: arm a MIDI
track whose input is `MIDI Out` (or All MIDI inputs).

The `reaper` profile ([profile.json](profile.json)) turns on MIDI mode at startup, makes
the groups send CCs on channel 1, switches the knobs to relative (64 ± steps) and pins the
default CC numbers, which the script relies on. It also sets the softkey labels and the
labels of the Volume, Tempo and Swing knobs.

## Layout

"Bank" is the current bank of 8 tracks. "Selected" is the first selected track. When you
select a track, by any means, the bank changes to the one that contains it.

| Control | Press | SHIFT + press |
|---|---|---|
| Softkeys 1–6 | knob mode: FX · Volume · Pan · Send 1 · Send 2 · Track (active one lit) | |
| Softkeys 7 / 8 | previous / next page: FX parameter page (FX mode), selected track (Track mode), bank (other modes) | FX mode: previous / next FX in the chain |
| Knobs 1–8 | FX: parameters 1–8 of the page · Volume / Pan / Send 1 / Send 2: bank tracks 1–8 · Track: selected track volume, pan, sends 1–6 | fine steps |
| Volume knob | master volume (0.5 dB steps) | 0.1 dB steps |
| Tempo knob | tempo (1 BPM steps) | 0.1 BPM steps |
| Swing knob | selected track pan | fine steps |
| Groups A–H | select track 1–8 of the bank (dim = exists, bright = selected) | go to bank A–H (tracks 1–8, 9–16, …; bright = current bank) |
| Play | play / stop (lit while playing) | pause |
| Restart | go to project start | go to project end |
| Rec | record on/off (lit while recording) | |
| Grid | metronome on/off (lit while on) | |
| Step ◀ / ▶ | previous / next marker (or project start / end) | |
| Erase | undo | redo |
| Mute / Solo / Select | mute / solo / record-arm the selected track (lit while on) | |
| ◀ / ▶ (by Browse) | select the previous / next track | previous / next bank |
| Pattern | loop (repeat) on/off (lit while on) | |
| Scene | add a marker at the play position (or the edit cursor when stopped) | |
| Duplicate | duplicate the selected items | |

FX mode controls the FX whose window has focus, if it belongs to the selected track.
Otherwise it controls the first FX of the selected track (SHIFT + softkey 7/8 picks
another one). In the volume knob modes, turning a fader below −90 dB sets it to −inf, and
it stops at +12 dB.

Not mapped: Control (SHIFT + CONTROL is the mk1-midi hotkey), Navigate, Keyboard (Pad Mode),
Step, Browse, Sampling, AutoWrite, Snap, Note Repeat. They still send their CCs, so you
can bind them in REAPER's action list (**Learn**).

## Changing it

Edit the script and run `./install.sh` again, then restart the script. The settings at
the top hold the device names, knob step sizes, LED levels and the action command IDs.
The layout is in `on_press`, `on_knob` and `page`, the LEDs in `update_leds`. REAPER's
API is documented under **Help → ReaScript documentation**.

To remove it, delete the block between the `mk1-midi` marker lines in
`~/.config/REAPER/Scripts/__startup.lua` and the `Scripts/mk1-midi` folder.

## Notes and limitations

- The script runs on REAPER's deferred loop, about 30 times a second. A button or knob
  can therefore react up to roughly 30 ms late, and REAPER may run it less often while
  busy. It handles every event in order, so fast knob turns aren't lost.
- If the input is fully enabled (not "control only"), an armed MIDI track whose input is
  `MIDI Out` or All MIDI inputs records the button and knob CCs along with the pads.
  To keep only the pads, add REAPER's **JS: MIDI Note Filter** as the track's input FX.
  Set Lowest Key to 36 and Highest Key to 51, and leave "Other events (CC, etc) pass
  through" on No.
- The tempo knob changes the project tempo without undo points, one for each tick would
  flood the undo history. In a project with tempo markers, it behaves like REAPER's
  tempo field.
- The Volume, Pan and Send modes always show bank tracks 1–8. The script doesn't use
  REAPER's control surface bank or follow mixer scrolling.

What was verified and what wasn't: every API function the script uses was checked
against REAPER's ReaScript documentation and found in the REAPER 7.86 binary. REAPER 7.86
embeds Lua 5.4.6, and the script passes `luac5.4 -p`. The action command IDs (40364
metronome, 40172/40173 previous/next marker, 41295 duplicate items, 40913 scroll the
selected track into view) were read from the binary's action table. The binary also showed
that REAPER runs `__startup.eel` and then `__startup.lua` at startup. The input handling and
the layout logic were run against a mock of the API. **Not yet tested live in REAPER**:
the real device names, the timing, and how the toolbar toggle and startup registration
behave.
