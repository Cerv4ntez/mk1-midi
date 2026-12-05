# Maschine MK1 → Mixxx

A scripted controller mapping for Mixxx 2.4 (also meant to work on 2.5), for the MK1
running under the mk1-midi daemon: four decks, hotcues, samplers, loops, EQ, filter and
effect units.

> **Untested in Mixxx.** It was written against Mixxx 2.4's controller API and control
> names (checked in Mixxx's source and manual), but has not yet been run in Mixxx.
> Reports welcome.

## Install

```bash
./install.sh     # installs the mapping and switches to the "mixxx" profile
```

It copies [Maschine_MK1_mk1-midi.midi.xml](Maschine_MK1_mk1-midi.midi.xml) and
[Maschine-MK1-mk1-midi-scripts.js](Maschine-MK1-mk1-midi-scripts.js) to
`~/.mixxx/controllers/` (and to `~/.var/app/org.mixxx.Mixxx/.mixxx/controllers/` if the
Flatpak is installed).

Then in Mixxx: **Preferences → Controllers**. Pick **MIDI Out** in the list on the left
(on Linux Mixxx shows only the ALSA port name, not `Maschine MK1`; restart Mixxx if it is
missing), tick **Enabled**, choose **Maschine MK1 (mk1-midi)** under *Load Mapping*, and
click **OK**.

The `mixxx` profile ([profile.json](profile.json)) turns on MIDI mode at startup, makes
the groups send CCs on channel 1, switches the knobs to relative (64 ± steps, so nothing
jumps when you change deck), pins the default CC numbers and pad notes (pad 1 = note 36),
leaves every button momentary (the script sees press and release) and labels the
softkeys and knobs on the screens.

## LED feedback

The script sends LED values (the button's CC, the pad's note) as described in the main
README, but **with the current port names they do not reach the MK1**. Mixxx 2.4/2.5 use
PortMidi, which on Linux names devices by ALSA port name only, and Mixxx pairs an input
with an output only when their names match (equal, `X in`/`X out`, `X MIDI 1`, …). The
daemon's ports are `MIDI Out` and `LED Feedback In`, which do not pair, and Mixxx ignores
output-only devices. Everything else works without LEDs; the LEDs will work once the
daemon offers an input/output pair with matching port names.

## Layout

"Deck" is the current deck, chosen with groups A–D. SHIFT is a modifier; SHIFT+CONTROL
stays mk1-midi's MIDI-mode hotkey, so CONTROL is not mapped. LEDs are listed for when
feedback works.

| Control | Does | SHIFT + control | LED |
|---|---|---|---|
| Groups A–D | select deck 1–4 | | current deck bright, other playing decks half |
| Groups E–H | effect unit 1–4 on/off for the deck | | on while assigned |
| Pads 1–8 | hotcue 1–8: set if empty, else jump (previews while held when stopped) | clear the hotcue | half: set, bright: active |
| Pads 9–16 | sampler 1–8: load the selected track if empty, else play from its cue | stop if playing, else eject | half: loaded, bright: playing |
| Knob 1 / 2 / 3 | EQ high / mid / low | fine | |
| Knob 4 | quick effect (filter) | fine | |
| Knob 5 | pregain | fine | |
| Knob 6 | deck volume | fine | |
| Knob 7 | pitch (clockwise = faster) | fine | |
| Knob 8 | crossfader | fine | |
| Volume knob | main gain | fine | |
| Tempo knob | move through the library | by page | |
| Swing knob | headphone cue/main mix | fine | |
| Play | play / pause | | `play_indicator` |
| Restart | cue (CDJ cue, press and release) | | `cue_indicator` |
| Step ◀ / ▶ | beatjump back / forward | | |
| Grid | sync lock on/off | beat sync once | sync on |
| Rec | recording on/off | | bright: recording, half: starting |
| Erase | reset the deck's EQs and filter | eject the deck (only while stopped) | |
| Mute | headphone cue (PFL) | | on |
| Solo | keylock | | on |
| Browse | load the selected track into the deck | "go to item" (expand a sidebar item / jump to the tracks) | |
| Navigate ◀ / ▶ | library focus back / forward | | |
| Softkeys 1–4 | beatloop 1 / 2 / 4 / 8 beats on/off | | loop of that size active |
| Softkey 5 / 6 | loop halve / double | | |
| Softkey 7 | reloop (loop on/off) | | loop active |
| Softkey 8 | quantize on/off | | on |
| Note Repeat | reverse roll (censor) while held | | |

"Fine" divides the knob's step by 8. A 0–1 control takes about one knob turn end to end
(128 ticks), the pitch about four. The script raises Mixxx's deck count to 4 and its
sampler count to 8 if they are lower.

Unused: Select, Duplicate, Navigate, Pad Mode, Pattern, Scene, Step, Sampling, Auto
Write, Snap, Control.

## Changing it

Edit [Maschine-MK1-mk1-midi-scripts.js](Maschine-MK1-mk1-midi-scripts.js); every input in
the XML calls a function in it (`MaschineMK1.play`, `MaschineMK1.pad`, …). Mixxx's manual,
"Mixxx Controls", lists the controls a script can read and set. Run `./install.sh` again;
Mixxx watches the script file of an active mapping and usually reloads it; if not, load
the mapping again in Preferences → Controllers. If you add buttons to the profile's `press_only` or
`toggle` lists, the script stops seeing their releases.
