import React, { useState, useEffect, useRef } from 'react'
import { supabase } from '../supabase'
import { hoyLocal, fechaLocal } from '../shared/dateUtils'
import { registrarServicioTercero, sincronizarOrdenConServicio } from '../shared/serviciosLogic'
import { PAGO_INIT, ListaPagos } from './PagoFormulario'
import { generarReciboDeCobro, generarReciboDobleHTML, siguienteNumeroRecibo } from '../shared/reciboLogic'
import SelectBuscable from './SelectBuscable'
import { useBorrador } from '../shared/useBorrador'
import { confirmarSiHayOrdenParecida, TIPO_ORDEN_DE_LABOR } from '../shared/ordenesDuplicadas'
import { opcionesUnidades, destinosUnidad, esUnidad, formsPorDestino } from '../shared/unidadesProductivas'
import { encolar, procesarCola, descartarItem, reintentarItem, registrarProcesador, useCola, useOnline, guardarCache, leerCache, esErrorDeRed, conTiempo, sinSenal, verCola, esIdProvisorio, nuevoIdProvisorio, guardarIdReal, idReal } from '../shared/offline'

const CM = { bg: '#0D1B2A', surface: '#1A2D3D', surface2: '#243447', border: '#2D4357', text: '#E8F0F8', muted: '#7A9AB8', accent: '#5BB8F5', green: '#4CAF82', greenLight: '#1A3D2E', amber: '#F5A623', amberLight: '#3D2E1A', red: '#F55B5B', mono: "'IBM Plex Mono', monospace", sans: "'IBM Plex Sans', sans-serif" }
function MobileTopbar({ titulo, sub, onBack }) {
  return (
    <div style={{ background: CM.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${CM.border}` }}>
      {onBack && <button onClick={onBack} style={{ background: 'none', border: 'none', color: CM.accent, fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>}
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: CM.text }}>{titulo}</div>
        {sub && <div style={{ fontSize: 11, color: CM.muted, marginTop: 1 }}>{sub}</div>}
      </div>
    </div>
  )
}
function MobileScroll({ children }) {
  return <div style={{ flex: 1, overflowY: 'auto', padding: '1rem', background: CM.bg, color: CM.text }}>{children}</div>
}

const S = {
  bg: '#F7F5F0', surface: '#fff', border: '#E2DDD6',
  text: '#1A1916', muted: '#6B6760', hint: '#9E9A94',
  accent: '#1A3D6B', accentLight: '#E8EFF8',
  green: '#1E5C2E', greenLight: '#E8F4EB',
  amber: '#7A4500', amberLight: '#FDF0E0',
  red: '#7A1A1A', redLight: '#FDF0F0',
  purple: '#4A1A7A', purpleLight: '#F0E8F8',
}
const inp = { width: '100%', padding: '8px 10px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 13, background: S.surface, boxSizing: 'border-box', fontFamily: "'IBM Plex Sans', sans-serif", color: S.text }
const inpMono = { ...inp, fontFamily: 'monospace' }
const th = { padding: '8px 10px', textAlign: 'left', fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap', background: S.bg }
const td_ = { padding: '8px 10px', fontSize: 13, borderBottom: `1px solid ${S.border}`, verticalAlign: 'middle' }

function Lbl({ children }) {
  return <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 3 }}>{children}</div>
}

// campanas cargadas dinámicamente desde Supabase
const LABORES = ['Siembra', 'Cosecha', 'Pulverización', 'Fertilización', 'Roturación', 'Rastreo', 'Flete', 'Otro']
const CULTIVOS = ['Maíz', 'Soja', 'Trigo', 'Sorgo', 'Girasol', 'Cebada', 'Otro']

// Un mismo registro de campo propio puede terminar con parte de la cosecha
// en bolsa propia y parte entregada directo a un acopio (según a dónde vaya
// cada camión) — así que se manejan como DOS cosechas posibles por
// registro, una por destino, creándose recién cuando hace falta.
async function obtenerOCrearCosecha(reg, destino, campos) {
  const campoId = destino === 'acopio' ? 'cosecha_id_acopio' : 'cosecha_id'
  if (reg[campoId]) { await completarCosecha(reg[campoId], reg, destino, campos); return { id: reg[campoId], registro: reg } }
  const { data: cos, error } = await supabase.from('cosechas').insert({
    campo_id: reg.campo_id, cultivo: CULTIVO_AGRO[reg.cultivo] || reg.cultivo || null, fecha: reg.fecha || hoyLocal(),
    kg_totales: 0, destino: destino === 'acopio' ? 'acopio' : 'bolsa',
    observaciones: `Cargado desde registro de mercadería${reg.nro_lote ? ' — ' + reg.nro_lote : ''}`,
  }).select().single()
  if (error) return { error }
  await supabase.from('registros_mercaderia').update({ [campoId]: cos.id }).eq('id', reg.id)
  await completarCosecha(cos.id, reg, destino, campos)
  return { id: cos.id, registro: { ...reg, [campoId]: cos.id } }
}

// La cosecha que nace de Mercadería tiene que quedar igual que una cargada
// en Agricultura → Cosechas, para que aparezca en el stock de granos (🌾
// Granos: necesita su ubicación, la silobolsa del campo o el acopio) y en la
// rentabilidad por lote (necesita campaña, lote y el cultivo escrito igual que
// en la siembra). Antes se creaba solo con campo y kg, y no aparecía en ningún
// lado de Agricultura. Completa solo lo que falta.
async function completarCosecha(cosechaId, reg, destino, campos) {
  const { data: cos } = await supabase.from('cosechas').select('id, campo_id, cultivo, campana_id, lote_id, ubicacion_id, destino').eq('id', cosechaId).single()
  if (!cos) return
  const cultivo = CULTIVO_AGRO[cos.cultivo] || CULTIVO_AGRO[reg.cultivo] || cos.cultivo || reg.cultivo
  const datos = {}
  if (cultivo && cultivo !== cos.cultivo) datos.cultivo = cultivo
  if (!cos.campana_id) {
    const { data: camps } = await supabase.from('campanas').select('id, nombre').eq('activa', true).order('nombre', { ascending: false })
    const ids = (camps || []).map(c => c.id)
    let plan = null
    if (ids.length && cos.campo_id && cultivo) {
      const { data: planes } = await supabase.from('plan_cultivos').select('id, campana_id, lote_id').in('campana_id', ids).eq('campo_id', cos.campo_id).eq('cultivo', cultivo)
      // la campaña más nueva que tenga ese cultivo sembrado en el campo
      plan = (planes || []).sort((a, b) => ids.indexOf(a.campana_id) - ids.indexOf(b.campana_id))[0] || null
    }
    if (plan) { datos.campana_id = plan.campana_id; if (!cos.lote_id && plan.lote_id) datos.lote_id = plan.lote_id }
    else if (ids.length) datos.campana_id = ids[0]
  }
  if (!cos.ubicacion_id && cultivo) {
    const tipo = (destino || cos.destino) === 'acopio' ? 'acopio' : 'silobolsa'
    const campo = (campos || []).find(c => c.id === cos.campo_id)
    const nombre = tipo === 'silobolsa' ? `Silobolsa ${campo?.nombre || ''} · ${cultivo}` : `Acopio · ${cultivo}`
    const { data: ex } = await supabase.from('ubicaciones_grano').select('id').eq('tipo', tipo).eq('cultivo', cultivo).eq('activa', true).eq('nombre', nombre).limit(1)
    if (ex?.length) datos.ubicacion_id = ex[0].id
    else {
      const { data: nueva } = await supabase.from('ubicaciones_grano').insert({ nombre, tipo, cultivo, campo_id: tipo === 'silobolsa' ? cos.campo_id : null, campana_id: datos.campana_id || cos.campana_id || null }).select().single()
      if (nueva) datos.ubicacion_id = nueva.id
    }
  }
  if (Object.keys(datos).length) await supabase.from('cosechas').update(datos).eq('id', cos.id)
}

// Contactos que aparecen como CLIENTES en Servicios: los marcados como
// "cliente servicios", y también los que tienen tildado "servicio" o están
// asociados a la actividad Servicios (antes solo el primero, y un cliente
// marcado de otra forma no aparecía en la lista).
const esClienteServicios = c => {
  const tipos = c.tipos || (c.tipo ? [c.tipo] : [])
  return tipos.includes('cliente_servicios') || tipos.includes('servicio') || (c.actividades || []).includes('Servicios')
}

// Cambiar a dónde fue un camión (acopio o silo bolsa propio) después de
// cargado: se sacan los kg de la cosecha del destino viejo y se suman a la
// del nuevo. Sirve para los camiones que se cargaron sin destino.
async function cambiarDestinoDescarga(reg, d, nuevo, campos) {
  const kg = parseFloat(d.kg) || 0
  if (reg.es_propio && d.destino) {
    const viejoId = d.destino === 'acopio' ? reg.cosecha_id_acopio : reg.cosecha_id
    if (viejoId) {
      const { data: cos } = await supabase.from('cosechas').select('kg_totales').eq('id', viejoId).single()
      await supabase.from('cosechas').update({ kg_totales: Math.max(0, (parseFloat(cos?.kg_totales) || 0) - kg) }).eq('id', viejoId)
    }
  }
  if (reg.es_propio && nuevo) {
    const res = await obtenerOCrearCosecha(reg, nuevo, campos)
    if (res.error) return { error: res.error }
    const { data: cos } = await supabase.from('cosechas').select('kg_totales').eq('id', res.id).single()
    await supabase.from('cosechas').update({ kg_totales: (parseFloat(cos?.kg_totales) || 0) + kg }).eq('id', res.id)
  }
  const { error } = await supabase.from('descargas_mercaderia').update({ destino: nuevo || null }).eq('id', d.id)
  return { error }
}

// Insumos que se pueden cargar según la labor (órdenes propias de Agricultura
// cargadas desde Servicios): siembra → semillas y fertilizantes; cosecha →
// silobolsas; el resto, todo.
const TIPOS_POR_LABOR = { Siembra: ['semilla', 'fertiliz'], Cosecha: ['silobolsa'] }
const insumoParaLabor = (s, labor) => {
  const tipos = TIPOS_POR_LABOR[labor]
  return !tipos || tipos.some(t => (s.tipo || '').toLowerCase().includes(t))
}
// ── Curasemilla automático (igual que en Agricultura) ──
// Un curasemilla con "kg de semilla por unidad" cargado (Rizo Pack: 1 dosis =
// 50 kg, caja de 60 dosis = 3.000 kg) se calcula solo en las siembras con los
// kg de semilla cargados: nadie lo tiene que escribir a mano.
const esCuraS = s => /cura/i.test(s?.tipo || '')
const esSemillaKgS = s => s && /semilla/i.test(s.tipo || '') && !esCuraS(s) && (s.unidad || '').toLowerCase() === 'kg'
const curasConFactor = stock => (stock || []).filter(x => esCuraS(x) && parseFloat(x.kg_semilla_por_unidad) > 0)
// Devuelve { productos (sin curasemilla a mano, con la línea automática), cura }
function conCurasemillaAuto(productos, stockAgro, labor) {
  const prods = productos || []
  const curas = curasConFactor(stockAgro)
  if (labor !== 'Siembra' || !curas.length) return { productos: prods, cura: null }
  const sinCura = prods.filter(p => !p.auto_cura && !esCuraS((stockAgro || []).find(x => String(x.id) === String(p.id))))
  const kgSem = sinCura.reduce((a, p) => esSemillaKgS((stockAgro || []).find(x => String(x.id) === String(p.id))) ? a + (parseFloat(String(p.total ?? '').replace(',', '.')) || 0) : a, 0)
  if (kgSem <= 0) return { productos: sinCura, cura: null }
  const it = curas.find(c => parseFloat(c.cantidad) > 0) || curas[0]
  const total = Math.round(kgSem / parseFloat(it.kg_semilla_por_unidad) * 100) / 100
  const linea = { id: String(it.id), total: String(total), unidad: it.unidad || '', ancla: 'total', auto_cura: true }
  return { productos: [...sinCura, linea], cura: { item: it, total, kgSem } }
}
// En siembra el curasemilla no se elige a mano si se calcula solo
const insumosParaLabor = (stock, labor) => (stock || []).filter(s => insumoParaLabor(s, labor) && !(labor === 'Siembra' && esCuraS(s) && parseFloat(s.kg_semilla_por_unidad) > 0))
  .sort((a, b) => (a.tipo || '').localeCompare(b.tipo || '') || (a.insumo || '').localeCompare(b.insumo || ''))
const fmtStockAgro = s => `${(parseFloat(s?.cantidad) || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })} ${s?.unidad || ''}`.trim()
const opcionInsumo = s => `${s.insumo} · ${s.tipo || ''} — disponible: ${fmtStockAgro(s)}`
const etiquetaProductosLabor = labor => labor === 'Siembra' ? 'Semilla y fertilizante usados' : labor === 'Cosecha' ? 'Silobolsa usado' : 'Productos usados'

// Servicio interno: un trabajo propio en un campo de la empresa (Ramonda
// Hnos). No se cobra: el valor es solo para el costo del lote en Agricultura
// y el resultado de Servicios, así que nunca queda "pendiente de cobro".
const esServicioInterno = s => s.tipo_servicio === 'propio' || !!s.orden_trabajo_id || /ramonda hnos/i.test(s.cliente || '')

// Precio del insumo al momento de cargar la orden (sin IVA, el del stock),
// para que el costo del lote no cambie con las compras siguientes.
const precioDelDia = (stockAgro, id) => {
  const it = (stockAgro || []).find(x => String(x.id) === String(id))
  const ars = parseFloat(it?.precio_referencia) || null
  const usd = parseFloat(it?.precio_referencia_usd) || null
  return ars || usd ? { precio_ars: ars, precio_usd: usd, sin_iva: true, precio_origen: 'stock' } : {}
}

// Una siembra propia cargada desde Servicios también tiene que aparecer en
// Agricultura → Campañas (plan_cultivos): de ahí salen los campos sembrados
// de cada campaña, la rentabilidad por lote y el presupuesto de campaña. Si
// ya había un plan para ese campo/lote, cultivo y campaña, se completa la
// fecha de siembra; si no, se crea. La orden queda vinculada al plan.
const CULTIVO_AGRO = { 'Maíz': 'Maiz', 'Maiz': 'Maiz', 'Soja': 'Soja', 'Trigo': 'Trigo', 'Sorgo': 'Sorgo', 'Girasol': 'Girasol' }
async function registrarSiembraEnCampana(supabase, { ordenId, campanaId, campoId, loteId, cultivo, ha, fecha, productos, stockAgro }) {
  if (!ordenId || !campanaId || !campoId) return
  const cultivoAgro = CULTIVO_AGRO[cultivo] || 'Otro'
  const variedades = (productos || []).map(p => (stockAgro || []).find(x => String(x.id) === String(p.id)))
    .filter(it => it && /semilla/i.test(it.tipo || '') && !esCuraS(it)).map(it => (it.insumo || '').trim())
  let q = supabase.from('plan_cultivos').select('id, fecha_siembra, superficie_ha, variedad').eq('campana_id', campanaId).eq('campo_id', campoId).eq('cultivo', cultivoAgro)
  q = loteId ? q.eq('lote_id', loteId) : q.is('lote_id', null)
  const { data: existentes } = await q.limit(1)
  let planId = existentes?.[0]?.id
  if (planId) {
    const pl = existentes[0]
    await supabase.from('plan_cultivos').update({
      fecha_siembra: pl.fecha_siembra || fecha,
      superficie_ha: pl.superficie_ha || ha || null,
      variedad: pl.variedad || (variedades.length ? variedades.join(', ') : null),
    }).eq('id', planId)
  } else {
    const { data: nuevo } = await supabase.from('plan_cultivos').insert({
      campana_id: campanaId, campo_id: campoId, lote_id: loteId || null, cultivo: cultivoAgro,
      superficie_ha: ha || null, fecha_siembra: fecha, variedad: variedades.length ? variedades.join(', ') : null,
      observaciones: 'Creado al cargar la siembra desde Servicios',
    }).select('id').single()
    planId = nuevo?.id
  }
  if (planId) await supabase.from('ordenes_trabajo').update({ plan_id: planId }).eq('id', ordenId)
}

// ── Servicio cargado desde el celular (con o sin señal) ─────────────────────
// Todo servicio del celular pasa por la cola offline (shared/offline.js): se
// guarda primero en el teléfono y enseguida se intenta mandar. Si hay señal,
// sale en el momento; si no, queda pendiente y se manda solo cuando vuelve.
// Por eso el payload lleva TODO lo necesario ya resuelto (nombre del campo,
// número de lote, precio del día de cada insumo): al mandarlo más tarde no se
// depende de lo que haya en pantalla.
// Cada paso queda anotado en `progreso`: si la señal se corta a la mitad, al
// reintentar no se vuelve a crear el servicio ni a descontar dos veces stock.
function armarPayloadServicio(f, { campos, stockAgro, usuarioId }) {
  const campo = campos.find(c => c.id === parseInt(f.campo_id))
  const productosUsados = conCurasemillaAuto((f.productos || []).filter(p => p.id && parseFloat(p.total) > 0), stockAgro, f.labor).productos
  return {
    f: { ...f, productos: productosUsados },
    campoNombre: f.esParaAgricultura ? (campo?.nombre || '') : f.campo,
    loteNumero: f.esParaAgricultura ? (campo?.lotes_agricolas?.find(l => l.id === parseInt(f.lote_id))?.numero || '') : f.nro_lote,
    // Solo los insumos usados, con su precio de hoy (sin IVA, el del stock)
    stockUsado: productosUsados.map(p => (stockAgro || []).find(x => String(x.id) === String(p.id))).filter(Boolean)
      .map(x => ({ id: x.id, insumo: x.insumo, tipo: x.tipo, unidad: x.unidad, precio_referencia: x.precio_referencia, precio_referencia_usd: x.precio_referencia_usd })),
    usuarioId: usuarioId || null,
  }
}
function resumenServicio(p) {
  const f = p.f
  return `${f.labor}${f.cultivo ? ' · ' + f.cultivo : ''} · ${f.hectareas} ha · ${p.campoNombre || f.cliente || '—'}${p.loteNumero ? ' · lote ' + p.loteNumero : ''} · ${f.fecha ? new Date(f.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : ''}`
}
// Si el error es de señal, se corta acá y la cola lo reintenta después.
const siEsDeRedCortar = error => { if (error && esErrorDeRed(error)) throw { error } }

async function enviarServicio(p, progreso, guardarProgreso) {
  const f = p.f
  const costoNum = f.esParaAgricultura ? (parseFloat(f.costo_total) || null) : null
  if (!progreso.servicioId) {
    const { data, error } = await registrarServicioTercero(supabase, {
      campania: f.campania, tipoServicio: f.tipo_servicio,
      cliente: f.tipo_servicio === 'propio' ? null : f.cliente,
      labor: f.labor, cultivo: f.cultivo,
      campo: p.campoNombre, nroLote: p.loteNumero,
      fecha: f.fecha, hectareas: f.hectareas,
      empleado1: f.empleado1, empleado2: f.empleado2, observaciones: f.observaciones,
      total: costoNum, precioHa: (costoNum && f.hectareas) ? Math.round(costoNum / parseFloat(f.hectareas)) : null,
      estadoPago: (f.esParaAgricultura && costoNum) ? 'pagado' : 'pendiente',
    })
    if (error) throw { error }
    guardarProgreso({ servicioId: data.id })
  }
  if (!f.esParaAgricultura) return {}

  // Si es para un lote de Agricultura, se refleja del otro lado como una
  // orden de trabajo — mismo criterio que en la versión de escritorio.
  const productosValidos = f.productos || []
  if (!progreso.ordenId) {
    const tipoOrdenMap = { 'Siembra': 'Siembra', 'Cosecha': 'Cosecha', 'Pulverización': 'Pulverizacion', 'Fertilización': 'Fertilizacion', 'Roturación': 'Labranza', 'Rastreo': 'Labranza', 'Flete': 'Otro', 'Otro': 'Otro' }
    const { data: ordenCreada, error: errOrden } = await supabase.from('ordenes_trabajo').insert({
      campo_id: parseInt(f.campo_id), lote_id: f.lote_id ? parseInt(f.lote_id) : null,
      campana_id: f.campana_id ? parseInt(f.campana_id) : null,
      tipo: tipoOrdenMap[f.labor] || 'Otro', fecha: f.fecha,
      descripcion: `Cargado desde Servicios (celular) — ${f.labor}`,
      proveedor: null, es_propia: true,
      superficie_ha_real: parseFloat(f.hectareas) || null,
      productos: productosValidos.map(pr => ({ id: pr.id, total: pr.total, dosis: parseFloat(f.hectareas) > 0 ? String(Math.round(parseFloat(pr.total) / parseFloat(f.hectareas) * 1000) / 1000) : null, ...(pr.auto_cura ? { auto_cura: true, ancla: 'total', unidad: pr.unidad, dosis_exacta: parseFloat(f.hectareas) > 0 ? parseFloat(pr.total) / parseFloat(f.hectareas) : null } : {}), ...precioDelDia(p.stockUsado, pr.id) })),
      costo_total: costoNum, costo_ha: (costoNum && f.hectareas) ? Math.round(costoNum / parseFloat(f.hectareas)) : null,
      estado: 'completado', estado_pago: costoNum ? 'pagado' : 'pendiente',
      observaciones: `Servicio interno #${progreso.servicioId} — usa maquinaria de Servicios`,
      registrado_por: p.usuarioId,
    }).select().single()
    siEsDeRedCortar(errOrden)
    if (errOrden) return { aviso: 'El servicio se guardó, pero no se pudo reflejar en Agricultura: ' + errOrden.message }
    guardarProgreso({ ordenId: ordenCreada.id })
  }
  if (!progreso.vinculado) {
    const { error } = await supabase.from('servicios_terceros').update({ orden_trabajo_id: progreso.ordenId }).eq('id', progreso.servicioId)
    siEsDeRedCortar(error)
    guardarProgreso({ vinculado: true })
  }
  if (f.labor === 'Siembra' && !progreso.siembra) {
    await registrarSiembraEnCampana(supabase, {
      ordenId: progreso.ordenId, campanaId: f.campana_id ? parseInt(f.campana_id) : null, campoId: parseInt(f.campo_id),
      loteId: f.lote_id ? parseInt(f.lote_id) : null, cultivo: f.cultivo, ha: parseFloat(f.hectareas) || null,
      fecha: f.fecha, productos: productosValidos, stockAgro: p.stockUsado,
    })
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw { error: { message: 'Failed to fetch' } }
    guardarProgreso({ siembra: true })
  }
  // Descontar del stock cada producto usado, uno por uno (anotando cada
  // descuento, para no descontar dos veces si se corta la señal)
  for (let i = 0; i < productosValidos.length; i++) {
    if (progreso['stock' + i]) continue
    const pr = productosValidos[i]
    const { error } = await supabase.rpc('incrementar_stock_agro', { p_id: parseInt(pr.id), p_delta: -parseFloat(pr.total) })
    siEsDeRedCortar(error)
    if (error) throw { error: { message: `El servicio y la orden se guardaron, pero no se pudo descontar del stock el insumo #${pr.id}: ${error.message}` } }
    guardarProgreso({ ['stock' + i]: true })
  }
  return {}
}
registrarProcesador('servicio', enviarServicio)

// ── Mercadería desde el celular (con o sin señal) ───────────────────────────
// Igual que los servicios: el registro del campo y cada camión/bolsa se
// guardan primero en el celular y se mandan cuando hay señal. Un campo creado
// sin señal tiene un id provisorio; sus camiones esperan a que se envíe.
async function enviarRegistroMercaderia(p, progreso, guardarProgreso) {
  if (progreso.realId) return {}
  const { data, error } = await supabase.from('registros_mercaderia').insert(p.fila).select().single()
  if (error) throw { error }
  guardarIdReal(p.tempId, data.id)
  guardarProgreso({ realId: data.id })
  return { data }
}

async function enviarDescargaMercaderia(p, progreso, guardarProgreso) {
  let regId = p.registroId
  if (esIdProvisorio(regId)) {
    regId = idReal(regId)
    if (!regId) {
      const itReg = verCola().find(it => it.tipo === 'mercaderia-registro' && it.payload.tempId === p.registroId)
      if (itReg && !itReg.error) throw { error: { message: 'Failed to fetch (esperando el registro del campo)' } }
      throw { error: { message: 'No se pudo crear el registro del campo de esta descarga. Revisá primero ese error.' } }
    }
  }
  if (!progreso.descargaId) {
    const { data, error } = await supabase.from('descargas_mercaderia').insert({ ...p.fila, registro_id: regId }).select('id').single()
    if (error) throw { error }
    guardarProgreso({ descargaId: data.id })
  }
  if (!p.esPropio || progreso.cosechaSumada) return {}
  // Campo propio: se suma a la cosecha del destino (se crea sola la primera
  // vez). El registro se lee de nuevo de la base porque otra descarga puede
  // haber creado la cosecha mientras esta esperaba.
  const { data: reg, error: errReg } = await supabase.from('registros_mercaderia').select('*').eq('id', regId).single()
  siEsDeRedCortar(errReg)
  if (errReg) throw { error: { message: 'La descarga se guardó, pero no se pudo sumar a la cosecha: ' + errReg.message } }
  const { data: camposReg } = await supabase.from('campos').select('id, nombre').eq('id', reg.campo_id)
  const res = await obtenerOCrearCosecha(reg, p.destino, camposReg || [])
  siEsDeRedCortar(res.error)
  if (res.error) throw { error: { message: 'La descarga se guardó, pero no se pudo preparar la cosecha: ' + res.error.message } }
  const { data: cos, error: errCos } = await supabase.from('cosechas').select('kg_totales').eq('id', res.id).single()
  siEsDeRedCortar(errCos)
  if (errCos) throw { error: { message: 'La descarga se guardó, pero no se pudo leer la cosecha: ' + errCos.message } }
  const { error: errUpd } = await supabase.from('cosechas').update({ kg_totales: (parseFloat(cos?.kg_totales) || 0) + p.kg }).eq('id', res.id)
  siEsDeRedCortar(errUpd)
  if (errUpd) throw { error: { message: 'La descarga se guardó, pero no se pudo sumar a la cosecha: ' + errUpd.message } }
  guardarProgreso({ cosechaSumada: true })
  return {}
}
registrarProcesador('mercaderia-registro', enviarRegistroMercaderia)
registrarProcesador('mercaderia-descarga', enviarDescargaMercaderia)

// ── Resumen de viajes de un transporte en todos los campos ──
// Junta en una sola hoja los camiones de una misma patente/transportista
// (ej. GELO) de todos los registros de mercadería, con subtotal por campo.
const DESTINO_TXT = { bolsa_propia: 'Bolsa propia', acopio: 'Acopio' }
// Línea informativa del curasemilla que se va a descontar solo
function AvisoCuraAuto({ productos, stockAgro, labor, color, fondo, fs }) {
  const { cura } = conCurasemillaAuto((productos || []).filter(p => p.id), stockAgro, labor)
  if (!cura) return null
  const n = v => v.toLocaleString('es-AR', { maximumFractionDigits: 2 })
  return (
    <div style={{ fontSize: fs, color, background: fondo, border: `1px solid ${color}`, borderRadius: 8, padding: '8px 10px', margin: '4px 0 10px' }}>
      🔗 Curasemilla automático: <b>{n(cura.total)} {cura.item.unidad}</b> de {cura.item.insumo} ({n(cura.kgSem)} kg de semilla ÷ {n(parseFloat(cura.item.kg_semilla_por_unidad))} kg por {cura.item.unidad || 'unidad'})
    </div>
  )
}

function fmtKg(n) { return (Number(n) || 0).toLocaleString('es-AR') }
function fmtFecha(f) { return f ? new Date(f + 'T12:00:00').toLocaleDateString('es-AR') : '—' }

