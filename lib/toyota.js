// Toyota (com.toyota) - lib/toyota.js - MyToyota Europe client (read + car commands) - v1.3.1 - 2026-11-30 15:55
// ------------------------------------------------------------------------
// Key Features:
// - Target: a Toyota connected to the MyToyota Europe cloud (the same account the MyToyota phone app uses).
// - READ ONLY. Data calls are GET only: /v2/vehicle/guid (cars on the account) and /v1/vehicle/electric/status
//   (battery %, range, charging status, car's own charge schedules, time of the car's last report).
//   Any other data path is refused in code (DATA_PATHS allow-list) - no wake / refresh / command call can be made,
//   so the car is never woken (12 V battery drain risk, pytoyoda issue 475).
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
//   the request headers. Throws Error with a short English text + `code`:
//   'login' (wrong e-mail / password - the caller must NOT retry until the login is changed: account lock-out),
//   'denied' (data call refused right after a fresh login - account / service problem: caller waits hours),
//   'auth' (token step failed), 'http' (data call failed), 'net' (no answer / time-out), 'data' (unexpected answer).
// - v1.2: ONE command path, pre-heat: POST /v2/remote/climate-control (start / stop) - the only call that wakes the car.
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
// ------------------------------------------------------------------------
// Arguments:
// - createToyota({ username, password, vin, tokens, request, now, totalMs }) -> { listCars(), readElectric(), readDoors(), tokens() }
//   - vin: the car to read (empty = the first car on the account)
//   - tokens: { accessToken, refreshToken, uuid, expMs } from an earlier run (or null)
//   - request: optional fake for desk tests, same shape as httpsRequest below; totalMs: desk tests only (default TOTAL_MS)
//   - listCars() -> [{ vin, name, model, ev }] (pairing list)
//   - readElectric() -> { vin, batteryPct, rangeKm, rangeAcKm, chargingStatus, remainingMin, carAt, schedules,
//     odometerKm, odometerAt, location { lat, lon, at } | null, climate { status, running, cabinC, targetC,
//     heaters[] , at } | null, doors { locked (true / false / null), open[] (English names), at } | null,
//     doorsSupported (true / false = car has no door status / null = unknown this time),
//     extraErrors[] (short texts of failed extra reads), locationKeys }
//   - readDoors() -> { doors { locked, open[], at } | null, climate (same shape as readElectric) | null } (fast check)
//   - preheat(cmd, { tempC, minutes }) -> { returnCode, requestNo } (v1.2; cmd 'start' / 'stop'; WAKES THE CAR)
//   - remote(command) -> { returnCode, requestNo } (v1.3; command = one of REMOTE_COMMANDS; WAKES THE CAR)
//   - charge(command, reservation) -> { returnCode, requestNo } (v1.3; CHARGE_COMMANDS; reservation for RESERVE_CHARGE:
//     { chargeType 'startOnly' | 'startEnd', day 'MONDAY'..'SUNDAY', start 'HH:MM', end 'HH:MM' }; WAKES THE CAR)
//   - readCharge() -> { chargingStatus, batteryPct, at } | null (v1.3; cached, no wake, never a password login)
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 02:00, job "Toyota app for the Homey App Store"): from the private courier app's
//   lib/toyota.js v1.0 (28 Nov 2026; history there v0.1-v0.5: password once per login, total time limit,
//   telemetry / location / climate GETs, location key names, VIN choice, time-out after the password = 'denied').
//   Changes: all error texts in English; + listCars() for pairing (same total time limit as readElectric).
//   Review (second agent, same day): a request error (time-out / reset) after the password went out = 'denied'
//   (was 'net': the same password could be re-sent every 15 min).
// - v1.1.0 (29 Nov 2026 15:00, job "Toyota app 1.1", Rene V1): + cached read /v1/vehicle/status -> doors
//   (locked yes / no, which doors / windows are open). Still read only: the path is a GET of the server cache.
// - v1.1.1 (29 Nov 2026 16:45, job "Toyota app 1.1", Rene L1 "15 min late is unacceptable"): + readDoors() for the
//   device's 1-minute lock check (own short time limit QUICK_MS); readElectric also returns doorsSupported.
// - v1.2.0 (29 Nov 2026 17:15, job "Toyota app 1.1/1.2", Rene: pre-heat was decided, forum user asked; couch test 29 Nov:
//   climate start/stop reached the cloud in seconds): + preheat() (COMMAND_PATHS allow-list, POST only), + GET
//   climate-settings, readDoors() + climate-status; climate parsing moved into climateOf() (same result as before).
//   Review (second agent, same day): HTTP 202 without returnCode = accepted; a 401 on a command marks the access
//   token old; readDoors({ doors: false }) reads only the pre-heat state (car without door status).
// - v1.3.0 (30 Nov 2026 13:30, job "Toyota car commands", Rene: "implement all possible write functions and test",
//   C1 charging included, "not only for Vahur" = hybrids too): + remote(), charge(), readCharge(); command() shows
//   Toyota's own reason (code + text) on a refusal; non-electric cars read without the electric status.
// - v1.3.1 (30 Nov 2026 15:55, live test on Vahur's bZ4X): charge() accepts a plain status answer without returnCode
//   (noCodeOk), like remote() - the real electric/command answer has no payload.returnCode, so 1.3.0 called an
//   accepted CHARGE_NOW "refused (code ?)".
// ------------------------------------------------------------------------
// User Config:
// TOYOTA_EU - target: MyToyota Europe cloud (constants from pytoyoda v6.0.0 const.py / controller.py)
const TOYOTA_EU = {
  authBase: 'https://b2c-login.toyota-europe.com',                                   // login host
  authenticate: '/json/realms/root/realms/tme/authenticate?authIndexType=service&authIndexValue=oneapp',
  authorize: '/oauth2/realms/root/realms/tme/authorize?client_id=oneapp&scope=openid+profile+write&response_type=code'
    + '&redirect_uri=com.toyota.oneapp:/oauth2Callback&code_challenge=plain&code_challenge_method=plain',
  token: '/oauth2/realms/root/realms/tme/access_token',                              // token endpoint
  clientId: 'oneapp',                                                                // app's OAuth client
  redirectUri: 'com.toyota.oneapp:/oauth2Callback',                                  // app's redirect URI
  basicAuth: 'basic b25lYXBwOm9uZWFwcA==',                                           // "oneapp:oneapp" (public)
  apiBase: 'https://ctpa-oneapi.tceu-ctp-prd.toyotaconnectedeurope.io',              // data host
  apiKey: 'tTZipv6liF74PwMfk9Ed68AQ0bISswwf3iHQdqcF',                                // public app key (in pytoyoda)
  appVersion: '2.14.0',                                                              // app version the API expects
};
// DATA_PATHS - target: Toyota data host - the ONLY data paths this client may call (GET, read only)
const DATA_PATHS = ['/v2/vehicle/guid', '/v1/vehicle/electric/status', // + 4 cached reads (never a wake path)
  '/v3/telemetry', '/v1/location', '/v1/vehicle/climate-status', '/v1/vehicle/status',
  '/v1/vehicle/climate-settings'];                               // v1.2: the car's saved pre-heat settings (cache)
