// Toyota (com.toyota) - drivers/car/driver.js - pairing + Repair + flow cards - v1.9.1 - 2026-12-16 21:30
// ------------------------------------------------------------------------
// Key Features:
// - Target: the "Car" devices of this app (one device per car on a MyToyota Europe account).
// - Pairing (v1.1: an intro page first - read only, no wake-ups, login stays on the Homey):
//   MyToyota e-mail + password (login_credentials) -> list of the cars on the account -> add.
//   The login is checked once; a refused login is shown to the person and never retried by itself.
// - v1.5.0 no password kept: pairing hands each car its OWN token set (the first car the check login's tokens, every
//   other car one more login while the password is still in memory) and no password. Repair (login_credentials):
//   log in again or with another account; the car must be on that account. Every other car of this app on the same
//   account gets its own fresh login in the same Repair, so one Repair fixes them all.
// - v1.6.0: condition "The car's data is older than" (device.dataAgeMin), actions "Read the car every" / "Check the
//   locks every" (device.setReadInterval).
// - Flow cards: conditions "at home" / "charging" / "pre-heat running" / "locked" (v1.1), actions "Start pre-heat" /
//   "Stop pre-heat" (v1.2, device.preheatCommand - wakes the car, guarded there), action "Read the car now",
//   device triggers "Car data was read" and "Reading the car failed" (fired by device.js).
// - v1.3: actions "Lock the car", "Unlock the car", "Send a command to the car" (list), "Charge now", "Set the car's
//   next charge" (device.carCommand - wakes the car, guarded there); trigger "A car command finished".
// - v1.4.5: trigger "The fuel level dropped below" (argument level %, only for cars with a fuel level), fired by
//   device.js with state { prev, now }; it runs when prev >= level > now.
// ------------------------------------------------------------------------
// Arguments:
// - pair session handlers: 'login' ({ username, password }) -> true / Error; 'list_devices' -> device list
// - v1.5.0 repair session handler: 'login' ({ username, password }) -> true / false (refused) / Error (reason)
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 02:00, job "Toyota app for the Homey App Store"): first store version.
// - v1.1.0 (29 Nov 2026 15:00, job "Toyota app 1.1", owner V1): + condition "The car is locked"; pair intro page
//   (drivers/car/pair/intro.html, no code here).
// - v1.2.0 (29 Nov 2026 17:15, job "Toyota app 1.2"): + actions preheat_start (temperature, minutes) / preheat_stop.
//   Review (second agent, same day): only the FIRST car of one pairing gets the pairing tokens (two cars sharing one
//   refresh token could cancel each other's renewal); the others log in at their first read.
// - v1.2.1 (29 Nov 2026 18:30, owner D3 "much simpler"): "Start pre-heat" takes only the temperature; how long it runs
//   and which heaters are used = the car's own settings. Timing / weather / at-home logic belongs in the user's Flow.
// - v1.3.0 (30 Nov 2026 13:30, job "Toyota car commands", owner: all possible write functions): + car command cards
//   and trigger command_done (cmdTrigger).
// - v1.4.3 (2 Dec 2026 16:30, owner: App Store review): comments added to every bare line, no code change.
// - v1.4.5 (3 Dec 2026 18:30, owner: hybrid tester's wish list): + fuelBelowTrigger (fuel_below) run listener.
// - v1.5.0 (14 Dec 2026 13:00, owner: Athom reviewer's tip "store tokens, not the password"): pairing settings without
//   the password, every car its own pairing tokens (_ownTokens); onRepair (device.relogged). Pattern as other Homey
//   car apps (MySkoda, Volvo, the other MyToyota app): tokens only, Repair to log in again.
//   Second-agent review same day: after a failed extra login no further password is sent (pairing + Repair); pairing
//   works the extra logins out once per session (a second list_devices call sends nothing).
// - v1.6.0 (14 Dec 2026 15:00, owner "do all" after the forum study): data_older, set_interval, set_lock_interval.
// - v1.7.0 (14 Dec 2026 15:30, owner: one car on two accounts "better now"; opt-in wake / trips): device id = VIN + a
//   10-hex code of the e-mail (data.vin = VIN); a car the account already has is not offered again (also pre-1.7
//   ids); Repair hands its login only to devices of the same e-mail. + action fresh_data, trigger trip_ended.
// - v1.7.0 review same day: cars already added are left out BEFORE the extra logins (no password sent for them; all
//   added = pair.all_added); a Repair to an e-mail that already has this car is refused (pair.dup_car).
// - v1.7.1 (14 Dec 2026 15:40, second review): new device ids get 6 random hex after the account code (a car moved to
//   another account by Repair can be paired with the first account again); the Repair loop skips a sibling whose
//   car the new account already has (no duplicate, no password sent for it).
// - v1.9.0 (16 Dec 2026 20:10, after the 16 Dec Toyota cloud outage, owner's go): triggers
//   read_failing ("Reading keeps failing", once when reading stops) and read_ok_again ("Reading works again").
// - v1.9.1 (16 Dec 2026 21:30, independent code review): no private names in comments (neutral words: owner, tester, test Homey); pairing / Repair errors in Homey's language
//   (_errText, locale "err"); this list sorted.
// ------------------------------------------------------------------------
// User Config:
// (none)
// ------------------------------------------------------------------------

