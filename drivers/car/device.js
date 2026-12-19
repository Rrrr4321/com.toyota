// Toyota (com.toyota) - drivers/car/device.js - one car, read + car commands - v1.9.2 - 2026-12-19 10:00
// ------------------------------------------------------------------------
// Key Features:
// - Target: one Toyota (by VIN) through the MyToyota Europe cloud (lib/toyota.js; reads never wake the car - only commands, and v1.7.0 fresh_data when the user allows it).
// - Reads every "Read every" minutes (setting, min 15) by its own timer; no flow is needed.
// - Capabilities: battery %, range, charging yes/no + the car's charging text, odometer, km driven today,
//   distance from home, at home, pre-heat running, cabin temperature (only while pre-heat runs), pre-heat target,
//   heaters on, time of the car's last report, result of the last read.
// - v1.1: "Locked" (yes / no) and "Open" (which doors / windows are open, "all closed") from the car's last status
//   report (cached, no wake). Cars that do not report it keep both empty. Older devices get the two capabilities
//   added at start.
// - v1.1.1 fast lock check: between the normal reads, every "Lock check every" minutes (setting 1-15, default 1) ONE
//   small cached read of the doors only (lib readDoors: no wake, never a password login). Skipped while a login is
//   blocked, during a 12 h wait or back-off, while a read runs, and for a car without door status. Toyota answering
//   "too many requests" = lock check slowed to every 60 min + device warning, back to normal after 60 min.
// - v1.2 pre-heat: flow actions "Start pre-heat" / "Stop pre-heat" (lib preheat - wakes the car; v1.3 / v1.7.0 added the other wake paths).
//   Guards (12 V battery + account): start at most once per 10 min and "Pre-heat starts per day" (setting, default 4);
//   no start below "Lowest battery for pre-heat" (setting, default 20 %) unless charging; stop at most once per 30 s;
//   never while a login is blocked or during a 12 h wait. The fast check now also reads the pre-heat state, so the
//   result shows within about a minute (and a pre-heat started in the MyToyota app too).
// - v1.3 car commands (lib remote / charge - EACH WAKES THE CAR): lock / unlock, tailgate, hazard lights, headlights,
//   horn, buzzer, find vehicle, ventilation, climate settings, engine (hybrids), windows, charge now, the car's next
//   charge time. Unlock / tailgate unlock / window opening, engine start and charging only when their device setting
//   allows it (all OFF by default). Limits are device settings: commands per day, minutes between commands, lowest
//   battery, how long to wait for the car's confirmation. "Securing" commands (lock, tailgate lock, hazard / headlights
//   off, engine stop, windows close) are always allowed past those limits, within their own settings (per day,
//   seconds apart). Owner 30 Nov "no fixed delays": every wait / limit of the commands is a device setting.
//   Toyota has no command-status call, so the app reads the car's next cached report: lock / unlock = the lock state,
//   charge now = charging. A command the car does not report (horn, lights ...) ends as "accepted". Every command
//   fires the trigger "A car command finished" (command, ok, result); the action card fails with the reason.
//   Hazard lights / headlights on = automatic "off" after "Lights off after" minutes (setting, default 5; a light left
//   on drains the 12 V battery at 5-10 A); kept in the store, so it also runs after an app restart.
// - Device trigger "Car data was read" after every read; on a failed read it brings the last known values with
//   the reason in "Last read", plus trigger "Reading the car failed". Before the first good read a failure fires
//   only "Reading the car failed" (never 0 % to a flow).
// - Lock-out safety: a refused login is never retried until the e-mail or password is changed in the device
//   settings (or "Read the car now" is used); data refused right after a login = no reads for 12 h;
//   3 other failures in a row = every 60 min. Problems show as a device warning.
// - Distance from home = from the Homey's own location (permission homey:manager:geolocation).
// - km today = odometer now minus the first odometer read of the local day.
// - v1.4 command record: every car command and pre-heat (from a Flow, or the app's own lights auto-off) gets one
//   record - source, pressed / sent / answered / confirmed times, Toyota's answer + code, seconds per step. The last
//   CMD_LOG.keep records stay in the device store; the newest is shown as "Last command" and written to the app log;
//   all are readable over the app API (GET /api/app/com.toyota/commands, app.js + api.js).
// - v1.4.1 device-page buttons (capabilities toyota_btn_<command>): lock, unlock, hazard lights on / off, horn, buzzer,
//   tailgate unlock / lock, charge now, pre-heat start / stop. A press runs the SAME command path as the Flow cards
//   (same gates, limits, record - source "button"); a refusal is shown as the press's error. The tile itself has no
//   quick action (no onoff; every button has uiQuickAction false), so a tap on the tile only opens the device.
// - v1.4.2: no "hazard lights off" - Toyota Europe refuses it (CTP-REMOTE-40006) and the car switches its hazard
//   lights off by itself after about a minute. The off button is removed, the Flow value is refused without sending,
//   hazard lights get no automatic off. Confirmation reads start earlier: at +4 s and +7 s after sending, then every
//   "cmd_poll_s" seconds (cached reads, never wake the car).
// - v1.4.5 cars with a fuel tank (hybrid / petrol): "Fuel level" (%), "Range on fuel" (km) and "Warning lights"
//   (how many the car reports), from the same full read (no extra call; every "Read every" minutes). The three
//   capabilities are added the first time the car reports a fuel level, so electric cars stay as they are.
//   Trigger "The fuel level dropped below" fires once when the level goes from at or above a Flow's limit to below it.
// - v1.5.0 no password kept: the device keeps only Toyota's tokens (own token set per car) and a random loginId. The
//   password is typed only at pairing or Repair (driver onRepair -> relogged). A device of an older version moves over
//   by itself (_moveToTokens): its tokens stay, the password setting is emptied. When Toyota refuses the refresh token
//   the read ends with code 'relogin': reads stop (block) and the device warning says to log in again with Repair.
//   The refresh token's own end time is written to the app log when it changes (to learn Toyota's lifetime).
// - v1.6.0 (forum wishes of other car apps): dataAgeMin() for the condition "The car's data is older than" and the
//   tag data_age_min; setReadInterval() for the actions "Read the car every" / "Check the locks every"; setting
//   share_position (off by default): on = the last parked position is kept in the last good read and given as the tags
//   latitude / longitude (off = 0, nothing kept); diagnostics() for the app's diagnostics page (no login data).
// ------------------------------------------------------------------------
// Arguments:
// - Device settings: username (e-mail; v1.5.0 shown only, changed with Repair), password (v1.5.0: gone from the settings
//   page; an older device's value is read once and emptied), interval (min), lock_interval (min, v1.1.1), home_radius (m),
//   vin (label, set at pairing); v1.2: preheat_daily_max (starts per local day), preheat_min_battery (%);
//   v1.3: preheat_gap_min, cmd_daily_max, cmd_gap_min, cmd_min_battery, cmd_confirm_s, allow_open, allow_engine,
//   allow_charge, light_off_min, light_off_retry_min, secure_daily, secure_gap_s, cmd_poll_s, cmd_busy_wait_s,
//   preheat_stop_window_min.
// - Device data: { id, vin } - v1.7.0: id = VIN + account code + random part, the VIN in data.vin (older devices:
//   id = VIN, no data.vin). Device store (internal): pairTokens (from pairing, used once), tokens, tokensKey,
//   salt, block, deniedUntil, fails, triedAt, last, good, day; v1.1.1: quickAt, slowUntil, slowWarned, noDoors;
//   v1.2: phDay { day, starts }, phStopDay { day, stops }, phStartAt, phStopAt (pre-heat guards);
//   v1.3: cmdDay { day, n }, cmdAt, secDay { day, n }, secAt (command + pre-heat stop guards), autoOff { offKey: atMs },
//   offWarn (lights-off warning shown), offWarnAt (v1.3.2: when it was set); v1.4: cmdLog (command record, newest last);
//   v1.4.5: fuelCar (true once the car reported a fuel level); v1.5.0: loginId (random, part of the login key instead of
//   the password), rtExpLogged (refresh-token end time last written to the app log). phStopAt / phStopDay are no longer used (pre-heat stop counts in secAt / secDay).
// - manualRead() - flow action "Read the car now": clears a login block / 12 h wait, reads once, returns the result.
// - preheatCommand(cmd, { tempC, minutes }) - v1.2 flow actions: cmd 'start' / 'stop'; throws Error(reason) when refused.
// - carCommand(key, opts) - v1.3 flow actions: key = a COMMANDS key; opts.reservation for charge_timer;
//   returns the result text, throws Error(reason) when refused, failed or not confirmed. v1.4: opts.source = 'flow'
//   (default), 'auto' (the app's own lights auto-off) or 'button' (v1.4.1 device-page button) for the command record.
// - preheatCommand(cmd, opts, source) - v1.4.1: source 'flow' (default) or 'button'.
// - Device setting button_preheat_temp (v1.4.1): °C asked by the "Start pre-heat" button.
// - getCommandLog() - v1.4: the command records of this car (newest last), for the app API.
// - v1.6.0: dataAgeMin() -> minutes since the car's last report (null = unknown); setReadInterval(kind, minutes)
//   kind 'interval' (15-240) / 'lock_interval' (1-15) -> device setting, throws on a value out of range;
//   diagnostics() -> plain object for the app's diagnostics page; setting share_position (yes / no).
// - relogged(username, tokens) - v1.5.0: driver onRepair after a good login: new login key, tokens, blocks lifted, read soon.
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 02:00, job "Toyota app for the Homey App Store"): first store version. Read logic,
//   lock-out safety, km today and home distance ported from an earlier private script's app.js v1.0.0 (28 Nov 2026,
//   reviewed by a second agent that day); state moved from app settings to the device store, flow trigger moved
//   to the device, values also shown as capabilities, read interval and home radius as settings.
//   Review (second agent, same day): "Read the car now" no longer lifts a login block, lifts the 12 h wait once per
//   wait and reads at most once per 5 min (a Flow may run it often); a refused login blocks the other cars with the
//   same login; first reads spread over 60 s; no read while new settings are saved and a failure of a read with the
//   old login is ignored; back-off never reads more often than the interval; login key computed before "busy".
//   Same day (owner: replace the earlier script on its Homey): "Last read" as "✓ HH:MM" / "⚠️ HH:MM reason" and the en dash
//   in the charging text, exactly as the earlier script, so the flow it feeds shows the same texts.
// - v1.1.0 (29 Nov 2026 15:00, job "Toyota app 1.1", owner V1): + capabilities toyota_locked / toyota_open and
//   trigger tokens locked / lock_known / open (lock_known false = the car sent no lock state: a flow must not read
//   locked=false as "unlocked"). Devices paired with 1.0.x get the two capabilities added in onInit.
// - v1.1.1 (29 Nov 2026 16:45, job "Toyota app 1.1", owner L1: "up to 15 min late is unacceptable"): fast lock check
//   (_maybeQuick / quickRead) every lock_interval minutes; only Locked / Open change, no "Car data was read" trigger
//   (the capability cards "The car was locked / unlocked" and "Open doors / windows changed" fire by themselves).
// - v1.2.0 (29 Nov 2026 17:15, job "Toyota app 1.2", owner: pre-heat was decided, a forum user asked for it):
//   preheatCommand + guards (PREHEAT), quickRead also takes the pre-heat state (r.climate) and sets the capabilities
//   through _show (same rules as a full read); a command clears quickAt so the next tick checks within a minute.
//   Review (second agent, same day): quick check keeps "Last read" (a failed full read stays visible); stop only
//   while pre-heat runs or within 45 min of a start, max PREHEAT.stopDaily per day; a command waits up to 20 s for a
//   running read; start needs a good read younger than 2 x the read interval; car without door status still gets
//   the 1-minute pre-heat check.
// - v1.3.0 (30 Nov 2026 13:30, job "Toyota car commands", owner: all possible write functions, limits as user settings
//   with safe advice, hybrids too, C1 charging): carCommand + COMMANDS / SECURE / CMD; pre-heat start gap is a setting
//   (preheat_gap_min, default 10 = as before); pre-heat stop uses the securing settings (secure_gap_s 20 s, was 30 s;
//   secure_daily 20, was 10); quickRead's update moved into _applyQuick (also used by the
//   confirmation); read() stores electric (false = no battery / range / charging, e.g. a hybrid).
//   Review (second agent, same day): B1 limits are checked AFTER waiting for / taking "busy" (_takeBusy), so Flows
//   firing at once cannot all pass; S1 auto-off keeps trying while the app itself refuses (light_off_retry_min) and
//   its warning stays until an off works; S2 one pending off per light; S3 auto-off also armed when Toyota did not
//   answer; S4 pre-heat on a hybrid not refused for "0 %"; S5 trigger token battery_known; S6 no lock confirmation for
//   a car without a lock state; S7 429 while confirming slows down; S8 a wrong charge time is refused before it
//   counts; pre-heat stop shares the lock / off counters; confirmation stops on token problems and never waits past
//   the setting. Owner "no fixed delays": cmd_busy_wait_s and preheat_stop_window_min are settings.
// - v1.3.1 (30 Nov 2026 15:55, live test on a tester's bZ4X): confirmation wait default 120 s (was 60 s; the unlock reached
//   the cloud after 82 s, the lock after 21 s).
// - v1.3.2 (30 Nov 2026 19:15, tester: the warning showed every time they opened the app - one warning is enough): a
//   failed lights-off warning is shown once and is dropped at the next good car read at least 1 minute later (was:
//   stays until an off command works). The "A car command finished" trigger (ok = no) still reports the failure.
// - v1.4.0 (30 Nov 2026 21:00, owner's OK after a tester's tile wish: battery % stays the tile, charging + low battery
//   shown the Homey way): + Homey's own EV capability ev_charging_state (Homey >= 12.4.5) from the car's charging word
//   ("none" / unknown = empty: Toyota says "none" also while plugged in and paused); + alarm_battery on below the
//   setting low_battery_pct (default 10 %, 0 = off, off again 2 % above); + setting language (auto / en / et) for the
//   app's own texts (warnings, Flow results) - auto = Homey's language when the app has it, else English.
//   1 Dec 2026 (owner, unfrozen: "automated user test, cuts the interactive test sessions"): command record
//   (_recNew / _recEnd / getCommandLog, store cmdLog, capability toyota_last_command, app API GET /commands): per
//   command source, pressed / sent / answered / confirmed (or "not confirmed" after cmd_confirm_s), Toyota's answer +
//   code, seconds per step; last 50 kept. The app has no tile buttons: sources are Flow and the lights auto-off.
//   Second-agent review 1 Dec: "not connected" / "plugged out" = plugged_out (was read as plugged in); _show skips an
//   unchanged value; a changed low-battery setting applies without hysteresis; language hint: Homey has no Estonian,
//   so Estonian is chosen by hand. Kept: alarm on BELOW the setting (as its label says); a language change shows in
//   texts from the next read on. Second review (record): 429 / login problem shown as "failed" (rec.error), the
//   not-confirmed seconds count from sending, records saved one at a time per car (no lost record).
// - v1.4.1 (1 Dec 2026 10:30, owner): device-page buttons (BUTTONS, _button), record source "button", setting
//   button_preheat_temp; the tile is not pressable (no quick action). A press waits at most BTN.waitMs for Toyota's
//   answer (the car's confirmation can take 2 min; its result then shows in "Last command"). Second-agent review
//   same day: a press waits at most BTN.busyS for a running read (so limit refusals still show on the press), a
//   false value does nothing, the wait timer is cleared.
// - v1.4.2 (1 Dec 2026 16:40, tester's button test 16:14): hazard_off refused by Toyota (HTTP 400
//   CTP-REMOTE-40006, same for bZ4X users of the HA Toyota integration, pytoyoda/ha_toyota issue 471); the car turned
//   the hazard lights off itself within ~85 s. COMMANDS.hazard_off.none = refused locally (never sent), button
//   toyota_btn_hazard_off removed from old devices (RETIRED_CAPS), AUTO_OFF pair hazard_on dropped, a pending
//   hazard_off from 1.4.1 is ignored. Lock confirmed only at 10.9 s although the car reported at +4 s: _confirm now
//   checks at CMD.earlyMs (+4 s, +7 s) before the normal poll step. Second-agent review same day: no serious
//   findings; early checks already past (Toyota answered late) are skipped, not run back to back.
// - v1.4.3 (2 Dec 2026 16:30, owner: App Store review): comments added to every bare line, no code change.
// - v1.4.5 (3 Dec 2026 18:30, owner: hybrid tester's app had fuel + warnings, ours not): FUEL_CAPS added on
//   the first read with a fuel level (_fuelCaps, store fuelCar); _carStats keeps fuelPct / fuelRangeKm / warnCount
//   (unknown = last known); _show sets them; read() fires fuel_below with the previous and new level (_fuelBelow).
//   Second-agent review same day: no important findings; plug-in hybrid range on fuel taken from the electric status
//   (lib), + card "The range on fuel changed". Kept: no re-arm margin on "dropped below" (fuel only rises at a refill).
// - v1.5.0 (14 Dec 2026 13:00, owner: Athom reviewer's tip "store tokens, not the password"): _loginKey uses loginId
//   instead of the password; _hasLogin replaces the "e-mail + password typed" checks; _moveToTokens / _dropPassword
//   move older devices over; read: code 'relogin' = block + warning, tokens saved only for the current login
//   generation (a Repair during a read wins); relogged for Repair; _logRefreshExp.
//   Second-agent review same day: _pw (never a password once a loginId exists, even if emptying failed); relogged sets
//   settingsChanging and saves the loginId before the e-mail; blockWhy picks "needs a new login" vs "refused". Kept: an
//   older device without usable tokens keeps its hidden password until a good read or Repair (as 1.4.6, no new risk).
// - v1.6.0 (14 Dec 2026 15:00, owner "do all" after the forum study of the VW / VW Group / Skoda apps): dataAgeMin,
//   setReadInterval, share_position (lat / lon in the last good read only when on), tags data_age_min / latitude /
//   longitude, diagnostics().
// - v1.6.1 (14 Dec 2026 15:25, live check on the test Homey): diagnostics() no longer holds the car name (it held plate + full VIN).
// - v1.7.0 (14 Dec 2026 15:30, owner "fix it anyway, the user is aware and chooses"; all three OFF by default):
//   command fresh_data (setting allow_wake: asks the car for a new report = WAKES THE CAR, same daily / gap / battery
//   limits as the other commands, then one read 30 s later); charging speed estimate (_chargeRate: %/h from two of
//   the car's own reports while charging, kW when the setting battery_kwh is set; Toyota sends no power value);
//   trips (setting trips: one cached /v1/trips read only after the odometer went up, trigger trip_ended);
//   _vin (data.vin) for devices of one car on two accounts.
//   Second-agent review same day: fresh_data has its own 15-min gap and 6/day cap (a Flow loop with gap 0); the read
//   after it keeps the login guards (_freshRead, one retry when busy); charging speed from whole-% step to step, kW
//   from the current battery size; trips: tries counted also when the call fails, first run marks now, tripLast saved
//   after the triggers, a missing time never throws, a 429 only logs; _blockSameLogin compares e-mails in any case.
// - v1.7.1 (14 Dec 2026 15:40, live test on a tester's car + second review): a half-filled report (no battery % / range,
//   seen after fresh_data) keeps the last known values instead of failing the read; _chargeRate keeps its estimate
//   and base when % or time is unknown; fresh_data limits count per CAR (all devices with this VIN); no fresh read
//   on a deleted device; switching trips on again starts fresh (no old trips replayed); charging-speed base may be
//   as old as two read intervals; diagnostics show allowWake / trips and the fresh-data count.
// - v1.8.0 (14 Dec 2026 19:40, owner "each car shows its own picture"): _picture() shows the car's own Toyota picture (link from
//   the car list, no extra call) in the dashboard widget: store picUrl; same link again = no work; diagnostics show
//   picture yes / no. (Device-page Artwork, as the Skoda app, was tried on the test Homey and is not shown for a car: dropped.)
// - v1.9.0 (16 Dec 2026 18:40, owner decision A "use Homey's own switch"): Homey timeline notices (_note) for 5 events:
//   login refused / new login needed / data refused, reading keeps failing (slow mode), no new car data for 24 h,
//   a command from a Flow or the automatic lights-off refused or failed, a daily command limit reached. No app
//   setting: the owner turns them off per app in Homey's Timeline settings. Quiet: a state notice once until it
//   clears (good read / fresh data), a limit once per command per day, at most TIMELINE.dayMax per car per day.
//   Same day 20:10 (after the Toyota cloud outage, owner's go): triggers "Reading keeps
//   failing" (once when reading stops: 3 failures in a row, login refused / needed, data refused) and "Reading works
//   again" (_failing, store readFailing).
// - v1.9.1 (16 Dec 2026 21:30, independent code review): no private names in comments (neutral words: owner, tester, test Homey); _parts() turns lib codes of doors / windows /
//   heaters into words of the chosen language, the charging text uses read.to_full, _errText() gives Flow card / record
//   errors in the person's language (locale "err"); ranges, defaults and timings moved to TOYOTA / PREHEAT; stopped flag
//   (onUninit) ends the waits in _confirm and _takeBusy; setReadInterval checks the kind first; this list sorted.
// - v1.9.2 (19 Dec 2026 10:00, PR, hybrid owner - full hybrids): a car without a drive battery (a good read with electric
//   false) loses the battery / charging capabilities (EV_CAPS, incl. the "Charge now" button) and is no longer an
//   electric car in Homey Energy (_evCaps, store noBattery). They come back when a later read says the car is electric.
//   NEW_CAPS no longer re-adds them at start for such a car. Charging / range Flow cards only show for cars that have them.
//   Review: a sure full hybrid (fullHybrid, fuelType B) loses them at the first good read; any other car only after
//   NO_BATT_READS good reads in a row with electric false (removing loses Insights and breaks Flows); electric null (unknown) changes nothing; a failed add / remove / energy change is tried again at the next read.
// ------------------------------------------------------------------------
// User Config:
// TOYOTA - target: this car via the MyToyota Europe cloud (reads; commands are in PREHEAT / COMMANDS)
const TOYOTA = {
  minMinutes: 15,             // never read more often than this (the car reports itself; more often adds nothing)
  firstMs: 15000,             // first read 15 s after the device starts (Homey busy at boot) ...
  spreadMs: 60000,            // ... plus a random 0-60 s, so several cars of one account do not log in at the same moment
  actionGapMs: 5 * 60000,     // flow action "Read the car now": at most one cloud read per 5 min (a Flow may run it often)
  tickMs: 60000,              // the timer checks every 60 s whether a read is due
  backoffAfter: 3,            // that many failures in a row (not login) ...
  backoffMs: 60 * 60000,      // ... -> wait 1 h before the next try
  deniedMs: 12 * 3600000,     // data refused right after a fresh login (account / service) -> wait 12 h
  lockMinDefault: 1,          // v1.1.1: fast lock check every 1 min unless the setting says otherwise (1-15)
  lockSlowMs: 60 * 60000,     // v1.1.1: Toyota said "too many requests" -> lock check at most every 60 min, for 60 min
  tickSlackMs: 5000,          // v1.1.1: a tick a few seconds early still counts as due (timer drift)
  maxMinutes: 240,            // v1.9.1: longest read interval (setting "interval" range 15-240)
  lockMin: 1, lockMax: 15,    // v1.9.1: range of setting lock_interval (minutes)
  homeRadiusDefault: 150,     // v1.9.1: "At home within" (m) when the setting home_radius is empty (setting default 150)
  settleMs: 3000,             // v1.9.1: read this long after new settings / a Repair (the settings are saved by then)
  busyPollMs: 500,            // v1.9.1: a command checks every 500 ms whether a running read has ended
  dayMs: 86400000,            // v1.9.1: one day in ms (trips of yesterday + today)
};
// PREHEAT - target: this car's pre-heat commands (each one WAKES THE CAR - 12 V battery), v1.2
const PREHEAT = {
  startGapMs: 10 * 60000,     // at most one start per 10 min (a Flow may fire often)
  stopGapMs: 30000,           // at most one stop per 30 s
  dailyDefault: 4,            // starts per local day unless the setting says otherwise (1-10)
  dailyMin: 1, dailyMax: 10,  // v1.9.1: range of setting preheat_daily_max
  minBatteryDefault: 20,      // no start below this battery % unless charging (setting 0-50)
  minBatteryMin: 0, minBatteryMax: 50, // v1.9.1: range of setting preheat_min_battery
  stopDaily: 10,              // review: at most this many stops per local day (v1.3: setting secure_daily, shared with lock / off)
  stopAfterStartMs: 45 * 60000, // review: a stop is allowed this long after our own start (v1.3: setting preheat_stop_window_min)
  busyWaitMs: 20000,          // review: a command waits this long for a running read (v1.3: setting cmd_busy_wait_s)
  tempMin: 16, tempMax: 30,   // accepted target °C (Toyota's own range is about 16-30)
};
// COMMANDS - target: this car's remote commands (v1.3; each WAKES THE CAR). api remote = lib remote(value),
// charge = lib charge(value). secure = always allowed (SECURE limits only). gate = device setting that must be on.
// confirm = what the car's next report must show (locked / unlocked / charging), null = the car does not report it.
const COMMANDS = {
  lock: { api: 'remote', value: 'door-lock', secure: true, gate: null, confirm: 'locked', name: 'Lock the car' },  // locks all doors; confirmed by the next lock report
  unlock: { api: 'remote', value: 'door-unlock', secure: false, gate: 'allow_open', confirm: 'unlocked', name: 'Unlock the car' },  // unlocks the doors (only with allow_open); confirmed by the next lock report
  trunk_lock: { api: 'remote', value: 'trunk-lock', secure: true, gate: null, confirm: null, name: 'Lock the tailgate' },  // locks the tailgate
  trunk_unlock: { api: 'remote', value: 'trunk-unlock', secure: false, gate: 'allow_open', confirm: null, name: 'Unlock the tailgate' },  // unlocks the tailgate (only with allow_open)
  hazard_on: { api: 'remote', value: 'hazard-on', secure: false, gate: null, confirm: null, name: 'Hazard lights on' },  // hazard lights on (the car switches them off itself after about a minute)
  hazard_off: { api: 'remote', value: 'hazard-off', secure: true, gate: null, confirm: null, name: 'Hazard lights off', none: 'cmd.nohazardoff' }, // v1.4.2: Toyota EU refuses it - never sent
  headlight_on: { api: 'remote', value: 'headlight-on', secure: false, gate: null, confirm: null, name: 'Headlights on' },  // headlights on (automatic off after light_off_min)
  headlight_off: { api: 'remote', value: 'headlight-off', secure: true, gate: null, confirm: null, name: 'Headlights off' },  // headlights off (securing command)
  horn: { api: 'remote', value: 'sound-horn', secure: false, gate: null, confirm: null, name: 'Sound the horn' },  // sounds the horn
  buzzer: { api: 'remote', value: 'buzzer-warning', secure: false, gate: null, confirm: null, name: 'Warning buzzer' },  // sounds the warning buzzer
  find: { api: 'remote', value: 'find-vehicle', secure: false, gate: null, confirm: null, name: 'Find the car' },  // lets the car signal where it is (find vehicle)
  ventilation: { api: 'remote', value: 'ventilation-on', secure: false, gate: null, confirm: null, name: 'Ventilation on' },  // switches the ventilation on
  ac_settings: { api: 'remote', value: 'ac-settings-on', secure: false, gate: null, confirm: null, name: 'Climate settings on' },  // switches the climate settings on
  engine_start: { api: 'remote', value: 'engine-start', secure: false, gate: 'allow_engine', confirm: null, name: 'Start the engine' },  // starts the engine (hybrids; only with allow_engine)
  engine_stop: { api: 'remote', value: 'engine-stop', secure: true, gate: null, confirm: null, name: 'Stop the engine' },  // stops the engine (securing command)
  window_open: { api: 'remote', value: 'power-window-on', secure: false, gate: 'allow_open', confirm: null, name: 'Windows: power-window-on' },  // opens the power windows (only with allow_open)
  window_off: { api: 'remote', value: 'power-window-off', secure: false, gate: 'allow_open', confirm: null, name: 'Windows: power-window-off' },  // sends power-window-off to the windows (only with allow_open)
  window_close: { api: 'remote', value: 'power-window-close', secure: true, gate: null, confirm: null, name: 'Close the windows' },  // closes the windows (securing command)
  charge_now: { api: 'charge', value: 'CHARGE_NOW', secure: false, gate: 'allow_charge', confirm: 'charging', name: 'Charge now' },  // starts charging now (only with allow_charge); confirmed by the charging report
  fresh_data: { api: 'fresh', value: 'REALTIME', secure: false, gate: 'allow_wake', confirm: null, name: 'Get fresh data from the car' },  // v1.7.0: asks the car for a new report (WAKES IT; only with allow_wake); read 30 s later
  charge_timer: { api: 'charge', value: 'RESERVE_CHARGE', secure: false, gate: 'allow_charge', confirm: null, name: "Set the car's next charge" },  // sets the car's next charge time from opts.reservation (only with allow_charge)
};
// CMD - target: command limits (v1.3); the user's own limits are device settings, these are their defaults / ranges
const CMD = {
  dailyDefault: 20, dailyMin: 1, dailyMax: 50,      // commands per local day (setting cmd_daily_max; tester's 12 V estimate: a wake costs ~0.03-0.1 Ah)
  gapDefault: 1, gapMin: 0, gapMax: 60,             // minutes between commands (setting cmd_gap_min)
  batteryDefault: 20, batteryMin: 0, batteryMax: 50, // lowest drive battery % (setting cmd_min_battery; ignored while charging / unknown)
  confirmDefault: 120, confirmMin: 20, confirmMax: 180, // seconds to wait for the car's report (setting cmd_confirm_s; v1.3.1: 120, was 60 - live unlock took 82 s)
  pollDefault: 10, pollMin: 5, pollMax: 60,         // seconds between cached checks while waiting (setting cmd_poll_s; never wakes the car)
  busyDefault: 20, busyMin: 0, busyMax: 60,         // seconds a command waits for a running read (setting cmd_busy_wait_s)
  skewMs: 5000,                                     // a report up to 5 s "before" the send still counts (clock skew)
  earlyMs: [4000, 7000],                            // v1.4.2: first confirmation reads at +4 s / +7 s (lock reported at +4 s live), then every poll step
};
// AUTO_OFF - target: hazard lights / headlights - the "off" command sent automatically after light_off_min (v1.3)
const AUTO_OFF = { pairs: { headlight_on: 'headlight_off' }, // on -> its off (v1.4.2: no hazard pair - the car switches hazards off itself, Toyota has no hazard-off)
  dflt: 5, min: 0, max: 60,   // setting light_off_min (minutes, 0 = never)
  retryDflt: 5, retryMin: 1, retryMax: 30, // setting light_off_retry_min: keep trying this long when the app itself refuses
  retryExtraMs: 5000,         // next try = lock / off gap setting + 5 s later
  bootMs: 20000,              // after an app restart: an overdue off is sent 20 s after start
  warnKeepMs: 60000 };        // v1.3.2: a failed-off warning is dropped by the next good read at least 60 s later
