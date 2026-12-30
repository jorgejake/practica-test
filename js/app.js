// Pantallas y navegación.
// La navegación es jerárquica, como en Ajustes de iOS: Inicio → asignatura → tema o examen.
// La asignatura va siempre en la dirección (#/civil/temas), nunca en un estado oculto.
import { state, save, absorb, SAFE, today, exportData, importData, resetProgress, requestPersistence } from './store.js';
import * as E from './engine.js';
import { encode, decode, looksLikeCode } from './code.js';
import * as Cloud from './cloud.js';

const $view = document.getElementById('view');
const $toast = document.getElementById('toast');

const DATA = {}; // id de asignatura → datos con índices
let session = null; // tanda de práctica en curso (solo en memoria)
let gridOpen = false;
let showAllReview = false;
let lastDepth = 0;
let booted = false; // la primera pintura no se anima
let entering = false; // true mientras se pinta una pantalla nueva
let examJust = false; // la opción del examen se acaba de marcar
let skipNextTransition = false; // el navegador ya animó el gesto de volver
const ringMemo = new Map(); // último porcentaje mostrado en cada anillo
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- utilidades ---------- */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nota = (n) => n.toLocaleString('es-ES', { minimumFractionDigits: Number.isInteger(n) ? 0 : 1, maximumFractionDigits: 2 });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const LETTERS = 'abcd';

const ICON = {
  settings: '<path d="M4.5 7.5h9M18.5 7.5h1M4.5 16.5h1M10.5 16.5h9"/><circle cx="16" cy="7.5" r="2.25"/><circle cx="8" cy="16.5" r="2.25"/>',
  close: '<path d="M7 7l10 10M17 7 7 17"/>',
  check: '<path d="M6 12.5l4 4L18 8"/>',
  back: '<path d="M14.5 5 8 12l6.5 7"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  grid: '<path d="M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z"/>',
  book: '<path d="M5 5.5A1.5 1.5 0 0 1 6.5 4H19v13H6.5A1.5 1.5 0 0 0 5 18.5zM5 18.5A1.5 1.5 0 0 0 6.5 20H19"/>',
};
const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;
const CHEV = '<svg class="chev" viewBox="0 0 8 14" aria-hidden="true"><path d="M1 1l6 6-6 6"/></svg>';

/**
 * Anillo de dominio. Con `label`, escribe el porcentaje dentro.
 * Con `key`, recuerda el último valor mostrado y, si ha cambiado, el anillo crece desde él.
 */
