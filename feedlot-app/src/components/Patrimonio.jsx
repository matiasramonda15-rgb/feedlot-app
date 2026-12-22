import { useState, useEffect } from 'react'
import { supabase } from '../supabase'

// ─────────────────────────────────────────────────────────────────────────────
// Patrimonio de la empresa (Administración → Patrimonio)
//
// Foto del día: lo que la empresa TIENE (activos) menos lo que DEBE (pasivos),
// con los datos cargados en el sistema. Es un valor contable aproximado, no
// lo que pagaría un comprador por una acción.
// Lo que el sistema no sabe (cultivos implantados, campos propios, caja y
// bancos, otros) se carga a mano abajo y queda guardado en configuración.
// ─────────────────────────────────────────────────────────────────────────────

const AJUSTES_INIT = { cultivos: '', campos_empresa: '', campos: '', caja: '', otros_activos: '', otros_pasivos: '' }

const numAj = (ajustes, k) => parseFloat(String(ajustes?.[k] || '').replace(/\./g, '').replace(',', '.')) || 0
function calcularTotales(d, ajustes) {
  const granos = (d.granos || []).reduce((t, g) => t + g.valor, 0)
  const detalle = {
    activos_fijos: d.activosFijos, hacienda: d.hacienda, alimentos: d.alimentos, granos, insumos_agro: d.insumosAgro, sanidad: d.sanidad,
    a_cobrar: d.aCobrar, cheques: d.cheques, cultivos: numAj(ajustes, 'cultivos'), campos_empresa: numAj(ajustes, 'campos_empresa'), campos: numAj(ajustes, 'campos'), caja: numAj(ajustes, 'caja'), otros_activos: numAj(ajustes, 'otros_activos'),
    creditos: d.creditos, hacienda_a_pagar: d.haciendaAPagar, insumos_a_pagar: d.insumosAPagar, servicios_a_pagar: d.serviciosAPagar, otros_pasivos: numAj(ajustes, 'otros_pasivos'),
  }
  const totA = ['activos_fijos', 'hacienda', 'alimentos', 'granos', 'insumos_agro', 'sanidad', 'a_cobrar', 'cheques', 'cultivos', 'campos_empresa', 'caja', 'otros_activos'].reduce((t, k) => t + (detalle[k] || 0), 0)
  const totP = ['creditos', 'hacienda_a_pagar', 'insumos_a_pagar', 'servicios_a_pagar', 'otros_pasivos'].reduce((t, k) => t + (detalle[k] || 0), 0)
  Object.keys(detalle).forEach(k => { detalle[k] = Math.round(detalle[k] || 0) })
  return { totA, totP, detalle }
}

