// Notas de los recuadros «HA CAÍDO EN EXAMEN» de los apuntes de MASC y Deontología.
// Cada entrada del recuadro es un párrafo que empieza por las convocatorias («F24-B 2 S24 3 …») y sigue con la explicación.
// Lee el texto de `pdftotext -layout` (los párrafos van separados por líneas en blanco).
// Uso: node tools/extract-notes-boxes.mjs masc deon   → content/notas-<id>.json
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = { masc: 'raw/masc/ap-layout.txt', deon: 'raw/deon/ap-layout.txt' };
const CODE = String.raw`[FS]\d\d(?:-[AB])? \d{1,2}`;
const START = new RegExp(String.raw`^((?:${CODE}[ ,·y]*)+)(\S.*)$`);
const HEAD = /HA CAÍDO EN EXAMEN\s*$/;

const isFooter = (l) => /Máster Abogacía y Procura\s*$/.test(l) || /^\s*\d{1,3}\s*$/.test(l) || l.includes('\f');
const join_ = (ls) => ls.map((l) => l.trim()).join('\n').replace(/‐\n/g, '').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();

for (const id of process.argv.slice(2)) {
  const lines = readFileSync(join(ROOT, FILES[id]), 'utf8').replace(/\r/g, '').split('\n');
  // Párrafos: bloques de líneas no vacías. Los pies de página no cortan un párrafo.
  const paras = [];
  let cur = [];
  for (const l of lines) {
    if (isFooter(l)) continue;
    if (!l.trim()) { if (cur.length) paras.push(cur); cur = []; continue; }
    cur.push(l);
  }
  if (cur.length) paras.push(cur);

  const notes = {};
  let inBox = false;
  let last = null;
  for (const p of paras) {
    const first = p[0].trim();
    if (HEAD.test(first) && p.length === 1) { inBox = true; last = null; continue; }
    if (!inBox) continue;
    if (START.test(first)) {
      // Varias entradas pueden ir seguidas sin línea en blanco, o empezar a media línea tras un punto.
      const marked = p.map((l) => (START.test(l.trim()) ? '\u0001' : '') + l);
      const text = join_(marked).replace(new RegExp(String.raw`(?<=[.)»] )(?=(?:${CODE} )+[A-ZÁÉÍÓÚ¿«])`, 'g'), '\u0001');
      for (const part of text.split('\u0001').map((x) => x.trim()).filter(Boolean)) {
        const m = part.match(START);
        if (!m) { if (last) { for (const c of last.codes) notes[c] += ' ' + part; } continue; }
        const codes = [...m[1].matchAll(new RegExp(CODE, 'g'))].map((x) => x[0]);
        last = { codes, text: m[2].trim() };
        for (const c of codes) notes[c] = notes[c] ? notes[c] + ' ' + last.text : last.text;
      }
      continue;
    }
    // Continuación de una entrada partida por un salto de página: empieza en minúscula.
    if (last && /^[a-záéíóúñ(«]/.test(first) && !/[.»)]$/.test(last.text)) {
      const more = join_(p);
      for (const c of last.codes) notes[c] += ' ' + more;
      last.text += ' ' + more;
      continue;
    }
    // Un párrafo de introducción justo tras la cabecera no cierra el recuadro.
    if (!last) continue;
    inBox = false;
    last = null;
  }

  // Cobertura frente a las preguntas reales.
  const exams = JSON.parse(readFileSync(join(ROOT, `content/real-${id}.json`), 'utf8'));
  const all = exams.flatMap((e) => e.items.map((i) => `${e.code} ${i.n}`));
  const missing = all.filter((k) => !notes[k]);
  const extra = Object.keys(notes).filter((k) => !all.includes(k));
  writeFileSync(join(ROOT, `content/notas-${id}.json`), JSON.stringify(notes, null, 1) + '\n');
  console.log(`${id}: ${Object.keys(notes).length} notas; sin nota ${missing.length}/${all.length}; códigos desconocidos: ${extra.join(', ') || 'ninguno'}`);
  if (missing.length) console.log('  sin nota:', missing.join(' · '));
}
