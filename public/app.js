'use strict';

const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

const fmtMonto = new Intl.NumberFormat('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtCant = new Intl.NumberFormat('es', { maximumFractionDigits: 3 });

const estado = {
  idActual: null,
  ultimaComparacion: null,
  ladoPegar: null,
};

const ETIQUETAS = {
  ok: 'OK',
  diferencia: 'Diferencia',
  solo_enviada: 'Falta en mi programa',
  solo_generada: 'No viene en la enviada',
};

/* ---------- Números (misma lógica que el servidor) ---------- */
function parseNumero(valor) {
  let s = String(valor ?? '').trim().replace(/[\s$€]/g, '');
  if (s === '') return NaN;
  const coma = s.includes(','), punto = s.includes('.');
  if (coma && punto) {
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (coma) {
    const p = s.split(',');
    s = p.length > 2 ? p.join('') : s.replace(',', '.');
  } else if (punto) {
    const p = s.split('.');
    // "1.234.567" o "1.000" -> miles (convención chilena); "12.5" -> decimal
    if (p.length > 2 || /^-?[1-9]\d{0,2}\.\d{3}$/.test(s)) s = p.join('');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

const monto = (n) => (n === null || n === undefined || Number.isNaN(n) ? '' : fmtMonto.format(n));
const cant = (n) => (n === null || n === undefined || Number.isNaN(n) ? '' : fmtCant.format(n));

/* ---------- Tablas de líneas ---------- */
function panel(lado) {
  return $(`section[data-lado="${lado}"]`);
}

function agregarFila(lado, datos = {}) {
  const tbody = $('tbody', panel(lado));
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><input data-campo="codigo"></td>
    <td><input data-campo="descripcion"></td>
    <td><input data-campo="cantidad" class="num" inputmode="decimal"></td>
    <td><input data-campo="precio" class="num" inputmode="decimal"></td>
    <td class="num" data-subtotal></td>
    <td><button class="btn-x" title="Quitar línea" aria-label="Quitar línea">×</button></td>`;
  for (const campo of ['codigo', 'descripcion', 'cantidad', 'precio']) {
    const v = datos[campo];
    $(`[data-campo="${campo}"]`, tr).value =
      v === undefined || v === null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : v;
  }
  tbody.appendChild(tr);
  recalcular(lado);
  return tr;
}

function leerLineas(lado) {
  return $$('tbody tr', panel(lado)).map((tr) => ({
    codigo: $('[data-campo="codigo"]', tr).value,
    descripcion: $('[data-campo="descripcion"]', tr).value,
    cantidad: $('[data-campo="cantidad"]', tr).value,
    precio: $('[data-campo="precio"]', tr).value,
  }));
}

function cargarLineas(lado, lineas) {
  $('tbody', panel(lado)).innerHTML = '';
  (lineas || []).forEach((l) => agregarFila(lado, l));
  if (!lineas || !lineas.length) agregarFila(lado);
}

function recalcular(lado) {
  let total = 0;
  for (const tr of $$('tbody tr', panel(lado))) {
    const inCant = $('[data-campo="cantidad"]', tr);
    const inPrecio = $('[data-campo="precio"]', tr);
    const c = parseNumero(inCant.value);
    const p = parseNumero(inPrecio.value);
    inCant.classList.toggle('invalido', inCant.value.trim() !== '' && Number.isNaN(c));
    inPrecio.classList.toggle('invalido', inPrecio.value.trim() !== '' && Number.isNaN(p));
    const sub = !Number.isNaN(c) && !Number.isNaN(p) ? Math.round(c * p * 100) / 100 : NaN;
    $('[data-subtotal]', tr).textContent = monto(sub);
    if (!Number.isNaN(sub)) total += sub;
  }
  $('[data-total]', panel(lado)).textContent = monto(total);
}

/* ---------- Pegar / importar ---------- */
function detectarSeparador(texto) {
  const linea = texto.split(/\r?\n/).find((l) => l.trim()) || '';
  if (linea.includes('\t')) return '\t';
  if (linea.includes(';')) return ';';
  return ',';
}

function partirLineaCSV(linea, sep) {
  const res = [];
  let actual = '', comillas = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i];
    if (ch === '"') {
      if (comillas && linea[i + 1] === '"') { actual += '"'; i++; }
      else comillas = !comillas;
    } else if (ch === sep && !comillas) {
      res.push(actual); actual = '';
    } else {
      actual += ch;
    }
  }
  res.push(actual);
  return res.map((s) => s.trim());
}

function parsearTexto(texto) {
  const sep = detectarSeparador(texto);
  const filas = texto.split(/\r?\n/).filter((l) => l.trim()).map((l) => partirLineaCSV(l, sep));
  const lineas = filas.map(([codigo = '', descripcion = '', cantidad = '', precio = '']) => ({
    codigo, descripcion, cantidad, precio,
  }));
  // Ignorar encabezado si la cantidad de la primera fila no es un número
  if (lineas.length && Number.isNaN(parseNumero(lineas[0].cantidad))) lineas.shift();
  return lineas;
}

function agregarDesdeTexto(lado, texto, reemplazar) {
  const lineas = parsearTexto(texto);
  if (!lineas.length) return mostrarMensaje('No se encontraron líneas para agregar', 'error');
  if (reemplazar) $('tbody', panel(lado)).innerHTML = '';
  else quitarFilasVacias(lado);
  lineas.forEach((l) => agregarFila(lado, l));
  mostrarMensaje(`${lineas.length} línea(s) agregada(s) a la OC ${lado}`, 'ok');
}

function quitarFilasVacias(lado) {
  for (const tr of $$('tbody tr', panel(lado))) {
    if ($$('input', tr).every((i) => !i.value.trim())) tr.remove();
  }
}

/* ---------- PDF ---------- */
/** Envía el PDF al servidor y devuelve lo interpretado (cabecera, líneas y avisos). */
async function leerPdf(archivo) {
  if (!/\.pdf$/i.test(archivo.name) && archivo.type !== 'application/pdf') {
    throw new Error('El archivo no es un PDF');
  }
  const res = await fetch('/api/pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf' },
    body: archivo,
  });
  if (res.status === 401) return irALogin();
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(datos.error || `Error ${res.status} al leer el PDF`);
  return datos;
}

/* ---------- API ---------- */
async function api(metodo, ruta, body) {
  const res = await fetch(ruta, {
    method: metodo,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) return irALogin();
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(datos.error || `Error ${res.status}`), { datos, status: res.status });
  return datos;
}

/* ---------- Sesión ---------- */
/** Sin sesión (o vencida): a la pantalla de login. La promesa queda pendiente mientras se recarga. */
function irALogin() {
  location.replace('/login.html');
  return new Promise(() => {});
}

/** Muestra el usuario, el botón Salir y oculta "Mi empresa" a quien no es administrador. */
async function mostrarUsuario() {
  const yo = await api('GET', '/api/yo');
  $('#usuario-nombre').textContent = yo.nombre;
  $('#usuario').hidden = false;
  $('#btn-empresa').hidden = yo.rol !== 'admin';
  $('#btn-salir').addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    location.replace('/login.html');
  });
}

function datosFormulario() {
  return {
    numero: $('#numero').value,
    contraparte: $('#contraparte').value,
    fecha: $('#fecha').value,
    notas: $('#notas').value,
    enviada: leerLineas('enviada'),
    generada: leerLineas('generada'),
  };
}

/* ---------- Fechas y filtros de búsqueda ---------- */
/** Fecha local (no UTC) en formato AAAA-MM-DD. */
function fechaHoy(d = new Date()) {
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

/** Arma la query (?q=&desde=&hasta=&estado=) a partir de los filtros con el prefijo dado. */
function parametrosFiltro(prefijo) {
  const p = new URLSearchParams();
  const q = $(`#${prefijo}buscar`).value.trim();
  const desde = $(`#${prefijo}desde`).value;
  const hasta = $(`#${prefijo}hasta`).value;
  const est = $(`#${prefijo}filtro-estado`)?.value;
  if (q) p.set('q', q);
  if (desde) p.set('desde', desde);
  if (hasta) p.set('hasta', hasta);
  if (est) p.set('estado', est);
  const s = p.toString();
  return s ? '?' + s : '';
}

/** Conecta buscador, rango de fechas y botones Hoy / Este mes / Todo. */
function iniciarFiltros(prefijo, recargar) {
  const caja = $(`[data-filtros="${prefijo}"]`);
  let t;
  const diferido = () => {
    clearTimeout(t);
    t = setTimeout(recargar, 250);
  };
  const marcar = (rango) => $$('.chip', caja).forEach((c) => c.classList.toggle('activa', c.dataset.rango === rango));

  $(`#${prefijo}buscar`).addEventListener('input', diferido);
  for (const id of ['desde', 'hasta']) {
    $(`#${prefijo}${id}`).addEventListener('change', () => {
      marcar(null);
      recargar();
    });
  }
  $(`#${prefijo}filtro-estado`)?.addEventListener('change', recargar);
  caja.addEventListener('click', (ev) => {
    const chip = ev.target.closest('.chip');
    if (!chip) return;
    const hoy = fechaHoy();
    const rangos = { hoy: [hoy, hoy], mes: [hoy.slice(0, 8) + '01', hoy], todo: ['', ''] };
    [$(`#${prefijo}desde`).value, $(`#${prefijo}hasta`).value] = rangos[chip.dataset.rango];
    marcar(chip.dataset.rango);
    recargar();
  });
}

/* ---------- Lista de órdenes ---------- */
async function cargarLista() {
  const ul = $('#lista-ordenes');
  try {
    const ordenes = await api('GET', '/api/ordenes' + parametrosFiltro(''));
    ul.innerHTML = '';
    if (!ordenes.length) {
      ul.innerHTML = '<li class="vacia">No hay órdenes guardadas</li>';
      return;
    }
    for (const o of ordenes) {
      const li = document.createElement('li');
      li.dataset.id = o.id;
      li.classList.toggle('activa', o.id === estado.idActual);
      const info = document.createElement('div');
      const titulo = document.createElement('div');
      titulo.textContent = 'OC ' + o.numero;
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = [o.contraparte, o.fecha].filter(Boolean).join(' · ');
      info.append(titulo, sub);
      const badge = document.createElement('span');
      badge.className = 'badge ' + o.estado;
      badge.textContent = o.estado === 'coincide' ? 'Coincide' : 'Diferencias';
      li.append(info, badge);
      li.addEventListener('click', () => abrirOrden(o.id));
      ul.appendChild(li);
    }
  } catch (err) {
    ul.innerHTML = '';
    mostrarMensaje('No se pudo cargar la lista: ' + err.message, 'error');
  }
}

async function abrirOrden(id) {
  try {
    const o = await api('GET', '/api/ordenes/' + id);
    estado.idActual = o.id;
    $('#titulo-form').textContent = 'OC ' + o.numero;
    $('#numero').value = o.numero;
    $('#contraparte').value = o.contraparte || '';
    $('#fecha').value = o.fecha || '';
    $('#notas').value = o.notas || '';
    cargarLineas('enviada', o.enviada);
    cargarLineas('generada', o.generada);
    $('#btn-eliminar').hidden = estado.puedeEliminar === false;
    mostrarResultado(o.comparacion);
    mostrarMensaje('');
    cargarLista();
  } catch (err) {
    mostrarMensaje(err.message, 'error');
  }
}

function nuevaOrden() {
  estado.idActual = null;
  estado.ultimaComparacion = null;
  $('#titulo-form').textContent = 'Nueva orden';
  for (const id of ['numero', 'contraparte', 'notas']) $('#' + id).value = '';
  $('#fecha').value = fechaHoy();
  cargarLineas('enviada', []);
  cargarLineas('generada', []);
  $('#btn-eliminar').hidden = true;
  $('#resultado').hidden = true;
  mostrarMensaje('');
  cargarLista();
  $('#numero').focus();
}

/* ---------- Resultado ---------- */
function mostrarResultado(comp) {
  estado.ultimaComparacion = comp;
  const r = comp.resumen;
  $('#resultado').hidden = false;

  const ver = $('#veredicto');
  ver.className = 'veredicto ' + (r.coincide ? 'ok' : 'mal');
  ver.textContent = r.coincide
    ? '✔ Las órdenes coinciden'
    : `✖ Las órdenes NO coinciden — diferencia en el total: ${monto(r.diferenciaTotal)}`;

  const tarjetas = [
    ['Líneas OK', r.ok],
    ['Con diferencias', r.conDiferencias],
    ['Faltan en mi programa', r.soloEnviada],
    ['No vienen en la enviada', r.soloGenerada],
    ['Total enviada', monto(r.totalEnviada)],
    ['Total generada', monto(r.totalGenerada)],
  ];
  $('#resumen').innerHTML = '';
  for (const [t, v] of tarjetas) {
    const d = document.createElement('div');
    const s = document.createElement('span');
    s.textContent = t;
    const b = document.createElement('b');
    b.textContent = v;
    d.append(s, b);
    $('#resumen').appendChild(d);
  }

  const ulErr = $('#errores');
  ulErr.innerHTML = '';
  for (const e of comp.errores || []) {
    const li = document.createElement('li');
    li.textContent = e;
    ulErr.appendChild(li);
  }

  pintarTablaResultado();
}

function pintarTablaResultado() {
  const comp = estado.ultimaComparacion;
  if (!comp) return;
  const soloDif = $('#solo-dif').checked;
  const tbody = $('#tabla-resultado');
  tbody.innerHTML = '';

  const orden = { diferencia: 0, solo_enviada: 1, solo_generada: 2, ok: 3 };
  const lineas = [...comp.lineas].sort((a, b) => orden[a.estado] - orden[b.estado]);

  for (const l of lineas) {
    if (soloDif && l.estado === 'ok' && !l.avisos.length) continue;
    const difs = new Set(l.campos.map((c) => c.campo));
    const e = l.enviada || {}, g = l.generada || {};
    const difTotal = (g.total || 0) - (e.total || 0);
    const celdas = [
      [ETIQUETAS[l.estado], ''],
      [l.codigo, ''],
      [l.descripcion, ''],
      [cant(e.cantidad), difs.has('cantidad')],
      [cant(g.cantidad), difs.has('cantidad')],
      [monto(e.precio), difs.has('precio')],
      [monto(g.precio), difs.has('precio')],
      [monto(e.total), difs.has('total')],
      [monto(g.total), difs.has('total')],
      [Math.abs(difTotal) > 0.005 ? monto(difTotal) : '', Math.abs(difTotal) > 0.005],
    ];
    const tr = document.createElement('tr');
    tr.className = l.estado;
    celdas.forEach(([texto, esDif], i) => {
      const td = document.createElement('td');
      td.textContent = texto ?? '';
      if (i >= 3) td.classList.add('num');
      if (esDif === true) td.classList.add('dif');
      if (i === 2 && l.avisos.length) {
        const a = document.createElement('span');
        a.className = 'aviso';
        const otra = l.generada && l.enviada ? `Generada: "${l.generada.descripcion}"` : '';
        a.textContent = '⚠ ' + l.avisos.join(', ') + (otra ? ' — ' + otra : '');
        td.appendChild(a);
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
  if (!tbody.children.length) {
    tbody.innerHTML = '<tr><td colspan="10">No hay líneas que mostrar</td></tr>';
  }
}

function exportarCSV() {
  const comp = estado.ultimaComparacion;
  if (!comp) return;
  const esc = (v) => {
    const s = String(v ?? '');
    return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const num = (n) => (n === undefined || n === null ? '' : String(n).replace('.', ','));
  const filas = [[
    'Estado', 'Código', 'Descripción', 'Cant. enviada', 'Cant. generada',
    'Precio enviado', 'Precio generado', 'Total enviado', 'Total generado', 'Dif. total', 'Avisos',
  ]];
  for (const l of comp.lineas) {
    const e = l.enviada || {}, g = l.generada || {};
    filas.push([
      ETIQUETAS[l.estado], l.codigo, l.descripcion, num(e.cantidad), num(g.cantidad),
      num(e.precio), num(g.precio), num(e.total), num(g.total),
      num(Math.round(((g.total || 0) - (e.total || 0)) * 100) / 100), l.avisos.join(' | '),
    ]);
  }
  const csv = '﻿' + filas.map((f) => f.map(esc).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `comparacion_OC_${($('#numero').value || 'sin_numero').replace(/[^\w-]/g, '_')}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- Mensajes ---------- */
let temporizadorMsg;
function mostrarMensaje(texto, tipo = '') {
  const m = $('#mensaje');
  m.textContent = texto;
  m.className = tipo;
  clearTimeout(temporizadorMsg);
  if (texto && tipo === 'ok') temporizadorMsg = setTimeout(() => (m.textContent = ''), 4000);
}

/* ---------- Eventos ---------- */
function iniciar() {
  mostrarUsuario().catch(() => {});
  for (const lado of ['enviada', 'generada']) {
    const p = panel(lado);
    p.addEventListener('input', (ev) => {
      if (ev.target.matches('.tabla-lineas input')) recalcular(lado);
    });
    p.addEventListener('click', (ev) => {
      const x = ev.target.closest('.btn-x');
      if (x) {
        x.closest('tr').remove();
        if (!$$('tbody tr', p).length) agregarFila(lado);
        recalcular(lado);
        return;
      }
      const accion = ev.target.dataset.accion;
      if (accion === 'agregar') $('input', agregarFila(lado)).focus();
      if (accion === 'pegar') {
        estado.ladoPegar = lado;
        $('#txt-pegar').value = '';
        $('#dlg-pegar').showModal();
      }
      if (accion === 'limpiar' && confirm(`¿Borrar todas las líneas de la OC ${lado}?`)) cargarLineas(lado, []);
    });
    p.addEventListener('change', async (ev) => {
      const accion = ev.target.dataset.accion;
      if (accion !== 'archivo' && accion !== 'pdf') return;
      const archivo = ev.target.files[0];
      ev.target.value = '';
      if (!archivo) return;
      if (accion === 'archivo') return agregarDesdeTexto(lado, await archivo.text(), true);

      mostrarMensaje(`Leyendo ${archivo.name}…`);
      try {
        const r = await leerPdf(archivo);
        if (!r.lineas.length) return mostrarMensaje(r.avisos.join(' '), 'error');
        cargarLineas(lado, r.lineas);
        if (!$('#numero').value.trim() && r.numero) $('#numero').value = r.numero;
        if (!$('#contraparte').value.trim() && r.proveedor?.nombre) $('#contraparte').value = r.proveedor.nombre;
        const extra = r.avisos.length ? ' Revisa: ' + r.avisos.join(' ') : '';
        mostrarMensaje(`${r.lineas.length} línea(s) leídas del PDF en la OC ${lado}.${extra}`, r.avisos.length ? '' : 'ok');
      } catch (err) {
        mostrarMensaje(err.message, 'error');
      }
    });
    // Enter en la última celda agrega una línea nueva
    p.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || !ev.target.matches('.tabla-lineas input')) return;
      ev.preventDefault();
      const tr = ev.target.closest('tr');
      const siguiente = tr.nextElementSibling || agregarFila(lado);
      $(`[data-campo="${ev.target.dataset.campo}"]`, siguiente).focus();
    });
  }

  $('#dlg-pegar').addEventListener('close', () => {
    const destino = estado.ladoPegar;
    estado.ladoPegar = null;
    if ($('#dlg-pegar').returnValue !== 'ok' || !destino) return;
    if (typeof destino === 'function') destino($('#txt-pegar').value, $('#reemplazar').checked);
    else agregarDesdeTexto(destino, $('#txt-pegar').value, $('#reemplazar').checked);
  });

  // Pestañas
  for (const btn of $$('.pestana')) {
    btn.addEventListener('click', () => mostrarVista(btn.dataset.vista));
  }

  $('#btn-comparar').addEventListener('click', async () => {
    try {
      const d = datosFormulario();
      mostrarResultado(await api('POST', '/api/comparar', { enviada: d.enviada, generada: d.generada }));
      $('#resultado').scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      mostrarMensaje(err.message, 'error');
    }
  });

  $('#btn-guardar').addEventListener('click', async () => {
    try {
      const d = datosFormulario();
      const o = estado.idActual
        ? await api('PUT', '/api/ordenes/' + estado.idActual, d)
        : await api('POST', '/api/ordenes', d);
      estado.idActual = o.id;
      $('#titulo-form').textContent = 'OC ' + o.numero;
      $('#btn-eliminar').hidden = estado.puedeEliminar === false;
      mostrarResultado(o.comparacion);
      mostrarMensaje(`Orden ${o.numero} guardada`, 'ok');
      cargarLista();
    } catch (err) {
      if (err.status === 409 && err.datos?.id && confirm(err.message + '. ¿Abrirla?')) {
        return abrirOrden(err.datos.id);
      }
      mostrarMensaje(err.message, 'error');
    }
  });

  $('#btn-eliminar').addEventListener('click', async () => {
    if (!estado.idActual || !confirm('¿Eliminar esta orden? No se puede deshacer.')) return;
    try {
      await api('DELETE', '/api/ordenes/' + estado.idActual);
      mostrarMensaje('Orden eliminada', 'ok');
      nuevaOrden();
    } catch (err) {
      mostrarMensaje(err.message, 'error');
    }
  });

  $('#btn-nueva').addEventListener('click', nuevaOrden);
  $('#solo-dif').addEventListener('change', pintarTablaResultado);
  $('#btn-exportar').addEventListener('click', exportarCSV);
  iniciarFiltros('', cargarLista);
  mostrarFechaHoy();
  mostrarAlmacen();

  nuevaOrden();
}

function mostrarVista(id) {
  for (const v of $$('.vista')) v.hidden = v.id !== id;
  for (const b of $$('.pestana')) {
    const activa = b.dataset.vista === id;
    b.classList.toggle('activa', activa);
    b.setAttribute('aria-selected', String(activa));
  }
  document.dispatchEvent(new CustomEvent('vista', { detail: id }));
}

/** Abre la pestaña Comparar con las líneas de una orden tradicional como "OC generada". */
function cargarParaComparar({ numero, contraparte, fecha, lineas }) {
  mostrarVista('vista-comparar');
  nuevaOrden();
  $('#numero').value = numero || '';
  $('#contraparte').value = contraparte || '';
  if (fecha) $('#fecha').value = fecha;
  cargarLineas('generada', lineas);
  mostrarMensaje('Líneas cargadas en "OC generada". Ahora carga la OC enviada y presiona Comparar.', 'ok');
}

// Funciones compartidas con tradicional.js
function mostrarFechaHoy() {
  const txt = new Intl.DateTimeFormat('es-CL', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date());
  $('#fecha-hoy').textContent = txt.charAt(0).toUpperCase() + txt.slice(1);
}

/** Muestra dónde se están guardando los datos (Firebase o archivo local). */
async function mostrarAlmacen() {
  const el = $('#almacen-estado');
  try {
    const info = await api('GET', '/api/estado');
    estado.puedeEliminar = info.puedeEliminar;
    el.hidden = false;
    el.className = 'almacen ' + (info.almacen === 'firestore' ? 'nube' : info.aviso ? 'aviso' : '');
    el.textContent = info.almacen === 'firestore' ? '☁ Firebase' : '💾 Local';
    el.title = info.aviso || (info.almacen === 'firestore' ? 'Datos guardados en Firebase (' + info.proyecto + ')' : 'Datos guardados en la carpeta data/');
    document.dispatchEvent(new CustomEvent('almacen', { detail: info }));
  } catch {
    el.hidden = true;
  }
}

window.OC = {
  $, $$, api, parseNumero, parsearTexto, mostrarVista, cargarParaComparar,
  fechaHoy, parametrosFiltro, iniciarFiltros, leerPdf,
  abrirComparacion(id) {
    mostrarVista('vista-comparar');
    return abrirOrden(id);
  },
  puedeEliminar: () => estado.puedeEliminar !== false,
  abrirPegar(fn) {
    estado.ladoPegar = fn;
    $('#txt-pegar').value = '';
    $('#dlg-pegar').showModal();
  },
};

iniciar();
