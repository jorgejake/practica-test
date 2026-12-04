// Estado guardado en el dispositivo: progreso por pregunta, ajustes, mejores notas y examen en curso.
const KEY = 'practica.v1';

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

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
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
    if (win !== mine) { mine ? improved++ : added++; state.prog[id] = { ...p }; }
  }
  for (const [k, v] of Object.entries(data.best || {})) if (!(state.best[k] >= v)) state.best[k] = v;
  Object.assign(state.flagged, data.flagged || {});
  if (!state.exam && data.exam && !data.exam.done) state.exam = data.exam;
  save();
  return { added, improved };
}

export function resetProgress() {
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