// SECURE - target: securing commands (lock, ... off, close): own limits (settings secure_gap_s / secure_daily),
// never blocked by the normal command limits; also used for pre-heat stop (v1.3; was 30 s / 10 a day fixed)
const SECURE = { gapDefault: 20, gapMin: 5, gapMax: 300, dailyDefault: 20, dailyMin: 1, dailyMax: 50 };
// PH_STOP - target: pre-heat stop window setting preheat_stop_window_min (v1.3; default 45 min = the v1.2 value)
const PH_STOP = { dflt: 45, min: 5, max: 120 };
// PH_GAP - target: pre-heat start gap setting preheat_gap_min (v1.3; default 10 min = the v1.2 fixed value)
const PH_GAP = { dflt: 10, min: 5, max: 60 };
// BUTTONS - target: device-page buttons (capability toyota_btn_<key>) -> the command each press runs (v1.4.1)
const BUTTONS = ['lock', 'unlock', 'hazard_on', 'horn', 'buzzer', 'trunk_unlock', 'trunk_lock', 'charge_now', 'preheat_start', 'preheat_stop'];
// RETIRED_CAPS - target: capabilities of older versions removed at start (v1.4.2: hazard-off button, Toyota EU refuses it)
const RETIRED_CAPS = ['toyota_btn_hazard_off'];
// BTN - target: device-page buttons: waitMs = how long a press waits for the answer before it returns (the result
// still lands in "Last command"); temp = setting button_preheat_temp range / default (°C)
const BTN = { waitMs: 8000, tempDflt: 21, busyS: 6 };          // busyS: a press waits at most this for a running read (review: refusals still show on the press)
// FRESH - target: command fresh_data (v1.7.0): the read after the car was asked for a new report
const FRESH = { readAfterMs: 30000,        // pytoyoda waits up to 25 s for the new report; we read once after 30 s
  gapMs: 15 * 60000,                        // review: at most one request per 15 min, whatever cmd_gap_min says (a Flow loop)
  daily: 6,                                 // review: at most 6 requests per local day (also inside cmd_daily_max)
  busyRetryMs: 10000 };                     // review: a read was running at the 30 s mark -> try once more 10 s later
// RATE - target: charging speed estimate (v1.7.0), from two of the car's own reports while charging
const RATE = { minH: 10 / 60,              // at least 10 min between the two reports (battery % is a whole number)
  maxH: 3,                                 // a base older than 3 h is replaced (charging paused / restarted)
  caps: ['toyota_charge_rate', 'toyota_charge_kw'] }; // added on the first estimate (kW only with battery_kwh)
// NEW_CAPS - target: capabilities added after 1.0 - added to older devices at start (v1.1)
// TRIPS - target: trips read (v1.7.0): only after the odometer went up; a trip may reach Toyota a little later
const TRIPS = { minKm: 0.2, tries: 3, limit: 5, maxFire: 3 }; // km rise that counts, reads to find it, trips per read, triggers per read
const NEW_CAPS = ['toyota_locked', 'toyota_open', 'ev_charging_state', 'alarm_battery', 'toyota_last_command'] // v1.4: + Homey EV state, low battery, last command
  .concat(BUTTONS.map((k) => 'toyota_btn_' + k));                // v1.4.1: device-page buttons
// FUEL_CAPS - target: capabilities of a car with a fuel tank (v1.4.5) -> the read field that must be present before
// the capability is added (toyota_fuel: fuel level; the other two: their own value AND a fuel level seen once)
const FUEL_CAPS = { toyota_fuel: 'fuelPct', toyota_fuel_range: 'fuelRangeKm', toyota_warnings: 'warnCount' };
// EV_CAPS - target: battery / charging capabilities that a car without a drive battery (full hybrid / petrol) never fills
// (v1.9.2): removed after a good read with electric false, added back when a read says electric again (_evCaps)
const EV_CAPS = ['measure_battery', 'toyota_range', 'toyota_charging', 'ev_charging_state', 'alarm_battery', 'toyota_charge_info', 'toyota_btn_charge_now'];
// NO_BATT_READS - target: the EV_CAPS of this car (v1.9.2): good reads in a row that must say "no drive battery" before
// the capabilities are removed (one odd answer of the Toyota cloud must not remove them). Not used for a car that the
// car list calls a full hybrid (fullHybrid): that one is sure at the first good read.
const NO_BATT_READS = 3;
// LOW_BATT - target: capability alarm_battery (setting low_battery_pct; 0 = never on); hystPct = off again only this far above
const LOW_BATT = { dflt: 10, min: 0, max: 50, hystPct: 2 };
// TIMELINE - target: Homey timeline notices of this car (v1.9.0): at most dayMax per local day; staleMin = car data
// older than this (minutes) counts as "no news from the car"
const TIMELINE = { dayMax: 5, staleMin: 24 * 60 };
// LOCALES - target: the app's own texts per language (setting language: auto / en / et); en = fallback for a missing text
const LOCALES = { en: require('../../locales/en.json'), et: require('../../locales/et.json') };
// CMD_LOG - target: this device's store cmdLog + capability toyota_last_command (v1.4 command record); keep = records kept
const CMD_LOG = { keep: 50, resultMax: 300 };
// TZ_FALLBACK - target: km today day boundary + HH:MM in "Last read" when the Homey time zone cannot be read
const TZ_FALLBACK = 'UTC';
// ------------------------------------------------------------------------

