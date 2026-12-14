# Toyota for Homey

A community app that shows your Toyota in [Homey](https://homey.app) and lets your Flows send it commands:
battery, range, charging, odometer, kilometres driven today, distance from home, locks and open doors / windows,
pre-heat, and for hybrid and petrol cars the fuel level - as a device you can use in Flows.

> Not made, endorsed or supported by Toyota. "Toyota" and "MyToyota" are trademarks of Toyota Motor Corporation.

## What you need
- A Homey Pro (firmware 12.4.5 or newer).
- A **MyToyota Europe** account (the one you use in the MyToyota phone app) with your car added and its
  connected services active. Toyota accounts outside Europe are not supported.
- A connected Toyota. Reported working: bZ4X, C-HR+. Hybrid and petrol cars get fuel level, range on fuel and
  warning lights instead of the battery values.

## How to use it
1. Install **Toyota** from the Homey App Store (or the test version from the forum topic below).
2. Add a device: *Toyota > Car*, log in with your MyToyota e-mail and password, pick your car.
3. The car's values appear on the device and in Insights. The app reads them every 15 minutes (device setting,
   minimum 15 minutes) and checks the locks and pre-heat every minute (device setting, 1-15 minutes).
4. To log in again or use another MyToyota account: choose *Repair* for the device.

### On the device
Battery, range, charging (yes/no) and the car's own charging status, Homey's EV charging state, a low-battery
alarm (below a level you choose), odometer, driven today, distance from home, at home, pre-heat, cabin
temperature (only while pre-heating), pre-heat target, heaters on, locked, open doors / windows, when the car last
reported, the result of the last read and of the last command. Hybrid and petrol cars: fuel level, range on fuel
and the number of warning lights.

Buttons on the device page: lock / unlock, hazard lights on, horn, warning buzzer, tailgate unlock / lock, charge
now, pre-heat start / stop. They follow the same settings and limits as the Flow cards.

### Flow cards
- **When:** Car data was read (all values as tags) - Reading the car failed - A car command finished - The car
  arrived home / left home - Charging started / stopped - Pre-heat started / stopped - The car was locked /
  unlocked - Open doors / windows changed - The range changed - The odometer changed - The fuel level changed /
  dropped below - The range on fuel changed - The number of warning lights changed - and Homey's own battery cards.
- **And:** The car is / is not at home - charging - locked - Pre-heat is / is not running.
- **Then:** Start / stop pre-heat - Lock / unlock the car - Send a command to the car (tailgate, lights, horn,
  buzzer, find, ventilation, engine, windows) - Charge the car now - Set the car's next charge - Read the car now.

## Reading never wakes the car - commands do (your car's 12 V battery)
Every Toyota also has a small 12 V battery that powers its electronics. When an app asks the Toyota cloud to
*refresh* the car or to send a command, the cloud wakes the car up, and each wake-up uses power from that 12 V
battery. Users of other Toyota integrations have reported a flat 12 V battery after frequent wake-ups (pytoyoda
issue 475) - and a flat 12 V battery can leave the car unable to start.

**Reading** therefore never wakes the car: the app reads the last report the car sent by itself. The car reports a
lock change or a pre-heat start within seconds (tested on a bZ4X), so these show within about a minute. Values can
be up to 15 minutes old ("Car last reported" shows when the car sent them).

**Commands** (from your Flows or the device buttons) each wake the car once, so the app limits them with device
settings: commands per day (default 20), minutes between commands, the lowest battery level, and pre-heat starts
per day. Unlock / opening, engine start and charging commands are **off** until you allow them in the device
settings. Lock / off commands are always allowed within their own limits. Lights switched on by a command go off by
themselves after 5 minutes (setting). Toyota Europe has no "hazard lights off": the car switches them off itself
after about a minute. Please never build a Flow that sends commands in a loop.

**Pre-heat = cabin only.** It warms the cabin (and the seat / steering / window heaters set in the car), like the
button in the MyToyota app. Battery pre-conditioning is not offered: neither the Toyota cloud interface nor the
MyToyota app (checked on a bZ4X) has a remote command for it.

## Safe for your car and your account
- Reading uses only the last report your car sent to the Toyota cloud. The code allows a fixed list of read
  addresses and command addresses; it never asks the car to refresh.
- Your password is not kept: it goes only to Toyota's own login server when you add a car or use *Repair*. The app
  keeps your e-mail and the login tokens Toyota gives it, on your Homey only. Toyota's login stays valid as long as
  the app reads the car at least once every 90 days.
- If MyToyota refuses the login, the app stops trying until you log in again with *Repair*, so Toyota does not lock
  your account.
- If Toyota accepts the login but refuses the car data, the app waits 12 hours. After 3 other failures in a row it
  tries once an hour. Problems show as a warning on the device.

## Problems or ideas
Forum topic: https://community.homey.app/t/app-pro-toyota-test-version/162841

Please open an issue: **[Report a problem / suggest an idea](../../issues/new/choose)**.
Helpful to include: Homey model and firmware, app version, car model and year, what you saw on the device
(the *Last read* value and any warning), and roughly when it happened. Never post your password or VIN.

## Credits and licence
- MIT licence - free to use, copy and change; see [LICENSE](LICENSE).
- The MyToyota Europe login flow and the data / command addresses are ported from
  [pytoyoda](https://github.com/pytoyoda/pytoyoda) (MIT).

## For developers
```
npm test                          # desk test: fake Homey + fake Toyota cloud, no network
homey app validate --level publish
homey app run                     # run on your own Homey
```
