// Toyota (com.toyota) - app.js - app entry + command record + diagnostics API - v1.9.1 - 2026-12-16 21:30
// ------------------------------------------------------------------------
// Key Features:
// - Target: this app. Every car is a device (drivers/car) that reads itself.
// - v1.4: getCommands(query) - the command records of every car (device store cmdLog, newest last), for the app API
//   GET /api/app/com.toyota/commands (api.js). Read only; it sends nothing to Toyota.
// - v1.6.0: getDiagnostics() - app version + each car's diagnostics (device.diagnostics: no login data) for
//   GET /api/app/com.toyota/diagnostics and the app's diagnostics page (settings/index.html).
// - v1.6.0: getWidgetCar(id) - the values of one car for the dashboard widget (from its capabilities, read only).
// ------------------------------------------------------------------------
// Arguments:
// - getCommands(query): query.limit (optional, 1-50) = only the newest N records per car.
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 02:00, job "Toyota app for the Homey App Store"): first store version.
// - v1.4.0 (1 Dec 2026 10:30, owner: automated user test, command timing record readable over the API):
//   + getCommands for api.js.
// - v1.4.3 (2 Dec 2026 16:30, owner: App Store review): comments added to every bare line, no code change.
// - v1.4.6 (3 Dec 2026 19:00, DESK, numbered by the release owner; ships with the next store release, owner after a forum tip): Homey's memory / CPU warning events
//   (this.homey 'memwarn' / 'cpuwarn', sent before Homey stops the app) -> one app log line with the warning count / limit
//   and this app's own memory (RSS + heap MB), so a silent restart can be traced in the app log.
// - v1.6.0 (14 Dec 2026 15:00, owner "do all" after the forum study of other car apps): + getDiagnostics,
//   + getWidgetCar for the dashboard widget "Toyota" (widgets/car).
// - v1.6.1 (14 Dec 2026 15:25, live check on the test Homey): diagnostics list cars as "car N" (a car name held plate + full VIN);
//   getWidgetCar returns matched (false = the widget id matched no car and the one-car fallback was used).
// - v1.8.0 (14 Dec 2026 19:40, owner "each car shows its own picture"): getWidgetCar also gives picture (the car's own Toyota
//   picture link from the device store, or null).
// - v1.9.1 (16 Dec 2026 21:30, independent code review): no private names in comments (neutral words: owner, tester, test Homey); getWidgetCar also gives allClosed (the widget needs no
//   English compare).
// ------------------------------------------------------------------------
// User Config:
// API_LIMIT - target: the app API GET /commands - records per car at most (the device keeps the same number)
const API_LIMIT = 50;
// ------------------------------------------------------------------------

const Homey = require('homey');                                  // Homey Apps SDK v3

class ToyotaApp extends Homey.App {                              // the app itself (cars are devices of driver 'car')
  // onInit - log the start (cars are devices)
  async onInit() {
    this.log('Toyota app started - cars are devices');            // app log line at start
    // v1.4.6 memwarn (3 Dec) Homey memory / CPU warning (SDK events, data { count, limit }): one app log line with this app's memory
    const warnLine = (kind) => (d) => {                          // warnLine - listener for one warning kind
      try {
        const u = process.memoryUsage();                         // this app's process memory now
        const mb = (x) => (x / 1048576).toFixed(1);              // bytes -> MB, 1 decimal
        this.log('Homey ' + kind + ' warning ' + (d && d.count) + ' of ' + (d && d.limit) + ': rss ' + mb(u.rss) + ' MB, heap ' + mb(u.heapUsed) + ' MB'); // one log line
      } catch (e) { this.error(kind + ' warning line failed', e); } // a warning line never throws
    };
    if (typeof this.homey.on === 'function') {                // a real Homey always has it; desk-test fakes may not
      this.homey.on('memwarn', warnLine('memory'));              // too much memory
      this.homey.on('cpuwarn', warnLine('CPU'));                 // too much CPU
    }
  }