function ring(pct, size, width, label = false, key = null) {
  const r = (size - width) / 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  const from = key && ringMemo.has(key) ? ringMemo.get(key) : pct;
  if (key) ringMemo.set(key, pct);
  const moves = from !== pct;
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${pct} % dominado"${moves ? ` data-from="${from}" data-to="${pct}" data-c="${c}"` : ''}>
    <circle class="ring-track" cx="${mid}" cy="${mid}" r="${r}" stroke-width="${width}"/>
    ${pct > 0 || from > 0 ? `<circle class="ring-val" cx="${mid}" cy="${mid}" r="${r}" stroke-width="${width}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - from / 100)}" transform="rotate(-90 ${mid} ${mid})"/>` : ''}
    ${label ? `<text x="50%" y="50%" dy="0.35em" text-anchor="middle">${from}%</text>` : ''}
  </svg>`;
}

/**
 * Curva de muelle como las de iOS (duración percibida y rebote) convertida a la función linear() de CSS.
 * Amortiguamiento = 1 - rebote, rigidez = (2π / duración)². Devuelve la curva y lo que tarda en asentarse.
 */
function springEasing(bounce, duration) {
  const w0 = (2 * Math.PI) / duration;
  const zeta = 1 - bounce;
  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  const settle = Math.min(1.2, Math.log(1000) / (zeta * w0));
  const pts = [];
  for (let i = 0; i < 48; i++) {
    const t = (settle * i) / 47;
    const x = 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
    pts.push(i === 47 ? 1 : +x.toFixed(4));
  }
  return { fn: `linear(${pts.join(', ')})`, dur: `${settle.toFixed(3)}s` };
}

/** Publica los muelles como variables CSS. Sin soporte de linear(), se quedan las curvas de respaldo. */
function installSprings() {
  if (!window.CSS?.supports?.('transition-timing-function', 'linear(0, 1)')) return;
  const root = document.documentElement.style;
  for (const [name, bounce, duration] of [['soft', 0.2, 0.45], ['bouncy', 0.32, 0.4]]) {
    const s = springEasing(bounce, duration);
    root.setProperty(`--sp-${name}`, s.fn);
    root.setProperty(`--sp-${name}-d`, s.dur);
  }
}

/** Cuenta de un número a otro con frenada suave. */
function tween(el, from, to, ms, fmt) {
  if (reduceMotion.matches || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms);
    el.textContent = fmt(from + (to - from) * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(step);
  };
  el.textContent = fmt(from);
  requestAnimationFrame(step);
}

/** Tras pintar: anillos y barras crecen hasta su valor, y los números grandes cuentan. */
function settle() {
  const rings = $view.querySelectorAll('.ring[data-to]');
  const bars = $view.querySelectorAll('[data-width]');
  const counts = $view.querySelectorAll('[data-count]');
  if (!rings.length && !bars.length && !counts.length) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const svg of rings) {
      const to = +svg.dataset.to;
      const val = svg.querySelector('.ring-val');
      if (val) val.style.strokeDashoffset = +svg.dataset.c * (1 - to / 100);
      const text = svg.querySelector('text');
      if (text) tween(text, +svg.dataset.from, to, 900, (n) => `${Math.round(n)}%`);
    }
    for (const el of bars) el.style.width = el.dataset.width;
    for (const el of counts) {
      const dec = el.dataset.dec === '1';
      tween(el, 0, +el.dataset.count, 900, (n) => (dec ? nota(Math.round(n * 100) / 100) : String(Math.round(n))));
    }
  }));
}

/**
 * Vibración breve de confirmación. En iPhone (Safari 18 o posterior) se consigue activando
 * un interruptor nativo oculto; en Android, con la API de vibración. Si no hay, no pasa nada.
 */
function haptic() {
  try {
    if (navigator.vibrate) { navigator.vibrate(10); return; }
    const label = document.createElement('label');
    label.ariaHidden = 'true';
    label.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.head.appendChild(label);
    label.click();
    label.remove();
  } catch { /* sin vibración disponible */ }
}

function toast(html, ms = 2600) {
  $toast.innerHTML = html;
  $toast.hidden = false;
  clearTimeout(toast.t);
  if (ms) toast.t = setTimeout(() => { $toast.hidden = true; }, ms);
}

/* ---------- datos ---------- */

async function loadData() {
  const ids = ['civil', 'procesal', 'pec', 'mercantil', 'masc', 'deon', 'hab'];
  const all = await Promise.all(ids.map((id) => fetch(`data/${id}.json`).then((r) => {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  })));
  for (const d of all) {
    d.byId = new Map(d.questions.map((q) => [q.id, q]));
    d.apdo = new Map();
    for (const t of d.topics) for (const a of t.apdos) d.apdo.set(a.id, { ...a, topic: t });
    d.examWeight = {};
    // Sin convocatorias propias (PEC) no hay pesos de examen: todos los apartados pesan igual.
    if (d.exams.length) for (const q of d.questions) if (q.k === 'r' && q.a) d.examWeight[q.a] = (d.examWeight[q.a] || 0) + q.src.length;
    d.units = `${d.unit.toLowerCase()}s`;
    DATA[d.id] = d;
  }
  noteNewQuestions();
}

/** Si una versión nueva trae más preguntas, avisa de que el porcentaje baja por eso y no por perder progreso. */
function noteNewQuestions() {
  const seen = state.settings.seen || {};
  const hadProgress = Object.keys(state.prog).length > 0;
  const grew = [];
  for (const d of Object.values(DATA)) {
    const n = E.inScope(d.questions).length;
    if (hadProgress && seen[d.id] && n > seen[d.id]) grew.push(`${n - seen[d.id]} en ${d.short}`);
    seen[d.id] = n;
  }
  state.settings.seen = seen;
  save();
  if (grew.length) newQuestionsNote = `Hay preguntas nuevas (${grew.join(' y ')}). Tu porcentaje baja un poco porque hay más preguntas, pero no has perdido nada.`;
}
let newQuestionsNote = '';

const OUT = { id: 'x', title: 'Bloques que ya no entran en examen', apdos: [] };

/** Temas visibles: los del programa y, si el ajuste lo pide, el cajón de lo que ya no entra. */
function topicsOf(d) {
  return state.settings.ne && d.questions.some((q) => !q.t) ? [...d.topics, OUT] : d.topics;
}
const pool = (d) => E.inScope(d.questions);
const topicQs = (d, topicId) => pool(d).filter((q) => (topicId === 'x' ? !q.t : q.t === topicId));
const topicLabel = (d, t) => (t.id === 'x' ? 'Fuera de programa' : /^[IVX]+$/.test(t.id) ? 'Complemento' : `${d.unit} ${t.id}`);
const learningIn = (qs) => qs.filter((q) => state.prog[q.id] && state.prog[q.id].b < E.MASTERED).length;

function scopePool(scope) {
  const d = DATA[scope.s];
  if (scope.kind === 'topic') return topicQs(d, scope.id);
  if (scope.kind === 'apdo') return pool(d).filter((q) => q.a === scope.id);
  return pool(d);
}
function scopeName(scope) {
  const d = DATA[scope.s];
  if (scope.kind === 'topic') return scope.id === 'x' ? 'Fuera de programa' : `${d.unit} ${scope.id}`;
  if (scope.kind === 'apdo') return `Apartado ${scope.id}`;
  if (scope.kind === 'review') return `Repaso · ${d.short}`;
  return d.name;
}

/* ---------- piezas comunes ---------- */

function nav({ back, backLabel, action = '' } = {}) {
  return `<header class="nav">
    ${back ? `<a class="nav-back" href="${back}">${icon('back')}<span>${esc(backLabel)}</span></a>` : '<span></span>'}
    ${action}
  </header>`;
}

function sourceTag(q) {
  if (q.k === 'c') return '<span class="tag tag-claude">Pregunta nueva · Claude</span>';
  const [code, n] = q.src[0];
  const times = q.src.length > 1 ? ` · ha caído ${q.src.length} veces` : '';
  return `<span class="tag">Examen ${esc(code)}, n.º ${n}${times}</span>`;
}

function refLine(d, q) {
  if (!q.a) return '<p class="fb-ref">Bloque que ya no entra en examen. Los apuntes no lo tratan.</p>';
  const a = d.apdo.get(q.a);
  const extra = q.a2 ? ` (también ${q.a2.join(', ')})` : '';
  return `<p class="fb-ref">${icon('book')}<span>${q.p || a.page ? 'Apuntes' : 'Apartado'} ${esc(q.a)}${extra} · ${esc(a.title)}${q.p || a.page ? ` · ${q.p ? 'pág.' : 'desde la pág.'} ${q.p || a.page}` : ''}</span></p>`;
}

/** Qué significan las marcas M y R en el cuaderno de exámenes de cada asignatura (si difiere de Civil). */
const MARKS = {
  masc: { M: 'Fuera del material: la respuesta no está en la documentación del equipo docente.', R: 'Respuesta razonada: el material no la resuelve de forma literal y no hay solucionario oficial.' },
  deon: { M: 'Fuera del manual de 2026: la respuesta sale del manual anterior o de la norma.', R: 'Respuesta razonada: ni el manual ni los apuntes la resuelven de forma literal y no hay solucionario oficial.' },
  hab: { M: 'Fuera de los manuales: la respuesta sale del texto de la ley (sobre todo LEC y LECrim).', R: 'Respuesta razonada: ni los libros ni los apuntes la resuelven de forma literal y no hay solucionario oficial.' },
};

/** Explicación de una pregunta: la misma al acertar y al fallar. */
function explanation(d, q) {
  const notes = [];
  const mark = MARKS[d.id] || {};
  if (q.m?.includes('M')) notes.push(mark.M || 'Fuera de doctrina: la respuesta sale de la ley, no de los documentos del curso.');
  if (q.m?.includes('R')) notes.push(mark.R || 'Respuesta razonada: no hay solucionario oficial y la ley no la resuelve de forma literal.');
  if (q.k === 'c') notes.push('Escrita por Claude a partir de los apuntes. Si dudas, compruébala en la página citada.');
  return `<p class="fb-clave">${esc(q.e)}</p>
    ${q.n ? `<p class="fb-more">${esc(q.n)}</p>` : ''}
    ${q.cita ? `<blockquote class="fb-cita">${esc(q.cita)}</blockquote>` : ''}
    ${q.x ? `<p class="fb-more">${esc(q.x)}</p>` : ''}
    ${refLine(d, q)}
    ${notes.map((t) => `<p class="fb-note">${t}</p>`).join('')}`;
}

/**
 * Lista de opciones. `perm[i]` es el índice original de la opción que se muestra en la posición i.
 * mode: 'ask' (se puede contestar), 'reveal' (corregida), 'exam' (se marca sin corregir).
 */
function options(q, perm, picked, mode, just = false) {
  const missed = mode === 'reveal' && picked !== null && perm[picked] !== q.c;
  return `<div class="opts${just ? ' just' : ''}${just && missed ? ' missed' : ''}" role="group" aria-label="Opciones">${perm.map((orig, i) => {
    let cls = 'opt';
    let mark = LETTERS[i];
    let attrs = `data-act="pick" data-i="${i}"`;
    if (mode === 'reveal') {
      attrs = 'disabled';
      if (orig === q.c) {
        cls += ' is-correct';
        mark = icon('check');
        if (i === picked) cls += ' is-mine'; // la acertaste tú
      }
      else if (i === picked) { cls += ' is-wrong'; mark = icon('close'); }
      else cls += ' is-dim';
    } else if (mode === 'exam' && i === picked) {
      cls += ' is-selected';
      attrs += ' aria-pressed="true"';
    }
    return `<button class="${cls}" ${attrs}><span class="opt-k">${mark}</span><span class="opt-t">${esc(q.o[orig])}</span></button>`;
  }).join('')}</div>`;
}

const identity = (q) => q.o.map((_, i) => i);

/* ---------- inicio ---------- */

function subjectCard(d) {
  const qs = pool(d);
  const m = E.mastery(qs);
  const learning = learningIn(qs);
  const started = m.done + learning > 0;
  const nTopics = topicsOf(d).length;
  return `<section class="card subject" data-subject="${d.id}">
    <div class="subject-head">
      ${ring(m.pct, 60, 7, true, `s:${d.id}`)}
      <div>
        <h2>${esc(d.name)}</h2>
        <p class="meta">${started ? `${plural(m.done, 'dominada', 'dominadas')} · ${learning} en práctica, de ${m.n}` : `${m.n} preguntas`}</p>
      </div>
    </div>
    <button class="btn btn-primary" data-act="start" data-s="${d.id}" data-kind="all">Practicar</button>
    <ul class="rows">
      ${m.review ? `<li><button class="row" data-act="start" data-s="${d.id}" data-kind="review">
        <span class="row-title">Repasar</span><span class="row-detail"><span class="badge">${m.review}</span></span>${CHEV}</button></li>` : ''}
      <li><a class="row" href="#/${d.id}/temas"><span class="row-title">Temas</span><span class="row-detail">${nTopics} ${d.units}</span>${CHEV}</a></li>
      <li><a class="row" href="#/${d.id}/examenes"><span class="row-title">Exámenes</span><span class="row-detail">${d.exams.length ? `${d.exams.length} convocatorias` : 'Simulacro'}</span>${CHEV}</a></li>
    </ul>
  </section>`;
}

function viewHome() {
  const exam = state.exam && !state.exam.done ? state.exam : null;
  const anyProgress = Object.keys(state.prog).length > 0;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const signedIn = Cloud.isOn() && !!Cloud.user();
  const outside = ios && !installed && !state.settings.hintOff && !signedIn;
  const nAnswered = Object.keys(state.prog).length;
  const last = state.settings.lastBackup || 0;
  const backupDue = !signedIn && nAnswered >= 20 && today() - last >= 7;
  const askLogin = Cloud.isOn() && !signedIn;
  return `${nav({ action: `<a class="nav-btn" href="#/ajustes" aria-label="Ajustes">${icon('settings')}</a>` })}
    <h1>Práctica</h1>
    <p class="sub">Elige asignatura y practica. Cada tanda son ${state.settings.size} preguntas.</p>
    ${exam ? `<a class="card banner" href="#/examen" data-subject="${exam.subject}">
      <span><strong>Examen a medias</strong><small>${esc(DATA[exam.subject].short)} · ${esc(exam.title)}</small></span>
      <span class="banner-go">Seguir</span></a>` : ''}
    ${askLogin ? `<a class="card banner" href="#/ajustes">
      <span><strong>Entra en tu perfil</strong><small>Tu progreso se guardará en la nube y no se perderá.</small></span>
      <span class="banner-go">Entrar</span></a>` : ''}
    ${backupDue ? `<button class="card banner" data-act="export">
      <span><strong>Guarda una copia de tu progreso</strong><small>${last ? `La última es de hace ${today() - last} días.` : 'Aún no has hecho ninguna.'} Elige «Guardar en Archivos».</small></span>
      <span class="banner-go">Guardar</span></button>` : ''}
    ${Object.values(DATA).map(subjectCard).join('')}
    ${anyProgress ? '' : '<p class="foot">Una pregunta queda dominada cuando la aciertas dos días distintos. Las falladas vuelven solas hasta que salen bien.</p>'}
    ${outside ? `<p class="foot"><strong>Estás en el navegador, no en la app.</strong> El progreso se guarda aparte en cada sitio: aquí no ves el de la app del icono, ni al revés. Usa siempre la app del icono (en Safari: Compartir → «Añadir a pantalla de inicio») y no abras el enlace desde WhatsApp.
      <button class="link" data-act="hint-off">Entendido</button></p>` : ''}`;
}

/* ---------- temas ---------- */

function viewTopics(d) {
  return `${nav({ back: '#/', backLabel: 'Inicio' })}
    <h1>Temas</h1>
    <p class="sub">${esc(d.name)}</p>
    <ul class="card rows">
      ${topicsOf(d).map((t) => {
        const m = E.mastery(topicQs(d, t.id));
        return `<li><a class="row row-tall" href="#/${d.id}/tema/${t.id}">
          <span class="row-icon">${t.id === 'x' ? '·' : t.id}</span>
          <span class="row-main">
            <span class="row-title">${esc(t.title)}</span>
            <span class="row-sub">${plural(m.n, 'pregunta', 'preguntas')} · ${m.pct} % dominado${m.review ? ` · ${m.review} por repasar` : ''}</span>
          </span>
          ${ring(m.pct, 24, 4, false, `t:${d.id}:${t.id}`)}${CHEV}
        </a></li>`;
      }).join('')}
    </ul>`;
}

function viewTopic(d, id) {
  const t = topicsOf(d).find((x) => x.id === id);
  if (!t) return viewTopics(d);
  const qs = topicQs(d, id);
  const m = E.mastery(qs);
  return `${nav({ back: `#/${d.id}/temas`, backLabel: 'Temas' })}
    <h1>${esc(topicLabel(d, t))}</h1>
    <p class="sub">${esc(t.title)}</p>
    <section class="card hero">
      <div class="subject-head">
        ${ring(m.pct, 60, 7, true, `t:${d.id}:${t.id}`)}
        <div><h2>${m.done} de ${m.n} dominadas</h2><p class="meta">${learningIn(qs)} en práctica${m.review ? ` · ${m.review} por repasar` : ''}</p></div>
      </div>
      <button class="btn btn-primary" data-act="start" data-s="${d.id}" data-kind="topic" data-id="${t.id}" ${m.n ? '' : 'disabled'}>Practicar ${id === 'x' ? 'estas preguntas' : `este ${d.unit.toLowerCase()}`}</button>
    </section>
    ${t.apdos.length ? `<h3 class="group">Apartados</h3>
    <ul class="card rows">
      ${t.apdos.map((a) => {
        const aq = qs.filter((q) => q.a === a.id);
        const am = E.mastery(aq);
        const fell = d.examWeight[a.id] || 0;
        const meta = aq.length
          ? `${plural(aq.length, 'pregunta', 'preguntas')} · ${fell ? `ha caído ${plural(fell, 'vez', 'veces')}` : 'aún no ha caído'}`
          : 'Sin preguntas todavía';
        return `<li><button class="row row-tall" data-act="start" data-s="${d.id}" data-kind="apdo" data-id="${a.id}" ${aq.length ? '' : 'disabled'}>
          <span class="row-num">${a.id}</span>
          <span class="row-main"><span class="row-title">${esc(a.title)}</span><span class="row-sub">${meta}</span></span>
          ${aq.length ? ring(am.pct, 24, 4, false, `a:${d.id}:${a.id}`) : ''}${CHEV}
        </button></li>`;
      }).join('')}
    </ul>
    <p class="foot">Toca un apartado para practicar solo sus preguntas.</p>` : ''}`;
}

/* ---------- tanda de práctica ---------- */

function startSession(scope) {
  const d = DATA[scope.s];
  const qs = scopePool(scope);
  const ids = scope.kind === 'review' ? E.buildReview(qs, state.settings.size) : E.buildSession(qs, state.settings.size, d.examWeight);
  if (!ids.length) {
    toast(scope.kind === 'review' ? 'No queda nada por repasar.' : 'No hay preguntas en este apartado.');
    return;
  }
  const scoped = E.mastery(scope.kind === 'review' ? pool(d) : qs);
  if (!ringMemo.has(`s:${d.id}`)) ringMemo.set(`s:${d.id}`, E.mastery(pool(d)).pct);
  session = {
    scope,
    items: ids.map((id, n) => ({ id, n: n + 1 })),
    i: 0,
    picked: null,
    perm: null,
    first: 0, // aciertos a la primera
    asked: ids.length,
    startPct: scoped.pct,
    startDone: scoped.done,
    done: false,
    bar: 0, // ancho mostrado de la barra de progreso
    mastered: 0,
  };
  setPerm();
  if (location.hash === '#/tanda') render(true);
  else location.hash = '#/tanda';
}

function setPerm() {
  const q = DATA[session.scope.s].byId.get(session.items[session.i].id);
  session.perm = q.fix ? identity(q) : E.shuffle(identity(q));
  session.picked = null;
  session.open = false;
}

function viewSession() {
  if (!session) { location.replace('#/'); return ''; }
  if (session.done) return viewSummary();
  const d = DATA[session.scope.s];
  const item = session.items[session.i];
  const q = d.byId.get(item.id);
  const answered = session.picked !== null;
  const ok = answered && session.perm[session.picked] === q.c;
  const total = session.items.length;
  const flagged = !!state.flagged[q.id];
  const barTo = ((session.i + (answered ? 1 : 0)) / total) * 100;
  const barFrom = session.bar;
  session.bar = barTo;

  return `<header class="run-top">
      <button class="nav-btn" data-act="quit" aria-label="Salir de la tanda">${icon('close')}</button>
      <span class="run-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${session.i + (answered ? 1 : 0)}">
        <span style="width:${barFrom}%"${barFrom !== barTo ? ` data-width="${barTo}%"` : ''}></span></span>
      <span class="run-count">${item.retry ? 'Repaso' : `${item.n} / ${session.asked}`}</span>
    </header>
    <article class="q">
      <p class="q-tags">${sourceTag(q)}${item.retry ? '<span class="tag tag-again">Otra vez</span>' : ''}</p>
      <p class="q-stem${q.s.length > 260 ? ' q-long' : ''}">${esc(q.s)}</p>
      ${options(q, session.perm, session.picked, answered ? 'reveal' : 'ask', session.just)}
    </article>
    ${answered ? `<aside class="sheet ${ok ? 'is-ok' : 'is-miss'}${session.just ? ' enter' : ''}" id="sheet">
      <h2 class="sheet-head">${ok ? 'Correcta' : `La respuesta es la ${LETTERS[session.perm.indexOf(q.c)]}`}${item.mastered ? `<span class="mastered">${icon('check')}Dominada</span>` : ''}</h2>
      <div class="sheet-body${session.open ? ' is-open' : ''}" id="sheet-body">
        ${explanation(d, q)}
        <p class="fb-note">${flagged
          ? 'Apartada: no volverá a salir. <button class="link" data-act="unflag">Deshacer</button>'
          : '<button class="link" data-act="flag">¿Te parece dudosa? Apartarla</button>'}</p>
      </div>
      <button class="link sheet-more" id="sheet-more" data-act="more" hidden>${session.open ? 'Ocultar la explicación' : 'Ver la explicación completa'}</button>
      <button class="btn btn-primary" data-act="next">${session.i + 1 < total ? 'Siguiente' : 'Terminar'}</button>
    </aside>` : ''}`;
}

function pickPractice(i) {
  if (session.picked !== null) return;
  const item = session.items[session.i];
  const q = DATA[session.scope.s].byId.get(item.id);
  const ok = session.perm[i] === q.c;
  session.picked = i;
  session.just = true;
  if (ok) haptic();
  if (!item.retry) {
    if (E.record(q, ok)) { item.mastered = true; session.mastered++; }
    if (ok) session.first++;
    else {
      // La fallada vuelve una vez, unas preguntas más adelante.
      const at = Math.min(session.i + 4, session.items.length);
      session.items.splice(at, 0, { id: q.id, retry: true });
    }
    save();
  }
  render();
  revealAnswer();
}

/** Si el panel de la respuesta tapa la opción correcta, sube la página lo justo para verla entera. */
function revealAnswer() {
  requestAnimationFrame(() => {
    const sheet = document.getElementById('sheet');
    const correct = $view.querySelector('.opt.is-correct');
    if (!sheet || !correct) return;
    const room = innerHeight - sheet.offsetHeight - 12;
    const box = correct.getBoundingClientRect();
    if (box.bottom <= room) return;
    const by = Math.min(box.bottom - room, box.top - 64); // nunca más allá de dejarla arriba del todo
    if (by > 0) window.scrollBy({ top: by, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  });
}

function nextPractice() {
  if (session.leaving) return; // evita saltarse una pregunta con un doble toque
  session.leaving = true;
  if (session.i + 1 >= session.items.length) session.done = true;
  else { session.i++; setPerm(); }
  render(true);
}

function viewSummary() {
  const scope = session.scope;
  const d = DATA[scope.s];
  const m = E.mastery(scope.kind === 'review' ? pool(d) : scopePool(scope));
  const gained = m.done - session.startDone;
  const pending = E.mastery(pool(d)).review;
  const where = scope.kind === 'review' ? d.name : scopeName(scope);
  return `<header class="run-top"><span class="run-count">${esc(scopeName(scope))}</span></header>
    <section class="result${session.first / session.asked >= 0.8 ? ' great' : ''}">
      ${(entering && ringMemo.set('result', 0), ring(Math.round((session.first / session.asked) * 100), 132, 12, false, 'result'))}
      <h1><span${entering ? ` data-count="${session.first}"` : ''}>${session.first}</span> de ${session.asked}</h1>
      <p class="sub">acertadas a la primera${gained > 0 ? ` · ${plural(gained, 'dominada nueva', 'dominadas nuevas')}` : ''}</p>
    </section>
    <ul class="card rows">
      <li><span class="row"><span class="row-title">Dominio de ${esc(where)}</span><span class="row-detail">${session.startPct === m.pct ? `${m.pct} %` : `${session.startPct} % → ${m.pct} %`}</span></span></li>
      ${pending ? `<li><span class="row"><span class="row-title">Por repasar</span><span class="row-detail">${pending}</span></span></li>` : ''}
    </ul>
    <div class="stack">
      <button class="btn btn-primary" data-act="again">Otra tanda</button>
      ${pending ? `<button class="btn btn-tinted" data-act="start" data-s="${d.id}" data-kind="review">Repasar ${pending === 1 ? 'la pendiente' : `las ${pending} pendientes`}</button>` : ''}
      <button class="btn btn-plain" data-act="quit">Hecho</button>
    </div>`;
}

/* ---------- exámenes ---------- */

const ruleText = (e) => {
  const pts = `+${nota(e.pts || 0.5)}${e.pts === 1 ? '' : '0'} por acierto`;
  return e.penalty ? `${pts}, −${e.penalty.toFixed(2).replace('.', ',')} por fallo` : `${pts}, los fallos no restan`;
};

function viewExams(d) {
  const best = (id) => state.best[`${d.id}:${id}`];
  const mark = (id) => (best(id) !== undefined ? `<span class="row-detail">${nota(best(id))}</span>` : '');
  return `${nav({ back: '#/', backLabel: 'Inicio' })}
    <h1>Exámenes</h1>
    <p class="sub">${esc(d.name)}</p>
    <ul class="card rows">
      <li><a class="row row-tall" href="#/${d.id}/examen/sim">
        <span class="row-main"><span class="row-title">Simulacro</span><span class="row-sub">${d.sim ? esc(d.sim.label) : `20 preguntas mezcladas, con el reparto por ${d.units} del examen real`}</span></span>
        ${mark('sim')}${CHEV}
      </a></li>
    </ul>
    ${d.exams.length ? `<h3 class="group">Convocatorias</h3>
    <ul class="card rows">
      ${d.exams.slice().reverse().map((e) => `<li><a class="row row-tall" href="#/${d.id}/examen/${e.id}">
        <span class="row-main"><span class="row-title">${esc(e.title)}</span><span class="row-sub">${esc(e.sub)}</span></span>
        ${mark(e.id)}${CHEV}
      </a></li>`).join('')}
    </ul>` : ''}
    <p class="foot">La cifra a la derecha es tu mejor nota.</p>`;
}

function examInfo(d, id) {
  if (id === 'sim') {
    const n = d.sim?.n || 20;
    return { id: 'sim', title: 'Simulacro', sub: d.sim?.sub || (d.sim ? 'Preguntas de todos los bloques' : 'Preguntas reales y nuevas'), penalty: d.sim?.penalty || 0, main: n, n, min: d.sim?.min || 60, pts: d.sim?.pts || 0.5 };
  }
  const e = d.exams.find((x) => x.id === id);
  return e ? { ...e, n: e.q.length, min: 60, pts: 0.5 } : null;
}

function viewExamIntro(d, id) {
  const e = examInfo(d, id);
  if (!e) return viewExams(d);
  const b = state.best[`${d.id}:${id}`];
  const other = state.exam && !state.exam.done ? state.exam : null;
  const reserve = e.n - e.main;
  const kv = (k, v) => `<li><span class="row"><span class="row-title">${k}</span><span class="row-detail">${v}</span></span></li>`;
  return `${nav({ back: `#/${d.id}/examenes`, backLabel: 'Exámenes' })}
    <h1>${esc(e.title)}</h1>
    <p class="sub">${esc(d.name)} · ${esc(e.sub)}</p>
    <ul class="card rows">
      ${kv('Preguntas', `${e.main}${reserve ? ` + ${reserve} de reserva` : ''}`)}
      ${kv('Tiempo', `${e.min} minutos`)}
      ${kv('Corrección', 'Al entregar')}
      ${b !== undefined ? kv('Tu mejor nota', nota(b)) : ''}
    </ul>
    <p class="foot">${ruleText(e)}.${reserve ? ' Las de reserva no puntúan.' : ''}</p>
    <div class="stack">
      <button class="btn btn-primary" data-act="exam-start" data-s="${d.id}" data-id="${e.id}">Empezar</button>
    </div>
    ${other ? `<p class="foot">Tienes a medias «${esc(other.title)}». Si empiezas este, aquel se descarta.</p>` : ''}`;
}

function startExam(d, id) {
  const e = examInfo(d, id);
  let items;
  if (id === 'sim') items = E.buildSimulacro(d).map((qid) => ({ id: qid }));
  else items = e.q.map((entry) => (Array.isArray(entry) ? { id: entry[0], perm: entry[1] } : { id: entry }));
  state.exam = {
    subject: d.id, id, title: id === 'sim' ? 'Simulacro' : `${e.title} · ${e.sub}`,
    penalty: e.penalty, main: e.main, min: e.min, pts: e.pts, items, ans: items.map(() => null), i: 0, elapsed: 0, done: false,
  };
  save();
  gridOpen = false;
  location.hash = '#/examen';
}

const clock = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

function timerLabel(x) {
  const left = Math.max(0, (x.min || 60) * 60 - x.elapsed);
  if (state.settings.hideTimer) return 'Tiempo';
  return left ? clock(left) : 'Tiempo cumplido';
}

function viewExam() {
  const x = state.exam;
  if (!x) { location.replace('#/'); return ''; }
  const d = DATA[x.subject];
  if (x.done) return viewExamResult(d, x);
  const item = x.items[x.i];
  const q = d.byId.get(item.id);
  const perm = item.perm || identity(q);
  const picked = x.ans[x.i] === null ? null : perm.indexOf(x.ans[x.i]);
  const total = x.items.length;
  const blanks = x.ans.filter((a) => a === null).length;
  const last = x.i === total - 1;
  const tags = [x.i >= x.main ? 'Reserva: no puntúa' : '', q.t ? '' : 'Bloque que ya no entra'].filter(Boolean);

  return `<header class="run-top">
      <button class="nav-btn" data-act="exam-pause" aria-label="Salir y seguir luego">${icon('close')}</button>
      <button class="chip" data-act="timer-toggle" aria-label="Mostrar u ocultar el tiempo">${icon('clock')}<span id="timer">${timerLabel(x)}</span></button>
      <button class="chip" data-act="grid-toggle" aria-expanded="${gridOpen}">${icon('grid')}<span>${x.i + 1} / ${total}</span></button>
    </header>
    ${gridOpen ? `<section class="card grid-panel">
      <div class="grid">${x.items.map((_, i) => `<button class="${x.ans[i] !== null ? 'is-done' : ''}${i === x.i ? ' is-here' : ''}" data-act="exam-go" data-i="${i}">${i + 1}</button>`).join('')}</div>
      <p class="foot">${blanks ? `Te ${blanks === 1 ? 'queda 1 pregunta' : `quedan ${blanks} preguntas`} sin contestar.` : 'Has contestado todas.'}</p>
      <button class="btn btn-primary" data-act="exam-submit">Entregar el examen</button>
    </section>` : ''}
    <article class="q">
      ${tags.length ? `<p class="q-tags">${tags.map((t) => `<span class="tag">${t}</span>`).join('')}</p>` : ''}
      <p class="q-stem${q.s.length > 260 ? ' q-long' : ''}"><span class="q-n">${x.i + 1}.</span> ${esc(q.s)}</p>
      ${options(q, perm, picked, 'exam', examJust)}
    </article>
    <footer class="dock">
      <button class="btn btn-tinted" data-act="exam-go" data-i="${x.i - 1}" ${x.i ? '' : 'disabled'}>Anterior</button>
      ${last
        ? '<button class="btn btn-primary" data-act="grid-open">Revisar y entregar</button>'
        : `<button class="btn btn-primary" data-act="exam-go" data-i="${x.i + 1}">Siguiente</button>`}
    </footer>`;
}

function submitExam() {
  const x = state.exam;
  const d = DATA[x.subject];
  x.items.forEach((it, i) => {
    if (x.ans[i] !== null) E.record(d.byId.get(it.id), x.ans[i] === d.byId.get(it.id).c);
  });
  const r = E.scoreExam(x, d.byId);
  x.done = true;
  x.result = r;
  const key = `${x.subject}:${x.id}`;
  x.record = state.best[key] === undefined || r.nota > state.best[key];
  if (x.record) state.best[key] = r.nota;
  save();
  gridOpen = false;
  showAllReview = false;
  render(true);
}

function viewExamResult(d, x) {
  const r = x.result;
  const rows = x.items.map((it, i) => {
    const q = d.byId.get(it.id);
    const a = x.ans[i];
    return { q, i, a, ok: a === q.c, perm: it.perm || identity(q) };
  });
  const shown = showAllReview ? rows : rows.filter((row) => !row.ok);
  const kv = (k, v) => `<li><span class="row"><span class="row-title">${k}</span><span class="row-detail">${v}</span></span></li>`;
  return `<header class="run-top"><span class="run-count">${esc(d.short)} · ${esc(x.title)}</span></header>
    <section class="result${r.nota >= 8 ? ' great' : ''}">
      ${(entering && ringMemo.set('result', 0), ring(Math.round((r.nota / 10) * 100), 132, 12, false, 'result'))}
      <h1${entering ? ` data-count="${r.nota}" data-dec="1"` : ''}>${nota(r.nota)}</h1>
      <p class="sub">${r.nota >= 5 ? 'Aprobado' : 'El aprobado está en 5'}${x.record && r.nota > 0 ? ' · tu mejor nota' : ''}</p>
    </section>
    <ul class="card rows">
      ${kv('Aciertos', r.ok)}${kv('Fallos', r.bad)}${kv('En blanco', r.blank)}
      ${x.penalty ? kv('Penalización', `−${nota(r.bad * x.penalty)}`) : ''}
    </ul>
    <div class="stack">
      <a class="btn btn-primary" href="#/${d.id}/examenes" data-act="exam-close">Hecho</a>
    </div>
    <h3 class="group">${showAllReview ? 'Todas las preguntas' : shown.length ? 'Para repasar' : 'Todo correcto'}</h3>
    ${shown.map((row) => `<article class="q q-review">
      <p class="q-stem q-long"><span class="q-n">${row.i + 1}.</span> ${esc(row.q.s)}</p>
      ${options(row.q, row.perm, row.a === null ? null : row.perm.indexOf(row.a), 'reveal')}
      <section class="fb ${row.ok ? 'is-ok' : 'is-miss'}">
        <h4 class="sheet-head">${row.ok ? 'Correcta' : `${row.a === null ? 'En blanco. ' : ''}La respuesta es la ${LETTERS[row.perm.indexOf(row.q.c)]}`}</h4>
        ${explanation(d, row.q)}
      </section>
    </article>`).join('')}
    <div class="stack">
      <button class="btn btn-plain" data-act="review-toggle">${showAllReview ? 'Ver solo las que hay que repasar' : 'Ver también las acertadas'}</button>
    </div>`;
}

function tickExam() {
  const x = state.exam;
  if (!x || x.done || document.hidden || location.hash !== '#/examen') return;
  x.elapsed++;
  if (x.elapsed % 10 === 0) save();
  const el = document.getElementById('timer');
  if (el) el.textContent = timerLabel(x);
}

/* ---------- ajustes ---------- */

function syncText() {
  const s = Cloud.status;
  if (s.state === 'syncing') return 'Sincronizando…';
  if (s.state === 'offline') return 'Sin conexión: se sincroniza al volver la red.';
  if (s.state === 'error') return 'No se ha podido sincronizar. Se reintentará solo.';
  if (!s.at) return 'Pendiente de sincronizar.';
  const min = Math.round((Date.now() - s.at) / 60000);
  return `Sincronizado ${min < 1 ? 'ahora mismo' : min < 60 ? `hace ${min} min` : `a las ${new Date(s.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`}.`;
}

function profileSection() {
  if (!Cloud.isOn()) return '';
  const email = Cloud.user();
  if (!email) {
    return `<h3 class="group">Perfil</h3>
    <form class="card login" data-form="sign-in" autocomplete="on">
      <label class="field"><span>Correo</span><input type="email" name="email" autocomplete="username" inputmode="email" autocapitalize="off" spellcheck="false" required></label>
      <label class="field"><span>Contraseña</span><input type="password" name="password" autocomplete="current-password" minlength="8" required></label>
      <button class="btn btn-primary" type="submit" value="in">Entrar</button>
      <button class="btn btn-tinted" type="submit" value="up">Crear cuenta</button>
    </form>
    <p class="foot">La primera vez, pulsa «Crear cuenta» con tu correo y una contraseña que elijas (8 caracteres o más). Con tu perfil, el progreso se guarda en la nube: no se pierde aunque borres la app o cambies de iPhone, y da igual desde dónde la abras.</p>`;
  }
  return `<h3 class="group">Perfil</h3>
    <ul class="card rows">
      <li><div class="row"><span class="row-main"><span class="row-title">${esc(email)}</span><span class="row-sub" id="sync-text">${esc(syncText())}</span></span></div></li>
      <li><button class="row" data-act="sync-now"><span class="row-title tint">Sincronizar ahora</span></button></li>
      <li><button class="row" data-act="sign-out"><span class="row-title danger">Cerrar sesión</span></button></li>
    </ul>
    <p class="foot">Tu progreso se guarda en la nube solo, después de cada respuesta. Sin conexión sigue funcionando y se sube al volver la red.</p>`;
}

function viewSettings() {
  const st = state.settings;
  const nFlag = Object.keys(state.flagged).length;
  const seg = (name, value, opts) => `<div class="seg" role="radiogroup" aria-label="${name}" style="--n:${opts.length}"><span class="seg-thumb" aria-hidden="true" style="--i:${Math.max(0, opts.findIndex(([v]) => v === value))}"></span>${opts.map(([v, label]) =>
    `<button role="radio" aria-checked="${v === value}" data-act="set" data-key="${name}" data-val="${v}">${label}</button>`).join('')}</div>`;
  return `${nav({ back: '#/', backLabel: 'Inicio' })}
    <h1>Ajustes</h1>
    ${profileSection()}
    <h3 class="group">Práctica</h3>
    <ul class="card rows">
      <li><div class="row row-control"><span class="row-title">Preguntas por tanda</span>${seg('size', st.size, [[5, '5'], [10, '10'], [20, '20']])}</div></li>
      <li><div class="row row-control"><span class="row-title">Tamaño del texto</span>${seg('text', st.text, [[0, 'A'], [1, 'A+'], [2, 'A++']])}</div></li>
      <li><div class="row row-control"><span class="row-title">Bloques de Procesal que ya no entran</span>
        <button class="switch" role="switch" aria-checked="${st.ne}" aria-label="Mostrar los bloques de Procesal que ya no entran" data-act="set" data-key="ne" data-val="${!st.ne}"></button></div></li>
      ${nFlag ? `<li><button class="row" data-act="unflag-all"><span class="row-title tint">Recuperar ${plural(nFlag, 'pregunta apartada', 'preguntas apartadas')}</span></button></li>` : ''}
    </ul>
    <p class="foot">Los bloques que ya no entran son jurisdicción voluntaria, procesos especiales y ejecución: 19 preguntas de los exámenes de 2024.</p>

    <h3 class="group">Copia del progreso</h3>
    <ul class="card rows">
      <li><button class="row" data-act="export"><span class="row-title tint">Guardar copia en Archivos</span></button></li>
      <li><button class="row" data-act="import"><span class="row-title tint">Recuperar desde un archivo</span></button></li>
    </ul>
    <p class="foot">El progreso se guarda solo aquí, en este iPhone y en este sitio: la app del icono, Safari y WhatsApp guardan cada uno el suyo. Guarda una copia en Archivos (iCloud Drive) de vez en cuando${state.settings.lastBackup ? `; la última es de hace ${today() - state.settings.lastBackup} días` : ''}.</p>
    <ul class="card rows">
      <li><button class="row" data-act="copy-code"><span class="row-title tint">Copiar progreso</span></button></li>
      <li><button class="row" data-act="paste-code"><span class="row-title tint">Pegar progreso</span></button></li>
    </ul>
    <p class="foot">Para pasarlo de un sitio a otro: copia aquí, abre la otra (por ejemplo, la app del icono) y pega en sus Ajustes. Al recuperar o pegar se junta con lo que ya hay: de cada pregunta se queda el avance mayor y nunca se pierde nada.</p>
    <input type="file" id="import-file" accept="application/json,.json" hidden>

    <ul class="card rows">
      <li><button class="row" data-act="reset"><span class="row-title danger">Borrar todo el progreso</span></button></li>
    </ul>

    <h3 class="group">Sin conexión y actualizaciones</h3>
    <p class="foot">En el iPhone: abre esta página en Safari, pulsa Compartir y elige «Añadir a pantalla de inicio». Ábrela una vez con conexión; después funciona sin red.</p>
    <p class="foot">La app se actualiza sola cuando hay una versión nueva y tienes conexión, sin tocar tu progreso. Si estás en una tanda o un examen, espera a que termines.</p>
    <p class="foot">Las preguntas marcadas «Examen» reproducen los exámenes de 2024 a 2026. Las marcadas «Claude» son nuevas, escritas a partir de los apuntes, y llevan su referencia.</p>`;
}

async function doExport() {
  const name = `practica-progreso-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([exportData()], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch { return; /* compartir cancelado */ }
    backedUp();
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  backedUp();
}

function backedUp() {
  state.settings.lastBackup = today();
  save();
  if (location.hash === '' || location.hash === '#/' || location.hash === '#/ajustes') render();
}

/* Progreso como texto para copiar y pegar. Se prepara al abrir Ajustes para copiarlo
   en el mismo toque: Safari no deja escribir en el portapapeles si antes hay que esperar. */
let codeReady = '';
function prepareCode() {
  codeReady = '';
  encode(exportData()).then((c) => { codeReady = c; }).catch(() => {});
}
function merged(r) {
  if (r.error) { toast(esc(r.error), 4000); return; }
  applyText();
  render();
  const n = r.added + r.improved;
  toast(n ? `Progreso juntado: ${plural(n, 'pregunta actualizada', 'preguntas actualizadas')}.` : 'Ya tenías todo ese progreso.', 3500);
}
function copyCode() {
  const code = codeReady;
  if (!code) { toast('Un momento, preparando la copia…', 1500); prepareCode(); return; }
  const done = () => toast('Progreso copiado. Ahora abre la otra y pulsa «Pegar progreso» en sus Ajustes.', 4500);
  try {
    navigator.clipboard.writeText(code).then(done, () => showCode(code));
  } catch {
    showCode(code);
  }
}
/** Si el portapapeles no deja, se enseña el texto para copiarlo a mano. */
function showCode(code) {
  const dlg = document.createElement('dialog');
  dlg.className = 'code-dialog card';
  dlg.innerHTML = `<p><strong>Copia este texto</strong><br>Mantén pulsado, «Seleccionar todo» y «Copiar».</p>
    <textarea readonly rows="5"></textarea>
    <form method="dialog"><button class="btn btn-tinted">Cerrar</button></form>`;
  dlg.querySelector('textarea').value = code;
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  dlg.querySelector('textarea').select();
}
async function pasteCode() {
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch { /* sin permiso: se pide a mano */ }
  if (!text || !looksLikeCode(text)) text = prompt('Pega aquí el progreso copiado:') || '';
  if (!text.trim()) return;
  let json;
  try { json = await decode(text); } catch { toast('Eso no es un progreso copiado de esta app.', 4000); return; }
  merged(importData(json));
  prepareCode();
}

/* ---------- navegación ---------- */

function route() {
  const [a, b, c] = location.hash.replace(/^#\/?/, '').split('/');
  if (a === 'tanda') return { depth: 3, run: true, subject: session?.scope.s, html: viewSession };
  if (a === 'examen') return { depth: 3, run: true, subject: state.exam?.subject, html: viewExam };
  if (a === 'ajustes') { prepareCode(); return { depth: 1, html: viewSettings }; }
  const d = DATA[a];
  if (d && b === 'temas') return { depth: 1, subject: a, html: () => viewTopics(d) };
  if (d && b === 'tema') return { depth: 2, subject: a, html: () => viewTopic(d, c) };
  if (d && b === 'examenes') return { depth: 1, subject: a, html: () => viewExams(d) };
  if (d && b === 'examen') return { depth: 2, subject: a, html: () => viewExamIntro(d, c) };
  return { depth: 0, html: viewHome };
}

/*
 * Transiciones entre pantallas, siempre sobre la página real. No se usan capturas (View Transitions)
 * ni se anima la opacidad de contenedores: ambas cosas impiden al cristal desenfocar el fondo y,
 * al terminar, el desenfoque «salta». Se animan las piezas una a una: cada tarjeta lleva su cristal.
 */
const PIECES = ':scope > h1, :scope > .sub, :scope > .group, :scope > .foot, :scope > .card, :scope > .result, :scope > .grid-panel, .stack > .btn, .q-tags, .q-stem, .opt, .fb';
let transitionToken = 0;

const onScreen = (el) => {
  const box = el.getBoundingClientRect();
  return box.bottom > 0 && box.top < innerHeight;
};

/** Las piezas visibles de la pantalla nueva entran escalonadas, con muelle, desde el lado. */
function staggerIn(dir) {
  let k = 0;
  for (const el of $view.querySelectorAll(PIECES)) {
    if (!onScreen(el)) continue;
    el.style.setProperty('--k', Math.min(k++, 9));
    el.classList.add(dir === 'back' ? 'piece-in-back' : 'piece-in');
    el.addEventListener('animationend', () => el.classList.remove('piece-in', 'piece-in-back'), { once: true });
  }
}

/**
 * Pinta la pantalla actual. Con `enter`, es una pantalla nueva: lo que hay sale rápido
 * (la hoja de la respuesta baja), lo nuevo entra escalonado y se vuelve arriba.
 */
function render(enter = false) {
  const r = route();
  const dir = r.depth < lastDepth ? 'back' : 'fwd';
  lastDepth = r.depth;
  const animate = enter && booted && !reduceMotion.matches && !skipNextTransition && !document.hidden && !!$view.animate;
  skipNextTransition = false;
  const token = ++transitionToken;
  if (!animate) { paint(r, enter); return; }
  const done = () => {
    if (token !== transitionToken) return; // ya hay otra pantalla en camino
    paint(r, enter);
    staggerIn(dir);
  };
  const shift = dir === 'back' ? 14 : -14;
  const out = [...$view.querySelectorAll(PIECES)].filter(onScreen).map((el) =>
    el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${shift}px)` }],
      { duration: 120, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' }));
  const sheet = document.getElementById('sheet');
  if (sheet) out.push(sheet.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }],
    { duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }));
  if (!out.length) { done(); return; }
  Promise.all(out.map((a) => a.finished)).then(done, done);
}

function paint(r, enter) {
  entering = enter;
  $view.innerHTML = r.html();
  entering = false;
  if (session) { session.just = false; session.leaving = false; }
  examJust = false;
  document.body.classList.toggle('is-run', !!r.run);
  if (r.subject) document.documentElement.dataset.subject = r.subject;
  else delete document.documentElement.dataset.subject;
  if (r.subject) $view.dataset.subject = r.subject;
  else delete $view.dataset.subject;
  // El panel de explicación es fijo: la página deja debajo el hueco justo para poder leerlo todo.
  const sheet = document.getElementById('sheet');
  const body = document.getElementById('sheet-body');
  if (body) {
    // Por defecto el panel enseña solo la clave; el resto se despliega si no cabe.
    const clipped = !session.open && body.scrollHeight > body.clientHeight + 6;
    body.classList.toggle('is-clipped', clipped);
    document.getElementById('sheet-more').hidden = !(clipped || session.open);
  }
  document.documentElement.style.setProperty('--sheet-h', sheet ? `${sheet.offsetHeight}px` : '0px');
  if (enter) window.scrollTo(0, 0);
  settle();
}

const actions = {
  start: (d) => startSession({ s: d.s, kind: d.kind, id: d.id }),
  pick: (d) => {
    const i = +d.i;
    if (location.hash === '#/examen') {
      const x = state.exam;
      const it = x.items[x.i];
      const perm = it.perm || identity(DATA[x.subject].byId.get(it.id));
      x.ans[x.i] = x.ans[x.i] === perm[i] ? null : perm[i];
      examJust = x.ans[x.i] !== null;
      save();
      render();
    } else pickPractice(i);
  },
  next: nextPractice,
  more: () => {
    session.open = !session.open;
    const body = document.getElementById('sheet-body');
    const btn = document.getElementById('sheet-more');
    if (!body || !btn) { render(); return; }
    body.classList.toggle('is-open', session.open);
    body.classList.toggle('is-clipped', !session.open);
    if (!session.open) body.scrollTop = 0;
    btn.textContent = session.open ? 'Ocultar la explicación' : 'Ver la explicación completa';
    setTimeout(() => {
      const sheet = document.getElementById('sheet');
      document.documentElement.style.setProperty('--sheet-h', `${sheet ? sheet.offsetHeight : 0}px`);
    }, 420);
  },
  again: () => startSession(session.scope),
  quit: () => { session = null; if (history.length > 1) history.back(); else location.replace('#/'); },
  flag: () => { state.flagged[session.items[session.i].id] = 1; save(); render(); },
  unflag: () => { delete state.flagged[session.items[session.i].id]; save(); render(); },
  'unflag-all': () => { state.flagged = {}; save(); render(); toast('Vuelven a salir en la práctica.'); },
  'hint-off': () => { state.settings.hintOff = true; save(); render(); },
  set: (d, ev) => {
    const v = d.val === 'true' ? true : d.val === 'false' ? false : +d.val;
    state.settings[d.key] = v;
    save();
    applyText();
    haptic();
    const el = ev?.target.closest('[data-act="set"]');
    const group = el?.closest('.seg');
    if (el?.classList.contains('switch')) {
      el.setAttribute('aria-checked', String(v));
      el.dataset.val = String(!v);
    } else if (group) {
      const buttons = [...group.querySelectorAll('button')];
      buttons.forEach((b) => b.setAttribute('aria-checked', String(b === el)));
      const thumb = group.querySelector('.seg-thumb');
      thumb.style.setProperty('--i', buttons.indexOf(el));
      thumb.classList.remove('stretch');
      void thumb.offsetWidth;
      thumb.classList.add('stretch');
    } else render();
  },
  export: doExport,
  'copy-code': copyCode,
  'paste-code': pasteCode,
  'sync-now': () => { Cloud.sync(); },
  'sign-out': () => {
    if (confirm('Se cierra la sesión en este dispositivo. Tu progreso sigue guardado aquí y en la nube.')) { Cloud.signOut(); render(); }
  },
  import: () => document.getElementById('import-file').click(),
  reset: () => {
    if (confirm('Se borran el progreso, las notas y las preguntas apartadas de las dos asignaturas. No se puede deshacer.')) {
      resetProgress();
      session = null;
      render();
      toast('Progreso borrado.');
    }
  },
  'exam-start': (d) => startExam(DATA[d.s], d.id),
  'exam-go': (d) => { const x = state.exam; x.i = Math.max(0, Math.min(x.items.length - 1, +d.i)); gridOpen = false; save(); render(true); },
  'exam-pause': () => { save(); const s = state.exam.subject; location.hash = `#/${s}/examenes`; toast('Examen guardado. Puedes seguirlo desde Inicio.'); },
  'exam-submit': submitExam,
  'exam-close': () => { state.exam = null; save(); },
  'grid-toggle': () => { gridOpen = !gridOpen; render(); window.scrollTo(0, 0); },
  'grid-open': () => { gridOpen = true; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
  'timer-toggle': () => { state.settings.hideTimer = !state.settings.hideTimer; save(); render(); },
  'review-toggle': () => { showAllReview = !showAllReview; render(); },
  // Versiones antiguas de la app enseñaban un aviso con este botón; se mantiene por si queda alguno abierto.
  update: () => navigator.serviceWorker.getRegistration().then((reg) => reg?.waiting?.postMessage('skip')),
};

function applyText() {
  document.documentElement.dataset.text = state.settings.text;
}

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.act];
  if (fn) fn(el.dataset, ev);
});

