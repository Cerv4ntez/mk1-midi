# Maschine MK1 → Bitwig Studio

A controller script for Bitwig Studio ([MaschineMK1-mk1-midi.control.js](MaschineMK1-mk1-midi.control.js))
for the MK1 running under the mk1-midi daemon. Its layout follows the
[Ableton script](../ableton/README.md) as closely as Bitwig allows.

> **Not yet tested in Bitwig.** The script was written against the Bitwig Controller
> API (version 17, Bitwig 4.4 and later) and every call was checked against the API
> sources, but nobody has run it in Bitwig yet. Please report what doesn't work.

## Install

```bash
./install.sh     # copies the script, installs and switches to the "bitwig" profile
```

The script goes to `~/Bitwig Studio/Controller Scripts/mk1-midi/`. If your
controller-script folder is somewhere else, set `BITWIG_CONTROLLER_SCRIPTS` to it
before you run `./install.sh`.

Then in Bitwig: **Settings → Controllers → Add Controller** (restart Bitwig first if
the script is not listed yet):

| Setting | Value |
|---|---|
| Hardware Vendor | `Native Instruments` |
| Product | `Maschine MK1 (mk1-midi)` |
| Input | `Maschine MK1` · `MIDI Out` |
| Output | `Maschine MK1 Feedback` · `LED Feedback In` |

The pads reach Bitwig as the note input **Maschine MK1 Pads**. Pick it (or an input
that includes it) in a track's input chooser, and arm or monitor the track as usual.
The buttons and knobs are not sent to tracks: the script handles them.

The `bitwig` profile ([profile.json](profile.json)) sets these, only while it is
active. Your own settings stay as they are; pick **None** (or another profile) in the
MK1 MIDI menu to get them back:
- **MIDI mode on at startup.**
- **Groups send CCs** on channel 1. They no longer switch MIDI channels.
- **Relative knobs**, so a parameter never jumps when you change device, page or mode.
- **Pads from note 36** (pad 1, bottom left).
- **Softkey labels** on the left display, and labels for the Volume, Tempo and Swing knobs.
- **The default CC numbers**, which the script relies on.

## Layout

"Bank" is the current page of 8 tracks; "selected" is the track selected in Bitwig.
The pads light while hit (mk1-midi does that itself).

| Control | Press | SHIFT + press |
|---|---|---|
| Group A–H | select track 1–8 of the bank (lit dim if the track exists, bright if selected) | jump to bank A–H (tracks 1–8, 9–16, …) |
| Softkeys 1–6 | knob mode: Device · Volume · Pan · Send A · Send B · Track (active mode lit) | |
| Softkeys 7/8 | previous/next page: remote-controls page in Device mode, selected track in Track mode, bank of 8 tracks in the mixer modes | |
| Knobs 1–8 | Device: the selected device's remote controls · Volume / Pan / Send A / Send B: bank tracks 1–8 · Track: volume, pan, sends 1–6 of the selected track | |
| Volume knob | master volume | |
| Tempo knob | tempo (0.5 BPM steps) | fine tempo (0.05 BPM steps) |
| Swing knob | groove shuffle amount | |
| Play | play / stop (lit while playing) | continue playback |
| Restart | restart from the play-start position | arranger loop on/off (Restart lit while on) |
| Rec | arranger record (lit) | clip launcher overdub |
| Erase | undo | redo |
| Grid | metronome (lit) | tap tempo |
| Step ◀ / ▶ | rewind / fast-forward | previous / next cue marker |
| `<` / `>` (by Browse) | previous / next device | previous / next remote-controls page |
| Mute / Solo / Select | mute / solo / arm the selected track (lit) | |
| Duplicate | duplicate (what Bitwig's Duplicate command does in the focused panel) | |
| Keyboard (Pad Mode) | new instrument track after the selected one | new audio track |
| Pattern | stop the selected track's clips (lit while it plays a clip) | previous scene |
| Scene | launch the current scene | next scene |
| Navigate | show/hide the device panel | show/hide the mixer |
| Step | show/hide the note editor | |
| Browse | show/hide the browser | |
| Snap | next panel layout (Arrange, Mix, Edit) | |
| AutoWrite | arranger automation write (lit) | |
| Note Repeat | hold for note repeat (lit) | cycle rate (1/16, 1/8, 1/32, 1/16T, 1/8T) |

"Current scene" starts at the first scene; SHIFT + Pattern / Scene move it. Note
repeat uses Bitwig's note-input arpeggiator in its "all" mode, so every held pad
repeats.

Not mapped: Control (SHIFT + CONTROL is mk1-midi's MIDI-mode hotkey) and Sampling.

Differences from the Ableton script: Bitwig has no session/arrangement toggle, so
Snap cycles panel layouts; Step ◀ / ▶ wind the transport instead of selecting
scenes; the selected track is not armed automatically; the pads don't show
drum-pad contents. The Swing knob changes the groove's shuffle amount, which you
hear only while Bitwig's groove is enabled.

## Changing it

Edit the constants (step sizes, note-repeat rates, LED levels) or the handlers in
[MaschineMK1-mk1-midi.control.js](MaschineMK1-mk1-midi.control.js) and run
`./install.sh` again, then switch the controller off and on in Settings →
Controllers (or restart Bitwig). The script is plain ES5 JavaScript. If you change a CC in
the profile, change it in the script too. The API reference is in Bitwig under
**Help → Documentation → Developer Resources**.
