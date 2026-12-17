'use strict';

const form = document.getElementById('form-login');
const error = document.getElementById('login-error');
const boton = document.getElementById('btn-ingresar');

// Si ya hay sesión, directo a la app
fetch('/api/yo').then((r) => { if (r.ok) location.replace('/'); }).catch(() => {});

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  error.hidden = true;
  boton.disabled = true;
  boton.textContent = 'Ingresando…';
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: form.usuario.value, password: form.password.value }),
    });
    const datos = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(datos.error || `Error ${res.status}`);
    location.replace('/');
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
    form.password.value = '';
    form.password.focus();
  } finally {
    boton.disabled = false;
    boton.textContent = 'Ingresar';
  }
});
