// Native Instruments Maschine MK1 (via the mk1-midi daemon) for Mixxx 2.4/2.5.
//
// Every input goes through a script binding. The controller works on one
// "current deck" at a time (groups A-D choose it); LEDs are driven by
// sending the button's CC (or the pad's note) back to "LED Feedback In".
// Written in ES5 style on purpose.

var MaschineMK1 = {};

// --- MIDI numbers, as set by mixxx/profile.json (channel 1)

MaschineMK1.CC = {
    knob1: 14, knob2: 15, knob3: 16, knob4: 17,
    knob5: 18, knob6: 19, knob7: 20, knob8: 21,
    volume: 7, tempo: 22, swing: 23,
    mute: 24, solo: 25, browse: 87, navLeft: 89, navRight: 90,
    softkey1: 102, softkey8: 109,
    restart: 110, stepLeft: 111, stepRight: 112, grid: 113,
    play: 114, rec: 115, erase: 116, shift: 117, noteRepeat: 9,
    groupA: 52, groupE: 56
};
MaschineMK1.PAD_NOTE = 36;          // pad 1 (bottom left); pads 1-16 = 36-51

// LED values (the daemon lights at value / 2)
MaschineMK1.LED_ON = 127;
MaschineMK1.LED_HALF = 50;
MaschineMK1.LED_OFF = 0;

// Knob steps per relative tick (128 ticks = one knob turn with turns = 1.0)
MaschineMK1.STEP = 1 / 128;         // 0..1 parameters: one turn for the whole range
MaschineMK1.RATE_STEP = 1 / 512;    // pitch fader: four turns for the whole range
MaschineMK1.FINE = 1 / 8;           // with SHIFT held

MaschineMK1.BEATLOOPS = ["1", "2", "4", "8"];   // softkeys 1-4
MaschineMK1.NUM_DECKS = 4;
MaschineMK1.NUM_SAMPLERS = 8;
MaschineMK1.NUM_HOTCUES = 8;
MaschineMK1.NUM_FX_UNITS = 4;

// --- state

MaschineMK1.deck = 1;
MaschineMK1.shift = false;
MaschineMK1.padRelease = [];        // per pad: what to do when it is let go
MaschineMK1.buttonRelease = {};     // per CC: what to do when it is let go
MaschineMK1.deckConnections = [];   // follow the current deck
MaschineMK1.fixedConnections = [];  // samplers, recording, deck play states

// --- helpers

MaschineMK1.group = function() {
    return "[Channel" + MaschineMK1.deck + "]";
};

MaschineMK1.led = function(cc, value) {
    midi.sendShortMsg(0xB0, cc, value);
};

MaschineMK1.padLed = function(pad, value) {     // pad 1-16
    midi.sendShortMsg(0x90, MaschineMK1.PAD_NOTE + pad - 1, value);
};

MaschineMK1.boolLed = function(cc) {
    return function(value) {
        MaschineMK1.led(cc, value > 0 ? MaschineMK1.LED_ON : MaschineMK1.LED_OFF);
    };
};

MaschineMK1.connect = function(list, group, key, callback) {
    var conn = engine.makeConnection(group, key, callback);
    if (conn) {
        list.push(conn);
        conn.trigger();
    } else {
        print("MaschineMK1: cannot connect to " + group + "," + key);
    }
};

MaschineMK1.disconnectAll = function(list) {
    while (list.length > 0) {
        list.pop().disconnect();
    }
};

MaschineMK1.toggle = function(group, key) {
    engine.setValue(group, key, engine.getValue(group, key) > 0 ? 0 : 1);
};

// relative tick from the daemon: 64 +/- n
MaschineMK1.delta = function(value) {
    return value - 64;
};

MaschineMK1.nudge = function(group, key, value, step) {
    var d = MaschineMK1.delta(value) * step * (MaschineMK1.shift ? MaschineMK1.FINE : 1);
    var p = engine.getParameter(group, key) + d;
    engine.setParameter(group, key, Math.max(0, Math.min(1, p)));
};

// --- init / shutdown

