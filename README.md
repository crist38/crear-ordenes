# Órdenes de compra · Prowindows Limitada

App en Node.js con dos pestañas:

- **Orden tradicional** (principal): crear la orden de compra a mano o **desde un PDF** (cotización, factura u
  orden de compra del proveedor), con proveedor, condiciones, detalle, neto, IVA 19% y total, e imprimirla o
  guardarla en PDF con el logo.
- **Comparar OC**: compara **la OC enviada** (la que te manda el cliente/proveedor) con **la OC generada por tu programa**.

## Usuarios

Para entrar se pide usuario y contraseña. Los usuarios son cuentas de **Firebase Authentication**
del proyecto `cotizador-termopaneles` (los mismos que en Termopanel) y se crean, deshabilitan o
cambian de contraseña en la consola de Firebase → Authentication → Users.

- Se puede escribir solo el usuario (`yanina`) o el correo completo (`yanina@prowindows.local`).
- `ADMIN_EMAILS` define los administradores (solo ellos editan **Mi empresa**).
- La sesión dura 12 horas. Cambiar `SESSION_SECRET` cierra todas las sesiones.

## Uso

Requiere Node.js 22.13 o superior. La primera vez:

```powershell
npm install
```

Después:

```powershell
npm start
```

Abrir http://localhost:3000 (otro puerto: `$env:PORT=4000; npm start`).

### Comparar OC

1. Ingresar Nº de orden, cliente/proveedor y fecha.
2. Cargar las líneas de cada lado: a mano, con **Importar PDF**, **Pegar desde Excel** o **Importar CSV**.
   Columnas en orden: `Código, Descripción, Cantidad, Precio unitario`
   (separador tabulador, `;` o `,`; si la primera fila es encabezado se ignora).
3. **Comparar** muestra las diferencias; **Guardar orden** la guarda con su resultado.
4. **Exportar CSV** descarga la comparación (abre directo en Excel).

### Orden tradicional

1. **Importar PDF** (o arrastrar el PDF a la pestaña): lee proveedor, RUT, Nº de documento, fecha y las líneas
   (código, descripción, unidad, cantidad, precio, descuento) y compara el neto calculado con el impreso en el PDF.
   - Si es una **orden de compra**, toma su número y fecha.
   - Si es una **cotización o factura**, mantiene el correlativo y anota "Según cotización Nº …" en observaciones.
   - Es automático pero no infalible: **revisa antes de guardar**. Los PDF escaneados (imagen) no tienen texto y
     hay que ingresarlos a mano.
2. El Nº de orden se propone correlativo (se puede cambiar).
3. Completar proveedor, condiciones y el detalle (código, descripción, unidad, cantidad, precio, % descuento).
4. **Guardar orden**, **Imprimir / PDF** (en el diálogo de impresión elegir "Guardar como PDF").
5. **Comparar con OC enviada** lleva las líneas a la pestaña Comparar como "OC generada".
6. **Mi empresa** (arriba a la derecha): razón social, RUT, giro, dirección, teléfono y email que salen en el documento impreso.

### Órdenes realizadas

Tabla con todas las órdenes guardadas (o las comparaciones, eligiendo el tipo arriba a la derecha):

- Buscar por Nº, proveedor, RUT, código o producto; filtrar por fechas (Hoy / Este mes / rango), estado y proveedor.
- Clic en un encabezado para ordenar; clic en una fila para abrir la orden.
- Arriba se suman neto, IVA y total de lo filtrado (las anuladas no suman).
- **Exportar a Excel** descarga lo que se ve en la tabla.

### Buscar

En la columna izquierda de cada pestaña:
- Texto: Nº de orden, cliente/proveedor, RUT, código o descripción de producto
  (no importan los acentos ni el orden de las palabras: `perfil pvc` encuentra "Perfil PVC blanco").
- **Hoy**, **Este mes**, **Todo** o un rango **Desde / Hasta**.
- En Orden tradicional, también por estado.

## Dónde se guardan los datos

Por defecto en **Firebase** (Firestore), el mismo proyecto de la app Termopanel
(`cotizador-termopaneles`), configurado en `.env` (ver `.env.example`):

| Colección | Contenido |
|---|---|
| `oc_comparaciones` | Comparaciones OC enviada vs generada |
| `oc_ordenes` | Órdenes de compra tradicionales |
| `oc_configuracion/empresa` | Datos de la empresa |

Las reglas de Firestore de Termopanel deben permitir estas colecciones: el bloque está en
`firestore-reglas-ordenes.txt`. Mientras no estén publicadas, Firebase rechaza el acceso y la app
**sigue funcionando con archivos locales** (`data/`), mostrando el aviso en rojo arriba.
Después de publicarlas hay que reiniciar la app.

En Firebase no se permite eliminar (mismo criterio que Termopanel): se usa el estado "Anulada".
Para trabajar solo local: `ALMACEN=local` en `.env`.

### En Vercel

Vercel ejecuta `server.js` como función (no lee `.env`). En *Settings → Environment Variables*
del proyecto hay que definir `FIREBASE_PROJECT_ID` y `FIREBASE_API_KEY` (y `ALMACEN=firestore` o
dejarla sin definir). `PORT` no se usa en Vercel. Sin Firebase la app funciona, pero guarda en una
carpeta temporal que Vercel borra: las órdenes se pierden y se muestra un aviso. Después de
cambiar variables hay que volver a desplegar (*Redeploy*).

## Cómo compara

- Las líneas se emparejan por **código** (sin importar mayúsculas/espacios); si no hay código, por descripción.
- Estados por línea: `OK`, `Diferencia` (cantidad, precio o total), `Falta en mi programa`, `No viene en la enviada`.
- Una descripción distinta se marca como aviso, no como error.
- Tolerancia de 0,005 para redondeos.

## Números

Se usa la convención chilena: `1.000` = mil, `1.234,56` = mil doscientos treinta y cuatro con 56.
También se acepta `1,234.56`. Un punto con 1 o 2 decimales (`12.5`) o que empieza en 0 (`0.750`) se toma como decimal.

## Estructura

- `server.js` – servidor HTTP y API REST (`/api/ordenes`, `/api/comparar`, `/api/tradicionales`, `/api/empresa`).
- `lib/comparar.js` – lógica de comparación.
- `lib/tradicional.js` – totales, IVA y validación de la orden tradicional.
- `lib/almacenFirestore.js` – guarda en Firebase (API REST de Firestore, sin dependencias).
- `lib/almacen.js` – guarda en `data/ordenes.json` y `data/tradicionales.json` (datos de empresa en `data/empresa.json`).
- `lib/filtros.js` – búsqueda por texto, fechas y estado.
- `lib/leerPdf.js` – lee el texto del PDF con su posición (pdfjs-dist) y arma filas y columnas.
- `lib/interpretarOc.js` – reconoce la tabla de productos, el proveedor, el Nº y los totales.
- `public/` – interfaz web (`img/` tiene los logos).
- `test/` – pruebas (`npm test`).
