// Comprueba la extracción contra una segunda lectura independiente del PDF (modo por defecto de pdftotext):
// cada enunciado y cada opción extraídos deben aparecer literalmente en ese otro texto.
import { readFileSync } from 'node:fs';
const norm = (s) => s.replace(/‐\s+/g, '').replaceAll('‐', '-').replace(/\s+/g, '').toLowerCase();
let miss = 0, total = 0;
for (const [id, file] of [['civil', 'raw/ex-civil.txt'], ['procesal', 'raw/ex-proc.txt']]) {
  const hay = norm(readFileSync(file, 'utf8').replace(/\f/g, ' '));
  const exams = JSON.parse(readFileSync(`content/real-${id}.json`, 'utf8'));
  for (const e of exams) for (const q of e.items) {
    for (const [k, t] of [['enunciado', q.stem], ...q.options.map((o, i) => ['opción ' + 'abcd'[i], o]), ['clave', q.clave]]) {
      total++;
      if (!hay.includes(norm(t))) { miss++; console.log(`${id} ${e.code} ${q.n} ${k}: ${t.slice(0, 110)}`); }
    }
  }
}
console.log(`${total} fragmentos comprobados, ${miss} sin coincidencia`);