MaschineMK1.init = function(_id, _debugging) {
    var i;
    if (engine.getValue("[App]", "num_decks") < MaschineMK1.NUM_DECKS) {
        engine.setValue("[App]", "num_decks", MaschineMK1.NUM_DECKS);
    }
    if (engine.getValue("[App]", "num_samplers") < MaschineMK1.NUM_SAMPLERS) {
        engine.setValue("[App]", "num_samplers", MaschineMK1.NUM_SAMPLERS);
    }
    for (i = 1; i <= MaschineMK1.NUM_SAMPLERS; i++) {
        MaschineMK1.connectSampler(i);
    }
    for (i = 1; i <= MaschineMK1.NUM_DECKS; i++) {
        MaschineMK1.connect(MaschineMK1.fixedConnections, "[Channel" + i + "]", "play",
            MaschineMK1.deckGroupLeds);
    }
    MaschineMK1.connect(MaschineMK1.fixedConnections, "[Recording]", "status",
        function(value) {
            // 1 = starting, 2 = recording
            MaschineMK1.led(MaschineMK1.CC.rec, value >= 2 ? MaschineMK1.LED_ON
                : value >= 1 ? MaschineMK1.LED_HALF : MaschineMK1.LED_OFF);
        });
    MaschineMK1.selectDeck(1);
};

MaschineMK1.shutdown = function() {
    var cc, n;
    MaschineMK1.disconnectAll(MaschineMK1.deckConnections);
    MaschineMK1.disconnectAll(MaschineMK1.fixedConnections);
    var ccs = [MaschineMK1.CC.mute, MaschineMK1.CC.solo, MaschineMK1.CC.restart,
        MaschineMK1.CC.grid, MaschineMK1.CC.play, MaschineMK1.CC.rec,
        MaschineMK1.CC.noteRepeat];
    for (cc = MaschineMK1.CC.softkey1; cc <= MaschineMK1.CC.softkey8; cc++) {
        ccs.push(cc);
    }
    for (n = 0; n < 8; n++) {
        ccs.push(MaschineMK1.CC.groupA + n);
    }
    for (n = 0; n < ccs.length; n++) {
        MaschineMK1.led(ccs[n], MaschineMK1.LED_OFF);
    }
    for (n = 1; n <= 16; n++) {
        MaschineMK1.padLed(n, MaschineMK1.LED_OFF);
    }
};

// --- deck selection (groups A-D) and its LEDs

MaschineMK1.selectDeck = function(deck) {
    var i, g = "[Channel" + deck + "]", list = MaschineMK1.deckConnections;
    MaschineMK1.disconnectAll(list);
    MaschineMK1.deck = deck;
    MaschineMK1.deckGroupLeds();

    MaschineMK1.connect(list, g, "play_indicator", MaschineMK1.boolLed(MaschineMK1.CC.play));
    MaschineMK1.connect(list, g, "cue_indicator", MaschineMK1.boolLed(MaschineMK1.CC.restart));
    MaschineMK1.connect(list, g, "sync_enabled", MaschineMK1.boolLed(MaschineMK1.CC.grid));
    MaschineMK1.connect(list, g, "pfl", MaschineMK1.boolLed(MaschineMK1.CC.mute));
    MaschineMK1.connect(list, g, "keylock", MaschineMK1.boolLed(MaschineMK1.CC.solo));
    for (i = 0; i < MaschineMK1.BEATLOOPS.length; i++) {
        MaschineMK1.connect(list, g, "beatloop_" + MaschineMK1.BEATLOOPS[i] + "_enabled",
            MaschineMK1.boolLed(MaschineMK1.CC.softkey1 + i));
    }
    MaschineMK1.connect(list, g, "loop_enabled", MaschineMK1.boolLed(MaschineMK1.CC.softkey1 + 6));
    MaschineMK1.connect(list, g, "quantize", MaschineMK1.boolLed(MaschineMK1.CC.softkey1 + 7));
    for (i = 1; i <= MaschineMK1.NUM_FX_UNITS; i++) {
        MaschineMK1.connect(list, "[EffectRack1_EffectUnit" + i + "]",
            "group_" + g + "_enable", MaschineMK1.boolLed(MaschineMK1.CC.groupE + i - 1));
    }
    for (i = 1; i <= MaschineMK1.NUM_HOTCUES; i++) {
        MaschineMK1.connect(list, g, "hotcue_" + i + "_status", MaschineMK1.hotcueLed(i));
    }
};

