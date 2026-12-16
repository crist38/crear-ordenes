'use strict';

(() => {
  const { $, $$, api, parseNumero, parsearTexto } = window.OC;

  const TASA_IVA = 0.19;
  const CAMPOS = ['codigo', 'descripcion', 'unidad', 'cantidad', 'precio', 'descuento'];
  const NUMERICOS = new Set(['cantidad', 'precio', 'descuento']);
  const ESTADOS = { borrador: 'Borrador', emitida: 'Emitida', recibida: 'Recibida', anulada: 'Anulada' };

  const fmtPesos = new Intl.NumberFormat('es-CL', {
    style: 'currency', currency: 'CLP', minimumFractionDigits: 0, maximumFractionDigits: 2,
  });
  const fmtNum = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 });
  const pesos = (n) => (Number.isFinite(n) ? fmtPesos.format(n) : '');
  const r2 = (n) => Math.round(n * 100) / 100;

  const st = { id: null, empresa: null };

  /* ---------- Utilidades ---------- */
  function escapar(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function mensaje(texto, tipo = '') {
    const m = $('#t-mensaje');
    m.textContent = texto;
    m.className = tipo;
    clearTimeout(mensaje.t);
    if (texto && tipo === 'ok') mensaje.t = setTimeout(() => (m.textContent = ''), 4000);
  }

  const hoy = () => window.OC.fechaHoy();

  function fechaLarga(iso) {
    if (!iso) return '';
    const [a, m, d] = iso.split('-');
    return `${d}-${m}-${a}`;
  }

  /* ---------- Líneas ---------- */
  function agregarFila(datos = {}) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input data-campo="codigo"></td>
      <td><input data-campo="descripcion"></td>
      <td><input data-campo="unidad" placeholder="UN"></td>
      <td><input data-campo="cantidad" class="num" inputmode="decimal"></td>
      <td><input data-campo="precio" class="num" inputmode="decimal"></td>
      <td><input data-campo="descuento" class="num" inputmode="decimal" placeholder="0"></td>
      <td class="num" data-subtotal></td>
      <td><button class="btn-x" title="Quitar línea" aria-label="Quitar línea">×</button></td>`;
    for (const c of CAMPOS) {
      const v = datos[c];
      let valor = v === undefined || v === null ? '' : String(v);
      if (typeof v === 'number') valor = c === 'descuento' && v === 0 ? '' : valor.replace('.', ',');
      $(`[data-campo="${c}"]`, tr).value = valor;
    }
    $('#t-lineas').appendChild(tr);
    recalcular();
    return tr;
  }

  function leerLineas() {
    return $$('#t-lineas tr').map((tr) =>
      Object.fromEntries(CAMPOS.map((c) => [c, $(`[data-campo="${c}"]`, tr).value]))
    );
  }

  function cargarLineas(lineas) {
    $('#t-lineas').innerHTML = '';
    (lineas || []).forEach(agregarFila);
    if (!lineas || !lineas.length) agregarFila();
  }

  /** Calcula igual que el servidor: total de línea con 2 decimales, neto e IVA en pesos enteros. */
  function calcular(lineas, afecto) {
    const calc = [];
    for (const l of lineas) {
      if (CAMPOS.every((c) => !String(l[c] ?? '').trim())) continue;
      const c = parseNumero(l.cantidad);
      const p = parseNumero(l.precio);
      const d = String(l.descuento ?? '').trim() === '' ? 0 : parseNumero(l.descuento);
      const total = [c, p, d].some(Number.isNaN) ? NaN : r2(c * p * (1 - d / 100));
      calc.push({ ...l, cantidadN: c, precioN: p, descuentoN: d, total });
    }
    const neto = Math.round(calc.reduce((s, l) => s + (Number.isNaN(l.total) ? 0 : l.total), 0));
    const iva = afecto ? Math.round(neto * TASA_IVA) : 0;
    return { lineas: calc, neto, iva, total: neto + iva };
  }

  function recalcular() {
    for (const tr of $$('#t-lineas tr')) {
      const vals = {};
      for (const c of NUMERICOS) {
        const input = $(`[data-campo="${c}"]`, tr);
        const vacio = input.value.trim() === '';
        const n = vacio ? (c === 'descuento' ? 0 : NaN) : parseNumero(input.value);
        const fueraDeRango = c === 'descuento' && (n < 0 || n > 100);
        input.classList.toggle('invalido', (!vacio && Number.isNaN(n)) || fueraDeRango);
        vals[c] = n;
      }
      const t = vals.cantidad * vals.precio * (1 - vals.descuento / 100);
      $('[data-subtotal]', tr).textContent = Number.isFinite(t) ? pesos(r2(t)) : '';
    }
    const r = calcular(leerLineas(), $('#t-afecto').checked);
    $('#t-neto').textContent = pesos(r.neto);
    $('#t-iva').textContent = pesos(r.iva);
    $('#t-total').textContent = pesos(r.total);
  }

  /* ---------- Formulario ---------- */
  function leerFormulario() {
    return {
      numero: $('#t-numero').value,
      estado: $('#t-estado').value,
      fecha: $('#t-fecha').value,
      fechaEntrega: $('#t-entrega').value,
      proveedor: {
        nombre: $('#t-prov-nombre').value,
        rut: $('#t-prov-rut').value,
        giro: $('#t-prov-giro').value,
        direccion: $('#t-prov-direccion').value,
        contacto: $('#t-prov-contacto').value,
        telefono: $('#t-prov-telefono').value,
      },
      condicionPago: $('#t-pago').value,
      lugarEntrega: $('#t-lugar').value,
      solicitante: $('#t-solicitante').value,
      observaciones: $('#t-obs').value,
      afectoIva: $('#t-afecto').checked,
      lineas: leerLineas(),
    };
  }

  function llenarFormulario(o) {
    $('#t-numero').value = o.numero || '';
    $('#t-estado').value = o.estado || 'borrador';
    $('#t-fecha').value = o.fecha || '';
    $('#t-entrega').value = o.fechaEntrega || '';
    const p = o.proveedor || {};
    $('#t-prov-nombre').value = p.nombre || '';
    $('#t-prov-rut').value = p.rut || '';
    $('#t-prov-giro').value = p.giro || '';
    $('#t-prov-direccion').value = p.direccion || '';
    $('#t-prov-contacto').value = p.contacto || '';
    $('#t-prov-telefono').value = p.telefono || '';
    $('#t-pago').value = o.condicionPago || 'Contado';
    $('#t-lugar').value = o.lugarEntrega || '';
    $('#t-solicitante').value = o.solicitante || '';
    $('#t-obs').value = o.observaciones || '';
    $('#t-afecto').checked = o.afectoIva !== false;
    cargarLineas(o.lineas);
  }

  async function nueva() {
    st.id = null;
    mostrarInfoPdf('');
    let numero = '';
    try {
      numero = (await api('GET', '/api/tradicionales/siguiente')).numero;
    } catch { /* sin número sugerido */ }
    llenarFormulario({ numero, fecha: hoy(), estado: 'borrador', afectoIva: true, lugarEntrega: st.empresa?.direccion || '' });
    $('#t-titulo').textContent = 'Nueva orden de compra';
    $('#t-eliminar').hidden = true;
    mensaje('');
    cargarLista();
  }

  async function abrir(id) {
    try {
      const o = await api('GET', '/api/tradicionales/' + id);
      st.id = o.id;
      llenarFormulario(o);
      $('#t-titulo').textContent = 'Orden de compra Nº ' + o.numero;
      $('#t-eliminar').hidden = !window.OC.puedeEliminar();
      mensaje('');
      mostrarInfoPdf('');
      cargarLista();
    } catch (err) {
      mensaje(err.message, 'error');
    }
  }

  async function guardar() {
    try {
      const d = leerFormulario();
      const o = st.id
        ? await api('PUT', '/api/tradicionales/' + st.id, d)
        : await api('POST', '/api/tradicionales', d);
      st.id = o.id;
      llenarFormulario(o);
      $('#t-titulo').textContent = 'Orden de compra Nº ' + o.numero;
      $('#t-eliminar').hidden = !window.OC.puedeEliminar();
      mensaje(`Orden ${o.numero} guardada`, 'ok');
      cargarLista();
      return o;
    } catch (err) {
      if (err.status === 409 && err.datos?.id && confirm(err.message + '. ¿Abrirla?')) abrir(err.datos.id);
      else mensaje(err.message, 'error');
      return null;
    }
  }

  async function eliminar() {
    if (!st.id || !confirm('¿Eliminar esta orden? No se puede deshacer.')) return;
    try {
      await api('DELETE', '/api/tradicionales/' + st.id);
      await nueva();
      mensaje('Orden eliminada', 'ok');
    } catch (err) {
      mensaje(err.message, 'error');
    }
  }

  /* ---------- Lista ---------- */
  async function cargarLista() {
    const ul = $('#t-lista');
    try {
      const lista = await api('GET', '/api/tradicionales' + window.OC.parametrosFiltro('t-'));
      ul.innerHTML = '';
      if (!lista.length) {
        ul.innerHTML = '<li class="vacia">No hay órdenes guardadas</li>';
        return;
      }
      for (const o of lista) {
        const li = document.createElement('li');
        li.classList.toggle('activa', o.id === st.id);
        li.innerHTML = `
          <div><div>OC ${escapar(o.numero)}</div>
          <div class="sub">${escapar([o.proveedor, fechaLarga(o.fecha), pesos(o.total)].filter(Boolean).join(' · '))}</div></div>
          <span class="badge est-${escapar(o.estado)}">${escapar(ESTADOS[o.estado] || o.estado)}</span>`;
        li.addEventListener('click', () => abrir(o.id));
        ul.appendChild(li);
      }
    } catch (err) {
      mensaje('No se pudo cargar la lista: ' + err.message, 'error');
    }
  }

  /* ---------- Importar PDF ---------- */
  const TIPOS_DOC = {
    orden_compra: 'Orden de compra',
    cotizacion: 'Cotización',
    factura: 'Factura',
    nota_venta: 'Nota de venta',
    documento: 'Documento',
  };

  function mostrarInfoPdf(html, clase = '') {
    const box = $('#t-pdf-info');
    box.hidden = !html;
    box.className = 'pdf-info ' + clase;
    box.innerHTML = html;
  }

  async function importarPdf(archivo) {
    if (!archivo) return;
    const hayLineas = leerLineas().some((l) => Object.values(l).some((v) => String(v).trim()));
    if ((hayLineas || st.id) && !confirm('¿Reemplazar el proveedor y las líneas de esta orden con los datos del PDF?')) return;

    mostrarInfoPdf(`<span class="cargando">Leyendo ${escapar(archivo.name)}…</span>`);
    let r;
    try {
      r = await window.OC.leerPdf(archivo);
    } catch (err) {
      return mostrarInfoPdf(`<b>No se pudo importar:</b> ${escapar(err.message)}`, 'aviso');
    }

    // Proveedor
    if (r.proveedor?.nombre) {
      $('#t-prov-nombre').value = r.proveedor.nombre;
      $('#t-prov-rut').value = r.proveedor.rut || '';
      $('#t-prov-contacto').value = r.proveedor.contacto || '';
      $('#t-prov-telefono').value = r.proveedor.telefono || '';
      $('#t-prov-giro').value = '';
      $('#t-prov-direccion').value = '';
    }

    // Una OC trae su propio número y fecha; una cotización o factura queda como referencia
    const tipo = TIPOS_DOC[r.tipo] || 'Documento';
    const referencia = `Según ${tipo.toLowerCase()} Nº ${r.numero}${r.fecha ? ' del ' + fechaLarga(r.fecha) : ''}`;
    if (r.tipo === 'orden_compra' && r.numero) {
      $('#t-numero').value = r.numero;
      if (r.fecha) $('#t-fecha').value = r.fecha;
    } else if (r.numero && !$('#t-obs').value.includes(referencia)) {
      $('#t-obs').value = [referencia, $('#t-obs').value.trim()].filter(Boolean).join('\n');
    }

    if (r.lineas.length) cargarLineas(r.lineas);
    recalcular();

    // Resumen y verificación contra los totales impresos en el PDF
    const calc = calcular(leerLineas(), $('#t-afecto').checked);
    const partes = [
      `<b>${escapar(tipo)}${r.numero ? ' Nº ' + escapar(r.numero) : ''}</b>`,
      r.proveedor?.nombre ? escapar(r.proveedor.nombre) : '',
      `${r.lineas.length} línea(s) leída(s)`,
    ].filter(Boolean);
    let html = partes.join(' · ');
    let ok = r.lineas.length > 0 && !r.avisos.length;
    if (r.totalesPdf?.neto !== undefined) {
      const coincide = Math.abs(calc.neto - r.totalesPdf.neto) <= 1;
      ok = ok && coincide;
      html += `<br>Neto del PDF ${pesos(r.totalesPdf.neto)} ${coincide ? '✔ coincide con el calculado' : `✖ calculado: ${pesos(calc.neto)}`}`;
    }
    if (r.avisos.length) html += '<ul>' + r.avisos.map((a) => `<li>${escapar(a)}</li>`).join('') + '</ul>';
    html += '<br><small>Revisa los datos antes de guardar.</small>';
    mostrarInfoPdf(html, ok ? 'ok' : 'aviso');
    mensaje('');
  }

  /* ---------- Impresión ---------- */
  function imprimir() {
    const d = leerFormulario();
    if (!d.numero.trim() || !d.proveedor.nombre.trim()) {
      return mensaje('Completa el Nº de orden y el proveedor antes de imprimir', 'error');
    }
    const r = calcular(d.lineas, d.afectoIva);
    if (r.lineas.some((l) => Number.isNaN(l.total))) {
      return mensaje('Hay líneas con cantidad, precio o descuento inválidos', 'error');
    }
    const e = st.empresa || {};
    const p = d.proveedor;
    const hayDcto = r.lineas.some((l) => l.descuentoN);
    const fila = (etiqueta, valor) => (valor ? `<tr><th>${etiqueta}</th><td>${escapar(valor)}</td></tr>` : '');

    $('#impresion').innerHTML = `
      <div class="doc">
        <div class="doc-cab">
          <img src="img/logo.png" alt="" class="doc-logo">
          <div class="doc-emisor">
            <b>${escapar(e.nombre)}</b>
            ${e.rut ? `<div>RUT: ${escapar(e.rut)}</div>` : ''}
            ${e.giro ? `<div>${escapar(e.giro)}</div>` : ''}
            ${e.direccion ? `<div>${escapar(e.direccion)}</div>` : ''}
            <div>${escapar([e.telefono, e.email].filter(Boolean).join(' · '))}</div>
          </div>
          <div class="doc-folio">
            <div>ORDEN DE COMPRA</div>
            <div class="doc-num">Nº ${escapar(d.numero)}</div>
            ${d.estado === 'anulada' ? '<div class="doc-anulada">ANULADA</div>' : ''}
          </div>
        </div>

        <div class="doc-bloques">
          <table class="doc-datos">
            <caption>Proveedor</caption>
            ${fila('Señor(es)', p.nombre)}${fila('RUT', p.rut)}${fila('Giro', p.giro)}
            ${fila('Dirección', p.direccion)}${fila('Contacto', p.contacto)}${fila('Teléfono / email', p.telefono)}
          </table>
          <table class="doc-datos">
            <caption>Condiciones</caption>
            ${fila('Fecha emisión', fechaLarga(d.fecha))}${fila('Fecha entrega', fechaLarga(d.fechaEntrega))}
            ${fila('Condición de pago', d.condicionPago)}${fila('Lugar de entrega', d.lugarEntrega)}
            ${fila('Solicitado por', d.solicitante)}
          </table>
        </div>

        <table class="doc-detalle">
          <thead><tr>
            <th>#</th><th>Código</th><th>Descripción</th><th>Unidad</th>
            <th class="num">Cantidad</th><th class="num">Precio unit.</th>
            ${hayDcto ? '<th class="num">% Dcto.</th>' : ''}<th class="num">Total</th>
          </tr></thead>
          <tbody>
            ${r.lineas.map((l, i) => `<tr>
              <td>${i + 1}</td><td>${escapar(l.codigo)}</td><td>${escapar(l.descripcion)}</td><td>${escapar(l.unidad)}</td>
              <td class="num">${fmtNum.format(l.cantidadN)}</td><td class="num">${pesos(l.precioN)}</td>
              ${hayDcto ? `<td class="num">${l.descuentoN ? fmtNum.format(l.descuentoN) + '%' : ''}</td>` : ''}
              <td class="num">${pesos(l.total)}</td></tr>`).join('')}
          </tbody>
        </table>

        <div class="doc-pie">
          <div class="doc-obs">${d.observaciones ? `<b>Observaciones:</b><br>${escapar(d.observaciones).replace(/\n/g, '<br>')}` : ''}</div>
          <table class="doc-totales">
            <tr><th>Neto</th><td>${pesos(r.neto)}</td></tr>
            <tr><th>IVA 19%</th><td>${d.afectoIva ? pesos(r.iva) : 'Exento'}</td></tr>
            <tr class="total"><th>Total</th><td>${pesos(r.total)}</td></tr>
          </table>
        </div>

        <div class="doc-firmas">
          <div>Solicitado por</div>
          <div>Autorizado por</div>
          <div>Recibido conforme proveedor</div>
        </div>
      </div>`;

    // "Guardar como PDF" propone el título de la página como nombre de archivo
    const nombreArchivo = `OC ${d.numero.trim()} - ${p.nombre.trim()}`
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, ' ')
      .slice(0, 120);
    const tituloOriginal = document.title;
    const lanzar = () => {
      document.title = nombreArchivo;
      window.addEventListener('afterprint', () => (document.title = tituloOriginal), { once: true });
      window.print();
    };
    const logo = $('#impresion .doc-logo');
    if (logo.complete) lanzar();
    else logo.addEventListener('load', lanzar, { once: true });
  }

  /* ---------- Empresa ---------- */
  async function cargarEmpresa() {
    try {
      st.empresa = await api('GET', '/api/empresa');
    } catch {
      st.empresa = null;
    }
  }

  function abrirEmpresa() {
    const form = $('#form-empresa');
    for (const [k, v] of Object.entries(st.empresa || {})) {
      if (form.elements[k]) form.elements[k].value = v;
    }
    $('#dlg-empresa').showModal();
  }

  $('#dlg-empresa').addEventListener('close', async () => {
    if ($('#dlg-empresa').returnValue !== 'ok') return;
    const datos = Object.fromEntries(new FormData($('#form-empresa')));
    try {
      st.empresa = await api('PUT', '/api/empresa', datos);
    } catch (err) {
      alert('No se pudieron guardar los datos de la empresa: ' + err.message);
    }
  });

  /* ---------- Eventos ---------- */
  $('#t-lineas').addEventListener('input', recalcular);
  $('#t-afecto').addEventListener('change', recalcular);
  $('#t-lineas').addEventListener('click', (ev) => {
    const x = ev.target.closest('.btn-x');
    if (!x) return;
    x.closest('tr').remove();
    if (!$$('#t-lineas tr').length) agregarFila();
    recalcular();
  });
  $('#t-lineas').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || !ev.target.matches('input')) return;
    ev.preventDefault();
    const tr = ev.target.closest('tr');
    const sig = tr.nextElementSibling || agregarFila();
    $(`[data-campo="${ev.target.dataset.campo}"]`, sig).focus();
  });
  $('#t-agregar').addEventListener('click', () => $('input', agregarFila()).focus());
  $('#t-pegar').addEventListener('click', () =>
    window.OC.abrirPegar((texto, reemplazar) => {
      const lineas = parsearTexto(texto);
      if (!lineas.length) return mensaje('No se encontraron líneas para agregar', 'error');
      if (reemplazar) $('#t-lineas').innerHTML = '';
      else for (const tr of $$('#t-lineas tr')) if ($$('input', tr).every((i) => !i.value.trim())) tr.remove();
      lineas.forEach(agregarFila);
      mensaje(`${lineas.length} línea(s) agregada(s)`, 'ok');
    })
  );
  $('#t-guardar').addEventListener('click', guardar);
  $('#t-imprimir').addEventListener('click', imprimir);
  $('#t-eliminar').addEventListener('click', eliminar);
  $('#t-btn-nueva').addEventListener('click', nueva);
  $('#btn-empresa').addEventListener('click', abrirEmpresa);
  window.OC.iniciarFiltros('t-', cargarLista);
  $('#t-a-comparar').addEventListener('click', () => {
    const d = leerFormulario();
    const r = calcular(d.lineas, d.afectoIva);
    window.OC.cargarParaComparar({
      numero: d.numero,
      contraparte: d.proveedor.nombre,
      fecha: d.fecha,
      // Precio unitario neto (con el descuento aplicado) para comparar
      lineas: r.lineas.map((l) => ({
        codigo: l.codigo,
        descripcion: l.descripcion,
        cantidad: l.cantidadN,
        precio: Number.isNaN(l.precioN) ? l.precio : r2(l.precioN * (1 - (l.descuentoN || 0) / 100)),
      })),
    });
  });

  // Importar PDF: botón y arrastrar/soltar sobre la pestaña
  $('#t-archivo-pdf').addEventListener('change', (ev) => {
    const archivo = ev.target.files[0];
    ev.target.value = '';
    importarPdf(archivo);
  });
  const principal = $('#t-principal');
  const zona = $('#t-zona-pdf');
  principal.addEventListener('dragover', (ev) => {
    if (![...ev.dataTransfer.types].includes('Files')) return;
    ev.preventDefault();
    zona.classList.add('arrastrando');
  });
  principal.addEventListener('dragleave', (ev) => {
    if (!principal.contains(ev.relatedTarget)) zona.classList.remove('arrastrando');
  });
  principal.addEventListener('drop', (ev) => {
    ev.preventDefault();
    zona.classList.remove('arrastrando');
    const archivo = [...ev.dataTransfer.files].find((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    if (archivo) importarPdf(archivo);
    else mostrarInfoPdf('Suelta un archivo <b>PDF</b>.', 'aviso');
  });

  window.OC.abrirTradicional = (id) => {
    window.OC.mostrarVista('vista-tradicional');
    return abrir(id);
  };
  document.addEventListener('vista', (ev) => {
    if (ev.detail === 'vista-tradicional') cargarLista();
  });

  cargarEmpresa().then(nueva);
})();
