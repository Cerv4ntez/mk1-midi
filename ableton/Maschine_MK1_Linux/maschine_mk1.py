"""Ableton Live control surface for the Maschine MK1 on Linux.

Built for the mk1-midi daemon (github.com/Cerv4ntez/mk1-midi) with its default
CC layout, using `group_mode: "cc"` and `knobs.mode: "relative"`
(see ../mk1-midi-ableton.json). Pads are not touched by this script: their
notes (36-51, channel 1) go straight to the selected, auto-armed track.

Everything is driven from update_display() (~10 Hz): LED state and knob
mappings are recomputed and only changes are sent, which keeps the script free
of fiddly listener bookkeeping.
"""
import Live

from _Framework.ButtonElement import ButtonElement
from _Framework.ControlSurface import ControlSurface
from _Framework.EncoderElement import EncoderElement
from _Framework.InputControlElement import MIDI_CC_TYPE

try:
    from _Generic.Devices import parameter_banks, parameter_bank_names
except ImportError:  # fall back to plain chunks of 8
    parameter_banks = parameter_bank_names = None

# --- tweakables ---------------------------------------------------------------

CHANNEL = 0                 # MIDI channel 1
AUTO_ARM = True             # selected MIDI track is armed implicitly (like Push)
TEMPO_STEP = 0.5            # BPM per knob step (SHIFT: 1/10)
GROOVE_STEP = 0.01          # global groove amount per knob step
PAD_BASE_NOTE = 36          # must match pads.base_note in the mk1-midi config
NOTE_REPEAT_RATES = (('1/16', 16), ('1/8', 8), ('1/32', 32),
                     ('1/16T', 24), ('1/8T', 12))

# LED feedback values (the daemon halves them to its 0-63 range)
ON, DIM, OFF = 127, 24, 0

# --- mk1-midi default CCs ------------------------------------------------------

KNOB_CCS = (14, 15, 16, 17, 18, 19, 20, 21)
VOLUME_CC, TEMPO_CC, SWING_CC = 7, 22, 23

BUTTONS = {
    'mute': 24, 'solo': 25, 'select': 26, 'duplicate': 27,
    'navigate': 28, 'pad_mode': 29, 'pattern': 30, 'scene': 31,
    'control': 85, 'step': 86, 'browse': 87, 'sampling': 88,
    'nav_left': 89, 'nav_right': 90, 'autowrite': 118, 'snap': 119,
    'restart': 110, 'step_left': 111, 'step_right': 112, 'grid': 113,
    'play': 114, 'rec': 115, 'erase': 116, 'shift': 117,
    'note_repeat': 9,
}
SOFTKEY_CCS = (102, 103, 104, 105, 106, 107, 108, 109)
GROUP_CCS = (52, 53, 54, 55, 56, 57, 58, 59)

# knob modes on softkeys 1-6; softkeys 7/8 page (device bank or track bank)
MODES = ('device', 'volume', 'pan', 'send_a', 'send_b', 'track')
MODE_NAMES = {'device': 'Device', 'volume': 'Volume', 'pan': 'Pan',
              'send_a': 'Send A', 'send_b': 'Send B', 'track': 'Track'}