// COMMAND_PATHS - target: Toyota data host - the ONLY command (POST) paths. EACH WAKES THE CAR (12 V).
const COMMAND_PATHS = ['/v2/remote/climate-control',            // v1.2 pre-heat start / stop
  '/v1/global/remote/command',                                  // v1.3 remote commands (REMOTE_COMMANDS)
  '/v1/global/remote/electric/command'];                        // v1.3 charging (CHARGE_COMMANDS)
// REMOTE_COMMANDS - target: /v1/global/remote/command - the only command values sent (pytoyoda CommandType, 30 Nov 2026)
const REMOTE_COMMANDS = ['door-lock', 'door-unlock', 'trunk-lock', 'trunk-unlock', 'hazard-on', 'hazard-off',
  'headlight-on', 'headlight-off', 'sound-horn', 'buzzer-warning', 'find-vehicle', 'ventilation-on', 'ac-settings-on',
  'engine-start', 'engine-stop', 'power-window-on', 'power-window-off', 'power-window-close'];
// CHARGE_COMMANDS - target: /v1/global/remote/electric/command - the only charging commands sent (pytoyoda ChargeCommandType)
const CHARGE_COMMANDS = ['CHARGE_NOW', 'RESERVE_CHARGE'];
// CHARGE_DAYS - target: RESERVE_CHARGE reservationCharge.day - accepted day names
const CHARGE_DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
// PREHEAT_OK - target: Toyota command answer - returnCode of an accepted command (pytoyoda climate.py)
const PREHEAT_OK = '000000';
// DOOR_NAMES - target: /v1/vehicle/status doors + windows -> English names in the "Open" text
const DOOR_NAMES = { driver: 'driver door', passenger: 'passenger door', rearLeft: 'rear left door',
  rearRight: 'rear right door', rearBack: 'tailgate', hood: 'bonnet' };
