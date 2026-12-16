'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { interpretarOc, candidatos, tipoColumna } = require('../lib/interpretarOc');

const EMPRESA = { nombre: 'Prowindows Limitada', rut: '78.012.354-0' };

/** Arma filas como las que entrega lib/leerPdf.js: [[x, texto], ...] por fila. */
function filas(def, pagina = 1) {
  return def.map((celdas, i) => ({
    pagina,
    y: 800 - i * 12,
    celdas: celdas.map(([x, texto]) => ({ x, x2: x + texto.length * 5, texto })),
  }));
}

test('clasifica encabezados de columnas', () => {
  assert.equal(tipoColumna('Descripción'), 'descripcion');
  assert.equal(tipoColumna('%Desc.'), 'descuento');
  assert.equal(tipoColumna('Valor Unitario'), 'precio');
  assert.equal(tipoColumna('Valor UN'), 'precio');
  assert.equal(tipoColumna('Precio. Total.'), 'total');
  assert.equal(tipoColumna('Neto Final'), 'total');
  assert.equal(tipoColumna('Cantidad/Unidad'), 'cantidad');
  assert.equal(tipoColumna('SKU'), 'codigo');
  assert.equal(tipoColumna('Denominación'), 'descripcion');
});

test('candidatos numéricos chilenos e ingleses', () => {
  assert.deepEqual(candidatos('CLP 3.638'), [3638, 3.638]);
  assert.deepEqual(candidatos('7,130'), [7.13, 7130]);
  assert.deepEqual(candidatos('100.'), [100]);
  assert.deepEqual(candidatos('7.283,80'), [7283.8]);
});

test('cotización con formato chileno, proveedor sin RUT y totales', () => {
  const r = interpretarOc(
    {
      paginas: 1,
      filas: filas([
        [[47, 'Cotización'], [180, 'N°: 37991']],
        [[29, 'Ferretería Ejemplo Ltda.']],
        [[23, 'SEÑOR(ES):'], [82, 'PRO WINDOWS LIMITADA'], [366, 'FECHA EMISIÓN:'], [476, '21/10/2026']],
        [[23, 'RUT:'], [82, '78.012.354-0']],
        [[49, 'SKU'], [84, 'Descripción'], [359, 'Valor Unitario'], [428, 'Cantidad'], [496, 'Subtotal']],
        [[38, 'AB0001'], [183, 'Conector 180°'], [371, '$ 3.900'], [441, '8'], [523, '$ 31.200']],
        [[38, 'AB0002'], [186, 'Conector 90°'], [371, '$ 4.100'], [441, '2'], [527, '$ 8.200']],
        [[19, 'Observaciones:']],
        [[370, 'NETO($)'], [487, '$ 39.400']],
        [[371, 'I.V.A(19%)'], [492, '$ 7.486']],
        [[371, 'TOTAL'], [487, '$ 46.886']],
      ]),
    },
    EMPRESA
  );
  assert.equal(r.tipo, 'cotizacion');
  assert.equal(r.numero, '37991');
  assert.equal(r.fecha, '2026-10-21');
  assert.equal(r.proveedor.nombre, 'Ferretería Ejemplo Ltda');
  assert.deepEqual(
    r.lineas.map((l) => [l.codigo, l.descripcion, l.cantidad, l.precio]),
    [['AB0001', 'Conector 180°', 8, 3900], ['AB0002', 'Conector 90°', 2, 4100]]
  );
  assert.deepEqual(r.totalesPdf, { neto: 39400, iva: 7486, total: 46886 });
  assert.equal(r.netoCalculado, 39400);
  assert.deepEqual(r.avisos, []);
});

test('formato inglés (1,000. y 7,130), código y descripción en la misma celda', () => {
  const r = interpretarOc(
    {
      paginas: 1,
      filas: filas([
        [[165, 'FIJACIONES EJEMPLO S.A.']],
        [[165, '99.530.740-5']],
        [[356, 'Cotización'], [465, '303583']],
        [[29, 'Cantidad'], [102, 'Código'], [255, 'Descripción'], [397, 'Precio Unitario'], [484, 'Total']],
        [[38, '100.'], [70, '1AMT0600 TORNILLO PVC-CONCRE 60MM AKI']],
        [[38, '1,000.'], [70, 'TOV610'], [165, 'TORN. DRYWALL #6']],
        [[395, 'SubTotal'], [501, '12,830']],
      ]).map((f, i) => {
        // precio y total de la primera línea en otras celdas
        if (i === 4) f.celdas.push({ x: 434, x2: 456, texto: '71.30' }, { x: 506, x2: 530, texto: '7,130' });
        if (i === 5) f.celdas.push({ x: 439, x2: 456, texto: '5.70' }, { x: 506, x2: 530, texto: '5,700' });
        return f;
      }),
    },
    EMPRESA
  );
  assert.equal(r.proveedor.nombre, 'FIJACIONES EJEMPLO S.A');
  assert.equal(r.proveedor.rut, '99.530.740-5');
  assert.deepEqual(
    r.lineas.map((l) => [l.codigo, l.descripcion, l.cantidad, l.precio]),
    [['1AMT0600', 'TORNILLO PVC-CONCRE 60MM AKI', 100, 71.3], ['TOV610', 'TORN. DRYWALL #6', 1000, 5.7]]
  );
  assert.equal(r.totalesPdf.neto, 12830);
  assert.equal(r.netoCalculado, 12830);
});

test('factura con copia cedible: ignora la página repetida', () => {
  const pagina = (n) =>
    filas(
      [
        [[406, 'R.U.T.:14.310.654- 3']],
        [[172, 'JUAN PEREZ SOTO'], [390, 'FACTURA ELECTRONICA']],
        [[437, 'Nº15890']],
        [[92, 'Codigo'], [206, 'Descripcion'], [337, 'Cantidad'], [391, 'Precio'], [454, '%Desc.'], [508, 'Valor']],
        [[83, '-'], [133, 'AGUA DESMINERALIZADA'], [340, '800'], [408, '150'], [502, '120.000']],
        [[440, 'MONTO NETO'], [518, '120.000']],
      ],
      n
    );
  const r = interpretarOc({ paginas: 2, filas: [...pagina(1), ...pagina(2)] }, EMPRESA);
  assert.equal(r.tipo, 'factura');
  assert.equal(r.numero, '15890');
  assert.equal(r.proveedor.rut, '14.310.654-3');
  assert.equal(r.proveedor.nombre, 'JUAN PEREZ SOTO');
  assert.equal(r.lineas.length, 1);
  assert.match(r.avisos.join(), /copia repetida/);
});

test('PDF sin texto (escaneado)', () => {
  const r = interpretarOc({ paginas: 1, filas: [] }, EMPRESA);
  assert.equal(r.lineas.length, 0);
  assert.match(r.avisos[0], /escaneado/);
});
