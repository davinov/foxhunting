// Carte Leaflet : plan (OpenStreetMap), satellite (Esri) ou plan interieur du 40C3 (c3nav),
// points enregistres colores par niveau, notre position, legende, bouton "ma position".
// Leaflet est charge par index.html (window.L) ; sans reseau il manque et
// initMap() renvoie false : la liaison avec le HackRF marche quand meme.
import { colorer } from './colors.js';
import { TILES, BOUNDS, VIEW, LEVELS, isLevel, inPlan, toPlan, toGps } from './plan.js';

const PARIS = [48.8566, 2.3522];  // vue par defaut, sans point ni position
const HERE = '#4aa3ff';
const PLAN = '40C3';              // nom du fond interieur dans le menu
const LOCATE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">'
  + '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>'
  + '<path d="M12 1v4M12 19v4M1 12h4M19 12h4"/></svg>';

let el = null, on = {}, base = '', floor = '0';
let map = null, layer = null, legend = null, floors = null, floorTiles = null, hereDot = null, hereRing = null;
let points = [], here = null;

export const isIndoor = () => base === PLAN;

// on : onBaseChange(nom), onFloorChange(etage), onLocate(), onTap({ lat, lon, lvl }) sur le plan interieur
export function initMap(element, { base: b, floor: f, ...handlers }) {
  if (!window.L) return false;
  el = element; on = handlers;
  if (isLevel(f)) floor = f;
  build(['Plan', 'Satellite', PLAN].includes(b) ? b : 'Plan');
  return true;
}

// Repere du plan en metres. Les marqueurs restent en lat/lon : Leaflet convertit.
const planCrs = () => L.extend({}, L.CRS.Simple, {
  infinite: false,  // pas de tuiles demandees hors du plan
  projection: {
    project: p => L.point(toPlan(p.lat, p.lng)),
    unproject: p => L.latLng(toGps(p.x, p.y)),
    bounds: L.bounds(BOUNDS),
  },
});

// Au-dela du zoom 19 (le plus fin des deux fonds), Leaflet agrandit les tuiles.
const tiles = (url, attribution) => L.tileLayer(url, { maxZoom: 25, maxNativeZoom: 19, attribution });

// Leaflet ne sait pas changer de projection : on recree la carte en passant
// du monde au plan interieur, ou l'inverse.
function build(name) {
  if (map) map.remove();
  hereDot = hereRing = floors = floorTiles = null;
  base = name;
  const indoor = isIndoor();
  map = L.map(el, indoor ? { crs: planCrs(), minZoom: -2, maxZoom: 7 } : {});
  const bases = {
    Plan: indoor ? L.layerGroup() : tiles('https://tile.openstreetmap.org/{z}/{x}/{y}.png', '© OpenStreetMap'),
    Satellite: indoor ? L.layerGroup() : tiles('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', '© Esri'),
    [PLAN]: L.layerGroup(),
  };
  bases[base].addTo(map);
  fitAll(points, here);  // avant d'ecouter : Leaflet n'annonce les couches qu'une fois la vue fixee
  L.control.layers(bases, null, { position: 'topright' }).addTo(map);
  map.on('baselayerchange', e => setTimeout(() => {
    const was = isIndoor();
    base = e.name;
    if (was || isIndoor()) build(base);
    on.onBaseChange(base);
  }));
  layer = L.layerGroup().addTo(map);
  control('bottomright', () => locateButton(on.onLocate));
  control('bottomleft', () => (legend = L.DomUtil.create('div', 'legend')));
  if (indoor) {
    control('topleft', floorButtons);
    showFloorTiles();
    map.on('moveend', keepOnPlan);
    map.on('click', e => on.onTap({ lat: e.latlng.lat, lon: e.latlng.lng, lvl: floor }));
  }
  drawPoints(points);
  drawHere(here);
}

function control(position, make) {
  new (L.Control.extend({ onAdd: make }))({ position }).addTo(map);
}

// Bouton dans le style des boutons +/- du zoom
function barButton(bar, title, html, onClick) {
  const a = L.DomUtil.create('a', '', bar);
  a.href = '#'; a.title = title; a.setAttribute('role', 'button');
  a.innerHTML = html;
  L.DomEvent.on(a, 'click', e => { L.DomEvent.preventDefault(e); onClick(); });
  return a;
}

function locateButton(onClick) {
  const bar = L.DomUtil.create('div', 'leaflet-bar');
  L.DomEvent.disableClickPropagation(bar);
  barButton(bar, 'Ma position précise', LOCATE_ICON, onClick).classList.add('locate');
  return bar;
}

// Un bouton par etage, avec le meilleur niveau qu'on y a mesure
function floorButtons() {
  const bar = L.DomUtil.create('div', 'leaflet-bar floors');
  L.DomEvent.disableClickPropagation(bar);
  floors = LEVELS.map(({ name }) => ({ name, a: barButton(bar, 'Étage ' + name, '', () => {
    if (name === floor) { fitPlan([]); return; }  // retoucher l'etage actif : retour au plan entier
    floor = name;
    showFloorTiles(); drawPoints(points); drawHere(here);
    on.onFloorChange(floor);
  }) }));
  return bar;
}

