'use strict';

/**
 * Interpreta las filas/celdas de un PDF (lib/leerPdf.js) como una orden de compra,
 * cotización o factura: cabecera (Nº, fecha, proveedor) y líneas de detalle.
 * Es heurístico: el resultado se carga en el formulario para revisarlo.
 */

const { normalizarTexto } = require('./comparar');

const RUT_PROWINDOWS = '78012354-0';

/* ---------- Números ---------- */

function limpiarNumero(t) {
  let s = String(t ?? '')
    .replace(/CLP|\$|US\$|UF/gi, '')
    .replace(/\s+/g, '')
    .replace(/%$/, '');
  if (/^-?[\d.,]+\.$/.test(s)) s = s.slice(0, -1); // "100." -> "100"
  return /^-?[\d.,]*\d[\d.,]*$/.test(s) ? s : null;
}

const esNumero = (t) => limpiarNumero(t) !== null;

/**
 * Posibles valores de un texto numérico según la convención chilena (1.234,5)
 * o la inglesa (1,234.5). Devuelve los valores distintos, el chileno primero.
 */
function candidatos(t, preferirIngles = false) {
  const s = limpiarNumero(t);
  if (s === null) return [];
  const chileno = (() => {
    const coma = s.includes(','), punto = s.includes('.');
    if (coma && punto) return s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    if (coma) return s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.');
    if (punto) return s.split('.').length > 2 || /^-?[1-9]\d{0,2}\.\d{3}$/.test(s) ? s.replace(/\./g, '') : s;
    return s;
  })();
  const ingles = (() => {
    const coma = s.includes(','), punto = s.includes('.');
    if (coma && punto) return s.lastIndexOf('.') > s.lastIndexOf(',') ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
    if (coma) return /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    if (punto) return s.split('.').length > 2 ? s.replace(/\./g, '') : s;
    return s;
  })();
  const orden = preferirIngles ? [ingles, chileno] : [chileno, ingles];
  return [...new Set(orden.map(Number).filter(Number.isFinite))];
}

const cerca = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.005);

/** Elige cantidad, precio y total coherentes entre sí (cantidad × precio × (1 − dcto) ≈ total). */
function resolverNumeros({ cantidad, precio, descuento, total }, preferirIngles = false) {
  const cs = candidatos(cantidad, preferirIngles);
  const ps = candidatos(precio, preferirIngles);
  const ts = candidatos(total, preferirIngles);
  const ds = candidatos(descuento, preferirIngles);
  const d = ds.length ? ds[0] : 0;

  if (cs.length && ps.length && ts.length) {
    for (const c of cs) for (const p of ps) for (const t of ts) {
      if (cerca(c * p * (1 - d / 100), t) || cerca(c * p, t)) {
        return { cantidad: c, precio: p, descuento: cerca(c * p, t) && d ? 0 : d, total: t, verificado: true };
      }
    }
  }
  const c = cs[0];
  const t = ts[0];
  let p = ps[0];
  // Sin precio unitario pero con total: se deduce
  if (p === undefined && c && t !== undefined) p = Math.round((t / c / (1 - d / 100)) * 100) / 100;
  return { cantidad: c, precio: p, descuento: d, total: t, verificado: false };
}

/* ---------- Encabezado de la tabla ---------- */

