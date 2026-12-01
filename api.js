// Toyota (com.toyota) - api.js - app web API - v1.4.0 - 2026-12-01 10:30
// ------------------------------------------------------------------------
// Key Features:
// - Target: this app (app.js). GET /api/app/com.toyota/commands = the command records of every car (read only,
//   owner login needed - the route is not public). Declared in .homeycompose/app.json "api".
// ------------------------------------------------------------------------
// Arguments:
// - GET /commands?limit=N (optional, 1-50 newest records per car).
// ------------------------------------------------------------------------
// Version Review:
// - v1.4.0 (1 Dec 2026 10:30, Rene via POC: automated user test): first version, getCommands.
// ------------------------------------------------------------------------
// User Config:
// (none)
// ------------------------------------------------------------------------

module.exports = {
  // getCommands - GET /commands: hand the query to the app
  async getCommands({ homey, query }) {
    return homey.app.getCommands(query || {});
  },
};
