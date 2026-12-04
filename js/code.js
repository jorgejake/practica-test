// Progreso como texto para copiar y pegar entre la app del icono y el navegador.
const CODE = 'PRACTICA1:';
const PLAIN = 'PRACTICA0:';

function toB64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
const fromB64 = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

async function squeeze(bytes, how) {
  const stream = new Blob([bytes]).stream().pipeThrough(how === 'in' ? new CompressionStream('deflate-raw') : new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Convierte el JSON exportado en un texto corto. */
export async function encode(json) {
  const bytes = new TextEncoder().encode(json);
  if (typeof CompressionStream === 'undefined') return PLAIN + toB64(bytes);
  return CODE + toB64(await squeeze(bytes, 'in'));
}

/** Devuelve el JSON de un texto copiado (también acepta el JSON tal cual). Lanza si no es de la app. */
export async function decode(text) {
  const s = text.trim();
  if (s.startsWith('{')) return s;
  if (s.startsWith(PLAIN)) return new TextDecoder().decode(fromB64(s.slice(PLAIN.length)));
  if (s.startsWith(CODE)) return new TextDecoder().decode(await squeeze(fromB64(s.slice(CODE.length)), 'out'));
  throw new Error('formato');
}

export const looksLikeCode = (text) => /^(PRACTICA[01]:|\{)/.test(String(text).trim());
