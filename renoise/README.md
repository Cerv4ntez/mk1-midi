# Maschine MK1 → Renoise

A Renoise tool for the MK1 running under the mk1-midi daemon: the pads play and record
notes, the knobs edit the selected device, and the buttons run the transport, edit mode,
loops and track selection, with LED feedback.

> **Not tested in Renoise yet.** The tool was written against the Renoise Lua API 6.1
> definitions ([renoise/xrnx](https://github.com/renoise/xrnx)), checked for syntax, and
> run against a mock of the API, but not inside Renoise. Please report what does not work.

It needs Renoise 3.4 or newer (API 6.1) and runs on Linux, where mk1-midi runs.

## Install

```bash
./install.sh     # copies the tool to ~/.renoise/V*/Scripts/Tools/ and switches to the "renoise" profile
```

The tool goes into every `~/.renoise/V<version>/Scripts/Tools/` folder that exists, or
into the newest version folder. If Renoise has never been started, start it once and run
the installer again, or drag the `com.cerv4ntez.MaschineMK1.xrnx` folder onto the Renoise
window. `./install.sh --zip [DIR]` builds a zipped `com.cerv4ntez.MaschineMK1.xrnx` file
instead, which can also be dragged onto Renoise.

Then in Renoise (use **Tools → Reload All Tools** if it was running):

| Where | Setting |
|---|---|
| Edit → Preferences → MIDI | **In Device A**: the `Maschine MK1` · `MIDI Out` port, so the pads play and record notes |
| Tools → Maschine MK1 → Enabled | on (default); switches the tool on and off, remembered |
| Tools → Maschine MK1 → Reconnect | looks for the ports again |

The tool opens `Maschine MK1` · `MIDI Out` (for buttons and knobs) and `Maschine MK1
Feedback` · `LED Feedback In` (for the LEDs) by itself, matching the names Renoise lists,
and opens them again when MIDI devices come and go (for example when mk1-midi restarts).
Messages appear in Renoise's status bar. The pads are not handled by the tool: the Renoise
API states that a port opened by a tool still reaches Renoise's own MIDI input, and the
other way round, so the same port serves both.

Renoise's MIDI input also receives the knob and button CCs. If Renoise records or plays
them where you don't want them, untick controller messages in **Preferences → MIDI →
Record and Play Filters** (Renoise's manual says those filters only apply to recording
into patterns and to playback). Not tried yet; if the tool stops reacting afterwards,
undo it.

The `renoise` profile ([profile.json](profile.json)) turns on MIDI mode at startup, makes
the groups send CCs on channel 1, keeps pad 1 on note 36, switches the knobs to relative
(64 ± steps, so nothing jumps) and pins the default CC numbers, which the tool expects.
Buttons send 127 on press and 0 on release; the tool acts on the press.

## Layout

"Selected" means selected in Renoise. SHIFT is a modifier; SHIFT+CONTROL stays the
mk1-midi hotkey, so CONTROL is not mapped.

| Control | Does | LED |
|---|---|---|
| Pads 1–16 | notes 36–51 through Renoise's MIDI input | lit when hit |
| Knobs 1–8 | parameters 1–8 of the selected track device (SHIFT = fine) | |
| Volume knob | master track volume, 0.5 dB per step (SHIFT = 0.1 dB) | |
| Tempo knob | BPM, 1 per step (SHIFT = 0.1) | |
| Swing knob | edit step, 0–64 | |
| Groups A–H | select track 1–8 of the bank holding the selected track (SHIFT: jump to bank A–H, i.e. tracks 1, 9, 17, …) | selected track bright, other tracks of its bank of 8 dim |
| Play | play / stop | playing |
| Restart | play the current pattern from its first line | |
| Rec | edit mode on/off | edit mode |
| Grid | metronome on/off | metronome |
| Step ◀ / ▶ | previous / next position in the pattern sequence | |
| Erase | undo (SHIFT: redo) | |
| Mute / Solo | mute / solo the selected track (not the master) | muted / soloed |
| Select | follow player on/off | follow |
| Navigate ◀ / ▶ | previous / next track | |
| Pattern / Scene | previous / next instrument | |
| Softkey 1 | pattern loop on/off | on |
| Softkey 2 | block loop on/off | on |
| Softkey 3 | record quantize on/off | on |
| Softkey 4 | metronome precount on/off | on |
| Softkeys 5 / 6 | octave down / up | |
| Softkeys 7 / 8 | edit step down / up | |

Notes:
- Tracks are counted as Renoise lists them, so group tracks, the master and send tracks
  count too. A group button for a track that doesn't exist does nothing.
- Knobs 1–8 follow the device selected in the track's DSP chain. If its parameter list
  starts with the Active (bypass) switch, it is skipped, so knob 1 is the first real
  parameter. Stepped parameters move one step per knob step.
- Which note pad 1 writes depends on how Renoise maps incoming MIDI notes (and whether it
  applies the current octave to MIDI keyboards). To move the pads, change
  `pads.base_note` in [profile.json](profile.json) and run `./install.sh` again.
- The block loop LED is polled about ten times a second (API 6.1 has no notifier for it).

## Changing it

Edit [main.lua](com.cerv4ntez.MaschineMK1.xrnx/main.lua): the CC numbers are at the top,
the button actions in `ACTIONS` and the LEDs in `led_states`. If you change the screen
labels or CC numbers, edit [profile.json](profile.json) to match. Run `./install.sh` again
and use **Tools → Reload All Tools** in Renoise. The API reference is at
<https://github.com/renoise/xrnx> (`definitions/library/renoise/`).
