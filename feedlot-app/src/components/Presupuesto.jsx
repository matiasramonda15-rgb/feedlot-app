import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../supabase'
import { Loader } from './UI'
import { cuotasPendientesLote, totalCompraLote } from '../shared/cuotasLote'

// ─────────────────────────────────────────────────────────────────────────────
// Presupuesto (flujo de fondos)
//
//  · Meses pasados: salen DIRECTO de las cajas (Caja 1 + Caja 2), a través de
//    la vista v_caja_movimientos, que dice de qué actividad y de qué origen es
//    cada movimiento. Así el presupuesto coincide con la caja por construcción:
//    el saldo acumulado de la columna "hasta hoy" es el saldo de caja de hoy.
//  · Meses futuros (y el resto del mes en curso): lo que ya está cargado como
//    pendiente en la app (Cuentas a cobrar / Cuentas a pagar: ventas sin
//    cobrar, compras sin pagar, cuotas de crédito, lotes, fletes, órdenes…),
//    más un promedio de los últimos meses para los gastos que se repiten todos
//    los meses (sueldos, gastos generales, arriendos), más lo que se cargue a
//    mano tocando cualquier celda.
//  · Lo que no es ingreso ni gasto de una actividad (retiros de socios, cuotas
//    de crédito, compra de dólares, ajustes de conciliación) va en renglones
//    aparte, en el Resumen.
//  · Lo "General" (gastos y sueldos de toda la empresa) se reparte en tercios
//    entre las tres actividades, igual que en Reportes.
//  · Cheques propios (cheque o e-cheq emitido): la plata sale el día que se
//    DEBITA (su fecha de pago), no el día que se entregó. Un cheque a 30/60/90
//    aparece en esos meses. Los cheques de terceros cuentan el día que se
//    reciben/entregan; abajo del saldo se ve cuántos hay en cartera.
//  · Canjes (grano o servicios que cancelan una deuda sin pasar por la caja):
//    se muestran en los dos lados, como venta y como compra, para que se vea
//    todo lo vendido y todo lo comprado. Como entran y salen por lo mismo, no
//    cambian el saldo.
// ─────────────────────────────────────────────────────────────────────────────

const S = {
  bg: '#F7F5F0', surface: '#fff', border: '#E2DDD6',
  text: '#1A1916', muted: '#6B6760', hint: '#9E9A94',
  accent: '#1A3D6B', accentLight: '#E8EFF8',
  green: '#1E5C2E', greenLight: '#E8F4EB',
  amber: '#7A4500', amberLight: '#FDF0E0',
  red: '#7A1A1A', redLight: '#FDF0F0',
  purple: '#3D1A6B', purpleLight: '#F0EAFB',
}

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const ACTIVIDADES = ['Feedlot', 'Agricultura', 'Servicios']
// Bloques que no son resultado de ninguna actividad — solo en el Resumen
const NO_RESULTADO = [
  { act: 'Socios', label: 'Retiros de socios' },
  { act: 'Financiero', label: 'Créditos (cuotas)' },
  { act: 'Impuestos', label: 'Impuestos / retenciones' },
  { act: 'Inversiones', label: 'Venta de activos' },
  { act: 'Movimiento interno', label: 'Movimientos internos (compra de dólares)' },
  { act: 'Ajuste', label: 'Ajustes de conciliación' },
  { act: 'Otros', label: 'Otros (cargados a mano)' },
  { act: 'Sin clasificar', label: 'Sin clasificar' },
]
const NOMBRE_GRUPO = {
  'Ventas de hacienda': 'Venta de hacienda',
  'Compras de hacienda': 'Compra de hacienda',
  'Ventas de granos': 'Venta de granos',
  'Servicios': 'Servicios a terceros',
  'Retiros de socios': 'Retiros',
  'Créditos': 'Cuotas',
}
const ORDEN_GRUPOS = ['Venta de hacienda', 'Venta de granos', 'Servicios a terceros', 'Compra de hacienda', 'Compra de insumos', 'Fletes', 'Órdenes de trabajo', 'Arriendos', 'Sueldos', 'Mano de obra servicios', 'Gastos generales', 'Cargado a mano']
// Gastos que se repiten todos los meses: si no hay nada cargado para un mes
// futuro, se sugiere el promedio de los últimos meses (en itálica).
const RECURRENTES = ['Sueldos', 'Gastos generales', 'Mano de obra servicios', 'Arriendos']
const MANO = 'Cargado a mano'
const MESES_VISIBLES = 3  // meses pasados que se ven sin desplegar el archivo
const ESTIM_VENTA = 'estimado (ritmo de venta)'
const ESTIM_COMPRA = 'estimado (reposición)'
const FINALES = ['cobrado', 'rechazado', 'anulado']

const pad = n => String(n).padStart(2, '0')
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const sumarDias = (f, d) => { const x = new Date(f + 'T12:00:00'); x.setDate(x.getDate() + d); return iso(x) }
const finDeMes = mk => { const [y, m] = mk.split('-').map(Number); return iso(new Date(y, m, 0)) }
const num = v => parseFloat(v) || 0
// Vencimiento anotado en las observaciones ("Vence 15/01/2027")
const venceDeObs = obs => { const m = /vence\s+(\d{2})\/(\d{2})\/(\d{4})/i.exec(obs || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : null }
const sumaPagos = arr => (Array.isArray(arr) ? arr : []).reduce((t, p) => t + num(p?.monto), 0)
const fmtF = f => f ? new Date(f + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : '—'
const $ = n => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n)).toLocaleString('es-AR')
function fmt(n) {
  if (!n || Math.abs(n) < 0.5) return ''
  return Math.round(n).toLocaleString('es-AR')
}
// Cheques: igual criterio que la Conciliación
const fechaCobroCheque = c => c.tipo === 'emitido'
  ? (c.fecha_vencimiento || c.fecha_cobro || null)
  : (c.fecha_cobro || (c.fecha_vencimiento ? sumarDias(c.fecha_vencimiento, -30) : null))

// Saca de la descripción del movimiento de caja el "de quién" (cliente,
// proveedor, empleado, categoría de gasto…) para el desglose de cada renglón.
function detalleDe(origen, desc) {
  const d = (desc || '').replace(/\s+/g, ' ').trim()
  const sinParen = s => s.replace(/\s*\([^)]*\)?/g, ' ').trim()
  const tras = s => { const i = s.indexOf(' — '); return i >= 0 ? s.slice(i + 3) : '' }
  const corta = s => s.split(' · ')[0].split(' — ')[0]
  let r
  if (origen === 'Ventas de hacienda') r = d.split(' — ')[0].replace(/^(Cobro )?venta( hacienda)?\s*/i, '').replace(/C-[\wáéíóú]+,?/gi, '').split(' · ')[0]
  else if (origen === 'Compras de hacienda') r = d.split(' — ')[0].replace(/^Pago compra\s*/i, '').replace(/\s+C-[\wáéíóú]+.*$/i, '')
  else if (origen === 'Fletes') r = sinParen(corta(d.replace(/^Flete\s*/i, '')))
  else if (origen === 'Gastos generales') r = (tras(d) || d).split(/:| \(| — /)[0]
  else if (origen === 'Arriendos') r = d.replace(/^Arriendo\s*/i, '').split(' — ')[0]
  else r = sinParen(corta(tras(d)))
  r = sinParen(r || '').replace(/\s+/g, ' ').trim()
  if (!r) r = origen === 'Compra de insumos' ? 'Varios' : (sinParen(corta(d)).slice(0, 40) || 'Sin detalle')
  return r
}

// Trae todas las filas (la API corta en 1000 por consulta)
async function traerTodo(armar) {
  const TAM = 1000
  const out = []
  for (let desde = 0; ; desde += TAM) {
    const { data, error } = await armar().range(desde, desde + TAM - 1)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < TAM) break
  }
  return out
}

// Compras de insumos financiadas con un crédito: la plata sale con las cuotas
// (que ya están en Créditos), no con la compra.
async function idsComprasConCredito() {
  const { data: creditos } = await supabase.from('creditos').select('compra_insumos_id').not('compra_insumos_id', 'is', null)
  const idsDirectos = (creditos || []).map(c => c.compra_insumos_id)
  if (idsDirectos.length === 0) return new Set()
  const { data: comprasBase } = await supabase.from('compras_insumos').select('id, proveedor, fecha').in('id', idsDirectos)
  const claves = new Set((comprasBase || []).map(c => `${c.proveedor}|${c.fecha}`))
  const { data: todas } = await supabase.from('compras_insumos').select('id, proveedor, fecha')
  return new Set((todas || []).filter(c => claves.has(`${c.proveedor}|${c.fecha}`)).map(c => c.id))
}

