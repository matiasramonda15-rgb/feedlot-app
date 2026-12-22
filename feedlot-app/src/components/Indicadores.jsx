import { useState, useEffect } from 'react'
import { supabase } from '../supabase'

// ─────────────────────────────────────────────────────────────────────────────
// Indicadores de la empresa (Administración → Indicadores)
//
// 1. Resultado mensual y anual por actividad (sale de Reportes) y ganancia
//    por variación de patrimonio (sale de las fotos diarias de Patrimonio).
// 2. Liquidez a 30/60/90 días (sale del Presupuesto).
// 3. Endeudamiento y cobertura de cuotas.
// 4. Rentabilidad sobre el patrimonio.
// 5. Retiros de socios contra la ganancia.
//
// Reportes, Presupuesto y Patrimonio guardan un resumen cada vez que se abren;
// acá se lee lo último guardado (con su fecha).
// ─────────────────────────────────────────────────────────────────────────────

const ACT = [
  { key: 'feedlot', label: '🐄 Feedlot' },
  { key: 'agricultura', label: '🌾 Agricultura' },
  { key: 'servicios', label: '🚜 Servicios' },
]
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const nombreMes = mk => { const [y, m] = mk.split('-'); return `${MESES[parseInt(m) - 1]} ${y.slice(2)}` }
const fFecha = iso => iso ? new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : '—'

