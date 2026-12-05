# Maschine MK1 → Ableton Live (Linux)

A Live 12 control surface (`Maschine_MK1_Linux`) for the MK1 running under the
[mk1-midi](https://github.com/Cerv4ntez/mk1-midi) daemon.

NI's own MK1 script ([Live 11 port](https://github.com/nuno-andre/maschine-mk1))
expects the NI Controller Editor template (buttons spread across 4 MIDI channels),
which mk1-midi can't send. This script is written for mk1-midi's default CCs instead.

## Install

```bash
./install.sh     # copies the script, installs and switches to the "ableton" profile
```

Then restart Live. In **Settings → Link, Tempo & MIDI**, set:

| Control Surface | Input | Output |
|---|---|---|
| `Maschine_MK1_Linux` | `MIDI Out` | `LED Feedback In` |

Under MIDI Ports, turn on **Track + Remote** for input `MIDI Out` and **Remote** for output `LED Feedback In`.

The `ableton` profile ([profile.json](profile.json)) sets these, only while it is
active. Your own settings stay as they are; pick **None** (or another profile) in the
MK1 MIDI menu to get them back:
- **MIDI mode on at startup.**
- **Groups send CCs.** They no longer switch MIDI channels.
- **Relative knobs**, so a parameter never jumps when you change device or bank.
- **Softkey labels** on the left display.
- **The default CC numbers**, which the script relies on.

Earlier versions of the installer wrote these into `config.json` itself. If it finds
their backup (`config.json.pre-ableton`), it puts your own values back once and
renames the backup to `config.json.pre-ableton.restored`.

## Layout

The pads play the selected track, which is armed automatically. In a Drum Rack, pads with a sample light dim and the selected pad lights bright.

| Control | Press | SHIFT + press |
|---|---|---|
| Group A–H | select track 1–8 of the current page | jump to track page A–H (tracks 1–8, 9–16, …) |
| Softkeys 1–6 | knob mode: Device · Volume · Pan · Send A · Send B · Track | |
| Softkeys 7/8 | previous/next page (device parameter bank, or track page in mixer modes) | |
| Knobs 1–8 | depends on the softkey mode (Track mode: vol, pan, sends A–F of the selected track) | |
| Volume / Tempo / Swing knob | master volume / tempo (0.5 BPM steps) / global groove amount | — / fine tempo / — |
| Play | start / stop | continue from current position |
| Restart | play from start (or from loop start) | loop on/off |
| Rec | arrangement record | session record |
| Erase | undo | redo |
| Grid | metronome | tap tempo |
| `<` / `>` (transport) | previous / next scene | previous / next cue point |
| `<` / `>` (by Browse) | previous / next device | previous / next parameter bank |
| Mute / Solo / Select | mute / solo / arm the selected track | |
| Duplicate | duplicate scene | duplicate track |
| Keyboard (Pad Mode) | new MIDI track | new audio track |
| Pattern | launch the selected clip slot | stop the selected track's clips |
| Scene | launch the selected scene | stop all clips |
| Navigate | Follow on/off | |
| Control / Step / Browse | show device view / clip view / browser | |
| Snap | toggle Session / Arrangement | |
| AutoWrite | automation arm | re-enable automation |
| Sampling | Capture MIDI | |
| Note Repeat | hold for note repeat | cycle rate (1/16, 1/8, 1/32, 1/16T, 1/8T) |

SHIFT + CONTROL still toggles MIDI mode (mk1-midi hotkey).

To change step sizes or turn off auto-arm, edit the constants at the top of
`Maschine_MK1_Linux/maschine_mk1.py`, then re-run `./install.sh` and restart Live.
Script errors go to `~/.config/Ableton/Live 12.*/Log.txt`.
