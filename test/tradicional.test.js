'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calcularTotales, construirTradicional, siguienteNumero } = require('../lib/tradicional');

test('calcula neto, IVA 19% y total con descuento', () => {
  const r = calcularTotales([
    { codigo: 'P1', descripcion: 'Perfil PVC', cantidad: '10', precio: '1.000', descuento: '10' },
    { codigo: 'V1', descripcion: 'Vidrio', cantidad: '2', precio: '2.500,5' },
    { codigo: '', descripcion: '', cantidad: '', precio: '' },
  ]);
  assert.equal(r.lineas.length, 2);
  assert.equal(r.lineas[0].total, 9000);
  assert.equal(r.lineas[1].total, 5001);
  assert.equal(r.neto, 14001);
  assert.equal(r.iva, 2660); // 14001 * 0,19 = 2660,19
  assert.equal(r.total, 16661);
});

test('exento de IVA', () => {
  const r = calcularTotales([{ descripcion: 'Servicio', cantidad: 1, precio: 1000 }], false);
  assert.equal(r.iva, 0);
  assert.equal(r.total, 1000);
});

test('valida datos obligatorios y líneas inválidas', () => {
  assert.throws(() => construirTradicional({ proveedor: { nombre: 'X' }, lineas: [] }), /número de orden/);
  assert.throws(() => construirTradicional({ numero: '1', lineas: [] }), /proveedor/);
  assert.throws(() => construirTradicional({ numero: '1', proveedor: { nombre: 'X' }, lineas: [] }), /no tiene líneas/);
  assert.throws(
    () => construirTradicional({ numero: '1', proveedor: { nombre: 'X' }, lineas: [{ descripcion: 'a', cantidad: 'x', precio: 1 }] }),
    /cantidad inválida/
  );
  assert.throws(
    () => construirTradicional({ numero: '1', proveedor: { nombre: 'X' }, lineas: [{ descripcion: 'a', cantidad: 1, precio: 1, descuento: 150 }] }),
    /descuento inválido/
  );
});

test('siguiente número correlativo', () => {
  assert.equal(siguienteNumero([]), '1');
  assert.equal(siguienteNumero([{ numero: '105' }, { numero: 'OC-120' }, { numero: '99' }]), '121');
});
