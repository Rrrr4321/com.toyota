// Toyota (com.toyota) - lib/toyota.js - MyToyota Europe client (read + car commands) - v1.9.2 - 2026-12-19 10:00
// ------------------------------------------------------------------------
// Key Features:
// - Target: a Toyota connected to the MyToyota Europe cloud (the same account the MyToyota phone app uses).
// - Reads are GET only: /v2/vehicle/guid (cars on the account) and /v1/vehicle/electric/status
//   (battery %, range, charging status, car's own charge schedules, time of the car's last report).
//   Any other data path is refused in code (DATA_PATHS allow-list). A read never wakes the car (12 V battery drain
//   risk, pytoyoda issue 475). Only the four COMMAND_PATHS (pre-heat, remote commands, charging, fresh report) wake
//   the car; each is a separate call the device makes only on a user's command or opt-in.
// - Three more GETs of what the car last reported (server cache, no wake): /v3/telemetry (odometer),
//   /v1/location (last parked position), /v1/vehicle/climate-status (pre-heat state; cabin temperature only while it
//   runs). A failure of one of these gives null for that part; battery % still comes through.
// - v1.1: a fourth cached GET /v1/vehicle/status (doors locked / open, windows open - what the car last reported,
//   no wake; pytoyoda main 2026-11). Skipped when the car list says the car has no vehicle status
//   (extendedCapabilities.vehicleStatus === false).
// - v1.1.1: readDoors() = the fast lock check: ONE cached GET /v1/vehicle/status, token renewed with the refresh token
//   when needed, NEVER a password login (no usable token = code 'skip'). HTTP 429 = code 'rate'.
// - Login = the MyToyota app's own flow (ported from pytoyoda v6.0.0, MIT licence, controller.py):
//   ForgeRock authenticate (name + password callbacks) -> authorize (302 with ?code=) -> access_token
//   (basic oneapp:oneapp, code_verifier "plain") -> uuid from the id_token. Refresh token first, full login second.
// - Every request has a time limit (REQ_MS) and never follows redirects. Never logs the password, the tokens or
//   the request headers. Throws Error with a short English text (app log only) + `code` (the device / driver turn the
//   code into the person's language, locale group "err"; v1.9.1 also `detail` = Toyota's own reason when refused):
//   'login' (wrong e-mail / password - the caller must NOT retry until the login is changed: account lock-out),
//   'denied' (data call refused right after a fresh login - account / service problem: caller waits hours),
//   'auth' (token step failed), 'http' (data call failed), 'net' (no answer / time-out), 'data' (unexpected answer),
//   v1.5.0: 'relogin' (a full login is needed but no password was given: the person logs in again with Repair).
// - v1.2: first command path, pre-heat: POST /v2/remote/climate-control (start / stop) - wakes the car (v1.3 and v1.7.0
//   added the other three COMMAND_PATHS).
//   Start sends the car's own saved climate settings (GET /v1/vehicle/climate-settings, cache) with the chosen
//   temperature / minutes. Never a password login for a command (refresh token only, else 'skip'). Toyota's answer
//   payload.returnCode "000000" = accepted; another code = refused by the car ('refused', code in the text).
//   readDoors() also reads the pre-heat state (climate-status, cache) for the device's 1-minute check.
// - v1.3: two more command paths (each WAKES THE CAR):
//   POST /v1/global/remote/command { command, beepCount } - only the values in REMOTE_COMMANDS (lock / unlock, tailgate,
//   hazard lights, headlights, horn, buzzer, ventilation, engine, windows, find vehicle - as pytoyoda CommandType);
//   POST /v1/global/remote/electric/command - only CHARGE_COMMANDS (charge now, the car's next charge time).
//   Toyota has no command-status call: the device confirms by reading the car's next cached report.
//   readCharge() = ONE cached GET of the electric status (charging confirmation, never a password login).
//   A car the car list marks as NOT electric (evVehicle false, e.g. a hybrid) is read without the electric status
//   (battery / range / charging stay empty) instead of failing every read.
// - v1.4.5: fuel level (%), range on fuel (km) and the number of warning lights, taken from the SAME two reads
//   (/v3/telemetry fuelLevel + distanceToEmpty, /v1/vehicle/status overallWarningCounts) - no extra call.
//   Range on fuel of a plug-in hybrid = electric status fuelRange (distanceToEmpty there is fuel + battery).
//   Field names as in pytoyoda main (MIT). null when the car does not report them (electric cars).
// - v1.5.0 no password kept: the password is only given at pairing / Repair. A full login needed without a password
//   = code 'relogin' (no request is sent). A refresh token Toyota refuses (HTTP 400 / 401) = full login, so 'relogin'
//   without a password; a token-step server error (other HTTP status) without a password = 'auth', tokens kept.
//   tokens() also carries refreshExpMs (the refresh token's own end time, read from it; null when not readable).
// - v1.7.0 (opt-in features, owner 14 Dec "the user is aware and chooses"):
//   freshData() = POST /v2/remote/electric/realtime-status, no body (pytoyoda refresh_electric_realtime_status).
//   It WAKES THE CAR so it sends a new report; the answer is only a status, the new values come with the next
//   cached read. Refresh token only (never a password login).
//   readTrips(fromDay, toDay, limit) = ONE cached GET /v1/trips (summary=False; newest first, Toyota's order) ->
//   [{ id, startAt, endAt, km, min, avgKmh, maxKmh, fuelL100, evPct, score }] - no route, no positions.
// ------------------------------------------------------------------------
// Arguments:
// - createToyota({ username, password, vin, tokens, request, now, totalMs }) -> { listCars(), readElectric(), readDoors(),
//   preheat(), remote(), charge(), readCharge(), freshData(), readTrips(), tokens() }
//   - vin: the car to read (empty = the first car on the account)
//   - tokens: { accessToken, refreshToken, uuid, expMs, refreshExpMs (v1.5.0) } from an earlier run (or null)
//   - password: v1.5.0 only at pairing / Repair (or an older device not yet moved over); empty = never a full login
//   - request: optional fake for desk tests, same shape as httpsRequest below; totalMs: desk tests only (default TOTAL_MS)
//   - listCars() -> [{ vin, name, model, ev }] (pairing list)
//   - readElectric() -> { vin, batteryPct, rangeKm, rangeAcKm, chargingStatus, remainingMin, carAt, schedules,
//     odometerKm, odometerAt, location { lat, lon, at } | null, climate { status, running, cabinC, targetC,
//     heaters[] , at } | null, doors { locked (true / false / null), open[] (English names), at } | null,
//     doorsSupported (true / false = car has no door status / null = unknown this time),
//     extraErrors[] (short texts of failed extra reads), locationKeys,
//     electric (true / false = no drive battery / null = unknown this time, v1.9.2),
//     fullHybrid (v1.9.2: true = the car list says full hybrid, fuelType B, and no battery sign),
//     v1.4.5: fuelPct (0-100) | null, fuelRangeKm | null (only with a fuel level), warnCount | null }
//   - readDoors() -> { doors { locked, open[], at } | null, climate (same shape as readElectric) | null } (fast check)
//   - preheat(cmd, { tempC, minutes }) -> { returnCode, requestNo } (v1.2; cmd 'start' / 'stop'; WAKES THE CAR)
//   - remote(command) -> { returnCode, requestNo } (v1.3; command = one of REMOTE_COMMANDS; WAKES THE CAR)
//   - charge(command, reservation) -> { returnCode, requestNo } (v1.3; CHARGE_COMMANDS; reservation for RESERVE_CHARGE:
//     { chargeType 'startOnly' | 'startEnd', day 'MONDAY'..'SUNDAY', start 'HH:MM', end 'HH:MM' }; WAKES THE CAR)
//   - readCharge() -> { chargingStatus, batteryPct, at } | null (v1.3; cached, no wake, never a password login)
//   - freshData() -> { returnCode, requestNo } (v1.7.0; WAKES THE CAR; refresh token only)
//   - readTrips(fromDay 'YYYY-MM-DD', toDay 'YYYY-MM-DD', limit 1-50) -> trips[] newest first (v1.7.0; cached)
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 02:00, job "Toyota app for the Homey App Store"): from an earlier private script's
//   lib/toyota.js v1.0 (28 Nov 2026; history there v0.1-v0.5: password once per login, total time limit,
//   telemetry / location / climate GETs, location key names, VIN choice, time-out after the password = 'denied').
//   Changes: all error texts in English; + listCars() for pairing (same total time limit as readElectric).
//   Review (second agent, same day): a request error (time-out / reset) after the password went out = 'denied'
//   (was 'net': the same password could be re-sent every 15 min).
// - v1.1.0 (29 Nov 2026 15:00, job "Toyota app 1.1", owner V1): + cached read /v1/vehicle/status -> doors
//   (locked yes / no, which doors / windows are open). Still read only: the path is a GET of the server cache.
// - v1.1.1 (29 Nov 2026 16:45, job "Toyota app 1.1", owner L1 "15 min late is unacceptable"): + readDoors() for the
//   device's 1-minute lock check (own short time limit QUICK_MS); readElectric also returns doorsSupported.
// - v1.2.0 (29 Nov 2026 17:15, job "Toyota app 1.1/1.2", owner: pre-heat was decided, forum user asked; couch test 29 Nov:
//   climate start/stop reached the cloud in seconds): + preheat() (COMMAND_PATHS allow-list, POST only), + GET
//   climate-settings, readDoors() + climate-status; climate parsing moved into climateOf() (same result as before).
//   Review (second agent, same day): HTTP 202 without returnCode = accepted; a 401 on a command marks the access
//   token old; readDoors({ doors: false }) reads only the pre-heat state (car without door status).
// - v1.3.0 (30 Nov 2026 13:30, job "Toyota car commands", owner: "implement all possible write functions and test",
//   C1 charging included, "not only for the first tester" = hybrids too): + remote(), charge(), readCharge(); command() shows
//   Toyota's own reason (code + text) on a refusal; non-electric cars read without the electric status.
// - v1.3.1 (30 Nov 2026 15:55, live test on a tester's bZ4X): charge() accepts a plain status answer without returnCode
//   (noCodeOk), like remote() - the real electric/command answer has no payload.returnCode, so 1.3.0 called an
//   accepted CHARGE_NOW "refused (code ?)".
// - v1.4.3 (2 Dec 2026 16:30, owner: App Store review): comments added to every bare line, no code change.
// - v1.4.5 (3 Dec 2026 18:30, owner: hybrid tester's wish list): + fuelPct, fuelRangeKm, warnCount in
//   readElectric (from the telemetry and vehicle-status answers already read; no new path).
// - v1.5.0 (14 Dec 2026 13:00, owner: Athom reviewer's tip - keep tokens, not the password): code 'relogin' when a full
//   login is needed without a password; a refresh-step server error without a password keeps the tokens ('auth');
//   tokenPost errors carry the HTTP status; tokens() + refreshExpMs (expOf) to learn Toyota's refresh-token lifetime.
// - v1.7.0 (14 Dec 2026 15:30, owner "fix it anyway, the user chooses"): + freshData (realtime-status, a wake path in
//   COMMAND_PATHS, sent without a body), + readTrips (/v1/trips in DATA_PATHS, cached). command() sends no body for null.
// - v1.7.1 (14 Dec 2026 15:40, live test + second review): a half-filled electric status (no battery % / range) no
//   longer fails the read (null = the device keeps the last known value); "no car with VIN" shows only the VIN end;
//   an accepted command with an empty 200 body counts as accepted.
// - v1.8.0 (14 Dec 2026 19:40, owner "each car shows its own picture"): readElectric gives picture = the car list's own picture
//   link (image / stockPicReference, Toyota's stock picture of this model + colour), only https on *.cloudfront.net
//   (else null). No extra request: the car list is already read; the app never downloads it (the widget shows it).
// - v1.8.1 (16 Dec 2026, pull request #1 by late4marshmellow, merged on owner's go): Urban Cruiser NG - Toyota's car
//   list marks this fully electric car evVehicle false, so it was read as a hybrid (no battery / range / charging).
//   A car whose model name starts with "Urban Cruiser - NG" and is marked not electric now also gets the electric
//   status as one optional read (same time limits; failure = last known values + extraErrors). Other cars unchanged.
// - v1.8.2 (16 Dec 2026 19:45, all reads failed since ~13:50 "server error" on both Homeys): Toyota's gateway now
//   answers HTTP 403 "Missing required field: x-osname" and then "2.14.0 is not allowed". Every data / command
//   request sends x-osname Android and app version 2.26.1 (MyToyota EU, Nov 2026). Tested read-only on a tester's account
//   (car list answers again). Same break in pytoyoda / Home Assistant: pytoyoda issue 378.
// - v1.9.1 (16 Dec 2026 21:30, independent code review): no private names in comments (neutral words: owner, tester, test Homey); one appHeaders() from TOYOTA_EU (x-osname, user agent, channel, brand, region in the config block) for every GET
//   and POST; one refreshGrant() used by ensureToken and renew; readDoors / preheat use renew(); doors.open and heaters are
//   codes (the device turns them into words); refused / http errors carry detail = Toyota's reason; Key Features no
//   longer say "read only" / "the only call that wakes the car" (four COMMAND_PATHS wake it).
// - v1.9.2 (19 Dec 2026 10:00, PR, hybrid owner - full hybrids): the car list's fuelType decides as pytoyoda VehicleType does
//   (B = full hybrid, I = plug-in hybrid, E = electric). A full hybrid without the evVehicle flag is now read as not
//   electric (was: read as electric, battery / range / charging stayed empty). A car marked evVehicle false that still
//   shows a drive battery (fuelType E / I, or econnectVehicleStatusCapable, as pytoyoda _electric_capable) gets the
//   optional electric-status read of the Urban Cruiser fallback (v1.8.1), so a refusal there never fails the whole read;
//   such a car only counts as electric when that read gives a filled answer (the Urban Cruiser NG stays electric as before).
//   Review: battery sign but no filled answer this time (refused, late, skipped, empty) = electric null (unknown), so one
//   failed read never takes the battery values off a plug-in hybrid. fullHybrid = the car list is sure (fuelType B).
// ------------------------------------------------------------------------
// ------------------------------------------------------------------------
// User Config:
// TOYOTA_EU - target: MyToyota Europe cloud (constants from pytoyoda v6.0.0 const.py / controller.py)
const TOYOTA_EU = {
  authBase: 'https://b2c-login.toyota-europe.com',                                   // login host
  authenticate: '/json/realms/root/realms/tme/authenticate?authIndexType=service&authIndexValue=oneapp',  // ForgeRock login step (user name + password callbacks)
  authorize: '/oauth2/realms/root/realms/tme/authorize?client_id=oneapp&scope=openid+profile+write&response_type=code'  // authorize: session token -> code (302 redirect)
    + '&redirect_uri=com.toyota.oneapp:/oauth2Callback&code_challenge=plain&code_challenge_method=plain',  // redirect URI + "plain" code challenge (as the app)
  token: '/oauth2/realms/root/realms/tme/access_token',                              // token endpoint
  clientId: 'oneapp',                                                                // app's OAuth client
  redirectUri: 'com.toyota.oneapp:/oauth2Callback',                                  // app's redirect URI
  basicAuth: 'basic b25lYXBwOm9uZWFwcA==',                                           // "oneapp:oneapp" (public)
  apiBase: 'https://ctpa-oneapi.tceu-ctp-prd.toyotaconnectedeurope.io',              // data host
  apiKey: 'tTZipv6liF74PwMfk9Ed68AQ0bISswwf3iHQdqcF',                                // public app key (in pytoyoda)
  appVersion: '2.26.1',                                                              // app version the API expects (v1.8.2: 2.14.0 refused since 16 Dec)
  osName: 'Android',                                                                 // x-osname (v1.8.2: required since 16 Dec)
  userAgent: 'okhttp/4.10.0',                                                        // user-agent of the MyToyota app
  channel: 'ONEAPP',                                                                 // x-channel
  brand: 'T',                                                                        // x-brand (T = Toyota)
  region: 'EU',                                                                      // x-region / x-user-region
};
// DATA_PATHS - target: Toyota data host - the ONLY data paths this client may call (GET, read only)
const DATA_PATHS = ['/v2/vehicle/guid', '/v1/vehicle/electric/status', // + 4 cached reads (never a wake path)
  '/v3/telemetry', '/v1/location', '/v1/vehicle/climate-status', '/v1/vehicle/status',
  '/v1/vehicle/climate-settings',                                // v1.2: the car's saved pre-heat settings (cache)
  '/v1/trips'];                                                  // v1.7.0: trips the car uploaded (cache; only when the user switched trips on)
