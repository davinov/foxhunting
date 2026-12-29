// Liaison avec le HackRF en WebUSB, en reception seulement.
// Numeros de commande : libhackrf (host/libhackrf/src/hackrf.c).
// Ce module ne touche pas a la page : il appelle les fonctions passees a initRadio().
import { createMeter, RATE, OFFSET } from './dsp.js';

const FILTERS = [{ vendorId: 0x1d50, productId: 0x6089 }];
const MODE = 1, SAMPLE_RATE = 6, FILTER_BW = 7, FREQ = 16, AMP = 17, LNA = 19, VGA = 20, ANTENNA = 23;
const CHUNK = 131072;         // octets par lecture : 33 ms
const QUEUE = 4;              // lectures en attente, pour ne rien perdre entre deux
const WINDOW = 15;            // lectures par mesure : 0,5 s
const GAIN_MAX = 80, GAIN_START = 64, GAIN_STEP = 8;
const GAIN_HOLD = 300;        // lectures calmes (10 s) avant de remonter le gain : une balise
                              // qui emet par salves ne doit pas saturer a chaque fois
const AMP_DB = 11;            // gain typique de l'ampli RF d'entree

export const canUsb = 'usb' in navigator;

let on = { measure() {}, state() {} };
let dev = null, busy = false, skip = 0;
let gain = GAIN_START, amp = false, freq = 433.92e6;
const meter = createMeter();

// on.measure({ level, noise, snr, spec, gain, sat }) deux fois par seconde ;
// on.state('connecting' | 'connected' | 'lost' | 'idle', { name, err })
export function initRadio(handlers) { on = handlers; }
export const isConnected = () => !!dev;

// --- Commandes ---
const setup = (request, value, index) => ({ requestType: 'vendor', recipient: 'device', request, value, index });

async function out(request, value = 0, index = 0, words = []) {
  const r = await dev.controlTransferOut(setup(request, value, index), new Uint32Array(words));
  if (r.status !== 'ok') throw new Error('commande ' + request + ' refusée');
}
async function gainStage(request, value) {
  const r = await dev.controlTransferIn(setup(request, 0, value), 1);
  if (r.status !== 'ok' || !r.data.getUint8(0)) throw new Error('gain refusé');
}

// Apres un reglage, les lectures deja en file datent d'avant : on les jette
const settle = () => { skip = QUEUE + 1; };

// LNA (0-40 dB, pas de 8) baisse en dernier recours : il fait la sensibilite
async function setGain(g) {
  gain = Math.min(GAIN_MAX, Math.max(0, g));
  const lna = Math.min(40, Math.max(0, gain - 16)), vga = gain - lna;
  settle();
  await gainStage(LNA, lna);
  await gainStage(VGA, vga);
  settle();
}
async function sendFreq() {
  const hz = Math.round(freq - OFFSET);
  settle();
  await out(FREQ, 0, 0, [Math.floor(hz / 1e6), hz % 1e6]);
  settle();
  meter.reset();
}

export const setBandwidth = bw => meter.setBandwidth(bw);
export async function tune(hz) { freq = hz; if (dev) await sendFreq().catch(fail); }
export async function setAmp(v) {
  amp = v;
  if (!dev) return;
  settle();
  await out(AMP, +amp).then(settle, fail);
}
// Une commande refusee : on ferme, la boucle de lecture s'arrete et le signale
function fail(e) { if (dev) { failure = e; dev.close().catch(() => {}); } }
let failure = null;

// --- Connexion ---
// pick : ouvre le choix de l'appareil ; sinon reprend un HackRF deja autorise
export async function connect(pick) {
  if (busy || !canUsb) return;
  busy = true; failure = null;
  let err;
  try {
    const d = pick ? await navigator.usb.requestDevice({ filters: FILTERS })
      : (await navigator.usb.getDevices()).find(x => FILTERS.some(f => f.vendorId === x.vendorId && f.productId === x.productId));
    if (!d) return;
    on.state('connecting', {});
    await d.open();
    dev = d;
    await d.selectConfiguration(1);
    await d.claimInterface(0);
    await out(MODE, 0);
    await out(ANTENNA, 0);                    // pas de tension sur l'antenne
    await out(SAMPLE_RATE, 0, 0, [RATE, 1]);
    await out(FILTER_BW, 1.75e6 & 0xffff, 1.75e6 >> 16);
    await out(AMP, +amp);
    await setGain(GAIN_START);
    await sendFreq();
    await out(MODE, 1);                       // reception
    on.state('connected', { name: d.productName || 'HackRF' });
    await receive(d);
  } catch (e) {
    if (e.name === 'NotFoundError' && !dev) { on.state('idle', {}); return; }  // choix annule
    err = failure || e;
  } finally {
    busy = false;
    if (dev) { await out(MODE, 0).catch(() => {}); await dev.close().catch(() => {}); dev = null; }
  }
  on.state('lost', { err });
}

async function receive(d) {
  const read = () => { const p = d.transferIn(1, CHUNK); p.catch(() => {}); return p; };
  const queue = Array.from({ length: QUEUE }, read);
  let n = 0, quiet = 0, sat = false;
  for (;;) {
    const r = await queue.shift();
    if (r.status !== 'ok') throw new Error('USB ' + r.status);
    queue.push(read());
    if (skip > 0) { skip--; continue; }
    const iq = new Int8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);

    let peak = 0, clipped = 0;
    for (const v of iq) { const a = Math.abs(v); if (a > peak) peak = a; if (a >= 127) clipped++; }
    meter.push(iq, gain + (amp ? AMP_DB : 0));
    n++;

    // Gain automatique : baisse des que ca sature, remonte apres un long calme
    if (clipped > iq.length / 1000) {
      quiet = 0; sat = true;
      if (gain > 0) await setGain(gain - GAIN_STEP);
    } else if (peak > 40) quiet = 0;
    else if (++quiet >= GAIN_HOLD && gain < GAIN_MAX) { quiet = 0; await setGain(gain + GAIN_STEP); }

    if (n >= WINDOW) {
      const m = meter.read();
      if (m) on.measure({ ...m, gain, sat });
      n = 0; sat = false;
    }
  }
}