const WINDOW_NAMES = { driver: 'driver window', passenger: 'passenger window', rearLeft: 'rear left window',
  rearRight: 'rear right window' };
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
  return out;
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
  return new Promise((resolve, reject) => {
    if (opts.aborted && opts.aborted()) return reject(err('net', 'Toyota: time limit reached'));
    let done = false;                                            // settle once
    const u = new URL(opts.url);                                 // target URL
    const req = https.request({ method: opts.method, hostname: u.hostname, path: u.pathname + u.search,
      headers: opts.headers || {}, timeout: REQ_MS }, (res) => {
      const chunks = [];                                         // response body parts
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { if (!done) { done = true; resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }); } });
      res.on('error', (e) => { if (!done) { done = true; reject(err('net', 'Toyota: answer broken off (' + e.message + ')')); } });
    });
    if (opts.onReq) opts.onReq(req);                             // caller can cut it at the total time limit
    req.on('timeout', () => { req.destroy(); if (!done) { done = true; reject(err('net', 'Toyota: no answer within ' + (REQ_MS / 1000) + ' s (' + u.hostname + ')')); } });
    req.on('error', (e) => { if (!done) { done = true; reject(err('net', 'Toyota: connection failed (' + u.hostname + ': ' + e.code + ')')); } });
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

// jsonOf - parse a JSON answer or throw code 'data'
function jsonOf(res, what) {
  if (res.status === 202 && !String(res.text || '').trim()) return {}; // accepted, empty body (as pytoyoda)
  try { return JSON.parse(res.text); } catch (e) { throw err('data', 'Toyota: ' + what + ' answer is not JSON (HTTP ' + res.status + ')'); }
}

// uuidFromIdToken - the "uuid" claim of the id_token (JWT payload, signature not checked - same as pytoyoda)
function uuidFromIdToken(idToken) {
  const part = String(idToken || '').split('.')[1];              // JWT payload part (base64url)
  if (!part) throw err('auth', 'Toyota: id_token missing');
  let p;                                                         // decoded payload
  try { p = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); }
  catch (e) { throw err('auth', 'Toyota: id_token not readable'); }
  if (!p.uuid) throw err('auth', 'Toyota: id_token without uuid');
  return String(p.uuid);
}

// ------------------------------------------------------------------------
// climateOf - climate-status payload -> { status, running, cabinC, targetC, heaters[], at } or null (v1.2: own function,
// used by readElectric and readDoors; same result as the v1.1 code inside readOnce)
// ------------------------------------------------------------------------
function climateOf(cli) {
  if (!cli || !cli.status) return null;
  const cel = (uv) => (uv && typeof uv.value === 'number' ? (uv.unit === 'F' || uv.unit === 'FAHRENHEIT' ? (uv.value - 32) * 5 / 9 : uv.value) : null); // °F -> °C
  const heaters = [];                                          // heaters that are on (English names)
  {
      const on = (v) => v !== null && v !== undefined && !/^(off|false|0|none)$/i.test(String(v)); // value means "on"
      const h = cli.heatingOptions || {};                        // defroster / defogger / steering
      const st = cli.seatOptions || {};                          // seat heater levels
      if (on(h.steeringHeater)) heaters.push('steering');
      if (on(st.driverSeat)) heaters.push('driver seat');
      if (on(st.passengerSeat)) heaters.push('passenger seat');
      if (on(st.rearDriverSeat)) heaters.push('rear left seat');
      if (on(st.rearPassengerSeat)) heaters.push('rear right seat');
      if (on(h.frontDefroster)) heaters.push('defroster');
      if (on(h.rearDefogger)) heaters.push('rear window');
    }
  return { status: String(cli.status), running: /^(starting|running)$/i.test(String(cli.status)),
    cabinC: cel(cli.currentTemperature), targetC: cel(cli.targetTemperature), heaters, at: cli.updatedAt || null };
}