const Homey = require('homey');                                  // Homey Apps SDK v3
const crypto = require('crypto');                                // HMAC login fingerprint
const { createToyota, chargeReservation } = require('../../lib/toyota'); // MyToyota client (+ v1.3 charge time check)

class ToyotaCarDevice extends Homey.Device {                     // one Toyota car = one Homey device
  // ------------------------------------------------------------------------
  // onInit - take the pairing tokens, start the timer; first read after TOYOTA.firstMs
  // ------------------------------------------------------------------------
  async onInit() {
    this.busy = false;                                           // a read is running
    const noBattery = this._get('noBattery', false);             // v1.9.2: a car without a drive battery keeps its EV_CAPS removed
    for (const cap of NEW_CAPS) {                                // v1.1: devices paired with 1.0.x
      if (noBattery && EV_CAPS.includes(cap)) continue;          // v1.9.2: not for a full hybrid / petrol car
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch((e) => this.error('addCapability', cap, e.message));
    }
    for (const cap of RETIRED_CAPS) {                            // v1.4.2: buttons of older versions
      if (this.hasCapability(cap)) await this.removeCapability(cap).catch((e) => this.error('removeCapability', cap, e.message));
    }
    BUTTONS.forEach((k) => {                                     // v1.4.1: device-page buttons
      if (this.hasCapability('toyota_btn_' + k)) this.registerCapabilityListener('toyota_btn_' + k, (v) => (v === false ? null : this._button(k))); // review: only a press (true) acts
    });
    const pt = this.getStoreValue('pairTokens');                 // tokens of the pairing login (once)
    if (pt) {
      await this.setStoreValue('loginId', crypto.randomBytes(8).toString('hex')); // v1.5.0: login key without a password
      await this.setStoreValue('tokens', pt);                    // pairing tokens become the login tokens
      await this.setStoreValue('tokensKey', this._loginKey());   // they belong to the login typed at pairing
      await this.unsetStoreValue('pairTokens');                  // pairing tokens are used once: removed
      this._logRefreshExp(pt);                                   // v1.5.0: refresh-token end time in the app log
    }
    await this._moveToTokens();                                  // v1.5.0: an older device keeps its tokens, drops the password
    // v1.5.0: e-mail known but no way to log in (no tokens, no password): say how to log in again
    if (String(this.getSetting('username') || '').trim() && !this._hasLogin()) this.setWarning(this._t('warn.relogin')).catch(() => {});
    this.loginGen = 0;                                           // review: +1 on every login change (stale results ignored)
    this.settingsChanging = false;                               // review: true while new settings are being saved
    const firstMs = TOYOTA.firstMs + Math.floor(Math.random() * TOYOTA.spreadMs); // review: cars of one account do not log in at once
    this.firstTimer = this.homey.setTimeout(() => this.maybeRead('start'), firstMs); // first read soon after start
    this.tickTimer = this.homey.setInterval(() => this.maybeRead('timer'), TOYOTA.tickMs); // then check every minute
    const ao = this._offMap();                                   // v1.3: lights still to switch off (app restarted)
    Object.keys(ao).forEach((k) => this._armOff(k, Math.max(AUTO_OFF.bootMs, Number(ao[k]) - Date.now())));
    this.log('Toyota car started - read only, every', this._intervalMin(), 'min');  // start line in the app log with the read interval
  }

  // onUninit / onDeleted - stop the timers
  async onUninit() { this.stopped = true; this._stop(); }        // v1.9.1: stopped = waits in _confirm / _takeBusy end
  async onDeleted() {
    this.deleted = true; this._stop();                           // v1.3: deleted = confirmation / auto-off stop
  }

  // _picture - v1.8.0: keep the car's own picture link (url = Toyota's stock picture link) for the dashboard widget.
  // Live check 14 Dec 19:36 (test Homey): Homey showed the picture as Artwork nowhere on a car's device page, so the app
  // only stores the link (no Homey image). Same link again = no work. boot is kept for the call after a restart.
  async _picture(url, boot) {
    if (this.deleted || !url || url === this._get('picUrl', null)) return; // deleted, no link, or no change (E3)
    try {
      await this._set('picUrl', url);                            // read by the widget (app.js getWidgetCar)
      this.log('Car picture link kept for the widget');          // app log (no link in the log)
    } catch (e) { this.error('car picture', e.message); }        // only logged: the widget then shows no picture
  }
  _stop() {
    if (this.firstTimer) this.homey.clearTimeout(this.firstTimer);  // stop the first-read timer
    if (this.tickTimer) this.homey.clearInterval(this.tickTimer);  // stop the every-minute tick
    if (this.settingsTimer) this.homey.clearTimeout(this.settingsTimer);  // stop the after-settings read timer
    if (this.freshTimer) this.homey.clearTimeout(this.freshTimer);  // v1.7.0: stop the read after a fresh-data request
    Object.keys(this.offTimers || {}).forEach((k) => this._clearOff(k)); // v1.3 (the store keeps autoOff for the next start)
    this.firstTimer = null; this.tickTimer = null; this.settingsTimer = null; this.freshTimer = null;
  }

