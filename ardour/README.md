# Maschine MK1 → Ardour

A Generic MIDI binding map for Ardour 8/9, for the MK1 running under the mk1-midi daemon.

## Install

```bash
./install.sh     # installs the MIDI map and switches to the "ardour" profile
```

Then in Ardour: **Edit → Preferences → Control Surfaces**. Enable **Generic MIDI** and open
its settings (double-click it):

| Setting | Value |
|---|---|
| Incoming MIDI on | `Maschine MK1` · `MIDI Out` |
| Outgoing MIDI on | `Maschine MK1 Feedback` · `LED Feedback In` |
| MIDI Bindings | `Maschine MK1 (mk1-midi)` |
| Enable Feedback | on, so mute, solo and record arm light the buttons |

The pads are not part of the map: connect `MIDI Out` to a MIDI track's input as with
any keyboard.

The `ardour` profile ([profile.json](profile.json)) turns on MIDI mode at startup, makes
the groups send CCs, switches the knobs to relative and pins the default CC numbers.
Ardour reads relative knobs as `enc-b` (64 ± steps), so a gain never jumps when you change
bank.

## Layout

"Bank" is the current bank of 8 tracks; "selected" is the track selected in Ardour.

| Control | Does |
|---|---|
| Knobs 1–8 | gain of bank tracks 1–8 |
| Volume knob | master gain |
| Tempo knob | selected track gain |
| Swing knob | selected track pan |
| Softkeys 1–8 | mute bank tracks 1–8 (lit while muted) |
| Groups A–H | solo bank tracks 1–8 (lit while soloed) |
| Mute / Solo / Select | mute / solo / record-arm the selected track |
| Pattern / Scene | select the previous / next track |
| Navigate ◀ / ▶ | previous / next bank of 8 tracks |
| Restart | go to start |
| Step ◀ / ▶ | previous / next marker |
| Grid | loop on/off |
| Play | play / stop |
| Rec | global record on/off |
| Duplicate | add a marker at the playhead |
| Note Repeat | metronome on/off |

To change it, edit [Maschine_MK1_mk1-midi.map](Maschine_MK1_mk1-midi.map) (Ardour's
manual, "Generic MIDI Binding Maps", lists what a binding can do), run `./install.sh`
again, and pick the map again in the Generic MIDI settings.
