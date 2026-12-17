'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compararOrdenes } = require('./lib/comparar');
const { Almacen } = require('./lib/almacen');
const { AlmacenFirestore } = require('./lib/almacenFirestore');
const { construirTradicional, siguienteNumero } = require('./lib/tradicional');
const { filtrar, textoComparacion, textoTradicional, filtrosDesdeUrl } = require('./lib/filtros');
const { leerFilasPdf } = require('./lib/leerPdf');
const { interpretarOc } = require('./lib/interpretarOc');
const sesion = require('./lib/sesion');

// Variables de entorno desde .env (si existe)
const ARCHIVO_ENV = path.join(__dirname, '.env');
if (fs.existsSync(ARCHIVO_ENV)) process.loadEnvFile(ARCHIVO_ENV);

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const EN_VERCEL = Boolean(process.env.VERCEL);
// En Vercel el disco del proyecto es de solo lectura: lo único escribible es /tmp (y se borra)
const DATA_DIR =
  process.env.DATA_DIR || (EN_VERCEL ? path.join(os.tmpdir(), 'ordenes-compra') : path.join(__dirname, 'data'));
const LIMITE_BODY = 5 * 1024 * 1024; // 5 MB
const LIMITE_PDF = 20 * 1024 * 1024; // 20 MB

const COLECCIONES = {
  comparaciones: 'oc_comparaciones',
  tradicionales: 'oc_ordenes',
  configuracion: 'oc_configuracion',
};

const EMPRESA_DEFECTO = {
  nombre: 'Prowindows Limitada',
  rut: '78.012.354-0',
  giro: 'Fabricación e instalación de ventanas de PVC y aluminio',
  direccion: 'Pasaje Uno Poniente 849, La Antena, La Serena',
  telefono: '',
  email: 'prowindowslimitada@gmail.com',
};
const CAMPOS_EMPRESA = Object.keys(EMPRESA_DEFECTO);

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

/* ---------- Almacenamiento: Firebase (Firestore) o archivos locales ---------- */

function almacenesLocales() {
  const archivoEmpresa = path.join(DATA_DIR, 'empresa.json');
  return {
    comparaciones: new Almacen(path.join(DATA_DIR, 'ordenes.json')),
    tradicionales: new Almacen(path.join(DATA_DIR, 'tradicionales.json')),
    async leerEmpresa() {
      try {
        return JSON.parse(fs.readFileSync(archivoEmpresa, 'utf8'));
      } catch {
        return null;
      }
    },
    async guardarEmpresa(datos) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(archivoEmpresa, JSON.stringify(datos, null, 2), 'utf8');
      return datos;
    },
  };
}

function almacenesFirestore(proyecto, apiKey) {
  const crear = (coleccion) => new AlmacenFirestore({ proyecto, apiKey, coleccion });
  const config = crear(COLECCIONES.configuracion);
  return {
    comparaciones: crear(COLECCIONES.comparaciones),
    tradicionales: crear(COLECCIONES.tradicionales),
    leerEmpresa: () => config.leerDoc('empresa'),
    guardarEmpresa: (datos) => config.guardarDoc('empresa', datos),
    async probar() {
      await this.comparaciones.probar();
      await this.tradicionales.probar();
    },
  };
}

let almacenes = null;
const estadoAlmacen = { almacen: 'local', proyecto: '', puedeEliminar: true, aviso: '' };

