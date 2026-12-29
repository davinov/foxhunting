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

## Linux computer

Chrome needs access to the USB device. Put this in `/etc/udev/rules.d/70-hackrf.rules`, then replug:

    ATTR{idVendor}=="1d50", ATTR{idProduct}=="6089", TAG+="uaccess"

If the connection still fails, the kernel driver may hold the device: `sudo rmmod hackrf`.

## Files

- `js/hackrf.js`: USB link, tuning, automatic gain
- `js/dsp.js`: FFT, channel power, noise floor
- `js/spectrum.js`: spectrum around the channel
- `js/main.js`: wires everything to the page
- Other files: same roles as in `meshcaching-ui`
