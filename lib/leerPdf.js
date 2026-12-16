'use strict';

/**
 * Lee un PDF y devuelve su texto organizado en filas y celdas según la posición
 * de cada palabra en la página (así se recuperan las columnas de las tablas).
 */

let pdfjsPromesa;
function cargarPdfjs() {
  // pdfjs-dist es un módulo ES: se carga una sola vez con import() dinámico.
  // El "worker" se importa aquí mismo (no por ruta en tiempo de ejecución) para que
  // quede incluido al desplegar en Vercel.
  pdfjsPromesa ??= (async () => {
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
    globalThis.pdfjsWorker ??= worker;
    return import('pdfjs-dist/legacy/build/pdf.mjs');
  })();
  return pdfjsPromesa;
}

const MAX_PAGINAS = 20;

/**
 * @param {Buffer|Uint8Array} datos contenido del PDF
 * @returns {Promise<{paginas: number, filas: Array<{pagina:number, y:number, celdas: Array<{x:number, x2:number, texto:string}>}>}>}
 */
async function leerFilasPdf(datos) {
  const pdfjs = await cargarPdfjs();
  const tarea = pdfjs.getDocument({
    data: new Uint8Array(datos),
    isEvalSupported: false, // el PDF viene de terceros: no evaluar código
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await tarea.promise;

  const filas = [];
  try {
    const total = Math.min(doc.numPages, MAX_PAGINAS);
    for (let p = 1; p <= total; p++) {
      const pagina = await doc.getPage(p);
      const contenido = await pagina.getTextContent();
      filas.push(...agruparEnFilas(contenido.items, p));
      pagina.cleanup();
    }
    return { paginas: doc.numPages, filas };
  } finally {
    await tarea.destroy();
  }
}

/** Agrupa los trozos de texto en filas (misma altura) y celdas (separadas por espacios grandes). */
function agruparEnFilas(items, numPagina) {
  const trozos = items
    .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
    .map((it) => {
      const alto = Math.abs(it.transform[3]) || Math.abs(it.height) || 8;
      return { x: it.transform[4], y: it.transform[5], ancho: it.width || 0, alto, texto: it.str };
    });

  // Ordenar de arriba hacia abajo (y mayor = más arriba en PDF) y de izquierda a derecha
  trozos.sort((a, b) => b.y - a.y || a.x - b.x);

  const filas = [];
  for (const t of trozos) {
    const tolerancia = Math.max(2, t.alto * 0.45);
    const fila = filas.find((f) => Math.abs(f.y - t.y) <= tolerancia);
    if (fila) fila.trozos.push(t);
    else filas.push({ y: t.y, trozos: [t] });
  }

  filas.sort((a, b) => b.y - a.y);
  return filas.map((f) => ({ pagina: numPagina, y: f.y, celdas: unirCeldas(f.trozos) }));
}

/** Une trozos contiguos de una misma fila en celdas. */
function unirCeldas(trozos) {
  trozos.sort((a, b) => a.x - b.x);
  const celdas = [];
  for (const t of trozos) {
    const ult = celdas[celdas.length - 1];
    // Espacio "normal" entre palabras ≈ 0,3 del alto de la letra
    const hueco = ult ? t.x - ult.x2 : Infinity;
    if (ult && hueco < Math.max(1.5, t.alto * 0.6)) {
      ult.texto += (hueco > t.alto * 0.12 && !ult.texto.endsWith(' ') ? ' ' : '') + t.texto;
      ult.x2 = Math.max(ult.x2, t.x + t.ancho);
    } else {
      celdas.push({ x: t.x, x2: t.x + t.ancho, texto: t.texto });
    }
  }
  return celdas.map((c) => ({ ...c, texto: c.texto.replace(/\s+/g, ' ').trim() })).filter((c) => c.texto);
}

module.exports = { leerFilasPdf, agruparEnFilas };