function showFloorTiles() {
  if (floorTiles) floorTiles.remove();
  floorTiles = L.tileLayer(TILES + LEVELS.find(l => l.name === floor).id + '/{z}/{x}/{y}/0.webp',
    { minZoom: -2, maxZoom: 7, maxNativeZoom: 5, attribution: '© c3nav' }).addTo(map);
}

const strongest = ps => ps.reduce((b, p) => (!b || p.r > b.r ? p : b), null);

// A appeler quand la liste des points change (pas a chaque position GPS :
// une bulle ouverte se refermerait)
export function drawPoints(all) {
  points = all;
  if (!map) return;
  layer.clearLayers();
  // Dedans : les points notes sur le plan ; couleurs communes a tous les etages
  const used = isIndoor() ? points.filter(p => p.lvl) : points;
  const rs = used.map(p => p.r), col = colorer(rs), best = strongest(used);
  legend.hidden = !used.length;
  if (used.length)
    legend.innerHTML = '<i></i><span>' + Math.round(Math.min(...rs)) + '</span><span>' + Math.round(Math.max(...rs)) + ' dBm</span>';
  if (floors) for (const { name, a } of floors) {
    const top = strongest(used.filter(p => p.lvl === name));
    a.className = name === floor ? 'on' : '';
    a.setAttribute('aria-pressed', name === floor);
    a.innerHTML = '<b>' + name + '</b>' + (top ? '<small style="background:' + col(top.r) + '">' + Math.round(top.r) + '</small>' : '');
  }
  for (const p of used) {
    if (isIndoor() && p.lvl !== floor) continue;
    // Meilleur signal entoure de blanc : l'emetteur est probablement de ce cote
    L.circleMarker([p.lat, p.lon], { radius: 6, color: p === best ? '#fff' : '#000', weight: p === best ? 3 : 1,
                                     fillColor: col(p.r), fillOpacity: 0.9 })
      .bindPopup(Math.round(p.r) + ' dBm · SNR ' + p.snr.toFixed(1) + ' · ' + new Date(p.t).toLocaleTimeString())
      .addTo(layer);
  }
}

// Une position touchee sur le plan n'apparait qu'a son etage ; le GPS ne connait pas l'etage
export function drawHere(h) {
  here = h;
  if (!map) return;
  if (!here || (isIndoor() && here.lvl && here.lvl !== floor)) {
    if (hereDot) { hereDot.remove(); hereRing.remove(); hereDot = hereRing = null; }
    return;
  }
  const at = [here.lat, here.lon];
  if (!hereDot) {
    // Non cliquables : ils sont dessines par-dessus les points, qui doivent rester touchables
    hereRing = L.circle(at, { radius: here.acc, color: HERE, weight: 1, interactive: false }).addTo(map);
    hereDot = L.circleMarker(at, { radius: 5, color: HERE, fillOpacity: 1, interactive: false }).addTo(map);
  }
  hereRing.setLatLng(at).setRadius(here.acc);
  hereDot.setLatLng(at);
}

// Cadre la carte sur tous les points et notre position
export function fitAll(points, here) {
  if (!map) return;
  if (isIndoor()) { fitPlan(points.filter(p => p.lvl === floor).map(p => toPlan(p.lat, p.lon))); return; }
  const all = points.map(p => [p.lat, p.lon]);
  if (here) all.push([here.lat, here.lon]);
  if (all.length) map.fitBounds(all, { maxZoom: 18, padding: [20, 20] });
  else map.setView(PARIS, 11);
}

// Le plan est tourne : fitBounds, qui raisonne en nord-sud, se tromperait
function fitPlan(xy) {
  const b = L.bounds(xy.length ? xy : VIEW), size = b.getSize(), view = map.getSize(), c = b.getCenter();
  // Marge en pixels : les boutons des etages ne doivent pas cacher les points
  const [mx, my] = xy.length ? [130, 60] : [0, 0];
  const zoom = Math.min(Math.log2((view.x - mx) / (size.x + 1)), Math.log2((view.y - my) / (size.y + 1)), 3);
  map.setView(toGps(c.x, c.y), Math.max(-2, Math.floor(zoom)));
}

// Le centre de la vue reste dans la zone des halls : on ne peut pas perdre le plan
function keepOnPlan() {
  const c = map.getCenter(), [x, y] = toPlan(c.lat, c.lng), [[x0, y0], [x1, y1]] = VIEW;
  const cx = Math.min(x1, Math.max(x0, x)), cy = Math.min(y1, Math.max(y0, y));
  if (Math.hypot(cx - x, cy - y) > 5) map.setView(toGps(cx, cy), map.getZoom(), { animate: false });
}

// Centre sur une position, au moins au niveau de la rue (ou du stand)
export function centerOn(at) {
  if (!map) return;
  if (!isIndoor()) { map.setView([at.lat, at.lon], Math.max(map.getZoom(), 17)); return; }
  if (!inPlan(at.lat, at.lon)) return;  // hors du plan : on ne bouge pas
  const [x, y] = toPlan(at.lat, at.lon), r = Math.max(at.acc, 40), [[x0, y0], [x1, y1]] = VIEW;
  const inHalls = x >= x0 && x <= x1 && y >= y0 && y <= y1;
  // A cote des halls : on montre aussi les halls, sinon la vue serait vide
  fitPlan([[x - r, y - r], [x + r, y + r], ...(inHalls ? [] : VIEW)]);
}
