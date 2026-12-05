#!/usr/bin/env python3
"""Point Hydrogen's MIDI input/feedback at mk1-midi and add the Maschine MK1
mapping to hydrogen.conf. Hydrogen rewrites that file when it quits, so this
refuses to run while Hydrogen is open. Other MIDI mappings are kept."""
import os
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

CONF = Path(os.environ.get('HYDROGEN_CONF') or Path.home() / '.hydrogen' / 'hydrogen.conf')
BACKUP = CONF.with_name(CONF.name + '.pre-mk1')

# CC -> (action, parameter). CCs are mk1-midi's defaults, pinned by the
# "hydrogen" profile; instruments and patterns count from 0.
MAPPING = {
    **{14 + i: ('STRIP_VOLUME_ABSOLUTE', i) for i in range(8)},      # knobs 1-8
    7: ('MASTER_VOLUME_ABSOLUTE', 0),                               # volume knob
    22: ('BPM_CC_RELATIVE', 1),                                     # tempo knob
    **{102 + i: ('STRIP_MUTE_TOGGLE', i) for i in range(8)},        # softkeys 1-8
    **{52 + i: ('SELECT_NEXT_PATTERN', i) for i in range(8)},       # groups A-H
    110: ('STOP', 0),                                               # restart
    111: ('<<_PREVIOUS_BAR', 0),                                    # step left
    112: ('>>_NEXT_BAR', 0),                                        # step right
    113: ('TOGGLE_METRONOME', 0),                                    # grid
    114: ('PLAY/STOP_TOGGLE', 0),                                   # play
    115: ('RECORD/STROBE_TOGGLE', 0),                               # rec
    116: ('UNDO_ACTION', 0),                                        # erase
    89: ('SELECT_NEXT_PATTERN_RELATIVE', -1),                       # navigate left
    90: ('SELECT_NEXT_PATTERN_RELATIVE', 1),                        # navigate right
}

MIDI_DRIVER = {
    'port_name': 'MIDI Out',                # pads and controls from mk1-midi
    'output_port_name': 'LED Feedback In',  # mute/metronome state back to the LEDs
    'channel_filter': '-1',                 # all channels
    'enable_midi_feedback': 'true',
}


def hydrogen_running():
    try:
        return subprocess.run(['pgrep', '-x', 'hydrogen'], capture_output=True).returncode == 0
    except FileNotFoundError:
        print('Note: pgrep is not installed, so this cannot check whether Hydrogen is '
              'running. Make sure it is closed.')
        return False


def set_child(parent, tag, text):
    node = parent.find(tag)
    if node is None:
        node = ET.SubElement(parent, tag)
    node.text = text


def main():
    if hydrogen_running():
        sys.exit('Quit Hydrogen first: it overwrites hydrogen.conf when it exits.')
    if not CONF.exists():
        sys.exit(f'{CONF} not found: start Hydrogen once, quit it, then run this again.')
    try:
        tree = ET.parse(CONF)
    except ET.ParseError as e:
        sys.exit(f'Cannot read {CONF}: {e}')
    root = tree.getroot()

    driver = root.find('./audio_engine/midi_driver')
    if driver is None:
        sys.exit(f'{CONF} has no audio_engine/midi_driver section; is it from Hydrogen 1.2?')
    name = driver.findtext('driverName', '')
    if name != 'ALSA':
        print(f'Note: Hydrogen\'s MIDI driver is "{name}", not ALSA. The port names set here '
              'are ALSA ones; pick the ports by hand in Preferences > MIDI System.')
    for tag, text in MIDI_DRIVER.items():
        set_child(driver, tag, text)

    events = root.find('midiEventMap')
    if events is None:
        events = ET.SubElement(root, 'midiEventMap')
    for event in list(events):
        if event.find('ccEvent') is not None and \
                event.findtext('eventParameter', '').strip().isdigit() and \
                int(event.findtext('eventParameter')) in MAPPING:
            events.remove(event)        # ours replace whatever used these CCs
    for cc, (action, param) in sorted(MAPPING.items()):
        event = ET.SubElement(events, 'midiEvent')
        for tag, text in (('ccEvent', 'CC'), ('eventParameter', str(cc)), ('action', action),
                          ('parameter', str(param)), ('parameter2', '0'), ('parameter3', '0')):
            ET.SubElement(event, tag).text = text
    ET.indent(events, space=' ', level=1)

    if not BACKUP.exists():
        shutil.copyfile(CONF, BACKUP)
        print(f'Backed up Hydrogen\'s settings to: {BACKUP}')
    tmp = CONF.with_suffix('.tmp')
    tree.write(tmp, encoding='UTF-8', xml_declaration=True)
    with open(tmp, 'a') as f:
        f.write('\n')
    tmp.replace(CONF)
    print(f'Hydrogen MIDI settings and Maschine MK1 mapping written to: {CONF}')


if __name__ == '__main__':
    main()