// Todo lo que está pendiente de cobro o de pago, con su fecha esperada.
// Mismos criterios que Cuentas a cobrar / Cuentas a pagar.
async function cargarPendientes() {
  const [{ data: ve }, { data: sv }, { data: vg }, { data: va }, { data: ci }, { data: gg },
    { data: pc }, { data: fl }, { data: lo }, { data: ot }, { data: arr }, { data: cfg }, idsCredito, { data: ctr }, { data: entr }] = await Promise.all([
    supabase.from('ventas').select('*').neq('estado_comercial', 'cobrado'),
    supabase.from('servicios_terceros').select('*'),
    supabase.from('ventas_granos').select('*'),
    supabase.from('ventas_activos').select('*').neq('estado_cobro', 'cobrado'),
    supabase.from('compras_insumos').select('id, fecha, total, proveedor, insumo_tipo, insumo_nombre, canje_usd, contrato_id, cotizacion_dolar, pagos_detalle, es_prueba, observaciones').in('estado_pago', ['pendiente', 'parcial']).eq('marcado_resuelto', false),
    supabase.from('gastos_generales').select('id, fecha, fecha_vencimiento, monto, proveedor, categoria, actividad, pagos_detalle').eq('estado_pago', 'pendiente').eq('marcado_resuelto', false),
    supabase.from('pagos_creditos').select('id, fecha, monto, monto_usd, nro_cuota, creditos(entidad, descripcion, es_dolares)').eq('estado', 'pendiente').eq('marcado_resuelto', false),
    supabase.from('fletes').select('id, fecha, monto, transportista, pagos_detalle').eq('estado_pago', 'pendiente').eq('marcado_resuelto', false),
    supabase.from('lotes').select('*').neq('estado_pago', 'pagado').eq('marcado_resuelto', false),
    supabase.from('ordenes_trabajo').select('id, fecha, costo_total, estado, proveedor, tipo, pagos_detalle').eq('estado_pago', 'pendiente').eq('marcado_resuelto', false).eq('es_propia', false),
    supabase.from('vencimientos_arriendo').select('id, fecha_vencimiento, monto_total, estado, pagos_detalle, campos(nombre)').neq('estado', 'pagado'),
    supabase.from('configuracion').select('valor').eq('clave', 'cotizacion_dolar_agro').maybeSingle(),
    idsComprasConCredito(),
    supabase.from('contratos_granos').select('*').eq('estado', 'abierto'),
    supabase.from('ventas_granos').select('contrato_id, kg').not('contrato_id', 'is', null),
  ])
  const dolar = num(cfg?.valor)
  const p = []
  const canjes = []
  const add = (act, tipo, grupo, detalle, fecha, monto, nota) => { if (monto > 1000 && fecha) p.push({ act, tipo, grupo, detalle: (detalle || 'Sin detalle').trim(), fecha, monto, nota }) }

  // ── Hacienda: igual que la Gestión Comercial (por grupo de venta) ──
  const ventas = (ve || []).filter(v => !v.es_prueba)
  const pagosV = {}
  if (ventas.length) {
    const pv = await traerTodo(() => supabase.from('pagos_ventas').select('venta_id, monto').in('venta_id', ventas.map(v => v.id)))
    pv.forEach(x => { pagosV[x.venta_id] = (pagosV[x.venta_id] || 0) + num(x.monto) })
  }
  const vistos = new Set()
  ventas.forEach(v => {
    if (v.grupo_venta_id) { if (vistos.has(v.grupo_venta_id)) return; vistos.add(v.grupo_venta_id) }
    const grupo = v.grupo_venta_id ? ventas.filter(x => x.grupo_venta_id === v.grupo_venta_id) : [v]
    const s = k => grupo.reduce((t, x) => t + num(x[k]), 0)
    const totalFact = s('monto_facturado'), totalNegro = s('monto_negro'), totalIva = s('iva_monto'), totalRet = s('retencion_monto')
    const totalCom = grupo.reduce((t, x) => t + ((!x.comision_es_paralela && x.comision_monto) ? num(x.comision_monto) : 0), 0)
    const totalReal = (totalFact + totalIva > 0 || totalNegro > 0) ? (totalFact + totalIva - totalCom - totalRet + totalNegro) : s('total')
    const saldo = totalReal - grupo.reduce((t, x) => t + (pagosV[x.id] || 0), 0)
    const fechaVenta = (v.creado_en || '').slice(0, 10)
    let vence = grupo.map(x => x.fecha_vencimiento_cobro).filter(Boolean).sort()[0]
    if (!vence && fechaVenta) vence = sumarDias(fechaVenta, parseInt(v.plazo_dias) || 0)
    add('Feedlot', 'ingreso', 'Venta de hacienda', v.comprador, vence, saldo, `${v.comprador || ''} · venta ${fmtF(fechaVenta)}`)
  })

  // ── Servicios a terceros sin cobrar ──
  ;(sv || []).filter(s => !s.es_prueba && !['cobrado', 'pagado'].includes(s.estado_pago) && !/ramonda hnos/i.test(s.cliente || '')).forEach(s => {
    const saldo = num(s.total) + num(s.monto_negro) - sumaPagos(s.pagos_detalle)
    const vence = s.fecha_cobro || (s.fecha ? sumarDias(s.fecha, parseInt(s.plazo_pago) || 0) : null)
    add('Servicios', 'ingreso', 'Servicios a terceros', s.cliente, vence, saldo, `${s.cliente || ''} · ${s.labor || 'servicio'}`)
  })

  // ── Granos vendidos a terceros sin cobrar ──
  ;(vg || []).filter(v => !/ramonda hnos/i.test(v.comprador || '') && !/traspaso interno/i.test(v.observaciones || '')).forEach(v => {
    add('Agricultura', 'ingreso', 'Venta de granos', v.comprador, venceDeObs(v.observaciones) || v.fecha, num(v.total) - sumaPagos(v.pagos_detalle), `${v.comprador || ''} · ${v.cultivo || 'grano'}${v.kg ? ` · ${Math.round(num(v.kg)).toLocaleString('es-AR')} kg` : ''}`)
  })

  // ── Canjes ya hechos (grano o servicios que cancelaron una deuda) ──
  // No pasan por la caja, pero se muestran como venta y como compra el día
  // del canje, para que se vea todo lo vendido y lo que se pagó con eso.
  const canjeDe = (arr, act, grupo, quien, fechaBase, nota) => (arr || []).filter(x => x?.tipo === 'canje' && num(x.monto) > 0).forEach(x => {
    const f = x.fecha || fechaBase
    const prov = (x.canje_detalle || '').match(/Galeazzi|GPV/i) ? 'Galeazzi SA' : quien
    canjes.push({ act, tipo: 'ingreso', grupo, detalle: quien, fecha: f, monto: num(x.monto), nota: `${nota} · canje (sin caja)` })
    canjes.push({ act: 'Agricultura', tipo: 'egreso', grupo: 'Compra de insumos', detalle: `${prov} (canje)`, fecha: f, monto: num(x.monto), nota: `${nota} · pagado en canje: ${x.canje_detalle || ''}` })
  })
  ;(vg || []).filter(v => !/ramonda hnos/i.test(v.comprador || '') && !/traspaso interno/i.test(v.observaciones || ''))
    .forEach(v => canjeDe(v.pagos_detalle, 'Agricultura', 'Venta de granos', v.comprador, v.fecha, `${v.comprador || ''} · ${v.cultivo || 'grano'}`))
  ;(sv || []).filter(s => !s.es_prueba && !/ramonda hnos/i.test(s.cliente || ''))
    .forEach(s => canjeDe(s.pagos_detalle, 'Servicios', 'Servicios a terceros', s.cliente, s.fecha, `${s.cliente || ''} · ${s.labor || 'servicio'}`))

  // ── Activos vendidos sin cobrar (no es resultado) ──
  ;(va || []).forEach(a => add('Inversiones', 'ingreso', 'Venta de activos', a.activo_nombre, a.fecha, num(a.monto) - sumaPagos(a.pagos_detalle), `${a.activo_nombre || ''} · ${a.comprador || ''}`))

  // ── Contratos a futuro (ej. trigo vendido antes de cosecha, en USD/tn) ──
  // Lo que falta entregar entra como venta de granos en la fecha de fin de
  // entrega, al dólar de hoy. Los insumos calzados con ese contrato (canje)
  // salen como compra de insumos en esa misma fecha, en USD + el interés del
  // canje hasta la entrega: la diferencia entre los dos es lo que entra en
  // plata. Las compras vinculadas a un contrato abierto no se cuentan abajo
  // como compras comunes (si no, saldrían dos veces).
  const contratosAb = ctr || []
  const idsContratoAb = new Set(contratosAb.map(c => c.id))
  contratosAb.forEach(ct => {
    const fechaEnt = ct.entrega_hasta || ct.entrega_desde || ct.fecha
    const tnEntr = (entr || []).filter(v => v.contrato_id === ct.id).reduce((t, v) => t + num(v.kg), 0) / 1000
    const tnPend = Math.max(0, num(ct.toneladas) - tnEntr)
    const nombre = `${ct.cultivo || 'Grano'} a futuro · ${ct.comprador || ''}`.trim()
    if (tnPend > 0 && dolar) {
      add('Agricultura', 'ingreso', 'Venta de granos', ct.comprador, fechaEnt, tnPend * num(ct.precio_usd_tn) * dolar,
        `${nombre} · ${Math.round(tnPend * 10) / 10} tn × US$${num(ct.precio_usd_tn)} al dólar de hoy`)
    }
    const tasaAnual = num(ct.canje_tasa_pct) * (ct.canje_tasa_periodo === 'mensual' ? 12 : 1)
    ;(ci || []).filter(c => c.contrato_id === ct.id && !c.es_prueba).forEach(c => {
      const usd = num(c.canje_usd) || (num(c.total) && dolar ? (num(c.total) - sumaPagos(c.pagos_detalle)) / (num(c.cotizacion_dolar) || dolar) : 0)
      if (!usd) return
      const dias = Math.max(0, Math.round((new Date(fechaEnt + 'T12:00:00') - new Date((c.fecha || fechaEnt) + 'T12:00:00')) / 86400000))
      const usdConInteres = usd * (1 + tasaAnual / 100 * dias / 365)
      add('Agricultura', 'egreso', 'Compra de insumos', c.proveedor, fechaEnt, usdConInteres * dolar,
        `${c.proveedor || ''} · ${(c.insumo_nombre || '').trim()} · canje ${nombre} · US$${Math.round(usdConInteres).toLocaleString('es-AR')}${tasaAnual ? ' con interés' : ''}`)
    })
  })

  // ── Compras de insumos sin pagar ──
  // Todas, también las que se van a cancelar con grano o con servicios (ej.
  // Galeazzi): lo que se cobre de ese grano/servicio está del lado de los
  // ingresos, así el neto es lo que de verdad queda. Las facturadas en dólares
  // van al dólar de hoy, en la fecha de vencimiento anotada ("Vence dd/mm/aaaa").
  ;(ci || []).filter(c => !c.es_prueba && !idsCredito.has(c.id) && !idsContratoAb.has(c.contrato_id)).forEach(c => {
    const pagado = sumaPagos(c.pagos_detalle)
    const usd = num(c.canje_usd)
    let monto = num(c.total) - pagado, nota = `${c.proveedor || ''} · ${(c.insumo_nombre || '').trim()}`
    if (usd > 0 && dolar) {
      const cot = num(c.cotizacion_dolar) || dolar
      const usdPend = usd - pagado / cot
      monto = usdPend * dolar
      nota += ` · US$${Math.round(usdPend).toLocaleString('es-AR')} al dólar de hoy`
    }
    add(c.insumo_tipo === 'agro' ? 'Agricultura' : 'Feedlot', 'egreso', 'Compra de insumos', c.proveedor, venceDeObs(c.observaciones) || c.fecha, monto, nota)
  })

  // ── Gastos generales sin pagar ──
  ;(gg || []).forEach(g => add(g.actividad || 'General', 'egreso', 'Gastos generales', g.categoria, g.fecha_vencimiento || g.fecha, num(g.monto) - sumaPagos(g.pagos_detalle), `${g.categoria || ''} · ${g.proveedor || ''}`))

  // ── Cuotas de crédito (las de dólares, al dólar de hoy) ──
  ;(pc || []).forEach(c => {
    let monto = num(c.monto)
    let nota = `${c.creditos?.descripcion || c.creditos?.entidad || ''} · cuota ${c.nro_cuota || ''}`
    if (!monto && num(c.monto_usd) && dolar) { monto = num(c.monto_usd) * dolar; nota += ` · US$${Math.round(num(c.monto_usd)).toLocaleString('es-AR')} al dólar de hoy` }
    add('Financiero', 'egreso', 'Cuotas', c.creditos?.descripcion || c.creditos?.entidad, c.fecha, monto, nota)
  })

  // ── Fletes sin pagar ──
  ;(fl || []).forEach(f => add('Feedlot', 'egreso', 'Fletes', f.transportista, f.fecha, num(f.monto) - sumaPagos(f.pagos_detalle), f.transportista))

  // ── Órdenes de trabajo contratadas sin pagar (las emitidas todavía no se hicieron) ──
  ;(ot || []).filter(o => o.estado !== 'emitida').forEach(o => add('Agricultura', 'egreso', 'Órdenes de trabajo', o.proveedor, o.fecha, num(o.costo_total) - sumaPagos(o.pagos_detalle), `${o.proveedor || ''} · ${o.tipo || ''}`))

  // ── Arriendos con monto cargado ──
  ;(arr || []).forEach(a => add('Agricultura', 'egreso', 'Arriendos', a.campos?.nombre, a.fecha_vencimiento, num(a.monto_total) - sumaPagos(a.pagos_detalle), a.campos?.nombre))

  // ── Compras de hacienda con saldo ──
  const lotesPend = (lo || []).filter(l => !l.es_prueba)
  if (lotesPend.length) {
    const pagosL = await traerTodo(() => supabase.from('pagos_compras').select('lote_id, monto').in('lote_id', lotesPend.map(l => l.id)))
    const pag = {}
    pagosL.forEach(x => { pag[x.lote_id] = (pag[x.lote_id] || 0) + num(x.monto) })
    lotesPend.forEach(l => {
      const total = totalCompraLote(l)
      const saldo = total - (pag[l.id] || 0)
      if (saldo <= 1000) return
      const cuotas = cuotasPendientesLote(l, saldo, pag[l.id] || 0)
      cuotas.forEach((q, i) => add('Feedlot', 'egreso', 'Compra de hacienda', l.procedencia, q.fecha, q.monto, `${l.procedencia || ''} · ${l.codigo || ''}${cuotas.length > 1 ? ` · cuota ${i + 1} de ${cuotas.length}` : ''}`))
    })
  }
  return { pendientes: p, canjes }
}