// Gráfico simple de la evolución del patrimonio neto (SVG, sin librerías)
function GraficoPatrimonio({ S, historial, enUsd, composicion, fm }) {
  const puntos = historial.map(h => ({ fecha: h.fecha, aprox: !!h.detalle?.reconstruido, v: enUsd ? (h.cotizacion_dolar ? h.patrimonio / h.cotizacion_dolar : null) : h.patrimonio })).filter(p => p.v != null)
  if (puntos.length < 2) {
    // Mientras no hay historia, se muestra cómo está compuesto hoy el patrimonio
    const COLORES = ['#1A3D6B', '#3B7DD8', '#7FB3F0', '#2E8B57', '#8BC34A', '#C8873A', '#E0B070', '#9C8F6B', '#8E6CEF', '#5BC0DE', '#B5C99A', '#D9A400']
    const act = (composicion?.activos || []).filter(x => x.val > 0)
    const pas = (composicion?.pasivos || []).filter(x => x.val > 0)
    const totA = act.reduce((t, x) => t + x.val, 0), totP = pas.reduce((t, x) => t + x.val, 0)
    const barra = (items, total, colores) => (
      <div style={{ display: 'flex', height: 26, borderRadius: 6, overflow: 'hidden', width: `${Math.max(total / (totA || 1) * 100, 2)}%` }}>
        {items.map((x, i) => <div key={x.label} title={`${x.label}: ${fm(x.val)}`} style={{ width: `${x.val / total * 100}%`, background: colores[i % colores.length] }} />)}
      </div>
    )
    return (
      <div>
        {totA > 0 && <>
          <div style={{ fontSize: 11, color: S.muted, marginBottom: 3 }}>Lo que tiene · {fm(totA)}</div>
          {barra(act, totA, COLORES)}
          <div style={{ fontSize: 11, color: S.muted, margin: '8px 0 3px' }}>Lo que debe · {fm(totP)}</div>
          {barra(pas, totP || 1, ['#7A1A1A', '#B03A3A', '#D9534F', '#F09595', '#F5C6C6'])}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 11, marginTop: 8 }}>
            {act.map((x, i) => <span key={x.label}><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: COLORES[i % COLORES.length], marginRight: 4 }} />{x.label} {Math.round(x.val / totA * 100)}%</span>)}
          </div>
        </>}
        <div style={{ fontSize: 12, color: S.muted, marginTop: 10 }}>La línea de evolución se arma sola: cada día que alguien abre esta pestaña queda guardada la foto del patrimonio{puntos.length === 1 ? ' (la de hoy ya está guardada)' : ''}. Desde mañana ya aparece el gráfico de cómo varía.</div>
      </div>
    )
  }
  const W = 640, H = 200, pl = 70, pr = 12, pt = 12, pb = 28
  const t0 = new Date(puntos[0].fecha).getTime(), t1 = new Date(puntos[puntos.length - 1].fecha).getTime()
  const vals = puntos.map(p => p.v)
  let lo = Math.min(...vals), hi = Math.max(...vals)
  const pad = (hi - lo) * 0.1 || Math.abs(hi) * 0.05 || 1; lo -= pad; hi += pad
  const x = f => pl + (t1 > t0 ? (new Date(f).getTime() - t0) / (t1 - t0) : 0.5) * (W - pl - pr)
  const y = v => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb)
  const fmtEje = v => enUsd ? `US$ ${(v / 1000).toFixed(0)}k` : `$${(v / 1e6).toFixed(0)}M`
  const ticks = [0, 0.5, 1].map(f => lo + f * (hi - lo))
  const ult = puntos[puntos.length - 1], pri = puntos[0]
  const varPct = pri.v ? (ult.v - pri.v) / Math.abs(pri.v) * 100 : null
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        {ticks.map((t, i) => <g key={i}><line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} stroke={S.border} /><text x={pl - 6} y={y(t) + 4} fontSize="10" textAnchor="end" fill={S.muted}>{fmtEje(t)}</text></g>)}
        {puntos.slice(1).map((p, i) => { const a = puntos[i]; return <line key={p.fecha} x1={x(a.fecha)} y1={y(a.v)} x2={x(p.fecha)} y2={y(p.v)} stroke={S.accent} strokeWidth="2.5" strokeDasharray={a.aprox || p.aprox ? '6 5' : undefined} opacity={a.aprox || p.aprox ? 0.6 : 1} /> })}
        {puntos.map(p => <circle key={p.fecha} cx={x(p.fecha)} cy={y(p.v)} r="4" fill={p.aprox ? '#fff' : S.accent} stroke={S.accent} strokeWidth="2"><title>{`${new Date(p.fecha + 'T12:00:00').toLocaleDateString('es-AR')}: ${fmtEje(p.v)}${p.aprox ? ' (reconstruido, aproximado)' : ''}`}</title></circle>)}
        {puntos.map(p => <text key={'t' + p.fecha} x={x(p.fecha)} y={y(p.v) - 9} fontSize="10" textAnchor="middle" fill={S.muted}>{fmtEje(p.v)}</text>)}
        <text x={pl} y={H - 8} fontSize="10" fill={S.muted}>{new Date(pri.fecha + 'T12:00:00').toLocaleDateString('es-AR')}</text>
        <text x={W - pr} y={H - 8} fontSize="10" fill={S.muted} textAnchor="end">{new Date(ult.fecha + 'T12:00:00').toLocaleDateString('es-AR')}</text>
      </svg>
      {puntos.some(p => p.aprox) && <div style={{ fontSize: 11, color: S.muted }}>○ y línea punteada: fin de septiembre, octubre y noviembre reconstruidos en forma aproximada (hacienda y maíz por flujo; insumos y algunas deudas con el valor de hoy). ● línea llena: fotos reales del día.</div>}
      {varPct != null && <div style={{ fontSize: 12, color: varPct >= 0 ? S.green : S.red, fontWeight: 600 }}>{varPct >= 0 ? '▲' : '▼'} {Math.abs(varPct).toFixed(1)}% desde el {new Date(pri.fecha + 'T12:00:00').toLocaleDateString('es-AR')}{enUsd ? ' (en dólares, cada día con su cotización)' : ' (en pesos nominales; con inflación conviene mirarlo en USD)'}</div>}
    </div>
  )
}

