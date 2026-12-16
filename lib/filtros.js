'use strict';

const { normalizarTexto } = require('./comparar');

/**
 * Filtra órdenes por texto (Nº, cliente/proveedor, RUT, códigos y descripciones de productos),
 * rango de fechas (AAAA-MM-DD, inclusive) y estado.
 * textoDe(orden) devuelve el texto donde se busca.
 */
function filtrar(lista, { q, desde, hasta, estado } = {}, textoDe) {
  const palabras = normalizarTexto(q).split(' ').filter(Boolean);
  return lista.filter((o) => {
    if (estado && o.estado !== estado) return false;
    if (desde && !(o.fecha && o.fecha >= desde)) return false;
    if (hasta && !(o.fecha && o.fecha <= hasta)) return false;
    if (palabras.length) {
      const texto = normalizarTexto(textoDe(o));
      // Todas las palabras deben aparecer (en cualquier orden)
      if (!palabras.every((p) => texto.includes(p))) return false;
    }
    return true;
  });
}

const textoLineas = (lineas) => (lineas || []).map((l) => `${l.codigo} ${l.descripcion}`).join(' ');

const textoComparacion = (o) =>
  `${o.numero} ${o.contraparte} ${o.notas} ${textoLineas(o.enviada)} ${textoLineas(o.generada)}`;

const textoTradicional = (o) =>
  `${o.numero} ${o.proveedor?.nombre} ${o.proveedor?.rut} ${o.proveedor?.contacto} ${o.solicitante} ${textoLineas(o.lineas)}`;

/** Lee los filtros desde los parámetros de la URL. */
function filtrosDesdeUrl(url) {
  const fecha = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
  return {
    q: url.searchParams.get('q') || '',
    desde: fecha(url.searchParams.get('desde')),
    hasta: fecha(url.searchParams.get('hasta')),
    estado: url.searchParams.get('estado') || '',
  };
}

module.exports = { filtrar, textoComparacion, textoTradicional, filtrosDesdeUrl };
