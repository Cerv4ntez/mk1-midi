-- SPDX-License-Identifier: GPL-2.0-or-later
-- Copyright (C) 2026 Cerv4ntez
--
-- Maschine MK1 (mk1-midi) for Renoise.
--
-- Reads the CCs the mk1-midi daemon sends on "Maschine MK1: MIDI Out" (channel 1,
-- profile renoise/profile.json) and lights the buttons through "LED Feedback In".
-- The pads are not handled here: they reach Renoise through its own MIDI input
-- (Preferences > MIDI), which may be the same device - the API documents that
-- a script and Renoise both receive the messages of a shared input.
--
-- Written against the Renoise Lua API 6.1 definitions (github.com/renoise/xrnx).

---------------------------------------------------------------------------
-- Layout: CC numbers from the profile (= mk1-midi's defaults)

local STATUS_CC = 0xB0              -- control change, MIDI channel 1

local CC = {
  mute = 24, solo = 25, select = 26, pattern = 30, scene = 31,
  nav_left = 89, nav_right = 90,
  softkey_1 = 102, softkey_2 = 103, softkey_3 = 104, softkey_4 = 105,
  softkey_5 = 106, softkey_6 = 107, softkey_7 = 108, softkey_8 = 109,
  restart = 110, step_left = 111, step_right = 112, grid = 113,
  play = 114, rec = 115, erase = 116, shift = 117,
}
local GROUP_CC = { 52, 53, 54, 55, 56, 57, 58, 59 }   -- group A..H
local PARAM_KNOB = { [14] = 1, [15] = 2, [16] = 3, [17] = 4,
                     [18] = 5, [19] = 6, [20] = 7, [21] = 8 }
local KNOB_VOLUME, KNOB_TEMPO, KNOB_SWING = 7, 22, 23

local INPUT_MATCH = { "maschine mk1", "midi out" }
local INPUT_EXCLUDE = "feedback"
local OUTPUT_MATCH = { "maschine mk1", "led feedback in" }

local LED_ON, LED_DIM, LED_OFF = 127, 24, 0
local VOLUME_FLOOR_DB = -60

---------------------------------------------------------------------------
-- State

local prefs = renoise.Document.create("MaschineMK1Preferences") {
  enabled = true,
}
renoise.tool().preferences = prefs

local midi_in = nil                 -- renoise.Midi.MidiInputDevice
local midi_out = nil                -- renoise.Midi.MidiOutputDevice
local shift = false
local led_cache = {}                -- cc -> last value sent
local song_observers = {}           -- { observable, notifier } pairs
local track_observers = {}          -- the same, for the selected track

local refresh                       -- forward declaration

---------------------------------------------------------------------------
-- Helpers

local function clamp(x, lo, hi)
  if x < lo then return lo end
  if x > hi then return hi end
  return x
end

local function current_song()
  -- renoise.song() is not available while no document exists yet
  local ok, s = pcall(renoise.song)
  if ok then return s end
  return nil
end

local function status(text)
  renoise.app():show_status("Maschine MK1: " .. text)
end

local function observe(list, observable, notifier)
  observable:add_notifier(notifier)
  list[#list + 1] = { observable, notifier }
end

local function release(list)
  for i = #list, 1, -1 do
    local observable, notifier = list[i][1], list[i][2]
    -- the object may already be gone (deleted track): ignore errors
    pcall(function()
      if observable:has_notifier(notifier) then
        observable:remove_notifier(notifier)
      end
    end)
    list[i] = nil
  end
end

local function find_device(names, required, excluded)
  for _, name in ipairs(names) do
    local lower = name:lower()
    local ok = not (excluded and lower:find(excluded, 1, true))
    for _, part in ipairs(required) do
      if not lower:find(part, 1, true) then
        ok = false
        break
      end
    end
    if ok then return name end
  end
  return nil
end

local function master_track(s)
  for _, track in ipairs(s.tracks) do
    if track.type == renoise.Track.TRACK_TYPE_MASTER then return track end
  end
  return nil
end

local function has_mute_solo(track)
  -- "Mute and solo states. Not available for the master track."
  return track.type ~= renoise.Track.TRACK_TYPE_MASTER
end

---------------------------------------------------------------------------
-- LEDs

-- The output's port can vanish under us (the daemon restarting) before the
-- devices-changed notification arrives: never let a send raise.
local function send_cc(cc, value)
  pcall(function() midi_out:send({ STATUS_CC, cc, value }) end)
end

local function set_led(cc, value)
  if value == true then value = LED_ON elseif not value then value = LED_OFF end
  if led_cache[cc] ~= value then
    led_cache[cc] = value
    send_cc(cc, value)
  end
end

-- tracks in banks of 8: the bank (0, 8, 16, ...) holding a track index
local function bank_of(index)
  return math.floor((index - 1) / 8) * 8
end

local function led_states(s)
  local t = s.transport
  local track = s.selected_track
  local leds = {
    [CC.play] = t.playing,
    [CC.rec] = t.edit_mode,
    [CC.grid] = t.metronome_enabled,
    [CC.select] = t.follow_player,
    [CC.softkey_1] = t.loop_pattern,
    [CC.softkey_2] = t.loop_block_enabled,
    [CC.softkey_3] = t.record_quantize_enabled,
    [CC.softkey_4] = t.metronome_precount_enabled,
    [CC.mute] = has_mute_solo(track)
                and track.mute_state ~= renoise.Track.MUTE_STATE_ACTIVE,
    [CC.solo] = has_mute_solo(track) and track.solo_state,
  }
  -- groups: the bank of 8 holding the selected track; the selected track
  -- bright, the other existing tracks dim
  local index = s.selected_track_index
  local bank = bank_of(index)
  for g = 1, 8 do
    local n = bank + g
    if n == index then
      leds[GROUP_CC[g]] = LED_ON
    elseif n <= #s.tracks then
      leds[GROUP_CC[g]] = LED_DIM
    else
      leds[GROUP_CC[g]] = LED_OFF
    end
  end
  return leds
end

refresh = function()
  if not (midi_out and midi_out.is_open) then return end
  local s = current_song()
  if not s then return end
  for cc, value in pairs(led_states(s)) do
    set_led(cc, value)
  end
end

local function leds_off()
  if midi_out and midi_out.is_open then
    for cc, value in pairs(led_cache) do
      if value ~= LED_OFF then send_cc(cc, LED_OFF) end
    end
  end
  led_cache = {}
end

---------------------------------------------------------------------------
-- Song observers

local function attach_track(s)
  release(track_observers)
  local track = s.selected_track
  if has_mute_solo(track) then
    observe(track_observers, track.mute_state_observable, refresh)
    observe(track_observers, track.solo_state_observable, refresh)
  end
end

local function detach_song()
  release(track_observers)
  release(song_observers)
end

local function attach_song()
  detach_song()
  local s = current_song()
  if not s then return end
  local t = s.transport
  local watched = {
    t.playing_observable,
    t.edit_mode_observable,
    t.metronome_enabled_observable,
    t.follow_player_observable,
    t.loop_pattern_observable,
    t.record_quantize_enabled_observable,
    t.metronome_precount_enabled_observable,
    -- loop_block_enabled has no observable before API 6.2: polled in idle
  }
  for _, observable in ipairs(watched) do
    observe(song_observers, observable, refresh)
  end
  local function track_changed()
    attach_track(s)
    refresh()
  end
  observe(song_observers, s.selected_track_index_observable, track_changed)
  observe(song_observers, s.tracks_observable, track_changed)
  attach_track(s)
  refresh()
end

---------------------------------------------------------------------------
-- Knobs (relative: 64 + n / 64 - n)

local function turn_param(s, k, d)
  local device = s.selected_track_device
  if not device then
    status("no track device selected")
    return
  end
  -- The API exposes the Active/bypass switch as 'is_active_parameter'; if
  -- 'parameters' also lists it first, skip it so knob 1 is a real parameter.
  local params = device.parameters
  local offset = 0
  if #params > 0 and params[1].name == device.is_active_parameter.name then
    offset = 1
  end
  local p = params[k + offset]
  if not p then return end
  local lo, hi = p.value_min, p.value_max
  local new = p.value + d * (hi - lo) / (shift and 512 or 128)
  local q = p.value_quantum
  if q and q > 0 then
    local snapped = lo + math.floor((new - lo) / q + 0.5) * q
    if snapped == p.value then
      snapped = p.value + (d > 0 and q or -q)
    end
    new = snapped
  end
  p.value = clamp(new, lo, hi)
  local name = device.display_name ~= "" and device.display_name or device.name
  status(("%s / %s: %s"):format(name, p.name, p.value_string))
end

local function turn_volume(s, d)
  local master = master_track(s)
  if not master then return end
  local p = master.postfx_volume
  local db = math.lin2db(p.value)
  if db < VOLUME_FLOOR_DB then db = VOLUME_FLOOR_DB - 0.5 end
  db = db + d * (shift and 0.1 or 0.5)
  local value = 0
  if db >= VOLUME_FLOOR_DB then value = math.db2lin(db) end
  p.value = clamp(value, p.value_min, p.value_max)
  status("master volume " .. p.value_string)
end

local function turn_tempo(s, d)
  local t = s.transport
  local bpm = t.bpm + d * (shift and 0.1 or 1)
  t.bpm = clamp(math.floor(bpm * 10 + 0.5) / 10, 32, 999)
  status(("%.1f BPM"):format(t.bpm))
end

local function turn_edit_step(s, d)
  local t = s.transport
  t.edit_step = clamp(t.edit_step + (d > 0 and 1 or -1), 0, 64)
  status("edit step " .. t.edit_step)
end

---------------------------------------------------------------------------
-- Buttons (act on press, value > 0)

local function toggle(t, key)
  t[key] = not t[key]
end

local function step_sequence(s, d)
  local count = #s.sequencer.pattern_sequence
  s.selected_sequence_index = clamp(s.selected_sequence_index + d, 1, count)
end

local function step_instrument(s, d)
  s.selected_instrument_index =
    clamp(s.selected_instrument_index + d, 1, #s.instruments)
  status("instrument " .. s.selected_instrument.name)
end

local function set_octave(t, d)
  t.octave = clamp(t.octave + d, 0, 8)
  status("octave " .. t.octave)
end

local function set_edit_step(t, d)
  t.edit_step = clamp(t.edit_step + d, 0, 64)
  status("edit step " .. t.edit_step)
end

local ACTIONS = {
  [CC.play] = function(s, t)
    if t.playing then
      t:stop()
    else
      t:start(renoise.Transport.PLAYMODE_CONTINUE_PATTERN)
    end
  end,
  -- "Start playing the currently edited pattern at the given line offset"
  [CC.restart] = function(s, t) t:start_at(1) end,
  [CC.rec] = function(s, t) toggle(t, "edit_mode") end,
  [CC.grid] = function(s, t) toggle(t, "metronome_enabled") end,
  [CC.select] = function(s, t) toggle(t, "follow_player") end,
  [CC.step_left] = function(s, t) step_sequence(s, -1) end,
  [CC.step_right] = function(s, t) step_sequence(s, 1) end,
  [CC.erase] = function(s, t)
    if shift then
      if s:can_redo() then s:redo() end
    else
      if s:can_undo() then s:undo() end
    end
  end,
  [CC.mute] = function(s, t)
    local track = s.selected_track
    if not has_mute_solo(track) then return end
    if track.mute_state == renoise.Track.MUTE_STATE_ACTIVE then
      track:mute()
    else
      track:unmute()
    end
  end,
  [CC.solo] = function(s, t)
    local track = s.selected_track
    if has_mute_solo(track) then toggle(track, "solo_state") end
  end,
  [CC.nav_left] = function(s, t) s:select_previous_track() end,
  [CC.nav_right] = function(s, t) s:select_next_track() end,
  [CC.pattern] = function(s, t) step_instrument(s, -1) end,
  [CC.scene] = function(s, t) step_instrument(s, 1) end,
  [CC.softkey_1] = function(s, t) toggle(t, "loop_pattern") end,
  [CC.softkey_2] = function(s, t) toggle(t, "loop_block_enabled") end,
  [CC.softkey_3] = function(s, t) toggle(t, "record_quantize_enabled") end,
  [CC.softkey_4] = function(s, t) toggle(t, "metronome_precount_enabled") end,
  [CC.softkey_5] = function(s, t) set_octave(t, -1) end,
  [CC.softkey_6] = function(s, t) set_octave(t, 1) end,
  [CC.softkey_7] = function(s, t) set_edit_step(t, -1) end,
  [CC.softkey_8] = function(s, t) set_edit_step(t, 1) end,
}

for g, cc in ipairs(GROUP_CC) do
  ACTIONS[cc] = function(s, t)
    -- SHIFT: jump to bank A-H (its first track); else a track of the current bank
    local n = shift and (g - 1) * 8 + 1 or bank_of(s.selected_track_index) + g
    if n <= #s.tracks then s.selected_track_index = n end
  end
end

---------------------------------------------------------------------------
-- MIDI input

local function on_midi(message)
  if #message ~= 3 or message[1] ~= STATUS_CC then return end
  local cc, value = message[2], message[3]
  if cc == CC.shift then
    shift = value > 0
    return
  end
  local s = current_song()
  if not s then return end

  local knob = PARAM_KNOB[cc]
  if knob or cc == KNOB_VOLUME or cc == KNOB_TEMPO or cc == KNOB_SWING then
    local d = value - 64
    if d == 0 then return end
    if knob then turn_param(s, knob, d)
    elseif cc == KNOB_VOLUME then turn_volume(s, d)
    elseif cc == KNOB_TEMPO then turn_tempo(s, d)
    else turn_edit_step(s, d) end
    return
  end

  local action = ACTIONS[cc]
  if action and value > 0 then
    action(s, s.transport)
    refresh()
  end
end

---------------------------------------------------------------------------
-- Devices

local function disconnect()
  leds_off()
  if midi_in and midi_in.is_open then midi_in:close() end
  if midi_out and midi_out.is_open then midi_out:close() end
  midi_in, midi_out = nil, nil
  shift = false
end

local function connect(verbose)
  disconnect()
  if not prefs.enabled.value then return end
  local in_name = find_device(renoise.Midi.available_input_devices(),
                              INPUT_MATCH, INPUT_EXCLUDE)
  local out_name = find_device(renoise.Midi.available_output_devices(),
                               OUTPUT_MATCH)
  if in_name then
    midi_in = renoise.Midi.create_input_device(in_name, on_midi)
  end
  if out_name then
    midi_out = renoise.Midi.create_output_device(out_name)
    refresh()
  end
  if in_name and out_name then
    if verbose then status("connected") end
  elseif verbose or in_name or out_name then
    status(("%s not found - is mk1-midi running?"):format(
      in_name and "LED Feedback In" or "MIDI Out"))
  end
end

local function set_enabled(on)
  prefs.enabled.value = on
  if on then
    connect(true)
  else
    disconnect()
    status("disabled")
  end
end

---------------------------------------------------------------------------
-- Tool hooks

local tool = renoise.tool()

tool:add_menu_entry {
  name = "Main Menu:Tools:Maschine MK1:Enabled",
  selected = function() return prefs.enabled.value end,
  invoke = function() set_enabled(not prefs.enabled.value) end,
}

tool:add_menu_entry {
  name = "Main Menu:Tools:Maschine MK1:Reconnect",
  active = function() return prefs.enabled.value end,
  invoke = function() connect(true) end,
}

tool.app_new_document_observable:add_notifier(attach_song)
tool.app_release_document_observable:add_notifier(detach_song)

-- block loop state has no observable in API 6.1; the LED cache keeps this cheap
tool.app_idle_observable:add_notifier(refresh)

tool.tool_will_unload_observable:add_notifier(function()
  detach_song()
  disconnect()
end)

-- the daemon (re)starting adds or removes its ports
renoise.Midi.devices_changed_observable():add_notifier(function()
  if prefs.enabled.value then connect(false) end
end)

-- preferences (the saved Enabled state) are loaded when this fires
tool.tool_finished_loading_observable:add_notifier(function()
  attach_song()
  connect(false)
end)
