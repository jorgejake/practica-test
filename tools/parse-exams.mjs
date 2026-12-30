// Extrae las preguntas reales de los cuadernos de exámenes (texto de `pdftotext -raw`).
// Uso: node tools/parse-exams.mjs   → escribe content/real-civil.json y content/real-procesal.json
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Deontología F26-B 2: el original rotula las opciones «a, c, d, d′». Se pasan a a-b-c-d y se quita la nota.
function fixDeon(t) {
  const out = t.replace(/\r\n/g, '\n')
    .replace(/Nota sobre el original\. En la pregunta 2 del original[^\n]*\n[^\n]*«d′»\.\n/, '')
    .replace(/(\nc\)\n(?:\.\n)*Moral son aquellas normas[\s\S]*?\n)d\)(\n(?:\.\n)*La moral no aspira[\s\S]*?\n)d′\)/, (m, a, b) => a.replace('\nc)', '\nb)') + 'c)' + b + 'd)')
    .replaceAll('2 d′', '2 d');
  if (out.includes('d′)')) throw new Error('fixDeon: no se pudo normalizar F26-B 2');
  return out;
}

// MASC: el módulo 1 numera 2.1-2.3 y 3-6 igual que otros módulos; en la app llevan delante «M1·».
// Los rangos («3.3 a 3.6») se quedan con el primero.
function mapMasc(apdo, mod) {
  const toks = apdo.split(/ [·/] /).map((t) => t.split(' a ')[0]);
  return toks.map((t) => (mod === 1 && /^(?:2\.\d|[3-6])$/.test(t) ? 'M1·' + t : t)).join(' · ');
}

const SUBJECTS = [
  { id: 'civil', file: 'raw/ex-civil-raw.txt', nOpts: 3, perExam: 20 },
  { id: 'procesal', file: 'raw/ex-proc-raw.txt', nOpts: 4, perExam: 22 },
  { id: 'mercantil', file: 'raw/ex-merc-raw.txt', nOpts: 3, perExam: 20 },
  { id: 'masc', file: 'raw/ex-masc-raw.txt', nOpts: 4, perExam: 20, mapApdo: mapMasc },
  { id: 'deon', file: 'raw/ex-deon-raw.txt', nOpts: 4, perExam: 20, fix: fixDeon },
  { id: 'hab', file: 'raw/ex-hab-raw.txt', nOpts: 4, perExam: 20 },
];

const HY = '‐'; // guion de corte de línea que usa el PDF

/** Une líneas deshaciendo los cortes de palabra con guion. */
function joinLines(lines) {
  let out = '';
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    if (out.endsWith(HY)) out = out.slice(0, -1) + l;
    else out += (out ? ' ' : '') + l;
  }
  return out.replaceAll(HY, '-').replace(/\s+/g, ' ').trim();
}

const spaced = (s) => s.replace(/\s+/g, '');

