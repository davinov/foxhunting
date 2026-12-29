// Sauvegarde locale : l'historique et les points survivent au rechargement de la page.
// Cle differente de meshcaching-ui : les deux pages partagent le meme localStorage.
const KEY = 'chasse-sdr';
export const MAX_POINTS = 2000;  // positions gardees (localStorage limite a ~5 Mo)

let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}

export const state = {
  freq: saved.freq || 433.92,       // MHz
  bw: saved.bw || 12500,            // largeur du canal, Hz
  min: saved.min ?? 10,             // SNR minimum pour compter une detection, dB
  cal: saved.cal ?? 0,              // correction du niveau affiche, dB
  amp: saved.amp || false,          // ampli RF du HackRF
  prevRssi: saved.prevRssi ?? null, // niveau de la detection precedente, pour la tendance
  hist: saved.hist || [],           // { t, r } : le graphique
  points: saved.points || [],       // { t, lat, lon, acc, r, snr } : la carte
  base: saved.base || 'Plan',       // fond de carte choisi
};

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
}
