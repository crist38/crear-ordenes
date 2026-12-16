'use strict';

const { parseNumero } = require('./comparar');

const TASA_IVA = 0.19;
const ESTADOS = ['borrador', 'emitida', 'recibida', 'anulada'];

const texto = (v) => String(v ?? '').trim();
const r2 = (n) => Math.round(n * 100) / 100;

function numeroOCero(v) {
  const n = parseNumero(v);
  return Number.isNaN(n) ? 0 : n;
}

/** Normaliza las líneas y calcula neto, IVA y total (en pesos enteros). */
function calcularTotales(lineasRaw, afectoIva = true) {
  const errores = [];
  const lineas = [];
  (Array.isArray(lineasRaw) ? lineasRaw : []).forEach((raw, i) => {
    const campos = ['codigo', 'descripcion', 'unidad', 'cantidad', 'precio', 'descuento'];
    if (campos.every((k) => texto(raw?.[k]) === '')) return; // fila vacía

    const n = i + 1;
    const cantidad = parseNumero(raw.cantidad);
    const precio = parseNumero(raw.precio);
    const descuento = texto(raw.descuento) === '' ? 0 : parseNumero(raw.descuento);

    if (!texto(raw.descripcion) && !texto(raw.codigo)) errores.push(`Línea ${n}: falta código o descripción`);
    if (Number.isNaN(cantidad)) errores.push(`Línea ${n}: cantidad inválida`);
    if (Number.isNaN(precio)) errores.push(`Línea ${n}: precio inválido`);
    if (Number.isNaN(descuento) || descuento < 0 || descuento > 100) errores.push(`Línea ${n}: descuento inválido (0 a 100)`);

    const c = Number.isNaN(cantidad) ? 0 : cantidad;
    const p = Number.isNaN(precio) ? 0 : precio;
    const d = Number.isNaN(descuento) ? 0 : Math.min(Math.max(descuento, 0), 100);
    lineas.push({
      codigo: texto(raw.codigo),
      descripcion: texto(raw.descripcion),
      unidad: texto(raw.unidad),
      cantidad: c,
      precio: p,
      descuento: d,
      total: r2(c * p * (1 - d / 100)),
    });
  });

  const neto = Math.round(lineas.reduce((s, l) => s + l.total, 0));
  const iva = afectoIva ? Math.round(neto * TASA_IVA) : 0;
  return { lineas, neto, iva, total: neto + iva, errores };
}

/** Valida y arma una orden tradicional a partir del cuerpo de la petición. */
function construirTradicional(body) {
  const numero = texto(body.numero);
  if (!numero) throw Object.assign(new Error('El número de orden es obligatorio'), { status: 400 });

  const p = body.proveedor || {};
  const proveedor = {
    nombre: texto(p.nombre),
    rut: texto(p.rut),
    giro: texto(p.giro),
    direccion: texto(p.direccion),
    contacto: texto(p.contacto),
    telefono: texto(p.telefono),
  };
  if (!proveedor.nombre) throw Object.assign(new Error('La razón social del proveedor es obligatoria'), { status: 400 });

  const afectoIva = body.afectoIva !== false;
  const calc = calcularTotales(body.lineas, afectoIva);
  if (calc.errores.length) {
    throw Object.assign(new Error(calc.errores.join('; ')), { status: 400 });
  }
  if (!calc.lineas.length) throw Object.assign(new Error('La orden no tiene líneas'), { status: 400 });

  return {
    numero,
    estado: ESTADOS.includes(body.estado) ? body.estado : 'borrador',
    fecha: texto(body.fecha),
    fechaEntrega: texto(body.fechaEntrega),
    proveedor,
    condicionPago: texto(body.condicionPago),
    lugarEntrega: texto(body.lugarEntrega),
    solicitante: texto(body.solicitante),
    observaciones: texto(body.observaciones),
    afectoIva,
    lineas: calc.lineas,
    neto: calc.neto,
    iva: calc.iva,
    total: calc.total,
  };
}

/** Propone el siguiente número correlativo a partir de los números existentes. */
function siguienteNumero(ordenes) {
  const max = ordenes.reduce((m, o) => {
    const n = parseInt(String(o.numero).replace(/\D/g, ''), 10);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return String(max + 1);
}

module.exports = { calcularTotales, construirTradicional, siguienteNumero, TASA_IVA, ESTADOS };
