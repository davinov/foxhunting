// Page principale : relie le HackRF, l'affichage, le GPS et la carte.
import { $, fmtAge } from './util.js';
import { state, save, MAX_POINTS } from './store.js';
import { level } from './colors.js';
import { drawChart, HIST_MS } from './chart.js';
import { drawSpectrum, offsetAt } from './spectrum.js';
import * as radio from './hackrf.js';
import * as geo from './geo.js';
import * as map from './map.js';
import { inPlan } from './plan.js';
import { initPoints, refreshPoints } from './points.js';
import { unlockAudio, beep, buzz, canKeepAwake, keepAwake } from './feedback.js';

const SILENT_MS = 3500;     // sans mesure depuis ce temps : on le signale
const FIX_MAX_AGE = 30000;  // position trop vieille pour noter un point
const TAP_MAX_AGE = 10000;  // position touchee sur le plan : on a pu repartir ensuite
const INDOOR_ACC = 20;      // sur le plan, un GPS moins precis (m) ne note pas de point
const STALE_S = 5;          // le grand chiffre n'est plus actuel
const MOVE_M = 5;           // en dessous (ou sous la moitie de l'imprecision), on est "au meme endroit"

let gps = null, tap = null, geoError = '', lastMeasure = 0, lastSeen = 0, count = 0;

function setConn(text, off) {
  $('conn').textContent = text;
  $('conn').className = off ? 'off' : '';
}

// --- Liaison ---
radio.initRadio({
  measure: onMeasure,
  state(s, { name, err }) {
    if (s === 'connecting') { setConn('connexion…'); return; }
    if (s === 'connected') {
      lastMeasure = Date.now();
      setConn('connecté · ' + name);
      $('link').hidden = true;
      return;
    }
    setConn('déconnecté', true);  // 'lost' ou 'idle' : l'historique reste
    $('link').hidden = false;
    $('linkMsg').textContent = err ? 'Erreur : ' + (err.message || err) : '';
  },
});

$('bUsb').hidden = !radio.canUsb;
if (!radio.canUsb)
  $('linkMsg').textContent = 'Ce navigateur ne sait pas parler en USB : utilisez Chrome (Android ou ordinateur) ou Edge.';
$('bUsb').addEventListener('click', () => { $('linkMsg').textContent = ''; radio.connect(true); });

// --- Reglages radio ---
const showFreq = () => { $('freq').value = state.freq; };
showFreq();
$('bw').value = state.bw; $('min').value = state.min; $('cal').value = state.cal; $('amp').checked = state.amp;
radio.tune(state.freq * 1e6);
radio.setBandwidth(state.bw);
radio.setAmp(state.amp);

function setFreq(mhz) {
  state.freq = Math.round(mhz * 1e4) / 1e4;  // au pas de 100 Hz
  state.prevRssi = null;
  showFreq(); save();
  radio.tune(state.freq * 1e6);
}
// Un champ vide ou hors limites reprend sa valeur precedente
function onNumber(id, apply) {
  $(id).addEventListener('change', e => {
    if (e.target.value !== '' && e.target.checkValidity()) apply(e.target.valueAsNumber);
    else e.target.value = state[id];
  });
}
onNumber('freq', mhz => {
  if (mhz === state.freq) return;
  if ((state.points.length || state.hist.length)
      && confirm('Nouvelle fréquence : effacer l’historique et les points de l’ancienne ?')) clearAll();
  setFreq(mhz);
});
onNumber('min', v => { state.min = v; save(); });
onNumber('cal', v => { state.cal = v; state.prevRssi = null; save(); });
$('bw').addEventListener('change', e => {
  state.bw = +e.target.value; state.prevRssi = null;
  save(); radio.setBandwidth(state.bw);
});
$('amp').addEventListener('change', e => { state.amp = e.target.checked; save(); radio.setAmp(state.amp); });
// Toucher un pic du spectre : on se cale dessus, sans effacer (c'est un reglage fin)
$('spec').addEventListener('click', e => setFreq(state.freq + offsetAt($('spec'), e, state.bw) / 1e6));