// A-D: the current deck bright, other playing decks half
MaschineMK1.deckGroupLeds = function() {
    for (var i = 1; i <= MaschineMK1.NUM_DECKS; i++) {
        var value = MaschineMK1.LED_OFF;
        if (i === MaschineMK1.deck) {
            value = MaschineMK1.LED_ON;
        } else if (engine.getValue("[Channel" + i + "]", "play") > 0) {
            value = MaschineMK1.LED_HALF;
        }
        MaschineMK1.led(MaschineMK1.CC.groupA + i - 1, value);
    }
};

// hotcue_X_status: 0 empty, 1 set, 2 active (previewing / saved loop on)
MaschineMK1.hotcueLed = function(n) {
    return function(value) {
        MaschineMK1.padLed(n, value >= 2 ? MaschineMK1.LED_ON
            : value >= 1 ? MaschineMK1.LED_HALF : MaschineMK1.LED_OFF);
    };
};

MaschineMK1.connectSampler = function(n) {
    var g = "[Sampler" + n + "]";
    var update = function() {
        var value = MaschineMK1.LED_OFF;
        if (engine.getValue(g, "play") > 0) {
            value = MaschineMK1.LED_ON;
        } else if (engine.getValue(g, "track_loaded") > 0) {
            value = MaschineMK1.LED_HALF;
        }
        MaschineMK1.padLed(8 + n, value);
    };
    MaschineMK1.connect(MaschineMK1.fixedConnections, g, "play", update);
    MaschineMK1.connect(MaschineMK1.fixedConnections, g, "track_loaded", update);
};

// --- buttons: (channel, control, value, status, group)

MaschineMK1.isPress = function(value) {
    return value > 0;
};

MaschineMK1.shiftButton = function(_ch, _control, value) {
    MaschineMK1.shift = MaschineMK1.isPress(value);
};

MaschineMK1.groupButton = function(_ch, control, value) {
    if (!MaschineMK1.isPress(value)) {
        return;
    }
    var n = control - MaschineMK1.CC.groupA;      // 0-7
    if (n < MaschineMK1.NUM_DECKS) {
        MaschineMK1.selectDeck(n + 1);
    } else {
        MaschineMK1.toggle("[EffectRack1_EffectUnit" + (n - 3) + "]",
            "group_" + MaschineMK1.group() + "_enable");
    }
};

// Sets key to 1 on press and back to 0 on release, on the deck that was
// current at the press (and remembers it, so SHIFT or a deck change in
// between cannot leave it stuck).
MaschineMK1.hold = function(control, value, group, key) {
    if (MaschineMK1.isPress(value)) {
        engine.setValue(group, key, 1);
        MaschineMK1.buttonRelease[control] = [group, key];
    } else {
        MaschineMK1.release(control);
    }
};

MaschineMK1.release = function(control) {
    var r = MaschineMK1.buttonRelease[control];
    if (r) {
        engine.setValue(r[0], r[1], 0);
        delete MaschineMK1.buttonRelease[control];
    }
};

MaschineMK1.play = function(_ch, _control, value) {
    if (MaschineMK1.isPress(value)) {
        MaschineMK1.toggle(MaschineMK1.group(), "play");
    }
};

MaschineMK1.restart = function(_ch, control, value) {
    MaschineMK1.hold(control, value, MaschineMK1.group(), "cue_default");
};

MaschineMK1.stepLeft = function(_ch, control, value) {
    MaschineMK1.hold(control, value, MaschineMK1.group(), "beatjump_backward");
};

MaschineMK1.stepRight = function(_ch, control, value) {
    MaschineMK1.hold(control, value, MaschineMK1.group(), "beatjump_forward");
};