/** Elige el almacenamiento: Firebase si está configurado y las reglas lo permiten; si no, archivos locales. */
async function prepararAlmacen() {
  const proyecto = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const apiKey = (process.env.FIREBASE_API_KEY || '').trim();
  const modo = ((process.env.ALMACEN || '').trim() || (proyecto ? 'firestore' : 'local')).toLowerCase();

  if (modo === 'firestore') {
    if (!proyecto || !apiKey) {
      estadoAlmacen.aviso = 'ALMACEN=firestore pero faltan FIREBASE_PROJECT_ID o FIREBASE_API_KEY. Se usa almacenamiento local.';
    } else {
      const fb = almacenesFirestore(proyecto, apiKey);
      try {
        await fb.probar();
        almacenes = fb;
        Object.assign(estadoAlmacen, { almacen: 'firestore', proyecto, puedeEliminar: false, aviso: '' });
        return;
      } catch (err) {
        estadoAlmacen.aviso = `${err.message}. Se usa almacenamiento local hasta que se corrija (y se reinicie la app).`;
      }
    }
  }

  almacenes = almacenesLocales();
  if (EN_VERCEL) {
    estadoAlmacen.aviso =
      (estadoAlmacen.aviso ? estadoAlmacen.aviso + ' ' : '') +
      'En Vercel el almacenamiento local es temporal y las órdenes se pierden: configura FIREBASE_PROJECT_ID y FIREBASE_API_KEY en Vercel.';
  }
}

// Se prepara una sola vez: al iniciar con npm start, o en la primera petición en Vercel
let preparando = null;
function asegurarAlmacen() {
  preparando ||= prepararAlmacen().catch((err) => {
    preparando = null; // reintentar en la próxima petición
    throw err;
  });
  return preparando;
}

/* ---------- Utilidades HTTP ---------- */

function enviarJSON(res, status, datos) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(datos));
}

/** Lee el cuerpo como bytes (para PDFs). */
function leerBinario(req, limite) {
  return new Promise((resolve, reject) => {
    let tam = 0;
    const partes = [];
    req.on('data', (c) => {
      tam += c.length;
      if (tam > limite) {
        reject(Object.assign(new Error('El archivo es demasiado grande (máximo 20 MB)'), { status: 413 }));
        req.destroy();
        return;
      }
      partes.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(partes)));
    req.on('error', reject);
  });
}

