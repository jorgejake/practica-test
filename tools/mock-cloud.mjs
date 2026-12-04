// Imita lo justo de Supabase (entrar, renovar sesión y la tabla progress) para probar el perfil en local.
// Uso: node tools/mock-cloud.mjs [puerto]   · Usuario de prueba: prueba@practica.test / prueba-local-123
import { createServer } from 'node:http';

const port = Number(process.argv[2]) || 54321;
const USER = { id: '00000000-0000-0000-0000-000000000001', email: 'prueba@practica.test', password: 'prueba-local-123' };
const rows = new Map(); // user_id → data
const tokens = new Map(); // token → user id
let n = 0;
const issue = () => {
  const access = `acc-${++n}`;
  const refresh = `ref-${n}`;
  tokens.set(access, USER.id);
  tokens.set(refresh, USER.id);
  return { access_token: access, refresh_token: refresh, expires_in: 3600, user: { id: USER.id, email: USER.email } };
};

createServer(async (req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
  const send = (code, body) => { res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  if (req.method === 'OPTIONS') return send(204);
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : {};
  const url = new URL(req.url, 'http://x');
  console.log(req.method, url.pathname + url.search, raw.length ? `${raw.length} B` : '');
  if (!req.headers.apikey) return send(401, { message: 'sin apikey' });

  if (url.pathname === '/auth/v1/token') {
    const g = url.searchParams.get('grant_type');
    if (g === 'password') {
      if (body.email !== USER.email || body.password !== USER.password) return send(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      return send(200, issue());
    }
    if (g === 'refresh_token' && tokens.has(body.refresh_token)) return send(200, issue());
    return send(400, { error_code: 'bad_refresh' });
  }
  if (url.pathname === '/rest/v1/progress') {
    const uid = tokens.get((req.headers.authorization || '').replace('Bearer ', ''));
    if (!uid) return send(401, { message: 'JWT inválido' });
    if (req.method === 'GET') return send(200, rows.has(uid) ? [{ data: rows.get(uid) }] : []);
    if (req.method === 'POST') {
      if (body.user_id !== uid) return send(403, { message: 'RLS' });
      rows.set(uid, body.data);
      return send(201);
    }
  }
  send(404, { message: 'no existe' });
}).listen(port, () => console.log(`nube de prueba en http://localhost:${port}`));
