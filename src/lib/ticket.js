// Fuente única del formato de ticket — usado por Caja, Ventas, Clientes y Entregas.
// Cualquier ajuste al formato del ticket se hace aquí UNA sola vez y aplica en todos lados.
// También concentra el formato térmico (negro puro, letra gruesa, logo en blanco y negro) que usan
// las cotizaciones en ticket y los comprobantes de Clientes.
import { LOGO_TICKET } from './logoTicket'

const fmt2 = n => new Intl.NumberFormat('es-MX', { minimumFractionDigits: 2 }).format(n || 0)
const fmtMoney = n => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(n || 0)

export const METODOS_LABEL = {
  efectivo: 'Efectivo',
  tarjeta: 'Tarjeta',
  transferencia: 'Transferencia',
  credito: 'Crédito',
  cheque: 'Cheque',
  saldo_a_favor: 'Saldo a favor',
}


// ───────────────────────── Formato térmico ─────────────────────────
// Las impresoras térmicas solo imprimen negro o nada. Los grises (#888, #ccc) salen tenues o
// punteados, y las líneas de 1px se pierden. Por eso: todo en negro, letra gruesa, líneas de 2px.
export const CSS_TERMICO = `
  @page { margin: 0 }
  * { box-sizing: border-box; color: #000 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; background: #fff; }
  body { font-family: 'Courier New', Consolas, monospace; font-size: 13px; font-weight: 700; line-height: 1.25;
         width: 100%; max-width: 80mm; margin: 0 auto; padding: 3mm 4mm 8mm; }
  hr { border: none; border-top: 2px dashed #000; margin: 7px 0; }
  .center { text-align: center } .bold { font-weight: 900 } .total { font-size: 16px }
  .fila { display: flex; justify-content: space-between; gap: 8px }
  .item { margin-top: 6px; padding-bottom: 6px; border-bottom: 0 }
  .item:first-child { margin-top: 0 }
  /* línea divisoria entre cada artículo (ticket de venta, cotización y renglones de los reportes de Clientes) */
  .art + .art, .venta .item + .item { border-top: 2px dashed #000; margin-top: 0; padding-top: 6px }
  .logo { display: block; margin: 0 auto 3px; width: 62%; max-width: 46mm; height: auto; image-rendering: -webkit-optimize-contrast }
  table { width: 100%; border-collapse: collapse } th { border-bottom: 2px solid #000 !important }
  .mut { font-size: 12px }
  [style*="font-size:10px"], [style*="font-size:11px"] { font-size: 12px !important }
`

const AUTO_IMPRIMIR = `<script>
  (function(){var hecho=false;function go(){if(hecho)return;hecho=true;setTimeout(function(){window.focus();window.print()},150)}
  window.onload=function(){var p=[];Array.prototype.forEach.call(document.images,function(m){if(!m.complete)p.push(new Promise(function(r){m.onload=m.onerror=r}))});
  Promise.all(p).then(go)};setTimeout(go,1500)})()
</script>`

/** Encabezado con logo B/N. Si se pasa `titulo` lo pone debajo (ej. "Comprobante de Abono"). */
export function encabezadoTicket(sucursalLinea = 'Palenque, Chiapas', extra = '') {
  return `<div class="center">
    <img class="logo" src="${LOGO_TICKET}" alt="MATERIALES PALENQUE">
    <div>${sucursalLinea}</div>
    ${extra}
  </div>`
}

