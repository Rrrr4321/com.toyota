// Toyota (com.toyota) - drivers/car/device.js - one car, read + pre-heat - v1.2.0 - 2026-11-29 17:15
// ------------------------------------------------------------------------
// Key Features:
// - Target: one Toyota (by VIN) through the MyToyota Europe cloud (lib/toyota.js, read only, never wakes the car).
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
// - v1.2 pre-heat: flow actions "Start pre-heat" / "Stop pre-heat" (lib preheat = the ONLY call that wakes the car).
//   Guards (12 V battery + account): start at most once per 10 min and "Pre-heat starts per day" (setting, default 4);
//   no start below "Lowest battery for pre-heat" (setting, default 20 %) unless charging; stop at most once per 30 s;
//   never while a login is blocked or during a 12 h wait. The fast check now also reads the pre-heat state, so the
//   result shows within about a minute (and a pre-heat started in the MyToyota app too).
// - Device trigger "Car data was read" after every read; on a failed read it brings the last known values with
//   the reason in "Last read", plus trigger "Reading the car failed". Before the first good read a failure fires
//   only "Reading the car failed" (never 0 % to a flow).
// - Lock-out safety: a refused login is never retried until the e-mail or password is changed in the device
//   settings (or "Read the car now" is used); data refused right after a login = no reads for 12 h;
//   3 other failures in a row = every 60 min. Problems show as a device warning.
// - Distance from home = from the Homey's own location (permission homey:manager:geolocation).
// - km today = odometer now minus the first odometer read of the local day.
// ------------------------------------------------------------------------
// Arguments:
// - Device settings: username (e-mail), password, interval (min), lock_interval (min, v1.1.1), home_radius (m),
//   vin (label, set at pairing); v1.2: preheat_daily_max (starts per local day), preheat_min_battery (%).
// - Device data: { id: VIN }. Device store (internal): pairTokens (from pairing, used once), tokens, tokensKey,
//   salt, block, deniedUntil, fails, triedAt, last, good, day; v1.1.1: quickAt, slowUntil, slowWarned, noDoors;
//   v1.2: phDay { day, starts }, phStopDay { day, stops }, phStartAt, phStopAt (pre-heat guards).
// - manualRead() - flow action "Read the car now": clears a login block / 12 h wait, reads once, returns the result.
// - preheatCommand(cmd, { tempC, minutes }) - v1.2 flow actions: cmd 'start' / 'stop'; throws Error(reason) when refused.
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 02:00, job "Toyota app for the Homey App Store"): first store version. Read logic,
//   lock-out safety, km today and home distance ported from the private courier app's app.js v1.0.0 (28 Nov 2026,
//   reviewed by a second agent that day); state moved from app settings to the device store, flow trigger moved
//   to the device, values also shown as capabilities, read interval and home radius as settings.
//   Review (second agent, same day): "Read the car now" no longer lifts a login block, lifts the 12 h wait once per
//   wait and reads at most once per 5 min (a Flow may run it often); a refused login blocks the other cars with the
//   same login; first reads spread over 60 s; no read while new settings are saved and a failure of a read with the
//   old login is ignored; back-off never reads more often than the interval; login key computed before "busy".
//   Same day (Rene: replace the courier app on its Homey): "Last read" as "✓ HH:MM" / "⚠️ HH:MM reason" and the en dash
//   in the charging text, exactly as the courier app, so the flow it feeds shows the same texts.
// - v1.1.0 (29 Nov 2026 15:00, job "Toyota app 1.1", Rene V1): + capabilities toyota_locked / toyota_open and
//   trigger tokens locked / lock_known / open (lock_known false = the car sent no lock state: a flow must not read
//   locked=false as "unlocked"). Devices paired with 1.0.x get the two capabilities added in onInit.
// - v1.1.1 (29 Nov 2026 16:45, job "Toyota app 1.1", Rene L1: "up to 15 min late is unacceptable"): fast lock check
//   (_maybeQuick / quickRead) every lock_interval minutes; only Locked / Open change, no "Car data was read" trigger
//   (the capability cards "The car was locked / unlocked" and "Open doors / windows changed" fire by themselves).
// - v1.2.0 (29 Nov 2026 17:15, job "Toyota app 1.2", Rene: pre-heat was decided, a forum user asked for it):
//   preheatCommand + guards (PREHEAT), quickRead also takes the pre-heat state (r.climate) and sets the capabilities
//   through _show (same rules as a full read); a command clears quickAt so the next tick checks within a minute.
//   Review (second agent, same day): quick check keeps "Last read" (a failed full read stays visible); stop only
//   while pre-heat runs or within 45 min of a start, max PREHEAT.stopDaily per day; a command waits up to 20 s for a
//   running read; start needs a good read younger than 2 x the read interval; car without door status still gets
//   the 1-minute pre-heat check.
// ------------------------------------------------------------------------
// User Config:
// TOYOTA - target: this car via the MyToyota Europe cloud (READ ONLY)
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
};
// PREHEAT - target: this car's pre-heat commands (each one WAKES THE CAR - 12 V battery), v1.2
const PREHEAT = {
  startGapMs: 10 * 60000,     // at most one start per 10 min (a Flow may fire often)
  stopGapMs: 30000,           // at most one stop per 30 s
  dailyDefault: 4,            // starts per local day unless the setting says otherwise (1-10)
  minBatteryDefault: 20,      // no start below this battery % unless charging (setting 0-50)
  stopDaily: 10,              // review: at most this many stops per local day
  stopAfterStartMs: 45 * 60000, // review: a stop is allowed this long after our own start even if not seen running yet
  busyWaitMs: 20000,          // review: a command waits this long for a running read before refusing
  tempMin: 16, tempMax: 30,   // accepted target °C (Toyota's own range is about 16-30)
};
// NEW_CAPS - target: capabilities added after 1.0 - added to older devices at start (v1.1)
const NEW_CAPS = ['toyota_locked', 'toyota_open'];
// TZ_FALLBACK - target: km today day boundary + HH:MM in "Last read" when the Homey time zone cannot be read
const TZ_FALLBACK = 'UTC';
// ------------------------------------------------------------------------

