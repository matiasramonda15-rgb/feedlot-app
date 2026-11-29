// Lógica compartida de Servicios — registrar una labor (siembra, pulverización,
// etc.) prestada a un tercero o propia.
//
// Nota: igual que en Ingresos y Ventas, esta función NUNCA crea un contacto
// nuevo en la tabla `contactos` — el cliente se guarda como texto libre en el
// servicio. Crear contactos de verdad es exclusivo del módulo Contactos.

// datos: { campania, tipoServicio ('propio'|'tercero'), cliente, labor, cultivo,
//          campo, nroLote, fecha, hectareas, empleado1, empleado2, observaciones,
//          total, precioHa, estadoPago }
// Devuelve { data, error } — data es la fila creada (con su id)
export async function registrarServicioTercero(supabase, datos) {
  if (!datos.hectareas || !datos.labor) return { data: null, error: { message: 'Completá labor y hectáreas' } }
  const esPropio = datos.tipoServicio === 'propio'
  if (!esPropio && !datos.cliente) return { data: null, error: { message: 'Ingresá el cliente' } }

  const clienteFinal = esPropio ? 'Ramonda Hnos SA' : (datos.cliente || '').trim()

  const { data, error } = await supabase.from('servicios_terceros').insert({
    campania: datos.campania || null,
    cliente: clienteFinal,
    labor: datos.labor,
    cultivo: datos.cultivo || null,
    tipo_servicio: datos.tipoServicio,
    campo: datos.campo || null,
    nro_lote: datos.nroLote || null,
    fecha: datos.fecha,
    hectareas: parseFloat(datos.hectareas),
    empleado1: datos.empleado1 || null,
    empleado2: datos.empleado2 || null,
    observaciones: datos.observaciones || null,
    total: datos.total || null,
    precio_ha: datos.precioHa || null,
    estado: 'pendiente',
    estado_pago: datos.estadoPago || 'pendiente',
  }).select().single()
  return { data, error }
}

// ── Corregir un servicio propio → se corrige también en Agricultura ─────────
// Un servicio propio (ej. una siembra de Martín) tiene su orden de trabajo en
// Agricultura, y si es una siembra, además la fecha de siembra en la campaña
// (plan_cultivos). Si se corrige la fecha o las hectáreas en un lado, tiene
// que quedar igual en los otros: antes se corregía solo en Servicios y en
// Agricultura quedaba la fecha vieja.
// - fecha: se pasa a la orden y, si es siembra, a la campaña.
// - hectáreas: se pasan a la orden; los kg usados de cada insumo NO cambian
//   (es lo que se usó de verdad), se recalcula la dosis por ha y el costo/ha.
// Devuelve { error } (null si salió todo bien o no había orden vinculada).
export async function sincronizarOrdenConServicio(supabase, ordenId, { fecha, hectareas }) {
  if (!ordenId) return { error: null }
  const { data: o, error } = await supabase.from('ordenes_trabajo')
    .select('id, tipo, fecha, superficie_ha_real, plan_id, productos, costo_total').eq('id', ordenId).single()
  if (error) return { error }
  const cambios = {}
  if (fecha && fecha !== o.fecha) { cambios.fecha = fecha; cambios.fecha_realizada = fecha }
  const ha = parseFloat(hectareas)
  if (ha > 0 && ha !== parseFloat(o.superficie_ha_real)) {
    cambios.superficie_ha_real = ha
    if (parseFloat(o.costo_total)) cambios.costo_ha = Math.round(parseFloat(o.costo_total) / ha)
    if (Array.isArray(o.productos)) {
      cambios.productos = o.productos.map(p => {
        const t = parseFloat(String(p.total ?? '').replace(',', '.'))
        return t ? { ...p, dosis: String(Math.round(t / ha * 1000) / 1000), dosis_exacta: t / ha } : p
      })
    }
  }
  if (Object.keys(cambios).length) {
    const { error: e } = await supabase.from('ordenes_trabajo').update(cambios).eq('id', o.id)
    if (e) return { error: e }
  }
  if (cambios.fecha) return sincronizarFechaSiembra(supabase, o, fecha)
  return { error: null }
}

// Si la orden es una siembra, la fecha de siembra de la campaña acompaña.
// Solo se cambia si la campaña tenía la fecha vieja de esta orden (o ninguna):
// si tiene otra, alguien la cargó a propósito y no se pisa.
// orden: { tipo, plan_id, fecha (la fecha ANTES del cambio) }
export async function sincronizarFechaSiembra(supabase, orden, fechaNueva) {
  if (!/^siembra/i.test(orden?.tipo || '') || !orden.plan_id || !fechaNueva) return { error: null }
  const { data: plan, error } = await supabase.from('plan_cultivos').select('id, fecha_siembra').eq('id', orden.plan_id).single()
  if (error) return { error }
  if (plan.fecha_siembra && plan.fecha_siembra !== orden.fecha) return { error: null }
  const { error: e } = await supabase.from('plan_cultivos').update({ fecha_siembra: fechaNueva }).eq('id', plan.id)
  return { error: e }
}