document.addEventListener('submit', async (ev) => {
  const form = ev.target.closest('[data-form="sign-in"]');
  if (!form) return;
  ev.preventDefault();
  const up = ev.submitter?.value === 'up';
  const btns = [...form.querySelectorAll('button')];
  const btn = ev.submitter || btns[0];
  const label = btn.textContent;
  btns.forEach((b) => { b.disabled = true; });
  btn.textContent = up ? 'Creando…' : 'Entrando…';
  const err = await (up ? Cloud.signUp : Cloud.signIn)(form.email.value, form.password.value);
  if (err) {
    btns.forEach((b) => { b.disabled = false; });
    btn.textContent = label;
    toast(esc(err), 4500);
    return;
  }
  applyText();
  render();
  toast(up ? 'Cuenta creada. Tu progreso ya se guarda en la nube.' : 'Dentro. Tu progreso ya se guarda en la nube.', 3500);
});

document.addEventListener('change', (ev) => {
  if (ev.target.id !== 'import-file' || !ev.target.files[0]) return;
  ev.target.files[0].text().then((text) => merged(importData(text)));
  ev.target.value = '';
});

// Si el navegador ya ha animado el gesto de volver (deslizar en Safari), no se anima otra vez.
window.addEventListener('popstate', (ev) => { if (ev.hasUAVisualTransition) skipNextTransition = true; });

