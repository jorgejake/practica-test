// Prepara el cuestionario a ciegas de un solo archivo de content/parts (sin respuesta, clave ni cita).
// Uso: node tools/blind-part.mjs procesal-b3b-r2
import { readFileSync, writeFileSync } from 'node:fs';
const name = process.argv[2];
const list = JSON.parse(readFileSync(`content/parts/claude-${name}.json`, 'utf8'));
writeFileSync(`work/blind-${name}.json`, JSON.stringify(list.map(({ id, apdo, stem, options }) => ({ id, apdo, stem, options })), null, 1));
console.log(name, list.length);