// Grid: sync lock on/off; SHIFT+Grid: one-time beat sync
MaschineMK1.grid = function(_ch, control, value) {
    if (MaschineMK1.isPress(value) && MaschineMK1.shift) {
        MaschineMK1.hold(control, value, MaschineMK1.group(), "beatsync");
    } else if (MaschineMK1.isPress(value)) {
        MaschineMK1.toggle(MaschineMK1.group(), "sync_enabled");
    } else {
        MaschineMK1.release(control);
    }
};

MaschineMK1.rec = function(_ch, control, value) {
    MaschineMK1.hold(control, value, "[Recording]", "toggle_recording");
};

// Erase: reset the current deck's EQs and filter;
// SHIFT+Erase: eject the current deck, only while it is stopped
MaschineMK1.erase = function(_ch, control, value) {
    var g = MaschineMK1.group();
    if (!MaschineMK1.isPress(value)) {
        MaschineMK1.release(control);
        return;
    }
    if (MaschineMK1.shift) {
        if (engine.getValue(g, "play") === 0) {
            MaschineMK1.hold(control, value, g, "eject");
        }
        return;
    }
    var eq = "[EqualizerRack1_" + g + "_Effect1]";
    engine.reset(eq, "parameter1");
    engine.reset(eq, "parameter2");
    engine.reset(eq, "parameter3");
    engine.reset("[QuickEffectRack1_" + g + "]", "super1");
};

MaschineMK1.mute = function(_ch, _control, value) {
    if (MaschineMK1.isPress(value)) {
        MaschineMK1.toggle(MaschineMK1.group(), "pfl");
    }
};

MaschineMK1.solo = function(_ch, _control, value) {
    if (MaschineMK1.isPress(value)) {
        MaschineMK1.toggle(MaschineMK1.group(), "keylock");
    }
};

// Browse: load the selected track into the current deck;
// SHIFT+Browse: "Go to item" (expand a sidebar item, jump to the track list)
MaschineMK1.browse = function(_ch, control, value) {
    if (MaschineMK1.isPress(value) && MaschineMK1.shift) {
        MaschineMK1.hold(control, value, "[Library]", "GoToItem");
    } else {
        MaschineMK1.hold(control, value, MaschineMK1.group(), "LoadSelectedTrack");
    }
};

MaschineMK1.navLeft = function(_ch, control, value) {
    MaschineMK1.hold(control, value, "[Library]", "MoveFocusBackward");
};

MaschineMK1.navRight = function(_ch, control, value) {
    MaschineMK1.hold(control, value, "[Library]", "MoveFocusForward");
};

// Softkeys: 1-4 beatloop 1/2/4/8, 5 halve, 6 double, 7 reloop, 8 quantize
MaschineMK1.softkey = function(_ch, control, value) {
    var n = control - MaschineMK1.CC.softkey1 + 1;     // 1-8
    var g = MaschineMK1.group();
    if (n <= 4) {
        MaschineMK1.hold(control, value, g,
            "beatloop_" + MaschineMK1.BEATLOOPS[n - 1] + "_toggle");
    } else if (n === 5) {
        MaschineMK1.hold(control, value, g, "loop_halve");
    } else if (n === 6) {
        MaschineMK1.hold(control, value, g, "loop_double");
    } else if (n === 7) {
        MaschineMK1.hold(control, value, g, "reloop_toggle");
    } else if (MaschineMK1.isPress(value)) {
        MaschineMK1.toggle(g, "quantize");
    }
};

// Note Repeat: reverse roll (censor) while held
MaschineMK1.noteRepeat = function(_ch, control, value) {
    MaschineMK1.hold(control, value, MaschineMK1.group(), "reverseroll");
};

// --- pads: note on (0x90, velocity > 0) = press; note off (0x80) or
// note on velocity 0 = release

MaschineMK1.pad = function(_ch, control, value, status) {
    var pad = control - MaschineMK1.PAD_NOTE + 1;       // 1-16
    var press = (status & 0xF0) === 0x90 && value > 0;
    var r;
    if (pad < 1 || pad > 16) {
        return;
    }
    if (!press) {
        r = MaschineMK1.padRelease[pad];
        if (r) {
            engine.setValue(r[0], r[1], 0);
        }
        MaschineMK1.padRelease[pad] = null;
        return;
    }
    if (pad <= 8) {
        MaschineMK1.hotcuePad(pad);
    } else {
        MaschineMK1.samplerPad(pad - 8);
    }
};