// COMMAND_PATHS - target: Toyota data host - the ONLY command (POST) paths. EACH WAKES THE CAR (12 V).
const COMMAND_PATHS = ['/v2/remote/climate-control',            // v1.2 pre-heat start / stop
  '/v1/global/remote/command',                                  // v1.3 remote commands (REMOTE_COMMANDS)
  '/v1/global/remote/electric/command',                         // v1.3 charging (CHARGE_COMMANDS)
  '/v2/remote/electric/realtime-status'];                        // v1.7.0 "send a fresh report now" (only with the user's opt-in)
// REMOTE_COMMANDS - target: /v1/global/remote/command - the only command values sent (pytoyoda CommandType, 30 Nov 2026)
const REMOTE_COMMANDS = ['door-lock', 'door-unlock', 'trunk-lock', 'trunk-unlock', 'hazard-on', 'hazard-off',
  'headlight-on', 'headlight-off', 'sound-horn', 'buzzer-warning', 'find-vehicle', 'ventilation-on', 'ac-settings-on',  // lights, horn, buzzer, find, ventilation
  'engine-start', 'engine-stop', 'power-window-on', 'power-window-off', 'power-window-close'];  // engine and windows
// CHARGE_COMMANDS - target: /v1/global/remote/electric/command - the only charging commands sent (pytoyoda ChargeCommandType)
const CHARGE_COMMANDS = ['CHARGE_NOW', 'RESERVE_CHARGE'];
// CHARGE_DAYS - target: RESERVE_CHARGE reservationCharge.day - accepted day names
const CHARGE_DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
// PREHEAT_OK - target: Toyota command answer - returnCode of an accepted command (pytoyoda climate.py)
const PREHEAT_OK = '000000';
// DOOR_NAMES - target: /v1/vehicle/status doors -> codes in doors.open (v1.9.1: the device turns a code into words with
// locale key "part.<code>", so the "Open" text follows the language)
const DOOR_NAMES = { driver: 'driver_door', passenger: 'passenger_door', rearLeft: 'rear_left_door',
  rearRight: 'rear_right_door', rearBack: 'tailgate', hood: 'bonnet' };  // rear doors, tailgate, bonnet