window.addEventListener('hashchange', () => {
  if (location.hash !== '#/tanda') session = null;
  gridOpen = false;
  render(true);
});

/*
 * Pulsación líquida, igual para todo lo que se toca: al apoyar el dedo el elemento crece un poco y se
 * ilumina por dentro desde ese punto; al soltar vuelve con muelle. Se hace con una clase y no con
 * :active porque en Safari de iOS :active no es fiable. Un toque rápido se ve igualmente (110 ms mínimo).
 */
const PRESSABLE = '.btn, .opt, a.row, button.row, .chip, .nav-btn, .nav-back, .banner, .grid button, .link, .seg button, .switch';
let pressed = null;
let pressedAt = 0;

document.addEventListener('pointerdown', (ev) => {
  const el = ev.target.closest(PRESSABLE);
  if (!el || el.disabled) return;
  const box = el.getBoundingClientRect();
  el.style.setProperty('--px', `${ev.clientX - box.left}px`);
  el.style.setProperty('--py', `${ev.clientY - box.top}px`);
  el.classList.add('pressing');
  pressed = el;
  pressedAt = performance.now();
}, { passive: true });

function releasePress() {
  if (!pressed) return;
  const el = pressed;
  pressed = null;
  setTimeout(() => el.classList.remove('pressing'), Math.max(0, 110 - (performance.now() - pressedAt)));
}
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, releasePress, { passive: true });
document.addEventListener('scroll', releasePress, { passive: true, capture: true });

