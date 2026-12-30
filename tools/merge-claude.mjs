// Junta las preguntas nuevas escritas por bloques (content/parts/) en content/claude-<asignatura>.json,
// comprueba que cada cita es literal de los apuntes y prepara los cuestionarios a ciegas para la revisión.
// Uso: node tools/merge-claude.mjs
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';

const HY = '‐';
const clean = (t) => t.replace(new RegExp(HY + String.raw`\s*\n\s*`, 'g'), '').replace(new RegExp(HY + ' ', 'g'), '').replaceAll(HY, '-');
const norm = (t) => t.toLowerCase().replace(/[«»"“”'’‘]/g, '').replace(/[‐-―-]/g, '-').replace(/\s+/g, ' ').trim();
const FILES = { civil: 'raw/ap-civil.txt', procesal: 'raw/ap-proc.txt', pec: 'raw/ap-pec.txt', mercantil: 'raw/ap-merc.txt', masc: 'raw/ap-masc.txt', deon: 'raw/ap-deon.txt' };
const DROP = existsSync('content/descartadas.json') ? new Set(JSON.parse(readFileSync('content/descartadas.json', 'utf8'))) : new Set();

let problems = 0;
for (const subj of Object.keys(FILES).filter((s) => process.argv.length < 3 || process.argv.includes(s))) {
  const pages = readFileSync(FILES[subj], 'utf8').split('\f').map((p) => norm(clean(p)));
  const parts = readdirSync('content/parts').filter((f) => f.startsWith(`claude-${subj}-`) && f.endsWith('.json')).sort();
  const all = [];
  for (const file of parts) {
    const part = file.replace(`claude-${subj}-`, '').replace('.json', '');
    const list = JSON.parse(readFileSync(`content/parts/${file}`, 'utf8'));
    const blind = [];
    for (const q of list) {
      if (DROP.has(q.id)) continue;
      const cita = norm(q.cita || '');
      let page = q.pagina;
      if (!cita || !pages[page - 1]?.includes(cita)) {
        const found = [page - 1, page + 1, ...pages.keys()].map((n) => (typeof n === 'number' ? n : 0)).find((n) => n >= 1 && pages[n - 1]?.includes(cita));
        const anywhere = cita ? pages.findIndex((p) => p.includes(cita)) + 1 : 0;
        if (found || anywhere) { page = found || anywhere; console.log(`  ${q.id}: página corregida ${q.pagina} → ${page}`); }
        else { problems++; console.log(`! ${q.id}: la cita no aparece en los apuntes: «${(q.cita || '').slice(0, 90)}»`); }
      }
      all.push({ ...q, pagina: page });
      blind.push({ id: q.id, apdo: q.apdo, stem: q.stem, options: q.options });
    }
    writeFileSync(`work/blind-${subj}-${part}.json`, JSON.stringify(blind, null, 1));
    console.log(`${file}: ${list.length} preguntas`);
  }
  const ids = new Set();
  for (const q of all) { if (ids.has(q.id)) { problems++; console.log(`! id repetido ${q.id}`); } ids.add(q.id); }
  const pos = all.reduce((acc, q) => { acc[q.correct] = (acc[q.correct] || 0) + 1; return acc; }, {});
  console.log(`${subj}: ${all.length} preguntas de Claude; posición de la correcta ${JSON.stringify(pos)}`);
  writeFileSync(`content/claude-${subj}.json`, JSON.stringify(all, null, 1));
}
console.log(problems ? `\n${problems} problemas` : '\nSin problemas');
