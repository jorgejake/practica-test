// Estado guardado en el dispositivo: progreso por pregunta, ajustes, mejores notas y examen en curso.
const KEY = 'practica.v1';
// Segunda copia: las versiones antiguas de la app no la conocen y no pueden pisarla.
export const SAFE = 'practica.v1.safe';

const defaults = () => ({
  v: 1,
  subject: 'civil',
  settings: { size: 10, text: 0, ne: false, hideTimer: false },
  prog: {}, // id de pregunta → { b: nivel 0-4, d: día del último ascenso, due: día en que vuelve, rv: pendiente de repaso }
  best: {}, // "asignatura:examen" → mejor nota
  flagged: {}, // preguntas apartadas como dudosas
  exam: null, // examen en curso o recién entregado
});

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && raw.v === 1) {
      const d = defaults();
      return { ...d, ...raw, settings: { ...d.settings, ...raw.settings } };
    }
  } catch { /* almacenamiento vacío o ilegible: se empieza de cero */ }
  return defaults();
}

export const state = load();

/**
 * Junta en el estado en memoria lo que otra pestaña o ventana haya guardado.
 * Cada respuesta lleva la hora (t): de cada pregunta gana la más reciente, así una pestaña
 * antigua que siga abierta nunca pisa progreso más nuevo. Un «Borrar todo» (resetAt) se respeta.
 */
export function absorb(other) {
  if (!other || other.v !== 1 || typeof other.prog !== 'object') return;
  const mineReset = state.resetAt || 0;
  const theirReset = other.resetAt || 0;
  const R = Math.max(mineReset, theirReset);
  const keep = (p) => !R || (p.t || 0) >= R;
  if (theirReset > mineReset) {
    for (const id of Object.keys(state.prog)) if (!keep(state.prog[id])) delete state.prog[id];
    state.best = { ...other.best };
    state.flagged = { ...other.flagged };
  }
  if (R) state.resetAt = R;
  for (const [id, p] of Object.entries(other.prog)) {
    if (!keep(p)) continue;
    const mine = state.prog[id];
    if (!mine || (p.t || 0) > (mine.t || 0)) state.prog[id] = p;
  }
  if (theirReset <= mineReset) for (const [k, v] of Object.entries(other.best || {})) if (!(state.best[k] >= v)) state.best[k] = v;
}

for (const k of [SAFE]) try { absorb(JSON.parse(localStorage.getItem(k))); } catch { /* sin copia */ }

/** Funciones que se avisan tras cada guardado (la sincronización con la nube). */
export const onSave = new Set();

export function save() {
  try {
    for (const k of [KEY, SAFE]) try { absorb(JSON.parse(localStorage.getItem(k))); } catch { /* ilegible: se sobrescribe */ }
    const text = JSON.stringify(state);
    localStorage.setItem(KEY, text);
    localStorage.setItem(SAFE, text);
    for (const fn of onSave) fn();
    return true;
  } catch {
    return false;
  }
}

/** Número de día local (cambia a medianoche, hora del dispositivo). */
export function today() {
  const now = new Date();
  return Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);
}

export function exportData() {
  return JSON.stringify({ app: 'practica', exported: new Date().toISOString(), data: state }, null, 1);
}

/** Progreso de una pregunta: gana el que va más avanzado; a igualdad, el más reciente. */
function better(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.b !== b.b) return a.b > b.b ? a : b;
  if ((a.d || 0) !== (b.d || 0)) return (a.d || 0) > (b.d || 0) ? a : b;
  return (a.due || 0) >= (b.due || 0) ? a : b;
}

/**
 * Junta una copia con el progreso de este dispositivo sin perder nada de ninguno de los dos:
 * de cada pregunta se queda el avance mayor, de cada examen la mejor nota.
 * Devuelve { error } o { added, improved }.
 */
export function importData(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: 'No es una copia válida: no se puede leer.' };
  }
  const data = parsed && parsed.app === 'practica' ? parsed.data : null;
  if (!data || data.v !== 1 || typeof data.prog !== 'object') return { error: 'No es una copia de esta app.' };
  let added = 0;
  let improved = 0;
  for (const [id, p] of Object.entries(data.prog)) {
    const mine = state.prog[id];
    const win = better(mine, p);
    if (win !== mine) { mine ? improved++ : added++; state.prog[id] = { ...p, t: Date.now() }; }
  }
  for (const [k, v] of Object.entries(data.best || {})) if (!(state.best[k] >= v)) state.best[k] = v;
  Object.assign(state.flagged, data.flagged || {});
  if (!state.exam && data.exam && !data.exam.done) state.exam = data.exam;
  save();
  return { added, improved };
}

export function resetProgress() {
  state.resetAt = Date.now();
  state.prog = {};
  state.best = {};
  state.flagged = {};
  state.exam = null;
  save();
}

/** Pide al navegador que no borre los datos por falta de espacio. */
export function requestPersistence() {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