  // ------------------------------------------------------------------------
  // getCommands - v1.4: { app version, now, cars: [{ name, records }] }; records newest last; never throws for one car
  // ------------------------------------------------------------------------
  async getCommands(query) {
    const raw = Number(query && query.limit);                    // optional limit from the URL
    const limit = Number.isFinite(raw) && raw >= 1 ? Math.min(API_LIMIT, Math.floor(raw)) : API_LIMIT; // in range
    let devices = [];                                            // car devices of this app
    try { devices = this.homey.drivers.getDriver('car').getDevices(); } catch (e) { devices = []; } // no driver yet = no cars
    const cars = devices.map((d) => {                            // per car: its name + newest records
      // one car's records; a broken car gives an error entry instead of failing the whole answer
      try { return { name: d.getName(), records: d.getCommandLog().slice(-limit) }; } catch (e) { return { name: '?', records: [], error: e.message }; }
    });
    // the API answer: app id, installed version, server time, cars
    return { app: 'com.toyota', version: this.homey.manifest ? this.homey.manifest.version : null, now: new Date().toISOString(), cars };
  }

  // ------------------------------------------------------------------------
  // getDiagnostics - v1.6.0: { app, version, now, memoryMb, cars: [device.diagnostics()] }; never throws for one car
  // ------------------------------------------------------------------------
  async getDiagnostics() {
    let devices = [];                                            // car devices of this app
    try { devices = this.homey.drivers.getDriver('car').getDevices(); } catch (e) { devices = []; } // no driver yet = no cars
    let memoryMb = null;                                         // this app's memory (RSS MB)
    try { memoryMb = Math.round(process.memoryUsage().rss / 104857.6) / 10; } catch (e) { memoryMb = null; }
    const cars = devices.map((d, i) => Object.assign({ car: 'car ' + (i + 1) }, typeof d.diagnostics === 'function' ? d.diagnostics() : {})); // per car; v1.6.1 'car N', never the name (plate / VIN)
    return { app: 'com.toyota', version: this.homey.manifest ? this.homey.manifest.version : null, now: new Date().toISOString(), memoryMb, cars };
  }

  // ------------------------------------------------------------------------
  // getWidgetCar - v1.6.0: one car's values for the widget; id = Homey device id (unknown id + one car = that car).
  // Returns { found: false } when no car matches. Read only (capability values), never calls Toyota.
  // ------------------------------------------------------------------------
  async getWidgetCar(id) {
    let devices = [];                                            // car devices of this app
    try { devices = this.homey.drivers.getDriver('car').getDevices(); } catch (e) { devices = []; }
    const idOf = (d) => { try { return typeof d.getId === 'function' ? d.getId() : (d.id || d.__id || null); } catch (e) { return null; } }; // Homey device id
    let d = devices.find((x) => idOf(x) === id);                 // the chosen car
    const matched = !!d;                                         // true = the widget's id matched a car (live check: getId is not in the SDK docs)
    if (!d && devices.length === 1) d = devices[0];              // one car: that one
    if (!d) return { found: false };
    const v = (c) => (d.hasCapability(c) ? d.getCapabilityValue(c) : null); // capability value or null
    return { found: true, matched, picture: d.getStoreValue('picUrl') || null, name: d.getName(), battery: v('measure_battery'), rangeKm: v('toyota_range'), fuel: v('toyota_fuel'),
      fuelRangeKm: v('toyota_fuel_range'), charging: v('toyota_charging'), locked: v('toyota_locked'), open: v('toyota_open'), allClosed: typeof d._t === 'function' ? v('toyota_open') === d._t('read.closed') : null, // v1.9.1: widget needs no English compare
      preheat: v('toyota_preheat'), atHome: v('toyota_at_home'), reported: v('toyota_car_reported'), readStatus: v('toyota_read_status'),
      dataAgeMin: typeof d.dataAgeMin === 'function' ? d.dataAgeMin() : null };
  }
}

module.exports = ToyotaApp;                                      // Homey loads the app from here
