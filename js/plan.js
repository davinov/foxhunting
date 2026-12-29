// Plan interieur du 40C3 (Messe Hamburg), fourni par c3nav.
// ponytail: valeurs figees pour le 40C3 ; pour un autre lieu, relire
// https://<evenement>.c3nav.de/api/v2/map/projection/ et /map/settings/
export const TILES = 'https://tiles.40c3.c3nav.de/';
export const BOUNDS = [[-164.05, -44.02], [836.95, 555.98]];  // metres, repere c3nav
export const VIEW = [[98, 126], [765, 420]];                  // cadrage de depart
export const LEVELS = [                                       // de haut en bas
  { id: 216, name: '3' }, { id: 215, name: '2' }, { id: 214, name: '1' }, { id: 2, name: '0' },
];
export const isLevel = name => LEVELS.some(l => l.name === name);

// GPS <-> metres du plan. La projection de c3nav (UTM 33 tourne) est ici remplacee
// par une formule lineaire : moins de 3 cm d'ecart sur tout le site.
const LAT = 53.5615, LON = 9.9756;
const X0 = 332.60587, XLON = 53044.27152, XLAT = -66879.96012;
const Y0 = 253.21247, YLON = 39818.44286, YLAT = 89094.36203;
const DET = XLON * YLAT - XLAT * YLON;

export function toPlan(lat, lon) {
  const a = lat - LAT, o = lon - LON;
  return [X0 + XLON * o + XLAT * a, Y0 + YLON * o + YLAT * a];
}
export function inPlan(lat, lon) {
  const [x, y] = toPlan(lat, lon), [[x0, y0], [x1, y1]] = BOUNDS;
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}
export function toGps(x, y) {
  const u = x - X0, v = y - Y0;
  return [LAT + (XLON * v - YLON * u) / DET, LON + (YLAT * u - XLAT * v) / DET];
}
