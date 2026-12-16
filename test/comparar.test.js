'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compararOrdenes, parseNumero } = require('../lib/comparar');

test('parseNumero acepta formatos latinos e ingleses', () => {
  assert.equal(parseNumero('1.234,56'), 1234.56);
  assert.equal(parseNumero('1,234.56'), 1234.56);
  assert.equal(parseNumero('12,5'), 12.5);
  assert.equal(parseNumero('$ 1.500.000'), 1500000);
  assert.equal(parseNumero('10'), 10);
  assert.equal(parseNumero('1.000'), 1000);
  assert.equal(parseNumero('12.5'), 12.5);
  assert.equal(parseNumero('0.750'), 0.75);
  assert.ok(Number.isNaN(parseNumero('abc')));
});

test('órdenes iguales coinciden', () => {
  const lineas = [
    { codigo: 'A1', descripcion: 'Tornillo', cantidad: '10', precio: '2,5' },
    { codigo: 'B2', descripcion: 'Tuerca', cantidad: '5', precio: '1' },
  ];
  const r = compararOrdenes(lineas, [...lineas].reverse());
  assert.equal(r.resumen.coincide, true);
  assert.equal(r.resumen.ok, 2);
  assert.equal(r.resumen.totalEnviada, 30);
});

test('detecta diferencias de cantidad, precio y líneas faltantes', () => {
  const enviada = [
    { codigo: 'A1', descripcion: 'Tornillo', cantidad: 10, precio: 2.5 },
    { codigo: 'B2', descripcion: 'Tuerca', cantidad: 5, precio: 1 },
    { codigo: 'C3', descripcion: 'Arandela', cantidad: 1, precio: 1 },
  ];
  const generada = [
    { codigo: 'a1 ', descripcion: 'Tornillo', cantidad: 12, precio: 2.5 },
    { codigo: 'B2', descripcion: 'Tuerca hex', cantidad: 5, precio: 1.2 },
    { codigo: 'D4', descripcion: 'Clavo', cantidad: 3, precio: 1 },
  ];
  const r = compararOrdenes(enviada, generada);
  const porCodigo = Object.fromEntries(r.lineas.map((l) => [l.codigo.trim().toUpperCase(), l]));

  assert.equal(r.resumen.coincide, false);
  assert.equal(porCodigo.A1.estado, 'diferencia');
  assert.deepEqual(porCodigo.A1.campos.map((c) => c.campo), ['cantidad', 'total']);
  assert.equal(porCodigo.B2.estado, 'diferencia');
  assert.ok(porCodigo.B2.campos.some((c) => c.campo === 'precio'));
  assert.equal(porCodigo.B2.avisos.length, 1);
  assert.equal(porCodigo.C3.estado, 'solo_enviada');
  assert.equal(porCodigo.D4.estado, 'solo_generada');
  // A1 +5, B2 +1, D4 +3, C3 -1
  assert.equal(r.resumen.diferenciaTotal, 8);
});

test('ignora filas vacías y reporta valores inválidos', () => {
  const r = compararOrdenes(
    [{ codigo: '', descripcion: '', cantidad: '', precio: '' }, { codigo: 'X', cantidad: 'dos', precio: 1 }],
    [{ codigo: 'X', cantidad: 2, precio: 1 }]
  );
  assert.equal(r.resumen.lineasEnviada, 1);
  assert.equal(r.errores.length, 1);
  assert.match(r.errores[0], /cantidad inválida/);
});

test('códigos repetidos se emparejan en orden', () => {
  const r = compararOrdenes(
    [{ codigo: 'A', cantidad: 1, precio: 1 }, { codigo: 'A', cantidad: 2, precio: 1 }],
    [{ codigo: 'A', cantidad: 1, precio: 1 }]
  );
  assert.equal(r.resumen.ok, 1);
  assert.equal(r.resumen.soloEnviada, 1);
});
