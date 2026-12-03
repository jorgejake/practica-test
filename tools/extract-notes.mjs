// Saca de los apuntes las notas «Ha caído en examen» (convocatoria + número → explicación)
// para mostrarlas como explicación ampliada de cada pregunta real.
// Uso: node tools/extract-notes.mjs  → content/notas-civil.json y content/notas-procesal.json
import { readFileSync, writeFileSync } from 'node:fs';

const HY = '‐';
const clean = (t) => t.replaceAll(HY + ' ', '').replaceAll(HY, '-').replace(/\s+/g, ' ').trim();
const CODE = String.raw`[FS]\d\d(?:-[AB])? ?\d{1,2}`;
const STARTS = new RegExp(String.raw`^(?:${CODE})(?: · ${CODE})* `);
// Un grupo de etiquetas al principio de la línea o justo después de acabar una frase.
const GROUP = new RegExp(String.raw`(?:^|(?<=[.»)?!] ))((?:${CODE})(?:(?: · | )(?:${CODE}))*)(?: |$)`, 'g');
const ONE = /([FS]\d\d(?:-[AB])?) ?(\d{1,2})/g;

for (const [id, file] of [['civil', 'raw/ap-civil.txt'], ['procesal', 'raw/ap-proc.txt']]) {
  const lines = readFileSync(file, 'utf8').replace(/\f/g, '\n').split(/\r?\n/);
  const notes = {};
  let n = 0, dropped = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!STARTS.test(lines[i])) continue;
    let line = clean(lines[i]);
    if (/^Distractores/.test(lines[i + 1] || '')) line += ' ' + clean(lines[i + 1]);
    const groups = [...line.matchAll(GROUP)];
    groups.forEach((g, k) => {
      const end = k + 1 < groups.length ? groups[k + 1].index : line.length;
      const text = line.slice(g.index + g[0].length, end).trim();
      // Sin texto es una remisión; sin punto final es una nota cortada por un salto de página o una fila del anexo.
      if (!text) return;
      if (!/[.!?»)]$/.test(text) || text.length < 40) { dropped++; return; }
      for (const c of g[1].matchAll(ONE)) {
        const key = `${c[1]} ${+c[2]}`;
        if (!notes[key] || notes[key].length < text.length) notes[key] = text;
      }
      n++;
    });
  }
  writeFileSync(`content/notas-${id}.json`, JSON.stringify(notes, null, 1));
  console.log(`${id}: ${n} notas, ${Object.keys(notes).length} preguntas cubiertas, ${dropped} descartadas`);
}