// WINDOW_NAMES - target: /v1/vehicle/status windows -> codes in doors.open (locale key "part.<code>")
const WINDOW_NAMES = { driver: 'driver_window', passenger: 'passenger_window', rearLeft: 'rear_left_window',
  rearRight: 'rear_right_window' };                              // rear windows
const REQ_MS = 8000;           // time limit per request (login has up to 12 requests)
const AUTH_ROUNDS = 10;        // authenticate rounds before giving up (pytoyoda uses 10)
const EXP_MARGIN_MS = 60000;   // treat the access token as expired 1 min early
const TOTAL_MS = 45000;        // whole read (login + 2 GETs + optional reads) must end within this, else all open requests are cut
const EXTRA_MS = 25000;        // optional reads only while less than this has passed since the read started
const QUICK_MS = 15000;        // v1.1.1: whole fast lock check (token refresh + 1 GET) must end within this
// ------------------------------------------------------------------------

const https = require('https');                                 // Node https (no redirects followed)
const crypto = require('crypto');                               // HMAC for x-client-ref, uuid for correlation id

// ------------------------------------------------------------------------
// chargeReservation - v1.3: { chargeType, day, start 'HH:MM', end 'HH:MM' } -> Toyota's reservationCharge body.
// Throws code 'data' when the day or a needed time is missing / wrong (the device checks this before counting).
// ------------------------------------------------------------------------
function chargeReservation(reservation) {
  const r = reservation || {};                                   // { chargeType, day, start, end }
  const hm = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? { hour: Number(m[1]), minute: Number(m[2]) } : null; }; // 'HH:MM' -> { hour, minute }
  const type = r.chargeType === 'startEnd' ? 'startEnd' : 'startOnly'; // start only unless start + end
  const day = String(r.day || '').toUpperCase();                 // MONDAY..SUNDAY
  const start = hm(r.start);                                     // start time
  const end = type === 'startEnd' ? hm(r.end) : null;            // end time (start + end only)
  if (!CHARGE_DAYS.includes(day) || !start || (type === 'startEnd' && !end)) throw err('data', 'Toyota: charge time incomplete (day, start' + (type === 'startEnd' ? ', end' : '') + ')');
  const out = { chargeType: type, day, startTime: start };       // Toyota's shape (pytoyoda NextChargeSettings)
  if (end) out.endTime = end;
  return out;                                                    // Toyota reservationCharge body
}

// err - an Error with a code the app uses to decide on retries
function err(code, text) {
  const e = new Error(text);                                     // short English text for the status / log
  e.code = code;                                                 // login / denied / auth / http / net / data
  return e;
}

// ------------------------------------------------------------------------
// httpsRequest - one HTTPS request with a time limit; resolves { status, headers, text }; never follows redirects.
// opts: { method, url, headers, body (string) }. Rejects with code 'net' on no answer / time-out.
// ------------------------------------------------------------------------
function httpsRequest(opts) {
  return new Promise((resolve, reject) => {                      // wrap the callback API in a Promise
    // total time limit already reached: do not start a new request
    if (opts.aborted && opts.aborted()) return reject(err('net', 'Toyota: time limit reached'));
    let done = false;                                            // settle once
    const u = new URL(opts.url);                                 // target URL
    const req = https.request({ method: opts.method, hostname: u.hostname, path: u.pathname + u.search,  // request options: host, path + query
      headers: opts.headers || {}, timeout: REQ_MS }, (res) => { // per-request time limit REQ_MS; callback gets the answer
      const chunks = [];                                         // response body parts
      res.on('data', (c) => chunks.push(c));                     // collect the body parts
      // answer complete: resolve once with status, headers and body text
      res.on('end', () => { if (!done) { done = true; resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }); } });
      // answer stream broke off: reject once with code 'net'
      res.on('error', (e) => { if (!done) { done = true; reject(err('net', 'Toyota: answer broken off (' + e.message + ')')); } });
    });
    if (opts.onReq) opts.onReq(req);                             // caller can cut it at the total time limit
    // no answer within REQ_MS: cut the request, reject once with code 'net'
    req.on('timeout', () => { req.destroy(); if (!done) { done = true; reject(err('net', 'Toyota: no answer within ' + (REQ_MS / 1000) + ' s (' + u.hostname + ')')); } });
    // connection error (DNS, reset, refused): reject once with code 'net'
    req.on('error', (e) => { if (!done) { done = true; reject(err('net', 'Toyota: connection failed (' + u.hostname + ': ' + e.code + ')')); } });
    if (opts.body) req.write(opts.body);                         // send the body (POST) if any
    req.end();                                                   // finish the request
  });
}

// jsonOf - parse a JSON answer or throw code 'data'
function jsonOf(res, what) {
  if ((res.status === 202 || res.status === 200) && !String(res.text || '').trim()) return {}; // accepted, empty body (as pytoyoda; v1.7.1 also 200)
  try { return JSON.parse(res.text); } catch (e) { throw err('data', 'Toyota: ' + what + ' answer is not JSON (HTTP ' + res.status + ')'); }
}

// uuidFromIdToken - the "uuid" claim of the id_token (JWT payload, signature not checked - same as pytoyoda)
function uuidFromIdToken(idToken) {
  const part = String(idToken || '').split('.')[1];              // JWT payload part (base64url)
  if (!part) throw err('auth', 'Toyota: id_token missing');
  let p;                                                         // decoded payload
  try { p = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); }
  catch (e) { throw err('auth', 'Toyota: id_token not readable'); }  // not valid base64 / JSON = code 'auth'
  if (!p.uuid) throw err('auth', 'Toyota: id_token without uuid');  // no uuid claim = code 'auth'
  return String(p.uuid);                                         // the account uuid (x-guid header)
}

// expOf - v1.5.0: the "exp" claim (seconds) of a JWT as ms, or null when the token is not a readable JWT (never throws)
function expOf(token) {
  try {
    const part = String(token || '').split('.')[1];              // JWT payload part (base64url)
    const p = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); // decoded payload
    return Number.isFinite(p.exp) ? p.exp * 1000 : null;          // seconds -> ms
  } catch (e) { return null; }                                   // not a JWT: unknown
}

