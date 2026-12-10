// Notas «Ha caído en examen» de los apuntes de Mercantil, que van en prosa
// («Febrero 2024 B, pregunta 16. …» o «Tema (septiembre 2025, pregunta 4; …). …»).
// Uso: node tools/extract-notes-merc.mjs  → content/notas-mercantil.json
import { readFileSync, writeFileSync } from 'node:fs';

const HY = '‐';
const pages = readFileSync('raw/ap-merc.txt', 'utf8').split('\f').slice(0, 170);
const lines = [];
for (const p of pages.slice(6)) {
  for (let l of p.split('\n')) {
    if (/Práctica Mercantil · Máster Abogacía y Procura\s*$/.test(l) || /^\d{1,3}\s*$/.test(l)) continue;
    l = l.replace(/^\d{1,3}(?=HA CAÍDO)/, '').trimEnd();
    if (l) lines.push(l);
  }
}
const REF = /(febrero|septiembre) (20\d\d)(?: \(?([AB])\)?)?,? preguntas? (\d+)(?: y (\d+))?/gi;
const codes = (text) => [...text.matchAll(REF)].flatMap((m) => {
  const code = `${m[1][0].toUpperCase()}${m[2].slice(2)}${m[3] ? '-' + m[3] : ''}`;
  return [m[4], m[5]].filter(Boolean).map((n) => `${code} ${+n}`);
});
const heading = (l) => /^[a-z]\) [A-ZÁÉÍÓÚ]/.test(l) || /^\d\.\d{1,2} [A-ZÁÉÍÓÚ]/.test(l) || /^HA CAÍDO EN EXAMEN/.test(l);
const join = (ls) => ls.reduce((s, l) => (s.endsWith(HY) ? s.slice(0, -1) + l : s ? s + ' ' + l : l), '').replaceAll(HY, '-').replace(/\s+/g, ' ').trim();

const notes = {};
const bullets = (l) => /^[•◦\d.\s]+$/.test(l);
const strip = (t) => t
  .replace(/^(?:(?:febrero|septiembre) 20\d\d(?: \(?[AB]\)?)?,? preguntas? \d+(?: y \d+)?[;,]? ?(?:y )?)+[.:] ?/i, '')
  .replace(/ ?\((?:[^()]*?(?:febrero|septiembre) 20\d\d[^()]*?)\)/i, '').trim();
const put = (keys, text) => { text = text.trim(); if (text.length < 30) return; for (const k of keys) if (!notes[k] || notes[k].length < text.length) notes[k] = text; };
let boxes = 0, paras = 0;
for (let i = 0; i < lines.length; i++) {
  if (!/^HA CAÍDO EN EXAMEN/.test(lines[i])) continue;
  boxes++;
  let j = i + 1;
  const readPara = () => {
    const para = [];
    while (j < lines.length && !heading(lines[j]) && !bullets(lines[j])) {
      para.push(lines[j]);
      const end = /[.»]$/.test(lines[j]);
      j++;
      if (/:$/.test(lines[j - 1]) && /^(Febrero|Septiembre) 20\d\d(?: [AB])?\. /.test(lines[j] || '')) break;
      if (end && (j >= lines.length || /^[A-ZÁÉÍÓÚ¿«"“]/.test(lines[j]))) break;
    }
    return para;
  };
  for (;;) {
    const para = readPara();
    if (!para.length) break;
    const keys = codes(para.slice(0, 2).join(' '));
    if (!keys.length) break;
    let text = join(para);
    // «Título (convocatorias).» en una línea: la explicación viene en el párrafo siguiente.
    if (strip(text).length < 60 && !/:$/.test(text)) { const more = readPara(); if (more.length && !codes(more.slice(0, 2).join(' ')).length) text += ' ' + join(more); }
    // «Pregunta que se repite (convocatorias):» y luego «Septiembre 2024. …», «Febrero 2026 A. …».
    if (/:$/.test(text) && !/pregunta \d+[.:] /i.test(text.slice(0, 200))) {
      while (j < lines.length && !heading(lines[j]) && !bullets(lines[j]) && /^(Febrero|Septiembre) 20\d\d(?: [AB])?\. /.test(lines[j])) {
        const sub = readPara(); const m = sub[0].match(/^(Febrero|Septiembre) 20(\d\d)(?: ([AB]))?\. /);
        const code = m[1][0] + m[2] + (m[3] ? '-' + m[3] : '');
        put(keys.filter((k) => k.split(' ')[0] === code), join(sub).slice(m[0].length));
        paras++;
      }
      continue;
    }
    // Listas con guiones: cada guion con convocatoria es su propia nota; los demás amplían la anterior.
    let cur = null;
    for (const seg of text.split(/ - /)) {
      const k = codes(seg.slice(0, 120));
      if (k.length) { if (cur) put(cur.keys, cur.text); cur = { keys: k, text: strip(seg) }; paras++; }
      else if (cur) cur.text += ' - ' + seg;
    }
    if (cur) put(cur.keys, cur.text);
    if (j >= lines.length || heading(lines[j])) break;
  }
}
writeFileSync('content/notas-mercantil.json', JSON.stringify(notes, null, 1));
console.log(`${boxes} recuadros, ${paras} notas, ${Object.keys(notes).length} preguntas cubiertas`);
