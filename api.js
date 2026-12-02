// Toyota (com.toyota) - api.js - app web API - v1.4.3 - 2026-12-02 16:30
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
// - v1.4.3 (2 Dec 2026 16:30, Rene via POC: App Store review): comments added to every bare line, no code change.
// ------------------------------------------------------------------------
// User Config:
// (none)
// ------------------------------------------------------------------------

module.exports = {                                               // routes declared in .homeycompose/app.json "api"
  // getCommands - GET /commands: hand the query to the app
  async getCommands({ homey, query }) {
    return homey.app.getCommands(query || {});                   // no query = all records (app.js limits them)
  },
};
