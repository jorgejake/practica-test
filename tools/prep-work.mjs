// Prepara los materiales para escribir y revisar las preguntas nuevas:
// apuntes troceados por páginas y lista de preguntas reales ya existentes por bloque de trabajo.
import { readFileSync, writeFileSync } from 'node:fs';
import { SUBJECTS } from './topics.mjs';

const HY = '‐';
const clean = (t) => t.replace(new RegExp(HY + String.raw`\s*\n\s*`, 'g'), '').replace(new RegExp(HY + ' ', 'g'), '').replaceAll(HY, '-');

const CHUNKS = {
  civil: [['m1-2', ['1', '2']], ['m3-4', ['3', '4']], ['m5-6', ['5', '6']], ['m7-8', ['7', '8']]],
  procesal: [['b1', ['1']], ['b3a', ['3'], ['3.1', '3.2', '3.3', '3.4', '3.5', '3.6', '3.7']], ['b3b', ['3'], ['3.8', '3.9', '3.10', '3.11', '3.12', '3.13']], ['b2-5', ['2', '5']]],
  mercantil: [['t1a', ['1'], ['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.8']], ['t1b', ['1'], ['1.9', '1.10', '1.11', '1.12', '1.13', '1.14']], ['t2', ['2']], ['t3a', ['3'], ['3.1', '3.2', '3.3', '3.4', '3.5']], ['t3b', ['3'], ['3.6', '3.7', '3.8', '3.9']], ['t4a', ['4'], ['4.1', '4.2', '4.3']], ['t4b', ['4'], ['4.4', '4.5', '4.6', '4.7']], ['t5', ['5']], ['t6', ['6']]],
  masc: [['m1', ['1']], ['m2', ['2']], ['m3', ['3']], ['m4', ['4']]],
  deon: [['b1a', ['1', '2', '3']], ['b1b', ['4', '5', '6', 'I']], ['b2a', ['7', '8']], ['b2b', ['9', '10']], ['b2c', ['11', '12']], ['b3a', ['13', '14', '15']], ['b3b', ['16', '17']]],
};
const FILES = { civil: 'raw/ap-civil.txt', procesal: 'raw/ap-proc.txt', mercantil: 'raw/ap-merc.txt', masc: 'raw/ap-masc.txt', deon: 'raw/ap-deon.txt' };
const TARGET = { civil: 100, procesal: 100, mercantil: 200, masc: 150, deon: 200 };
const MIN = { deon: 1 }; // Deontología tiene 93 apartados: con 2 por apartado no quedaría margen para lo que más cae.

const summary = [];
const only = process.argv.slice(2);
for (const subj of Object.values(SUBJECTS).filter((x) => CHUNKS[x.id] && (!only.length || only.includes(x.id)))) {
  const pages = readFileSync(FILES[subj.id], 'utf8').split('\f').map(clean);
  const data = JSON.parse(readFileSync(`data/${subj.id}.json`, 'utf8'));
  const allApdos = subj.topics.flatMap((t) => t.apdos.map(([id, title, page]) => ({ id, title, page, topic: t.id })));
  const freq = Object.fromEntries(allApdos.map((a) => [a.id, 0]));
  for (const q of data.questions) if (q.k === 'r' && q.a) freq[q.a] += q.src.length;
  // Reparto: mínimo 2 por apartado (o MIN) y el resto en proporción a lo que cae.
  const totalFreq = Object.values(freq).reduce((a, b) => a + b, 0);
  const min = MIN[subj.id] ?? 2;
  const spare = TARGET[subj.id] - allApdos.length * min;
  const quota = Object.fromEntries(allApdos.map((a) => [a.id, min + Math.round((freq[a.id] / totalFreq) * spare)]));

  for (const [name, topics, only] of CHUNKS[subj.id]) {
    const apdos = allApdos.filter((a) => topics.includes(a.topic) && (!only || only.includes(a.id)));
    // Páginas de cada apartado: desde la suya hasta donde empieza el siguiente (incluida, por si la comparten).
    const annex = pages.findIndex((p, i) => i > 4 && (/^Anexo · Las preguntas de examen/m.test(p.slice(0, 200)) || /^ANEXO\nLas \d+ preguntas de examen/.test(p.slice(0, 200)) || /^A N E X O\nLas preguntas de examen/.test(p.slice(0, 200))));
    const wanted = new Set();
    for (const ap of apdos) {
      const after = allApdos[allApdos.indexOf(ap) + 1];
      const end = after ? after.page : annex > 0 ? annex : pages.length;
      for (let n = ap.page; n <= end; n++) wanted.add(n);
    }
    const nums = [...wanted].sort((x, y) => x - y);
    const first = nums[0];
    const last = nums.at(-1);
    const body = nums.map((n) => `

=== PÁGINA ${n} ===
${pages[n - 1].trim()}`);
    writeFileSync(`work/${subj.id}-${name}-apuntes.txt`, body.join(''));

    const ids = new Set(apdos.map((a) => a.id));
    const existing = data.questions.filter((q) => q.k === 'r' && ids.has(q.a));
    const lines = existing.map((q) => `[${q.a}] ${q.s}\n${q.o.map((o, i) => `   ${'abcd'[i]}) ${o}${i === q.c ? '   ← CORRECTA' : ''}`).join('\n')}`);
    writeFileSync(`work/${subj.id}-${name}-reales.txt`, lines.join('\n\n'));

    const plan = apdos.map((a) => `- ${a.id} ${a.title} (desde pág. ${a.page}; ha caído ${freq[a.id]} veces): ${quota[a.id]} preguntas`);
    const total = apdos.reduce((s, a) => s + quota[a.id], 0);
    writeFileSync(`work/${subj.id}-${name}-plan.txt`, plan.join('\n') + `\n\nTotal: ${total} preguntas`);
    summary.push(`${subj.id}-${name}: págs ${first}-${last}, ${existing.length} reales, ${total} nuevas`);
  }
}
console.log(summary.join('\n'));
