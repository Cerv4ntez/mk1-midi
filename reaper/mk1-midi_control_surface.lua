-- mk1-midi control surface for REAPER
--
-- A deferred Lua ReaScript that turns the Maschine MK1, running under the
-- mk1-midi daemon with the "reaper" profile, into a control surface: it reads
-- the controller's CCs from REAPER's MIDI input history and lights the
-- buttons through the "LED Feedback In" MIDI output.
--
-- Run it once from Actions > Load ReaScript, or let reaper/install.sh start
-- it from Scripts/__startup.lua. Run it again (or answer "Terminate
-- instances" in REAPER's prompt) to stop it; the LEDs go dark on exit.
-- Layout: reaper/README.md in the mk1-midi repository.

---------------------------------------------------------------- settings ---

-- Lower-case substrings that pick the MIDI devices out of REAPER's lists.
-- REAPER's names depend on the MIDI backend (e.g. "Maschine MK1: MIDI Out"
-- with ALSA, "Midi-Bridge:Maschine MK1: MIDI Out (capture)" via PipeWire).
local INPUT_MATCH = { 'maschine', 'midi out' }
local OUTPUT_MATCH = { 'led feedback' }

local CHANNEL = 1               -- the profile's "channel"

-- Knob steps per relative tick (normal, with SHIFT held)
local VOL_DB_STEP = { 0.5, 0.1 }        -- dB
local PAN_STEP = { 0.01, 0.002 }        -- -1..1
local FX_STEP = { 1 / 200, 1 / 1000 }   -- normalized 0..1
local BPM_STEP = { 1.0, 0.1 }           -- BPM
local MAX_DB = 12.0                     -- top of the volume range
local MIN_DB = -90.0                    -- below this the volume is -inf

-- LED values sent to the daemon (it lights the LED at value / 2)
local OFF, DIM, ON = 0, 24, 127

