// Bitwig Studio controller script for the Maschine MK1 on Linux.
//
// Built for the mk1-midi daemon (github.com/Cerv4ntez/mk1-midi) with its default
// CC layout, using the "bitwig" profile (group_mode "cc", channel 1, relative
// knobs; see profile.json). Pads (notes 36-51, channel 1) go to Bitwig through a
// note input, so they play the selected track like any keyboard; everything else
// (CCs) is handled here. The layout mirrors the Ableton script
// (../ableton/Maschine_MK1_Linux/maschine_mk1.py).
//
// Bitwig runs controller scripts in an old JavaScript engine: ES5 only.

loadAPI(17);

host.defineController("Native Instruments", "Maschine MK1 (mk1-midi)", "1.0",
                      "147f0034-059a-4035-8cf2-90246cbfd54a", "mk1-midi");
host.defineMidiPorts(1, 1);
// Linux port names are "<client> <port>"
host.addDeviceNameBasedDiscoveryPair(["Maschine MK1 MIDI Out"],
                                     ["Maschine MK1 Feedback LED Feedback In"]);

// --- tweakables ---------------------------------------------------------------

var TEMPO_STEP = 0.5;           // BPM per knob step (SHIFT: 1/10)
var KNOB_RESOLUTION = 128;      // steps for the full range of a parameter
var GROOVE_RESOLUTION = 100;    // steps for the full shuffle amount
var NOTE_REPEAT_RATES = [       // [label, length in beats]
    ["1/16", 0.25], ["1/8", 0.5], ["1/32", 0.125],
    ["1/16T", 1 / 6], ["1/8T", 1 / 3]
];

// LED feedback values (the daemon halves them to its 0-63 range)
var ON = 127, DIM = 24, OFF = 0;

// --- mk1-midi default CCs (channel 1) ----------------------------------------

var CC_STATUS = 0xB0;
var KNOB_CCS = [14, 15, 16, 17, 18, 19, 20, 21];
var VOLUME_CC = 7, TEMPO_CC = 22, SWING_CC = 23;

var BUTTONS = {
    mute: 24, solo: 25, select: 26, duplicate: 27,
    navigate: 28, pad_mode: 29, pattern: 30, scene: 31,
    step: 86, browse: 87, nav_left: 89, nav_right: 90,
    autowrite: 118, snap: 119,
    restart: 110, step_left: 111, step_right: 112, grid: 113,
    play: 114, rec: 115, erase: 116, shift: 117,
    note_repeat: 9
    // control (85) is left alone: SHIFT+CONTROL is mk1-midi's MIDI-mode hotkey;
    // sampling (88) has no Bitwig equivalent here
};
var SOFTKEY_CCS = [102, 103, 104, 105, 106, 107, 108, 109];
var GROUP_CCS = [52, 53, 54, 55, 56, 57, 58, 59];

// knob modes on softkeys 1-6; softkeys 7/8 page (remote page or track bank)
var MODES = ["device", "volume", "pan", "send_a", "send_b", "track"];
var MODE_NAMES = {device: "Device", volume: "Volume", pan: "Pan",
                  send_a: "Send A", send_b: "Send B", track: "Track"};

// --- state ---------------------------------------------------------------------

var midiOut, noteInput, arp, transport, application, groove, master;
var cursorTrack, cursorDevice, remotes, trackBank, sceneBank;
var bankTracks = [], bankSelected = [];
var buttonByCc = {};
var shift = false;
var mode = "device";
var nrIndex = 0;
var sent = {};              // cc -> last LED value sent
var LED_RESEND_MS = 5000;
var announce = {};          // what -> time of the press that should be announced
var lastPage = -1, lastDevice = "";

// --- setup ---------------------------------------------------------------------

