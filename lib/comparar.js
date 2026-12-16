'use strict';

// Tolerancia para comparar montos (evita falsos errores por redondeo).
const TOLERANCIA = 0.005;

/**
 * Convierte texto a número aceptando formatos "1.234,56", "1,234.56", "$ 1234" o "12,5".
 * Devuelve NaN si no se puede interpretar.
 */
function parseNumero(valor) {
  if (typeof valor === 'number') return valor;
  if (valor === null || valor === undefined) return NaN;
  let s = String(valor).trim().replace(/[\s$€]/g, '');
  if (s === '') return NaN;

  const tieneComa = s.includes(',');
  const tienePunto = s.includes('.');
  if (tieneComa && tienePunto) {
    // El último separador que aparece es el decimal.
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (tieneComa) {
    const partes = s.split(',');
    // "1,234,567" -> miles; "12,5" -> decimal
    s = partes.length > 2 ? partes.join('') : s.replace(',', '.');
  } else if (tienePunto) {
    const partes = s.split('.');
    // "1.234.567" o "1.000" -> miles (convención chilena); "12.5" -> decimal
    if (partes.length > 2 || /^-?[1-9]\d{0,2}\.\d{3}$/.test(s)) s = partes.join('');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function normalizarTexto(t) {
  return String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function redondear(n) {
  return Math.round(n * 100) / 100;
}

/** Limpia y valida una línea. Devuelve { linea, errores }. */
function normalizarLinea(raw, indice) {
  const errores = [];
  const codigo = String(raw?.codigo ?? '').trim();
  const descripcion = String(raw?.descripcion ?? '').trim();
  const cantidad = parseNumero(raw?.cantidad);
  const precio = parseNumero(raw?.precio);

  if (!codigo && !descripcion) errores.push(`Línea ${indice + 1}: falta código o descripción`);
  if (Number.isNaN(cantidad)) errores.push(`Línea ${indice + 1}: cantidad inválida`);
  if (Number.isNaN(precio)) errores.push(`Línea ${indice + 1}: precio inválido`);

  return {
    linea: {
      codigo,
      descripcion,
      cantidad: Number.isNaN(cantidad) ? 0 : cantidad,
      precio: Number.isNaN(precio) ? 0 : precio,
      total: redondear((Number.isNaN(cantidad) ? 0 : cantidad) * (Number.isNaN(precio) ? 0 : precio)),
    },
    errores,
  };
}

/** Las líneas vacías (sin ningún dato) se ignoran. */
function esLineaVacia(raw) {
  return ['codigo', 'descripcion', 'cantidad', 'precio'].every(
    (k) => String(raw?.[k] ?? '').trim() === ''
  );
}

function prepararLineas(lineas, etiqueta) {
  const resultado = [];
  const errores = [];
  (Array.isArray(lineas) ? lineas : []).forEach((raw, i) => {
    if (esLineaVacia(raw)) return;
    const { linea, errores: e } = normalizarLinea(raw, i);
    resultado.push(linea);
    errores.push(...e.map((msg) => `${etiqueta} - ${msg}`));
  });
  return { lineas: resultado, errores };
}

function claveDe(linea) {
  return linea.codigo ? 'C:' + normalizarTexto(linea.codigo) : 'D:' + normalizarTexto(linea.descripcion);
}

function agrupar(lineas) {
  const mapa = new Map();
  for (const l of lineas) {
    const k = claveDe(l);
    if (!mapa.has(k)) mapa.set(k, []);
    mapa.get(k).push(l);
  }
  return mapa;
}

function difiere(a, b) {
  return Math.abs(a - b) > TOLERANCIA;
}

/**
 * Compara la OC enviada (por el cliente/proveedor) con la generada por el sistema propio.
 * Las líneas se emparejan por código (o por descripción si no hay código).
 */
function compararOrdenes(enviadaRaw, generadaRaw) {
  const env = prepararLineas(enviadaRaw, 'Enviada');
  const gen = prepararLineas(generadaRaw, 'Generada');

  const grupoEnv = agrupar(env.lineas);
  const grupoGen = agrupar(gen.lineas);
  const claves = [...new Set([...grupoEnv.keys(), ...grupoGen.keys()])];

  const lineas = [];
  for (const k of claves) {
    const a = grupoEnv.get(k) || [];
    const b = grupoGen.get(k) || [];
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const enviada = a[i] || null;
      const generada = b[i] || null;
      lineas.push(compararLinea(enviada, generada));
    }
  }

  const totalEnviada = redondear(env.lineas.reduce((s, l) => s + l.total, 0));
  const totalGenerada = redondear(gen.lineas.reduce((s, l) => s + l.total, 0));

  const resumen = {
    lineasEnviada: env.lineas.length,
    lineasGenerada: gen.lineas.length,
    ok: lineas.filter((l) => l.estado === 'ok').length,
    conDiferencias: lineas.filter((l) => l.estado === 'diferencia').length,
    soloEnviada: lineas.filter((l) => l.estado === 'solo_enviada').length,
    soloGenerada: lineas.filter((l) => l.estado === 'solo_generada').length,
    avisos: lineas.filter((l) => l.avisos.length > 0).length,
    totalEnviada,
    totalGenerada,
    diferenciaTotal: redondear(totalGenerada - totalEnviada),
  };
  resumen.coincide =
    lineas.length > 0 &&
    resumen.conDiferencias === 0 &&
    resumen.soloEnviada === 0 &&
    resumen.soloGenerada === 0 &&
    !difiere(totalEnviada, totalGenerada);

  return {
    lineas,
    resumen,
    errores: [...env.errores, ...gen.errores],
  };
}

function compararLinea(enviada, generada) {
  const base = {
    codigo: (enviada || generada).codigo,
    descripcion: (enviada || generada).descripcion,
    enviada,
    generada,
    campos: [],
    avisos: [],
  };
  if (!generada) return { ...base, estado: 'solo_enviada' };
  if (!enviada) return { ...base, estado: 'solo_generada' };

  if (difiere(enviada.cantidad, generada.cantidad)) {
    base.campos.push({
      campo: 'cantidad',
      enviada: enviada.cantidad,
      generada: generada.cantidad,
      diferencia: redondear(generada.cantidad - enviada.cantidad),
    });
  }
  if (difiere(enviada.precio, generada.precio)) {
    base.campos.push({
      campo: 'precio',
      enviada: enviada.precio,
      generada: generada.precio,
      diferencia: redondear(generada.precio - enviada.precio),
    });
  }
  if (difiere(enviada.total, generada.total)) {
    base.campos.push({
      campo: 'total',
      enviada: enviada.total,
      generada: generada.total,
      diferencia: redondear(generada.total - enviada.total),
    });
  }
  if (
    enviada.descripcion &&
    generada.descripcion &&
    normalizarTexto(enviada.descripcion) !== normalizarTexto(generada.descripcion)
  ) {
    base.avisos.push('La descripción no coincide');
  }

  return { ...base, estado: base.campos.length ? 'diferencia' : 'ok' };
}

module.exports = { compararOrdenes, parseNumero, normalizarTexto, TOLERANCIA };