// Datos para estimar las ventas y compras de hacienda de los meses que vienen:
// lo vendido/comprado en los últimos 3 meses cerrados y en el mes en curso
// (cabezas y plata, con IVA, como entra y sale de la caja), el stock de hoy
// y los valores que se hayan fijado a mano (configuracion: presupuesto_hacienda).
async function cargarDatosHacienda() {
  const h = new Date()
  const desde = iso(new Date(h.getFullYear(), h.getMonth() - 3, 1))
  const mkHoy = iso(h).slice(0, 7)
  const [{ data: ve }, { data: lo }, { data: co }, { data: cfg }] = await Promise.all([
    supabase.from('ventas').select('cantidad, creado_en, total, monto_facturado, monto_negro, iva_monto, retencion_monto, comision_monto, comision_es_paralela, es_prueba').gte('creado_en', desde),
    supabase.from('lotes').select('cantidad, fecha_ingreso, facturas_feria, monto_facturado, iva_pct, iva_monto, monto_negro, monto_total_con_iva, es_prueba').gte('fecha_ingreso', desde),
    supabase.from('corrales').select('animales, activo'),
    supabase.from('configuracion').select('valor').eq('clave', 'presupuesto_hacienda').maybeSingle(),
  ])
  const cobroVenta = v => {
    const fact = num(v.monto_facturado), iva = num(v.iva_monto), negro = num(v.monto_negro)
    const com = (!v.comision_es_paralela && v.comision_monto) ? num(v.comision_monto) : 0
    return (fact + iva > 0 || negro > 0) ? fact + iva - com - num(v.retencion_monto) + negro : num(v.total)
  }
  const costoLote = l => {
    const fer = (l.facturas_feria || []).reduce((s, f) => s + (num(f.total_factura_manual) || f.total_factura || 0), 0)
    const ivaCalc = l.monto_facturado != null ? Math.round(l.monto_facturado * (l.iva_pct || 10.5) / 100) : num(l.iva_monto)
    const gc = (l.monto_facturado != null || l.monto_negro != null) ? num(l.monto_facturado) + ivaCalc + num(l.monto_negro) : null
    return fer > 0 ? fer : (gc || num(l.monto_total_con_iva))
  }
  const v3 = { cab: 0, plata: 0 }, c3 = { cab: 0, plata: 0 }
  let vendidasMes = 0, compradasMes = 0
  ;(ve || []).filter(v => !v.es_prueba).forEach(v => {
    const mk = (v.creado_en || '').slice(0, 7)
    if (mk === mkHoy) vendidasMes += v.cantidad || 0
    else if (mk < mkHoy) { v3.cab += v.cantidad || 0; v3.plata += cobroVenta(v) }
  })
  ;(lo || []).filter(l => !l.es_prueba).forEach(l => {
    const mk = (l.fecha_ingreso || '').slice(0, 7)
    if (mk === mkHoy) compradasMes += l.cantidad || 0
    else if (mk < mkHoy) { c3.cab += l.cantidad || 0; c3.plata += costoLote(l) }
  })
  let fijado = {}
  try { fijado = cfg?.valor ? JSON.parse(cfg.valor) : {} } catch { fijado = {} }
  return {
    stock: (co || []).filter(c => c.activo !== false).reduce((t, c) => t + (c.animales || 0), 0),
    vendidasMes, compradasMes,
    sugerido: {
      cabVenta: Math.round(v3.cab / 3), precio: v3.cab ? Math.round(v3.plata / v3.cab) : 0,
      cabCompra: Math.round(v3.cab / 3), costo: c3.cab ? Math.round(c3.plata / c3.cab) : 0,
    },
    compraHistorica: Math.round(c3.cab / 3),
    fijado,
  }
}

