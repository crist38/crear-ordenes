'use strict';

/**
 * Usuarios: cuentas de Firebase Authentication (correo + contraseña) del mismo proyecto
 * de Firebase que Termopanel. Se administran en la consola de Firebase (Authentication → Users).
 * La sesión es una cookie httpOnly firmada con HMAC-SHA256 (SESSION_SECRET).
 */

const crypto = require('node:crypto');

const COOKIE = 'prowin_usuario';
const DURACION = 60 * 60 * 12; // 12 horas
const MIN_SECRETO = 32;

const dominio = () => (process.env.LOGIN_DOMAIN || 'prowindows.local').trim();

/** "yanina" → "yanina@prowindows.local"; un correo completo se deja igual. */
function normalizarUsuario(valor) {
  const v = String(valor || '').trim().toLowerCase();
  return v.includes('@') ? v : `${v}@${dominio()}`;
}

function rolDe(email) {
  const admins = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
    .map(normalizarUsuario);
  return admins.includes(String(email).toLowerCase()) ? 'admin' : 'usuario';
}

function secreto() {
  const s = process.env.SESSION_SECRET || '';
  return s.length >= MIN_SECRETO ? s : null;
}

function firmar(datos) {
  const s = secreto();
  if (!s) return null;
  const payload = Buffer.from(
    JSON.stringify({ ...datos, exp: Math.floor(Date.now() / 1000) + DURACION })
  ).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', s).update(payload).digest('base64url')}`;
}

function verificar(token) {
  const s = secreto();
  if (!s || !token) return null;
  const [payload, firma, ...resto] = String(token).split('.');
  if (!payload || !firma || resto.length) return null;
  const esperada = Buffer.from(crypto.createHmac('sha256', s).update(payload).digest('base64url'));
  const recibida = Buffer.from(firma);
  if (esperada.length !== recibida.length || !crypto.timingSafeEqual(esperada, recibida)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (d.tipo !== 'usuario' || typeof d.email !== 'string' || !(d.exp > Date.now() / 1000)) return null;
    // El rol se recalcula con ADMIN_EMAILS: quitar un admin tiene efecto inmediato
    return { id: d.id, email: d.email, nombre: d.nombre || d.email.split('@')[0], rol: rolDe(d.email) };
  } catch {
    return null;
  }
}

function leerCookie(req, nombre) {
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) return decodeURIComponent(parte.slice(i + 1).trim());
  }
  return undefined;
}

/** Usuario con sesión abierta, o null. */
function usuarioDe(req) {
  return verificar(leerCookie(req, COOKIE));
}

function cookieSesion(token, segura) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DURACION}${segura ? '; Secure' : ''}`;
}

function cookieBorrar(segura) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${segura ? '; Secure' : ''}`;
}

const MENSAJES = {
  INVALID_LOGIN_CREDENTIALS: 'Usuario o contraseña incorrectos',
  INVALID_PASSWORD: 'Usuario o contraseña incorrectos',
  EMAIL_NOT_FOUND: 'Usuario o contraseña incorrectos',
  INVALID_EMAIL: 'Usuario o contraseña incorrectos',
  USER_DISABLED: 'Este usuario está deshabilitado',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo',
  OPERATION_NOT_ALLOWED: 'El inicio de sesión con correo y contraseña no está activado en Firebase',
};

/** Valida usuario y contraseña contra Firebase Authentication (API REST). */
async function autenticar(usuario, password, origen) {
  const apiKey = (process.env.FIREBASE_API_KEY || '').trim();
  if (!apiKey) return { ok: false, error: 'Falta FIREBASE_API_KEY en el servidor' };
  if (!String(usuario || '').trim() || !password) return { ok: false, error: 'Ingresa usuario y contraseña' };

  const email = normalizarUsuario(usuario);
  let res;
  try {
    res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(origen ? { Referer: origen } : {}) },
        body: JSON.stringify({ email, password: String(password), returnSecureToken: true }),
        signal: AbortSignal.timeout(15000),
      }
    );
  } catch {
    return { ok: false, error: 'No se pudo conectar con Firebase' };
  }
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) {
    const codigo = String(datos?.error?.message || '').split(' ')[0].split(':')[0];
    return { ok: false, error: MENSAJES[codigo] || `No se pudo iniciar sesión (${codigo || res.status})` };
  }
  const correo = String(datos.email || email).toLowerCase();
  return {
    ok: true,
    usuario: { id: String(datos.localId), email: correo, nombre: datos.displayName || correo.split('@')[0], rol: rolDe(correo) },
  };
}

/** Crea el token de sesión para un usuario autenticado. */
function crearToken(u) {
  return firmar({ tipo: 'usuario', id: u.id, email: u.email, nombre: u.nombre });
}

module.exports = { usuarioDe, autenticar, crearToken, cookieSesion, cookieBorrar, normalizarUsuario, rolDe, verificar };
