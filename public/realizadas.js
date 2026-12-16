'use strict';

/* Pestaña "Órdenes realizadas": buscar, filtrar, ordenar y exportar las órdenes ya guardadas. */
(() => {
  const { $, api } = window.OC;

  const fmtPesos = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
  const pesos = (n) => (Number.isFinite(n) ? fmtPesos.format(n) : '');
  const escapar = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fechaCorta = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('-') : iso || '');

  const ESTADOS = {
    tradicionales: { borrador: 'Borrador', emitida: 'Emitida', recibida: 'Recibida', anulada: 'Anulada' },
    ordenes: { coincide: 'Coincide', con_diferencias: 'Con diferencias' },
  };

  // Columnas de cada tipo: clave, título, cómo se muestra, si es numérica
  const COLUMNAS = {
    tradicionales: [
      ['numero', 'Nº'],
      ['fecha', 'Fecha', fechaCorta],
      ['proveedor', 'Proveedor'],
      ['rut', 'RUT'],
      ['fechaEntrega', 'Entrega', fechaCorta],
      ['lineas', 'Líneas', String, true],
      ['neto', 'Neto', pesos, true],
      ['total', 'Total', pesos, true],
      ['estado', 'Estado'],
    ],
    ordenes: [
      ['numero', 'Nº'],
      ['fecha', 'Fecha', fechaCorta],
      ['proveedor', 'Cliente / proveedor'],
      ['lineas', 'Líneas', String, true],
      ['totalEnviada', 'Total enviada', pesos, true],
      ['totalGenerada', 'Total generada', pesos, true],
      ['diferencia', 'Diferencia', pesos, true],
      ['estado', 'Estado'],
    ],
  };

  const st = { tipo: 'tradicionales', lista: [], orden: { campo: 'fecha', desc: true } };

  /** Lleva la respuesta del servidor a filas con las mismas claves que COLUMNAS. */
  function normalizar(o) {
    if (st.tipo === 'tradicionales') return o;
    const r = o.resumen || {};
    return {
      ...o,
      proveedor: o.contraparte,
      lineas: Math.max(r.lineasEnviada || 0, r.lineasGenerada || 0),
      totalEnviada: r.totalEnviada,
      totalGenerada: r.totalGenerada,
      diferencia: r.diferenciaTotal,
    };
  }

  function llenarEstados() {
    const sel = $('#r-filtro-estado');
    const actual = sel.value;
    sel.innerHTML =
      '<option value="">Todos los estados</option>' +
      Object.entries(ESTADOS[st.tipo]).map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    sel.value = ESTADOS[st.tipo][actual] ? actual : '';
  }

  function llenarProveedores() {
    const sel = $('#r-proveedor');
    const actual = sel.value;
    const nombres = [...new Set(st.lista.map((o) => (o.proveedor || '').trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'es')
    );
    sel.innerHTML =
      '<option value="">Todos los proveedores</option>' +
      nombres.map((n) => `<option value="${escapar(n)}">${escapar(n)}</option>`).join('');
    sel.value = nombres.includes(actual) ? actual : '';
  }

  /** Filas visibles: filtro de proveedor (local) y orden elegido. */
  function visibles() {
    const prov = $('#r-proveedor').value;
    const { campo, desc } = st.orden;
    const lista = prov ? st.lista.filter((o) => (o.proveedor || '').trim() === prov) : [...st.lista];
    lista.sort((a, b) => {
      const x = a[campo], y = b[campo];
      let c;
      if (typeof x === 'number' || typeof y === 'number') c = (x ?? -Infinity) - (y ?? -Infinity);
      else if (campo === 'numero') c = String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true });
      else c = String(x ?? '').localeCompare(String(y ?? ''), 'es');
      return desc ? -c : c;
    });
    return lista;
  }

  function pintar() {
    const cols = COLUMNAS[st.tipo];
    $('#r-cabecera').innerHTML =
      '<tr>' +
      cols
        .map(([k, t, , num]) => {
          const flecha = st.orden.campo === k ? (st.orden.desc ? ' ▼' : ' ▲') : '';
          return `<th class="${num ? 'num' : ''}" data-campo="${k}" title="Ordenar">${t}${flecha}</th>`;
        })
        .join('') +
      '</tr>';

    const filas = visibles();
    const tbody = $('#r-filas');
    if (!filas.length) {
      tbody.innerHTML = `<tr><td colspan="${cols.length}" class="vacia">No se encontraron órdenes con estos filtros</td></tr>`;
    } else {
      tbody.innerHTML = filas
        .map((o) => {
          const celdas = cols.map(([k, , fmt, num]) => {
            if (k === 'estado') {
              const clase = st.tipo === 'tradicionales' ? 'est-' + o.estado : o.estado;
              return `<td><span class="badge ${escapar(clase)}">${escapar(ESTADOS[st.tipo][o.estado] || o.estado)}</span></td>`;
            }
            const v = o[k];
            const txt = v === undefined || v === null || v === '' ? '' : fmt ? fmt(v) : v;
            return `<td class="${num ? 'num' : ''}">${escapar(txt)}</td>`;
          });
          return `<tr data-id="${escapar(o.id)}" class="${o.estado === 'anulada' ? 'anulada' : ''}" title="Abrir">${celdas.join('')}</tr>`;
        })
        .join('');
    }

    // Resumen (las anuladas no suman)
    const validas = filas.filter((o) => o.estado !== 'anulada');
    const anuladas = filas.length - validas.length;
    const suma = (k) => validas.reduce((s, o) => s + (Number(o[k]) || 0), 0);
    let html = `<div><b>${filas.length}</b> orden(es)${anuladas ? ` <small>(${anuladas} anulada${anuladas > 1 ? 's' : ''})</small>` : ''}</div>`;
    if (st.tipo === 'tradicionales') {
      html += `<div>Neto <b>${pesos(suma('neto'))}</b></div><div>IVA <b>${pesos(suma('iva'))}</b></div><div>Total <b>${pesos(suma('total'))}</b></div>`;
    } else {
      const conDif = filas.filter((o) => o.estado === 'con_diferencias').length;
      html += `<div>Con diferencias <b>${conDif}</b></div><div>Coinciden <b>${filas.length - conDif}</b></div>`;
    }
    $('#r-resumen').innerHTML = html;
  }

  async function cargar() {
    const msg = $('#r-mensaje');
    try {
      const datos = await api('GET', `/api/${st.tipo}` + window.OC.parametrosFiltro('r-'));
      st.lista = datos.map(normalizar);
      msg.textContent = '';
      msg.className = 'mensaje';
      llenarProveedores();
      pintar();
    } catch (err) {
      msg.textContent = 'No se pudo cargar: ' + err.message;
      msg.className = 'mensaje error';
    }
  }

  function exportar() {
    const filas = visibles();
    if (!filas.length) return;
    const cols = COLUMNAS[st.tipo];
    const esc = (v) => {
      const s = String(v ?? '');
      return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const datos = [cols.map(([, t]) => t)];
    for (const o of filas) {
      datos.push(
        cols.map(([k, , fmt, num]) => {
          const v = o[k];
          if (k === 'estado') return ESTADOS[st.tipo][v] || v;
          if (num) return v === undefined || v === null ? '' : String(v).replace('.', ',');
          return fmt && v ? fmt(v) : v;
        })
      );
    }
    const csv = '﻿' + datos.map((f) => f.map(esc).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `ordenes_${st.tipo === 'tradicionales' ? 'compra' : 'comparaciones'}_${window.OC.fechaHoy()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /* ---------- Eventos ---------- */
  window.OC.iniciarFiltros('r-', cargar);
  $('#r-proveedor').addEventListener('change', pintar);
  $('#r-tipo').addEventListener('change', (ev) => {
    st.tipo = ev.target.value;
    st.orden = { campo: 'fecha', desc: true };
    $('#r-proveedor').value = '';
    llenarEstados();
    cargar();
  });
  $('#r-cabecera').addEventListener('click', (ev) => {
    const th = ev.target.closest('th[data-campo]');
    if (!th) return;
    const campo = th.dataset.campo;
    st.orden = { campo, desc: st.orden.campo === campo ? !st.orden.desc : ['fecha', 'neto', 'total', 'lineas'].includes(campo) };
    pintar();
  });
  $('#r-filas').addEventListener('click', (ev) => {
    const tr = ev.target.closest('tr[data-id]');
    if (!tr) return;
    if (st.tipo === 'tradicionales') window.OC.abrirTradicional(tr.dataset.id);
    else window.OC.abrirComparacion(tr.dataset.id);
  });
  $('#r-limpiar').addEventListener('click', () => {
    $('#r-buscar').value = '';
    $('#r-desde').value = '';
    $('#r-hasta').value = '';
    $('#r-filtro-estado').value = '';
    $('#r-proveedor').value = '';
    $('[data-filtros="r-"] .chip[data-rango="todo"]').click();
  });
  $('#r-exportar').addEventListener('click', exportar);
  document.addEventListener('vista', (ev) => {
    if (ev.detail === 'vista-realizadas') cargar();
  });

  llenarEstados();
})();
