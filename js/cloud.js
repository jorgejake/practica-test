// Perfil en la nube (Supabase, por su API REST, sin librerías).
// Al entrar, al volver a la app, al recuperar conexión y poco después de cada respuesta:
// baja lo guardado en la nube, lo junta con lo del dispositivo (gana lo más reciente de cada pregunta)
// y sube el resultado. Sin conexión todo sigue funcionando y se sincroniza al volver la red.
import { CLOUD } from './config.js';
import { state, save, absorb, onSave } from './store.js';

const AUTH = 'practica.auth';
const enabled = () => !!(CLOUD.url && CLOUD.key);

let session = null;
try { session = JSON.parse(localStorage.getItem(AUTH)); } catch { /* sin sesión */ }

export const status = { state: 'idle', at: Number(localStorage.getItem('practica.synced')) || 0, error: '' };
const listeners = new Set();
export const onStatus = (fn) => listeners.add(fn);
function setStatus(s, error = '') {
  status.state = s;
  status.error = error;
  if (s === 'ok') { status.at = Date.now(); try { localStorage.setItem('practica.synced', String(status.at)); } catch { /* */ } }
  for (const fn of listeners) fn(status);
}

export const isOn = () => enabled();
export const user = () => (session ? session.user?.email || '' : '');

function keep(s) {
  session = s;
  try { s ? localStorage.setItem(AUTH, JSON.stringify(s)) : localStorage.removeItem(AUTH); } catch { /* */ }
}

async function authCall(grant, body) {
  const path = grant === 'signup' ? 'signup' : `token?grant_type=${grant}`;
  const r = await fetch(`${CLOUD.url}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: CLOUD.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error_description || j.msg || j.message || `error ${r.status}`);
    e.status = r.status;
    e.code = j.error_code || j.error || '';
    throw e;
  }
  if (!j.access_token) { const e = new Error('confirmar correo'); e.code = 'needs_confirm'; throw e; }
  return { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, user: { id: j.user?.id, email: j.user?.email } };
}

/** Inicia sesión. Devuelve null o un mensaje de error para enseñar. */
export async function signIn(email, password) {
  if (!enabled()) return 'El perfil todavía no está configurado.';
  try {
    keep(await authCall('password', { email: email.trim(), password }));
  } catch (e) {
    if (e.status === 400 || e.status === 401) return 'Correo o contraseña incorrectos.';
    return navigator.onLine ? 'No se ha podido entrar. Prueba otra vez en un momento.' : 'Necesitas conexión para entrar la primera vez.';
  }
  await sync();
  return null;
}

/** Crea la cuenta (solo mientras el registro esté abierto) y entra. Devuelve null o un mensaje de error. */
export async function signUp(email, password) {
  if (!enabled()) return 'El perfil todavía no está configurado.';
  if (password.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  try {
    keep(await authCall('signup', { email: email.trim(), password }));
  } catch (e) {
    if (e.code === 'signup_disabled' || /signups? not allowed/i.test(e.message)) return 'El registro está cerrado: usa «Entrar» con tu cuenta.';
    if (e.code === 'user_already_exists' || /already registered/i.test(e.message)) return 'Ya hay una cuenta con ese correo: usa «Entrar».';
    if (e.code === 'weak_password') return 'Esa contraseña es demasiado débil. Prueba con una más larga.';
    if (e.code === 'needs_confirm') return 'Cuenta creada. Confirma el correo que te ha llegado y luego pulsa «Entrar».';
    if (e.code === 'email_address_invalid' || e.code === 'validation_failed') return 'Revisa el correo: no parece válido.';
    return navigator.onLine ? 'No se ha podido crear la cuenta. Prueba otra vez en un momento.' : 'Necesitas conexión para crear la cuenta.';
  }
  await sync();
  return null;
}

export function signOut() {
  keep(null);
  setStatus('idle');
}

async function token() {
  if (!session) return null;
  if (Date.now() < session.exp - 60_000) return session.access;
  try {
    keep({ ...(await authCall('refresh_token', { refresh_token: session.refresh })), user: session.user });
    return session.access;
  } catch (e) {
    // Si la nube rechaza la sesión (no un fallo de red), hay que volver a entrar.
    if (e.status === 400 || e.status === 401) { keep(null); setStatus('out'); }
    throw e;
  }
}

async function rest(method, body, extra = {}) {
  const t = await token();
  if (!t) throw new Error('sin sesión');
  const r = await fetch(`${CLOUD.url}/rest/v1/progress${method === 'GET' ? '?select=data' : ''}`, {
    method,
    headers: { apikey: CLOUD.key, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', ...(method === 'POST' ? { Prefer: 'resolution=merge-duplicates,return=minimal' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    ...extra,
  });
  if (!r.ok) throw new Error(`nube ${r.status}`);
  return method === 'GET' ? r.json() : null;
}

/** Lo que se sube: el progreso; el examen a medias y los ajustes también, para no perderlos. */
const payload = () => ({ user_id: session.user.id, data: state });

let running = null;
let again = false;
/** Baja, junta y sube. Si ya hay una en marcha, se repite al acabar. */
export function sync() {
  if (!enabled() || !session) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    clearTimeout(timer);
    timer = 0;
    if (!navigator.onLine) { setStatus('offline'); return; }
    setStatus('syncing');
    try {
      const rows = await rest('GET');
      const remote = rows?.[0]?.data;
      const before = JSON.stringify([state.prog, state.best, state.exam]);
      if (remote) {
        absorb(remote);
        if (!state.exam && remote.exam && !remote.exam.done) state.exam = remote.exam;
      }
      pausing = true;
      save();
      pausing = false;
      status.changed = before !== JSON.stringify([state.prog, state.best, state.exam]);
      await rest('POST', payload());
      setStatus('ok');
    } catch (e) {
      if (session) setStatus(navigator.onLine ? 'error' : 'offline', String(e.message || e));
    }
  })().finally(() => {
    running = null;
    if (again) { again = false; sync(); }
  });
  return running;
}

// Tras cada guardado, sincroniza a los pocos segundos (varias respuestas seguidas van juntas).
let pausing = false;
let timer = 0;
onSave.add(() => {
  if (pausing || !enabled() || !session) return;
  clearTimeout(timer);
  timer = setTimeout(sync, 2500);
});

/** Al cerrar o dejar la app: sube lo pendiente sin esperar respuesta. */
function flush() {
  if (!enabled() || !session || !timer || Date.now() > session.exp - 60_000) return;
  clearTimeout(timer);
  timer = 0;
  const body = JSON.stringify(payload());
  if (body.length > 60_000) return;
  fetch(`${CLOUD.url}/rest/v1/progress`, {
    method: 'POST',
    keepalive: true,
    headers: { apikey: CLOUD.key, Authorization: `Bearer ${session.access}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body,
  }).catch(() => {});
}

export function startCloud() {
  if (!enabled()) return;
  if (session) sync(); else setStatus('out');
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); else sync(); });
  window.addEventListener('pagehide', flush);
  window.addEventListener('online', () => sync());
  setInterval(() => { if (!document.hidden) sync(); }, 5 * 60_000);
}
