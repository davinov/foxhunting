// Mesure de puissance dans un canal, a partir des echantillons I/Q du HackRF.
// Calcul pur, sans page ni USB : verifie par test.mjs.
export const RATE = 2e6;          // echantillons par seconde (minimum officiel du HackRF)
export const OFFSET = RATE / 4;   // le canal est decale du centre, ou le HackRF a un pic parasite
const N = 2048;                   // taille de FFT
export const BIN = RATE / N;      // 977 Hz par case
const AVG = 8;                    // FFT moyennees par bloc : 8 ms, une salve courte reste visible

const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
const SCALE = 1 / (N * win.reduce((s, w) => s + w * w, 0) * 128 * 128 * AVG);  // pleine echelle = 1
// Bruit d'arrondi des 8 bits, par case : a faible gain, le bruit mesure tomberait sinon a zero
const QUANT = 1 / 6 / (128 * 128) / N;
const cos = Float32Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N));
const sin = Float32Array.from({ length: N / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / N));
const rev = new Uint16Array(N);
for (let i = 1; i < N; i++) rev[i] = (rev[i >> 1] >> 1) | (i & 1 ? N / 2 : 0);

function fft(re, im) {
  for (let half = 1; half < N; half *= 2) {
    const step = N / 2 / half;
    for (let s = 0; s < N; s += 2 * half) {
      for (let k = 0, a = s, b = s + half; k < half; k++, a++, b++) {
        const c = cos[k * step], d = sin[k * step];
        const x = re[b] * c - im[b] * d, y = re[b] * d + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y;
        re[a] += x; im[a] += y;
      }
    }
  }
}

export const db = p => 10 * Math.log10(p + 1e-20);
const caseOf = f => Math.round(f / BIN);

// push(octets, gain) accumule ; read() rend la mesure depuis le dernier read() :
// { level, noise, snr, spec } en dB ramenes a l'antenne (le gain est retire), ou null.
export function createMeter() {
  const re = new Float32Array(N), im = new Float32Array(N), block = new Float32Array(N);
  const mean = new Float64Array(N), max = new Float64Array(N);
  let half, blocks, best;

  const reset = () => { mean.fill(0); max.fill(0); blocks = 0; best = 0; };
  const setBandwidth = bw => { half = Math.max(1, Math.round(bw / BIN / 2)); reset(); };

  function push(iq, gain) {
    const g = 10 ** (-gain / 10), k = SCALE * g, mid = caseOf(OFFSET);
    for (let at = 0; at + 2 * N * AVG <= iq.length; at += 2 * N * AVG) {
      block.fill(0);
      for (let f = 0; f < AVG; f++) {
        for (let i = 0, p = at + f * 2 * N; i < N; i++, p += 2) {
          re[rev[i]] = iq[p] * win[i]; im[rev[i]] = iq[p + 1] * win[i];
        }
        fft(re, im);
        for (let i = 0; i < N; i++) block[i] += re[i] * re[i] + im[i] * im[i];
      }
      let sum = 0;
      for (let i = mid - half; i <= mid + half; i++) sum += block[i];
      best = Math.max(best, sum * k);
      for (let i = 0; i < N; i++) { const v = block[i] * k; mean[i] += v + QUANT * g; if (v > max[i]) max[i] = v; }
      blocks++;
    }
  }

  // Bruit : mediane des cases hors canal, sans le pic central ni les bords du filtre
  function read() {
    if (!blocks) return null;
    const mid = caseOf(OFFSET), out = [];
    for (let i = caseOf(-800e3); i <= caseOf(800e3); i++)
      if (Math.abs(i) > caseOf(30e3) && Math.abs(i - mid) > half + 3) out.push(mean[(i + N) % N] / blocks);
    out.sort((a, b) => a - b);
    const level = db(best), noise = db(out[out.length >> 1] * (2 * half + 1));
    const side = caseOf(SPAN);
    const spec = Array.from(max.subarray(mid - side, mid + side + 1), db);
    reset();
    return { level, noise, snr: level - noise, spec };
  }

  setBandwidth(25e3);
  return { push, read, reset, setBandwidth };
}

export const SPAN = 350e3;  // spectre rendu : +/- 350 kHz autour du canal
