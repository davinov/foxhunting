// node test.mjs : verifie la mesure et la liaison USB avec un faux HackRF.
import assert from 'node:assert/strict';

const RATE = 2e6;
let amplitude = 0, hiss = 2e-4, gainLna = 0, gainVga = 0, reads = 0, maxReads = 0;
const sent = [], ready = new Map();   // signaux deja calcules : 8 par reglage
const ok = v => ({ status: 'ok', data: new DataView(Uint8Array.of(v).buffer) });
const device = {
  vendorId: 0x1d50, productId: 0x6089, productName: 'Faux HackRF',
  async open() {}, async close() {}, async selectConfiguration() {}, async claimInterface() {},
  async controlTransferOut(s, d) { sent.push([s.request, s.value, s.index, ...new Uint32Array(d.buffer)]); return { status: 'ok' }; },
  async controlTransferIn(s) { if (s.request === 19) gainLna = s.index; else gainVga = s.index; return ok(1); },
  async transferIn(ep, len) {
    assert.equal(ep, 1);
    if (reads++ >= maxReads) throw new Error('debranche');
    // Porteuse a +500 kHz (le canal) et bruit, avec le gain applique puis la saturation 8 bits
    const key = [amplitude, hiss, gainLna + gainVga, reads % 8].join();
    if (ready.has(key)) return ready.get(key);
    const g = 10 ** ((gainLna + gainVga) / 20) * 128, iq = new Int8Array(len);
    const clip = v => Math.max(-128, Math.min(127, Math.round(v)));
    const noise = () => (Math.random() + Math.random() + Math.random() - 1.5) * hiss * g;
    for (let i = 0; i < len; i += 2) {
      const a = 2 * Math.PI * 5e5 / RATE * (i / 2);
      iq[i] = clip(amplitude * g * Math.cos(a) + noise()); iq[i + 1] = clip(amplitude * g * Math.sin(a) + noise());
    }
    ready.set(key, { status: 'ok', data: new DataView(iq.buffer) });
    return ready.get(key);
  },
};
Object.defineProperty(globalThis, 'navigator', { configurable: true,
  value: { usb: { getDevices: async () => [device] } } });

const radio = await import('./js/hackrf.js');
async function run(dbfs, n = 160) {
  amplitude = dbfs === null ? 0 : 10 ** (dbfs / 20); reads = 0; maxReads = n; sent.length = 0;
  const got = []; let lost;
  radio.initRadio({ measure: m => got.push(m), state: (s, x) => { if (s === 'lost') lost = x.err; } });
  await radio.connect(false);
  assert.equal(lost.message, 'debranche');
  assert.ok(got.length > 2);
  return got;
}
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) < tol, `${what} : ${a} au lieu de ${b}`);

await radio.tune(433.92e6);
for (const level of [-80, -50, -20]) {   // le gain change, le niveau rendu doit rester juste
  const m = (await run(level)).at(-1);
  near(m.level, level, 1, 'niveau'); assert.ok(m.snr > 10 && m.snr < 100); assert.equal(m.sat, false);
  console.log(`${level} dB -> ${m.level.toFixed(1)} dB, SNR ${m.snr.toFixed(0)}, gain ${m.gain}`);
}
assert.deepEqual(sent.find(s => s[0] === 16), [16, 0, 0, 433, 420000]);  // 500 kHz sous le canal
assert.deepEqual(sent.find(s => s[0] === 6), [6, 0, 0, 2000000, 1]);
assert.deepEqual(sent.find(s => s[0] === 7), [7, 1750000 & 0xffff, 1750000 >> 16]);
assert.ok(!sent.some(s => s[0] === 1 && s[1] > 1), 'jamais en emission');

for (const bw of [5000, 25000, 500000]) {   // du bruit seul ne doit pas passer le seuil par defaut
  radio.setBandwidth(bw);
  const worst = Math.max(...(await run(null)).map(m => m.snr));
  assert.ok(worst < 6, `bruit seul : SNR ${worst}`);
}
hiss = 2e-5;
const quiet = await run(null, 700);          // long calme : le gain remonte
assert.ok(quiet.at(-1).gain > quiet[0].gain);

// Plan du 40C3 : valeurs de reference calculees avec pyproj et la projection de c3nav
const { toPlan, toGps, inPlan } = await import('./js/plan.js');
for (const [x, y, lat, lon] of [[445.66, 294.87, 53.56118987110831, 9.977340301923071],
                                [765, 420, 53.56036709246075, 9.982323239052015]]) {
  const [px, py] = toPlan(lat, lon), [la, lo] = toGps(px, py);
  near(px, x, 0.05, 'x'); near(py, y, 0.05, 'y'); near(la, lat, 1e-9, 'lat'); near(lo, lon, 1e-9, 'lon');
  assert.ok(inPlan(lat, lon));
}
assert.ok(!inPlan(48.86, 2.35));
console.log('OK');