const Homey = require('homey');                                  // Homey Apps SDK v3
const crypto = require('crypto');                                // HMAC login fingerprint
const { createToyota } = require('../../lib/toyota');            // read-only MyToyota client

class ToyotaCarDevice extends Homey.Device {
  // ------------------------------------------------------------------------
  // onInit - take the pairing tokens, start the timer; first read after TOYOTA.firstMs
  // ------------------------------------------------------------------------
  async onInit() {
    this.busy = false;                                           // a read is running
    for (const cap of NEW_CAPS) {                                // v1.1: devices paired with 1.0.x
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch((e) => this.error('addCapability', cap, e.message));
    }
    const pt = this.getStoreValue('pairTokens');                 // tokens of the pairing login (once)
    if (pt) {
      await this.setStoreValue('tokens', pt);
      await this.setStoreValue('tokensKey', this._loginKey());   // they belong to the login typed at pairing
      await this.unsetStoreValue('pairTokens');
    }
    this.loginGen = 0;                                           // review: +1 on every login change (stale results ignored)
    this.settingsChanging = false;                               // review: true while new settings are being saved
    const firstMs = TOYOTA.firstMs + Math.floor(Math.random() * TOYOTA.spreadMs); // review: cars of one account do not log in at once
    this.firstTimer = this.homey.setTimeout(() => this.maybeRead('start'), firstMs); // first read soon after start
    this.tickTimer = this.homey.setInterval(() => this.maybeRead('timer'), TOYOTA.tickMs); // then check every minute
    this.log('Toyota car started - read only, every', this._intervalMin(), 'min');
  }

