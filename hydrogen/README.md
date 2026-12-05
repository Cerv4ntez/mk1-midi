# Maschine MK1 → Hydrogen

Sets up Hydrogen 1.2 for the MK1 running under the mk1-midi daemon: the pads play the
drumkit, the knobs mix it and the buttons run patterns and the transport.

## Install

Quit Hydrogen first: it rewrites its settings file when it quits.

```bash
./install.sh     # writes Hydrogen's MIDI settings and switches to the "hydrogen" profile
```

In `~/.hydrogen/hydrogen.conf` the installer:
- sets the MIDI input to `MIDI Out` and the feedback output to `LED Feedback In`, on all
  channels, with feedback on (ALSA MIDI driver; with another driver, pick the ports in
  **Preferences → MIDI System**);
- adds the mapping below to **Preferences → MIDI System → MIDI Actions**. Other mappings
  stay, except ones on the same CC numbers.

It backs the file up first, once, as `hydrogen.conf.pre-mk1`.

The `hydrogen` profile ([profile.json](profile.json)) turns on MIDI mode at startup, makes
the groups send CCs, keeps pad 1 on note 36 (Hydrogen's first instrument) and pins the
default CC numbers. It also sets:
- **Absolute knobs.** Hydrogen's relative volume actions only understand single steps.
- **Press-only buttons** for everything mapped below. Hydrogen runs an action for every
  message, so a normal button (127 on press, 0 on release) would toggle twice.

## Layout

Instruments and patterns are counted in Hydrogen's order, from the top.

| Control | Does |
|---|---|
| Pads 1–16 | play instruments 1–16 |
| Knobs 1–8 | volume of instruments 1–8 |
| Volume knob | master volume |
| Tempo knob | tempo, 1 BPM per step |
| Softkeys 1–8 | mute instruments 1–8 (lit while muted) |
| Groups A–H | select pattern 1–8 |
| Navigate ◀ / ▶ | previous / next pattern |
| Play | play / stop (back to the start) |
| Restart | stop and go to the start |
| Step ◀ / ▶ | previous / next bar |
| Rec | record on/off |
| Grid | metronome on/off (lit while on) |
| Erase | undo |

The knobs send absolute values (0–127), so a volume jumps to the knob's position the
first time you turn it. The tempo knob moves the tempo one step per value, so it stops
at either end of that range.

To change the mapping, edit `MAPPING` in [apply_hydrogen_config.py](apply_hydrogen_config.py)
(Hydrogen's actions are listed in **Preferences → MIDI System → MIDI Actions**) and run
`./install.sh` again with Hydrogen closed. Buttons for actions that toggle belong in the
profile's `press_only` list.