const Homey = require('homey');                                  // Homey Apps SDK v3
const { createToyota } = require('../../lib/toyota');            // read-only MyToyota client
const crypto = require('crypto');                                // v1.7.0: short account code for device ids

// vinOf - v1.7.0: a device's VIN (data.vin since 1.7.0; older devices: data.id IS the VIN)
const vinOf = (d) => { const x = d.getData() || {}; return String(x.vin || x.id || '').toUpperCase(); };
// mailOf - v1.7.0: a device's MyToyota e-mail, lower case ('' when none)
const mailOf = (d) => String(d.getSetting('username') || '').trim().toLowerCase();
// accountCode - v1.7.0: 10 hex characters from the e-mail (sha256), so one car can be added once per account
const accountCode = (mail) => crypto.createHash('sha256').update(String(mail).trim().toLowerCase()).digest('hex').slice(0, 10);

class ToyotaCarDriver extends Homey.Driver {                    // the car driver: pairing + flow cards
  // ------------------------------------------------------------------------
  // onInit - flow cards
  // ------------------------------------------------------------------------
  async onInit() {
    this.readTrigger = this.homey.flow.getDeviceTriggerCard('car_read');       // every read
    this.failTrigger = this.homey.flow.getDeviceTriggerCard('read_failed');    // failed read
    this.cmdTrigger = this.homey.flow.getDeviceTriggerCard('command_done');    // v1.3: every car command
    this.failingTrigger = this.homey.flow.getDeviceTriggerCard('read_failing'); // v1.9.0: reading stopped (once)
    this.okAgainTrigger = this.homey.flow.getDeviceTriggerCard('read_ok_again'); // v1.9.0: reading works again (once)
    this.fuelBelowTrigger = this.homey.flow.getDeviceTriggerCard('fuel_below'); // v1.4.5: fuel level dropped below a limit
    this.tripTrigger = this.homey.flow.getDeviceTriggerCard('trip_ended');     // v1.7.0: a new trip (setting trips)
    this.fuelBelowTrigger.registerRunListener(async (args, state) => {          // runs for each Flow with this card
      const level = Number(args.level);                                         // the Flow's limit (%)
      return Number.isFinite(level) && state.prev >= level && state.now < level; // crossed downwards this read
    });
    this.homey.flow.getConditionCard('is_at_home')                // condition: car within the home radius
      .registerRunListener(async ({ device }) => device.getCapabilityValue('toyota_at_home') === true); // true only when known at home
    this.homey.flow.getConditionCard('is_charging')               // condition: car reports charging
      .registerRunListener(async ({ device }) => device.getCapabilityValue('toyota_charging') === true); // unknown = not charging
    this.homey.flow.getConditionCard('is_preheating')             // condition: pre-heat running
      .registerRunListener(async ({ device }) => device.getCapabilityValue('toyota_preheat') === true); // unknown = not running
    this.homey.flow.getConditionCard('is_locked')             // v1.1: car's last reported lock state
      .registerRunListener(async ({ device }) => device.getCapabilityValue('toyota_locked') === true);
    this.homey.flow.getActionCard('preheat_start')             // v1.2: wakes the car - guards in device.js
      .registerRunListener(async ({ device, temperature }) => device.preheatCommand('start',
        { tempC: Number(temperature), minutes: 0 }));            // v1.2.1: minutes = the car's own setting
    this.homey.flow.getActionCard('preheat_stop')              // v1.2: wakes the car
      .registerRunListener(async ({ device }) => device.preheatCommand('stop', {}));
    this.homey.flow.getActionCard('car_lock')                  // v1.3: wakes the car - guards in device.js
      .registerRunListener(async ({ device }) => { await device.carCommand('lock', {}); return true; });
    this.homey.flow.getActionCard('car_unlock')                // v1.3: only with the device setting "allow unlock"
      .registerRunListener(async ({ device }) => { await device.carCommand('unlock', {}); return true; });
    this.homey.flow.getActionCard('car_command')               // v1.3: one command from the list
      .registerRunListener(async ({ device, command }) => { await device.carCommand(String(command && command.id ? command.id : command), {}); return true; });
    this.homey.flow.getActionCard('charge_now')                // v1.3: only with the device setting "allow charging"
      .registerRunListener(async ({ device }) => { await device.carCommand('charge_now', {}); return true; });
    this.homey.flow.getActionCard('charge_timer')              // v1.3: the car's next charge time
      .registerRunListener(async ({ device, day, type, start, end }) => { await device.carCommand('charge_timer',
        { reservation: { day, chargeType: type, start, end } }); return true; }); // card args -> reservation (checked in device.js)
    // v1.6.0 condition: the car's last report is older than N minutes (no report yet = older)
    this.homey.flow.getConditionCard('data_older')
      .registerRunListener(async ({ device, minutes }) => { const a = device.dataAgeMin(); return a === null || a > Number(minutes); });
    this.homey.flow.getActionCard('set_interval')                // v1.6.0 action: device setting "Read every"
      .registerRunListener(async ({ device, minutes }) => device.setReadInterval('interval', minutes));
    this.homey.flow.getActionCard('set_lock_interval')           // v1.6.0 action: device setting "Lock check every"
      .registerRunListener(async ({ device, minutes }) => device.setReadInterval('lock_interval', minutes));
    this.homey.flow.getActionCard('fresh_data')                  // v1.7.0: WAKES THE CAR - only with allow_wake, command limits apply
      .registerRunListener(async ({ device }) => { await device.carCommand('fresh_data', {}); return true; });
    this.homey.flow.getActionCard('read_now')                    // action: read the car now (cached, never wakes it)
      .registerRunListener(async ({ device }) => {                // runs one manual read
        const r = await device.manualRead();                     // one read now
        if (!r.ok) throw new Error(r.error);                     // flow shows the reason
        return true;
      });
  }