  // onUninit / onDeleted - stop the timers
  async onUninit() { this._stop(); }
  async onDeleted() { this._stop(); }
  _stop() {
    if (this.firstTimer) this.homey.clearTimeout(this.firstTimer);
    if (this.tickTimer) this.homey.clearInterval(this.tickTimer);
    if (this.settingsTimer) this.homey.clearTimeout(this.settingsTimer);
    this.firstTimer = null; this.tickTimer = null; this.settingsTimer = null;
  }

  // ------------------------------------------------------------------------
  // onSettings - a NEW e-mail / password: drop the login block and the waits, read soon
  // ------------------------------------------------------------------------
  async onSettings({ changedKeys }) {
    if (!changedKeys.includes('username') && !changedKeys.includes('password')) return; // interval / radius: keep the rhythm
    this.loginGen += 1;                                          // review: a read still running with the old login is ignored
    this.settingsChanging = true;                                // review: getSetting() still gives the OLD login until saved
    await this.setStoreValue('block', null);                     // the person typed a new login: one try allowed
    await this.setStoreValue('deniedUntil', 0);
    await this.setStoreValue('deniedOverride', false);
    await this.setStoreValue('fails', 0);
    await this.setStoreValue('triedAt', 0);                      // next tick may read
    if (this.settingsTimer) this.homey.clearTimeout(this.settingsTimer);
    this.settingsTimer = this.homey.setTimeout(() => {           // after the new settings are saved
      this.settingsChanging = false;
      this.settingsTimer = null;
      this.maybeRead('settings');
    }, 3000);
  }

  // _get - one store value with a default when it is not set
  _get(key, dflt) {
    const v = this.getStoreValue(key);                           // stored value (null / undefined when not set)
    return v === null || v === undefined ? dflt : v;
  }

  // _set - one store value; never throws (logged)
  _set(key, value) {
    return this.setStoreValue(key, value).catch((e) => this.error('store', key, e.message));
  }

  // _intervalMin - read interval in minutes from the settings (never below TOYOTA.minMinutes)
  _intervalMin() {
    const m = Number(this.getSetting('interval'));               // setting "Read every"
    return Number.isFinite(m) && m >= TOYOTA.minMinutes ? m : TOYOTA.minMinutes;
  }

  // _loginKey - fingerprint of the current login (HMAC with a random per-device secret; never the login itself)
  _loginKey() {
    const u = String(this.getSetting('username') || '').trim();  // e-mail
    const p = String(this.getSetting('password') || '');         // password
    let salt = this.getStoreValue('salt');                       // random secret, made once
    if (!salt) { salt = crypto.randomBytes(16).toString('hex'); this._set('salt', salt); }
    return crypto.createHmac('sha256', salt).update(u + '\n' + p).digest('hex').slice(0, 16);
  }

  // _tz - the Homey's time zone (fallback TZ_FALLBACK)
  _tz() {
    try { return this.homey.clock.getTimezone() || TZ_FALLBACK; } catch (e) { return TZ_FALLBACK; }
  }