// ------------------------------------------------------------------------
// climateOf - climate-status payload -> { status, running, cabinC, targetC, heaters[], at } or null (v1.2: own function,
// used by readElectric and readDoors; same result as the v1.1 code inside readOnce)
// ------------------------------------------------------------------------
function climateOf(cli) {
  if (!cli || !cli.status) return null;                          // no answer / no status = null
  const cel = (uv) => (uv && typeof uv.value === 'number' ? (uv.unit === 'F' || uv.unit === 'FAHRENHEIT' ? (uv.value - 32) * 5 / 9 : uv.value) : null); // °F -> °C
  const heaters = [];                                          // heaters that are on (codes; v1.9.1: device words via "part.<code>")
  {
      const on = (v) => v !== null && v !== undefined && !/^(off|false|0|none)$/i.test(String(v)); // value means "on"
      const h = cli.heatingOptions || {};                        // defroster / defogger / steering
      const st = cli.seatOptions || {};                          // seat heater levels
      if (on(h.steeringHeater)) heaters.push('steering');
      if (on(st.driverSeat)) heaters.push('driver_seat');        // driver seat heater
      if (on(st.passengerSeat)) heaters.push('passenger_seat');  // passenger seat heater
      if (on(st.rearDriverSeat)) heaters.push('rear_left_seat'); // rear left seat heater
      if (on(st.rearPassengerSeat)) heaters.push('rear_right_seat');  // rear right seat heater
      if (on(h.frontDefroster)) heaters.push('defroster');       // front defroster
      if (on(h.rearDefogger)) heaters.push('rear_window');       // rear window defogger
    }                                                            // end of heater list block
  return { status: String(cli.status), running: /^(starting|running)$/i.test(String(cli.status)),  // status text; running = starting / running
    cabinC: cel(cli.currentTemperature), targetC: cel(cli.targetTemperature), heaters, at: cli.updatedAt || null };  // temperatures in C, heaters on, report time
}

// ------------------------------------------------------------------------
// doorsOf - v1.1: /v1/vehicle/status payload -> { locked, open[], at } or null when it holds no door / window state.
// locked = true when every door that reports a lock is "locked", false when one is not, null when none reports.
// ------------------------------------------------------------------------
function doorsOf(vs) {
  if (!vs || typeof vs !== 'object') return null;                // no payload = no door state
  const d = vs.doors && typeof vs.doors === 'object' ? vs.doors : {}; // doors by position (+ hood)
  const w = vs.windows && typeof vs.windows === 'object' ? vs.windows : {}; // windows by position
  const st = (c) => (c && c.status !== undefined && c.status !== null ? String(c.status).toLowerCase() : null); // backend word
  let locks = 0;                                                 // doors that report a lock state
  let unlocked = 0;                                              // of those: not "locked"
  let seen = 0;                                                  // door / window states found at all
  const open = [];                                               // codes of open doors / windows (v1.9.1)
  Object.keys(DOOR_NAMES).forEach((k) => {
    const door = d[k] || {};                                     // { lockStatus, openStatus }
    const l = st(door.lockStatus);                               // "locked" / "unlocked"
    const o = st(door.openStatus);                               // "open" / "close"
    if (l !== null) { locks += 1; seen += 1; if (l !== 'locked') unlocked += 1; }
    if (o !== null) { seen += 1; if (o === 'open') open.push(DOOR_NAMES[k]); }  // open state counted; open door named
  });
  Object.keys(WINDOW_NAMES).forEach((k) => {                     // each window position
    const o = st(w[k]);                                          // "open" / "close"
    if (o !== null) { seen += 1; if (o === 'open') open.push(WINDOW_NAMES[k]); }
  });
  if (!seen) return null;                                        // answer without door / window state
  return { locked: locks ? unlocked === 0 : null, open, at: vs.lastUpdateTimestamp || null };
}