document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
window.addEventListener('pagehide', save);
// Si otra pestaña guarda progreso, esta lo incorpora al momento en vez de quedarse con su copia vieja.
window.addEventListener('storage', (ev) => {
  if ((ev.key !== 'practica.v1' && ev.key !== SAFE) || !ev.newValue) return;
  try { absorb(JSON.parse(ev.newValue)); } catch { return; }
  if (DATA.civil && location.hash !== '#/tanda' && location.hash !== '#/examen') render();
});

/*
 * Actualizaciones. La app busca versión nueva al abrirse, al volver a primer plano y cada
 * 30 minutos. Cuando la tiene descargada, la aplica sola en cuanto es seguro: al momento si
 * estás fuera de una tanda o un examen y, si no, al terminarlos. El progreso no se toca.
 */
let swReg = null;
let updateReady = false;
let lastUpdateCheck = 0;

const busy = () => location.hash === '#/tanda' || location.hash === '#/examen';

function checkForUpdate() {
  if (!swReg || !navigator.onLine || Date.now() - lastUpdateCheck < 60_000) return;
  lastUpdateCheck = Date.now();
  swReg.update().catch(() => {});
}

/** Activa la versión descargada si no hay una tanda o un examen en marcha. */
function applyUpdate() {
  if (!updateReady || busy() || !swReg?.waiting) return;
  updateReady = false;
  try { sessionStorage.setItem('practica.updated', '1'); } catch { /* sin aviso tras recargar */ }
  swReg.waiting.postMessage('skip'); // el controllerchange recarga la página
}