// --- Mesures, deux fois par seconde ---
function onMeasure(m) {
  lastMeasure = Date.now();
  if (document.hidden === false) drawSpectrum($('spec'), m, state.bw);
  $('snr').textContent = m.snr.toFixed(0);
  $('info').textContent = 'gain ' + m.gain + ' dB · bruit ' + Math.round(m.noise + state.cal) + ' dBm env.';
  $('warn').textContent = !m.sat ? '' : m.gain > 0 ? 'Saturation : le gain baisse…'
    : 'Saturation au gain minimum : raccourcissez ou retirez l’antenne';
  if (m.snr >= state.min) onDetection(m.level + state.cal);
}

function onDetection(r) {
  const [name, color] = level(r);
  $('rssi').innerHTML = Math.round(r) + '<small> dBm env.</small>';
  $('lvl').textContent = name;
  $('big').style.background = color;
  $('count').textContent = ++count;
  if (state.prevRssi !== null) {
    const d = Math.round(r - state.prevRssi);
    $('trend').textContent = d > 0 ? '▲ +' + d + ' dB, plus chaud' : d < 0 ? '▼ ' + d + ' dB, plus froid' : '= stable';
  }
  if ($('vib').checked) buzz(r);
  if ($('beep').checked) beep(r);
  lastSeen = Date.now();
  state.hist.push({ t: lastSeen, r });
  state.prevRssi = r;
  recordPoint(r);
  save();
}

// Position a noter avec une mesure, ou null. Sur le plan interieur : l'endroit
// touche s'il est recent, sinon le GPS s'il est assez precis, a l'etage affiche.
const fresh = (at, max) => at && Date.now() - at.t < max;
function spot() {
  if (!map.isIndoor()) return fresh(gps, FIX_MAX_AGE) ? gps : null;
  if (fresh(tap, TAP_MAX_AGE)) return tap;
  return fresh(gps, FIX_MAX_AGE) && gps.acc <= INDOOR_ACC && inPlan(gps.lat, gps.lon) ? { ...gps, lvl: state.floor } : null;
}
const showHere = () => map.drawHere(map.isIndoor() && fresh(tap, TAP_MAX_AGE) ? tap : gps);

// Un signal continu donne deux mesures par seconde : sur place, on ne garde
// que la plus forte. Un nouveau point demande d'avoir bouge.
function recordPoint(r) {
  const here = spot();
  if (!here) return;
  const p = { t: Date.now(), lat: here.lat, lon: here.lon, acc: Math.round(here.acc), r, snr: +$('snr').textContent,
              ...(here.lvl && { lvl: here.lvl }) };
  const last = state.points[state.points.length - 1];
  if (last && last.lvl === p.lvl && geo.distance(last, p) < Math.max(MOVE_M, p.acc / 2)) {
    if (r <= last.r) return;
    // On garde le lieu d'origine, sinon la reference glisserait avec nous
    Object.assign(last, { t: p.t, r, snr: p.snr });
  } else state.points.push(p);
  if (state.points.length > MAX_POINTS) state.points.shift();
  map.drawPoints(state.points);
  refreshPoints();
}

function redrawChart() {
  state.hist = state.hist.filter(p => Date.now() - p.t < HIST_MS);
  drawChart($('chart'), state.hist);
}

function tick() {
  if (radio.isConnected() && Date.now() - lastMeasure > SILENT_MS) setConn('pas de mesure', true);
  if (lastSeen) {
    const age = Math.round((Date.now() - lastSeen) / 1000);
    $('age').textContent = fmtAge(age);
    $('age').className = $('big').className = age > STALE_S ? 'stale' : '';
  }
  if (map.isIndoor()) { showHere(); showPlace(); }
  redrawChart();
}

// --- Options ---
$('beep').addEventListener('change', e => { if (e.target.checked) { unlockAudio(); beep(-60); } });
$('awake').parentElement.hidden = !canKeepAwake;
$('awake').addEventListener('change', e => keepAwake(e.target.checked));
keepAwake($('awake').checked);

