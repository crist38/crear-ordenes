'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/** Almacenamiento simple en un archivo JSON (escritura atómica). */
class Almacen {
  constructor(archivo) {
    this.archivo = archivo;
    fs.mkdirSync(path.dirname(archivo), { recursive: true });
    if (!fs.existsSync(archivo)) this._guardar([]);
  }

  _leer() {
    try {
      return JSON.parse(fs.readFileSync(this.archivo, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw new Error(`No se pudo leer ${this.archivo}: ${err.message}`);
    }
  }

  _guardar(datos) {
    const tmp = this.archivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(datos, null, 2), 'utf8');
    fs.renameSync(tmp, this.archivo);
  }

  listar() {
    return this._leer().sort((a, b) => (b.actualizada || '').localeCompare(a.actualizada || ''));
  }

  obtener(id) {
    return this._leer().find((o) => o.id === id) || null;
  }

  crear(orden) {
    const datos = this._leer();
    const ahora = new Date().toISOString();
    const nueva = { ...orden, id: crypto.randomUUID(), creada: ahora, actualizada: ahora };
    datos.push(nueva);
    this._guardar(datos);
    return nueva;
  }

  actualizar(id, cambios) {
    const datos = this._leer();
    const i = datos.findIndex((o) => o.id === id);
    if (i === -1) return null;
    datos[i] = { ...datos[i], ...cambios, id, creada: datos[i].creada, actualizada: new Date().toISOString() };
    this._guardar(datos);
    return datos[i];
  }

  eliminar(id) {
    const datos = this._leer();
    const filtrados = datos.filter((o) => o.id !== id);
    if (filtrados.length === datos.length) return false;
    this._guardar(filtrados);
    return true;
  }
}

module.exports = { Almacen };