// pads 1-8: hotcue 1-8 of the current deck (set / jump / preview while
// held); SHIFT: clear it
MaschineMK1.hotcuePad = function(n) {
    var g = MaschineMK1.group();
    var key = "hotcue_" + n + (MaschineMK1.shift ? "_clear" : "_activate");
    engine.setValue(g, key, 1);
    MaschineMK1.padRelease[n] = [g, key];
};

// pads 9-16: sampler 1-8. Empty: load the selected track; loaded: play
// from its cue point. SHIFT: stop it if playing, else eject it.
MaschineMK1.samplerPad = function(n) {
    var g = "[Sampler" + n + "]";
    var pad = 8 + n;
    if (MaschineMK1.shift) {
        if (engine.getValue(g, "play") > 0) {
            engine.setValue(g, "play", 0);
        } else {
            engine.setValue(g, "eject", 1);
            MaschineMK1.padRelease[pad] = [g, "eject"];
        }
    } else if (engine.getValue(g, "track_loaded") === 0) {
        engine.setValue(g, "LoadSelectedTrack", 1);
        MaschineMK1.padRelease[pad] = [g, "LoadSelectedTrack"];
    } else {
        engine.setValue(g, "cue_gotoandplay", 1);
        MaschineMK1.padRelease[pad] = [g, "cue_gotoandplay"];
    }
};

// --- knobs (relative, 64 +/- n); SHIFT = fine

MaschineMK1.eqHigh = function(_ch, _control, value) {
    MaschineMK1.nudge("[EqualizerRack1_" + MaschineMK1.group() + "_Effect1]", "parameter3",
        value, MaschineMK1.STEP);
};

MaschineMK1.eqMid = function(_ch, _control, value) {
    MaschineMK1.nudge("[EqualizerRack1_" + MaschineMK1.group() + "_Effect1]", "parameter2",
        value, MaschineMK1.STEP);
};

MaschineMK1.eqLow = function(_ch, _control, value) {
    MaschineMK1.nudge("[EqualizerRack1_" + MaschineMK1.group() + "_Effect1]", "parameter1",
        value, MaschineMK1.STEP);
};

MaschineMK1.filter = function(_ch, _control, value) {
    MaschineMK1.nudge("[QuickEffectRack1_" + MaschineMK1.group() + "]", "super1",
        value, MaschineMK1.STEP);
};

MaschineMK1.pregain = function(_ch, _control, value) {
    MaschineMK1.nudge(MaschineMK1.group(), "pregain", value, MaschineMK1.STEP);
};

MaschineMK1.volume = function(_ch, _control, value) {
    MaschineMK1.nudge(MaschineMK1.group(), "volume", value, MaschineMK1.STEP);
};

// clockwise = faster, whichever way the pitch fader is oriented (rate_dir)
MaschineMK1.rate = function(_ch, _control, value) {
    var g = MaschineMK1.group();
    var dir = engine.getValue(g, "rate_dir") < 0 ? -1 : 1;
    MaschineMK1.nudge(g, "rate", value, MaschineMK1.RATE_STEP * dir);
};

MaschineMK1.crossfader = function(_ch, _control, value) {
    MaschineMK1.nudge("[Master]", "crossfader", value, MaschineMK1.STEP);
};

MaschineMK1.mainGain = function(_ch, _control, value) {
    MaschineMK1.nudge("[Master]", "gain", value, MaschineMK1.STEP);
};

MaschineMK1.headMix = function(_ch, _control, value) {
    MaschineMK1.nudge("[Master]", "headMix", value, MaschineMK1.STEP);
};

// Tempo knob: move through the library; SHIFT: by pages
MaschineMK1.library = function(_ch, _control, value) {
    engine.setValue("[Library]", MaschineMK1.shift ? "ScrollVertical" : "MoveVertical",
        MaschineMK1.delta(value));
};