const COLUMNAS = [
  // El orden importa: "precio total" debe reconocerse como total antes que como precio.
  ['otro', /^(pos\.?|item|#|l[ií]nea|precio neto|c\.p|rc|%\s*impto|impto)/],
  ['precio', /^valor\s*(un|u|unit\w*)\b/],
  ['total', /^(total|sub ?total|valor(?!\s*(un|u|unit\w*)\b)|valor total|valor neto|precio\.? total\.?|monto|importe|neto)/],
  ['descuento', /^(%?\s*desc(?!rip)|dto|descto)/],
  ['precio', /^(p\.? ?unit|precio|valor unit|unitario|v\.? ?unit)/],
  ['cantidad', /^(cant|cantidad|qty|unidades)\b/],
  ['unidad', /^(u\/?m|u\.m|unid|unidad|u\.e|ue|un|uds?)\b/],
  ['codigo', /^(c[oó]d|sku|n[ºo°]? ?art[ií]culo|art[ií]culo|referencia|ref\.?)/],
  ['descripcion', /^(descrip|detalle|producto|glosa|concepto|denominaci)/],
];

function tipoColumna(texto) {
  const t = String(texto).toLowerCase().trim();
  for (const [campo, re] of COLUMNAS) if (re.test(t)) return campo;
  return null;
}

function esEncabezado(fila) {
  const campos = new Set(fila.celdas.map((c) => tipoColumna(c.texto)).filter((c) => c && c !== 'otro'));
  return campos.size >= 3 && (campos.has('cantidad') || campos.has('precio')) && (campos.has('descripcion') || campos.has('codigo'));
}

function columnasDe(fila) {
  const cols = [];
  const usados = new Set();
  for (const c of fila.celdas) {
    let campo = tipoColumna(c.texto) || 'otro';
    if (campo === 'descripcion' && usados.has('descripcion') && !usados.has('codigo')) {
      cols.find((x) => x.campo === 'descripcion').campo = 'codigo';
      usados.add('codigo');
    } else if (usados.has(campo)) campo = 'otro';
    if (campo !== 'otro') usados.add(campo);
    cols.push({ campo, x: c.x, x2: c.x2, centro: (c.x + c.x2) / 2 });
  }
  cols.sort((a, b) => a.x - b.x);
  // Límites entre columnas: punto medio entre centros vecinos
  cols.forEach((col, i) => {
    col.desde = i === 0 ? -Infinity : (cols[i - 1].centro + col.centro) / 2;
    col.hasta = i === cols.length - 1 ? Infinity : (col.centro + cols[i + 1].centro) / 2;
  });
  return cols;
}

const NUMERICAS = new Set(['cantidad', 'precio', 'descuento', 'total']);
// Etiquetas de totales: terminan la tabla solo si la fila trae un monto
const FIN_TABLA = /^(neto|sub ?total|total|monto neto|total neto|valor total|i\.? ?v\.? ?a|impuesto)/i;
// Secciones que siempre vienen después del detalle
const FIN_SECCION = /^(observaciones|son:|condici[oó]n(es)? de (venta|pago|entrega)|forma de pago|detalle cuenta|t[eé]rminos)/i;

/** Reparte las celdas de una fila de datos en las columnas del encabezado. */
function repartir(fila, cols) {
  const valores = {};
  const agregar = (campo, texto) => {
    valores[campo] = valores[campo] ? `${valores[campo]} ${texto}` : texto;
  };

  for (const celda of fila.celdas) {
    const centro = (celda.x + celda.x2) / 2;
    const col = cols.find((c) => centro >= c.desde && centro < c.hasta) || cols[cols.length - 1];
    const cubiertas = cols.filter((c) => c.centro >= celda.x - 2 && c.centro <= celda.x2 + 2);
    let texto = celda.texto;

    // Celda que se extiende sobre columnas numéricas: separar números del final
    if (!NUMERICAS.has(col.campo)) {
      const numericasDerecha = cols
        .filter((c) => NUMERICAS.has(c.campo) && c.centro > centro && (c.desde < celda.x2 || cubiertas.includes(c)))
        .reverse();
      const palabras = texto.split(' ');
      for (const c of numericasDerecha) {
        if (palabras.length > 1 && esNumero(palabras[palabras.length - 1]) && !valores[c.campo]) {
          valores[c.campo] = palabras.pop();
        }
      }
      texto = palabras.join(' ');
    }

    // Código y descripción en una misma celda: "1AMTOPVC075X0600 TORNILLO PVC..."
    const tieneCodigo = cols.some((c) => c.campo === 'codigo');
    const tieneDesc = cols.some((c) => c.campo === 'descripcion');
    const invadeDesc = cubiertas.some((c) => c.campo === 'descripcion') || celda.x2 > col.hasta;
    if (col.campo === 'codigo' && tieneDesc && invadeDesc && texto.includes(' ')) {
      const [primera, ...resto] = texto.split(' ');
      if (/\d/.test(primera) && primera.length >= 3) {
        agregar('codigo', primera);
        agregar('descripcion', resto.join(' '));
        continue;
      }
    }
    if (col.campo === 'descripcion' && tieneCodigo && !valores.codigo && cubiertas.some((c) => c.campo === 'codigo')) {
      const [primera, ...resto] = texto.split(' ');
      if (resto.length && /\d/.test(primera) && /^[\w.\-/]{3,}$/.test(primera)) {
        agregar('codigo', primera);
        agregar('descripcion', resto.join(' '));
        continue;
      }
    }
    if (col.campo !== 'otro') agregar(col.campo, texto);
  }
  return valores;
}

/* ---------- Detalle ---------- */

function extraerLineas(filas) {
  const lineas = [];
  let cols = null;
  let tabla = []; // líneas de la tabla actual (para filas de continuación)

  for (const fila of filas) {
    if (esEncabezado(fila)) {
      cols = columnasDe(fila);
      tabla = [];
      continue;
    }
    if (!cols) continue;

    const primera = fila.celdas[0]?.texto || '';
    const textoFila = fila.celdas.map((c) => c.texto).join(' ');
    const v = repartir(fila, cols);
    // "10 PI": cantidad con unidad pegada
    const conUnidad = String(v.cantidad || '').match(/^([\d.,]+)\s*([A-Za-z]{1,5}\.?)$/);
    if (conUnidad) {
      v.cantidad = conUnidad[1];
      v.unidad = conUnidad[2];
    }
    // Columna "UN"/"Uds" con números y sin columna de cantidad: es la cantidad
    if (!v.cantidad && v.unidad && esNumero(v.unidad) && !cols.some((c) => c.campo === 'cantidad')) {
      v.cantidad = v.unidad;
      v.unidad = '';
    }
    const tieneCantidad = v.cantidad && esNumero(v.cantidad);

    const conMonto = fila.celdas.some((c) => esNumero(c.texto));
    if (!tieneCantidad && (fila.celdas.some((c) => FIN_SECCION.test(c.texto)) || (conMonto && fila.celdas.some((c) => FIN_TABLA.test(c.texto))))) {
      cols = null; // terminó la tabla (puede haber otra en la página siguiente)
      continue;
    }
    if (tieneCantidad) {
      const linea = {
        pagina: fila.pagina,
        codigo: limpiarCodigo(v.codigo),
        descripcion: (v.descripcion || '').trim(),
        unidad: (v.unidad || '').trim(),
        crudo: { cantidad: v.cantidad, precio: v.precio, descuento: v.descuento, total: v.total },
      };
      lineas.push(linea);
      tabla.push(linea);
    } else if (tabla.length && textoFila.length < 200 && !/^p[aá]gina\b/i.test(primera)) {
      // Fila de continuación: más texto de la descripción anterior
      const ult = tabla[tabla.length - 1];
      const extra = [v.codigo, v.descripcion, v.unidad].filter(Boolean).join(' ').trim() || textoFila;
      // La "descripción" era solo un código (ej. G-U: "E-35611-08-3-7" y abajo el nombre)
      if (!ult.codigo && /^[\w.\-/]+$/.test(ult.descripcion) && /\d/.test(ult.descripcion)) {
        ult.codigo = ult.descripcion;
        ult.descripcion = '';
      }
      if (!ult.descripcion) ult.descripcion = extra;
      else if (ult.descripcion.length < 160) ult.descripcion += ' ' + extra;
    }
  }
  // Formato de números del documento: chileno (1.234,5) o inglés (1,234.5).
  // Se elige el que hace que cantidad × precio = total en más líneas.
  const cuadra = (l, ingles) => {
    const val = (t) => candidatos(t, ingles)[0];
    const c = val(l.crudo.cantidad), p = val(l.crudo.precio), t = val(l.crudo.total);
    const d = val(l.crudo.descuento) || 0;
    return c !== undefined && p !== undefined && t !== undefined && (cerca(c * p * (1 - d / 100), t) || cerca(c * p, t));
  };
  const preferirIngles = lineas.filter((l) => cuadra(l, true)).length > lineas.filter((l) => cuadra(l, false)).length;
  for (const l of lineas) {
    const n = resolverNumeros(l.crudo, preferirIngles);
    Object.assign(l, {
      cantidad: n.cantidad,
      precio: n.precio,
      descuento: n.descuento || 0,
      totalPdf: n.total,
      verificado: n.verificado,
    });
    delete l.crudo;
  }

  const validas = lineas.filter((l) => (l.descripcion || l.codigo) && l.cantidad);

  // Facturas con copia "cedible": páginas con exactamente las mismas líneas que otra anterior
  const firma = (ls) => JSON.stringify(ls.map((l) => [l.codigo, l.cantidad, l.precio]));
  const porPagina = new Map();
  for (const l of validas) {
    if (!porPagina.has(l.pagina)) porPagina.set(l.pagina, []);
    porPagina.get(l.pagina).push(l);
  }
  const vistas = new Set();
  const repetidas = [];
  for (const [pag, ls] of porPagina) {
    const f = firma(ls);
    if (vistas.has(f)) repetidas.push(pag);
    else vistas.add(f);
  }
  return {
    lineas: validas.filter((l) => !repetidas.includes(l.pagina)),
    paginasRepetidas: repetidas,
    preferirIngles,
  };
}

function limpiarCodigo(c) {
  const t = String(c || '').trim();
  return t === '-' ? '' : t;
}

/* ---------- Cabecera ---------- */

const normRut = (r) => r.replace(/[.\s]/g, '').toUpperCase();
const RE_RUT = /(?:\b(\d{1,2}\.\d{3}\.\d{3})|(?<=R\.?U\.?T\.?\s*(?:N[°º]\s*)?:?\s*)(\d{7,8}))\s*-\s*([\dkK])\b/gi;
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

function fechaIso(d, m, a) {
  const anio = a.length === 2 ? 2000 + Number(a) : Number(a);
  const mes = Number(m), dia = Number(d);
  if (!(mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31)) return '';
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

function buscarFecha(texto) {
  let m = texto.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/);
  if (m) return fechaIso(m[1], m[2], m[3]);
  m = normalizarTexto(texto).match(/\b(\d{1,2}) DE ([A-Z]+) (?:DE |DEL )?(\d{4})\b/);
  if (m && MESES[m[2].toLowerCase()]) return fechaIso(m[1], MESES[m[2].toLowerCase()], m[3]);
  return '';
}

function detectarTipo(texto) {
  const t = normalizarTexto(texto);
  const tipos = [
    ['orden_compra', /ORDEN DE COMPRA|PURCHASE ORDER/],
    ['factura', /FACTURA/],
    ['nota_venta', /NOTA DE VENTA/],
    ['cotizacion', /COTIZACION|PRESUPUESTO/],
  ];
  let mejor = ['documento', Infinity];
  for (const [tipo, re] of tipos) {
    const i = t.search(re);
    if (i !== -1 && i < mejor[1]) mejor = [tipo, i];
  }
  return mejor[0];
}

const ETIQUETAS_TIPO = /ORDEN DE COMPRA|COTIZACION|FACTURA|NOTA DE VENTA|PRESUPUESTO/;

function buscarNumero(filas) {
  const textos = filas.map((f) => f.celdas.map((c) => c.texto).join(' | '));
  const reNum = /(?:N[°ºo]\.?|NRO\.?|NUMERO(?: DE [A-Z]+)?)\s*:?\s*\|?\s*([A-Z]{0,4}-?\d[\d-]{1,})/;
  for (let i = 0; i < textos.length; i++) {
    const t = normalizarTexto(textos[i]);
    if (!ETIQUETAS_TIPO.test(t) || /R\.?U\.?T/.test(t)) continue;
    // 1) "ORDEN DE COMPRA N° 1447", "Número de Cotización: 00787406", "Nº de Cotización | 144389240"
    let m = t.match(reNum);
    if (m) return m[1];
    // 2) "Cotización | 303583": número solo en otra celda de la misma fila
    const celdaNum = filas[i].celdas.slice(1).find((c) => /^\d{3,}$/.test(c.texto.trim()));
    if (celdaNum) return celdaNum.texto.trim();
    // 3) En las 2 filas siguientes (ej. "FACTURA ELECTRONICA" y abajo "Nº15890")
    for (const sig of textos.slice(i + 1, i + 3)) {
      m = normalizarTexto(sig).match(reNum);
      if (m && !/R\.?U\.?T/.test(normalizarTexto(sig))) return m[1];
      if (/^\d{5,}$/.test(sig.trim())) return sig.trim();
    }
  }
  return '';
}

function esNuestraEmpresa(texto, empresa) {
  const t = normalizarTexto(texto).replace(/[^A-Z]/g, '');
  const nombre = normalizarTexto(empresa?.nombre || '').replace(/[^A-Z]/g, '');
  return t.includes('PROWINDOWS') || (nombre.length > 5 && t.includes(nombre));
}

const SUFIJO_EMPRESA = /\b(LTDA|LIMITADA|SPA|S\.?A\.?|E\.?I\.?R\.?L\.?|S\.?P\.?A\.?)\b\.?/i;
const valorDeEtiqueta = (texto, re) => texto.replace(re, '').replace(/^[\s:|]+/, '').trim();

function buscarProveedor(filas, empresa) {
  const rutEmpresa = normRut(empresa?.rut || RUT_PROWINDOWS);
  const textos = filas.map((f) => f.celdas.map((c) => c.texto).join(' | '));
  const prov = { nombre: '', rut: '', contacto: '', telefono: '' };

  // a) "Señores X" / "Señor(es): X" cuando X no es Prowindows (órdenes de compra propias)
  for (const t of textos) {
    const m = t.match(/^SE[ÑN]OR(?:ES|\(ES\))?\s*:?\s*\|?\s*(.+)$/i);
    if (m && !esNuestraEmpresa(m[1], empresa)) {
      prov.nombre = m[1].split(' | ')[0].trim();
      break;
    }
  }

  // b) RUT distinto al de Prowindows, y el nombre en las filas vecinas
  const pareceNombre = (t) =>
    t && t.length >= 4 && t.length < 90 && /[A-Za-zÁÉÍÓÚÑ]{3}/.test(t) &&
    !/\d{1,2}\.\d{3}\.\d{3}/.test(t) &&
    !/^(giro|direcci|r\.?u\.?t|fono|tel|fax|e-?mail|correo|www|banco|cuenta|cta|fecha|p[aá]gina)/i.test(t) &&
    !/(FACTURA|COTIZACI|ORDEN DE|GU[IÍ]A|NOTA DE|ELECTR[OÓ]NICA)/i.test(t) &&
    !esNuestraEmpresa(t, empresa);

  for (let i = 0; i < filas.length && !prov.rut; i++) {
    for (const celda of filas[i].celdas) {
      RE_RUT.lastIndex = 0;
      const m = RE_RUT.exec(celda.texto);
      if (!m) continue;
      const rut = `${m[1] || m[2]}-${m[3].toUpperCase()}`;
      if (normRut(rut) === rutEmpresa) continue;
      prov.rut = rut;
      if (!prov.nombre) {
        const otras = [i - 1, i + 1, i - 2, i + 2].filter((k) => k >= 0 && k < filas.length);
        // Primero celdas alineadas con el RUT (mismo bloque), luego la primera celda de cada fila vecina
        const alineadas = otras.flatMap((k) => filas[k].celdas.filter((c) => Math.abs(c.x - celda.x) < 60).map((c) => c.texto));
        const primeras = otras.map((k) => filas[k].celdas[0]?.texto);
        const mismaCelda = celda.texto.replace(RE_RUT, '').replace(/R\.?U\.?T\.?\s*(N[°º])?\s*:?/i, '').trim();
        const opciones = [mismaCelda, ...alineadas, ...primeras].filter(pareceNombre);
        const nombre = opciones.find((t) => SUFIJO_EMPRESA.test(t)) || opciones[0];
        if (nombre) prov.nombre = nombre.replace(/^(raz[oó]n social|nombre)\s*:?\s*/i, '');
      }
      break;
    }
  }
  RE_RUT.lastIndex = 0;

  // c) Primera fila con sufijo de empresa (LTDA, SPA, S.A.) que no sea Prowindows
  if (!prov.nombre) {
    const t = textos.find((x) => SUFIJO_EMPRESA.test(x) && !esNuestraEmpresa(x, empresa) && x.length < 90);
    if (t) prov.nombre = t.split(' | ').find((c) => SUFIJO_EMPRESA.test(c)) || '';
  }

  // d) Dominio del correo del proveedor (ej. ventas@wurth.cl -> WURTH)
  if (!prov.nombre) {
    const correos = [...textos.join(' ').matchAll(/[\w.+-]+@([\w-]+)\.[\w.]+/g)].map((m) => m[1].toLowerCase());
    const dominio = correos.find((d) => !/^(gmail|hotmail|outlook|yahoo|live|icloud|prowindows|prowindowslimitada)$/.test(d));
    if (dominio) prov.nombre = dominio.toUpperCase();
  }

  for (const t of textos) {
    if (!prov.contacto) {
      const m = t.match(/^(Atenci[oó]n|Vendedor|Contacto|Comprador)\s*(?::|\s\||\s)\s*\|?\s*([A-Za-zÁÉÍÓÚÑáéíóúñ .]{4,})$/i);
      if (m) prov.contacto = m[2].trim();
    }
    if (!prov.telefono) {
      const m = t.match(/^Tel[eé]fono\s*:?\s*\|?\s*([+\d][\d+ ()-]{6,})/i);
      if (m && !esNuestraEmpresa(t, empresa)) prov.telefono = m[1].trim();
    }
  }
  prov.nombre = prov.nombre.replace(/\s*\|.*$/, '').replace(/[.,;:]+$/, '').trim();
  return prov;
}

/** Neto, IVA y total impresos en el documento (para verificar). */
function buscarTotales(filas) {
  const res = {};
  for (const f of filas) {
    const etiqueta = normalizarTexto(f.celdas[0]?.texto || '');
    const nums = f.celdas.map((c) => c.texto).filter(esNumero);
    if (!nums.length) continue;
    const valor = nums[nums.length - 1];
    if (/^(I\.? ?V\.? ?A|IMPUESTOS?)\b|SALES TAX|\bTAX\b/.test(etiqueta)) {
      if (res.iva === undefined) res.iva = valor;
    } else if (/^(TOTAL NETO|MONTO NETO|NETO|SUB ?TOTAL)\b/.test(etiqueta)) {
      if (res.neto === undefined) res.neto = valor;
    } else if (/^(VALOR )?TOTAL\b/.test(etiqueta) && res.total === undefined) res.total = valor;
  }
  return res;
}

/* ---------- Principal ---------- */

function interpretarOc({ filas, paginas }, empresa) {
  const textoCompleto = filas.map((f) => f.celdas.map((c) => c.texto).join(' ')).join('\n');
  const avisos = [];

  if (!textoCompleto.trim()) {
    return {
      tipo: 'documento', numero: '', fecha: '', proveedor: {}, lineas: [], totalesPdf: {}, paginas,
      avisos: ['El PDF no tiene texto (parece escaneado o una imagen). Hay que ingresar las líneas a mano.'],
    };
  }

  const tipo = detectarTipo(textoCompleto.slice(0, 1500));
  const numero = buscarNumero(filas);
  const filaFecha = filas.find((f) => /fecha/i.test(f.celdas.map((c) => c.texto).join(' ')) && buscarFecha(f.celdas.map((c) => c.texto).join(' ')));
  const fecha = filaFecha ? buscarFecha(filaFecha.celdas.map((c) => c.texto).join(' ')) : buscarFecha(textoCompleto);
  const proveedor = buscarProveedor(filas, empresa);
  const { lineas, paginasRepetidas } = extraerLineas(filas);
  if (paginasRepetidas.length) avisos.push(`Se ignoró la copia repetida de la página ${paginasRepetidas.join(', ')}.`);
  const totales = buscarTotales(filas);

  // Verificar el neto calculado contra el impreso en el PDF
  const netoCalculado = Math.round(lineas.reduce((s, l) => s + (l.cantidad || 0) * (l.precio || 0) * (1 - (l.descuento || 0) / 100), 0));
  const totalesPdf = {};
  for (const k of ['neto', 'iva', 'total']) {
    if (totales[k] === undefined) continue;
    const cs = candidatos(totales[k]);
    const esperado = k === 'neto' ? netoCalculado : k === 'iva' ? netoCalculado * 0.19 : netoCalculado * 1.19;
    totalesPdf[k] = cs.reduce((m, c) => (Math.abs(c - esperado) < Math.abs(m - esperado) ? c : m), cs[0]);
  }
  if (!lineas.length) avisos.push('No se reconoció la tabla de productos. Revisa el PDF e ingresa las líneas a mano.');
  else if (totalesPdf.neto !== undefined && !cerca(netoCalculado, totalesPdf.neto)) {
    avisos.push(`El neto calculado ($${netoCalculado.toLocaleString('es-CL')}) no coincide con el del PDF ($${totalesPdf.neto.toLocaleString('es-CL')}). Revisa las líneas.`);
  }
  const sinVerificar = lineas.filter((l) => !l.verificado && l.totalPdf !== undefined).length;
  if (sinVerificar) avisos.push(`${sinVerificar} línea(s) donde cantidad × precio no da el total del PDF.`);
  if (!proveedor.nombre) avisos.push('No se encontró el nombre del proveedor.');
  if (paginas > 20) avisos.push('Solo se leyeron las primeras 20 páginas.');

  return {
    tipo,
    numero,
    fecha,
    proveedor,
    lineas: lineas.map(({ verificado, pagina, ...l }) => l),
    totalesPdf,
    netoCalculado,
    paginas,
    avisos,
  };
}

module.exports = { interpretarOc, candidatos, resolverNumeros, tipoColumna };