function ResumenTransporte({ registros, onCerrar }) {
  const hoy = hoyLocal()
  const hace60 = (() => { const d = new Date(); d.setDate(d.getDate() - 60); return fechaLocal ? fechaLocal(d) : d.toISOString().slice(0, 10) })()
  const [patentes, setPatentes] = useState([])
  const [patente, setPatente] = useState('')
  const [desde, setDesde] = useState(hace60)
  const [hasta, setHasta] = useState(hoy)
  const [soloPropios, setSoloPropios] = useState(false)
  const [filas, setFilas] = useState(null)
  const [cargando, setCargando] = useState(false)

  useEffect(() => {
    ;(async () => {
      const { data } = await supabase.from('descargas_mercaderia').select('patente').eq('tipo', 'camion').not('patente', 'is', null)
      const set = new Set((data || []).map(d => (d.patente || '').trim().toUpperCase()).filter(x => x && x !== 'TOLVA'))
      setPatentes([...set].sort())
    })()
  }, [])

  async function generar() {
    if (!patente.trim()) { alert('Elegí o escribí el transporte / patente'); return }
    setCargando(true)
    const { data, error } = await supabase.from('descargas_mercaderia').select('*')
      .eq('tipo', 'camion').ilike('patente', patente.trim()).gte('fecha', desde).lte('fecha', hasta).order('fecha').order('creado_en')
    setCargando(false)
    if (error) { alert('Error: ' + error.message); return }
    const regMap = Object.fromEntries(registros.map(r => [r.id, r]))
    const res = (data || []).map(d => ({ ...d, reg: regMap[d.registro_id] }))
      .filter(d => d.reg && (!soloPropios || d.reg.es_propio))
    setFilas(res)
  }

  // Agrupado por campo, en orden de la primera fecha
  const grupos = []
  ;(filas || []).forEach(d => {
    const clave = d.registro_id
    let g = grupos.find(x => x.clave === clave)
    if (!g) { g = { clave, reg: d.reg, filas: [], kg: 0 }; grupos.push(g) }
    g.filas.push(d); g.kg += Number(d.kg) || 0
  })
  const kgTotal = grupos.reduce((a, g) => a + g.kg, 0)
  const viajes = new Set((filas || []).map(d => `${d.fecha}|${(d.patente || '').toUpperCase()}`)).size
  const titulo = `Resumen de viajes — ${patente.trim().toUpperCase()}`
  const periodo = `Del ${fmtFecha(desde)} al ${fmtFecha(hasta)}`
  const nombreCampo = g => `${g.reg.campo}${g.reg.nro_lote ? ' · ' + g.reg.nro_lote : ''} — ${g.reg.cultivo || ''}${g.reg.es_propio ? '' : ' (' + (g.reg.cliente || 'tercero') + ')'}`

  async function pdf() {
    let JsPDF = window.jspdf?.jsPDF
    if (!JsPDF) {
      await new Promise((ok, mal) => { const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'; sc.onload = ok; sc.onerror = mal; document.head.appendChild(sc) })
      JsPDF = window.jspdf.jsPDF
    }
    const doc = new JsPDF()
    doc.setFontSize(15); doc.text(titulo, 14, 18)
    doc.setFontSize(10); doc.setTextColor(107, 103, 96)
    doc.text(`Ramonda Hnos S.A. · ${periodo} · ${viajes} viajes · ${fmtKg(kgTotal)} kg`, 14, 25)
    let y = 36
    const salto = () => { if (y > 272) { doc.addPage(); y = 20 } }
    grupos.forEach(g => {
      salto()
      doc.setTextColor(26, 25, 22); doc.setFontSize(11); doc.setFont(undefined, 'bold')
      doc.text(nombreCampo(g), 14, y); y += 6
      doc.setFontSize(9); doc.setFont(undefined, 'normal')
      doc.setFillColor(247, 245, 240); doc.rect(14, y - 4, 182, 6, 'F')
      doc.text('Fecha', 16, y); doc.text('Patente', 50, y); doc.text('Destino', 90, y); doc.text('Kg', 194, y, { align: 'right' })
      y += 6
      g.filas.forEach(d => {
        salto()
        doc.text(fmtFecha(d.fecha), 16, y); doc.text(String(d.patente || '—'), 50, y); doc.text(DESTINO_TXT[d.destino] || d.destino || '—', 90, y)
        doc.text(fmtKg(d.kg), 194, y, { align: 'right' }); y += 6
      })
      doc.setFont(undefined, 'bold'); doc.text(`Subtotal ${g.reg.campo}: ${fmtKg(g.kg)} kg (${g.filas.length} camiones)`, 194, y, { align: 'right' })
      doc.setFont(undefined, 'normal'); y += 10
    })
    salto()
    doc.setDrawColor(226, 221, 214); doc.line(14, y - 4, 196, y - 4)
    doc.setFontSize(12); doc.setFont(undefined, 'bold')
    doc.text(`TOTAL: ${fmtKg(kgTotal)} kg · ${viajes} viajes`, 194, y + 2, { align: 'right' })
    doc.save(`Resumen_viajes_${patente.trim().toUpperCase().replace(/\s+/g, '_')}.pdf`)
  }

  function imprimir() {
    const win = window.open('', '_blank')
    const cuerpo = grupos.map(g => `
      <h3>${nombreCampo(g)}</h3>
      <table><thead><tr><th>Fecha</th><th>Patente</th><th>Destino</th><th style="text-align:right">Kg</th></tr></thead>
      <tbody>${g.filas.map(d => `<tr><td>${fmtFecha(d.fecha)}</td><td>${d.patente || '—'}</td><td>${DESTINO_TXT[d.destino] || d.destino || '—'}</td><td class="n">${fmtKg(d.kg)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Subtotal (${g.filas.length} camiones)</td><td class="n">${fmtKg(g.kg)}</td></tr></tfoot></table>`).join('')
    win.document.write(`<!DOCTYPE html><html><head><title>${titulo}</title><style>body{font-family:'IBM Plex Sans',sans-serif;padding:2rem;font-size:13px;color:#1A1916}h2{margin:0 0 .25rem}h3{margin:1.5rem 0 .5rem;font-size:14px}p{color:#6B6760;font-size:12px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #E2DDD6;padding:6px 10px;text-align:left}th{background:#F7F5F0;font-size:11px;text-transform:uppercase}.n{text-align:right;font-family:monospace}tfoot td{font-weight:700;background:#E8F4EB}.total{margin-top:1.5rem;font-size:16px;font-weight:700;text-align:right}@media print{button{display:none}}</style></head><body>
      <h2>${titulo}</h2><p>Ramonda Hnos S.A. · ${periodo}</p>${cuerpo}
      <div class="total">TOTAL: ${fmtKg(kgTotal)} kg · ${viajes} viajes</div>
      <button onclick="window.print()" style="margin-top:1rem;padding:8px 16px">🖨 Imprimir</button></body></html>`)
    win.document.close()
  }

  return (
    <div style={{ background: S.surface, border: `1px solid ${S.accent}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>🚛 Resumen de un transporte (todos los campos)</div>
        <button onClick={onCerrar} style={{ background: 'transparent', border: 'none', color: S.muted, cursor: 'pointer', fontSize: 13 }}>✕ Cerrar</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: 8, alignItems: 'end', marginBottom: 10 }}>
        <div>
          <Lbl>Transporte / patente</Lbl>
          <input list="patentes-mercaderia" value={patente} onChange={e => setPatente(e.target.value)} placeholder="ej. GELO" style={inp} />
          <datalist id="patentes-mercaderia">{patentes.map(p => <option key={p} value={p} />)}</datalist>
        </div>
        <div><Lbl>Desde</Lbl><input type="date" value={desde} onChange={e => setDesde(e.target.value)} style={inp} /></div>
        <div><Lbl>Hasta</Lbl><input type="date" value={hasta} onChange={e => setHasta(e.target.value)} style={inp} /></div>
        <button onClick={generar} disabled={cargando} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
          {cargando ? 'Buscando...' : 'Ver resumen'}
        </button>
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: S.muted, marginBottom: 10, cursor: 'pointer' }}>
        <input type="checkbox" checked={soloPropios} onChange={e => setSoloPropios(e.target.checked)} /> Solo campos propios
      </label>
      {filas && filas.length === 0 && <div style={{ fontSize: 13, color: S.hint, padding: '1rem 0' }}>No hay camiones de “{patente}” en esas fechas.</div>}
      {filas && filas.length > 0 && (
        <>
          <div style={{ display: 'flex', gap: 16, fontSize: 13, marginBottom: 10, flexWrap: 'wrap' }}>
            <span><strong>{viajes}</strong> viajes</span>
            <span><strong>{grupos.length}</strong> campos</span>
            <span>Total <strong>{fmtKg(kgTotal)} kg</strong></span>
            <span style={{ flex: 1 }} />
            <button onClick={pdf} style={{ padding: '6px 12px', fontSize: 12, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer', fontWeight: 600 }}>⬇ Descargar PDF</button>
            <button onClick={imprimir} style={{ padding: '6px 12px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.text, borderRadius: 6, cursor: 'pointer' }}>🖨 Imprimir</button>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Campo</th><th style={th}>Fecha</th><th style={th}>Patente</th><th style={th}>Destino</th><th style={{ ...th, textAlign: 'right' }}>Kg</th></tr></thead>
            <tbody>
              {grupos.map(g => (
                <React.Fragment key={g.clave}>
                  {g.filas.map((d, i) => (
                    <tr key={d.id}>
                      <td style={td_}>{i === 0 ? <strong>{nombreCampo(g)}</strong> : ''}</td>
                      <td style={td_}>{fmtFecha(d.fecha)}</td>
                      <td style={td_}>{d.patente}</td>
                      <td style={td_}>{DESTINO_TXT[d.destino] || d.destino || '—'}</td>
                      <td style={{ ...td_, textAlign: 'right', fontFamily: 'monospace' }}>{fmtKg(d.kg)}</td>
                    </tr>
                  ))}
                  <tr style={{ background: S.bg }}>
                    <td style={{ ...td_, fontWeight: 600 }} colSpan={4}>Subtotal {g.reg.campo} ({g.filas.length} camiones)</td>
                    <td style={{ ...td_, textAlign: 'right', fontFamily: 'monospace', fontWeight: 700 }}>{fmtKg(g.kg)}</td>
                  </tr>
                </React.Fragment>
              ))}
              <tr style={{ background: S.greenLight }}>
                <td style={{ ...td_, fontWeight: 700 }} colSpan={4}>TOTAL ({viajes} viajes)</td>
                <td style={{ ...td_, textAlign: 'right', fontFamily: 'monospace', fontWeight: 700 }}>{fmtKg(kgTotal)}</td>
              </tr>
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}

export default function Servicios({ usuario, mobile, nav }) {
  const [tab, setTab] = useState('servicios')
  const [loading, setLoading] = useState(true)
  const [campanas, setCampanas] = useState([])
  const [empleados, setEmpleados] = useState([])
  const [showNuevaCampana, setShowNuevaCampana] = useState(false)
  const [nuevaCampana, setNuevaCampana] = useState('')
  const [servicios, setServicios] = useState([])
  const [manoObra, setManoObra] = useState({})
  const [contactos, setContactos] = useState([])
  const [chequesCartera, setChequesCartera] = useState([])
  const [registros, setRegistros] = useState([])
  const [campos, setCampos] = useState([])
  const [stockAgro, setStockAgro] = useState([])
  const [descargasReg, setDescargasReg] = useState({})
  // Todas las patentes/apodos ya usados alguna vez, para sugerírselos a
  // Brian cuando carga un camión nuevo — así elige de la lista en vez de
  // escribir de nuevo y arriesgarse a un typeo distinto ("Wally" vs "Waly").
  const patentesConocidas = [...new Set(Object.values(descargasReg).flat().map(d => (d.patente || '').trim()).filter(Boolean))].sort()
  // Estado propio del modo celular
  const [tabM, setTabM] = useState('servicio')
  const [formM, setFormM] = useState({ campania: '', tipo_servicio: 'tercero', cliente: '', clienteNuevo: '', labor: 'Siembra', cultivo: 'Maíz', campo: '', nro_lote: '', fecha: hoyLocal(), hectareas: '', empleado1: '', empleado2: '', observaciones: '', esParaAgricultura: false, campo_id: '', lote_id: '', campana_id: '', costo_total: '', productos: [] })
  const [guardandoM, setGuardandoM] = useState(false)
  const [okM, setOkM] = useState('')
  const [registroActivoM, setRegistroActivoM] = useState(null)
  const [showFormRegM, setShowFormRegM] = useState(false)
  const [formRegM, setFormRegM] = useState({ campo: '', cliente: '', nro_lote: '', cultivo: 'Maíz', fecha: hoyLocal(), es_propio: false, campo_id: '' })
  const [formDescM, setFormDescM] = useState({ tipo: 'camion', patente: '', kg: '', observaciones: '', fecha: hoyLocal(), destino: '' })
  const [guardandoDescM, setGuardandoDescM] = useState(false)
  const [guardandoRegM, setGuardandoRegM] = useState(false)
  const [editandoDescIdM, setEditandoDescIdM] = useState(null)
  const [editDescKgM, setEditDescKgM] = useState('')
  const [editDescPatenteM, setEditDescPatenteM] = useState('')
  const [editandoSvcIdM, setEditandoSvcIdM] = useState(null)
  const [editSvcM, setEditSvcM] = useState({})
  // Productos (semilla/fertilizante) de la orden de Agricultura de cada servicio propio, por id de orden
  const [productosOrdenM, setProductosOrdenM] = useState({})
  // Modo sin conexión (celular): cargas pendientes de envío y datos guardados
  const online = useOnline()
  const colaTodo = useCola()
  const colaServicios = colaTodo.filter(it => it.tipo === 'servicio')
  const colaMercaderia = colaTodo.filter(it => it.tipo.startsWith('mercaderia'))
  const [datosDeCacheM, setDatosDeCacheM] = useState(null) // fecha de la copia guardada, si se está usando
  // Cuando la cola se achica (se mandaron pendientes), recargar la lista
  const largoColaRef = useRef(colaTodo.length)
  useEffect(() => {
    if (mobile && colaTodo.length < largoColaRef.current) cargar()
    largoColaRef.current = colaTodo.length
  }, [colaTodo.length])

  // Filtros
  const [filtros, setFiltros] = useState({ campania: '', cliente: '', labor: '', cultivo: '', tipo: '', estado: '', empleado: '' })

  // Form nuevo servicio
  const [showForm, setShowForm] = useBorrador('servicio-abierto', false)
  const [form, setForm] = useBorrador('servicio-form', { campania: campanas[0]?.nombre || '2025/26', cliente: '', clienteNuevo: '', labor: 'Siembra', cultivo: 'Maíz', tipo_servicio: 'tercero', campo: '', nro_lote: '', fecha: hoyLocal(), hectareas: '', empleado1: '', empleado2: '', observaciones: '', esParaAgricultura: false, campo_id: '', lote_id: '', campana_id: '', costo_total: '', productos: [] })
  const [guardando, setGuardando] = useState(false)

  // Mano de obra
  const [configMO, setConfigMO] = useState([]) // config_mano_obra
  const [manoObraOpen, setManoObraOpen] = useState(null)
  const [guardandoConfigMO, setGuardandoConfigMO] = useState(false)
  const [filtrosMO, setFiltrosMO] = useState({ campania: '', labor: '', cultivo: '', tipo: '', estado: '', empleado: '' })
  const [seleccionadasMO, setSeleccionadasMO] = useState([])
  const [showPagoMO, setShowPagoMO] = useState(false)
  const [formPagoMO, setFormPagoMO] = useState({ fecha: hoyLocal(), iva_pct: '10.5', pagos: [{ ...PAGO_INIT }] })
  const [guardandoPagoMO, setGuardandoPagoMO] = useState(false)
  const [pctPagoMO, setPctPagoMO] = useState({}) // { [servicio_id]: pct } editable en el banner
  const [formMO, setFormMO] = useState({ trabajador: '', rol: 'Maquinista', porcentaje: '' })
  const [guardandoMO, setGuardandoMO] = useState(false)
  const [subTabMO, setSubTabMO] = useState('')
  const [filtroEmpleadoMO, setFiltroEmpleadoMO] = useState('')

  // Pago
  const [seleccionadas, setSeleccionadas] = useState([])
  const [showPago, setShowPago] = useState(false)
  const [formPago, setFormPago] = useState({ fecha: hoyLocal(), iva_pct: '10.5', precio_ha: '', sin_factura: '', pagos: [{ ...PAGO_INIT }] })
  const [guardandoPago, setGuardandoPago] = useState(false)
  const reciboRef = useRef(null)

  // Editar
  const [editandoId, setEditandoId] = useBorrador('servicio-editando', null)
  const [formEdit, setFormEdit] = useState({})

  // Descargas mercadería
  const [registroActivo, setRegistroActivo] = useState(null)
  const [mostrarArchivadosM, setMostrarArchivadosM] = useState(false)
  const [showFormReg, setShowFormReg] = useState(false)
  const [showResumenTransp, setShowResumenTransp] = useState(false)
  const [filtroTransporte, setFiltroTransporte] = useState('')
  const [precioTonTransporte, setPrecioTonTransporte] = useState('')
  const [formReg, setFormReg] = useState({ campo: '', cliente: '', nro_lote: '', cultivo: 'Maíz', fecha: hoyLocal(), es_propio: false, campo_id: '' })
  const [formDescargaReg, setFormDescargaReg] = useState({ tipo: 'camion', patente: '', kg: '', observaciones: '', fecha: hoyLocal(), destino: '' })
  const [guardandoReg, setGuardandoReg] = useState(false)
  const [guardandoDescargaReg, setGuardandoDescargaReg] = useState(false)

  const esBrian = usuario?.nombre?.toLowerCase().includes('brian') || usuario?.email?.toLowerCase().includes('brian')

  const TABS = esBrian
    ? [{ key: 'mercaderia', label: '📦 Mercadería' }]
    : [
        { key: 'servicios', label: 'Servicios' },
        { key: 'mano_obra', label: 'Mano de obra' },
        { key: 'mercaderia', label: '📦 Mercadería' },
      ]

  useEffect(() => {
    if (esBrian) setTab('mercaderia')
    cargar()
  }, [])

  useEffect(() => {
    if (!mobile) return
    setTabM(esBrian ? 'mercaderia' : 'servicio')
  }, [mobile, esBrian])

  useEffect(() => {
    if (mobile && campanas.length > 0 && !formM.campania) setFormM(f => ({...f, campania: campanas[0].nombre}))
  }, [campanas, mobile])

  // Sin señal en el celular: se arma la pantalla con la última copia guardada
  function cargarDesdeCacheM() {
    const c = leerCache('servicios-movil')
    if (!c) { setLoading(false); return }
    const d = c.datos
    setCampanas(d.campanas || []); setEmpleados(d.empleados || []); setContactos(d.contactos || [])
    setCampos(d.campos || []); setStockAgro(d.stockAgro || []); setServicios(d.servicios || [])
    setProductosOrdenM(d.productosOrden || {})
    setRegistros(d.registros || []); setDescargasReg(prev => ({ ...(d.descargas || {}), ...prev }))
    setDatosDeCacheM(c.t)
    setLoading(false)
  }

  async function cargar() {
    // En el celular: sin señal (o si no contesta en 6 s) se usa la copia guardada
    if (mobile && sinSenal() && leerCache('servicios-movil')) { cargarDesdeCacheM(); return }
    const pedidoCamps = supabase.from('campanas').select('*').eq('activa', true).order('nombre', { ascending: false })
    const { data: camps, error: errCamps } = mobile && leerCache('servicios-movil')
      ? await conTiempo(pedidoCamps, 6000, { data: null, error: { message: 'timeout' } })
      : await pedidoCamps
    if (mobile && errCamps && esErrorDeRed(errCamps)) { cargarDesdeCacheM(); return }
    setDatosDeCacheM(null)
    setCampanas(camps || [])
    const { data: emps } = await supabase.from('empleados').select('*').eq('activo', true).order('nombre')
    setEmpleados(emps || [])
    const [{ data: s }, { data: ct }, { data: ch }, { data: regs }, { data: cps }, { data: sa }] = await Promise.all([
      supabase.from('servicios_terceros').select('*').order('fecha', { ascending: false }),
      supabase.from('contactos').select('id, nombre, actividades, tipos, tipo, cuit, iva, cbu, localidad, banco').order('nombre'),
      supabase.from('cheques').select('*').eq('tipo', 'recibido').eq('estado', 'en_cartera'),
      supabase.from('registros_mercaderia').select('*').order('created_at', { ascending: false }),
      supabase.from('campos').select('*, lotes_agricolas(id, numero, superficie_ha)').eq('activo', true).order('nombre'),
      supabase.from('stock_agro').select('*').order('insumo'),
    ])
    setServicios(s || [])
    setContactos(ct || [])
    setChequesCartera(ch || [])
    setRegistros(regs || [])
    setCampos(cps || [])
    // Cosechas ya creadas desde Mercadería a las que les falta campaña o
    // ubicación (las de antes de este arreglo): se completan una sola vez.
    ;(async () => {
      const pares = (regs || []).filter(r => r.es_propio).flatMap(r => [[r.cosecha_id, 'bolsa_propia', r], [r.cosecha_id_acopio, 'acopio', r]]).filter(([id]) => id)
      if (!pares.length) return
      const { data: incompletas } = await supabase.from('cosechas').select('id').in('id', pares.map(p => p[0])).or('campana_id.is.null,ubicacion_id.is.null')
      for (const c of incompletas || []) { const p = pares.find(x => x[0] === c.id); if (p) await completarCosecha(c.id, p[2], p[1], cps || []) }
    })()
    setStockAgro(sa || [])
    // Mercadería en el celular: se traen de una vez los camiones/bolsas de los
    // registros a la vista (así los totales se ven sin abrir cada uno, y
    // quedan guardados para cuando no haya señal)
    let descMapa = null
    if (mobile && regs) {
      const visibles = regs.filter(r => !r.archivado && !r.oculto_movil).map(r => r.id)
      if (visibles.length) {
        const { data: dd, error: errDd } = await supabase.from('descargas_mercaderia').select('*').in('registro_id', visibles).order('creado_en')
        if (!errDd) {
          descMapa = {}
          visibles.forEach(id => { descMapa[id] = [] })
          ;(dd || []).forEach(d => { descMapa[d.registro_id].push(d) })
          setDescargasReg(prev => ({ ...prev, ...descMapa }))
        }
      } else descMapa = {}
      // Si se estaba mirando un campo creado sin señal y ya se envió, pasar al real
      setRegistroActivoM(prev => prev && esIdProvisorio(prev.id) && idReal(prev.id) ? (regs.find(r => r.id === idReal(prev.id)) || prev) : prev)
    }
    // Celular: semilla y fertilizante usados en cada servicio propio reciente
    // (están en la orden de Agricultura vinculada), para mostrarlos en la lista
    let prodOrdenMapa = null
    if (mobile && s) {
      const lim = new Date(); lim.setDate(lim.getDate() - 60)
      const limStr = `${lim.getFullYear()}-${String(lim.getMonth() + 1).padStart(2, '0')}-${String(lim.getDate()).padStart(2, '0')}`
      const idsOrden = [...new Set(s.filter(x => x.orden_trabajo_id && (x.fecha || '').slice(0, 10) >= limStr).map(x => x.orden_trabajo_id))]
      if (idsOrden.length) {
        const { data: ords, error: errOrds } = await supabase.from('ordenes_trabajo').select('id, productos').in('id', idsOrden)
        if (!errOrds) {
          prodOrdenMapa = {}
          ;(ords || []).forEach(o => { prodOrdenMapa[o.id] = o.productos || [] })
          setProductosOrdenM(prodOrdenMapa)
        }
      } else { prodOrdenMapa = {}; setProductosOrdenM({}) }
    }
    // Guardar en el celular lo necesario para cargar servicios sin señal
    if (mobile && s && cps) {
      const lim = new Date(); lim.setDate(lim.getDate() - 60)
      const limStr = `${lim.getFullYear()}-${String(lim.getMonth() + 1).padStart(2, '0')}-${String(lim.getDate()).padStart(2, '0')}`
      guardarCache('servicios-movil', {
        campanas: camps || [], empleados: emps || [],
        contactos: (ct || []).filter(esClienteServicios).map(c => ({ id: c.id, nombre: c.nombre, tipos: c.tipos, tipo: c.tipo, actividades: c.actividades })),
        campos: cps || [], stockAgro: sa || [],
        servicios: (s || []).filter(x => (x.fecha || '').slice(0, 10) >= limStr),
        registros: (regs || []).filter(r => !r.archivado && !r.oculto_movil),
        descargas: descMapa || leerCache('servicios-movil')?.datos?.descargas || {},
        productosOrden: prodOrdenMapa || leerCache('servicios-movil')?.datos?.productosOrden || {},
      })
    }
    // Cargar config mano de obra
    const { data: cmo } = await supabase.from('config_mano_obra').select('*').eq('activo', true).order('id')
    setConfigMO(cmo || [])
    // Cargar mano de obra de todos los servicios
    if (s && s.length > 0) {
      const { data: mo } = await supabase.from('mano_obra_servicios').select('*').in('servicio_id', s.map(x => x.id))
      const moMap = {}
      ;(mo || []).forEach(m => {
        if (!moMap[m.servicio_id]) moMap[m.servicio_id] = []
        moMap[m.servicio_id].push(m)
      })
      setManoObra(moMap)
    }
    setLoading(false)
  }

  // Carga jsPDF una sola vez (desde un CDN, no hace falta instalar nada) —
  // se usa para el botón "Descargar PDF" del registro de mercadería, así
  // se puede compartir el archivo por WhatsApp sin pasar por el diálogo
  // de imprimir del navegador (que en Edge no siempre deja guardar como PDF).
  async function cargarJsPDF() {
    if (window.jspdf) return window.jspdf.jsPDF
    await new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
      script.onload = resolve
      script.onerror = reject
      document.head.appendChild(script)
    })
    return window.jspdf.jsPDF
  }

  async function descargarPDFMercaderia(reg, desc, kgCamion, kgBolsa, kgOtro, kgTotal) {
    const JsPDF = await cargarJsPDF()
    const doc = new JsPDF()
    doc.setFontSize(16); doc.text('Registro de Mercadería', 14, 18)
    doc.setFontSize(10); doc.setTextColor(107, 103, 96)
    doc.text(`Campo: ${reg.campo}  ·  Cliente: ${reg.cliente || '—'}  ·  Lote: ${reg.nro_lote || '—'}  ·  Cultivo: ${reg.cultivo || '—'}`, 14, 26)
    let y = 38
    doc.setFontSize(9); doc.setTextColor(26, 25, 22)
    doc.setFillColor(247, 245, 240)
    doc.rect(14, y - 5, 182, 8, 'F')
    doc.text('Fecha', 16, y); doc.text('Tipo', 55, y); doc.text('Patente / Detalle', 95, y); doc.text('Kg', 188, y, { align: 'right' })
    y += 8
    desc.forEach(d => {
      const fechaStr = d.fecha ? new Date(d.fecha + 'T12:00:00').toLocaleDateString('es-AR') : '—'
      const tipoStr = d.tipo === 'camion' ? 'Camión' : d.tipo === 'bolsa' ? 'Bolsa' : 'Otro'
      doc.text(fechaStr, 16, y); doc.text(tipoStr, 55, y); doc.text(String(d.patente || d.observaciones || '—'), 95, y)
      doc.text(`${(d.kg || 0).toLocaleString('es-AR')} kg`, 188, y, { align: 'right' })
      y += 7
      if (y > 270) { doc.addPage(); y = 20 }
    })
    y += 4
    doc.setDrawColor(226, 221, 214); doc.line(14, y, 196, y)
    y += 10
    doc.setFontSize(11); doc.setFont(undefined, 'bold')
    doc.text('Resumen', 14, y); y += 8
    doc.setFont(undefined, 'normal'); doc.setFontSize(10)
    if (kgCamion > 0) { doc.text(`Camión: ${kgCamion.toLocaleString('es-AR')} kg`, 14, y); y += 7 }
    if (kgBolsa > 0) { doc.text(`Bolsa: ${kgBolsa.toLocaleString('es-AR')} kg`, 14, y); y += 7 }
    if (kgOtro > 0) { doc.text(`Otro: ${kgOtro.toLocaleString('es-AR')} kg`, 14, y); y += 7 }
    doc.setFont(undefined, 'bold')
    doc.text(`Total: ${kgTotal.toLocaleString('es-AR')} kg`, 14, y + 3)
    doc.save(`Mercaderia_${reg.campo.replace(/\s+/g, '_')}.pdf`)
  }

  async function cargarDescargasReg(regId) {
    // Sin señal, o un campo creado sin señal: se queda con lo que ya hay
    if (esIdProvisorio(regId) || (mobile && sinSenal())) return
    const { data, error } = await conTiempo(supabase.from('descargas_mercaderia').select('*').eq('registro_id', regId).order('creado_en'), 8000, { data: null, error: { message: 'timeout' } })
    if (error) return
    setDescargasReg(prev => ({ ...prev, [regId]: data || [] }))
  }

  async function guardar() {
    if (!form.labor || !form.hectareas) { alert('Completá labor y hectáreas'); return }
    if (form.tipo_servicio === 'tercero' && !form.cliente) { alert('Ingresá el cliente'); return }
    if (form.esParaAgricultura && !form.campo_id) { alert('Seleccioná el campo de Agricultura'); return }
    // Unidad productiva (ej. Bobo): se arma un formulario por campo/lote
    const formsAGuardar = form.esParaAgricultura ? formsPorDestino(form, campos) : [form]
    if (!formsAGuardar.length) { alert('Elegí el lote de nuevo'); return }
    if (form.esParaAgricultura && !(await confirmarSiHayOrdenParecida(supabase, { tipo: TIPO_ORDEN_DE_LABOR[form.labor] || 'Otro', fecha: form.fecha, destinos: formsAGuardar.map(f => ({ campoId: parseInt(f.campo_id), loteId: f.lote_id ? parseInt(f.lote_id) : null })), campos }))) return
    setGuardando(true)
    for (const f of formsAGuardar) {
      if (!(await guardarServicioUno(f))) { setGuardando(false); return }
    }
    setShowForm(false)
    setForm({ campania: campanas[0]?.nombre || '2025/26', cliente: '', labor: 'Siembra', cultivo: 'Maíz', tipo_servicio: 'tercero', campo: '', nro_lote: '', fecha: hoyLocal(), hectareas: '', empleado1: '', empleado2: '', observaciones: '', esParaAgricultura: false, campo_id: '', lote_id: '', campana_id: '', costo_total: '', productos: [] })
    setGuardando(false)
    await cargar()
  }

  // Guarda UN servicio (un campo/lote): servicio + orden en Agricultura +
  // siembra en la campaña + descuento de stock.
  async function guardarServicioUno(f) {
    const clienteTexto = f.tipo_servicio === 'propio' ? null : f.cliente
    const costoNum = f.esParaAgricultura ? (parseFloat(f.costo_total) || null) : null
    const { data: servicioCreado, error } = await registrarServicioTercero(supabase, {
      campania: f.campania, tipoServicio: f.tipo_servicio, cliente: clienteTexto,
      labor: f.labor, cultivo: f.cultivo,
      campo: f.esParaAgricultura ? (campos.find(c => c.id === parseInt(f.campo_id))?.nombre || '') : f.campo,
      nroLote: f.esParaAgricultura ? (campos.find(c => c.id === parseInt(f.campo_id))?.lotes_agricolas?.find(l => l.id === parseInt(f.lote_id))?.numero || '') : f.nro_lote,
      fecha: f.fecha, hectareas: f.hectareas,
      empleado1: f.empleado1, empleado2: f.empleado2, observaciones: f.observaciones,
      total: costoNum, precioHa: (costoNum && f.hectareas) ? Math.round(costoNum / parseFloat(f.hectareas)) : null,
      // El precio no siempre lo carga quien registra el trabajo — si todavía
      // no se sabe, queda pendiente para completarlo después desde la oficina.
      estadoPago: (f.esParaAgricultura && costoNum) ? 'pagado' : 'pendiente',
    })
    if (error) { alert('Error: ' + error.message); return false }

    // Si es para un lote de Agricultura, se refleja del otro lado como una
    // orden de trabajo — con el mismo costo (sin duplicar caja: acá no se
    // registró ningún movimiento) y descontando del stock los productos usados.
    // Si todavía no hay precio, los dos quedan "pendiente" hasta completarlo.
    if (f.esParaAgricultura) {
      const tipoOrdenMap = { 'Siembra': 'Siembra', 'Cosecha': 'Cosecha', 'Pulverización': 'Pulverizacion', 'Fertilización': 'Fertilizacion', 'Roturación': 'Labranza', 'Rastreo': 'Labranza', 'Flete': 'Otro', 'Otro': 'Otro' }
      const productosValidos = conCurasemillaAuto(f.productos.filter(p => p.id && parseFloat(p.total) > 0), stockAgro, f.labor).productos
      const { data: ordenCreada, error: errOrden } = await supabase.from('ordenes_trabajo').insert({
        campo_id: parseInt(f.campo_id), lote_id: f.lote_id ? parseInt(f.lote_id) : null,
        campana_id: f.campana_id ? parseInt(f.campana_id) : null,
        tipo: tipoOrdenMap[f.labor] || 'Otro', fecha: f.fecha,
        descripcion: `Cargado desde Servicios — ${f.labor}`,
        proveedor: null, es_propia: true,
        superficie_ha_real: parseFloat(f.hectareas) || null,
        productos: productosValidos.map(p => ({ id: p.id, total: p.total, dosis: parseFloat(f.hectareas) > 0 ? String(Math.round(parseFloat(p.total) / parseFloat(f.hectareas) * 1000) / 1000) : null, ...(p.auto_cura ? { auto_cura: true, ancla: 'total', unidad: p.unidad, dosis_exacta: parseFloat(f.hectareas) > 0 ? parseFloat(p.total) / parseFloat(f.hectareas) : null } : {}), ...precioDelDia(stockAgro, p.id) })),
        costo_total: costoNum, costo_ha: (costoNum && f.hectareas) ? Math.round(costoNum / parseFloat(f.hectareas)) : null,
        estado: 'completado', estado_pago: costoNum ? 'pagado' : 'pendiente',
        observaciones: `Servicio interno #${servicioCreado?.id} — usa maquinaria de Servicios`,
        registrado_por: usuario?.id,
      }).select().single()
      if (errOrden) {
        alert('El servicio se guardó, pero no se pudo reflejar en Agricultura: ' + errOrden.message)
      } else {
        // Vincular servicio ↔ orden para poder completar el precio después, en los dos a la vez
        await supabase.from('servicios_terceros').update({ orden_trabajo_id: ordenCreada?.id }).eq('id', servicioCreado?.id)
        if (f.labor === 'Siembra') await registrarSiembraEnCampana(supabase, {
          ordenId: ordenCreada?.id, campanaId: f.campana_id ? parseInt(f.campana_id) : null, campoId: parseInt(f.campo_id),
          loteId: f.lote_id ? parseInt(f.lote_id) : null, cultivo: f.cultivo, ha: parseFloat(f.hectareas) || null,
          fecha: f.fecha, productos: productosValidos, stockAgro,
        })
        // Descontar del stock de Agricultura cada producto usado (esto pasa
        // siempre, tenga precio o no — el insumo se usó físicamente igual)
        for (const p of productosValidos) {
          await supabase.rpc('incrementar_stock_agro', { p_id: parseInt(p.id), p_delta: -parseFloat(p.total) })
        }
      }
    }

    return true
  }

  async function guardarEdit() {
    const precioHaNum = formEdit.precio_ha !== '' && formEdit.precio_ha != null ? parseFloat(formEdit.precio_ha) : null
    const totalNum = formEdit.total !== '' && formEdit.total != null ? parseFloat(formEdit.total) : null
    const { error } = await supabase.from('servicios_terceros').update({
      campania: formEdit.campania,
      cliente: formEdit.cliente,
      labor: formEdit.labor,
      cultivo: formEdit.cultivo,
      tipo_servicio: formEdit.tipo_servicio,
      campo: formEdit.campo || null,
      nro_lote: formEdit.nro_lote || null,
      fecha: formEdit.fecha,
      hectareas: parseFloat(formEdit.hectareas),
      empleado1: formEdit.empleado1 || null,
      empleado2: formEdit.empleado2 || null,
      precio_ha: precioHaNum,
      total: totalNum,
    }).eq('id', editandoId)
    if (error) { alert('Error al guardar los cambios: ' + error.message); return }
    // Si este servicio tiene una orden de trabajo vinculada en Agricultura,
    // el precio tiene que quedar igual de los dos lados — antes acá no se
    // tocaba, y quedaban desincronizados si se corregía solo desde acá.
    const servicioActual = servicios.find(s => s.id === editandoId)
    if (servicioActual?.orden_trabajo_id) {
      const { error: errOrden } = await supabase.from('ordenes_trabajo').update({ costo_ha: precioHaNum, costo_total: totalNum, ...(totalNum > 0 ? { estado_pago: 'pagado' } : {}) }).eq('id', servicioActual.orden_trabajo_id)
      if (errOrden) alert('El servicio se guardó, pero no se pudo actualizar el precio en la orden de Agricultura: ' + errOrden.message)
      // Fecha y hectáreas: también a la orden y (si es siembra) a la campaña
      const { error: errSync } = await sincronizarOrdenConServicio(supabase, servicioActual.orden_trabajo_id, { fecha: formEdit.fecha, hectareas: formEdit.hectareas })
      if (errSync) alert('El servicio se guardó, pero no se pudo corregir la fecha/hectáreas en Agricultura: ' + errSync.message)
    }
    setEditandoId(null)
    await cargar()
  }

  async function guardarMO(servicioId, s) {
    if (!formMO.trabajador || !formMO.porcentaje) { alert('Completá trabajador y %'); return }
    setGuardandoMO(true)
    const pct = parseFloat(formMO.porcentaje)
    const monto = s.precio_ha && s.hectareas ? Math.round(s.precio_ha * s.hectareas * pct / 100) : null
    const { error } = await supabase.from('mano_obra_servicios').insert({ servicio_id: servicioId, trabajador: formMO.trabajador, rol: formMO.rol, porcentaje: pct, monto_calculado: monto })
    if (error) { alert('Error al guardar la mano de obra: ' + error.message); setGuardandoMO(false); return }
    setFormMO({ trabajador: '', rol: 'Maquinista', porcentaje: '' })
    setGuardandoMO(false)
    await cargar()
  }

  async function registrarPago() {
    if (seleccionadas.length === 0) { alert('Seleccioná al menos un servicio'); return }
    // Si no se cargó ningún monto en "Formas de pago" (por ejemplo, si solo
    // se completó el precio/ha pensando que con eso alcanzaba), no hay que
    // dejar pasar el cobro — quedaría marcado como cobrado sin que entre
    // nada a ninguna caja.
    const hayAlgunPago = formPago.pagos.some(p => parseFloat(p.monto) > 0)
    if (!hayAlgunPago) { alert('No cargaste ningún monto en "Formas de pago" — completá al menos uno antes de confirmar, o el cobro va a quedar marcado sin que se registre nada en caja.'); return }
    setGuardandoPago(true)
    try {
      const ivaPct = parseFloat(formPago.iva_pct) || 0
      const sinFactura = parseFloat(formPago.sin_factura) || 0
      // Primero se calcula el total real de CADA servicio seleccionado (con
      // el precio/ha nuevo si se cargó), para poder repartir el cobro
      // combinado proporcionalmente entre todos — recién después se registra
      // la caja y los cheques.
      const serviciosSel = seleccionadas.map(id => {
        const s = servicios.find(x => x.id === id)
        if (!s) return null
        const precioHa = formPago.precio_ha ? parseFloat(formPago.precio_ha) : s.precio_ha
        const totalNeto = precioHa && s.hectareas ? Math.round(precioHa * s.hectareas) : s.total || 0
        const totalConIva = Math.round(totalNeto * (1 + ivaPct / 100))
        return { s, precioHa, totalConIva }
      }).filter(Boolean)
      const totalGrupo = serviciosSel.reduce((sum, x) => sum + x.totalConIva, 0) || 1
      const descGrupo = serviciosSel.length > 1
        ? `Servicios a terceros — ${serviciosSel[0].s.cliente} (${serviciosSel.length} labores)`
        : `Servicio ${serviciosSel[0].s.labor} ${serviciosSel[0].s.cultivo ? `(${serviciosSel[0].s.cultivo})` : ''} — ${serviciosSel[0].s.cliente} · ${serviciosSel[0].s.campo || ''} · ${serviciosSel[0].s.hectareas} ha`
      // La caja y los cheques del cobro combinado se registran UNA sola vez acá
      // — antes este bloque estaba adentro del "for" de abajo y se repetía una
      // vez por cada servicio seleccionado, duplicando la plata en caja y los
      // cheques tantas veces como servicios hubiera en el cobro.
      let caja_oficial_id = null, caja_paralela_id = null
      for (const p of formPago.pagos.filter(p => p.monto)) {
        const monto = parseFloat(p.monto) || 0
        if (!monto) continue
        if (p.tipo === 'canje') continue  // canje: no toca caja, se compensa solo en Contactos
        if (p.es_paralelo) {
          const { data: cp, error: ep } = await supabase.from('caja_paralela').insert({ fecha: formPago.fecha, tipo: 'ingreso', descripcion: descGrupo, monto }).select().single()
          if (ep) { alert('Error al registrar Caja 2: ' + ep.message); setGuardandoPago(false); return }
          if (!caja_paralela_id) caja_paralela_id = cp?.id
        } else {
          const { data: co, error: eo } = await supabase.from('caja_oficial').insert({ fecha: formPago.fecha, tipo: 'ingreso', categoria: 'Servicios a terceros', descripcion: descGrupo, monto, forma_pago: p.subtipo_cheque || p.tipo }).select().single()
          if (eo) { alert('Error al registrar caja oficial: ' + eo.message); setGuardandoPago(false); return }
          if (!caja_oficial_id) caja_oficial_id = co?.id
        }
        // En un cobro, cualquier cheque que se recibe es siempre "de otro"
        // (no tiene sentido "propio/tercero" cuando estamos cobrando) — se
        // registra directo en cartera con sus datos.
        if ((p.tipo === 'cheque' || p.tipo === 'e-cheq') && p.cheque_propio?.fecha_vencimiento) {
          const { error: eCheq } = await supabase.from('cheques').insert({
            tipo: 'recibido', numero: p.cheque_propio.numero || null, banco: p.cheque_propio.banco || null,
            // El formulario pide "Fecha de pago (cuándo se cobra)": esa es la
            // fecha de COBRO del cheque, y vence 30 días después. (Antes se
            // guardaba como vencimiento y el cheque figuraba 30 días corrido.)
            monto, fecha_emision: formPago.fecha,
            fecha_cobro: p.cheque_propio.fecha_vencimiento,
            fecha_vencimiento: (() => { const d = new Date(p.cheque_propio.fecha_vencimiento + 'T12:00:00'); d.setDate(d.getDate() + 30); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })(),
            librador: (p.cheque_propio.librador || '').trim() || serviciosSel[0].s.cliente || null,
            recibido_de: (p.cheque_propio.recibido_de || '').trim() || serviciosSel[0].s.cliente || null,
            estado: 'en_cartera', es_paralelo: p.es_paralelo || false,
            es_electronico: p.tipo === 'e-cheq', caja_oficial_id, caja_paralela_id,
          })
          // Antes esto solo avisaba y seguía — el cobro quedaba confirmado
          // igual, con la caja cargada pero el cheque perdido (pasó dos
          // veces). Ahora se corta acá: mejor que quede sin confirmar y
          // haya que reintentar, a que quede una plata en caja sin su
          // cheque en la cartera.
          if (eCheq) {
            alert(`El cheque N° ${p.cheque_propio.numero || '(sin número)'} no se pudo guardar en la cartera (${eCheq.message}). El cobro NO se terminó de confirmar — revisá e intentá de nuevo.`)
            setGuardandoPago(false)
            return
          }
        }
      }
      // Ahora sí, un update por servicio — cada uno con su parte proporcional
      // del cobro combinado (no el cobro completo repetido en cada uno).
      for (const { s, precioHa, totalConIva } of serviciosSel) {
        const proporcion = totalConIva / totalGrupo
        const pagosProporcionales = formPago.pagos.filter(p => p.monto).map(p => ({
          ...p, fecha: p.fecha || formPago.fecha,
          monto: Math.round((parseFloat(p.monto) || 0) * proporcion),
        }))
        const updateData = {
          iva_pct: ivaPct || null,
          estado: 'cobrado',
          estado_pago: 'cobrado',
          fecha_cobro: formPago.fecha,
          caja_oficial_id,
          caja_paralela_id,
          monto_negro: sinFactura > 0 ? Math.round(sinFactura * proporcion) : null,
          pagos_detalle: pagosProporcionales,
        }
        if (precioHa) updateData.precio_ha = precioHa
        if (totalConIva > 0) updateData.total = totalConIva
        const { error: eu } = await supabase.from('servicios_terceros').update(updateData).eq('id', s.id)
        if (eu) { alert('Error al actualizar servicio: ' + eu.message); setGuardandoPago(false); return }
      }
      setSeleccionadas([])
      setShowPago(false)
      // Recibo de cobro real (antes esto no existía — solo había un
      // "resumen para revisar antes de facturar" que aclaraba explícitamente
      // que no era un comprobante de pago).
      const clienteNombre = servicios.find(x => x.id === seleccionadas[0])?.cliente || ''
      const contactoCliente = contactos.find(c => c.nombre === clienteNombre)
      const conceptoCobro = seleccionadas
        .map(id => { const s = servicios.find(x => x.id === id); return s ? `${s.labor}${s.cultivo ? ' ' + s.cultivo : ''} · ${s.hectareas} ha${s.campo ? ' · ' + s.campo : ''}` : null })
        .filter(Boolean).join(' + ')
      generarReciboDeCobro(supabase, {
        cliente: clienteNombre,
        domicilio: contactoCliente?.banco || '',
        localidad: contactoCliente?.localidad || '',
        cuit: contactoCliente?.cuit || '',
        iva: contactoCliente?.iva || '',
        cbu: contactoCliente?.cbu || '',
        fecha: formPago.fecha,
        concepto: conceptoCobro,
        pagos: formPago.pagos.filter(p => parseFloat(p.monto) > 0),
      })
      setFormPago({ fecha: hoyLocal(), iva_pct: '10.5', precio_ha: '', sin_factura: '', pagos: [{ ...PAGO_INIT }] })
      await cargar()
    } catch(e) {
      alert('Error inesperado: ' + e.message)
    } finally {
      setGuardandoPago(false)
    }
  }

  function imprimirRecibo() {
    const win = window.open('', '_blank')
    const ivaPct = parseFloat(formPago.iva_pct) || 0
    const rows = seleccionadas.map(id => {
      const s = servicios.find(x => x.id === id)
      const precioHa = formPago.precio_ha ? parseFloat(formPago.precio_ha) : s?.precio_ha
      const neto = precioHa && s?.hectareas ? Math.round(precioHa * s.hectareas) : (s?.total || 0)
      const conIva = Math.round(neto * (1 + ivaPct / 100))
      return `<tr><td>${s?.fecha || ''}${s?.caja_paralela_id ? ' (C2)' : ''}</td><td>${s?.campo || ''}${s?.nro_lote ? ' · ' + s.nro_lote : ''}</td><td>${s?.labor} ${s?.cultivo || ''}</td><td>${s?.hectareas} ha</td><td>$${(precioHa || 0).toLocaleString('es-AR')}</td><td>$${neto.toLocaleString('es-AR')}</td><td>$${conIva.toLocaleString('es-AR')}</td></tr>`
    }).join('')
    const totalNeto = seleccionadas.reduce((a, id) => { const s = servicios.find(x => x.id === id); const p = formPago.precio_ha ? parseFloat(formPago.precio_ha) : s?.precio_ha; return a + (p && s?.hectareas ? Math.round(p * s.hectareas) : (s?.total || 0)) }, 0)
    const totalConIva = Math.round(totalNeto * (1 + ivaPct / 100))
    win.document.write(`<!DOCTYPE html><html><head><title>Resumen de Servicios</title><style>body{font-family:'IBM Plex Sans',sans-serif;padding:2rem;font-size:13px}h2{margin-bottom:1rem}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:8px;text-align:left}th{background:#f5f5f5;font-weight:600}tfoot td{font-weight:700;background:#e8f4eb}.total{font-size:16px;font-weight:700;margin-top:1rem}@media print{button{display:none}}</style></head><body>
      <h2>Resumen de Servicios — Ramonda Hnos S.A.</h2>
      <p style="color:#888">Para revisar antes de facturar — no es un comprobante de pago.</p>
      <p>Fecha: ${formPago.fecha} | Cliente: ${servicios.find(x => x.id === seleccionadas[0])?.cliente || ''}</p>
      <table><thead><tr><th>Fecha</th><th>Campo/Lote</th><th>Servicio/Cultivo</th><th>Ha</th><th>$/Ha</th><th>Neto</th><th>Total c/IVA</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td colspan="5">TOTAL</td><td>$${totalNeto.toLocaleString('es-AR')}</td><td>$${totalConIva.toLocaleString('es-AR')}</td></tr></tfoot>
      </table>
      <div class="total">IVA ${ivaPct}% = $${(totalConIva - totalNeto).toLocaleString('es-AR')} | Total a cobrar: $${totalConIva.toLocaleString('es-AR')}</div>
      <br><button onclick="window.print()">🖨 Imprimir</button>
    </body></html>`)
    win.document.close()
  }

  async function descargarResumenPDF() {
    const ivaPct = parseFloat(formPago.iva_pct) || 0
    const cliente = servicios.find(x => x.id === seleccionadas[0])?.cliente || ''
    const filas = seleccionadas.map(id => {
      const s = servicios.find(x => x.id === id)
      const precioHa = formPago.precio_ha ? parseFloat(formPago.precio_ha) : s?.precio_ha
      const neto = precioHa && s?.hectareas ? Math.round(precioHa * s.hectareas) : (s?.total || 0)
      const conIva = Math.round(neto * (1 + ivaPct / 100))
      return [s?.fecha || '', `${s?.campo || ''}${s?.nro_lote ? ' · ' + s.nro_lote : ''}`, `${s?.labor} ${s?.cultivo || ''}`, `${s?.hectareas} ha`, `$${(precioHa || 0).toLocaleString('es-AR')}`, `$${neto.toLocaleString('es-AR')}`, `$${conIva.toLocaleString('es-AR')}`]
    })
    const totalNeto = seleccionadas.reduce((a, id) => { const s = servicios.find(x => x.id === id); const p = formPago.precio_ha ? parseFloat(formPago.precio_ha) : s?.precio_ha; return a + (p && s?.hectareas ? Math.round(p * s.hectareas) : (s?.total || 0)) }, 0)
    const totalConIva = Math.round(totalNeto * (1 + ivaPct / 100))

    const JsPDF = await cargarJsPDF()
    const doc = new JsPDF()
    doc.setFontSize(16); doc.text('RAMONDA HNOS S.A.', 14, 18)
    doc.setFontSize(10); doc.setTextColor(107, 103, 96); doc.text('Resumen de Servicios — para revisar antes de facturar', 14, 25)
    doc.setFontSize(9); doc.text(`Fecha: ${formPago.fecha}  ·  Cliente: ${cliente}`, 14, 32)
    doc.autoTable({
      startY: 38,
      head: [['Fecha', 'Campo/Lote', 'Servicio', 'Ha', '$/Ha', 'Neto', 'Total c/IVA']],
      body: filas,
      foot: [['', '', '', '', 'TOTAL', `$${totalNeto.toLocaleString('es-AR')}`, `$${totalConIva.toLocaleString('es-AR')}`]],
      theme: 'plain',
      headStyles: { fillColor: [247, 245, 240], textColor: [26, 25, 22], fontStyle: 'bold', fontSize: 8 },
      footStyles: { fillColor: [232, 244, 235], textColor: [26, 25, 22], fontStyle: 'bold', fontSize: 8 },
      bodyStyles: { fontSize: 8, textColor: [26, 25, 22] },
      columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' } },
      margin: { left: 14, right: 14 },
    })
    const y = doc.lastAutoTable.finalY + 10
    doc.setFontSize(11); doc.text(`IVA ${ivaPct}% = $${(totalConIva - totalNeto).toLocaleString('es-AR')}`, 14, y)
    doc.setFontSize(13); doc.text(`Total a facturar: $${totalConIva.toLocaleString('es-AR')}`, 14, y + 8)
    doc.save(`Resumen servicios ${cliente} — ${formPago.fecha}.pdf`)
  }

  // Filtrado
  const serviciosFiltrados = servicios.filter(s => {
    if (filtros.campania && s.campania !== filtros.campania) return false
    if (filtros.cliente && s.cliente !== filtros.cliente) return false
    if (filtros.labor && filtros.labor !== 'Todo' && s.labor !== filtros.labor) return false
    if (filtros.cultivo && filtros.cultivo !== 'Todo' && s.cultivo !== filtros.cultivo) return false
    if (filtros.tipo && s.tipo_servicio !== filtros.tipo) return false
    if (filtros.tipo && filtros.tipo !== 'Todo' && s.tipo_servicio !== filtros.tipo) return false
    if (filtros.estado && filtros.estado !== 'Todo') {
      if (filtros.estado === 'Pendiente' && (s.estado_pago === 'cobrado' || esServicioInterno(s))) return false
      if (filtros.estado === 'Cobrado' && s.estado_pago !== 'cobrado') return false
    }
    if (filtros.empleado && filtros.empleado !== 'Todo') {
      const moList = manoObra[s.id] || []
      if (!moList.some(mo => mo.trabajador === filtros.empleado) && s.empleado1 !== filtros.empleado && s.empleado2 !== filtros.empleado) return false
    }
    return true
  })

  const todosEmpleados = empleados.map(e => e.nombre)

  const totalSeleccionadas = seleccionadas.reduce((a, id) => {
    const s = servicios.find(x => x.id === id)
    const precioHa = formPago.precio_ha ? parseFloat(formPago.precio_ha) : s?.precio_ha
    return a + (precioHa && s?.hectareas ? Math.round(precioHa * s.hectareas) : (s?.total || 0))
  }, 0)
  const totalConIva = Math.round(totalSeleccionadas * (1 + (parseFloat(formPago.iva_pct) || 0) / 100))

  if (loading) return <div style={{ padding: '2rem', color: S.muted }}>Cargando...</div>

  // ── MODO CELULAR ──
  if (mobile) {
    const inpM = { width: '100%', padding: '12px 14px', border: `1px solid ${CM.border}`, borderRadius: 10, fontSize: 15, background: CM.surface2, boxSizing: 'border-box', fontFamily: CM.sans, color: CM.text, marginBottom: 12 }
    const lblM = { fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', letterSpacing: '.05em', display: 'block', marginBottom: 5 }
    // En el celular solo se ven los servicios de los últimos 60 días (los más viejos siguen en la PC)
    const limite60M = (() => { const d = new Date(); d.setDate(d.getDate() - 60); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })()
    const serviciosRecientesM = servicios.filter(s => (s.fecha || '').slice(0, 10) >= limite60M)
    // Semilla y fertilizante usados en un servicio propio (de su orden de
    // Agricultura). Los silobolsas u otros productos no se muestran acá.
    const fmtCant = n => (Number(n) || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })
    const detalleSemillaFertM = s => {
      if (!s.orden_trabajo_id) return []
      return (productosOrdenM[s.orden_trabajo_id] || []).map(pr => {
        const it = stockAgro.find(x => String(x.id) === String(pr.id))
        const tipo = (it?.tipo || pr.tipo || '').toLowerCase()
        const esSemilla = /semilla/.test(tipo)
        if (!esSemilla && !/fertiliz/.test(tipo)) return null
        const u = pr.unidad || it?.unidad || ''
        return {
          esSemilla, nombre: it?.insumo || pr.insumo || `Insumo #${pr.id}`,
          total: `${fmtCant(pr.total)} ${u}`.trim(),
          dosis: pr.dosis ? `${fmtCant(pr.dosis)} ${u}`.trim() : '',
        }
      }).filter(Boolean).sort((a, b) => (b.esSemilla ? 1 : 0) - (a.esSemilla ? 1 : 0))
    }

    async function guardarServicioM() {
      const nombreCliente = formM.tipo_servicio === 'propio' ? 'Ramonda Hnos SA' : formM.cliente
      if (!nombreCliente || !formM.labor || !formM.hectareas) { alert('Completá cliente, labor y hectáreas'); return }
      if (formM.esParaAgricultura && !formM.campo_id) { alert('Seleccioná el campo de Agricultura'); return }
      const formsAGuardar = formM.esParaAgricultura ? formsPorDestino(formM, campos) : [formM]
      if (!formsAGuardar.length) { alert('Elegí el lote de nuevo'); return }
      // (sin señal este control no se puede hacer y se saltea solo)
      if (formM.esParaAgricultura && navigator.onLine !== false && !(await confirmarSiHayOrdenParecida(supabase, { tipo: TIPO_ORDEN_DE_LABOR[formM.labor] || 'Otro', fecha: formM.fecha, destinos: formsAGuardar.map(f => ({ campoId: parseInt(f.campo_id), loteId: f.lote_id ? parseInt(f.lote_id) : null })), campos }))) return
      setGuardandoM(true)
      // Cada campo/lote se guarda primero en el celular y enseguida se intenta
      // mandar. Si no hay señal, queda pendiente y se manda solo después.
      let quedaronPendientes = 0
      const avisos = []
      for (const f of formsAGuardar) {
        const payload = armarPayloadServicio(f, { campos, stockAgro, usuarioId: usuario?.id })
        const id = encolar('servicio', payload, resumenServicio(payload))
        const r = await procesarCola(id)
        r.enviados.forEach(e => { if (e.aviso) avisos.push(e.aviso) })
        const err = r.conError.find(e => e.id === id)
        if (err) {
          // Error "de verdad" (no de señal). Si no se llegó a guardar nada, se
          // saca de la cola y el formulario queda como estaba para corregirlo.
          if (err.sinNadaGuardado) descartarItem(id)
          alert('Error: ' + err.error)
          setGuardandoM(false)
          await cargar()
          return
        }
        if (!r.enviados.some(e => e.id === id)) quedaronPendientes++
      }
      avisos.forEach(a => alert(a))
      setGuardandoM(false)
      // Formulario en blanco para el próximo servicio
      setFormM({ campania: campanas[0]?.nombre || '', tipo_servicio: 'tercero', cliente: '', clienteNuevo: '', labor: 'Siembra', cultivo: 'Maíz', campo: '', nro_lote: '', fecha: hoyLocal(), hectareas: '', empleado1: '', empleado2: '', observaciones: '', esParaAgricultura: false, campo_id: '', lote_id: '', campana_id: '', costo_total: '', productos: [] })
      try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch { /* nada */ }
      setOkM(quedaronPendientes ? 'servicio-offline' : 'servicio')
      setTimeout(() => setOkM(''), quedaronPendientes ? 4000 : 2500)
      if (!quedaronPendientes) await cargar()
    }

    // Registros de mercadería a la vista: los creados sin señal (todavía en el
    // celular) primero, después los de la base
    const registrosPendientesM = colaMercaderia.filter(it => it.tipo === 'mercaderia-registro' && !it.progreso?.realId)
      .map(it => ({ ...it.payload.fila, id: it.payload.tempId, pendiente: true, errorEnvio: it.error, itemId: it.id }))
    const registrosM = [...registrosPendientesM, ...registros.filter(reg => !reg.archivado && !reg.oculto_movil)]
    // Camiones/bolsas de un registro que todavía están en el celular
    const descargasPendientesM = regId => colaMercaderia
      .filter(it => it.tipo === 'mercaderia-descarga' && !it.progreso?.descargaId && (it.payload.registroId === regId || idReal(it.payload.registroId) === regId))
      .map(it => ({ ...it.payload.fila, id: it.id, pendiente: true, errorEnvio: it.error }))

    async function guardarRegistroMercaderiaM() {
      if (formRegM.es_propio && !formRegM.campo_id) { alert('Elegí el campo'); return }
      if (!formRegM.es_propio && !formRegM.campo) { alert('Ingresá el campo'); return }
      setGuardandoRegM(true)
      // Ya no se crea la cosecha acá — recién se sabe el destino (bolsa
      // propia o acopio) cuando se carga el primer camión, así que la
      // cosecha se crea sola en ese momento (ver enviarDescargaMercaderia).
      const fila = {
        campo: formRegM.es_propio ? (campos.find(c => String(c.id) === String(formRegM.campo_id))?.nombre || formRegM.campo) : formRegM.campo,
        cliente: formRegM.cliente || null,
        nro_lote: formRegM.nro_lote || null, cultivo: formRegM.cultivo || null,
        fecha: formRegM.fecha || null,
        es_propio: formRegM.es_propio, campo_id: formRegM.es_propio ? parseInt(formRegM.campo_id) : null,
      }
      const tempId = nuevoIdProvisorio()
      const id = encolar('mercaderia-registro', { tempId, fila }, `Nuevo campo: ${fila.campo}${fila.nro_lote ? ' · ' + fila.nro_lote : ''} · ${fila.cultivo || ''}`)
      const r = await procesarCola(id)
      const err = r.conError.find(e => e.id === id)
      if (err) { descartarItem(id); alert('Error: ' + err.error); setGuardandoRegM(false); return }
      const enviado = r.enviados.find(e => e.id === id)
      if (enviado?.data) {
        const data = enviado.data
        setRegistros(prev => [data, ...prev])
        setRegistroActivoM(data)
        setDescargasReg(prev => ({ ...prev, [data.id]: [] }))
      } else {
        // Sin señal: queda en el celular con id provisorio y ya se le pueden
        // cargar camiones
        setRegistroActivoM({ ...fila, id: tempId, pendiente: true })
        setDescargasReg(prev => ({ ...prev, [tempId]: [] }))
      }
      setShowFormRegM(false)
      setFormRegM({ campo: '', cliente: '', nro_lote: '', cultivo: 'Maíz', fecha: hoyLocal(), es_propio: false, campo_id: '' })
      setGuardandoRegM(false)
    }

    async function guardarDescargaM(regId) {
      if (!formDescM.kg) { alert('Ingresá los kg'); return }
      const registroActual = registrosM.find(r => r.id === regId)
      if (formDescM.tipo === 'camion' && registroActual?.es_propio && !formDescM.destino) { alert('¿A dónde va este camión — acopio o silo bolsa propio?'); return }
      setGuardandoDescM(true)
      const kgNum = parseFloat(formDescM.kg)
      // Bolsa siempre es bolsa propia. Camión puede ir a cualquiera de los
      // dos, según lo que Brian elija. "Otro" (pesadas manuales, etc.) se
      // asume bolsa propia por defecto.
      const destino = formDescM.tipo === 'camion' ? formDescM.destino : 'bolsa_propia'
      const fila = {
        fecha: formDescM.fecha, tipo: formDescM.tipo,
        patente: formDescM.tipo === 'camion' ? (formDescM.patente.trim() || null) : null,
        kg: kgNum, destino: formDescM.tipo === 'camion' ? destino : null,
        observaciones: formDescM.tipo !== 'camion' ? (formDescM.observaciones || null) : null,
        registrado_por: usuario?.id,
      }
      const resumen = `${formDescM.tipo === 'camion' ? '🚛 ' + (fila.patente || 'Camión') : formDescM.tipo === 'bolsa' ? '🌾 Bolsa' : '📦 Otro'} · ${kgNum.toLocaleString('es-AR')} kg · ${registroActual?.campo || ''}`
      const id = encolar('mercaderia-descarga', { registroId: regId, fila, destino, kg: kgNum, esPropio: !!registroActual?.es_propio }, resumen)
      const r = await procesarCola(id)
      const err = r.conError.find(e => e.id === id)
      if (err) {
        if (err.sinNadaGuardado) { descartarItem(id); alert('Error al guardar la descarga: ' + err.error); setGuardandoDescM(false); return }
        alert(err.error) // la descarga quedó guardada; falló sumarla a la cosecha (queda en la lista para reintentar)
      }
      const enviado = r.enviados.some(e => e.id === id)
      setFormDescM({ tipo: 'camion', patente: '', kg: '', observaciones: '', fecha: hoyLocal(), destino: '' })
      setGuardandoDescM(false)
      if (enviado) await cargarDescargasReg(idReal(regId) || regId)
      setOkM(enviado || err ? 'descarga' : 'descarga-offline')
      setTimeout(() => setOkM(''), enviado ? 1500 : 3000)
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: CM.bg, fontFamily: CM.sans, color: CM.text }}>
        <MobileTopbar titulo="Servicios" sub={tabM === 'mercaderia' ? 'Registro de mercadería' : 'Registrar trabajo'} onBack={() => nav && nav('home')} />
        {!esBrian && (
          <div style={{ display: 'flex', gap: 0, borderBottom: `1px solid ${CM.border}`, background: CM.surface }}>
            {[{ key: 'servicio', label: '📋 Nuevo servicio' }, { key: 'mercaderia', label: '📦 Mercadería' }].map(t => (
              <button key={t.key} onClick={() => setTabM(t.key)}
                style={{ flex: 1, padding: '12px', fontSize: 13, fontWeight: tabM === t.key ? 600 : 400, border: 'none', background: 'transparent', borderBottom: tabM === t.key ? `2px solid ${CM.accent}` : '2px solid transparent', color: tabM === t.key ? CM.accent : CM.muted, cursor: 'pointer', fontFamily: CM.sans }}>
                {t.label}
              </button>
            ))}
          </div>
        )}
        <MobileScroll>
          {tabM === 'servicio' && (
            <div>
              {okM === 'servicio' && (
                <div style={{ background: CM.greenLight, border: `1px solid ${CM.green}`, borderRadius: 10, padding: '1rem', marginBottom: '1rem', textAlign: 'center', fontSize: 14, fontWeight: 600, color: CM.green }}>
                  ✓ Servicio registrado
                </div>
              )}
              {okM === 'servicio-offline' && (
                <div style={{ background: CM.amberLight, border: `1px solid ${CM.amber}`, borderRadius: 10, padding: '1rem', marginBottom: '1rem', textAlign: 'center', fontSize: 14, fontWeight: 600, color: CM.amber }}>
                  📴 Guardado en el celular — se envía solo cuando vuelva la señal
                </div>
              )}
              {datosDeCacheM && (
                <div style={{ background: CM.surface2, border: `1px solid ${CM.border}`, borderRadius: 10, padding: '10px 12px', marginBottom: '1rem', fontSize: 12, color: CM.muted }}>
                  📴 Sin señal. Las listas (campos, clientes, stock) son las guardadas el {new Date(datosDeCacheM).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}. Podés cargar igual: se envía al volver la señal.
                </div>
              )}
              {!datosDeCacheM && !online && campos.length === 0 && !loading && (
                <div style={{ background: CM.amberLight, border: `1px solid ${CM.amber}`, borderRadius: 10, padding: '10px 12px', marginBottom: '1rem', fontSize: 12, color: CM.amber }}>
                  📴 Sin señal y todavía no hay listas guardadas en este celular. Abrí Servicios una vez con señal para poder cargar sin conexión.
                </div>
              )}
              <label style={lblM}>Campaña</label>
              <select value={formM.campania} onChange={e => setFormM({...formM, campania: e.target.value})} style={inpM}>
                <option value="">— Sin especificar —</option>
                {campanas.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
              </select>
              <label style={lblM}>Tipo</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                {[{ v: 'tercero', l: 'Tercero' }, { v: 'propio', l: 'Propio' }].map(t => (
                  <button key={t.v} onClick={() => setFormM({...formM, tipo_servicio: t.v, esParaAgricultura: t.v === 'propio'})}
                    style={{ padding: '11px', fontSize: 14, fontWeight: 600, border: `2px solid ${formM.tipo_servicio === t.v ? CM.accent : CM.border}`, background: formM.tipo_servicio === t.v ? CM.accent + '22' : 'transparent', color: formM.tipo_servicio === t.v ? CM.accent : CM.muted, borderRadius: 10, cursor: 'pointer', fontFamily: CM.sans }}>
                    {t.l}
                  </button>
                ))}
              </div>
              {formM.tipo_servicio === 'tercero' && (
                <>
                  <label style={lblM}>Cliente *</label>
                  <SelectBuscable value={formM.cliente} onChange={e => setFormM({...formM, cliente: e.target.value})} style={inpM}>
                    <option value="">— Seleccioná —</option>
                    {contactos.filter(esClienteServicios).map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                  </SelectBuscable>
                  <div style={{ fontSize: 10, color: CM.muted, marginTop: 3 }}>¿No aparece? Primero hay que cargarlo en Contactos, desde la PC.</div>
                </>
              )}
              <label style={lblM}>Servicio *</label>
              <select value={formM.labor} onChange={e => setFormM({...formM, labor: e.target.value})} style={inpM}>
                {LABORES.map(l => <option key={l}>{l}</option>)}
              </select>
              <label style={lblM}>Cultivo</label>
              <select value={formM.cultivo} onChange={e => setFormM({...formM, cultivo: e.target.value})} style={inpM}>
                {CULTIVOS.map(c => <option key={c}>{c}</option>)}
              </select>
              {formM.esParaAgricultura ? (
                <>
                  <label style={lblM}>Campo *</label>
                  <select value={formM.campo_id} onChange={e => setFormM({...formM, campo_id: e.target.value, lote_id: ''})} style={inpM}>
                    <option value="">— Seleccioná —</option>
                    {opcionesUnidades(campos).map(u => <option key={u.key} value={u.esUnidad && u.ids.length > 1 ? 'u:' + u.nombre : u.ids[0]}>{u.nombre}{u.detalle ? ` (${u.detalle})` : ''}</option>)}
                  </select>
                  <label style={lblM}>Lote</label>
                  <select value={formM.lote_id} onChange={e => setFormM({...formM, lote_id: e.target.value})} style={inpM}>
                    <option value="">{esUnidad(formM.campo_id) ? '— Toda la unidad —' : '— Todo el campo —'}</option>
                    {esUnidad(formM.campo_id)
                      ? destinosUnidad(campos, String(formM.campo_id).slice(2)).map(d => <option key={d.value} value={d.value}>{d.etiqueta}</option>)
                      : (campos.find(c => c.id === parseInt(formM.campo_id))?.lotes_agricolas || []).map(l => <option key={l.id} value={l.id}>Lote {l.numero}</option>)}
                  </select>
                  <label style={lblM}>Campaña</label>
                  <select value={formM.campana_id} onChange={e => setFormM({...formM, campana_id: e.target.value})} style={inpM}>
                    <option value="">— Seleccioná —</option>
                    {campanas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                </>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <label style={lblM}>Campo</label>
                    <input type="text" value={formM.campo} onChange={e => setFormM({...formM, campo: e.target.value})} style={inpM} placeholder="ej. La Esperanza" />
                  </div>
                  <div>
                    <label style={lblM}>N° Lote</label>
                    <input type="text" value={formM.nro_lote} onChange={e => setFormM({...formM, nro_lote: e.target.value})} style={inpM} placeholder="ej. Lote 5" />
                  </div>
                </div>
              )}
              <label style={lblM}>Fecha</label>
              <input type="date" value={formM.fecha} onChange={e => setFormM({...formM, fecha: e.target.value})} style={inpM} />
              <label style={lblM}>Hectáreas *</label>
              <input type="number" value={formM.hectareas} onChange={e => setFormM({...formM, hectareas: e.target.value})} style={inpM} placeholder="ej. 120" inputMode="decimal" />
              {formM.esParaAgricultura && (
                <>
                  <label style={lblM}>Costo total $ (opcional — se puede completar después)</label>
                  <input type="number" value={formM.costo_total} onChange={e => setFormM({...formM, costo_total: e.target.value})} style={inpM} placeholder="Se puede dejar pendiente" inputMode="decimal" />
                  <label style={lblM}>{etiquetaProductosLabor(formM.labor)}</label>
                  {formM.productos.map((p, i) => {
                    const it = stockAgro.find(s => String(s.id) === String(p.id))
                    const disp = parseFloat(it?.cantidad) || 0
                    const excede = it && (parseFloat(p.total) || 0) > disp
                    return (
                    <div key={i} style={{ marginBottom: 8 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <select value={p.id} onChange={e => { const np = [...formM.productos]; np[i] = {...np[i], id: e.target.value}; setFormM({...formM, productos: np}) }} style={{ ...inpM, marginBottom: 0, flex: 2 }}>
                        <option value="">— Insumo —</option>
                        {insumosParaLabor(stockAgro, formM.labor).map(s => <option key={s.id} value={s.id}>{opcionInsumo(s)}</option>)}
                      </select>
                      <input type="number" step="0.1" value={p.total} onChange={e => { const np = [...formM.productos]; np[i] = {...np[i], total: e.target.value}; setFormM({...formM, productos: np}) }} style={{ ...inpM, marginBottom: 0, flex: 1 }} placeholder="Cant. (ej. 1,5)" inputMode="decimal" />
                      <button onClick={() => setFormM({...formM, productos: formM.productos.filter((_, ix) => ix !== i)})} style={{ padding: '10px 12px', background: CM.redLight || '#3D1A1A', border: `1px solid ${CM.red}`, color: CM.red, borderRadius: 8, cursor: 'pointer' }}>✕</button>
                    </div>
                    {it && (
                      <div style={{ fontSize: 12, marginTop: 4, color: excede ? CM.red : CM.muted, fontWeight: excede ? 700 : 400 }}>
                        Disponible: {fmtStockAgro(it)}{excede ? ' — estás cargando más de lo que hay en stock' : ''}
                      </div>
                    )}
                    </div>
                    )
                  })}
                  <AvisoCuraAuto productos={formM.productos} stockAgro={stockAgro} labor={formM.labor} color={CM.green} fondo={CM.greenLight} fs={12} />
                  <button onClick={() => setFormM({...formM, productos: [...formM.productos, { id: '', total: '' }]})}
                    style={{ padding: '9px 14px', fontSize: 13, background: 'transparent', border: `1px dashed ${CM.border}`, color: CM.muted, borderRadius: 8, cursor: 'pointer', marginBottom: 12, width: '100%' }}>
                    + Agregar producto
                  </button>
                </>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div>
                  <label style={lblM}>Empleado 1</label>
                  <select value={formM.empleado1} onChange={e => setFormM({...formM, empleado1: e.target.value})} style={{ ...inpM, marginBottom: 0 }}>
                    <option value="">— Sin asignar —</option>
                    {empleados.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}
                  </select>
                </div>
                <div>
                  <label style={lblM}>Empleado 2</label>
                  <select value={formM.empleado2} onChange={e => setFormM({...formM, empleado2: e.target.value})} style={{ ...inpM, marginBottom: 0 }}>
                    <option value="">— Sin asignar —</option>
                    {empleados.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ height: 16 }} />
              <button onClick={guardarServicioM} disabled={guardandoM}
                style={{ width: '100%', padding: '14px', fontSize: 15, fontWeight: 600, background: CM.accent, border: 'none', color: '#fff', borderRadius: 10, cursor: 'pointer', fontFamily: CM.sans, marginBottom: 24 }}>
                {guardandoM ? 'Guardando...' : '💾 Guardar servicio'}
              </button>
              {colaServicios.length > 0 && (
                <div style={{ marginBottom: 20 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: CM.amber, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 10 }}>⏳ Sin enviar ({colaServicios.length})</div>
                  {colaServicios.map(it => (
                    <div key={it.id} style={{ background: CM.surface, border: `1px solid ${it.error ? CM.red : CM.amber}`, borderRadius: 10, padding: '10px 12px', marginBottom: 8 }}>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{it.resumen}</div>
                      <div style={{ fontSize: 11, color: CM.muted, marginTop: 3 }}>
                        Cargado {new Date(it.creado).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        {it.progreso?.servicioId ? ' · ya se guardó en parte' : ''}
                      </div>
                      {it.error ? (
                        <>
                          <div style={{ fontSize: 12, color: CM.red, marginTop: 6 }}>⚠ {it.error}</div>
                          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                            <button onClick={() => { reintentarItem(it.id); procesarCola(it.id) }} style={{ flex: 1, padding: '8px', fontSize: 12, fontWeight: 600, background: CM.surface2, border: `1px solid ${CM.accent}`, color: CM.accent, borderRadius: 8, cursor: 'pointer' }}>Reintentar</button>
                            <button onClick={() => { if (confirm(it.progreso?.servicioId ? 'Una parte ya se guardó en el sistema. ¿Sacarla de la lista igual? (lo que falta habría que cargarlo a mano desde la PC)' : '¿Descartar esta carga? No se va a guardar.')) descartarItem(it.id) }} style={{ flex: 1, padding: '8px', fontSize: 12, background: 'transparent', border: `1px solid ${CM.red}`, color: CM.red, borderRadius: 8, cursor: 'pointer' }}>Descartar</button>
                          </div>
                        </>
                      ) : (
                        <div style={{ fontSize: 11, color: CM.amber, marginTop: 4 }}>{online ? 'Enviando…' : 'Esperando señal'}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {serviciosRecientesM.length > 0 && (
                <div style={{ marginBottom: 32 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 10 }}>Últimos 60 días ({serviciosRecientesM.length})</div>
                  {serviciosRecientesM.map(s => (
                    <div key={s.id} style={{ background: CM.surface, border: `1px solid ${editandoSvcIdM === s.id ? CM.accent : CM.border}`, borderRadius: 10, padding: '10px 12px', marginBottom: 8 }}>
                      {editandoSvcIdM !== s.id ? (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>
                              {s.campo || s.cliente || '—'}
                              {s.nro_lote ? <span style={{ fontWeight: 400, color: CM.muted, fontSize: 12 }}> · {s.nro_lote}</span> : ''}
                            </div>
                            <div style={{ fontSize: 12, color: CM.muted, marginTop: 3 }}>
                              {s.labor} {s.cultivo ? `· ${s.cultivo}` : ''} · {s.hectareas} ha
                              {s.cliente && s.campo ? ` · ${s.cliente}` : ''}
                            </div>
                            {(s.empleado1 || s.empleado2) && (
                              <div style={{ fontSize: 11, color: CM.accent, marginTop: 3 }}>👷 {[s.empleado1, s.empleado2].filter(Boolean).join(', ')}</div>
                            )}
                            {detalleSemillaFertM(s).map((d, i) => (
                              <div key={i} style={{ fontSize: 11, color: d.esSemilla ? CM.green : CM.amber, marginTop: 3 }}>
                                {d.esSemilla ? '🌱' : '🧪'} {d.nombre}: <b>{d.total}</b>{d.dosis ? <span style={{ color: CM.muted }}> ({d.dosis}/ha)</span> : ''}
                              </div>
                            ))}
                          </div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginLeft: 8 }}>
                            <div style={{ fontSize: 11, color: CM.muted, whiteSpace: 'nowrap' }}>
                              {s.fecha ? new Date(s.fecha+'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : ''}
                            </div>
                            <button onClick={() => { setEditandoSvcIdM(s.id); setEditSvcM({ campo: s.campo || '', nro_lote: s.nro_lote || '', cliente: s.cliente || '', labor: s.labor || 'Siembra', cultivo: s.cultivo || 'Maíz', hectareas: String(s.hectareas || ''), empleado1: s.empleado1 || '', empleado2: s.empleado2 || '', fecha: s.fecha || '' }) }}
                              style={{ padding: '6px 12px', fontSize: 13, background: CM.surface2, border: `1px solid ${CM.accent}`, color: CM.accent, borderRadius: 6, cursor: 'pointer', fontWeight: 600 }}>✏ Editar</button>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600, color: CM.accent, marginBottom: 10 }}>Editar servicio</div>
                          <label style={lblM}>Campo</label>
                          <input type="text" value={editSvcM.campo} onChange={e => setEditSvcM({...editSvcM, campo: e.target.value})} style={inpM} />
                          <label style={lblM}>N° Lote</label>
                          <input type="text" value={editSvcM.nro_lote} onChange={e => setEditSvcM({...editSvcM, nro_lote: e.target.value})} style={inpM} />
                          <label style={lblM}>Cliente</label>
                          <SelectBuscable value={editSvcM.cliente} onChange={e => setEditSvcM({...editSvcM, cliente: e.target.value})} style={inpM}>
                            <option value="">— Sin especificar —</option>
                            {contactos.filter(esClienteServicios).map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                          </SelectBuscable>
                          <label style={lblM}>Servicio</label>
                          <select value={editSvcM.labor} onChange={e => setEditSvcM({...editSvcM, labor: e.target.value})} style={inpM}>
                            {LABORES.map(l => <option key={l}>{l}</option>)}
                          </select>
                          <label style={lblM}>Cultivo</label>
                          <select value={editSvcM.cultivo} onChange={e => setEditSvcM({...editSvcM, cultivo: e.target.value})} style={inpM}>
                            {CULTIVOS.map(c => <option key={c}>{c}</option>)}
                          </select>
                          <label style={lblM}>Hectáreas</label>
                          <input type="number" value={editSvcM.hectareas} onChange={e => setEditSvcM({...editSvcM, hectareas: e.target.value})} style={inpM} inputMode="decimal" />
                          <label style={lblM}>Fecha</label>
                          <input type="date" value={editSvcM.fecha || ''} onChange={e => setEditSvcM({...editSvcM, fecha: e.target.value})} style={inpM} />
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                            <div>
                              <label style={lblM}>Empleado 1</label>
                              <select value={editSvcM.empleado1} onChange={e => setEditSvcM({...editSvcM, empleado1: e.target.value})} style={{ ...inpM, marginBottom: 0 }}>
                                <option value="">— Sin asignar —</option>
                                {empleados.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}
                              </select>
                            </div>
                            <div>
                              <label style={lblM}>Empleado 2</label>
                              <select value={editSvcM.empleado2} onChange={e => setEditSvcM({...editSvcM, empleado2: e.target.value})} style={{ ...inpM, marginBottom: 0 }}>
                                <option value="">— Sin asignar —</option>
                                {empleados.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}
                              </select>
                            </div>
                          </div>
                          <div style={{ height: 12 }} />
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button onClick={async () => {
                              if (navigator.onLine === false) { alert('Sin señal: para editar un servicio ya enviado hace falta conexión. Probá cuando vuelva la señal.'); return }
                              const { error: errEdit } = await supabase.from('servicios_terceros').update({
                                campo: editSvcM.campo || null, nro_lote: editSvcM.nro_lote || null, cliente: editSvcM.cliente || null,
                                labor: editSvcM.labor, cultivo: editSvcM.cultivo,
                                hectareas: parseFloat(editSvcM.hectareas) || s.hectareas,
                                fecha: editSvcM.fecha || s.fecha,
                                empleado1: editSvcM.empleado1 || null, empleado2: editSvcM.empleado2 || null,
                              }).eq('id', s.id)
                              if (errEdit) { alert('No se pudo guardar: ' + errEdit.message); return }
                              // Si es un trabajo propio, la orden de Agricultura (y la campaña) acompañan
                              if (s.orden_trabajo_id) {
                                const { error: errSync } = await sincronizarOrdenConServicio(supabase, s.orden_trabajo_id, { fecha: editSvcM.fecha || s.fecha, hectareas: parseFloat(editSvcM.hectareas) || s.hectareas })
                                if (errSync) alert('El servicio se guardó, pero no se pudo corregir en Agricultura: ' + errSync.message)
                              }
                              await cargar()
                              setEditandoSvcIdM(null)
                            }} style={{ flex: 1, padding: '11px', fontSize: 13, fontWeight: 600, background: CM.accent, border: 'none', color: '#fff', borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans }}>
                              Guardar
                            </button>
                            <button onClick={() => setEditandoSvcIdM(null)}
                              style={{ padding: '11px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${CM.border}`, color: CM.muted, borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans }}>
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tabM === 'mercaderia' && (
            <div>
              {!online && (
                <div style={{ background: CM.amberLight, border: `1px solid ${CM.amber}`, borderRadius: 10, padding: '10px 12px', marginBottom: '1rem', fontSize: 12, color: CM.amber }}>
                  📴 Sin señal: podés cargar camiones y bolsas igual. Quedan guardados en el celular y se envían solos cuando vuelva la señal.
                  {datosDeCacheM ? ` (Datos guardados el ${new Date(datosDeCacheM).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.)` : ''}
                </div>
              )}
              {okM === 'descarga-offline' && (
                <div style={{ background: CM.amberLight, border: `1px solid ${CM.amber}`, borderRadius: 10, padding: '1rem', marginBottom: '1rem', textAlign: 'center', fontSize: 14, fontWeight: 600, color: CM.amber }}>
                  📴 Descarga guardada en el celular — se envía sola cuando vuelva la señal
                </div>
              )}
              {okM === 'descarga' && (
                <div style={{ background: CM.greenLight, border: `1px solid ${CM.green}`, borderRadius: 10, padding: '1rem', marginBottom: '1rem', textAlign: 'center', fontSize: 14, fontWeight: 600, color: CM.green }}>
                  ✓ Descarga registrada
                </div>
              )}
              <button onClick={() => setShowFormRegM(!showFormRegM)}
                style={{ width: '100%', padding: '12px', fontSize: 14, fontWeight: 600, background: showFormRegM ? CM.surface2 : CM.accent, border: `1px solid ${CM.accent}`, color: showFormRegM ? CM.accent : '#fff', borderRadius: 10, cursor: 'pointer', fontFamily: CM.sans, marginBottom: 16 }}>
                {showFormRegM ? 'Cancelar' : '+ Nuevo campo'}
              </button>
              {showFormRegM && (
                <div style={{ background: CM.surface, border: `1px solid ${CM.accent}`, borderRadius: 12, padding: '1rem', marginBottom: '1rem' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, fontSize: 14, cursor: 'pointer' }}>
                    <input type="checkbox" checked={formRegM.es_propio} onChange={e => setFormRegM({...formRegM, es_propio: e.target.checked, campo: '', campo_id: ''})} />
                    Es campo propio
                  </label>
                  {formRegM.es_propio ? (
                    <>
                      <label style={lblM}>Campo *</label>
                      <select value={formRegM.campo_id} onChange={e => setFormRegM({...formRegM, campo_id: e.target.value})} style={inpM}>
                        <option value="">— Seleccioná —</option>
                        {campos.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                      </select>
                      <div style={{ fontSize: 11, color: CM.muted, marginBottom: 8 }}>Los kg que cargues acá van a sumarse solos a Cosechas, en Agricultura.</div>
                    </>
                  ) : (
                    <>
                      <label style={lblM}>Campo *</label>
                      <input type="text" value={formRegM.campo} onChange={e => setFormRegM({...formRegM, campo: e.target.value})} style={inpM} placeholder="ej. La Esperanza" />
                    </>
                  )}
                  <label style={lblM}>Cliente/Propietario</label>
                  <SelectBuscable value={formRegM.cliente} onChange={e => setFormRegM({...formRegM, cliente: e.target.value})} style={inpM}>
                    <option value="">— Sin especificar —</option>
                    {contactos.filter(esClienteServicios).map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                  </SelectBuscable>
                  <label style={lblM}>N° Lote</label>
                  <input type="text" value={formRegM.nro_lote} onChange={e => setFormRegM({...formRegM, nro_lote: e.target.value})} style={inpM} placeholder="ej. Lote 3" />
                  <label style={lblM}>Cultivo</label>
                  <select value={formRegM.cultivo} onChange={e => setFormRegM({...formRegM, cultivo: e.target.value})} style={inpM}>
                    {CULTIVOS.map(c => <option key={c}>{c}</option>)}
                  </select>
                  <label style={lblM}>Fecha inicio</label>
                  <input type="date" value={formRegM.fecha} onChange={e => setFormRegM({...formRegM, fecha: e.target.value})} style={inpM} />
                  <button onClick={guardarRegistroMercaderiaM} disabled={guardandoRegM}
                    style={{ width: '100%', padding: '12px', fontSize: 14, fontWeight: 600, background: CM.green, border: 'none', color: '#fff', borderRadius: 10, cursor: 'pointer', fontFamily: CM.sans, marginBottom: 16 }}>
                    {guardandoRegM ? 'Guardando...' : '💾 Crear registro'}
                  </button>
                </div>
              )}
              {registrosM.length === 0 && !showFormRegM && (
                <div style={{ textAlign: 'center', color: CM.muted, padding: '2rem', fontSize: 14 }}>No hay registros. Creá uno con "+ Nuevo campo".</div>
              )}
              {registrosM.map(reg => {
                const descPend = descargasPendientesM(reg.id)
                const desc = [...(descargasReg[reg.id] || []), ...descPend]
                const kgCamion = desc.filter(d => d.tipo === 'camion').reduce((a, d) => a + (d.kg || 0), 0)
                const kgBolsa = desc.filter(d => d.tipo === 'bolsa').reduce((a, d) => a + (d.kg || 0), 0)
                const kgOtro = desc.filter(d => d.tipo === 'otro').reduce((a, d) => a + (d.kg || 0), 0)
                const kgTotal = kgCamion + kgBolsa + kgOtro
                const isActivo = registroActivoM?.id === reg.id
                return (
                  <div key={reg.id} style={{ background: CM.surface, border: `1px solid ${isActivo ? CM.accent : CM.border}`, borderRadius: 12, marginBottom: 12, overflow: 'hidden' }}>
                    <div style={{ padding: '1rem' }} onClick={async () => {
                      if (isActivo) { setRegistroActivoM(null); return }
                      await cargarDescargasReg(reg.id)
                      setRegistroActivoM(reg)
                    }}>
                      <div style={{ fontWeight: 700, fontSize: 16 }}>
                        {reg.campo}
                        {reg.pendiente && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, color: reg.errorEnvio ? CM.red : CM.amber }}>{reg.errorEnvio ? '⚠ con error' : '⏳ sin enviar'}</span>}
                        {descPend.length > 0 && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, color: CM.amber }}>⏳ {descPend.length} sin enviar</span>}
                      </div>
                      {reg.errorEnvio && (
                        <div style={{ marginTop: 4 }} onClick={e => e.stopPropagation()}>
                          <div style={{ fontSize: 12, color: CM.red }}>⚠ {reg.errorEnvio}</div>
                          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                            <button onClick={() => { reintentarItem(reg.itemId); procesarCola(reg.itemId) }} style={{ flex: 1, padding: '7px', fontSize: 12, fontWeight: 600, background: CM.surface2, border: `1px solid ${CM.accent}`, color: CM.accent, borderRadius: 8, cursor: 'pointer' }}>Reintentar</button>
                            <button onClick={() => { if (confirm('¿Descartar este campo y sus descargas sin enviar?')) { descargasPendientesM(reg.id).forEach(d => descartarItem(d.id)); descartarItem(reg.itemId) } }} style={{ flex: 1, padding: '7px', fontSize: 12, background: 'transparent', border: `1px solid ${CM.red}`, color: CM.red, borderRadius: 8, cursor: 'pointer' }}>Descartar</button>
                          </div>
                        </div>
                      )}
                      <div style={{ fontSize: 12, color: CM.muted, marginTop: 2 }}>{reg.cliente || '—'} · {reg.nro_lote || 'Sin lote'} · {reg.cultivo}</div>
                      {kgTotal > 0 && (
                        <div style={{ marginTop: 8, display: 'flex', gap: 10, fontSize: 12, flexWrap: 'wrap' }}>
                          {kgCamion > 0 && <span style={{ color: CM.accent }}>🚛 {kgCamion.toLocaleString('es-AR')} kg</span>}
                          {kgBolsa > 0 && <span style={{ color: CM.green }}>🌾 {kgBolsa.toLocaleString('es-AR')} kg</span>}
                          {kgOtro > 0 && <span style={{ color: CM.muted }}>📦 {kgOtro.toLocaleString('es-AR')} kg</span>}
                          <span style={{ fontWeight: 700 }}>Total: {kgTotal.toLocaleString('es-AR')} kg</span>
                        </div>
                      )}
                      <div style={{ marginTop: 8, fontSize: 12, color: isActivo ? CM.accent : CM.muted }}>{isActivo ? '▲ Cerrar' : '📦 Ver / Registrar descarga'}</div>
                    </div>
                    {isActivo && (
                      <div style={{ borderTop: `1px solid ${CM.border}`, padding: '1rem', background: CM.surface2 }}>
                        {desc.length > 0 && (
                          <div style={{ marginBottom: 16 }}>
                            {desc.map(d => (
                              <div key={d.id} style={{ padding: '8px 0', borderBottom: `1px solid ${CM.border}` }}>
                                {d.pendiente ? (
                                  <div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                      <div>
                                        <span style={{ fontSize: 11, fontWeight: 600, color: d.errorEnvio ? CM.red : CM.amber }}>{d.errorEnvio ? '⚠' : '⏳'} {d.tipo === 'camion' ? '🚛' : d.tipo === 'bolsa' ? '🌾' : '📦'} {d.tipo}</span>
                                        {(d.patente || d.observaciones) && <span style={{ fontSize: 12, color: CM.muted, marginLeft: 8 }}>{d.patente || d.observaciones}</span>}
                                      </div>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <span style={{ fontFamily: CM.mono, fontWeight: 700, fontSize: 14, color: CM.amber }}>{(d.kg || 0).toLocaleString('es-AR')} kg</span>
                                        {d.errorEnvio && <button onClick={() => { reintentarItem(d.id); procesarCola(d.id) }} style={{ padding: '4px 8px', fontSize: 12, background: 'transparent', border: `1px solid ${CM.accent}`, color: CM.accent, borderRadius: 6, cursor: 'pointer' }}>↻</button>}
                                        <button onClick={() => { if (confirm('¿Quitar esta descarga? Todavía no se envió, así que no se va a guardar.')) descartarItem(d.id) }}
                                          style={{ padding: '4px 8px', fontSize: 12, background: '#3D1A1A', border: `1px solid ${CM.red}`, color: CM.red, borderRadius: 6, cursor: 'pointer' }}>🗑</button>
                                      </div>
                                    </div>
                                    <div style={{ fontSize: 11, color: d.errorEnvio ? CM.red : CM.amber, marginTop: 3 }}>{d.errorEnvio ? d.errorEnvio : 'Sin enviar — se manda sola con señal'}</div>
                                  </div>
                                ) : editandoDescIdM !== d.id ? (
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div>
                                      <span style={{ padding: '2px 7px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: d.tipo === 'camion' ? '#1A3D6B44' : d.tipo === 'bolsa' ? '#1E5C2E44' : '#7A450044', color: d.tipo === 'camion' ? CM.accent : d.tipo === 'bolsa' ? CM.green : CM.amber }}>
                                        {d.tipo === 'camion' ? '🚛' : d.tipo === 'bolsa' ? '🌾' : '📦'} {d.tipo}
                                      </span>
                                      {(d.patente || d.observaciones) && <span style={{ fontSize: 12, color: CM.muted, marginLeft: 8 }}>{d.patente || d.observaciones}</span>}
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                      <span style={{ fontFamily: CM.mono, fontWeight: 700, fontSize: 14 }}>{(d.kg || 0).toLocaleString('es-AR')} kg</span>
                                      <button onClick={() => { if (navigator.onLine === false) { alert('Sin señal: para corregir una descarga ya enviada hace falta conexión.'); return } setEditandoDescIdM(d.id); setEditDescKgM(String(d.kg || '')); setEditDescPatenteM(d.patente || d.observaciones || '') }}
                                        style={{ padding: '4px 8px', fontSize: 12, background: 'transparent', border: `1px solid ${CM.border}`, color: CM.muted, borderRadius: 6, cursor: 'pointer' }}>✏</button>
                                      <button onClick={async () => {
                                        if (navigator.onLine === false) { alert('Sin señal: para borrar una descarga ya enviada hace falta conexión.'); return }
                                        if (!confirm('¿Eliminar esta descarga?')) return
                                        await supabase.from('descargas_mercaderia').delete().eq('id', d.id)
                                        const cosechaAfectada = d.destino === 'acopio' ? reg.cosecha_id_acopio : reg.cosecha_id
                                        if (cosechaAfectada) {
                                          const { data: cos } = await supabase.from('cosechas').select('kg_totales').eq('id', cosechaAfectada).single()
                                          await supabase.from('cosechas').update({ kg_totales: Math.max(0, (parseFloat(cos?.kg_totales) || 0) - (d.kg || 0)) }).eq('id', cosechaAfectada)
                                        }
                                        await cargarDescargasReg(reg.id)
                                      }} style={{ padding: '4px 8px', fontSize: 12, background: '#3D1A1A', border: `1px solid ${CM.red}`, color: CM.red, borderRadius: 6, cursor: 'pointer' }}>🗑</button>
                                    </div>
                                  </div>
                                ) : (
                                  <div>
                                    <div style={{ fontSize: 12, color: CM.muted, marginBottom: 6 }}>{d.tipo === 'camion' ? '🚛 Camión' : d.tipo === 'bolsa' ? '🌾 Bolsa' : '📦 Otro'}</div>
                                    <label style={{ ...lblM, marginBottom: 4 }}>{d.tipo === 'camion' ? 'Patente' : 'Detalle / N° bolsa'}</label>
                                    <input type="text" value={editDescPatenteM}
                                      onChange={e => setEditDescPatenteM(d.tipo === 'camion' ? e.target.value.toUpperCase() : e.target.value)}
                                      placeholder={d.tipo === 'camion' ? 'ej. ABC 123' : 'ej. Bolsa 8'}
                                      style={{ ...inpM, marginBottom: 8 }} />
                                    <label style={{ ...lblM, marginBottom: 4 }}>Kg</label>
                                    <input type="number" value={editDescKgM} onChange={e => setEditDescKgM(e.target.value)}
                                      placeholder="ej. 28500" inputMode="decimal" style={{ ...inpM, marginBottom: 8 }} />
                                    <div style={{ display: 'flex', gap: 8 }}>
                                      <button onClick={async () => {
                                        const nuevoKg = parseFloat(editDescKgM) || d.kg
                                        await supabase.from('descargas_mercaderia').update({
                                          kg: nuevoKg,
                                          patente: d.tipo === 'camion' ? (editDescPatenteM || null) : d.patente,
                                          observaciones: d.tipo !== 'camion' ? (editDescPatenteM || null) : d.observaciones,
                                        }).eq('id', d.id)
                                        // Si cambió el kg, se ajusta la cosecha por la diferencia (no
                                        // por el total nuevo, para no pisar otras descargas del mismo campo).
                                        if (reg.cosecha_id && nuevoKg !== d.kg) {
                                          const { data: cos } = await supabase.from('cosechas').select('kg_totales').eq('id', reg.cosecha_id).single()
                                          await supabase.from('cosechas').update({ kg_totales: Math.max(0, (parseFloat(cos?.kg_totales) || 0) + (nuevoKg - d.kg)) }).eq('id', reg.cosecha_id)
                                        }
                                        setEditandoDescIdM(null)
                                        await cargarDescargasReg(reg.id)
                                      }} style={{ flex: 1, padding: '10px', fontSize: 13, fontWeight: 600, background: CM.green, border: 'none', color: '#fff', borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans }}>
                                        Guardar
                                      </button>
                                      <button onClick={() => setEditandoDescIdM(null)}
                                        style={{ padding: '10px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${CM.border}`, color: CM.muted, borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans }}>
                                        Cancelar
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))}
                            {kgTotal > 0 && (
                              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', fontWeight: 700, color: CM.accent, fontSize: 15 }}>
                                <span>TOTAL</span>
                                <span style={{ fontFamily: CM.mono }}>{kgTotal.toLocaleString('es-AR')} kg</span>
                              </div>
                            )}
                          </div>
                        )}
                        <label style={lblM}>Tipo</label>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6, marginBottom: 12 }}>
                          {[{ v: 'camion', l: '🚛 Camión' }, { v: 'bolsa', l: '🌾 Bolsa' }, { v: 'otro', l: '📦 Otro' }].map(t => (
                            <button key={t.v} onClick={() => setFormDescM({...formDescM, tipo: t.v})}
                              style={{ padding: '10px 6px', fontSize: 12, fontWeight: 600, border: `2px solid ${formDescM.tipo === t.v ? CM.accent : CM.border}`, background: formDescM.tipo === t.v ? CM.accent + '22' : 'transparent', color: formDescM.tipo === t.v ? CM.accent : CM.muted, borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans }}>
                              {t.l}
                            </button>
                          ))}
                        </div>
                        {formDescM.tipo === 'camion' ? (
                          <>
                            <label style={lblM}>Patente / Chofer</label>
                            <input type="text" value={formDescM.patente} onChange={e => setFormDescM({...formDescM, patente: e.target.value.toUpperCase()})}
                              style={inpM} placeholder="ej. ABC 123 o Wally" list="patentes-sugeridas" />
                            <datalist id="patentes-sugeridas">
                              {patentesConocidas.map(p => <option key={p} value={p} />)}
                            </datalist>
                            {reg.es_propio && (
                              <>
                                <label style={lblM}>¿A dónde va este camión? *</label>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 12 }}>
                                  {[{ v: 'acopio', l: '🏭 Acopio' }, { v: 'bolsa_propia', l: '🎒 Silo bolsa propio' }].map(d => (
                                    <button key={d.v} onClick={() => setFormDescM({...formDescM, destino: d.v})}
                                      style={{ padding: '10px 6px', fontSize: 12, fontWeight: 600, border: `2px solid ${formDescM.destino === d.v ? CM.accent : CM.border}`, background: formDescM.destino === d.v ? CM.accent + '22' : 'transparent', color: formDescM.destino === d.v ? CM.accent : CM.muted, borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans }}>
                                      {d.l}
                                    </button>
                                  ))}
                                </div>
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            <label style={lblM}>Detalle</label>
                            <input type="text" value={formDescM.observaciones} onChange={e => setFormDescM({...formDescM, observaciones: e.target.value})}
                              style={inpM} placeholder="ej. Bolsa 8" />
                          </>
                        )}
                        <label style={lblM}>Kg *</label>
                        <input type="number" value={formDescM.kg} onChange={e => setFormDescM({...formDescM, kg: e.target.value})}
                          style={inpM} placeholder="ej. 28500" inputMode="decimal" />
                        <label style={lblM}>Fecha</label>
                        <input type="date" value={formDescM.fecha} onChange={e => setFormDescM({...formDescM, fecha: e.target.value})} style={inpM} />
                        <button onClick={() => guardarDescargaM(reg.id)} disabled={guardandoDescM}
                          style={{ width: '100%', padding: '13px', fontSize: 14, fontWeight: 600, background: CM.green, border: 'none', color: '#fff', borderRadius: 10, cursor: 'pointer', fontFamily: CM.sans, marginBottom: 32 }}>
                          {guardandoDescM ? 'Guardando...' : '+ Registrar descarga'}
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </MobileScroll>
      </div>
    )
  }
  // ── FIN MODO CELULAR — de acá para abajo sigue el modo PC, sin cambios ──

  return (
    <div style={{ fontFamily: "'IBM Plex Sans', sans-serif", color: S.text }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div style={{ fontSize: 20, fontWeight: 600 }}>Servicios</div>
        <div style={{ display: 'flex', gap: 8 }}>
          {!esBrian && (
            <div style={{ position: 'relative' }}>
              <button onClick={() => setShowNuevaCampana(!showNuevaCampana)}
                style={{ padding: '8px 14px', fontSize: 13, fontWeight: 500, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                📅 Campañas
              </button>
              {showNuevaCampana && (
                <div style={{ position: 'absolute', right: 0, top: '110%', background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem', minWidth: 220, zIndex: 100, boxShadow: '0 4px 12px rgba(0,0,0,.1)' }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: S.muted, marginBottom: 8 }}>Campañas activas</div>
                  {campanas.map(c => (
                    <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', fontSize: 13 }}>
                      <span>{c.nombre}</span>
                      <button onClick={async () => {
                        if (!confirm(`¿Desactivar campaña ${c.nombre}?`)) return
                        const { error } = await supabase.from('campanas').update({ activa: false }).eq('id', c.id)
                        if (error) { alert('Error: ' + error.message); return }
                        await cargar()
                      }} style={{ fontSize: 10, padding: '2px 6px', background: S.redLight, border: 'none', color: S.red, borderRadius: 3, cursor: 'pointer' }}>✕</button>
                    </div>
                  ))}
                  <div style={{ borderTop: `1px solid ${S.border}`, marginTop: 8, paddingTop: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, marginBottom: 4 }}>+ Nueva campaña</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input type="text" value={nuevaCampana} onChange={e => setNuevaCampana(e.target.value)}
                        placeholder="ej. 2027/28"
                        style={{ ...inp, padding: '5px 8px', fontSize: 12, flex: 1 }} />
                      <button onClick={async () => {
                        if (!nuevaCampana.trim()) return
                        const { error } = await supabase.from('campanas').insert({ nombre: nuevaCampana.trim(), activa: true })
                        if (error) { alert('Error al crear la campaña: ' + error.message); return }
                        setNuevaCampana('')
                        await cargar()
                      }} style={{ padding: '5px 10px', fontSize: 12, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 5, cursor: 'pointer' }}>
                        Agregar
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
          {!esBrian && tab === 'servicios' && (
            <button onClick={() => setShowForm(!showForm)}
              style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
              + Nuevo servicio
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, marginBottom: '1.5rem', borderBottom: `1px solid ${S.border}` }}>
        {TABS.map(t => (
          <button key={t.key} onClick={() => { setTab(t.key); setShowForm(false); setSeleccionadas([]) }}
            style={{ padding: '8px 16px', fontSize: 13, fontWeight: tab === t.key ? 600 : 400, border: 'none', background: 'transparent', borderBottom: tab === t.key ? `2px solid ${S.accent}` : '2px solid transparent', color: tab === t.key ? S.accent : S.muted, cursor: 'pointer', marginBottom: -1 }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── TAB SERVICIOS ── */}
      {tab === 'servicios' && (
        <div>
          {/* Form nuevo */}
          {showForm && (
            <div style={{ background: S.surface, border: `1px solid ${S.accent}`, borderRadius: 10, padding: '1.5rem', marginBottom: '1.5rem' }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: '1rem' }}>Nuevo servicio</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1rem', marginBottom: '1rem' }}>
                <div>
                  <Lbl>Campaña *</Lbl>
                  <select value={form.campania} onChange={e => setForm({ ...form, campania: e.target.value })} style={inp}>
                    {campanas.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                  </select>
                </div>
                <div>
                  <Lbl>Tipo *</Lbl>
                  <select value={form.tipo_servicio} onChange={e => setForm({ ...form, tipo_servicio: e.target.value, esParaAgricultura: e.target.value === 'propio' })} style={inp}>
                    <option value="tercero">Tercero</option>
                    <option value="propio">Propio</option>
                  </select>
                </div>
                <div>
                  <Lbl>Servicio *</Lbl>
                  <select value={form.labor} onChange={e => setForm({ ...form, labor: e.target.value })} style={inp}>
                    {LABORES.map(l => <option key={l}>{l}</option>)}
                  </select>
                </div>
                <div>
                  <Lbl>Cultivo</Lbl>
                  <select value={form.cultivo} onChange={e => setForm({ ...form, cultivo: e.target.value })} style={inp}>
                    {CULTIVOS.map(c => <option key={c}>{c}</option>)}
                  </select>
                </div>
                {form.tipo_servicio === 'tercero' && (
                  <div style={{ gridColumn: '1 / 3' }}>
                    <Lbl>Cliente *</Lbl>
                    <SelectBuscable value={form.cliente} onChange={e => setForm({ ...form, cliente: e.target.value })} style={inp}>
                      <option value="">— Seleccioná —</option>
                      {contactos.filter(esClienteServicios).map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                    </SelectBuscable>
                    <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>¿No aparece? Cargalo primero en Contactos.</div>
                  </div>
                )}
                <div>
                  <Lbl>Fecha</Lbl>
                  <input type="date" value={form.fecha} onChange={e => setForm({ ...form, fecha: e.target.value })} style={inp} />
                </div>
                {form.esParaAgricultura ? (
                  <>
                    <div>
                      <Lbl>Campo *</Lbl>
                      <select value={form.campo_id} onChange={e => setForm({ ...form, campo_id: e.target.value, lote_id: '' })} style={inp}>
                        <option value="">— Seleccioná —</option>
                        {opcionesUnidades(campos).map(u => <option key={u.key} value={u.esUnidad && u.ids.length > 1 ? 'u:' + u.nombre : u.ids[0]}>{u.nombre}{u.detalle ? ` (${u.detalle})` : ''}</option>)}
                      </select>
                    </div>
                    <div>
                      <Lbl>Lote</Lbl>
                      <select value={form.lote_id} onChange={e => setForm({ ...form, lote_id: e.target.value })} style={inp}>
                        <option value="">{esUnidad(form.campo_id) ? '— Toda la unidad —' : '— Todo el campo —'}</option>
                        {esUnidad(form.campo_id)
                          ? destinosUnidad(campos, String(form.campo_id).slice(2)).map(d => <option key={d.value} value={d.value}>{d.etiqueta}</option>)
                          : (campos.find(c => c.id === parseInt(form.campo_id))?.lotes_agricolas || []).map(l => <option key={l.id} value={l.id}>Lote {l.numero}</option>)}
                      </select>
                    </div>
                    <div>
                      <Lbl>Campaña</Lbl>
                      <select value={form.campana_id} onChange={e => setForm({ ...form, campana_id: e.target.value })} style={inp}>
                        <option value="">— Seleccioná —</option>
                        {campanas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <Lbl>Campo</Lbl>
                      <input type="text" value={form.campo} onChange={e => setForm({ ...form, campo: e.target.value })} placeholder="ej. La Esperanza" style={inp} />
                    </div>
                    <div>
                      <Lbl>N° Lote</Lbl>
                      <input type="text" value={form.nro_lote} onChange={e => setForm({ ...form, nro_lote: e.target.value })} placeholder="ej. Lote 5" style={inp} />
                    </div>
                  </>
                )}
                <div>
                  <Lbl>Hectáreas *</Lbl>
                  <input type="number" value={form.hectareas} onChange={e => setForm({ ...form, hectareas: e.target.value })} placeholder="ej. 120" style={inpMono} />
                </div>
                <div>
                  <Lbl>Empleado 1</Lbl>
                  <select value={form.empleado1} onChange={e => setForm({ ...form, empleado1: e.target.value })} style={inp}>
                    <option value="">— Sin asignar —</option>
                    {empleados.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}
                  </select>
                </div>
                <div>
                  <Lbl>Empleado 2</Lbl>
                  <select value={form.empleado2} onChange={e => setForm({ ...form, empleado2: e.target.value })} style={inp}>
                    <option value="">— Sin asignar —</option>
                    {empleados.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}
                  </select>
                </div>
              </div>

              {form.esParaAgricultura && (
                <div style={{ marginBottom: '1rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1rem', marginBottom: '.75rem' }}>
                    <div><Lbl>Costo total $ (valor del trabajo, para la rentabilidad del lote)</Lbl><input type="number" value={form.costo_total} onChange={e => setForm({ ...form, costo_total: e.target.value })} placeholder="ej. combustible + hs de trabajo" style={inpMono} /></div>
                  </div>
                  <Lbl>{form.labor === 'Siembra' || form.labor === 'Cosecha' ? etiquetaProductosLabor(form.labor) : 'Productos usados en este lote'}</Lbl>
                  {form.productos.map((p, i) => {
                    const it = stockAgro.find(s => String(s.id) === String(p.id))
                    const disp = parseFloat(it?.cantidad) || 0
                    const excede = it && (parseFloat(p.total) || 0) > disp
                    return (
                    <div key={i} style={{ marginBottom: 6 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, alignItems: 'center' }}>
                      <select value={p.id} onChange={e => { const np = [...form.productos]; np[i] = { ...np[i], id: e.target.value }; setForm({ ...form, productos: np }) }} style={inp}>
                        <option value="">— Seleccioná el insumo —</option>
                        {insumosParaLabor(stockAgro, form.labor).map(s => <option key={s.id} value={s.id}>{opcionInsumo(s)}</option>)}
                      </select>
                      <input type="number" step="0.1" value={p.total} onChange={e => { const np = [...form.productos]; np[i] = { ...np[i], total: e.target.value }; setForm({ ...form, productos: np }) }} placeholder="Cantidad total (ej. 1,5)" style={inpMono} />
                      <button onClick={() => setForm({ ...form, productos: form.productos.filter((_, ix) => ix !== i) })} style={{ padding: '6px 10px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>✕</button>
                    </div>
                    {it && (
                      <div style={{ fontSize: 11, marginTop: 3, color: excede ? S.red : S.muted, fontWeight: excede ? 700 : 400 }}>
                        Disponible: {fmtStockAgro(it)}{excede ? ' — estás cargando más de lo que hay en stock' : ''}
                      </div>
                    )}
                    </div>
                    )
                  })}
                  <AvisoCuraAuto productos={form.productos} stockAgro={stockAgro} labor={form.labor} color="#1D7A4F" fondo="#E6F4EC" fs={12} />
                  <button onClick={() => setForm({ ...form, productos: [...form.productos, { id: '', total: '' }] })}
                    style={{ padding: '5px 12px', fontSize: 12, background: 'transparent', border: `1px dashed ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                    + Agregar producto
                  </button>
                  <div style={{ fontSize: 11, color: S.hint, marginTop: 8 }}>
                    Se descuentan del stock de Agricultura al guardar. Para siembra, cargá acá la semilla y el fertilizante; para cosecha, el silobolsa.
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={guardar} disabled={guardando}
                  style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                  {guardando ? 'Guardando...' : '💾 Guardar'}
                </button>
                <button onClick={() => setShowForm(false)}
                  style={{ padding: '8px 18px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {/* Filtros */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1rem', marginBottom: '1rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
              <div>
                <Lbl>Campaña</Lbl>
                <select value={filtros.campania} onChange={e => setFiltros({ ...filtros, campania: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>
                  <option value="">Todas</option>
                  {campanas.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                </select>
              </div>
              <div>
                <Lbl>Cliente</Lbl>
                <select value={filtros.cliente} onChange={e => setFiltros({ ...filtros, cliente: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>
                  <option value="">Todos</option>
                  {[...new Set(servicios.map(s => s.cliente).filter(Boolean))].sort().map(c => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <Lbl>Servicio</Lbl>
                <select value={filtros.labor} onChange={e => setFiltros({ ...filtros, labor: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>
                  <option value="">Todo</option>
                  {LABORES.map(l => <option key={l}>{l}</option>)}
                </select>
              </div>
              <div>
                <Lbl>Cultivo</Lbl>
                <select value={filtros.cultivo} onChange={e => setFiltros({ ...filtros, cultivo: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>
                  <option value="">Todo</option>
                  {CULTIVOS.map(c => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <Lbl>Tipo</Lbl>
                <select value={filtros.tipo} onChange={e => setFiltros({ ...filtros, tipo: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>
                  <option value="">Todo</option>
                  <option value="tercero">Tercero</option>
                  <option value="propio">Propio</option>
                </select>
              </div>
            </div>
          </div>

          {/* Tabla */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, overflow: 'auto', marginBottom: '1rem' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 1100 }}>
              <thead>
                <tr>
                  <th style={{ ...th, width: 32 }}></th>
                  <th style={th}>Campaña</th>
                  <th style={th}>Fecha</th>
                  <th style={th}>Campo / Lote</th>
                  <th style={th}>Servicio</th>
                  <th style={th}>Cultivo</th>
                  <th style={th}>Tipo</th>
                  <th style={th}>Ha</th>
                  <th style={th}>$/Ha</th>
                  <th style={th}>$Total</th>
                  <th style={th}>Estado</th>
                  <th style={th}></th>
                </tr>
              </thead>
              <tbody>
                {serviciosFiltrados.length === 0 && (
                  <tr><td colSpan={14} style={{ ...td_, textAlign: 'center', color: S.hint, padding: '2rem' }}>No hay servicios registrados.</td></tr>
                )}
                {serviciosFiltrados.map(s => {
                  const moList = manoObra[s.id] || []
                  const mo1 = moList.find(m => m.trabajador === s.empleado1) || moList[0]
                  const mo2 = moList.find(m => m.trabajador === s.empleado2) || moList[1]
                  const isCobrado = s.estado_pago === 'cobrado'
                  const interno = esServicioInterno(s)
                  const isSelected = seleccionadas.includes(s.id)
                  const isEditing = editandoId === s.id

                  if (isEditing) return (
                    <tr key={s.id} style={{ background: S.accentLight }}>
                      <td style={td_} colSpan={17}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8, marginBottom: 8 }}>
                          <div><Lbl>Campaña</Lbl><select value={formEdit.campania} onChange={e => setFormEdit({ ...formEdit, campania: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>{campanas.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}</select></div>
                          <div><Lbl>Tipo</Lbl><select value={formEdit.tipo_servicio} onChange={e => setFormEdit({ ...formEdit, tipo_servicio: e.target.value })} style={{ ...inp, padding: '6px 8px' }}><option value="tercero">Tercero</option><option value="propio">Propio</option></select></div>
                          <div><Lbl>Servicio</Lbl><select value={formEdit.labor} onChange={e => setFormEdit({ ...formEdit, labor: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>{LABORES.map(l => <option key={l}>{l}</option>)}</select></div>
                          <div><Lbl>Cultivo</Lbl><select value={formEdit.cultivo} onChange={e => setFormEdit({ ...formEdit, cultivo: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>{CULTIVOS.map(c => <option key={c}>{c}</option>)}</select></div>
                          <div><Lbl>Fecha</Lbl><input type="date" value={formEdit.fecha} onChange={e => setFormEdit({ ...formEdit, fecha: e.target.value })} style={{ ...inp, padding: '6px 8px' }} /></div>
                          <div><Lbl>Cliente</Lbl><SelectBuscable value={formEdit.cliente} onChange={e => setFormEdit({ ...formEdit, cliente: e.target.value })} style={{ ...inp, padding: '6px 8px' }}><option value="">— Seleccioná —</option>{contactos.filter(esClienteServicios).map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}</SelectBuscable></div>
                          <div><Lbl>Campo</Lbl><input type="text" value={formEdit.campo || ''} onChange={e => setFormEdit({ ...formEdit, campo: e.target.value })} style={{ ...inp, padding: '6px 8px' }} /></div>
                          <div><Lbl>N° Lote</Lbl><input type="text" value={formEdit.nro_lote || ''} onChange={e => setFormEdit({ ...formEdit, nro_lote: e.target.value })} style={{ ...inp, padding: '6px 8px' }} /></div>
                          <div><Lbl>Hectáreas</Lbl><input type="number" value={formEdit.hectareas} onChange={e => setFormEdit({ ...formEdit, hectareas: e.target.value })} style={{ ...inpMono, padding: '6px 8px' }} /></div>
                          <div><Lbl>$/ha</Lbl><input type="number" value={formEdit.precio_ha ?? ''} onChange={e => {
                            const precioHa = e.target.value
                            const totalCalc = precioHa && formEdit.hectareas ? Math.round(parseFloat(precioHa) * parseFloat(formEdit.hectareas)) : formEdit.total
                            setFormEdit({ ...formEdit, precio_ha: precioHa, total: totalCalc })
                          }} placeholder="ej. 135000" style={{ ...inpMono, padding: '6px 8px' }} /></div>
                          <div><Lbl>Total $</Lbl><input type="number" value={formEdit.total ?? ''} onChange={e => setFormEdit({ ...formEdit, total: e.target.value })} placeholder="ej. 5535000" style={{ ...inpMono, padding: '6px 8px' }} /></div>
                          <div><Lbl>Empleado 1</Lbl><select value={formEdit.empleado1 || ''} onChange={e => setFormEdit({ ...formEdit, empleado1: e.target.value })} style={{ ...inp, padding: '6px 8px' }}><option value="">— Sin asignar —</option>{empleados.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}</select></div>
                          <div><Lbl>Empleado 2</Lbl><select value={formEdit.empleado2 || ''} onChange={e => setFormEdit({ ...formEdit, empleado2: e.target.value })} style={{ ...inp, padding: '6px 8px' }}><option value="">— Sin asignar —</option>{empleados.map(e => <option key={e.id} value={e.nombre}>{e.nombre}</option>)}</select></div>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button onClick={guardarEdit} style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 5, cursor: 'pointer' }}>Guardar</button>
                          <button onClick={() => setEditandoId(null)} style={{ padding: '6px 14px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer' }}>Cancelar</button>
                        </div>
                      </td>
                    </tr>
                  )

                  return (
                    <tr key={s.id} style={{ background: isSelected ? S.accentLight : isCobrado ? S.greenLight : S.surface }}>
                      <td style={{ ...td_, textAlign: 'center' }}>
                        {!isCobrado && !interno && (
                          <input type="checkbox" checked={isSelected} onChange={() => setSeleccionadas(prev => isSelected ? prev.filter(x => x !== s.id) : [...prev, s.id])} />
                        )}
                      </td>
                      <td style={{ ...td_, fontFamily: 'monospace', fontSize: 12 }}>{s.campania || '—'}</td>
                      <td style={{ ...td_, fontFamily: 'monospace', fontSize: 12, whiteSpace: 'nowrap' }}>{s.fecha ? new Date(s.fecha+'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'}</td>
                      <td style={{ ...td_ }}><div style={{ fontWeight: 600 }}>{s.campo || '—'}{s.nro_lote ? <span style={{ fontWeight: 400, color: S.muted }}> · {s.nro_lote}</span> : ''}</div><div style={{ fontSize: 11, color: S.muted }}>{s.cliente || '—'}</div></td>
                      <td style={td_}>
                        <span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: S.accentLight, color: S.accent }}>{s.labor}</span>
                      </td>
                      <td style={{ ...td_, color: S.muted }}>{s.cultivo || '—'}</td>
                      <td style={td_}>
                        <span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: s.tipo_servicio === 'propio' ? S.purpleLight : S.bg, color: s.tipo_servicio === 'propio' ? S.purple : S.muted }}>{s.tipo_servicio === 'propio' ? 'Propio' : 'Tercero'}</span>
                      </td>
                      <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right' }}>{s.hectareas}</td>
                      <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', color: s.precio_ha ? S.text : S.amber }}>{s.precio_ha ? `$${s.precio_ha.toLocaleString('es-AR')}` : '—'}</td>
                      <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700, color: isCobrado ? S.green : S.text }}>{s.total ? `$${s.total.toLocaleString('es-AR')}` : '—'}</td>
                      <td style={td_}>
                        {interno ? (
                          <span title="Trabajo propio: no se cobra, el valor va al costo del lote" style={{ padding: '3px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: s.total ? S.purpleLight : S.bg, color: s.total ? S.purple : S.hint }}>
                            {s.total ? '🏠 Interno' : 'Sin precio'}
                          </span>
                        ) : (
                        <span style={{ padding: '3px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: isCobrado ? S.greenLight : s.precio_ha ? S.amberLight : S.bg, color: isCobrado ? S.green : s.precio_ha ? S.amber : S.hint }}>
                          {isCobrado ? '✓ Cobrado' : s.precio_ha ? '⏳ Pendiente' : 'Sin precio'}
                        </span>
                        )}
                      </td>
                      <td style={{ ...td_, whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {s.orden_trabajo_id && !s.total && (
                            <button onClick={async () => {
                              const val = prompt(`Precio del trabajo (${s.labor} — ${s.campo || 'Agricultura'}, ${s.hectareas} ha):`)
                              if (!val) return
                              const monto = parseFloat(val)
                              if (!monto || monto <= 0) { alert('Ingresá un número válido'); return }
                              const precioHa = s.hectareas ? Math.round(monto / s.hectareas) : null
                              // Cargar el precio NO significa que ya se pagó — queda
                              // pendiente igual, para poder mandar la factura y recién
                              // registrar el pago cuando se cancele de verdad.
                              // (Si es un trabajo propio, no hay nada que cobrar: queda saldado.)
                              const { error: e1 } = await supabase.from('servicios_terceros').update({ total: monto, precio_ha: precioHa, ...(esServicioInterno(s) ? { estado_pago: 'pagado' } : {}) }).eq('id', s.id)
                              if (e1) { alert('Error al actualizar el servicio: ' + e1.message); return }
                              const { error: e2 } = await supabase.from('ordenes_trabajo').update({ costo_total: monto, costo_ha: precioHa, ...(monto > 0 ? { estado_pago: 'pagado' } : {}) }).eq('id', s.orden_trabajo_id)
                              if (e2) alert('El servicio se actualizó, pero no se pudo actualizar la orden en Agricultura: ' + e2.message)
                              await cargar()
                            }} style={{ padding: '3px 8px', fontSize: 11, background: S.amberLight, border: `1px solid ${S.amber}`, color: S.amber, borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}>
                              💲 Completar precio
                            </button>
                          )}
                          <button onClick={() => { setEditandoId(s.id); setFormEdit({ ...s, hectareas: String(s.hectareas) }) }}
                            style={{ padding: '3px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 4, cursor: 'pointer' }}>
                            ✏
                          </button>
                          <button onClick={async () => {
                            if (!confirm(`¿Eliminar servicio de ${s.cliente} - ${s.labor}? Se eliminará también de la caja y los cheques cobrados.`)) return
                            // Antes esto borraba directo, dejando la caja y los
                            // cheques recibidos sueltos si el servicio ya estaba cobrado.
                            if (s.caja_oficial_id) {
                              await supabase.from('cheques').delete().eq('caja_oficial_id', s.caja_oficial_id).eq('tipo', 'recibido')
                              await supabase.from('caja_oficial').delete().eq('id', s.caja_oficial_id)
                            }
                            if (s.caja_paralela_id) {
                              await supabase.from('cheques').delete().eq('caja_paralela_id', s.caja_paralela_id).eq('tipo', 'recibido')
                              await supabase.from('caja_paralela').delete().eq('id', s.caja_paralela_id)
                            }
                            await supabase.from('servicios_terceros').delete().eq('id', s.id)
                            await cargar()
                          }} style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: `1px solid #F09595`, color: S.red, borderRadius: 4, cursor: 'pointer' }}>
                            🗑
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              {serviciosFiltrados.length > 0 && (
                <tfoot>
                  <tr style={{ background: S.accentLight }}>
                    <td colSpan={7} style={{ ...td_, fontWeight: 700 }}>TOTAL ({serviciosFiltrados.length} servicios)</td>
                    <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700 }}>
                      {serviciosFiltrados.reduce((a, s) => a + (s.hectareas || 0), 0).toLocaleString('es-AR')} ha
                    </td>
                    <td></td>
                    <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700, color: S.green }}>
                      ${serviciosFiltrados.reduce((a, s) => a + (s.total || 0), 0).toLocaleString('es-AR')}
                    </td>
                    <td colSpan={2}></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Historial de cobros */}
          {serviciosFiltrados.filter(s => s.estado_pago === 'cobrado').length > 0 && (
            <div style={{ marginTop: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '.75rem' }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Cobros registrados</div>
                <button onClick={() => {
                  const cobrados = serviciosFiltrados.filter(s => s.estado_pago === 'cobrado')
                  const win = window.open('', '_blank')
                  const rows = cobrados.map(s => {
                    const neto = s.precio_ha && s.hectareas ? Math.round(s.precio_ha * s.hectareas) : (s.total || 0)
                    const iva = s.iva_pct || 0
                    const total = s.total || 0
                    const negro = s.monto_negro || 0
                    return `<tr><td>${s.fecha_cobro ? new Date(s.fecha_cobro+'T12:00:00').toLocaleDateString('es-AR') : '—'}</td><td>${s.cliente || '—'}</td><td>${s.campo || '—'}${s.nro_lote ? ' · '+s.nro_lote : ''}</td><td>${s.labor}</td><td>${s.cultivo || '—'}</td><td>${s.hectareas}</td><td>${s.precio_ha ? '$'+s.precio_ha.toLocaleString('es-AR') : '—'}</td><td>$${neto.toLocaleString('es-AR')}</td><td>${iva ? iva+'%' : '—'}</td><td>$${total.toLocaleString('es-AR')}</td><td>${negro ? '$'+negro.toLocaleString('es-AR') : '—'}</td></tr>`
                  }).join('')
                  const totalHa = cobrados.reduce((a,s) => a+(s.hectareas||0), 0)
                  const totalNeto = cobrados.reduce((a,s) => { const n = s.precio_ha&&s.hectareas ? Math.round(s.precio_ha*s.hectareas) : (s.total||0); return a+n }, 0)
                  const totalTotal = cobrados.reduce((a,s) => a+(s.total||0), 0)
                  const totalNegro = cobrados.reduce((a,s) => a+(s.monto_negro||0), 0)
                  win.document.write(`<!DOCTYPE html><html><head><title>Resumen Cobros</title><style>body{font-family:'IBM Plex Sans',sans-serif;padding:2rem;font-size:12px}h2{margin-bottom:.5rem}p{color:#666;margin-bottom:1rem}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:6px 8px;text-align:left}th{background:#f5f5f5;font-weight:600;font-size:11px;text-transform:uppercase}tfoot td{font-weight:700;background:#e8f4eb}.negro{color:#7A4500;font-weight:600}@media print{button{display:none}}</style></head><body>
                    <h2>Resumen de Cobros — Ramonda Hnos S.A.</h2>
                    <p>Generado el ${new Date().toLocaleDateString('es-AR')}</p>
                    <table><thead><tr><th>Fecha</th><th>Cliente</th><th>Campo/Lote</th><th>Servicio</th><th>Cultivo</th><th>Ha</th><th>$/Ha</th><th>Neto</th><th>IVA</th><th>Total</th><th>Sin factura</th></tr></thead>
                    <tbody>${rows}</tbody>
                    <tfoot><tr><td colspan="5">TOTAL</td><td>${totalHa} ha</td><td></td><td>$${totalNeto.toLocaleString('es-AR')}</td><td></td><td>$${totalTotal.toLocaleString('es-AR')}</td><td class="negro">${totalNegro ? '$'+totalNegro.toLocaleString('es-AR') : '—'}</td></tr></tfoot>
                    </table><br><button onclick="window.print()">🖨 Imprimir</button></body></html>`)
                  win.document.close()
                }} style={{ padding: '5px 12px', fontSize: 12, background: S.bg, border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                  🖨 Imprimir resumen
                </button>
              </div>
              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, overflow: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr>
                      {['Fecha cobro', 'Cliente', 'Campo/Lote', 'Servicio', 'Cultivo', 'Ha', '$/Ha', 'Neto', 'IVA %', 'Total', ''].map(h => (
                        <th key={h} style={th}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {serviciosFiltrados.filter(s => s.estado_pago === 'cobrado').map(s => {
                      const neto = s.precio_ha && s.hectareas ? Math.round(s.precio_ha * s.hectareas) : null
                      const ivaPct = s.iva_pct || 0
                      const totalConIva = s.total || (neto ? Math.round(neto * (1 + ivaPct / 100)) : null)
                      return (
                        <tr key={s.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                          <td style={{ ...td_, fontFamily: 'monospace', fontSize: 12, whiteSpace: 'nowrap' }}>
                            {s.fecha_cobro ? new Date(s.fecha_cobro+'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'}
                          </td>
                          <td style={{ ...td_, fontWeight: 600 }}>{s.cliente || '—'}</td>
                          <td style={td_}>{s.campo || '—'}{s.nro_lote ? ` · ${s.nro_lote}` : ''}</td>
                          <td style={td_}><span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: S.accentLight, color: S.accent }}>{s.labor}</span></td>
                          <td style={{ ...td_, color: S.muted }}>{s.cultivo || '—'}</td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right' }}>{s.hectareas}</td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right' }}>{s.precio_ha ? `$${s.precio_ha.toLocaleString('es-AR')}` : '—'}</td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right' }}>{neto ? `$${neto.toLocaleString('es-AR')}` : '—'}</td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', color: S.muted }}>{ivaPct ? `${ivaPct}%` : '—'}</td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700, color: S.green }}>{totalConIva ? `$${totalConIva.toLocaleString('es-AR')}` : '—'}</td>
                          <td style={td_}>
                            <button onClick={() => {
                              const contactoCliente = contactos.find(c => c.nombre === s.cliente)
                              generarReciboDeCobro(supabase, {
                                cliente: s.cliente || '',
                                domicilio: contactoCliente?.banco || '',
                                localidad: contactoCliente?.localidad || '',
                                cuit: contactoCliente?.cuit || '',
                                iva: contactoCliente?.iva || '',
                                cbu: contactoCliente?.cbu || '',
                                fecha: s.fecha_cobro || s.fecha,
                                concepto: `${s.labor}${s.cultivo ? ' ' + s.cultivo : ''} · ${s.hectareas} ha${s.campo ? ' · ' + s.campo : ''}`,
                                pagos: s.pagos_detalle?.length > 0 ? s.pagos_detalle : [{ tipo: s.forma_pago || 'transferencia', monto: totalConIva || 0 }],
                              })
                            }} style={{ padding: '3px 8px', fontSize: 11, background: S.greenLight, border: `1px solid ${S.green}`, color: S.green, borderRadius: 5, cursor: 'pointer', fontWeight: 600, whiteSpace: 'nowrap' }}>
                              🖨️ Recibo
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{ background: S.greenLight }}>
                      <td colSpan={5} style={{ ...td_, fontWeight: 700, color: S.green }}>TOTAL COBRADO</td>
                      <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700 }}>
                        {serviciosFiltrados.filter(s => s.estado_pago === 'cobrado').reduce((a, s) => a + (s.hectareas || 0), 0).toLocaleString('es-AR')} ha
                      </td>
                      <td></td>
                      <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700 }}>
                        ${serviciosFiltrados.filter(s => s.estado_pago === 'cobrado').reduce((a, s) => {
                          const neto = s.precio_ha && s.hectareas ? Math.round(s.precio_ha * s.hectareas) : (s.total || 0)
                          return a + neto
                        }, 0).toLocaleString('es-AR')}
                      </td>
                      <td></td>
                      <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700, color: S.green }}>
                        ${serviciosFiltrados.filter(s => s.estado_pago === 'cobrado').reduce((a, s) => a + (s.total || 0), 0).toLocaleString('es-AR')}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Banner pago */}
          {seleccionadas.length > 0 && (
            <div style={{ background: S.surface, border: `2px solid ${S.accent}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: showPago ? '1rem' : 0 }}>
                <div style={{ fontWeight: 600, color: S.accent }}>
                  {seleccionadas.length} servicio{seleccionadas.length > 1 ? 's' : ''} seleccionado{seleccionadas.length > 1 ? 's' : ''}
                  <span style={{ fontFamily: 'monospace', marginLeft: 12 }}>${totalSeleccionadas.toLocaleString('es-AR')} neto</span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={imprimirRecibo}
                    style={{ padding: '6px 14px', fontSize: 12, background: S.bg, border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                    🖨 Resumen para enviar
                  </button>
                  <button onClick={descargarResumenPDF}
                    style={{ padding: '6px 14px', fontSize: 12, background: S.bg, border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                    ⬇️ Descargar PDF
                  </button>
                  <button onClick={() => setShowPago(!showPago)}
                    style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                    💳 Registrar cobro
                  </button>
                  <button onClick={() => setSeleccionadas([])}
                    style={{ padding: '6px 10px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                    ✕
                  </button>
                </div>
              </div>
              {showPago && (
                <div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: '1rem' }}>
                    <div>
                      <Lbl>$/Ha (neto sin IVA)</Lbl>
                      <input type="number" value={formPago.precio_ha} onChange={e => setFormPago({ ...formPago, precio_ha: e.target.value })}
                        placeholder="Si todos tienen el mismo precio" style={inpMono} />
                    </div>
                    <div>
                      <Lbl>IVA %</Lbl>
                      <select value={formPago.iva_pct} onChange={e => setFormPago({ ...formPago, iva_pct: e.target.value })} style={inp}>
                        <option value="0">0% (sin factura)</option>
                        <option value="10.5">10.5%</option>
                        <option value="21">21%</option>
                      </select>
                    </div>
                    <div>
                      <Lbl>Total neto</Lbl>
                      <div style={{ padding: '9px 12px', background: S.bg, border: `1px solid ${S.border}`, borderRadius: 6, fontFamily: 'monospace', fontWeight: 600 }}>
                        ${totalSeleccionadas.toLocaleString('es-AR')}
                      </div>
                    </div>
                    <div>
                      <Lbl>Total con IVA</Lbl>
                      <div style={{ padding: '9px 12px', background: S.greenLight, border: `1px solid ${S.green}`, borderRadius: 6, fontFamily: 'monospace', fontWeight: 700, color: S.green }}>
                        ${totalConIva.toLocaleString('es-AR')}
                      </div>
                    </div>
                    <div>
                      <Lbl>Sin factura $</Lbl>
                      <input type="number" value={formPago.sin_factura} onChange={e => setFormPago({ ...formPago, sin_factura: e.target.value })}
                        placeholder="Monto cobrado sin factura"
                        style={{ ...inpMono, background: '#FDF8E8', border: `1px solid ${S.amber}`, color: S.amber, fontWeight: 600 }} />
                    </div>
                    <div>
                      <Lbl>Fecha cobro</Lbl>
                      <input type="date" value={formPago.fecha} onChange={e => setFormPago({ ...formPago, fecha: e.target.value })} style={inp} />
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <Lbl>Formas de pago</Lbl>
                    <button onClick={() => setFormPago({ ...formPago, pagos: [...formPago.pagos, { ...PAGO_INIT }] })}
                      style={{ padding: '4px 10px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>
                      + Agregar
                    </button>
                  </div>
                  {formPago.pagos.map((p, pi) => (
                    <div key={pi} style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.75rem', marginBottom: 6 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: 8, alignItems: 'flex-end' }}>
                        <div>
                          <Lbl>Forma de pago</Lbl>
                          <select value={p.tipo} onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, tipo: e.target.value } : x); setFormPago({ ...formPago, pagos }) }} style={inp}>
                            {['transferencia', 'efectivo', 'cheque', 'e-cheq', 'canje'].map(t => (
                              <option key={t} value={t}>{t === 'cheque' ? '📄 Cheque' : t === 'e-cheq' ? '💻 E-cheq' : t === 'canje' ? '🔄 Canje / Trueque' : t.charAt(0).toUpperCase() + t.slice(1)}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <Lbl>Monto $</Lbl>
                          <input type="number" value={p.monto} onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, monto: e.target.value } : x); setFormPago({ ...formPago, pagos }) }} style={inpMono} />
                        </div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer', marginBottom: 2 }}>
                          <input type="checkbox" checked={p.es_paralelo} onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, es_paralelo: e.target.checked } : x); setFormPago({ ...formPago, pagos }) }} />
                          Caja 2
                        </label>
                      </div>
                      {p.tipo === 'canje' && (
                        <div style={{ marginTop: 8 }}>
                          <Lbl>A cambio de</Lbl>
                          <input type="text" value={p.canje_detalle || ''} placeholder="ej. compra de agroquímico del 3/7"
                            onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, canje_detalle: e.target.value } : x); setFormPago({ ...formPago, pagos }) }} style={inp} />
                        </div>
                      )}
                      {(p.tipo === 'cheque' || p.tipo === 'e-cheq') && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginTop: 8 }}>
                          <div><Lbl>N° Cheque</Lbl><input type="text" value={p.cheque_propio?.numero || ''} onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, cheque_propio: { ...x.cheque_propio, numero: e.target.value } } : x); setFormPago({ ...formPago, pagos }) }} style={inpMono} /></div>
                          <div><Lbl>Banco</Lbl><input type="text" value={p.cheque_propio?.banco || ''} onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, cheque_propio: { ...x.cheque_propio, banco: e.target.value } } : x); setFormPago({ ...formPago, pagos }) }} style={inp} /></div>
                          <div>
                            <Lbl>Fecha de pago (cuándo se cobra)</Lbl>
                            <input type="date" value={p.cheque_propio?.fecha_vencimiento || ''} onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, cheque_propio: { ...x.cheque_propio, fecha_vencimiento: e.target.value } } : x); setFormPago({ ...formPago, pagos }) }} style={inp} />
                            {p.cheque_propio?.fecha_vencimiento && (
                              <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>
                                Vence (30 días después): {(() => { const d = new Date(p.cheque_propio.fecha_vencimiento + 'T12:00:00'); d.setDate(d.getDate() + 30); return d.toLocaleDateString('es-AR') })()}
                              </div>
                            )}
                          </div>
                          {/* Quién firmó el cheque y de quién lo recibimos (puede ser
                              un cheque de otro que el cliente nos endosó). Vacíos =
                              el cliente. */}
                          <div><Lbl>Librador (quién lo firma)</Lbl><input type="text" value={p.cheque_propio?.librador || ''} placeholder={servicios.find(x => x.id === seleccionadas[0])?.cliente || 'El cliente'} onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, cheque_propio: { ...x.cheque_propio, librador: e.target.value } } : x); setFormPago({ ...formPago, pagos }) }} style={inp} /></div>
                          <div><Lbl>Recibido de</Lbl><input type="text" value={p.cheque_propio?.recibido_de || ''} placeholder={servicios.find(x => x.id === seleccionadas[0])?.cliente || 'El cliente'} onChange={e => { const pagos = formPago.pagos.map((x, i) => i === pi ? { ...x, cheque_propio: { ...x.cheque_propio, recibido_de: e.target.value } } : x); setFormPago({ ...formPago, pagos }) }} style={inp} /></div>
                        </div>
                      )}
                    </div>
                  ))}
                  {(() => {
                    const totalPagos = formPago.pagos.reduce((a, p) => a + (parseFloat(p.monto) || 0), 0)
                    const sinFactura = parseFloat(formPago.sin_factura) || 0
                    const totalACobrar = totalConIva + sinFactura
                    const saldo = totalACobrar - totalPagos
                    return (
                      <div style={{ padding: '8px 12px', background: S.greenLight, borderRadius: 6, fontSize: 13, color: S.green, fontWeight: 600, marginTop: 8, marginBottom: 10 }}>
                        Total pagos: ${totalPagos.toLocaleString('es-AR')}
                        {sinFactura > 0 && <span style={{ color: S.amber }}> · Sin factura: ${sinFactura.toLocaleString('es-AR')}</span>}
                        {' · '}Total a cobrar: ${totalACobrar.toLocaleString('es-AR')}
                        {' · '}Saldo: ${saldo.toLocaleString('es-AR')}
                      </div>
                    )
                  })()}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={registrarPago} disabled={guardandoPago}
                      style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                      {guardandoPago ? 'Guardando...' : '✓ Confirmar cobro'}
                    </button>
                    <button onClick={() => setShowPago(false)}
                      style={{ padding: '8px 18px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── TAB MANO DE OBRA ── */}
      {tab === 'mano_obra' && (() => {
        const ROLES_COSECHA = ['Maquinista', 'Tolvero', 'Ayudante']
        const ROLES_SIEMBRA = ['Sembrador 1', 'Sembrador 2', 'Sembrador 3', 'Ayudante']
        const rolesActuales = subTabMO === 'Cosecha' ? ROLES_COSECHA : subTabMO === 'Siembra' ? ROLES_SIEMBRA : [...ROLES_COSECHA, ...ROLES_SIEMBRA]

        // Filtrar servicios
        const serviciosMO = servicios.filter(s => {
          if (subTabMO && s.labor !== subTabMO) return false
          if (filtrosMO.campania && s.campania !== filtrosMO.campania) return false
          if (filtrosMO.cultivo && s.cultivo !== filtrosMO.cultivo) return false
          if (filtrosMO.tipo && s.tipo_servicio !== filtrosMO.tipo) return false
          if (filtrosMO.empleado) {
            const moList = manoObra[s.id] || []
            const enMO = moList.some(mo => mo.trabajador === filtrosMO.empleado)
            const enServicio = s.empleado1 === filtrosMO.empleado || s.empleado2 === filtrosMO.empleado
            if (!enMO && !enServicio) return false
          }
          return true
        })

        // Total para pago de empleado seleccionado
        const empleadoSeleccionado = filtrosMO.empleado
        const totalPagoMO = seleccionadasMO.reduce((a, id) => {
          const s = servicios.find(x => x.id === id)
          const mo = (manoObra[s?.id] || []).find(m => m.trabajador === empleadoSeleccionado)
          const cfg = configMO.find(c => s?.labor === 'Cosecha' ? ['Maquinista','Tolvero','Ayudante'].includes(c.rol) : ['Sembrador 1','Sembrador 2','Sembrador 3'].includes(c.rol))
          const pctDefault = mo?.porcentaje || (s?.tipo_servicio === 'propio' ? (cfg?.pct_propio || 0) : (cfg?.pct_tercero || 0))
          const pct = pctPagoMO[id] !== undefined ? pctPagoMO[id] : pctDefault
          const monto = s?.precio_ha && s?.hectareas && pct ? Math.round(s.precio_ha * s.hectareas * pct / 100) : 0
          return a + monto
        }, 0)

        return (
          <div>
            {/* Filtros — igual que servicios + empleado */}
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1rem', marginBottom: '1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
                <div>
                  <Lbl>Campaña</Lbl>
                  <select value={filtrosMO.campania} onChange={e => setFiltrosMO({ ...filtrosMO, campania: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>
                    <option value="">Todas</option>
                    {campanas.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                  </select>
                </div>
                <div>
                  <Lbl>Servicio</Lbl>
                  <select value={subTabMO} onChange={e => setSubTabMO(e.target.value)} style={{ ...inp, padding: '6px 8px' }}>
                    <option value="">Todo</option>
                    {LABORES.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </div>
                <div>
                  <Lbl>Cultivo</Lbl>
                  <select value={filtrosMO.cultivo} onChange={e => setFiltrosMO({ ...filtrosMO, cultivo: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>
                    <option value="">Todo</option>
                    {CULTIVOS.map(c => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <Lbl>Tipo</Lbl>
                  <select value={filtrosMO.tipo} onChange={e => setFiltrosMO({ ...filtrosMO, tipo: e.target.value })} style={{ ...inp, padding: '6px 8px' }}>
                    <option value="">Todo</option>
                    <option value="tercero">Tercero</option>
                    <option value="propio">Propio</option>
                  </select>
                </div>
                <div>
                  <Lbl>Empleado</Lbl>
                  <select value={filtrosMO.empleado} onChange={e => { setFiltrosMO({ ...filtrosMO, empleado: e.target.value }); setSeleccionadasMO([]) }} style={{ ...inp, padding: '6px 8px', border: filtrosMO.empleado ? `1px solid ${S.accent}` : `1px solid ${S.border}`, fontWeight: filtrosMO.empleado ? 600 : 400 }}>
                    <option value="">Todos</option>
                    {todosEmpleados.map(e => <option key={e}>{e}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {/* Tabla igual a servicios */}
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, overflow: 'auto', marginBottom: '1rem' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 1000 }}>
                <thead>
                  <tr>
                    <th style={{ ...th, width: 32 }}></th>
                    <th style={th}>Campaña</th>
                    <th style={th}>Fecha</th>
                    <th style={th}>Campo / Lote</th>
                    <th style={th}>Servicio</th>
                    <th style={th}>Cultivo</th>
                    <th style={th}>Tipo</th>
                    <th style={th}>Ha</th>
                    <th style={th}>$/Ha</th>
                    <th style={th}>$Total</th>
                    <th style={th}>Empleado 1</th>
                    <th style={th}>Estado</th>
                    <th style={th}>Empleado 2</th>
                    <th style={th}>Estado</th>
                    <th style={th}></th>
                  </tr>
                </thead>
                <tbody>
                  {serviciosMO.length === 0 && (
                    <tr><td colSpan={15} style={{ ...td_, textAlign: 'center', color: S.hint, padding: '2rem' }}>
                      {filtrosMO.empleado ? `No hay trabajos para ${filtrosMO.empleado}.` : 'No hay servicios que coincidan.'}
                    </td></tr>
                  )}
                  {serviciosMO.map(s => {
                    const moList = manoObra[s.id] || []
                    const mo1 = (s.empleado1 ? moList.find(m => m.trabajador === s.empleado1) : moList[0]) || (s.empleado1 ? { trabajador: s.empleado1, porcentaje: null, monto_calculado: null, estado_pago: 'pendiente' } : null)
                    const mo2 = (s.empleado2 ? moList.find(m => m.trabajador === s.empleado2) : moList[1]) || (s.empleado2 ? { trabajador: s.empleado2, porcentaje: null, monto_calculado: null, estado_pago: 'pendiente' } : null)
                    const isSelected = seleccionadasMO.includes(s.id)
                    const moEmp = empleadoSeleccionado ? moList.find(m => m.trabajador === empleadoSeleccionado) : null
        const esEmpleadoDelServicio = empleadoSeleccionado && (s.empleado1 === empleadoSeleccionado || s.empleado2 === empleadoSeleccionado)
                    const isOpen = manoObraOpen === s.id

                    return (
                      <React.Fragment key={s.id}>
                        <tr style={{ background: isSelected ? S.accentLight : S.surface }}>
                          <td style={{ ...td_, textAlign: 'center' }}>
                            {empleadoSeleccionado && esEmpleadoDelServicio && (!moEmp || moEmp.estado_pago !== 'pagado') && (
                              <input type="checkbox" checked={isSelected} onChange={() => setSeleccionadasMO(prev => isSelected ? prev.filter(x => x !== s.id) : [...prev, s.id])} />
                            )}
                          </td>
                          <td style={{ ...td_, fontFamily: 'monospace', fontSize: 12 }}>{s.campania || '—'}</td>
                          <td style={{ ...td_, fontFamily: 'monospace', fontSize: 12, whiteSpace: 'nowrap' }}>{s.fecha ? new Date(s.fecha+'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'}</td>
                          <td style={{ ...td_ }}><div style={{ fontWeight: 600 }}>{s.campo || '—'}{s.nro_lote ? <span style={{ fontWeight: 400, color: S.muted }}> · {s.nro_lote}</span> : ''}</div><div style={{ fontSize: 11, color: S.muted }}>{s.cliente}</div></td>
                          <td style={td_}><span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: S.accentLight, color: S.accent }}>{s.labor}</span></td>
                          <td style={{ ...td_, color: S.muted }}>{s.cultivo || '—'}</td>
                          <td style={td_}><span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: s.tipo_servicio === 'propio' ? S.purpleLight : S.bg, color: s.tipo_servicio === 'propio' ? S.purple : S.muted }}>{s.tipo_servicio === 'propio' ? 'Propio' : 'Tercero'}</span></td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right' }}>{s.hectareas}</td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', color: s.precio_ha ? S.text : S.amber }}>{s.precio_ha ? `$${s.precio_ha.toLocaleString('es-AR')}` : '—'}</td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700 }}>{s.total ? `$${s.total.toLocaleString('es-AR')}` : '—'}</td>
                          <td style={td_}><div style={{ fontWeight: 600, fontSize: 12 }}>{mo1?.trabajador || '—'}</div>{mo1 && <div style={{ fontSize: 11, color: S.muted }}>{mo1.porcentaje}% · {mo1.monto_calculado ? `$${mo1.monto_calculado.toLocaleString('es-AR')}` : '—'}</div>}</td>
                          <td style={td_}>{mo1 && <span style={{ padding: '2px 5px', borderRadius: 3, fontSize: 10, fontWeight: 600, background: mo1.estado_pago === 'pagado' ? S.greenLight : S.amberLight, color: mo1.estado_pago === 'pagado' ? S.green : S.amber }}>{mo1.estado_pago === 'pagado' ? '✓ Pagado' : '⏳ Pend.'}</span>}</td>
                          <td style={td_}><div style={{ fontWeight: 600, fontSize: 12 }}>{mo2?.trabajador || '—'}</div>{mo2 && <div style={{ fontSize: 11, color: S.muted }}>{mo2.porcentaje}% · {mo2.monto_calculado ? `$${mo2.monto_calculado.toLocaleString('es-AR')}` : '—'}</div>}</td>
                          <td style={td_}>{mo2 && <span style={{ padding: '2px 5px', borderRadius: 3, fontSize: 10, fontWeight: 600, background: mo2.estado_pago === 'pagado' ? S.greenLight : S.amberLight, color: mo2.estado_pago === 'pagado' ? S.green : S.amber }}>{mo2.estado_pago === 'pagado' ? '✓ Pagado' : '⏳ Pend.'}</span>}</td>
                        </tr>
                      </React.Fragment>
                    )
                  })}
                </tbody>
                {serviciosMO.length > 0 && (
                  <tfoot>
                    <tr style={{ background: S.accentLight }}>
                      <td colSpan={7} style={{ ...td_, fontWeight: 700 }}>TOTAL ({serviciosMO.length})</td>
                      <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700 }}>{serviciosMO.reduce((a, s) => a + (s.hectareas || 0), 0)} ha</td>
                      <td></td>
                      <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700, color: S.green }}>${serviciosMO.reduce((a, s) => a + (s.total || 0), 0).toLocaleString('es-AR')}</td>
                      <td colSpan={5}></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {/* Banner pago empleado */}
            {seleccionadasMO.length > 0 && empleadoSeleccionado && (
              <div style={{ background: S.surface, border: `2px solid ${S.green}`, borderRadius: 10, padding: '1.25rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: showPagoMO ? '1rem' : 0 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15, color: S.green }}>👷 {empleadoSeleccionado}</div>
                    <div style={{ fontSize: 13, color: S.muted, marginTop: 4 }}>
                      {seleccionadasMO.length} trabajo{seleccionadasMO.length > 1 ? 's' : ''} seleccionado{seleccionadasMO.length > 1 ? 's' : ''}
                    </div>
                    {/* Detalle por trabajo */}
                    <div style={{ marginTop: 8 }}>
                      {seleccionadasMO.map(id => {
                        const s = servicios.find(x => x.id === id)
                        const mo = (manoObra[s?.id] || []).find(m => m.trabajador === empleadoSeleccionado)
                        const cfg = configMO.find(c => s?.labor === 'Cosecha' ? ['Maquinista','Tolvero','Ayudante'].includes(c.rol) : ['Sembrador 1','Sembrador 2','Sembrador 3'].includes(c.rol))
                        const pctDefault = mo?.porcentaje || (s?.tipo_servicio === 'propio' ? (cfg?.pct_propio || 0) : (cfg?.pct_tercero || 0))
                        const pct = pctPagoMO[id] !== undefined ? pctPagoMO[id] : pctDefault
                        const monto = s?.precio_ha && s?.hectareas && pct ? Math.round(s.precio_ha * s.hectareas * pct / 100) : 0
                        return (
                          <div key={id} style={{ display: 'flex', gap: 10, marginBottom: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 600, fontSize: 13 }}>{s?.campo || s?.cliente}</span>
                            <span style={{ fontSize: 12, color: S.muted }}>{s?.hectareas} ha × {s?.precio_ha ? `$${s.precio_ha.toLocaleString('es-AR')}/ha` : 'sin precio'}</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              <input type="number" value={pct} min="0" max="100" step="0.5"
                                onChange={e => setPctPagoMO(prev => ({ ...prev, [id]: parseFloat(e.target.value) || 0 }))}
                                style={{ width: 60, padding: '4px 6px', border: `1px solid ${S.accent}`, borderRadius: 5, fontSize: 12, fontFamily: 'monospace', textAlign: 'center', background: S.surface }} />
                              <span style={{ fontSize: 12, color: S.muted }}>%</span>
                            </div>
                            <span style={{ fontWeight: 700, color: S.green, fontSize: 13 }}>{monto ? `$${monto.toLocaleString('es-AR')}` : '—'}</span>
                          </div>
                        )
                      })}
                    </div>
                    <div style={{ marginTop: 8, fontSize: 15, fontWeight: 700, color: S.green }}>
                      Total a pagar: ${totalPagoMO.toLocaleString('es-AR')}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => {
                      const win = window.open('', '_blank')
                      const rows = seleccionadasMO.map(id => {
                        const s = servicios.find(x => x.id === id)
                        const mo = (manoObra[s?.id] || []).find(m => m.trabajador === empleadoSeleccionado)
                        const cfg = configMO.find(c => s?.labor === 'Cosecha' ? ['Maquinista','Tolvero','Ayudante'].includes(c.rol) : ['Sembrador 1','Sembrador 2','Sembrador 3'].includes(c.rol))
                        const pctDefault = mo?.porcentaje || (s?.tipo_servicio === 'propio' ? (cfg?.pct_propio || 0) : (cfg?.pct_tercero || 0))
                        const pct = pctPagoMO[id] !== undefined ? pctPagoMO[id] : pctDefault
                        const monto = s?.precio_ha && s?.hectareas && pct ? Math.round(s.precio_ha * s.hectareas * pct / 100) : 0
                        return `<tr><td>${s?.fecha ? new Date(s.fecha+'T12:00:00').toLocaleDateString('es-AR') : '—'}</td><td>${s?.campo || '—'}${s?.nro_lote ? ' · '+s.nro_lote : ''}</td><td>${s?.cliente || '—'}</td><td>${s?.labor} ${s?.cultivo || ''}</td><td style="text-align:right">${s?.hectareas}</td><td style="text-align:right">${s?.precio_ha ? '$'+s.precio_ha.toLocaleString('es-AR') : '—'}</td><td style="text-align:right">${pct}%</td><td style="text-align:right;font-weight:700">$${monto.toLocaleString('es-AR')}</td></tr>`
                      }).join('')
                      win.document.write(`<!DOCTYPE html><html><head><title>Liquidación — ${empleadoSeleccionado}</title><style>body{font-family:'IBM Plex Sans',sans-serif;padding:2rem;font-size:13px;color:#1A1916}h2{margin-bottom:.25rem}p{color:#6B6760;margin-bottom:1.5rem;font-size:12px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #E2DDD6;padding:8px 12px;text-align:left}th{background:#F7F5F0;font-weight:600;font-size:11px;text-transform:uppercase}tfoot td{background:#E8F4EB;font-weight:700}@media print{button{display:none}}</style></head><body>
                        <h2>Liquidación de Mano de Obra — Ramonda Hnos S.A.</h2>
                        <p>Empleado: <strong>${empleadoSeleccionado}</strong> · Fecha: ${new Date().toLocaleDateString('es-AR')}</p>
                        <table>
                          <thead><tr><th>Fecha</th><th>Campo/Lote</th><th>Cliente</th><th>Servicio</th><th style="text-align:right">Ha</th><th style="text-align:right">$/Ha</th><th style="text-align:right">%</th><th style="text-align:right">Total</th></tr></thead>
                          <tbody>${rows}</tbody>
                          <tfoot><tr>
                            <td colspan="4">TOTAL</td>
                            <td style="text-align:right">${seleccionadasMO.reduce((a,id) => { const s = servicios.find(x=>x.id===id); return a+(s?.hectareas||0) }, 0)} ha</td>
                            <td></td><td></td>
                            <td style="text-align:right">$${totalPagoMO.toLocaleString('es-AR')}</td>
                          </tr></tfoot>
                        </table>
                        <br><p style="font-size:11px;color:#9E9A94">Firma: ______________________________ · Aclaración: ______________________________</p>
                        <button onclick="window.print()" style="padding:8px 16px;background:#1E5C2E;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px">🖨 Imprimir</button>
                      </body></html>`)
                      win.document.close()
                    }} style={{ padding: '8px 14px', fontSize: 12, background: S.bg, border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                      🖨 Ver liquidación
                    </button>
                    <button onClick={() => setShowPagoMO(!showPagoMO)}
                      style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                      💳 Registrar pago
                    </button>
                    <button onClick={() => setSeleccionadasMO([])}
                      style={{ padding: '8px 10px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>✕</button>
                  </div>
                </div>
                {showPagoMO && (
                  <div style={{ borderTop: `1px solid ${S.border}`, paddingTop: '1rem' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: '1rem' }}>
                      <div>
                        <Lbl>Fecha pago</Lbl>
                        <input type="date" value={formPagoMO.fecha} onChange={e => setFormPagoMO({ ...formPagoMO, fecha: e.target.value })} style={inp} />
                      </div>
                      <div>
                        <Lbl>Total a pagar</Lbl>
                        <div style={{ padding: '9px 12px', background: S.greenLight, border: `1px solid ${S.green}`, borderRadius: 6, fontFamily: 'monospace', fontWeight: 700, color: S.green }}>
                          ${totalPagoMO.toLocaleString('es-AR')}
                        </div>
                      </div>
                    </div>
                    <Lbl>Formas de pago</Lbl>
                    <div style={{ marginTop: 4 }}>
                      <ListaPagos pagos={formPagoMO.pagos} onChangePagos={n => setFormPagoMO({ ...formPagoMO, pagos: n })} chequesCartera={chequesCartera} S={S} soloTerceroSiParalelo />
                    </div>
                    <div style={{ padding: '8px 12px', background: S.greenLight, borderRadius: 6, fontSize: 13, color: S.green, fontWeight: 600, marginTop: 8, marginBottom: 10 }}>
                      Total pagos: ${formPagoMO.pagos.reduce((a, p) => a + (parseFloat(p.monto) || 0), 0).toLocaleString('es-AR')}
                      {' · '}Saldo: ${(totalPagoMO - formPagoMO.pagos.reduce((a, p) => a + (parseFloat(p.monto) || 0), 0)).toLocaleString('es-AR')}
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button onClick={async () => {
                        // Control: lo que se paga tiene que coincidir con la
                        // liquidación (un dígito de más al tipear pasa a la caja)
                        const totalPagos = formPagoMO.pagos.reduce((a, p) => a + (parseFloat(p.monto) || 0), 0)
                        if (!totalPagos) { alert('Cargá el monto de la forma de pago'); return }
                        if (Math.abs(totalPagos - totalPagoMO) > 1 && !confirm(`Los pagos suman $${Math.round(totalPagos).toLocaleString('es-AR')} y la liquidación da $${Math.round(totalPagoMO).toLocaleString('es-AR')}.\n\n¿Confirmar el pago igual?`)) return
                        // Datos del recibo, tomados ANTES de limpiar la selección
                        const empleadoRecibo = empleadoSeleccionado
                        const trabajosRecibo = seleccionadasMO.map(id => {
                          const s = servicios.find(x => x.id === id)
                          const mo = (manoObra[id] || []).find(m => m.trabajador === empleadoSeleccionado)
                          const cfg = configMO.find(c => s?.labor === 'Cosecha' ? ['Maquinista','Tolvero','Ayudante'].includes(c.rol) : ['Sembrador 1','Sembrador 2','Sembrador 3'].includes(c.rol))
                          const pctDefault = mo?.porcentaje || (s?.tipo_servicio === 'propio' ? (cfg?.pct_propio || 0) : (cfg?.pct_tercero || 0))
                          const pct = pctPagoMO[id] !== undefined ? pctPagoMO[id] : pctDefault
                          const monto = s?.precio_ha && s?.hectareas && pct ? Math.round(s.precio_ha * s.hectareas * pct / 100) : 0
                          const fecha = s?.fecha ? new Date(s.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : ''
                          return [`${fecha} · ${s?.campo || '—'}${s?.nro_lote ? ' ' + s.nro_lote : ''} · ${s?.labor || ''} ${s?.cultivo || ''} (${s?.hectareas || 0} ha)`, `$${monto.toLocaleString('es-AR')}`]
                        })
                        const pagosRecibo = formPagoMO.pagos.filter(p => parseFloat(p.monto) > 0)
                        const fechaRecibo = formPagoMO.fecha
                        // La ventana se abre YA (en el clic); si se abre después
                        // de guardar, el navegador la bloquea y "desaparece"
                        const win = window.open('', '_blank')
                        if (win) win.document.write('<p style="font-family:sans-serif;padding:2rem">Registrando el pago…</p>')
                        setGuardandoPagoMO(true)
                        try {
                          const desc = `Mano de obra — ${empleadoSeleccionado} · ${seleccionadasMO.length} trabajo${seleccionadasMO.length > 1 ? 's' : ''}`
                          for (const p of formPagoMO.pagos.filter(p => p.monto)) {
                            const monto = parseFloat(p.monto) || 0
                            if (!monto) continue
                            if (p.tipo === 'canje') continue  // canje: no toca caja
                            let caja_oficial_id = null, caja_paralela_id = null
                            if (p.es_paralelo) {
                              const { data: cp, error: errCp } = await supabase.from('caja_paralela').insert({ fecha: formPagoMO.fecha, tipo: 'egreso', descripcion: desc, monto }).select().single()
                              if (errCp) { alert('Error al registrar en Caja 2: ' + errCp.message); return }
                              caja_paralela_id = cp?.id
                            } else {
                              const { data: co, error: errCo } = await supabase.from('caja_oficial').insert({ fecha: formPagoMO.fecha, tipo: 'egreso', categoria: 'Mano de obra', descripcion: desc, monto, forma_pago: p.subtipo_cheque || p.tipo }).select().single()
                              if (errCo) { alert('Error al registrar en caja oficial: ' + errCo.message); return }
                              caja_oficial_id = co?.id
                            }
                            if ((p.tipo === 'cheque' || p.tipo === 'e-cheq') && p.subtipo_cheque === 'propio' && p.cheque_propio?.fecha_vencimiento) {
                              const { error: errCheq } = await supabase.from('cheques').insert({ tipo: 'emitido', numero: p.cheque_propio.numero || null, banco: p.cheque_propio.banco || null, fecha_cobro: formPagoMO.fecha, fecha_vencimiento: p.cheque_propio.fecha_vencimiento, monto, beneficiario: empleadoSeleccionado || null, estado: 'entregado', caja_oficial_id, es_electronico: p.tipo === 'e-cheq' })
                              if (errCheq) { alert('Error al registrar el cheque: ' + errCheq.message); return }
                            } else if (p.subtipo_cheque === 'tercero' && p.cheque_tercero_ids?.length > 0) {
                              for (const chId of p.cheque_tercero_ids) await supabase.from('cheques').update({ estado: 'entregado', beneficiario: empleadoSeleccionado || null }).eq('id', parseInt(chId))
                            }
                          }
                          // Marcar como pagado — crear entrada si no existe
                          for (const id of seleccionadasMO) {
                            const s = servicios.find(x => x.id === id)
                            const moList = manoObra[id] || []
                            const mo = moList.find(m => m.trabajador === empleadoSeleccionado)
                            if (mo) {
                              const { error: eu } = await supabase.from('mano_obra_servicios').update({ estado_pago: 'pagado' }).eq('id', mo.id)
                              if (eu) { alert('Error al actualizar: ' + eu.message); return }
                            } else {
                              // Crear entrada con % ingresado en el banner
                              const cfg = configMO.find(c => s?.labor === 'Cosecha' ? ['Maquinista','Tolvero','Ayudante'].includes(c.rol) : ['Sembrador 1','Sembrador 2','Sembrador 3'].includes(c.rol))
                              const pctCfg = s?.tipo_servicio === 'propio' ? (cfg?.pct_propio || 0) : (cfg?.pct_tercero || 0)
                              const pct = pctPagoMO[id] !== undefined ? parseFloat(pctPagoMO[id]) : pctCfg
                              const montoCalc = s?.precio_ha && s?.hectareas && pct ? Math.round(s.precio_ha * s.hectareas * pct / 100) : null
                              const { error: ei } = await supabase.from('mano_obra_servicios').insert({
                                servicio_id: id,
                                trabajador: empleadoSeleccionado,
                                rol: cfg?.rol || 'Otro',
                                porcentaje: pct || null,
                                monto_calculado: montoCalc,
                                estado_pago: 'pagado',
                              })
                              if (ei) { alert('Error al crear registro: ' + ei.message); return }
                            }
                          }
                          // Recibo de pago (dos copias: empleado y empresa)
                          if (win) {
                            const numero = await siguienteNumeroRecibo(supabase)
                            const fechaLarga = new Date(fechaRecibo + 'T12:00:00').toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })
                            const medio = p => p.tipo === 'e-cheq' ? 'E-cheq' : p.tipo === 'cheque' ? 'Cheque' : p.tipo === 'efectivo' ? 'Efectivo' : p.tipo === 'transferencia' ? 'Transferencia' : p.tipo === 'canje' ? 'Canje' : (p.tipo || 'Pago')
                            win.document.open()
                            win.document.write(generarReciboDobleHTML({
                              titulo: 'Recibo de Pago — Mano de obra',
                              numero: numero ? String(numero).padStart(6, '0') : '',
                              fecha: fechaLarga,
                              filas: [
                                ['Empleado', empleadoRecibo],
                                ['Fecha de pago', fechaLarga],
                                ...trabajosRecibo,
                                ...pagosRecibo.map((p, i, arr) => [arr.length > 1 ? `Forma de pago ${i + 1}` : 'Forma de pago', `${medio(p)} $${(parseFloat(p.monto) || 0).toLocaleString('es-AR')} — ${p.es_paralelo ? 'Caja 2' : 'Caja 1'}`]),
                              ],
                              montoLabel: 'TOTAL ABONADO',
                              monto: `$${pagosRecibo.reduce((a, p) => a + (parseFloat(p.monto) || 0), 0).toLocaleString('es-AR')}`,
                              colorMonto: '#1E5C2E',
                              firmaIzq: 'Firma empleado',
                              firmaDer: 'Firma empleador',
                              etiquetaCopia1: 'Copia — ' + empleadoRecibo,
                              etiquetaCopia2: 'Copia — Ramonda Hnos S.A.',
                            }))
                            win.document.close()
                            win.reciboListo = true
                          }
                          setSeleccionadasMO([])
                          setShowPagoMO(false)
                          setPctPagoMO({})
                          setFormPagoMO({ fecha: hoyLocal(), iva_pct: '10.5', pagos: [{ ...PAGO_INIT }] })
                          await cargar()
                        } catch(e) {
                          alert('Error: ' + e.message)
                        } finally {
                          // Si el pago falló, no queda la ventana del recibo colgada
                          if (win && !win.reciboListo) win.close()
                          setGuardandoPagoMO(false)
                        }
                      }} disabled={guardandoPagoMO}
                        style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                        {guardandoPagoMO ? 'Guardando...' : '✓ Confirmar pago'}
                      </button>
                      <button onClick={() => setShowPagoMO(false)}
                        style={{ padding: '8px 18px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!empleadoSeleccionado && seleccionadasMO.length === 0 && (
              <div style={{ padding: '1rem', background: S.accentLight, borderRadius: 8, fontSize: 13, color: S.accent }}>
                💡 Filtrá por empleado para poder seleccionar trabajos y registrar el pago.
              </div>
            )}

            {/* Historial de pagos MO */}
            {(() => {
              const pagados = servicios.filter(s => {
                const moList = manoObra[s.id] || []
                const mo = empleadoSeleccionado
                  ? moList.find(m => m.trabajador === empleadoSeleccionado && m.estado_pago === 'pagado')
                  : moList.find(m => m.estado_pago === 'pagado')
                return !!mo
              })
              if (pagados.length === 0) return null
              return (
                <div style={{ marginTop: '1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '.75rem' }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>Pagos registrados</div>
                  <button onClick={() => {
                    const win = window.open('', '_blank')
                    const allRows = pagados.map(s => {
                      const moList = manoObra[s.id] || []
                      const mosPagados = empleadoSeleccionado
                        ? moList.filter(m => m.trabajador === empleadoSeleccionado && m.estado_pago === 'pagado')
                        : moList.filter(m => m.estado_pago === 'pagado')
                      return mosPagados.map(mo => {
                        const montoCalc = mo.monto_calculado || (s.precio_ha && s.hectareas && mo.porcentaje ? Math.round(s.precio_ha * s.hectareas * mo.porcentaje / 100) : 0)
                        return `<tr><td>${s.campo || '—'}${s.nro_lote ? ' · '+s.nro_lote : ''}</td><td>${s.cliente || '—'}</td><td>${s.labor} ${s.cultivo || ''}</td><td style="text-align:right">${s.hectareas}</td><td style="text-align:right">${s.precio_ha ? '$'+s.precio_ha.toLocaleString('es-AR') : '—'}</td><td style="text-align:right">${mo.trabajador}</td><td style="text-align:right">${mo.porcentaje || '—'}%</td><td style="text-align:right;font-weight:700">$${montoCalc.toLocaleString('es-AR')}</td></tr>`
                      }).join('')
                    }).join('')
                    const totalPagado = pagados.reduce((a, s) => {
                      const moList = manoObra[s.id] || []
                      const mosPagados = empleadoSeleccionado ? moList.filter(m => m.trabajador === empleadoSeleccionado && m.estado_pago === 'pagado') : moList.filter(m => m.estado_pago === 'pagado')
                      return a + mosPagados.reduce((b, mo) => b + (mo.monto_calculado || 0), 0)
                    }, 0)
                    win.document.write(`<!DOCTYPE html><html><head><title>Liquidación Mano de Obra</title><style>body{font-family:'IBM Plex Sans',sans-serif;padding:2rem;font-size:13px}h2{margin-bottom:.25rem}p{color:#6B6760;font-size:12px;margin-bottom:1.5rem}table{width:100%;border-collapse:collapse}th,td{border:1px solid #E2DDD6;padding:8px 12px;text-align:left}th{background:#F7F5F0;font-weight:600;font-size:11px;text-transform:uppercase}tfoot td{background:#E8F4EB;font-weight:700}@media print{button{display:none}}</style></head><body>
                      <h2>Liquidación de Mano de Obra — Ramonda Hnos S.A.</h2>
                      <p>${empleadoSeleccionado ? 'Empleado: <strong>'+empleadoSeleccionado+'</strong> · ' : ''}Generado: ${new Date().toLocaleDateString('es-AR')}</p>
                      <table><thead><tr><th>Campo/Lote</th><th>Cliente</th><th>Servicio</th><th style="text-align:right">Ha</th><th style="text-align:right">$/Ha</th><th>Empleado</th><th style="text-align:right">%</th><th style="text-align:right">Total</th></tr></thead>
                      <tbody>${allRows}</tbody>
                      <tfoot><tr><td colspan="7">TOTAL PAGADO</td><td style="text-align:right">$${totalPagado.toLocaleString('es-AR')}</td></tr></tfoot>
                      </table>
                      <br><button onclick="window.print()" style="padding:8px 16px;background:#1E5C2E;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px">🖨 Imprimir</button>
                    </body></html>`)
                    win.document.close()
                  }} style={{ padding: '5px 12px', fontSize: 12, background: S.bg, border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                    🖨 Imprimir liquidación
                  </button>
                </div>
                  <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, overflow: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead>
                        <tr>{['Campo/Lote', 'Cliente', 'Servicio', 'Ha', '$/Ha', 'Empleado', '%', 'Total pagado'].map(h => (
                          <th key={h} style={th}>{h}</th>
                        ))}</tr>
                      </thead>
                      <tbody>
                        {pagados.map(s => {
                          const moList = manoObra[s.id] || []
                          const mosPagados = empleadoSeleccionado
                            ? moList.filter(m => m.trabajador === empleadoSeleccionado && m.estado_pago === 'pagado')
                            : moList.filter(m => m.estado_pago === 'pagado')
                          return mosPagados.map(mo => {
                            const montoCalc = mo.monto_calculado || (s.precio_ha && s.hectareas && mo.porcentaje ? Math.round(s.precio_ha * s.hectareas * mo.porcentaje / 100) : null)
                            return (
                              <tr key={mo.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                                <td style={{ ...td_, fontWeight: 600 }}>{s.campo || '—'}{s.nro_lote ? <span style={{ fontWeight: 400, color: S.muted }}> · {s.nro_lote}</span> : ''}</td>
                                <td style={{ ...td_, color: S.muted }}>{s.cliente || '—'}</td>
                                <td style={td_}><span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: S.accentLight, color: S.accent }}>{s.labor}</span></td>
                                <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right' }}>{s.hectareas}</td>
                                <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', color: S.muted }}>{s.precio_ha ? `$${s.precio_ha.toLocaleString('es-AR')}` : '—'}</td>
                                <td style={{ ...td_, fontWeight: 600 }}>{mo.trabajador}</td>
                                <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right' }}>{mo.porcentaje}%</td>
                                <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700, color: S.green }}>{montoCalc ? `$${montoCalc.toLocaleString('es-AR')}` : '—'}</td>
                              </tr>
                            )
                          })
                        })}
                      </tbody>
                      <tfoot>
                        <tr style={{ background: S.greenLight }}>
                          <td colSpan={7} style={{ ...td_, fontWeight: 700, color: S.green }}>TOTAL PAGADO</td>
                          <td style={{ ...td_, fontFamily: 'monospace', textAlign: 'right', fontWeight: 700, color: S.green }}>
                            ${pagados.reduce((a, s) => {
                              const moList = manoObra[s.id] || []
                              const mosPagados = empleadoSeleccionado
                                ? moList.filter(m => m.trabajador === empleadoSeleccionado && m.estado_pago === 'pagado')
                                : moList.filter(m => m.estado_pago === 'pagado')
                              return a + mosPagados.reduce((b, mo) => b + (mo.monto_calculado || (s.precio_ha && s.hectareas && mo.porcentaje ? Math.round(s.precio_ha * s.hectareas * mo.porcentaje / 100) : 0)), 0)
                            }, 0).toLocaleString('es-AR')}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )
            })()}
          </div>
        )
      })()}

            {/* ── TAB MERCADERÍA ── */}
      {tab === 'mercaderia' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div style={{ fontSize: 13, color: S.muted }}>Registrá descargas de cosecha sin necesidad de crear un servicio previo.</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setShowResumenTransp(!showResumenTransp)}
                style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer' }}>
                🚛 Resumen por transporte
              </button>
              <button onClick={() => setShowFormReg(!showFormReg)}
                style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                + Nuevo campo
              </button>
            </div>
          </div>
          {showResumenTransp && <ResumenTransporte registros={registros} onCerrar={() => setShowResumenTransp(false)} />}
          {showFormReg && (
            <div style={{ background: S.surface, border: `1px solid ${S.accent}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.25rem' }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: '1rem' }}>Nuevo registro de campo</div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={formReg.es_propio} onChange={e => setFormReg({ ...formReg, es_propio: e.target.checked, campo: '', campo_id: '' })} />
                Es campo propio
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 10 }}>
                <div>
                  <Lbl>Campo *</Lbl>
                  {formReg.es_propio ? (
                    <select value={formReg.campo_id} onChange={e => setFormReg({ ...formReg, campo_id: e.target.value })} style={inp}>
                      <option value="">— Seleccioná —</option>
                      {campos.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                    </select>
                  ) : (
                    <input type="text" value={formReg.campo} onChange={e => setFormReg({ ...formReg, campo: e.target.value })} placeholder="ej. La Esperanza" style={inp} />
                  )}
                </div>
                <div>
                  <Lbl>Cliente/Propietario</Lbl>
                  <SelectBuscable value={formReg.cliente} onChange={e => setFormReg({ ...formReg, cliente: e.target.value })} style={inp}>
                    <option value="">— Sin especificar —</option>
                    {contactos.filter(esClienteServicios).map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                  </SelectBuscable>
                </div>
                <div><Lbl>N° Lote</Lbl><input type="text" value={formReg.nro_lote} onChange={e => setFormReg({ ...formReg, nro_lote: e.target.value })} placeholder="ej. Lote 3" style={inp} /></div>
                <div><Lbl>Cultivo</Lbl><select value={formReg.cultivo} onChange={e => setFormReg({ ...formReg, cultivo: e.target.value })} style={inp}>{CULTIVOS.map(c => <option key={c}>{c}</option>)}</select></div>
                <div><Lbl>Fecha inicio</Lbl><input type="date" value={formReg.fecha} onChange={e => setFormReg({ ...formReg, fecha: e.target.value })} style={inp} /></div>
              </div>
              {formReg.es_propio && <div style={{ fontSize: 11, color: S.muted, marginBottom: 10 }}>Los kg que se carguen acá van a sumarse solos a Cosechas, en Agricultura.</div>}
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={async () => {
                  if (formReg.es_propio && !formReg.campo_id) { alert('Elegí el campo'); return }
                  if (!formReg.es_propio && !formReg.campo) { alert('Ingresá el campo'); return }
                  setGuardandoReg(true)
                  let cosechaId = null
                  if (formReg.es_propio) {
                    const { data: cos, error: errCos } = await supabase.from('cosechas').insert({
                      campo_id: parseInt(formReg.campo_id), cultivo: formReg.cultivo || null, fecha: formReg.fecha || hoyLocal(),
                      kg_totales: 0, destino: 'bolsa', observaciones: `Cargado desde registro de mercadería${formReg.nro_lote ? ' — ' + formReg.nro_lote : ''}`,
                    }).select().single()
                    if (errCos) { alert('Error al crear la cosecha: ' + errCos.message); setGuardandoReg(false); return }
                    cosechaId = cos.id
                  }
                  const { data, error } = await supabase.from('registros_mercaderia').insert({
                    campo: formReg.es_propio ? (campos.find(c => String(c.id) === String(formReg.campo_id))?.nombre || formReg.campo) : formReg.campo,
                    cliente: formReg.cliente || null,
                    nro_lote: formReg.nro_lote || null,
                    cultivo: formReg.cultivo || null,
                    fecha: formReg.fecha || null,
                    es_propio: formReg.es_propio, campo_id: formReg.es_propio ? parseInt(formReg.campo_id) : null, cosecha_id: cosechaId,
                  }).select().single()
                  if (error) { alert('Error: ' + error.message); setGuardandoReg(false); return }
                  if (data) {
                    setRegistros(prev => [data, ...prev])
                    setRegistroActivo(data)
                    setDescargasReg(prev => ({ ...prev, [data.id]: [] }))
                  }
                  setShowFormReg(false)
                  setFormReg({ campo: '', cliente: '', nro_lote: '', cultivo: 'Maíz', fecha: hoyLocal(), es_propio: false, campo_id: '' })
                  setGuardandoReg(false)
                }} disabled={guardandoReg}
                  style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                  {guardandoReg ? 'Guardando...' : '💾 Crear registro'}
                </button>
                <button onClick={() => setShowFormReg(false)} style={{ padding: '8px 18px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
              </div>
            </div>
          )}
          {registros.length === 0 && !showFormReg && <div style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay registros. Creá uno con "+ Nuevo campo".</div>}
          {registros.filter(reg => !reg.archivado).map(reg => {
            const desc = descargasReg[reg.id] || []
            const kgCamion = desc.filter(d => d.tipo === 'camion').reduce((a, d) => a + (d.kg || 0), 0)
            const kgBolsa = desc.filter(d => d.tipo === 'bolsa').reduce((a, d) => a + (d.kg || 0), 0)
            const kgOtro = desc.filter(d => d.tipo === 'otro').reduce((a, d) => a + (d.kg || 0), 0)
            const kgTotal = kgCamion + kgBolsa + kgOtro
            const isActivo = registroActivo?.id === reg.id
            return (
              <div key={reg.id} style={{ background: S.surface, border: `1px solid ${isActivo ? S.accent : S.border}`, borderRadius: 10, marginBottom: '1rem', overflow: 'hidden' }}>
                <div style={{ padding: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{reg.campo}{reg.oculto_movil && <span style={{ fontSize: 11, fontWeight: 600, color: S.amber, marginLeft: 6 }}>🏁 Cosecha terminada — oculto en el celular</span>}</div>
                    <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>
                      {reg.cliente || '—'} · {reg.nro_lote || 'Sin lote'} · {reg.cultivo}
                      {reg.fecha ? ` · ${new Date(reg.fecha+'T12:00:00').toLocaleDateString('es-AR')}` : ''}
                    </div>
                    {kgTotal > 0 && (
                      <div style={{ marginTop: 6, display: 'flex', gap: 12, fontSize: 12, flexWrap: 'wrap' }}>
                        {kgCamion > 0 && <span style={{ color: S.accent }}>🚛 {kgCamion.toLocaleString('es-AR')} kg</span>}
                        {kgBolsa > 0 && <span style={{ color: S.green }}>🌾 {kgBolsa.toLocaleString('es-AR')} kg</span>}
                        {kgOtro > 0 && <span style={{ color: S.muted }}>📦 {kgOtro.toLocaleString('es-AR')} kg</span>}
                        <strong>Total: {kgTotal.toLocaleString('es-AR')} kg</strong>
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0, marginLeft: 12 }}>
                    {/* Terminar cosecha: deja de aparecer en el celular (sirve para campos propios y de terceros) */}
                    <button onClick={async () => {
                      const ocultar = !reg.oculto_movil
                      if (ocultar && !confirm(`¿Terminaste de cosechar "${reg.campo}"? Deja de aparecer en el celular (para que no se sigan cargando descargas ahí), pero sigue acá en la compu con todos los viajes. La cosecha y el stock quedan igual.`)) return
                      const { error } = await supabase.from('registros_mercaderia').update({ oculto_movil: ocultar }).eq('id', reg.id)
                      if (error) { alert('Error: ' + error.message); return }
                      setRegistros(prev => prev.map(r => r.id === reg.id ? { ...r, oculto_movil: ocultar } : r))
                    }} title={reg.oculto_movil ? 'Vuelve a aparecer en el celular' : 'Deja de aparecer en el celular — sigue disponible acá en la compu'}
                      style={{ padding: '6px 12px', fontSize: 12, background: reg.oculto_movil ? 'transparent' : S.amberLight, border: `1px solid ${reg.oculto_movil ? S.border : S.amber}`, color: reg.oculto_movil ? S.muted : S.amber, borderRadius: 6, cursor: 'pointer', fontWeight: 600 }}>
                      {reg.oculto_movil ? '↩ Mostrar en celular' : '🏁 Terminar cosecha'}
                    </button>
                    {isActivo && kgTotal > 0 && (
                      <button onClick={() => descargarPDFMercaderia(reg, desc, kgCamion, kgBolsa, kgOtro, kgTotal)}
                        style={{ padding: '6px 12px', fontSize: 12, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer', fontWeight: 600 }}>
                        ⬇ Descargar PDF
                      </button>
                    )}
                    {isActivo && kgTotal > 0 && (
                      <button onClick={() => {
                        const win = window.open('', '_blank')
                        const rows = desc.map(d => `<tr><td>${d.fecha ? new Date(d.fecha+'T12:00:00').toLocaleDateString('es-AR') : '—'}</td><td>${d.tipo === 'camion' ? '🚛 Camión' : d.tipo === 'bolsa' ? '🌾 Bolsa' : '📦 Otro'}</td><td>${d.patente || d.observaciones || '—'}</td><td style="text-align:right;font-family:monospace;font-weight:600">${(d.kg||0).toLocaleString('es-AR')} kg</td></tr>`).join('')
                        win.document.write(`<!DOCTYPE html><html><head><title>Mercadería — ${reg.campo}</title><style>body{font-family:'IBM Plex Sans',sans-serif;padding:2rem;font-size:13px;color:#1A1916}h2{margin-bottom:.25rem}p{color:#6B6760;margin-bottom:1.5rem;font-size:12px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #E2DDD6;padding:8px 12px;text-align:left}th{background:#F7F5F0;font-weight:600;font-size:11px;text-transform:uppercase}tfoot tr{background:#E8F4EB;font-weight:700}.resumen{margin-top:1.5rem;padding:1rem;background:#F7F5F0;border-radius:8px}@media print{button{display:none}}</style></head><body>
                          <h2>Registro de Mercadería</h2>
                          <p>Campo: <strong>${reg.campo}</strong> · Cliente: ${reg.cliente || '—'} · Lote: ${reg.nro_lote || '—'} · Cultivo: ${reg.cultivo || '—'}</p>
                          <table>
                            <thead><tr><th>Fecha</th><th>Tipo</th><th>Patente / Detalle</th><th>Kg</th></tr></thead>
                            <tbody>${rows}</tbody>
                            <tfoot><tr><td colspan="3">TOTAL</td><td style="text-align:right;font-family:monospace">${kgTotal.toLocaleString('es-AR')} kg</td></tr></tfoot>
                          </table>
                          <div class="resumen">
                            <strong>Resumen:</strong><br>
                            ${kgCamion > 0 ? `🚛 Camión: <strong>${kgCamion.toLocaleString('es-AR')} kg</strong><br>` : ''}
                            ${kgBolsa > 0 ? `🌾 Bolsa: <strong>${kgBolsa.toLocaleString('es-AR')} kg</strong><br>` : ''}
                            ${kgOtro > 0 ? `📦 Otro: <strong>${kgOtro.toLocaleString('es-AR')} kg</strong><br>` : ''}
                            <br>Total: <strong>${kgTotal.toLocaleString('es-AR')} kg</strong>
                          </div>
                          <br><button onclick="window.print()" style="padding:8px 16px;background:#1A3D6B;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px">🖨 Imprimir</button>
                        </body></html>`)
                        win.document.close()
                      }} style={{ padding: '6px 12px', fontSize: 12, background: S.greenLight, border: `1px solid ${S.green}`, color: S.green, borderRadius: 6, cursor: 'pointer', fontWeight: 600 }}>
                        🖨 Imprimir
                      </button>
                    )}
                    <button onClick={async () => {
                      if (isActivo) { setRegistroActivo(null); return }
                      await cargarDescargasReg(reg.id)
                      setRegistroActivo(reg)
                    }} style={{ padding: '6px 12px', fontSize: 12, background: isActivo ? S.accentLight : S.bg, border: `1px solid ${isActivo ? S.accent : S.border}`, color: isActivo ? S.accent : S.muted, borderRadius: 6, cursor: 'pointer', fontWeight: 600 }}>
                      {isActivo ? '▲ Cerrar' : '📦 Ver / Registrar'}
                    </button>
                    <button onClick={async () => {
                      // Antes esto borraba el registro y los viajes de la base —
                      // ahora solo lo archiva (marca archivado=true), sin tocar
                      // ningún dato. La cosecha y el stock tampoco se tocan.
                      // Queda disponible en la carpeta de "Archivados" de abajo.
                      if (!confirm(`¿Archivar el registro de "${reg.campo}"? Deja de verse en la lista principal — pero no se borra nada, lo vas a encontrar en "📁 Archivados" al final de la página.`)) return
                      await supabase.from('registros_mercaderia').update({ archivado: true }).eq('id', reg.id)
                      setRegistros(prev => prev.map(r => r.id === reg.id ? { ...r, archivado: true } : r))
                      if (registroActivo?.id === reg.id) setRegistroActivo(null)
                    }} title="Archiva el registro (no borra nada) — se puede recuperar desde Archivados"
                      style={{ padding: '6px 10px', fontSize: 12, background: S.bg, border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                      📁 Archivar
                    </button>
                    <button onClick={async () => {
                      // Este SÍ borra todo, incluida la cosecha — para cuando algo
                      // se cargó mal de entrada y hay que empezar de cero con un
                      // registro nuevo, sin dejar el "Disponible para vender" con
                      // un número que en realidad nunca correspondió.
                      if (!confirm(`¿Eliminar TODO lo de "${reg.campo}"? Esto borra el registro, los ${(descargasReg[reg.id]||[]).length} viajes, Y la cosecha vinculada (baja el "Disponible para vender"). Usalo solo si algo se cargó mal y vas a volver a empezar — si la cosecha está bien y solo querés dejar de ver el detalle de viajes, usá "Archivar" en vez de este.`)) return
                      await supabase.from('descargas_mercaderia').delete().eq('registro_id', reg.id)
                      if (reg.cosecha_id) await supabase.from('cosechas').delete().eq('id', reg.cosecha_id)
                      if (reg.cosecha_id_acopio) await supabase.from('cosechas').delete().eq('id', reg.cosecha_id_acopio)
                      await supabase.from('registros_mercaderia').delete().eq('id', reg.id)
                      setRegistros(prev => prev.filter(r => r.id !== reg.id))
                      if (registroActivo?.id === reg.id) setRegistroActivo(null)
                    }} title="Borra todo, incluida la cosecha — para corregir algo cargado mal"
                      style={{ padding: '6px 10px', fontSize: 12, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 6, cursor: 'pointer' }}>
                      🗑
                    </button>
                  </div>
                </div>
                {isActivo && (
                  <div style={{ borderTop: `1px solid ${S.border}`, padding: '1rem', background: S.bg }}>
                    {desc.length > 0 && (
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, marginBottom: '1rem' }}>
                        <thead><tr>{['Fecha', 'Tipo', 'Patente/Detalle', 'Destino', 'Kg'].map(h => <th key={h} style={{ padding: '6px 10px', textAlign: 'left', fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>)}</tr></thead>
                        <tbody>
                          {desc.map(d => (
                            <tr key={d.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                              <td style={{ padding: '7px 10px', fontFamily: 'monospace', color: S.muted }}>{d.fecha ? new Date(d.fecha+'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : '—'}</td>
                              <td style={{ padding: '7px 10px' }}><span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: d.tipo === 'camion' ? S.accentLight : d.tipo === 'bolsa' ? S.greenLight : S.amberLight, color: d.tipo === 'camion' ? S.accent : d.tipo === 'bolsa' ? S.green : S.amber }}>{d.tipo === 'camion' ? '🚛 Camión' : d.tipo === 'bolsa' ? '🌾 Bolsa' : '📦 Otro'}</span></td>
                              <td style={{ padding: '7px 10px', color: S.muted, fontFamily: 'monospace' }}>{d.patente || d.observaciones || '—'}</td>
                              <td style={{ padding: '7px 10px' }}>
                                {d.tipo === 'camion' && reg.es_propio ? (
                                  <select value={d.destino || ''} onChange={async e => {
                                    const nuevo = e.target.value
                                    if (!nuevo || nuevo === d.destino) return
                                    const { error } = await cambiarDestinoDescarga(reg, d, nuevo, campos)
                                    if (error) { alert('No se pudo cambiar el destino: ' + error.message); return }
                                    await cargar()
                                    await cargarDescargasReg(reg.id)
                                  }} style={{ fontSize: 12, padding: '3px 6px', border: `1px solid ${d.destino ? S.border : S.amber}`, borderRadius: 4, background: d.destino ? S.surface : S.amberLight, color: S.text }}>
                                    <option value="">⚠ Sin destino</option>
                                    <option value="acopio">🏭 Acopio</option>
                                    <option value="bolsa_propia">🎒 Silo bolsa propio</option>
                                  </select>
                                ) : <span style={{ color: S.hint, fontSize: 12 }}>{d.destino === 'acopio' ? '🏭 Acopio' : d.destino === 'bolsa_propia' ? '🎒 Bolsa propia' : '—'}</span>}
                              </td>
                              <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontWeight: 700 }}>{(d.kg || 0).toLocaleString('es-AR')} kg</td>
                              <td style={{ padding: '7px 10px' }}>
                                <button onClick={async () => {
                                  if (!confirm('¿Eliminar esta descarga?')) return
                                  await supabase.from('descargas_mercaderia').delete().eq('id', d.id)
                                  if (reg.cosecha_id) {
                                    const { data: cos } = await supabase.from('cosechas').select('kg_totales').eq('id', reg.cosecha_id).single()
                                    await supabase.from('cosechas').update({ kg_totales: Math.max(0, (parseFloat(cos?.kg_totales) || 0) - (d.kg || 0)) }).eq('id', reg.cosecha_id)
                                  }
                                  await cargarDescargasReg(reg.id)
                                }} style={{ padding: '3px 7px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 4, cursor: 'pointer' }}>🗑</button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr style={{ background: S.accentLight }}>
                            <td colSpan={4} style={{ padding: '8px 10px', fontWeight: 600, fontSize: 12 }}>
                              {kgCamion > 0 && `🚛 ${kgCamion.toLocaleString('es-AR')} kg`}
                              {kgCamion > 0 && kgBolsa > 0 && ' · '}
                              {kgBolsa > 0 && `🌾 ${kgBolsa.toLocaleString('es-AR')} kg`}
                              {kgOtro > 0 && ` · 📦 ${kgOtro.toLocaleString('es-AR')} kg`}
                            </td>
                            <td style={{ padding: '8px 10px', fontFamily: 'monospace', fontWeight: 700, color: S.accent }}>{kgTotal.toLocaleString('es-AR')} kg</td>
                          </tr>
                        </tfoot>
                      </table>
                    )}
                    {reg.es_propio && desc.length > 0 && (() => {
                      // Antes era un campo de texto libre para filtrar — el
                      // riesgo era que un typeo distinto (Wally vs Waly) no
                      // coincidiera y ese viaje quedara afuera sin darse
                      // cuenta. Ahora se elige de una lista con lo que ya
                      // está cargado, así no hace falta escribirlo de nuevo.
                      const patentesUnicas = [...new Set(desc.map(d => (d.patente || '').trim()).filter(Boolean))].sort()
                      const descFiltrados = filtroTransporte ? desc.filter(d => (d.patente || '').trim() === filtroTransporte) : []
                      const kgFiltrado = descFiltrados.reduce((s, d) => s + (d.kg || 0), 0)
                      const precioTonNum = parseFloat(precioTonTransporte) || 0
                      const totalFlete = (kgFiltrado / 1000) * precioTonNum
                      return (
                        <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem', marginBottom: '1rem' }}>
                          <div style={{ fontSize: 12, fontWeight: 700, color: S.text, marginBottom: 8 }}>🚛 Liquidar transporte</div>
                          <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                            <select value={filtroTransporte} onChange={e => setFiltroTransporte(e.target.value)} style={{ ...inp, maxWidth: 200 }}>
                              <option value="">— Elegí patente/chofer —</option>
                              {patentesUnicas.map(p => <option key={p} value={p}>{p}</option>)}
                            </select>
                            <input type="number" value={precioTonTransporte} onChange={e => setPrecioTonTransporte(e.target.value)} placeholder="$/tonelada" style={{ ...inpMono, maxWidth: 150 }} />
                          </div>
                          {filtroTransporte && (
                            descFiltrados.length === 0 ? (
                              <div style={{ fontSize: 12, color: S.hint }}>Ningún camión coincide con "{filtroTransporte}".</div>
                            ) : (
                              <>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, marginBottom: 10 }}>
                                  <thead><tr>{['Fecha', 'Patente', 'Kg'].map(h => <th key={h} style={{ padding: '5px 8px', textAlign: 'left', fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>)}</tr></thead>
                                  <tbody>
                                    {descFiltrados.map(d => (
                                      <tr key={d.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                                        <td style={{ padding: '5px 8px', fontFamily: 'monospace', color: S.muted }}>{d.fecha ? new Date(d.fecha+'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : '—'}</td>
                                        <td style={{ padding: '5px 8px', fontFamily: 'monospace' }}>{d.patente || '—'}</td>
                                        <td style={{ padding: '5px 8px', fontFamily: 'monospace', fontWeight: 600 }}>{(d.kg || 0).toLocaleString('es-AR')} kg</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: S.bg, borderRadius: 6, padding: '10px 12px' }}>
                                  <div style={{ fontSize: 12 }}>
                                    <strong>{descFiltrados.length}</strong> viaje{descFiltrados.length !== 1 ? 's' : ''} · <strong>{(kgFiltrado / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn</strong>
                                    {precioTonNum > 0 && <span> · Total: <strong style={{ color: S.accent }}>${totalFlete.toLocaleString('es-AR', { maximumFractionDigits: 0 })}</strong></span>}
                                  </div>
                                  <button onClick={() => {
                                    const win = window.open('', '_blank')
                                    win.document.write(`<!DOCTYPE html><html><head><title>Liquidación de flete — ${filtroTransporte}</title><style>body{font-family:'IBM Plex Sans',sans-serif;padding:2rem;font-size:13px;color:#1A1916}h2{margin-bottom:.25rem}p{color:#6B6760;margin-bottom:1.5rem;font-size:12px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #E2DDD6;padding:8px 12px;text-align:left}th{background:#F7F5F0;font-weight:600;font-size:11px;text-transform:uppercase}tfoot tr{background:#E8F4EB;font-weight:700}.resumen{margin-top:1.5rem;padding:1rem;background:#F7F5F0;border-radius:8px}@media print{button{display:none}}</style></head><body>
                                      <h2>Liquidación de flete — ${filtroTransporte}</h2>
                                      <p>Campo: ${reg.campo}${reg.nro_lote ? ' — ' + reg.nro_lote : ''} · ${reg.cultivo || ''} · Emitido ${new Date().toLocaleDateString('es-AR')}</p>
                                      <table><thead><tr><th>Fecha</th><th>Patente</th><th>Kg</th></tr></thead><tbody>
                                        ${descFiltrados.map(d => `<tr><td>${d.fecha ? new Date(d.fecha+'T12:00:00').toLocaleDateString('es-AR') : '—'}</td><td>${d.patente || '—'}</td><td>${(d.kg || 0).toLocaleString('es-AR')} kg</td></tr>`).join('')}
                                      </tbody><tfoot><tr><td colspan="2">Total</td><td>${kgFiltrado.toLocaleString('es-AR')} kg (${(kgFiltrado/1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn)</td></tr></tfoot></table>
                                      <div class="resumen">
                                        <div>Precio por tonelada: <strong>$${precioTonNum.toLocaleString('es-AR')}</strong></div>
                                        <div style="font-size:18px;margin-top:6px;">Total a pagar: <strong>$${totalFlete.toLocaleString('es-AR', { maximumFractionDigits: 0 })}</strong></div>
                                      </div>
                                      <button onclick="window.print()" style="margin-top:2rem;padding:10px 20px;font-size:14px;cursor:pointer;">🖨️ Imprimir</button>
                                    </body></html>`)
                                    win.document.close()
                                  }} style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                                    🖨️ Imprimir resumen
                                  </button>
                                </div>
                              </>
                            )
                          )}
                        </div>
                      )
                    })()}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr auto', gap: 8, alignItems: 'flex-end' }}>
                      <div>
                        <Lbl>Tipo</Lbl>
                        <select value={formDescargaReg.tipo} onChange={e => setFormDescargaReg({ ...formDescargaReg, tipo: e.target.value })} style={inp}>
                          <option value="camion">🚛 Camión</option>
                          <option value="bolsa">🌾 Bolsa</option>
                          <option value="otro">📦 Otro</option>
                        </select>
                      </div>
                      <div>
                        <Lbl>{formDescargaReg.tipo === 'camion' ? 'Patente / Chofer' : 'Detalle'}</Lbl>
                        <input type="text" value={formDescargaReg.tipo === 'camion' ? formDescargaReg.patente : formDescargaReg.observaciones}
                          onChange={e => setFormDescargaReg({ ...formDescargaReg, [formDescargaReg.tipo === 'camion' ? 'patente' : 'observaciones']: formDescargaReg.tipo === 'camion' ? e.target.value.toUpperCase() : e.target.value })}
                          placeholder={formDescargaReg.tipo === 'camion' ? 'ej. ABC 123 o Wally' : 'ej. Bolsa 8'}
                          list={formDescargaReg.tipo === 'camion' ? 'patentes-sugeridas' : undefined}
                          style={inp} />
                        {formDescargaReg.tipo === 'camion' && (
                          <datalist id="patentes-sugeridas">
                            {patentesConocidas.map(p => <option key={p} value={p} />)}
                          </datalist>
                        )}
                      </div>
                      {formDescargaReg.tipo === 'camion' && reg.es_propio && (
                        <div>
                          <Lbl>¿A dónde va? *</Lbl>
                          <select value={formDescargaReg.destino} onChange={e => setFormDescargaReg({ ...formDescargaReg, destino: e.target.value })} style={inp}>
                            <option value="">— Elegir —</option>
                            <option value="acopio">🏭 Acopio</option>
                            <option value="bolsa_propia">🎒 Silo bolsa propio</option>
                          </select>
                        </div>
                      )}
                      <div><Lbl>Kg *</Lbl><input type="number" value={formDescargaReg.kg} onChange={e => setFormDescargaReg({ ...formDescargaReg, kg: e.target.value })} placeholder="ej. 28500" style={inpMono} /></div>
                      <div><Lbl>Fecha</Lbl><input type="date" value={formDescargaReg.fecha} onChange={e => setFormDescargaReg({ ...formDescargaReg, fecha: e.target.value })} style={inp} /></div>
                      <button onClick={async () => {
                        if (!formDescargaReg.kg) { alert('Ingresá los kg'); return }
                        if (formDescargaReg.tipo === 'camion' && reg.es_propio && !formDescargaReg.destino) { alert('¿A dónde va este camión — acopio o silo bolsa propio?'); return }
                        setGuardandoDescargaReg(true)
                        const kgNum = parseFloat(formDescargaReg.kg)
                        const destino = formDescargaReg.tipo === 'camion' ? formDescargaReg.destino : 'bolsa_propia'
                        await supabase.from('descargas_mercaderia').insert({ registro_id: reg.id, fecha: formDescargaReg.fecha, tipo: formDescargaReg.tipo, patente: formDescargaReg.tipo === 'camion' ? (formDescargaReg.patente.trim() || null) : null, kg: kgNum, destino: formDescargaReg.tipo === 'camion' ? destino : null, observaciones: formDescargaReg.tipo !== 'camion' ? (formDescargaReg.observaciones || null) : null, registrado_por: usuario?.id })
                        // Si el registro es de campo propio, se suma a la cosecha que
                        // corresponda según el destino — se crea sola la primera vez.
                        if (reg.es_propio) {
                          const { id: cosechaId, error: errCos } = await obtenerOCrearCosecha(reg, destino, campos)
                          if (errCos) { alert('Error al preparar la cosecha: ' + errCos.message); setGuardandoDescargaReg(false); return }
                          const { data: cos } = await supabase.from('cosechas').select('kg_totales').eq('id', cosechaId).single()
                          await supabase.from('cosechas').update({ kg_totales: (parseFloat(cos?.kg_totales) || 0) + kgNum }).eq('id', cosechaId)
                          await cargar()
                        }
                        setFormDescargaReg({ tipo: 'camion', patente: '', kg: '', observaciones: '', fecha: hoyLocal(), destino: '' })
                        setGuardandoDescargaReg(false)
                        await cargarDescargasReg(reg.id)
                      }} disabled={guardandoDescargaReg}
                        style={{ padding: '9px 14px', fontSize: 12, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                        {guardandoDescargaReg ? '...' : '+ Registrar'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}

          {/* Carpeta de archivados — no se borró nada, solo dejaron de verse
              en la lista principal. Se pueden recuperar (Desarchivar) o
              borrar del todo desde acá. */}
          {registros.filter(reg => reg.archivado).length > 0 && (
            <div style={{ marginTop: '1.5rem', border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
              <div onClick={() => setMostrarArchivadosM(!mostrarArchivadosM)}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', background: S.bg, cursor: 'pointer' }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: S.muted }}>📁 Archivados ({registros.filter(reg => reg.archivado).length})</span>
                <span style={{ fontSize: 12, color: S.hint }}>{mostrarArchivadosM ? '▲ ocultar' : '▼ ver'}</span>
              </div>
              {mostrarArchivadosM && (
                <div>
                  {registros.filter(reg => reg.archivado).map(reg => {
                    const descArch = descargasReg[reg.id] || []
                    const kgArch = descArch.reduce((a, d) => a + (d.kg || 0), 0)
                    return (
                      <div key={reg.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 16px', borderTop: `1px solid ${S.border}` }}>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{reg.campo}{reg.nro_lote ? ` · ${reg.nro_lote}` : ''} — {reg.cultivo || ''}</div>
                          <div style={{ fontSize: 11, color: S.muted }}>{descArch.length} viaje{descArch.length !== 1 ? 's' : ''} · {(kgArch / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn</div>
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button onClick={async () => {
                            await supabase.from('registros_mercaderia').update({ archivado: false }).eq('id', reg.id)
                            setRegistros(prev => prev.map(r => r.id === reg.id ? { ...r, archivado: false } : r))
                          }} style={{ padding: '5px 10px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>
                            ↩️ Desarchivar
                          </button>
                          <button onClick={async () => {
                            if (!confirm(`¿Eliminar TODO lo de "${reg.campo}"? Esto borra el registro, los ${descArch.length} viajes, Y la cosecha vinculada (baja el "Disponible para vender"). No se puede deshacer.`)) return
                            await supabase.from('descargas_mercaderia').delete().eq('registro_id', reg.id)
                            if (reg.cosecha_id) await supabase.from('cosechas').delete().eq('id', reg.cosecha_id)
                            if (reg.cosecha_id_acopio) await supabase.from('cosechas').delete().eq('id', reg.cosecha_id_acopio)
                            await supabase.from('registros_mercaderia').delete().eq('id', reg.id)
                            setRegistros(prev => prev.filter(r => r.id !== reg.id))
                          }} style={{ padding: '5px 10px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>
                            🗑
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
