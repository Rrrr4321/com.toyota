// Toyota (com.toyota) - test/desk-test.js - desk test with a fake Homey + fake Toyota cloud - v1.9.2 - 2026-12-19 10:00
// ------------------------------------------------------------------------
// Key Features:
// - Target: drivers/car (driver.js + device.js) + lib/toyota.js on the desk (no network, no Homey).
//   Checks pairing, capabilities, trigger tokens vs app.json, tokens reused, km today, home distance, charging
//   detection, login block, 12 h wait, back-off, read interval, VIN per device, read-only paths, locale keys.
// ------------------------------------------------------------------------
// Arguments: none (node test/desk-test.js or npm test; exit code 1 when a check fails). Needs app.json
// (built by "homey app validate" / "homey app build").
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 03:00, job "Toyota app for the Homey App Store"): first version; fake cloud from the
//   an earlier private script's desk test v1.0 (28 Nov 2026).
// - v1.1.0 (29 Nov 2026 15:00, job "Toyota app 1.1"): fake /v1/vehicle/status + section 13 (locked / open,
//   car without vehicle status = no call, answer without doors = lock unknown).
// - v1.1.1 (29 Nov 2026 16:45, owner L1): section 14 fast lock check (due / not due, token renewal without password,
//   no token = no call, 429 slows + warns, car without doors, login block, setting 5 min).
// - v1.2.0 (29 Nov 2026 17:15, job "Toyota app 1.2"): fake climate-settings + POST climate-control; 14b = 2 GETs
//   (doors + pre-heat); section 15 pre-heat command + guards; every POST to the data host is a COMMAND_PATH.
//   Review fixes: refresh token rotates (R1, R2 ...), section 16 (time-out after POST counted, 202 accepted, busy wait,
//   stop guards, failed renewal = no login, "Last read" kept, stale read, car without doors, pairing tokens).
// - v1.3.0 (30 Nov 2026 13:30, job "Toyota car commands"): fake remote + charging command paths (car flips its lock /
//   charging state with a new report time); section 17 commands, gates, limits, confirmation, auto-off, hybrid car.
// - v1.4.0 (30 Nov 2026 21:00 + 1 Dec 2026 10:45, owner): section 19 EV state, low-battery alarm, language
//   (FAKE.lang); section 20 command record (Flow path, auto-off path, time-out, refused by Toyota / the app, no answer,
//   pre-heat, last 50 kept, no login data, app API GET /commands, no tile buttons exist).
// - v1.4.1 (1 Dec 2026 10:30): section 21 device-page buttons (each -> its command, record source button, gate off =
//   refusal thrown, tile has no quick action, a long confirmation does not hold the press).
// - v1.4.2 (1 Dec 2026 16:40): auto-off tests use the headlights (hazard lights have no off any more); section 22
//   hazard-off refused without sending, no hazard auto-off, old hazard-off button removed, early confirmation reads.
// - v1.4.5 (3 Dec 2026 18:30, owner): fake telemetry fuel level / distance to empty and status warning count
//   (cloud.fuel / fuelKm / warn), fake addCapability (fuel capabilities absent until added), fake trigger run
//   listeners; section 23 fuel + warning lights (hybrid gets them, electric car unchanged, drop trigger, last known kept).
// - v1.5.0 (14 Dec 2026 13:00, owner: tokens, not the password): section 1 = no password in the pairing settings, every
//   car its own pairing tokens; section 5 makes the refresh fail on the network (empty tokens now mean "log in again");
//   fake setSettings, fake refresh server error (cloud.refresh500), fake JWT refresh token (cloud.rtJwt); section 24
//   older device moves over, refresh refused = relogin (no password, no call), server error keeps the tokens, Repair
//   (wrong login, wrong car, good login + the other car of the account, Repair during a read), no secrets kept.
//   Review same day: 24l-24n (no second password at pairing, stop after a failed extra login, no password once moved).
// - v1.6.0 (14 Dec 2026 15:00, owner "do all" after the forum study): fake condition / action cards keep their run
//   listeners; 23m = 22 tags (data_age_min, latitude, longitude); section 25 data age condition + tag, position off /
//   on, read interval actions, diagnostics without login data, widget values, manifest (widget, settings page, route).
// - v1.7.0-v1.8.0 (14 Dec 2026): sections 26-28 (two accounts; fresh data, charging speed, trips; car's own picture).
// - v1.8.1 (16 Dec 2026, pull request #1 by late4marshmellow): 11 Urban Cruiser NG checks (electric status read for a
//   car marked not electric, failure keeps last values, other models unchanged).
// - v1.9.0 (16 Dec 2026, owner decision A): section 30 timeline notices (once per state, clear, day cap, daily limit
//   once per day, login refusal and Flow command refusal notify, a button press does not); fake homey.notifications.
//   Same day: 30l-30n triggers "Reading keeps failing" (once) / "Reading works again".
// - v1.9.1 (16 Dec 2026 21:30, independent code review): no private names in comments (neutral words: owner, tester, test Homey); test e-mails user1@ / user2@example.com; section 31
//   (one header set, codes -> words in en / et, error texts, stop flag, locale coverage); this list sorted.
// - v1.9.2 (19 Dec 2026 10:00, PR, hybrid owner - full hybrids): fake car list fuelType for VIN2 (cloud.fuelType2), fake
//   getEnergy / setEnergy, fake addCapability brings back a removed capability; section 32 battery / charging
//   capabilities and Homey Energy follow the drive battery, fuelType B / I in lib, charging Flow cards filtered.
//   Review: 32o / 32p full hybrid (fuelType B) at the first read, other cars only after 3 reads in a row, 32j a refused read = unknown, 32k-32n plug-in hybrid with a failed read,
//   one odd answer, a failed add / energy change tried again.
// ------------------------------------------------------------------------
// User Config:
const HOME = { lat: 52.0, lon: 5.0 };     // fake Homey location (target: fake geolocation)
// ------------------------------------------------------------------------

const Module = require('module');            // to hand the code a fake 'homey' module
const assert = require('assert');            // checks
const fs = require('fs');                    // read app.json / locales
const path = require('path');                // file paths

let failed = 0;                              // failed checks
let passed = 0;                              // passed checks
// check - one named check; counts instead of stopping
function check(name, fn) {
  try { fn(); passed += 1; } catch (e) { failed += 1; console.log('FAIL', name, '-', e.message); }
}
// tick - let pending promises run
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 5));

// fake Homey SDK module (base classes only)
class FakeBase { log() {} error() {} }
const origLoad = Module._load;               // real loader
Module._load = function (req, ...rest) { return req === 'homey' ? { App: FakeBase, Driver: FakeBase, Device: FakeBase } : origLoad.call(this, req, ...rest); };
const Driver = require('../drivers/car/driver.js');  // driver under test
const Device = require('../drivers/car/device.js');  // device under test
const { DATA_PATHS, COMMAND_PATHS, REMOTE_COMMANDS, createToyota } = require('../lib/toyota');
const EN = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'en.json'), 'utf8')); // English texts

