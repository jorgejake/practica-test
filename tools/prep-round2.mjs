// Ronda 2 de preguntas de Claude: para cada bloque de trabajo, lista las que ya escribió Claude
// (para no repetirlas). Uso: node tools/prep-round2.mjs
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
for (const f of readdirSync('content/parts').filter((x) => /^claude-.*\.json$/.test(x) && !x.includes('-r2'))) {
  const [, subj, chunk] = f.match(/^claude-(civil|procesal|pec)-(.+)\.json$/);
  const list = JSON.parse(readFileSync(`content/parts/${f}`, 'utf8'));
  const lines = list.map((q) => `[${q.apdo}] ${q.stem}\n   → ${q.options[q.correct]}`);
  writeFileSync(`work/${subj}-${chunk}-claude.txt`, lines.join('\n\n'));
  console.log(subj, chunk, list.length);
}