function splitPages(text) {
  return text.split('\f').map((p) => p.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
}

function stripFooter(lines) {
  const out = lines.slice();
  if (out.length >= 2 && /^\d+$/.test(out.at(-1)) && /Exámenes 2024–2026$/.test(out.at(-2))) out.splice(-2, 2);
  return out;
}

// Líneas de la hoja de respuestas en blanco que cierra cada examen.
const notSheet = (l) => !(/^Hoja de respuestas/.test(l) || /^(\d{1,2} a b c( d)? ?)+$/.test(l) || /^Aciertos\b/.test(l) || /^Reserva\b/.test(l) || /^anula alguna\.$/.test(l) || /^En blanco 0$/.test(l) || /^Nota\. Este examen reproduce/.test(l));

function parseSubject(cfg) {
  const raw = readFileSync(join(ROOT, cfg.file), 'utf8');
  const pages = splitPages(cfg.fix ? cfg.fix(raw) : raw).map(stripFooter);
  const exams = [];
  let cur = null; // examen en curso
  let mode = null; // 'q' | 'a' | 'r'
  let qLines = []; // líneas de pregunta acumuladas del examen en curso
  let aLines = [];
  let rLines = [];

  const flush = () => {
    if (!cur) return;
    cur.qLines = qLines; cur.aLines = aLines; cur.rLines = rLines;
    exams.push(cur);
    qLines = []; aLines = []; rLines = [];
  };

  for (const page of pages) {
    if (!page.length) continue;
    const head = spaced(page[0]);
    let m;
    if ((m = head.match(/^EXAMEN(\d)DE9·(.+)$/))) {
      flush();
      cur = { n: +m[1], code: m[2], date: page[1], model: page[2], rule: page[3] };
      mode = 'q';
      qLines.push(...page.slice(4).filter(notSheet));
      continue;
    }
    if ((m = head.match(/^RESPUESTAS·EXAMEN(\d)DE9·/))) {
      mode = 'a';
      aLines.push(...page);
      continue;
    }
    if (spaced(page[0]).startsWith('ANEXO') || page[0].startsWith('Cuadro resumen')) {
      flush(); cur = null; mode = null;
      continue;
    }
    if (!cur) continue;
    if (mode === 'q') {
      qLines.push(...page.filter(notSheet));
      if (page.some((l) => l.startsWith('Hoja de respuestas'))) mode = 'done';
    } else if (mode === 'a' || mode === 'r') {
      if (page[0].startsWith('Respuestas razonadas')) mode = 'r';
      (mode === 'r' ? rLines : aLines).push(...page);
    }
  }
  flush();

  const out = [];
  for (const ex of exams) out.push(parseExam(ex, cfg));
  return out;
}

function parseQuestions(lines, cfg) {
  const labels = ['a)', 'b)', 'c)', 'd)'].slice(0, cfg.nOpts);
  const qs = [];
  let buf = [];
  let q = null;
  let note = false; // «Nota sobre el original…»: aviso del cuaderno, no parte del enunciado
  for (const l of lines) {
    if (/^Nota sobre el original\./.test(l)) note = true;
    if (note) { if (/\.$/.test(l)) note = false; continue; }
    if (/^MÓDULO (?:\d|[IVX]+) · /.test(l) || /^PREGUNTAS DE RESERVA/.test(l) || /^BLOQUE \d/.test(l) || /^TEMA \d · /.test(l)) continue;
    if (/^\d{1,2}$/.test(l)) {
      q = { n: +l, stem: joinLines(buf), options: [] };
      qs.push(q); buf = [];
      continue;
    }
    if (labels.includes(l.toLowerCase())) {
      if (!q) throw new Error('opción sin pregunta: ' + l);
      const idx = labels.indexOf(l.toLowerCase());
      if (idx !== q.options.length) q.warn = `orden de opciones raro en ${q.n}`;
      q.options.push(joinLines(buf)); buf = [];
      continue;
    }
    buf.push(l);
  }
  if (buf.length) qs.leftover = joinLines(buf);
  return qs;
}

function parseAnswers(lines) {
  const start = lines.findIndex((l) => /^Nº RESP/.test(l));
  const grid = lines.slice(0, start).join(' ');
  const gridMap = {};
  for (const m of grid.matchAll(/(?:^|\s)(\d{1,2}) ([a-d])(?=\s|$)/g)) gridMap[+m[1]] = m[2];
  const rows = [];
  let row = null;
  // Apartados: «1.4», «I.2», «3», «3.3 a 3.6», «1.2 / 6.3» o «—». En la cola de la clave solo se aceptan
  // los que no se confunden con texto: un número suelto, solo tras punto o paréntesis y sin «art.» delante.
  const T = String.raw`(?:[IVX]+(?:\.\d{1,2})?|\d{1,2}(?:\.\d{1,2})?|—)`;
  const LIST = `${T}(?: (?:[·/]|a) ${T})*`;
  const T2 = String.raw`(?<![Aa]rts?\. )(?:[IVX]+\.\d{1,2}|\d{1,2}\.\d{1,2}|—|(?<=[.)] )\d{1,2})`;
  const apdoRe = new RegExp(`^(${LIST})((?: [MNR])*)$`);
  const tailRe = new RegExp(`^(.*\\S) (${T2}(?: (?:[·/]|a) ${T})*)((?: [MNR])*)$`);
  let afterFooter = false;
  let mod = null;
  for (const l of lines.slice(start + 1)) {
    if (/^MÓDULO (?:\d|[IVX]+) · /.test(l)) { mod = l.split(" ")[1]; mod = /^\d$/.test(mod) ? +mod : mod; continue; }
    if (/^PREGUNTAS DE RESERVA/.test(l) || /^TEMA \d · /.test(l)) continue;
    if (/Exámenes 2024–2026$/.test(l) || /^Respuestas del examen \d/.test(l)) { afterFooter = true; continue; }
    if (afterFooter && /^\d+$/.test(l)) { afterFooter = false; continue; }
    afterFooter = false;
    let m;
    if ((m = l.match(/^(\d{1,2}) ([a-d]) (.+)$/)) && (!row || +m[1] === row.n + 1)) {
      row = { n: +m[1], letter: m[2], clave: [], apdo: null, marks: '', mod };
      rows.push(row);
      let rest = m[3];
      const t = rest.match(tailRe);
      if (t) { rest = t[1]; row.apdo = t[2]; row.marks = t[3].replace(/\s/g, ''); }
      row.clave.push(rest);
      continue;
    }
    if (!row) continue;
    if ((m = l.match(apdoRe)) && row.apdo === null) { row.apdo = m[1]; row.marks = m[2].replace(/\s/g, ''); continue; }
    if (/^Respuesta razonada: ver/.test(l)) continue;
    if (/^\d+$/.test(l)) continue;
    if (row.apdo !== null) { row.extra = (row.extra || []).concat(l); continue; }
    row.clave.push(l);
  }
  for (const r of rows) r.clave = joinLines(r.clave);
  return { rows, gridMap };
}

function parseReasoned(lines) {
  const res = {};
  let cur = null;
  for (const l of lines) {
    const m = l.match(/^([FS]\d\d(?:-[AB])?) (\d{1,2}) Respuesta: ([a-d])$/);
    if (m) { cur = { n: +m[2], letter: m[3], lines: [] }; res[cur.n] = cur; continue; }
    if (!cur) continue;
    if (/Exámenes 2024–2026$/.test(l) || /^\d+$/.test(l) || /^Respuestas razonadas/.test(l)) continue;
    cur.lines.push(l);
  }
  for (const k of Object.keys(res)) res[k].text = joinLines(res[k].lines);
  return res;
}

function parseExam(ex, cfg) {
  const qs = parseQuestions(ex.qLines, cfg);
  const { rows, gridMap } = parseAnswers(ex.aLines);
  const reasoned = parseReasoned(ex.rLines);
  const problems = [];
  if (qs.leftover) problems.push('texto sobrante tras la última pregunta: ' + qs.leftover.slice(0, 80));
  if (qs.length !== cfg.perExam) problems.push(`preguntas: ${qs.length} (esperadas ${cfg.perExam})`);
  if (rows.length !== cfg.perExam) problems.push(`respuestas: ${rows.length} (esperadas ${cfg.perExam})`);
  const items = qs.map((q, i) => {
    if (q.n !== i + 1) problems.push(`numeración: posición ${i + 1} tiene nº ${q.n}`);
    if (q.options.length !== cfg.nOpts) problems.push(`pregunta ${q.n}: ${q.options.length} opciones`);
    if (q.warn) problems.push(q.warn);
    if (!q.stem) problems.push(`pregunta ${q.n}: enunciado vacío`);
    const r = rows.find((x) => x.n === q.n);
    if (!r) { problems.push(`pregunta ${q.n}: sin respuesta`); return null; }
    if (gridMap[q.n] !== r.letter) problems.push(`pregunta ${q.n}: rejilla ${gridMap[q.n]} ≠ tabla ${r.letter}`);
    if (r.apdo === null) problems.push(`pregunta ${q.n}: sin apartado`);
    if (r.extra) problems.push(`pregunta ${q.n}: texto extra en clave: ${r.extra.join(' | ').slice(0, 80)}`);
    let razonada = null;
    if (reasoned[q.n]) {
      let t = reasoned[q.n].text;
      const short = (s) => s.replace(/^(?:al|el|la)\s+/i, '').slice(0, 30);
      if (t.startsWith(q.stem)) t = t.slice(q.stem.length).trim();
      // Enunciado largo recortado con «…» al principio de la razonada.
      else if (short(t) === short(q.stem) && t.includes('… ')) t = t.slice(t.indexOf('… ') + 2).trim();
      else if (!/^(El manual|Se elige|La [a-d]\))/.test(t)) problems.push(`pregunta ${q.n}: la razonada no empieza por el enunciado`);
      razonada = t;
      if (reasoned[q.n].letter !== r.letter) problems.push(`pregunta ${q.n}: letra razonada distinta`);
    }
    return {
      n: q.n,
      stem: q.stem,
      options: q.options,
      correct: 'abcd'.indexOf(r.letter),
      clave: r.clave,
      apdo: r.apdo === '—' ? null : cfg.mapApdo ? cfg.mapApdo(r.apdo, r.mod) : r.apdo,
      marks: r.marks,
      razonada,
    };
  });
  return { n: ex.n, code: ex.code.replace(/\s/g, ''), date: ex.date, model: ex.model, rule: ex.rule, items, problems };
}

let bad = 0;
const only = process.argv.slice(2);
for (const cfg of SUBJECTS.filter((c) => !only.length || only.includes(c.id))) {
  const exams = parseSubject(cfg);
  console.log(`\n== ${cfg.id}: ${exams.length} exámenes`);
  for (const e of exams) {
    console.log(`  ${e.code.padEnd(6)} ${e.date} · ${e.model} · ${e.items.length} preguntas · ${e.rule}`);
    for (const p of e.problems) { bad++; console.log('     ! ' + p); }
  }
  writeFileSync(join(ROOT, `content/real-${cfg.id}.json`), JSON.stringify(exams, null, 1));
}
console.log(bad ? `\n${bad} avisos` : '\nSin avisos');