// --- GPS et carte ---
function onFix(fix) {
  if (!state.gps) return;  // reponse arrivee apres l'arret du GPS
  gps = fix;
  showHere(); showPlace();
}
const onGeoError = e => { if (!state.gps) return; geoError = 'GPS indisponible : ' + e.message; showPlace(); };

// Plan interieur : on touche l'endroit ou l'on est, et on attend un signal
function onTap(at) {
  tap = { ...at, acc: 3, t: Date.now() };
  showHere(); showPlace();
}

function showPlace() {
  const at = spot(), acc = gps && '±' + Math.round(gps.acc) + ' m';
  let text;
  if (!map.isIndoor()) text = gps ? 'Position à ' + acc + ' · ' + state.points.length + ' points' : geoError;
  else if (at && at === tap) text = 'Étage ' + tap.lvl + ' : restez sur place, mesure encore ' + Math.ceil((TAP_MAX_AGE - (Date.now() - tap.t)) / 1000) + ' s';
  else if (at) text = 'GPS ' + acc + ', étage ' + at.lvl + ' : mesure automatique. Touchez le plan pour être plus précis';
  else if (fresh(gps, FIX_MAX_AGE) && inPlan(gps.lat, gps.lon)) text = 'GPS trop imprécis (' + acc + ') : touchez le plan là où vous êtes';
  else if (fresh(gps, FIX_MAX_AGE)) text = 'Le GPS vous situe hors du plan (' + acc + ') : touchez le plan là où vous êtes';
  else text = 'Touchez le plan là où vous êtes pour noter une mesure';
  $('geoMsg').textContent = text;
}

function locate() {
  if (!geo.hasGeo || !state.gps) return;
  if (gps) map.centerOn(gps);  // tout de suite, puis mieux si une position plus fraiche arrive
  $('geoMsg').textContent = 'Recherche de la position précise…';
  geo.freshPosition(fix => { onFix(fix); if (state.gps) map.centerOn(fix); }, onGeoError);
}

const mapOk = map.initMap($('map'), {
  base: state.base, floor: state.floor,
  onBaseChange(name) { state.base = name; save(); showHere(); showPlace(); },
  onFloorChange(name) { state.floor = name; save(); showPlace(); },
  onTap,
  onLocate: locate,
});
if (mapOk) { map.drawPoints(state.points); map.fitAll(state.points, gps); }
else $('geoMsg').textContent = 'Carte indisponible (pas de réseau)';

// GPS au choix : dans les halls il gene plus qu'il n'aide
let watch = null;
function setGps(on) {
  state.gps = on;
  document.body.classList.toggle('no-gps', !on);  // cache le bouton "ma position"
  if (watch !== null) { geo.stopWatch(watch); watch = null; }
  gps = null; geoError = on ? '' : 'GPS désactivé';
  if (on) watch = geo.watchPosition(onFix, onGeoError);
  showHere(); showPlace();
}
$('gps').checked = state.gps;
$('gps').parentElement.hidden = !geo.hasGeo;
$('gps').addEventListener('change', e => { setGps(e.target.checked); save(); });
if (geo.hasGeo) setGps(state.gps);
else { geoError = 'GPS indisponible sur ce navigateur'; showPlace(); }

initPoints(fit => {
  map.drawPoints(state.points);
  if (fit) map.fitAll(state.points, gps);
});

function clearAll() {
  state.hist = []; state.points = []; state.prevRssi = null;
  save(); redrawChart();
  map.drawPoints(state.points); map.fitAll(state.points, gps);
}
$('clear').addEventListener('click', () => {
  if (confirm('Effacer l’historique et les positions enregistrées ?')) clearAll();
});

// --- Demarrage : un HackRF deja autorise se reconnecte seul ---
if (radio.canUsb) {
  radio.connect(false).catch(() => {});
  navigator.usb.addEventListener('connect', () => radio.connect(false));
}
tick();
setInterval(tick, 1000);
window.addEventListener('resize', redrawChart);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
