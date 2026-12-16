'use strict';

const crypto = require('node:crypto');

/**
 * Almacenamiento en Cloud Firestore usando la API REST (sin dependencias).
 * Usa la misma configuración web (projectId + apiKey) que la app Termopanel,
 * por lo que las peticiones quedan sujetas a las reglas de seguridad de Firestore.
 */
class AlmacenFirestore {
  constructor({ proyecto, apiKey, coleccion }) {
    if (!proyecto || !apiKey) throw new Error('Falta FIREBASE_PROJECT_ID o FIREBASE_API_KEY');
    this.proyecto = proyecto;
    this.apiKey = apiKey;
    this.coleccion = coleccion;
    this.raiz = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(proyecto)}/databases/(default)/documents`;
  }

  _url(ruta, params = {}) {
    const u = new URL(`${this.raiz}/${ruta}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, v);
    u.searchParams.set('key', this.apiKey);
    return u;
  }

  async _pedir(metodo, url, body) {
    let res;
    try {
      res = await fetch(url, {
        method: metodo,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      throw Object.assign(new Error('No se pudo conectar con Firebase: ' + err.message), { status: 502 });
    }
    if (res.status === 404) return null;
    const datos = await res.json().catch(() => ({}));
    if (!res.ok) {
      const estado = datos.error?.status || res.status;
      const msg =
        estado === 'PERMISSION_DENIED'
          ? `Firebase rechazó el acceso a "${this.coleccion}" (revisa las reglas de Firestore)`
          : `Error de Firebase (${estado}): ${datos.error?.message || res.statusText}`;
      throw Object.assign(new Error(msg), { status: estado === 'PERMISSION_DENIED' ? 403 : 502, firestore: estado });
    }
    return datos;
  }

  /** Comprueba que las reglas permitan leer la colección. */
  async probar() {
    await this._pedir('GET', this._url(this.coleccion, { pageSize: 1 }));
  }

  async listar() {
    const docs = [];
    let pageToken;
    do {
      const r = await this._pedir('GET', this._url(this.coleccion, { pageSize: 300, pageToken }));
      for (const d of r?.documents || []) docs.push(desdeDocumento(d));
      pageToken = r?.nextPageToken;
    } while (pageToken);
    return docs.sort((a, b) => (b.actualizada || '').localeCompare(a.actualizada || ''));
  }

  async obtener(id) {
    if (!idValido(id)) return null;
    const d = await this._pedir('GET', this._url(`${this.coleccion}/${id}`));
    return d ? desdeDocumento(d) : null;
  }

  async crear(orden) {
    const ahora = new Date().toISOString();
    const id = crypto.randomUUID();
    const nueva = { ...orden, id, creada: ahora, actualizada: ahora };
    await this._pedir('POST', this._url(this.coleccion, { documentId: id }), { fields: aCampos(nueva) });
    return nueva;
  }

  async actualizar(id, cambios) {
    const actual = await this.obtener(id);
    if (!actual) return null;
    const doc = { ...cambios, id, creada: actual.creada, actualizada: new Date().toISOString() };
    await this._pedir('PATCH', this._url(`${this.coleccion}/${id}`, { 'currentDocument.exists': 'true' }), {
      fields: aCampos(doc),
    });
    return doc;
  }

  async eliminar(id) {
    if (!(await this.obtener(id))) return false;
    await this._pedir('DELETE', this._url(`${this.coleccion}/${id}`));
    return true;
  }

  /** Documento suelto (por ejemplo la configuración de la empresa). */
  async leerDoc(id) {
    const d = await this._pedir('GET', this._url(`${this.coleccion}/${id}`));
    return d ? desdeDocumento(d) : null;
  }

  async guardarDoc(id, datos) {
    await this._pedir('PATCH', this._url(`${this.coleccion}/${id}`), { fields: aCampos(datos) });
    return datos;
  }
}

const idValido = (id) => /^[\w-]{1,100}$/.test(String(id));

/* ---------- Conversión JS <-> formato de valores de Firestore ---------- */
function aValor(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return { nullValue: null };
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(aValor) } : {} };
  if (typeof v === 'object') return { mapValue: { fields: aCampos(v) } };
  return { stringValue: String(v) };
}

function aCampos(obj) {
  const campos = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) campos[k] = aValor(v);
  return campos;
}

function desdeValor(v) {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(desdeValor);
  if ('mapValue' in v) return desdeCampos(v.mapValue.fields || {});
  return null;
}

function desdeCampos(campos) {
  return Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, desdeValor(v)]));
}

function desdeDocumento(doc) {
  const datos = desdeCampos(doc.fields || {});
  datos.id = doc.name.split('/').pop();
  return datos;
}

module.exports = { AlmacenFirestore, aCampos, desdeCampos };