  // _errText - v1.9.1: a lib error -> short text in Homey's language (locale "err.<code>", same keys as the device)
  _errText(e) {
    const code = e && e.code === 'unauth' ? 'skip' : (e && e.code);  // token old = the same text as no token
    const known = ['login', 'denied', 'net', 'http', 'data', 'auth', 'relogin', 'skip', 'refused', 'rate'].includes(code); // codes with a text
    const detail = e && e.detail ? e.detail : (e && e.status ? 'HTTP ' + e.status            // Toyota's reason / status
      : (e && e.message ? String(e.message).replace(/^Toyota: /, '').slice(0, 120) : '-')); // else the lib's short reason (second check: keep "no car on this account")
    return this.homey.__('err.' + (known ? code : 'other'), { detail });
  }

  // ------------------------------------------------------------------------
  // onPair - log in once, then list the cars on the account
  // ------------------------------------------------------------------------
  async onPair(session) {
    let username = '';                                           // typed e-mail
    let password = '';                                           // typed password
    let cars = [];                                               // cars found at login
    let tokens = null;                                           // tokens of that login (handed to the device)

    session.setHandler('login', async (data) => {                // login page: check the typed account once
      username = String(data.username || '').trim();            // e-mail without spaces around it
      password = String(data.password || '');                    // password as typed
      const client = createToyota({ username, password, request: this.request }); // fresh client, no stored tokens (request = desk-test fake)
      try {
        cars = await client.listCars();                          // full login + car list (GET only)
        tokens = client.tokens();                                // keep the login tokens for the first car
      } catch (e) {
        this.error('Pairing login failed:', e.code, e.message);  // app log (no password)
        if (e.code === 'login') return false;                    // Homey shows "wrong login"; the person retypes
        throw new Error(this._errText(e));                       // other problems: the reason in Homey's language (v1.9.1)
      }
      if (!cars.length) throw new Error(this.homey.__('pair.no_cars')); // account without cars: say so
      const mine = this.getDevices().filter((d) => mailOf(d) === username.toLowerCase()).map(vinOf); // v1.7.0: cars this account already has
      cars = cars.filter((c) => !mine.includes(String(c.vin).toUpperCase())); // review: hidden BEFORE any extra login
      if (!cars.length) throw new Error(this.homey.__('pair.all_added')); // review: every car already added: say so
      return true;                                               // login good -> next page
    });

    let owned = null;                                            // v1.5.0 review: tokens per car, worked out once per session
    session.setHandler('list_devices', async () => {            // car list page: one device per car
      if (!owned) {                                              // first call: logins now (a second call sends nothing)
        owned = [tokens];                                        // car 1: the check login's tokens
        let stop = false;                                        // review: a failed extra login ends the extra logins
        for (let i = 1; i < cars.length; i++) {                  // review: one refresh token per device - own login per car
          const r = stop ? null : await this._ownTokens(username, password); // { tokens } or { code }
          if (!r || !r.tokens) stop = true;                      // never send the password again after a failure
          owned.push(r && r.tokens ? r.tokens : null);
        }
      }
      const out = [];                                            // devices offered
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];                                       // one car on the account
        const own = owned[i];                                    // this car's own tokens (null = Repair later)
        out.push({
          name: c.name,                                          // nickname / model from the account
          data: { id: c.vin + '-' + accountCode(username) + '-' + crypto.randomBytes(3).toString('hex'), vin: c.vin }, // v1.7.0: VIN + account code (one car on two accounts = two devices); v1.7.1 + random (re-pair after a Repair)
          settings: { username, vin: c.vin },                    // v1.5.0: no password (shown only; Repair changes it)
          store: own ? { pairTokens: own } : {},                 // no tokens = the device asks for Repair
        });
      }
      return out;
    });
  }

  // _ownTokens - v1.5.0: one more login for a car's own token set -> { tokens } or { code } when it fails (logged,
  // never the password). Review: the caller sends no further password after a failure.
  async _ownTokens(username, password) {
    try {
      const client = createToyota({ username, password, request: this.request }); // fresh client (request = desk-test fake)
      await client.listCars();                                   // full login + car list
      return { tokens: client.tokens() };                        // this car's own tokens
    } catch (e) {
      this.error('Own login for a car failed:', e.code, e.message); // app log (no password)
      return { code: e.code || 'other' };
    }
  }

  // ------------------------------------------------------------------------
  // onRepair - v1.5.0: log in again (or with another account). The car must be on that account. Every other car of
  // this app on the same account gets its own fresh login too. A refused login returns false (Homey: wrong login).
  // ------------------------------------------------------------------------
  async onRepair(session, device) {
    session.setHandler('login', async (data) => {                // login page of the Repair
      const username = String(data.username || '').trim();      // e-mail without spaces around it
      const password = String(data.password || '');              // password as typed (memory only)
      const client = createToyota({ username, password, request: this.request }); // fresh client
      let cars = [];                                             // cars on this account
      try {
        cars = await client.listCars();                          // full login + car list (GET only)
      } catch (e) {
        this.error('Repair login failed:', e.code, e.message);   // app log (no password)
        if (e.code === 'login') return false;                    // Homey shows "wrong login"; the person retypes
        throw new Error(this._errText(e));                       // other problems: the reason in Homey's language (v1.9.1)
      }
      const vins = cars.map((c) => String(c.vin || '').toUpperCase()); // VINs on this account
      if (!vins.includes(vinOf(device))) throw new Error(this.homey.__('pair.wrong_car')); // car not on it
      const mails = [mailOf(device), username.toLowerCase()];    // v1.7.0: this car's old and new e-mail
      const twin = this.getDevices().some((d) => d !== device && vinOf(d) === vinOf(device) && mailOf(d) === mails[1]); // review: that account has this car already
      if (twin && mails[0] !== mails[1]) throw new Error(this.homey.__('pair.dup_car')); // review: no two devices of one car on one account
      await device.relogged(username, client.tokens());          // this car: the Repair login's tokens
      for (const d of this.getDevices()) {                       // other cars of this app on the same account
        if (d === device || typeof d.relogged !== 'function' || !vins.includes(vinOf(d))) continue;
        if (!mails.includes(mailOf(d))) continue;                // v1.7.0: never another person's device of the same car
        if (mails[0] !== mails[1] && this.getDevices().some((x) => x !== d && vinOf(x) === vinOf(d) && mailOf(x) === mails[1])) continue; // v1.7.1 review: the new account has this car already
        const own = await this._ownTokens(username, password);   // its own login (one refresh token per device)
        if (!own.tokens) break;                                  // review: never send the password again after a failure
        await d.relogged(username, own.tokens).catch((e) => this.error('Repair of another car failed:', e.message));
      }
      return true;                                               // done: Homey closes the Repair
    });
  }
}

module.exports = ToyotaCarDriver;                                // Homey loads the driver from here
