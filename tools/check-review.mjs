// Compara las respuestas del revisor a ciegas (work/answers-*.json) con la clave de cada pregunta de Claude.
// Uso: node tools/check-review.mjs
import { readFileSync, readdirSync } from 'node:fs';

const key = new Map();
for (const subj of ['civil', 'procesal']) for (const q of JSON.parse(readFileSync(`content/claude-${subj}.json`, 'utf8'))) key.set(q.id, q);
let n = 0, bad = 0, flagged = 0;
for (const f of readdirSync('work').filter((x) => x.startsWith('answers-') && x.endsWith('.json')).sort()) {
  for (const a of JSON.parse(readFileSync(`work/${f}`, 'utf8'))) {
    const q = key.get(a.id);
    if (!q) continue;
    n++;
    const miss = a.answer !== q.correct;
    if (miss) bad++;
    if (a.issue) flagged++;
    if (miss || a.issue) {
      console.log(`\n${miss ? 'DISCREPA' : 'AVISO'} ${a.id} (pág. ${q.pagina}) · clave ${'abcd'[q.correct]} · revisor ${a.answer === null ? '—' : 'abcd'[a.answer]}`);
      console.log(`  ${q.stem}`);
      q.options.forEach((o, i) => console.log(`   ${'abcd'[i]}) ${o}`));
      console.log(`  Clave: ${q.clave}`);
      if (a.issue) console.log(`  Revisor: ${a.issue}`);
    }
  }
}
console.log(`\n${n} revisadas · ${bad} discrepancias · ${flagged} con aviso`);
