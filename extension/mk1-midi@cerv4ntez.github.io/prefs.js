// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Cerv4ntez
// Preferences for Maschine MK1 MIDI: edits the daemon's mapping over D-Bus.
// The config lives in ~/.config/mk1-midi/config.json, owned by the daemon.

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const BUS_NAME = 'io.github.cerv4ntez.Mk1Midi';
const OBJ_PATH = '/io/github/cerv4ntez/Mk1Midi';

const IFACE_XML = `
<node>
  <interface name="io.github.cerv4ntez.Mk1Midi1">
    <method name="GetConfig"><arg type="s" name="json" direction="out"/></method>
    <method name="GetDefaultConfig"><arg type="s" name="json" direction="out"/></method>
    <method name="SetConfig"><arg type="s" name="json" direction="in"/></method>
    <method name="GetProfileOverlay">
      <arg type="s" name="name" direction="in"/><arg type="s" name="json" direction="out"/>
    </method>
    <property name="Profile" type="s" access="read"/>
    <property name="Profiles" type="a(ss)" access="read"/>
  </interface>
</node>`;
const MaschineProxy = Gio.DBusProxy.makeProxyWrapper(IFACE_XML);

const BUTTON_SECTIONS = [
    ['Transport', [
        ['restart', 'Restart'], ['step_left', 'Step ◀'], ['step_right', 'Step ▶'],
        ['grid', 'Grid'], ['play', 'Play'], ['rec', 'Rec'], ['erase', 'Erase'],
        ['shift', 'Shift'],
    ]],
    ['Left Column', [
        ['mute', 'Mute'], ['solo', 'Solo'], ['select', 'Select'],
        ['duplicate', 'Duplicate'], ['navigate', 'Navigate'], ['pad_mode', 'Keyboard (Pad Mode)'],
        ['pattern', 'Pattern'], ['scene', 'Scene'], ['note_repeat', 'Note Repeat'],
    ]],
    ['Screen Area', [
        ['control', 'Control'], ['step', 'Step'], ['browse', 'Browse'],
        ['sampling', 'Sampling'], ['nav_left', 'Navigate ◀'], ['nav_right', 'Navigate ▶'],
        ['autowrite', 'Auto Write'], ['snap', 'Snap'],
    ]],
    ['Softkeys', Array.from({length: 8}, (_, i) => [`softkey_${i + 1}`, `Softkey ${i + 1}`])],
    ['Groups', [...'ABCDEFGH'].map(c => [`group_${c.toLowerCase()}`, `Group ${c}`])],
];
const ALL_BUTTONS = BUTTON_SECTIONS.flatMap(([, buttons]) => buttons);