function init() {
    var i, name;
    var midiIn = host.getMidiInPort(0);
    midiOut = host.getMidiOutPort(0);
    midiIn.setMidiCallback(onMidi);

    // pads: note on/off and poly aftertouch on channel 1 go straight to Bitwig
    noteInput = midiIn.createNoteInput("Maschine MK1 Pads", "80????", "90????", "A0????");
    noteInput.setShouldConsumeEvents(true);
    arp = noteInput.arpeggiator();
    arp.isEnabled().markInterested();

    transport = host.createTransport();
    transport.isPlaying().markInterested();
    transport.isArrangerRecordEnabled().markInterested();
    transport.isArrangerLoopEnabled().markInterested();
    transport.isMetronomeEnabled().markInterested();
    transport.isClipLauncherOverdubEnabled().markInterested();
    transport.isArrangerAutomationWriteEnabled().markInterested();

    application = host.createApplication();
    groove = host.createGroove();
    master = host.createMasterTrack(0);

    cursorTrack = host.createCursorTrack("MK1_CURSOR_TRACK", "Maschine MK1", 6, 0, true);
    cursorTrack.exists().markInterested();
    cursorTrack.mute().markInterested();
    cursorTrack.solo().markInterested();
    cursorTrack.arm().markInterested();
    cursorTrack.isStopped().markInterested();
    cursorTrack.position().markInterested();

    cursorDevice = cursorTrack.createCursorDevice();
    cursorDevice.exists().markInterested();
    cursorDevice.name().markInterested();
    remotes = cursorDevice.createCursorRemoteControlsPage(8);
    remotes.selectedPageIndex().markInterested();
    remotes.pageCount().markInterested();
    remotes.pageNames().markInterested();

    trackBank = host.createMainTrackBank(8, 2, 1);
    trackBank.scrollPosition().markInterested();
    trackBank.itemCount().markInterested();
    for (i = 0; i < 8; i++) {
        bankTracks[i] = trackBank.getItemAt(i);
        bankTracks[i].exists().markInterested();
        bankSelected[i] = bankTracks[i].createEqualsValue(cursorTrack);
        bankSelected[i].markInterested();
    }
    sceneBank = trackBank.sceneBank();
    sceneBank.scrollPosition().markInterested();
    sceneBank.itemCount().markInterested();

    for (name in BUTTONS) {
        if (BUTTONS.hasOwnProperty(name)) {
            buttonByCc[BUTTONS[name]] = name;
        }
    }
    resendLeds();
    host.println("Maschine MK1 (mk1-midi) ready");
}

// Forget what was sent every few seconds, so the LEDs come back after the
// mk1-midi daemon restarts or another profile was active for a while.
function resendLeds() {
    sent = {};
    host.requestFlush();
    host.scheduleTask(resendLeds, LED_RESEND_MS);
}

function exit() {
    var cc;
    if (arp) {
        arp.isEnabled().set(false);
    }
    for (cc in sent) {
        if (sent.hasOwnProperty(cc) && sent[cc] !== OFF) {
            midiOut.sendMidi(CC_STATUS, parseInt(cc, 10), OFF);
        }
    }
}

// --- helpers ---------------------------------------------------------------------

function popup(text) {
    host.showPopupNotification(text);
}

function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

function indexOf(list, value) {
    for (var i = 0; i < list.length; i++) {
        if (list[i] === value) {
            return i;
        }
    }
    return -1;
}

function markAnnounce(what) {
    announce[what] = new Date().getTime();
}

function shouldAnnounce(what) {
    var t = announce[what];
    if (t && new Date().getTime() - t < 1500) {
        delete announce[what];
        return true;
    }
    return false;
}

function bankLabel(position) {
    return "Tracks " + (position + 1) + "-" + (position + 8);
}

function scrollTrackBank(position) {
    var last = Math.max(0, trackBank.itemCount().get() - 1);
    position = clamp(position, 0, last - (last % 8));
    trackBank.scrollPosition().set(position);
    popup(bankLabel(position));
}

function scrollScenes(direction) {
    var last = Math.max(0, sceneBank.itemCount().get() - 1);
    var position = clamp(sceneBank.scrollPosition().get() + direction, 0, last);
    sceneBank.scrollPosition().set(position);
    popup("Scene " + (position + 1));
}

function pageRemotes(direction) {
    markAnnounce("page");
    if (direction < 0) {
        remotes.selectPreviousPage(false);
    } else {
        remotes.selectNextPage(false);
    }
}

// --- MIDI in ---------------------------------------------------------------------

