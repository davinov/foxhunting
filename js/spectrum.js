// Spectre autour du canal : aide a trouver le signal et a se caler dessus.
import { SPAN } from './dsp.js';

// Largeur montree de chaque cote : assez pour voir les voisins, sans ecraser un canal etroit
const sideOf = bw => Math.min(SPAN, Math.max(100e3, bw * 1.5));

export function drawSpectrum(c, { spec, level }, bw) {
  const dpr = window.devicePixelRatio || 1;
  c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr;
  const x = c.getContext('2d'), W = c.width, H = c.height, side = sideOf(bw);
  const mid = (spec.length - 1) / 2, n = Math.floor(mid * side / SPAN);
  const part = spec.slice(mid - n, mid + n + 1);
  const lo = [...part].sort((a, b) => a - b)[part.length >> 2] - 5;
  const hi = Math.max(lo + 40, level + 5);
  // Canal mesure
  x.fillStyle = '#2e86de55';
  x.fillRect(W / 2 * (1 - bw / 2 / side), 0, Math.max(2 * dpr, W * bw / 2 / side), H);
  x.strokeStyle = '#e8ecf1'; x.lineWidth = dpr; x.beginPath();
  part.forEach((v, i) => x.lineTo(i / (part.length - 1) * W, H - (v - lo) / (hi - lo) * H));
  x.stroke();
}

// Ecart en Hz entre l'endroit touche et le centre du canal
export const offsetAt = (c, e, bw) => (e.offsetX / c.clientWidth - 0.5) * 2 * sideOf(bw);