// ------------------------------------------------------------------------
// doorsOf - v1.1: /v1/vehicle/status payload -> { locked, open[], at } or null when it holds no door / window state.
// locked = true when every door that reports a lock is "locked", false when one is not, null when none reports.
// ------------------------------------------------------------------------
function doorsOf(vs) {
  if (!vs || typeof vs !== 'object') return null;
  const d = vs.doors && typeof vs.doors === 'object' ? vs.doors : {}; // doors by position (+ hood)
  const w = vs.windows && typeof vs.windows === 'object' ? vs.windows : {}; // windows by position
  const st = (c) => (c && c.status !== undefined && c.status !== null ? String(c.status).toLowerCase() : null); // backend word
  let locks = 0;                                                 // doors that report a lock state
  let unlocked = 0;                                              // of those: not "locked"
  let seen = 0;                                                  // door / window states found at all
  const open = [];                                               // English names of open doors / windows
  Object.keys(DOOR_NAMES).forEach((k) => {
    const door = d[k] || {};                                     // { lockStatus, openStatus }
    const l = st(door.lockStatus);                               // "locked" / "unlocked"
    const o = st(door.openStatus);                               // "open" / "close"
    if (l !== null) { locks += 1; seen += 1; if (l !== 'locked') unlocked += 1; }
    if (o !== null) { seen += 1; if (o === 'open') open.push(DOOR_NAMES[k]); }
  });
  Object.keys(WINDOW_NAMES).forEach((k) => {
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
    return send({ ...o, onReq: (r) => open.push(r), aborted: () => cutOff });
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
    if (!d || !d.access_token || !d.refresh_token || !d.id_token || !d.expires_in) throw err('auth', 'Toyota: token answer incomplete');
    tok = { accessToken: d.access_token, refreshToken: d.refresh_token, uuid: uuidFromIdToken(d.id_token),
      expMs: clock() + Number(d.expires_in) * 1000 };            // expiry = now + expires_in seconds
  }

  // tokenPost - POST to the token endpoint (form body)
  async function tokenPost(fields) {
    const body = new URLSearchParams(fields).toString();         // form-encoded body
    const res = await call({ method: 'POST', url: TOYOTA_EU.authBase + TOYOTA_EU.token, body,
      headers: { authorization: TOYOTA_EU.basicAuth, 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } });
    if (res.status !== 200) throw err('auth', 'Toyota: token step HTTP ' + res.status);
    return jsonOf(res, 'token');
  }

  // fullLogin - authenticate (callbacks) -> authorize (302 code) -> tokens
  async function fullLogin() {
    if (!username || !password) throw err('login', 'Toyota: e-mail or password missing');
    let data = {};                                               // ForgeRock round trip object
    let tokenId = null;                                          // session token after a good password
    let pwSent = false;                                          // the password goes out at most once
    for (let i = 0; i < AUTH_ROUNDS && !tokenId; i++) {
      for (const cb of (data.callbacks || [])) {
        const out = cb.output && cb.output[0] ? cb.output[0].value : null; // callback prompt
        if (cb.type === 'NameCallback' && out === 'User Name') cb.input[0].value = username;
        else if (cb.type === 'PasswordCallback') {
          if (pwSent) throw err('login', 'Toyota: password refused (asked again)'); // asked again = refused
          cb.input[0].value = password;
          pwSent = true;
          pwOut = true;                                          // a cut from here on = 'denied' (long wait), never a quick re-send
        } else if (cb.type === 'TextOutputCallback' && out === 'User Not Found') throw err('login', 'Toyota: no such MyToyota user (check the e-mail)');
      }
      const body = JSON.stringify(data);                          // callbacks answered so far
      const headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }; // as pytoyoda
      if (Object.keys(jar).length) headers.cookie = cookieHeader();
      let res;                                                   // authenticate answer
      try {
        res = await call({ method: 'POST', url: TOYOTA_EU.authBase + TOYOTA_EU.authenticate, body, headers });
      } catch (e) {
        // review 29 Nov: no / broken answer AFTER the password went out = 'denied' (long pause), never a quick re-send
        if (pwSent && e.code === 'net') throw err('denied', 'Toyota: no answer to the password (long pause so the account is not locked)');
        throw e;
      }
      keepCookies(res);
      if (res.status === 401) throw err('login', 'Toyota: wrong e-mail or password');
      if (res.status !== 200) throw err(pwSent ? 'login' : 'auth', 'Toyota: login HTTP ' + res.status); // after the password: treat as refused
      data = jsonOf(res, 'login');
      if (data.tokenId) tokenId = data.tokenId;
      else if (pwSent) throw err('login', 'Toyota: password refused (no session token)'); // no 2nd round after the password
    }
    pwOut = false;                                               // the password step has answered
    if (!tokenId) throw err(pwSent ? 'login' : 'auth', 'Toyota: login gave no session token'); // after the password = refused
    const res = await call({ method: 'GET', url: TOYOTA_EU.authBase + TOYOTA_EU.authorize, headers: { cookie: cookieHeader({ iPlanetDirectoryPro: tokenId }) } });
    if (res.status !== 302 || !res.headers || !res.headers.location) throw err('auth', 'Toyota: authorize HTTP ' + res.status);
    let code = null;                                             // authorization code from the redirect
    try { code = new URL(res.headers.location).searchParams.get('code'); } catch (e) { code = null; }
    if (!code) throw err('auth', 'Toyota: no authorization code');
    takeTokens(await tokenPost({ client_id: TOYOTA_EU.clientId, code, redirect_uri: TOYOTA_EU.redirectUri,
      grant_type: 'authorization_code', code_verifier: 'plain' }));
    fresh = true;                                                // a data 401 now means "denied", not "token old"
  }

  // ensureToken - valid access token: keep, else refresh, else full login
  async function ensureToken() {
    if (tok && tok.expMs - EXP_MARGIN_MS > clock()) return;
    if (tok && tok.refreshToken) {
      try {
        takeTokens(await tokenPost({ client_id: TOYOTA_EU.clientId, redirect_uri: TOYOTA_EU.redirectUri,
          grant_type: 'refresh_token', code_verifier: 'plain', refresh_token: tok.refreshToken }));
        fresh = true;                                            // a 401 on a just-refreshed token = denied too
        return;
      } catch (e) {
        if (e.code === 'net') throw e;                           // no network: do not try a full login now
        tok = null;                                              // refresh refused: full login once
      }
    }
    await fullLogin();
  }

  // getData - one GET on an allowed data path; optional = never log in / refresh, a 401 leaves the token alone
  async function getData(path, carVin, optional) {
    if (!DATA_PATHS.includes(String(path).split('?')[0])) throw err('data', 'Toyota: path not allowed ' + path + ' (read only)'); // compared without a query
    if (optional) {
      if (!tok || !tok.accessToken || tok.expMs - EXP_MARGIN_MS <= clock()) throw err('skip', 'Toyota: ' + path + ' skipped (token)');
    } else {
      await ensureToken();
    }
    const headers = { 'x-api-key': TOYOTA_EU.apiKey, API_KEY: TOYOTA_EU.apiKey, 'x-guid': tok.uuid, guid: tok.uuid,
      'x-client-ref': crypto.createHmac('sha256', TOYOTA_EU.appVersion).update(tok.uuid).digest('hex'),
      'x-correlationid': crypto.randomUUID(), 'x-appversion': TOYOTA_EU.appVersion, 'x-channel': 'ONEAPP',
      'x-brand': 'T', 'x-region': 'EU', 'x-user-region': 'EU', authorization: 'Bearer ' + tok.accessToken,
      'user-agent': 'okhttp/4.10.0', accept: 'application/json' };  // same headers as the MyToyota app (pytoyoda)
    if (carVin) headers.vin = carVin;
    const res = await call({ method: 'GET', url: TOYOTA_EU.apiBase + path, headers });
    if (res.status === 401 && optional) throw err('unauth', 'Toyota: ' + path + ' HTTP 401'); // token untouched
    if (res.status === 401) {
      if (fresh) throw err('denied', 'Toyota: data refused right after login (account or connected services?) HTTP 401');
      tok.expMs = 0;                                             // access token old - next read refreshes (no password)
    }
    if (res.status !== 200 && res.status !== 202) { const e = err('http', 'Toyota: ' + String(path).split('?')[0] + ' HTTP ' + res.status); e.status = res.status; throw e; }
    return jsonOf(res, path);
  }

  // withLimit - total time limit around fn: cuts every open request at TOTAL_MS (v1.1.1: or at limitMs)
  async function withLimit(fn, limitMs) {
    cutOff = false; open = []; pwOut = false;
    const ms = totalMs || limitMs || TOTAL_MS;                   // total limit in ms
    let timer = null;                                            // total limit timer
    const limit = new Promise((resolve, reject) => {
      timer = setTimeout(() => { cutOff = true; open.forEach((r) => { try { r.destroy(); } catch (e) { /* already closed */ } });
        reject(pwOut ? err('denied', 'Toyota: no answer to the password within ' + Math.round(ms / 1000) + ' s (long pause so the account is not locked)')
          : err('net', 'Toyota: read took over ' + Math.round(ms / 1000) + ' s')); }, ms);
    });
    try { return await Promise.race([fn(), limit]); } finally { clearTimeout(timer); open = []; }
  }

  // carsOnAccount - the guid list (cars on the account)
  async function carsOnAccount() {
    const g = await getData('/v2/vehicle/guid');                 // cars on the account
    return Array.isArray(g && g.payload) ? g.payload.filter((c) => c && c.vin) : []; // list of { vin, ... }
  }

  // listCars - pairing list: VIN + a readable name per car
  function listCars() {
    return withLimit(async () => (await carsOnAccount()).map((c) => ({
      vin: String(c.vin),
      name: String(c.nickName || c.modelName || c.carlineName || ('Toyota ' + String(c.vin).slice(-6))), // nickname first
      model: String(c.modelName || c.carlineName || c.modelDescription || ''),
      ev: c.evVehicle === true,                                  // false / missing = maybe no electric status
    })));
  }

  // readElectric - total time limit around readOnce
  function readElectric() {
    return withLimit(readOnce);
  }

  // readOnce - chosen car (VIN, else the first car) + electric status + 3 optional cached reads
  async function readOnce() {
    const readStart = clock();                                   // optional reads only within EXTRA_MS of this
    const cars = await carsOnAccount();                          // cars on the account
    const car = wantVin                                          // the chosen VIN, else the first car
      ? cars.find((c) => String(c.vin || '').toUpperCase() === wantVin)
      : cars[0];
    if (!car) throw err('data', wantVin ? 'Toyota: no car with VIN ' + wantVin + ' on this account' : 'Toyota: no car on this account');
    const notEv = car.evVehicle === false;                       // v1.3: car list says not electric (e.g. hybrid)
    const e = notEv ? null : await getData('/v1/vehicle/electric/status', car.vin); // v1.3: skipped for a non-electric car
    const p = notEv ? {} : e && e.payload;                       // electric status ({} = none for a non-electric car)
    if (!notEv && (!p || typeof p.batteryLevel !== 'number')) throw err('data', 'Toyota: battery % missing in the answer');
    const km = (uv) => (uv && typeof uv.value === 'number' ? (/^mi(le|les)?$/i.test(String(uv.unit || '')) ? uv.value * 1.609344 : uv.value) : null); // miles -> km
    const extraErrors = [];                                      // failed optional reads (short texts)
    let stopExtra = false;                                       // first refusal / skip ends the optional reads
    // extra - one optional GET; the total time limit (cutOff) still ends the whole read
    const extra = async (path) => {
      const left = EXTRA_MS - (clock() - readStart);             // ms left for optional reads
      if (stopExtra || left <= 0) { extraErrors.push(path + ': skip'); return null; }
      let t = null;                                              // own deadline of this optional read
      const late = new Promise((resolve) => { t = setTimeout(() => resolve('late'), Math.min(left, REQ_MS)); });
      try {
        const r = await Promise.race([getData(path, car.vin, true), late]);
        if (r === 'late') { stopExtra = true; extraErrors.push(path + ': late'); return null; }
        return r && r.payload ? r.payload : null;
      } catch (x) {
        if (cutOff) throw x;
        if (['unauth', 'skip', 'net'].includes(x.code)) stopExtra = true; // 401 / no valid token / no network: skip the rest (404 / 500 do not)
        extraErrors.push(path + ': ' + (x.code || '?'));
        return null;
      } finally { clearTimeout(t); }
    };
    const tel = await extra('/v3/telemetry');                    // odometer
    const loc = await extra('/v1/location');                     // last parked position
    const cli = await extra('/v1/vehicle/climate-status');       // pre-heat state
    const xc = car.extendedCapabilities || {};                   // car's feature list from the car list
    const vst = xc.vehicleStatus === false ? null : await extra('/v1/vehicle/status'); // v1.1: doors / windows (skip when the car says it has none)
    const doors = doorsOf(vst);                                  // { locked, open[], at } | null
    const doorsSupported = xc.vehicleStatus === false ? false    // v1.1.1: car says it has no vehicle status
      : (doors ? true : (vst ? false : null));                   // answer without doors = none; failed read = unknown
    const vl = loc && loc.vehicleLocation;                       // { latitude, longitude, locationAcquisitionDatetime }
    return {
      odometerKm: tel ? km(tel.odometer) : null,                 // km
      odometerAt: tel && tel.timestamp ? tel.timestamp : null,   // when the car reported it
      locationKeys: loc && !(vl && typeof vl.latitude === 'number') ? Object.keys(loc).concat(vl && typeof vl === 'object'
        ? Object.keys(vl).map((k) => 'vehicleLocation.' + k) : []) : null, // names only (no values) of an unusable answer
      location: vl && typeof vl.latitude === 'number' && typeof vl.longitude === 'number'
        ? { lat: vl.latitude, lon: vl.longitude, at: vl.locationAcquisitionDatetime || loc.lastTimestamp || null } : null,
      climate: climateOf(cli),                                   // pre-heat (v1.2: climateOf)
      doors,                                                     // v1.1: locked / open doors + windows
      doorsSupported,                                            // v1.1.1: false = no fast lock check for this car
      extraErrors,
      vin: car.vin,
      batteryPct: typeof p.batteryLevel === 'number' ? p.batteryLevel : null, // % (v1.3: null for a non-electric car)
      electric: !notEv,                                          // v1.3: false = no battery / range / charging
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
      if (!wantVin) throw err('skip', 'Toyota: lock check needs the VIN');
      if (!tok || !tok.accessToken || !tok.refreshToken) throw err('skip', 'Toyota: lock check skipped (no token yet)');
      if (tok.expMs - EXP_MARGIN_MS <= clock()) {                // access token old: renew without the password
        takeTokens(await tokenPost({ client_id: TOYOTA_EU.clientId, redirect_uri: TOYOTA_EU.redirectUri,
          grant_type: 'refresh_token', code_verifier: 'plain', refresh_token: tok.refreshToken }));
      }
      let r = null;                                              // status answer
      if (wantDoors) {
        try {
          r = await getData('/v1/vehicle/status', wantVin, true); // optional = a 401 never leads to a login
        } catch (e) {
          if (e.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)'); // caller slows down
          throw e;
        }
      }
      let climate = null;                                        // v1.2: pre-heat state (cache), failure = null
      try { const c = await getData('/v1/vehicle/climate-status', wantVin, true); climate = climateOf(c && c.payload); }
      catch (e) { if (e.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)'); if (cutOff) throw e; }
      return { doors: doorsOf(r && r.payload), climate };
    }, QUICK_MS);
  }

  // ------------------------------------------------------------------------
  // preheat - v1.2: pre-heat start / stop = POST /v2/remote/climate-control. THE ONLY CALL THAT WAKES THE CAR.
  // start: the car's saved settings (climate-settings) + tempC / minutes when given. No password login ('skip').
  // ------------------------------------------------------------------------
  function preheat(cmd, opts) {
    return withLimit(async () => {
      if (cmd !== 'start' && cmd !== 'stop') throw err('data', 'Toyota: unknown pre-heat command ' + cmd);
      if (!wantVin) throw err('skip', 'Toyota: pre-heat needs the VIN');
      if (!tok || !tok.accessToken || !tok.refreshToken) throw err('skip', 'Toyota: no login yet - wait for the next read');
      if (tok.expMs - EXP_MARGIN_MS <= clock()) {                // renew without the password
        takeTokens(await tokenPost({ client_id: TOYOTA_EU.clientId, redirect_uri: TOYOTA_EU.redirectUri,
          grant_type: 'refresh_token', code_verifier: 'plain', refresh_token: tok.refreshToken }));
      }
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
        else if (typeof saved.duration === 'number') body.duration = saved.duration;
        if (tv !== null) body.temperature = { value: tv, unit };
        else if (saved.temperature) body.temperature = saved.temperature;
        if (saved.heatingOptions) body.heatingOptions = saved.heatingOptions; // keep the car's own heater choices
        if (saved.seatOptions) body.seatOptions = saved.seatOptions;
        body.saveSettings = false;                               // never change the car's saved settings
      }
      return command('/v2/remote/climate-control', body);
    }, QUICK_MS);
  }

  // ------------------------------------------------------------------------
  // renew - v1.3: a usable access token for a command / cached check, renewed with the refresh token only.
  // No token or no refresh token = 'skip' (the next normal read logs in); NEVER a password login here.
  // ------------------------------------------------------------------------
  async function renew(what) {
    if (!wantVin) throw err('skip', 'Toyota: ' + what + ' needs the VIN');
    if (!tok || !tok.accessToken || !tok.refreshToken) throw err('skip', 'Toyota: no login yet - wait for the next read');
    if (tok.expMs - EXP_MARGIN_MS <= clock()) {                  // renew without the password
      takeTokens(await tokenPost({ client_id: TOYOTA_EU.clientId, redirect_uri: TOYOTA_EU.redirectUri,
        grant_type: 'refresh_token', code_verifier: 'plain', refresh_token: tok.refreshToken }));
    }
  }

  // ------------------------------------------------------------------------
  // remote - v1.3: ONE remote command (POST /v1/global/remote/command). WAKES THE CAR. Only REMOTE_COMMANDS.
  // ------------------------------------------------------------------------
  function remote(cmd) {
    return withLimit(async () => {
      if (!REMOTE_COMMANDS.includes(cmd)) throw err('data', 'Toyota: unknown command ' + cmd);
      await renew('a command');
      return command('/v1/global/remote/command', { command: cmd, beepCount: 0 }, cmd, true); // beepCount 0 = pytoyoda default
    }, QUICK_MS);
  }

  // ------------------------------------------------------------------------
  // charge - v1.3: ONE charging command (POST /v1/global/remote/electric/command). WAKES THE CAR. Only CHARGE_COMMANDS.
  // RESERVE_CHARGE needs { chargeType, day, start 'HH:MM', end 'HH:MM' (startEnd only) }.
  // ------------------------------------------------------------------------
  function charge(cmd, reservation) {
    return withLimit(async () => {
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
    return withLimit(async () => {
      await renew('a charging check');
      let e;                                                     // electric status answer
      try { e = await getData('/v1/vehicle/electric/status', wantVin, true); }
      catch (x) { if (x.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)'); throw x; }
      const p = e && e.payload;                                  // electric status
      if (!p) return null;
      return { chargingStatus: p.chargingStatus || null, batteryPct: typeof p.batteryLevel === 'number' ? p.batteryLevel : null,
        at: p.lastUpdateTimestamp || null };
    }, QUICK_MS);
  }

  // ------------------------------------------------------------------------
  // reasonOf - v1.3: Toyota's own reason from an answer body (code + text), '' when there is none. Never throws.
  // Shapes seen in pytoyoda: { status: { messages: [{ responseCode, description }] } }, { errors: [...] }, { message }.
  // ------------------------------------------------------------------------
  function reasonOf(j) {
    try {
      if (!j || typeof j !== 'object') return '';
      const msgs = j.status && typeof j.status === 'object' && Array.isArray(j.status.messages) ? j.status.messages : []; // status messages
      const errs = Array.isArray(j.errors) ? j.errors : [];      // error list
      const first = msgs[0] || errs[0] || null;                  // first message / error
      if (first && typeof first === 'object') {
        const code = first.responseCode || first.code || '';     // e.g. CTP-REMOTE-40006
        const text = first.description || first.detailedDescription || first.message || ''; // Toyota's text
        return String([code, text].filter(Boolean).join(' ')).slice(0, 160);
      }
      if (first) return String(first).slice(0, 160);
      return j.message ? String(j.message).slice(0, 160) : '';
    } catch (e) { return ''; }
  }

  // command - v1.2: one POST on an allowed command path; the answer must carry returnCode PREHEAT_OK
  // v1.3: what = name in texts; noCodeOk = a 200 / 202 answer without payload.returnCode and without errors is
  // accepted (the generic remote command answers with a plain status, pytoyoda StatusModel); Toyota's reason in texts.
  async function command(path, bodyObj, what, noCodeOk) {
    if (!COMMAND_PATHS.includes(path)) throw err('data', 'Toyota: command path not allowed ' + path);
    const body = JSON.stringify(bodyObj);                        // JSON body
    const headers = { 'x-api-key': TOYOTA_EU.apiKey, API_KEY: TOYOTA_EU.apiKey, 'x-guid': tok.uuid, guid: tok.uuid,
      'x-client-ref': crypto.createHmac('sha256', TOYOTA_EU.appVersion).update(tok.uuid).digest('hex'),
      'x-correlationid': crypto.randomUUID(), 'x-appversion': TOYOTA_EU.appVersion, 'x-channel': 'ONEAPP',
      'x-brand': 'T', 'x-region': 'EU', 'x-user-region': 'EU', authorization: 'Bearer ' + tok.accessToken,
      'user-agent': 'okhttp/4.10.0', accept: 'application/json', 'content-type': 'application/json',
      'content-length': Buffer.byteLength(body), vin: wantVin }; // same headers as the data GETs + JSON body
    const res = await call({ method: 'POST', url: TOYOTA_EU.apiBase + path, headers, body });
    if (res.status === 429) throw err('rate', 'Toyota: too many requests (HTTP 429)');
    if (res.status === 401) { tok.expMs = 0; throw err('unauth', 'Toyota: command refused (HTTP 401) - try again after the next read'); } // review: token old
    const name = what || 'pre-heat';                             // v1.3: command name in texts
    if (res.status !== 200 && res.status !== 202) {
      let why = '';                                              // v1.3: Toyota's own reason
      try { why = reasonOf(JSON.parse(res.text)); } catch (x) { why = ''; }
      const e = err('http', 'Toyota: ' + name + ' HTTP ' + res.status + (why ? ' - ' + why : '')); e.status = res.status; throw e;
    }
    const j = jsonOf(res, path);                                 // { payload: { returnCode, appRequestNo } }
    if (res.status === 202 && !(j && j.payload && j.payload.returnCode)) return { returnCode: 'accepted', requestNo: null }; // review: 202 without code
    if (noCodeOk && !(j && j.payload && j.payload.returnCode)) { // v1.3: plain status answer
      const why = reasonOf(j);                                   // errors in the body = refused
      if (why && Array.isArray(j.errors) && j.errors.length) throw err('refused', 'Toyota: the car refused ' + name + ' (' + why + ')');
      return { returnCode: 'accepted', requestNo: null };
    }
    const rc = j && j.payload ? String(j.payload.returnCode || '') : ''; // command result
    if (rc !== PREHEAT_OK) throw err('refused', 'Toyota: the car refused ' + name + ' (code ' + (rc || '?') + ')');
    return { returnCode: rc, requestNo: j.payload.appRequestNo || null };
  }

  return { listCars, readElectric, readDoors, preheat, remote, charge, readCharge, tokens: () => (tok ? { ...tok } : null) };
}

module.exports = { createToyota, chargeReservation, DATA_PATHS, COMMAND_PATHS, REMOTE_COMMANDS, CHARGE_COMMANDS };
