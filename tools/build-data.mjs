// Junta las preguntas reales (content/real-*.json) y las de Claude (content/claude-*.json)
// en los ficheros que carga la app: data/civil.json y data/procesal.json.
// Uso: node tools/build-data.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SUBJECTS } from './topics.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

// Opciones que se refieren a otras por su posición: no se pueden barajar.
const FIXED = /anterior|ningun[ao]|ambas|\btodas\b|\b[a-d]\)? y (la )?[a-d]\)?(?=[\s.,)]|$)|son correctas|es correcta|respuestas? [a-d]\b|las dos\b/i;

const dedupeKey = (q) => (q.stem + '|' + [...q.options].sort().join('|')).toLowerCase().replace(/[^a-z0-9áéíóúüñ]/g, '');

const errors = [];
const built = {};
const fail = (m) => errors.push(m);

for (const subj of Object.values(SUBJECTS)) {
  const prefix = subj.prefix || subj.id[0];
  const apdoIndex = new Map();
  for (const t of subj.topics) for (const [id, title, page] of t.apdos) apdoIndex.set(id, { topic: t.id, title, page });

  const exams = existsSync(join(ROOT, `content/real-${subj.id}.json`)) ? read(`content/real-${subj.id}.json`) : [];
  const notas = existsSync(join(ROOT, `content/notas-${subj.id}.json`)) ? read(`content/notas-${subj.id}.json`) : {};
  const byKey = new Map();
  const questions = [];
  const outExams = [];

  for (const ex of exams) {
    const order = [];
    for (const it of ex.items) {
      const key = dedupeKey(it);
      let q = byKey.get(key);
      if (!q) {
        const apdoAll = it.apdo;
        const apdo = apdoAll ? apdoAll.split(/ [·/] /)[0] : null;
        if (apdo && !apdoIndex.has(apdo)) fail(`${subj.id} ${ex.code} ${it.n}: apartado desconocido ${apdo}`);
        q = {
          id: `${prefix}-${ex.code.replace('-', '')}-${String(it.n).padStart(2, '0')}`,
          k: 'r',
          a: apdo,
          t: apdo ? apdoIndex.get(apdo)?.topic : null,
          s: it.stem,
          o: it.options,
          c: it.correct,
          e: it.clave,
          src: [],
        };
        if (apdoAll && apdoAll !== apdo) q.a2 = apdoAll.split(/ [·/] /).slice(1);
        if (it.razonada) q.x = it.razonada;
        if (it.marks) q.m = it.marks;
        if (it.options.some((o) => FIXED.test(o))) q.fix = 1;
        byKey.set(key, q);
        questions.push(q);
        order.push(q.id);
      } else {
        // Misma pregunta en otra convocatoria: se guarda el orden de opciones de este examen si cambia.
        const nk = (o) => o.toLowerCase().replace(/[^a-z0-9áéíóúüñ]/g, '');
        const perm = it.options.map((o) => q.o.findIndex((x) => nk(x) === nk(o)));
        if (perm.some((p) => p < 0)) fail(`${subj.id} ${ex.code} ${it.n}: opciones no casan con ${q.id}`);
        if (perm[it.correct] !== q.c) fail(`${subj.id} ${ex.code} ${it.n}: respuesta distinta a ${q.id}`);
        order.push(perm.every((p, i) => p === i) ? q.id : [q.id, perm]);
      }
      q.src.push([ex.code, it.n]);
    }
    const [mes, anio] = ex.date.split(' ');
    outExams.push({
      id: ex.code,
      title: `${mes} ${anio}`,
      sub: ex.model,
      penalty: +((ex.rule.match(/Error −(0,\d+)/) || [, '0'])[1].replace(',', '.')),
      main: 20,
      q: order,
    });
  }

  // Preguntas prestadas de otra asignatura (la PEC toma de Procesal el bloque 2 y las reales de bloques que ya no entran en el final).
  if (subj.borrow) {
    const { from, topics, pageShift } = subj.borrow;
    const src = built[from];
    if (!src) fail(`${subj.id}: hay que construir antes ${from}`);
    const mapFile = `content/${subj.id}-reales.json`;
    const remap = existsSync(join(ROOT, mapFile)) ? new Map(read(mapFile).map((r) => [r.id, r])) : new Map();
    for (const q0 of src || []) {
      const m = remap.get(q0.id);
      if (!topics.includes(q0.t) && !m) continue;
      const q = { ...q0, id: prefix + q0.id.slice(q0.id.indexOf('-')) };
      if (m) {
        if (!apdoIndex.has(m.apdo)) fail(`${mapFile} ${m.id}: apartado desconocido ${m.apdo}`);
        q.a = m.apdo; q.t = apdoIndex.get(m.apdo)?.topic; q.p = m.pagina;
        delete q.a2;
        if (q.m) { q.m = q.m.replace('N', ''); if (!q.m) delete q.m; }
      } else if (q.p) q.p += pageShift;
      questions.push(q);
    }
  }

  // Preguntas de Claude
  const claudeFile = `content/claude-${subj.id}.json`;
  let nClaude = 0;
  if (existsSync(join(ROOT, claudeFile))) {
    const seen = new Set(questions.map((q) => q.id));
    for (const c of read(claudeFile)) {
      const where = `${claudeFile} ${c.id}`;
      if (!c.id || seen.has(c.id)) fail(`${where}: id repetido o vacío`);
      seen.add(c.id);
      if (!apdoIndex.has(c.apdo)) fail(`${where}: apartado desconocido ${c.apdo}`);
      if (!Array.isArray(c.options) || c.options.length !== subj.nOpts) fail(`${where}: debe tener ${subj.nOpts} opciones`);
      if (!(c.correct >= 0 && c.correct < subj.nOpts)) fail(`${where}: respuesta fuera de rango`);
      if (new Set(c.options).size !== c.options.length) fail(`${where}: opciones repetidas`);
      if (!c.stem || !c.clave || !c.cita || !c.pagina) fail(`${where}: falta enunciado, clave, cita o página`);
      const q = {
        id: c.id, k: 'c', a: c.apdo, t: apdoIndex.get(c.apdo)?.topic,
        s: c.stem, o: c.options, c: c.correct, e: c.clave, p: c.pagina, cita: c.cita,
      };
      // Las de Claude se escriben sin referencias a la posición de otras opciones: siempre se barajan.
      questions.push(q);
      nClaude++;
    }
  }

  // Explicación ampliada de los apuntes para las preguntas reales (la más completa de sus convocatorias).
  let conNota = 0;
  for (const q of questions) {
    if (q.k !== 'r') continue;
    const found = q.src.map(([code, n]) => notas[`${code} ${n}`]).filter(Boolean).sort((x, y) => y.length - x.length)[0];
    if (found) { q.n = found; conNota++; }
  }
  console.log(`${subj.id}: ${conNota} preguntas reales con nota de los apuntes`);

  for (const q of questions) {
    if (q.o.length !== subj.nOpts) fail(`${q.id}: ${q.o.length} opciones`);
    if (!(q.c >= 0 && q.c < q.o.length)) fail(`${q.id}: respuesta fuera de rango`);
  }

  built[subj.id] = questions;
  const out = {
    sim: subj.sim,
    id: subj.id, name: subj.name, short: subj.short, unit: subj.unit, nOpts: subj.nOpts,
    topics: subj.topics.map((t) => ({ id: t.id, title: t.title, apdos: t.apdos.map(([id, title, page]) => ({ id, title, page })) })),
    questions,
    exams: outExams,
  };
  writeFileSync(join(ROOT, `data/${subj.id}.json`), JSON.stringify(out));
  const real = questions.filter((q) => q.k === 'r');
  console.log(`${subj.id}: ${real.length} reales distintas (${real.filter((q) => !q.t).length} fuera de programa), ${nClaude} de Claude, ${questions.filter((q) => q.fix).length} con orden fijo, ${outExams.length} exámenes`);
}

if (errors.length) {
  console.error('\nERRORES:\n' + errors.join('\n'));
  process.exit(1);
}

// Sella la versión del modo sin conexión: cambia cuando cambia cualquier archivo de la app.
const swPath = join(ROOT, 'sw.js');
const sw = readFileSync(swPath, 'utf8');
const assets = [...sw.matchAll(/^  '([^']+)',$/gm)].map((m) => m[1]).filter((a) => a !== './');
const hash = createHash('sha1');
for (const a of assets) hash.update(readFileSync(join(ROOT, a)));
const version = hash.digest('hex').slice(0, 10);
writeFileSync(swPath, sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`));
console.log(`versión ${version} (${assets.length} archivos)`);
