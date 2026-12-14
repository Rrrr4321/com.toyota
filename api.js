// Toyota (com.toyota) - api.js - app web API - v1.6.0 - 2026-12-14 15:00
// ------------------------------------------------------------------------
// Key Features:
// - Target: this app (app.js). GET /api/app/com.toyota/commands = the command records of every car (read only,
//   owner login needed - the route is not public). Declared in .homeycompose/app.json "api".
// - v1.6.0: GET /api/app/com.toyota/diagnostics = each car's state for the app's diagnostics page (settings/index.html):
//   last read, login state (no e-mail, password or tokens), waits, settings, newest 5 commands. Read only.
// ------------------------------------------------------------------------
// Arguments:
// - GET /commands?limit=N (optional, 1-50 newest records per car).
// - GET /diagnostics (v1.6.0): no arguments.
// ------------------------------------------------------------------------
// Version Review:
// - v1.4.0 (1 Dec 2026 10:30, Rene via POC: automated user test): first version, getCommands.
// - v1.4.3 (2 Dec 2026 16:30, Rene via POC: App Store review): comments added to every bare line, no code change.
// - v1.6.0 (14 Dec 2026 15:00, Rene "do all" after the forum study): + getDiagnostics.
// ------------------------------------------------------------------------
// User Config:
// (none)
// ------------------------------------------------------------------------

module.exports = {                                               // routes declared in .homeycompose/app.json "api"
  // getCommands - GET /commands: hand the query to the app
  async getCommands({ homey, query }) {
    return homey.app.getCommands(query || {});                   // no query = all records (app.js limits them)
  },
  // getDiagnostics - v1.6.0 GET /diagnostics: hand over to the app
  async getDiagnostics({ homey }) {
    return homey.app.getDiagnostics();                           // app version + each car's diagnostics()
  },
};