export default function Indicadores({ S, fm, cotiz }) {
  const [d, setD] = useState(null)

  useEffect(() => {
    (async () => {
      const [{ data: cfg }, { data: hist }, { data: ret }, { data: cred }] = await Promise.all([
        supabase.from('configuracion').select('clave, valor').in('clave', ['resultados_reportes', 'liquidez_presupuesto']),
        supabase.from('patrimonio_historial').select('*').order('fecha'),
        supabase.from('retiros_socios').select('fecha, monto'),
        supabase.from('pagos_creditos').select('fecha, monto, monto_usd, estado').eq('estado', 'pendiente'),
      ])
      const leer = k => { try { return JSON.parse((cfg || []).find(c => c.clave === k)?.valor || 'null') } catch { return null } }
      setD({ res: leer('resultados_reportes'), liq: leer('liquidez_presupuesto'), hist: hist || [], ret: ret || [], cred: cred || [] })
    })()
  }, [])

  if (!d) return <div style={{ fontSize: 13, color: S.hint, padding: '1rem 0' }}>Calculando indicadores…</div>

  const num = v => parseFloat(v) || 0
  const pct = v => v == null || !isFinite(v) ? '—' : `${(v * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%`
  const veces = v => v == null || !isFinite(v) ? '—' : `${v.toLocaleString('es-AR', { maximumFractionDigits: 1 })} veces`
  const card = (titulo, sub, children) => (
    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1rem', marginBottom: '1.25rem' }}>
      <div style={{ fontWeight: 700, fontSize: 14 }}>{titulo}</div>
      {sub && <div style={{ fontSize: 11, color: S.muted, marginBottom: 10 }}>{sub}</div>}
      {children}
    </div>
  )
  const stat = (label, val, sub, color) => (
    <div style={{ background: S.bg, borderRadius: 8, padding: '10px 12px' }}>
      <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', color: color || S.text }}>{val}</div>
      {sub && <div style={{ fontSize: 11, color: S.muted }}>{sub}</div>}
    </div>
  )
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }
  const th = { padding: '7px 10px', fontSize: 10, color: S.muted, textTransform: 'uppercase', textAlign: 'right', borderBottom: `1px solid ${S.border}` }
  const td = { padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', borderTop: `1px solid ${S.border}` }
  const colorV = v => v > 0 ? S.green : v < 0 ? S.red : S.muted

  // ── Base común: resultado anual (Reportes) y patrimonio (última foto) ──
  const res = d.res
  const resultadoAnual = res ? ACT.reduce((t, a) => t + num(res.anual?.[a.key]?.resultado), 0) : null
  const mesesRes = res?.meses || 0
  const resultadoAnualizado = resultadoAnual != null && mesesRes > 0 ? resultadoAnual / mesesRes * 12 : null
  const foto = d.hist[d.hist.length - 1] || null
  const pn = foto ? num(foto.patrimonio) : null
  const activos = foto ? num(foto.activos) : null
  const pasivos = foto ? num(foto.pasivos) : null

  // ── 1b. Ganancia por variación de patrimonio, mes a mes ──
  // Por cada mes con fotos: (patrimonio al final − al inicio) + retiros del período.
  const porMes = {}
  d.hist.forEach(h => { const mk = h.fecha.slice(0, 7); if (!porMes[mk]) porMes[mk] = []; porMes[mk].push(h) })
  const gananciaPatr = Object.entries(porMes).map(([mk, fotos]) => {
    const ini = fotos[0], fin = fotos[fotos.length - 1]
    const dias = (new Date(fin.fecha) - new Date(ini.fecha)) / 86400000
    const retiros = d.ret.filter(r => r.fecha > ini.fecha && r.fecha <= fin.fecha).reduce((t, r) => t + num(r.monto), 0)
    return { mk, dias, ganancia: num(fin.patrimonio) - num(ini.patrimonio) + retiros, desde: ini.fecha, hasta: fin.fecha }
  }).filter(g => g.dias >= 1)

  // ── 2. Liquidez ──
  const liq = d.liq
  let acumComp = liq ? num(liq.saldoHoy) : 0, acumEst = acumComp
  const filasLiq = (liq?.meses || []).map((m, i) => {
    acumComp += num(m.ingresos) - num(m.egresos)
    acumEst += num(m.ingresos) + num(m.ingresosEstim) - num(m.egresos) - num(m.egresosEstim)
    return { ...m, plazo: ['30 días', '60 días', '90 días'][i], saldoComp: acumComp, saldoEst: acumEst }
  })

  // ── 3. Endeudamiento ──
  const en12 = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10)
  const cuotas12 = d.cred.filter(c => c.fecha && c.fecha <= en12).reduce((t, c) => t + (num(c.monto) || num(c.monto_usd) * (cotiz || 0)), 0)

  // ── 5. Retiros vs ganancia (mismo período que el resultado anual) ──
  const retirosPeriodo = res?.desde ? d.ret.filter(r => (r.fecha || '').slice(0, 7) >= res.desde).reduce((t, r) => t + num(r.monto), 0) : null

  return (
    <div>
      {/* 1. Resultado */}
      {card('1 · Resultado mensual y anual por actividad',
        res ? `Sale de Reportes (actualizado el ${fFecha(res.fecha)}, se renueva cada vez que se abre Reportes) · desde ${nombreMes(res.desde)} · ${mesesRes} ${mesesRes === 1 ? 'mes' : 'meses'}. En USD se pasa todo con el dólar de hoy.` : 'Abrí Reportes una vez para que se guarde el resumen.',
        res && <>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr><th style={{ ...th, textAlign: 'left' }}>Mes</th>{ACT.map(a => <th key={a.key} style={th}>{a.label}</th>)}<th style={th}>Total</th></tr></thead>
              <tbody>
                {(res.mensual || []).map(m => {
                  const tot = ACT.reduce((t, a) => t + num(m[a.key]), 0)
                  return (
                    <tr key={m.mes}>
                      <td style={{ ...td, textAlign: 'left', fontFamily: 'inherit', fontWeight: 600 }}>{nombreMes(m.mes)}</td>
                      {ACT.map(a => <td key={a.key} style={{ ...td, color: colorV(num(m[a.key])) }}>{fm(num(m[a.key]))}</td>)}
                      <td style={{ ...td, fontWeight: 700, color: colorV(tot) }}>{fm(tot)}</td>
                    </tr>
                  )
                })}
                <tr style={{ background: S.bg }}>
                  <td style={{ ...td, textAlign: 'left', fontFamily: 'inherit', fontWeight: 700 }}>Total período</td>
                  {ACT.map(a => <td key={a.key} style={{ ...td, fontWeight: 700, color: colorV(num(res.anual?.[a.key]?.resultado)) }}>{fm(num(res.anual?.[a.key]?.resultado))}</td>)}
                  <td style={{ ...td, fontWeight: 700, color: colorV(resultadoAnual) }}>{fm(resultadoAnual)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div style={{ ...grid, marginTop: 12 }}>
            {stat('Resultado del período', fm(resultadoAnual), `${mesesRes} meses`, colorV(resultadoAnual))}
            {stat('Promedio por mes', fm(mesesRes ? resultadoAnual / mesesRes : null), 'resultado ÷ meses')}
            {stat('Proyectado a 12 meses', fm(resultadoAnualizado), 'si sigue el mismo ritmo', colorV(resultadoAnualizado))}
          </div>
          <div style={{ marginTop: 14, fontWeight: 600, fontSize: 13 }}>Control: ganancia por variación de patrimonio</div>
          <div style={{ fontSize: 11, color: S.muted, marginBottom: 6 }}>Patrimonio al final − al inicio + retiros de socios, con las fotos diarias de Patrimonio. Si se parece al resultado de Reportes, los datos están bien cargados.</div>
          {gananciaPatr.length === 0
            ? <div style={{ fontSize: 12, color: S.hint }}>Todavía no hay dos fotos del patrimonio en un mismo mes. Se arma sola a medida que se abre la pestaña Patrimonio.</div>
            : <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
                <tbody>{gananciaPatr.map(g => (
                  <tr key={g.mk}>
                    <td style={{ ...td, textAlign: 'left', fontFamily: 'inherit', fontWeight: 600 }}>{nombreMes(g.mk)}</td>
                    <td style={{ ...td, color: S.muted, fontFamily: 'inherit' }}>{fFecha(g.desde)} → {fFecha(g.hasta)} ({Math.round(g.dias)} días)</td>
                    <td style={{ ...td, fontWeight: 700, color: colorV(g.ganancia) }}>{fm(g.ganancia)}</td>
                  </tr>
                ))}</tbody>
              </table>}
        </>)}

      {/* 2. Liquidez */}
      {card('2 · Liquidez a 30, 60 y 90 días',
        liq ? `Sale del Presupuesto (actualizado el ${fFecha(liq.fecha)}, se renueva cada vez que se abre). Comprometido = cobros y pagos con fecha (ventas, compras, cuotas, cheques, arriendos). Con estimados = suma además el ritmo de venta y reposición.` : 'Abrí el Presupuesto una vez para que se guarde el resumen.',
        liq && <>
          <div style={{ ...grid, marginBottom: 10 }}>
            {stat('Saldo de caja hoy', fm(liq.saldoHoy), 'según el Presupuesto', colorV(num(liq.saldoHoy)))}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr>{['Plazo', 'Mes', 'Cobros', 'Pagos', 'Saldo (comprometido)', 'Saldo (con estimados)'].map((h, i) => <th key={h} style={{ ...th, textAlign: i < 2 ? 'left' : 'right' }}>{h}</th>)}</tr></thead>
              <tbody>{filasLiq.map(f => (
                <tr key={f.mk + f.label}>
                  <td style={{ ...td, textAlign: 'left', fontFamily: 'inherit', fontWeight: 700 }}>
                    <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, marginRight: 6, background: f.saldoComp < 0 ? S.red : f.saldoComp < Math.abs(num(f.egresos)) * 0.2 ? '#D9A400' : S.green }} />{f.plazo}
                  </td>
                  <td style={{ ...td, textAlign: 'left', fontFamily: 'inherit', color: S.muted }}>{f.label}</td>
                  <td style={{ ...td, color: S.green }}>{fm(f.ingresos)}</td>
                  <td style={{ ...td, color: S.red }}>{fm(f.egresos)}</td>
                  <td style={{ ...td, fontWeight: 700, color: colorV(f.saldoComp) }}>{fm(f.saldoComp)}</td>
                  <td style={{ ...td, color: colorV(f.saldoEst) }}>{fm(f.saldoEst)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div style={{ fontSize: 11, color: S.muted, marginTop: 6 }}>🟢 alcanza con margen · 🟡 alcanza justo · 🔴 falta plata en ese plazo. El saldo de caja depende de que las cajas estén conciliadas.</div>
        </>)}

      {/* 3. Endeudamiento */}
      {card('3 · Endeudamiento', foto ? `Con la última foto del patrimonio (${fFecha(foto.fecha + 'T12:00:00')}).` : 'Abrí la pestaña Patrimonio una vez para que se guarde la foto.',
        foto && <div style={grid}>
          {stat('Deuda / patrimonio', pct(pn ? pasivos / pn : null), 'menos de 50% es holgado', pn && pasivos / pn > 1 ? S.red : pn && pasivos / pn > 0.5 ? '#B07D00' : S.green)}
          {stat('Deuda / activos', pct(activos ? pasivos / activos : null), 'qué parte de lo que tiene es deuda')}
          {stat('Cuotas de créditos próximos 12 meses', fm(cuotas12), 'las de dólares al dólar de hoy')}
          {stat('Cobertura de cuotas', veces(resultadoAnualizado != null && cuotas12 > 0 ? resultadoAnualizado / cuotas12 : null), 'ganancia anual ÷ cuotas · más de 2 es cómodo', resultadoAnualizado != null && cuotas12 > 0 ? (resultadoAnualizado / cuotas12 >= 2 ? S.green : resultadoAnualizado / cuotas12 >= 1 ? '#B07D00' : S.red) : undefined)}
        </div>)}

      {/* 4. Rentabilidad */}
      {card('4 · Rentabilidad sobre el patrimonio', 'Cuánto rinde por año la plata que los socios tienen en la empresa. Comparalo con lo que rendiría alquilar los campos o un plazo fijo en dólares.',
        <div style={grid}>
          {stat('Rentabilidad anual', pct(resultadoAnualizado != null && pn ? resultadoAnualizado / pn : null), 'ganancia proyectada a 12 meses ÷ patrimonio', colorV(resultadoAnualizado))}
          {stat('Ganancia proyectada a 12 meses', fm(resultadoAnualizado))}
          {stat('Patrimonio neto', fm(pn))}
        </div>)}

      {/* 5. Retiros */}
      {card('5 · Retiros de socios contra la ganancia', res ? `Mismo período que el resultado (desde ${nombreMes(res.desde)}). Si se retira más de lo que se gana, el patrimonio se achica aunque la operación ande bien.` : '',
        res && <div style={grid}>
          {stat('Retiros del período', fm(retirosPeriodo), 'todos los socios', S.red)}
          {stat('Resultado del período', fm(resultadoAnual), '', colorV(resultadoAnual))}
          {stat('Se retiró', pct(resultadoAnual > 0 ? retirosPeriodo / resultadoAnual : null), 'de la ganancia', resultadoAnual > 0 && retirosPeriodo / resultadoAnual > 1 ? S.red : resultadoAnual > 0 && retirosPeriodo / resultadoAnual > 0.7 ? '#B07D00' : S.green)}
          {stat('Queda en la empresa', fm(resultadoAnual != null && retirosPeriodo != null ? resultadoAnual - retirosPeriodo : null), 'reinversión', colorV(resultadoAnual - retirosPeriodo))}
        </div>)}
    </div>
  )
}
