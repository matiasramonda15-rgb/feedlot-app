const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }

// Saldo de una compra de hacienda repartido en sus cuotas: se toman los
// vencimientos de las facturas (cuotas_pago o, si no hay, los de
// facturas_feria), se les descuenta lo ya pagado empezando por la más vieja,
// y lo que queda de cada una cae en su fecha. Así una compra a 30-60-90 no
// aparece entera en el mes de la primera cuota. Sin facturas: se usan los
// días del plazo ("30-60" = mitad a 30 y mitad a 60 días del ingreso). La
// parte sin factura (monto_negro) también se reparte según el plazo.
// Fechas de un plazo "30-60" / "30/60/90" contadas desde el ingreso
function fechasPlazo(l) {
  const dias = String(l.plazo_dias || '').split(/[-/,;\s]+/).map(d => parseInt(d)).filter(d => !isNaN(d) && d >= 0)
  if (!l.fecha_ingreso || !dias.length) return []
  return dias.map(d => {
    const x = new Date(l.fecha_ingreso + 'T12:00:00'); x.setDate(x.getDate() + d)
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
  })
}

// Monto repartido en cuotas iguales según el plazo (un solo plazo o sin plazo:
// todo a la fecha de vencimiento cargada, o a la de ingreso).
function cuotasPorPlazo(l, monto) {
  const fechas = fechasPlazo(l)
  if (fechas.length < 2) return [{ fecha: l.fecha_vencimiento_pago || fechas[0] || l.fecha_ingreso, monto }]
  return fechas.map(fecha => ({ fecha, monto: monto / fechas.length }))
}

// Total de una compra de hacienda: lo facturado (facturas de feria, con sus
// gastos) MÁS lo que se paga sin factura (monto_negro). Sin facturas, lo de
// la gestión comercial (facturado + IVA + sin factura).
export function totalCompraLote(l) {
  const fact = (l.facturas_feria || []).reduce((s, f) => s + (num(f.total_factura_manual) || num(f.total_factura)), 0)
  if (fact > 0) return fact + num(l.monto_negro)
  const ivaCalc = l.monto_facturado != null ? Math.round(num(l.monto_facturado) * (num(l.iva_pct) || 10.5) / 100) : num(l.iva_monto)
  const gc = (l.monto_facturado != null || l.monto_negro != null) ? num(l.monto_facturado) + ivaCalc + num(l.monto_negro) : 0
  return gc || num(l.monto_total_con_iva)
}

export function cuotasPendientesLote(l, saldo, pagado) {
  const fuente = (Array.isArray(l.cuotas_pago) && l.cuotas_pago.length) ? l.cuotas_pago : (l.facturas_feria || [])
  const venc = fuente.flatMap(f => (f?.vencimientos || []).map(v => ({ fecha: v.fecha, monto: num(v.monto) })))
    .filter(v => v.fecha && v.monto > 0)
  if (!venc.length) {
    // Sin facturas con vencimientos: el total según el plazo ("30-60" =
    // mitad a 30 y mitad a 60 días del ingreso). Cuando se carga la factura,
    // mandan los vencimientos de la factura.
    venc.push(...cuotasPorPlazo(l, saldo + num(pagado)))
  } else if (num(l.monto_negro) > 0) {
    // Con factura: la parte sin factura también se paga según el plazo
    venc.push(...cuotasPorPlazo(l, num(l.monto_negro)))
  }
  venc.sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''))
  let resto = num(pagado)
  const quedan = []
  venc.forEach(v => {
    const usa = Math.min(resto, v.monto)
    resto -= usa
    if (v.monto - usa > 0.5) quedan.push({ fecha: v.fecha, monto: v.monto - usa })
  })
  if (!quedan.length) return [{ fecha: venc[venc.length - 1].fecha, monto: saldo }]
  // Que la suma dé justo el saldo (redondeos, gastos de feria fuera de las cuotas…)
  const dif = saldo - quedan.reduce((t, q) => t + q.monto, 0)
  quedan[quedan.length - 1].monto += dif
  return quedan.filter(q => q.monto > 0.5)
}
