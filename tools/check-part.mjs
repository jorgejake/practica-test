// Compara las respuestas a ciegas de un archivo de content/parts con su clave.
// Uso: node tools/check-part.mjs procesal-b3b-r2
import { readFileSync } from 'node:fs';
const name = process.argv[2];
const key = new Map(JSON.parse(readFileSync(`content/parts/claude-${name}.json`, 'utf8')).map((q) => [q.id, q]));
let bad = 0, n = 0;
for (const a of JSON.parse(readFileSync(`work/answers-${name}.json`, 'utf8'))) {
  const q = key.get(a.id); n++;
  if (a.answer !== q.correct || a.issue) {
    bad++;
    console.log(`\n${a.answer !== q.correct ? 'DISCREPA' : 'AVISO'} ${q.id} (pág. ${q.pagina}) clave ${'abcd'[q.correct]} · revisor ${a.answer == null ? '—' : 'abcd'[a.answer]}\n  ${q.stem}`);
    q.options.forEach((o, i) => console.log(`   ${'abcd'[i]}) ${o}`));
    console.log(`  Clave: ${q.clave}\n  Cita: ${q.cita}${a.issue ? `\n  Revisor: ${a.issue}` : ''}`);
  }
}
console.log(`\n${name}: ${n} revisadas · ${bad} con problema`);
