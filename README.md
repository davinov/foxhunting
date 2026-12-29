# Chasse SDR (HackRF)

Web page for fox hunting with a HackRF One: it measures the signal level on any frequency and maps it.
Copy of `meshcaching-ui`, with the MeshCaching device replaced by a HackRF.
Published with GitHub Pages: https://david.nowinsky.net/foxhunting/

The page talks to the HackRF with WebUSB. There is no driver or app to install on Android. It only receives.

Run locally: `python3 -m http.server 8000`, then open http://localhost:8000 in Chrome (USB and GPS need `localhost` or HTTPS).
Test: `node test.mjs` (uses a fake HackRF).

## Use

0. With a PortaPack, first choose "HackRF" mode on its screen. In its normal mode, the page cannot see it.
1. Plug the HackRF into the phone with a USB OTG cable or adapter, then tap "Connecter le HackRF". If it disconnects, use a powered USB hub.
2. Set the frequency and the channel width.
3. Tap a peak on the spectrum to tune to it. This also corrects the clock error of the HackRF.

- Levels are estimates ("dBm env."). Use them to compare places. "Correction du niveau" shifts them if you have a reference.
- The gain is automatic and is removed from the level, so levels stay comparable. If it still saturates, use a smaller antenna.
- The page measures power only. It does not decode, so any signal in the channel counts.
- Keep the RF amp off near a transmitter: a strong signal can damage it.

## Indoors: 40C3 plan

Open the layer menu at the top right of the map and choose "40C3". The plan comes from c3nav.

1. Choose your floor.
2. Tap the plan where you stand. Stay there for up to 10 seconds: the strongest signal is saved at this place.
3. Move and tap again. Each floor button shows the best level found there.

The plan also shows your GPS position. If the phone reports 20 m or better, points are saved without a tap,
on the floor you selected. GPS does not know the floor, so change it when you take the stairs. A tap always wins for 10 seconds.

Untick "GPS" under the chart to turn it off. Then only taps save points on the plan.

A web page cannot read WiFi networks, so it cannot use c3nav WiFi positioning. The c3nav Android app can: use it to see where
you are, then tap the same place here.

The plan needs a network connection. Its settings are in `js/plan.js`.

## Linux computer (only if Chrome says "Access denied")

Put this in `/etc/udev/rules.d/70-hackrf.rules`, then replug:

    ATTR{idVendor}=="1d50", ATTR{idProduct}=="6089", TAG+="uaccess"

If the connection still fails, the kernel driver may hold the device: `sudo rmmod hackrf`.

## Files

- `js/hackrf.js`: USB link, tuning, automatic gain
- `js/dsp.js`: FFT, channel power, noise floor
- `js/spectrum.js`: spectrum around the channel
- `js/plan.js`: 40C3 plan, GPS to plan conversion
- `js/main.js`: wires everything to the page
- Other files: same roles as in `meshcaching-ui`