  // _hhmm - local HH:MM of ms (Homey time zone)
  _hhmm(ms) {
    const q = {};                                                // date parts
    new Intl.DateTimeFormat('en-GB', { timeZone: this._tz(), hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date(ms)).forEach((x) => { q[x.type] = x.value; });
    return q.hour + ':' + q.minute;
  }

  // _day - local date YYYY-MM-DD of ms (Homey time zone)
  _day(ms) {
    const q = {};                                                // date parts
    new Intl.DateTimeFormat('en-US', { timeZone: this._tz(), year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(ms)).forEach((x) => { q[x.type] = x.value; });
    return q.year + '-' + q.month + '-' + q.day;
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
    try {
      if (this.busy || this.settingsChanging) return;            // review: never read with a half-saved login
      if (!this.getSetting('username') || !this.getSetting('password')) return; // no login typed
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
      this.error('Toyota read not started:', e.message);
    }
  }

  // ------------------------------------------------------------------------
  // manualRead - flow action "Read the car now". Review 29 Nov (a Flow may run it every few minutes):
  // - a refused login stays blocked (only a changed e-mail / password lifts it) -> error with the reason
  // - the 12 h wait after "data refused" is lifted at most once per wait (deniedOverride)
  // - at most one cloud read per TOYOTA.actionGapMs; a run within that gap returns the last result
  // ------------------------------------------------------------------------
  async manualRead() {
    if (this.settingsChanging) return { ok: false, at: new Date().toISOString(), error: this.homey.__('read.busy') };
    const block = this._get('block', null);                      // refused login fingerprint
    if (block && block === this._loginKey()) return { ok: false, at: new Date().toISOString(), error: this.homey.__('warn.login') };
    if (Date.now() < Number(this._get('deniedUntil', 0))) {
      if (this._get('deniedOverride', false)) return { ok: false, at: new Date().toISOString(), error: this.homey.__('warn.denied') };
      await this.setStoreValue('deniedOverride', true);          // one early try per wait
      await this.setStoreValue('deniedUntil', 0);
    }
    const since = Date.now() - Number(this._get('triedAt', 0));  // ms since the last try
    if (since >= 0 && since < TOYOTA.actionGapMs) return this._get('last', { ok: false, at: new Date().toISOString(), error: this.homey.__('read.busy') });
    return this.read('action');
  }

  // ------------------------------------------------------------------------
  // read - one READ-ONLY MyToyota read. Stores last (every try) and good (last good one), sets the capabilities,
  // fires the triggers. Returns last. Never throws.
  // ------------------------------------------------------------------------
  async read(source) {
    if (this.busy) return { ok: false, at: new Date().toISOString(), error: this.homey.__('read.busy') };
    const key = this._loginKey();                                // login of this try (the block uses it); review: before busy
    const gen = this.loginGen;                                   // review: login generation of this try
    this.busy = true;
    const at = new Date().toISOString();                         // time of this try
    let out;                                                     // result stored in last
    try {
      await this._set('triedAt', Date.now());
      const same = this._get('tokensKey', null) === key;         // stored tokens belong to this login
      const client = createToyota({ username: String(this.getSetting('username') || '').trim(),
        password: String(this.getSetting('password') || ''), vin: this.getData().id,
        tokens: same ? this._get('tokens', null) : null, request: this.request }); // request = desk-test fake
      try {
        const r = await client.readElectric();                   // GET car list + electric status (+ 3 cached reads)
        out = { ok: true, at, batteryPct: r.batteryPct, rangeKm: r.rangeKm, chargingStatus: r.chargingStatus,
          remainingMin: r.remainingMin, carAt: r.carAt };
        Object.assign(out, this._carStats(r, this._get('good', null))); // odometer, km today, home, pre-heat
        out.readStatus = '✓ ' + this._hhmm(Date.now());          // capability "Last read" (same style as the private courier app)
        out.extraErrors = r.extraErrors || [];                   // diagnosis (paths + codes only)
        if (r.doorsSupported === true || r.doorsSupported === false) await this._set('noDoors', !r.doorsSupported); // v1.1.1
        await this._set('quickAt', Date.now());                  // v1.1.1: this read also read the doors
        await this._set('good', out);
        await this._set('fails', 0);
        await this._set('block', null);
        await this._set('deniedUntil', 0);
        await this._set('deniedOverride', false);
        this.log('Toyota read OK (' + source + '): battery', r.batteryPct + '%, range', r.rangeKm, 'km, car reported', r.carAt,
          (out.extraErrors.length ? '| extra reads failed: ' + out.extraErrors.join(', ') : ''));
        this.unsetWarning().catch(() => {});
        await this._show(out);                                   // capabilities
        this._fire(out, true);                                   // trigger "Car data was read"
      } finally {
        await this._set('tokens', client.tokens());              // keep (refreshed) tokens even after a data error
        await this._set('tokensKey', key);
      }
    } catch (e) {
      out = { ok: false, at, error: e.message, code: e.code || null };
      const why = this.homey.__('why.' + (['login', 'denied', 'net', 'http', 'data', 'auth'].includes(e.code) ? e.code : 'other')); // short reason
      const good = this._get('good', null);                      // last good read
      const status = '⚠️ ' + this._hhmm(Date.now()) + ' ' + why;  // "⚠️ HH:MM reason" (same style as the private courier app)
      this.setCapabilityValue('toyota_read_status', status).catch(() => {});
      if (good) this._fire(Object.assign({}, good, { readStatus: status }), false); // last known values stay
      if (this.driver.failTrigger) this.driver.failTrigger.trigger(this, { reason: why }).catch((x) => this.error('trigger', x.message));
      if (gen !== this.loginGen) {
        this.log('Toyota read with the old login failed after a login change - ignored');  // review: new login keeps its chance
      } else if (e.code === 'login') {
        await this._set('block', key);                           // never retry this login by itself (the one that was sent)
        this.setWarning(this.homey.__('warn.login')).catch(() => {});
        this.error('Toyota login refused (' + source + '): no automatic reads until the login is changed -', e.message);
        this._blockSameLogin();                                  // review: other cars of this account stop too
      } else if (e.code === 'denied') {
        await this._set('deniedUntil', Date.now() + TOYOTA.deniedMs); // no reads for 12 h
        this.setWarning(this.homey.__('warn.denied')).catch(() => {});
        this.error('Toyota data refused right after login (' + source + '): next try in 12 h -', e.message);
      } else {
        const fails = Number(this._get('fails', 0)) + 1;         // failures in a row, this one included
        await this._set('fails', fails);
        if (fails >= TOYOTA.backoffAfter) this.setWarning(this.homey.__('warn.backoff', { why })).catch(() => {});
        this.error('Toyota read failed (' + source + '), failures in a row:', fails, '-', e.message);
      }
    } finally {
      this.busy = false;
    }
    await this._set('last', out);
    return out;
  }

  // ------------------------------------------------------------------------
  // _lockMin - v1.1.1: fast lock check interval in minutes from the setting (1-15, default TOYOTA.lockMinDefault)
  // ------------------------------------------------------------------------
  _lockMin() {
    const m = Number(this.getSetting('lock_interval'));          // setting "Lock check every"
    return Number.isFinite(m) && m >= 1 && m <= 15 ? m : TOYOTA.lockMinDefault;
  }

  // ------------------------------------------------------------------------
  // _maybeQuick - v1.1.1: start the fast lock check when due. Called by maybeRead only after its own checks passed
  // (login typed, no login block, no 12 h wait, no back-off, no read running). Never throws.
  // ------------------------------------------------------------------------
  _maybeQuick() {
    try {
      if (this.busy || this.settingsChanging) return;
      if (this._get('tokensKey', null) !== this._loginKey()) return; // tokens of another login: wait for a full read
      const slow = Date.now() < Number(this._get('slowUntil', 0)); // Toyota said "too many requests" recently
      const every = slow ? TOYOTA.lockSlowMs : this._lockMin() * 60000; // ms between lock checks
      const since = Date.now() - Number(this._get('quickAt', 0)); // ms since the last door read
      if (since >= 0 && since < every - TOYOTA.tickSlackMs) return;
      this.quickRead().catch(() => {});                          // errors already logged
    } catch (e) {
      this.error('Toyota lock check not started:', e.message);
    }
  }

  // ------------------------------------------------------------------------
  // quickRead - v1.1.1: ONE cached door read (lib readDoors). Updates Locked / Open and the stored last good values.
  // Failures only log (the full read keeps its own failure rules); HTTP 429 slows the lock check. Never throws.
  // ------------------------------------------------------------------------
  async quickRead() {
    if (this.busy) return;
    const key = this._loginKey();                                // login these tokens belong to
    this.busy = true;                                            // shared with read(): never two token users at once
    try {
      await this._set('quickAt', Date.now());
      const client = createToyota({ username: String(this.getSetting('username') || '').trim(),
        password: String(this.getSetting('password') || ''), vin: this.getData().id,
        tokens: this._get('tokens', null), request: this.request }); // request = desk-test fake
      try {
        const r = await client.readDoors({ doors: !this._get('noDoors', false) }); // 1-2 GETs (+ renewal), never a login
        const good = this._get('good', null);                    // last good full read
        if (good && (r.doors || r.climate)) {
          if (r.doors) {
            if (r.doors.locked === true || r.doors.locked === false) good.locked = r.doors.locked;
            good.openText = (r.doors.open || []).length ? r.doors.open.join(', ') : this.homey.__('read.closed');
          }
          if (r.climate) {                                       // v1.2: pre-heat state, same rules as _carStats
            good.preheatRunning = !!r.climate.running;
            const num = (v, o) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : o); // new number or old
            good.cabinC = num(r.climate.cabinC, good.cabinC);
            good.preheatTargetC = num(r.climate.targetC, good.preheatTargetC);
            good.heaters = r.climate.running ? (r.climate.heaters || []).join(', ') : '';
          }
          await this._set('good', good);
          await this._show(Object.assign({}, good, { readStatus: this.getCapabilityValue('toyota_read_status') || good.readStatus })); // review: keep "Last read" as it is
        }
        if (this._get('slowWarned', false)) {                    // our own "too many requests" warning: clear it
          await this._set('slowWarned', false);
          this.unsetWarning().catch(() => {});
        }
      } finally {
        if (this._get('tokensKey', null) === key) await this._set('tokens', client.tokens()); // renewed tokens kept
      }
    } catch (e) {
      if (e.code === 'rate') {
        await this._set('slowUntil', Date.now() + TOYOTA.lockSlowMs);
        await this._set('slowWarned', true);
        this.setWarning(this.homey.__('warn.slow')).catch(() => {});
        this.error('Toyota lock check: too many requests - every 60 min for the next hour');
      } else {
        this.log('Toyota lock check skipped/failed (' + (e.code || '?') + '):', e.message);
      }
    } finally {
      this.busy = false;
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
  // preheatCommand - v1.2 flow actions "Start pre-heat" / "Stop pre-heat". WAKES THE CAR. Checks the guards
  // (PREHEAT + settings), sends ONE command, counts it, asks for a fast check. Throws Error(reason) when refused.
  // ------------------------------------------------------------------------
  async preheatCommand(cmd, opts) {
    const stop = cmd === 'stop';                                 // stop or start
    if (this.settingsChanging || !this.getSetting('username') || !this.getSetting('password')) throw new Error(this.homey.__('ph.nologin'));
    const block = this._get('block', null);                      // refused login fingerprint
    if (block && block === this._loginKey()) throw new Error(this.homey.__('warn.login'));
    if (Date.now() < Number(this._get('deniedUntil', 0))) throw new Error(this.homey.__('warn.denied'));
    const now = Date.now();                                      // ms
    if (stop) {
      const since = now - Number(this._get('phStopAt', 0));      // ms since the last stop
      if (since >= 0 && since < PREHEAT.stopGapMs) throw new Error(this.homey.__('ph.wait'));
      const g = this._get('good', null);                         // review: last known pre-heat state
      const sinceStart = now - Number(this._get('phStartAt', 0)); // ms since our own last start
      const recentStart = sinceStart >= 0 && sinceStart < PREHEAT.stopAfterStartMs;
      if (!(g && g.preheatRunning === true) && !recentStart) throw new Error(this.homey.__('ph.notrunning'));
      const sd = this._get('phStopDay', null);                   // { day, stops }
      const today = this._day(now);                              // local date
      if (sd && sd.day === today && Number(sd.stops) >= PREHEAT.stopDaily) throw new Error(this.homey.__('ph.stopdaily', { max: PREHEAT.stopDaily }));
    } else {
      const t = Number(opts && opts.tempC);                      // chosen °C
      if (!Number.isFinite(t) || t < PREHEAT.tempMin || t > PREHEAT.tempMax) throw new Error(this.homey.__('ph.temp', { min: PREHEAT.tempMin, max: PREHEAT.tempMax }));
      const since = now - Number(this._get('phStartAt', 0));     // ms since the last start
      if (since >= 0 && since < PREHEAT.startGapMs) throw new Error(this.homey.__('ph.gap'));
      const today = this._day(now);                              // local date
      const d = this._get('phDay', null);                        // { day, starts }
      const starts = d && d.day === today ? Number(d.starts) || 0 : 0; // starts today so far
      const max = this._phNum('preheat_daily_max', 1, 10, PREHEAT.dailyDefault); // setting
      if (starts >= max) throw new Error(this.homey.__('ph.daily', { max }));
      const g = this._get('good', null);                         // last good read (battery, charging)
      const age = g ? now - Date.parse(g.at) : NaN;              // review: ms since that read
      if (!g || !Number.isFinite(age) || age > 2 * this._intervalMin() * 60000) throw new Error(this.homey.__('ph.stale'));
      const minPct = this._phNum('preheat_min_battery', 0, 50, PREHEAT.minBatteryDefault); // setting
      const pct = g ? Number(g.batteryPct) : NaN;                // last known battery %
      if (Number.isFinite(pct) && pct < minPct && !this._isCharging(g.chargingStatus)) throw new Error(this.homey.__('ph.battery', { pct: Math.round(pct), min: minPct }));
    }
    const waitUntil = Date.now() + PREHEAT.busyWaitMs;           // review: wait for a running read
    while (this.busy && Date.now() < waitUntil) await new Promise((res) => this.homey.setTimeout(res, 500));
    if (this.busy) throw new Error(this.homey.__('read.busy'));
    const key = this._loginKey();                                // login the tokens belong to
    if (this._get('tokensKey', null) !== key) throw new Error(this.homey.__('ph.nologin'));
    this.busy = true;                                            // shared with read / quickRead: one token user at a time
    let client = null;                                           // MyToyota client
    try {
      if (stop) {                                                // counted before sending (a time-out still counts)
        await this._set('phStopAt', now);
        const today = this._day(now);                            // local date
        const sd = this._get('phStopDay', null);                 // { day, stops }
        await this._set('phStopDay', { day: today, stops: (sd && sd.day === today ? Number(sd.stops) || 0 : 0) + 1 });
      }
      else {
        await this._set('phStartAt', now);
        const today = this._day(now);                            // local date
        const d = this._get('phDay', null);                      // { day, starts }
        await this._set('phDay', { day: today, starts: (d && d.day === today ? Number(d.starts) || 0 : 0) + 1 });
      }
      client = createToyota({ username: String(this.getSetting('username') || '').trim(),
        password: String(this.getSetting('password') || ''), vin: this.getData().id,
        tokens: this._get('tokens', null), request: this.request }); // request = desk-test fake
      const r = await client.preheat(stop ? 'stop' : 'start', opts || {}); // ONE command (wakes the car)
      this.log('Toyota pre-heat ' + (stop ? 'stop' : 'start') + ' accepted (request ' + (r.requestNo || '?') + ')');
      await this._set('quickAt', 0);                             // next tick (within a minute) reads the result
      return true;
    } catch (e) {
      this.error('Toyota pre-heat ' + (stop ? 'stop' : 'start') + ' failed (' + (e.code || '?') + '):', e.message);
      if (e.code === 'rate') { await this._set('slowUntil', Date.now() + TOYOTA.lockSlowMs); await this._set('slowWarned', true); this.setWarning(this.homey.__('warn.slow')).catch(() => {}); }
      throw new Error(e.code === 'skip' || e.code === 'unauth' ? this.homey.__('ph.nologin') : e.message);
    } finally {
      if (client && this._get('tokensKey', null) === key) await this._set('tokens', client.tokens()); // renewed tokens kept
      this.busy = false;
    }
  }

  // ------------------------------------------------------------------------
  // _blockSameLogin - review 29 Nov: a refused login also blocks every other car device with the same e-mail +
  // password, so one wrong password is not sent once per car. Never throws.
  // ------------------------------------------------------------------------
  _blockSameLogin() {
    try {
      const u = String(this.getSetting('username') || '').trim(); // refused e-mail
      const p = String(this.getSetting('password') || '');        // refused password
      for (const d of this.driver.getDevices()) {
        if (d === this || typeof d._loginKey !== 'function') continue;
        if (String(d.getSetting('username') || '').trim() !== u || String(d.getSetting('password') || '') !== p) continue;
        d.setStoreValue('block', d._loginKey()).catch(() => {}); // its own fingerprint of the same login
        d.setWarning(this.homey.__('warn.login')).catch(() => {});
      }
    } catch (e) {
      this.error('Toyota: other cars not blocked:', e.message);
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
    };
    try {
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
          const radius = Number(this.getSetting('home_radius')) || 150; // setting "At home within" (m)
          out.homeKm = Math.round(m / 100) / 10;                 // km, 1 decimal
          out.atHome = m <= radius;
        }
      }
      // pre-heat
      if (r.climate) {
        out.preheatRunning = !!r.climate.running;
        out.cabinC = keep(r.climate.cabinC, out.cabinC);
        out.preheatTargetC = keep(r.climate.targetC, out.preheatTargetC);
        out.heaters = r.climate.running ? (r.climate.heaters || []).join(', ') : ''; // off = no heaters
      }
      // v1.1: doors / windows (car's last status report)
      if (r.doors) {
        if (r.doors.locked === true || r.doors.locked === false) out.locked = r.doors.locked;
        out.openText = (r.doors.open || []).length ? r.doors.open.join(', ') : this.homey.__('read.closed'); // names or "all closed"
      }
    } catch (e) {
      this.error('Toyota extra fields not computed (battery % still OK):', e.message);
    }
    return out;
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
    if (m <= 0 || /^none$/i.test(st)) return st;
    const h = Math.floor(m / 60);                                // whole hours
    return st + ' – ' + (h ? h + ' h ' : '') + (m % 60) + ' min to full';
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
      toyota_charge_info: this._chargeText(g) || null,           // car's word + time to full
      toyota_odometer: n(g.odometerKm, 0),                       // km
      toyota_km_today: n(g.kmToday, 1),                          // km
      toyota_at_home: b(g.atHome),                               // yes / no
      toyota_home_distance: n(g.homeKm, 1),                      // km
      toyota_preheat: b(g.preheatRunning),                       // yes / no
      toyota_cabin_temperature: n(g.cabinC, 1),                  // °C
      toyota_preheat_target: n(g.preheatTargetC, 1),             // °C
      toyota_heaters: g.preheatRunning ? (g.heaters || this.homey.__('read.none')) : null, // text while pre-heat runs
      toyota_locked: b(g.locked),                                // v1.1: yes / no
      toyota_open: g.openText ? String(g.openText) : null,       // v1.1: open doors / windows
      toyota_car_reported: this._when(g.carAt),                  // "29 Nov 21:40"
      toyota_read_status: String(g.readStatus || ''),            // "✓ HH:MM"
    };
    for (const cap of Object.keys(vals)) {
      if (!this.hasCapability(cap)) continue;
      if (vals[cap] === null && this.getCapabilityValue(cap) === null) continue; // nothing new
      await this.setCapabilityValue(cap, vals[cap]).catch((e) => this.error('capability', cap, e.message));
    }
  }

  // _fire - trigger "Car data was read" (unknown = 0 / false / ''); never throws
  _fire(g, ok) {
    try {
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
        locked: g.locked === true,                               // v1.1: yes / no
        lock_known: g.locked === true || g.locked === false,     // v1.1: false = car sent no lock state (do not read as unlocked)
        open: String(g.openText || ''),                          // v1.1: open doors / windows, "all closed", '' = unknown
      };
      if (this.driver.readTrigger) this.driver.readTrigger.trigger(this, tokens).catch((e) => this.error('Toyota trigger failed:', e.message));
    } catch (e) {
      this.error('Toyota trigger not fired:', e.message);
    }
  }
}

module.exports = ToyotaCarDevice;
