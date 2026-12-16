'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { aCampos, desdeCampos } = require('../lib/almacenFirestore');
const { filtrar, textoTradicional } = require('../lib/filtros');

test('conversión a formato Firestore y de vuelta', () => {
  const orden = {
    numero: '12',
    total: 448446,
    precio: 12.5,
    afectoIva: true,
    nada: null,
    vacia: [],
    proveedor: { nombre: 'Vidrios del Sur', rut: '76.543.210-K' },
    lineas: [{ codigo: 'P-1', cantidad: 2, precio: 8990.5 }],
  };
  const campos = aCampos(orden);
  assert.deepEqual(campos.total, { integerValue: '448446' });
  assert.deepEqual(campos.precio, { doubleValue: 12.5 });
  assert.deepEqual(campos.vacia, { arrayValue: {} });
  assert.deepEqual(desdeCampos(campos), orden);
});

test('filtra por texto (sin acentos, en cualquier orden), producto, fecha y estado', () => {
  const lista = [
    { numero: '1', fecha: '2026-12-01', estado: 'emitida', proveedor: { nombre: 'Vidrios del Sur' }, lineas: [{ codigo: 'V-4MM', descripcion: 'Vidrio incoloro' }] },
    { numero: '2', fecha: '2026-12-16', estado: 'borrador', proveedor: { nombre: 'Perfiles Ñuñoa' }, lineas: [{ codigo: 'P-100', descripcion: 'Perfil PVC' }] },
    { numero: '3', fecha: '', estado: 'borrador', proveedor: { nombre: 'Sin fecha' }, lineas: [] },
  ];
  const nums = (f) => filtrar(lista, f, textoTradicional).map((o) => o.numero);
  assert.deepEqual(nums({ q: 'nunoa' }), ['2']);
  assert.deepEqual(nums({ q: 'pvc perfil' }), ['2']);
  assert.deepEqual(nums({ q: 'v-4mm' }), ['1']);
  assert.deepEqual(nums({ desde: '2026-12-16', hasta: '2026-12-16' }), ['2']);
  assert.deepEqual(nums({ hasta: '2026-12-10' }), ['1']);
  assert.deepEqual(nums({ estado: 'borrador' }), ['2', '3']);
  assert.deepEqual(nums({}), ['1', '2', '3']);
});
