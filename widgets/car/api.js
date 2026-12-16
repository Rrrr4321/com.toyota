// Toyota (com.toyota) - widgets/car/api.js - dashboard widget API - v1.9.1 - 2026-12-16 21:30
// ------------------------------------------------------------------------
// Key Features:
// - Target: the "Toyota" dashboard widget (widgets/car/public/index.html). GET / ?id=<Homey device id> = the values
//   the widget shows for that car, from the device's own capabilities (read only; never calls Toyota).
// ------------------------------------------------------------------------
// Arguments:
// - GET /?id=<device id> (the id from Homey.getDeviceIds() in the widget). Unknown id with only one car = that car.
// ------------------------------------------------------------------------
// Version Review:
// - v1.6.0 (14 Dec 2026 15:00, owner "do all" after the forum study of other car apps): first version.
// - v1.9.1 (16 Dec 2026 21:30, independent code review): no private names in comments (neutral words: owner, tester, test Homey).
// ------------------------------------------------------------------------
// User Config:
// (none)
// ------------------------------------------------------------------------

module.exports = {                                               // routes declared in widget.compose.json "api"
  // getCar - GET /: one car's widget values
  async getCar({ homey, query }) {
    return homey.app.getWidgetCar(String((query && query.id) || '')); // app.js picks the car and its values
  },
};