const KNOBS = [
    ...Array.from({length: 8}, (_, i) => [`knob_${i + 1}`, `Knob ${i + 1}`]),
    ['volume', 'Volume'], ['tempo', 'Tempo'], ['swing', 'Swing'],
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = n => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 2}`;

const clone = v => JSON.parse(JSON.stringify(v));
// what a profile's settings are called on these pages
const SETTING_NAMES = {
    'hotkey': 'hotkey', 'start_in_midi_mode': 'start in MIDI mode', 'hint_leds': 'hotkey hint',
    'group_mode': 'group buttons', 'channel': 'MIDI channel', 'display': 'screens',
    'leds': 'lights', 'pads': 'pads', 'knobs.mode': 'knob mode', 'knobs.turns': 'knob turns',
    'knobs.cc': 'knob CCs', 'knobs.labels': 'knob names', 'buttons.cc': 'button CCs',
    'buttons.toggle': 'latching buttons', 'buttons.press_only': 'press-only buttons',
    'buttons.labels': 'softkey names',
};

/** "knob mode, group buttons, …" for the settings a profile overrides. */
function describeOverlay(overlay) {
    const names = [];
    for (const [key, value] of Object.entries(overlay)) {
        const nested = isObject(value) && !SETTING_NAMES[key]
            ? Object.keys(value).map(k => `${key}.${k}`) : [key];
        for (const path of nested) {
            const name = SETTING_NAMES[path] ?? path;
            if (!names.includes(name))
                names.push(name);
        }
    }
    return names.join(', ');
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** [path, value] for every leaf that differs; value undefined = deleted.
 * Arrays (hotkey, contrast, latching buttons) count as one value. */
function diffConfig(before, after, path = []) {
    const edits = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const a = before[key], b = after[key];
        if (isObject(a) && isObject(b))
            edits.push(...diffConfig(a, b, [...path, key]));
        else if (JSON.stringify(a) !== JSON.stringify(b))
            edits.push([[...path, key], b]);
    }
    return edits;
}

function setPath(obj, path, value) {
    const last = path[path.length - 1];
    for (const key of path.slice(0, -1)) {
        if (!isObject(obj[key]))
            obj[key] = {};
        obj = obj[key];
    }
    if (value === undefined)
        delete obj[last];
    else
        obj[last] = clone(value);
}

export default class Mk1MidiPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window) {
        window.set_default_size(640, 760);
        window.search_enabled = true;
        this._window = window;
        this._pages = [];
        this._saveId = 0;
        this._saving = Promise.resolve(true);
        this._closing = false;
        window.connect('close-request', () => {
            if (this._closing)
                return false;
            if (!this._saveId)
                return false;
            // An edit is still waiting for its debounce: save it before closing,
            // and keep the window open to show the error if that fails.
            GLib.source_remove(this._saveId);
            this._saveId = 0;
            this._save().then(ok => {
                if (!ok)
                    return;     // the toast is shown; closing again discards
                this._closing = true;
                window.close();
            });
            return true;
        });

        try {
            this._proxy = await new Promise((resolve, reject) => {
                new MaschineProxy(Gio.DBus.session, BUS_NAME, OBJ_PATH,
                    (proxy, error) => (error ? reject(error) : resolve(proxy)),
                    null, Gio.DBusProxyFlags.DO_NOT_AUTO_START);
            });
            const [json] = await this._proxy.GetConfigAsync();
            this._setConfig(JSON.parse(json));
            this._proxy.connect('g-properties-changed', (proxy, changed) => {
                // only a profile switch made elsewhere; other properties change
                // all the time (group buttons, the Channel sent after each save)
                if (changed.lookup_value('Profile', null))
                    this._syncProfile();
            });
        } catch (e) {
            window.add(this._errorPage('Daemon Not Reachable',
                'Start it with “systemctl --user start mk1-midi”, then reopen these settings.', e));
            return;
        }
        this._buildPages();
    }

    /** The config as edited here, plus a copy of what was last loaded or saved:
     * the difference between the two is what this window changed. */
    _setConfig(cfg) {
        this._cfg = cfg;
        this._base = clone(cfg);
    }

    _buildPages() {
        this._pages.forEach(page => this._window.remove(page));
        try {
            this._pages = [
                this._generalPage(),
                this._screensPage(),
                this._padsPage(),
                this._knobsPage(),
                this._buttonsPage(),
            ];
        } catch (e) {
            // e.g. a daemon whose config lacks a section these settings expect
            console.error(e);
            this._pages = [this._errorPage('Unexpected Configuration',
                'The daemon’s config does not match this version of the extension. ' +
                'Update both from the same release.', e)];
        }
        this._pages.forEach(page => this._window.add(page));
    }

    _errorPage(title, hint, error) {
        const page = new Adw.PreferencesPage({title: 'MK1 MIDI', icon_name: 'dialog-warning-symbolic'});
        const group = new Adw.PreferencesGroup();
        group.add(new Adw.StatusPage({
            icon_name: 'dialog-warning-symbolic',
            title,
            description: `${GLib.markup_escape_text(hint, -1)}\n\n` +
                GLib.markup_escape_text(error.message ?? String(error), -1),
        }));
        page.add(group);
        return page;
    }

    _toast(title) {
        this._window.add_toast(new Adw.Toast({title}));
    }

    // --- persistence

    _changed() {
        if (this._saveId)
            GLib.source_remove(this._saveId);
        this._saveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._saveId = 0;
            this._save();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Saves one at a time; resolves to whether this save worked. */
    _save() {
        this._saving = this._saving.then(() => this._saveNow());
        return this._saving;
    }

    /**
     * Applies only the settings changed in this window to the daemon's current
     * config, so changes made elsewhere meanwhile (another settings window, or
     * a script such as the Ableton installer) are kept.
     */
    async _saveNow() {
        const edits = diffConfig(this._base, this._cfg);
        if (edits.length === 0)
            return true;
        const snapshot = clone(this._cfg);
        try {
            const [json] = await this._proxy.GetConfigAsync();
            const live = JSON.parse(json);
            for (const [path, value] of edits)
                setPath(live, path, value);
            await this._proxy.SetConfigAsync(JSON.stringify(live));
            this._base = snapshot;
            return true;
        } catch (e) {
            this._toast(`Could not save: ${e.message}`);
            return false;
        }
    }

    async _resetDefaults() {
        if (this._saveId) {
            GLib.source_remove(this._saveId);
            this._saveId = 0;
        }
        try {
            await this._saving;
            const [json] = await this._proxy.GetDefaultConfigAsync();
            await this._proxy.SetConfigAsync(json);
            this._setConfig(JSON.parse(json));
            this._buildPages();
            this._toast('Defaults restored');
        } catch (e) {
            this._toast(`Reset failed: ${e.message}`);
        }
    }

    // --- row helpers

    _spin(title, subtitle, get, set, lower, upper, step = 1, digits = 0) {
        const row = Adw.SpinRow.new_with_range(lower, upper, step);
        Object.assign(row, {title, subtitle: subtitle ?? '', digits});
        row.value = get();
        row.connect('notify::value', () => {
            set(digits ? row.value : Math.round(row.value));
            this._changed();
        });
        return row;
    }

    /** A slider with a spin button beside it for exact values. */
    _slider(title, subtitle, get, set, lower, upper, step = 1, mark = null) {
        const adjustment = new Gtk.Adjustment({
            lower, upper, step_increment: step, page_increment: step * 16, value: get(),
        });
        const row = new Adw.ActionRow({title, subtitle: subtitle ?? ''});
        const scale = new Gtk.Scale({
            adjustment,
            draw_value: false,
            hexpand: true,
            valign: Gtk.Align.CENTER,
            width_request: 200,
        });
        if (mark !== null)
            scale.add_mark(mark, Gtk.PositionType.BOTTOM, null);
        row.add_suffix(scale);
        row.add_suffix(new Gtk.SpinButton({adjustment, valign: Gtk.Align.CENTER}));
        adjustment.connect('value-changed', () => {
            set(Math.round(adjustment.value));
            this._changed();
        });
        return row;
    }

    _combo(title, subtitle, options, get, set) {
        const row = new Adw.ComboRow({
            title,
            subtitle: subtitle ?? '',
            model: Gtk.StringList.new(options.map(([, label]) => label)),
        });
        row.selected = Math.max(options.findIndex(([id]) => id === get()), 0);
        row.connect('notify::selected', () => {
            set(options[row.selected][0]);
            this._changed();
        });
        return row;
    }

    _switch(title, subtitle, get, set) {
        const row = new Adw.SwitchRow({title, subtitle: subtitle ?? '', active: get()});
        row.connect('notify::active', () => {
            set(row.active);
            this._changed();
        });
        return row;
    }

    /** Free-text names shown on the Maschine's displays; empty = "CC n". */
    _labels(title, items, store) {
        const group = new Adw.PreferencesGroup({
            title,
            description: 'Shown on the Maschine’s screens. Leave empty to show the CC number.',
        });
        for (const [id, label] of items) {
            const row = new Adw.EntryRow({title: label, text: store[id] ?? ''});
            row.connect('changed', () => {
                const text = row.text.trim();
                if (text)
                    store[id] = text;
                else
                    delete store[id];
                this._changed();
            });
            group.add(row);
        }
        return group;
    }

    /** Pick the active profile; says which settings on these pages it overrides. */
    _profileGroup() {
        const cfg = this._cfg;
        const options = [['', 'None'], ...(this._proxy.Profiles ?? [])];
        if (cfg.profile && !options.some(([name]) => name === cfg.profile))
            options.push([cfg.profile, cfg.profile]);
        this._profileOptions = options;
        this._profileGroupWidget = new Adw.PreferencesGroup({title: 'Profile'});
        this._profileRow = this._combo('Active Profile',
            'Settings for one app, laid over the ones on these pages', options,
            () => cfg.profile, v => {
                cfg.profile = v;
                this._syncProfileNote();
            });
        this._profileGroupWidget.add(this._profileRow);
        this._syncProfileNote();
        return this._profileGroupWidget;
    }

    async _syncProfileNote() {
        const group = this._profileGroupWidget;
        const name = this._cfg.profile;
        if (!name) {
            group.description = 'Install app profiles with the installer in each app’s folder of the ' +
                'project (ableton/, ardour/, bitwig/, hydrogen/, mixxx/, reaper/, renoise/).';
            return;
        }
        try {
            const [json] = await this._proxy.GetProfileOverlayAsync(name);
            if (this._cfg.profile !== name)
                return;     // changed again meanwhile
            const what = describeOverlay(JSON.parse(json));
            group.description = what
                ? `This profile overrides: ${what}. Those settings below apply when no profile is active.`
                : 'This profile changes no settings.';
        } catch (e) {
            group.description = `Cannot read this profile: ${e.message}`;
        }
    }

    /** Follow a profile switched elsewhere (top bar, Quick Settings, an installer). */
    _syncProfile() {
        const name = this._proxy.Profile;
        if (name === undefined || name === this._cfg.profile || !this._profileRow)
            return;
        // not an edit made here: keep it out of what this window saves
        this._cfg.profile = this._base.profile = name;
        let index = this._profileOptions.findIndex(([n]) => n === name);
        if (index < 0) {    // installed after this window opened
            const entry = (this._proxy.Profiles ?? []).find(([n]) => n === name);
            this._profileOptions.push([name, entry ? entry[1] : name]);
            this._profileRow.model.append(entry ? entry[1] : name);
            index = this._profileOptions.length - 1;
        }
        this._profileRow.selected = index;
        this._syncProfileNote();
    }

    /** A floor for unlit LEDs in MIDI mode, for playing in the dark. */
    _lightsGroup(leds) {
        const group = new Adw.PreferencesGroup({
            title: 'Lights',
            description: 'Applies in MIDI mode; the idle clock still turns everything off.',
        });
        const levelRow = this._spin('Minimum Brightness', '0–63 (63 = full)',
            () => leds.min_level, v => (leds.min_level = v), 0, 63);
        group.add(this._switch('Keep Controls Visible',
            'Unlit pads and buttons glow faintly, so you can find them in the dark',
            () => leds.min_brightness, v => {
                leds.min_brightness = v;
                levelRow.sensitive = v;
            }));
        levelRow.sensitive = leds.min_brightness;
        group.add(levelRow);
        return group;
    }

    /** Modifier + button; the two must differ or the hotkey could never fire. */
    _hotkeyRows() {
        const hotkey = this._cfg.hotkey;
        const model = () => Gtk.StringList.new(ALL_BUTTONS.map(([, label]) => label));
        const indexOf = id => Math.max(ALL_BUTTONS.findIndex(([b]) => b === id), 0);
        const rows = [
            new Adw.ComboRow({title: 'Hotkey Modifier', subtitle: 'Hold this…', model: model()}),
            new Adw.ComboRow({title: 'Hotkey Button', subtitle: '…and press this', model: model()}),
        ];
        rows.forEach((row, i) => {
            row.selected = indexOf(hotkey[i]);
            row.connect('notify::selected', () => {
                const id = ALL_BUTTONS[row.selected][0];
                if (id === hotkey[i])
                    return;     // includes the revert below
                if (id === hotkey[1 - i]) {
                    this._toast('Modifier and button must be different buttons');
                    row.selected = indexOf(hotkey[i]);
                    return;
                }
                hotkey[i] = id;
                this._changed();
            });
        });
        return rows;
    }

    // --- pages

    _generalPage() {
        const cfg = this._cfg;
        const page = new Adw.PreferencesPage({title: 'General', icon_name: 'preferences-system-symbolic'});

        const mode = new Adw.PreferencesGroup({
            title: 'MIDI Mode',
            description: 'The hotkey toggles MIDI mode from the hardware, like on Windows.',
        });
        if (cfg.profile !== undefined)  // older daemons have no profiles
            page.add(this._profileGroup());

        this._hotkeyRows().forEach(row => mode.add(row));
        mode.add(this._switch('Start in MIDI Mode', 'Enter MIDI mode as soon as the Maschine is plugged in',
            () => cfg.start_in_midi_mode, v => (cfg.start_in_midi_mode = v)));
        mode.add(this._switch('Hotkey Hint', 'Dimly light the hotkey buttons while MIDI mode is off',
            () => cfg.hint_leds, v => (cfg.hint_leds = v)));
        page.add(mode);

        if (cfg.leds)   // older daemons have no such option
            page.add(this._lightsGroup(cfg.leds));

        const channels = new Adw.PreferencesGroup({title: 'Channels'});
        const channelRow = this._spin('MIDI Channel', 'Used when the group buttons send CCs',
            () => cfg.channel, v => (cfg.channel = v), 1, 16);
        channels.add(this._combo('Group Buttons', null, [
            ['channel', 'Select MIDI channel 1–8'],
            ['cc', 'Send CCs'],
        ], () => cfg.group_mode, v => {
            cfg.group_mode = v;
            channelRow.sensitive = v === 'cc';
            this._syncGroupsNote();
        }));
        channelRow.sensitive = cfg.group_mode === 'cc';
        channels.add(channelRow);
        page.add(channels);

        const port = new Adw.PreferencesGroup({
            title: 'Port',
            description: 'A new name applies after “systemctl --user restart mk1-midi”.',
        });
        const nameRow = new Adw.EntryRow({title: 'ALSA Client Name', text: cfg.port_name, show_apply_button: true});
        nameRow.connect('apply', () => {
            cfg.port_name = nameRow.text.trim() || 'Maschine MK1';
            this._changed();
        });
        port.add(nameRow);
        page.add(port);

        const reset = new Adw.PreferencesGroup();
        const resetRow = new Adw.ButtonRow({title: 'Reset All Settings to Defaults'});
        resetRow.add_css_class('destructive-action');
        resetRow.connect('activated', () => this._resetDefaults());
        reset.add(resetRow);
        page.add(reset);
        return page;
    }

    _screensPage() {
        const disp = this._cfg.display;
        const page = new Adw.PreferencesPage({title: 'Screens', icon_name: 'video-display-symbolic'});

        const screens = new Adw.PreferencesGroup({
            title: 'Displays',
            description: 'MIDI mode shows softkey names on top, knob values at the bottom ' +
                'and the last control in the middle. Otherwise the date and time.',
        });
        screens.add(this._switch('Use the Displays', null,
            () => disp.enabled, v => (disp.enabled = v)));
        screens.add(this._switch('Date and Time', 'Date on the left, time on the right while ' +
            'MIDI mode is off or idle (otherwise the hotkey hint)',
            () => disp.clock, v => (disp.clock = v)));
        screens.add(this._spin('Clock After', 'Minutes without touching the Maschine in MIDI mode (0 = never)',
            () => disp.idle_minutes, v => (disp.idle_minutes = v), 0, 60));
        page.add(screens);

        const contrast = new Adw.PreferencesGroup({
            title: 'Contrast',
            description: 'Panel voltage, 0–511; changes apply live. The mark is the default (253).',
        });
        contrast.add(this._slider('Left Screen', null,
            () => disp.contrast[0], v => (disp.contrast[0] = v), 0, 511, 1, 253));
        contrast.add(this._slider('Right Screen', null,
            () => disp.contrast[1], v => (disp.contrast[1] = v), 0, 511, 1, 253));
        page.add(contrast);

        const light = new Adw.PreferencesGroup({title: 'Backlight'});
        light.add(this._spin('In MIDI Mode', '0–63',
            () => disp.backlight, v => (disp.backlight = v), 0, 63));
        light.add(this._spin('While Off', '0–63',
            () => disp.idle_backlight, v => (disp.idle_backlight = v), 0, 63));
        page.add(light);
        return page;
    }

    _padsPage() {
        const pads = this._cfg.pads;
        const page = new Adw.PreferencesPage({title: 'Pads', icon_name: 'view-grid-symbolic'});

        const notes = new Adw.PreferencesGroup({title: 'Notes'});
        const base = this._spin('Pad 1 Note', noteName(pads.base_note),
            () => pads.base_note, v => {
                pads.base_note = v;
                base.subtitle = `${noteName(v)} – pad 16 plays ${noteName(Math.min(v + 15, 127))}`;
            }, 0, 112);
        base.subtitle = `${noteName(pads.base_note)} – pad 16 plays ${noteName(Math.min(pads.base_note + 15, 127))}`;
        notes.add(base);
        notes.add(this._spin('Idle LED Brightness', 'Pad lights in MIDI mode while not hit (0 = off, 63 = full); General › Lights can raise this',
            () => pads.idle_brightness, v => (pads.idle_brightness = v), 0, 63));
        notes.add(this._combo('Aftertouch', 'Pressure while a pad is held', [
            ['off', 'Off'], ['poly', 'Polyphonic'], ['channel', 'Channel'],
        ], () => pads.aftertouch, v => (pads.aftertouch = v)));
        page.add(notes);

        const velocity = new Adw.PreferencesGroup({title: 'Velocity'});
        const fixed = this._spin('Fixed Velocity', null,
            () => pads.fixed_velocity, v => (pads.fixed_velocity = v), 1, 127);
        velocity.add(this._combo('Curve', null, [
            ['soft', 'Soft'], ['linear', 'Linear'], ['hard', 'Hard'], ['fixed', 'Fixed'],
        ], () => pads.velocity_curve, v => {
            pads.velocity_curve = v;
            fixed.sensitive = v === 'fixed';
        }));
        fixed.sensitive = pads.velocity_curve === 'fixed';
        velocity.add(fixed);
        velocity.add(this._spin('Full-Scale Pressure', 'Pressure that gives velocity 127 (max 4095)',
            () => pads.full_scale, v => (pads.full_scale = v), 500, 4095, 50));
        page.add(velocity);

        const sensing = new Adw.PreferencesGroup({title: 'Sensing'});
        sensing.add(this._spin('Trigger Threshold', 'Pressure that starts a note',
            () => pads.threshold, v => (pads.threshold = v), 20, 2000, 10));
        sensing.add(this._spin('Release Threshold', 'Pressure below which the note ends',
            () => pads.release, v => (pads.release = v), 5, 1000, 5));
        sensing.add(this._spin('Velocity Window', 'Milliseconds spent finding the hit’s peak',
            () => pads.velocity_window_ms, v => (pads.velocity_window_ms = v), 1, 30));
        page.add(sensing);
        return page;
    }

    _knobsPage() {
        const knobs = this._cfg.knobs;
        const page = new Adw.PreferencesPage({title: 'Knobs', icon_name: 'preferences-other-symbolic'});

        const behaviour = new Adw.PreferencesGroup({
            title: 'Behaviour',
            description: 'The MK1 knobs are endless encoders.',
        });
        behaviour.add(this._combo('Mode', null, [
            ['absolute', 'Absolute (0–127)'],
            ['relative', 'Relative (64 ± steps)'],
        ], () => knobs.mode, v => (knobs.mode = v)));
        behaviour.add(this._spin('Turns for Full Range', 'How far to turn for 0 → 127',
            () => knobs.turns, v => (knobs.turns = v), 0.25, 5, 0.25, 2));
        page.add(behaviour);

        const ccs = new Adw.PreferencesGroup({title: 'Control Change Numbers'});
        for (const [id, label] of KNOBS) {
            ccs.add(this._spin(label, null,
                () => knobs.cc[id], v => (knobs.cc[id] = v), 0, 127));
        }
        page.add(ccs);
        page.add(this._labels('Names', KNOBS.slice(0, 8), knobs.labels));
        return page;
    }

    _buttonsPage() {
        const buttons = this._cfg.buttons;
        const page = new Adw.PreferencesPage({title: 'Buttons', icon_name: 'input-gaming-symbolic'});

        for (const [section, list] of BUTTON_SECTIONS) {
            const group = new Adw.PreferencesGroup({title: section});
            if (section === 'Groups') {
                this._groupsGroup = group;
                this._syncGroupsNote();
            }
            for (const [id, label] of list) {
                const row = this._spin(label, null,
                    () => buttons.cc[id], v => (buttons.cc[id] = v), 0, 127);
                const latch = new Gtk.CheckButton({
                    label: 'Latch',
                    active: buttons.toggle.includes(id),
                    valign: Gtk.Align.CENTER,
                    tooltip_text: 'Toggle on/off with each press instead of momentary',
                });
                latch.connect('toggled', () => {
                    buttons.toggle = buttons.toggle.filter(b => b !== id);
                    if (latch.active) {
                        buttons.toggle.push(id);
                        if (pressOnly)
                            pressOnly.active = false;
                    }
                    this._changed();
                });
                // older daemons have no press-only buttons
                const pressOnly = buttons.press_only && new Gtk.CheckButton({
                    label: 'Press only',
                    active: buttons.press_only.includes(id),
                    valign: Gtk.Align.CENTER,
                    tooltip_text: 'Send 127 when pressed and nothing on release, ' +
                        'for apps that act on every message',
                });
                pressOnly?.connect('toggled', () => {
                    buttons.press_only = buttons.press_only.filter(b => b !== id);
                    if (pressOnly.active) {
                        buttons.press_only.push(id);
                        latch.active = false;
                    }
                    this._changed();
                });
                row.add_prefix(latch);
                if (pressOnly)
                    row.add_prefix(pressOnly);
                group.add(row);
            }
            page.add(group);
        }
        page.add(this._labels('Softkey Names', BUTTON_SECTIONS[3][1], buttons.labels));
        return page;
    }

    /** Kept in step with the General page's "Group Buttons" choice. */
    _syncGroupsNote() {
        if (!this._groupsGroup)
            return;     // the Buttons page is built after General
        this._groupsGroup.description = this._cfg.group_mode === 'channel'
            ? 'Groups currently select the MIDI channel; these CCs are used in “Send CCs” mode.'
            : '';
    }
}