export default function Patrimonio({ S, fm, cotiz, socios }) {
  const [d, setD] = useState(null)
  const [ajustes, setAjustes] = useState(AJUSTES_INIT)
  const [guardando, setGuardando] = useState(false)
  const [historial, setHistorial] = useState([])

  useEffect(() => { cargar() }, [])

  async function cargar() {
    const hace60 = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10)
    const [
      { data: act }, { data: corr }, { data: alim }, { data: agro }, { data: san },
      { data: cred }, { data: lotes }, { data: pcomp }, { data: ventas }, { data: pvent },
      { data: compras }, { data: ordenes }, { data: fletes }, { data: cheq }, { data: cfg },
      { data: ing60 }, { data: ven60 },
      { data: cos }, { data: vgr }, { data: cam }, { data: cfgPrec },
    ] = await Promise.all([
      supabase.from('activos').select('valor_actual, estado'),
      supabase.from('corrales').select('animales, rol'),
      supabase.from('stock_insumos').select('insumo, cantidad_kg, precio_referencia'),
      supabase.from('stock_agro').select('insumo, cantidad, precio_referencia, precio_referencia_usd'),
      supabase.from('stock_sanitario').select('cantidad_ml, precio_referencia, activo'),
      supabase.from('pagos_creditos').select('monto, monto_usd, estado').eq('estado', 'pendiente'),
      supabase.from('lotes').select('id, monto_total_con_iva, estado_pago, es_prueba').neq('estado_pago', 'pagado'),
      supabase.from('pagos_compras').select('lote_id, monto'),
      supabase.from('ventas').select('id, grupo_venta_id, monto_total_grupo, monto_total_con_iva, total, estado_comercial, es_prueba').neq('estado_comercial', 'cobrado'),
      supabase.from('pagos_ventas').select('venta_id, monto'),
      supabase.from('compras_insumos').select('total, estado_pago, es_prueba, pagos_detalle').in('estado_pago', ['pendiente', 'parcial']),
      supabase.from('ordenes_trabajo').select('costo_total, estado_pago, es_propia').eq('estado_pago', 'pendiente'),
      supabase.from('fletes').select('*').eq('estado_pago', 'pendiente'),
      supabase.from('cheques').select('monto, tipo, estado').eq('estado', 'en_cartera'),
      supabase.from('configuracion').select('valor').eq('clave', 'patrimonio_ajustes').maybeSingle(),
      supabase.from('lotes').select('cantidad, kg_bascula, monto_total_con_iva, es_prueba').gte('fecha_ingreso', hace60),
      supabase.from('ventas').select('cantidad, kg_neto, total, es_prueba').gte('creado_en', hace60),
      supabase.from('cosechas').select('cultivo, campana_id, kg_totales'),
      supabase.from('ventas_granos').select('cultivo, campana_id, kg, precio_tn, comprador, fecha').order('fecha', { ascending: false }),
      supabase.from('camiones_granos').select('cultivo, campana_id, kg_final, destino_tipo, destino_detalle'),
      supabase.from('configuracion').select('valor').eq('clave', 'precios_ref_granos').maybeSingle(),
    ])
    const num = v => parseFloat(v) || 0
    const sum = (arr, f) => (arr || []).reduce((t, x) => t + f(x), 0)

    // Hacienda: cabezas × peso promedio en el feedlot × precio promedio por kg
    // (promedios de compras y ventas de los últimos 60 días)
    const ing = (ing60 || []).filter(l => !l.es_prueba && num(l.kg_bascula) > 0)
    const ven = (ven60 || []).filter(v => !v.es_prueba && num(v.kg_neto) > 0)
    const pesoIng = sum(ing, l => num(l.kg_bascula)) / (sum(ing, l => num(l.cantidad)) || 1)
    const pesoVen = sum(ven, v => num(v.kg_neto)) / (sum(ven, v => num(v.cantidad)) || 1)
    const precioIng = sum(ing, l => num(l.monto_total_con_iva)) / (sum(ing.filter(l => num(l.monto_total_con_iva) > 0), l => num(l.kg_bascula)) || 1)
    const precioVen = sum(ven, v => num(v.total)) / (sum(ven, v => num(v.kg_neto)) || 1)
    const cabezas = sum(corr, c => num(c.animales))
    const pesoProm = pesoIng && pesoVen ? (pesoIng + pesoVen) / 2 : pesoVen || pesoIng
    const precioProm = precioIng && precioVen ? (precioIng + precioVen) / 2 : precioVen || precioIng
    const hacienda = cabezas * pesoProm * precioProm

    // Ventas a cobrar: por grupo de venta, lo facturado menos lo cobrado
    const grupos = {}
    ;(ventas || []).filter(v => !v.es_prueba).forEach(v => {
      const g = v.grupo_venta_id || `v${v.id}`
      if (!grupos[g]) grupos[g] = { total: 0, grupo: num(v.monto_total_grupo), ids: [] }
      grupos[g].total += num(v.monto_total_con_iva || v.total)
      grupos[g].ids.push(v.id)
    })
    const aCobrar = Object.values(grupos).reduce((t, g) => {
      const cobrado = sum((pvent || []).filter(p => g.ids.includes(p.venta_id)), p => num(p.monto))
      return t + Math.max((g.grupo || g.total) - cobrado, 0)
    }, 0)

    const haciendaAPagar = (lotes || []).filter(l => !l.es_prueba).reduce((t, l) => {
      const pagado = sum((pcomp || []).filter(p => p.lote_id === l.id), p => num(p.monto))
      return t + Math.max(num(l.monto_total_con_iva) - pagado, 0)
    }, 0)

    // Granos de Agricultura sin vender: cosechado − vendido (incluye traspasos
    // al feedlot) − guardado para semilla, por cultivo y campaña. Se valúan a
    // la pizarra de referencia cargada (US$/tn) o, si no hay, al último precio
    // vendido a terceros; en los dos casos menos 10% de gastos de comercialización.
    let preciosRef = {}
    try { preciosRef = JSON.parse(cfgPrec?.valor || '{}') } catch { /* nada */ }
    const disp = {}
    ;(cos || []).forEach(c => { const k = `${c.cultivo}|${c.campana_id}`; disp[k] = (disp[k] || 0) + num(c.kg_totales) })
    ;(vgr || []).forEach(v => { const k = `${v.cultivo}|${v.campana_id}`; if (k in disp) disp[k] -= num(v.kg) })
    ;(cam || []).filter(c => c.destino_tipo === 'otro' && /semilla/i.test(c.destino_detalle || '')).forEach(c => { const k = `${c.cultivo}|${c.campana_id}`; if (k in disp) disp[k] -= num(c.kg_final) })
    const granos = Object.entries(disp).filter(([, kg]) => kg > 500).map(([k, kg]) => {
      const cultivo = k.split('|')[0]
      const ref = num(preciosRef[cultivo]) * (cotiz || 0)
      const ult = (vgr || []).find(v => v.cultivo === cultivo && !/ramonda/i.test(v.comprador || '') && num(v.precio_tn) > 0)
      const precioTn = (ref || num(ult?.precio_tn)) * 0.9
      return { cultivo, tn: kg / 1000, precioTn, fuente: ref ? 'pizarra de referencia' : ult ? 'última venta' : 'sin precio', valor: kg / 1000 * precioTn }
    })

    setD({
      granos,
      activosFijos: sum((act || []).filter(a => a.estado === 'activo'), a => num(a.valor_actual)),
      hacienda, cabezas, pesoProm, precioProm,
      alimentos: sum((alim || []).filter(s => num(s.cantidad_kg) > 0), s => num(s.cantidad_kg) * num(s.precio_referencia)),
      maizSeco: sum((alim || []).filter(s => /ma[ií]z.*seco/i.test(s.insumo) && num(s.cantidad_kg) > 0), s => num(s.cantidad_kg) * num(s.precio_referencia)),
      insumosAgro: sum(agro, s => Math.max(num(s.cantidad), 0) * (num(s.precio_referencia) || num(s.precio_referencia_usd) * (cotiz || 0))),
      sanidad: sum((san || []).filter(s => s.activo), s => Math.max(num(s.cantidad_ml), 0) * num(s.precio_referencia)),
      aCobrar,
      cheques: sum((cheq || []).filter(c => c.tipo === 'recibido'), c => num(c.monto)),
      creditos: sum(cred, p => num(p.monto) || num(p.monto_usd) * (cotiz || 0)),
      haciendaAPagar,
      // Pendientes y parciales: el total menos lo ya pagado (ej. el maíz aportado por un socio que se le va pagando de a poco)
      insumosAPagar: sum((compras || []).filter(c => !c.es_prueba), c => Math.max(num(c.total) - (c.estado_pago === 'parcial' ? sum(Array.isArray(c.pagos_detalle) ? c.pagos_detalle : [], p => num(p.monto)) : 0), 0)),
      serviciosAPagar: sum((ordenes || []).filter(o => o.es_propia !== true), o => num(o.costo_total)) + sum(fletes, f => num(f.monto)),
    })
    try { if (cfg?.valor) setAjustes({ ...AJUSTES_INIT, ...JSON.parse(cfg.valor) }) } catch { /* valor viejo */ }
  }

  async function guardarAjustes() {
    setGuardando(true)
    const { error } = await supabase.from('configuracion').upsert({ clave: 'patrimonio_ajustes', valor: JSON.stringify(ajustes) }, { onConflict: 'clave' })
    setGuardando(false)
    if (error) alert('No se pudo guardar: ' + error.message)
  }

  // Foto del día: se guarda (o se actualiza) una vez que está calculado, para
  // ir armando la evolución del patrimonio en el tiempo.
  useEffect(() => {
    if (!d) return
    const t = calcularTotales(d, ajustes)
    const hoy = new Date().toLocaleDateString('en-CA')
    const timer = setTimeout(async () => {
      const { error: errFoto } = await supabase.from('patrimonio_historial').upsert({ fecha: hoy, activos: Math.round(t.totA), pasivos: Math.round(t.totP), patrimonio: Math.round(t.totA - t.totP), cotizacion_dolar: cotiz || null, detalle: t.detalle, actualizado_en: new Date().toISOString() }, { onConflict: 'fecha' })
      if (errFoto) console.error('No se pudo guardar la foto del patrimonio', errFoto)
      const { data } = await supabase.from('patrimonio_historial').select('fecha, activos, pasivos, patrimonio, cotizacion_dolar, detalle').order('fecha')
      setHistorial(data || [])
    }, 800)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, ajustes.cultivos, ajustes.campos_empresa, ajustes.campos, ajustes.caja, ajustes.otros_activos, ajustes.otros_pasivos])

  if (!d) return <div style={{ fontSize: 13, color: S.hint, padding: '1rem 0' }}>Calculando patrimonio…</div>

  const aj = k => parseFloat(String(ajustes[k] || '').replace(/\./g, '').replace(',', '.')) || 0
  const activos = [
    { label: 'Maquinaria, herramientas e instalaciones', val: d.activosFijos, nota: 'valor actual cargado en Activos' },
    { label: 'Hacienda', val: d.hacienda, nota: `${d.cabezas} cab × ${Math.round(d.pesoProm)} kg × ${fm(d.precioProm)}/kg (promedios de compras y ventas de los últimos 60 días)` },
    { label: 'Alimentos en stock', val: d.alimentos, nota: `stock × precio de referencia · maíz seco ${fm(d.maizSeco)}` },
    { label: 'Granos sin vender (Agricultura)', val: d.granos.reduce((t, g) => t + g.valor, 0), nota: d.granos.length ? d.granos.map(g => `${g.cultivo} ${g.tn.toLocaleString('es-AR', { maximumFractionDigits: 1 })} t × ${fm(g.precioTn)}/t (${g.fuente} −10%)`).join(' · ') : 'no hay granos sin vender' },
    { label: 'Insumos agrícolas', val: d.insumosAgro, nota: 'stock × precio de referencia' },
    { label: 'Sanidad', val: d.sanidad, nota: 'stock × precio de referencia' },
    { label: 'Ventas de hacienda a cobrar', val: d.aCobrar, nota: 'facturado menos cobrado' },
    { label: 'Cheques de terceros en cartera', val: d.cheques },
    { label: 'Cultivos implantados', val: aj('cultivos'), nota: 'a mano (abajo)' },
    { label: 'Campos a nombre de la empresa', val: aj('campos_empresa'), nota: 'a mano (abajo)' },
    { label: 'Caja y bancos', val: aj('caja'), nota: 'a mano (abajo)' },
    { label: 'Otros activos', val: aj('otros_activos'), nota: 'a mano (abajo)' },
  ]
  const pasivos = [
    { label: 'Créditos (cuotas pendientes)', val: d.creditos, nota: cotiz ? `los de dólares a ${fm(cotiz).replace('US$ ', '$')}` : '' },
    { label: 'Compras de hacienda a pagar', val: d.haciendaAPagar },
    { label: 'Insumos a pagar', val: d.insumosAPagar },
    { label: 'Servicios y fletes a pagar', val: d.serviciosAPagar },
    { label: 'Otros pasivos', val: aj('otros_pasivos'), nota: 'a mano (abajo)' },
  ]
  const totA = activos.reduce((t, x) => t + x.val, 0)
  const totP = pasivos.reduce((t, x) => t + x.val, 0)
  const pn = totA - totP

  const fila = (x, color) => (
    <tr key={x.label} style={{ borderTop: `1px solid ${S.border}` }}>
      <td style={{ padding: '8px 12px' }}>
        <div style={{ fontWeight: 600 }}>{x.label}</div>
        {x.nota && <div style={{ fontSize: 11, color: S.muted }}>{x.nota}</div>}
      </td>
      <td style={{ padding: '8px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: x.val ? color : S.hint, whiteSpace: 'nowrap' }}>{x.val ? fm(x.val) : '—'}</td>
    </tr>
  )
  const tabla = (titulo, filas, total, color) => (
    <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden', flex: '1 1 380px' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead><tr style={{ background: S.bg }}><th colSpan={2} style={{ padding: '8px 12px', textAlign: 'left', fontSize: 11, color: S.muted, textTransform: 'uppercase' }}>{titulo}</th></tr></thead>
        <tbody>{filas.map(x => fila(x, color))}</tbody>
        <tfoot><tr style={{ background: S.bg }}>
          <td style={{ padding: '9px 12px', fontWeight: 700 }}>Total</td>
          <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color }}>{fm(total)}</td>
        </tr></tfoot>
      </table>
    </div>
  )
  const inp = { width: '100%', padding: '6px 8px', fontSize: 13, border: `1px solid ${S.border}`, borderRadius: 6, fontFamily: 'monospace', boxSizing: 'border-box' }

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginBottom: '1.25rem' }}>
        <div style={{ background: S.accentLight, border: `2px solid ${S.accent}`, borderRadius: 10, padding: '1rem' }}>
          <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase', fontWeight: 600 }}>Patrimonio neto</div>
          <div style={{ fontSize: 24, fontWeight: 700, fontFamily: 'monospace', color: S.accent }}>{fm(pn)}</div>
          <div style={{ fontSize: 11, color: S.muted }}>activos − pasivos, al día de hoy</div>
        </div>
        <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1rem' }}>
          <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase', fontWeight: 600 }}>Valor por 1% de acciones</div>
          <div style={{ fontSize: 24, fontWeight: 700, fontFamily: 'monospace' }}>{fm(pn / 100)}</div>
          <div style={{ fontSize: 11, color: S.muted }}>patrimonio neto ÷ 100</div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: '1.25rem' }}>
        {tabla('Lo que tiene (activos)', activos, totA, S.green)}
        {tabla('Lo que debe (pasivos)', pasivos, totP, S.red)}
      </div>

      <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden', marginBottom: '1.25rem' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: S.bg }}>
            {['Socio', '% acciones', 'Le corresponde'].map((h, i) => <th key={h} style={{ padding: '8px 12px', textAlign: i ? 'right' : 'left', fontSize: 11, color: S.muted, textTransform: 'uppercase' }}>{h}</th>)}
          </tr></thead>
          <tbody>
            {socios.map(s => (
              <tr key={s.nombre} style={{ borderTop: `1px solid ${S.border}` }}>
                <td style={{ padding: '8px 12px', fontWeight: 600 }}>{s.nombre}</td>
                <td style={{ padding: '8px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{s.pct}%</td>
                <td style={{ padding: '8px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{fm(pn * s.pct / 100)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {aj('campos') > 0 && (
        <div style={{ background: '#F6F1E7', border: '1px dashed #C8B28A', borderRadius: 10, padding: '0.9rem 1rem', marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 13 }}>🏡 Fuera de la empresa: campos de la familia</div>
            <div style={{ fontSize: 11, color: S.muted, maxWidth: 560 }}>Escriturados a nombre de los hijos con usufructo de los padres, comprados con retiros de socios. No son de Ramonda Hnos S.A., así que no suman al patrimonio ni al valor de la acción.</div>
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', color: '#8A6D3B' }}>{fm(aj('campos'))}</div>
        </div>
      )}

      <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1rem', marginBottom: '1.25rem' }}>
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>📈 Evolución del patrimonio neto</div>
        <GraficoPatrimonio S={S} fm={fm} historial={historial} enUsd={String(fm(1)).startsWith('US$')} composicion={{ activos, pasivos }} />
      </div>

      <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1rem', marginBottom: '1rem' }}>
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>Lo que el sistema no sabe (cargar a mano, en pesos)</div>
        <div style={{ fontSize: 11, color: S.muted, marginBottom: 10 }}>Queda guardado para todos los usuarios. Dejá vacío lo que no corresponda.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          {[['cultivos', 'Cultivos implantados (a costo)'], ['campos_empresa', 'Campos a nombre de la empresa'], ['campos', 'Campos de la familia (NO suman)'], ['caja', 'Caja y bancos'], ['otros_activos', 'Otros activos'], ['otros_pasivos', 'Otros pasivos (impuestos, etc.)']].map(([k, l]) => (
            <div key={k}>
              <div style={{ fontSize: 11, color: S.muted, marginBottom: 3 }}>{l}</div>
              <input type="number" value={ajustes[k]} onChange={e => setAjustes({ ...ajustes, [k]: e.target.value })} placeholder="0" style={inp} />
            </div>
          ))}
        </div>
        <button onClick={guardarAjustes} disabled={guardando} style={{ marginTop: 10, padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando…' : 'Guardar'}</button>
      </div>

      <div style={{ fontSize: 11, color: S.muted, lineHeight: 1.5 }}>
        Es un valor contable aproximado con lo que está cargado en el sistema, no lo que pagaría un comprador por una acción
        (un comprador mira además cuánto gana la empresa por año, y a una participación chica le suele aplicar un descuento).
        No incluye cheques propios todavía no debitados. Para algo formal (venta de acciones, sucesión), validarlo con el contador.
      </div>
    </div>
  )
}