function onMidi(status, data1, data2) {
    if (status !== CC_STATUS) {
        return;             // only CCs on channel 1 reach the script
    }
    var knob = indexOf(KNOB_CCS, data1);
    if (knob >= 0) {
        onKnob(knob, data2 - 64);
        return;
    }
    if (data1 === VOLUME_CC) {
        master.volume().inc(data2 - 64, KNOB_RESOLUTION);
        return;
    }
    if (data1 === TEMPO_CC) {
        transport.tempo().incRaw((data2 - 64) * (shift ? TEMPO_STEP / 10 : TEMPO_STEP));
        return;
    }
    if (data1 === SWING_CC) {
        groove.getShuffleAmount().inc(data2 - 64, GROOVE_RESOLUTION);
        return;
    }

    var pressed = data2 > 0;
    var index = indexOf(SOFTKEY_CCS, data1);
    if (index >= 0) {
        if (pressed) {
            onSoftkey(index);
        }
        return;
    }
    index = indexOf(GROUP_CCS, data1);
    if (index >= 0) {
        if (pressed) {
            onGroup(index);
        }
        return;
    }
    var name = buttonByCc[data1];
    if (name === "shift") {
        shift = pressed;
    } else if (name === "note_repeat") {
        onNoteRepeat(pressed);      // needs the release too
    } else if (name && pressed && HANDLERS[name]) {
        HANDLERS[name]();
    }
}

// --- knobs ---------------------------------------------------------------------

function knobTarget(i) {
    switch (mode) {
    case "device":
        return remotes.getParameter(i);
    case "volume":
        return bankTracks[i].volume();
    case "pan":
        return bankTracks[i].pan();
    case "send_a":
        return bankTracks[i].sendBank().getItemAt(0);
    case "send_b":
        return bankTracks[i].sendBank().getItemAt(1);
    default:            // track: volume, pan, sends 1-6 of the selected track
        if (i === 0) {
            return cursorTrack.volume();
        }
        if (i === 1) {
            return cursorTrack.pan();
        }
        return cursorTrack.sendBank().getItemAt(i - 2);
    }
}

function onKnob(i, delta) {
    knobTarget(i).inc(delta, KNOB_RESOLUTION);
}

// --- softkeys: knob modes, paging ---------------------------------------------

function onSoftkey(index) {
    if (index < MODES.length) {
        mode = MODES[index];
        popup("Knobs: " + MODE_NAMES[mode]);
        host.requestFlush();
        return;
    }
    var direction = index === 6 ? -1 : 1;
    if (mode === "device") {
        pageRemotes(direction);
    } else if (mode === "track") {
        // the knobs follow the selected track here: step that one instead
        if (direction < 0) {
            cursorTrack.selectPrevious();
        } else {
            cursorTrack.selectNext();
        }
    } else {
        scrollTrackBank(trackBank.scrollPosition().get() + 8 * direction);
    }
}

// --- groups: track selection -------------------------------------------------

function onGroup(index) {
    if (shift) {
        if (index === 0 || index * 8 < trackBank.itemCount().get()) {
            scrollTrackBank(index * 8);
        }
        return;
    }
    if (bankTracks[index].exists().get()) {
        cursorTrack.selectChannel(bankTracks[index]);
    }
}

// --- note repeat (the note input's arpeggiator) -------------------------------

function onNoteRepeat(pressed) {
    var rate;
    if (pressed && shift) {
        // cycle the rate (applied immediately) without turning repeat on
        nrIndex = (nrIndex + 1) % NOTE_REPEAT_RATES.length;
        arp.rate().set(NOTE_REPEAT_RATES[nrIndex][1]);
        popup("Note repeat " + NOTE_REPEAT_RATES[nrIndex][0]);
        return;
    }
    if (pressed) {
        rate = NOTE_REPEAT_RATES[nrIndex][1];
        arp.mode().set("all");      // repeat every held pad, not arpeggiate
        arp.octaves().set(0);
        arp.rate().set(rate);
    }
    // always honour the release, even with SHIFT held, so repeat never sticks
    arp.isEnabled().set(pressed);
}

// --- buttons ---------------------------------------------------------------------