-- Native action command IDs (from REAPER 7.86's action table)
local CMD_METRONOME = 40364     -- Options: Toggle metronome
local CMD_PREV_MARKER = 40172   -- Markers: Go to previous marker/project start
local CMD_NEXT_MARKER = 40173   -- Markers: Go to next marker/project end
local CMD_DUPLICATE = 41295     -- Item: Duplicate items
local CMD_SCROLL_TO_SEL = 40913 -- Track: Vertical scroll selected tracks into view

------------------------------------------------------------ controller ---

-- mk1-midi's default CC numbers (pinned by reaper/profile.json)
local CC = {
  mute = 24, solo = 25, select = 26, duplicate = 27, navigate = 28,
  pad_mode = 29, pattern = 30, scene = 31, control = 85, step = 86,
  browse = 87, sampling = 88, nav_left = 89, nav_right = 90,
  autowrite = 118, snap = 119, restart = 110, step_left = 111,
  step_right = 112, grid = 113, play = 114, rec = 115, erase = 116,
  shift = 117, note_repeat = 9,
}
local SOFTKEY = { 102, 103, 104, 105, 106, 107, 108, 109 }
local GROUP = { 52, 53, 54, 55, 56, 57, 58, 59 }
local KNOB = { 14, 15, 16, 17, 18, 19, 20, 21 }
local KNOB_VOLUME, KNOB_TEMPO, KNOB_SWING = 7, 22, 23

local MODES = { 'fx', 'volume', 'pan', 'send1', 'send2', 'track' }

local r = reaper
local EXT = 'mk1-midi'          -- ExtState section

----------------------------------------------------------------- state ---

local mode = 'volume'
local bank = 0                  -- first track of the bank = bank * 8
local fx_page = 0               -- FX parameters fx_page*8+1 .. +8
local fx_slot = 0               -- FX of the selected track when none is focused
local shift = false

local in_dev, out_dev = nil, nil
local last_seq = nil            -- newest MIDI history sequence number handled
local led = {}                  -- cc -> value last sent
local last_scan, last_full = -1e9, -1e9
local last_proj, last_sel = nil, nil
local stopping = false

---------------------------------------------------------------- helpers ---

local function log(msg)
  r.ShowConsoleMsg('mk1-midi: ' .. msg .. '\n')
end

local function matches(name, words)
  name = name:lower()
  for _, w in ipairs(words) do
    if not name:find(w, 1, true) then return false end
  end
  return true
end

local function find_device(count, getname, words)
  for i = 0, count - 1 do
    local present, name = getname(i, '')
    if present and name and matches(name, words) then return i, name end
  end
end

local function scan_devices()
  local i, name = find_device(r.GetNumMIDIInputs(),
    r.GetMIDIInputNameNoAlias or r.GetMIDIInputName, INPUT_MATCH)
  if i ~= in_dev then
    in_dev = i
    log(i and ('input ' .. i .. ': ' .. name) or
      'input "MIDI Out" not found (enable it in Preferences > MIDI Inputs)')
  end
  local o, oname = find_device(r.GetNumMIDIOutputs(),
    r.GetMIDIOutputNameNoAlias or r.GetMIDIOutputName, OUTPUT_MATCH)
  if o ~= out_dev then
    out_dev = o
    led = {}
    log(o and ('output ' .. o .. ': ' .. oname) or
      'output "LED Feedback In" not found (enable it in Preferences > MIDI Outputs)')
  end
end

local function set_led(cc, value)
  if out_dev and led[cc] ~= value then
    r.StuffMIDIMessage(16 + out_dev, 0xB0 | (CHANNEL - 1), cc, value)
    led[cc] = value
  end
end

local function clamp(v, lo, hi)
  return v < lo and lo or (v > hi and hi or v)
end

local function track(i)         -- 0-based index, nil if there is none
  if i >= 0 and i < r.CountTracks(0) then return r.GetTrack(0, i) end
end

local function selected()
  return r.GetSelectedTrack(0, 0)
end

local function track_index(tr)  -- 0-based
  return math.floor(r.GetMediaTrackInfo_Value(tr, 'IP_TRACKNUMBER')) - 1
end

local function num_banks()
  return math.max(1, (r.CountTracks(0) + 7) // 8)
end

local function select_track(tr)
  if not tr then return end
  r.SetOnlyTrackSelected(tr)
  r.Main_OnCommand(CMD_SCROLL_TO_SEL, 0)
  r.SetMixerScroll(tr)
end

local function vol_step(v, ticks)       -- amplitude -> amplitude
  local step = VOL_DB_STEP[shift and 2 or 1] * ticks
  local db = v > 0 and 20 * math.log(v, 10) or -math.huge
  if db < MIN_DB then
    if step <= 0 then return 0 end
    db = MIN_DB
  end
  db = math.min(db + step, MAX_DB)
  if db < MIN_DB then return 0 end
  return 10 ^ (db / 20)
end

local function pan_step(p, ticks)
  return clamp(p + PAN_STEP[shift and 2 or 1] * ticks, -1, 1)
end

local function turn_volume(tr, ticks)
  if not tr then return end
  r.CSurf_OnVolumeChangeEx(tr, vol_step(r.GetMediaTrackInfo_Value(tr, 'D_VOL'), ticks),
    false, false)
end

local function turn_pan(tr, ticks)
  if not tr then return end
  r.CSurf_OnPanChangeEx(tr, pan_step(r.GetMediaTrackInfo_Value(tr, 'D_PAN'), ticks),
    false, false)
end

local function turn_send(tr, send, ticks)     -- send: 0-based
  if not tr or send >= r.GetTrackNumSends(tr, 0) then return end
  local v = r.GetTrackSendInfo_Value(tr, 0, send, 'D_VOL')
  r.CSurf_OnSendVolumeChange(tr, send, vol_step(v, ticks), false)
end

-- The FX the FX knobs control: the focused FX window if it belongs to the
-- selected track, otherwise FX number fx_slot of the selected track. After
-- SHIFT+page picks an FX, that choice wins until another window is focused.
local last_focus, last_target, fx_pinned = nil, nil, false

local function fx_target()
  local tr = selected()
  if not tr then return end
  local count = r.TrackFX_GetCount(tr)
  local ok, tidx, item, _, fx = r.GetTouchedOrFocusedFX(1)
  local focus = ok and (tidx .. ':' .. item .. ':' .. fx) or ''
  if focus ~= last_focus then
    last_focus, fx_pinned = focus, false
  end
  local target
  if not fx_pinned and ok and item == -1 and tidx == track_index(tr) then
    target = fx
  elseif count > 0 then
    fx_slot = clamp(fx_slot, 0, count - 1)
    target = fx_slot
  else
    return
  end
  -- another plugin: start at its first page (an old page may not exist there)
  local key = r.GetTrackGUID(tr) .. ':' .. target
  if key ~= last_target then
    last_target, fx_page = key, 0
  end
  return tr, target
end

local function turn_fx(knob, ticks)
  local tr, fx = fx_target()
  if not tr then return end
  local param = fx_page * 8 + knob - 1
  if param >= r.TrackFX_GetNumParams(tr, fx) then return end
  local v = r.TrackFX_GetParamNormalized(tr, fx, param)
  r.TrackFX_SetParamNormalized(tr, fx, param,
    clamp(v + FX_STEP[shift and 2 or 1] * ticks, 0, 1))
end

------------------------------------------------------------ input -------

local function on_knob(cc, ticks)
  if cc == KNOB_VOLUME then
    turn_volume(r.GetMasterTrack(0), ticks)
  elseif cc == KNOB_TEMPO then
    local bpm = r.Master_GetTempo() + BPM_STEP[shift and 2 or 1] * ticks
    r.SetCurrentBPM(0, clamp(bpm, 1, 960), false)
  elseif cc == KNOB_SWING then
    turn_pan(selected(), ticks)
  else
    local k
    for i, c in ipairs(KNOB) do if c == cc then k = i end end
    if not k then return end
    if mode == 'fx' then
      turn_fx(k, ticks)
    elseif mode == 'track' then
      local tr = selected()
      if k == 1 then turn_volume(tr, ticks)
      elseif k == 2 then turn_pan(tr, ticks)
      else turn_send(tr, k - 3, ticks) end
    else
      local tr = track(bank * 8 + k - 1)
      if mode == 'volume' then turn_volume(tr, ticks)
      elseif mode == 'pan' then turn_pan(tr, ticks)
      elseif mode == 'send1' then turn_send(tr, 0, ticks)
      elseif mode == 'send2' then turn_send(tr, 1, ticks) end
    end
  end
end

local function page(dir)        -- softkeys 7/8
  if mode == 'fx' then
    local tr, fx = fx_target()
    if not tr then return end
    if shift then               -- previous / next FX in the chain
      local base = fx < 0x1000000 and fx or fx_slot   -- not input/container FX
      fx_slot = clamp(base + dir, 0, r.TrackFX_GetCount(tr) - 1)
      fx_page, fx_pinned = 0, true
    else
      local pages = math.max(1, (r.TrackFX_GetNumParams(tr, fx) + 7) // 8)
      fx_page = clamp(fx_page + dir, 0, pages - 1)
    end
  elseif mode == 'track' then
    local tr = selected()
    local i = tr and track_index(tr) + dir or 0
    select_track(track(i))
  else
    bank = clamp(bank + dir, 0, num_banks() - 1)
  end
end

local function toggle_track(param, fn)
  local tr = selected()
  if not tr then return end
  local on = r.GetMediaTrackInfo_Value(tr, param) ~= 0
  fn(tr, on and 0 or 1, false)
end

local function on_press(cc)
  for i = 1, 6 do
    if cc == SOFTKEY[i] then
      mode = MODES[i]
      return
    end
  end
  if cc == SOFTKEY[7] then return page(-1) end
  if cc == SOFTKEY[8] then return page(1) end
  for i, c in ipairs(GROUP) do
    if cc == c then
      if shift then
        if (i - 1) < num_banks() then bank = i - 1 end
      else
        select_track(track(bank * 8 + i - 1))
      end
      return
    end
  end

  if cc == CC.play then
    if shift then r.OnPauseButton()
    elseif r.GetPlayState() & 1 == 1 then r.OnStopButton()
    else r.OnPlayButton() end
  elseif cc == CC.restart then
    if shift then r.CSurf_GoEnd() else r.CSurf_GoStart() end
  elseif cc == CC.rec then
    r.CSurf_OnRecord()
  elseif cc == CC.grid then
    r.Main_OnCommand(CMD_METRONOME, 0)
  elseif cc == CC.step_left then
    r.Main_OnCommand(CMD_PREV_MARKER, 0)
  elseif cc == CC.step_right then
    r.Main_OnCommand(CMD_NEXT_MARKER, 0)
  elseif cc == CC.erase then
    if shift then r.Undo_DoRedo2(0) else r.Undo_DoUndo2(0) end
  elseif cc == CC.mute then
    toggle_track('B_MUTE', r.CSurf_OnMuteChangeEx)
  elseif cc == CC.solo then
    toggle_track('I_SOLO', r.CSurf_OnSoloChangeEx)
  elseif cc == CC.select then
    toggle_track('I_RECARM', r.CSurf_OnRecArmChangeEx)
  elseif cc == CC.nav_left or cc == CC.nav_right then
    local dir = cc == CC.nav_left and -1 or 1
    if shift then
      bank = clamp(bank + dir, 0, num_banks() - 1)
    else
      local tr = selected()
      select_track(track(tr and track_index(tr) + dir or 0))
    end
  elseif cc == CC.pattern then
    r.GetSetRepeat(2)
  elseif cc == CC.scene then
    local pos = r.GetPlayState() & 1 == 1 and r.GetPlayPosition() or r.GetCursorPosition()
    r.AddProjectMarker(0, false, pos, 0, '', -1)
  elseif cc == CC.duplicate then
    r.Main_OnCommand(CMD_DUPLICATE, 0)
  end
end

local KNOB_CC = { [KNOB_VOLUME] = true, [KNOB_TEMPO] = true, [KNOB_SWING] = true }
for _, c in ipairs(KNOB) do KNOB_CC[c] = true end

local function on_midi(b1, b2, b3)
  if b1 ~= (0xB0 | (CHANNEL - 1)) then return end      -- CCs on our channel only
  if KNOB_CC[b2] then
    if b3 ~= 64 then on_knob(b2, b3 - 64) end
  elseif b2 == CC.shift then
    shift = b3 > 0
  elseif b3 > 0 then
    on_press(b2)
  end
end

-- MIDI_GetRecentInputEvent(0) latches the newest state; idx 1, 2, ... walk
-- back in time. Handle everything newer than last_seq, oldest first.
local function poll_midi()
  local events = {}
  local newest
  for idx = 0, 1023 do
    local seq, buf, _, dev = r.MIDI_GetRecentInputEvent(idx)
    if seq == 0 then break end
    if idx == 0 then newest = seq end
    if last_seq == nil or seq <= last_seq then break end
    if in_dev and (dev & 0xFFFF) == in_dev and #buf >= 3 then
      events[#events + 1] = buf
    end
  end
  if newest then last_seq = newest elseif last_seq == nil then last_seq = 0 end
  for i = #events, 1, -1 do
    local b1, b2, b3 = events[i]:byte(1, 3)
    on_midi(b1, b2, b3)
  end
end

------------------------------------------------------------ feedback ----

local function lvl(on) return on and ON or OFF end

local function update_leds()
  local play = r.GetPlayState()
  set_led(CC.play, lvl(play & 1 == 1))
  set_led(CC.rec, lvl(play & 4 == 4))
  set_led(CC.restart, DIM)
  set_led(CC.grid, lvl(r.GetToggleCommandState(CMD_METRONOME) == 1))
  set_led(CC.pattern, lvl(r.GetSetRepeat(-1) == 1))
  set_led(CC.step_left, DIM)
  set_led(CC.step_right, DIM)
  set_led(CC.erase, DIM)
  set_led(CC.scene, DIM)
  set_led(CC.duplicate, DIM)
  set_led(CC.shift, lvl(shift))

  local sel = selected()
  local function track_led(cc, param)
    if not sel then return set_led(cc, OFF) end
    set_led(cc, r.GetMediaTrackInfo_Value(sel, param) ~= 0 and ON or DIM)
  end
  track_led(CC.mute, 'B_MUTE')
  track_led(CC.solo, 'I_SOLO')
  track_led(CC.select, 'I_RECARM')

  local count = r.CountTracks(0)
  local sel_idx = sel and track_index(sel) or -1
  set_led(CC.nav_left, sel_idx > 0 and DIM or OFF)
  set_led(CC.nav_right, sel_idx < count - 1 and DIM or OFF)

  for i = 1, 6 do set_led(SOFTKEY[i], mode == MODES[i] and ON or DIM) end
  local prev, nxt
  if mode == 'fx' then
    local tr, fx = fx_target()
    if tr then
      local pages = (r.TrackFX_GetNumParams(tr, fx) + 7) // 8
      prev, nxt = fx_page > 0, fx_page < pages - 1
    end
  elseif mode == 'track' then
    prev, nxt = sel_idx > 0, sel_idx < count - 1
  else
    prev, nxt = bank > 0, bank < num_banks() - 1
  end
  set_led(SOFTKEY[7], prev and DIM or OFF)
  set_led(SOFTKEY[8], nxt and DIM or OFF)

  for i = 1, 8 do
    local v
    if shift then               -- banks: bright = current, dim = has tracks
      v = (i - 1 == bank) and ON or ((i - 1) * 8 < count and DIM or OFF)
    else
      local t = bank * 8 + i - 1
      v = t == sel_idx and ON or (t < count and DIM or OFF)
    end
    set_led(GROUP[i], v)
  end
end

local ALL_LEDS = {}
for _, c in pairs(CC) do ALL_LEDS[#ALL_LEDS + 1] = c end
for _, t in ipairs({ SOFTKEY, GROUP }) do
  for _, c in ipairs(t) do ALL_LEDS[#ALL_LEDS + 1] = c end
end

local function leds_off()
  if not out_dev then return end
  for _, c in ipairs(ALL_LEDS) do
    if c ~= CC.control then
      r.StuffMIDIMessage(16 + out_dev, 0xB0 | (CHANNEL - 1), c, 0)
    end
  end
  led = {}
end

---------------------------------------------------------------- main ----

local function follow_context(now)
  -- compare by address/GUID strings, not by the userdata values themselves
  local proj = tostring(r.EnumProjects(-1))
  local seltr = selected()
  local sel = seltr and r.GetTrackGUID(seltr) or ''
  if proj ~= last_proj then
    last_proj = proj
    bank, fx_page, fx_slot = 0, 0, 0
    led = {}
  end
  if sel ~= last_sel then
    last_sel = sel
    fx_page, fx_slot = 0, 0
    if seltr then bank = track_index(seltr) // 8 end
    led = {}
  end
  bank = clamp(bank, 0, num_banks() - 1)
  if now - last_full > 5 then   -- resend everything now and then (daemon restarts)
    last_full = now
    led = {}
  end
end

local function loop()
  if stopping then return end
  local now = r.time_precise()
  if r.GetExtState(EXT, 'quit') == '1' then
    r.DeleteExtState(EXT, 'quit', false)
    return                      -- atexit does the cleanup
  end
  r.SetExtState(EXT, 'heartbeat', tostring(now), false)
  if now - last_scan > 2 then
    last_scan = now
    scan_devices()
  end
  poll_midi()
  follow_context(now)
  update_leds()
  r.defer(loop)
end

-- Only one instance: if another one is alive, ask it to stop and quit
-- (so running the script a second time works as an off switch).
local hb = tonumber(r.GetExtState(EXT, 'heartbeat'))
r.DeleteExtState(EXT, 'quit', false)
if hb and r.time_precise() - hb >= 0 and r.time_precise() - hb < 1.0 then
  r.SetExtState(EXT, 'quit', '1', false)
  return
end

local _, _, section, cmd = r.get_action_context()
local function set_toggle(state)
  if cmd and cmd > 0 then
    r.SetToggleCommandState(section, cmd, state)
    r.RefreshToolbar2(section, cmd)
  end
end

r.atexit(function()
  stopping = true
  leds_off()
  set_toggle(0)
  r.DeleteExtState(EXT, 'heartbeat', false)
end)

set_toggle(1)
loop()
