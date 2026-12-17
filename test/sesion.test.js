'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = 'x'.repeat(40);
process.env.ADMIN_EMAILS = 'cristian';
const s = require('../lib/sesion');

test('usuario corto se completa con el dominio', () => {
  assert.equal(s.normalizarUsuario(' Yanina '), 'yanina@prowindows.local');
  assert.equal(s.normalizarUsuario('a@b.cl'), 'a@b.cl');
});

test('token firmado: válido, rol según ADMIN_EMAILS y rechaza alterados', () => {
  const t = s.crearToken({ id: '1', email: 'cristian@prowindows.local', nombre: 'cristian' });
  assert.equal(s.verificar(t).rol, 'admin');
  const u = s.crearToken({ id: '2', email: 'yanina@prowindows.local', nombre: 'yanina' });
  assert.equal(s.verificar(u).rol, 'usuario');
  assert.equal(s.verificar(u + 'x'), null);
  assert.equal(s.verificar(u.split('.')[0] + '.' + t.split('.')[1]), null);
});