function leerBody(req) {
  return new Promise((resolve, reject) => {
    let tam = 0;
    const partes = [];
    req.on('data', (c) => {
      tam += c.length;
      if (tam > LIMITE_BODY) {
        reject(Object.assign(new Error('El cuerpo de la petición es demasiado grande'), { status: 413 }));
        req.destroy();
        return;
      }
      partes.push(c);
    });
    req.on('end', () => {
      if (!partes.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(partes).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

/* ---------- Órdenes ---------- */

/** Comparación: valida la cabecera y calcula el resultado. */
function construirComparacion(body) {
  const numero = String(body.numero ?? '').trim();
  if (!numero) throw Object.assign(new Error('El número de orden es obligatorio'), { status: 400 });

  const comparacion = compararOrdenes(body.enviada, body.generada);
  return {
    numero,
    contraparte: String(body.contraparte ?? '').trim(),
    fecha: String(body.fecha ?? '').trim(),
    notas: String(body.notas ?? '').trim(),
    enviada: comparacion.lineas.map((l) => l.enviada).filter(Boolean),
    generada: comparacion.lineas.map((l) => l.generada).filter(Boolean),
    comparacion,
    estado: comparacion.resumen.coincide ? 'coincide' : 'con_diferencias',
  };
}

const RECURSOS = {
  ordenes: {
    almacen: () => almacenes.comparaciones,
    construir: construirComparacion,
    texto: textoComparacion,
    resumen: (o) => ({
      id: o.id,
      numero: o.numero,
      contraparte: o.contraparte,
      fecha: o.fecha,
      estado: o.estado,
      resumen: o.comparacion?.resumen,
      actualizada: o.actualizada,
    }),
  },
  tradicionales: {
    almacen: () => almacenes.tradicionales,
    construir: construirTradicional,
    texto: textoTradicional,
    resumen: (o) => ({
      id: o.id,
      numero: o.numero,
      proveedor: o.proveedor?.nombre,
      rut: o.proveedor?.rut,
      fecha: o.fecha,
      fechaEntrega: o.fechaEntrega,
      solicitante: o.solicitante,
      estado: o.estado,
      lineas: o.lineas?.length || 0,
      neto: o.neto,
      iva: o.iva,
      total: o.total,
      actualizada: o.actualizada,
    }),
  },
};

/** CRUD común para comparaciones y órdenes tradicionales. */
async function manejarRecurso(req, res, url, recurso, id) {
  const almacen = recurso.almacen();

  if (!id) {
    if (req.method === 'GET') {
      const lista = filtrar(await almacen.listar(), filtrosDesdeUrl(url), recurso.texto);
      return enviarJSON(res, 200, lista.map(recurso.resumen));
    }
    if (req.method === 'POST') {
      const orden = recurso.construir(await leerBody(req));
      const dup = (await almacen.listar()).find((o) => o.numero === orden.numero);
      if (dup) return enviarJSON(res, 409, { error: `Ya existe la orden ${orden.numero}`, id: dup.id });
      return enviarJSON(res, 201, await almacen.crear(orden));
    }
    return enviarJSON(res, 405, { error: 'Método no permitido' });
  }

  if (req.method === 'GET') {
    const o = await almacen.obtener(id);
    return o ? enviarJSON(res, 200, o) : enviarJSON(res, 404, { error: 'Orden no encontrada' });
  }
  if (req.method === 'PUT') {
    const orden = recurso.construir(await leerBody(req));
    const dup = (await almacen.listar()).find((o) => o.numero === orden.numero && o.id !== id);
    if (dup) return enviarJSON(res, 409, { error: `Ya existe la orden ${orden.numero}` });
    const o = await almacen.actualizar(id, orden);
    return o ? enviarJSON(res, 200, o) : enviarJSON(res, 404, { error: 'Orden no encontrada' });
  }
  if (req.method === 'DELETE') {
    if (!estadoAlmacen.puedeEliminar) {
      return enviarJSON(res, 403, { error: 'En Firebase no se permite eliminar órdenes. Cambia su estado a "Anulada".' });
    }
    return (await almacen.eliminar(id))
      ? enviarJSON(res, 200, { ok: true })
      : enviarJSON(res, 404, { error: 'Orden no encontrada' });
  }
  return enviarJSON(res, 405, { error: 'Método no permitido' });
}

async function manejarApi(req, res, url) {
  const partes = url.pathname.split('/').filter(Boolean); // ['api', recurso, id?]
  if (partes.length > 3) return enviarJSON(res, 404, { error: 'Ruta no encontrada' });
  const [, nombre, id] = partes;

  /* ---- Sesión ---- */
  const segura = EN_VERCEL || req.headers['x-forwarded-proto'] === 'https';
  if (nombre === 'login' && !id && req.method === 'POST') {
    const body = await leerBody(req);
    const host = req.headers.host;
    const origen = host ? `${req.headers['x-forwarded-proto'] || 'http'}://${host}/` : undefined;
    const r = await sesion.autenticar(body.usuario, body.password, origen);
    if (!r.ok) return enviarJSON(res, 401, { error: r.error });
    const token = sesion.crearToken(r.usuario);
    if (!token) return enviarJSON(res, 500, { error: 'Falta SESSION_SECRET (mínimo 32 caracteres) en el servidor' });
    res.setHeader('Set-Cookie', sesion.cookieSesion(token, segura));
    return enviarJSON(res, 200, { nombre: r.usuario.nombre, rol: r.usuario.rol });
  }
  if (nombre === 'logout' && !id && req.method === 'POST') {
    res.setHeader('Set-Cookie', sesion.cookieBorrar(segura));
    return enviarJSON(res, 200, { ok: true });
  }

  const usuario = sesion.usuarioDe(req);
  if (!usuario) return enviarJSON(res, 401, { error: 'Inicia sesión para continuar', sesion: false });

  if (nombre === 'yo' && !id && req.method === 'GET') {
    return enviarJSON(res, 200, { nombre: usuario.nombre, email: usuario.email, rol: usuario.rol });
  }

  await asegurarAlmacen();

  if (nombre === 'estado' && !id && req.method === 'GET') return enviarJSON(res, 200, estadoAlmacen);

  if (nombre === 'comparar' && !id && req.method === 'POST') {
    const body = await leerBody(req);
    return enviarJSON(res, 200, compararOrdenes(body.enviada, body.generada));
  }

  if (nombre === 'pdf' && !id && req.method === 'POST') {
    const datos = await leerBinario(req, LIMITE_PDF);
    if (datos.subarray(0, 1024).indexOf('%PDF-') === -1) {
      return enviarJSON(res, 400, { error: 'El archivo no es un PDF' });
    }
    let filas;
    try {
      filas = await leerFilasPdf(datos);
    } catch (err) {
      const msg = /password/i.test(err.name + err.message) ? 'El PDF está protegido con contraseña' : 'No se pudo leer el PDF: ' + err.message;
      return enviarJSON(res, 422, { error: msg });
    }
    const empresa = { ...EMPRESA_DEFECTO, ...((await almacenes.leerEmpresa()) || {}) };
    return enviarJSON(res, 200, interpretarOc(filas, empresa));
  }

  if (nombre === 'tradicionales' && id === 'siguiente' && req.method === 'GET') {
    return enviarJSON(res, 200, { numero: siguienteNumero(await almacenes.tradicionales.listar()) });
  }

  if (RECURSOS[nombre]) return manejarRecurso(req, res, url, RECURSOS[nombre], id);

  if (nombre === 'empresa' && !id) {
    if (req.method === 'GET') {
      return enviarJSON(res, 200, { ...EMPRESA_DEFECTO, ...((await almacenes.leerEmpresa()) || {}) });
    }
    if (req.method === 'PUT') {
      if (usuario.rol !== 'admin') return enviarJSON(res, 403, { error: 'Solo un administrador puede cambiar los datos de la empresa' });
      const body = await leerBody(req);
      const empresa = Object.fromEntries(CAMPOS_EMPRESA.map((k) => [k, String(body[k] ?? '').trim()]));
      return enviarJSON(res, 200, await almacenes.guardarEmpresa(empresa));
    }
  }

  return enviarJSON(res, 404, { error: 'Ruta no encontrada' });
}

/* ---------- Archivos estáticos ---------- */

/** Lo que se puede ver sin sesión: la pantalla de login y sus recursos. */
function esPublico(ruta) {
  return ruta === '/login.html' || ruta === '/login.js' || ruta === '/styles.css' || ruta.startsWith('/img/');
}

function servirEstatico(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    return res.end();
  }
  let ruta;
  try {
    ruta = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  if (ruta === '/') ruta = '/index.html';
  const archivo = path.normalize(path.join(PUBLIC_DIR, ruta));
  if (!archivo.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    return res.end('Prohibido');
  }
  fs.readFile(archivo, (err, contenido) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('No encontrado');
    }
    res.writeHead(200, { 'Content-Type': TIPOS[path.extname(archivo)] || 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : contenido);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await manejarApi(req, res, url);
    // Páginas: sin sesión se va a login (los datos igual quedan protegidos en /api)
    if (!esPublico(url.pathname) && !sesion.usuarioDe(req)) {
      res.writeHead(302, { Location: '/login.html' });
      return res.end();
    }
    return servirEstatico(req, res, url);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    if (!res.headersSent) enviarJSON(res, status, { error: err.message || 'Error interno' });
  }
});

if (require.main === module) {
  asegurarAlmacen().then(() => {
    server.listen(PORT, () => {
      console.log(`Órdenes de compra: http://localhost:${PORT}`);
      if (estadoAlmacen.almacen === 'firestore') {
        console.log(`Guardando en Firebase (proyecto ${estadoAlmacen.proyecto})`);
      } else {
        console.log(`Guardando en archivos locales (${DATA_DIR})`);
        if (estadoAlmacen.aviso) console.warn('AVISO: ' + estadoAlmacen.aviso);
      }
    });
  });
}

// Vercel usa el servidor exportado como función (no llama a listen)
module.exports = server;
