// Reglas de aprendizaje: niveles de dominio, composición de tandas y nota de examen.
import { state, today } from './store.js';

/** Días hasta que una pregunta dominada vuelve a comprobarse, según su nivel (2, 3, 4). */
const INTERVALS = [14, 30, 60];
export const MASTERED = 2;

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Preguntas que entran en la práctica: sin las apartadas y, salvo ajuste, sin las que ya no entran. */
export function inScope(questions) {
  return questions.filter((q) => !state.flagged[q.id] && (q.t || state.settings.ne));
}

/** Resumen de dominio de un conjunto de preguntas. */
export function mastery(questions) {
  let done = 0;
  let half = 0;
  let review = 0;
  for (const q of questions) {
    const p = state.prog[q.id];
    if (!p) continue;
    if (p.b >= MASTERED) done++;
    else if (p.b === 1) half++;
    if (p.rv) review++;
  }
  const n = questions.length;
  return { n, done, half, review, pct: n ? Math.round(((done + half / 2) / n) * 100) : 0 };
}

/**
 * Registra una respuesta.
 * Acierto: sube un nivel, como mucho una vez al día; con nivel 2 queda dominada y se aleja 14, 30 o 60 días.
 * Fallo: vuelve al principio y queda pendiente de repaso.
 * Devuelve true si con este acierto la pregunta acaba de quedar dominada.
 */
export function record(q, ok) {
  const t = today();
  const p = state.prog[q.id] || (state.prog[q.id] = { b: 0, d: 0, due: t, rv: false });
  const before = p.b;
  p.t = Date.now();
  if (ok) {
    p.rv = false;
    if (p.d !== t) {
      p.b = Math.min(p.b + 1, MASTERED + INTERVALS.length - 1);
      p.d = t;
    }
    p.due = p.b >= MASTERED ? t + INTERVALS[p.b - MASTERED] : t + 1;
  } else {
    p.b = 0;
    p.d = 0;
    p.due = t;
    p.rv = true;
  }
  return ok && before < MASTERED && p.b >= MASTERED;
}

/** Elige `n` elementos sin repetir, con probabilidad proporcional a `weight(x)`. */
function weightedPick(items, n, weight) {
  const pool = items.map((x) => ({ x, w: Math.max(weight(x), 0.01) }));
  const out = [];
  while (out.length < n && pool.length) {
    let r = Math.random() * pool.reduce((s, p) => s + p.w, 0);
    let i = 0;
    while (i < pool.length - 1 && r > pool[i].w) r -= pool[i++].w;
    out.push(pool.splice(i, 1)[0].x);
  }
  return out;
}

/**
 * Compone una tanda de `n` preguntas a partir de `pool`.
 * Orden de preferencia: pendientes de repaso (hasta el 40 %), dominadas que toca comprobar (hasta 2),
 * las que van a medias y ya pueden subir hoy, y nuevas; las nuevas pesan según lo que cae su apartado.
 */
export function buildSession(pool, n, examWeight) {
  const t = today();
  const R = [], D = [], L = [], N = [], rest = [];
  for (const q of pool) {
    const p = state.prog[q.id];
    if (!p) N.push(q);
    else if (p.rv) R.push(q);
    else if (p.b >= MASTERED) (p.due <= t ? D : rest).push(q);
    else if (p.d !== t) L.push(q);
    else rest.push(q);
  }
  const picked = [];
  const take = (list, max) => {
    const room = Math.min(max, n - picked.length);
    if (room > 0) picked.push(...list.splice(0, room));
  };
  take(shuffle(R), Math.ceil(n * 0.4));
  take(shuffle(D), 2);
  take(shuffle(L), Math.ceil(n * 0.4));
  take(weightedPick(N, n - picked.length, (q) => 1 + (examWeight[q.a] || 0)), n);
  // Si no alcanza, se completa con lo que quede por aprender y, al final, con lo ya visto hoy.
  const leftovers = [...shuffle(L), ...shuffle(R), ...shuffle(D), ...shuffle(rest.filter((q) => state.prog[q.id].b < MASTERED)), ...shuffle(rest)];
  for (const q of leftovers) {
    if (picked.length >= n) break;
    if (!picked.includes(q)) picked.push(q);
  }
  return shuffle(picked).map((q) => q.id);
}

/** Solo las pendientes de repaso. */
export function buildReview(pool, n) {
  return shuffle(pool.filter((q) => state.prog[q.id]?.rv)).slice(0, n).map((q) => q.id);
}

/** Reparte `total` preguntas entre los temas en proporción a lo que han pesado en los exámenes reales. */
export function examDistribution(subject, total) {
  const counts = {};
  // Con convocatorias: lo que ha pesado cada tema en ellas. Sin ellas (PEC): lo que da de sí cada tema.
  if (subject.exams.length) for (const q of subject.questions) { if (q.k === 'r' && q.t) counts[q.t] = (counts[q.t] || 0) + q.src.length; }
  else for (const q of subject.questions) if (q.t) counts[q.t] = (counts[q.t] || 0) + 1;
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  const shares = Object.entries(counts).map(([t, c]) => ({ t, exact: (c / sum) * total }));
  const out = {};
  let used = 0;
  for (const s of shares) { out[s.t] = Math.floor(s.exact); used += out[s.t]; }
  shares.sort((a, b) => (b.exact % 1) - (a.exact % 1));
  for (let i = 0; used < total; i++, used++) out[shares[i % shares.length].t]++;
  return out;
}

/** Simulacro: 20 preguntas (o las de la PEC) con el reparto por temas de los exámenes reales, ordenadas por tema. */
export function buildSimulacro(subject) {
  const dist = examDistribution(subject, subject.sim?.n || 20);
  const pool = subject.questions.filter((q) => q.t && !state.flagged[q.id]);
  const ids = [];
  for (const topic of subject.topics) {
    const inTopic = shuffle(pool.filter((q) => q.t === topic.id));
    ids.push(...inTopic.slice(0, dist[topic.id] || 0).map((q) => q.id));
  }
  return ids;
}

/** Nota de un examen: +0,5 por acierto (+1 en la PEC) y, si la convocatoria penalizaba, −penalty por fallo. Solo puntúan las `main` primeras. */
export function scoreExam(exam, byId) {
  let ok = 0, bad = 0, blank = 0;
  exam.items.slice(0, exam.main).forEach((it, i) => {
    const a = exam.ans[i];
    if (a === null || a === undefined) blank++;
    else if (a === byId.get(it.id).c) ok++;
    else bad++;
  });
  const nota = Math.max(0, Math.round((ok * (exam.pts || 0.5) - bad * exam.penalty) * 100) / 100);
  return { ok, bad, blank, nota };
}
