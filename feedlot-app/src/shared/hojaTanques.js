// ─────────────────────────────────────────────────────────────────────────────
// Hoja con mapa del Plan de tanques: varios lotes con la misma mezcla en UNA
// orden, con el mismo formato que la orden de trabajo de cada campo (recuadro
// verde, mapa pintado, insumos en orden de carga) + recorrido y tanques.
//   lotes:   [{ nombre, ha }] en orden de recorrido
//   receta:  [{ nombre, tipo, dosis, total, unidad, nota }] en orden de carga (textos ya armados)
//   parciales: [{ donde, producto, total, dosis, ha, pasos: [texto] }] — productos que
//            van en un solo lote (rayado en el mapa) y se agregan al llegar ahí
//   tanques: { resumen, grupos: [{ titulo, recorridos: [texto], parcial, cargas: [{ nombre, cant }] }] }
// ─────────────────────────────────────────────────────────────────────────────
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

export const muestraRayada = '<span style="display:inline-block;width:22px;height:12px;vertical-align:-2px;margin-right:6px;border:1px solid #D32F2F;background:repeating-linear-gradient(135deg,#FFC800 0 3px,#D32F2F 3px 5px);-webkit-print-color-adjust:exact;print-color-adjust:exact;"></span>'

export const htmlParciales = parciales => (parciales || []).map(p => `<div style="margin-top:16px;padding:12px 14px;background:#FDECEA;border:2px solid #D32F2F;border-radius:6px;font-size:13px;page-break-inside:avoid;">
      <div style="font-size:11px;font-weight:700;color:#B71C1C;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">${muestraRayada}Solo en ${esc(p.donde)}</div>
      <div style="font-size:15px;">Agregar <b>${esc(p.total)} de ${esc(p.producto)}</b> <span style="color:#666;font-size:12px;">(${esc(p.dosis)} en ${esc(p.ha)} ha)</span></div>
      ${p.pasos.map((t, i) => `<div style="margin-top:${i ? 4 : 8}px;"><b>${i + 1}.</b> ${esc(t)}</div>`).join('')}
    </div>`).join('')