function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  // updateViaCache: 'none' obliga a pedir sw.js a la red, sin la caché HTTP de GitHub Pages.
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    swReg = reg;
    const ready = () => { updateReady = true; applyUpdate(); };
    if (reg.waiting && navigator.serviceWorker.controller) ready();
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      sw?.addEventListener('statechange', () => {
        if (sw.state === 'installed' && navigator.serviceWorker.controller) ready();
      });
    });
    checkForUpdate();
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    location.reload();
  });
  // En el iPhone la app instalada casi nunca se recarga: vuelve de segundo plano.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
  window.addEventListener('online', checkForUpdate);
  setInterval(checkForUpdate, 30 * 60_000);
  // Al salir de una tanda o de un examen se aplica la versión que estuviera esperando.
  window.addEventListener('hashchange', applyUpdate);
  try {
    if (sessionStorage.getItem('practica.updated')) {
      sessionStorage.removeItem('practica.updated');
      toast('App actualizada a la última versión.');
    }
  } catch { /* sin almacenamiento de sesión */ }
}

async function init() {
  installSprings();
  applyText();
  try {
    await loadData();
  } catch {
    $view.innerHTML = '<h1>No se han podido cargar las preguntas</h1><p class="sub">Abre la app una vez con conexión para que se guarden en el dispositivo y vuelve a intentarlo.</p><div class="stack"><button class="btn btn-primary" onclick="location.reload()">Reintentar</button></div>';
    return;
  }
  if (state.exam && state.exam.done && location.hash !== '#/examen') { state.exam = null; save(); }
  render(true);
  booted = true;
  if (newQuestionsNote) setTimeout(() => toast(esc(newQuestionsNote), 6500), 600);
  setInterval(tickExam, 1000);
  requestPersistence();
  registerSW();
  Cloud.onStatus((s) => {
    const el = document.getElementById('sync-text');
    if (el) el.textContent = syncText();
    // Si la nube trae progreso de otro sitio, se repintan los porcentajes (nunca a media tanda o examen).
    if (((s.state === 'ok' && s.changed) || s.state === 'out') && !['#/tanda', '#/examen'].includes(location.hash) && !document.querySelector('.login :focus')) render();
  });
  Cloud.startCloud();
}

init();