/** Toma cualquier HTML de ticket "viejo" (de Clientes) y lo vuelve térmico: CSS en negro + logo + impresión automática. */
export function aTermico(html) {
  let h = String(html)
  // quita los colores grises en línea (color:#888, color:#555, etc.)
  h = h.replace(/color:\s*#[0-9a-fA-F]{3,6}\s*;?/g, '')
  // reemplaza el nombre del negocio en texto por el logo
  h = h.replace(/<div class="bold" style="font-size:14px">MATERIALES PALENQUE<\/div>/,
    `<img class="logo" src="${LOGO_TICKET}" alt="MATERIALES PALENQUE">`)
  const inyecta = `<style>${CSS_TERMICO}</style>`
  h = /<\/head>/i.test(h) ? h.replace(/<\/head>/i, inyecta + '</head>') : inyecta + h
  h = /<\/body>/i.test(h) ? h.replace(/<\/body>/i, AUTO_IMPRIMIR + '</body>') : h + AUTO_IMPRIMIR
  return h
}

/**
 * Abre la ventana de impresión de un ticket térmico. Devuelve un objeto con la misma forma que `window`
 * (document.write / document.close / print) para que el código viejo de Clientes siga igual: al cerrar
 * el documento se convierte a formato térmico y se imprime solo cuando el logo ya cargó.
 */
export function abrirVentanaTicket(ancho = 420, alto = 650) {
  const w = window.open('', '_blank', `width=${ancho},height=${alto}`)
  if (!w) {
    alert('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes para este sitio e intenta de nuevo.')
    return { document: { write() {}, close() {} }, print() {} }
  }
  const buf = []
  return {
    document: {
      write: h => { buf.push(h) },
      close: () => { w.document.write(aTermico(buf.join(''))); w.document.close() },
    },
    print: () => {},
  }
}

/**
 * Genera el HTML completo del ticket de venta.
 * datos: {
 *   folio, fecha (string ya formateado), cliente: {nombre, rfc}, contacto: {nombre, telefono, colonia, direccion},
 *   items: [{ nombre, cantidad, precioUnitario, subtotal, notaExtra? }],
 *   descuentoTotal, recargoTotal, total,
 *   pagos: [{ metodo, monto }], cambio,
 *   extraHtml (bloque adicional opcional, ej. pendientes de surtir), notaPie
 * }
 */
export function generarTicketHTML(datos) {
  const {
    folio, fecha, cliente, contacto, items = [],
    descuentoTotal = 0, recargoTotal = 0, total = 0,
    pagos = [], cambio = 0, extraHtml = '', notaPie = '¡Gracias por su compra!',
  } = datos

  return aTermico(`
    <html><head><title>Ticket ${folio}</title>
    <style>
      body{font-family:monospace;font-size:12px;max-width:320px;margin:0 auto;padding:1rem}
      hr{border:none;border-top:1px dashed #ccc;margin:8px 0}
      .center{text-align:center}.bold{font-weight:700}.total{font-size:14px}
      .item{margin-top:7px;padding-bottom:7px;border-bottom:1px dotted #eee}
      .item:first-child{margin-top:0}
      .fila{display:flex;justify-content:space-between}
    </style></head><body>
    <div class="center">
      <div class="bold" style="font-size:14px">MATERIALES PALENQUE</div>
      <div>${datos.sucursalLinea || 'Palenque, Chiapas'}</div>
      <div style="font-size:12px">${fecha}</div>
    </div>
    <hr>
    <div>Folio: <strong>${folio}</strong></div>
    ${cliente ? `
      <div>Cliente: <strong>${cliente.nombre}</strong></div>
      ${cliente.rfc ? `<div>RFC: ${cliente.rfc}</div>` : ''}
    ` : ''}
    ${contacto ? `
      <div>Entrega: <strong>${contacto.nombre}</strong></div>
      ${contacto.telefono ? `<div>Tel: ${contacto.telefono}</div>` : ''}
      ${contacto.colonia ? `<div>Col: ${contacto.colonia}</div>` : ''}
      ${contacto.direccion ? `<div>Dir: ${contacto.direccion}</div>` : ''}
    ` : ''}
    <hr>
    <div>
      ${items.map(it => `
        <div class="item art">
          <div style="font-weight:600">${it.nombre}</div>
          <div class="fila" style="color:#555;margin-top:2px">
            <span>${it.cantidad} x ${fmt2(it.precioUnitario)}</span>
            <span style="font-weight:600">${fmt2(it.subtotal)}</span>
          </div>
          ${it.notaExtra ? `<div style="font-size:10px;color:#888;margin-top:1px">${it.notaExtra}</div>` : ''}
        </div>
      `).join('')}
    </div>
    <hr>
    <div class="fila bold total"><span>TOTAL</span><span>${fmtMoney(total)}</span></div>
    ${(descuentoTotal > 0 || recargoTotal > 0) ? `
      <div style="font-size:10px;color:#aaa;font-style:italic;margin-top:4px">
        (precios de arriba ya incluyen${descuentoTotal > 0 ? ` descuento de ${fmtMoney(descuentoTotal)}` : ''}${descuentoTotal > 0 && recargoTotal > 0 ? ' y' : ''}${recargoTotal > 0 ? ` recargo de ${fmtMoney(recargoTotal)}` : ''})
      </div>` : ''}
    ${pagos.map(p => `
      <div class="fila" style="font-size:11px;color:#888;margin-top:2px">
        <span>${pagos.length > 1 ? `Pago (${METODOS_LABEL[p.metodo] || p.metodo})` : 'Pago'}</span>
        <span>${pagos.length > 1 ? fmtMoney(p.monto) : (METODOS_LABEL[p.metodo] || p.metodo)}</span>
      </div>
    `).join('')}
    ${cambio > 0 ? `<div class="fila" style="margin-top:4px"><span>Cambio</span><span>${fmtMoney(cambio)}</span></div>` : ''}
    ${extraHtml}
    <hr>
    <div class="center" style="font-size:12px">${notaPie}</div>
    </body></html>
  `)
}

/**
 * Imprime HTML en un iframe oculto de la misma página. A diferencia de window.open, el navegador NO lo
 * bloquea como ventana emergente, así que la impresión automática al cerrar la venta sí funciona.
 */
export function imprimirHtmlOculto(html) {
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none'
  document.body.appendChild(f)
  const d = f.contentDocument
  d.open(); d.write(html); d.close()   // el HTML trae su propio script que imprime cuando el logo ya cargó
  setTimeout(() => { try { f.remove() } catch { /* ya no existe */ } }, 120000)
}

/** Imprime el ticket de venta. Nunca truena la pantalla si algo falla. */
export function imprimirTicket(datos, opciones = {}) {
  const { silencioso = false } = opciones
  try {
    imprimirHtmlOculto(generarTicketHTML(datos))
  } catch (err) {
    console.error('Error al imprimir el ticket:', err)
    if (!silencioso) alert('No se pudo imprimir el ticket. Intenta de nuevo con el botón Reimprimir.')
  }
}