// ------------------------------------------------------------------------
// createToyota - the client. Keeps the tokens in memory; the caller stores tokens() after each read.
// ------------------------------------------------------------------------
function createToyota({ username, password, vin, tokens, request, now, totalMs }) {
  const wantVin = String(vin || '').trim().toUpperCase();         // chosen car ('' = first car)
  const send = request || httpsRequest;                          // real HTTPS or the desk-test fake
  const clock = now || (() => Date.now());                       // ms clock
  let tok = tokens && tokens.accessToken ? { ...tokens } : null; // { accessToken, refreshToken, uuid, expMs }
  let fresh = false;                                             // true right after a full password login / refresh
  let open = [];                                                 // requests in flight (cut at TOTAL_MS)
  let cutOff = false;                                            // total time limit reached
  const jar = {};                                                // login cookies name -> value
  let pwOut = false;                                             // password sent, answer not yet in

  // call - one request through send, tracked for the total time limit
  function call(o) {
    return send({ ...o, onReq: (r) => open.push(r), aborted: () => cutOff });  // send with tracking + cut-off check
  }
  // keepCookies - remember set-cookie values of a login answer
  function keepCookies(res) {
    const sc = res && res.headers ? res.headers['set-cookie'] : null; // array (Node) or string
    (Array.isArray(sc) ? sc : (sc ? [sc] : [])).forEach((c) => {
      const kv = String(c).split(';')[0]; const i = kv.indexOf('=');  // "name=value"
      if (i > 0) jar[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
    });
  }
  // cookieHeader - cookies so far (+ extra), as one header value
  function cookieHeader(extra) {
    const all = { ...jar, ...(extra || {}) };                    // name -> value
    return Object.keys(all).map((k) => k + '=' + all[k]).join('; ');
  }

  // takeTokens - store a token answer (access, refresh, id -> uuid, expiry)
  function takeTokens(d) {
    // all four token fields are needed, else code 'auth'
    if (!d || !d.access_token || !d.refresh_token || !d.id_token || !d.expires_in) throw err('auth', 'Toyota: token answer incomplete');
    tok = { accessToken: d.access_token, refreshToken: d.refresh_token, uuid: uuidFromIdToken(d.id_token),  // new token set (uuid from the id_token)
      expMs: clock() + Number(d.expires_in) * 1000,              // expiry = now + expires_in seconds
      refreshExpMs: expOf(d.refresh_token) };                    // v1.5.0: refresh token's own end time (null = unknown)
  }

  // tokenPost - POST to the token endpoint (form body)
  async function tokenPost(fields) {
    const body = new URLSearchParams(fields).toString();         // form-encoded body
    const res = await call({ method: 'POST', url: TOYOTA_EU.authBase + TOYOTA_EU.token, body,
      // basic auth of the public app client + form headers
      headers: { authorization: TOYOTA_EU.basicAuth, 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } });
    if (res.status !== 200) { const e = err('auth', 'Toyota: token step HTTP ' + res.status); e.status = res.status; throw e; }  // token step failed = code 'auth' (v1.5.0: + status)
    return jsonOf(res, 'token');                                 // token answer as an object
  }

  // fullLogin - authenticate (callbacks) -> authorize (302 code) -> tokens
  async function fullLogin() {
    // v1.5.0: no password kept = 'relogin' before any request (the person logs in again with Repair)
    if (username && !password) throw err('relogin', 'Toyota: log in again (Repair) - the app keeps no password');
    if (!username || !password) throw err('login', 'Toyota: e-mail or password missing');  // no login stored = code 'login'
    let data = {};                                               // ForgeRock round trip object
    let tokenId = null;                                          // session token after a good password
    let pwSent = false;                                          // the password goes out at most once
    for (let i = 0; i < AUTH_ROUNDS && !tokenId; i++) {
      for (const cb of (data.callbacks || [])) {                 // answer each callback ForgeRock asked for
        const out = cb.output && cb.output[0] ? cb.output[0].value : null; // callback prompt
        // name prompt: fill in the e-mail
        if (cb.type === 'NameCallback' && out === 'User Name') cb.input[0].value = username;
        else if (cb.type === 'PasswordCallback') {               // password prompt
          if (pwSent) throw err('login', 'Toyota: password refused (asked again)'); // asked again = refused
          cb.input[0].value = password;                          // fill in the password
          pwSent = true;                                         // remember: password sent once
          pwOut = true;                                          // a cut from here on = 'denied' (long wait), never a quick re-send
        } else if (cb.type === 'TextOutputCallback' && out === 'User Not Found') throw err('login', 'Toyota: no such MyToyota user (check the e-mail)');
      }
      const body = JSON.stringify(data);                          // callbacks answered so far
      const headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }; // as pytoyoda
      if (Object.keys(jar).length) headers.cookie = cookieHeader();
      let res;                                                   // authenticate answer
      try {
        // send this round (callbacks + cookies) to authenticate
        res = await call({ method: 'POST', url: TOYOTA_EU.authBase + TOYOTA_EU.authenticate, body, headers });
      } catch (e) {                                              // request failed
        // review 29 Nov: no / broken answer AFTER the password went out = 'denied' (long pause), never a quick re-send
        if (pwSent && e.code === 'net') throw err('denied', 'Toyota: no answer to the password (long pause so the account is not locked)');
        throw e;                                                 // other failures as they are
      }
      keepCookies(res);                                          // keep the login cookies
      if (res.status === 401) throw err('login', 'Toyota: wrong e-mail or password');  // 401 = wrong login
      if (res.status !== 200) throw err(pwSent ? 'login' : 'auth', 'Toyota: login HTTP ' + res.status); // after the password: treat as refused
      data = jsonOf(res, 'login');
      if (data.tokenId) tokenId = data.tokenId;                  // session token found = done
      else if (pwSent) throw err('login', 'Toyota: password refused (no session token)'); // no 2nd round after the password
    }
    pwOut = false;                                               // the password step has answered
    if (!tokenId) throw err(pwSent ? 'login' : 'auth', 'Toyota: login gave no session token'); // after the password = refused
    const res = await call({ method: 'GET', url: TOYOTA_EU.authBase + TOYOTA_EU.authorize, headers: { cookie: cookieHeader({ iPlanetDirectoryPro: tokenId }) } });
    // authorize must answer 302 with a Location, else code 'auth'
    if (res.status !== 302 || !res.headers || !res.headers.location) throw err('auth', 'Toyota: authorize HTTP ' + res.status);
    let code = null;                                             // authorization code from the redirect
    try { code = new URL(res.headers.location).searchParams.get('code'); } catch (e) { code = null; }  // read ?code= from the redirect
    if (!code) throw err('auth', 'Toyota: no authorization code');  // no code = code 'auth'
    // exchange the code for tokens (code_verifier "plain")
    takeTokens(await tokenPost({ client_id: TOYOTA_EU.clientId, code, redirect_uri: TOYOTA_EU.redirectUri,
      grant_type: 'authorization_code', code_verifier: 'plain' }));  // grant type authorization_code
    fresh = true;                                                // a data 401 now means "denied", not "token old"
  }

  // refreshGrant - v1.9.1: renew the tokens with the refresh token (no password); the ONE place this grant is written
  async function refreshGrant() {
    takeTokens(await tokenPost({ client_id: TOYOTA_EU.clientId, redirect_uri: TOYOTA_EU.redirectUri,
      grant_type: 'refresh_token', code_verifier: 'plain', refresh_token: tok.refreshToken }));  // refresh grant
  }

  // ensureToken - valid access token: keep, else refresh, else full login
  async function ensureToken() {
    if (tok && tok.expMs - EXP_MARGIN_MS > clock()) return;      // still valid (1 min margin): keep it
    if (tok && tok.refreshToken) {                               // refresh token known: try it first
      try {                                                      // refresh attempt
        await refreshGrant();                                    // renew with the refresh token (no password)
        fresh = true;                                            // a 401 on a just-refreshed token = denied too
        return;
      } catch (e) {                                              // refresh failed
        if (e.code === 'net') throw e;                           // no network: do not try a full login now
        // v1.5.0: no password and NOT a refusal (server error): keep the tokens, try again at the next read
        if (!password && e.status !== 400 && e.status !== 401) throw e;
        tok = null;                                              // refresh refused: full login once
      }
    }
    await fullLogin();                                           // no / refused refresh: password login
  }

  // appHeaders - v1.9.1: the MyToyota app's request headers, built in ONE place from TOYOTA_EU (review: they were
  // written twice, and the v1.8.2 x-osname fix had to be made twice). New correlation id per request.
  function appHeaders() {
    return { 'x-api-key': TOYOTA_EU.apiKey, API_KEY: TOYOTA_EU.apiKey, 'x-guid': tok.uuid, guid: tok.uuid,  // API key + account uuid
      'x-client-ref': crypto.createHmac('sha256', TOYOTA_EU.appVersion).update(tok.uuid).digest('hex'),  // x-client-ref = HMAC of the uuid
      'x-correlationid': crypto.randomUUID(), 'x-appversion': TOYOTA_EU.appVersion, 'x-channel': TOYOTA_EU.channel,  // correlation id, app version, channel
      'x-osname': TOYOTA_EU.osName, 'x-brand': TOYOTA_EU.brand, 'x-region': TOYOTA_EU.region, 'x-user-region': TOYOTA_EU.region,  // os, brand, region
      authorization: 'Bearer ' + tok.accessToken, 'user-agent': TOYOTA_EU.userAgent, accept: 'application/json' };  // access token, user agent
  }

  // getData - one GET on an allowed data path; optional = never log in / refresh, a 401 leaves the token alone
  async function getData(path, carVin, optional) {
    if (!DATA_PATHS.includes(String(path).split('?')[0])) throw err('data', 'Toyota: path not allowed ' + path + ' (read only)'); // compared without a query
    if (optional) {
      // optional read: only with a valid token, else code 'skip' (never a login)
      if (!tok || !tok.accessToken || tok.expMs - EXP_MARGIN_MS <= clock()) throw err('skip', 'Toyota: ' + path + ' skipped (token)');
    } else {                                                     // required read
      await ensureToken();                                       // valid token: keep, refresh or log in
    }
    const headers = appHeaders();                                // v1.9.1: one header set (same as the MyToyota app, pytoyoda)
    if (carVin) headers.vin = carVin;
    const res = await call({ method: 'GET', url: TOYOTA_EU.apiBase + path, headers });  // GET on the data host
    if (res.status === 401 && optional) throw err('unauth', 'Toyota: ' + path + ' HTTP 401'); // token untouched
    if (res.status === 401) {
      if (fresh) throw err('denied', 'Toyota: data refused right after login (account or connected services?) HTTP 401');  // 401 right after a fresh login = denied
      tok.expMs = 0;                                             // access token old - next read refreshes (no password)
    }
    // any other status than 200 / 202 = code 'http' with the status attached
    if (res.status !== 200 && res.status !== 202) { const e = err('http', 'Toyota: ' + String(path).split('?')[0] + ' HTTP ' + res.status); e.status = res.status; throw e; }
    return jsonOf(res, path);                                    // parsed answer
  }

  // withLimit - total time limit around fn: cuts every open request at TOTAL_MS (v1.1.1: or at limitMs)
  async function withLimit(fn, limitMs) {
    cutOff = false; open = []; pwOut = false;                    // reset cut-off flag, open list, password flag
    const ms = totalMs || limitMs || TOTAL_MS;                   // total limit in ms
    let timer = null;                                            // total limit timer
    const limit = new Promise((resolve, reject) => {             // rejects when the total time limit is reached
      // at the limit: mark cut-off and destroy every open request
      timer = setTimeout(() => { cutOff = true; open.forEach((r) => { try { r.destroy(); } catch (e) { /* already closed */ } });
        // password out = 'denied' (long pause), else 'net'
        reject(pwOut ? err('denied', 'Toyota: no answer to the password within ' + Math.round(ms / 1000) + ' s (long pause so the account is not locked)')
          : err('net', 'Toyota: read took over ' + Math.round(ms / 1000) + ' s')); }, ms);  // fires after ms
    });
    // first of the work or the time limit; always stop the timer and forget the requests
    try { return await Promise.race([fn(), limit]); } finally { clearTimeout(timer); open = []; }
  }

  // carsOnAccount - the guid list (cars on the account)
  async function carsOnAccount() {
    const g = await getData('/v2/vehicle/guid');                 // cars on the account
    return Array.isArray(g && g.payload) ? g.payload.filter((c) => c && c.vin) : []; // list of { vin, ... }
  }

  // listCars - pairing list: VIN + a readable name per car
  function listCars() {
    return withLimit(async () => (await carsOnAccount()).map((c) => ({  // one pairing entry per car
      vin: String(c.vin),                                        // VIN
      name: String(c.nickName || c.modelName || c.carlineName || ('Toyota ' + String(c.vin).slice(-6))), // nickname first
      model: String(c.modelName || c.carlineName || c.modelDescription || ''),  // model name (or empty)
      ev: c.evVehicle === true,                                  // false / missing = maybe no electric status
    })));
  }

  // pictureOf - v1.8.0: the car's own picture link from its car-list entry, or null when it is not a safe https link
  function pictureOf(car) {
    const raw = car && (car.image || car.stockPicReference);     // Toyota's stock picture of this model + colour
    if (typeof raw !== 'string' || raw.length > 300) return null; // missing or unusually long: no picture
    try {
      const u = new URL(raw);                                    // parse the link
      const okHost = /(^|\.)cloudfront\.net$/.test(u.hostname);   // Toyota's picture server (seen 14 Dec: *.cloudfront.net)
      return u.protocol === 'https:' && okHost && !u.username && !u.password ? u.href : null; // https only, no login part
    } catch (e) { return null; }                                 // not a link: no picture
  }

  // readElectric - total time limit around readOnce
  function readElectric() {
    return withLimit(readOnce);                                  // read under the total time limit
  }

  // readOnce - chosen car (VIN, else the first car) + electric status + 3 optional cached reads
  async function readOnce() {
    const readStart = clock();                                   // optional reads only within EXTRA_MS of this
    const cars = await carsOnAccount();                          // cars on the account
    const car = wantVin                                          // the chosen VIN, else the first car
      ? cars.find((c) => String(c.vin || '').toUpperCase() === wantVin)
      : cars[0];                                                 // no VIN chosen: first car
    // chosen / any car missing = code 'data'
    if (!car) throw err('data', wantVin ? 'Toyota: no car with VIN ...' + String(wantVin).slice(-6) + ' on this account' : 'Toyota: no car on this account'); // v1.7.1: VIN end only (diagnostics are shared)
    const fuelType = String(car.fuelType || '').toUpperCase();   // v1.9.2: B = full hybrid, I = plug-in hybrid, E = electric (pytoyoda VehicleType)
    const notEv = car.evVehicle === false                        // v1.3: car list says not electric (e.g. hybrid)
      || (car.evVehicle !== true && fuelType === 'B');           // v1.9.2: a full hybrid without the evVehicle flag
    const e = notEv ? null : await getData('/v1/vehicle/electric/status', car.vin); // v1.3: skipped for a non-electric car
    let p = notEv ? {} : e && e.payload;                         // electric status ({} = none for a non-electric car)
    if (!notEv && (!p || typeof p !== 'object')) throw err('data', 'Toyota: electric status missing in the answer'); // v1.7.1: no status at all = failure
    // v1.7.1 (live 14 Dec): a battery-only / half-filled report (after a fresh-data request) may lack batteryLevel or
    // evRange - those fields come back null and the device keeps the last known value (was: the whole read failed)
    const km = (uv) => (uv && typeof uv.value === 'number' ? (/^mi(le|les)?$/i.test(String(uv.unit || '')) ? uv.value * 1.609344 : uv.value) : null); // miles -> km
    const extraErrors = [];                                      // failed optional reads (short texts)
    let stopExtra = false;                                       // first refusal / skip ends the optional reads
    // extra - one optional GET; the total time limit (cutOff) still ends the whole read
    const extra = async (path) => {
      const left = EXTRA_MS - (clock() - readStart);             // ms left for optional reads
      if (stopExtra || left <= 0) { extraErrors.push(path + ': skip'); return null; }
      let t = null;                                              // own deadline of this optional read
      const late = new Promise((resolve) => { t = setTimeout(() => resolve('late'), Math.min(left, REQ_MS)); });
      try {                                                      // optional read
        const r = await Promise.race([getData(path, car.vin, true), late]);  // the read or its own deadline, whichever comes first
        // own deadline passed: stop the optional reads
        if (r === 'late') { stopExtra = true; extraErrors.push(path + ': late'); return null; }
        return r && r.payload ? r.payload : null;                // payload or null
      } catch (x) {                                              // read failed
        if (cutOff) throw x;                                     // total limit reached: end the whole read
        if (['unauth', 'skip', 'net'].includes(x.code)) stopExtra = true; // 401 / no valid token / no network: skip the rest (404 / 500 do not)
        extraErrors.push(path + ': ' + (x.code || '?'));
        return null;                                             // this optional read gives null
      } finally { clearTimeout(t); }                             // always stop the own deadline timer
    };
    const tel = await extra('/v3/telemetry');                    // odometer
    const loc = await extra('/v1/location');                     // last parked position
    const cli = await extra('/v1/vehicle/climate-status');       // pre-heat state
    const xc = car.extendedCapabilities || {};                   // car's feature list from the car list
    const vst = xc.vehicleStatus === false ? null : await extra('/v1/vehicle/status'); // v1.1: doors / windows (skip when the car says it has none)
    // v1.8.1 (PR #1): Urban Cruiser NG is fully electric but the car list says evVehicle false - read its electric status anyway
    // v1.9.2: also any car marked not electric that still shows a drive battery (pytoyoda _electric_capable)
    const batterySign = fuelType === 'E' || fuelType === 'I' || xc.econnectVehicleStatusCapable === true;
    const ucModel = notEv && typeof car.modelName === 'string' && /^Urban Cruiser - NG(?:\s|$)/.test(car.modelName);
    const urbanCruiserFallback = ucModel || (notEv && batterySign); // v1.9.2: + the battery signs
    let fallbackFilled = false;                                  // v1.9.2: the optional read gave a filled answer
    if (urbanCruiserFallback) {                                  // v1.8.1: one optional electric-status read
      const path = '/v1/vehicle/electric/status';
      const errorsBefore = extraErrors.length;                   // to tell a failed read from an empty answer
      const status = await extra(path);
      if (status && typeof status === 'object' && !Array.isArray(status) && Object.keys(status).length) { p = status; fallbackFilled = true; } // filled answer = use it
      else if (extraErrors.length === errorsBefore) extraErrors.push(path + ': missing'); // empty answer, no error noted yet
    }
    const doors = doorsOf(vst);                                  // { locked, open[], at } | null
    const doorsSupported = xc.vehicleStatus === false ? false    // v1.1.1: car says it has no vehicle status
      : (doors ? true : (vst ? false : null));                   // answer without doors = none; failed read = unknown
    const vl = loc && loc.vehicleLocation;                       // { latitude, longitude, locationAcquisitionDatetime }
    const fuelPct = tel && typeof tel.fuelLevel === 'number' && tel.fuelLevel >= 0 && tel.fuelLevel <= 100 ? tel.fuelLevel : null; // v1.4.5: fuel % (null = no fuel tank / not sent)
    return {
      fuelPct,                                                   // v1.4.5: fuel level %
      fuelRangeKm: fuelPct === null ? null                       // v1.4.5: range on fuel, only next to a fuel level (an EV's distanceToEmpty is its battery range)
        : (km(p.fuelRange) !== null ? km(p.fuelRange)            // plug-in hybrid: the electric status's fuel-only range (as pytoyoda dashboard.py)
          : (typeof tel.batteryLevel === 'number' ? null : km(tel.distanceToEmpty))), // telemetry total only when the car has no drive battery
      warnCount: vst && typeof vst.overallWarningCounts === 'number' && vst.overallWarningCounts >= 0 ? vst.overallWarningCounts : null, // v1.4.5: warning lights on

      odometerKm: tel ? km(tel.odometer) : null,                 // km
      odometerAt: tel && tel.timestamp ? tel.timestamp : null,   // when the car reported it
      locationKeys: loc && !(vl && typeof vl.latitude === 'number') ? Object.keys(loc).concat(vl && typeof vl === 'object'
        ? Object.keys(vl).map((k) => 'vehicleLocation.' + k) : []) : null, // names only (no values) of an unusable answer
      location: vl && typeof vl.latitude === 'number' && typeof vl.longitude === 'number'
        // position + when the car took it
        ? { lat: vl.latitude, lon: vl.longitude, at: vl.locationAcquisitionDatetime || loc.lastTimestamp || null } : null,
      climate: climateOf(cli),                                   // pre-heat (v1.2: climateOf)
      doors,                                                     // v1.1: locked / open doors + windows
      doorsSupported,                                            // v1.1.1: false = no fast lock check for this car
      extraErrors,
      vin: car.vin,                                              // the car read
      picture: pictureOf(car),                                   // v1.8.0: the car's own picture link (or null)
      batteryPct: typeof p.batteryLevel === 'number' ? p.batteryLevel : null, // % (v1.3: null for a non-electric car)
      // v1.3 / v1.8.1 (Urban Cruiser NG counts as electric) / v1.9.2 (a battery sign counts only with a filled electric answer,
      // review: a battery sign without one = null, unknown this time): false = no battery / range / charging
      electric: !notEv || ucModel || fallbackFilled ? true : (batterySign ? null : false),
      fullHybrid: notEv && fuelType === 'B' && !batterySign && !ucModel, // v1.9.2: the car list is sure: full hybrid, no drive battery
      rangeKm: km(p.evRange),                                    // km
      rangeAcKm: km(p.evRangeWithAc),                            // km with climate on
      chargingStatus: p.chargingStatus || null,                  // car's own text
      remainingMin: typeof p.remainingChargeTime === 'number' ? p.remainingChargeTime : null, // minutes to full
      carAt: p.lastUpdateTimestamp || null,                      // when the car last reported (ISO)
      schedules: Array.isArray(p.chargingSchedules) ? p.chargingSchedules.map((s) => ({ id: s.id, enabled: s.enabled,
        type: s.type, start: s.startTime || null, end: s.endTime || null, days: s.days || null })) : [], // car's own timers
    };
  }

  // ------------------------------------------------------------------------
  // readDoors - v1.1.1 fast lock check: ONE cached GET /v1/vehicle/status of the chosen car (never a wake path).
  // The access token may be renewed with the refresh token; a password login is NEVER made here ('skip' instead).
  // ------------------------------------------------------------------------
  function readDoors(opts) {
    const wantDoors = !(opts && opts.doors === false);          // review: false = car without door status
    return withLimit(async () => {
      await renew('a lock check');                               // v1.9.1: no VIN / no token = 'skip'; refresh only, never a password login
      let r = null;                                              // status answer
      if (wantDoors) {
        try {                                                    // read the status
          r = await getData('/v1/vehicle/status', wantVin, true); // optional = a 401 never leads to a login
        } catch (e) {
          if (e.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)'); // caller slows down
          throw e;
        }
      }
      let climate = null;                                        // v1.2: pre-heat state (cache), failure = null
      try { const c = await getData('/v1/vehicle/climate-status', wantVin, true); climate = climateOf(c && c.payload); }
      // 429 = 'rate'; other failure = climate stays null unless the total limit was hit
      catch (e) { if (e.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)'); if (cutOff) throw e; }
      return { doors: doorsOf(r && r.payload), climate };        // doors from the status answer + pre-heat
    }, QUICK_MS);                                                // fast-check time limit
  }

  // ------------------------------------------------------------------------
  // preheat - v1.2: pre-heat start / stop = POST /v2/remote/climate-control. WAKES THE CAR (one of the COMMAND_PATHS).
  // start: the car's saved settings (climate-settings) + tempC / minutes when given. No password login ('skip').
  // ------------------------------------------------------------------------
  function preheat(cmd, opts) {
    return withLimit(async () => {                               // under the fast time limit
      // only 'start' / 'stop'
      if (cmd !== 'start' && cmd !== 'stop') throw err('data', 'Toyota: unknown pre-heat command ' + cmd);
      await renew('pre-heat');                                   // v1.9.1: no VIN / no token = 'skip'; refresh only, never a password login
      const o = opts || {};                                      // { tempC, minutes }
      let body = { command: 'stop' };                            // stop = just the command (pytoyoda)
      if (cmd === 'start') {
        let saved = {};                                          // the car's saved settings (cache, no wake)
        try { const g = await getData('/v1/vehicle/climate-settings', wantVin, true); saved = (g && g.payload) || {}; }
        catch (e) { if (cutOff) throw e; saved = {}; }           // none: send only what was chosen
        const unit = saved.temperature && saved.temperature.unit ? saved.temperature.unit : 'C'; // car's unit
        const t = Number(o.tempC);                               // chosen °C
        const tv = Number.isFinite(t) && t > 0 ? (/^F/i.test(unit) ? Math.round(t * 9 / 5 + 32) : t) : null; // in the car's unit
        body = { command: 'start' };
        const m = Number(o.minutes);                             // chosen minutes (0 / empty = car's own)
        if (Number.isFinite(m) && m > 0) body.duration = Math.round(m);
        else if (typeof saved.duration === 'number') body.duration = saved.duration;  // else the car's saved duration
        if (tv !== null) body.temperature = { value: tv, unit }; // chosen temperature in the car's unit
        else if (saved.temperature) body.temperature = saved.temperature;  // else the car's saved temperature
        if (saved.heatingOptions) body.heatingOptions = saved.heatingOptions; // keep the car's own heater choices
        if (saved.seatOptions) body.seatOptions = saved.seatOptions;  // keep the car's seat heater choices
        body.saveSettings = false;                               // never change the car's saved settings
      }
      return command('/v2/remote/climate-control', body);        // send the command (WAKES THE CAR)
    }, QUICK_MS);                                                // fast time limit
  }

  // ------------------------------------------------------------------------
  // renew - v1.3: a usable access token for a command / cached check, renewed with the refresh token only.
  // No token or no refresh token = 'skip' (the next normal read logs in); NEVER a password login here.
  // ------------------------------------------------------------------------
  async function renew(what) {
    // no VIN = 'skip'
    if (!wantVin) throw err('skip', 'Toyota: ' + what + ' needs the VIN');
    // no full token set = 'skip'
    if (!tok || !tok.accessToken || !tok.refreshToken) throw err('skip', 'Toyota: no login yet - wait for the next read');
    if (tok.expMs - EXP_MARGIN_MS <= clock()) await refreshGrant(); // access token old: renew without the password
  }

  // ------------------------------------------------------------------------
  // remote - v1.3: ONE remote command (POST /v1/global/remote/command). WAKES THE CAR. Only REMOTE_COMMANDS.
  // ------------------------------------------------------------------------
  function remote(cmd) {
    return withLimit(async () => {                               // under the fast time limit
      // only the allowed command values
      if (!REMOTE_COMMANDS.includes(cmd)) throw err('data', 'Toyota: unknown command ' + cmd);
      await renew('a command');                                  // token via refresh only
      return command('/v1/global/remote/command', { command: cmd, beepCount: 0 }, cmd, true); // beepCount 0 = pytoyoda default
    }, QUICK_MS);
  }

  // ------------------------------------------------------------------------
  // charge - v1.3: ONE charging command (POST /v1/global/remote/electric/command). WAKES THE CAR. Only CHARGE_COMMANDS.
  // RESERVE_CHARGE needs { chargeType, day, start 'HH:MM', end 'HH:MM' (startEnd only) }.
  // ------------------------------------------------------------------------
  function charge(cmd, reservation) {
    return withLimit(async () => {                               // under the fast time limit
      // only the allowed charging commands
      if (!CHARGE_COMMANDS.includes(cmd)) throw err('data', 'Toyota: unknown charging command ' + cmd);
      const body = { command: cmd };                             // charge now = just the command
      if (cmd === 'RESERVE_CHARGE') body.reservationCharge = chargeReservation(reservation); // throws when incomplete
      await renew('a charging command');
      return command('/v1/global/remote/electric/command', body, 'charging ' + cmd.toLowerCase(), true); // v1.3.1: plain status answer = accepted (live test)
    }, QUICK_MS);
  }

  // ------------------------------------------------------------------------
  // readCharge - v1.3: ONE cached GET of the electric status (charging confirmation). Never a password login.
  // ------------------------------------------------------------------------
  function readCharge() {
    return withLimit(async () => {                               // under the fast time limit
      await renew('a charging check');                           // token via refresh only
      let e;                                                     // electric status answer
      try { e = await getData('/v1/vehicle/electric/status', wantVin, true); }
      // 429 = 'rate'; other errors as they are
      catch (x) { if (x.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)'); throw x; }
      const p = e && e.payload;                                  // electric status
      if (!p) return null;                                       // no payload = null
      // charging status + battery % from the cache
      return { chargingStatus: p.chargingStatus || null, batteryPct: typeof p.batteryLevel === 'number' ? p.batteryLevel : null,
        at: p.lastUpdateTimestamp || null };                     // when the car last reported
    }, QUICK_MS);                                                // fast time limit
  }

  // ------------------------------------------------------------------------
  // freshData - v1.7.0: ask the car to send a new report now (POST realtime-status, no body). WAKES THE CAR.
  // Only called by the device when the user switched "Allow waking the car for fresh data" on.
  // ------------------------------------------------------------------------
  function freshData() {
    return withLimit(async () => {                               // under the fast time limit
      await renew('a fresh-data request');                       // token via refresh only
      return command('/v2/remote/electric/realtime-status', null, 'fresh data', true); // plain status answer = accepted
    }, QUICK_MS);
  }

  // ------------------------------------------------------------------------
  // readTrips - v1.7.0: ONE cached GET of the trips (newest first). Never a password login, no positions kept.
  // ------------------------------------------------------------------------
  function readTrips(fromDay, toDay, limit) {
    return withLimit(async () => {                               // under the fast time limit
      await renew('a trips read');                               // token via refresh only
      const lim = Math.max(1, Math.min(50, Math.round(Number(limit) || 5))); // Toyota allows 1-50
      const day = /^\d{4}-\d{2}-\d{2}$/;                         // YYYY-MM-DD
      if (!day.test(String(fromDay)) || !day.test(String(toDay))) throw err('data', 'Toyota: trips need dates');
      let j;                                                     // trips answer
      try { j = await getData('/v1/trips?from=' + fromDay + '&to=' + toDay + '&summary=False&limit=' + lim + '&offset=0', wantVin, true); }
      // 429 = 'rate'; other errors as they are
      catch (x) { if (x.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)'); throw x; }
      const list = (j && j.payload && Array.isArray(j.payload.trips)) ? j.payload.trips : []; // newest first
      const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null); // number or null
      return list.map((t) => {                                   // one short record per trip
        const sm = (t && t.summary) || {};                       // trip summary
        const km = num(sm.length) === null ? null : sm.length / 1000; // metres -> km
        const evM = t && t.hdc ? num(t.hdc.evDistance) : null;   // metres driven on electricity (hybrids)
        const fuelMl = num(sm.fuelConsumption);                  // ml of fuel on the trip
        return { id: String((t && t.id) || ''), startAt: sm.startTs || null, endAt: sm.endTs || null,
          km: km === null ? null : Math.round(km * 10) / 10,     // km, 1 decimal
          min: num(sm.duration) === null ? null : Math.round(sm.duration / 60), // seconds -> minutes
          avgKmh: num(sm.averageSpeed) === null ? null : Math.round(sm.averageSpeed), maxKmh: num(sm.maxSpeed) || null, // 0 = not reported
          fuelL100: fuelMl !== null && km ? Math.round((fuelMl / 1000 / km) * 1000) / 10 : null, // l per 100 km, 1 decimal
          evPct: evM !== null && num(sm.length) ? Math.max(0, Math.min(100, Math.round((evM / sm.length) * 100))) : null, // share on electricity
          score: t && t.scores ? num(t.scores.global) : null };  // Toyota's driving score (0-100)
      });
    }, QUICK_MS);
  }

  // ------------------------------------------------------------------------
  // reasonOf - v1.3: Toyota's own reason from an answer body (code + text), '' when there is none. Never throws.
  // Shapes seen in pytoyoda: { status: { messages: [{ responseCode, description }] } }, { errors: [...] }, { message }.
  // ------------------------------------------------------------------------
  function reasonOf(j) {
    try {                                                        // never throws
      if (!j || typeof j !== 'object') return '';                // no object = no reason
      const msgs = j.status && typeof j.status === 'object' && Array.isArray(j.status.messages) ? j.status.messages : []; // status messages
      const errs = Array.isArray(j.errors) ? j.errors : [];      // error list
      const first = msgs[0] || errs[0] || null;                  // first message / error
      if (first && typeof first === 'object') {
        const code = first.responseCode || first.code || '';     // e.g. CTP-REMOTE-40006
        const text = first.description || first.detailedDescription || first.message || ''; // Toyota's text
        // "code text", at most 160 characters
        return String([code, text].filter(Boolean).join(' ')).slice(0, 160);
      }
      if (first) return String(first).slice(0, 160);             // plain value as text
      return j.message ? String(j.message).slice(0, 160) : '';   // else the message, or empty
    } catch (e) { return ''; }                                   // any surprise = empty
  }

  // command - v1.2: one POST on an allowed command path; the answer must carry returnCode PREHEAT_OK
  // v1.3: what = name in texts; noCodeOk = a 200 / 202 answer without payload.returnCode and without errors is
  // accepted (the generic remote command answers with a plain status, pytoyoda StatusModel); Toyota's reason in texts.
  async function command(path, bodyObj, what, noCodeOk) {
    // path not in COMMAND_PATHS = refused here
    if (!COMMAND_PATHS.includes(path)) throw err('data', 'Toyota: command path not allowed ' + path);
    const body = bodyObj === null ? '' : JSON.stringify(bodyObj); // JSON body (v1.7.0: null = none)
    // v1.9.1: the same app headers as getData (appHeaders) + JSON body
    const headers = { ...appHeaders(), 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), vin: wantVin };
    if (bodyObj === null) delete headers['content-type'];        // v1.7.0: no body = no content type
    const res = await call({ method: 'POST', url: TOYOTA_EU.apiBase + path, headers, body });
    if (res.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)');  // 429 = 'rate'
    // 401 = token old: next read renews it; code 'unauth'
    if (res.status === 401) { tok.expMs = 0; throw err('unauth', 'Toyota: command refused (HTTP 401) - try again after the next read'); } // review: token old
    const name = what || 'pre-heat';                             // v1.3: command name in texts
    if (res.status !== 200 && res.status !== 202) {              // not accepted
      let why = '';                                              // v1.3: Toyota's own reason
      try { why = reasonOf(JSON.parse(res.text)); } catch (x) { why = ''; }  // reason from the body
      // code 'http' with Toyota's reason and the status
      const e = err('http', 'Toyota: ' + name + ' HTTP ' + res.status + (why ? ' - ' + why : '')); e.status = res.status; e.detail = 'HTTP ' + res.status + (why ? ' - ' + why : ''); throw e; // v1.9.1: + detail
    }
    const j = jsonOf(res, path);                                 // { payload: { returnCode, appRequestNo } }
    if (res.status === 202 && !(j && j.payload && j.payload.returnCode)) return { returnCode: 'accepted', requestNo: null }; // review: 202 without code
    if (noCodeOk && !(j && j.payload && j.payload.returnCode)) { // v1.3: plain status answer
      const why = reasonOf(j);                                   // errors in the body = refused
      // errors in the body = refused by the car
      if (why && Array.isArray(j.errors) && j.errors.length) { const e = err('refused', 'Toyota: the car refused ' + name + ' (' + why + ')'); e.detail = why; throw e; } // v1.9.1: detail = Toyota's reason
      return { returnCode: 'accepted', requestNo: null };        // no code + no errors = accepted
    }
    const rc = j && j.payload ? String(j.payload.returnCode || '') : ''; // command result
    // other returnCode = refused (code in the text)
    if (rc !== PREHEAT_OK) { const e = err('refused', 'Toyota: the car refused ' + name + ' (code ' + (rc || '?') + ')'); e.detail = 'code ' + (rc || '?'); throw e; } // v1.9.1: detail = Toyota's code
    return { returnCode: rc, requestNo: j.payload.appRequestNo || null };  // accepted: code + request number
  }

  // public API of the client; tokens() = a copy of the token set
  return { listCars, readElectric, readDoors, preheat, remote, charge, readCharge, freshData, readTrips, tokens: () => (tok ? { ...tok } : null) }; // v1.7.0 + freshData, readTrips
}

module.exports = { createToyota, chargeReservation, DATA_PATHS, COMMAND_PATHS, REMOTE_COMMANDS, CHARGE_COMMANDS };  // exports (+ helpers for desk tests)