// Solo el contenido (sirve para la ventana, para imprimir y para la imagen)
export function cuerpoHojaTanques({ titulo, subtitulo, operario, mapaUrl, lotes, receta, haTxt, tanques, parciales = [] }) {
  const V = '#1E5C2E', A = '#1A3D6B'
  const sec = t => `<div style="font-size:11px;font-weight:700;color:${V};text-transform:uppercase;letter-spacing:.08em;margin-bottom:8px;">${t}</div>`
  const th = (t, al) => `<th style="white-space:nowrap;padding:8px 12px;text-align:${al};border-bottom:2px solid ${V};font-size:11px;text-transform:uppercase;color:${V};">${t}</th>`
  return `<div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;padding:24px;background:#fff;color:#222;">
  <div style="background:${V};color:#fff;padding:16px 20px;border-radius:8px 8px 0 0;">
    <div style="font-size:18px;font-weight:900;letter-spacing:1px;margin-bottom:4px;">ORDEN DE TRABAJO — ${esc(titulo).toUpperCase()}</div>
    <div style="font-size:13px;opacity:0.9;">${esc(subtitulo)}</div>
  </div>
  <div style="border:2px solid ${V};border-top:none;border-radius:0 0 8px 8px;padding:20px;">
    ${operario ? `<div style="margin-bottom:16px;font-size:13px;"><span style="color:#666;">Operario / Equipo:</span> <strong>${esc(operario)}</strong></div>` : ''}
    ${mapaUrl ? `<div style="margin-bottom:18px;border:1px solid #e5e5e5;border-radius:6px;padding:6px;"><img src="${mapaUrl}" style="width:100%;display:block;" alt="Mapa de los lotes" />${parciales.map(p => `<div style="font-size:12px;padding:8px 6px 2px;">${muestraRayada}<b>${esc(p.donde)}</b>: agregar ${esc(p.total)} de ${esc(p.producto)}</div>`).join('')}</div>` : ''}
    ${sec(lotes.length > 1 ? 'Lotes — en orden de recorrido' : 'Lote')}
    <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:18px;"><tbody>${lotes.map((l, i) => `<tr>
      <td style="padding:6px 12px;border-bottom:1px solid #ddd;font-weight:500;">${lotes.length > 1 ? `<b style="color:${V};">${i + 1}.</b> ` : ''}${esc(l.nombre)}</td>
      <td style="padding:6px 12px;border-bottom:1px solid #ddd;text-align:right;font-weight:700;">${esc(l.ha)} ha</td></tr>`).join('')}</tbody></table>
    ${sec('Insumos — en orden de carga')}
    <div style="font-size:11px;color:#666;margin:-4px 0 10px;">Con la máquina por la mitad o 3/4 de agua y el agitador andando, cargar de arriba para abajo; al final completar con agua.</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="background:#f0f7f1;">${th('Producto', 'left')}${th('Tipo', 'center')}${th('Dosis/ha', 'center')}${th(`Total (${esc(haTxt)} ha)`, 'right')}</tr></thead>
      <tbody>${receta.map((r, i) => `<tr>
        <td style="padding:8px 12px;border-bottom:1px solid #ddd;font-weight:500;"><b style="color:${V};">${i + 1}.</b> ${esc(r.nombre)}${r.nota ? `<div style="font-size:11px;color:#666;">${esc(r.nota)}</div>` : ''}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:center;">${esc(r.tipo || '—')}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:center;font-weight:600;white-space:nowrap;">${esc(r.dosis)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:right;font-weight:700;white-space:nowrap;color:${V};">${esc(r.total)}</td></tr>`).join('')}</tbody>
    </table>
    ${tanques ? `<div style="margin-top:16px;padding:12px 14px;background:#EEF3FA;border-radius:6px;font-size:13px;">
      <div style="font-size:11px;font-weight:700;color:${A};text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">Caldo y carga del equipo</div>
      <div>${esc(tanques.resumen)}</div>
      ${tanques.grupos.map(g => `<div style="margin-top:10px;page-break-inside:avoid;">
        <div style="font-weight:700;color:${g.parcial ? '#B26B00' : A};">${esc(g.titulo)}</div>
        ${g.recorridos.map(t => `<div style="font-size:12px;color:#555;margin-top:2px;">${esc(t)}</div>`).join('')}
        <table style="width:100%;border-collapse:collapse;margin-top:4px;"><tbody>${g.cargas.map((c, i) => `<tr>
          <td style="padding:6px 10px;border-bottom:1px solid #d8e0eb;"><b style="color:${A};">${i + 1}.</b> ${esc(c.nombre)}</td>
          <td style="padding:6px 10px;border-bottom:1px solid #d8e0eb;text-align:right;font-weight:700;">${esc(c.cant)}</td></tr>`).join('')}</tbody></table>
      </div>`).join('')}
    </div>` : ''}${htmlParciales(parciales)}
  </div>
  <div style="text-align:right;font-size:10px;color:#aaa;margin-top:8px;">RAMONDA HNOS S.A. · Pedro Barciocco 1221 · TEL: 3574-442656</div>
</div>`
}

export const paginaHojaTanques = cuerpo => `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Orden de trabajo</title><style>*{box-sizing:border-box}body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{size:A4;margin:8mm}@media print{body>div{padding:0 !important}}</style></head><body>${cuerpo}</body></html>`

// La misma hoja como imagen PNG (para WhatsApp): el navegador dibuja el HTML
// adentro de un SVG y de ahí pasa a un canvas, sin librerías.
export async function imagenHojaTanques(cuerpo, nombre) {
  const ANCHO = 680, ESCALA = 2
  const caja = document.createElement('div')
  caja.style.cssText = `position:fixed;left:-9999px;top:0;width:${ANCHO}px;background:#fff`
  caja.innerHTML = `<style>.hoja-img *{box-sizing:border-box}</style><div class="hoja-img">${cuerpo}</div>`
  document.body.appendChild(caja)
  try {
    await Promise.all([...caja.querySelectorAll('img')].map(i => i.decode().catch(() => null)))
    const alto = Math.ceil(caja.getBoundingClientRect().height)
    const xml = new XMLSerializer().serializeToString(caja.querySelector('.hoja-img'))
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ANCHO * ESCALA}" height="${alto * ESCALA}" viewBox="0 0 ${ANCHO} ${alto}"><foreignObject width="${ANCHO}" height="${alto}"><div xmlns="http://www.w3.org/1999/xhtml"><style>.hoja-img *{box-sizing:border-box}</style>${xml}</div></foreignObject></svg>`
    const im = new Image()
    await new Promise((ok, mal) => { im.onload = ok; im.onerror = () => mal(new Error('este navegador no puede armar la imagen')); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) })
    const cv = document.createElement('canvas'); cv.width = ANCHO * ESCALA; cv.height = alto * ESCALA
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(im, 0, 0)
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'))
    return new File([blob], nombre, { type: 'image/png' })
  } finally { caja.remove() }
}
