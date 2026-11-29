// Toyota (com.toyota) - app.js - app entry - v1.0.0 - 2026-11-29 02:00
// ------------------------------------------------------------------------
// Key Features:
// - Target: this app. Nothing to do at app level: every car is a device (drivers/car) that reads itself.
// ------------------------------------------------------------------------
// Arguments:
// - none
// ------------------------------------------------------------------------
// Version Review:
// - v1.0.0 (29 Nov 2026 02:00, job "Toyota app for the Homey App Store"): first store version.
// ------------------------------------------------------------------------
// User Config:
// (none)
// ------------------------------------------------------------------------

const Homey = require('homey');                                  // Homey Apps SDK v3

class ToyotaApp extends Homey.App {
  // onInit - log the start (read only, cars are devices)
  async onInit() {
    this.log('Toyota app started - read only, cars are devices');
  }
}

module.exports = ToyotaApp;