  // ------------------------------------------------------------------------
  // onSettings - a NEW e-mail / password: drop the login block and the waits, read soon
  // ------------------------------------------------------------------------
  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('low_battery_pct')) {               // v1.4: new limit applies now, not at the next read
      const pct = this.getCapabilityValue('measure_battery');    // last shown %
      const on = this._lowAlarm(pct, Number(newSettings.low_battery_pct)); // getSetting() still has the old value here
      if (on !== null) this.setCapabilityValue('alarm_battery', on).catch((e) => this.error('alarm_battery', e.message));
    }
    if (changedKeys.includes('trips')) {                         // v1.7.1 review: on / off again = start fresh (no old trips replayed)
      await this.setStoreValue('tripLast', null);
      await this.setStoreValue('tripTries', 0);
    }
    if (!changedKeys.includes('username') && !changedKeys.includes('password')) return; // interval / radius: keep the rhythm
    this.loginGen += 1;                                          // review: a read still running with the old login is ignored
    this.settingsChanging = true;                                // review: getSetting() still gives the OLD login until saved
    await this.setStoreValue('block', null);                     // the person typed a new login: one try allowed
    await this.setStoreValue('deniedUntil', 0);
    await this.setStoreValue('deniedOverride', false);           // the one early try of a 12 h wait is available again
    await this.setStoreValue('fails', 0);                        // failures in a row back to 0
    await this.setStoreValue('triedAt', 0);                      // next tick may read
    if (this.settingsTimer) this.homey.clearTimeout(this.settingsTimer);
    this.settingsTimer = this.homey.setTimeout(() => {           // after the new settings are saved
      this.settingsChanging = false;
      this.settingsTimer = null;                                 // timer has fired
      this.maybeRead('settings');                                // read with the new login
    }, TOYOTA.settleMs);                                         // 3 s after the change (the settings are saved by then)
  }

  // _get - one store value with a default when it is not set
  _get(key, dflt) {
    const v = this.getStoreValue(key);                           // stored value (null / undefined when not set)
    return v === null || v === undefined ? dflt : v;
  }

  // _set - one store value; never throws (logged)
  _set(key, value) {
    return this.setStoreValue(key, value).catch((e) => this.error('store', key, e.message));  // save; a failed save is only logged
  }

  // _intervalMin - read interval in minutes from the settings (never below TOYOTA.minMinutes)
  _intervalMin() {
    const m = Number(this.getSetting('interval'));               // setting "Read every"
    return Number.isFinite(m) && m >= TOYOTA.minMinutes ? m : TOYOTA.minMinutes;
  }

  // _loginKey - fingerprint of the current login (HMAC with a random per-device secret; never the login itself)
  // v1.5.0: e-mail + loginId (new per pairing / Repair); a device not yet moved over: e-mail + password as before
  _loginKey() {
    const u = String(this.getSetting('username') || '').trim();  // e-mail
    const id = this.getStoreValue('loginId');                    // v1.5.0: random id of the current login
    const p = id ? '#' + id : String(this.getSetting('password') || ''); // loginId, else the older device's password
    let salt = this.getStoreValue('salt');                       // random secret, made once
    if (!salt) { salt = crypto.randomBytes(16).toString('hex'); this._set('salt', salt); }
    return crypto.createHmac('sha256', salt).update(u + '\n' + p).digest('hex').slice(0, 16);  // HMAC-SHA256 of e-mail + login, first 16 hex chars
  }

  // _hasLogin - v1.5.0: an e-mail plus a way to log in (loginId of a pairing / Repair, or an older device's password)
  _hasLogin() {
    return !!String(this.getSetting('username') || '').trim() && !!(this.getStoreValue('loginId') || this.getSetting('password'));
  }

  // _pw - v1.5.0 review: the password for the client - never once the device has a loginId (moved / paired / repaired),
  // even when emptying the old setting failed; an older device not yet moved: its password as before
  _pw() {
    return this.getStoreValue('loginId') ? '' : String(this.getSetting('password') || '');
  }

  // _blockText - v1.5.0 review: warning text of a login block (relogin = "needs a new login", else "refused")
  _blockText() {
    return this._t(this._get('blockWhy', null) === 'relogin' ? 'warn.relogin' : 'warn.login');
  }

  // _dropPassword - v1.5.0: empty an older device's password setting; never throws (a failure is only logged)
  async _dropPassword() {
    if (!this.getSetting('password')) return;                    // nothing kept
    try { await this.setSettings({ password: '' }); } catch (e) { this.error('Toyota: old password not cleared:', e.message); }
  }

  // ------------------------------------------------------------------------
  // _moveToTokens - v1.5.0: a device of an older version keeps its own tokens and drops the password. Needs a stored
  // refresh token; with a password still set, the tokens must belong to that login (else the next good read moves it).
  // Never throws.
  // ------------------------------------------------------------------------
  async _moveToTokens() {
    try {
      if (this.getStoreValue('loginId')) return;                 // already moved (or paired with 1.5.0)
      const t = this._get('tokens', null);                       // the device's own tokens
      if (!t || !t.refreshToken) return;                         // none yet: keep the old way until a good read
      if (this.getSetting('password') && this._get('tokensKey', null) !== this._loginKey()) return; // tokens of another login
      const oldKey = this._loginKey();                           // key with the password (a block may use it)
      await this.setStoreValue('loginId', crypto.randomBytes(8).toString('hex')); // new login id
      const key = this._loginKey();                              // key without the password
      await this.setStoreValue('tokensKey', key);                // the tokens belong to the new key
      if (this._get('block', null) === oldKey) await this.setStoreValue('block', key); // a refused login stays blocked
      await this._dropPassword();                                // the password is no longer kept
      this.log('Toyota login moved to tokens only - the password is no longer kept');  // app log
    } catch (e) {
      this.error('Toyota: login not moved to tokens:', e.message); // log only; the old way keeps working
    }
  }

  // _logRefreshExp - v1.5.0: write the refresh token's own end time to the app log when it changed by over 1 h
  _logRefreshExp(t) {
    const ms = t && Number(t.refreshExpMs);                      // end time (ms) or NaN
    if (!Number.isFinite(ms) || !ms) return;                     // not readable: nothing to log
    if (Math.abs(ms - Number(this._get('rtExpLogged', 0))) <= 3600000) return; // same as last written
    this._set('rtExpLogged', ms);
    this.log('Toyota login valid until', new Date(ms).toISOString(), '(renewed by every read)'); // app log
  }

  // ------------------------------------------------------------------------
  // relogged - v1.5.0: driver onRepair after a good MyToyota login: new login id + tokens, e-mail updated, the login
  // block / waits lifted, the old password emptied, a read 3 s later. A read still running with the old login is ignored.
  // ------------------------------------------------------------------------
  async relogged(username, tokens) {
    this.loginGen += 1;                                          // results of the old login are ignored
    this.settingsChanging = true;                                // review: no read / command while half saved
    try {
      await this.setStoreValue('loginId', crypto.randomBytes(8).toString('hex')); // new login id (review: before the e-mail)
      if (String(this.getSetting('username') || '').trim() !== username) await this.setSettings({ username }); // another account
      await this._relogStore(tokens);                            // tokens, key, blocks lifted
    } finally {
      this.settingsChanging = false;                             // saved (or failed): reads may run again
    }
    await this._dropPassword();                                  // an older device's password goes
    this.unsetWarning().catch(() => {});                         // warning gone
    this._logRefreshExp(tokens);                                 // refresh-token end time in the app log
    this.log('Toyota logged in again (Repair)');                 // app log
    if (this.settingsTimer) this.homey.clearTimeout(this.settingsTimer);
    this.settingsTimer = this.homey.setTimeout(() => { this.settingsTimer = null; this.maybeRead('repair'); }, TOYOTA.settleMs); // read soon
  }

  // _relogStore - v1.5.0: store part of relogged (tokens of the new login, blocks / waits lifted)
  async _relogStore(tokens) {
    await this.setStoreValue('tokens', tokens);                  // tokens of the Repair login
    await this.setStoreValue('tokensKey', this._loginKey());     // they belong to the new login
    await this.setStoreValue('block', null);                     // a refused login is lifted
    await this.setStoreValue('deniedUntil', 0);
    await this.setStoreValue('deniedOverride', false);
    await this.setStoreValue('fails', 0);                        // failures in a row back to 0
    await this.setStoreValue('triedAt', 0);                      // next tick may read
  }

  // _tz - the Homey's time zone (fallback TZ_FALLBACK)
  _tz() {
    try { return this.homey.clock.getTimezone() || TZ_FALLBACK; } catch (e) { return TZ_FALLBACK; }  // Homey time zone; fallback when empty or unreadable
  }

  // _hhmm - local HH:MM of ms (Homey time zone)
  _hhmm(ms) {
    const q = {};                                                // date parts
    new Intl.DateTimeFormat('en-GB', { timeZone: this._tz(), hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date(ms)).forEach((x) => { q[x.type] = x.value; });  // split the time into parts (hour, minute)
    return q.hour + ':' + q.minute;                              // HH:MM
  }

  // _day - local date YYYY-MM-DD of ms (Homey time zone)
  _day(ms) {
    const q = {};                                                // date parts
    new Intl.DateTimeFormat('en-US', { timeZone: this._tz(), year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(ms)).forEach((x) => { q[x.type] = x.value; });  // split the date into parts (year, month, day)
    return q.year + '-' + q.month + '-' + q.day;                 // YYYY-MM-DD
  }

  // _when - local "D Mon HH:MM" of an ISO time (capability "Car last reported")
  _when(iso) {
    const ms = Date.parse(iso);                                  // ms or NaN
    if (!Number.isFinite(ms)) return null;
    const d = new Intl.DateTimeFormat('en-GB', { timeZone: this._tz(), day: 'numeric', month: 'short' }).format(new Date(ms)); // e.g. "29 Nov"
    return d + ' ' + this._hhmm(ms);
  }

  // ------------------------------------------------------------------------
  // maybeRead - start a read when due (interval, back-off, login block, 12 h wait); never throws
  // ------------------------------------------------------------------------
  maybeRead(source) {
    try {                                                        // never throws (called by the timer)
      if (this.busy || this.settingsChanging) return;            // review: never read with a half-saved login
      if (!this._hasLogin()) return;                             // no login (v1.5.0: tokens or an older password)
      const block = this._get('block', null);                    // login fingerprint that was refused
      if (block && block === this._loginKey()) return;           // same wrong login: never again (lock-out)
      const fails = Number(this._get('fails', 0));               // failures in a row
      const every = this._intervalMin() * 60000;                 // ms between reads (setting)
      const wait = fails >= TOYOTA.backoffAfter ? Math.max(TOYOTA.backoffMs, every) : every; // review: back-off never reads more often
      const since = Date.now() - Number(this._get('triedAt', 0)); // ms since the last try
      const until = Math.min(Number(this._get('deniedUntil', 0)), Date.now() + TOYOTA.deniedMs); // capped at 12 h from now
      if (Date.now() < until) return;                            // account / service refused - wait (no lock check either)
      if (since >= 0 && since < wait) {                          // clock went back (negative) = due
        if (fails < TOYOTA.backoffAfter) this._maybeQuick();     // v1.1.1: between full reads, the fast lock check
        return;
      }
      this.read(source).catch(() => {});                         // result stored; errors already logged
    } catch (e) {
      this.error('Toyota read not started:', e.message);         // log only; the next tick tries again
    }
  }

  // ------------------------------------------------------------------------
  // manualRead - flow action "Read the car now". Review 29 Nov (a Flow may run it every few minutes):
  // - a refused login stays blocked (only a changed e-mail / password lifts it) -> error with the reason
  // - the 12 h wait after "data refused" is lifted at most once per wait (deniedOverride)
  // - at most one cloud read per TOYOTA.actionGapMs; a run within that gap returns the last result
  // ------------------------------------------------------------------------
  async manualRead() {
    if (this.settingsChanging) return { ok: false, at: new Date().toISOString(), error: this._t('read.busy') };  // new settings are being saved: no read now
    const block = this._get('block', null);                      // refused login fingerprint
    if (block && block === this._loginKey()) return { ok: false, at: new Date().toISOString(), error: this._blockText() };
    if (Date.now() < Number(this._get('deniedUntil', 0))) {      // still in the 12 h wait after "data refused"
      // the one early try of this wait was already used: refuse
      if (this._get('deniedOverride', false)) return { ok: false, at: new Date().toISOString(), error: this._t('warn.denied') };
      await this.setStoreValue('deniedOverride', true);          // one early try per wait
      await this.setStoreValue('deniedUntil', 0);
    }
    const since = Date.now() - Number(this._get('triedAt', 0));  // ms since the last try
    if (since >= 0 && since < TOYOTA.actionGapMs) return this._get('last', { ok: false, at: new Date().toISOString(), error: this._t('read.busy') });
    return this.read('action');                                  // one cloud read now
  }

  // ------------------------------------------------------------------------
  // read - one READ-ONLY MyToyota read. Stores last (every try) and good (last good one), sets the capabilities,
  // fires the triggers. Returns last. Never throws.
  // ------------------------------------------------------------------------
  async read(source) {
    if (this.busy) return { ok: false, at: new Date().toISOString(), error: this._t('read.busy') };  // a read or command is running: refuse
    const key = this._loginKey();                                // login of this try (the block uses it); review: before busy
    const gen = this.loginGen;                                   // review: login generation of this try
    this.busy = true;                                            // mark busy (no second read / command meanwhile)
    const at = new Date().toISOString();                         // time of this try
    let out;                                                     // result stored in last
    try {
      await this._set('triedAt', Date.now());                    // time of this try (interval and action gap count from here)
      const same = this._get('tokensKey', null) === key;         // stored tokens belong to this login
      const client = createToyota({ username: String(this.getSetting('username') || '').trim(),
        password: this._pw(), vin: this._vin(),              // v1.5.0 review: no password once moved to tokens; + this car's VIN
        tokens: same ? this._get('tokens', null) : null, request: this.request }); // request = desk-test fake
      try {
        const r = await client.readElectric();                   // GET car list + electric status (+ 3 cached reads)
        const pg = this._get('good', null) || {};                // v1.7.1: last good read (last known values)
        const known = (v, o) => (v === null || v === undefined ? (o === undefined ? null : o) : v); // v1.7.1: missing = last known
        // v1.3: electric false = hybrid (no battery values at all); v1.9.2: null (unknown this time) = as the last good read
        const ev = r.electric === null ? pg.electric !== false : r.electric !== false;
        out = { ok: true, at, batteryPct: ev ? known(r.batteryPct, pg.batteryPct) : r.batteryPct, rangeKm: ev ? known(r.rangeKm, pg.rangeKm) : r.rangeKm,
          chargingStatus: r.chargingStatus, remainingMin: r.remainingMin, carAt: known(r.carAt, pg.carAt), electric: ev }; // v1.7.1: a half-filled report keeps the last known battery / range / time
        Object.assign(out, this._carStats(r, this._get('good', null))); // odometer, km today, home, pre-heat
        Object.assign(out, await this._chargeRate(r, this._get('good', null))); // v1.7.0: charging speed estimate
        out.readStatus = '✓ ' + this._hhmm(Date.now());          // capability "Last read" (same style as an earlier private script)
        out.extraErrors = r.extraErrors || [];                   // diagnosis (paths + codes only)
        if (r.doorsSupported === true || r.doorsSupported === false) await this._set('noDoors', !r.doorsSupported); // v1.1.1
        const prevGood = this._get('good', null);                // v1.4.5: last good read before this one
        const prevFuel = prevGood && Number.isFinite(prevGood.fuelPct) ? prevGood.fuelPct : null; // v1.4.5: fuel % before (null = unknown)
        await this._set('quickAt', Date.now());                  // v1.1.1: this read also read the doors
        await this._set('good', out);
        await this._set('fails', 0);                             // failures in a row back to 0
        await this._set('block', null);                          // a good read: no login block
        await this._set('deniedUntil', 0);                       // no 12 h wait
        await this._set('deniedOverride', false);                // early-try flag cleared
        await this._noteClear(['login', 'denied', 'backoff']);    // v1.9.0: a good read ends these notice states
        await this._failing(false, null);                         // v1.9.0: "Reading works again" (only after "keeps failing")
        const age = this._ageMin(out.carAt);                     // v1.9.0: minutes since the car's own last report (null = unknown)
        if (age !== null && age > TIMELINE.staleMin) await this._note('stale', this._t('tl.stale'));  // no news for 24 h
        else if (age !== null) await this._noteClear(['stale']); // fresh data again: a later gap gets a new notice
        // app log: the main values of this read
        this.log('Toyota read OK (' + source + '): battery', r.batteryPct + '%, range', r.rangeKm, 'km, car reported', r.carAt,
          (out.extraErrors.length ? '| extra reads failed: ' + out.extraErrors.join(', ') : ''));  // plus the extra reads that failed, if any
        // v1.3.2: a lights-off warning is shown once: the next good read at least AUTO_OFF.warnKeepMs after it drops it
        const warnAge = Date.now() - Number(this._get('offWarnAt', 0) || 0); // ms since the lights-off warning was set
        if (this._get('offWarn', false) && warnAge >= AUTO_OFF.warnKeepMs) await this._set('offWarn', false);
        if (!this._get('offWarn', false)) this.unsetWarning().catch(() => {}); // v1.3: no lights-off warning = clear
        await this._fuelCaps(r);                                 // v1.4.5: add the fuel capabilities when the car reports fuel
        await this._evCaps(r);                                   // v1.9.2: battery / charging capabilities only for a car with a drive battery
        await this._show(out);                                   // capabilities
        this._fire(out, true);                                   // trigger "Car data was read"
        this._fuelBelow(prevFuel, Number.isFinite(r.fuelPct) ? r.fuelPct : null); // v1.4.5: "The fuel level dropped below"
        await this._trips(client, prevGood, out);                // v1.7.0: trips (only when switched on and the car drove)
        await this._picture(r.picture, false);                   // v1.8.0: the car's own picture (only when the link changed)
      } finally {
        if (gen === this.loginGen) {                             // v1.5.0: a Repair during this read keeps its own tokens
          await this._set('tokens', client.tokens());            // keep (refreshed) tokens even after a data error
          await this._set('tokensKey', key);
        }
      }
      if (gen === this.loginGen) {                               // v1.5.0 (good read, same login)
        await this._moveToTokens();                              // an older device drops its password now
        this._logRefreshExp(client.tokens());                    // refresh-token end time in the app log
      }
    } catch (e) {                                                // read failed: store the reason, apply the lock-out rules
      out = { ok: false, at, error: e.message, code: e.code || null };  // result of this failed try
      const why = this._t('why.' + (['login', 'denied', 'net', 'http', 'data', 'auth', 'relogin'].includes(e.code) ? e.code : 'other')); // short reason
      const good = this._get('good', null);                      // last good read
      const status = '⚠️ ' + this._hhmm(Date.now()) + ' ' + why;  // "⚠️ HH:MM reason" (same style as an earlier private script)
      this.setCapabilityValue('toyota_read_status', status).catch(() => {});
      if (good) this._fire(Object.assign({}, good, { readStatus: status }), false); // last known values stay
      if (this.driver.failTrigger) this.driver.failTrigger.trigger(this, { reason: why }).catch((x) => this.error('trigger', x.message));
      if (gen !== this.loginGen) {                               // the login changed while this read ran
        this.log('Toyota read with the old login failed after a login change - ignored');  // review: new login keeps its chance
      } else if (e.code === 'login') {
        await this._set('block', key);                           // never retry this login by itself (the one that was sent)
        await this._set('blockWhy', 'login');                    // v1.5.0 review: the reason picks the text
        this.setWarning(this._t('warn.login')).catch(() => {});
        await this._note('login', this._t('warn.login'));        // v1.9.0: timeline notice (once until a good read)
        await this._failing(true, why);                          // v1.9.0: "Reading keeps failing" (once)
        // app log: login blocked
        this.error('Toyota login refused (' + source + '): no automatic reads until the login is changed -', e.message);
        this._blockSameLogin();                                  // review: other cars of this account stop too
      } else if (e.code === 'relogin') {                         // v1.5.0: Toyota refused the refresh token, no password kept
        await this._set('block', key);                           // no more tries until Repair (no request is sent anyway)
        await this._set('blockWhy', 'relogin');                  // review: "needs a new login", not "refused"
        this.setWarning(this._t('warn.relogin')).catch(() => {});
        await this._note('login', this._t('warn.relogin'));      // v1.9.0: timeline notice (once until a good read)
        await this._failing(true, why);                          // v1.9.0: "Reading keeps failing" (once)
        this.error('Toyota login needed (' + source + '): log in again with Repair -', e.message); // app log
      } else if (e.code === 'denied') {
        await this._set('deniedUntil', Date.now() + TOYOTA.deniedMs); // no reads for 12 h
        this.setWarning(this._t('warn.denied')).catch(() => {});
        await this._note('denied', this._t('warn.denied'));      // v1.9.0: timeline notice (once until a good read)
        await this._failing(true, why);                          // v1.9.0: "Reading keeps failing" (once)
        this.error('Toyota data refused right after login (' + source + '): next try in 12 h -', e.message);  // app log: 12 h wait
      } else {                                                   // other failure (network, HTTP, data)
        const fails = Number(this._get('fails', 0)) + 1;         // failures in a row, this one included
        await this._set('fails', fails);
        if (fails >= TOYOTA.backoffAfter) this.setWarning(this._t('warn.backoff', { why })).catch(() => {});  // after TOYOTA.backoffAfter failures: warning (reads every 60 min)
        if (fails >= TOYOTA.backoffAfter) await this._note('backoff', this._t('warn.backoff', { why })); // v1.9.0: once until a good read
        if (fails >= TOYOTA.backoffAfter) await this._failing(true, why); // v1.9.0: "Reading keeps failing" (once)
        this.error('Toyota read failed (' + source + '), failures in a row:', fails, '-', e.message);  // app log: failure count
      }
    } finally {                                                  // always free "busy"
      this.busy = false;                                         // read finished
    }
    await this._set('last', out);                                // store this try as last
    return out;                                                  // result of this try
  }

  // ------------------------------------------------------------------------
  // _lockMin - v1.1.1: fast lock check interval in minutes from the setting (TOYOTA.lockMin-lockMax, default TOYOTA.lockMinDefault)
  // ------------------------------------------------------------------------
  _lockMin() {
    const m = Number(this.getSetting('lock_interval'));          // setting "Lock check every"
    return Number.isFinite(m) && m >= TOYOTA.lockMin && m <= TOYOTA.lockMax ? m : TOYOTA.lockMinDefault;
  }

  // ------------------------------------------------------------------------
  // _maybeQuick - v1.1.1: start the fast lock check when due. Called by maybeRead only after its own checks passed
  // (login typed, no login block, no 12 h wait, no back-off, no read running). Never throws.
  // ------------------------------------------------------------------------
  _maybeQuick() {
    try {                                                        // never throws (timer path)
      if (this.busy || this.settingsChanging) return;            // a read runs or settings are being saved: skip
      if (this._get('tokensKey', null) !== this._loginKey()) return; // tokens of another login: wait for a full read
      const slow = Date.now() < Number(this._get('slowUntil', 0)); // Toyota said "too many requests" recently
      const every = slow ? TOYOTA.lockSlowMs : this._lockMin() * 60000; // ms between lock checks
      const since = Date.now() - Number(this._get('quickAt', 0)); // ms since the last door read
      if (since >= 0 && since < every - TOYOTA.tickSlackMs) return;
      this.quickRead().catch(() => {});                          // errors already logged
    } catch (e) {
      this.error('Toyota lock check not started:', e.message);   // log only; the next tick tries again
    }
  }

  // ------------------------------------------------------------------------
  // quickRead - v1.1.1: ONE cached door read (lib readDoors). Updates Locked / Open and the stored last good values.
  // Failures only log (the full read keeps its own failure rules); HTTP 429 slows the lock check. Never throws.
  // ------------------------------------------------------------------------
  async quickRead() {
    if (this.busy) return;                                       // a read / command is running: skip this check
    const key = this._loginKey();                                // login these tokens belong to
    this.busy = true;                                            // shared with read(): never two token users at once
    try {
      await this._set('quickAt', Date.now());                    // time of this check (also counts when it fails)
      const client = createToyota({ username: String(this.getSetting('username') || '').trim(),  // MyToyota client with the stored tokens
        password: this._pw(), vin: this._vin(),              // v1.5.0 review: no password once moved to tokens; + this car's VIN
        tokens: this._get('tokens', null), request: this.request }); // request = desk-test fake
      try {
        const r = await client.readDoors({ doors: !this._get('noDoors', false) }); // 1-2 GETs (+ renewal), never a login
        await this._applyQuick(r);                               // v1.3: own function (also used by the confirmation)
        if (this._get('slowWarned', false)) {                    // our own "too many requests" warning: clear it
          await this._set('slowWarned', false);
          this.unsetWarning().catch(() => {});                   // remove the device warning
        }
      } finally {                                                // keep the renewed tokens even when the read failed
        if (this._get('tokensKey', null) === key) await this._set('tokens', client.tokens()); // renewed tokens kept
      }
    } catch (e) {                                                // check failed: too many requests slows down, else log only
      if (e.code === 'rate') {                                   // Toyota said "too many requests" (HTTP 429)
        await this._set('slowUntil', Date.now() + TOYOTA.lockSlowMs);  // lock checks every 60 min for the next 60 min
        await this._set('slowWarned', true);                     // remember the warning is ours (next good check clears it)
        this.setWarning(this._t('warn.slow')).catch(() => {});   // show the warning
        this.error('Toyota lock check: too many requests - every 60 min for the next hour');  // app log: slowed down
      } else {                                                   // other failure: log only
        this.log('Toyota lock check skipped/failed (' + (e.code || '?') + '):', e.message);  // app log: code + reason
      }
    } finally {                                                  // always free "busy"
      this.busy = false;                                         // check finished
    }
  }

  // ------------------------------------------------------------------------
  // _applyQuick - v1.3 (was inside quickRead): a readDoors result -> stored last good values + capabilities.
  // Locked / Open / pre-heat only; "Last read" stays as it is. Never throws.
  // ------------------------------------------------------------------------
  async _applyQuick(r) {
    try {                                                        // never throws
      const good = this._get('good', null);                      // last good full read
      if (!good || !r || !(r.doors || r.climate)) return;        // no full read yet or nothing new: keep as it is
      if (r.doors) {                                             // door report present
        if (r.doors.locked === true || r.doors.locked === false) good.locked = r.doors.locked;  // take the lock state only when the car sent one
        good.openText = (r.doors.open || []).length ? this._parts(r.doors.open) : this._t('read.closed');  // open doors / windows (v1.9.1: words in the language), or "all closed"
      }
      if (r.climate) {                                           // v1.2: pre-heat state, same rules as _carStats
        good.preheatRunning = !!r.climate.running;
        const num = (v, o) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : o); // new number or old
        good.cabinC = num(r.climate.cabinC, good.cabinC);
        good.preheatTargetC = num(r.climate.targetC, good.preheatTargetC);  // new target °C or the old one
        good.heaters = r.climate.running ? this._parts(r.climate.heaters || []) : '';  // heaters only while pre-heat runs (v1.9.1: words in the language)
      }
      await this._set('good', good);                             // save the updated last good values
      await this._show(Object.assign({}, good, { readStatus: this.getCapabilityValue('toyota_read_status') || good.readStatus })); // review: keep "Last read" as it is
    } catch (e) {
      this.error('Toyota quick values not applied:', e.message); // log only
    }
  }

  // ------------------------------------------------------------------------
  // _phNum - v1.2: a pre-heat setting as a number within [lo, hi], else dflt
  // ------------------------------------------------------------------------
  _phNum(key, lo, hi, dflt) {
    const v = Number(this.getSetting(key));                      // setting value
    return Number.isFinite(v) && v >= lo && v <= hi ? v : dflt;
  }

  // ------------------------------------------------------------------------
  // _local - v1.3 review: an Error for a refusal by the app itself (nothing was sent; waiting may solve it)
  // ------------------------------------------------------------------------
  _local(text) {
    const e = new Error(text);                                   // reason shown to the person
    e.local = true;                                              // refused by the app, not by Toyota / the car
    return e;
  }

  // ------------------------------------------------------------------------
  // _takeBusy - v1.3 review B1: wait for a running read / command (setting cmd_busy_wait_s), then take "busy" in the
  // same tick as the check (no await in between), so the guards checked after it see every earlier command.
  // ------------------------------------------------------------------------
  async _takeBusy(capS) {
    const setS = this._cmdNum('cmd_busy_wait_s', CMD.busyMin, CMD.busyMax, CMD.busyDefault); // setting (seconds)
    const waitS = Number.isFinite(capS) ? Math.min(setS, capS) : setS; // v1.4.1 review: a button press waits less
    const until = Date.now() + waitS * 1000;                     // give up after this
    while (this.busy && Date.now() < until && !this.stopped) await new Promise((res) => this.homey.setTimeout(res, TOYOTA.busyPollMs)); // v1.9.1: ends on app stop
    if (this.busy || this.stopped) throw this._local(this._t('read.busy')); // still busy after the wait (or the app stops): refuse
    this.busy = true;                                            // one token user at a time
  }

  // ------------------------------------------------------------------------
  // preheatCommand - v1.2 flow actions "Start pre-heat" / "Stop pre-heat". WAKES THE CAR. Checks the guards
  // (PREHEAT + settings), sends ONE command, counts it, asks for a fast check. Throws Error(reason) when refused.
  // v1.3 review B1: the guards run AFTER taking "busy" (two Flows at once can no longer both pass the gap);
  // a stop shares the lock / off limits (secAt / secDay, settings secure_gap_s / secure_daily);
  // the stop window after a start is setting preheat_stop_window_min; a hybrid (no battery %) is not refused.
  // ------------------------------------------------------------------------
  async preheatCommand(cmd, opts, source) {
    const key = cmd === 'stop' ? 'preheat_stop' : 'preheat_start'; // v1.4: record key
    const rec = this._recNew(key, this._t('rec.name.' + key), source === 'button' ? 'button' : 'flow'); // v1.4 record; v1.4.1 button
    try {
      const r = await this._preheatCommand(cmd, opts, rec);      // run the guarded command
      await this._recEnd(rec, true, this._t('cmd.accepted', { cmd: this._t('rec.name.' + key) }));  // record: accepted
      return r;                                                  // true = accepted
    } catch (e) {                                                // refused or failed
      await this._recEnd(rec, false, e.message);                 // record: failed + reason
      if (source !== 'button') await this._noteCmd(key, this._t('rec.name.' + key), e); // v1.9.0: Flow: timeline notice
      throw e;                                                   // pass the reason to the Flow / button
    }
  }

  // _preheatCommand - v1.2 body of preheatCommand (v1.4: rec = command record, filled here)
  async _preheatCommand(cmd, opts, rec) {
    const stop = cmd === 'stop';                                 // stop or start
    if (this.settingsChanging || !this._hasLogin()) throw this._local(this._t('ph.nologin')); // v1.5.0: _hasLogin
    const block = this._get('block', null);                      // refused login fingerprint
    if (block && block === this._loginKey()) throw this._local(this._blockText()); // v1.5.0 review: text by block reason
    if (Date.now() < Number(this._get('deniedUntil', 0))) throw this._local(this._t('warn.denied'));  // in the 12 h wait: refuse
    const t = Number(opts && opts.tempC);                        // chosen °C (start)
    if (!stop && (!Number.isFinite(t) || t < PREHEAT.tempMin || t > PREHEAT.tempMax)) throw this._local(this._t('ph.temp', { min: PREHEAT.tempMin, max: PREHEAT.tempMax }));
    await this._takeBusy(rec && rec.source === 'button' ? BTN.busyS : null); // review B1; v1.4.1: button = short wait
    const key = this._loginKey();                                // login the tokens belong to
    let client = null;                                           // MyToyota client
    try {
      if (this._get('tokensKey', null) !== key) throw this._local(this._t('ph.nologin'));  // stored tokens belong to another login: refuse
      const now = Date.now();                                    // ms
      const today = this._day(now);                              // local date
      if (stop) {
        const gapS = this._secGapS();                            // setting secure_gap_s (shared with lock / off)
        const since = now - Number(this._get('secAt', 0));       // ms since the last lock / off / stop
        if (since >= 0 && since < gapS * 1000) throw this._local(this._t('ph.wait', { s: gapS }));
        const g = this._get('good', null);                       // review: last known pre-heat state
        const winMin = this._cmdNum('preheat_stop_window_min', PH_STOP.min, PH_STOP.max, PH_STOP.dflt); // setting
        const sinceStart = now - Number(this._get('phStartAt', 0)); // ms since our own last start
        const recentStart = sinceStart >= 0 && sinceStart < winMin * 60000;
        if (!(g && g.preheatRunning === true) && !recentStart) throw this._local(this._t('ph.notrunning'));  // not running and no recent start of our own: refuse
        const stopMax = this._cmdNum('secure_daily', SECURE.dailyMin, SECURE.dailyMax, SECURE.dailyDefault); // setting
        const sd = this._get('secDay', null);                    // { day, n } shared with lock / off
        if (sd && sd.day === today && Number(sd.n) >= stopMax) throw this._limit(this._local(this._t('ph.stopdaily', { max: stopMax })));
        await this._set('secAt', now);                           // counted before sending (a time-out still counts)
        await this._set('secDay', { day: today, n: (sd && sd.day === today ? Number(sd.n) || 0 : 0) + 1 });
      } else {                                                   // start: start gap, daily count, fresh read, battery
        const since = now - Number(this._get('phStartAt', 0));   // ms since the last start
        const gapMin = this._phNum('preheat_gap_min', PH_GAP.min, PH_GAP.max, PH_GAP.dflt); // setting (default 10)
        if (since >= 0 && since < gapMin * 60000) throw this._local(this._t('ph.gap', { min: gapMin }));
        const d = this._get('phDay', null);                      // { day, starts }
        const starts = d && d.day === today ? Number(d.starts) || 0 : 0; // starts today so far
        const max = this._phNum('preheat_daily_max', PREHEAT.dailyMin, PREHEAT.dailyMax, PREHEAT.dailyDefault); // setting
        if (starts >= max) throw this._limit(this._local(this._t('ph.daily', { max })));
        const g = this._get('good', null);                       // last good read (battery, charging)
        const age = g ? now - Date.parse(g.at) : NaN;            // review: ms since that read
        if (!g || !Number.isFinite(age) || age > 2 * this._intervalMin() * 60000) throw this._local(this._t('ph.stale'));
        const minPct = this._phNum('preheat_min_battery', PREHEAT.minBatteryMin, PREHEAT.minBatteryMax, PREHEAT.minBatteryDefault); // setting
        const pct = g.batteryPct === null || g.batteryPct === undefined ? NaN : Number(g.batteryPct); // review S4: unknown for a hybrid
        if (Number.isFinite(pct) && pct < minPct && !this._isCharging(g.chargingStatus)) throw this._local(this._t('ph.battery', { pct: Math.round(pct), min: minPct }));
        await this._set('phStartAt', now);                       // counted before sending (a time-out still counts)
        await this._set('phDay', { day: today, starts: starts + 1 });
      }
      client = createToyota({ username: String(this.getSetting('username') || '').trim(),  // MyToyota client with the stored tokens
        password: this._pw(), vin: this._vin(),              // v1.5.0 review: no password once moved to tokens; + this car's VIN
        tokens: this._get('tokens', null), request: this.request }); // request = desk-test fake
      let r;                                                     // Toyota's answer
      rec.sentMs = Date.now();                                   // v1.4: sent to the cloud
      try {
        r = await client.preheat(stop ? 'stop' : 'start', opts || {}); // ONE command (wakes the car)
        this._recAnswer(rec, r, null);                           // v1.4: accepted + code
      } catch (e) {
        this._recAnswer(rec, null, e);                           // v1.4: refused / no answer + code
        this.error('Toyota pre-heat ' + (stop ? 'stop' : 'start') + ' failed (' + (e.code || '?') + '):', e.message);
        if (e.code === 'rate') await this._slowDown();           // too many requests: slow the lock checks
        throw new Error(this._errText(e));                       // v1.9.1: reason in the person's language (token problem = "no login" text)
      }
      // app log: accepted + request number
      this.log('Toyota pre-heat ' + (stop ? 'stop' : 'start') + ' accepted (request ' + (r.requestNo || '?') + ')');
      await this._set('quickAt', 0);                             // next tick (within a minute) reads the result
      return true;
    } finally {                                                  // keep renewed tokens, free "busy"
      if (client && this._get('tokensKey', null) === key) await this._set('tokens', client.tokens()); // renewed tokens kept
      this.busy = false;
    }
  }

  // _slowDown - v1.3: Toyota said "too many requests": lock check every 60 min for 60 min + warning; never throws
  async _slowDown() {
    await this._set('slowUntil', Date.now() + TOYOTA.lockSlowMs);  // lock checks every 60 min for the next 60 min
    await this._set('slowWarned', true);                         // remember the warning is ours
    this.setWarning(this._t('warn.slow')).catch(() => {});       // show the warning
  }

  // ------------------------------------------------------------------------
  // carCommand - v1.3 flow actions: ONE remote / charging command (WAKES THE CAR), then the car's confirmation.
  // Guards: login, the command's setting (gate), securing commands = lock / off limits; others = the user's limits
  // (per day, minutes between, lowest battery unless charging, a recent read). Counted before sending (a time-out
  // still counts), never retried. Fires "A car command finished"; returns the result text or throws Error(reason).
  // ------------------------------------------------------------------------
  async carCommand(key, opts) {
    const c = COMMANDS[key];                                     // command definition
    if (!c) throw this._local(this._t('cmd.unknown'));
    const label = this._t('cmd.name.' + key);              // name in texts
    const src = opts && (opts.source === 'auto' || opts.source === 'button') ? opts.source : 'flow'; // v1.4.1: + button
    const rec = this._recNew(key, label, src);                   // v1.4: command record
    try {
      const result = await this._carCommand(key, c, label, opts || {}, rec); // result text
      await this._recEnd(rec, true, result);
      this._cmdDone(label, true, result);                        // trigger "A car command finished" (ok)
      await this._afterCommand(key, true);                       // lights auto-off
      return result;
    } catch (e) {                                                // refused or failed
      await this._recEnd(rec, false, e.message);                 // record: failed + reason
      this._cmdDone(label, false, e.message);                    // trigger "A car command finished" (not ok)
      if (src !== 'button') await this._noteCmd(key, label, e);  // v1.9.0: Flow / automatic off: timeline notice (a press shows it already)
      if (e.maybeSent) await this._afterCommand(key, false);     // review S3: no answer - the light may be on anyway
      throw e;
    }
  }

  // ------------------------------------------------------------------------
  // _afterCommand - v1.3: an ON (hazard / headlights) arms its automatic off; a successful OFF drops its pending off.
  // One pending off per light (review S2): store autoOff { hazard_off: atMs, headlight_off: atMs }. Never throws.
  // ------------------------------------------------------------------------
  async _afterCommand(key, ok) {
    try {                                                        // never throws
      const map = Object.assign({}, this._offMap());             // pending offs
      if (ok && map[key]) {                                      // this off was sent (by a Flow or by us)
        delete map[key];
        await this._set('autoOff', map);                         // save the pending offs without it
        this._clearOff(key);                                     // stop its timer
      }
      if (ok && Object.values(AUTO_OFF.pairs).includes(key) && this._get('offWarn', false)) { // an off worked: drop our warning
        await this._set('offWarn', false);
        this.unsetWarning().catch(() => {});                     // remove the device warning
      }
      const off = AUTO_OFF.pairs[key];                           // off command for an "on" command
      if (!off) return;
      const min = this._cmdNum('light_off_min', AUTO_OFF.min, AUTO_OFF.max, AUTO_OFF.dflt); // setting (0 = never)
      if (min <= 0) return;
      map[off] = Date.now() + min * 60000;                       // when to switch it off
      await this._set('autoOff', map);
      this._armOff(off, min * 60000);                            // start its timer
    } catch (e) {                                                // arming failed: log only
      this.error('Toyota auto-off not armed:', e.message);       // app log: reason
    }
  }

  // _offMap - v1.3: pending automatic offs { offKey: atMs } (an old single { key, at } is read too)
  _offMap() {
    const m = this._get('autoOff', null);                        // store value
    if (!m || typeof m !== 'object') return {};
    const all = m.key ? { [m.key]: Number(m.at) || Date.now() } : m; // shape of an early 1.3 build, else the map
    const offs = Object.values(AUTO_OFF.pairs);                  // v1.4.2: only offs that still exist (a 1.4.1 hazard_off is dropped)
    const out = {};                                              // kept pending offs
    Object.keys(all).forEach((k) => { if (offs.includes(k)) out[k] = all[k]; });
    return out;                                                  // pending offs that are still valid
  }

  // _clearOff - v1.3: stop the timer of one pending off
  _clearOff(offKey) {
    this.offTimers = this.offTimers || {};                       // timers per off command
    if (this.offTimers[offKey]) { this.homey.clearTimeout(this.offTimers[offKey]); delete this.offTimers[offKey]; }
  }

  // _armOff - v1.3: timer that sends one pending off after ms; never throws
  _armOff(offKey, ms) {
    this._clearOff(offKey);                                      // one timer per off command
    this.offTries = this.offTries || {};                         // tries per off command
    this.offTries[offKey] = 0;
    this.offTimers[offKey] = this.homey.setTimeout(() => this._runOff(offKey), Math.max(0, ms));  // send it after ms (never negative)
  }

  // ------------------------------------------------------------------------
  // _runOff - v1.3 review S1: send a pending off. Refused by the app itself (busy, lock / off gap) = try again after
  // the lock / off gap until "Keep trying lights off for" (setting) has passed - nothing is sent meanwhile. Refused /
  // not answered by Toyota = ONE more try. Then a device warning that stays until an off works. Never throws.
  // ------------------------------------------------------------------------
  async _runOff(offKey) {
    if (this.offTimers) delete this.offTimers[offKey];           // its timer has fired
    if (this.deleted) return;                                    // device deleted: send nothing
    const at = Number(this._offMap()[offKey] || 0);              // when it was due (0 = no longer pending)
    if (!at) return;                                             // review nit: a Flow already sent it
    try {
      await this.carCommand(offKey, { source: 'auto' });         // lock / off command (always within its own limits); v1.4 record source
      this.log('Toyota auto-off sent:', offKey);
    } catch (e) {                                                // not sent: try again or warn
      this.offTries = this.offTries || {};                       // tries per off command
      this.offTries[offKey] = (this.offTries[offKey] || 0) + 1;  // tries so far
      const keepMin = this._cmdNum('light_off_retry_min', AUTO_OFF.retryMin, AUTO_OFF.retryMax, AUTO_OFF.retryDflt); // setting
      const again = Date.now() < at + keepMin * 60000 && (e.local === true || this.offTries[offKey] < 2);
      if (again) {                                               // still within the retry time: try again
        this.log('Toyota auto-off not sent yet (' + e.message + ') - trying again');  // app log: retry
        // next try after the lock / off gap + AUTO_OFF.retryExtraMs
        this.offTimers[offKey] = this.homey.setTimeout(() => this._runOff(offKey), this._secGapS() * 1000 + AUTO_OFF.retryExtraMs);
        return;                                                  // wait for that try
      }
      this.error('Toyota auto-off failed:', e.message);          // app log: given up
      const map = Object.assign({}, this._offMap());             // drop it, warn the person
      delete map[offKey];
      await this._set('autoOff', map);                           // save the pending offs without it
      await this._set('offWarn', true);                          // remember a lights-off warning is shown
      await this._set('offWarnAt', Date.now());                  // v1.3.2: when the warning was set (next read drops it)
      this.setWarning(this._t('cmd.offfailed', { cmd: this._t('cmd.name.' + offKey) })).catch(() => {});
    }
  }

  // _limit - v1.9.0: marks a refusal as "daily limit reached" (one timeline notice per command per day)
  _limit(e) {
    e.limit = true;                                              // daily limit, not a failure of the car
    return e;
  }

  // ------------------------------------------------------------------------
  // _noteCmd - v1.9.0: timeline notice for a refused / failed command (Flow or automatic off); never throws
  // - a daily limit: once per command per local day; any other refusal or failure: one notice each (day cap applies)
  // ------------------------------------------------------------------------
  async _noteCmd(key, label, e) {
    const text = this._t('tl.cmd', { cmd: label, why: (e && e.message) || '?' }); // "<command> did not work: <reason>"
    await this._note(e && e.limit ? 'limit.' + key + '.' + this._day(Date.now()) : null, text);
  }

  // ------------------------------------------------------------------------
  // _note - v1.9.0: one Homey timeline notice "<car name>: <text>"; never throws
  // - kind (string): a state; the same kind again gives no notice until _noteClear (or, for limit.*, the next day)
  // - kind null: every call may notify (commands); all kinds: at most TIMELINE.dayMax notices per car per local day
  // - the owner switches them off per app in Homey's own Timeline settings (owner decision A, no app setting)
  // ------------------------------------------------------------------------
  async _note(kind, text) {
    try {                                                        // never throws
      const today = this._day(Date.now());                       // local date
      const st = Object.assign({ day: null, n: 0, open: {} }, this._get('tlNote', null) || {}); // notice state
      st.open = Object.assign({}, st.open);                      // copy: never change the stored object in place
      if (st.day !== today) {                                    // a new day: day count back to 0, old limit states go
        st.day = today; st.n = 0;
        Object.keys(st.open).forEach((k) => { if (k.startsWith('limit.')) delete st.open[k]; });
      }
      if (kind && st.open[kind]) return;                         // this state was already noted
      if (st.n >= TIMELINE.dayMax) return;                       // day cap reached: quiet until tomorrow
      st.n += 1;                                                 // count this notice
      if (kind) st.open[kind] = true;                            // remember the state
      await this._set('tlNote', st);
      await this.homey.notifications.createNotification({ excerpt: this.getName() + ': ' + text }); // Homey timeline
      this.log('Timeline notice sent (' + (kind ? kind.split('.')[0] : 'command') + ')'); // app log: kind only, no text
    } catch (x) {                                                // no notice: log only
      this.error('timeline notice', x.message);
    }
  }

  // ------------------------------------------------------------------------
  // _failing - v1.9.0: triggers "Reading keeps failing" (on = true, once) / "Reading works again" (on = false, only
  // after a "keeps failing"); state in store readFailing so a restart does not fire them again; never throws
  // ------------------------------------------------------------------------
  async _failing(on, why) {
    try {                                                        // never throws
      if (!!this._get('readFailing', false) === on) return;      // no change of state = no trigger
      await this._set('readFailing', on);                        // remember the new state
      const card = on ? this.driver.failingTrigger : this.driver.okAgainTrigger; // card of this state
      if (card) await card.trigger(this, on ? { reason: String(why || '') } : {}); // fire the Flow trigger
      this.log(on ? 'Reading keeps failing - trigger fired' : 'Reading works again - trigger fired'); // app log
    } catch (x) {                                                // trigger not fired: log only
      this.error('reading state trigger', x.message);
    }
  }

  // ------------------------------------------------------------------------
  // _noteClear - v1.9.0: these states are over - their next occurrence gives a new notice; never throws
  // ------------------------------------------------------------------------
  async _noteClear(kinds) {
    try {                                                        // never throws
      const st = this._get('tlNote', null);                      // notice state
      if (!st || !st.open || !kinds.some((k) => st.open[k])) return; // nothing open = no work
      const open = Object.assign({}, st.open);                   // copy
      kinds.forEach((k) => { delete open[k]; });                 // states that ended
      await this._set('tlNote', Object.assign({}, st, { open }));
    } catch (x) {                                                // log only
      this.error('timeline notice clear', x.message);
    }
  }

  // ------------------------------------------------------------------------
  // _cmdDone - v1.3: trigger "A car command finished"; never throws
  _cmdDone(label, ok, result) {
    try {                                                        // never throws
      // fire the trigger with command name, ok and result text
      if (this.driver.cmdTrigger) this.driver.cmdTrigger.trigger(this, { command: String(label), ok: ok === true, result: String(result || '') })
        .catch((e) => this.error('Toyota command trigger failed:', e.message));  // a trigger failure is only logged
    } catch (e) {                                                // trigger not fired
      this.error('Toyota command trigger not fired:', e.message);  // app log: reason
    }
  }

  // _secGapS - v1.3: seconds between securing commands (setting secure_gap_s)
  _secGapS() {
    return this._cmdNum('secure_gap_s', SECURE.gapMin, SECURE.gapMax, SECURE.gapDefault);  // setting within its range, else the default
  }

  // _cmdNum - v1.3: a command setting as a number within [lo, hi], else dflt
  _cmdNum(key, lo, hi, dflt) {
    return this._phNum(key, lo, hi, dflt);                       // same rule as the pre-heat settings
  }

  // ------------------------------------------------------------------------
  // _carCommand - v1.3: guards + send + confirm for carCommand (throws Error(reason); e.local = refused by the app,
  // e.maybeSent = Toyota did not answer, the car may have done it). Review B1: limits checked AFTER taking "busy".
  // ------------------------------------------------------------------------
  async _carCommand(key, c, label, opts, rec) {
    // settings being saved or no login typed: refuse
    if (this.settingsChanging || !this._hasLogin()) throw this._local(this._t('ph.nologin')); // v1.5.0: _hasLogin
    const block = this._get('block', null);                      // refused login fingerprint
    if (block && block === this._loginKey()) throw this._local(this._blockText()); // v1.5.0 review: text by block reason
    if (Date.now() < Number(this._get('deniedUntil', 0))) throw this._local(this._t('warn.denied'));  // in the 12 h wait: refuse
    // the command needs a device setting that is off: refuse
    if (c.gate && this.getSetting(c.gate) !== true) throw this._local(this._t('cmd.gate.' + c.gate, { cmd: label }));
    if (c.none) throw this._local(this._t(c.none));             // v1.4.2: Toyota has no such command (never sent)
    if (c.value === 'RESERVE_CHARGE') {                          // review S8: a wrong time is refused before it counts
      try { chargeReservation(opts.reservation); } catch (e) { throw this._local(this._t('cmd.badtime')); }
    }
    await this._takeBusy(rec && rec.source === 'button' ? BTN.busyS : null); // review B1; v1.4.1: button = short wait
    const lkey = this._loginKey();                               // login the tokens belong to
    let client = null;                                           // MyToyota client
    try {
      if (this._get('tokensKey', null) !== lkey) throw this._local(this._t('ph.nologin'));  // stored tokens belong to another login: refuse
      const now = Date.now();                                    // ms (after the wait - review B1)
      const today = this._day(now);                              // local date
      if (c.api === 'fresh') {                                   // review (1.7.0): fixed limits of its own for the wake request
        const twins = this._sameCar();                           // v1.7.1 review: every device of this car (two accounts = one car)
        const lastAt = Math.max(...twins.map((d) => Number(d.getStoreValue('freshAt')) || 0)); // newest request for this car
        const since = now - lastAt;                              // ms since the last fresh-data request for this car
        if (since >= 0 && since < FRESH.gapMs) throw this._local(this._t('cmd.freshgap', { cmd: label, min: FRESH.gapMs / 60000 }));
        const nToday = twins.reduce((a, d) => { const x = d.getStoreValue('freshDay'); return a + (x && x.day === today ? Number(x.n) || 0 : 0); }, 0); // requests today, this car
        if (nToday >= FRESH.daily) throw this._limit(this._local(this._t('cmd.freshdaily', { cmd: label, max: FRESH.daily })));
      }
      if (c.secure) {
        const gapS = this._secGapS();                            // setting (seconds)
        const since = now - Number(this._get('secAt', 0));       // ms since the last lock / off / pre-heat stop
        if (since >= 0 && since < gapS * 1000) throw this._local(this._t('cmd.securegap', { s: gapS }));
        const max = this._cmdNum('secure_daily', SECURE.dailyMin, SECURE.dailyMax, SECURE.dailyDefault); // setting
        const d = this._get('secDay', null);                     // { day, n }
        if (d && d.day === today && Number(d.n) >= max) throw this._limit(this._local(this._t('cmd.securedaily', { max })));
        await this._set('secAt', now);                           // counted before sending (a time-out still counts)
        await this._set('secDay', { day: today, n: (d && d.day === today ? Number(d.n) || 0 : 0) + 1 });
      } else {                                                   // normal command: the user's limits
        const gapMin = this._cmdNum('cmd_gap_min', CMD.gapMin, CMD.gapMax, CMD.gapDefault); // setting
        const since = now - Number(this._get('cmdAt', 0));       // ms since the last command
        if (gapMin > 0 && since >= 0 && since < gapMin * 60000) throw this._local(this._t('cmd.gap', { min: gapMin }));
        const max = this._cmdNum('cmd_daily_max', CMD.dailyMin, CMD.dailyMax, CMD.dailyDefault); // setting
        const d = this._get('cmdDay', null);                     // { day, n }
        if (d && d.day === today && Number(d.n) >= max) throw this._limit(this._local(this._t('cmd.daily', { max })));
        const g = this._get('good', null);                       // last good read
        const age = g ? now - Date.parse(g.at) : NaN;            // ms since that read
        if (!g || !Number.isFinite(age) || age > 2 * this._intervalMin() * 60000) throw this._local(this._t('cmd.stale'));
        const minPct = this._cmdNum('cmd_min_battery', CMD.batteryMin, CMD.batteryMax, CMD.batteryDefault); // setting
        const pct = g.batteryPct === null || g.batteryPct === undefined ? NaN : Number(g.batteryPct); // unknown for a hybrid
        if (Number.isFinite(pct) && pct < minPct && !this._isCharging(g.chargingStatus)) throw this._local(this._t('cmd.battery', { pct: Math.round(pct), min: minPct }));
        await this._set('cmdAt', now);                           // counted before sending (a time-out still counts)
        await this._set('cmdDay', { day: today, n: (d && d.day === today ? Number(d.n) || 0 : 0) + 1 });
        if (c.api === 'fresh') {                                 // counted before sending (a time-out still counts)
          const fd = this._get('freshDay', null);                // { day, n }
          await this._set('freshAt', now);                       // time of this request
          await this._set('freshDay', { day: today, n: (fd && fd.day === today ? Number(fd.n) || 0 : 0) + 1 }); // one more today
        }
      }
      client = createToyota({ username: String(this.getSetting('username') || '').trim(),  // MyToyota client with the stored tokens
        password: this._pw(), vin: this._vin(),              // v1.5.0 review: no password once moved to tokens; + this car's VIN
        tokens: this._get('tokens', null), request: this.request }); // request = desk-test fake
      const sentAt = Date.now();                                 // send time (confirmation must be newer)
      rec.sentMs = sentAt;                                       // v1.4: sent to the cloud
      try {
        let ans;                                                 // v1.4: Toyota's answer { returnCode, requestNo }
        if (c.api === 'charge') ans = await client.charge(c.value, opts.reservation);
        else if (c.api === 'fresh') ans = await client.freshData(); // v1.7.0: new report (WAKES THE CAR)
        else ans = await client.remote(c.value);                 // ONE command (wakes the car)
        this._recAnswer(rec, ans, null);                         // v1.4: accepted + code
      } catch (e) {
        this._recAnswer(rec, null, e);                           // v1.4: refused / no answer + code
        this.error('Toyota command ' + c.value + ' failed (' + (e.code || '?') + '):', e.message);
        if (e.code === 'rate') await this._slowDown();           // too many requests: slow the lock checks
        const x = new Error(this._errText(e));                   // v1.9.1: reason in the person's language (token problem = "no login" text)
        x.maybeSent = e.code === 'net';                          // no answer: the car may have done it
        throw x;
      }
      this.log('Toyota command ' + c.value + ' accepted');       // app log: accepted
      if (c.api === 'fresh' && !this.deleted) {                  // v1.7.0: read the new report in 30 s (v1.7.1: not on a deleted device)
        if (this.freshTimer) this.homey.clearTimeout(this.freshTimer); // an older pending fresh read is replaced
        this.freshTimer = this.homey.setTimeout(() => this._freshRead(true), this.freshWaitMs || FRESH.readAfterMs); // freshWaitMs = desk tests only
        return this._t('cmd.fresh');                             // "asked; the app reads it in 30 s"
      }
      await this._set('quickAt', 0);                             // next tick reads the result too
      const g = this._get('good', null);                         // review S6: does this car report a lock state at all?
      const lockKnown = g && (g.locked === true || g.locked === false);
      // the car does not report this result: done once Toyota accepted it
      if (!c.confirm || (c.confirm !== 'charging' && (this._get('noDoors', false) || !lockKnown))) return this._t('cmd.accepted', { cmd: label });
      rec.confirm = 'waiting';                                   // v1.4: set to confirmed / not confirmed by _confirm
      return await this._confirm(client, c, label, sentAt, rec);
    } finally {                                                  // keep renewed tokens, free "busy"
      if (client && this._get('tokensKey', null) === lkey) await this._set('tokens', client.tokens()); // renewed tokens kept
      this.busy = false;
    }
  }

  // ------------------------------------------------------------------------
  // _confirm - v1.3: read the car's cached report every cmd_poll_s until it shows the change (newer than the send)
  // or cmd_confirm_s has passed. Cached reads only (never wake the car). Review: 429 = slow down + end; a token
  // problem ends the wait at once; the last check never runs past the wait. Throws when unconfirmed.
  // ------------------------------------------------------------------------
  async _confirm(client, c, label, sentAt, rec) {
    const waitMs = this.cmdConfirmMs || this._cmdNum('cmd_confirm_s', CMD.confirmMin, CMD.confirmMax, CMD.confirmDefault) * 1000; // cmdConfirmMs = desk tests only
    const stepMs = this.cmdPollMs || this._cmdNum('cmd_poll_s', CMD.pollMin, CMD.pollMax, CMD.pollDefault) * 1000; // setting; cmdPollMs = desk tests only
    const until = Date.now() + waitMs;                           // give up after this
    const fresh = (at) => { const ms = Date.parse(at); return !Number.isFinite(ms) || ms >= sentAt - CMD.skewMs; }; // no time = accept
    const unconfirmed = (why) => { if (rec) rec.confirm = 'not confirmed'; // v1.4 record
      return new Error(this._t('cmd.unconfirmed', { cmd: label, s: Math.round(waitMs / 1000) }) + (why ? ' (' + why + ')' : '')); };
    const confirmed = (at) => { if (rec) { rec.confirm = 'confirmed'; rec.confirmedMs = Date.now(); rec.carReportAt = at || null; } // v1.4 record
      return this._t('cmd.confirmed', { cmd: label, s: Math.round((Date.now() - sentAt) / 1000) }); };
    const early = (this.cmdEarlyMs || CMD.earlyMs).filter((ms) => ms < stepMs && sentAt + ms > Date.now()); // v1.4.2: early checks (ms after sending) still ahead (review: a slow answer skips them); cmdEarlyMs = desk tests only
    while (Date.now() < until && !this.deleted && !this.stopped) { // v1.9.1: also ends when the app stops (update / restart)
      const nextMs = early.length ? Math.max(0, sentAt + early.shift() - Date.now()) : stepMs; // v1.4.2: +4 s / +7 s first, then the poll step
      await new Promise((res) => this.homey.setTimeout(res, Math.max(0, Math.min(nextMs, until - Date.now())))); // review nit: never past the wait
      try {
        if (c.confirm === 'charging') {                          // charge now: wait for a charging report
          const ch = await client.readCharge();                  // one cached GET
          if (ch && this._isCharging(ch.chargingStatus) && fresh(ch.at)) {
            const g = this._get('good', null);                   // show it now
            if (g) { g.chargingStatus = ch.chargingStatus; if (ch.batteryPct !== null) g.batteryPct = ch.batteryPct; await this._set('good', g);
              // show the new charging values now (keep "Last read")
              await this._show(Object.assign({}, g, { readStatus: this.getCapabilityValue('toyota_read_status') || g.readStatus })); }
            return confirmed(ch.at);                             // confirmed: result text
          }
        } else {                                                 // lock / unlock: wait for the lock report
          const r = await client.readDoors({ doors: true });     // one or two cached GETs
          await this._applyQuick(r);
          const want = c.confirm === 'locked';                   // locked wanted (lock) or not (unlock)
          if (r && r.doors && r.doors.locked === want && fresh(r.doors.at)) {
            await this._set('quickAt', Date.now());              // this read counts as the lock check
            return confirmed(r.doors.at);                        // confirmed: result text
          }
        }
      } catch (e) {                                              // read failed: stop on rate / token problems, else keep waiting
        if (e.code === 'rate') { await this._slowDown(); throw unconfirmed(e.message); } // review S7
        if (['auth', 'unauth', 'skip', 'login', 'denied'].includes(e.code)) throw unconfirmed(e.message); // review nit: no repeat
        this.log('Toyota confirmation read failed (' + (e.code || '?') + '):', e.message);
      }
    }
    throw unconfirmed('');                                       // wait is over: not confirmed
  }

  // ------------------------------------------------------------------------
  // _button - v1.4.1: one device-page button press = the same command as its Flow card (same gates, limits, record,
  // source "button"). Waits at most BTN.waitMs: a refusal or Toyota's "no" in that time is thrown, so the Homey app
  // shows it; a longer wait (the car's confirmation) ends quietly and its result shows in "Last command".
  // ------------------------------------------------------------------------
  async _button(key) {
    let run;                                                     // the command's promise
    if (key === 'preheat_start') run = this.preheatCommand('start', { tempC: this._btnTemp() }, 'button');
    else if (key === 'preheat_stop') run = this.preheatCommand('stop', {}, 'button');  // pre-heat stop button
    else run = this.carCommand(key, { source: 'button' });       // any other button = its car command
    const done = run.then(() => null, (e) => e);                 // error or null; never an unhandled rejection
    let timer = null;                                            // the wait timer (cleared when the command ends first)
    const late = new Promise((res) => { timer = this.homey.setTimeout(() => res(null), this.btnWaitMs || BTN.waitMs); }); // still waiting = fine (btnWaitMs = desk tests only)
    const e = await Promise.race([done, late]);
    this.homey.clearTimeout(timer);                              // stop the wait timer
    if (e) throw e;                                              // the press shows the reason
  }

  // _btnTemp - v1.4.1: °C for the pre-heat button (setting button_preheat_temp, in Toyota's range, else 21)
  _btnTemp() {
    return this._phNum('button_preheat_temp', PREHEAT.tempMin, PREHEAT.tempMax, BTN.tempDflt);  // setting within Toyota's range, else BTN.tempDflt
  }

  // ------------------------------------------------------------------------
  // _recNew - v1.4 command record: a new record (pressed now); filled by the command, saved by _recEnd
  // ------------------------------------------------------------------------
  _recNew(key, label, source) {
    // new record: pressed now, the rest is filled later
    return { command: key, name: String(label || key), source, pressedMs: Date.now(), sentMs: null, answeredMs: null,
      answer: null, code: null, requestNo: null, confirm: null, confirmedMs: null, carReportAt: null };  // answer and confirmation fields
  }

  // _recAnswer - v1.4: Toyota's answer into the record (ans = { returnCode, requestNo } or e = the Error); never throws
  _recAnswer(rec, ans, e) {
    if (!rec) return;                                            // no record: nothing to do
    rec.answeredMs = Date.now();                                 // answer (or failure) time
    if (ans) { rec.answer = 'accepted'; rec.code = ans.returnCode ? String(ans.returnCode) : null; rec.requestNo = ans.requestNo || null; return; }
    const code = e && e.code ? String(e.code) : '?';             // lib code: refused / http / net / rate / unauth ...
    rec.answer = code === 'net' ? 'no answer' : (code === 'refused' || code === 'http' ? 'refused' : 'error');
    const msg = String((e && e.message) || '');                  // Toyota's own code is in the text
    const own = msg.match(/[A-Z]+-[A-Z]+-\d+/) || msg.match(/code ([0-9A-Za-z?]+)/); // e.g. CTP-REMOTE-40006 / code 40041
    rec.code = code + (e && e.status ? ' ' + e.status : '') + (own ? ' ' + (own[1] || own[0]) : ''); // e.g. "http 400 CTP-REMOTE-40006"
  }

  // ------------------------------------------------------------------------
  // _recEnd - v1.4: finish the record (ok, result, seconds per step), keep the last CMD_LOG.keep in the store, show it
  // as "Last command" and in the app log. Never throws (a record must never break a command).
  // ------------------------------------------------------------------------
  async _recEnd(rec, ok, result) {
    const run = () => this._recEndNow(rec, ok, result);          // review 1 Dec #4: one record at a time per car
    this.recChain = (this.recChain || Promise.resolve()).then(run, run);
    return this.recChain;                                        // resolves when this record is saved
  }

  // _recEndNow - v1.4: body of _recEnd (runs in the per-car queue); never throws
  async _recEndNow(rec, ok, result) {
    try {                                                        // never throws
      const endMs = Date.now();                                  // finished
      const iso = (ms) => (ms ? new Date(ms).toISOString() : null); // UTC time text
      const sec = (a, b) => (a && b ? Math.round((b - a) / 100) / 10 : null); // seconds, 0.1 s
      if (!rec.answer) rec.answer = 'not sent';                  // refused by the app before sending
      if (!rec.confirm || rec.confirm === 'waiting') rec.confirm = rec.answer === 'not sent' ? 'not sent' // never left Homey
        : rec.answer === 'accepted' && rec.confirm === 'waiting' ? 'not confirmed' : 'not checked'; // no car check for this one
      const out = { command: rec.command, name: rec.name, source: rec.source, ok: ok === true,
        // times as UTC text + Toyota's answer
        pressedAt: iso(rec.pressedMs), sentAt: iso(rec.sentMs), answeredAt: iso(rec.answeredMs), answer: rec.answer,
        code: rec.code, requestNo: rec.requestNo, confirm: rec.confirm, confirmedAt: iso(rec.confirmedMs),  // answer code, request number, confirmation
        carReportAt: rec.carReportAt, endedAt: iso(endMs),       // car report time + end time
        seconds: { pressedToSent: sec(rec.pressedMs, rec.sentMs), sentToAnswer: sec(rec.sentMs, rec.answeredMs),  // seconds per step: pressed -> sent, sent -> answer
          sentToConfirmed: sec(rec.sentMs, rec.confirmedMs), total: sec(rec.pressedMs, endMs) },  // sent -> confirmed, total
        result: String(result || '').slice(0, CMD_LOG.resultMax) };  // result text, cut to CMD_LOG.resultMax
      const prev = this._get('cmdLog', null);                    // earlier records (newest last)
      const list = (Array.isArray(prev) ? prev : []).concat([out]).slice(-CMD_LOG.keep);
      await this._set('cmdLog', list);                           // save the records
      this.log('Toyota command record:', JSON.stringify(out));   // full record in the app log
      const kind = out.confirm === 'confirmed' ? 'confirmed' : out.confirm === 'not confirmed' ? 'unconfirmed'  // record kind for the "Last command" text: confirmed / unconfirmed
        // else by Toyota's answer: accepted / no answer / not sent / error / refused
        : out.answer === 'accepted' ? 'accepted' : out.answer === 'no answer' ? 'noanswer' : out.answer === 'not sent' ? 'notsent'
        : out.answer === 'error' ? 'error' : 'refused';            // review 1 Dec #2: 429 / login = "failed", not "refused"
      const s = kind === 'confirmed' ? out.seconds.sentToConfirmed : kind === 'unconfirmed' ? sec(rec.sentMs, endMs) : out.seconds.sentToAnswer; // seconds shown (review #3: not confirmed = since sent)
      const text = this._t('rec.' + kind, { cmd: out.name, s: s === null ? '?' : Math.round(s), src: this._t('rec.src.' + out.source), time: this._hhmm(rec.pressedMs) });
      // show it as "Last command" (devices without it skip)
      if (this.hasCapability('toyota_last_command')) await this.setCapabilityValue('toyota_last_command', text).catch((e) => this.error('Last command', e.message));
    } catch (e) {                                                // record not saved
      this.error('Toyota command record not saved:', e.message); // app log: reason
    }
  }

  // _ageMin - v1.6.0: minutes from an ISO time to now (null = no / unreadable time; never below 0)
  _ageMin(iso) {
    const ms = Date.parse(iso);                                  // ms or NaN
    return Number.isFinite(ms) ? Math.max(0, Math.round((Date.now() - ms) / 60000)) : null;
  }

  // dataAgeMin - v1.6.0: minutes since the car's last report (last good read), null = unknown (condition data_older)
  dataAgeMin() {
    const g = this._get('good', null);                           // last good read
    return g ? this._ageMin(g.carAt) : null;
  }

  // setReadInterval - v1.6.0: actions "Read the car every" / "Check the locks every" -> device setting (range checked)
  async setReadInterval(kind, minutes) {
    if (kind !== 'interval' && kind !== 'lock_interval') throw new Error('unknown setting'); // v1.9.1: kind checked first
    const lim = kind === 'lock_interval' ? [TOYOTA.lockMin, TOYOTA.lockMax] : [TOYOTA.minMinutes, TOYOTA.maxMinutes]; // the setting's own range
    const m = Math.round(Number(minutes));                       // whole minutes
    if (!Number.isFinite(m) || m < lim[0] || m > lim[1]) throw new Error(this._t('set.range', { min: lim[0], max: lim[1] }));
    if (Number(this.getSetting(kind)) === m) return true;        // already set: nothing to write
    await this.setSettings({ [kind]: m });                       // the next tick uses it
    this.log('Toyota ' + kind + ' set to', m, 'min by a Flow');  // app log
    return true;
  }

  // _freshRead - v1.7.0 review: the read after a fresh-data request, with maybeRead's login guards; a running read
  // or check = one more try 10 s later (retry false = last try). Never throws.
  _freshRead(retry) {
    this.freshTimer = null;                                      // this timer has fired
    try {
      if (this.deleted) return;                                  // v1.7.1 review: device deleted meanwhile
      if (this.settingsChanging || !this._hasLogin()) return;    // login being changed / none: the normal timer reads later
      const block = this._get('block', null);                    // refused login fingerprint
      if (block && block === this._loginKey()) return;           // blocked login: never
      if (Date.now() < Number(this._get('deniedUntil', 0))) return; // in the 12 h wait: no read
      if (this.busy) {                                           // a read or check is running
        if (retry) this.freshTimer = this.homey.setTimeout(() => this._freshRead(false), FRESH.busyRetryMs); // one more try
        else this.log('Toyota fresh read skipped: busy (the next normal read shows the new report)'); // app log
        return;
      }
      this.read('fresh').catch(() => {});                        // one read of the new report
    } catch (e) { this.error('Toyota fresh read not started:', e.message); } // log only
  }

  // ------------------------------------------------------------------------
  // _chargeRate - v1.7.0: charging speed ESTIMATE from two of the car's own reports while charging (Toyota sends no
  // power value). Base { pct, at } in store rateBase; it moves only when the battery % went up, so the speed is the
  // average since the last whole-% step. kW = %/h x battery_kwh / 100 (setting, 0 = no kW). Not charging = null.
  // Adds the capability on its first value (electric cars only). Never throws.
  // ------------------------------------------------------------------------
  async _chargeRate(r, prev) {
    const p = prev || {};                                        // previous good read
    const out = { chargePctH: null, chargeKw: null };            // not charging / unknown
    try {
      const pct = Number(r.batteryPct);                          // battery % now
      const at = Date.parse(r.carAt || '');                      // the car's own report time
      if (!this._isCharging(r.chargingStatus)) {                 // not charging
        if (this._get('rateBase', null)) await this._set('rateBase', null); // start again next time
        return out;
      }
      if (!Number.isFinite(pct) || !Number.isFinite(at) || r.batteryPct === null) { // review: half-filled report while charging
        const kwh0 = Number(this.getSetting('battery_kwh')) || 0; // battery size (kWh)
        out.chargePctH = Number.isFinite(p.chargePctH) ? p.chargePctH : null; // keep the estimate, base unchanged
        out.chargeKw = kwh0 > 0 && out.chargePctH !== null ? Math.round(((out.chargePctH * kwh0) / 100) * 10) / 10 : null; // kW of it
        return out;
      }
      const kwh = Number(this.getSetting('battery_kwh')) || 0;   // usable battery size (kWh), 0 = not set
      const kwOf = (x) => (kwh > 0 && Number.isFinite(x) ? Math.round(((x * kwh) / 100) * 10) / 10 : null); // %/h -> kW, 1 decimal (review: current setting)
      out.chargePctH = Number.isFinite(p.chargePctH) ? p.chargePctH : null; // keep the last estimate until a new step
      out.chargeKw = kwOf(out.chargePctH);                       // kW of the kept estimate, with the current battery size
      const base = this._get('rateBase', null);                  // { pct, at } of an earlier report while charging
      const h = base ? (at - Number(base.at)) / 3600000 : NaN;    // hours between the two reports
      const maxH = Math.max(RATE.maxH, (2 * this._intervalMin()) / 60); // review: a long read interval still gets an estimate
      if (!base || !Number.isFinite(h) || h < 0 || h > maxH || pct < Number(base.pct)) {
        await this._set('rateBase', { pct, at, stepped: false }); // first report while charging (or a stale / odd base)
        return out;
      }
      if (pct === Number(base.pct)) return out;                  // no whole-% step yet
      if (!base.stepped) {                                       // review: the first step only marks the start (the base was
        await this._set('rateBase', { pct, at, stepped: true }); // taken somewhere inside a %, so its time is not a step time)
        return out;
      }
      if (h < RATE.minH) return out;                             // too close for a usable estimate
      const pctH = Math.round(((pct - Number(base.pct)) / h) * 10) / 10; // %/h between two whole-% steps, 1 decimal
      out.chargePctH = pctH;                                     // new estimate
      out.chargeKw = kwOf(pctH);                                 // and in kW (null without a battery size)
      await this._set('rateBase', { pct, at, stepped: true });   // next estimate from this step on
      for (const cap of RATE.caps) {                              // capability on its first value
        if (this.hasCapability(cap) || (cap === 'toyota_charge_kw' && out.chargeKw === null)) continue;
        await this.addCapability(cap).catch((e) => this.error('addCapability', cap, e.message));
      }
    } catch (e) {
      this.error('Toyota charging speed not computed:', e.message); // log only
    }
    return out;
  }

  // ------------------------------------------------------------------------
  // _trips - v1.7.0 (setting "trips", off by default): after the odometer went up, ONE cached /v1/trips read per normal
  // read (at most TRIPS.tries reads, the trip can reach Toyota later); new trips fire "A trip ended" (oldest first,
  // at most TRIPS.maxFire). The first read after switching on only notes the newest trip. Never throws; no positions.
  // ------------------------------------------------------------------------
  async _trips(client, prev, now) {
    try {
      if (this.getSetting('trips') !== true) return;             // off: no call
      const up = prev && Number.isFinite(prev.odometerKm) && Number.isFinite(now.odometerKm) && now.odometerKm - prev.odometerKm >= TRIPS.minKm;
      let left = Number(this._get('tripTries', 0)) || 0;         // reads left to find the new trip
      const seen = this._get('tripLast', null);                  // end time of the newest trip already handled
      if (up) left = TRIPS.tries;                                // drove: look (again)
      if (left <= 0 && seen) return;                             // nothing to look for
      await this._set('tripTries', Math.max(0, left - 1));       // review: one try used now (also when the call fails)
      if (!seen) await this._set('tripLast', new Date().toISOString()); // review: first run marks now, so no call every read
      const toDay = this._day(Date.now());                       // local date today
      const fromDay = this._day(Date.now() - TOYOTA.dayMs);          // and yesterday (a trip over midnight)
      const list = await client.readTrips(fromDay, toDay, TRIPS.limit); // newest first
      const ends = (t) => Date.parse(t.endAt || '');             // trip end ms
      const fresh = seen ? list.filter((t) => ends(t) > Date.parse(seen)) : []; // first run: note only
      const newest = list.reduce((m, t) => (Number.isFinite(ends(t)) && (!m || ends(t) > Date.parse(m)) ? t.endAt : m), seen); // newest end time seen
      const hm = (ms) => (Number.isFinite(ms) ? this._hhmm(ms) : ''); // review: a missing time = '' (never throws)
      const n = (v, d) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? 0 : Math.round(Number(v) * 10 ** d) / 10 ** d); // token number
      for (const t of fresh.slice(0, TRIPS.maxFire).reverse()) {  // oldest first
        const tokens = { distance_km: n(t.km, 1), duration_min: n(t.min, 0), avg_kmh: n(t.avgKmh, 0), max_kmh: n(t.maxKmh, 0),
          fuel_l100: n(t.fuelL100, 1), ev_pct: n(t.evPct, 0), score: n(t.score, 0),
          started: hm(Date.parse(t.startAt || '')), ended: hm(ends(t)) }; // local HH:MM
        if (this.driver.tripTrigger) this.driver.tripTrigger.trigger(this, tokens).catch((e) => this.error('trip trigger', e.message)); // "A trip ended"
      }
      if (seen && newest && newest !== seen) await this._set('tripLast', newest); // review: saved after the triggers ran
      else if (!seen && newest) await this._set('tripLast', newest); // first run: the newest trip is only noted
      if (fresh.length) await this._set('tripTries', 0);         // found: stop looking
      if (fresh.length) this.log('Toyota trips: ' + fresh.length + ' new');
    } catch (e) {
      this.error('Toyota trips not read:', e.code || '', e.message); // log only; at most TRIPS.tries per drive (review: no warning)
    }
  }

  // _vin - v1.7.0: this car's VIN (data.vin since 1.7.0; older devices: data.id is the VIN)
  _vin() { const x = this.getData() || {}; return String(x.vin || x.id || ''); }

  // _sameCar - v1.7.1: every device of this app for this car (this one included; one car on two accounts)
  _sameCar() {
    const v = this._vin().toUpperCase();                         // this car's VIN
    let all = [];                                                // devices of the driver
    try { all = this.driver.getDevices(); } catch (e) { all = []; } // no driver list = only this one
    const same = all.filter((d) => d !== this && typeof d._vin === 'function' && d._vin().toUpperCase() === v); // other devices, same car
    return [this, ...same];
  }

  // ------------------------------------------------------------------------
  // diagnostics - v1.6.0: one car's state for the app's diagnostics page. No e-mail, password, tokens or position;
  // the VIN only as its last 6 characters. Never throws.
  // ------------------------------------------------------------------------
  diagnostics() {
    try {
      const last = this._get('last', {}) || {};                  // last try
      const good = this._get('good', null);                      // last good read
      const t = this._get('tokens', null);                       // only end times are shown
      const vin = this._vin();                                   // VIN (shortened below)
      const iso = (ms) => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? new Date(Number(ms)).toISOString() : null); // ms -> ISO or null
      return {
        vin: '...' + vin.slice(-6),                              // VIN end only (v1.6.1: no car name - it often holds plate + VIN)
        lastTry: { ok: last.ok === true, at: last.at || null, code: last.code || null, error: last.error || null,
          extraErrors: last.extraErrors || [] },                 // last read: result, reason, failed extra reads
        lastGood: good ? good.at : null, carReported: good ? good.carAt || null : null, dataAgeMin: this.dataAgeMin(),
        electric: good ? good.electric !== false : null, doorsSupported: !this._get('noDoors', false),
        login: { hasLogin: this._hasLogin(), blocked: !!(this._get('block', null) && this._get('block', null) === this._loginKey()),
          blockWhy: this._get('blockWhy', null), accessUntil: t ? iso(t.expMs) : null, loginUntil: t ? iso(t.refreshExpMs) : null },
        waits: { failsInRow: Number(this._get('fails', 0)), deniedUntil: iso(this._get('deniedUntil', 0)),
          slowUntil: iso(this._get('slowUntil', 0)) },          // back-off, 12 h wait, 429 slow-down
        settings: { interval: this._intervalMin(), lockInterval: this._lockMin(), sharePosition: this.getSetting('share_position') === true,
          allowWake: this.getSetting('allow_wake') === true, trips: this.getSetting('trips') === true, // v1.7.1
          picture: !!this._get('picUrl', null),                  // v1.8.0: own car picture known (yes / no, no link)
          freshToday: (() => { const x = this._get('freshDay', null); return x && x.day === this._day(Date.now()) ? Number(x.n) || 0 : 0; })(), // v1.7.1 fresh-data requests today
          language: this.getSetting('language') || 'auto' },
        warning: this._get('offWarn', false) ? 'lights-off' : null,
        lastCommands: this.getCommandLog().slice(-5),           // newest 5 command records (no login data in them)
      };
    } catch (e) {
      return { name: '?', error: e.message };                    // never throws
    }
  }

  // getCommandLog - v1.4: the command records of this car (newest last), for the app API (app.js getCommands)
  getCommandLog() {
    const list = this._get('cmdLog', null);                      // store value
    return Array.isArray(list) ? list : [];
  }

  // ------------------------------------------------------------------------
  // _blockSameLogin - review 29 Nov: a refused login also blocks every other car device with the same e-mail +
  // password, so one wrong password is not sent once per car. Never throws.
  // ------------------------------------------------------------------------
  _blockSameLogin() {
    try {                                                        // never throws
      const u = String(this.getSetting('username') || '').trim().toLowerCase(); // refused e-mail (v1.7.0: any case)
      const p = String(this.getSetting('password') || '');        // refused password
      for (const d of this.driver.getDevices()) {
        if (d === this || typeof d._loginKey !== 'function') continue;  // skip this device and non-car devices
        // another login: skip
        if (String(d.getSetting('username') || '').trim().toLowerCase() !== u || String(d.getSetting('password') || '') !== p) continue;
        d.setStoreValue('block', d._loginKey()).catch(() => {}); // its own fingerprint of the same login
        d.setWarning(d._t('warn.login')).catch(() => {});
      }
    } catch (e) {                                                // blocking failed
      this.error('Toyota: other cars not blocked:', e.message);  // app log: reason
    }
  }

  // ------------------------------------------------------------------------
  // _carStats - fields from one read r and the previous good read prev (unknown = previous value). Never throws.
  // ------------------------------------------------------------------------
  _carStats(r, prev) {
    const p = prev || {};                                        // previous good read (last known values)
    const old = (k, d) => (p[k] === undefined ? d : p[k]);       // previous value of field k, else d
    const keep = (v, o) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : o); // new number or old
    const out = {
      // new odometer when above 0 and not more than 1 km backwards
      odometerKm: (Number(r.odometerKm) > 0 && !(Number.isFinite(p.odometerKm) && Number(r.odometerKm) < p.odometerKm - 1))
        ? Number(r.odometerKm) : old('odometerKm', null),        // km; 0 / backwards = ignored
      kmToday: old('kmToday', null),                             // km since the first read today
      homeKm: old('homeKm', null),                               // km from the Homey
      atHome: old('atHome', null),                               // within the home radius
      cabinC: old('cabinC', null),                               // °C (only measured while pre-heat runs)
      preheatTargetC: old('preheatTargetC', null),               // °C
      preheatRunning: old('preheatRunning', null),               // yes / no
      heaters: old('heaters', ''),                               // text
      locked: old('locked', null),                               // v1.1: yes / no / null = car sends no lock state
      openText: old('openText', null),                           // v1.1: open doors / windows, "all closed", null = unknown
      fuelPct: keep(r.fuelPct, old('fuelPct', null)),            // v1.4.5: fuel %, unknown = last known
      fuelRangeKm: keep(r.fuelRangeKm, old('fuelRangeKm', null)), // v1.4.5: range on fuel km, unknown = last known
      warnCount: keep(r.warnCount, old('warnCount', null)),      // v1.4.5: warning lights on, unknown = last known
      lat: old('lat', null),                                     // v1.6.0: last parked position (only when shared)
      lon: old('lon', null),
    };
    try {                                                        // never throws (extra fields only)
      // km today - first odometer of the local day is kept in store "day" { day, odo }
      if (out.odometerKm !== null) {
        const today = this._day(Date.now());                     // local date now
        let first = this._get('day', null);                      // first read of the day
        if (!first || first.day !== today || !Number.isFinite(Number(first.odo))) {
          first = { day: today, odo: out.odometerKm };           // first good odometer today
          this._set('day', first);
        }
        out.kmToday = Math.max(0, Math.round((out.odometerKm - Number(first.odo)) * 10) / 10); // km, 1 decimal
      }
      // distance to home (Homey's own location)
      if (r.location) {
        const hLat = Number(this.homey.geolocation.getLatitude()); // Homey latitude
        const hLon = Number(this.homey.geolocation.getLongitude()); // Homey longitude
        if (Number.isFinite(hLat) && Number.isFinite(hLon) && !(hLat === 0 && hLon === 0)) {
          const rad = (d) => (d * Math.PI) / 180;                // degrees -> radians
          const a = Math.sin(rad(r.location.lat - hLat) / 2) ** 2
            + Math.cos(rad(hLat)) * Math.cos(rad(r.location.lat)) * Math.sin(rad(r.location.lon - hLon) / 2) ** 2; // haversine
          const m = 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a))); // metres
          const radius = Number(this.getSetting('home_radius')) || TOYOTA.homeRadiusDefault; // setting "At home within" (m)
          out.homeKm = Math.round(m / 100) / 10;                 // km, 1 decimal
          out.atHome = m <= radius;
        }
        if (this.getSetting('share_position') === true && Number.isFinite(r.location.lat) && Number.isFinite(r.location.lon)) {
          out.lat = Math.round(r.location.lat * 100000) / 100000; // v1.6.0: position kept only when shared (5 decimals ~1 m)
          out.lon = Math.round(r.location.lon * 100000) / 100000;
        }
      }
      if (this.getSetting('share_position') !== true) { delete out.lat; delete out.lon; } // v1.6.0: off = nothing kept
      // pre-heat
      if (r.climate) {
        out.preheatRunning = !!r.climate.running;                // pre-heat running yes / no
        out.cabinC = keep(r.climate.cabinC, out.cabinC);         // cabin °C or the old one
        out.preheatTargetC = keep(r.climate.targetC, out.preheatTargetC);  // target °C or the old one
        out.heaters = r.climate.running ? this._parts(r.climate.heaters || []) : ''; // off = no heaters (v1.9.1: words in the language)
      }
      // v1.1: doors / windows (car's last status report)
      if (r.doors) {
        if (r.doors.locked === true || r.doors.locked === false) out.locked = r.doors.locked;  // take the lock state only when the car sent one
        out.openText = (r.doors.open || []).length ? this._parts(r.doors.open) : this._t('read.closed'); // words in the language (v1.9.1) or "all closed"
      }
    } catch (e) {                                                // extra fields failed
      this.error('Toyota extra fields not computed (battery % still OK):', e.message);  // app log: reason
    }
    return out;                                                  // the computed fields
  }

  // _parts - v1.9.1: lib codes of doors / windows / heaters -> words in the language (locale "part.<code>"), comma list
  _parts(codes) {
    return codes.map((c) => { const w = this._t('part.' + c); return w === 'part.' + c ? String(c).replace(/_/g, ' ') : w; }).join(', '); // unknown code = the code itself
  }

  // _errText - v1.9.1: a lib error -> a short text in the person's language (locale "err.<code>"); detail = Toyota's
  // own reason / code when the car refused or the server answered an error; an unknown code = the "other" text
  _errText(e) {
    const code = e && e.code === 'unauth' ? 'skip' : (e && e.code);  // token old = the same text as no token
    const known = ['login', 'denied', 'net', 'http', 'data', 'auth', 'relogin', 'skip', 'refused', 'rate'].includes(code); // codes with a text
    const detail = e && e.detail ? e.detail : (e && e.status ? 'HTTP ' + e.status            // Toyota's reason / status
      : (e && e.message ? String(e.message).replace(/^Toyota: /, '').slice(0, 120) : '-')); // else the lib's short reason (second check: keep "no car on this account")
    return this._t('err.' + (known ? code : 'other'), { detail });
  }

  // _t - v1.4: one of the app's own texts in the language of setting "language" (auto = Homey's language when the app
  // has it, else English); __name__ placeholders filled from vars; a text missing in that language = the English one
  _t(key, vars) {
    let lang = String(this.getSetting('language') || 'auto');  // auto / en / et
    if (!LOCALES[lang]) {                                      // auto (or an unknown value)
      let hl = 'en';                                           // Homey's language
      try { hl = String(this.homey.i18n.getLanguage() || 'en'); } catch (e) { hl = 'en'; }
      lang = LOCALES[hl] ? hl : 'en';                            // Homey's language when the app has it, else English
    }
    const pick = (o) => key.split('.').reduce((x, k) => (x && typeof x === 'object' ? x[k] : undefined), o); // nested key
    let s = pick(LOCALES[lang]);                               // text in the chosen language
    if (typeof s !== 'string') s = pick(LOCALES.en);            // fallback English
    if (typeof s !== 'string') return key;                     // never throws on a missing text
    Object.keys(vars || {}).forEach((k) => { s = s.split('__' + k + '__').join(String(vars[k])); }); // placeholders
    return s;
  }

  // _evState - v1.4: Homey's EV charging state from the car's own word; null = not known (Toyota's "none" is sent
  // both unplugged and plugged-in-but-paused, so it is NOT read as unplugged)
  _evState(st) {
    const s = String(st || '').toLowerCase();                    // e.g. "charging", "none"
    if (!s || s === 'none') return null;
    if (/not (plugged|connected)|unplug|disconnect|plugged.?out/.test(s)) return 'plugged_out'; // review 1 Dec #1: before "plug|connect"
    if (this._isCharging(s)) return 'plugged_in_charging';
    if (/wait|schedul|pause|standby|timer/.test(s)) return 'plugged_in_paused';  // waiting / scheduled / paused
    if (/complete|finish|full|plug|connect/.test(s)) return 'plugged_in';  // plugged in, not charging
    return null;                                                 // unknown word: not known
  }

  // _lowAlarm - v1.4: low-battery alarm for a battery % (null = % unknown, e.g. a hybrid); on below the limit, off only
  // LOW_BATT.hystPct above it (no flapping around the limit); limit 0 = never on. limitArg = new setting (onSettings)
  _lowAlarm(pct, limitArg) {
    const v = Number(pct);                                       // battery %
    if (pct === null || pct === undefined || !Number.isFinite(v)) return null;
    const raw = Number.isFinite(limitArg) ? limitArg : Number(this.getSetting('low_battery_pct')); // setting
    const limit = Number.isFinite(raw) ? Math.min(LOW_BATT.max, Math.max(LOW_BATT.min, raw)) : LOW_BATT.dflt; // in range
    if (limit <= 0) return false;
    if (v < limit) return true;                                  // below the limit: on
    if (Number.isFinite(limitArg)) return false;                 // review 1 Dec #5: a new setting = no hysteresis
    return this.getCapabilityValue('alarm_battery') === true && v < limit + LOW_BATT.hystPct; // stays on just above
  }

  // _isCharging - true only when the car's own word says it is charging now (not complete / stopped / waiting)
  _isCharging(st) {
    const s = String(st || '').toLowerCase();                    // e.g. "charging", "none"
    return /charging/.test(s) && !/(complete|finish|stop|not|none|wait|pause|schedul|end)/.test(s);
  }

  // _chargeText - capability "Charging status": the car's own word, plus time to full while it reports minutes
  _chargeText(g) {
    const st = g && g.chargingStatus ? String(g.chargingStatus) : ''; // e.g. "none"
    const m = g && Number.isFinite(Number(g.remainingMin)) ? Math.round(Number(g.remainingMin)) : 0; // minutes to full
    if (!st) return '';
    if (m <= 0 || /^none$/i.test(st)) return st;                 // no minutes or "none": the word alone
    const h = Math.floor(m / 60);                                // whole hours
    return st + ' – ' + this._t('read.to_full', { h: h ? h + ' h ' : '', m: m % 60 }); // v1.9.1: words from the locale
  }

  // ------------------------------------------------------------------------
  // _fuelCaps - v1.4.5: add FUEL_CAPS to a car that reports a fuel level (once; never removed when a read misses the
  // value - the last known value stays). An electric car never reports one, so its device stays as it is. Never throws.
  // ------------------------------------------------------------------------
  async _fuelCaps(r) {
    try {                                                        // never throws (a failed add only logs)
      if (!this._get('fuelCar', false)) {                        // no fuel level seen before
        if (!r || !Number.isFinite(r.fuelPct)) return;           // still none: nothing to add
        await this._set('fuelCar', true);                        // remember: this car has a fuel tank
      }
      for (const cap of Object.keys(FUEL_CAPS)) {                // each fuel capability
        if (this.hasCapability(cap)) continue;                   // already there
        if (!r || !Number.isFinite(r[FUEL_CAPS[cap]])) continue; // the car did not send this value (yet)
        await this.addCapability(cap).catch((e) => this.error('addCapability', cap, e.message));
      }
    } catch (e) {                                                // adding failed
      this.error('Toyota fuel capabilities not added:', e.message); // log only; the next read tries again
    }
  }

  // ------------------------------------------------------------------------
  // _evCaps - v1.9.2: electric false (first good read of a sure full hybrid, else NO_BATT_READS in a row) removes EV_CAPS and takes the car out of
  // Homey Energy as an electric car; a later read with electric true adds them back (with the "Charge now" button
  // listener). Only on a change (store noBattery), so an electric car never does any work here. Never throws.
  // ------------------------------------------------------------------------
  async _evCaps(r) {
    try {                                                        // never throws (a failed add / remove only logs)
      if (!r || (r.electric !== true && r.electric !== false)) return; // electric unknown: leave the device as it is
      const noBattery = r.electric === false;                    // true = full hybrid / petrol
      const count = noBattery ? Number(this._get('noBattReads', 0)) + 1 : 0; // reads in a row without a drive battery
      if (noBattery === this._get('noBattery', false)) {         // no change: nothing to do
        if (!noBattery && this._get('noBattReads', 0)) await this._set('noBattReads', 0); // electric again: count from 0
        return;
      }
      await this._set('noBattReads', count);                     // remember the count (also over a restart)
      if (noBattery && r.fullHybrid !== true && count < NO_BATT_READS) return; // not sure yet: wait for the next good read
      let done = true;                                           // every step below worked
      const failed = (what) => (e) => { done = false; this.error(what, e.message); }; // log + try again at the next read
      for (const cap of EV_CAPS) {                               // each battery / charging capability
        if (noBattery && this.hasCapability(cap)) {
          await this.removeCapability(cap).catch(failed('removeCapability ' + cap));
        } else if (!noBattery && !this.hasCapability(cap)) {
          await this.addCapability(cap).catch(failed('addCapability ' + cap));
          const k = cap.startsWith('toyota_btn_') ? cap.slice('toyota_btn_'.length) : null; // a device-page button again
          if (k && this.hasCapability(cap)) this.registerCapabilityListener(cap, (v) => (v === false ? null : this._button(k)));
        }
      }
      if (typeof this.setEnergy === 'function') {                // Homey Energy: electric car only with a drive battery
        const energy = Object.assign({}, (typeof this.getEnergy === 'function' && this.getEnergy()) || {});
        if (noBattery) delete energy.electricCar; else energy.electricCar = true;
        await this.setEnergy(energy).catch(failed('setEnergy'));
      }
      if (!done) return;                                         // a step failed: noBattery stays as it was, so the next read tries again
      await this._set('noBattery', noBattery);                   // remember (start: NEW_CAPS skips EV_CAPS)
      this.log('Toyota battery / charging capabilities', noBattery ? 'removed (no drive battery)' : 'added (drive battery)');
    } catch (e) {                                                // changing failed
      this.error('Toyota battery capabilities not changed:', e.message); // log only; the next read tries again
    }
  }

  // ------------------------------------------------------------------------
  // _fuelBelow - v1.4.5: trigger "The fuel level dropped below"; the card's run listener (driver.js) passes only the
  // Flows whose limit lies between the previous level (at or above) and the new one (below). Never throws.
  // ------------------------------------------------------------------------
  _fuelBelow(prev, now) {
    try {                                                        // never throws
      if (prev === null || now === null || !(now < prev)) return; // only a known drop
      // fire with the new level as token; state = both levels for the run listener
      if (this.driver.fuelBelowTrigger) this.driver.fuelBelowTrigger.trigger(this, { fuel: Math.round(now) }, { prev, now }).catch((e) => this.error('fuel trigger', e.message));
    } catch (e) {                                                // trigger not fired
      this.error('Toyota fuel trigger not fired:', e.message);   // app log: reason
    }
  }

  // ------------------------------------------------------------------------
  // _show - set the capabilities from one good read (unknown = empty); never throws
  // ------------------------------------------------------------------------
  async _show(g) {
    const n = (v, d) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10 ** d) / 10 ** d); // number or null, d decimals
    const b = (v) => (v === true || v === false ? v : null);     // yes / no or null
    const vals = {
      measure_battery: n(g.batteryPct, 0),                       // %
      toyota_range: n(g.rangeKm, 0),                             // km
      toyota_charging: this._isCharging(g.chargingStatus),       // yes / no
      ev_charging_state: this._evState(g.chargingStatus),        // v1.4: Homey's EV state (null = not known)
      alarm_battery: this._lowAlarm(n(g.batteryPct, 0)),         // v1.4: low battery (null = % unknown)
      toyota_charge_info: this._chargeText(g) || null,           // car's word + time to full
      toyota_odometer: n(g.odometerKm, 0),                       // km
      toyota_km_today: n(g.kmToday, 1),                          // km
      toyota_at_home: b(g.atHome),                               // yes / no
      toyota_home_distance: n(g.homeKm, 1),                      // km
      toyota_preheat: b(g.preheatRunning),                       // yes / no
      toyota_cabin_temperature: n(g.cabinC, 1),                  // °C
      toyota_preheat_target: n(g.preheatTargetC, 1),             // °C
      toyota_heaters: g.preheatRunning ? (g.heaters || this._t('read.none')) : null, // text while pre-heat runs
      toyota_locked: b(g.locked),                                // v1.1: yes / no
      toyota_open: g.openText ? String(g.openText) : null,       // v1.1: open doors / windows
      toyota_fuel: n(g.fuelPct, 0),                              // v1.4.5: fuel % (only on a car with a fuel tank)
      toyota_fuel_range: n(g.fuelRangeKm, 0),                    // v1.4.5: km on fuel
      toyota_warnings: n(g.warnCount, 0),                        // v1.4.5: warning lights on
      toyota_charge_rate: n(g.chargePctH, 1),                    // v1.7.0: %/h estimate (null = not charging / not known yet)
      toyota_charge_kw: n(g.chargeKw, 1),                        // v1.7.0: kW estimate (needs battery_kwh)
      toyota_car_reported: this._when(g.carAt),                  // "29 Nov 21:40"
      toyota_read_status: String(g.readStatus || ''),            // "✓ HH:MM"
    };
    for (const cap of Object.keys(vals)) {                       // each capability
      if (!this.hasCapability(cap)) continue;                    // device without this capability: skip
      if (vals[cap] === this.getCapabilityValue(cap)) continue;  // nothing new (review 1 Dec #3: same value = no write, E3)
      await this.setCapabilityValue(cap, vals[cap]).catch((e) => this.error('capability', cap, e.message));
    }
  }

  // _fire - trigger "Car data was read" (unknown = 0 / false / ''); never throws
  _fire(g, ok) {
    try {                                                        // never throws
      const n = (v, d) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? 0 : Math.round(Number(v) * 10 ** d) / 10 ** d); // number token, d decimals
      const tokens = {
        battery: n(g.batteryPct, 0),                             // %
        range_km: n(g.rangeKm, 0),                               // km
        odometer_km: n(g.odometerKm, 0),                         // km
        km_today: n(g.kmToday, 1),                               // km
        home_km: n(g.homeKm, 1),                                 // km
        at_home: g.atHome === true,                              // yes / no
        charging: this._isCharging(g.chargingStatus),            // yes / no
        charging_status: this._chargeText(g),                    // car's word + time to full
        cabin_c: n(g.cabinC, 1),                                 // °C
        preheat_target_c: n(g.preheatTargetC, 1),                // °C
        preheat_running: g.preheatRunning === true,              // yes / no
        heaters: String(g.heaters || ''),                        // text
        read_status: String(g.readStatus || ''),                 // ✓ HH:MM / ⚠️ HH:MM reason
        read_ok: ok === true,                                    // this read succeeded
        location_known: Number.isFinite(g.homeKm) && g.homeKm !== null, // false = leave location fields alone
        battery_known: g.batteryPct !== null && g.batteryPct !== undefined && Number.isFinite(Number(g.batteryPct)), // v1.3: false = no drive battery (hybrid) - battery 0 means nothing
        locked: g.locked === true,                               // v1.1: yes / no
        lock_known: g.locked === true || g.locked === false,     // v1.1: false = car sent no lock state (do not read as unlocked)
        open: String(g.openText || ''),                          // v1.1: open doors / windows, "all closed", '' = unknown
        data_age_min: n(this._ageMin(g.carAt), 0),               // v1.6.0: minutes since the car's report (0 = unknown)
        latitude: this.getSetting('share_position') === true ? n(g.lat, 5) : 0, // v1.6.0: only when shared, else 0
        longitude: this.getSetting('share_position') === true ? n(g.lon, 5) : 0,
        charge_rate_pct_h: n(g.chargePctH, 1),                   // v1.7.0: charging speed estimate %/h (0 = unknown)
        charge_kw: n(g.chargeKw, 1),                             // v1.7.0: charging speed estimate kW (0 = unknown / no battery size)
      };
      // fire "Car data was read" with these tokens
      if (this.driver.readTrigger) this.driver.readTrigger.trigger(this, tokens).catch((e) => this.error('Toyota trigger failed:', e.message));
    } catch (e) {                                                // trigger not fired
      this.error('Toyota trigger not fired:', e.message);        // app log: reason
    }
  }
}

module.exports = ToyotaCarDevice;                                // export the device class