var HANDLERS = {
    play: function () {
        if (transport.isPlaying().get()) {
            transport.stop();
        } else if (shift) {
            transport.continuePlayback();
        } else {
            transport.play();
        }
    },
    restart: function () {
        if (shift) {
            transport.isArrangerLoopEnabled().toggle();
        } else {
            transport.restart();
        }
    },
    rec: function () {
        if (shift) {
            transport.isClipLauncherOverdubEnabled().toggle();
        } else {
            transport.isArrangerRecordEnabled().toggle();
        }
    },
    grid: function () {
        if (shift) {
            transport.tapTempo();
        } else {
            transport.isMetronomeEnabled().toggle();
        }
    },
    erase: function () {
        if (shift) {
            application.redo();
            popup("Redo");
        } else {
            application.undo();
            popup("Undo");
        }
    },
    step_left: function () {
        if (shift) {
            transport.jumpToPreviousCueMarker();
        } else {
            transport.rewind();
        }
    },
    step_right: function () {
        if (shift) {
            transport.jumpToNextCueMarker();
        } else {
            transport.fastForward();
        }
    },
    nav_left: function () {
        if (shift) {
            pageRemotes(-1);
        } else {
            markAnnounce("device");
            cursorDevice.selectPrevious();
        }
    },
    nav_right: function () {
        if (shift) {
            pageRemotes(1);
        } else {
            markAnnounce("device");
            cursorDevice.selectNext();
        }
    },
    mute: function () {
        cursorTrack.mute().toggle();
    },
    solo: function () {
        cursorTrack.solo().toggle();
    },
    select: function () {
        cursorTrack.arm().toggle();
    },
    duplicate: function () {
        application.duplicate();
    },
    pad_mode: function () {
        var position = cursorTrack.exists().get() ? cursorTrack.position().get() + 1 : -1;
        if (shift) {
            application.createAudioTrack(position);
            popup("New audio track");
        } else {
            application.createInstrumentTrack(position);
            popup("New instrument track");
        }
    },
    pattern: function () {
        if (shift) {
            scrollScenes(-1);
        } else {
            cursorTrack.stop();
        }
    },
    scene: function () {
        if (shift) {
            scrollScenes(1);
        } else {
            sceneBank.getItemAt(0).launch();
        }
    },
    navigate: function () {
        if (shift) {
            application.toggleMixer();
        } else {
            application.toggleDevices();
        }
    },
    step: function () {
        application.toggleNoteEditor();
    },
    browse: function () {
        application.toggleBrowserVisibility();
    },
    snap: function () {
        application.nextPanelLayout();
    },
    autowrite: function () {
        transport.isArrangerAutomationWriteEnabled().toggle();
    }
};

// --- LEDs and notifications --------------------------------------------------------

function flush() {
    var leds = {}, i, page, names, device;
    var hasTrack = cursorTrack.exists().get();

    leds[BUTTONS.play] = transport.isPlaying().get();
    leds[BUTTONS.rec] = transport.isArrangerRecordEnabled().get();
    leds[BUTTONS.restart] = transport.isArrangerLoopEnabled().get();
    leds[BUTTONS.grid] = transport.isMetronomeEnabled().get();
    leds[BUTTONS.autowrite] = transport.isArrangerAutomationWriteEnabled().get();
    leds[BUTTONS.note_repeat] = arp.isEnabled().get();
    leds[BUTTONS.mute] = hasTrack && cursorTrack.mute().get();
    leds[BUTTONS.solo] = hasTrack && cursorTrack.solo().get();
    leds[BUTTONS.select] = hasTrack && cursorTrack.arm().get();
    leds[BUTTONS.pattern] = hasTrack && !cursorTrack.isStopped().get();

    for (i = 0; i < 8; i++) {
        if (i < MODES.length) {
            leds[SOFTKEY_CCS[i]] = MODES[i] === mode;
        } else {
            leds[SOFTKEY_CCS[i]] = DIM;
        }
        if (!bankTracks[i].exists().get()) {
            leds[GROUP_CCS[i]] = OFF;
        } else {
            leds[GROUP_CCS[i]] = bankSelected[i].get() ? ON : DIM;
        }
    }
    sendLeds(leds);

    // announce the remote page / device the user just switched to
    page = remotes.selectedPageIndex().get();
    if (page !== lastPage) {
        lastPage = page;
        if (shouldAnnounce("page")) {
            names = remotes.pageNames().get();
            popup(cursorDevice.name().get() + ": "
                  + (page >= 0 && page < names.length ? names[page] : "Page " + (page + 1)));
        }
    }
    device = cursorDevice.exists().get() ? cursorDevice.name().get() : "";
    if (device !== lastDevice) {
        lastDevice = device;
        if (device && shouldAnnounce("device")) {
            popup("Device: " + device);
        }
    }
}

function sendLeds(leds) {
    var cc, value;
    for (cc in leds) {
        if (leds.hasOwnProperty(cc)) {
            value = leds[cc];
            if (value === true) {
                value = ON;
            } else if (value === false) {
                value = OFF;
            }
            if (sent[cc] !== value) {
                sent[cc] = value;
                midiOut.sendMidi(CC_STATUS, parseInt(cc, 10), value);
            }
        }
    }
}