class MaschineMK1Linux(ControlSurface):

    def __init__(self, c_instance):
        super().__init__(c_instance)
        self._shift = False
        self._mode = 'device'
        self._track_bank = 0
        self._device_banks = {}         # device -> bank index (keyed by name+class)
        self._mapping_key = None
        self._sent = {}                 # (status, id) -> value
        self._armed_track = None
        self._nr_index = 0
        self._sync_failed = None   # repr of the last logged sync error
        self._callbacks = []            # keep listener lambdas alive
        with self.component_guard():
            self._buttons = {}
            for name, cc in BUTTONS.items():
                self._make_button(cc, getattr(self, '_on_' + name))
            for i, cc in enumerate(SOFTKEY_CCS):
                self._make_button(cc, lambda v, i=i: self._on_softkey(i, v))
            for i, cc in enumerate(GROUP_CCS):
                self._make_button(cc, lambda v, i=i: self._on_group(i, v))

            rel = Live.MidiMap.MapMode.relative_binary_offset
            self._knobs = [EncoderElement(MIDI_CC_TYPE, CHANNEL, cc, rel)
                           for cc in KNOB_CCS]
            self._volume_knob = EncoderElement(MIDI_CC_TYPE, CHANNEL, VOLUME_CC, rel)
            self._tempo_knob = EncoderElement(MIDI_CC_TYPE, CHANNEL, TEMPO_CC, rel)
            self._tempo_knob.add_value_listener(self._on_tempo)
            self._swing_knob = EncoderElement(MIDI_CC_TYPE, CHANNEL, SWING_CC, rel)
            self._swing_knob.add_value_listener(self._on_swing)
            self._volume_knob.connect_to(self.song().master_track.mixer_device.volume)
        self.show_message('Maschine MK1 (Linux) ready')
        self.log_message('Maschine_MK1_Linux: loaded')

    def _make_button(self, cc, callback):
        button = ButtonElement(True, MIDI_CC_TYPE, CHANNEL, cc)
        self._callbacks.append(callback)
        button.add_value_listener(callback)
        self._buttons[cc] = button

    def disconnect(self):
        self._set_implicit_arm(None)
        self._send_leds({})
        super().disconnect()

    def refresh_state(self):
        super().refresh_state()
        self._sent = {}
        self._mapping_key = None

    # --- helpers ---------------------------------------------------------------

    @property
    def _app_view(self):
        return self.application().view

    def _tracks(self):
        return list(self.song().visible_tracks)

    def _selected_track(self):
        return self.song().view.selected_track

    def _selected_device(self):
        track = self._selected_track()
        return track.view.selected_device if track else None

    def _device_key(self, device):
        ptr = getattr(device, '_live_ptr', None)
        return ptr if ptr is not None else (device.class_name, device.name)

    def _banks(self, device):
        """List of 8-tuples of parameters (None = unmapped slot)."""
        if device is None:
            return []
        if parameter_banks is not None:
            try:
                return [tuple(bank) for bank in parameter_banks(device)]
            except Exception:
                pass
        params = list(device.parameters)[1:]          # [0] is Device On
        return [tuple(params[i:i + 8]) + (None,) * (8 - len(params[i:i + 8]))
                for i in range(0, len(params), 8)] or []

    def _bank_name(self, device, index):
        if parameter_bank_names is not None:
            try:
                names = parameter_bank_names(device)
                if index < len(names):
                    return names[index]
            except Exception:
                pass
        return 'Bank %d' % (index + 1)

    def _toggle_view(self, name):
        if self._app_view.is_view_visible(name):
            self._app_view.hide_view(name)
        else:
            self._app_view.show_view(name)
            self._app_view.focus_view(name)

    @staticmethod
    def _rel(value):
        return value - 64

    # --- transport ------------------------------------------------------------

    def _on_shift(self, value):
        self._shift = value > 0

    def _on_play(self, value):
        if not value:
            return
        song = self.song()
        if song.is_playing:
            song.stop_playing()
        elif self._shift:
            song.continue_playing()
        else:
            song.start_playing()

    def _on_restart(self, value):
        if not value:
            return
        song = self.song()
        if self._shift:
            song.loop = not song.loop
            self.show_message('Loop ' + ('on' if song.loop else 'off'))
        else:
            song.current_song_time = song.loop_start if song.loop else 0.0
            if not song.is_playing:
                song.start_playing()

    def _on_rec(self, value):
        if not value:
            return
        song = self.song()
        if self._shift:
            song.session_record = not song.session_record
        else:
            song.record_mode = not song.record_mode

    def _on_grid(self, value):
        if not value:
            return
        song = self.song()
        if self._shift:
            song.tap_tempo()
        else:
            song.metronome = not song.metronome

    def _on_erase(self, value):
        if not value:
            return
        song = self.song()
        if self._shift:
            if song.can_redo:
                song.redo()
                self.show_message('Redo')
        elif song.can_undo:
            song.undo()
            self.show_message('Undo')

    def _on_step_left(self, value):
        self._step(value, -1)

    def _on_step_right(self, value):
        self._step(value, 1)

    def _step(self, value, direction):
        if not value:
            return
        song = self.song()
        if self._shift:
            (song.jump_to_next_cue if direction > 0 else song.jump_to_prev_cue)()
            return
        scenes = list(song.scenes)
        try:
            index = scenes.index(song.view.selected_scene)
        except ValueError:
            index = 0
        index = max(0, min(len(scenes) - 1, index + direction))
        song.view.selected_scene = scenes[index]

    def _on_autowrite(self, value):
        if not value:
            return
        song = self.song()
        if self._shift:
            song.re_enable_automation()
            self.show_message('Re-enable automation')
        else:
            song.session_automation_record = not song.session_automation_record

    def _on_sampling(self, value):
        if not value:
            return
        song = self.song()
        if song.can_capture_midi:
            song.capture_midi()
            self.show_message('Capture MIDI')

    # --- views ----------------------------------------------------------------

    def _on_control(self, value):
        if value:
            self._app_view.show_view('Detail/DeviceChain')
            self._app_view.focus_view('Detail/DeviceChain')

    def _on_step(self, value):
        if value:
            self._app_view.show_view('Detail/Clip')
            self._app_view.focus_view('Detail/Clip')

    def _on_browse(self, value):
        if value:
            self._toggle_view('Browser')

    def _on_snap(self, value):
        if not value:
            return
        if self._app_view.is_view_visible('Arranger'):
            self._app_view.show_view('Session')
            self._app_view.focus_view('Session')
        else:
            self._app_view.show_view('Arranger')
            self._app_view.focus_view('Arranger')

    def _on_navigate(self, value):
        if value:
            view = self.song().view
            view.follow_song = not view.follow_song
            self.show_message('Follow ' + ('on' if view.follow_song else 'off'))

    # --- devices ---------------------------------------------------------------

    def _on_nav_left(self, value):
        self._nav(value, -1)

    def _on_nav_right(self, value):
        self._nav(value, 1)

    def _nav(self, value, direction):
        if not value:
            return
        if self._shift:
            self._page_device_bank(direction)
            return
        track = self._selected_track()
        devices = list(track.devices) if track else []
        if not devices:
            return
        current = self._selected_device()
        try:
            index = devices.index(current) + direction
        except ValueError:
            index = 0
        index = max(0, min(len(devices) - 1, index))
        self.song().view.select_device(devices[index])
        self.show_message('Device: ' + devices[index].name)

    def _page_device_bank(self, direction):
        device = self._selected_device()
        if device is None:
            return
        banks = self._banks(device)
        if not banks:
            return
        key = self._device_key(device)
        bank = max(0, min(len(banks) - 1, self._device_banks.get(key, 0) + direction))
        self._device_banks[key] = bank
        self.show_message('%s: %s' % (device.name, self._bank_name(device, bank)))

    # --- selected track ---------------------------------------------------------

    def _on_mute(self, value):
        track = self._selected_track()
        if value and track != self.song().master_track:
            track.mute = not track.mute

    def _on_solo(self, value):
        track = self._selected_track()
        if value and track != self.song().master_track:
            track.solo = not track.solo

    def _on_select(self, value):
        track = self._selected_track()
        if value and track.can_be_armed:
            track.arm = not track.arm

    def _on_duplicate(self, value):
        if not value:
            return
        song = self.song()
        try:
            if self._shift:
                index = list(song.tracks).index(self._selected_track())
                song.duplicate_track(index)
                self.show_message('Duplicate track')
            else:
                index = list(song.scenes).index(song.view.selected_scene)
                song.duplicate_scene(index)
                self.show_message('Duplicate scene')
        except (ValueError, RuntimeError):
            pass

    def _on_pad_mode(self, value):
        if not value:
            return
        song = self.song()
        try:
            index = list(song.tracks).index(self._selected_track()) + 1
        except ValueError:
            index = -1
        if self._shift:
            song.create_audio_track(index)
            self.show_message('New audio track')
        else:
            song.create_midi_track(index)
            self.show_message('New MIDI track')

    def _on_pattern(self, value):
        if not value:
            return
        song = self.song()
        if self._shift:
            track = self._selected_track()
            if track in list(song.tracks):
                track.stop_all_clips()
            return
        slot = song.view.highlighted_clip_slot
        if slot is not None:
            slot.fire()

    def _on_scene(self, value):
        if not value:
            return
        song = self.song()
        if self._shift:
            song.stop_all_clips()
        else:
            song.view.selected_scene.fire_as_selected()

    def _on_note_repeat(self, value):
        try:
            repeat = self._c_instance.note_repeat
        except AttributeError:
            return
        if value and self._shift:
            # cycle the rate (applied immediately) without toggling repeat on
            self._nr_index = (self._nr_index + 1) % len(NOTE_REPEAT_RATES)
            repeat.repeat_rate = 4.0 / NOTE_REPEAT_RATES[self._nr_index][1]
            self.show_message('Note repeat ' + NOTE_REPEAT_RATES[self._nr_index][0])
            return
        if value:
            repeat.repeat_rate = 4.0 / NOTE_REPEAT_RATES[self._nr_index][1]
        # always honour the release, even with SHIFT held, so repeat never sticks
        repeat.enabled = value > 0

    # --- groups: track selection ----------------------------------------------

    def _on_group(self, index, value):
        if not value:
            return
        tracks = self._tracks()
        if self._shift:
            if index * 8 < len(tracks):
                self._track_bank = index
                self.show_message('Tracks %d-%d' % (index * 8 + 1, index * 8 + 8))
            return
        n = self._track_bank * 8 + index
        if n < len(tracks):
            self.song().view.selected_track = tracks[n]

    # --- softkeys: knob modes ----------------------------------------------------

    def _on_softkey(self, index, value):
        if not value:
            return
        if index < len(MODES):
            self._mode = MODES[index]
            self.show_message('Knobs: ' + MODE_NAMES[self._mode])
            return
        direction = -1 if index == 6 else 1
        if self._mode == 'device':
            self._page_device_bank(direction)
        else:
            count = len(self._tracks())
            last = max(0, (count - 1) // 8)
            self._track_bank = max(0, min(last, self._track_bank + direction))
            self.show_message('Tracks %d-%d' % (self._track_bank * 8 + 1,
                                                self._track_bank * 8 + 8))

    # --- tempo / swing ---------------------------------------------------------

    def _on_tempo(self, value):
        song = self.song()
        step = TEMPO_STEP / 10 if self._shift else TEMPO_STEP
        song.tempo = max(20.0, min(999.0, song.tempo + self._rel(value) * step))
        self.show_message('Tempo %.2f' % song.tempo)

    def _on_swing(self, value):
        song = self.song()
        song.groove_amount = max(0.0, min(1.3125, song.groove_amount
                                          + self._rel(value) * GROOVE_STEP))
        self.show_message('Groove amount %d%%' % round(song.groove_amount * 100))

    # --- periodic sync ---------------------------------------------------------

    def update_display(self):
        super().update_display()
        try:
            self._sync()
        except Exception as e:      # never let a bad state spam the log
            error = repr(e)
            if error != self._sync_failed:
                self._sync_failed = error
                self.log_message('Maschine_MK1_Linux sync error: %s' % error)
        else:
            self._sync_failed = None

    def _sync(self):
        last_bank = max(0, (len(self._tracks()) - 1) // 8)
        self._track_bank = min(self._track_bank, last_bank)
        track = self._selected_track()
        if AUTO_ARM:
            self._set_implicit_arm(track)
        self._sync_knobs(track)
        self._send_leds(self._led_state(track))

    def _set_implicit_arm(self, track):
        if track == self._armed_track:
            return
        old = self._armed_track
        self._armed_track = None
        try:
            if old is not None and old.can_be_armed:
                old.implicit_arm = False
        except Exception:
            pass
        if track is not None:
            try:
                if track.can_be_armed and track.has_midi_input:
                    track.implicit_arm = True
            except Exception:
                pass
            self._armed_track = track

    def _knob_targets(self, track):
        tracks = self._tracks()
        if self._mode == 'device':
            device = self._selected_device()
            banks = self._banks(device)
            if not banks:
                return (None,) * 8
            key = self._device_key(device)
            bank = min(self._device_banks.get(key, 0), len(banks) - 1)
            return banks[bank]
        if self._mode == 'track':
            mixer = track.mixer_device
            sends = list(mixer.sends)[:6]
            return tuple([mixer.volume, mixer.panning] + sends + [None] * (6 - len(sends)))
        start = self._track_bank * 8
        targets = []
        for t in tracks[start:start + 8]:
            mixer = t.mixer_device
            if self._mode == 'volume':
                targets.append(mixer.volume)
            elif self._mode == 'pan':
                targets.append(mixer.panning)
            else:
                sends = list(mixer.sends)
                n = 0 if self._mode == 'send_a' else 1
                targets.append(sends[n] if n < len(sends) else None)
        return tuple(targets) + (None,) * (8 - len(targets))

    def _sync_knobs(self, track):
        targets = self._knob_targets(track)
        if targets == self._mapping_key:
            return
        self._mapping_key = targets
        for knob, param in zip(self._knobs, targets):
            if param is None:
                knob.release_parameter()
            else:
                knob.connect_to(param)

    def _led_state(self, track):
        song = self.song()
        view = self._app_view
        leds = {}

        def cc(name, on):
            leds[(0xB0, BUTTONS[name])] = ON if on else OFF

        is_track = track != song.master_track
        cc('play', song.is_playing)
        cc('rec', song.record_mode)
        cc('restart', song.loop)
        cc('grid', song.metronome)
        cc('autowrite', song.session_automation_record)
        cc('sampling', song.can_capture_midi)
        cc('navigate', song.view.follow_song)
        cc('mute', is_track and track.mute)
        cc('solo', is_track and track.solo)
        cc('select', track.can_be_armed and track.arm)
        cc('browse', view.is_view_visible('Browser'))
        cc('snap', view.is_view_visible('Arranger'))
        cc('control', view.is_view_visible('Detail/DeviceChain'))
        cc('step', view.is_view_visible('Detail/Clip'))
        slot = song.view.highlighted_clip_slot
        cc('pattern', slot is not None and slot.has_clip and slot.clip.is_playing)
        try:
            cc('note_repeat', self._c_instance.note_repeat.enabled)
        except AttributeError:
            pass

        for i, key in enumerate(SOFTKEY_CCS):
            on = i < len(MODES) and MODES[i] == self._mode
            leds[(0xB0, key)] = ON if on else (DIM if i >= len(MODES) else OFF)

        tracks = self._tracks()
        for i, key in enumerate(GROUP_CCS):
            n = self._track_bank * 8 + i
            if n >= len(tracks):
                leds[(0xB0, key)] = OFF
            else:
                leds[(0xB0, key)] = ON if tracks[n] == track else DIM

        # pads: light drum rack slots that hold something
        rack = None
        for device in track.devices:
            if device.can_have_drum_pads:
                rack = device
                break
        selected_pad = rack.view.selected_drum_pad if rack is not None else None
        for i in range(16):
            note = PAD_BASE_NOTE + i
            level = OFF
            if rack is not None:
                pad = rack.drum_pads[note]
                if pad == selected_pad:
                    level = 90
                elif len(pad.chains):
                    level = DIM
            leds[(0x90 | CHANNEL, note)] = level
        return leds

    def _send_leds(self, leds):
        if not leds:        # disconnect: turn off everything we lit
            leds = {k: OFF for k in self._sent}
        for (status, ident), value in leds.items():
            status = status | CHANNEL if status == 0xB0 else status
            if self._sent.get((status, ident)) != value:
                self._sent[(status, ident)] = value
                self._send_midi((status, ident, value))
