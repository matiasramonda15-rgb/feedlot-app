const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n }

// Saldo de una compra de hacienda repartido en sus cuotas: se toman los
// vencimientos de las facturas (cuotas_pago o, si no hay, los de
// facturas_feria), se les descuenta lo ya pagado empezando por la más vieja,
// y lo que queda de cada una cae en su fecha. Así una compra a 30-60-90 no
// aparece entera en el mes de la primera cuota. Sin facturas: se usan los
// días del plazo ("30-60" = mitad a 30 y mitad a 60 días del ingreso).
export function cuotasPendientesLote(l, saldo, pagado) {
  const fuente = (Array.isArray(l.cuotas_pago) && l.cuotas_pago.length) ? l.cuotas_pago : (l.facturas_feria || [])
  const venc = fuente.flatMap(f => (f?.vencimientos || []).map(v => ({ fecha: v.fecha, monto: num(v.monto) })))
    .filter(v => v.fecha && v.monto > 0).sort((a, b) => a.fecha.localeCompare(b.fecha))
  // Sin facturas con vencimientos: si el plazo dice varias cuotas ("30-60",
  // "30/60/90", "30,60"), el total se divide en partes iguales y cada una
  // vence a esos días de la fecha de ingreso. Un solo plazo: la fecha de
  // vencimiento cargada, como antes.
  if (!venc.length) {
    const dias = String(l.plazo_dias || '').split(/[-/,;\s]+/).map(d => parseInt(d)).filter(d => !isNaN(d) && d >= 0)
    const base = l.fecha_ingreso
    if (dias.length < 2 || !base) return [{ fecha: l.fecha_vencimiento_pago || l.fecha_ingreso, monto: saldo }]
    const total = saldo + num(pagado)
    dias.forEach(d => {
      const x = new Date(base + 'T12:00:00'); x.setDate(x.getDate() + d)
      venc.push({ fecha: `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`, monto: total / dias.length })
    })
  }
  let resto = pagado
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