// ---- fake Toyota cloud -------------------------------------------------
const cloud = { pass: 'pw1', odo: 1000, lat: HOME.lat, lon: HOME.lon, dataStatus: 200, net: false, charging: 'charging', climate: 'stopped', calls: [], pwSends: 0,
  status: { doors: { driver: { lockStatus: { status: 'locked' }, openStatus: { status: 'close' } }, passenger: { lockStatus: { status: 'locked' } }, hood: { openStatus: { status: 'close' } } },
    windows: { driver: { status: 'close' } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' }, noStatusCar: false, statusHttp: 200, // v1.1 fake vehicle status (+ v1.1.1 HTTP code)
  phCode: '000000', phBodies: [], rt: 0, usedRefresh: [], refreshFail: false, phMode: 'ok', phSettings: { duration: 10, temperature: { value: 22, unit: 'C' }, seatOptions: { driverSeat: 'high' }, heatingOptions: { frontDefroster: 'on' } },
  rcBodies: [], rcMode: 'ok', rcFlip: true, elAt: '2026-11-28T20:00:00Z', hybrid2: false, fuelType2: undefined, flag2: false, elFail2: false, // v1.2 + v1.3 commands; v1.9.2 fuelType / econnect flag / refused electric read of VIN2
  fuel: null, fuelKm: null, warn: null, refresh500: false, rtJwt: false }; // v1.4.5 ... ; v1.5.0: refresh server error, JWT refresh token: VIN2 fuel % / any car's distanceToEmpty km / VIN2 warning count (null = not sent)
// jwt - an id_token with a uuid claim
function jwt() { return 'x.' + Buffer.from(JSON.stringify({ uuid: 'U1' })).toString('base64') + '.y'; }
// request - same shape as lib httpsRequest
async function request(o) {
  const u = new URL(o.url);                  // request URL
  cloud.calls.push(o.method + ' ' + u.pathname);
  if (cloud.net) { const e = new Error('Toyota: connection failed'); e.code = 'net'; throw e; }
  if (u.pathname.endsWith('/authenticate')) {
    const d = JSON.parse(o.body || '{}');    // callbacks answered so far
    if (!d.callbacks) return { status: 200, headers: {}, text: JSON.stringify({ callbacks: [
      { type: 'NameCallback', output: [{ value: 'User Name' }], input: [{ value: '' }] },
      { type: 'PasswordCallback', output: [{ value: 'Password' }], input: [{ value: '' }] }] }) };
    cloud.pwSends += 1;
    const pw = d.callbacks.find((c) => c.type === 'PasswordCallback').input[0].value; // password sent
    if (pw !== cloud.pass) return { status: 401, headers: {}, text: '{}' };
    return { status: 200, headers: { 'set-cookie': ['s=1; Path=/'] }, text: JSON.stringify({ tokenId: 'TID' }) };
  }
  if (u.pathname.endsWith('/authorize')) return { status: 302, headers: { location: 'com.toyota.oneapp:/oauth2Callback?code=C1' }, text: '' };
  if (u.pathname.endsWith('/access_token')) { // review: refresh token rotates; a refresh with a used token is refused
    const f = new URLSearchParams(o.body || '');               // form fields
    if (f.get('grant_type') === 'refresh_token' && (cloud.refreshFail || cloud.usedRefresh.includes(f.get('refresh_token')))) return { status: 400, headers: {}, text: '{}' };
    if (f.get('grant_type') === 'refresh_token' && cloud.refresh500) return { status: 500, headers: {}, text: '{}' }; // v1.5.0 server error
    if (f.get('grant_type') === 'refresh_token') cloud.usedRefresh.push(f.get('refresh_token'));
    cloud.rt += 1;
    // v1.5.0: rtJwt = a refresh token that is a JWT with exp (still unique per issue)
    const rtok = cloud.rtJwt ? 'h.' + Buffer.from(JSON.stringify({ exp: 2000000000, n: cloud.rt })).toString('base64') + '.s' : 'R' + cloud.rt;
    return { status: 200, headers: {}, text: JSON.stringify({ access_token: 'A', refresh_token: rtok, id_token: jwt(), expires_in: 3600 }) }; }
  if (o.method === 'POST' && u.pathname === '/v2/remote/electric/realtime-status') { cloud.realtime = (cloud.realtime || 0) + 1; cloud.rtBody = o.body; // v1.7.0 fresh data
    return { status: 200, headers: {}, text: JSON.stringify({ status: { messages: [{ responseCode: 'CTP-GENERIC-20001' }] } }) }; }
  if (o.method === 'POST' && u.pathname === '/v2/remote/climate-control') { cloud.phBodies.push(JSON.parse(o.body)); // v1.2 command
    if (cloud.phMode === 'net') { const e = new Error('Toyota: no answer'); e.code = 'net'; throw e; }
    if (cloud.phMode === '202') return { status: 202, headers: {}, text: '' };
    return { status: 200, headers: {}, text: JSON.stringify({ payload: { returnCode: cloud.phCode, appRequestNo: 'R1' } }) }; }
  if (o.method === 'POST' && (u.pathname === '/v1/global/remote/command' || u.pathname === '/v1/global/remote/electric/command')) { // v1.3
    const b = JSON.parse(o.body); cloud.rcBodies.push(b);
    if (cloud.rcMode === '429') return { status: 429, headers: {}, text: '{}' };
    if (cloud.rcMode === '40006') return { status: 400, headers: {}, text: JSON.stringify({ status: { messages: [{ responseCode: 'CTP-REMOTE-40006', description: 'Command not supported' }] } }) };
    if (cloud.rcMode === 'errors') return { status: 200, headers: {}, text: JSON.stringify({ status: 'error', errors: [{ code: 'X1', message: 'door open' }] }) };
    const nowIso = new Date().toISOString();
    if (cloud.rcFlip && (b.command === 'door-lock' || b.command === 'door-unlock')) cloud.status = { doors: { driver: { lockStatus: { status: b.command === 'door-lock' ? 'locked' : 'unlocked' } } }, lastUpdateTimestamp: nowIso };
    if (cloud.rcFlip && b.command === 'CHARGE_NOW') { cloud.charging = 'charging'; cloud.elAt = nowIso; }
    // v1.3.1: the real electric/command answers a plain status without payload.returnCode (live test 30 Nov)
    return { status: 200, headers: {}, text: JSON.stringify({ status: 'success', code: 200 }) }; }
  assert.strictEqual(o.method, 'GET', 'data call must be GET');
  if (u.pathname === '/v1/trips') { cloud.tripCalls = (cloud.tripCalls || 0) + 1; cloud.tripUrl = o.url; // v1.7.0
    return { status: 200, headers: {}, text: JSON.stringify({ payload: { trips: cloud.trips || [] } }) }; }
  if (u.pathname === '/v1/vehicle/climate-settings') return { status: 200, headers: {}, text: JSON.stringify({ payload: cloud.phSettings }) }; // v1.2
  if (u.pathname === '/v2/vehicle/guid') return { status: 200, headers: {}, text: JSON.stringify({ payload: [{ vin: 'VIN1', nickName: 'Silver', modelName: 'bZ4X', evVehicle: true, image: cloud.pic }, { vin: 'VIN2', modelName: 'C-HR+', evVehicle: cloud.hybrid2 ? false : undefined, fuelType: cloud.fuelType2, extendedCapabilities: { vehicleStatus: !cloud.noStatusCar, ...(cloud.flag2 ? { econnectVehicleStatusCapable: true } : {}) } }] }) };
  if (u.pathname === '/v1/vehicle/electric/status') {
    if (cloud.dataStatus !== 200) return { status: cloud.dataStatus, headers: {}, text: '{}' };
    if (cloud.elFail2 && o.headers.vin === 'VIN2') return { status: 403, headers: {}, text: '{}' }; // v1.9.2: refused for this car
    return { status: 200, headers: {}, text: JSON.stringify({ payload: { batteryLevel: cloud.halfReport ? undefined : (o.headers.vin === 'VIN2' ? 40 : (cloud.batt || 64)), // v1.7.0 cloud.batt; v1.7.1 halfReport
      evRange: cloud.halfReport ? undefined : { value: 280, unit: 'km' }, chargingStatus: cloud.charging, remainingChargeTime: 80, lastUpdateTimestamp: cloud.elAt } }) };
  }
  if (u.pathname === '/v3/telemetry') return { status: 200, headers: {}, text: JSON.stringify({ payload: { odometer: { value: cloud.odo, unit: 'km' }, timestamp: '2026-11-28T20:00:00Z',
    ...(o.headers.vin === 'VIN2' && cloud.fuel !== null ? { fuelLevel: cloud.fuel } : {}),           // v1.4.5: fuel % (hybrid only)
    ...(cloud.fuelKm !== null ? { distanceToEmpty: { value: cloud.fuelKm, unit: 'km' } } : {}) } }) }; // v1.4.5: an EV may send it too (= battery range)
  if (u.pathname === '/v1/location') return { status: 200, headers: {}, text: JSON.stringify({ payload: { vehicleLocation: { latitude: cloud.lat, longitude: cloud.lon, locationAcquisitionDatetime: '2026-11-28T20:00:00Z' } } }) };
  if (u.pathname === '/v1/vehicle/climate-status') return { status: 200, headers: {}, text: JSON.stringify({ payload: { status: cloud.climate,
    currentTemperature: { value: 12, unit: 'C' }, targetTemperature: { value: 21, unit: 'C' }, seatOptions: { driverSeat: 'HIGH' } } }) };
  if (u.pathname === '/v1/vehicle/status') return { status: cloud.statusHttp, headers: {}, text: JSON.stringify({ payload: { ...cloud.status, // v1.1
    ...(cloud.warn !== null ? { overallWarningCounts: cloud.warn, overallStatus: cloud.warn ? 'warning' : 'ok' } : {}) } }) }; // v1.4.5: warning count (any car)
  throw new Error('unexpected path ' + u.pathname);
}

// ---- fake Homey --------------------------------------------------------
// FAKE - v1.4: Homey language of the fake Homey
const FAKE = { lang: 'en' };
// tr - fake homey.__ with __name__ replacement from locales/en.json
function tr(key, vars) {
  let s = key.split('.').reduce((o, k) => (o ? o[k] : undefined), EN); // text or undefined
  assert.ok(typeof s === 'string', 'missing locale key ' + key);
  Object.keys(vars || {}).forEach((k) => { s = s.split('__' + k + '__').join(vars[k]); });
  return s;
}
// makeHomey - fake homey object (timers off; the test calls maybeRead itself)
function makeHomey() {
  const fired = { car_read: [], read_failed: [], read_failing: [], read_ok_again: [], command_done: [], fuel_below: [], trip_ended: [] }; // v1.9.0: + read_failing / read_ok_again // v1.7.0 + trip_ended // trigger calls per card (v1.4.5: + fuel_below)
  const runs = {};                                                // v1.4.5: run listener per trigger card
  const notes = [];                                               // v1.9.0: timeline notices sent
  return {
    fired, runs, notes,
    notifications: { createNotification: async (o) => { notes.push(o); } }, // v1.9.0 fake timeline
    __: tr,
    i18n: { getLanguage: () => FAKE.lang },                       // v1.4 Homey language (auto)
    flow: {
      getDeviceTriggerCard: (id) => ({ trigger: async (dev, t, st) => { fired[id].push(st ? { tokens: t, state: st } : t); }, // v1.4.5: state kept when given
        registerRunListener(fn) { runs[id] = fn; return this; } }),
      getConditionCard: (id) => ({ registerRunListener(fn) { runs[id] = fn; return this; } }), // v1.6.0: listener kept
      getActionCard: (id) => ({ registerRunListener(fn) { runs[id] = fn; return this; } }),
    },
    geolocation: { getLatitude: () => HOME.lat, getLongitude: () => HOME.lon },
    clock: { getTimezone: () => 'Europe/Amsterdam' },
    setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t),
    setInterval: () => 0, clearInterval: () => {},
  };
}
const ALL = [];                                             // every fake device (driver.getDevices)
const FUEL_CAPS = ['toyota_fuel', 'toyota_fuel_range', 'toyota_warnings']; // v1.4.5: added by the device when the car reports fuel
// makeDevice - a device as Homey would create it from a pairing result
async function makeDevice(homey, driver, paired) {
  const d = new Device();
  const settings = { interval: 15, home_radius: 150, ...paired.settings }; // defaults + pairing settings
  const store = { ...(paired.store || {}) };                // device store
  const caps = {};                                          // capability values
  const warn = { text: null };                              // device warning
  Object.assign(d, {
    homey, driver, request,
    getSetting: (k) => settings[k], getData: () => paired.data, getName: () => 'Car', // v1.9.0: name for timeline notices
    setSettings: async (o) => { Object.assign(settings, o); },  // v1.5.0 fake
    getStoreValue: (k) => store[k], setStoreValue: async (k, v) => { store[k] = v; }, unsetStoreValue: async (k) => { delete store[k]; },
    removed: [], hasCapability(k) { return !this.removed.includes(k) && (!FUEL_CAPS.includes(k) || this.added.includes(k)); }, removeCapability: async function (k) { this.removed.push(k); }, // v1.4.2 fake
    added: [], addCapability: async function (k) { this.added.push(k); this.removed = this.removed.filter((x) => x !== k); },  // v1.4.5 fake: fuel capabilities only exist once added (v1.9.2: a removed one comes back)
    energy: { electricCar: true }, getEnergy() { return this.energy; }, setEnergy: async function (e) { this.energy = e; }, // v1.9.2 fake (driver energy)
    getCapabilityValue: (k) => (k in caps ? caps[k] : null),
    setCapabilityValue: async (k, v) => { caps[k] = v; },
    setWarning: async (t) => { warn.text = t; }, unsetWarning: async () => { warn.text = null; },
    listeners: {}, registerCapabilityListener(cap, fn) { this.listeners[cap] = fn; }, // v1.4.1 fake
  });
  d.homey.setTimeout = () => 0;                             // no real first-read timer in the test
  await d.onInit();
  d.homey.setTimeout = (fn, ms) => setTimeout(fn, ms);      // later timers (settings) run for real
  ALL.push(d);                                              // driver.getDevices()
  return { d, settings, store, caps, warn };
}

(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8')); // built app.json
  const drv = manifest.drivers.find((x) => x.id === 'car');  // car driver
  const readCard = manifest.flow.triggers.find((t) => t.id === 'car_read'); // trigger with tokens
  const tokenDefs = readCard.tokens;                         // declared tokens

  // 1 - pairing: wrong password, then right password lists both cars
  const homey = makeHomey();
  const driver = new Driver(); driver.homey = homey; driver.request = request; driver.getDevices = () => ALL;
  await driver.onInit();
  const h = {};                                              // pair handlers
  await driver.onPair({ setHandler: (n, fn) => { h[n] = fn; } });
  const bad = await h.login({ username: 'user@example.com', password: 'nope' });
  check('1 wrong password = false (Homey shows wrong login)', () => assert.strictEqual(bad, false));
  const good = await h.login({ username: ' user@example.com ', password: 'pw1' });
  const list = await h.list_devices();
  check('1 login ok', () => assert.strictEqual(good, true));
  check('1 two cars, names, VIN as id', () => { assert.strictEqual(list.length, 2); assert.strictEqual(list[0].name, 'Silver'); assert.strictEqual(list[1].name, 'C-HR+'); assert.ok(/^VIN2-[0-9a-f]{10}-[0-9a-f]{6}$/.test(list[1].data.id), list[1].data.id); assert.strictEqual(list[1].data.vin, 'VIN2'); }); // v1.7.0 VIN + account code
  check('1 settings carry the e-mail (trimmed), never the password (v1.5.0)', () => { assert.strictEqual(list[0].settings.username, 'user@example.com'); assert.ok(!('password' in list[0].settings)); assert.ok(!JSON.stringify(list).includes('pw1')); });
  check('1 pairing tokens handed over', () => assert.strictEqual(list[0].store.pairTokens.accessToken, 'A'));
  check('1 v1.5.0: second car its OWN pairing tokens (review: never a shared refresh token)', () => { assert.ok(list[1].store.pairTokens.refreshToken); assert.notStrictEqual(list[1].store.pairTokens.refreshToken, list[0].store.pairTokens.refreshToken); });
  check('1 settings ids exist in driver settings', () => {
    const ids = []; (drv.settings || []).forEach((g) => (g.children || [g]).forEach((c) => ids.push(c.id)));
    Object.keys(list[0].settings).forEach((k) => assert.ok(ids.includes(k), k));
  });

  // 2 - first read of car 1 uses the pairing tokens (no password)
  const pw2 = cloud.pwSends;                                 // password sends so far
  const A = await makeDevice(homey, driver, list[0]);
  const r2 = await A.d.read('test');
  const t2 = homey.fired.car_read[0] || {};
  check('2 read ok', () => assert.strictEqual(r2.ok, true));
  check('2 no password sent (pairing tokens)', () => assert.strictEqual(cloud.pwSends, pw2));
  check('2 capabilities', () => { assert.strictEqual(A.caps.measure_battery, 64); assert.strictEqual(A.caps.toyota_range, 280); assert.strictEqual(A.caps.toyota_odometer, 1000);
    assert.strictEqual(A.caps.toyota_at_home, true); assert.strictEqual(A.caps.toyota_charging, true); assert.strictEqual(A.caps.toyota_charge_info, 'charging – 1 h 20 min to full');
    assert.strictEqual(A.caps.toyota_preheat, false); assert.strictEqual(A.d.getCapabilityValue('toyota_heaters'), null); assert.ok(/^✓ \d\d:\d\d$/.test(A.caps.toyota_read_status)); });
  check('2 car reported in local time', () => assert.strictEqual(A.caps.toyota_car_reported, '28 Nov 21:00'));
  check('2 every capability set is declared on the driver', () => Object.keys(A.caps).forEach((k) => assert.ok(drv.capabilities.includes(k), k)));
  check('2 trigger tokens = app.json tokens', () => assert.deepStrictEqual(Object.keys(t2).sort(), tokenDefs.map((x) => x.name).sort()));
  check('2 token types match app.json', () => tokenDefs.forEach((x) => assert.strictEqual(typeof t2[x.name], x.type, x.name)));
  check('2 only allowed GET data paths', () => cloud.calls.filter((c) => c.startsWith('GET /v')).forEach((c) => assert.ok(DATA_PATHS.includes(c.slice(4)), c)));
  check('2 no secrets in the stored result', () => { const s = JSON.stringify(A.store.last); ['pw1', 'user@example.com', 'TID'].forEach((x) => assert.ok(!s.includes(x), x)); });

  // 3 - same day, 20 km further, ~10 km away, pre-heat running, charging done
  cloud.odo = 1020; cloud.lat = HOME.lat + 0.09; cloud.climate = 'running'; cloud.charging = 'chargeComplete';
  A.store.triedAt = 0;
  await A.d.read('test');
  check('3 km today 20', () => assert.strictEqual(A.caps.toyota_km_today, 20));
  check('3 away ~10 km', () => { assert.strictEqual(A.caps.toyota_at_home, false); assert.ok(A.caps.toyota_home_distance > 9.9 && A.caps.toyota_home_distance < 10.1); });
  check('3 pre-heat on, cabin 12, target 21, heater', () => { assert.strictEqual(A.caps.toyota_preheat, true); assert.strictEqual(A.caps.toyota_cabin_temperature, 12); assert.strictEqual(A.caps.toyota_preheat_target, 21); assert.strictEqual(A.caps.toyota_heaters, 'driver seat'); });
  check('3 "chargeComplete" is not charging', () => assert.strictEqual(A.caps.toyota_charging, false));
  cloud.climate = 'stopped'; cloud.charging = 'charging';

  // 4 - interval: no read within 15 min; setting 30 min respected
  const n4 = homey.fired.car_read.length;                    // fires so far
  A.d.maybeRead('timer'); await tick();
  check('4 no read within 15 min', () => assert.strictEqual(homey.fired.car_read.length, n4));
  A.settings.interval = 30; A.store.triedAt = Date.now() - 20 * 60000; // 20 min ago, interval 30
  A.d.maybeRead('timer'); await tick();
  check('4 interval 30: no read after 20 min', () => assert.strictEqual(homey.fired.car_read.length, n4));
  A.settings.interval = 5; A.store.triedAt = Date.now() - 10 * 60000; // below the minimum: 15 min used
  A.d.maybeRead('timer'); await tick();
  check('4 interval below 15 = 15', () => assert.strictEqual(homey.fired.car_read.length, n4));
  A.settings.interval = 15;

  // 5 - network failure: last values + failed status, read_failed fired, fail counted
  cloud.net = true; A.store.tokens.expMs = 0;                // v1.5.0: renewal fails on the network (empty tokens = log in again)
  const r5 = await A.d.read('test');
  const t5 = homey.fired.car_read[homey.fired.car_read.length - 1];
  check('5 failed read', () => { assert.strictEqual(r5.ok, false); assert.strictEqual(r5.code, 'net'); });
  check('5 last values + reason', () => { assert.ok(t5.read_status.startsWith('⚠️') && t5.read_status.includes('no answer'), t5.read_status); assert.strictEqual(t5.battery, 64); assert.strictEqual(t5.read_ok, false); });
  check('5 read_failed fired', () => assert.strictEqual(homey.fired.read_failed[homey.fired.read_failed.length - 1].reason, 'no answer'));
  check('5 capability shows the failure, battery kept', () => { assert.ok(A.caps.toyota_read_status.startsWith('⚠️')); assert.strictEqual(A.caps.measure_battery, 64); });
  check('5 fails 1, no warning yet', () => { assert.strictEqual(A.store.fails, 1); assert.strictEqual(A.warn.text, null); });
  cloud.net = false;

  // 6 - wrong password: block, warning, no automatic retry; new password in settings reads again
  const B = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user@example.com', password: 'wrong', vin: 'VIN1' } });
  const fails0 = homey.fired.car_read.length;                // car_read fires so far
  const s6 = cloud.pwSends;                                  // password sends before
  const r6 = await B.d.read('test');
  check('6 login refused', () => assert.strictEqual(r6.code, 'login'));
  check('6 password sent once', () => assert.strictEqual(cloud.pwSends - s6, 1));
  check('6 failure before any good read: no car_read', () => assert.strictEqual(homey.fired.car_read.length, fails0));
  check('6 warning shown', () => assert.strictEqual(B.warn.text, EN.warn.login));
  B.store.triedAt = 0;
  B.d.maybeRead('timer'); await tick();
  check('6 blocked: no retry', () => assert.strictEqual(cloud.pwSends - s6, 1));
  B.settings.password = 'pw1';
  await B.d.onSettings({ changedKeys: ['password'] });
  B.d.maybeRead('timer'); await tick(5);
  check('6 no read while new settings are saved', () => assert.strictEqual(B.store.last.ok, false));
  await tick(3100);
  check('6 new password reads, warning gone', () => { assert.strictEqual(B.store.last.ok, true); assert.strictEqual(B.warn.text, null); });

  // 7 - data refused right after login -> 12 h wait; "Read now" clears it
  const C = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user@example.com', password: 'pw1' } });
  cloud.dataStatus = 401;
  const r7 = await C.d.read('test');
  check('7 denied + 12 h wait + warning', () => { assert.strictEqual(r7.code, 'denied'); assert.ok(C.store.deniedUntil > Date.now() + 11 * 3600000); assert.strictEqual(C.warn.text, EN.warn.denied); });
  C.store.triedAt = 0;
  const c7 = cloud.calls.length;                             // calls before
  C.d.maybeRead('timer'); await tick();
  check('7 no read during the wait', () => assert.strictEqual(cloud.calls.length, c7));
  cloud.dataStatus = 200;
  const r7b = await C.d.manualRead();
  check('7 Read now clears the wait', () => assert.strictEqual(r7b.ok, true));

  // 8 - 3 failures -> back-off 60 min + warning text
  const D = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user@example.com', password: 'pw1' } });
  cloud.net = true; D.store.fails = 2;
  await D.d.read('test');
  check('8 third failure shows the back-off warning', () => assert.ok(D.warn.text && D.warn.text.includes('every hour'), D.warn.text));
  cloud.net = false; D.store.triedAt = Date.now() - 20 * 60000;
  const c8 = cloud.calls.length;
  D.d.maybeRead('timer'); await tick();
  check('8 back-off: no read after 20 min', () => assert.strictEqual(cloud.calls.length, c8));

  // 9 - second car on the account reads its own VIN; an unknown VIN = data error
  const E = await makeDevice(homey, driver, list[1]);
  await E.d.read('test');
  check('9 VIN2 car = 40 %', () => assert.strictEqual(E.caps.measure_battery, 40));
  const F = await makeDevice(homey, driver, { data: { id: 'NOPE' }, settings: { username: 'user@example.com', password: 'pw1' } });
  const r9 = await F.d.read('test');
  check('9 unknown VIN = data error', () => { assert.strictEqual(r9.code, 'data'); assert.ok(r9.error.includes('NOPE')); });

  // 10 - no login: nothing happens; clock went back = due; time-out after the password = denied
  const G = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: {} });
  const c10 = cloud.calls.length;
  G.d.maybeRead('timer'); await tick();
  check('10 no login = no call', () => assert.strictEqual(cloud.calls.length, c10));
  const H = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user@example.com', password: 'pw1' } });
  H.store.triedAt = Date.now() + 3600000;                    // clock went back 1 h
  H.d.maybeRead('timer'); await tick(20);
  check('10 clock went back = due', () => assert.strictEqual(H.store.last && H.store.last.ok, true));
  const hang = async (o) => { if (o.url.includes('/authenticate') && o.body && o.body.includes('pw1')) return new Promise(() => {}); return request(o); }; // password answer never comes
  let e10 = null;                                            // error of the cut read
  try { await createToyota({ username: 'user@example.com', password: 'pw1', request: hang, totalMs: 50 }).readElectric(); } catch (x) { e10 = x; }
  check('10 cut after the password = denied (12 h)', () => assert.strictEqual(e10 && e10.code, 'denied'));

  // 11 - texts: every homey.__ key in the code exists; no Estonian left; store texts free of markdown / URLs
  const code = ['drivers/car/device.js', 'drivers/car/driver.js', 'lib/toyota.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
  check('11 locale keys exist', () => { (code.match(/(?:__|_t)\('([a-z_.]+)'/g) || []).filter((m) => !m.endsWith(".'")).forEach((m) => tr(m.slice(m.indexOf("'") + 1, -1), {})); ['login', 'denied', 'net', 'http', 'data', 'auth', 'other'].forEach((k) => tr('why.' + k, {})); });
  check('11 no Estonian texts', () => assert.ok(!/[õäöüšž]/i.test(code.replace(/\/\/.*$/gm, '')), 'Estonian letters in code'));
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.txt'), 'utf8'); // store description
  check('11 README.txt plain text, no URL, max 2 paragraphs', () => { assert.ok(!/https?:|www\.|[#*`]/.test(readme)); assert.ok(readme.trim().split(/\n\s*\n|\n/).length <= 2); });


  // 12 - review fixes 29 Nov
  // 12a - the action never lifts a login block and never sends the wrong password again
  const K = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'k@example.com', password: 'bad' } });
  const K2 = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'k@example.com', password: 'bad' } });
  const s12 = cloud.pwSends;                                 // password sends before
  await K.d.read('test');
  const r12 = await K.d.manualRead(); await K.d.manualRead();
  check('12a action keeps the login block', () => { assert.strictEqual(r12.ok, false); assert.strictEqual(r12.error, EN.warn.login); assert.strictEqual(cloud.pwSends - s12, 1); });
  K2.store.triedAt = 0; K2.d.maybeRead('timer'); await tick(10);
  check('12a other car with the same login is blocked too', () => { assert.strictEqual(cloud.pwSends - s12, 1); assert.strictEqual(K2.warn.text, EN.warn.login); });
  // 12b - the 12 h wait is lifted by the action once per wait, then refused
  const M = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user@example.com', password: 'pw1' } });
  cloud.dataStatus = 401;
  await M.d.read('test');
  M.store.triedAt = 0;
  M.store.tokens = null;                                     // fresh login, as after a real refusal
  const m1 = await M.d.manualRead();                         // early try (still refused -> new wait)
  M.store.triedAt = 0;
  const c12 = cloud.calls.length;
  const m2 = await M.d.manualRead();                         // second early try in the same wait: refused locally
  check('12b one early try per wait', () => { assert.strictEqual(m1.code, 'denied'); assert.strictEqual(m2.error, EN.warn.denied); assert.strictEqual(cloud.calls.length, c12); });
  cloud.dataStatus = 200;
  // 12c - action at most once per 5 min
  const N = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user@example.com', password: 'pw1' } });
  await N.d.manualRead();
  const c12c = cloud.calls.length;
  const n2 = await N.d.manualRead();
  check('12c second action within 5 min = last result, no call', () => { assert.strictEqual(n2.ok, true); assert.strictEqual(cloud.calls.length, c12c); });
  // 12d - slow answer to the password = denied (not net)
  const slow = async (o) => { if (o.url.includes('/authenticate') && o.body && o.body.includes('pw1')) { const e = new Error('Toyota: no answer'); e.code = 'net'; throw e; } return request(o); };
  let e12 = null;
  try { await createToyota({ username: 'user@example.com', password: 'pw1', request: slow }).readElectric(); } catch (x) { e12 = x; }
  check('12d request time-out after the password = denied', () => assert.strictEqual(e12 && e12.code, 'denied'));
  // 12e - back-off never reads more often than a long interval
  const P = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user@example.com', password: 'pw1', interval: 240 } });
  P.store.fails = 3; P.store.triedAt = Date.now() - 90 * 60000;  // 90 min ago, interval 4 h
  const c12e = cloud.calls.length;
  P.d.maybeRead('timer'); await tick();
  check('12e back-off with 4 h interval: no read after 90 min', () => assert.strictEqual(cloud.calls.length, c12e));
  // 12f - a failure of a read with the old login after a login change is ignored
  const Q = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'q@example.com', password: 'old' } });
  const pq = Q.d.read('test');                               // read with the old login, still running
  Q.settings.password = 'pw1'; await Q.d.onSettings({ changedKeys: ['password'] });
  await pq;
  check('12f old login refused after the change: no block', () => assert.ok(!Q.store.block));

  // 13 - v1.1 doors: locked + all closed; driver unlocked + window + tailgate open; car without status; no doors
  const L = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user@example.com', password: 'pw1' } });
  await L.d.read('test');
  let t13 = homey.fired.car_read[homey.fired.car_read.length - 1];
  check('13a locked, all closed', () => { assert.strictEqual(L.caps.toyota_locked, true); assert.strictEqual(L.caps.toyota_open, 'all closed');
    assert.strictEqual(t13.locked, true); assert.strictEqual(t13.lock_known, true); assert.strictEqual(t13.open, 'all closed'); });
  cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' }, openStatus: { status: 'close' } }, passenger: { lockStatus: { status: 'locked' } },
    rearBack: { openStatus: { status: 'open' } } }, windows: { driver: { status: 'open' } } };
  L.store.triedAt = 0; await L.d.read('test');
  check('13b one door unlocked = not locked; open names', () => { assert.strictEqual(L.caps.toyota_locked, false); assert.strictEqual(L.caps.toyota_open, 'tailgate, driver window'); });
  cloud.status = { overallStatus: 'ok' };                    // answer without door / window state
  L.store.triedAt = 0; await L.d.read('test');
  check('13c answer without doors keeps the last values', () => { assert.strictEqual(L.caps.toyota_locked, false); assert.strictEqual(L.caps.toyota_open, 'tailgate, driver window'); });
  const R = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'r@example.com', password: 'pw1' } });
  await R.d.read('test');
  t13 = homey.fired.car_read[homey.fired.car_read.length - 1];
  check('13d never known = lock_known false, empty values', () => { assert.strictEqual(t13.lock_known, false); assert.strictEqual(t13.locked, false); assert.strictEqual(t13.open, '');
    assert.strictEqual(R.d.getCapabilityValue('toyota_locked'), null); assert.strictEqual(R.d.getCapabilityValue('toyota_open'), null); });
  cloud.noStatusCar = true;
  const c13 = cloud.calls.filter((c) => c === 'GET /v1/vehicle/status').length; // status calls so far
  const S2 = await makeDevice(homey, driver, list[1]);
  await S2.d.read('test');
  check('13e car without vehicle status: no status call', () => assert.strictEqual(cloud.calls.filter((c) => c === 'GET /v1/vehicle/status').length, c13));
  cloud.noStatusCar = false;
  check('13f intro page exists and comes first', () => { assert.strictEqual(drv.pair[0].id, 'intro'); assert.strictEqual(drv.pair[0].navigation.next, 'login_credentials');
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'drivers', 'car', 'pair', 'intro.html'))); });

  // 14 - v1.1.1 fast lock check between full reads
  cloud.status = { doors: { driver: { lockStatus: { status: 'locked' } } } };
  const Z = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'z@example.com', password: 'pw1', vin: 'VIN1' } });
  await Z.d.read('test');                                    // full read: tokens + doors (locked)
  const zc = () => cloud.calls.length;                       // calls so far
  const zStatus = () => cloud.calls.filter((c) => c === 'GET /v1/vehicle/status').length;
  cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, windows: { passenger: { status: 'open' } } };
  let c14 = zc(); Z.d.maybeRead('timer'); await tick(10);
  check('14a not due within 1 min: no call', () => assert.strictEqual(zc(), c14));
  Z.store.quickAt = Date.now() - 61000; const s14 = zStatus(); c14 = zc();
  Z.d.maybeRead('timer'); await tick(20);
  check('14b due: 2 GETs (doors + pre-heat), Locked / Open updated', () => { assert.strictEqual(zc() - c14, 2); assert.strictEqual(zStatus() - s14, 1);
    assert.strictEqual(Z.caps.toyota_locked, false); assert.strictEqual(Z.caps.toyota_open, 'passenger window'); assert.strictEqual(Z.store.good.locked, false); });
  Z.store.quickAt = Date.now() - 61000; Z.store.tokens.expMs = Date.now() - 1000; const p14 = cloud.pwSends;
  Z.d.maybeRead('timer'); await tick(20);
  check('14c old token: renewed with the refresh token, no password', () => { assert.strictEqual(cloud.pwSends, p14); assert.ok(Z.store.tokens.expMs > Date.now()); });
  Z.store.quickAt = Date.now() - 61000; const t14 = Z.store.tokens; Z.store.tokens = { accessToken: 'A', uuid: 'U1', expMs: 0 }; c14 = zc();
  Z.d.maybeRead('timer'); await tick(20);
  check('14d no refresh token: no call at all', () => assert.strictEqual(zc(), c14));
  Z.store.tokens = t14;
  cloud.statusHttp = 429; Z.store.quickAt = Date.now() - 61000;
  Z.d.maybeRead('timer'); await tick(20);
  check('14e HTTP 429: slowed + warning', () => { assert.ok(Z.store.slowUntil > Date.now() + 59 * 60000); assert.strictEqual(Z.warn.text, EN.warn.slow); });
  cloud.statusHttp = 200; Z.store.quickAt = Date.now() - 2 * 60000; c14 = zc();
  Z.d.maybeRead('timer'); await tick(20);
  check('14e slowed: no call after 2 min', () => assert.strictEqual(zc(), c14));
  Z.store.slowUntil = 0; Z.store.quickAt = Date.now() - 61000;
  Z.d.maybeRead('timer'); await tick(20);
  check('14e after the slow hour: check runs, warning cleared', () => { assert.strictEqual(Z.warn.text, null); assert.strictEqual(Z.store.slowWarned, false); });
  Z.store.noDoors = true; Z.store.quickAt = Date.now() - 61000; c14 = zc();
  Z.d.maybeRead('timer'); await tick(20);
  check('14f car without door status: no door read (pre-heat only, v1.2 review)', () => { assert.strictEqual(zc() - c14, 1); assert.ok(!cloud.calls.slice(c14).includes('GET /v1/vehicle/status')); });
  Z.store.noDoors = false; Z.store.block = Z.d._loginKey(); Z.store.quickAt = Date.now() - 61000; c14 = zc();
  Z.d.maybeRead('timer'); await tick(20);
  check('14g login blocked: no call', () => assert.strictEqual(zc(), c14));
  Z.store.block = null; Z.settings.lock_interval = 5; Z.store.quickAt = Date.now() - 2 * 60000; c14 = zc();
  Z.d.maybeRead('timer'); await tick(20);
  check('14h setting 5 min: no call after 2 min', () => assert.strictEqual(zc(), c14));
  Z.store.fails = 3; Z.settings.lock_interval = 1; Z.store.quickAt = Date.now() - 61000; c14 = zc();
  Z.d.maybeRead('timer'); await tick(20);
  check('14i back-off after failures: no lock check', () => assert.strictEqual(zc(), c14));
  check('14j only allowed GET data paths', () => cloud.calls.filter((c) => c.startsWith('GET /v')).forEach((c) => assert.ok(DATA_PATHS.includes(c.slice(4)), c)));

  // 15 - v1.2 pre-heat start / stop + guards
  Z.settings.lock_interval = 1; Z.store.fails = 0; Z.store.slowUntil = 0; cloud.statusHttp = 200;
  Z.store.good.batteryPct = 64; Z.store.good.chargingStatus = 'none';
  const ph = async (cmd, o) => { try { await Z.d.preheatCommand(cmd, o); return 'ok'; } catch (e) { return e.message; } }; // result text
  let r15 = await ph('start', { tempC: 21, minutes: 0 });
  let b15 = cloud.phBodies[cloud.phBodies.length - 1] || {};
  check('15a start accepted, car settings kept, our temperature, never save', () => { assert.strictEqual(r15, 'ok'); assert.strictEqual(b15.command, 'start');
    assert.deepStrictEqual(b15.temperature, { value: 21, unit: 'C' }); assert.strictEqual(b15.duration, 10); assert.strictEqual(b15.saveSettings, false);
    assert.deepStrictEqual(b15.seatOptions, { driverSeat: 'high' }); assert.strictEqual(Z.store.quickAt, 0); assert.strictEqual(Z.store.phDay.starts, 1); });
  const n15 = cloud.phBodies.length;
  r15 = await ph('start', { tempC: 21, minutes: 20 });
  check('15b second start within 10 min refused, nothing sent', () => { assert.strictEqual(r15, EN.ph.gap.replace('__min__', '10')); assert.strictEqual(cloud.phBodies.length, n15); });
  Z.store.phStartAt = 0; Z.store.phDay.starts = 4;
  r15 = await ph('start', { tempC: 21, minutes: 20 });
  check('15c daily maximum (4) refused', () => { assert.ok(r15.includes('4 times'), r15); assert.strictEqual(cloud.phBodies.length, n15); });
  Z.store.phDay.starts = 1; Z.store.good.batteryPct = 15;
  r15 = await ph('start', { tempC: 21, minutes: 20 });
  check('15d battery 15 % not charging refused', () => { assert.ok(r15.includes('15 %'), r15); assert.strictEqual(cloud.phBodies.length, n15); });
  Z.store.good.chargingStatus = 'charging';
  r15 = await ph('start', { tempC: 21, minutes: 20 });
  check('15d battery 15 % while charging allowed, 20 min sent', () => { assert.strictEqual(r15, 'ok'); assert.strictEqual(cloud.phBodies[cloud.phBodies.length - 1].duration, 20); });
  Z.store.good.batteryPct = 64; Z.store.phStartAt = 0;
  r15 = await ph('start', { tempC: 40, minutes: 0 });
  check('15e temperature 40 refused', () => assert.ok(r15.includes('between 16 and 30'), r15));
  cloud.phCode = '118003'; Z.store.phStartAt = 0;
  const d15f = Z.store.phDay.starts;                         // starts before
  r15 = await ph('start', { tempC: 21, minutes: 0 });
  check('15f car refuses (code 118003) = error with the code, start counted', () => { assert.ok(r15.includes('118003'), r15); assert.strictEqual(Z.store.phDay.starts, d15f + 1); });
  cloud.phCode = '000000';
  Z.store.good.preheatRunning = true;                       // stop needs pre-heat running (or a recent start)
  Z.store.secAt = 0;
  r15 = await ph('stop', {});
  const r15b = await ph('stop', {});
  check('15g stop = only the command; second stop within 20 s refused', () => { assert.strictEqual(r15, 'ok'); assert.deepStrictEqual(cloud.phBodies[cloud.phBodies.length - 1], { command: 'stop' }); assert.strictEqual(r15b, EN.ph.wait.replace('__s__', '20')); });
  Z.store.block = Z.d._loginKey(); Z.store.phStartAt = 0; const n15h = cloud.phBodies.length;
  r15 = await ph('start', { tempC: 21, minutes: 0 });
  check('15h login blocked: refused, nothing sent', () => { assert.strictEqual(r15, EN.warn.login); assert.strictEqual(cloud.phBodies.length, n15h); });
  Z.store.block = null; Z.store.phStartAt = 0; Z.store.tokens.expMs = Date.now() - 1000; const p15 = cloud.pwSends;
  r15 = await ph('start', { tempC: 21, minutes: 0 });
  check('15i old token: renewed without the password, start sent', () => { assert.strictEqual(r15, 'ok'); assert.strictEqual(cloud.pwSends, p15); });
  cloud.climate = 'running'; Z.store.quickAt = 0;
  Z.caps.toyota_read_status = '⚠️ 17:00 no answer';          // a failed full read is showing
  Z.d.maybeRead('timer'); await tick(20);
  check('15j 1-minute check shows pre-heat running + cabin, keeps "Last read"', () => { assert.strictEqual(Z.caps.toyota_preheat, true); assert.strictEqual(Z.caps.toyota_cabin_temperature, 12);
    assert.strictEqual(Z.caps.toyota_read_status, '⚠️ 17:00 no answer'); });
  cloud.climate = 'stopped';
  check('15k every POST to the data host is a command path', () => cloud.calls.filter((c) => c.startsWith('POST /v')).forEach((c) => assert.ok(COMMAND_PATHS.includes(c.slice(5)), c)));
  check('15k only allowed GET data paths', () => cloud.calls.filter((c) => c.startsWith('GET /v')).forEach((c) => assert.ok(DATA_PATHS.includes(c.slice(4)), c)));

  // 16 - review fixes
  Z.store.phStartAt = 0; Z.store.phDay = { day: 'x', starts: 0 }; cloud.phMode = 'net';
  r15 = await ph('start', { tempC: 21, minutes: 0 });
  check('16a time-out after the POST: error, start counted', () => { assert.ok(r15.includes(EN.err.net), r15); assert.strictEqual(Z.store.phDay.starts, 1); });
  cloud.phMode = '202'; Z.store.phStartAt = 0;
  r15 = await ph('start', { tempC: 21, minutes: 0 });
  check('16b HTTP 202 empty = accepted', () => assert.strictEqual(r15, 'ok'));
  cloud.phMode = 'ok'; Z.store.phStartAt = 0; Z.d.busy = true; setTimeout(() => { Z.d.busy = false; }, 1200);
  r15 = await ph('start', { tempC: 21, minutes: 0 });
  check('16c command waits for a running read', () => assert.strictEqual(r15, 'ok'));
  Z.store.good.preheatRunning = false; Z.store.phStartAt = Date.now() - 60 * 60000; Z.store.secAt = 0; const n16 = cloud.phBodies.length;
  r15 = await ph('stop', {});
  check('16d stop while not running and no recent start: refused, nothing sent', () => { assert.strictEqual(r15, EN.ph.notrunning); assert.strictEqual(cloud.phBodies.length, n16); });
  Z.store.good.preheatRunning = true; Z.store.secDay = { day: Z.d._day(Date.now()), n: 20 };
  r15 = await ph('stop', {});
  check('16e 21st stop of the day refused (setting secure_daily 20)', () => assert.ok(r15.includes('20 times'), r15));
  Z.store.secDay = null; Z.store.phStartAt = 0; Z.store.tokens.expMs = Date.now() - 1000; cloud.refreshFail = true; const p16 = cloud.pwSends; const n16f = cloud.phBodies.length;
  r15 = await ph('start', { tempC: 21, minutes: 0 });
  check('16f failed renewal: refused, NO password login, nothing sent', () => { assert.notStrictEqual(r15, 'ok'); assert.strictEqual(cloud.pwSends, p16); assert.strictEqual(cloud.phBodies.length, n16f); });
  cloud.refreshFail = false; Z.store.tokens.expMs = 0; Z.store.triedAt = 0; await Z.d.read('test');   // v1.5.0: renewal for the rest (Z moved to tokens only; empty tokens = log in again)
  Z.store.phStartAt = 0; Z.store.phDay = null; Z.store.good.at = new Date(Date.now() - 3 * 3600000).toISOString();
  r15 = await ph('start', { tempC: 21, minutes: 0 });
  check('16g read 3 h old: start refused', () => assert.strictEqual(r15, EN.ph.stale));
  Z.store.good.at = new Date().toISOString(); Z.store.noDoors = true; Z.store.quickAt = 0; cloud.climate = 'running'; const s16 = zStatus(); const c16 = zc();
  Z.d.maybeRead('timer'); await tick(20);
  check('16h car without door status: 1-minute check reads pre-heat only', () => { assert.strictEqual(zStatus(), s16); assert.strictEqual(zc() - c16, 1); assert.strictEqual(Z.caps.toyota_preheat, true); });
  Z.store.noDoors = false; cloud.climate = 'stopped';
  check('16i refresh tokens rotated, the stored one is the newest', () => assert.strictEqual(Z.store.tokens.refreshToken, 'R' + cloud.rt));

  // 17 - v1.3 car commands
  cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' };
  const V = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'v@example.com', password: 'pw1', vin: 'VIN1' } });
  await V.d.read('test');
  V.d.cmdPollMs = 20; V.d.cmdConfirmMs = 400;                // desk: fast confirmation loop
  const cmd = async (k, o) => { try { return await V.d.carCommand(k, o || {}); } catch (e) { return 'ERR ' + e.message; } }; // result text
  const lastBody = () => cloud.rcBodies[cloud.rcBodies.length - 1] || {};
  const lastDone = () => homey.fired.command_done[homey.fired.command_done.length - 1] || {};
  let r17 = await cmd('lock');
  check('17a lock: body, confirmed by the car, Locked shown, trigger ok', () => { assert.deepStrictEqual(lastBody(), { command: 'door-lock', beepCount: 0 });
    assert.ok(r17.startsWith('Lock the car: confirmed'), r17); assert.strictEqual(V.caps.toyota_locked, true); assert.strictEqual(lastDone().ok, true); assert.strictEqual(lastDone().command, 'Lock the car'); });
  let n17 = cloud.rcBodies.length;
  r17 = await cmd('unlock');
  check('17b unlock while allow_open is off: refused, nothing sent, trigger ok=false', () => { assert.ok(r17.includes("'Allow unlock and opening'"), r17); assert.strictEqual(cloud.rcBodies.length, n17); assert.strictEqual(lastDone().ok, false); });
  V.settings.allow_open = true;
  r17 = await cmd('unlock');
  check('17c unlock allowed: sent + confirmed unlocked', () => { assert.strictEqual(lastBody().command, 'door-unlock'); assert.ok(r17.includes('confirmed'), r17); assert.strictEqual(V.caps.toyota_locked, false); });
  n17 = cloud.rcBodies.length;
  r17 = await cmd('horn');
  check('17d second normal command within 1 min: refused, nothing sent', () => { assert.ok(r17.includes('less than 1 minutes'), r17); assert.strictEqual(cloud.rcBodies.length, n17); });
  V.store.secAt = 0;
  r17 = await cmd('lock');
  check('17e lock (securing) is allowed inside the gap', () => assert.ok(r17.includes('confirmed'), r17));
  r17 = await cmd('lock');
  check('17e second lock within 20 s refused', () => assert.strictEqual(r17, 'ERR ' + EN.cmd.securegap.replace('__s__', '20')));
  V.store.cmdAt = 0; cloud.rcFlip = false; V.store.secAt = 0;
  cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' }; // car does not change
  r17 = await cmd('lock');
  check('17f car does not report the change: error "not reported", trigger ok=false', () => { assert.ok(r17.includes('did not report the change'), r17); assert.strictEqual(lastDone().ok, false); });
  cloud.rcFlip = true;
  r17 = await cmd('horn');
  check('17g horn: accepted (not reported back)', () => { assert.strictEqual(lastBody().command, 'sound-horn'); assert.ok(r17.includes('accepted by Toyota'), r17); });
  V.store.cmdAt = 0; V.store.cmdDay = { day: V.d._day(Date.now()), n: 20 };
  r17 = await cmd('horn');
  check('17h daily maximum (default 20) refused', () => assert.ok(r17.includes('Already 20 commands'), r17));
  V.settings.cmd_daily_max = 50;
  r17 = await cmd('horn');
  check('17h setting 50: allowed again', () => assert.ok(r17.includes('accepted'), r17));
  V.store.cmdAt = 0; V.store.good.batteryPct = 10; V.store.good.chargingStatus = 'none'; n17 = cloud.rcBodies.length;
  r17 = await cmd('horn');
  check('17i battery 10 %: normal command refused', () => { assert.ok(r17.includes('10 %'), r17); assert.strictEqual(cloud.rcBodies.length, n17); });
  V.store.secAt = 0;
  r17 = await cmd('trunk_lock');
  check('17i battery 10 %: securing command still sent', () => assert.ok(r17.includes('accepted'), r17));
  V.store.good.batteryPct = 64; V.store.cmdAt = 0; cloud.rcMode = '40006';
  r17 = await cmd('find');
  check("17j car refuses (HTTP 400 CTP-REMOTE-40006): Toyota's reason in the error", () => assert.ok(r17.includes('CTP-REMOTE-40006') && r17.includes('Command not supported'), r17));
  V.store.cmdAt = 0; cloud.rcMode = 'errors';
  r17 = await cmd('horn');
  check('17k errors in a 200 answer = refused with the reason', () => assert.ok(r17.includes('refused') && r17.includes('door open'), r17));
  V.store.cmdAt = 0; cloud.rcMode = '429';
  r17 = await cmd('horn');
  check('17l HTTP 429: error + slowed + warning', () => { assert.ok(r17.startsWith('ERR'), r17); assert.ok(V.store.slowUntil > Date.now()); assert.strictEqual(V.warn.text, EN.warn.slow); });
  cloud.rcMode = 'ok'; V.store.slowUntil = 0; V.store.cmdAt = 0; n17 = cloud.rcBodies.length;
  r17 = await cmd('engine_start');
  check('17m engine start off by default: refused, nothing sent', () => { assert.ok(r17.includes("'Allow engine start'"), r17); assert.strictEqual(cloud.rcBodies.length, n17); });
  r17 = await cmd('charge_now');
  check('17n charging off by default: refused', () => assert.ok(r17.includes("'Allow charging commands'"), r17));
  V.settings.allow_charge = true; cloud.charging = 'none';
  r17 = await cmd('charge_now');
  check('17o charge now: body, confirmed charging, Charging shown', () => { assert.deepStrictEqual(lastBody(), { command: 'CHARGE_NOW' }); assert.ok(r17.includes('confirmed'), r17); assert.strictEqual(V.caps.toyota_charging, true); });
  V.store.cmdAt = 0;
  r17 = await cmd('charge_timer', { reservation: { day: 'MONDAY', chargeType: 'startEnd', start: '01:30', end: '06:00' } });
  check('17p next charge: body shape, accepted (car does not confirm)', () => { assert.deepStrictEqual(lastBody(), { command: 'RESERVE_CHARGE',
    reservationCharge: { chargeType: 'startEnd', day: 'MONDAY', startTime: { hour: 1, minute: 30 }, endTime: { hour: 6, minute: 0 } } }); assert.ok(r17.includes('accepted'), r17); });
  V.store.cmdAt = 0; n17 = cloud.rcBodies.length;
  r17 = await cmd('charge_timer', { reservation: { day: 'MONDAY', chargeType: 'startEnd', start: '01:30', end: '' } });
  check('17q next charge without end time: refused, nothing sent', () => { assert.strictEqual(r17, 'ERR ' + EN.cmd.badtime); assert.strictEqual(cloud.rcBodies.length, n17); });
  let e17 = null; try { await createToyota({ username: 'x', password: 'y', vin: 'VIN1', tokens: V.store.tokens, request }).remote('self-destruct'); } catch (x) { e17 = x; }
  check('17r lib refuses a command outside REMOTE_COMMANDS', () => assert.ok(e17 && e17.message.includes('unknown command')));
  V.store.cmdAt = 0; V.settings.light_off_min = 0.005;      // 0.3 s in the desk test
  r17 = await cmd('headlight_on');
  check('17s headlights on: auto-off armed', () => { assert.ok(r17.includes('accepted'), r17); assert.ok(V.store.autoOff.headlight_off > 0); });
  V.store.secAt = 0; await tick(500);
  check('17s headlights off sent automatically, pending cleared', () => { assert.strictEqual(lastBody().command, 'headlight-off'); assert.ok(!V.store.autoOff.headlight_off); });
  V.store.cmdAt = 0; V.settings.light_off_min = 5;
  await cmd('headlight_on'); V.store.secAt = 0;
  await cmd('headlight_off');
  check('17t manual off cancels the pending auto-off', () => { assert.ok(!V.store.autoOff.headlight_off); assert.ok(!(V.d.offTimers || {}).headlight_off); });
  V.store.cmdAt = 0; V.store.good.at = new Date(Date.now() - 3 * 3600000).toISOString();
  r17 = await cmd('horn');
  check('17u read 3 h old: normal command refused', () => assert.strictEqual(r17, 'ERR ' + EN.cmd.stale));
  V.store.good.at = new Date().toISOString(); V.store.block = V.d._loginKey(); V.store.secAt = 0; n17 = cloud.rcBodies.length;
  r17 = await cmd('lock');
  check('17v login blocked: even lock refused, nothing sent', () => { assert.strictEqual(r17, 'ERR ' + EN.warn.login); assert.strictEqual(cloud.rcBodies.length, n17); });
  V.store.block = null; V.store.secAt = 0; V.store.tokens.expMs = Date.now() - 1000; const p17 = cloud.pwSends;
  r17 = await cmd('lock');
  check('17w old token: renewed without the password, lock sent', () => { assert.ok(r17.includes('confirmed'), r17); assert.strictEqual(cloud.pwSends, p17); });
  check('17x every POST is a command path; every remote value is allowed', () => { cloud.calls.filter((c) => c.startsWith('POST /v')).forEach((c) => assert.ok(COMMAND_PATHS.includes(c.slice(5)), c));
    cloud.rcBodies.filter((b) => b.beepCount !== undefined).forEach((b) => assert.ok(REMOTE_COMMANDS.includes(b.command), b.command)); });
  check('17x only allowed GET data paths (no wake / refresh path)', () => cloud.calls.filter((c) => c.startsWith('GET /v')).forEach((c) => assert.ok(DATA_PATHS.includes(c.slice(4)), c)));
  check('17y every command key has a name text; dropdown ids are commands', () => { const card = manifest.flow.actions.find((a) => a.id === 'car_command');
    card.args.find((a) => a.name === 'command').values.forEach((v) => tr('cmd.name.' + v.id, {})); });
  V.store.cmdAt = 0; V.store.cmdDay = null; V.settings.secure_gap_s = 60; V.store.secAt = Date.now() - 30000;
  r17 = await cmd('lock');
  check('17y2 setting secure_gap_s 60: lock 30 s after the last refused', () => assert.ok(r17.includes('60 seconds'), r17));
  V.settings.secure_gap_s = 20;
  check('17y command_done tokens', () => assert.deepStrictEqual(manifest.flow.triggers.find((t) => t.id === 'command_done').tokens.map((t) => t.name), ['command', 'ok', 'result']));
  // 17z - hybrid (car list says not electric): no electric GET, read OK, battery empty (never 0 % in the capability)
  cloud.hybrid2 = true; const el0 = cloud.calls.filter((c) => c === 'GET /v1/vehicle/electric/status').length;
  const W = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'w@example.com', password: 'pw1', vin: 'VIN2' } });
  const r17z = await W.d.read('test');
  check('17z hybrid: read OK without electric status, battery empty', () => { assert.strictEqual(r17z.ok, true); assert.strictEqual(cloud.calls.filter((c) => c === 'GET /v1/vehicle/electric/status').length, el0);
    assert.strictEqual(W.d.getCapabilityValue('measure_battery'), null); assert.strictEqual(W.store.good.electric, false); });
  W.d.cmdPollMs = 20; W.d.cmdConfirmMs = 400;
  let r17h = null; try { r17h = await W.d.carCommand('horn', {}); } catch (e) { r17h = 'ERR ' + e.message; }
  check('17z hybrid: commands work without a battery %', () => assert.ok(String(r17h).includes('accepted'), r17h));
  W.store.good.chargingStatus = null;
  const rph = await (async () => { try { await W.d.preheatCommand('start', { tempC: 21 }); return 'ok'; } catch (e) { return e.message; } })();
  check('17z hybrid: pre-heat not refused for "0 %" (review S4)', () => assert.strictEqual(rph, 'ok'));
  const tW = homey.fired.car_read.filter((x) => x).pop();
  check('17z hybrid: trigger battery_known false (review S5)', () => assert.strictEqual(tW.battery_known, false));
  cloud.hybrid2 = false;

  // 18 - review fixes 30 Nov
  V.settings.cmd_daily_max = 50; V.store.cmdDay = null; V.store.cmdAt = 0; V.store.secAt = 0; V.settings.light_off_min = 5;
  const n18 = cloud.rcBodies.length;
  const many = await Promise.all([1, 2, 3, 4, 5].map(() => cmd('horn')));
  check('18a B1: five horns at once = ONE sent, four refused by the gap', () => { assert.strictEqual(cloud.rcBodies.length - n18, 1);
    assert.strictEqual(many.filter((x) => String(x).includes('accepted')).length, 1); });
  V.store.secAt = 0; const n18b = cloud.rcBodies.length;
  await Promise.all([1, 2, 3].map(() => cmd('trunk_lock')));
  check('18b B1: three tailgate locks at once = ONE sent (lock / off gap)', () => assert.strictEqual(cloud.rcBodies.length - n18b, 1));
  V.store.cmdAt = 0; V.store.autoOff = {}; await cmd('hazard_on'); V.store.cmdAt = 0; await cmd('headlight_on');
  check('18c S2 (v1.4.2): hazard + headlights = only the headlights get an off', () => { assert.ok(!V.store.autoOff.hazard_off); assert.ok(V.store.autoOff.headlight_off > 0); });
  V.store.secAt = Date.now(); V.settings.secure_gap_s = 5; V.d._clearOff('headlight_off');
  await V.d._runOff('headlight_off');
  check('18d S1: off refused by the app (gap) = tried again later, nothing sent, still pending', () => { assert.ok(V.store.autoOff.headlight_off > 0); assert.ok(V.d.offTimers.headlight_off); });
  V.d._clearOff('headlight_off'); V.store.secAt = 0; cloud.rcMode = '40006';
  await V.d._runOff('headlight_off'); V.d._clearOff('headlight_off'); V.store.secAt = 0;
  await V.d._runOff('headlight_off');
  check('18e S1: off refused by Toyota twice = warning, pending dropped', () => { assert.ok(!V.store.autoOff.headlight_off); assert.ok(V.warn.text && V.warn.text.includes('Headlights off'), V.warn.text); assert.strictEqual(V.store.offWarn, true); });
  cloud.rcMode = 'ok'; V.store.triedAt = 0; await V.d.read('test');
  check('18e S1: the warning stays after a good read', () => assert.ok(V.warn.text && V.warn.text.includes('Headlights off')));
  V.store.secAt = 0; await cmd('headlight_off');
  check('18e S1: a working off clears the warning', () => { assert.strictEqual(V.warn.text, null); assert.strictEqual(V.store.offWarn, false); });
  V.store.offWarn = true; V.store.offWarnAt = Date.now() - 120000; await V.d.setWarning('Hazard lights off test'); V.store.triedAt = 0; await V.d.read('test');
  check('18f v1.3.2: the next good read a minute later drops the warning (shown once)', () => { assert.strictEqual(V.warn.text, null); assert.strictEqual(V.store.offWarn, false); });
  V.d._clearOff('headlight_off'); V.store.autoOff = {};
  V.store.cmdAt = 0; cloud.phMode = 'ok';
  const netReq = async (o) => { if (o.url.includes('/remote/command')) { cloud.rcBodies.push(JSON.parse(o.body)); const e = new Error('Toyota: no answer'); e.code = 'net'; throw e; } return request(o); };
  V.d.request = netReq; r17 = await cmd('headlight_on'); V.d.request = request;
  check('18f S3: no answer to headlights ON = auto-off armed anyway', () => { assert.ok(r17.startsWith('ERR'), r17); assert.ok(V.store.autoOff.headlight_off > 0); });
  V.d._clearOff('headlight_off'); V.store.autoOff = {};
  const savedStatus = cloud.status; cloud.status = { doors: { driver: { openStatus: { status: 'close' } } }, lastUpdateTimestamp: new Date().toISOString() };
  V.store.good.locked = null; V.store.secAt = 0;
  r17 = await cmd('lock');
  check('18g S6: car without a lock state: lock = accepted, no waiting', () => assert.ok(r17.includes('accepted'), r17));
  cloud.status = savedStatus; V.store.good.locked = false; V.store.secAt = 0; cloud.rcFlip = false; cloud.statusHttp = 429;
  r17 = await cmd('lock');
  check('18h S7: 429 while confirming = not confirmed + slowed', () => { assert.ok(r17.includes('did not report'), r17); assert.ok(V.store.slowUntil > Date.now()); });
  cloud.statusHttp = 200; cloud.rcFlip = true; V.store.slowUntil = 0; V.store.cmdAt = 0; const day18 = JSON.stringify(V.store.cmdDay);
  r17 = await cmd('charge_timer', { reservation: { day: 'MONDAY', chargeType: 'startEnd', start: '01:30', end: '' } });
  check('18i S8: wrong charge time refused and NOT counted', () => { assert.strictEqual(r17, 'ERR ' + EN.cmd.badtime); assert.strictEqual(JSON.stringify(V.store.cmdDay), day18); assert.strictEqual(V.store.cmdAt, 0); });
  V.settings.preheat_stop_window_min = 5; V.store.good.preheatRunning = false; V.store.phStartAt = Date.now() - 10 * 60000; V.store.secAt = 0;
  const rps = await (async () => { try { await V.d.preheatCommand('stop', {}); return 'ok'; } catch (e) { return e.message; } })();
  check('18j setting preheat_stop_window_min 5: stop 10 min after a start refused', () => assert.strictEqual(rps, EN.ph.notrunning));
  V.settings.cmd_busy_wait_s = 0; V.d.busy = true; V.store.secAt = 0;
  r17 = await cmd('lock'); V.d.busy = false;
  check('18k setting cmd_busy_wait_s 0: busy = refused at once', () => assert.strictEqual(r17, 'ERR ' + EN.read.busy));
  V.settings.cmd_busy_wait_s = 20;
  const D18 = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'v@example.com', password: 'pw1', vin: 'VIN1' }, store: { autoOff: { headlight_off: Date.now() - 1000, hazard_off: Date.now() - 1000 } } });
  check('18l auto-off re-armed at start from the store', () => assert.ok(D18.d.offTimers && 'headlight_off' in D18.d.offTimers)); // fake timer id is 0 during onInit
  check('18l v1.4.2: a hazard_off left by 1.4.1 is not re-armed', () => assert.ok(!('hazard_off' in D18.d.offTimers)));
  D18.d._stop();

  // 19 - v1.4: EV charging state, low-battery alarm, language
  const ET = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'locales', 'et.json'), 'utf8')); // Estonian texts
  const keysOf = (o, pre) => Object.keys(o).reduce((a, k) => (typeof o[k] === 'object' ? a.concat(keysOf(o[k], pre + k + '.')) : a.concat(pre + k)), []);
  check('19a et.json has every English text, same placeholders', () => { keysOf(EN, '').forEach((k) => {
    const e = k.split('.').reduce((o, x) => o[x], EN); const t = k.split('.').reduce((o, x) => (o ? o[x] : undefined), ET);
    assert.ok(typeof t === 'string', 'et missing ' + k);
    assert.deepStrictEqual((t.match(/__[a-z]+__/g) || []).sort(), (e.match(/__[a-z]+__/g) || []).sort(), 'placeholders ' + k); }); });
  check('19b charging word -> Homey EV state', () => {
    const m = { charging: 'plugged_in_charging', none: null, '': null, chargeComplete: 'plugged_in', waiting: 'plugged_in_paused', scheduled: 'plugged_in_paused', plugged: 'plugged_in', unplugged: 'plugged_out', 'not charging': null, 'not connected': 'plugged_out', 'not plugged in': 'plugged_out', 'plugged out': 'plugged_out' };
    Object.keys(m).forEach((w) => assert.strictEqual(V.d._evState(w), m[w], w)); });
  V.caps.alarm_battery = false; V.settings.low_battery_pct = 10;
  check('19c low battery: 9 % on, 10 % off, hybrid null, 0 = never', () => { assert.strictEqual(V.d._lowAlarm(9), true); assert.strictEqual(V.d._lowAlarm(10), false); assert.strictEqual(V.d._lowAlarm(null), null); V.settings.low_battery_pct = 0; assert.strictEqual(V.d._lowAlarm(3), false); V.settings.low_battery_pct = 10; });
  V.caps.alarm_battery = true;
  check('19d low battery stays on at 11 %, off at 12 % (2 % hysteresis)', () => { assert.strictEqual(V.d._lowAlarm(11), true); assert.strictEqual(V.d._lowAlarm(12), false); });
  V.caps.alarm_battery = false; V.caps.measure_battery = 25;
  await V.d.onSettings({ newSettings: { low_battery_pct: 30 }, changedKeys: ['low_battery_pct'] });
  check('19e setting raised to 30 % with 25 %: alarm on at once', () => assert.strictEqual(V.caps.alarm_battery, true));
  await V.d.onSettings({ newSettings: { low_battery_pct: 10 }, changedKeys: ['low_battery_pct'] });
  check('19f setting back to 10 %: alarm off at once', () => assert.strictEqual(V.caps.alarm_battery, false));
  V.caps.alarm_battery = true; V.caps.measure_battery = 11;
  await V.d.onSettings({ newSettings: { low_battery_pct: 10 }, changedKeys: ['low_battery_pct'] });
  check('19f2 review #5: limit lowered to 10 % with 11 %: off at once (no hysteresis)', () => assert.strictEqual(V.caps.alarm_battery, false));
  V.caps.measure_battery = 25;
  V.store.tokens = V.store.tokens || {}; cloud.charging = 'charging'; V.store.triedAt = 0; V.store.lastAt = 0;
  await V.d.read('test');
  check('19g read while charging: ev_charging_state = plugged_in_charging, alarm_battery set', () => { assert.strictEqual(V.caps.ev_charging_state, 'plugged_in_charging'); assert.ok(V.caps.alarm_battery === true || V.caps.alarm_battery === false); });
  cloud.charging = 'none'; await V.d.read('test');
  check('19h read with "none": ev_charging_state empty (not unplugged)', () => assert.strictEqual(V.caps.ev_charging_state, null));
  V.settings.language = 'et';
  check('19i language et: Estonian text with placeholder', () => assert.strictEqual(V.d._t('cmd.gap', { min: 1 }), ET.cmd.gap.replace('__min__', '1')));
  V.settings.language = 'auto'; FAKE.lang = 'et';
  check('19j auto + Homey in Estonian = Estonian', () => assert.strictEqual(V.d._t('read.closed'), ET.read.closed));
  FAKE.lang = 'nl';
  check('19k auto + Homey in Dutch (no nl file) = English', () => assert.strictEqual(V.d._t('read.closed'), EN.read.closed));
  V.settings.language = 'en'; FAKE.lang = 'et';
  check('19l en chosen on an Estonian Homey = English', () => assert.strictEqual(V.d._t('read.closed'), EN.read.closed));
  check('19m missing key never throws', () => assert.strictEqual(V.d._t('no.such.key'), 'no.such.key'));
  V.settings.language = 'et'; V.store.cmdAt = Date.now(); V.store.secAt = 0;
  r17 = await cmd('horn');
  check('19n Flow refusal comes in Estonian', () => assert.ok(r17.startsWith('ERR ' + ET.cmd.gap.split('__')[0]), r17));
  V.settings.language = 'auto'; FAKE.lang = 'en'; V.store.cmdAt = 0;

  // 20 - v1.4 command record (owner 1 Dec: automated user test): Flow path, auto-off path, time-out, refused, API
  const lastRec = () => V.store.cmdLog[V.store.cmdLog.length - 1] || {};
  V.store.secAt = 0; V.store.secDay = null; V.store.cmdDay = null; cloud.rcFlip = true; cloud.rcMode = 'ok'; V.store.good.locked = false; V.store.good.at = new Date().toISOString();
  cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' };
  r17 = await cmd('lock');
  let rec20 = lastRec();
  check('20a Flow lock: record source flow, accepted, confirmed with times and seconds', () => { assert.ok(r17.includes('confirmed'), r17);
    assert.strictEqual(rec20.command, 'lock'); assert.strictEqual(rec20.source, 'flow'); assert.strictEqual(rec20.ok, true); assert.strictEqual(rec20.answer, 'accepted');
    assert.strictEqual(rec20.code, 'accepted'); assert.strictEqual(rec20.confirm, 'confirmed'); ['pressedAt', 'sentAt', 'answeredAt', 'confirmedAt', 'carReportAt', 'endedAt'].forEach((k) => assert.ok(rec20[k], k));
    assert.ok(rec20.seconds.pressedToSent >= 0 && rec20.seconds.sentToAnswer >= 0 && rec20.seconds.sentToConfirmed >= 0 && rec20.seconds.total >= rec20.seconds.sentToConfirmed, JSON.stringify(rec20.seconds)); });
  check('20a Last command shown (Flow, HH:MM)', () => assert.ok(/^Lock the car: confirmed by the car after \d+ s \(Flow, \d\d:\d\d\)$/.test(V.caps.toyota_last_command), V.caps.toyota_last_command));
  V.store.secAt = 0; cloud.rcFlip = false; cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' }; // car does not change
  r17 = await cmd('lock'); rec20 = lastRec();
  check('20b time-out: accepted, "not confirmed", no confirm time, ok false', () => { assert.strictEqual(rec20.answer, 'accepted'); assert.strictEqual(rec20.confirm, 'not confirmed');
    assert.strictEqual(rec20.confirmedAt, null); assert.strictEqual(rec20.ok, false); assert.ok(V.caps.toyota_last_command.includes('not confirmed by the car within'), V.caps.toyota_last_command); });
  cloud.rcFlip = true; V.store.cmdAt = 0; cloud.rcMode = '40006';
  r17 = await cmd('find'); rec20 = lastRec();
  check("20c refused by Toyota: answer refused + code with Toyota's own code, sent", () => { assert.strictEqual(rec20.answer, 'refused'); assert.strictEqual(rec20.code, 'http 400 CTP-REMOTE-40006');
    assert.ok(rec20.sentAt); assert.strictEqual(rec20.confirm, 'not checked'); assert.ok(V.caps.toyota_last_command.includes('refused by Toyota'), V.caps.toyota_last_command); });
  cloud.rcMode = 'ok'; V.settings.allow_open = false;
  r17 = await cmd('unlock'); rec20 = lastRec();
  check('20d refused by the app: not sent, no send time', () => { assert.strictEqual(rec20.answer, 'not sent'); assert.strictEqual(rec20.sentAt, null); assert.strictEqual(rec20.confirm, 'not sent');
    assert.ok(V.caps.toyota_last_command.includes('not sent, refused by the app'), V.caps.toyota_last_command); });
  V.settings.allow_open = true; V.store.cmdAt = 0;
  V.d.request = netReq; r17 = await cmd('horn'); V.d.request = request; rec20 = lastRec();
  check('20e no answer: answer "no answer", code net', () => { assert.strictEqual(rec20.answer, 'no answer'); assert.strictEqual(rec20.code, 'net'); });
  V.store.cmdAt = 0; V.store.secAt = 0; V.store.autoOff = {}; V.settings.light_off_min = 0.005;
  await cmd('headlight_on'); V.store.secAt = 0; await tick(500);
  rec20 = V.store.cmdLog.filter((x) => x.command === 'headlight_off').pop() || {};
  check('20f lights auto-off: record source auto', () => { assert.strictEqual(rec20.source, 'auto'); assert.strictEqual(rec20.answer, 'accepted'); });
  check('20f Last command names the automatic off', () => assert.ok(V.caps.toyota_last_command.includes('(automatic off,'), V.caps.toyota_last_command));
  V.settings.light_off_min = 5; V.store.phStartAt = 0; V.store.phDay = null; V.store.good.at = new Date().toISOString(); V.store.good.batteryPct = 64; cloud.phMode = 'ok';
  const r20g = await (async () => { try { await V.d.preheatCommand('start', { tempC: 21 }); return 'ok'; } catch (e) { return e.message; } })();
  rec20 = lastRec();
  check('20g pre-heat start (Flow): record with code 000000 + request number, not checked', () => { assert.strictEqual(r20g, 'ok');
    assert.strictEqual(rec20.command, 'preheat_start'); assert.strictEqual(rec20.code, '000000'); assert.strictEqual(rec20.requestNo, 'R1'); assert.strictEqual(rec20.confirm, 'not checked'); });
  for (let i = 0; i < 60; i += 1) await V.d._recEnd(V.d._recNew('horn', 'x', 'flow'), true, 'x');
  check('20h only the last 50 records kept', () => assert.strictEqual(V.store.cmdLog.length, 50));
  check('20i no login data in the records', () => { const j = JSON.stringify(V.store.cmdLog); assert.ok(!j.includes('pw1') && !j.includes('v@example.com')); });
  const App = require('../app.js'); const app20 = new App(); V.d.getName = () => 'Silver';
  app20.homey = { drivers: { getDriver: () => ({ getDevices: () => [V.d] }) }, manifest: { version: '1.4.0' } };
  const api20 = require('../api.js');
  const out20 = await api20.getCommands({ homey: { app: app20 }, query: { limit: '5' } });
  const all20 = await api20.getCommands({ homey: { app: app20 }, query: {} });
  check('20j API GET /commands: car name, limit 5, default 50, version', () => { assert.strictEqual(out20.cars[0].name, 'Silver'); assert.strictEqual(out20.cars[0].records.length, 5);
    assert.strictEqual(all20.cars[0].records.length, 50); assert.strictEqual(out20.version, '1.4.0'); });
  check('20k API route declared in app.json', () => assert.deepStrictEqual(manifest.api.getCommands, { method: 'GET', path: '/commands' }));
  check('20l every own capability except the v1.4.1 device-page buttons is read-only', () => Object.keys(manifest.capabilities).filter((k) => !k.startsWith('toyota_btn_')).forEach((k) => assert.strictEqual(manifest.capabilities[k].setable, false, k)));
  const r20m = await V.d._recEnd(null, true, 'x');
  check('20m a broken record never throws', () => assert.strictEqual(r20m, undefined));
  V.store.cmdAt = 0; cloud.rcMode = '429';
  await cmd('horn'); rec20 = lastRec(); cloud.rcMode = 'ok'; V.store.slowUntil = 0;
  check('20n 429: answer error, code rate, shown as failed', () => { assert.strictEqual(rec20.answer, 'error'); assert.ok(rec20.code.startsWith('rate'), rec20.code);
    assert.ok(V.caps.toyota_last_command.includes(': failed after'), V.caps.toyota_last_command); });
  V.store.cmdLog = [];
  await Promise.all([1, 2, 3].map(() => V.d._recEnd(V.d._recNew('horn', 'x', 'flow'), true, 'x')));
  check('20o three records at once: none lost', () => assert.strictEqual(V.store.cmdLog.length, 3));

  // 21 - v1.4.1 device-page buttons
  const press = async (k) => { try { await V.d.listeners['toyota_btn_' + k](true); return 'ok'; } catch (e) { return 'ERR ' + e.message; } };
  check('21a every button has a listener and a declared capability', () => ['lock', 'unlock', 'hazard_on', 'horn', 'buzzer', 'trunk_unlock', 'trunk_lock', 'charge_now', 'preheat_start', 'preheat_stop']
    .forEach((k) => { assert.ok(typeof V.d.listeners['toyota_btn_' + k] === 'function', k); assert.ok(drv.capabilities.includes('toyota_btn_' + k), k); }));
  check('21b tile not pressable: no onoff, every button uiQuickAction false + uiComponent button', () => { assert.ok(!drv.capabilities.includes('onoff'));
    drv.capabilities.filter((c) => c.startsWith('toyota_btn_')).forEach((c) => { const m = manifest.capabilities[c]; assert.strictEqual(m.uiQuickAction, false, c); assert.strictEqual(m.uiComponent, 'button', c); assert.strictEqual(m.setable, true, c); }); });
  check('21b battery % is still the first capability (tile value)', () => assert.strictEqual(drv.capabilities[0], 'measure_battery'));
  V.d.cmdConfirmMs = 400; V.store.cmdAt = 0; V.store.secAt = 0; V.store.secDay = null; V.store.cmdDay = null; V.store.good.at = new Date().toISOString(); V.store.good.locked = false; cloud.rcFlip = true; cloud.rcMode = 'ok';
  cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' };
  let b21 = await press('lock'); let rec21 = lastRec();
  check('21c lock button: door-lock sent, record source button, confirmed', () => { assert.strictEqual(b21, 'ok'); assert.strictEqual(lastBody().command, 'door-lock');
    assert.strictEqual(rec21.command, 'lock'); assert.strictEqual(rec21.source, 'button'); assert.strictEqual(rec21.confirm, 'confirmed'); assert.ok(V.caps.toyota_last_command.includes('(button,'), V.caps.toyota_last_command); });
  V.settings.allow_open = false; let n21 = cloud.rcBodies.length;
  b21 = await press('unlock'); rec21 = lastRec();
  check('21d unlock button with allow_open off: clear refusal thrown, nothing sent, recorded', () => { assert.ok(b21.includes("'Allow unlock and opening'"), b21); assert.strictEqual(cloud.rcBodies.length, n21);
    assert.strictEqual(rec21.source, 'button'); assert.strictEqual(rec21.answer, 'not sent'); });
  V.settings.allow_charge = false; b21 = await press('charge_now');
  check('21e charge now button with allow_charge off: refusal', () => assert.ok(b21.includes("'Allow charging commands'"), b21));
  b21 = await press('trunk_unlock');
  check('21f tailgate unlock button with allow_open off: refusal', () => assert.ok(b21.includes("'Allow unlock and opening'"), b21));
  const want21 = { horn: 'sound-horn', buzzer: 'buzzer-warning', hazard_on: 'hazard-on', trunk_lock: 'trunk-lock' };
  V.settings.light_off_min = 0; V.settings.cmd_gap_min = 0; V.settings.cmd_daily_max = 50;
  for (const k of Object.keys(want21)) {
    V.store.secAt = 0; V.store.cmdAt = 0; b21 = await press(k); rec21 = lastRec();
    check('21g ' + k + ' button -> ' + want21[k] + ', source button', () => { assert.strictEqual(b21, 'ok'); assert.strictEqual(lastBody().command, want21[k]); assert.strictEqual(rec21.command, k); assert.strictEqual(rec21.source, 'button'); });
  }
  V.settings.allow_open = true; V.store.cmdAt = 0; cloud.status = { doors: { driver: { lockStatus: { status: 'locked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' }; V.store.good.locked = true;
  b21 = await press('unlock');
  check('21h unlock button with allow_open on: door-unlock sent', () => { assert.strictEqual(b21, 'ok'); assert.strictEqual(lastBody().command, 'door-unlock'); assert.strictEqual(lastRec().source, 'button'); });
  V.settings.allow_charge = true; V.store.cmdAt = 0; cloud.charging = 'none';
  b21 = await press('charge_now');
  check('21i charge now button with allow_charge on: CHARGE_NOW sent', () => { assert.strictEqual(b21, 'ok'); assert.deepStrictEqual(lastBody(), { command: 'CHARGE_NOW' }); });
  V.store.phStartAt = 0; V.store.phDay = null; V.settings.button_preheat_temp = 23; const ph21 = cloud.phBodies.length;
  b21 = await press('preheat_start'); rec21 = lastRec();
  check('21j pre-heat start button: start at the setting 23 °C, source button', () => { assert.strictEqual(b21, 'ok'); assert.strictEqual(cloud.phBodies.length, ph21 + 1);
    assert.ok(JSON.stringify(cloud.phBodies[cloud.phBodies.length - 1]).includes('23'), JSON.stringify(cloud.phBodies[cloud.phBodies.length - 1])); assert.strictEqual(rec21.command, 'preheat_start'); assert.strictEqual(rec21.source, 'button'); });
  V.store.secAt = 0; V.store.good.preheatRunning = true;
  b21 = await press('preheat_stop');
  check('21k pre-heat stop button: stop sent, source button', () => { assert.strictEqual(b21, 'ok'); assert.deepStrictEqual(cloud.phBodies[cloud.phBodies.length - 1], { command: 'stop' }); assert.strictEqual(lastRec().source, 'button'); });
  V.d.cmdConfirmMs = 3000; V.store.secAt = 0; cloud.rcFlip = false; cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' }; V.store.good.locked = false;
  const t21 = Date.now(); V.d.btnWaitMs = 1000; b21 = await press('lock'); const took21 = Date.now() - t21;
  check('21l a long confirmation does not hold the press (returns after the button wait)', () => { assert.strictEqual(b21, 'ok'); assert.ok(took21 < 2500, took21); });
  await tick(3200); cloud.rcFlip = true; V.d.cmdConfirmMs = 400; V.settings.cmd_gap_min = 1; V.settings.light_off_min = 5; V.d.btnWaitMs = 0;
  check('21l ... and the record still ends "not confirmed"', () => assert.strictEqual(lastRec().confirm, 'not confirmed'));
  const n21m = cloud.rcBodies.length; await V.d.listeners.toyota_btn_horn(false);
  check('21m value false (API) does nothing', () => assert.strictEqual(cloud.rcBodies.length, n21m));
  V.d.busy = true; V.settings.cmd_busy_wait_s = 60; V.store.cmdAt = 0; const t21n = Date.now();
  const p21n = press('horn'); setTimeout(() => { V.d.busy = false; V.store.cmdAt = Date.now(); }, 1500); b21 = await p21n; // a read ends after 1.5 s, a command just ran
  check('21n busy at the press: the gap refusal still shows on the press (not ok)', () => { assert.ok(b21.startsWith('ERR') && b21.includes('less than'), b21); assert.ok(Date.now() - t21n < 8000); });
  V.settings.cmd_busy_wait_s = 20; V.store.cmdAt = 0;

  // 22 - v1.4.2 hazard lights have no off (Toyota EU CTP-REMOTE-40006); early confirmation reads
  V.store.secAt = 0; V.store.secDay = null; const n22 = cloud.rcBodies.length;
  r17 = await cmd('hazard_off'); let rec22 = lastRec();
  check('22a hazard off (old Flow): refused with the reason, nothing sent, recorded not sent, lock / off count untouched', () => {
    assert.strictEqual(r17, 'ERR ' + EN.cmd.nohazardoff); assert.strictEqual(cloud.rcBodies.length, n22); assert.strictEqual(rec22.answer, 'not sent'); assert.strictEqual(V.store.secDay, null); });
  V.store.cmdAt = 0; V.store.autoOff = {}; V.settings.light_off_min = 5;
  r17 = await cmd('hazard_on');
  check('22b hazard on: sent, no automatic off', () => { assert.ok(r17.includes('accepted'), r17); assert.strictEqual(lastBody().command, 'hazard-on'); assert.ok(!V.store.autoOff.hazard_off); assert.ok(!(V.d.offTimers || {}).hazard_off); });
  check('22c no hazard-off button: not declared, no listener, no Flow choice', () => { assert.ok(!drv.capabilities.includes('toyota_btn_hazard_off'));
    assert.ok(!V.d.listeners.toyota_btn_hazard_off); assert.ok(!manifest.capabilities.toyota_btn_hazard_off);
    const card = manifest.flow.actions.find((a) => a.id === 'car_command'); assert.ok(!card.args.find((x) => x.name === 'command').values.some((v) => v.id === 'hazard_off')); });
  check('22d an old device loses its hazard-off button at start', () => assert.ok(V.d.removed.includes('toyota_btn_hazard_off')));
  check('22e et text for the refusal', () => assert.ok(ET.cmd.nohazardoff && ET.cmd.nohazardoff.length > 20));
  V.d.cmdPollMs = 2000; V.d.cmdEarlyMs = [150, 300]; V.d.cmdConfirmMs = 5000; V.store.secAt = 0; V.store.good.locked = false; cloud.rcFlip = true;
  cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' };
  const t22 = Date.now(); r17 = await cmd('lock'); const took22 = Date.now() - t22;
  check('22f early confirmation read: lock confirmed at the first early check, well before the poll step', () => { assert.ok(r17.includes('confirmed'), r17); assert.ok(took22 < 1500, took22); });
  V.store.secAt = 0; cloud.rcFlip = false; cloud.status = { doors: { driver: { lockStatus: { status: 'unlocked' } } }, lastUpdateTimestamp: '2026-11-28T20:00:00Z' }; V.store.good.locked = false;
  V.d.cmdConfirmMs = 2500; let reads22 = 0; const rd22 = async (o) => { if (!o.url.includes('/remote/command')) reads22 += 1; return request(o); };
  V.d.request = rd22; r17 = await cmd('lock'); V.d.request = request;
  check('22g not confirmed: early checks + poll step + last check, ends not confirmed', () => { assert.ok(r17.includes('did not report'), r17); assert.ok(reads22 >= 3 && reads22 <= 8, reads22); });
  cloud.rcFlip = true; V.d.cmdPollMs = 20; V.d.cmdEarlyMs = null; V.d.cmdConfirmMs = 400;

  // 23 - v1.4.5 fuel level, range on fuel, warning lights (hybrid / petrol); electric car unchanged
  cloud.fuelKm = 300; cloud.warn = 1; const c23 = cloud.calls.length;    // an EV sending distanceToEmpty + a warning count
  A.store.triedAt = 0; await A.d.read('test');
  check('23a electric car: no fuel capabilities added, even with distanceToEmpty + warning count', () => { assert.deepStrictEqual(A.d.added, []); assert.ok(!A.store.fuelCar);
    FUEL_CAPS.forEach((k) => assert.strictEqual(A.d.getCapabilityValue(k), null, k)); });
  check('23b no new data path (same reads)', () => cloud.calls.slice(c23).filter((c) => c.startsWith('GET /v')).forEach((c) => assert.ok(DATA_PATHS.includes(c.slice(4)), c)));
  cloud.hybrid2 = true; cloud.fuel = 45; cloud.fuelKm = 380; cloud.warn = 0;
  const HY = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'h@example.com', password: 'pw1', vin: 'VIN2' } });
  const r23 = await HY.d.read('test'); const nFb = homey.fired.fuel_below.length;
  check('23c hybrid: read OK, three capabilities added', () => { assert.strictEqual(r23.ok, true); assert.deepStrictEqual(HY.d.added.slice().sort(), FUEL_CAPS.slice().sort()); assert.strictEqual(HY.store.fuelCar, true); });
  check('23d hybrid: fuel 45 %, 380 km on fuel, 0 warning lights', () => { assert.strictEqual(HY.caps.toyota_fuel, 45); assert.strictEqual(HY.caps.toyota_fuel_range, 380); assert.strictEqual(HY.caps.toyota_warnings, 0); });
  check('23e first read: no "dropped below" (no earlier level)', () => assert.strictEqual(nFb, 0));
  cloud.fuel = 18; cloud.fuelKm = 150; cloud.warn = 2; await HY.d.read('test');
  const fb = homey.fired.fuel_below[homey.fired.fuel_below.length - 1] || {};
  check('23f drop 45 -> 18: trigger fired once with token fuel 18 and both levels', () => { assert.strictEqual(homey.fired.fuel_below.length, 1);
    assert.deepStrictEqual(fb.tokens, { fuel: 18 }); assert.deepStrictEqual(fb.state, { prev: 45, now: 18 }); });
  const run = homey.runs.fuel_below;
  const rl = [await run({ level: 20 }, fb.state), await run({ level: 10 }, fb.state), await run({ level: 50 }, fb.state), await run({ level: 'x' }, fb.state)];
  check('23g run listener: limit 20 yes, 10 no, 50 no (was already below), not a number no', () => assert.deepStrictEqual(rl, [true, false, false, false]));
  check('23h values updated: 18 %, 150 km, 2 warning lights', () => { assert.strictEqual(HY.caps.toyota_fuel, 18); assert.strictEqual(HY.caps.toyota_fuel_range, 150); assert.strictEqual(HY.caps.toyota_warnings, 2); });
  const lib23 = createToyota({ username: 'u', password: 'pw1', vin: 'VIN2', request: async (o) => { const r = await request(o); // plug-in hybrid: telemetry also has a battery %
    if (o.url.includes('/v3/telemetry')) { const j = JSON.parse(r.text); j.payload.batteryLevel = 70; return { ...r, text: JSON.stringify(j) }; } return r; } });
  const r23p = await lib23.readElectric();
  check('23n plug-in hybrid without fuelRange: telemetry distanceToEmpty (fuel + battery) not shown as range on fuel', () => { assert.strictEqual(r23p.fuelPct, 18); assert.strictEqual(r23p.fuelRangeKm, null); });
  cloud.fuel = null; cloud.fuelKm = null; cloud.warn = null; await HY.d.read('test');
  check('23i a read without fuel values keeps the last known, no trigger, nothing removed', () => { assert.strictEqual(HY.caps.toyota_fuel, 18); assert.strictEqual(HY.caps.toyota_fuel_range, 150);
    assert.strictEqual(HY.caps.toyota_warnings, 2); assert.strictEqual(homey.fired.fuel_below.length, 1); assert.deepStrictEqual(HY.d.removed.filter((k) => FUEL_CAPS.includes(k)), []); });
  cloud.fuel = 25; await HY.d.read('test');
  check('23j a rise fires nothing', () => assert.strictEqual(homey.fired.fuel_below.length, 1));
  check('23k manifest: capabilities English, Insights on, not on the driver list (added per car)', () => FUEL_CAPS.forEach((k) => { const c = manifest.capabilities[k];
    assert.ok(c && c.insights === true, k); assert.deepStrictEqual(Object.keys(c.title), ['en']); assert.ok(!/[()]/.test(c.title.en), k); assert.ok(!drv.capabilities.includes(k), k); }));
  check('23l manifest: fuel cards only for cars with the capability', () => ['toyota_fuel_changed', 'fuel_below', 'toyota_fuel_range_changed', 'toyota_warnings_changed'].forEach((id) => {
    const t = manifest.flow.triggers.find((x) => x.id === id); assert.ok(t, id); assert.ok(/capabilities=toyota_(fuel|fuel_range|warnings)/.test(t.args.find((a) => a.type === 'device').filter), id); }));
  check('23m car_read tokens: 19 + 3 of v1.6.0 + 2 of v1.7.0 (charging speed / power estimate)', () => assert.strictEqual(tokenDefs.length, 24));
  cloud.hybrid2 = false; cloud.fuel = null; cloud.fuelKm = null; cloud.warn = null;

  // 24 - v1.5.0 tokens only, no password kept
  // 24a older device with password + its own tokens: moves over at start, password emptied, reads without a password
  const OLDp = { data: { id: 'VIN1' }, settings: { username: 'o@example.com', password: 'pw1', vin: 'VIN1' } };
  const O1 = await makeDevice(homey, driver, OLDp);           // first start: no tokens yet (old way)
  const p24 = cloud.pwSends; await O1.d.read('test');
  check('24a older device without tokens: one password login, then moved over (password emptied, loginId)', () => { assert.strictEqual(cloud.pwSends - p24, 1);
    assert.strictEqual(O1.settings.password, ''); assert.ok(O1.store.loginId); assert.strictEqual(O1.store.tokensKey, O1.d._loginKey()); });
  O1.store.triedAt = 0; O1.store.tokens.expMs = 0; const p24b = cloud.pwSends; const r24b = await O1.d.read('test');
  check('24b after the move: renewal with the refresh token, no password', () => { assert.strictEqual(r24b.ok, true); assert.strictEqual(cloud.pwSends, p24b); });
  // 24c an older device that already has its tokens moves over in onInit
  const legacy = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'l@example.com', password: 'pw1', vin: 'VIN1' } });
  await legacy.d.read('test');                               // tokens of the old way (moves too - undo that to test onInit)
  const keepTok = legacy.store.tokens; const salt = legacy.store.salt;
  const O2 = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'l@example.com', password: 'pw1', vin: 'VIN1' }, store: { salt, tokens: keepTok } });
  O2.store.tokensKey = O2.d._loginKey(); delete O2.store.loginId; await O2.d._moveToTokens();
  check('24c onInit move: tokens kept, password emptied, key without the password', () => { assert.strictEqual(O2.settings.password, ''); assert.ok(O2.store.loginId);
    assert.strictEqual(O2.store.tokens, keepTok); assert.strictEqual(O2.store.tokensKey, O2.d._loginKey()); });
  // 24d password setting already gone (Homey dropped it) but tokens kept: still moves over
  const O3 = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'l@example.com', vin: 'VIN1' }, store: { salt, tokens: { ...keepTok }, tokensKey: 'x' } });
  check('24d no password, own tokens: moved over, no warning', () => { assert.ok(O3.store.loginId); assert.strictEqual(O3.warn.text, null); assert.ok(O3.d._hasLogin()); });
  // 24e no password and no tokens: warning to log in again, no call
  const O4 = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'n@example.com', vin: 'VIN1' } });
  const c24e = cloud.calls.length; O4.d.maybeRead('timer'); await tick();
  check('24e nothing to log in with: Repair warning, no call', () => { assert.strictEqual(O4.warn.text, EN.warn.relogin); assert.strictEqual(cloud.calls.length, c24e); });
  // 24f refresh refused: relogin, no password, block + warning, next tick sends nothing
  O1.store.triedAt = 0; O1.store.tokens.expMs = 0; cloud.refreshFail = true; const p24f = cloud.pwSends; const f24 = homey.fired.read_failed.length;
  const r24f = await O1.d.read('test');
  check('24f refresh refused: code relogin, no password sent, warning, read_failed "log in again"', () => { assert.strictEqual(r24f.code, 'relogin'); assert.strictEqual(cloud.pwSends, p24f);
    assert.strictEqual(O1.warn.text, EN.warn.relogin); assert.strictEqual(homey.fired.read_failed[f24].reason, EN.why.relogin); assert.strictEqual(O1.store.block, O1.d._loginKey()); });
  cloud.refreshFail = false; O1.store.triedAt = 0; const c24f = cloud.calls.length; O1.d.maybeRead('timer'); await tick();
  check('24f blocked until Repair: no call', () => assert.strictEqual(cloud.calls.length, c24f));
  let e24 = null; try { await O1.d.carCommand('lock', {}); } catch (x) { e24 = x; }
  check('24f a command is refused with the "needs a new login" text (review)', () => assert.ok(e24 && e24.message === EN.warn.relogin, e24 && e24.message));
  // 24g refresh server error without a password: 'auth', tokens kept (no Repair needed)
  const O5 = await makeDevice(homey, driver, list[0]); O5.store.tokens = { ...A.store.tokens, expMs: 0 }; O5.store.tokensKey = O5.d._loginKey();
  cloud.refresh500 = true; const r24g = await O5.d.read('test'); cloud.refresh500 = false;
  check('24g refresh server error: auth, tokens kept, no block', () => { assert.strictEqual(r24g.code, 'auth'); assert.ok(O5.store.tokens && O5.store.tokens.refreshToken); assert.ok(!O5.store.block); });
  // 24h Repair: wrong password = false, car not on the account = reason, good = car + other car of the account fixed
  const E2 = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'o@example.com', vin: 'VIN2' }, store: { loginId: 'x', block: 'y' } }); // other car, also needs a login
  E2.store.block = E2.d._loginKey(); E2.d.loginGen = 0;
  const rh = {}; await driver.onRepair({ setHandler: (n, fn) => { rh[n] = fn; } }, O1.d);
  const rBad = await rh.login({ username: 'o@example.com', password: 'nope' });
  check('24h Repair wrong password = false, still blocked', () => { assert.strictEqual(rBad, false); assert.strictEqual(O1.store.block, O1.d._loginKey()); });
  const NV = await makeDevice(homey, driver, { data: { id: 'VIN9' }, settings: { username: 'o@example.com', vin: 'VIN9' } });
  const rh9 = {}; await driver.onRepair({ setHandler: (n, fn) => { rh9[n] = fn; } }, NV.d);
  let e24h = null; try { await rh9.login({ username: 'o@example.com', password: 'pw1' }); } catch (x) { e24h = x; }
  check('24h Repair of a car not on the account = reason', () => assert.strictEqual(e24h && e24h.message, EN.pair.wrong_car));
  ALL.splice(ALL.indexOf(NV.d), 1);
  const oldId = O1.store.loginId; cloud.rtJwt = true;
  const rOk = await rh.login({ username: ' o@example.com ', password: 'pw1' }); cloud.rtJwt = false;
  check('24h Repair good: new login id, block lifted, warning gone, tokens kept, no password stored', () => { assert.strictEqual(rOk, true); assert.notStrictEqual(O1.store.loginId, oldId);
    assert.ok(!O1.store.block); assert.strictEqual(O1.warn.text, null); assert.ok(O1.store.tokens.refreshToken); assert.ok(!JSON.stringify([O1.store, O1.settings]).includes('pw1')); });
  check('24h Repair also fixed the other car of the account with its OWN tokens', () => { assert.ok(!E2.store.block); assert.strictEqual(E2.warn.text, null);
    assert.notStrictEqual(E2.store.tokens.refreshToken, O1.store.tokens.refreshToken); assert.strictEqual(E2.store.tokensKey, E2.d._loginKey()); });
  check('24h refresh-token end time noted (JWT exp)', () => { assert.strictEqual(O1.store.rtExpLogged, 2000000000 * 1000); assert.strictEqual(O1.store.tokens.refreshExpMs, 2000000000 * 1000); });
  await tick(3100);
  check('24h read 3 s after Repair works', () => assert.strictEqual(O1.store.last.ok, true));
  // 24i a Repair during a running read: the read's old tokens never overwrite the Repair's
  const slowReq = async (o) => { if (o.url.includes('/electric/status')) await tick(80); return request(o); };
  O1.d.request = slowReq; O1.store.triedAt = 0; const running = O1.d.read('test'); await tick(20);
  await O1.d.relogged('o@example.com', { accessToken: 'NEW', refreshToken: 'RNEW', uuid: 'U1', expMs: Date.now() + 3600000 });
  await running; O1.d.request = request;
  check('24i Repair during a read: the Repair tokens stay', () => { assert.strictEqual(O1.store.tokens.refreshToken, 'RNEW'); assert.strictEqual(O1.store.tokensKey, O1.d._loginKey()); });
  check('24j manifest: no password setting, Repair view = login_credentials', () => { const ids = []; (drv.settings || []).forEach((g) => (g.children || [g]).forEach((c) => ids.push(c.id)));
    assert.ok(!ids.includes('password')); assert.ok(ids.includes('username')); assert.strictEqual(drv.repair[0].template, 'login_credentials'); });
  // 24l review: pairing - a second list_devices call sends no password; a failed extra login stops the others
  const all24 = driver.getDevices; driver.getDevices = () => [];   // v1.7.0: no cars added yet (else the account's cars are hidden)
  const pairOnce = {}; await driver.onPair({ setHandler: (n, fn) => { pairOnce[n] = fn; } });
  await pairOnce.login({ username: 'user@example.com', password: 'pw1' }); await pairOnce.list_devices(); const p24l = cloud.pwSends;
  await pairOnce.list_devices();
  check('24l second list_devices call: no password sent', () => assert.strictEqual(cloud.pwSends, p24l));
  const pairFail = {}; await driver.onPair({ setHandler: (n, fn) => { pairFail[n] = fn; } });
  await pairFail.login({ username: 'user@example.com', password: 'pw1' }); cloud.pass = 'changed'; const p24m = cloud.pwSends;
  const l24m = await pairFail.list_devices(); cloud.pass = 'pw1'; driver.getDevices = all24;
  check('24m failed extra login: password sent once, the car gets no tokens', () => { assert.strictEqual(cloud.pwSends - p24m, 1); assert.ok(!l24m[1].store.pairTokens); });
  // 24n review: a moved device never hands its password to the client, even when emptying it failed
  O1.settings.password = 'pw1';
  check('24n loginId set: no password for the client', () => assert.strictEqual(O1.d._pw(), ''));
  O1.settings.password = '';

  // 26 - v1.7.0 one car on two MyToyota accounts (e.g. two people sharing a car)
  const all26 = driver.getDevices;
  const OLD = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'user1@example.com', vin: 'VIN1' } }); // pre-1.7 device: id = VIN
  driver.getDevices = () => [OLD.d];
  const p26 = {}; await driver.onPair({ setHandler: (n, fn) => { p26[n] = fn; } });
  await p26.login({ username: 'User1@example.com', password: 'pw1' }); const l26 = await p26.list_devices();
  check('26a same account: a car it already has (old VIN id) is not offered again', () => { assert.ok(!l26.some((x) => x.data.vin === 'VIN1')); assert.ok(l26.some((x) => x.data.vin === 'VIN2')); });
  const q26 = {}; await driver.onPair({ setHandler: (n, fn) => { q26[n] = fn; } });
  await q26.login({ username: 'user2@example.com', password: 'pw1' }); const m26 = await q26.list_devices();
  const W26 = m26.find((x) => x.data.vin === 'VIN1');
  check('26b other account: the same car is offered, with its own id', () => { assert.ok(W26); assert.notStrictEqual(W26.data.id, 'VIN1'); assert.notStrictEqual(W26.data.id, l26[0].data.id); });
  const OTHER = await makeDevice(homey, driver, W26); OTHER.store.loginId = 'w1'; const wTok = JSON.stringify(OTHER.store.tokens || null);
  driver.getDevices = () => [OLD.d, OTHER.d];
  const r26 = {}; await driver.onRepair({ setHandler: (n, fn) => { r26[n] = fn; } }, OLD.d);
  const ok26 = await r26.login({ username: 'user1@example.com', password: 'pw1' });
  check('26c Repair of one person\'s device never touches the other person\'s device of the same car', () => { assert.strictEqual(ok26, true); assert.strictEqual(JSON.stringify(OTHER.store.tokens || null), wTok); assert.strictEqual(OTHER.store.loginId, 'w1'); });
  check('26d a 1.7 device reads with its VIN (data.vin), not its id', () => assert.strictEqual(OTHER.d._vin(), 'VIN1'));
  const r26b = {}; await driver.onRepair({ setHandler: (n, fn) => { r26b[n] = fn; } }, OLD.d); let e26e = null;
  try { await r26b.login({ username: 'user2@example.com', password: 'pw1' }); } catch (x) { e26e = x; }
  check('26e Repair to an e-mail that already has this car is refused (review: no duplicate)', () => { assert.strictEqual(e26e && e26e.message, EN.pair.dup_car); assert.strictEqual(OLD.settings.username, 'user1@example.com'); });
  const OLD2 = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'user1@example.com', vin: 'VIN2' } }); driver.getDevices = () => [OLD.d, OLD2.d];
  const p26f = {}; await driver.onPair({ setHandler: (n, fn) => { p26f[n] = fn; } }); const pw26 = cloud.pwSends; let e26f = null;
  try { await p26f.login({ username: 'user1@example.com', password: 'pw1' }); } catch (x) { e26f = x; }
  check('26f every car already added: clear message, only the one check login sent', () => { assert.strictEqual(e26f && e26f.message, EN.pair.all_added); assert.strictEqual(cloud.pwSends - pw26, 1); });
  ALL.splice(ALL.indexOf(OLD2.d), 1);
  driver.getDevices = all26;

  // 27 - v1.7.0 opt-in: fresh data (wakes the car), charging speed estimate, trips
  const F27 = await makeDevice(homey, driver, list[0]); F27.d.freshWaitMs = 200;
  F27.store.tokens = { ...A.store.tokens }; F27.store.tokensKey = F27.d._loginKey();
  cloud.elAt = new Date().toISOString(); F27.store.triedAt = 0; await F27.d.read('test'); const rt0 = cloud.realtime || 0;
  let e27 = null; try { await F27.d.carCommand('fresh_data', {}); } catch (x) { e27 = x; }
  check('27a fresh data refused while "Allow waking" is off (default) - nothing sent', () => { assert.ok(e27); assert.strictEqual(e27.message, EN.cmd.gate.allow_wake.replace('__cmd__', EN.cmd.name.fresh_data)); assert.strictEqual(cloud.realtime || 0, rt0); });
  F27.settings.allow_wake = true; F27.store.cmdAt = 0; const day27 = F27.store.cmdDay ? Number(F27.store.cmdDay.n) : 0; const at27 = F27.store.last.at;
  const r27 = await F27.d.carCommand('fresh_data', {});
  check('27b allowed: ONE realtime POST without a body, counted as a command, text says it reads in 30 s', () => { assert.strictEqual(cloud.realtime - rt0, 1); assert.strictEqual(cloud.rtBody, ''); assert.strictEqual(r27, EN.cmd.fresh); assert.strictEqual(Number(F27.store.cmdDay.n), day27 + 1); });
  await tick(400);
  check('27c the app reads the car after the wait', () => assert.notStrictEqual(F27.store.last.at, at27));
  let e27d = null; try { await F27.d.carCommand('fresh_data', {}); } catch (x) { e27d = x; }
  check('27d a second request within 15 min is refused, also with command gap 0 (review: Flow loop)', () => { assert.ok(e27d); assert.strictEqual(cloud.realtime - rt0, 1); });
  F27.settings.cmd_gap_min = 0; F27.store.cmdAt = 0; let e27d2 = null; try { await F27.d.carCommand('fresh_data', {}); } catch (x) { e27d2 = x; }
  check('27d2 gap 0: still refused with the 15-min text', () => { assert.strictEqual(e27d2 && e27d2.message, EN.cmd.freshgap.replace('__cmd__', EN.cmd.name.fresh_data).replace('__min__', '15')); assert.strictEqual(cloud.realtime - rt0, 1); });
  F27.store.freshAt = 0; F27.store.freshDay = { day: F27.d._day(Date.now()), n: 6 }; let e27d3 = null; try { await F27.d.carCommand('fresh_data', {}); } catch (x) { e27d3 = x; }
  check('27d3 6 requests today: refused', () => { assert.ok(e27d3 && /6/.test(e27d3.message)); assert.strictEqual(cloud.realtime - rt0, 1); });
  delete F27.settings.cmd_gap_min;
  // charging speed: 50 % -> 55 % in 30 min = 10 %/h; 70 kWh -> 7 kW
  const t27 = Date.now() - 3600000; F27.settings.battery_kwh = 70; cloud.charging = 'charging';
  cloud.batt = 50; cloud.elAt = new Date(t27).toISOString(); F27.store.triedAt = 0; await F27.d.read('test');
  check('27e first report while charging: no estimate yet', () => assert.strictEqual(F27.store.good.chargePctH, null));
  cloud.batt = 52; cloud.elAt = new Date(t27 + 720000).toISOString(); F27.store.triedAt = 0; await F27.d.read('test');
  check('27e2 first whole-% step only marks the start (review: the base time lies inside a %)', () => assert.strictEqual(F27.store.good.chargePctH, null));
  cloud.batt = 57; cloud.elAt = new Date(t27 + 720000 + 1800000).toISOString(); F27.store.triedAt = 0; await F27.d.read('test');
  const tk27 = homey.fired.car_read[homey.fired.car_read.length - 1];
  check('27f step to step: 5 % in 30 min = 10 %/h, 7 kW with 70 kWh; capabilities added; tags', () => { assert.strictEqual(F27.store.good.chargePctH, 10); assert.strictEqual(F27.store.good.chargeKw, 7);
    assert.strictEqual(F27.caps.toyota_charge_rate, 10); assert.strictEqual(F27.caps.toyota_charge_kw, 7); assert.strictEqual(tk27.charge_rate_pct_h, 10); assert.strictEqual(tk27.charge_kw, 7); });
  cloud.charging = 'none'; F27.store.triedAt = 0; await F27.d.read('test');
  check('27g not charging: estimate empty', () => { assert.strictEqual(F27.store.good.chargePctH, null); assert.strictEqual(F27.caps.toyota_charge_rate, null); });
  cloud.batt = 0;
  // trips: off = no call; on: first read notes only; after driving: new trip fires once
  const tc0 = cloud.tripCalls || 0; const odo27 = cloud.odo; F27.store.triedAt = 0; await F27.d.read('test');
  check('27h trips off (default): no trips call', () => assert.strictEqual(cloud.tripCalls || 0, tc0));
  const trip = (id, endMs, km) => ({ id, summary: { length: km * 1000, duration: 840, averageSpeed: 60, maxSpeed: 0, fuelConsumption: 0, startTs: new Date(endMs - 840000).toISOString(), endTs: new Date(endMs).toISOString(), startLat: 52.1, startLon: 4.3 }, hdc: { evDistance: km * 1000 }, scores: { global: 70 } });
  const tripA = trip('a', Date.now() - 7200000, 5); F27.settings.trips = true; cloud.trips = [tripA]; const tf0 = homey.fired.trip_ended.length;
  F27.store.triedAt = 0; await F27.d.read('test');
  check('27i trips on, first read: one call, newest trip only noted (no old trip fired)', () => { assert.strictEqual((cloud.tripCalls || 0) - tc0, 1); assert.strictEqual(homey.fired.trip_ended.length, tf0); assert.ok(F27.store.tripLast); });
  F27.store.triedAt = 0; await F27.d.read('test');
  check('27j parked (odometer unchanged): no trips call', () => assert.strictEqual((cloud.tripCalls || 0) - tc0, 1));
  cloud.trips = [trip('b', Date.now() - 600000, 12.34), tripA]; cloud.odo = odo27 + 12;
  F27.store.triedAt = 0; await F27.d.read('test'); const tr27 = homey.fired.trip_ended[homey.fired.trip_ended.length - 1];
  check('27k drove: new trip fires once with its values, no position in the tags', () => { assert.strictEqual(homey.fired.trip_ended.length - tf0, 1); assert.strictEqual(tr27.distance_km, 12.3); assert.strictEqual(tr27.duration_min, 14); assert.strictEqual(tr27.ev_pct, 100); assert.strictEqual(tr27.score, 70);
    assert.ok(/^\d\d:\d\d$/.test(tr27.ended)); assert.ok(!JSON.stringify(tr27).includes('52.1')); assert.ok(/summary=False/.test(cloud.tripUrl)); });
  F27.store.triedAt = 0; await F27.d.read('test');
  check('27l same trip never fires twice', () => assert.strictEqual(homey.fired.trip_ended.length - tf0, 1));
  // 27m v1.7.1 (live 14 Dec): a half-filled report (no battery %, no range) keeps the last known values, read OK
  const g27 = F27.store.good; cloud.halfReport = true; F27.store.triedAt = 0; const r27m = await F27.d.read('test'); cloud.halfReport = false;
  check('27m half-filled report: read OK, last known battery % and range kept', () => { assert.strictEqual(r27m.ok, true, r27m.error); assert.strictEqual(F27.store.good.batteryPct, g27.batteryPct); assert.strictEqual(F27.store.good.rangeKm, g27.rangeKm); assert.ok(Number.isFinite(F27.caps.measure_battery)); });
  // 27n v1.7.1 review: the fresh-data limit counts per CAR (a second device of the same car on another account)
  const T27 = await makeDevice(homey, driver, { data: { id: 'VIN1-abc', vin: 'VIN1' }, settings: { username: 'other@example.com', vin: 'VIN1', allow_wake: true }, store: { loginId: 'z' } });
  T27.store.tokens = { ...A.store.tokens }; T27.store.tokensKey = T27.d._loginKey(); T27.store.triedAt = 0; await T27.d.read('test');
  F27.store.freshAt = Date.now() - 60000; F27.store.freshDay = { day: F27.d._day(Date.now()), n: 1 }; const rt27n = cloud.realtime;
  let e27n = null; try { await T27.d.carCommand('fresh_data', {}); } catch (x) { e27n = x; }
  check('27n other device of the same car: refused within 15 min of the first device\'s request', () => { assert.ok(e27n); assert.strictEqual(cloud.realtime, rt27n); });
  F27.store.freshAt = 0; F27.store.freshDay = { day: F27.d._day(Date.now()), n: 6 }; let e27n2 = null; try { await T27.d.carCommand('fresh_data', {}); } catch (x) { e27n2 = x; }
  check('27n2 6 requests today on the car (other device): refused', () => { assert.ok(e27n2 && /6/.test(e27n2.message)); assert.strictEqual(cloud.realtime, rt27n); });
  ALL.splice(ALL.indexOf(T27.d), 1);
  // 27o v1.7.1 review: a half-filled report while charging keeps the estimate and its base
  F27.store.good = { ...F27.store.good, chargePctH: 9.5 }; F27.store.rateBase = { pct: 60, at: Date.now() - 600000, stepped: true }; const base27 = JSON.stringify(F27.store.rateBase);
  cloud.charging = 'charging'; cloud.halfReport = true; F27.store.triedAt = 0; await F27.d.read('test'); cloud.halfReport = false; cloud.charging = 'none';
  check('27o half-filled report while charging: estimate 9.5 %/h kept, base unchanged', () => { assert.strictEqual(F27.store.good.chargePctH, 9.5); assert.strictEqual(JSON.stringify(F27.store.rateBase), base27); });
  // 27p v1.7.1 review: switching trips on again starts fresh
  F27.store.tripLast = '2026-01-01T00:00:00Z'; F27.store.tripTries = 2; await F27.d.onSettings({ newSettings: { trips: true }, changedKeys: ['trips'] });
  check('27p trips switched again: no old trip state', () => { assert.strictEqual(F27.store.tripLast, null); assert.strictEqual(F27.store.tripTries, 0); });
  // 28 v1.8.0: the car's own picture (Toyota's stock picture link from the car list)
  const picOf = async (v) => { cloud.pic = v; const r = await createToyota({ username: 'u', password: 'pw1', vin: 'VIN1', request }).readElectric(); return r.picture; };
  const p28a = await picOf('https://dj3z27z47basa.cloudfront.net/5022d83c-b23f');
  const p28b = await picOf('http://dj3z27z47basa.cloudfront.net/x'); const p28c = await picOf('https://evil.example.com/x.png');
  const p28d = await picOf('https://u:p@x.cloudfront.net/x'); const p28e = await picOf(undefined); const p28f = await picOf('https://x.cloudfront.net/' + 'a'.repeat(300));
  cloud.pic = undefined;
  check('28a lib picture: https cloudfront link kept; http / other host / login part / missing / too long = null', () => {
    assert.strictEqual(p28a, 'https://dj3z27z47basa.cloudfront.net/5022d83c-b23f'); [p28b, p28c, p28d, p28e, p28f].forEach((p) => assert.strictEqual(p, null)); });
  delete F27.store.picUrl; const logs28 = []; const oldLog = F27.d.log; F27.d.log = (...a) => logs28.push(a.join(' '));
  await F27.d._picture('https://a.cloudfront.net/1', false); await F27.d._picture('https://a.cloudfront.net/1', false);
  check('28b device: first link stored for the widget; same link again = no work', () => { assert.strictEqual(F27.store.picUrl, 'https://a.cloudfront.net/1'); assert.strictEqual(logs28.length, 1); });
  await F27.d._picture('https://a.cloudfront.net/2', false); await F27.d._picture(null, false);
  check('28c device: new link replaces; no link = link kept; no link in the app log', () => { assert.strictEqual(F27.store.picUrl, 'https://a.cloudfront.net/2'); assert.strictEqual(logs28.length, 2); assert.ok(!logs28.join(' ').includes('cloudfront')); });
  F27.d.log = oldLog;
  check('28d diagnostics: picture yes / no only (no link)', () => { const dg = JSON.stringify(F27.d.diagnostics()); assert.ok(dg.includes('"picture":true')); assert.ok(!dg.includes('cloudfront')); });
  check('28e device: no Homey image, no Artwork (not shown for a car, live 14 Dec)', () => { const src = fs.readFileSync(path.join(__dirname, '..', 'drivers', 'car', 'device.js'), 'utf8'); assert.ok(!/setAlbumArtImage|createImage/.test(src)); });
  cloud.odo = odo27; F27.settings.trips = false; ALL.splice(ALL.indexOf(F27.d), 1);

  // 25 - v1.6.0 forum wishes: data age, position, read interval actions, diagnostics, widget
  const S25 = await makeDevice(homey, driver, list[0]); S25.d.getName = () => 'Silver';
  S25.store.tokens = { ...A.store.tokens }; S25.store.tokensKey = S25.d._loginKey();
  cloud.elAt = new Date(Date.now() - 40 * 60000).toISOString(); S25.store.triedAt = 0;   // car reported 40 min ago
  await S25.d.read('test'); const t25 = homey.fired.car_read[homey.fired.car_read.length - 1];
  const c30 = await homey.runs.data_older({ device: S25.d, minutes: 30 }); const c60 = await homey.runs.data_older({ device: S25.d, minutes: 60 });
  check('25a data age 40 min: tag, condition older than 30 yes / 60 no', () => { assert.ok(Math.abs(t25.data_age_min - 40) <= 1, t25.data_age_min); assert.strictEqual(c30, true); assert.strictEqual(c60, false); });
  const N25 = await makeDevice(homey, driver, { data: { id: 'VIN1' }, settings: { username: 'x@example.com', vin: 'VIN1' } });
  const cNo = await homey.runs.data_older({ device: N25.d, minutes: 5 });
  check('25a no values yet counts as older', () => assert.strictEqual(cNo, true));
  check('25b position off (default): latitude / longitude 0, nothing kept', () => { assert.strictEqual(t25.latitude, 0); assert.strictEqual(t25.longitude, 0); assert.ok(S25.store.good.lat === null || S25.store.good.lat === undefined); });
  S25.settings.share_position = true; S25.store.triedAt = 0; await S25.d.read('test'); const t25b = homey.fired.car_read[homey.fired.car_read.length - 1];
  check('25b position on: tags carry the parked position', () => { assert.strictEqual(t25b.latitude, Math.round(cloud.lat * 100000) / 100000); assert.strictEqual(t25b.longitude, Math.round(cloud.lon * 100000) / 100000); });
  S25.settings.share_position = false; S25.store.triedAt = 0; await S25.d.read('test');
  check('25b switched off again: position dropped from the store', () => assert.ok(S25.store.good.lat === undefined || S25.store.good.lat === null));
  await homey.runs.set_interval({ device: S25.d, minutes: 60 }); await homey.runs.set_lock_interval({ device: S25.d, minutes: 5 });
  let e25 = null; try { await homey.runs.set_interval({ device: S25.d, minutes: 5 }); } catch (x) { e25 = x; }
  check('25c actions set the read / lock intervals; out of range refused with the range', () => { assert.strictEqual(S25.settings.interval, 60); assert.strictEqual(S25.settings.lock_interval, 5);
    assert.ok(e25 && e25.message.includes('15') && e25.message.includes('240'), e25 && e25.message); });
  const dg = S25.d.diagnostics(); const dgs = JSON.stringify(dg);
  check('25d diagnostics: state shown, no e-mail / password / tokens / full VIN / position', () => { assert.strictEqual(dg.lastTry.ok, true); assert.strictEqual(dg.vin, '...' + 'VIN1'.slice(-6));
    ['user@example.com', 'pw1', S25.store.tokens.accessToken === 'A' ? 'accessToken' : 'x', S25.store.tokens.refreshToken, 'lat', 'lon'].forEach((x) => assert.ok(!dgs.includes('"' + x + '"') && !dgs.includes(x === 'lat' || x === 'lon' ? '"' + x + '":' : x), x)); });
  const App25 = require('../app.js'); const app25 = new App25(); S25.d.getId = () => 'dev-25';
  app25.homey = { drivers: { getDriver: () => ({ getDevices: () => [S25.d] }) }, manifest: { version: '1.8.0' } };
  S25.store.picUrl = 'https://a.cloudfront.net/w'; const w0 = await app25.getWidgetCar('dev-25'); delete S25.store.picUrl; // v1.8.0
  check('28f widget api gives the picture link (none = null)', () => { assert.strictEqual(w0.picture, 'https://a.cloudfront.net/w'); });
  const w1 = await app25.getWidgetCar('dev-25'); const w2 = await app25.getWidgetCar('other');
  app25.homey.drivers.getDriver = () => ({ getDevices: () => [S25.d, N25.d] }); const w3 = await app25.getWidgetCar('other');
  const dAll = await app25.getDiagnostics();
  check('25e widget: chosen car values; unknown id with one car = that car; with two = not found', () => { assert.strictEqual(w1.found, true); assert.strictEqual(w1.battery, S25.caps.measure_battery); assert.strictEqual(w1.picture, null);
    assert.strictEqual(w2.found, true); assert.strictEqual(w3.found, false); });
  check('25e app diagnostics: version + both cars', () => { assert.strictEqual(dAll.version, '1.8.0'); assert.strictEqual(dAll.cars.length, 2); assert.strictEqual(dAll.cars[0].car, 'car 1'); assert.ok(!('name' in dAll.cars[0])); });
  check('25f manifest: widget car (app devices, one car), preview images, settings page, diagnostics route', () => { const w = manifest.widgets && manifest.widgets.car;
    assert.ok(w); assert.deepStrictEqual(w.devices, { type: 'app', singular: true }); assert.ok(fs.existsSync(path.join(__dirname, '..', 'widgets', 'car', 'preview-light.png')));
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'settings', 'index.html'))); assert.ok(/src="\/homey\.js"/.test(fs.readFileSync(path.join(__dirname, '..', 'settings', 'index.html'), 'utf8'))); assert.deepStrictEqual(manifest.api.getDiagnostics, { method: 'GET', path: '/diagnostics' }); });
  cloud.elAt = '2026-11-28T20:00:00Z';

  let e24k = null; const c24k = cloud.calls.length; try { await createToyota({ username: 'u', password: '', request }).readElectric(); } catch (x) { e24k = x; }
  check('24k lib: no password = relogin before any request', () => { assert.strictEqual(e24k && e24k.code, 'relogin'); assert.strictEqual(cloud.calls.length, c24k); });

  // 29 v1.8.1 (PR #1): Urban Cruiser NG marked evVehicle false still gets its electric status
  const urban = await makeDevice(homey, driver, list[0]);
  urban.store.tokens = { ...A.store.tokens };
  urban.store.tokensKey = urban.d._loginKey();
  const model = "Urban Cruiser - NG '25";
  const car = { modelName: model, carlineName: 'Urban Cruiser', evVehicle: false,
    extendedCapabilities: { chargeNowCapable: true, evBattery: false, batteryStatus: false } };
  let statusCode = 200;
  urban.d.request = async (o) => {
    const response = await request(o);
    if (o.url.includes('/v1/vehicle/electric/status')) {
      if (statusCode !== 200) return { status: statusCode, headers: {}, text: '{}' };
      return { ...response, text: JSON.stringify({ payload: { batteryLevel: 57, evRange: { value: 204, unit: 'km' },
        chargingStatus: 'charging', lastUpdateTimestamp: cloud.elAt } }) };
    }
    if (!o.url.includes('/v2/vehicle/guid')) return response;
    const body = JSON.parse(response.text);
    Object.assign(body.payload[0], car);
    return { ...response, text: JSON.stringify(body) };
  };
  const cached = ['GET /v2/vehicle/guid', 'GET /v3/telemetry', 'GET /v1/location',
    'GET /v1/vehicle/climate-status', 'GET /v1/vehicle/status'];
  const start = cloud.calls.length;
  const urbanRead = await urban.d.read('test');
  check('Urban Cruiser NG 25 reads cached electric status once without waking the car', () => {
    assert.deepStrictEqual(cloud.calls.slice(start), [...cached, 'GET /v1/vehicle/electric/status']);
    assert.strictEqual(urbanRead.electric, true);
    assert.strictEqual(urban.caps.measure_battery, 57);
    assert.strictEqual(urban.caps.toyota_range, 204);
    assert.strictEqual(urban.caps.toyota_charging, true);
    assert.strictEqual(urbanRead.carAt, cloud.elAt);
  });
  statusCode = 404;
  cloud.odo += 10;
  const fallback = await urban.d.read('test');
  check('Urban Cruiser electric status unavailable keeps battery and range while updating odometer', () => {
    assert.strictEqual(fallback.ok, true);
    assert.strictEqual(urban.caps.toyota_odometer, cloud.odo);
    assert.strictEqual(urban.caps.measure_battery, 57);
    assert.strictEqual(urban.caps.toyota_range, 204);
    assert.deepStrictEqual(fallback.extraErrors, ['/v1/vehicle/electric/status: http']);
  });
  statusCode = 202;
  const missing = await urban.d.read('test');
  check('Urban Cruiser missing status is reported without losing battery', () => {
    assert.strictEqual(missing.ok, true);
    assert.strictEqual(urban.caps.measure_battery, 57);
    assert.deepStrictEqual(missing.extraErrors, ['/v1/vehicle/electric/status: missing']);
  });
  statusCode = 200;
  for (const [name, capable] of [["Urban Cruiser - NG '26", false], ['Urban Cruiser - NG', undefined]]) {
    car.modelName = name;
    car.extendedCapabilities.chargeNowCapable = capable;
    const before = cloud.calls.length;
    const result = await urban.d.read('test');
    check(name + ' uses the fallback independently of remote charging support', () => {
      assert.strictEqual(result.batteryPct, 57);
      assert.deepStrictEqual(cloud.calls.slice(before), [...cached, 'GET /v1/vehicle/electric/status']);
    });
  }
  for (const name of ['Urban Cruiser', 'Urban Cruiser - NGX', 'Other', null]) {
    car.modelName = name;
    const before = cloud.calls.length;
    const result = await urban.d.read('test');
    check('No electric request for non-matching model ' + name, () => {
      assert.strictEqual(result.electric, false);
      assert.deepStrictEqual(cloud.calls.slice(before), cached);
    });
  }
  car.modelName = model;
  for (const flag of [true, undefined]) {
    car.evVehicle = flag;
    const before = cloud.calls.length;
    const result = await urban.d.read('test');
    check('Urban Cruiser NG follows normal EV read order when evVehicle is ' + flag, () => {
      assert.strictEqual(result.batteryPct, 57);
      assert.deepStrictEqual(cloud.calls.slice(before), [cached[0], 'GET /v1/vehicle/electric/status', ...cached.slice(1)]);
    });
  }

  // 30 v1.9.0: Homey timeline notices (owner decision A: no app setting, Homey's own per-app switch)
  check('30a login refusal (section 6) gave a timeline notice with the car name', () => {
    assert.ok(homey.notes.some((n) => n.excerpt === 'Car: ' + EN.warn.login)); });
  const TL = await makeDevice(homey, driver, list[0]); TL.store.tlNote = null;
  const t30n0 = homey.notes.length;
  await TL.d._note('login', 'x1'); await TL.d._note('login', 'x2');
  check('30b same state twice = one notice', () => assert.strictEqual(homey.notes.length - t30n0, 1));
  await TL.d._noteClear(['login']); await TL.d._note('login', 'x3');
  check('30c after a clear the state notifies again', () => assert.strictEqual(homey.notes.length - t30n0, 2));
  const t30lim = { message: 'limit', limit: true };
  await TL.d._noteCmd('horn', 'Horn', t30lim); await TL.d._noteCmd('horn', 'Horn', t30lim);
  check('30d a daily limit notifies once per command per day', () => {
    assert.strictEqual(homey.notes.length - t30n0, 3); assert.strictEqual(homey.notes[homey.notes.length - 1].excerpt, 'Car: Horn did not work: limit'); });
  for (let i = 0; i < 4; i++) await TL.d._noteCmd('lock', 'Lock', { message: 'refused' });
  check('30e at most ' + 5 + ' notices per car per day', () => assert.strictEqual(homey.notes.length - t30n0, 5));
  TL.store.tlNote = Object.assign({}, TL.store.tlNote, { day: '2000-01-01' }); await TL.d._noteCmd('horn', 'Horn', t30lim);
  check('30f a new day: count and limit states start again', () => { assert.strictEqual(homey.notes.length - t30n0, 6); assert.strictEqual(TL.store.tlNote.n, 1); assert.ok(TL.store.tlNote.open.login); });
  TL.store.tlNote = null; const t30n1 = homey.notes.length;
  let t30e30 = null; try { TL.settings.allow_open = false; await TL.d.carCommand('unlock', {}); } catch (x) { t30e30 = x; }
  check('30g a refused Flow command gives one notice', () => { assert.ok(t30e30); assert.strictEqual(homey.notes.length - t30n1, 1); });
  try { await TL.d.carCommand('unlock', { source: 'button' }); } catch (x) { /* refused */ }
  check('30h a refused button press gives no notice (the press shows it)', () => assert.strictEqual(homey.notes.length - t30n1, 1));
  TL.store.tlNote = null; const t30n2 = homey.notes.length;
  await TL.d._note('stale', 's'); await TL.d._note('stale', 's');      // no news for 24 h, noted on two reads
  check('30i no news for 24 h notifies once', () => assert.strictEqual(homey.notes.length - t30n2, 1));
  const t30src30 = fs.readFileSync(path.join(__dirname, '..', 'drivers', 'car', 'device.js'), 'utf8');
  check('30j notice text is never put in the app log', () => assert.ok(!/this\.log\([^)]*excerpt/.test(t30src30)));
  check('30k Estonian notice texts exist', () => { assert.ok(ET.tl && ET.tl.stale && ET.tl.cmd.includes('__cmd__') && ET.tl.cmd.includes('__why__')); });

  // 30l-n v1.9.0: Reading keeps failing / works again
  check('30l the login refusal (section 6) fired "Reading keeps failing" with a reason', () => {
    assert.ok(homey.fired.read_failing.some((x) => x && x.reason)); });
  const t30f = homey.fired.read_failing.length; const t30o = homey.fired.read_ok_again.length;
  TL.store.readFailing = false;
  await TL.d._failing(true, 'server error'); await TL.d._failing(true, 'server error');
  check('30m "Reading keeps failing" fires once per failing period', () => assert.strictEqual(homey.fired.read_failing.length - t30f, 1));
  await TL.d._failing(false, null); await TL.d._failing(false, null);
  check('30n "Reading works again" fires once, only after keeps failing', () => { assert.strictEqual(homey.fired.read_ok_again.length - t30o, 1); assert.strictEqual(TL.store.readFailing, false); });

  // 31 - v1.9.1 review fixes: one header set, codes -> words, error texts, stop flag, locale coverage
  const h31 = [];                                                // headers of every request of one client
  const c31 = createToyota({ username: 'user@example.com', password: 'pw1', vin: 'VIN1', request: (o) => { h31.push({ m: o.method, u: o.url, h: o.headers || {} }); return request(o); } });
  await c31.readElectric();                                      // full login + reads
  try { await c31.preheat('stop'); } catch (x) { /* answer of the fake does not matter here */ }
  const api31 = h31.filter((x) => x.u.includes('toyotaconnectedeurope'));  // data + command host only
  check('31a every data GET and command POST carries the same app headers (x-osname, channel, brand, region)', () => {
    assert.ok(api31.some((x) => x.m === 'GET') && api31.some((x) => x.m === 'POST'));
    api31.forEach((x) => { assert.strictEqual(x.h['x-osname'], 'Android'); assert.strictEqual(x.h['x-channel'], 'ONEAPP'); assert.strictEqual(x.h['x-brand'], 'T'); assert.strictEqual(x.h['x-region'], 'EU'); assert.strictEqual(x.h['user-agent'], 'okhttp/4.10.0'); }); });
  const lib31 = fs.readFileSync(path.join(__dirname, '..', 'lib', 'toyota.js'), 'utf8');
  check('31b the header set and the refresh grant are each written once in lib', () => { assert.strictEqual((lib31.match(/'x-osname'/g) || []).length, 1); assert.strictEqual((lib31.match(/grant_type: 'refresh_token'/g) || []).length, 1); });
  const lang31 = TL.settings.language;
  TL.settings.language = 'et';
  check('31c door / heater codes become Estonian words', () => assert.strictEqual(TL.d._parts(['driver_door', 'tailgate', 'driver_seat']), 'juhi uks, tagaluuk, juhi iste'));
  check('31d charging time text in Estonian', () => assert.ok(TL.d._chargeText({ chargingStatus: 'charging', remainingMin: 80 }).endsWith('täislaadimiseni 1 h 20 min')));
  TL.settings.language = 'en';
  check('31e English words; an unknown code shows itself', () => assert.strictEqual(TL.d._parts(['rear_left_window', 'new_part']), 'rear left window, new part'));
  check('31f error texts from the locale, Toyota reason kept', () => {
    assert.strictEqual(TL.d._errText({ code: 'refused', detail: 'code 123' }), EN.err.refused.replace('__detail__', 'code 123'));
    assert.strictEqual(TL.d._errText({ code: 'unauth' }), EN.err.skip);
    assert.strictEqual(TL.d._errText({ code: 'weird', status: 500 }), EN.err.other.replace('__detail__', 'HTTP 500'));
    assert.strictEqual(TL.d._errText({ code: 'data', message: 'Toyota: no car on this account' }), EN.err.data.replace('__detail__', 'no car on this account')); });
  TL.settings.language = lang31;
  const busy31 = TL.d.busy; TL.d.busy = true; TL.d.stopped = true; const t31 = Date.now(); let e31 = null;
  try { await TL.d._takeBusy(); } catch (x) { e31 = x; }
  check('31g app stopping: a waiting command ends at once (no 20 s wait)', () => { assert.ok(e31); assert.ok(Date.now() - t31 < 1000); });
  TL.d.busy = busy31; TL.d.stopped = false;
  const flat31 = (o, p) => Object.keys(o).flatMap((k) => (o[k] && typeof o[k] === 'object' ? flat31(o[k], p + k + '.') : [p + k]));
  check('31h every English text has an Estonian text', () => { const et = new Set(flat31(ET, '')); flat31(EN, '').forEach((k) => assert.ok(et.has(k), k)); });

  // 32 - v1.9.2 (PR, hybrid owner): battery / charging capabilities and Homey Energy follow the drive battery
  const EV32 = ['measure_battery', 'toyota_range', 'toyota_charging', 'ev_charging_state', 'alarm_battery', 'toyota_charge_info', 'toyota_btn_charge_now'];
  cloud.hybrid2 = true;
  const H32 = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'p@example.com', password: 'pw1', vin: 'VIN2' } });
  const r32 = await H32.d.read('test');
  check('32a0 the first read without a drive battery removes nothing yet', () => EV32.forEach((k) => assert.ok(H32.d.hasCapability(k), k)));
  for (let i = 0; i < 2; i++) { H32.store.triedAt = 0; await H32.d.read('test'); } // reads 2 and 3 in a row
  check('32a full hybrid: read OK, battery / charging capabilities removed, "Charge now" button too', () => { assert.strictEqual(r32.ok, true);
    EV32.forEach((k) => assert.ok(!H32.d.hasCapability(k), k)); assert.strictEqual(H32.store.noBattery, true); });
  check('32b full hybrid: not an electric car in Homey Energy', () => assert.ok(!('electricCar' in H32.d.energy)));
  const rm32 = H32.d.removed.length; H32.store.triedAt = 0; await H32.d.read('test');
  check('32c a second read changes nothing', () => assert.strictEqual(H32.d.removed.length, rm32));
  const R32 = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'p@example.com', password: 'pw1', vin: 'VIN2' }, store: { noBattery: true } });
  check('32d restart of a hybrid device: NEW_CAPS does not add battery / charging capabilities again', () => EV32.forEach((k) => assert.ok(!R32.d.added.includes(k), k)));
  cloud.hybrid2 = false; H32.store.triedAt = 0; await H32.d.read('test');
  check('32e electric again: capabilities back, "Charge now" listener set, electric car in Energy', () => {
    EV32.forEach((k) => assert.ok(H32.d.hasCapability(k), k)); assert.strictEqual(typeof H32.d.listeners.toyota_btn_charge_now, 'function');
    assert.strictEqual(H32.d.energy.electricCar, true); assert.strictEqual(H32.store.noBattery, false); });
  check('32f an electric car is never touched', () => { EV32.forEach((k) => assert.ok(!A.d.removed.includes(k), k)); assert.ok(!A.store.noBattery); });
  cloud.fuelType2 = 'B'; const el32 = cloud.calls.filter((c) => c === 'GET /v1/vehicle/electric/status').length;
  const r32b = await createToyota({ username: 'u', password: 'pw1', vin: 'VIN2', request }).readElectric();
  check('32g lib: fuelType B without evVehicle = full hybrid (no electric GET, electric false)', () => {
    assert.strictEqual(r32b.electric, false); assert.strictEqual(cloud.calls.filter((c) => c === 'GET /v1/vehicle/electric/status').length, el32); });
  cloud.fuelType2 = 'I'; cloud.hybrid2 = true;
  const r32i = await createToyota({ username: 'u', password: 'pw1', vin: 'VIN2', request }).readElectric();
  check('32h lib: evVehicle false + fuelType I (plug-in hybrid) = optional electric read, electric true', () => {
    assert.strictEqual(r32i.electric, true); assert.strictEqual(cloud.calls.filter((c) => c === 'GET /v1/vehicle/electric/status').length, el32 + 1); });
  cloud.fuelType2 = undefined; cloud.flag2 = true;              // a full hybrid with a stray econnect flag; electric answer refused
  const el32x = cloud.calls.filter((c) => c === 'GET /v1/vehicle/electric/status').length; cloud.elFail2 = true;
  const r32x = await createToyota({ username: 'u', password: 'pw1', vin: 'VIN2', request }).readElectric();
  check('32j lib: a battery sign with a refused electric read = unknown (read OK, electric null)', () => {
    assert.strictEqual(r32x.electric, null); assert.strictEqual(cloud.calls.filter((c) => c === 'GET /v1/vehicle/electric/status').length, el32x + 1); });
  cloud.flag2 = false; cloud.elFail2 = false; cloud.hybrid2 = false;
  // review: the car list says full hybrid (fuelType B): sure, so the first good read removes the capabilities
  cloud.hybrid2 = true; cloud.fuelType2 = 'B';
  const B32 = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'p@example.com', password: 'pw1', vin: 'VIN2' } });
  await B32.d.read('test');
  check('32o full hybrid (fuelType B): battery / charging capabilities gone at the first good read', () => {
    EV32.forEach((k) => assert.ok(!B32.d.hasCapability(k), k)); assert.strictEqual(B32.store.noBattery, true); assert.ok(!('electricCar' in B32.d.energy)); });
  cloud.flag2 = true; cloud.elFail2 = true;                    // fuelType B with a battery sign and a refused electric read = not sure
  const S32 = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'p@example.com', password: 'pw1', vin: 'VIN2' } });
  await S32.d.read('test');
  check('32p fuelType B with a battery sign: not sure, nothing removed', () => EV32.forEach((k) => assert.ok(S32.d.hasCapability(k), k)));
  cloud.flag2 = false; cloud.elFail2 = false;
  // review: plug-in hybrid (evVehicle false, fuelType I): a refused electric read keeps the capabilities and last known values
  cloud.hybrid2 = true; cloud.fuelType2 = 'I';
  const P32 = await makeDevice(homey, driver, { data: { id: 'VIN2' }, settings: { username: 'p@example.com', password: 'pw1', vin: 'VIN2' } });
  await P32.d.read('test'); cloud.elFail2 = true;
  for (let i = 0; i < 4; i++) { P32.store.triedAt = 0; await P32.d.read('test'); } // four refused electric reads in a row
  check('32k plug-in hybrid: refused electric reads remove nothing and keep the last known battery', () => {
    EV32.forEach((k) => assert.ok(!P32.d.removed.includes(k), k)); assert.strictEqual(P32.store.good.batteryPct, 40); assert.ok(!P32.store.noBattery); });
  cloud.elFail2 = false; cloud.fuelType2 = undefined;         // two odd answers: no battery sign at all
  for (let i = 0; i < 2; i++) { P32.store.triedAt = 0; await P32.d.read('test'); }
  cloud.hybrid2 = false; P32.store.triedAt = 0; await P32.d.read('test');
  check('32l two odd answers, then electric again: nothing removed, count back to 0', () => {
    EV32.forEach((k) => assert.ok(!P32.d.removed.includes(k), k)); assert.strictEqual(P32.store.noBattReads, 0); });
  cloud.hybrid2 = true; const energy32 = P32.d.setEnergy; P32.d.setEnergy = async () => { throw new Error('busy'); };
  for (let i = 0; i < 3; i++) { P32.store.triedAt = 0; await P32.d.read('test'); }
  const after32 = P32.store.noBattery; P32.d.setEnergy = energy32; P32.store.triedAt = 0; await P32.d.read('test');
  check('32m a failed energy change is tried again at the next read', () => { assert.ok(!after32); assert.strictEqual(P32.store.noBattery, true); assert.ok(!('electricCar' in P32.d.energy)); });
  cloud.hybrid2 = false; const add32 = P32.d.addCapability; P32.d.addCapability = async () => { throw new Error('busy'); };
  P32.store.triedAt = 0; await P32.d.read('test'); P32.d.addCapability = add32; P32.store.triedAt = 0; await P32.d.read('test');
  check('32n a failed add is tried again at the next read', () => { EV32.forEach((k) => assert.ok(P32.d.hasCapability(k), k)); assert.strictEqual(P32.store.noBattery, false); });
  check('32i manifest: charging and range Flow cards only for cars that have them', () => {
    const f32 = { toyota_charging_true: 'toyota_charging', toyota_charging_false: 'toyota_charging', is_charging: 'toyota_charging',
      charge_now: 'toyota_charging', charge_timer: 'toyota_charging', toyota_range_changed: 'toyota_range' };
    const all = [...manifest.flow.triggers, ...manifest.flow.conditions, ...manifest.flow.actions];
    Object.entries(f32).forEach(([id, cap]) => { const c = all.find((x) => x.id === id); assert.ok(c, id);
      assert.strictEqual(c.args.find((x) => x.type === 'device').filter, 'driver_id=car&capabilities=' + cap, id); }); });

  console.log('passed', passed, 'failed', failed);
  process.exit(failed ? 1 : 0);
})();
