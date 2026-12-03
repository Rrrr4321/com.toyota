// Toyota (com.toyota) - app.js - app entry + command record API - v1.4.6 - 2026-12-03 19:00
// ------------------------------------------------------------------------
// Key Features:
// - Target: this app. Every car is a device (drivers/car) that reads itself.
// - v1.4: getCommands(query) - the command records of every car (device store cmdLog, newest last), for the app API
//   GET /api/app/com.toyota/commands (api.js). Read only; it sends nothing to Toyota.
// ------------------------------------------------------------------------
// Arguments:
// - getCommands(query): query.limit (optional, 1-50) = only the newest N records per car.
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 02:00, job "Toyota app for the Homey App Store"): first store version.
// - v1.4.0 (1 Dec 2026 10:30, Rene via POC: automated user test, command timing record readable over the API):
//   + getCommands for api.js.
// - v1.4.3 (2 Dec 2026 16:30, Rene via POC: App Store review): comments added to every bare line, no code change.
// - v1.4.6 (3 Dec 2026 19:00, DESK, numbered by the release owner; ships with the next store release, Rene via POC after a forum tip): Homey's memory / CPU warning events
//   (this.homey 'memwarn' / 'cpuwarn', sent before Homey stops the app) -> one app log line with the warning count / limit
//   and this app's own memory (RSS + heap MB), so a silent restart can be traced in the app log.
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
}

module.exports = ToyotaApp;                                      // Homey loads the app from here