export default function Presupuesto() {
  const [vista, setVista] = useState('Resumen')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [movs, setMovs] = useState([])
  const [pendientes, setPendientes] = useState([])
  const [canjes, setCanjes] = useState([])
  const [cheques, setCheques] = useState([])
  const [lineas, setLineas] = useState([])
  const [filasExtra, setFilasExtra] = useState([])  // renglones agregados a mano todavía sin ningún valor
  const [editando, setEditando] = useState(null)
  const [valorEditando, setValorEditando] = useState('')
  const [abiertos, setAbiertos] = useState(new Set())
  const [hacienda, setHacienda] = useState(null)
  const [formHac, setFormHac] = useState({})

  // ── Columnas: desde el primer mes con movimientos de caja (máx. 24 atrás) ·
  // mes actual (hasta hoy | resto) · 12 adelante. En pantalla se ven los
  // últimos 3 meses; los anteriores quedan archivados en una sola columna
  // ("Anteriores") que se despliega con un botón.
  const hoyS = iso(new Date())
  const mkHoy = hoyS.slice(0, 7)
  const primerMk = movs.length ? movs[0].fecha.slice(0, 7) : mkHoy
  const columnas = useMemo(() => {
    const h = new Date()
    const [py, pm] = primerMk.split('-').map(Number)
    const atras = Math.min(24, Math.max(MESES_VISIBLES, (h.getFullYear() - py) * 12 + (h.getMonth() + 1 - pm)))
    const cols = []
    for (let i = -atras; i <= 12; i++) {
      const d = new Date(h.getFullYear(), h.getMonth() + i, 1)
      const mk = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
      const label = `${MESES[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`
      const base = { mk, anio: d.getFullYear(), mes: d.getMonth() + 1, actual: i === 0 }
      if (i < 0) cols.push({ ...base, id: `${mk}|r`, proy: false, label, fin: finDeMes(mk) })
      else if (i === 0) {
        cols.push({ ...base, id: `${mk}|r`, proy: false, label, sub: 'hasta hoy', fin: hoyS, hoy: true })
        cols.push({ ...base, id: `${mk}|p`, proy: true, label, sub: 'resto', fin: finDeMes(mk) })
      } else cols.push({ ...base, id: `${mk}|p`, proy: true, label, fin: finDeMes(mk) })
    }
    return cols
  }, [hoyS, primerMk])
  const [verAnteriores, setVerAnteriores] = useState(false)
  const ocultas = useMemo(() => {
    const h = new Date()
    const d = new Date(h.getFullYear(), h.getMonth() - MESES_VISIBLES, 1)
    const corte = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
    return columnas.filter(c => !c.proy && !c.hoy && c.mk < corte)
  }, [columnas])
  const colsVis = useMemo(() => {
    if (verAnteriores || !ocultas.length) return columnas
    const ids = new Set(ocultas.map(c => c.id))
    return [{ id: 'archivo', archivo: true, ocultas, label: 'Anteriores', sub: ocultas.length > 1 ? `${ocultas[0].label} – ${ocultas[ocultas.length - 1].label}` : ocultas[0].label, proy: false }, ...columnas.filter(c => !ids.has(c.id))]
  }, [columnas, ocultas, verAnteriores])

  useEffect(() => { cargar() }, [])

  async function cargar() {
    setLoading(true)
    setError(null)
    try {
      const [m, p, { data: ch }, { data: li }, hac, chMov] = await Promise.all([
        traerTodo(() => supabase.from('v_caja_movimientos').select('caja, id, fecha, tipo, monto, descripcion, origen, actividad, inferido').order('fecha').order('id')),
        cargarPendientes(),
        supabase.from('cheques').select('id, tipo, estado, monto, numero, beneficiario, fecha_cobro, fecha_vencimiento, fecha_emision, creado_en, es_paralelo, caja_oficial_id, caja_paralela_id'),
        supabase.from('presupuesto_lineas').select('*').eq('es_proyeccion', true),
        cargarDatosHacienda(),
        traerTodo(() => supabase.from('v_cheques_movimientos').select('cheque_id, rol, fecha')),
      ])
      setMovs(m)
      setPendientes(p.pendientes)
      setCanjes(p.canjes)
      // Para los meses pasados hace falta saber cuándo entró y cuándo salió
      // cada cheque: entra el día que se cobró la venta (o se cargó) y sale el
      // día que se entregó para pagar algo (o su fecha de cobro, si se depositó).
      const entregaDe = {}, origenDe = {}
      ;(chMov || []).forEach(x => {
        if (!x.fecha) return
        if (x.rol === 'entregado') { if (!entregaDe[x.cheque_id] || x.fecha < entregaDe[x.cheque_id]) entregaDe[x.cheque_id] = x.fecha }
        if (x.rol === 'origen') { if (!origenDe[x.cheque_id] || x.fecha < origenDe[x.cheque_id]) origenDe[x.cheque_id] = x.fecha }
      })
      setCheques((ch || []).map(c => ({ ...c, _entrega: entregaDe[c.id] || null, _origen: origenDe[c.id] || null })))
      setLineas(li || [])
      setHacienda(hac)
      setFormHac(Object.fromEntries(Object.entries(hac.fijado || {}).map(([k, v]) => [k, String(v)])))
    } catch (e) {
      setError(e.message || String(e))
    }
    setLoading(false)
  }

  // ── Modelo: renglones con sus valores por columna ──
  const modelo = useMemo(() => {
    const colIds = new Set(columnas.map(c => c.id))
    const inicio = columnas[0].mk + '-01'
    const filas = new Map()
    const fila = (act, tipo, grupo, detalle) => {
      const id = `${act}|${tipo}|${grupo}|${detalle}`
      if (!filas.has(id)) filas.set(id, { id, act, tipo, grupo, detalle, label: `${grupo} — ${detalle}`, real: {}, auto: {}, items: {}, estim: {}, manual: {} })
      return filas.get(id)
    }
    const colReal = fecha => { const mk = fecha.slice(0, 7); return mk <= mkHoy ? `${mk}|r` : `${mk}|p` }
    const colProy = fecha => { const mk = fecha.slice(0, 7); return mk <= mkHoy ? `${mkHoy}|p` : `${mk}|p` }

    // Cheques propios: el egreso de caja se corre al día que se debita
    const chequePropioDe = {}
    cheques.forEach(ch => {
      if (ch.tipo !== 'emitido' || ['rechazado', 'anulado'].includes(ch.estado)) return
      const fd = fechaCobroCheque(ch)
      if (!fd) return
      if (ch.caja_oficial_id) chequePropioDe[`O|${ch.caja_oficial_id}`] = { ...ch, _debita: fd }
      if (ch.caja_paralela_id) chequePropioDe[`P|${ch.caja_paralela_id}`] = { ...ch, _debita: fd }
    })

    // Real: movimientos de caja
    let saldoInicial = 0, saldoHoy = 0
    const saldoCaja = { O: 0, P: 0 }
    movs.forEach(m => {
      const signo = m.tipo === 'ingreso' ? 1 : -1
      const monto = num(m.monto)
      if (m.fecha <= hoyS) { saldoHoy += signo * monto; saldoCaja[m.caja] = (saldoCaja[m.caja] || 0) + signo * monto }
      const ch = m.tipo !== 'ingreso' ? chequePropioDe[`${m.caja}|${m.id}`] : null
      const fecha = ch && ch._debita > m.fecha ? ch._debita : m.fecha
      if (fecha < inicio) { saldoInicial += signo * monto; return }
      const futuro = fecha > hoyS
      const col = futuro ? colProy(fecha) : colReal(fecha)
      if (!colIds.has(col)) return
      const act = m.actividad || 'Sin clasificar'
      const grupo = NOMBRE_GRUPO[m.origen] || m.origen || 'Sin clasificar'
      const det = act === 'Ajuste' ? (m.caja === 'O' ? 'Caja 1' : 'Caja 2') : detalleDe(m.origen, m.descripcion)
      const f = fila(act, m.tipo === 'ingreso' ? 'ingreso' : 'egreso', grupo, det)
      if (futuro) {
        // Cheque entregado que todavía no se debitó: va como pendiente en su mes
        f.auto[col] = (f.auto[col] || 0) + monto
        if (!f.items[col]) f.items[col] = []
        f.items[col].push(`Cheque propio #${ch.numero || 's/n'}${ch.beneficiario ? ' a ' + ch.beneficiario : ''} · entregado ${fmtF(m.fecha)} · debita ${fmtF(fecha)} · ${$(monto)}`)
      } else f.real[col] = (f.real[col] || 0) + monto
    })

    // Canjes ya hechos: venta y compra el mismo día (no cambian el saldo)
    canjes.forEach(x => {
      if (x.fecha < inicio || x.fecha > hoyS) return
      const col = colReal(x.fecha)
      if (!colIds.has(col)) return
      const f = fila(x.act, x.tipo, x.grupo, x.detalle)
      f.real[col] = (f.real[col] || 0) + x.monto
    })

    // Proyectado: pendientes de cobro / pago (lo vencido va al resto de este mes)
    pendientes.forEach(p => {
      const col = colProy(p.fecha)
      if (!colIds.has(col)) return
      const f = fila(p.act, p.tipo, p.grupo, p.detalle)
      f.auto[col] = (f.auto[col] || 0) + p.monto
      if (!f.items[col]) f.items[col] = []
      f.items[col].push(`${p.nota || p.detalle} · ${p.fecha < hoyS ? 'vencido ' : ''}${fmtF(p.fecha)} · ${$(p.monto)}`)
    })

    // A mano (presupuesto_lineas) — reemplazan el valor de esa celda
    lineas.forEach(l => {
      const mk = `${l.anio}-${pad(l.mes)}`
      if (mk < mkHoy) return
      const col = `${mk}|p`
      if (!colIds.has(col)) return
      const [grupo, ...resto] = (l.categoria || '').split(' — ')
      const detalle = resto.join(' — ') || grupo
      const id = `${l.actividad}|${l.tipo}|${grupo}|${detalle}`
      if (!filas.has(id) && !num(l.monto)) return
      fila(l.actividad, l.tipo, grupo, detalle).manual[col] = num(l.monto)
    })
    // Estimado: promedio de los últimos 3 meses cerrados, para lo que se repite
    const ultimos3 = columnas.filter(c => !c.proy && c.mk < mkHoy).slice(-3)
    const colActualReal = `${mkHoy}|r`
    const gruposRec = new Map()
    filas.forEach(f => {
      if (f.tipo !== 'egreso' || !(RECURRENTES.includes(f.grupo) || (f.act === 'Feedlot' && f.grupo === 'Compra de insumos'))) return
      const k = `${f.act}|${f.grupo}`
      if (!gruposRec.has(k)) gruposRec.set(k, [])
      gruposRec.get(k).push(f)
    })
    gruposRec.forEach((fs, k) => {
      const [act, grupo] = k.split('|')
      const totales = ultimos3.map(c => fs.reduce((t, f) => t + (f.real[c.id] || 0), 0))
      const conDatos = totales.filter(v => v > 0)
      if (conDatos.length < 2) return
      const prom = conDatos.reduce((a, b) => a + b, 0) / conDatos.length
      const est = fila(act, 'egreso', grupo, 'estimado (promedio)')
      columnas.filter(c => c.proy).forEach(c => {
        if (fs.some(f => f.auto[c.id] || f.real[c.id] || f.manual[c.id] != null)) return
        const v = c.actual ? Math.max(0, prom - fs.reduce((t, f) => t + (f.real[colActualReal] || 0), 0)) : prom
        if (v > 0) est.estim[c.id] = v
      })
    })

    // Hacienda: ventas y reposición al ritmo de los últimos meses (o lo fijado).
    // En el mes en curso solo lo que falta para llegar al ritmo mensual.
    const stockProy = {}
    if (hacienda) {
      const ef = { ...hacienda.sugerido, ...hacienda.fijado }
      const fV = ef.cabVenta > 0 && ef.precio > 0 ? fila('Feedlot', 'ingreso', 'Venta de hacienda', ESTIM_VENTA) : null
      const fC = ef.cabCompra > 0 && ef.costo > 0 ? fila('Feedlot', 'egreso', 'Compra de hacienda', ESTIM_COMPRA) : null
      let stock = hacienda.stock
      columnas.filter(c => c.proy).forEach(c => {
        const cabV = c.actual ? Math.max(0, (ef.cabVenta || 0) - hacienda.vendidasMes) : (ef.cabVenta || 0)
        const cabC = c.actual ? Math.max(0, (ef.cabCompra || 0) - hacienda.compradasMes) : (ef.cabCompra || 0)
        if (fV && cabV) { fV.estim[c.id] = cabV * ef.precio; fV.items[c.id] = [`${cabV} cab × ${$(ef.precio)}`] }
        if (fC && cabC) { fC.estim[c.id] = cabC * ef.costo; fC.items[c.id] = [`${cabC} cab × ${$(ef.costo)}`] }
        stock += (fC ? cabC : 0) - (fV ? cabV : 0)
        stockProy[c.id] = stock
      })
    }

    filasExtra.forEach(x => fila(x.act, x.tipo, x.grupo, x.detalle))

    return { filas: [...filas.values()], saldoInicial, saldoHoy, saldoCaja, inicio, stockProy }
  }, [movs, pendientes, canjes, cheques, lineas, filasExtra, columnas, hoyS, mkHoy, hacienda])

  // ── Valor de una celda ──
  function celda(f, c) {
    if (c.archivo) { const v = c.ocultas.reduce((t, h) => t + (f.real[h.id] || 0), 0); return { v, estado: v ? 'real' : 'vacio' } }
    if (!c.proy) { const v = f.real[c.id] || 0; return { v, estado: v ? 'real' : 'vacio' } }
    if (f.manual[c.id] != null) return { v: f.manual[c.id], estado: 'manual' }
    const r = f.real[c.id] || 0, a = f.auto[c.id] || 0, e = f.estim[c.id] || 0
    return { v: r + a + e, estado: e ? 'estimado' : a ? 'auto' : r ? 'real' : 'vacio' }
  }
  const signo = f => f.tipo === 'ingreso' ? 1 : -1
  const neto = (fs, c, factor = 1) => fs.reduce((t, f) => t + signo(f) * celda(f, c).v * factor, 0)
  const filasDe = act => modelo.filas.filter(f => f.act === act)
  const balanceActividad = (act, c) => neto(filasDe(act), c) + neto(filasDe('General'), c, 1 / 3)
  const balanceTotal = c => neto(modelo.filas, c)

  // ── Guardar / borrar un valor a mano ──
  async function guardarCelda(f, c) {
    const txt = String(valorEditando).trim()
    const clave = { actividad: f.act, tipo: f.tipo, categoria: f.label, anio: c.anio, mes: c.mes }
    setEditando(null)
    if (txt === '') {
      const { error: e } = await supabase.from('presupuesto_lineas').delete().match(clave)
      if (e) { alert('Error al borrar: ' + e.message); return }
      setLineas(ls => ls.filter(l => !(l.actividad === clave.actividad && l.tipo === clave.tipo && l.categoria === clave.categoria && l.anio === clave.anio && l.mes === clave.mes)))
      return
    }
    const monto = parseFloat(txt.replace(/\./g, '').replace(',', '.')) || 0
    const { data, error: e } = await supabase.from('presupuesto_lineas')
      .upsert({ ...clave, monto, es_proyeccion: true }, { onConflict: 'actividad,tipo,categoria,anio,mes' }).select().single()
    if (e) { alert('Error al guardar: ' + e.message); return }
    setLineas(ls => [...ls.filter(l => l.id !== data.id), data])
  }

  function agregarRenglon(act, tipo) {
    const nombre = prompt(`Nombre del nuevo renglón de ${tipo === 'ingreso' ? 'ingreso' : 'egreso'} (ej. "Venta de novillos", "Compra de terneros")`)
    if (!nombre || !nombre.trim()) return
    setFilasExtra(xs => [...xs, { act, tipo, grupo: MANO, detalle: nombre.trim() }])
    setAbiertos(a => new Set([...a, `${act}|${tipo}|${MANO}`]))
  }

  async function guardarHacienda() {
    const fijado = {}
    Object.entries(formHac).forEach(([k, v]) => {
      const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.'))
      if (String(v).trim() !== '' && !isNaN(n)) fijado[k] = n
    })
    const { error: e } = await supabase.from('configuracion').upsert({ clave: 'presupuesto_hacienda', valor: JSON.stringify(fijado) }, { onConflict: 'clave' })
    if (e) { alert('Error al guardar: ' + e.message); return }
    setHacienda(h => ({ ...h, fijado }))
  }

  // Liquidez para Administración → Indicadores: saldo de hoy y lo comprometido
  // (cobros y pagos con fecha) del resto de este mes y los 2 siguientes.
  const resumenLiquidez = loading || !modelo ? null : JSON.stringify({
    saldoHoy: Math.round(modelo.saldoHoy || 0),
    meses: columnas.filter(c => c.proy).slice(0, 3).map(c => {
      const suma = (tipo, campo) => Math.round(modelo.filas.filter(f => f.tipo === tipo).reduce((t, f) => t + (f.manual[c.id] != null ? (campo === 'comp' ? f.manual[c.id] : 0) : campo === 'comp' ? (f.real[c.id] || 0) + (f.auto[c.id] || 0) : (f.estim[c.id] || 0)), 0))
      return { label: c.label + (c.sub ? ` (${c.sub})` : ''), mk: c.mk, ingresos: suma('ingreso', 'comp'), egresos: suma('egreso', 'comp'), ingresosEstim: suma('ingreso', 'estim'), egresosEstim: suma('egreso', 'estim') }
    }),
  })
  useEffect(() => {
    if (!resumenLiquidez) return
    const t = setTimeout(() => {
      supabase.from('configuracion').upsert({ clave: 'liquidez_presupuesto', valor: JSON.stringify({ ...JSON.parse(resumenLiquidez), fecha: new Date().toISOString() }) }, { onConflict: 'clave' })
        .then(({ error }) => { if (error) console.error('No se guardó liquidez_presupuesto:', error.message) })
    }, 1500)
    return () => clearTimeout(t)
  }, [resumenLiquidez])

  if (loading) return <Loader />
  if (error) return <div style={{ padding: 20, color: S.red }}>Error al cargar el presupuesto: {error}</div>

  const COLOR_ESTADO = { real: null, auto: S.accent, manual: S.amber, estimado: '#B8A088', vacio: S.hint }
  const bgCol = c => c.archivo ? '#F4F2ED' : c.actual ? (c.proy ? '#FFF6D8' : '#FFFBEA') : 'transparent'
  const tdNum = { padding: '4px 8px', textAlign: 'right', fontFamily: 'monospace', fontSize: 12, minWidth: 82, whiteSpace: 'nowrap' }
  const tdNombre = { padding: '6px 12px', fontSize: 12, position: 'sticky', left: 0, background: S.surface, whiteSpace: 'nowrap', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', zIndex: 1 }
  const toggle = k => { const n = new Set(abiertos); if (n.has(k)) n.delete(k); else n.add(k); setAbiertos(n) }
  const ordenGrupo = g => { const i = ORDEN_GRUPOS.indexOf(g); return i < 0 ? 99 : i }

  // Un renglón de detalle (editable en las columnas proyectadas)
  const renderFila = (f, { color, factor = 1, editable = true, indent = 28, nombre } = {}) => (
    <tr key={f.id + factor} style={{ borderBottom: `1px solid ${S.border}` }}>
      <td style={{ ...tdNombre, paddingLeft: indent, color: S.muted }} title={f.label}>{nombre || f.detalle}{factor !== 1 ? ' (⅓)' : ''}</td>
      {colsVis.map(c => {
        const { v, estado } = celda(f, c)
        const clave = `${f.id}|${c.id}`
        const puede = editable && c.proy && factor === 1
        const esEdit = editando === clave
        const items = c.proy && ['auto', 'estimado'].includes(estado) ? (f.items[c.id] || []) : []
        return (
          <td key={c.id} title={items.length ? items.join('\n') : (estado === 'estimado' ? 'Promedio de los últimos meses (sugerido)' : estado === 'manual' ? 'Cargado a mano — borrá el número para volver al automático' : undefined)}
            onClick={() => { if (puede && !esEdit) { setEditando(clave); setValorEditando(estado === 'manual' ? String(Math.round(v)) : '') } }}
            style={{ ...tdNum, fontStyle: estado === 'estimado' ? 'italic' : 'normal', cursor: puede ? 'pointer' : 'default', background: esEdit ? S.accentLight : bgCol(c), color: COLOR_ESTADO[estado] || color }}>
            {esEdit ? (
              <input autoFocus type="text" inputMode="numeric" value={valorEditando} placeholder={v ? String(Math.round(v)) : ''} onChange={e => setValorEditando(e.target.value)}
                onBlur={() => guardarCelda(f, c)}
                onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setEditando(null) }}
                style={{ width: 80, fontSize: 12, fontFamily: 'monospace', textAlign: 'right', border: `1px solid ${S.accent}`, borderRadius: 3, padding: '2px 4px' }} />
            ) : (fmt(v * factor) || <span style={{ color: S.hint }}>—</span>)}
          </td>
        )
      })}
    </tr>
  )

  // Un grupo (ej. "Compra de insumos") con su total y, desplegado, el detalle
  const renderGrupo = (clave, titulo, fs, { color, factor = 1, editable = true, conSigno = false } = {}) => {
    const abierto = abiertos.has(clave)
    const ultimo = f => f.detalle.startsWith('estimado') ? 1 : 0
    const ordenadas = [...fs].sort((a, b) => ultimo(a) - ultimo(b) || a.detalle.localeCompare(b.detalle))
    return [
      <tr key={clave} style={{ borderBottom: `1px solid ${S.border}`, cursor: 'pointer' }} onClick={() => toggle(clave)}>
        <td style={{ ...tdNombre, fontWeight: 600, color: S.text }}>
          <span style={{ display: 'inline-block', width: 14, color: S.muted, fontSize: 10 }}>{abierto ? '▾' : '▸'}</span>
          {titulo} <span style={{ color: S.hint, fontWeight: 400 }}>({fs.length})</span>
        </td>
        {colsVis.map(c => {
          const t = conSigno ? neto(fs, c, factor) : fs.reduce((s, f) => s + celda(f, c).v * factor, 0)
          const soloEstimado = c.proy && fs.every(f => ['estimado', 'vacio'].includes(celda(f, c).estado)) && t
          return <td key={c.id} style={{ ...tdNum, fontWeight: 600, fontStyle: soloEstimado ? 'italic' : 'normal', color: conSigno ? (t >= 0 ? S.green : S.red) : color, background: bgCol(c) }}>{fmt(t)}</td>
        })}
      </tr>,
      ...(abierto ? ordenadas.map(f => renderFila(f, { color, factor, editable, nombre: conSigno ? `${f.tipo === 'ingreso' ? '+' : '−'} ${f.grupo === f.detalle ? f.detalle : `${f.grupo} · ${f.detalle}`}` : undefined })) : []),
    ]
  }

  const renderSeparador = (texto, color, bg, accion) => (
    <tr key={'sep-' + texto}>
      <td style={{ padding: '8px 12px', fontSize: 10, fontWeight: 700, color, textTransform: 'uppercase', letterSpacing: '.05em', background: bg, position: 'sticky', left: 0, zIndex: 1, whiteSpace: 'nowrap' }}>
        {texto}
        {accion && <button onClick={accion.fn} style={{ marginLeft: 10, fontSize: 10, padding: '2px 8px', borderRadius: 4, border: `1px solid ${color}`, background: S.surface, color, cursor: 'pointer', textTransform: 'none', letterSpacing: 0 }}>{accion.label}</button>}
      </td>
      <td colSpan={colsVis.length} style={{ background: bg }} />
    </tr>
  )

  const renderTotal = (texto, fn, { bg = S.bg, colorFijo, mostrarEn } = {}) => (
    <tr key={'tot-' + texto} style={{ borderTop: `2px solid ${S.border}`, background: bg }}>
      <td style={{ ...tdNombre, fontWeight: 700, background: bg, color: colorFijo || S.text }}>{texto}</td>
      {colsVis.map(c => {
        if (mostrarEn && !mostrarEn(c)) return <td key={c.id} style={{ ...tdNum, background: bg }} />
        const v = fn(c)
        return <td key={c.id} style={{ ...tdNum, fontWeight: 700, color: colorFijo ? (v >= 0 ? colorFijo : S.red) : (v >= 0 ? S.green : S.red), background: c.actual ? bgCol(c) : bg }}>{fmt(v) || '0'}</td>
      })}
    </tr>
  )

  // Secciones de ingresos/egresos de una actividad (+ su tercio de lo General)
  const seccionesActividad = (act, tipo, color) => {
    const propias = filasDe(act).filter(f => f.tipo === tipo)
    const generales = filasDe('General').filter(f => f.tipo === tipo)
    const porGrupo = {}
    propias.forEach(f => { (porGrupo[f.grupo] = porGrupo[f.grupo] || []).push(f) })
    const out = []
    Object.keys(porGrupo).sort((a, b) => ordenGrupo(a) - ordenGrupo(b) || a.localeCompare(b))
      .forEach(g => out.push(...renderGrupo(`${act}|${tipo}|${g}`, g, porGrupo[g], { color })))
    if (generales.length) {
      const porGrupoG = {}
      generales.forEach(f => { (porGrupoG[f.grupo] = porGrupoG[f.grupo] || []).push(f) })
      Object.keys(porGrupoG).sort((a, b) => ordenGrupo(a) - ordenGrupo(b))
        .forEach(g => out.push(...renderGrupo(`${act}|General|${tipo}|${g}`, `${g} · empresa (⅓)`, porGrupoG[g], { color, factor: 1 / 3, editable: false })))
    }
    if (!out.length) out.push(<tr key={`vacio-${tipo}`}><td colSpan={colsVis.length + 1} style={{ padding: '10px 12px', fontSize: 12, color: S.hint }}>Sin {tipo === 'ingreso' ? 'ingresos' : 'egresos'} en este período.</td></tr>)
    return out
  }

  // Cheques todavía no cobrados (incluidos en el saldo de caja) a una fecha
  const chequesAl = c => {
    const fin = c.archivo ? c.ocultas?.[c.ocultas.length - 1]?.fin : c.fin
    if (!fin) return { cartera: 0, propios: 0 }
    // Mes ya cerrado: cómo estaban los cheques el último día de ese mes
    if (!c.hoy && !c.proy) {
      const dia = f => (f || '').slice(0, 10)
      const cartera = cheques.filter(ch => {
        if (ch.tipo !== 'recibido' || ['rechazado', 'anulado'].includes(ch.estado)) return false
        const entra = ch._origen || dia(ch.creado_en)
        if (!entra || entra > fin) return false
        // Si no se sabe cuándo se entregó (cargas viejas), se toma su fecha
        // de cobro: a más tardar ese día ya no estaba en la caja.
        const sale = ch.estado === 'en_cartera' ? null : (ch._entrega || fechaCobroCheque(ch) || dia(ch.creado_en))
        return !sale || sale > fin
      })
      const propios = cheques.filter(ch => {
        if (ch.tipo !== 'emitido' || ['rechazado', 'anulado'].includes(ch.estado)) return false
        const sale = ch.fecha_emision || dia(ch.creado_en)
        const fc = fechaCobroCheque(ch)
        return sale && sale <= fin && fc && fc > fin
      })
      return { cartera: cartera.reduce((t, x) => t + num(x.monto), 0), propios: propios.reduce((t, x) => t + num(x.monto), 0) }
    }
    const cartera = cheques.filter(ch => ch.tipo === 'recibido' && ch.estado === 'en_cartera' && (c.hoy || (fechaCobroCheque(ch) || '') > fin))
    const propios = cheques.filter(ch => {
      if (ch.tipo !== 'emitido' || FINALES.includes(ch.estado)) return false
      const fc = fechaCobroCheque(ch)
      if (!fc) return false
      return fc > (c.hoy ? hoyS : fin)
    })
    return { cartera: cartera.reduce((s, x) => s + num(x.monto), 0), propios: propios.reduce((s, x) => s + num(x.monto), 0) }
  }
  const acumulados = {}
  { let ac = modelo.saldoInicial; columnas.forEach(c => { ac += balanceTotal(c); acumulados[c.id] = ac }) }
  if (ocultas.length) acumulados.archivo = acumulados[ocultas[ocultas.length - 1].id]
  // Saldo con el que arranca lo que se ve en pantalla
  const primeraVisible = colsVis.find(c => !c.archivo)
  const idxPrimera = columnas.findIndex(c => c.id === primeraVisible.id)
  const colPrevia = idxPrimera > 0 ? columnas[idxPrimera - 1] : null
  const saldoArranque = colPrevia ? acumulados[colPrevia.id] : modelo.saldoInicial
  const fechaArranque = colPrevia ? colPrevia.fin : sumarDias(modelo.inicio, -1)

  const cabecera = titulo => (
    <thead>
      <tr style={{ position: 'sticky', top: 0, background: S.bg, zIndex: 3 }}>
        <th style={{ padding: '8px 12px', textAlign: 'left', fontSize: 11, color: S.muted, position: 'sticky', left: 0, background: S.bg, zIndex: 4 }}>{titulo}</th>
        {colsVis.map(c => c.archivo ? (
          <th key={c.id} onClick={() => setVerAnteriores(true)} title="Ver mes por mes"
            style={{ padding: '6px 8px', textAlign: 'right', fontSize: 11, color: S.muted, fontWeight: 600, background: '#EEEBE4', whiteSpace: 'nowrap', lineHeight: 1.2, cursor: 'pointer' }}>
            ▸ {c.label}<div style={{ fontSize: 9, fontWeight: 500 }}>{c.sub}</div>
          </th>
        ) : (
          <th key={c.id} style={{ padding: '6px 8px', textAlign: 'right', fontSize: 11, color: c.proy ? S.accent : S.muted, fontWeight: c.actual ? 700 : 600, background: c.actual ? bgCol(c) : S.bg, whiteSpace: 'nowrap', lineHeight: 1.2 }}>
            {c.label}{c.sub && <div style={{ fontSize: 9, fontWeight: 500 }}>{c.sub}</div>}
          </th>
        ))}
      </tr>
    </thead>
  )
  const marco = children => <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, overflow: 'auto', maxHeight: '75vh' }}><table style={{ borderCollapse: 'collapse', width: '100%' }}>{children}</table></div>

  // Panel de la estimación de hacienda (pestaña Feedlot)
  const panelHacienda = () => {
    if (!hacienda) return null
    const sug = hacienda.sugerido
    const ultimaCol = columnas[columnas.length - 1]
    const campos = [
      { k: 'cabVenta', label: 'Cabezas vendidas por mes', sug: sug.cabVenta, fmtS: v => `${v} cab` },
      { k: 'precio', label: 'Cobro por cabeza vendida', sug: sug.precio, fmtS: $ },
      { k: 'cabCompra', label: 'Cabezas compradas por mes', sug: sug.cabCompra, fmtS: v => `${v} cab` },
      { k: 'costo', label: 'Costo por ternero comprado', sug: sug.costo, fmtS: $ },
    ]
    const cambiado = campos.some(c => String(formHac[c.k] ?? '') !== String(hacienda.fijado[c.k] ?? ''))
    return (
      <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '12px 14px', marginBottom: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: S.text, marginBottom: 2 }}>Estimación de hacienda — meses que vienen</div>
        <div style={{ fontSize: 11, color: S.muted, marginBottom: 10 }}>
          Stock hoy: <b>{hacienda.stock} cab</b>. Sugerido según los últimos 3 meses cerrados (plata con IVA, como entra y sale de la caja). La reposición sugerida es igual a lo que se vende, para mantener el stock (se compraron {hacienda.compraHistorica} cab/mes). Dejá un campo vacío para usar lo sugerido; poné 0 para no estimar.
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {campos.map(c => (
            <label key={c.k} style={{ fontSize: 11, color: S.muted, display: 'flex', flexDirection: 'column', gap: 3 }}>
              {c.label}
              <input type="text" inputMode="numeric" value={formHac[c.k] ?? ''} placeholder={String(c.sug)} onChange={e => setFormHac({ ...formHac, [c.k]: e.target.value })}
                style={{ width: 150, padding: '6px 8px', fontSize: 13, fontFamily: 'monospace', border: `1px solid ${S.border}`, borderRadius: 6 }} />
              <span style={{ fontSize: 10, color: S.hint }}>sugerido: {c.fmtS(c.sug)}</span>
            </label>
          ))}
          <button onClick={guardarHacienda} disabled={!cambiado}
            style={{ padding: '8px 14px', fontSize: 12, fontWeight: 600, borderRadius: 6, border: 'none', background: cambiado ? S.accent : S.border, color: '#fff', cursor: cambiado ? 'pointer' : 'default', marginBottom: 16 }}>Guardar</button>
        </div>
        <div style={{ fontSize: 11, color: S.muted, marginTop: 4 }}>
          Con estos valores el stock pasa de {hacienda.stock} a <b style={{ color: (modelo.stockProy[ultimaCol.id] ?? 0) < hacienda.stock * 0.8 ? S.red : S.text }}>{Math.round(modelo.stockProy[ultimaCol.id] ?? hacienda.stock)} cab</b> en {ultimaCol.label}. Este mes ya se vendieron {hacienda.vendidasMes} y se compraron {hacienda.compradasMes} cab: en "resto" solo va lo que falta para llegar al ritmo mensual.
        </div>
      </div>
    )
  }

  const inferidos = movs.filter(m => m.inferido && m.fecha >= modelo.inicio).length
  const sinClasificar = movs.filter(m => m.actividad === 'Sin clasificar' && m.fecha >= modelo.inicio).length

  return (
    <div>
      <div style={{ marginBottom: '1rem' }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, color: S.text, margin: 0 }}>Presupuesto</h1>
        <div style={{ fontSize: 13, color: S.muted, marginTop: 4, maxWidth: 900 }}>
          Meses pasados: lo que realmente entró y salió de las cajas (Caja 1 + Caja 2). Del resto del mes en adelante: lo pendiente de cobro y de pago cargado en la app, más el promedio de los gastos de todos los meses. Tocá cualquier celda proyectada para cargarla a mano.
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: '0.75rem', flexWrap: 'wrap' }}>
        {['Resumen', ...ACTIVIDADES].map(a => (
          <button key={a} onClick={() => setVista(a)}
            style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, borderRadius: 6, border: `1px solid ${vista === a ? S.accent : S.border}`, background: vista === a ? S.accent : (a === 'Resumen' ? S.purpleLight : S.surface), color: vista === a ? '#fff' : (a === 'Resumen' ? S.purple : S.muted), cursor: 'pointer' }}>
            {a}
          </button>
        ))}
        {ocultas.length > 0 && (
          <button onClick={() => setVerAnteriores(v => !v)} style={{ marginLeft: 'auto', padding: '8px 12px', fontSize: 12, borderRadius: 6, border: `1px solid ${S.border}`, background: verAnteriores ? S.accentLight : S.surface, color: verAnteriores ? S.accent : S.muted, cursor: 'pointer' }}>
            {verAnteriores ? '◂ Archivar meses anteriores' : `▸ Ver meses anteriores (${ocultas.length})`}
          </button>
        )}
        <button onClick={cargar} style={{ marginLeft: ocultas.length > 0 ? 0 : 'auto', padding: '8px 12px', fontSize: 12, borderRadius: 6, border: `1px solid ${S.border}`, background: S.surface, color: S.muted, cursor: 'pointer' }}>↻ Actualizar</button>
      </div>

      <div style={{ fontSize: 11, color: S.hint, marginBottom: 8, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        <span><b style={{ color: S.text }}>■</b> real (caja)</span>
        <span><b style={{ color: S.accent }}>■</b> pendiente cargado en la app (pasá el mouse para ver el detalle)</span>
        <span style={{ fontStyle: 'italic' }}><b style={{ color: '#B8A088' }}>■</b> estimado (promedio)</span>
        <span><b style={{ color: S.amber }}>■</b> cargado a mano</span>
        {inferidos > 0 && <span>· {inferidos} movimientos de caja sin vínculo se clasificaron por su descripción</span>}
        {sinClasificar > 0 && <span style={{ color: S.red }}>· {sinClasificar} sin clasificar</span>}
      </div>

      {vista === 'Resumen' ? (
        <>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
            {[
              { t: `Saldo de caja al ${fmtF(fechaArranque)}`, v: saldoArranque },
              { t: 'Saldo de caja hoy', v: modelo.saldoHoy, sub: `Caja 1 ${$(modelo.saldoCaja.O || 0)} · Caja 2 ${$(modelo.saldoCaja.P || 0)}` },
              { t: `Saldo proyectado a ${columnas[columnas.length - 1].label}`, v: acumulados[columnas[columnas.length - 1].id] },
            ].map(x => (
              <div key={x.t} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '8px 14px', minWidth: 200 }}>
                <div style={{ fontSize: 11, color: S.muted }}>{x.t}</div>
                <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'monospace', color: x.v >= 0 ? S.text : S.red }}>{$(x.v)}</div>
                {x.sub && <div style={{ fontSize: 10, color: S.hint }}>{x.sub}</div>}
              </div>
            ))}
          </div>
          {marco(<>
            {cabecera('Todas las actividades')}
            <tbody>
              {renderSeparador('Resultado de caja por actividad (incluye ⅓ de lo general)', S.green, S.greenLight)}
              {ACTIVIDADES.map(act => (
                <tr key={act} style={{ borderBottom: `1px solid ${S.border}`, cursor: 'pointer' }} onClick={() => setVista(act)} title={`Ver el detalle de ${act}`}>
                  <td style={{ ...tdNombre, fontWeight: 600 }}>{act} <span style={{ color: S.hint, fontSize: 10 }}>›</span></td>
                  {colsVis.map(c => { const v = balanceActividad(act, c); return <td key={c.id} style={{ ...tdNum, color: v >= 0 ? S.green : S.red, background: bgCol(c) }}>{fmt(v)}</td> })}
                </tr>
              ))}
              {renderTotal('Resultado de las actividades', c => ACTIVIDADES.reduce((s, a) => s + balanceActividad(a, c), 0))}

              {renderSeparador('No son resultado — movimientos de plata aparte', S.purple, S.purpleLight, { label: '+ renglón', fn: () => {
                const tipo = confirm('¿Es un INGRESO de plata?\n\nAceptar = ingreso · Cancelar = egreso') ? 'ingreso' : 'egreso'
                agregarRenglon('Otros', tipo)
              } })}
              {NO_RESULTADO.flatMap(b => {
                const fs = filasDe(b.act)
                return fs.length ? renderGrupo(`NR|${b.act}`, b.label, fs, { color: S.purple, conSigno: true }) : []
              })}
              {renderTotal('Total no resultado', c => NO_RESULTADO.reduce((s, b) => s + neto(filasDe(b.act), c), 0))}

              {renderTotal('Movimiento total del mes', c => balanceTotal(c))}
              {renderTotal('Saldo acumulado (con cheques de terceros)', c => acumulados[c.id], { bg: S.accentLight, colorFijo: S.accent })}
              {renderTotal('↳ cheques de terceros en cartera', c => chequesAl(c).cartera, { bg: S.surface, colorFijo: S.muted })}
              {renderTotal('Disponible SIN cheques de terceros', c => acumulados[c.id] - chequesAl(c).cartera, { bg: S.accentLight, colorFijo: S.accent })}
              {renderTotal('ℹ cheques propios entregados que debitan después (ya restados en su mes)', c => chequesAl(c).propios, { bg: S.surface, colorFijo: S.muted })}
            </tbody>
          </>)}
          <div style={{ fontSize: 11, color: S.hint, marginTop: 8, maxWidth: 900 }}>
            Los cheques propios (cheque o e-cheq) se restan el día que se debitan, no el día que se entregan: por eso el saldo de "hasta hoy" puede ser mayor que el de la caja (la caja ya los restó). Los cheques de terceros cuentan el día que se reciben o se entregan; la fila "cheques de terceros en cartera" muestra cuánto del saldo son cheques todavía sin cobrar. Los canjes (grano o servicios que cancelan una deuda) se ven como venta y como compra el mismo día y no cambian el saldo; las compras en dólares pendientes y las cuotas en dólares se proyectan al dólar de hoy.
          </div>
        </>
      ) : (<>
        {vista === 'Feedlot' && panelHacienda()}
        {marco(<>
        {cabecera(vista)}
        <tbody>
          {renderSeparador('Ingresos', S.green, S.greenLight, { label: '+ renglón', fn: () => agregarRenglon(vista, 'ingreso') })}
          {seccionesActividad(vista, 'ingreso', S.green)}
          {renderSeparador('Egresos', S.red, S.redLight, { label: '+ renglón', fn: () => agregarRenglon(vista, 'egreso') })}
          {seccionesActividad(vista, 'egreso', S.red)}
          {renderTotal('Resultado de caja del mes', c => balanceActividad(vista, c))}
          {(() => { let ac = 0; const acu = {}; columnas.forEach(c => { ac += balanceActividad(vista, c); acu[c.id] = ac }); if (ocultas.length) acu.archivo = acu[ocultas[ocultas.length - 1].id]; return renderTotal(`Acumulado desde ${columnas[0].label}`, c => acu[c.id], { bg: S.accentLight, colorFijo: S.accent }) })()}
          {vista === 'Feedlot' && hacienda && (
            <tr style={{ background: S.surface }}>
              <td style={{ ...tdNombre, color: S.muted }}>Cabezas en corrales (proyectado)</td>
              {colsVis.map(c => <td key={c.id} style={{ ...tdNum, color: (modelo.stockProy[c.id] ?? 0) < 0 ? S.red : S.muted, background: bgCol(c) }}>{c.hoy ? hacienda.stock : (c.proy ? Math.round(modelo.stockProy[c.id] ?? 0) : '')}</td>)}
            </tr>
          )}
        </tbody>
      </>)}
      </>)}
    </div>
  )
}
