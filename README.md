# Toyota for Homey

A community app that shows your electric Toyota in [Homey](https://homey.app): battery level, range, charging,
odometer, kilometres driven today, distance from home and pre-heating - as a device you can use in Flows.

> Not made, endorsed or supported by Toyota. "Toyota" and "MyToyota" are trademarks of Toyota Motor Corporation.

## What you need
- A Homey Pro (firmware 12 or newer).
- A **MyToyota Europe** account (the one you use in the MyToyota phone app) with your car added and its
  connected services active.
- An electric Toyota (tested on a bZ4X). Hybrids and Toyota accounts outside Europe are not supported yet.

## How to use it
1. Install **Toyota** from the Homey App Store.
2. Add a device: *Toyota > Car*, log in with your MyToyota e-mail and password, pick your car.
3. The car's values appear on the device and in Insights. The app reads them every 15 minutes (you can change
   this in the device settings, minimum 15 minutes).

### On the device
Battery, range, charging (yes/no) and the car's own charging status, odometer, driven today, distance from
home, at home, pre-heat, cabin temperature (only while pre-heating), pre-heat target, heaters on, when the car
last reported, and the result of the last read.

### Flow cards
- **When:** Car data was read (all values as tags) - Reading the car failed - The car arrived home / left home -
  Charging started / stopped - Pre-heat started / stopped - The range changed - The odometer changed - and
  Homey's own battery cards.
- **And:** The car is / is not at home - The car is / is not charging - Pre-heat is / is not running.
- **Then:** Read the car now.

## Reading never wakes the car (your car's 12 V battery)
Every electric car also has a small 12 V battery that powers its electronics. When an app asks the Toyota cloud
to *refresh* the car or to send a command (pre-heat, start charging, lock), the cloud wakes the car up, and each
wake-up uses power from that 12 V battery. Users of other Toyota integrations have reported a flat 12 V battery
after frequent wake-ups (pytoyoda issue 475) - and a flat 12 V battery can leave the car unable to start.

This app therefore never wakes the car to read it. It reads the last report the car sent by itself (full read at
most every 15 minutes, locks and pre-heat state every minute). The car reports a lock change or a pre-heat start
within seconds (tested on a bZ4X, 29 Nov 2026), so these show within about a minute.

The only command is **pre-heat start (at a temperature you choose) / stop** (since 1.2), sent only when one of your
Flows asks for it; how long it runs and which heaters are used follow the car's own settings. When to pre-heat (an
alarm, the outside temperature, the car at home) is up to your Flow. Each command
wakes the car once, so the app limits it: one start per 10 minutes, a daily maximum (device setting, default 4) and
no start below a battery level you choose (default 20 %) unless the car is charging. Please do not use other tools to
force frequent refreshes of your car.

**Pre-heat = cabin only.** It warms the cabin (and the seat / steering / window heaters set in the car), like the
button in the MyToyota app. Battery pre-conditioning is not offered: neither the Toyota cloud interface nor the
MyToyota app (checked on a bZ4X, 29 Nov 2026) has a remote command for it.

## Safe for your car and your account
- Reading uses only the last report your car sent to the Toyota cloud and never wakes the car. The code allows a
  fixed list of read addresses and ONE command address (pre-heat); it never refreshes, locks, unlocks or charges.
- If MyToyota refuses the login, the app stops trying until you log in again with *Repair* on the device, so Toyota
  does not lock your account.
- If Toyota accepts the login but refuses the car data, the app waits 12 hours. After 3 other failures in a row it
  tries once an hour. Problems show as a warning on the device.
- Your password is not kept: it goes only to Toyota's own login server when you add a car or use *Repair*. The app
  keeps your e-mail and the login tokens Toyota gives it, on your Homey only.

## Problems or ideas
Forum topic: https://community.homey.app/t/app-pro-toyota-test-version/162841

Please open an issue: **[Report a problem / suggest an idea](../../issues/new/choose)**.
Helpful to include: Homey model and firmware, app version, car model and year, what you saw on the device
(the *Last read* value and any warning), and roughly when it happened. Never post your password or VIN.

## Credits and licence
- MIT licence - free to use, copy and change; see [LICENSE](LICENSE).
- The MyToyota Europe login flow is ported from [pytoyoda](https://github.com/pytoyoda/pytoyoda) (MIT).

## For developers
```
npm test                          # desk test: fake Homey + fake Toyota cloud, no network
homey app validate --level publish
homey app run                     # run on your own Homey
```
