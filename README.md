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

## Read only, and safe for your account
- The app only **reads** the last report your car sent to the Toyota cloud. It never wakes the car, never sends a
  command and never changes anything in the car (the code allows only five read-only addresses).
- If MyToyota refuses the login, the app stops trying until you change the e-mail or password in the device
  settings (or use *Read the car now*), so Toyota does not lock your account.
- If Toyota accepts the login but refuses the car data, the app waits 12 hours. After 3 other failures in a row it
  tries once an hour. Problems show as a warning on the device.
- Your e-mail and password are kept on your Homey only and sent only to Toyota's own login server.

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
