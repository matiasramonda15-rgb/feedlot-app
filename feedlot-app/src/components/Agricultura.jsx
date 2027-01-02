import React, { useState, useEffect } from 'react'
import { supabase } from '../supabase'
import { hoyLocal, fechaLocal } from '../shared/dateUtils'
import { Loader } from './UI'
import { abrirReciboDoble, siguienteNumeroRecibo } from '../shared/reciboLogic'
import { PAGO_INIT, ListaPagos } from './PagoFormulario'
import { ChecklistComprasPendientes, pagarComprasPendientes } from './comprasPendientesLogic'
import { registrarPagos, unirIds, mensajeErrorPago, validarDeshacerGasto, revertirPagoDeGasto } from '../shared/pagosLogic'
import SelectBuscable from './SelectBuscable'
import PresupuestoCampana from './PresupuestoCampana'
import GranosUbicaciones from './GranosUbicaciones'
import PlanTanques from './PlanTanques'
import { muestraRayada } from '../shared/hojaTanques'
import MapasCampos, { BotonMapa, mapaPintadoDataURL } from './MapasCampos'
import { useBorrador } from '../shared/useBorrador'
import { sincronizarFechaSiembra } from '../shared/serviciosLogic'
import { confirmarSiHayOrdenParecida } from '../shared/ordenesDuplicadas'
import { opcionesUnidades, unidadMarcada, toggleUnidad } from '../shared/unidadesProductivas'
import { pedirRemitoRetiro, confirmarRemitoNuevo } from '../shared/retiroRemito'
import { FORMULACIONES, ordenarPorCarga, infoFormulacion, adivinarFormulacion } from '../shared/ordenCarga'

const S = {
  bg: '#F7F5F0', surface: '#fff', border: '#E2DDD6',
  text: '#1A1916', muted: '#6B6760', hint: '#9E9A94',
  accent: '#1A3D6B', accentLight: '#E8EFF8',
  green: '#1E5C2E', greenLight: '#E8F4EB',
  amber: '#7A4500', amberLight: '#FDF0E0',
  red: '#7A1A1A', redLight: '#FDF0F0',
  purple: '#3D1A6B', purpleLight: '#F0EAFB',
}

const inputStyle = { width: '100%', padding: '9px 12px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 13, background: S.surface, boxSizing: 'border-box', fontFamily: "'IBM Plex Sans', sans-serif", color: S.text }

// Hectáreas que se TRABAJAN en un campo o lote (órdenes, siembra). Si no se
// cargó un valor propio, son las del contrato. Las del contrato
// (superficie_ha) se siguen usando solo para el alquiler.
const haTrabajables = x => x ? (parseFloat(x.superficie_trabajable_ha) || parseFloat(x.superficie_ha) || 0) : 0

// Dólar del día de una operación. Si se deja vacío, se usa la cotización
// general de Agricultura (la que se actualiza en Stock), que se muestra como
// sugerencia. Sirve para ver costos y resultados en USD.
// "3 bidones + 5 L": una cantidad expresada en la presentación del producto
// (si se cargó en Stock: ej. bidón de 20 L).
function enPresentaciones(cant, item) {
  const p = parseFloat(item?.presentacion_cant)
  const q = parseFloat(cant)
  if (!p || !q || q <= 0) return ''
  const enteros = Math.floor(q / p + 1e-9)
  const resto = Math.round((q - enteros * p) * 100) / 100
  const nombre = item.presentacion_nombre || 'envase'
  const plural = n => n === 1 ? nombre : (nombre.endsWith('s') ? nombre : /ón$/.test(nombre) ? nombre.replace(/ón$/, 'ones') : nombre + (/[aeiou]$/i.test(nombre) ? 's' : 'es'))
  const partes = []
  if (enteros) partes.push(`${enteros} ${plural(enteros)}`)
  if (resto) partes.push(`${resto.toLocaleString('es-AR')} ${item.unidad || ''}`.trim())
  return partes.join(' + ')
}

// "bidón 20 L", "bolsa 10 kg", "caja 60 dosis" — para mostrar junto al
// nombre del producto en las órdenes y dosificar por envase cerrado.
function textoPresentacion(item) {
  const c = parseFloat(item?.presentacion_cant)
  if (!c) return ''
  const u = (item.unidad || '').toLowerCase()
  const ab = u === 'litros' ? 'L' : u === 'kg' ? 'kg' : u
  return `${item.presentacion_nombre || 'envase'} ${c.toLocaleString('es-AR')} ${ab}`.trim()
}
// Botones para llevar el total a envases cerrados (el de abajo y el de
// arriba). Si ya es un número justo de envases, no muestra nada.
function BotonesEnvaseCerrado({ total, item, onSet, C }) {
  const pres = parseFloat(item?.presentacion_cant)
  const q = parseFloat(total)
  if (!pres || !q || q <= 0) return null
  const n = q / pres
  if (Math.abs(n - Math.round(n)) < 0.001) return <div style={{ fontSize: 10, color: C.ok, marginTop: 3 }}>✓ {Math.round(n)} {item.presentacion_nombre || 'envase'}{Math.round(n) !== 1 ? 's' : ''} cerrado{Math.round(n) !== 1 ? 's' : ''}</div>
  const abajo = Math.floor(n), arriba = Math.ceil(n)
  const u = (item.unidad || '').toLowerCase() === 'litros' ? 'L' : (item.unidad || '')
  const nom = k => `${k} ${item.presentacion_nombre || 'envase'}${k !== 1 ? 's' : ''}`
  const btn = { padding: '2px 7px', fontSize: 10, fontWeight: 600, borderRadius: 5, cursor: 'pointer', border: `1px solid ${C.border}`, background: 'transparent', color: C.accent, whiteSpace: 'nowrap' }
  return (
    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 3 }}>
      {abajo >= 1 && <button type="button" onClick={() => onSet(abajo * pres)} style={btn} title="Bajar a envases cerrados">⬇ {nom(abajo)} ({(abajo * pres).toLocaleString('es-AR')} {u})</button>}
      <button type="button" onClick={() => onSet(arriba * pres)} style={btn} title="Subir a envases cerrados">⬆ {nom(arriba)} ({(arriba * pres).toLocaleString('es-AR')} {u})</button>
    </div>
  )
}

// Ingreso SIN IVA de una venta de granos (el total cargado es lo cobrado: con
// IVA y con retenciones descontadas):
//  1) el neto de la liquidación, si se cargó;
//  2) venta interna (al feedlot): no lleva IVA → el total;
//  3) si el precio pactado × kg no es el total, ese precio es el neto;
//  4) si no, el total sin el IVA de granos (10,5%) — estimado.
function netoVentaGrano(v) {
  if (parseFloat(v.neto) > 0) return parseFloat(v.neto)
  const total = parseFloat(v.total) || 0
  if (/ramonda hnos/i.test(v.comprador || '') || /traspaso interno/i.test(v.observaciones || '')) return total
  const pactado = (parseFloat(v.precio_tn) || 0) * (parseFloat(v.kg) || 0) / 1000
  if (pactado > 0 && total > 0 && Math.abs(pactado - total) / total > 0.01) return pactado
  return total / (1 + (parseFloat(v.iva_pct) || 10.5) / 100)
}

function CampoDolar({ value, onChange, sugerido, style, etiqueta = 'Dólar del día $' }) {
  return (
    <div>
      <Label>{etiqueta}</Label>
      <input type="number" value={value || ''} onChange={e => onChange(e.target.value)} placeholder={sugerido ? `${Number(sugerido).toLocaleString('es-AR')} (cotización de Stock)` : 'ej. 1350'} style={style} />
    </div>
  )
}

function Label({ children }) {
  return <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 }}>{children}</div>
}

function Card({ children, titulo, style = {} }) {
  return (
    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, marginBottom: '1rem', overflow: 'hidden', ...style }}>
      {titulo && <div style={{ padding: '1rem 1.25rem', borderBottom: `1px solid ${S.border}`, fontSize: 13, fontWeight: 600 }}>{titulo}</div>}
      <div style={{ padding: '1.25rem' }}>{children}</div>
    </div>
  )
}

const CULTIVOS = ['Soja', 'Maiz', 'Trigo', 'Alfalfa', 'Girasol', 'Sorgo', 'Otro']
// Labores en las que el personal cobra un % aparte (Mano de obra en Servicios)
const LABORES_CON_MANO_OBRA = ['Siembra', 'Cosecha']
const TIPOS_ORDEN = ['Siembra', 'Pulverizacion', 'Fertilizacion', 'Voleo', 'Cosecha', 'Labranza', 'Volteo', 'Rastrillado', 'Confeccion de rollo', 'Confeccion de silo', 'Otro']
// Qué productos del stock se ofrecen según el tipo de orden:
//  - Siembra: semillas y fertilizantes.
//  - Pulverización: todo menos semillas, fertilizantes y silobolsas
//    (herbicidas, insecticidas, fungicidas, coadyuvantes…).
//  - Fertilización: solo fertilizantes.
//  - El resto: todo.
// El producto que ya está elegido en la orden siempre se muestra, aunque
// no sea del tipo (para no perderlo al editar una orden vieja).
const esTipoInsumo = (s, palabra) => (s.tipo || '').toLowerCase().includes(palabra)
function productosParaOrden(stockAgro, tipoOrden, idElegido) {
  const t = (tipoOrden || '').toLowerCase()
  const pasa = s => {
    const semilla = esTipoInsumo(s, 'semilla'), fert = esTipoInsumo(s, 'fertiliz'), silo = esTipoInsumo(s, 'silobolsa')
    if (t === 'siembra') return semilla || fert
    if (t.startsWith('pulveriz')) return !semilla && !fert && !silo
    if (t.startsWith('fertiliz')) return fert
    return true
  }
  return stockAgro.filter(s => pasa(s) || String(s.id) === String(idElegido))
}

// ── Curasemilla automático en las órdenes de siembra ──
// Un curasemilla con "kg de semilla por unidad" cargado (ej. caja de 60 dosis
// para 3.000 kg → 1 dosis = 50 kg) se agrega solo a la orden de siembra:
// toma los kg de semilla (las semillas que se manejan en kg) y calcula
// cuánto curasemilla hace falta. La línea queda marcada auto_cura y se
// recalcula si cambian los kg de semilla; se descuenta del stock igual que
// cualquier otro producto de la orden. Si se borra a mano, no se vuelve a
// agregar en esa orden.
function BloqueWD({ form, setForm, superficie, supProd, C }) {
  if (!(form.tipo || '').toLowerCase().startsWith('pulveriz')) return null
  const activo = form.cobertura_pct !== undefined && form.cobertura_pct !== null && form.cobertura_pct !== ''
  const pct = parseFloat(form.cobertura_pct)
  return (
    <div style={{ background: activo ? C.bgOn : 'transparent', border: `1px ${activo ? 'solid' : 'dashed'} ${activo ? C.accent : C.border}`, borderRadius: 8, padding: '10px 12px', marginBottom: 12 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: activo ? C.accent : C.muted, cursor: 'pointer' }}>
        <input type="checkbox" checked={activo} onChange={e => setForm({ ...form, cobertura_pct: e.target.checked ? '20' : '' })} />
        🎯 Aplicación selectiva (WD / sensores)
      </label>
      {activo && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
          <span style={{ fontSize: 12, color: C.text }}>Se aplica producto en el</span>
          <input type="number" min="1" max="99" value={form.cobertura_pct} onChange={e => setForm({ ...form, cobertura_pct: e.target.value })}
            style={{ width: 70, padding: '6px 8px', border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 14, fontWeight: 700, textAlign: 'center' }} />
          <span style={{ fontSize: 12, color: C.text }}>% de la superficie</span>
          {pct > 0 && pct < 100 && superficie > 0 && (
            <span style={{ fontSize: 12, color: C.accent, fontWeight: 600 }}>
              → productos sobre {(Math.round(supProd * 10) / 10).toLocaleString('es-AR')} ha de {superficie.toLocaleString('es-AR')} ha
            </span>
          )}
          <div style={{ fontSize: 11, color: C.muted, width: '100%' }}>
            La dosis es la del caldo donde se aplica. El trabajo (ha y costo del contratista) va por las {superficie ? superficie.toLocaleString('es-AR') : ''} ha totales. Al confirmar la orden podés corregir con lo que realmente gastó el equipo.
          </div>
        </div>
      )}
    </div>
  )
}

// Aplicación selectiva (WD): factor de superficie con producto (0-1). Solo
// pulverizaciones con un % cargado entre 0 y 100; si no, 1 (toda la superficie).
const coberturaDe = o => {
  const pct = parseFloat(o?.cobertura_pct)
  return (o?.tipo || '').toLowerCase().startsWith('pulveriz') && pct > 0 && pct < 100 ? pct / 100 : 1
}
const esCurasemilla = s => esTipoInsumo(s || {}, 'cura')
const esSemillaEnKg = s => s && esTipoInsumo(s, 'semilla') && !esCurasemilla(s) && (s.unidad || '').toLowerCase() === 'kg'
function kgSemillaDeProductos(productos, stockAgro) {
  return (productos || []).reduce((acc, p) => {
    if (p.auto_cura || p.aporta_contratista) return acc
    const it = stockAgro.find(x => String(x.id) === String(p.id))
    return esSemillaEnKg(it) ? acc + (parseFloat(String(p.total ?? '').replace(',', '.')) || 0) : acc
  }, 0)
}
// Devuelve los productos con la línea de curasemilla al día (o el mismo array
// si no hay nada que cambiar). agregar=false: solo actualiza una línea que ya
// estaba (para la confirmación de una orden emitida).
function sincronizarCurasemilla(productos, stockAgro, superficie, { agregar = true } = {}) {
  const prods = productos || []
  const curas = stockAgro.filter(x => esCurasemilla(x) && parseFloat(x.kg_semilla_por_unidad) > 0)
  const idxAuto = prods.findIndex(p => p.auto_cura)
  if (!curas.length && idxAuto < 0) return prods
  const kgSem = kgSemillaDeProductos(prods, stockAgro)
  if (kgSem <= 0) return idxAuto >= 0 ? prods.filter((_, i) => i !== idxAuto) : prods
  if (idxAuto < 0 && !agregar) return prods
  const curaId = idxAuto >= 0 && prods[idxAuto].id ? prods[idxAuto].id : String((curas.find(c => parseFloat(c.cantidad) > 0) || curas[0]).id)
  const cura = stockAgro.find(x => String(x.id) === String(curaId))
  const factor = parseFloat(cura?.kg_semilla_por_unidad) || parseFloat(curas[0]?.kg_semilla_por_unidad)
  if (!factor) return prods
  const tot = Math.round(kgSem / factor * 100) / 100
  const total = String(tot)
  if (idxAuto >= 0 && String(prods[idxAuto].id) === String(curaId) && prods[idxAuto].total === total) return prods
  const ha = parseFloat(superficie) || 0
  const linea = {
    ...(idxAuto >= 0 ? prods[idxAuto] : {}),
    id: String(curaId), unidad: cura?.unidad || '', total,
    dosis: ha ? String(Math.round(tot / ha * 10000) / 10000) : '', dosis_exacta: ha ? tot / ha : null,
    ancla: 'total', auto_cura: true,
  }
  return idxAuto >= 0 ? prods.map((p, i) => i === idxAuto ? linea : p) : [...prods, linea]
}

export default function Agricultura({ usuario, mobile, nav, soloAlfalfa }) {
  const [pantAgroM, setPantAgroM] = useState('home')
  const [ordenExpandidaM, setOrdenExpandidaM] = useState(null)
  const [tab, setTab] = useState(soloAlfalfa ? 'ordenes' : 'campos')
  const [loading, setLoading] = useState(true)

  // Data
  const [campos, setCampos] = useState([])
  const [campanas, setCampanas] = useState([])
  const [planes, setPlanes] = useState([])
  const [ordenes, setOrdenes] = useState([])
  const [cosechas, setCosechas] = useState([])
  const [ventasGranos, setVentasGranos] = useState([])
  const [gastosAgro, setGastosAgro] = useState([])
  const [stockAgro, setStockAgro] = useState([])
  const [ingresosAgro, setIngresosAgro] = useState([])
  const [contactos, setContactos] = useState([])
  const [cotizacionDolar, setCotizacionDolar] = useState(1000)
  const [stockInsumosAlim, setStockInsumosAlim] = useState([])

  // UI states
  const [showForm, setShowForm] = useState(false)
  const [editando, setEditando] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [campanaActiva, setCampanaActiva] = useState(null)

  useEffect(() => { cargar() }, [])

  async function cargar() {
    setLoading(true)
    const [
      { data: c }, { data: ca }, { data: pl }, { data: or },
      { data: co }, { data: vg }, { data: ga }, { data: sa },
      { data: ia }, { data: ct }, { data: cfg }, { data: stIns }
    ] = await Promise.all([
      supabase.from('campos').select('*, lotes_agricolas(*)').order('nombre'),
      supabase.from('campanas').select('*').order('año_inicio', { ascending: false }),
      supabase.from('plan_cultivos').select('*, campos(nombre), lotes_agricolas(numero), campanas(nombre)').order('creado_en', { ascending: false }),
      supabase.from('ordenes_trabajo').select('*, campos(nombre, superficie_ha, imagen_url, lotes_agricolas(id, numero, superficie_ha, imagen_url)), campanas(nombre)').order('fecha', { ascending: false }),
      supabase.from('cosechas').select('*, campos(nombre), campanas(nombre)').order('fecha', { ascending: false }),
      supabase.from('ventas_granos').select('*').order('fecha', { ascending: false }),
      supabase.from('gastos_generales').select('*, campos(nombre), campanas(nombre)').eq('actividad', 'Agricultura').order('fecha', { ascending: false }),
      supabase.from('stock_agro').select('*').order('insumo'),
      supabase.from('compras_insumos').select('*').eq('insumo_tipo', 'agro').order('fecha', { ascending: false }).limit(200),
      supabase.from('contactos').select('id, nombre, cuit, iva, localidad, cbu').eq('activo', true).order('nombre'),
      supabase.from('configuracion').select('clave, valor').eq('clave', 'cotizacion_dolar_agro'),
      supabase.from('stock_insumos').select('id, insumo, unidad, precio_referencia').order('insumo'),
    ])
    setCampos(c || [])
    setCampanas(ca || [])
    setPlanes(pl || [])
    setOrdenes(or || [])
    setCosechas(co || [])
    setVentasGranos(vg || [])
    setGastosAgro(ga || [])
    setStockAgro(sa || [])
    setIngresosAgro(ia || [])
    setContactos(ct || [])
    setCotizacionDolar(parseFloat(cfg?.[0]?.valor) || 1000)
    setStockInsumosAlim(stIns || [])
    // Si hay más de una campaña activa a la vez (algo normal, por ejemplo trigo
    // sin cosechar de la anterior + algo recién sembrado de la nueva), se usa
    // la más nueva como "la" campaña activa por defecto para cargar datos —
    // las demás siguen accesibles igual desde la lista de campañas.
    const activas = (ca || []).filter(c => c.activa).sort((a, b) => (b.año_inicio || 0) - (a.año_inicio || 0))
    if (activas.length > 0) setCampanaActiva(activas[0])
    setLoading(false)
  }

  if (loading) return <Loader />

  // ── MODO CELULAR ──
  if (mobile) {
    if (pantAgroM === 'orden') {
      return <TabOrdenes ordenes={ordenes} campos={campos} campanas={campanas} campanaActiva={campanaActiva} stockAgro={stockAgro} cargar={cargar} contactos={contactos} usuario={usuario} planes={planes} cotizacionDolar={cotizacionDolar} mobile={true} nav={() => setPantAgroM('home')} />
    }
    if (pantAgroM === 'mapas') {
      const CMm = { bg: '#1A2E1A', surface: '#243324', border: '#3A4F3A', text: '#E8F0E8', muted: '#8FA88F', hint: '#6F876F', accent: '#7EC87E', accentLight: '#2E4A2E', green: '#2E7D32', red: '#F08080', redLight: '#3D2020' }
      const inpMm = { width: '100%', background: '#2E3F2E', border: `1px solid ${CMm.border}`, borderRadius: 8, padding: '10px 12px', fontSize: 16, color: CMm.text, boxSizing: 'border-box' }
      const LabelMm = ({ children }) => <div style={{ fontSize: 11, fontWeight: 600, color: CMm.muted, textTransform: 'uppercase', marginBottom: 4 }}>{children}</div>
      return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: CMm.bg, color: CMm.text, fontFamily: "'IBM Plex Sans', sans-serif" }}>
          <div style={{ background: CMm.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${CMm.border}` }}>
            <button onClick={() => setPantAgroM('home')} style={{ background: 'none', border: 'none', color: CMm.accent, fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>
            <div style={{ fontSize: 15, fontWeight: 600 }}>Mapas de los campos</div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
            <MapasCampos campos={campos} S={CMm} Label={LabelMm} inputStyle={inpMm} usuario={usuario} />
          </div>
        </div>
      )
    }
    if (pantAgroM === 'tanques') {
      // Plan de tanques en el celular (mismo cálculo que en la PC), con
      // colores oscuros y para ir tildando cada tanque en el campo.
      const CMt = { bg: '#1A2E1A', surface: '#243324', surface2: '#2E3F2E', border: '#3A4F3A', text: '#E8F0E8', muted: '#8FA88F', hint: '#6F876F', accent: '#7EC87E', accentLight: '#2E4A2E', amber: '#F0B45A', amberLight: '#3D3320', green: '#7EC87E' }
      const inpM = { width: '100%', background: CMt.surface2, border: `1px solid ${CMt.border}`, borderRadius: 8, padding: '10px 12px', fontSize: 16, color: CMt.text, boxSizing: 'border-box' }
      const LabelM = ({ children }) => <div style={{ fontSize: 11, fontWeight: 600, color: CMt.muted, textTransform: 'uppercase', marginBottom: 4 }}>{children}</div>
      return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: CMt.bg, color: CMt.text, fontFamily: "'IBM Plex Sans', sans-serif" }}>
          <div style={{ background: CMt.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${CMt.border}` }}>
            <button onClick={() => setPantAgroM('home')} style={{ background: 'none', border: 'none', color: CMt.green, fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>
            <div style={{ fontSize: 15, fontWeight: 600 }}>Plan de tanques</div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
            <PlanTanques mobile ordenes={ordenes} campos={campos} stockAgro={stockAgro} contactos={contactos} onCambio={cargar} S={CMt} Label={LabelM} inputStyle={inpM} onCerrar={() => setPantAgroM('home')} />
          </div>
        </div>
      )
    }
    if (pantAgroM === 'stock') {
      return <TabStockAgro stock={stockAgro} ingresos={ingresosAgro} contactos={contactos} cargar={cargar} usuario={usuario} ordenes={ordenes} mobile={true} nav={() => setPantAgroM('home')} cotizacionDolar={cotizacionDolar} />
    }
    const CM = { bg: '#1A2E1A', surface: '#243324', border: '#3A4F3A', text: '#E8F0E8', muted: '#8FA88F', green: '#7EC87E', sans: "'IBM Plex Sans', sans-serif" }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: CM.bg, color: CM.text, fontFamily: CM.sans }}>
        <div style={{ background: CM.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${CM.border}` }}>
          <button onClick={() => nav && nav('home')} style={{ background: 'none', border: 'none', color: CM.green, fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>
          <div style={{ fontSize: 15, fontWeight: 600 }}>Agricultura</div>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
          <button onClick={() => setPantAgroM('orden')}
            style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 12, padding: '1.1rem', marginBottom: '.85rem', textAlign: 'left', cursor: 'pointer' }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: CM.text, marginBottom: 4 }}>📋 Nueva orden de trabajo</div>
            <div style={{ fontSize: 12, color: CM.muted }}>Siembra, pulverización, cosecha, etc. — con insumos por hectárea</div>
          </button>
          <button onClick={() => setPantAgroM('tanques')}
            style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 12, padding: '1.1rem', marginBottom: '.85rem', textAlign: 'left', cursor: 'pointer' }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: CM.text, marginBottom: 4 }}>🚜 Plan de tanques</div>
            <div style={{ fontSize: 12, color: CM.muted }}>Órdenes con la misma mezcla, tanque por tanque, para el pulverizador</div>
          </button>
          <button onClick={() => setPantAgroM('mapas')}
            style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 12, padding: '1.1rem', marginBottom: '.85rem', textAlign: 'left', cursor: 'pointer' }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: CM.text, marginBottom: 4 }}>🗺 Mapas de los campos</div>
            <div style={{ fontSize: 12, color: CM.muted }}>Planos con los lotes, para no equivocarse de lote</div>
          </button>
          <button onClick={() => setPantAgroM('stock')}
            style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 12, padding: '1.1rem', textAlign: 'left', cursor: 'pointer' }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: CM.text, marginBottom: 4 }}>📦 Stock de insumos</div>
            <div style={{ fontSize: 12, color: CM.muted }}>Ver cantidades disponibles (solo lectura)</div>
          </button>

          <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', letterSpacing: '.05em', margin: '1.25rem 0 .65rem' }}>Últimas órdenes de trabajo</div>
          {ordenes.length === 0 && <div style={{ fontSize: 13, color: CM.muted, textAlign: 'center', padding: '1rem' }}>Todavía no hay órdenes cargadas.</div>}
          {/* Primero las emitidas (sin hacer), después las últimas hechas */}
          {[...ordenes.filter(o => o.estado === 'emitida'), ...ordenes.filter(o => o.estado !== 'emitida').slice(0, 6)].map(o => {
            const loteO = o.campos?.lotes_agricolas?.find(l => l.id === o.lote_id)
            const sinHacer = o.estado === 'emitida'
            const expandida = ordenExpandidaM === o.id
            return (
              <div key={o.id} style={{ background: CM.surface, border: `1px solid ${expandida ? CM.green : CM.border}`, borderRadius: 10, padding: '.8rem', marginBottom: 8, cursor: 'pointer' }}
                onClick={() => setOrdenExpandidaM(expandida ? null : o.id)}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{o.tipo} — {o.campos?.nombre || '—'}{loteO ? ` · Lote ${loteO.numero}` : ''}</div>
                    <div style={{ fontSize: 11, color: CM.muted, marginTop: 2 }}>
                      {o.fecha ? new Date(o.fecha + 'T12:00:00').toLocaleDateString('es-AR') : '—'}
                      {o.superficie_ha_real ? ` · ${o.superficie_ha_real} ha` : ''}
                      {!o.es_propia && o.proveedor ? ` · ${o.proveedor}` : ''}
                    </div>
                  </div>
                  {/* Estado del TRABAJO (antes mostraba el estado de pago y las ya hechas
                      figuraban como "Pendiente" mientras no se le pagara al contratista) */}
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 4, background: sinHacer ? '#3D2A00' : '#1A3D26', color: sinHacer ? '#F5C97A' : CM.green }}>
                      {sinHacer ? '📝 Sin hacer' : '✓ Hecha'}
                    </span>
                    {!sinHacer && !o.es_propia && o.estado_pago !== 'pagado' && <div style={{ fontSize: 10, color: CM.muted, marginTop: 3 }}>a pagar</div>}
                  </div>
                </div>
                {expandida && (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${CM.border}` }} onClick={e => e.stopPropagation()}>
                    {o.observaciones && <div style={{ fontSize: 12, color: CM.muted, marginBottom: 8 }}>Obs: {o.observaciones}</div>}
                    <div style={{ fontSize: 10, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 6 }}>Insumos aplicados</div>
                    {(!o.productos || o.productos.length === 0) ? (
                      <div style={{ fontSize: 12, color: CM.muted }}>Sin insumos cargados en esta orden.</div>
                    ) : o.productos.map((p, pi) => {
                      const item = stockAgro.find(s => s.id === parseInt(p.id))
                      const total = totalProducto(p, o.superficie_ha_real)
                      const dosisV = dosisProducto(p, o.superficie_ha_real)
                      return (
                        <div key={pi} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '4px 0' }}>
                          <span>{item?.insumo || '— insumo no encontrado —'}</span>
                          <span style={{ fontFamily: 'monospace', color: CM.green }}>{fmtDosis(dosisV)} {item?.unidad || p.unidad}/ha{total ? ` · ${fmtCant(total)} ${item?.unidad || p.unidad} total` : ''}</span>
                        </div>
                      )
                    })}
                    {o.costo_total && <div style={{ fontSize: 12, color: CM.muted, marginTop: 8 }}>Costo: ${(o.costo_total).toLocaleString('es-AR')}</div>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const TABS_TODAS = [
    { key: 'campos', label: 'Campos' },
    { key: 'arriendos', label: 'Arriendos' },
    { key: 'campanas', label: 'Campaña' },
    { key: 'ordenes', label: 'Órdenes de trabajo' },
    { key: 'mapas', label: '🗺 Mapas' },
    { key: 'cosechas', label: 'Cosechas' },
    { key: 'ventas', label: 'Ventas de granos' },
    { key: 'granos', label: '🌾 Granos' },
    { key: 'gastos', label: 'Gastos' },
    { key: 'stock', label: 'Stock general' },
    { key: 'presupuesto', label: '📋 Presupuesto' },
    { key: 'rentabilidad', label: '📊 Rentabilidad por lote' },
    { key: 'lluvias', label: '🌧️ Lluvias' },
  ]
  // En modo Alfalfa solo interesan las labores (Volteo/Rastrillado/
  // Confección de rollo) y el traspaso de rollo al Feedlot — el resto de
  // las pestañas son sobre granos/cultivos, no aportan nada acá.
  const TABS = soloAlfalfa
    ? TABS_TODAS.filter(t => ['ordenes', 'ventas'].includes(t.key)).map(t => t.key === 'ventas' ? { ...t, label: 'Rollos → Feedlot' } : t)
    : TABS_TODAS

  // ── Métricas generales ──
  const hasTotales = campos.reduce((s, c) => s + (c.superficie_ha || 0), 0)
  const cosechaActiva = cosechas.filter(c => c.campana_id === campanaActiva?.id)
  const kgTotales = cosechaActiva.reduce((s, c) => s + (c.kg_totales || 0), 0)
  const ventasActivas = ventasGranos.filter(v => v.campana_id === campanaActiva?.id)
  const ingresosGranos = ventasActivas.reduce((s, v) => s + (v.total || 0), 0)

  // Rendimiento promedio por cultivo en la campaña activa — kg cosechados
  // de ese cultivo (todos los campos juntos) sobre las hectáreas sembradas
  // de ese mismo cultivo (del plan de siembra, no de lo cosechado), para
  // tener un solo número representativo de "cómo vino" cada cultivo este
  // año, más allá del rendimiento particular de cada lote.
  const planesActivos = planes.filter(p => p.campana_id === campanaActiva?.id)
  const rendimientoPorCultivo = {}
  ;[...new Set([...planesActivos.map(p => p.cultivo), ...cosechaActiva.map(c => c.cultivo)])].filter(Boolean).forEach(cultivo => {
    const haSembradas = planesActivos.filter(p => p.cultivo === cultivo).reduce((s, p) => s + (parseFloat(p.superficie_ha) || 0), 0)
    const kgCosechados = cosechaActiva.filter(c => c.cultivo === cultivo).reduce((s, c) => s + (parseFloat(c.kg_totales) || 0), 0)
    if (haSembradas > 0 && kgCosechados > 0) rendimientoPorCultivo[cultivo] = (kgCosechados / 1000) / haSembradas
  })

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem' }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 3 }}>Agricultura</div>
          <div style={{ fontSize: 12, color: S.muted }}>
            Campaña activa: <strong>{campanaActiva?.nombre || 'Sin campaña activa'}</strong>
            {campanaActiva && ` · ${campanaActiva.año_inicio}/${campanaActiva.año_fin}`}
          </div>
        </div>
      </div>

      {/* Métricas rápidas */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10, marginBottom: '1.5rem' }}>
        {[
          { label: 'Hectáreas totales', val: `${hasTotales.toLocaleString('es-AR')} ha`, color: S.accent },
          { label: 'Campos activos', val: campos.length, color: S.accent },
          { label: `Cosecha ${campanaActiva?.nombre || ''}`, val: kgTotales > 0 ? `${(kgTotales / 1000).toLocaleString('es-AR')} tn` : '—', color: S.green },
          { label: 'Ingresos granos', val: ingresosGranos > 0 ? `$${ingresosGranos.toLocaleString('es-AR')}` : '—', color: S.green },
        ].map((m, i) => (
          <div key={i} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem' }}>
            <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', marginBottom: 4 }}>{m.label}</div>
            <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'monospace', color: m.color }}>{m.val}</div>
          </div>
        ))}
      </div>

      {/* Rendimiento promedio por cultivo — cosechado / sembrado */}
      {Object.keys(rendimientoPorCultivo).length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(Object.keys(rendimientoPorCultivo).length, 4)}, 1fr)`, gap: 10, marginBottom: '1.5rem' }}>
          {Object.entries(rendimientoPorCultivo).map(([cultivo, rinde]) => (
            <div key={cultivo} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem' }}>
              <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', marginBottom: 4 }}>🌾 Rendimiento {cultivo}</div>
              <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'monospace', color: S.green }}>{rinde.toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn/ha</div>
              <div style={{ fontSize: 10, color: S.hint, marginTop: 2 }}>promedio de la campaña — cosechado / sembrado</div>
            </div>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', borderBottom: `1px solid ${S.border}`, marginBottom: '1.5rem', overflowX: 'auto' }}>
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ padding: '10px 18px', fontSize: 13, fontWeight: tab === t.key ? 600 : 500, cursor: 'pointer', color: tab === t.key ? S.accent : S.muted, background: 'transparent', border: 'none', borderBottom: tab === t.key ? `2px solid ${S.accent}` : '2px solid transparent', marginBottom: -1, fontFamily: "'IBM Plex Sans', sans-serif", whiteSpace: 'nowrap' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── CAMPOS ── */}
      {tab === 'campos' && <TabCampos campos={campos} campanas={campanas} planes={planes} campanaActiva={campanaActiva} cargar={cargar} contactos={contactos} />}
      {tab === 'arriendos' && <TabArriendos campos={campos} cargar={cargar} contactos={contactos} usuario={usuario} cotizacionDolar={cotizacionDolar} />}
      {tab === 'campanas' && <TabCampanas campanas={campanas} campos={campos} setCampanaActiva={setCampanaActiva} campanaActiva={campanaActiva} cargar={cargar} />}
      {tab === 'mapas' && <MapasCampos campos={campos} S={S} Label={Label} inputStyle={inputStyle} usuario={usuario} />}
      {tab === 'ordenes' && <TabOrdenes ordenes={ordenes} campos={campos} campanas={campanas} campanaActiva={campanaActiva} stockAgro={stockAgro} cargar={cargar} contactos={contactos} usuario={usuario} soloAlfalfa={soloAlfalfa} planes={planes} cotizacionDolar={cotizacionDolar} />}
      {tab === 'cosechas' && <TabCosechas cosechas={cosechas} campos={campos} campanas={campanas} campanaActiva={campanaActiva} planes={planes} cargar={cargar} contactos={contactos} />}
      {tab === 'ventas' && <TabVentasGranos ventas={ventasGranos} campos={campos} campanas={campanas} campanaActiva={campanaActiva} cosechas={cosechas} ordenes={ordenes} cargar={cargar} stockInsumosAlim={stockInsumosAlim} stockAgro={stockAgro} usuario={usuario} contactos={contactos} soloAlfalfa={soloAlfalfa} cotizacionDolar={cotizacionDolar} />}
      {tab === 'gastos' && <TabGastos gastos={gastosAgro} campos={campos} campanas={campanas} campanaActiva={campanaActiva} cargar={cargar} contactos={contactos} cotizacionDolar={cotizacionDolar} />}
      {tab === 'stock' && <TabStockAgro stock={stockAgro} ingresos={ingresosAgro} contactos={contactos} cargar={cargar} usuario={usuario} ordenes={ordenes} cotizacionDolar={cotizacionDolar} />}
      {tab === 'granos' && <GranosUbicaciones S={S} Label={Label} inputStyle={inputStyle} CULTIVOS={CULTIVOS} campos={campos} campanas={campanas} campanaActiva={campanaActiva} cosechas={cosechas} ventasGranos={ventasGranos} contactos={contactos} usuario={usuario} cargar={cargar} />}
      {tab === 'presupuesto' && <PresupuestoCampana S={S} Label={Label} inputStyle={inputStyle} CULTIVOS={CULTIVOS} campos={campos} campanas={campanas} campanaActiva={campanaActiva} ordenes={ordenes} cosechas={cosechas} ventasGranos={ventasGranos} stockAgro={stockAgro} planes={planes} gastos={gastosAgro} cotizacionDolar={cotizacionDolar} cargar={cargar} />}
      {tab === 'rentabilidad' && <TabRentabilidad campos={campos} campanas={campanas} campanaActiva={campanaActiva} ordenes={ordenes} cosechas={cosechas} ventasGranos={ventasGranos} stockAgro={stockAgro} planes={planes} gastos={gastosAgro} cotizacionDolar={cotizacionDolar} />}
      {tab === 'lluvias' && <TabLluvias usuario={usuario} />}
    </div>
  )
}

// ── TAB CAMPOS ──
function TabCampos({ campos, campanas, planes, campanaActiva, cargar, contactos }) {
  const [showForm, setShowForm] = useState(false)
  const [pagarAhora, setPagarAhora] = useState(true)
  const [showPagos, setShowPagos] = useState(false)
  const [seleccionadas, setSeleccionadas] = useState([])
  const [formPagoGrupal, setFormPagoGrupal] = useState({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_ORDEN }] })
  const [guardandoPago, setGuardandoPago] = useState(false)
  const [form, setForm] = useState({ nombre: '', superficie_ha: '', superficie_trabajable_ha: '', propietario: '', arrendamiento_tn_ha: '', forma_pago_arriendo: 'semestral', dia_vencimiento_arriendo: '', fecha_vencimiento_contrato: '', ubicacion: '', imagen_url: '' })
  const [editando, setEditando] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [selectedCampo, setSelectedCampo] = useState(null)
  const [showLoteForm, setShowLoteForm] = useState(false)
  const [editandoLote, setEditandoLote] = useState(null)
  const [formLote, setFormLote] = useState({ numero: '', superficie_ha: '', superficie_trabajable_ha: '', imagen_url: '' })

  async function guardar() {
    if (!form.nombre) { alert('Ingresá el nombre del campo'); return }
    setGuardando(true)
    const campoData = { nombre: form.nombre, superficie_ha: parseFloat(form.superficie_ha) || null, superficie_trabajable_ha: parseFloat(form.superficie_trabajable_ha) || null, propietario: form.propietario || null, arrendamiento_tn_ha: parseFloat(form.arrendamiento_tn_ha) || null, forma_pago_arriendo: form.forma_pago_arriendo || 'semestral', dia_vencimiento_arriendo: parseInt(form.dia_vencimiento_arriendo) || null, fecha_vencimiento_contrato: form.fecha_vencimiento_contrato || null, ubicacion: form.ubicacion || null, imagen_url: form.imagen_url || null }
    const { error } = editando
      ? await supabase.from('campos').update(campoData).eq('id', editando)
      : await supabase.from('campos').insert({ ...campoData, activo: true })
    if (error) { alert('Error al guardar el campo: ' + error.message); setGuardando(false); return }
    await cargar()
    setShowForm(false)
    setEditando(null)
    setForm({ nombre: '', superficie_ha: '', superficie_trabajable_ha: '', propietario: '', arrendamiento_tn_ha: '', forma_pago_arriendo: 'semestral', dia_vencimiento_arriendo: '', fecha_vencimiento_contrato: '', ubicacion: '', imagen_url: '' })
    setGuardando(false)
  }

  async function guardarLote() {
    if (!formLote.numero) { alert('Ingresá el número de lote'); return }
    const datos = { numero: formLote.numero, superficie_ha: parseFloat(formLote.superficie_ha) || null, superficie_trabajable_ha: parseFloat(formLote.superficie_trabajable_ha) || null, imagen_url: formLote.imagen_url || null }
    const { error } = editandoLote
      ? await supabase.from('lotes_agricolas').update(datos).eq('id', editandoLote)
      : await supabase.from('lotes_agricolas').insert({ campo_id: selectedCampo.id, ...datos })
    if (error) { alert('Error al guardar el lote: ' + error.message); return }
    await cargar()
    setShowLoteForm(false)
    setEditandoLote(null)
    setFormLote({ numero: '', superficie_ha: '', superficie_trabajable_ha: '', imagen_url: '' })
  }

  async function eliminarLote(id) {
    if (!confirm('¿Eliminar este lote?')) return
    const { error } = await supabase.from('lotes_agricolas').delete().eq('id', id)
    if (error) { alert('Error al eliminar: ' + error.message); return }
    await cargar()
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>Campos arrendados</div>
        <button onClick={() => { setShowForm(!showForm); setEditando(null); setForm({ nombre: '', superficie_ha: '', superficie_trabajable_ha: '', propietario: '', arrendamiento_tn_ha: '', forma_pago_arriendo: 'semestral', dia_vencimiento_arriendo: '', fecha_vencimiento_contrato: '', ubicacion: '', imagen_url: '' }) }}
          style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
          + Nuevo campo
        </button>
      </div>

      {showForm && (
        <Card titulo={editando ? 'Editar campo' : 'Nuevo campo'}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div><Label>Nombre del campo *</Label><input type="text" value={form.nombre} onChange={e => setForm({...form, nombre: e.target.value})} style={inputStyle} /></div>
            <div><Label>Ha de contrato</Label><input type="number" value={form.superficie_ha} onChange={e => setForm({...form, superficie_ha: e.target.value})} style={inputStyle} />
              <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>Se usan para calcular el alquiler.</div></div>
            <div><Label>Ha trabajables</Label><input type="number" value={form.superficie_trabajable_ha} onChange={e => setForm({...form, superficie_trabajable_ha: e.target.value})} placeholder={form.superficie_ha ? `${form.superficie_ha} (igual al contrato)` : ''} style={inputStyle} />
              <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>Las reales, para órdenes y siembra. Vacío = igual al contrato.</div></div>
            <div><Label>Propietario</Label>
              <SelectBuscable value={form.propietario} onChange={e => setForm({...form, propietario: e.target.value})} style={inputStyle}>
                <option value="">— Seleccioná —</option>
                {(contactos || []).filter(c => !c.actividades || c.actividades.length === 0 || c.actividades.includes('Agricultura')).map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
              </SelectBuscable>
              <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>¿No aparece? Primero hay que cargarlo en Contactos.</div>
            </div>
            <div><Label>Arrendamiento tn soja/ha/año</Label><input type="number" value={form.arrendamiento_tn_ha} onChange={e => setForm({...form, arrendamiento_tn_ha: e.target.value})} placeholder="ej. 9" style={inputStyle} /></div>
            <div>
              <Label>Forma de pago arriendo</Label>
              <select value={form.forma_pago_arriendo} onChange={e => setForm({...form, forma_pago_arriendo: e.target.value})} style={inputStyle}>
                <option value="mensual">Mensual</option>
                <option value="trimestral">Trimestral</option>
                <option value="cuatrimestral">Cuatrimestral</option>
                <option value="semestral">Semestral</option>
                <option value="anual">Anual</option>
              </select>
            </div>
            <div>
              <Label>Vencimiento del contrato</Label>
              <input type="date" value={form.fecha_vencimiento_contrato} onChange={e => setForm({...form, fecha_vencimiento_contrato: e.target.value})} style={inputStyle} />
              <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>Cuándo vence o se renueva el contrato de arrendamiento (no el pago periódico).</div>
            </div>
            <div><Label>Ubicación</Label><input type="text" value={form.ubicacion} onChange={e => setForm({...form, ubicacion: e.target.value})} style={inputStyle} /></div>
            <div style={{ gridColumn: '1/-1' }}><Label>Link del mapa (URL de imagen)</Label><input type="url" value={form.imagen_url} onChange={e => setForm({...form, imagen_url: e.target.value})} style={inputStyle} placeholder="https://..." /></div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={guardar} disabled={guardando}
              style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
              {guardando ? 'Guardando...' : 'Guardar'}
            </button>
            <button onClick={() => { setShowForm(false); setEditando(null) }}
              style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
              Cancelar
            </button>
          </div>
        </Card>
      )}

      {campos.length === 0 && !showForm && (
        <div style={{ padding: '3rem', textAlign: 'center', color: S.hint, background: S.surface, borderRadius: 10, border: `1px solid ${S.border}` }}>
          No hay campos registrados. Agregá el primero.
        </div>
      )}

      {campos.map(c => {
        const planesDelCampo = planes.filter(p => p.campo_id === c.id && p.campana_id === campanaActiva?.id)
        const arrendamientoAnual = c.arrendamiento_tn_ha && c.superficie_ha ? c.arrendamiento_tn_ha * c.superficie_ha : null
        return (
          <div key={c.id} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, marginBottom: '1rem', overflow: 'hidden' }}>
            <div style={{ padding: '1rem 1.25rem', borderBottom: `1px solid ${S.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 700 }}>{c.nombre}</div>
                <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>
                  {c.superficie_ha ? `${c.superficie_ha.toLocaleString('es-AR')} ha` : '—'}
                  {c.superficie_trabajable_ha && parseFloat(c.superficie_trabajable_ha) !== parseFloat(c.superficie_ha) ? <span style={{ fontSize: 11, color: S.muted, fontWeight: 400 }}> · {parseFloat(c.superficie_trabajable_ha).toLocaleString('es-AR')} trabajables</span> : null}
                  {c.propietario && ` · ${c.propietario}`}
                  {c.ubicacion && ` · ${c.ubicacion}`}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {c.imagen_url && (
                  <a href={c.imagen_url} target="_blank" rel="noopener noreferrer"
                    style={{ padding: '5px 12px', fontSize: 12, fontWeight: 600, background: '#E8EFF8', border: '1px solid #378ADD', color: '#1A3D6B', borderRadius: 6, textDecoration: 'none' }}>
                    🗺 Ver mapa
                  </a>
                )}
                {c.arrendamiento_tn_ha && (
                  <div style={{ textAlign: 'right', marginRight: 8 }}>
                    <div style={{ fontSize: 10, color: S.muted }}>Arrendamiento</div>
                    <div style={{ fontFamily: 'monospace', fontWeight: 700, color: S.red }}>{c.arrendamiento_tn_ha} tn/ha · {arrendamientoAnual?.toLocaleString('es-AR')} tn/año</div>
                    <div style={{ fontSize: 10, color: S.muted }}>{c.forma_pago_arriendo}</div>
                    {c.fecha_vencimiento_contrato && (() => {
                      const vence = new Date(c.fecha_vencimiento_contrato + 'T12:00:00')
                      const diasFaltan = Math.ceil((vence - new Date()) / 86400000)
                      const proximo = diasFaltan >= 0 && diasFaltan <= 90
                      const vencido = diasFaltan < 0
                      return (
                        <div style={{ fontSize: 10, fontWeight: 600, color: vencido ? S.red : proximo ? S.amber : S.muted, marginTop: 2 }}>
                          Contrato vence: {vence.toLocaleDateString('es-AR')}{vencido ? ' (vencido)' : proximo ? ` (en ${diasFaltan}d)` : ''}
                        </div>
                      )
                    })()}
                  </div>
                )}
                <button onClick={() => { setEditando(c.id); setForm({ nombre: c.nombre, superficie_ha: c.superficie_ha || '', superficie_trabajable_ha: c.superficie_trabajable_ha || '', propietario: c.propietario || '', arrendamiento_tn_ha: c.arrendamiento_tn_ha || '', forma_pago_arriendo: c.forma_pago_arriendo || 'semestral', dia_vencimiento_arriendo: c.dia_vencimiento_arriendo || '', fecha_vencimiento_contrato: c.fecha_vencimiento_contrato || '', ubicacion: c.ubicacion || '', imagen_url: c.imagen_url || '' }); setShowForm(true); setSelectedCampo(null) }}
                  style={{ padding: '5px 10px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>
                  Editar
                </button>
                <button onClick={() => setSelectedCampo(selectedCampo?.id === c.id ? null : c)}
                  style={{ padding: '5px 10px', fontSize: 11, background: S.bg, border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer' }}>
                  {selectedCampo?.id === c.id ? 'Ocultar lotes' : `Lotes (${(c.lotes_agricolas || []).length})`}
                </button>
              </div>
            </div>

            {/* Cultivos de campaña activa */}
            {planesDelCampo.length > 0 && (
              <div style={{ padding: '8px 1.25rem', background: S.accentLight, borderBottom: `1px solid ${S.border}`, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, color: S.accent, fontWeight: 600 }}>Campaña actual:</span>
                {planesDelCampo.map(p => (
                  <span key={p.id} style={{ fontSize: 11, padding: '2px 8px', borderRadius: 4, background: S.greenLight, color: S.green, fontWeight: 600 }}>
                    {p.cultivo} · {p.superficie_ha ? `${p.superficie_ha} ha` : ''}
                  </span>
                ))}
              </div>
            )}

            {/* Lotes */}
            {selectedCampo?.id === c.id && (
              <div style={{ padding: '1rem 1.25rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: S.muted }}>Lotes</div>
                  <button onClick={() => { setShowLoteForm(!showLoteForm); setEditandoLote(null); setFormLote({ numero: '', superficie_ha: '', superficie_trabajable_ha: '', imagen_url: '' }) }}
                    style={{ padding: '4px 10px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>
                    + Agregar lote
                  </button>
                </div>
                {showLoteForm && (
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, marginBottom: 6 }}>{editandoLote ? '✏ Editando lote' : '+ Nuevo lote'}</div>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'flex-end' }}>
                    <div style={{ flex: 1 }}>
                      <Label>N° Lote</Label>
                      <input type="text" value={formLote.numero} onChange={e => setFormLote({...formLote, numero: e.target.value})} placeholder="ej. 1, 2A" style={{...inputStyle, fontSize: 12}} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <Label>Ha de contrato</Label>
                      <input type="number" value={formLote.superficie_ha} onChange={e => setFormLote({...formLote, superficie_ha: e.target.value})} style={{...inputStyle, fontSize: 12}} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <Label>Ha trabajables</Label>
                      <input type="number" value={formLote.superficie_trabajable_ha} onChange={e => setFormLote({...formLote, superficie_trabajable_ha: e.target.value})} placeholder="= contrato" style={{...inputStyle, fontSize: 12}} />
                    </div>
                    <div style={{ flex: 2 }}>
                      <Label>Link del mapa (URL)</Label>
                      <input type="url" value={formLote.imagen_url} onChange={e => setFormLote({...formLote, imagen_url: e.target.value})} placeholder="https://..." style={{...inputStyle, fontSize: 12}} />
                    </div>
                    <button onClick={guardarLote} style={{ padding: '9px 14px', fontSize: 12, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{editandoLote ? 'Guardar cambios' : 'Guardar'}</button>
                    <button onClick={() => { setShowLoteForm(false); setEditandoLote(null); setFormLote({ numero: '', superficie_ha: '', superficie_trabajable_ha: '', imagen_url: '' }) }} style={{ padding: '9px 14px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                    </div>
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8 }}>
                  {(c.lotes_agricolas || []).map(l => (
                    <div key={l.id} style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 6, padding: '8px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>Lote {l.numero}</div>
                        {l.superficie_ha && <div style={{ fontSize: 11, color: S.muted }}>{l.superficie_ha} ha{l.superficie_trabajable_ha && parseFloat(l.superficie_trabajable_ha) !== parseFloat(l.superficie_ha) ? ` · ${l.superficie_trabajable_ha} trabajables` : ''}</div>}
                      </div>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        {l.imagen_url && (
                          <a href={l.imagen_url} target="_blank" rel="noopener noreferrer"
                            style={{ fontSize: 11, color: '#1A3D6B', textDecoration: 'none' }}>🗺</a>
                        )}
                        <button onClick={() => { setEditandoLote(l.id); setFormLote({ numero: l.numero || '', superficie_ha: l.superficie_ha || '', superficie_trabajable_ha: l.superficie_trabajable_ha || '', imagen_url: l.imagen_url || '' }); setShowLoteForm(true) }}
                          style={{ background: 'none', border: 'none', color: S.accent, cursor: 'pointer', fontSize: 12 }}>✏</button>
                        <button onClick={() => eliminarLote(l.id)} style={{ background: 'none', border: 'none', color: S.red, cursor: 'pointer', fontSize: 12 }}>✕</button>
                      </div>
                    </div>
                  ))}
                  {(c.lotes_agricolas || []).length === 0 && <div style={{ fontSize: 12, color: S.hint, gridColumn: '1/-1' }}>Sin lotes registrados</div>}
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── TAB CAMPAÑAS ──
function TabCampanas({ campanas, campos, setCampanaActiva, campanaActiva, cargar }) {
  const [showForm, setShowForm] = useState(false)
  const [pagarAhora, setPagarAhora] = useState(true)
  const [showPagos, setShowPagos] = useState(false)
  const [seleccionadas, setSeleccionadas] = useState([])
  const [formPagoGrupal, setFormPagoGrupal] = useState({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_ORDEN }] })
  const [guardandoPago, setGuardandoPago] = useState(false)
  const [form, setForm] = useState({ nombre: '', año_inicio: new Date().getFullYear(), año_fin: new Date().getFullYear() + 1 })
  const [guardando, setGuardando] = useState(false)
  const [showPlanForm, setShowPlanForm] = useState(false)
  const [formPlan, setFormPlan] = useState({ campo_id: '', lote_id: '', cultivo: '', superficie_ha: '', fecha_siembra: '', variedad: '' })
  const [planes, setPlanes] = useState([])
  const [campanaVista, setCampanaVista] = useState(null)
  const [lotesDeCampo, setLotesDeCampo] = useState([])
  const [filtroCultivo, setFiltroCultivo] = useState('')

  useEffect(() => {
    if (campanaActiva) { setCampanaVista(campanaActiva.id); cargarPlanes(campanaActiva.id) }
  }, [campanaActiva])

  async function cargarPlanes(campanaId) {
    const { data } = await supabase.from('plan_cultivos').select('*, campos(nombre), lotes_agricolas(numero)').eq('campana_id', campanaId)
    setPlanes(data || [])
  }

  async function guardar() {
    if (!form.nombre) { alert('Ingresá el nombre'); return }
    setGuardando(true)
    const { error } = await supabase.from('campanas').insert({ ...form, año_inicio: parseInt(form.año_inicio), año_fin: parseInt(form.año_fin), activa: false })
    if (error) { alert('Error al guardar la campaña: ' + error.message); setGuardando(false); return }
    await cargar()
    setShowForm(false)
    setGuardando(false)
  }

  async function activar(c) {
    // No se desactivan las demás — es normal tener más de una campaña activa
    // a la vez (ej. trigo sin cosechar de la campaña anterior conviviendo con
    // maíz recién sembrado de la nueva).
    const { error } = await supabase.from('campanas').update({ activa: true }).eq('id', c.id)
    if (error) { alert('Error al activar la campaña: ' + error.message); return }
    setCampanaActiva(c)
    await cargar()
  }

  async function desactivar(c) {
    if (!confirm(`¿Desactivar la campaña ${c.nombre}? (por ejemplo, porque ya se terminó de cosechar todo)`)) return
    const { error } = await supabase.from('campanas').update({ activa: false }).eq('id', c.id)
    if (error) { alert('Error al desactivar la campaña: ' + error.message); return }
    await cargar()
  }

  async function guardarPlan() {
    if (!formPlan.campo_id || !formPlan.cultivo) { alert('Seleccioná campo y cultivo'); return }
    const { error } = await supabase.from('plan_cultivos').insert({
      campo_id: parseInt(formPlan.campo_id),
      lote_id: formPlan.lote_id ? parseInt(formPlan.lote_id) : null,
      campana_id: campanaVista,
      cultivo: formPlan.cultivo,
      superficie_ha: parseFloat(formPlan.superficie_ha) || null,
      fecha_siembra: formPlan.fecha_siembra || null,
      variedad: formPlan.variedad || null,
    })
    if (error) { alert('Error al guardar el plan: ' + error.message); return }
    // Si este plan ya tiene fecha de siembra (no es solo una intención, ya se
    // sembró de verdad) y la campaña todavía no estaba activa, se activa sola
    // — sin desactivar las demás, porque es normal tener más de una campaña
    // activa a la vez (por ejemplo, trigo sin cosechar de la campaña anterior
    // conviviendo con maíz recién sembrado de la nueva).
    const campanaDeEsteItem = campanas.find(c => c.id === campanaVista)
    if (formPlan.fecha_siembra && campanaDeEsteItem && !campanaDeEsteItem.activa) {
      await supabase.from('campanas').update({ activa: true }).eq('id', campanaVista)
      await cargar()  // refresca campanaActiva a nivel de todo el módulo
    }
    await cargarPlanes(campanaVista)
    setShowPlanForm(false)
    setFormPlan({ campo_id: '', lote_id: '', cultivo: '', superficie_ha: '', fecha_siembra: '', variedad: '' })
  }

  const campanaSeleccionada = campanas.find(c => c.id === campanaVista)

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>Campañas</div>
        <button onClick={() => setShowForm(!showForm)}
          style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
          + Nueva campaña
        </button>
      </div>

      {showForm && (
        <Card titulo="Nueva campaña">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div><Label>Nombre *</Label><input type="text" value={form.nombre} onChange={e => setForm({...form, nombre: e.target.value})} placeholder="ej. Campaña 2025/26" style={inputStyle} /></div>
            <div><Label>Año inicio</Label><input type="number" value={form.año_inicio} onChange={e => setForm({...form, año_inicio: e.target.value})} style={inputStyle} /></div>
            <div><Label>Año fin</Label><input type="number" value={form.año_fin} onChange={e => setForm({...form, año_fin: e.target.value})} style={inputStyle} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={guardar} disabled={guardando} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Guardar'}</button>
            <button onClick={() => setShowForm(false)} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </Card>
      )}

      {/* Lista de campañas */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: '1.5rem' }}>
        {campanas.map(c => (
          <button key={c.id} onClick={() => { setCampanaVista(c.id); cargarPlanes(c.id) }}
            style={{ padding: '8px 16px', fontSize: 13, fontWeight: campanaVista === c.id ? 700 : 400, background: campanaVista === c.id ? S.accent : S.surface, border: `1px solid ${campanaVista === c.id ? S.accent : S.border}`, color: campanaVista === c.id ? '#fff' : S.text, borderRadius: 6, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
            {c.nombre}
            {c.activa && <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 3, background: S.greenLight, color: S.green }}>Activa</span>}
          </button>
        ))}
      </div>

      {campanaSeleccionada && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{campanaSeleccionada.nombre} — Plan de cultivos</div>
            <div style={{ display: 'flex', gap: 8 }}>
              {!campanaSeleccionada.activa ? (
                <button onClick={() => activar(campanaSeleccionada)} style={{ padding: '6px 12px', fontSize: 12, background: S.greenLight, border: `1px solid ${S.green}`, color: S.green, borderRadius: 6, cursor: 'pointer' }}>
                  Activar campaña
                </button>
              ) : (
                <button onClick={() => desactivar(campanaSeleccionada)} style={{ padding: '6px 12px', fontSize: 12, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 6, cursor: 'pointer' }}>
                  Desactivar campaña
                </button>
              )}
              <button onClick={() => setShowPlanForm(!showPlanForm)} style={{ padding: '6px 12px', fontSize: 12, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                + Agregar cultivo
              </button>
            </div>
          </div>

          {showPlanForm && (
            <Card>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '1rem', marginBottom: '1rem' }}>
                <div>
                  <Label>Campo *</Label>
                  <select value={formPlan.campo_id} onChange={e => {
                    const campo = campos.find(c => c.id === parseInt(e.target.value))
                    setLotesDeCampo(campo?.lotes_agricolas || [])
                    // La superficie sembrada arranca con las ha trabajables del campo (editable)
                    setFormPlan({...formPlan, campo_id: e.target.value, lote_id: '', superficie_ha: campo ? String(haTrabajables(campo) || '') : ''})
                  }} style={inputStyle}>
                    <option value="">— Seleccioná —</option>
                    {campos.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                </div>
                <div>
                  <Label>Lote (opcional)</Label>
                  <select value={formPlan.lote_id} onChange={e => {
                    const lote = lotesDeCampo.find(l => l.id === parseInt(e.target.value))
                    const campoP = campos.find(c => c.id === parseInt(formPlan.campo_id))
                    setFormPlan({...formPlan, lote_id: e.target.value, superficie_ha: String(haTrabajables(lote || campoP) || '')})
                  }} style={inputStyle}>
                    <option value="">Todo el campo</option>
                    {lotesDeCampo.map(l => <option key={l.id} value={l.id}>Lote {l.numero} — {haTrabajables(l)} ha</option>)}
                  </select>
                </div>
                <div>
                  <Label>Cultivo *</Label>
                  <select value={formPlan.cultivo} onChange={e => setFormPlan({...formPlan, cultivo: e.target.value})} style={inputStyle}>
                    <option value="">— Seleccioná —</option>
                    {CULTIVOS.map(c => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <Label>Superficie (ha)</Label>
                  <input type="number" value={formPlan.superficie_ha} onChange={e => setFormPlan({...formPlan, superficie_ha: e.target.value})} style={inputStyle} />
                </div>
                <div>
                  <Label>Fecha siembra</Label>
                  <input type="date" value={formPlan.fecha_siembra} onChange={e => setFormPlan({...formPlan, fecha_siembra: e.target.value})} style={inputStyle} />
                </div>
                <div>
                  <Label>Variedad</Label>
                  <input type="text" value={formPlan.variedad} onChange={e => setFormPlan({...formPlan, variedad: e.target.value})} placeholder="ej. DM 5.1i" style={inputStyle} />
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={guardarPlan} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>Guardar</button>
                <button onClick={() => setShowPlanForm(false)} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
              </div>
            </Card>
          )}

          {/* Filtro por cultivo con el total de hectáreas de cada uno */}
          {(() => {
            const haDe = lista => lista.reduce((s, p) => s + (parseFloat(p.superficie_ha) || 0), 0)
            const cultivos = [...new Set(planes.map(p => p.cultivo).filter(Boolean))].sort()
            const fmtHa = n => `${n.toLocaleString('es-AR', { maximumFractionDigits: 2 })} ha`
            const chip = (valor, label, ha) => {
              const activo = filtroCultivo === valor
              return (
                <button key={valor || 'todos'} onClick={() => setFiltroCultivo(valor)}
                  style={{ padding: '6px 12px', fontSize: 12, fontWeight: 600, borderRadius: 16, cursor: 'pointer', border: `1px solid ${activo ? S.accent : S.border}`, background: activo ? S.accent : S.surface, color: activo ? '#fff' : S.text }}>
                  {label} · {fmtHa(ha)}
                </button>
              )
            }
            return planes.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                {chip('', 'Todos', haDe(planes))}
                {cultivos.map(c => chip(c, c, haDe(planes.filter(p => p.cultivo === c))))}
              </div>
            )
          })()}

          <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ background: S.bg }}>
                {['Campo', 'Lote', 'Cultivo', 'Superficie', 'Fecha siembra', 'Variedad', ''].map(h => (
                  <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {planes.length === 0 && <tr><td colSpan={7} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay cultivos planificados para esta campaña.</td></tr>}
                {planes.filter(p => !filtroCultivo || p.cultivo === filtroCultivo).map(p => (
                  <tr key={p.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                    <td style={{ padding: '8px 12px', fontWeight: 600 }}>{p.campos?.nombre}</td>
                    <td style={{ padding: '8px 12px', color: S.muted }}>{p.lotes_agricolas ? `Lote ${p.lotes_agricolas.numero}` : 'Todo el campo'}</td>
                    <td style={{ padding: '8px 12px' }}><span style={{ padding: '2px 8px', borderRadius: 4, background: S.greenLight, color: S.green, fontSize: 11, fontWeight: 600 }}>{p.cultivo}</span></td>
                    <td style={{ padding: '8px 12px', fontFamily: 'monospace' }}>{p.superficie_ha ? `${p.superficie_ha} ha` : '—'}</td>
                    <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12, color: S.muted }}>{p.fecha_siembra ? new Date(p.fecha_siembra + 'T12:00:00').toLocaleDateString('es-AR') : '—'}</td>
                    <td style={{ padding: '8px 12px', color: S.muted }}>{p.variedad || '—'}</td>
                    <td style={{ padding: '8px 12px' }}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button onClick={async () => { if (!confirm('¿Eliminar?')) return; await supabase.from('plan_cultivos').delete().eq('id', p.id); cargarPlanes(campanaVista) }}
                        style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                      </div>
                    </td>
                  </tr>
                ))}
                {planes.length > 0 && (() => {
                  const vis = planes.filter(p => !filtroCultivo || p.cultivo === filtroCultivo)
                  const ha = vis.reduce((s, p) => s + (parseFloat(p.superficie_ha) || 0), 0)
                  return (
                    <tr style={{ background: S.bg }}>
                      <td colSpan={3} style={{ padding: '8px 12px', fontWeight: 700 }}>Total {filtroCultivo || 'sembrado'} · {vis.length} {vis.length === 1 ? 'lote' : 'lotes'}</td>
                      <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 700 }}>{ha.toLocaleString('es-AR', { maximumFractionDigits: 2 })} ha</td>
                      <td colSpan={3}></td>
                    </tr>
                  )
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

// (PAGO_INIT_ORDEN, PAGO_INIT_AGRO, PAGO_INIT_ARR ahora vienen unificadas del
// módulo compartido ./PagoFormulario, como PAGO_INIT)
const PAGO_INIT_ORDEN = PAGO_INIT
const PAGO_INIT_AGRO = PAGO_INIT
const PAGO_INIT_ARR = PAGO_INIT

// Caldo y tanques para la orden de aplicación: cuántas hectáreas entran por
// tanque y cuánto de cada producto va en cada tanque.
function htmlCaldoTanques(caldo, tanque, ha, productos, stockAgro) {
  productos = ordenarPorCarga(productos, stockAgro)   // en el orden de carga de la máquina
  caldo = parseFloat(caldo); tanque = parseFloat(tanque); ha = parseFloat(ha)
  if (!caldo || !ha) return ''
  const totalCaldo = caldo * ha
  const haTanque = tanque ? tanque / caldo : null
  const llenos = tanque ? Math.floor(totalCaldo / tanque + 1e-9) : 0
  const haResto = tanque ? Math.round((ha - llenos * haTanque) * 100) / 100 : 0
  const n = tanque ? llenos + (haResto > 0.01 ? 1 : 0) : 0
  // Cantidades de cada producto para X hectáreas (dosis exacta si la hay)
  const tabla = haX => `<table style="width:100%;border-collapse:collapse;margin-top:4px;">${productos.filter(p => p.dosis).map((p, i) => {
    const item = stockAgro.find(x => String(x.id) === String(p.id))
    const d = parseFloat(p.dosis_exacta) || parseFloat(p.dosis)
    return `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee;"><b style="color:#1A3D6B;">${i + 1}.</b> ${item?.insumo || '—'}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right;font-weight:700;">${(d * haX).toLocaleString('es-AR', { maximumFractionDigits: 2 })} ${item?.unidad || p.unidad || ''}</td></tr>`
  }).join('')}</table>`
  // Según cuántos tanques hacen falta: uno solo que no se llena, todos
  // llenos, o llenos + un último tanque con lo que falta. (Antes siempre
  // decía "por cada tanque lleno", aunque no alcanzara para llenar uno.)
  let detalle = ''
  if (tanque) {
    if (llenos === 0) {
      detalle = `<div style="margin-top:8px;font-weight:600;">Un solo tanque, sin llenar: ${Math.round(totalCaldo).toLocaleString('es-AR')} L de agua para ${ha.toLocaleString('es-AR')} ha</div>${tabla(ha)}`
    } else {
      detalle = `<div style="margin-top:8px;font-weight:600;">${llenos === 1 ? '1 tanque lleno' : `${llenos} tanques llenos`} (${haTanque.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha c/u)${llenos > 1 ? ', cada uno con' : ', con'}:</div>${tabla(haTanque)}`
      if (haResto > 0.01) detalle += `<div style="margin-top:10px;font-weight:600;color:#B26B00;">Último tanque (parcial): ${haResto.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha · ${Math.round(haResto * caldo).toLocaleString('es-AR')} L de agua</div>${tabla(haResto)}`
    }
  }
  return `<div style="margin-top:16px;padding:12px 14px;background:#EEF3FA;border-radius:6px;font-size:13px;">
    <div style="font-size:11px;font-weight:700;color:#1A3D6B;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">Caldo y carga del equipo</div>
    <div>Caldo: <b>${caldo.toLocaleString('es-AR')} L/ha</b> · Total de agua: <b>${Math.round(totalCaldo).toLocaleString('es-AR')} L</b>${tanque ? ` · Tanque de ${tanque.toLocaleString('es-AR')} L · <b>${n} tanque${n !== 1 ? 's' : ''}</b>` : ''}</div>
    ${detalle}
  </div>`
}

// Las órdenes cargadas desde Servicios guardaban solo el TOTAL usado (no la
// dosis): la dosis se saca dividiendo por la superficie, y viceversa.
const numOk = v => { const n = parseFloat(v); return isNaN(n) ? null : n }
const totalProducto = (p, sup) => numOk(p.total) ?? (numOk(p.dosis) != null && numOk(sup) ? numOk(p.dosis) * numOk(sup) : null)
const dosisProducto = (p, sup) => numOk(p.dosis) ?? (numOk(p.total) != null && numOk(sup) ? Math.round(numOk(p.total) / numOk(sup) * 1000) / 1000 : null)
const fmtCant = n => n != null ? n.toLocaleString('es-AR', { maximumFractionDigits: 2 }) : '—'
// La dosis por ha va con un decimal más (ej. nicosulfurón 0,054 kg/ha)
const fmtDosis = n => n != null ? n.toLocaleString('es-AR', { maximumFractionDigits: 3 }) : '—'

// Qué pintar en el plano de una orden: el lote y las hectáreas que se hacen
const destinoDeOrden = (o, campo, lote) => ({ campo_id: o.campo_id, lote_id: o.lote_id, ha: o.superficie_ha_real, haTotal: lote?.superficie_ha || campo?.superficie_ha })
const claveMapaOrden = o => `${o.id}-${o.campo_id}-${o.lote_id || 0}-${o.superficie_ha_real || 0}`

// Producto que va en una sola parte del campo (ej. Vidal: Galan solo en el
// lote de 21 ha). Se guarda en el producto como
//   solo_en: { ha, nombre, mapa_id, partes }
// Si solo_en abarca toda la orden, en su propia hoja es un producto más; la
// diferencia se ve en el Plan de tanques, cuando va junto con otros lotes.
// La dosis/total del producto siguen siendo sobre toda la orden (stock y
// costos no cambian); en la hoja va aparte, con la dosis real de esa parte.
const rayadosDeOrden = o => (o.productos || []).map(p => p.solo_en).filter(z => z?.partes?.length)
function htmlProductosParciales(parciales, orden, ha, stockAgro) {
  const n = (x, d = 0) => x.toLocaleString('es-AR', { maximumFractionDigits: d })
  const caldo = parseFloat(orden.caldo_l_ha), tanque = parseFloat(orden.capacidad_tanque_l)
  return parciales.map(p => {
    const item = stockAgro.find(s => String(s.id) === String(p.id))
    const total = totalProducto(p, ha) || 0, haZ = parseFloat(p.solo_en.ha), u = item?.unidad || p.unidad || ''
    const nombre = (item?.insumo || p.nombre || 'Producto').trim()
    const unTanque = caldo > 0 && tanque > 0 && caldo * ha <= tanque + 0.5
    const resto = Math.round((ha - haZ) * 100) / 100
    const pasos = unTanque
      ? `<div style="margin-top:8px;"><b>1.</b> Pulverizar primero las otras <b>${n(resto, 2)} ha</b>, sin ${nombre}.</div>
         <div style="margin-top:4px;"><b>2.</b> Cuando queden <b>${n(caldo * haZ)} L</b> en el tanque, agregar los <b>${n(total, 2)} ${u} de ${nombre}</b> con el agitador andando.</div>
         <div style="margin-top:4px;"><b>3.</b> Terminar con las <b>${n(haZ, 2)} ha</b> rayadas.</div>`
      : `<div style="margin-top:8px;">Dejar esta parte para el final y agregarlo solo en el caldo que va a esas ${n(haZ, 2)} ha.</div>`
    return `<div style="margin-top:16px;padding:12px 14px;background:#FDECEA;border:2px solid #D32F2F;border-radius:6px;font-size:13px;break-inside:avoid;">
      <div style="font-size:11px;font-weight:700;color:#B71C1C;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px;">${muestraRayada}Solo en ${p.solo_en.nombre || 'la parte rayada'}</div>
      <div style="font-size:15px;">Agregar <b>${n(total, 2)} ${u} de ${nombre}</b> <span style="color:#666;font-size:12px;">(${n(total / haZ, 3)} ${u}/ha en ${n(haZ, 2)} ha)</span></div>
      ${pasos}
    </div>`
  }).join('')
}

function htmlOrdenTrabajo(orden, campo, lote, stockAgro, mapaUrl = null) {
  const fecha = orden.fecha ? new Date(orden.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
  const superficie = orden.superficie_ha_real || haTrabajables(lote) || haTrabajables(campo) || '—'
  // Pulverización: los productos van en el orden de carga de la máquina
  const esAplic = ['Pulverizacion', 'Fertilizacion'].includes(orden.tipo)
  // Aplicación selectiva (WD): productos y caldo sobre las ha con producto
  const cobO = coberturaDe(orden)
  const haProdO = cobO < 1 && parseFloat(superficie) ? Math.round(parseFloat(superficie) * cobO * 10) / 10 : null
  const supProdO = haProdO || superficie
  const parciales = esAplic ? (orden.productos || []).filter(p => parseFloat(p.solo_en?.ha) > 0 && !(parseFloat(p.solo_en.ha) >= parseFloat(supProdO))) : []
  const productos = esAplic ? ordenarPorCarga((orden.productos || []).filter(p => !parciales.includes(p)), stockAgro) : (orden.productos || [])

  const filasProductos = productos.map((p, i) => {
    const item = stockAgro.find(s => String(s.id) === String(p.id))
    const totalUso = totalProducto(p, supProdO)
    const dosisVer = dosisProducto(p, supProdO)
    const pres = totalUso ? enPresentaciones(totalUso, item) : ''
    return `<tr>
      <td style="padding:8px 12px;border-bottom:1px solid #ddd;font-weight:500;">${esAplic ? `<b style="color:#1E5C2E;">${i + 1}.</b> ` : ''}${item?.insumo || p.nombre || '—'}${p.aporta_contratista ? '<div style="font-size:11px;color:#1A3D6B;">lo pone el contratista</div>' : ''}${pres ? `<div style="font-size:11px;color:#666;">≈ ${pres}</div>` : ''}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:center;">${item?.tipo || '—'}${esAplic && infoFormulacion(item) ? `<div style="font-size:10px;color:#666;">${infoFormulacion(item).corto}</div>` : ''}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:center;font-weight:600;">${fmtDosis(dosisVer)} ${p.unidad || item?.unidad || ''}/ha</td>
      <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:right;font-weight:700;color:#1E5C2E;">${totalUso ? totalUso.toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' ' + (item?.unidad || '') : '—'}</td>
    </tr>`
  }).join('')

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Orden de trabajo — ${orden.tipo}</title>
  <style>
    @media print { .no-print { display: none; } body { margin: 0; } }
    body { font-family: Arial, sans-serif; background: #fff; margin: 0; padding: 0; }
    * { box-sizing: border-box; }
  </style>
</head>
<body>
  <div class="no-print" style="position:fixed;top:10px;right:10px;z-index:999;">
    <button onclick="window.print()" style="padding:8px 20px;font-size:14px;cursor:pointer;background:#1A3D6B;color:#fff;border:none;border-radius:6px;margin-right:8px;">🖨️ Imprimir / Guardar PDF</button>
    <button onclick="window.close()" style="padding:8px 14px;font-size:13px;cursor:pointer;background:#fff;border:1px solid #ccc;border-radius:6px;">Cerrar</button>
  </div>
  <div style="max-width:680px;margin:0 auto;padding:24px;">
    <!-- Header verde -->
    <div style="background:#1E5C2E;color:#fff;padding:16px 20px;border-radius:8px 8px 0 0;">
      <div style="font-size:18px;font-weight:900;letter-spacing:1px;margin-bottom:4px;">ORDEN DE TRABAJO — ${orden.tipo.toUpperCase()}</div>
      <div style="font-size:13px;opacity:0.9;">${campo?.nombre || '—'} ${lote ? `· Lote ${lote.numero}` : ''} · ${superficie} ha · ${fecha}</div>
    </div>
    <!-- Cuerpo -->
    <div style="border:2px solid #1E5C2E;border-top:none;border-radius:0 0 8px 8px;padding:20px;">
      ${orden.proveedor ? `<div style="margin-bottom:16px;font-size:13px;"><span style="color:#666;">Operario / Equipo:</span> <strong>${orden.proveedor}</strong></div>` : ''}
      ${mapaUrl ? `<div style="margin-bottom:18px;border:1px solid #e5e5e5;border-radius:6px;padding:6px;"><img src="${mapaUrl}" style="width:100%;display:block;" alt="Mapa del campo">${parciales.map(p => `<div style="font-size:12px;padding:8px 6px 2px;">${muestraRayada} <b>${p.solo_en.nombre || 'Parte rayada'}</b>: agregar ${fmtCant(totalProducto(p, supProdO))} ${p.unidad || ''} de ${(stockAgro.find(s => String(s.id) === String(p.id))?.insumo || '').trim()}</div>`).join('')}</div>` : ''}
      ${orden.descripcion ? `<div style="margin-bottom:16px;font-size:13px;"><span style="color:#666;">Descripción:</span> ${orden.descripcion}</div>` : ''}
      ${haProdO ? `<div style="margin-bottom:16px;padding:10px 14px;background:#FFF6E0;border:1px solid #E0B040;border-radius:6px;font-size:13px;">🎯 <b>Aplicación selectiva (WD)</b>: se estima producto en el <b>${Math.round(cobO * 1000) / 10}%</b> de la superficie → <b>${haProdO.toLocaleString('es-AR')} ha</b> de ${superficie} ha. Dosis = la del caldo donde se aplica; totales y tanques calculados sobre ${haProdO.toLocaleString('es-AR')} ha.</div>` : ''}
      ${productos.length > 0 ? `
      <div style="font-size:11px;font-weight:700;color:#1E5C2E;text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Insumos aplicados${esAplic ? ' — en orden de carga' : ''}</div>
      ${esAplic ? `<div style="font-size:11px;color:#666;margin:-6px 0 10px;">Con la máquina por la mitad o 3/4 de agua y el agitador andando, cargar de arriba para abajo; al final completar con agua.</div>` : ''}
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="background:#f0f7f1;">
            <th style="padding:8px 12px;text-align:left;border-bottom:2px solid #1E5C2E;font-size:11px;text-transform:uppercase;color:#1E5C2E;">Producto</th>
            <th style="padding:8px 12px;text-align:center;border-bottom:2px solid #1E5C2E;font-size:11px;text-transform:uppercase;color:#1E5C2E;">Tipo</th>
            <th style="padding:8px 12px;text-align:center;border-bottom:2px solid #1E5C2E;font-size:11px;text-transform:uppercase;color:#1E5C2E;">Dosis/ha</th>
            <th style="padding:8px 12px;text-align:right;border-bottom:2px solid #1E5C2E;font-size:11px;text-transform:uppercase;color:#1E5C2E;">Total (${supProdO} ha${haProdO ? ' c/producto' : ''})</th>
          </tr>
        </thead>
        <tbody>${filasProductos}</tbody>
      </table>${htmlCaldoTanques(orden.caldo_l_ha, orden.capacidad_tanque_l, supProdO, productos, stockAgro)}${htmlProductosParciales(parciales, orden, parseFloat(supProdO), stockAgro)}` : '<div style="color:#999;font-size:13px;">Sin productos asignados.</div>'}
      ${orden.observaciones ? `<div style="margin-top:16px;padding:10px 14px;background:#f9f9f9;border-radius:6px;font-size:13px;color:#555;">${orden.observaciones}</div>` : ''}
    </div>
    <!-- Footer -->
    <div style="text-align:right;font-size:10px;color:#aaa;margin-top:8px;">RAMONDA HNOS S.A. · Pedro Barciocco 1221 · TEL: 3574-442656</div>
  </div>
</body>
</html>`

  return html
}

// Visor de órdenes: muestra la orden (con su mapa) y deja pasar a la
// anterior / siguiente de la lista filtrada con las flechas (en pantalla o
// las del teclado).
const cacheMapasOrden = {}
function VisorOrdenes({ lista, idInicial, campos, stockAgro, onCerrar }) {
  const [idx, setIdx] = useState(Math.max(0, lista.findIndex(o => o.id === idInicial)))
  const [html, setHtml] = useState('')
  const iframeRef = React.useRef(null)
  const o = lista[idx]
  useEffect(() => {
    if (!o) return
    let vivo = true
    const campoO = campos.find(c => c.id === o.campo_id)
    const loteO = campoO?.lotes_agricolas?.find(l => l.id === o.lote_id)
    setHtml(htmlOrdenTrabajo(o, campoO, loteO, stockAgro, cacheMapasOrden[claveMapaOrden(o)] || null))
    if (cacheMapasOrden[claveMapaOrden(o)] === undefined) {
      mapaPintadoDataURL({ destinos: [destinoDeOrden(o, campoO, loteO)], rayados: rayadosDeOrden(o) }).catch(() => null).then(url => {
        cacheMapasOrden[claveMapaOrden(o)] = url
        if (vivo && url) setHtml(htmlOrdenTrabajo(o, campoO, loteO, stockAgro, url))
      })
    }
    return () => { vivo = false }
  }, [idx, o?.id])
  useEffect(() => {
    const tecla = e => {
      if (e.key === 'ArrowLeft') setIdx(i => Math.max(0, i - 1))
      else if (e.key === 'ArrowRight') setIdx(i => Math.min(lista.length - 1, i + 1))
      else if (e.key === 'Escape') onCerrar()
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [lista.length])
  if (!o) return null
  const campoO = campos.find(c => c.id === o.campo_id)
  const loteO = campoO?.lotes_agricolas?.find(l => l.id === o.lote_id)
  const b = (dis) => ({ padding: '8px 14px', fontSize: 14, fontWeight: 600, borderRadius: 8, border: '1px solid #555', background: dis ? '#333' : '#fff', color: dis ? '#777' : '#1F4D35', cursor: dis ? 'default' : 'pointer' })
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,.75)', display: 'flex', flexDirection: 'column' }} onClick={onCerrar}>
      <div onClick={e => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', flexWrap: 'wrap', color: '#fff' }}>
        <button style={b(idx === 0)} disabled={idx === 0} onClick={() => setIdx(i => i - 1)}>‹ Anterior</button>
        <div style={{ flex: 1, textAlign: 'center', fontSize: 14 }}>
          <b>{idx + 1} de {lista.length}</b> · {o.tipo} · {campoO?.nombre || '—'}{loteO ? ` · Lote ${loteO.numero}` : ''} · {o.fecha ? new Date(o.fecha + 'T12:00:00').toLocaleDateString('es-AR') : ''}
        </div>
        <button style={b(idx === lista.length - 1)} disabled={idx === lista.length - 1} onClick={() => setIdx(i => i + 1)}>Siguiente ›</button>
        <button style={b(false)} onClick={() => iframeRef.current?.contentWindow?.print()}>🖨 Imprimir</button>
        <button style={b(false)} onClick={onCerrar}>✕</button>
      </div>
      <div onClick={e => e.stopPropagation()} style={{ flex: 1, padding: '0 14px 14px' }}>
        <iframe ref={iframeRef} title="Orden de trabajo" srcDoc={html} style={{ width: '100%', height: '100%', border: 'none', borderRadius: 8, background: '#fff' }} />
      </div>
    </div>
  )
}

// Abre la orden en una ventana nueva (con el mapa y el lote pintado, si hay)
async function generarOrdenTrabajo(orden, campo, lote, stockAgro) {
  const win = window.open('', '_blank')
  if (win) win.document.write('<p style="font-family:Arial;padding:20px;color:#888">Armando la orden…</p>')
  let mapa = null
  try { mapa = await mapaPintadoDataURL({ destinos: [destinoDeOrden(orden, campo, lote)], rayados: rayadosDeOrden(orden) }) } catch (e) { mapa = null }
  const html = htmlOrdenTrabajo(orden, campo, lote, stockAgro, mapa)
  if (win) { win.document.open(); win.document.write(html); win.document.close() }
}

// Orden combinada "para la aplicadora" — junta varias órdenes (mismos
// productos/dosis, distintos lotes) en una sola hoja, con la superficie
// total y el total de cada producto sumado — así el operario carga la
// máquina una sola vez, aunque en el sistema haya quedado registrado por
// lote separado para que la rentabilidad de cada uno sea correcta.
function generarOrdenAplicacionCombinada(ordenes, camposLista, stockAgro) {
  const primera = ordenes[0]
  const fecha = primera.fecha ? new Date(primera.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
  const superficieTotal = ordenes.reduce((s, o) => s + (parseFloat(o.superficie_ha_real) || 0), 0)
  // WD: ha que reciben producto (cada orden con su %)
  const supProdTotal = Math.round(ordenes.reduce((s, o) => s + (parseFloat(o.superficie_ha_real) || 0) * coberturaDe(o), 0) * 10) / 10

  const filasLotes = ordenes.map(o => {
    const campo = camposLista.find(c => c.id === o.campo_id)
    const lote = campo?.lotes_agricolas?.find(l => l.id === o.lote_id)
    return `<tr>
      <td style="padding:6px 12px;border-bottom:1px solid #ddd;">${campo?.nombre || '—'}</td>
      <td style="padding:6px 12px;border-bottom:1px solid #ddd;">${lote ? 'Lote ' + lote.numero : 'Todo el campo'}</td>
      <td style="padding:6px 12px;border-bottom:1px solid #ddd;text-align:right;font-weight:600;">${(parseFloat(o.superficie_ha_real) || 0).toLocaleString('es-AR')} ha</td>
    </tr>`
  }).join('')

  // Suma el total de cada producto (mismo id) entre todas las órdenes elegidas
  const productosMapa = {}
  ordenes.forEach(o => (o.productos || []).forEach(p => {
    if (!productosMapa[p.id]) productosMapa[p.id] = { ...p, total: 0 }
    productosMapa[p.id].total += parseFloat(p.total) || 0
  }))
  const esAplic = ['Pulverizacion', 'Fertilizacion'].includes(primera.tipo)
  const filasProductos = (esAplic ? ordenarPorCarga(Object.values(productosMapa), stockAgro) : Object.values(productosMapa)).map((p, i) => {
    const item = stockAgro.find(s => String(s.id) === String(p.id))
    const pres = enPresentaciones(p.total, item)
    const dosisVer = numOk(p.dosis) ?? (supProdTotal ? Math.round(p.total / supProdTotal * 100) / 100 : null)
    return `<tr>
      <td style="padding:8px 12px;border-bottom:1px solid #ddd;font-weight:500;">${esAplic ? `<b style="color:#1E5C2E;">${i + 1}.</b> ` : ''}${item?.insumo || p.nombre || '—'}${p.aporta_contratista ? '<div style="font-size:11px;color:#1A3D6B;">lo pone el contratista</div>' : ''}${pres ? `<div style="font-size:11px;color:#666;">≈ ${pres}</div>` : ''}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:center;">${item?.tipo || '—'}${esAplic && infoFormulacion(item) ? `<div style="font-size:10px;color:#666;">${infoFormulacion(item).corto}</div>` : ''}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:center;font-weight:600;">${fmtDosis(dosisVer)} ${p.unidad || item?.unidad || ''}/ha</td>
      <td style="padding:8px 12px;border-bottom:1px solid #ddd;text-align:right;font-weight:700;color:#1E5C2E;">${p.total.toLocaleString('es-AR', { maximumFractionDigits: 1 })} ${item?.unidad || p.unidad || ''}</td>
    </tr>`
  }).join('')

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Orden de aplicación combinada — ${primera.tipo}</title>
  <style>
    @media print { .no-print { display: none; } body { margin: 0; } }
    body { font-family: Arial, sans-serif; background: #fff; margin: 0; padding: 0; }
    * { box-sizing: border-box; }
  </style>
</head>
<body>
  <div class="no-print" style="position:fixed;top:10px;right:10px;z-index:999;">
    <button onclick="window.print()" style="padding:8px 20px;font-size:14px;cursor:pointer;background:#1A3D6B;color:#fff;border:none;border-radius:6px;margin-right:8px;">🖨️ Imprimir / Guardar PDF</button>
    <button onclick="window.close()" style="padding:8px 14px;font-size:13px;cursor:pointer;background:#fff;border:1px solid #ccc;border-radius:6px;">Cerrar</button>
  </div>
  <div style="max-width:680px;margin:0 auto;padding:24px;">
    <div style="background:#3D1A6B;color:#fff;padding:16px 20px;border-radius:8px 8px 0 0;">
      <div style="font-size:18px;font-weight:900;letter-spacing:1px;margin-bottom:4px;">ORDEN DE APLICACIÓN — ${primera.tipo.toUpperCase()}</div>
      <div style="font-size:13px;opacity:0.9;">Carga combinada · ${ordenes.length} lotes · ${superficieTotal.toLocaleString('es-AR')} ha total · ${fecha}</div>
    </div>
    <div style="border:2px solid #3D1A6B;border-top:none;border-radius:0 0 8px 8px;padding:20px;">
      ${primera.proveedor ? `<div style="margin-bottom:16px;font-size:13px;"><span style="color:#666;">Operario / Equipo:</span> <strong>${primera.proveedor}</strong></div>` : ''}
      <div style="font-size:11px;font-weight:700;color:#3D1A6B;text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Lotes incluidos en esta carga</div>
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:20px;">
        <thead><tr style="background:#f0eafb;">
          <th style="padding:6px 12px;text-align:left;border-bottom:2px solid #3D1A6B;font-size:11px;text-transform:uppercase;color:#3D1A6B;">Campo</th>
          <th style="padding:6px 12px;text-align:left;border-bottom:2px solid #3D1A6B;font-size:11px;text-transform:uppercase;color:#3D1A6B;">Lote</th>
          <th style="padding:6px 12px;text-align:right;border-bottom:2px solid #3D1A6B;font-size:11px;text-transform:uppercase;color:#3D1A6B;">Superficie</th>
        </tr></thead>
        <tbody>${filasLotes}
          <tr style="background:#f0eafb;font-weight:700;"><td colspan="2" style="padding:8px 12px;">TOTAL</td><td style="padding:8px 12px;text-align:right;">${superficieTotal.toLocaleString('es-AR')} ha</td></tr>
        </tbody>
      </table>
      <div style="font-size:11px;font-weight:700;color:#1E5C2E;text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Insumos a cargar en la máquina (total combinado)${esAplic ? ' — en orden de carga' : ''}</div>
      ${esAplic ? `<div style="font-size:11px;color:#666;margin:-6px 0 10px;">Con la máquina por la mitad o 3/4 de agua y el agitador andando, cargar de arriba para abajo; al final completar con agua.</div>` : ''}
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead><tr style="background:#f0f7f1;">
          <th style="padding:8px 12px;text-align:left;border-bottom:2px solid #1E5C2E;font-size:11px;text-transform:uppercase;color:#1E5C2E;">Producto</th>
          <th style="padding:8px 12px;text-align:center;border-bottom:2px solid #1E5C2E;font-size:11px;text-transform:uppercase;color:#1E5C2E;">Tipo</th>
          <th style="padding:8px 12px;text-align:center;border-bottom:2px solid #1E5C2E;font-size:11px;text-transform:uppercase;color:#1E5C2E;">Dosis/ha</th>
          <th style="padding:8px 12px;text-align:right;border-bottom:2px solid #1E5C2E;font-size:11px;text-transform:uppercase;color:#1E5C2E;">Total a cargar</th>
        </tr></thead>
        <tbody>${filasProductos}</tbody>
      </table>${supProdTotal < superficieTotal ? `<div style="margin-top:10px;padding:8px 12px;background:#FFF6E0;border:1px solid #E0B040;border-radius:6px;font-size:12px;">🎯 Aplicación selectiva (WD): producto estimado sobre <b>${supProdTotal.toLocaleString('es-AR')} ha</b> de ${superficieTotal.toLocaleString('es-AR')} ha.</div>` : ''}${htmlCaldoTanques(primera.caldo_l_ha, primera.capacidad_tanque_l, supProdTotal, Object.values(productosMapa), stockAgro)}
      <div style="margin-top:16px;padding:10px 14px;background:#FDF0E0;border-radius:6px;font-size:12px;color:#7A4500;">Esta hoja es solo para la carga de la máquina — en el sistema, este trabajo queda registrado por separado en cada lote, con su propio costo y superficie.</div>
    </div>
    <div style="text-align:right;font-size:10px;color:#aaa;margin-top:8px;">RAMONDA HNOS S.A. · Pedro Barciocco 1221 · TEL: 3574-442656</div>
  </div>
</body>
</html>`

  const win = window.open('', '_blank')
  win.document.write(html)
  win.document.close()
}

async function generarReciboOrden(ordenOrdenes, camposLista, campanas, stockAgro) {
  const numero = await siguienteNumeroRecibo(supabase)
  // Acepta una sola orden (uso normal desde la fila individual) o un array de
  // varias (cuando se pagan juntas, aunque sean de campos distintos) — en ese
  // caso arma UN SOLO comprobante con el detalle de cada campo, no uno por cada.
  const ordenes = Array.isArray(ordenOrdenes) ? ordenOrdenes : [ordenOrdenes]
  const primera = ordenes[0]
  const fecha = primera.fecha ? new Date(primera.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
  const pagos = primera.pagos_detalle || []
  const totalMonto = ordenes.reduce((s, o) => s + (o.costo_total || 0), 0)

  const unidades = ['','UN','DOS','TRES','CUATRO','CINCO','SEIS','SIETE','OCHO','NUEVE','DIEZ','ONCE','DOCE','TRECE','CATORCE','QUINCE','DIECISÉIS','DIECISIETE','DIECIOCHO','DIECINUEVE']
  const decenas = ['','','VEINTE','TREINTA','CUARENTA','CINCUENTA','SESENTA','SETENTA','OCHENTA','NOVENTA']
  const centenas = ['','CIEN','DOSCIENTOS','TRESCIENTOS','CUATROCIENTOS','QUINIENTOS','SEISCIENTOS','SETECIENTOS','OCHOCIENTOS','NOVECIENTOS']
  function nAL(n) {
    if (n === 0) return 'CERO'; let r = ''
    if (n >= 1000000) { const m = Math.floor(n/1000000); r += (m===1?'UN MILLÓN ':nAL(m)+' MILLONES '); n %= 1000000 }
    if (n >= 1000) { const m = Math.floor(n/1000); r += (m===1?'MIL ':nAL(m)+' MIL '); n %= 1000 }
    if (n >= 100) { r += (n===100?'CIEN ':centenas[Math.floor(n/100)]+' '); n %= 100 }
    if (n >= 20) { r += decenas[Math.floor(n/10)]; if (n%10>0) r += ' Y '+unidades[n%10]; r += ' ' }
    else if (n > 0) r += unidades[n]+' '
    return r.trim()
  }
  const entero = Math.floor(totalMonto)
  const centavos = Math.round((totalMonto - entero) * 100)
  const enLetras = nAL(entero) + ' PESOS' + (centavos > 0 ? ' CON ' + nAL(centavos) + ' CENTAVOS' : '') + '.-'

  const filasConcepto = ordenes.map(o => {
    const campo = camposLista.find(c => c.id === o.campo_id)
    const lote = campo?.lotes_agricolas?.find(l => l.id === o.lote_id)
    const campana = campanas.find(c => c.id === o.campana_id)
    // La superficie que se muestra tiene que ser la que se cargó en ESTA
    // orden puntual (superficie_ha_real) — antes usaba la del campo/lote
    // (la de contrato), que a veces no coincide con la hectárea trabajable
    // real y hacía que el recibo mostrara un número distinto al que se
    // había cargado a mano al hacer la orden.
    const superficie = o.superficie_ha_real || haTrabajables(lote) || haTrabajables(campo) || '—'
    return `<tr>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;">${o.tipo} — ${campo?.nombre || ''}${lote ? ` Lote ${lote.numero}` : ''} · ${superficie} ha${campana ? ` · ${campana.nombre}` : ''}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${(o.costo_total || 0).toLocaleString('es-AR')}</td>
    </tr>`
  }).join('')

  const filasPago = pagos.flatMap(p => {
    let desc = p.tipo === 'transferencia' ? 'TRANSFERENCIA' : p.tipo === 'efectivo' ? 'EFECTIVO' : p.tipo === 'cuenta_corriente' ? 'CUENTA CORRIENTE' : p.subtipo_cheque === 'propio' ? 'E-CHEQ PROPIO' : p.subtipo_cheque === 'tercero' ? 'E-CHEQ TERCERO' : (p.tipo || '').toUpperCase()
    if (p.es_paralelo) desc += ' (C2)'
    if (p.subtipo_cheque === 'propio' && p.cheque_propio?.fecha_vencimiento) {
      return [`<tr>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${p.cheque_propio.numero || ''} · ${p.cheque_propio.banco || ''}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${new Date((p.cheque_propio.fecha_cobro || p.cheque_propio.fecha_vencimiento)+'T12:00:00').toLocaleDateString('es-AR')}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${parseFloat(p.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
      </tr>`]
    }
    if (p.subtipo_cheque === 'tercero' && p.cheque_tercero_detalle?.length > 0) {
      return p.cheque_tercero_detalle.map(ch => `<tr>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">#${ch.numero || '—'} · ${ch.banco || '—'}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${(ch.fecha_cobro || ch.fecha_vencimiento) ? new Date((ch.fecha_cobro || ch.fecha_vencimiento)+'T12:00:00').toLocaleDateString('es-AR') : '—'}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${(ch.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
      </tr>`)
    }
    return [`<tr>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;"></td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;"></td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${parseFloat(p.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
    </tr>`]
  }).join('')

  const bloque = `<div style="border:1px solid #333;padding:20px;font-family:Arial,sans-serif;font-size:12px;width:100%;box-sizing:border-box;">
    <table style="width:100%;margin-bottom:10px;"><tr>
      <td style="width:33%;vertical-align:top;"><div style="font-weight:bold;">Pedro Barciocco 1221</div><div>TEL: 3574-442656</div><div style="margin-top:8px;border:1px solid #333;display:inline-block;padding:2px 6px;font-weight:bold;">X &nbsp; NO VALIDO COMO FACTURA</div><div style="font-size:11px;margin-top:2px;">Orden de pago</div></td>
      <td style="width:34%;text-align:center;vertical-align:middle;"><div style="font-size:22px;font-weight:900;">RAMONDA</div><div style="font-size:14px;font-weight:600;">HNOS S.A.</div></td>
      <td style="width:33%;text-align:right;vertical-align:top;"><div>CUIT: &nbsp;30-71682182-6</div><div>I.V.A. &nbsp;Responsable inscripto</div><div style="margin-top:6px;font-weight:bold;">N° ${numero ? String(numero).padStart(6, '0') : '—'}</div></td>
    </tr></table>
    <hr style="border:1px solid #333;margin:8px 0;">
    <table style="width:100%;border:1px solid #333;border-collapse:collapse;">
      <tr><td colspan="2" style="padding:4px 8px;font-weight:bold;background:#f5f5f5;">Entrego a:</td></tr>
      <tr><td style="padding:4px 8px;width:50%;">Nombre: <strong>${primera.proveedor || ''}</strong></td><td style="padding:4px 8px;">I.V.A.: ${primera.iva || ''}</td></tr>
      <tr><td style="padding:4px 8px;">Localidad: ${primera.localidad || ''}</td><td style="padding:4px 8px;">CUIT/DNI: ${primera.cuit || ''}</td></tr>
      <tr><td style="padding:4px 8px;">C.B.U: ${primera.cbu || ''}</td><td style="padding:4px 8px;">FECHA &nbsp;<strong>${fecha}</strong></td></tr>
    </table>
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td colspan="2" style="padding:4px 8px;font-weight:bold;background:#f5f5f5;border-bottom:1px solid #333;">Concepto${ordenes.length > 1 ? ` (${ordenes.length} trabajos)` : ''}</td></tr>
      ${filasConcepto}
    </table>
    ${pagos.length > 0 ? `
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td colspan="4" style="padding:4px 8px;font-weight:bold;background:#f5f5f5;border-bottom:1px solid #333;">Medio de pago</td></tr>
      <tr style="background:#eee;">
        <th style="padding:6px 8px;text-align:left;border-bottom:1px solid #333;font-size:11px;">DESCRIPCIÓN</th>
        <th style="padding:6px 8px;text-align:center;border-bottom:1px solid #333;font-size:11px;">NRO/CHEQUE</th>
        <th style="padding:6px 8px;text-align:center;border-bottom:1px solid #333;font-size:11px;">FECHA DE COBRO</th>
        <th style="padding:6px 8px;text-align:right;border-bottom:1px solid #333;font-size:11px;">IMPORTE</th>
      </tr>
      ${filasPago}
      <tr style="border-top:1px solid #333;"><td colspan="3" style="padding:8px;text-align:right;font-weight:bold;">IMPORTE TOTAL &nbsp; $</td><td style="padding:8px;text-align:right;font-weight:bold;">${totalMonto.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td></tr>
    </table>` : `
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td style="padding:7px 10px;text-align:right;font-weight:bold;">COSTO TOTAL: $${totalMonto.toLocaleString('es-AR')}</td></tr>
    </table>`}
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td style="padding:6px 8px;">Cantidad de pesos: &nbsp;${enLetras}</td></tr>
      <tr><td style="padding:20px 8px 30px 8px;">&nbsp;</td></tr>
      <tr><td style="padding:8px;"><table style="width:100%;"><tr><td style="width:40%;text-align:center;border-top:1px solid #333;">Firma</td><td style="width:20%;"></td><td style="width:40%;text-align:center;border-top:1px solid #333;">DNI</td></tr></table></td></tr>
    </table>
  </div>`

  const win = window.open('', '_blank')
  win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Recibo — ${primera.tipo}</title><style>@media print{.no-print{display:none;}}body{font-family:Arial,sans-serif;background:#fff;padding:10px;}</style></head><body>
    <div style="text-align:right;margin-bottom:10px;" class="no-print"><button onclick="window.print()" style="padding:8px 20px;font-size:14px;cursor:pointer;background:#1A3D6B;color:#fff;border:none;border-radius:6px;">🖨️ Imprimir / Guardar PDF</button></div>
    ${bloque}<div style="border-top:2px dashed #999;margin:16px 0;text-align:center;font-size:11px;color:#999;padding:4px 0;">✂ &nbsp;&nbsp; CORTAR AQUÍ &nbsp;&nbsp; ✂</div>${bloque}
  </body></html>`)
  win.document.close()
}


function generarRemitoOrden(orden, campo, campana, stockAgro) {
  const fecha = orden.fecha ? new Date(orden.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
  const superficie = orden.superficie_ha_real || haTrabajables(campo) || '—'
  const productos = orden.productos || []
  const pagos = orden.pagos_detalle || []

  const filasProductos = productos.map(p => {
    const item = stockAgro.find(s => String(s.id) === String(p.id) || s.insumo === p.nombre)
    const totalKg = fmtCant(totalProducto(p, superficie))
    return `<tr>
      <td style="padding:7px 10px;border-bottom:1px solid #eee;">${item?.insumo || p.nombre || '—'}</td>
      <td style="padding:7px 10px;border-bottom:1px solid #eee;text-align:center;">${item?.tipo || '—'}</td>
      <td style="padding:7px 10px;border-bottom:1px solid #eee;text-align:center;">${fmtDosis(dosisProducto(p, superficie))} ${p.unidad || item?.unidad || ''}/ha</td>
      <td style="padding:7px 10px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">${totalKg} ${item?.unidad || ''}</td>
    </tr>`
  }).join('')

  const gastosFilas = (orden.gastos_propios || []).map(g =>
    `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee;">${g.descripcion}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right;">$${parseFloat(g.monto||0).toLocaleString('es-AR')}</td></tr>`
  ).join('')

  const filasPago = pagos.flatMap(p => {
    let desc = p.tipo === 'transferencia' ? 'TRANSFERENCIA' : p.tipo === 'efectivo' ? 'EFECTIVO' : p.tipo === 'cuenta_corriente' ? 'CUENTA CORRIENTE' : p.subtipo_cheque === 'propio' ? 'E-CHEQ PROPIO' : p.subtipo_cheque === 'tercero' ? 'E-CHEQ TERCERO' : (p.tipo || '').toUpperCase()
    if (p.es_paralelo) desc += ' (C2)'
    if (p.subtipo_cheque === 'propio' && p.cheque_propio?.fecha_vencimiento) {
      return [`<tr>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${p.cheque_propio.numero || ''} · ${p.cheque_propio.banco || ''}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${new Date((p.cheque_propio.fecha_cobro || p.cheque_propio.fecha_vencimiento)+'T12:00:00').toLocaleDateString('es-AR')}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${parseFloat(p.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
      </tr>`]
    }
    if (p.subtipo_cheque === 'tercero' && p.cheque_tercero_detalle?.length > 0) {
      return p.cheque_tercero_detalle.map(ch => `<tr>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">#${ch.numero || '—'} · ${ch.banco || '—'}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${(ch.fecha_cobro || ch.fecha_vencimiento) ? new Date((ch.fecha_cobro || ch.fecha_vencimiento)+'T12:00:00').toLocaleDateString('es-AR') : '—'}</td>
        <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${(ch.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
      </tr>`)
    }
    return [`<tr>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;"></td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;"></td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${parseFloat(p.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td>
    </tr>`]
  }).join('')

  const totalMonto = orden.costo_total || 0
  const unidades = ['','UN','DOS','TRES','CUATRO','CINCO','SEIS','SIETE','OCHO','NUEVE','DIEZ','ONCE','DOCE','TRECE','CATORCE','QUINCE','DIECISÉIS','DIECISIETE','DIECIOCHO','DIECINUEVE']
  const decenas = ['','','VEINTE','TREINTA','CUARENTA','CINCUENTA','SESENTA','SETENTA','OCHENTA','NOVENTA']
  const centenas = ['','CIEN','DOSCIENTOS','TRESCIENTOS','CUATROCIENTOS','QUINIENTOS','SEISCIENTOS','SETECIENTOS','OCHOCIENTOS','NOVECIENTOS']
  function nAL(n) {
    if (n === 0) return 'CERO'; let r = ''
    if (n >= 1000000) { const m = Math.floor(n/1000000); r += (m===1?'UN MILLÓN ':nAL(m)+' MILLONES '); n %= 1000000 }
    if (n >= 1000) { const m = Math.floor(n/1000); r += (m===1?'MIL ':nAL(m)+' MIL '); n %= 1000 }
    if (n >= 100) { r += (n===100?'CIEN ':centenas[Math.floor(n/100)]+' '); n %= 100 }
    if (n >= 20) { r += decenas[Math.floor(n/10)]; if (n%10>0) r += ' Y '+unidades[n%10]; r += ' ' }
    else if (n > 0) r += unidades[n]+' '
    return r.trim()
  }
  const entero = Math.floor(totalMonto)
  const centavos = Math.round((totalMonto - entero) * 100)
  const enLetras = nAL(entero) + ' PESOS' + (centavos > 0 ? ' CON ' + nAL(centavos) + ' CENTAVOS' : '') + '.-'

  const bloque = `<div style="border:1px solid #333;padding:20px;font-family:Arial,sans-serif;font-size:12px;width:100%;box-sizing:border-box;">
    <table style="width:100%;margin-bottom:12px;"><tr>
      <td style="width:33%;vertical-align:top;"><div style="font-weight:bold;">Pedro Barciocco 1221</div><div>TEL: 3574-442656</div><div style="margin-top:6px;font-weight:bold;font-size:13px;">ORDEN DE TRABAJO</div></td>
      <td style="width:34%;text-align:center;vertical-align:middle;"><div style="font-size:22px;font-weight:900;">RAMONDA</div><div style="font-size:14px;font-weight:600;">HNOS S.A.</div></td>
      <td style="width:33%;text-align:right;vertical-align:top;"><div>CUIT: 30-71682182-6</div><div>FECHA: <strong>${fecha}</strong></div></td>
    </tr></table>
    <hr style="border:1px solid #333;margin:8px 0;">
    <table style="width:100%;border:1px solid #333;border-collapse:collapse;margin-bottom:0;">
      <tr><td style="padding:5px 10px;width:50%;"><strong>Campo:</strong> ${campo?.nombre || '—'}</td><td style="padding:5px 10px;"><strong>Campaña:</strong> ${campana?.nombre || '—'}</td></tr>
      <tr><td style="padding:5px 10px;"><strong>Tipo de trabajo:</strong> ${orden.tipo}</td><td style="padding:5px 10px;"><strong>Superficie:</strong> ${superficie} ha</td></tr>
      ${orden.proveedor ? `<tr><td colspan="2" style="padding:5px 10px;"><strong>Contratista:</strong> ${orden.proveedor}${orden.cuit ? ` · CUIT: ${orden.cuit}` : ''}</td></tr>` : ''}
      ${orden.descripcion ? `<tr><td colspan="2" style="padding:5px 10px;"><strong>Descripción:</strong> ${orden.descripcion}</td></tr>` : ''}
    </table>
    ${productos.length > 0 ? `
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr style="background:#f5f5f5;"><td colspan="4" style="padding:5px 10px;font-weight:bold;border-bottom:1px solid #333;">Productos a aplicar</td></tr>
      <tr style="background:#eee;">
        <th style="padding:7px 10px;text-align:left;border-bottom:1px solid #333;font-size:11px;">PRODUCTO</th>
        <th style="padding:7px 10px;text-align:center;border-bottom:1px solid #333;font-size:11px;">TIPO</th>
        <th style="padding:7px 10px;text-align:center;border-bottom:1px solid #333;font-size:11px;">DOSIS/HA</th>
        <th style="padding:7px 10px;text-align:right;border-bottom:1px solid #333;font-size:11px;">TOTAL</th>
      </tr>
      ${filasProductos}
    </table>` : ''}
    ${gastosFilas ? `
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr style="background:#f5f5f5;"><td colspan="2" style="padding:5px 10px;font-weight:bold;border-bottom:1px solid #333;">Gastos propios</td></tr>
      ${gastosFilas}
      <tr><td style="padding:7px 10px;text-align:right;font-weight:bold;">TOTAL:</td><td style="padding:7px 10px;text-align:right;font-weight:bold;">$${(orden.gastos_propios||[]).reduce((s,g)=>s+(parseFloat(g.monto)||0),0).toLocaleString('es-AR')}</td></tr>
    </table>` : ''}
    ${pagos.length > 0 ? `
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr style="background:#f5f5f5;"><td colspan="4" style="padding:5px 10px;font-weight:bold;border-bottom:1px solid #333;">Medio de pago</td></tr>
      <tr style="background:#eee;">
        <th style="padding:6px 8px;text-align:left;border-bottom:1px solid #333;font-size:11px;">DESCRIPCIÓN</th>
        <th style="padding:6px 8px;text-align:center;border-bottom:1px solid #333;font-size:11px;">NRO/CHEQUE</th>
        <th style="padding:6px 8px;text-align:center;border-bottom:1px solid #333;font-size:11px;">FECHA DE COBRO</th>
        <th style="padding:6px 8px;text-align:right;border-bottom:1px solid #333;font-size:11px;">IMPORTE</th>
      </tr>
      ${filasPago}
      <tr style="border-top:1px solid #333;"><td colspan="3" style="padding:8px;text-align:right;font-weight:bold;">IMPORTE TOTAL &nbsp; $</td><td style="padding:8px;text-align:right;font-weight:bold;">${totalMonto.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td></tr>
    </table>
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td style="padding:6px 8px;">Cantidad de pesos: &nbsp;${enLetras}</td></tr>
    </table>` : `
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td style="padding:7px 10px;text-align:right;font-weight:bold;font-size:13px;">COSTO TOTAL: $${totalMonto.toLocaleString('es-AR')}</td></tr>
    </table>`}
    <table style="width:100%;margin-top:30px;"><tr>
      <td style="width:40%;text-align:center;border-top:1px solid #333;">Firma contratista</td>
      <td style="width:20%;"></td>
      <td style="width:40%;text-align:center;border-top:1px solid #333;">Firma Ramonda</td>
    </tr></table>
  </div>`

  const win = window.open('', '_blank')
  win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Orden de trabajo — ${orden.tipo}</title><style>@media print{.no-print{display:none;}}body{font-family:Arial,sans-serif;background:#fff;padding:10px;}</style></head><body>
    <div style="text-align:right;margin-bottom:10px;" class="no-print"><button onclick="window.print()" style="padding:8px 20px;font-size:14px;cursor:pointer;background:#1A3D6B;color:#fff;border:none;border-radius:6px;">🖨️ Imprimir / Guardar PDF</button></div>
    ${bloque}</body></html>`)
  win.document.close()
}

// ── TAB ÓRDENES DE TRABAJO ──
// Cuadrito con lo que va saliendo la aplicación mientras se arma la orden:
// cada producto (total a usar × precio de referencia del stock) más la labor,
// en US$ y en $, total y por hectárea.
function CostoAplicacion({ productos, stockAgro, superficie, cotizacionDolar, costoLaborArs, P }) {
  const dolar = parseFloat(cotizacionDolar) || 0
  const filas = (productos || []).filter(p => p.id).map(p => {
    const item = stockAgro.find(s => String(s.id) === String(p.id))
    const total = p.total ? parseFloat(p.total) : (p.dosis && superficie ? parseFloat(p.dosis) * superficie : 0)
    const usd = parseFloat(item?.precio_referencia_usd) || (parseFloat(item?.precio_referencia) && dolar ? parseFloat(item.precio_referencia) / dolar : 0)
    const ars = parseFloat(item?.precio_referencia) || (usd && dolar ? usd * dolar : 0)
    return { nombre: (item?.insumo || 'Producto').trim(), unidad: p.unidad || item?.unidad || '', total: total || 0, usd, ars, contratista: !!p.aporta_contratista, sinPrecio: !usd && !ars }
  })
  if (!filas.length) return null
  const cuenta = filas.filter(f => !f.contratista)
  const totUsd = cuenta.reduce((a, f) => a + f.total * f.usd, 0)
  const totArs = cuenta.reduce((a, f) => a + f.total * f.ars, 0)
  const labArs = parseFloat(costoLaborArs) || 0
  const labUsd = labArs && dolar ? labArs / dolar : 0
  const ha = parseFloat(superficie) || 0
  const fmtU = n => 'US$ ' + n.toLocaleString('es-AR', { maximumFractionDigits: n < 100 ? 2 : 0 })
  const fmtP = n => '$ ' + Math.round(n).toLocaleString('es-AR')
  const celda = { padding: '4px 6px', fontFamily: 'monospace', textAlign: 'right', whiteSpace: 'nowrap' }
  return (
    <div style={{ background: P.surface, border: `1.5px solid ${P.accent}`, borderRadius: 8, padding: '10px 12px', marginBottom: '1rem' }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: P.accent, textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 6 }}>
        💲 Lo que va saliendo esta aplicación{ha ? ` · ${ha} ha` : ''}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, color: P.text }}>
          <thead>
            <tr style={{ color: P.muted, fontSize: 10, textTransform: 'uppercase' }}>
              <th style={{ textAlign: 'left', padding: '4px 6px' }}>Producto</th>
              <th style={{ ...celda, fontFamily: 'inherit' }}>Total</th>
              <th style={{ ...celda, fontFamily: 'inherit' }}>US$/ha</th>
              <th style={{ ...celda, fontFamily: 'inherit' }}>US$ total</th>
              <th style={{ ...celda, fontFamily: 'inherit' }}>$ total</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f, i) => (
              <tr key={i} style={{ borderTop: `1px solid ${P.border}`, color: f.contratista ? P.muted : P.text }}>
                <td style={{ padding: '4px 6px' }}>{f.nombre}{f.contratista ? ' (lo pone el contratista)' : ''}{f.sinPrecio && !f.contratista ? ' ⚠ sin precio' : ''}</td>
                <td style={celda}>{f.total ? `${(Math.round(f.total * 100) / 100).toLocaleString('es-AR')} ${f.unidad}` : '—'}</td>
                <td style={celda}>{f.contratista || !ha ? '—' : fmtU(f.total * f.usd / ha)}</td>
                <td style={celda}>{f.contratista ? '—' : fmtU(f.total * f.usd)}</td>
                <td style={celda}>{f.contratista ? '—' : fmtP(f.total * f.ars)}</td>
              </tr>
            ))}
            <tr style={{ borderTop: `1.5px solid ${P.text}`, fontWeight: 700 }}>
              <td style={{ padding: '5px 6px' }}>Productos</td>
              <td style={celda}></td>
              <td style={celda}>{ha ? fmtU(totUsd / ha) : '—'}</td>
              <td style={celda}>{fmtU(totUsd)}</td>
              <td style={celda}>{fmtP(totArs)}</td>
            </tr>
            {labArs > 0 && (
              <>
                <tr style={{ borderTop: `1px solid ${P.border}` }}>
                  <td style={{ padding: '4px 6px' }}>Labor / aplicación</td>
                  <td style={celda}></td>
                  <td style={celda}>{ha && labUsd ? fmtU(labUsd / ha) : '—'}</td>
                  <td style={celda}>{labUsd ? fmtU(labUsd) : '—'}</td>
                  <td style={celda}>{fmtP(labArs)}</td>
                </tr>
                <tr style={{ borderTop: `1.5px solid ${P.text}`, fontWeight: 700, color: P.accent }}>
                  <td style={{ padding: '5px 6px' }}>Total aplicación</td>
                  <td style={celda}></td>
                  <td style={celda}>{ha && dolar ? fmtU((totUsd + labUsd) / ha) : '—'}</td>
                  <td style={celda}>{dolar ? fmtU(totUsd + labUsd) : '—'}</td>
                  <td style={celda}>{fmtP(totArs + labArs)}</td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 10.5, color: P.muted, marginTop: 6 }}>
        Con el precio de referencia del stock{dolar ? ` (dólar $${dolar.toLocaleString('es-AR')})` : ''}. Los productos que pone el contratista no suman.
      </div>
    </div>
  )
}

function TabOrdenes({ ordenes, campos, campanas, campanaActiva, stockAgro, cargar, contactos, usuario, mobile, nav, soloAlfalfa, planes = [], cotizacionDolar }) {
  // Los productos de agro se cargan y consumen en cantidades grandes — no
  // hace falta (ni tiene sentido en la práctica) manejar más de un decimal.
  // Se redondea siempre al medio kg/litro más cercano.
  // Totales: de a medio litro/kilo, salvo dosis chica (4 decimales). Si un
  // producto de dosis baja no está marcado como "dosis chica" y el redondeo
  // da 0 (ej. 0,19 kg → 0), se usa el valor exacto: antes quedaba en 0 y no
  // se reservaba ni descontaba nada.
  const redondearMedio = (n, dosisChica) => {
    if (dosisChica) return Math.round(n * 10000) / 10000
    const r = Math.round(n * 2) / 2
    return (r === 0 && n > 0) ? Math.round(n * 10000) / 10000 : r
  }
  // Dosis por ha: 3 decimales; 4 para los productos de dosis muy baja
  // (marcados "dosis chica" en Stock, ej. metsulfurón).
  // La dosis se MUESTRA con 3 decimales, pero si se cargó el total, la
  // dosis exacta (total ÷ ha) queda guardada aparte (dosis_exacta) y es la
  // que se usa para calcular: si no, 10 L en 140 ha daba 0,071 × 140 = 9,94.
  // El TOTAL que se ve en pantalla es el que manda (stock, reparto por lote):
  // antes se recalculaba desde la dosis y, si la dosis había quedado de otro
  // momento (otro producto u otras hectáreas), se descontaba otra cantidad
  // (ej. avisaba que hacían falta 2,5 L con 0,5 cargado).
  const dosisCalc = p => (parseFloat(p.total) > 0 && supProd > 0) ? parseFloat(p.total) / supProd : (parseFloat(p.dosis_exacta) || parseFloat(p.dosis) || 0)
  const redondearDosis = (n, item) => (item?.dosis_chica || Math.abs(n) < 0.01) ? Math.round(n * 10000) / 10000 : Math.round(n * 1000) / 1000
  const [tabInner, setTabInner] = useState('ordenes')
  const [showForm, setShowForm] = useBorrador('agro-orden-abierta', false)
  const [form, setForm] = useBorrador('agro-orden-form', {
    campo_ids: [], campana_id: campanaActiva?.id || '', tipo: '', fecha: hoyLocal(),
    descripcion: '', proveedor: '', es_propia: false, lote_ids: [], superficie_ha: '', ha_por_destino: {}, guardar_ha_trabajables: true,
    productos: [], gastos_propios: [],
    costo_total: '', costo_ha: '', observaciones: '', usa_maquinaria_servicios: false, cantidad_rollos: '', emitir: false, caldo_l_ha: '', capacidad_tanque_l: '',
    empleado1: '', empleado2: '',
  })
  // Empleados (para las órdenes propias: quién hizo el trabajo, así después se
  // les paga su % desde Servicios → Mano de obra, igual que en los servicios)
  const [empleados, setEmpleados] = useState([])
  useEffect(() => {
    supabase.from('empleados').select('id, nombre').eq('activo', true).order('nombre').then(({ data }) => setEmpleados(data || []))
  }, [])
  // Servicio interno: el trabajo propio hecho con maquinaria/personal de
  // Servicios queda como un servicio "propio" (sin caja), vinculado a la
  // orden y con los empleados que trabajaron → aparece en Mano de obra.
  const LABOR_SERVICIOS = { Pulverizacion: 'Pulverización', Fertilizacion: 'Fertilización' }
  async function registrarServicioInterno({ ordenId, ordenIds, tipo, fecha, ha, costo, costoHa, campoNombre, loteNums, campanaNombre, empleado1, empleado2 }) {
    const { data: ya } = await supabase.from('servicios_terceros').select('id').eq('orden_trabajo_id', ordenId).limit(1)
    if (ya?.length) return null
    const { error } = await supabase.from('servicios_terceros').insert({
      cliente: 'Ramonda Hnos SA', labor: LABOR_SERVICIOS[tipo] || tipo, fecha,
      // Igual que los servicios cargados desde Servicios: el monto va en
      // "total". Si todavía no se sabe el valor, queda en 0 / pendiente y se
      // completa después desde Servicios (eso actualiza también la orden).
      hectareas: ha || null, precio_ha: costo ? costoHa : null, total: costo || 0, monto_negro: null,
      campo: campoNombre, nro_lote: loteNums || null,
      cultivo: null, campania: campanaNombre, tipo_servicio: 'propio',
      empleado1: empleado1 || null, empleado2: empleado2 || null,
      orden_trabajo_id: ordenId,
      estado_pago: costo ? 'pagado' : 'pendiente', estado: 'completado',
      observaciones: `Trabajo propio para Agricultura — orden${(ordenIds || []).length > 1 ? 'es' : ''} #${(ordenIds && ordenIds.length ? ordenIds : [ordenId]).join(', #')}`,
      registrado_por: usuario?.id,
    })
    return error
  }
  const [guardando, setGuardando] = useState(false)
  const [filtroTipo, setFiltroTipo] = useState('')
  const [filtroCampo, setFiltroCampo] = useState('')

  // Pagos
  const [showPagos, setShowPagos] = useState(false)
  const [seleccionadas, setSeleccionadas] = useState([])
  const [ordenesParaCombinar, setOrdenesParaCombinar] = useState([])
  const [showLiquidar, setShowLiquidar] = useState(false)
  const [proveedorLiquidar, setProveedorLiquidar] = useState('')
  const [tarifaLiquidar, setTarifaLiquidar] = useState('')
  const [tarifaRolloLiquidar, setTarifaRolloLiquidar] = useState('')
  const [guardandoLiquidar, setGuardandoLiquidar] = useState(false)
  // Órdenes que ya tenían precio y se quieren recalcular con la tarifa nueva
  const [recalcularLiquidar, setRecalcularLiquidar] = useState([])
  // IVA de la liquidación: '' = sin factura. Si el contacto es Responsable
  // Inscripto arranca en 10,5% (labores agrícolas).
  const [ivaLiquidar, setIvaLiquidar] = useState('')
  const [formPagoGrupal, setFormPagoGrupal] = useState({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_ORDEN }], domicilio: '', localidad: '', cuit: '', iva: '', cbu: '' })
  const [guardandoPago, setGuardandoPago] = useState(false)
  const [chequesCartera, setChequesCartera] = useState([])
  const [costosPend, setCostosPend] = useState({})
  const [ordenGuardadaM, setOrdenGuardadaM] = useState(null)
  const [modoProductoM, setModoProductoM] = useState({})

  useEffect(() => {
    supabase.from('cheques').select('*').eq('tipo', 'recibido').eq('estado', 'en_cartera').order('fecha_vencimiento', { ascending: true })
      .then(({ data }) => setChequesCartera(data || []))
  }, [])

  // Uno o varios campos a la vez — se puede pulverizar el mismo tratamiento
  // en lotes de campos distintos con una sola carga.
  const camposSeleccionados = campos.filter(c => (form.campo_ids || []).includes(String(c.id)))
  const campo = camposSeleccionados[0] // se usa para compatibilidad en partes que asumen un solo campo (ej. el mapa)
  const lotesDisponibles = camposSeleccionados.flatMap(c => (c.lotes_agricolas || []).map(l => ({ ...l, campo_id: c.id, campo_nombre: c.nombre })))
  const lotesSeleccionados = (form.lote_ids || []).map(id => lotesDisponibles.find(l => l.id === parseInt(id))).filter(Boolean)
  // Si hay lotes elegidos, la superficie sale de sumarlos. Si no hay
  // ninguno (se va a trabajar "todo el campo" en cada campo elegido), sale
  // de sumar la superficie total de cada campo seleccionado.
  // Antes esto solo miraba "¿hay algún lote elegido?" para decidir entre
  // sumar lotes O campos — pero si se mezcla (lotes específicos de un
  // campo + el campo ENTERO de otro), esa cuenta ignoraba por completo la
  // parte de "campo entero", y el reparto proporcional después salía mal
  // (un campo terminaba con más hectáreas de las que tiene en total). Ahora
  // se arma exactamente igual que lotesAProcesar: lotes elegidos + campos
  // sin ningún lote propio marcado, cada uno con su superficie real.
  // Destinos de la orden: cada lote elegido, más cada campo elegido que no
  // tenga ningún lote marcado ("todo el campo"). Cada uno lleva SUS
  // hectáreas, editables una por una. Por defecto:
  //   1) lo sembrado en el plan de la campaña para ese campo/lote,
  //   2) si no hay plan, las ha trabajables del campo/lote,
  //   3) si no se cargaron, las del contrato.
  // Antes había un solo total que se repartía en proporción a las ha de
  // contrato, y no se podía corregir un campo en particular.
  const camposConLoteSel = new Set(lotesSeleccionados.map(l => l.campo_id))
  const destinos = [
    ...lotesSeleccionados.map(l => ({ campoId: l.campo_id, lote: l })),
    // Unidad productiva (ej. Bobo = Bobo/Ramonda + Bobo/García): si se marcó
    // algún lote de la unidad, van solo los lotes marcados — los otros campos
    // de la misma unidad NO entran enteros.
    ...camposSeleccionados.filter(c => !camposConLoteSel.has(c.id) && !(c.unidad_productiva && lotesSeleccionados.some(l => campos.find(x => x.id === l.campo_id)?.unidad_productiva === c.unidad_productiva))).map(c => ({ campoId: c.id, lote: null })),
  ].map(d => {
    const campoD = campos.find(c => c.id === d.campoId)
    const key = `${d.campoId}-${d.lote ? d.lote.id : 'todo'}`
    const planesD = planes.filter(p => String(p.campana_id) === String(form.campana_id) && p.campo_id === d.campoId && (d.lote ? p.lote_id === d.lote.id : !p.lote_id))
    // Fina y gruesa en el mismo campo/lote (ej. trigo y después maíz en Vidal)
    // son las mismas hectáreas: antes se sumaban y daba el doble (124 en vez
    // de 62). Se suma por separado lo de invierno y lo de verano (así un campo
    // partido en soja + maíz sigue sumando) y se toma el mayor de los dos.
    const esFina = p => /trigo|cebada|avena|centeno|colza|carinata|arveja|garbanzo|lenteja/i.test(p.cultivo || '')
    const haFina = planesD.filter(esFina).reduce((sum, p) => sum + (parseFloat(p.superficie_ha) || 0), 0)
    const haGruesa = planesD.filter(p => !esFina(p)).reduce((sum, p) => sum + (parseFloat(p.superficie_ha) || 0), 0)
    const haPlan = Math.max(haFina, haGruesa)
    const haTrab = haTrabajables(d.lote || campoD)
    const haDefault = haPlan || haTrab
    const origen = haPlan ? 'sembrado en la campaña' : (parseFloat((d.lote || campoD)?.superficie_trabajable_ha) ? 'trabajables' : 'contrato')
    const editado = form.ha_por_destino?.[key]
    const ha = editado !== undefined && editado !== '' ? (parseFloat(editado) || 0) : haDefault
    return { ...d, key, campo: campoD, nombre: `${campoD?.nombre || ''}${d.lote ? ` · Lote ${d.lote.numero}` : ''}`, haDefault, haTrab, origen, ha, editado }
  })
  const superficieBase = destinos.reduce((sum, d) => sum + d.haDefault, 0)
  const superficie = destinos.reduce((sum, d) => sum + d.ha, 0)
  // Aplicación selectiva (WD / sensores): el producto se tira solo en un %
  // estimado de la superficie. Las hectáreas de la orden (labor, costo) son
  // las totales; los productos se calculan sobre superficie × %.
  const coberturaFactor = coberturaDe(form)
  const supProd = superficie * coberturaFactor
  const setHaDestino = (key, valor) => setForm(prev => ({ ...prev, ha_por_destino: { ...(prev.ha_por_destino || {}), [key]: valor } }))
  // Tabla de hectáreas por destino (la usan el formulario de PC y el del celular)
  const tablaHectareas = (est = {}) => {
    const c = { muted: est.muted || S.muted, hint: est.hint || S.hint, border: est.border || S.border, text: est.text || S.text, accent: est.accent || S.green, bg: est.bg || 'transparent', input: est.input || {} }
    if (!destinos.length) return <div style={{ fontSize: 12, color: c.hint }}>Elegí uno o más campos/lotes.</div>
    const corregidos = destinos.filter(d => d.editado !== undefined && d.editado !== '' && Math.abs(d.ha - d.haTrab) > 0.001)
    return (
      <div>
        <div style={{ border: `1px solid ${c.border}`, borderRadius: 8, overflow: 'hidden' }}>
          {destinos.map(d => (
            <div key={d.key} style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8, alignItems: 'center', padding: '7px 10px', borderBottom: `1px solid ${c.border}` }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: c.text }}>{d.nombre}</div>
                <div style={{ fontSize: 10, color: c.hint }}>{d.haDefault.toLocaleString('es-AR')} ha {d.origen}</div>
              </div>
              <input type="number" step="0.1" value={d.editado !== undefined ? d.editado : String(d.haDefault || '')} onChange={e => setHaDestino(d.key, e.target.value)}
                style={{ width: '100%', padding: '7px 8px', border: `1px solid ${d.editado !== undefined && d.editado !== '' && Math.abs(d.ha - d.haDefault) > 0.001 ? c.accent : c.border}`, borderRadius: 6, fontSize: 14, fontFamily: 'monospace', fontWeight: 600, textAlign: 'right', boxSizing: 'border-box', ...c.input }} />
            </div>
          ))}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8, padding: '8px 10px', background: c.bg, fontWeight: 700, fontSize: 13, color: c.text }}>
            <span>Total</span><span style={{ textAlign: 'right', fontFamily: 'monospace', color: c.accent }}>{superficie.toLocaleString('es-AR')} ha</span>
          </div>
        </div>
        {corregidos.length > 0 && (
          <label style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginTop: 6, fontSize: 11, color: c.muted, cursor: 'pointer' }}>
            <input type="checkbox" checked={form.guardar_ha_trabajables !== false} onChange={e => setForm({ ...form, guardar_ha_trabajables: e.target.checked })} />
            <span>Guardar estas hectáreas como "ha trabajables" de {corregidos.map(d => d.nombre).join(', ')}, para que la próxima orden ya arranque con ese número (el alquiler sigue con las de contrato).</span>
          </label>
        )}
      </div>
    )
  }

  // Confirmar una orden EMITIDA como realizada: se corrigen fecha, ha y lo que
  // realmente se usó, y recién ahí se descuenta el stock (y se registra el
  // gasto propio, si lo hay).
  const [confirmando, setConfirmando] = useState(null) // { id, fecha, ha, productos }
  const [mostrarPlanTanques, setMostrarPlanTanques] = useState(false)
  const [visorOrden, setVisorOrden] = useState(null)
  // ── Corregir datos de una orden YA REALIZADA ──
  // Solo lo que no mueve stock: quién la hizo, operarios, fecha, descripción
  // y observaciones. El contratista y el costo se pueden cambiar mientras no
  // esté pagada (cambian a quién se le debe y cuánto). Productos y dosis no.
  const [editandoDatos, setEditandoDatos] = useState(null)
  async function guardarDatosOrden(o) {
    const d = editandoDatos
    const pagada = o.estado_pago === 'pagado'
    const cambios = {
      descripcion: d.descripcion.trim() || null,
      observaciones: d.observaciones.trim() || null,
    }
    if (d.fecha) { cambios.fecha = d.fecha; cambios.fecha_realizada = d.fecha }
    if (!o.es_propia && !pagada) {
      cambios.proveedor = d.proveedor || null
      const cHa = parseFloat(d.costo_ha)
      const ha = parseFloat(o.superficie_ha_real) || 0
      if (cHa > 0) { cambios.costo_ha = cHa; cambios.costo_total = ha ? Math.round(cHa * ha) : o.costo_total }
      else if (d.costo_ha === '') { cambios.costo_ha = null; cambios.costo_total = null }
    }
    if (o.es_propia) { cambios.empleado1 = d.empleado1 || null; cambios.empleado2 = d.empleado2 || null }
    const { error } = await supabase.from('ordenes_trabajo').update(cambios).eq('id', o.id)
    if (error) { alert('No se pudo guardar: ' + error.message); return }
    // Si el trabajo propio ya está en Servicios, se corrigen ahí también
    // la fecha y los empleados para que no queden distintos.
    if (o.es_propia) {
      const serv = { empleado1: cambios.empleado1, empleado2: cambios.empleado2 }
      if (d.fecha) serv.fecha = d.fecha
      const { error: e2 } = await supabase.from('servicios_terceros').update(serv).eq('orden_trabajo_id', o.id)
      if (e2) alert('La orden se guardó, pero no se pudo actualizar en Servicios: ' + e2.message)
    }
    // Si es una siembra, la fecha de siembra de la campaña acompaña
    if (d.fecha && d.fecha !== o.fecha) {
      const { error: e3 } = await sincronizarFechaSiembra(supabase, o, d.fecha)
      if (e3) alert('La orden se guardó, pero no se pudo corregir la fecha de siembra en la campaña: ' + e3.message)
    }
    setEditandoDatos(null)
    await cargar()
  }
  async function confirmarRealizada(o) {
    const c = confirmando
    const ha = parseFloat(c.ha) || parseFloat(o.superficie_ha_real) || 0
    const productos = []
    // Si en la confirmación cambiaron los kg de semilla, el curasemilla
    // automático acompaña.
    const prodsConf = sincronizarCurasemilla(c.productos, stockAgro, ha, { agregar: false })
    for (const p of prodsConf) {
      const item = stockAgro.find(x => String(x.id) === String(p.id))
      const tot = parseFloat(String(p.total).replace(',', '.')) || 0
      let descontado
      if (p.id && tot > 0 && !p.aporta_contratista) {
        const usado = redondearMedio(tot, item?.dosis_chica)
        const disp = parseFloat(item?.cantidad) || 0
        if (usado > disp && !confirm(`No alcanza el stock de ${item?.insumo || 'un producto'}: hacen falta ${usado.toLocaleString('es-AR')} y hay ${disp.toLocaleString('es-AR')}. Va a quedar en negativo. ¿Seguir?`)) return
        const { error } = await supabase.rpc('incrementar_stock_agro', { p_id: parseInt(p.id), p_delta: -usado })
        if (error) { alert('Error al descontar stock: ' + error.message); return }
        descontado = usado
      }
      const dolar = parseFloat(o.cotizacion_usd) || cotizacionDolar || null
      const precioArs = parseFloat(item?.precio_referencia) || null
      const precioUsd = parseFloat(item?.precio_referencia_usd) || (precioArs && dolar ? Math.round(precioArs / dolar * 10000) / 10000 : null)
      const haProd = ha * coberturaDe(o)
      productos.push({ ...p, total: String(tot), dosis: haProd ? String(redondearDosis(tot / haProd, item)) : p.dosis, dosis_exacta: haProd ? tot / haProd : p.dosis_exacta, descontado_real: descontado, precio_ars: precioArs, precio_usd: precioUsd })
    }
    let cajaId = o.caja_oficial_id || null
    const gp = (o.gastos_propios || []).reduce((s, g) => s + (parseFloat(g.monto) || 0), 0)
    if (o.es_propia && gp > 0 && !cajaId) {
      const campoO = campos.find(x => x.id === o.campo_id)
      const { data: co, error } = await supabase.from('caja_oficial').insert({ fecha: c.fecha, tipo: 'egreso', categoria: 'Gasto propio agricultura', descripcion: `${o.tipo} — ${campoO?.nombre || ''}`, monto: gp, forma_pago: 'interno' }).select().single()
      if (error) { alert('Error al registrar el gasto propio: ' + error.message); return }
      cajaId = co?.id || null
    }
    // Contratista que realmente lo hizo (puede no ser el de la orden) y su costo/ha
    const costoHa = parseFloat(c.costo_ha) > 0 ? parseFloat(c.costo_ha) : (parseFloat(o.costo_ha) || null)
    const costoTotal = costoHa && ha ? Math.round(costoHa * ha) : o.costo_total
    const { error } = await supabase.from('ordenes_trabajo').update({
      estado: 'completado', fecha: c.fecha, fecha_realizada: c.fecha, superficie_ha_real: ha || o.superficie_ha_real,
      productos, costo_total: costoTotal, costo_ha: costoHa, caja_oficial_id: cajaId,
      ...(o.es_propia ? {} : { proveedor: c.proveedor || o.proveedor || null }),
    }).eq('id', o.id)
    if (error) { alert('El stock se descontó, pero no se pudo actualizar la orden: ' + error.message); return }
    // Trabajo propio con maquinaria/personal de Servicios: recién al hacerse
    // se registra el servicio interno (con los empleados que trabajaron).
    if (o.es_propia && (o.usa_maquinaria_servicios || c.empleado1 || c.empleado2)) {
      if (c.empleado1 !== undefined) await supabase.from('ordenes_trabajo').update({ usa_maquinaria_servicios: true, empleado1: c.empleado1 || null, empleado2: c.empleado2 || null }).eq('id', o.id)
      const campoO = campos.find(x => x.id === o.campo_id)
      const loteO = campoO?.lotes_agricolas?.find(l => l.id === o.lote_id)
      const errServ = await registrarServicioInterno({
        ordenId: o.id, tipo: o.tipo, fecha: c.fecha, ha, costo: parseFloat(costoTotal) || 0, costoHa,
        campoNombre: campoO?.nombre || '', loteNums: loteO?.numero || null,
        campanaNombre: campanas.find(x => x.id === o.campana_id)?.nombre || '',
        empleado1: c.empleado1 ?? o.empleado1, empleado2: c.empleado2 ?? o.empleado2,
      })
      if (errServ) alert('La orden se confirmó, pero no se pudo reflejar el trabajo en Servicios: ' + errServ.message)
    }
    setConfirmando(null)
    await cargar()
  }

  function addProducto() { setForm(prev => ({...prev, productos: [...prev.productos, { id: '', dosis: '', unidad: '', total: '' }]})) }
  useEffect(() => {
    if (!(supProd > 0)) return
    setForm(prev => {
      let cambio = false
      const productos = (prev.productos || []).map(p => {
        const it = stockAgro.find(x => String(x.id) === String(p.id))
        if (p.ancla === 'total' && parseFloat(p.total) > 0) {
          const d = String(redondearDosis(parseFloat(p.total) / supProd, it))
          if (d === p.dosis) return p
          cambio = true; return { ...p, dosis: d, dosis_exacta: parseFloat(p.total) / supProd }
        }
        if (parseFloat(p.dosis) > 0) {
          const t = String((parseFloat(p.dosis) * supProd).toFixed(2))
          if (t === p.total) return p
          cambio = true; return { ...p, total: t, dosis_exacta: null }
        }
        return p
      })
      return cambio ? { ...prev, productos } : prev
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supProd])
  function updProducto(idx, updates) { setForm(prev => ({...prev, productos: prev.productos.map((p, i) => i === idx ? {...p, ...updates} : p)})) }
  function removeProducto(idx) { setForm({...form, productos: form.productos.filter((_, i) => i !== idx), ...(form.productos[idx]?.auto_cura ? { sin_cura: true } : {})}) }
  // Curasemilla automático según los kg de semilla de la orden de siembra
  useEffect(() => {
    if ((form.tipo || '').toLowerCase() !== 'siembra' || form.sin_cura) return
    setForm(prev => {
      const productos = sincronizarCurasemilla(prev.productos, stockAgro, supProd)
      return productos === prev.productos ? prev : { ...prev, productos }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.tipo, form.productos, form.sin_cura, supProd, stockAgro])
  function addGasto() { setForm({...form, gastos_propios: [...form.gastos_propios, { descripcion: '', monto: '' }]}) }
  function updGasto(idx, key, val) { setForm({...form, gastos_propios: form.gastos_propios.map((g, i) => i === idx ? {...g, [key]: val} : g)}) }

  const totalGastosPropios = form.gastos_propios.reduce((s, g) => s + (parseFloat(g.monto) || 0), 0)

  // ── Editar una orden EMITIDA (todavía no se hizo) ──
  // Como no descontó stock ni movió caja, se puede cambiar todo (campo, lote,
  // fecha, productos, dosis, contratista, costo) y se guarda sobre la misma
  // orden. Queda emitida: el stock se descuenta recién al marcarla realizada.
  const [editandoOrden, setEditandoOrden] = useBorrador('agro-orden-editando', null) // se guarda con el borrador del formulario: si se recarga la página, sigue editando la misma orden
  const formOrdenVacio = () => ({ campo_ids: [], campana_id: campanaActiva?.id || '', tipo: '', fecha: hoyLocal(), descripcion: '', proveedor: '', es_propia: false, lote_ids: [], ha_por_destino: {}, guardar_ha_trabajables: true, superficie_ha: '', productos: [], gastos_propios: [], costo_total: '', costo_ha: '', observaciones: '', usa_maquinaria_servicios: false, cantidad_rollos: '', emitir: false, caldo_l_ha: '', capacidad_tanque_l: '', empleado1: '', empleado2: '' })

  // ── Stock libre: lo que queda después de las órdenes EMITIDAS ──
  // El stock físico se descuenta recién al marcar ✓ Realizada, así que si se
  // emiten varias órdenes del mismo producto el stock "parece" alcanzar para
  // todas. Acá se resta lo que ya tienen reservado las OTRAS órdenes emitidas
  // (no la que se está editando, ni lo que pone el contratista).
  function reservadoOtrasOrdenes(prodId) {
    return ordenes.filter(o => o.estado === 'emitida' && o.id !== editandoOrden?.id)
      .flatMap(o => o.productos || [])
      .filter(p => String(p.id) === String(prodId) && !p.aporta_contratista)
      .reduce((t, p) => t + (parseFloat(p.total) || 0), 0)
  }
  function libreDespuesDeOrdenes(item) {
    if (!item) return null
    return (parseFloat(item.cantidad) || 0) - reservadoOtrasOrdenes(item.id)
  }
  // Productos de la orden que no alcanzan con lo libre → texto para avisar
  function avisoFaltantesStock() {
    const faltan = (form.productos || []).filter(p => p.id && !p.aporta_contratista).map(p => {
      const item = stockAgro.find(s => String(s.id) === String(p.id))
      const total = parseFloat(p.total) || ((parseFloat(p.dosis) || 0) * (supProd || 0))
      const libre = libreDespuesDeOrdenes(item)
      if (!item || libre == null || total <= libre + 0.001) return null
      const reservado = reservadoOtrasOrdenes(item.id)
      return `• ${item.insumo}: esta orden usa ${total.toLocaleString('es-AR', { maximumFractionDigits: 2 })} ${item.unidad}; stock ${(parseFloat(item.cantidad) || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}${reservado ? ` − ${reservado.toLocaleString('es-AR', { maximumFractionDigits: 1 })} reservado en otras órdenes emitidas` : ''} = ${libre.toLocaleString('es-AR', { maximumFractionDigits: 1 })} libre → faltan ${(total - libre).toLocaleString('es-AR', { maximumFractionDigits: 1 })}`
    }).filter(Boolean)
    return faltan.length ? faltan.join('\n') : null
  }
  function editarOrden(o) {
    const str = v => v != null ? String(v) : ''
    setEditandoOrden(o)
    setConfirmando(null)
    setForm({
      ...formOrdenVacio(),
      campo_ids: [String(o.campo_id)], lote_ids: o.lote_id ? [String(o.lote_id)] : [],
      campana_id: o.campana_id || '', tipo: o.tipo || '', fecha: o.fecha || hoyLocal(),
      descripcion: o.descripcion || '', proveedor: o.proveedor || '', es_propia: !!o.es_propia,
      ha_por_destino: { [`${o.campo_id}-${o.lote_id || 'todo'}`]: str(o.superficie_ha_real) }, guardar_ha_trabajables: false,
      productos: (o.productos || []).map(p => ({ ...p })), gastos_propios: o.gastos_propios || [],
      costo_total: str(o.costo_total), costo_ha: str(o.costo_ha), observaciones: o.observaciones || '',
      usa_maquinaria_servicios: !!o.usa_maquinaria_servicios, cantidad_rollos: str(o.cantidad_rollos), kg_silo: str(o.kg_silo), emitir: true,
      caldo_l_ha: str(o.caldo_l_ha), capacidad_tanque_l: str(o.capacidad_tanque_l), cobertura_pct: str(o.cobertura_pct),
      empleado1: o.empleado1 || '', empleado2: o.empleado2 || '', cotizacion_usd: str(o.cotizacion_usd),
    })
    setShowForm(true)
    try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch { /* nada */ }
  }
  function cerrarFormOrden() {
    setShowForm(false)
    if (editandoOrden) { setEditandoOrden(null); setForm(formOrdenVacio()) }
  }
  async function guardarEdicionOrden() {
    const o = editandoOrden
    if (!form.tipo) { alert('Elegí el tipo de trabajo'); return }
    if (destinos.length !== 1) { alert('Al editar, la orden tiene que quedar en UN solo campo o lote. Si el trabajo también va en otro campo/lote, cargá una orden nueva para ese.'); return }
    { const faltan = avisoFaltantesStock(); if (faltan && !confirm(`⚠ No alcanza el stock libre (contando las otras órdenes emitidas que todavía no se hicieron):\n\n${faltan}\n\n¿Guardar los cambios igual?`)) return }
    const repetidos = [...new Set((form.productos || []).filter(p => p.id).map(p => String(p.id)).filter((id, i, arr) => arr.indexOf(id) !== i))]
    if (repetidos.length) {
      const nombres = repetidos.map(id => stockAgro.find(x => String(x.id) === id)?.insumo || 'un producto').join(', ')
      if (!confirm(`Ojo: ${nombres} está cargado más de una vez en la orden. ¿Es correcto?`)) return
    }
    const d = destinos[0]
    const ha = d.ha
    if (!(ha > 0) && form.tipo !== 'Confeccion de rollo' && !confirm('La orden quedó sin hectáreas. ¿Guardarla igual?')) return
    setGuardando(true)
    const costoNum = parseFloat(form.costo_total) || ((parseFloat(form.costo_ha) || 0) * ha) || totalGastosPropios || null
    const costoHa = costoNum && ha ? Math.round(costoNum / ha) : (parseFloat(form.costo_ha) || null)
    const dolar = parseFloat(form.cotizacion_usd) || cotizacionDolar || null
    const productos = (form.productos || []).filter(p => p.id).map(p => {
      const item = stockAgro.find(x => String(x.id) === String(p.id))
      const total = p.dosis && ha ? String(redondearMedio(dosisCalc(p) * ha * coberturaFactor, item?.dosis_chica)) : p.total
      // Precio: el que ya tenía la orden para ese producto; si es un producto nuevo, el del día
      const antes = (o.productos || []).find(x => String(x.id) === String(p.id))
      const precioArs = parseFloat(antes?.precio_ars) || parseFloat(item?.precio_referencia) || null
      const precioUsd = parseFloat(antes?.precio_usd) || parseFloat(item?.precio_referencia_usd) || (precioArs && dolar ? Math.round(precioArs / dolar * 10000) / 10000 : null)
      return { ...p, total, dosis_exacta: ha && parseFloat(total) ? parseFloat(total) / (ha * coberturaFactor) : p.dosis_exacta, descontado_real: undefined, precio_ars: precioArs, precio_usd: precioUsd }
    })
    const { data: actualizada, error } = await supabase.from('ordenes_trabajo').update({
      campo_id: d.campoId, lote_id: d.lote ? d.lote.id : null, campana_id: parseInt(form.campana_id) || null,
      superficie_ha_real: ha || null, cotizacion_usd: dolar,
      tipo: form.tipo, fecha: form.fecha, descripcion: form.descripcion || null,
      proveedor: form.proveedor || null, es_propia: form.es_propia,
      productos: productos.length ? productos : null,
      gastos_propios: form.gastos_propios.length ? form.gastos_propios : null,
      costo_total: costoNum, costo_ha: costoHa,
      caldo_l_ha: parseFloat(form.caldo_l_ha) || null, capacidad_tanque_l: parseFloat(form.capacidad_tanque_l) || null,
      cobertura_pct: coberturaFactor < 1 ? Math.round(coberturaFactor * 1000) / 10 : null,
      cantidad_rollos: form.tipo === 'Confeccion de rollo' && form.cantidad_rollos ? parseFloat(form.cantidad_rollos) : null,
      kg_silo: form.tipo === 'Confeccion de silo' && form.kg_silo ? parseFloat(form.kg_silo) : null,
      observaciones: form.observaciones || null,
      estado_pago: form.es_propia ? 'pagado' : 'pendiente',
      usa_maquinaria_servicios: !!(form.es_propia && form.usa_maquinaria_servicios),
      empleado1: form.es_propia && LABORES_CON_MANO_OBRA.includes(form.tipo) ? (form.empleado1 || null) : null,
      empleado2: form.es_propia && LABORES_CON_MANO_OBRA.includes(form.tipo) ? (form.empleado2 || null) : null,
    }).eq('id', o.id).eq('estado', 'emitida').select('id')
    setGuardando(false)
    if (error) { alert('No se pudo guardar la orden: ' + error.message); return }
    if (!actualizada?.length) { alert(`La orden #${o.id} ya no está emitida (se marcó realizada o se borró) — no se guardaron los cambios.`); setEditandoOrden(null); setShowForm(false); setForm(formOrdenVacio()); await cargar(); return }
    setEditandoOrden(null); setShowForm(false); setForm(formOrdenVacio())
    await cargar()
  }

  async function guardar() {
    if (editandoOrden) return guardarEdicionOrden()
    if (!camposSeleccionados.length || !form.tipo) { alert('Seleccioná al menos un campo y el tipo'); return }
    if (!(superficie > 0) && form.tipo !== 'Confeccion de rollo' && !confirm('La orden quedó sin hectáreas. ¿Guardarla igual?')) return
    // Mismo producto cargado dos veces (ej. se eligió Imazapir 80% en vez de 48%)
    const repetidos = [...new Set((form.productos || []).filter(p => p.id).map(p => String(p.id)).filter((id, i, arr) => arr.indexOf(id) !== i))]
    if (repetidos.length) {
      const nombres = repetidos.map(id => stockAgro.find(x => String(x.id) === id)?.insumo || 'un producto').join(', ')
      if (!confirm(`Ojo: ${nombres} está cargado más de una vez en la orden. ¿Es correcto? (Si no, tocá Cancelar y corregí el producto.)`)) return
    }
    // ¿Ya hay una orden del mismo tipo en ese campo/lote con fecha cercana?
    if (!(await confirmarSiHayOrdenParecida(supabase, { tipo: form.tipo, fecha: form.fecha, destinos: destinos.map(d => ({ campoId: d.campoId, loteId: d.lote?.id || null })), campos }))) return
    { const faltan = avisoFaltantesStock(); if (faltan && !confirm(`⚠ No alcanza el stock libre (contando las órdenes emitidas que todavía no se hicieron):\n\n${faltan}\n\n¿Guardar la orden igual?`)) return }
    setGuardando(true)
    // Costo de la labor: el total si se cargó; si no, costo/ha × hectáreas
    // (antes, con solo el costo/ha la orden quedaba sin costo y no se
    // registraba el ingreso en Servicios); si no, los gastos propios.
    const costoNum = parseFloat(form.costo_total) || ((parseFloat(form.costo_ha) || 0) * superficie) || totalGastosPropios || null
    const costoHa = costoNum && superficie ? Math.round(costoNum / superficie) : (parseFloat(form.costo_ha) || null)

    // Gastos propios → caja como egreso interno (uno solo, para todos los
    // campos/lotes juntos — no tiene sentido repetir el mismo gasto)
    let caja_oficial_id = null
    // Orden EMITIDA (todavía no se hizo): no mueve caja ni stock. Eso pasa
    // cuando se confirma como realizada.
    if (form.es_propia && totalGastosPropios > 0 && !form.emitir) {
      const desc = `${form.tipo} — ${camposSeleccionados.map(c => c.nombre).join(', ')}`
      const { data: co, error: errCaja } = await supabase.from('caja_oficial').insert({ fecha: form.fecha, tipo: 'egreso', categoria: 'Gasto propio agricultura', descripcion: desc, monto: totalGastosPropios, forma_pago: 'interno' }).select().single()
      if (errCaja) { alert('Error al registrar el gasto propio: ' + errCaja.message); setGuardando(false); return }
      caja_oficial_id = co?.id || null
    }

    // Descontar stock de productos usados — con la superficie TOTAL (todos
    // los campos/lotes juntos), de forma atómica en la base. La dosis es por
    // Antes esto tenía un tope: se guardaba el mínimo entre lo necesario y lo
    // que había en stock, porque el stock no podía bajar de 0. Ahora si no
    // alcanza, se descuenta el total igual (el stock puede quedar en
    // negativo) — así, cuando se repone comprando el producto después, el
    // stock queda con la cantidad real, sin "perder" el déficit que hubo en
    // el medio.
    const descontadoRealPorProducto = {}
    for (const p of form.productos) {
      // No se descuenta: orden emitida (se descuenta al confirmarla) o
      // producto que pone el contratista (no sale de nuestro stock).
      if (!p.id || !p.dosis || !supProd || form.emitir || p.aporta_contratista) continue
      const stockItem = stockAgro.find(s => String(s.id) === String(p.id))
      const dosisChica = stockItem?.dosis_chica
      const usado = redondearMedio(dosisCalc(p) * supProd, dosisChica)
      const stockDisponible = parseFloat(stockItem?.cantidad) || 0
      if (usado > stockDisponible) {
        if (!confirm(`Ojo: no hay suficiente stock de ${stockItem?.insumo || 'este producto'} — hacían falta ${usado.toLocaleString('es-AR')} y solo hay ${stockDisponible.toLocaleString('es-AR')}. El stock va a quedar en negativo hasta que lo repongas. ¿Seguir igual?`)) { setGuardando(false); return }
      }
      descontadoRealPorProducto[p.id] = usado
      const { error: errStock } = await supabase.rpc('incrementar_stock_agro', { p_id: parseInt(p.id), p_delta: -usado })
      if (errStock) { alert('Error al descontar stock: ' + errStock.message); setGuardando(false); return }
    }

    // Se arma la lista de (campo, lote) a procesar: por cada lote elegido va
    // una orden con ESE campo; y por cada campo elegido que no tenga ningún
    // lote propio marcado, va una orden para "todo ese campo". Así se puede
    // mezclar, por ejemplo, dos lotes de un campo con el campo entero de otro.
    const lotesAProcesar = destinos
    const ordenesInsertadas = []

    for (const { campoId, lote, ha: haDestino } of lotesAProcesar) {
      const campoDeEsteItem = campos.find(c => c.id === campoId)
      // Antes esto iba directo a buscar la hectárea del contrato (lote o
      // campo), ignorando por completo si el usuario había corregido el
      // total arriba (ej. "31,5 de contrato, pero 35 trabajables") — la
      // orden individual quedaba siempre con el número del contrato. Ahora
      // cada campo/lote tiene sus propias hectáreas en la tabla del
      // formulario (editables una por una): se usan tal cual.
      const superficieItem = haDestino
      const costoItem = costoNum == null ? null : (superficie > 0 ? Math.round(costoNum * (superficieItem / superficie)) : costoNum)
      // La dosis es por hectárea (no cambia), pero el "total" de cada
      // producto sí tiene que recalcularse con la superficie DE ESTE lote —
      // antes se copiaba el total ya calculado para la superficie combinada
      // de todos los lotes juntos, y quedaba mal en cada orden individual.
      const productosDeEsteItem = form.productos.map(p => {
        const dosisChica = stockAgro.find(s => String(s.id) === String(p.id))?.dosis_chica
        // La parte de "lo realmente descontado" que le corresponde a esta
        // orden puntual, en la misma proporción que su superficie sobre el
        // total — para que la suma de todas las órdenes coincida con lo que
        // se sacó de stock de verdad.
        const descontadoReal = descontadoRealPorProducto[p.id]
        const descontadoRealItem = (descontadoReal != null && superficie > 0) ? Math.round((descontadoReal * (superficieItem / superficie)) * 10000) / 10000 : undefined
        // Precio del producto AL MOMENTO de la orden (queda guardado en la
        // orden): así el costo no cambia cuando después se actualiza el
        // precio del stock. En USD: su precio en dólares si lo tiene; si no,
        // el de pesos al dólar de la orden.
        const itemStock = stockAgro.find(s => String(s.id) === String(p.id))
        const dolarOrden = parseFloat(form.cotizacion_usd) || cotizacionDolar || null
        const precioArs = parseFloat(itemStock?.precio_referencia) || null
        const precioUsd = parseFloat(itemStock?.precio_referencia_usd) || (precioArs && dolarOrden ? Math.round(precioArs / dolarOrden * 10000) / 10000 : null)
        return { ...p, total: p.dosis ? String(redondearMedio(dosisCalc(p) * superficieItem * coberturaFactor, dosisChica)) : p.total, descontado_real: descontadoRealItem, precio_ars: precioArs, precio_usd: precioUsd }
      })
      const { data: ordenInsertada, error: errOrden } = await supabase.from('ordenes_trabajo').insert({
        campo_id: campoId, campana_id: parseInt(form.campana_id) || null,
        lote_id: lote ? lote.id : null,
        superficie_ha_real: superficieItem || null,
        cotizacion_usd: parseFloat(form.cotizacion_usd) || cotizacionDolar || null,
        tipo: form.tipo, fecha: form.fecha, descripcion: form.descripcion || null,
        proveedor: form.proveedor || null, es_propia: form.es_propia,
        productos: productosDeEsteItem.length ? productosDeEsteItem : null,
        gastos_propios: form.gastos_propios.length ? form.gastos_propios : null,
        costo_total: costoItem, costo_ha: costoHa, estado: form.emitir ? 'emitida' : 'completado',
        fecha_realizada: form.emitir ? null : form.fecha,
        caldo_l_ha: parseFloat(form.caldo_l_ha) || null, capacidad_tanque_l: parseFloat(form.capacidad_tanque_l) || null,
      cobertura_pct: coberturaFactor < 1 ? Math.round(coberturaFactor * 1000) / 10 : null,
        cantidad_rollos: form.tipo === 'Confeccion de rollo' && form.cantidad_rollos ? parseFloat(form.cantidad_rollos) : null,
        kg_silo: form.tipo === 'Confeccion de silo' && form.kg_silo ? parseFloat(form.kg_silo) : null,
        observaciones: form.observaciones || null,
        estado_pago: form.es_propia ? 'pagado' : 'pendiente',
        usa_maquinaria_servicios: !!(form.es_propia && form.usa_maquinaria_servicios),
        empleado1: form.es_propia && LABORES_CON_MANO_OBRA.includes(form.tipo) ? (form.empleado1 || null) : null,
        empleado2: form.es_propia && LABORES_CON_MANO_OBRA.includes(form.tipo) ? (form.empleado2 || null) : null,
        caja_oficial_id, registrado_por: usuario?.id,
      }).select().single()
      if (errOrden) { alert('Error al guardar la orden' + (lote ? ` del lote ${lote.numero}` : ` de ${campoDeEsteItem?.nombre || ''}`) + ': ' + errOrden.message); setGuardando(false); return }
      ordenesInsertadas.push(ordenInsertada)
    }
    const ordenInsertada = ordenesInsertadas[0]

    // Si el trabajo propio se hizo con maquinaria/personal de Servicios, se
    // refleja como un "servicio interno" — mismo monto, sin caja de por medio
    // (no sale ni entra plata real, es la misma empresa). Así Agricultura ve
    // el costo real de la labor, y Servicios recibe el crédito por el uso de
    // su maquinaria, sin inflar el resultado consolidado de la empresa (se
    // cancelan solos al sumar todas las actividades). Uno solo por el total,
    // aunque hayan sido varios campos/lotes.
    if (form.es_propia && form.usa_maquinaria_servicios && !form.emitir) {
      // Un servicio por cada orden (cada campo/lote), con sus hectáreas y su
      // parte del costo: así, si el valor se completa después desde
      // Servicios, cada orden queda con lo suyo.
      const campanaNombre = campanas.find(c => c.id === parseInt(form.campana_id))?.nombre || ''
      const conMO = LABORES_CON_MANO_OBRA.includes(form.tipo)
      for (const o of ordenesInsertadas) {
        if (!o) continue
        const campoO = campos.find(x => x.id === o.campo_id)
        const loteO = campoO?.lotes_agricolas?.find(l => l.id === o.lote_id)
        const errServ = await registrarServicioInterno({
          ordenId: o.id, tipo: form.tipo, fecha: form.fecha, ha: parseFloat(o.superficie_ha_real) || null,
          costo: parseFloat(o.costo_total) || 0, costoHa,
          campoNombre: campoO?.nombre || '', loteNums: loteO?.numero || null, campanaNombre,
          empleado1: conMO ? form.empleado1 : null, empleado2: conMO ? form.empleado2 : null,
        })
        if (errServ) { alert('La orden se guardó, pero no se pudo reflejar el trabajo en Servicios: ' + errServ.message); break }
      }
    }

    if (!mobile) await cargar() // en el celular, la recarga se hace recién al volver al inicio (ver más abajo), para no remontar el formulario y perder la confirmación
    setShowForm(false)
    if (mobile) setOrdenGuardadaM(ordenInsertada)
    // Hectáreas corregidas → quedan como "ha trabajables" del campo/lote.
    if (form.guardar_ha_trabajables !== false) {
      for (const d of destinos) {
        if (d.editado === undefined || d.editado === '' || !(d.ha > 0) || Math.abs(d.ha - d.haTrab) <= 0.001) continue
        if (d.lote) await supabase.from('lotes_agricolas').update({ superficie_trabajable_ha: d.ha }).eq('id', d.lote.id)
        else await supabase.from('campos').update({ superficie_trabajable_ha: d.ha }).eq('id', d.campoId)
      }
    }
    setForm({ campo_ids: [], campana_id: campanaActiva?.id || '', tipo: '', fecha: hoyLocal(), descripcion: '', proveedor: '', es_propia: false, lote_ids: [], ha_por_destino: {}, guardar_ha_trabajables: true, superficie_ha: '', productos: [], gastos_propios: [], costo_total: '', costo_ha: '', observaciones: '', usa_maquinaria_servicios: false, cantidad_rollos: '', empleado1: '', empleado2: '' })
    setGuardando(false)
  }

  async function pagarSeleccionadas() {
    if (seleccionadas.length === 0) { alert('Seleccioná al menos una orden'); return }
    const pendientes = ordenes.filter(o => !o.es_propia && o.estado_pago === 'pendiente' && o.estado !== 'emitida')
    const montoOrden = o => o.costo_total || (costosPend[o.id] ? parseFloat(costosPend[o.id]) : 0)
    const faltante = seleccionadas.some(id => { const o = pendientes.find(x => x.id === id); return o && !o.costo_total && !costosPend[id] })
    if (faltante) { alert('Falta cargar el costo de alguna de las órdenes seleccionadas.'); return }
    const totalSel = seleccionadas.reduce((s, id) => { const o = pendientes.find(x => x.id === id); return s + (o ? montoOrden(o) : 0) }, 0)
    const totalPagGrupal = formPagoGrupal.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
    if (totalPagGrupal - totalSel > 0.5) { alert(`El total de pagos ($${totalPagGrupal.toLocaleString('es-AR')}) es mayor que el total seleccionado ($${totalSel.toLocaleString('es-AR')}) — revisá los montos.`); return }
    setGuardandoPago(true)

    const provs = [...new Set(seleccionadas.map(id => pendientes.find(o => o.id === id)?.proveedor).filter(Boolean))].join(', ')
    const desc = `Pago órdenes agricultura — ${provs || 'varios'}`

    // Caja + cheques de TODAS las formas de pago con la función compartida.
    // Antes se guardaba solo la primera caja de cada tipo (la otra quedaba
    // huérfana) y un error dejaba el botón trabado en "Guardando...".
    const reg = await registrarPagos(supabase, formPagoGrupal.pagos, {
      fecha: formPagoGrupal.fecha, descripcion: desc, categoria: 'Orden de trabajo agricultura',
      beneficiarioCheque: provs || null, registradoPorCheque: usuario?.id,
      beneficiarioTercero: provs || null, chequesCartera,
    })
    if (reg.error) { alert(mensajeErrorPago(reg) + (reg.lineas.length ? '\n\nOjo: una parte del pago ya quedó registrada en caja — revisala antes de volver a pagar.' : '')); setGuardandoPago(false); return }
    const { lineas, cajaOficialIds, cajaParalelaIds, chequeEmitidoIds } = reg

    for (const id of seleccionadas) {
      const o = pendientes.find(x => x.id === id)
      const totalOrden = o ? montoOrden(o) : 0
      const proporcion = totalSel > 0 ? totalOrden / totalSel : (1 / seleccionadas.length)
      const pagosProporcionales = lineas.map(p => ({ ...p, monto: Math.round((parseFloat(p.monto) || 0) * proporcion) }))
      const montoPagadoAhora = pagosProporcionales.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
      const pagadoPrevio = (o?.pagos_detalle || []).reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
      // Cajas: las que la orden ya tenía (pagos anteriores) + las de este pago.
      const upd = {
        caja_oficial_id: o?.caja_oficial_id || cajaOficialIds[0] || null,
        caja_paralela_id: o?.caja_paralela_id || cajaParalelaIds[0] || null,
        caja_oficial_ids: unirIds(o?.caja_oficial_ids || (o?.caja_oficial_id ? [o.caja_oficial_id] : []), cajaOficialIds),
        caja_paralela_ids: unirIds(o?.caja_paralela_ids || (o?.caja_paralela_id ? [o.caja_paralela_id] : []), cajaParalelaIds),
        cheque_emitido_ids: unirIds(o?.cheque_emitido_ids || [], chequeEmitidoIds),
        pagos_detalle: [...(o?.pagos_detalle || []), ...pagosProporcionales], domicilio: formPagoGrupal.domicilio || null, localidad: formPagoGrupal.localidad || null, cuit: formPagoGrupal.cuit || null, iva: formPagoGrupal.iva || null, cbu: formPagoGrupal.cbu || null }
      // Si la orden no tenía costo cargado, se define recién ahora al pagar
      let totalFinalOrden = totalOrden
      if (o && !o.costo_total && costosPend[id]) {
        const costoFinal = parseFloat(costosPend[id])
        upd.costo_total = costoFinal
        upd.costo_ha = o.superficie_ha_real ? Math.round(costoFinal / o.superficie_ha_real) : null
        totalFinalOrden = costoFinal
      }
      // Se permite pagar de a poco — solo queda "pagado" si entre lo de antes
      // y lo de ahora se cubre el total real.
      upd.estado_pago = totalFinalOrden && (pagadoPrevio + montoPagadoAhora) >= totalFinalOrden - 1000 ? 'pagado' : 'pendiente'
      await supabase.from('ordenes_trabajo').update(upd).eq('id', id)
    }

    const ordenesPagadas = seleccionadas.map(id => {
      const o = pendientes.find(x => x.id === id)
      if (!o) return null
      // Si la orden no tenía costo cargado, usar el que se acaba de definir
      // ahora al pagar — si no, el recibo sale con $0 en cada renglón.
      const costoFinal = o.costo_total || (costosPend[id] ? parseFloat(costosPend[id]) : 0)
      return { ...o, costo_total: costoFinal }
    }).filter(Boolean)
    const pagosFinal = [...formPagoGrupal.pagos]
    setSeleccionadas([])
    setShowPagos(false)
    setFormPagoGrupal({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_ORDEN }], domicilio: '', localidad: '', cuit: '', iva: '', cbu: '' })
    setCostosPend({})
    setGuardandoPago(false)
    await cargar()
    // Un solo comprobante por proveedor, con el detalle de todos los campos
    // que se pagaron juntos — no uno por cada orden, aunque sean de campos
    // distintos, si se le está pagando a la misma persona de una vez.
    const porProveedor = {}
    ordenesPagadas.forEach(o => {
      const key = o.proveedor || 'sin proveedor'
      if (!porProveedor[key]) porProveedor[key] = []
      porProveedor[key].push({ ...o, fecha: formPagoGrupal.fecha, pagos_detalle: pagosFinal, ...formPagoGrupal })
    })
    Object.values(porProveedor).forEach(grupo => {
      generarReciboOrden(grupo, campos, campanas, stockAgro)
    })
  }

  // ── MODO CELULAR: solo el formulario de nueva orden (con insumos por ha) ──
  if (mobile) {
    const CM = { bg: '#1A2E1A', surface: '#243324', surface2: '#2E3F2E', border: '#3A4F3A', text: '#E8F0E8', muted: '#8FA88F', green: '#7EC87E', amber: '#F5C97A', red: '#F09595', blue: '#7EB8F7', mono: "'IBM Plex Mono', monospace", sans: "'IBM Plex Sans', sans-serif" }
    const lotesDelCampo = lotesDisponibles

    // ── Confirmación después de guardar: ver / descargar / enviar por WhatsApp ──
    if (ordenGuardadaM) {
      const o = ordenGuardadaM
      const loteG = campo?.lotes_agricolas?.find(l => l.id === o.lote_id)
      const campanaG = campanas.find(c => c.id === o.campana_id)
      const textoResumen = [
        `📋 *Orden de trabajo*`,
        `Campo: ${campo?.nombre || '—'}`,
        loteG ? `Lote: ${loteG.numero}` : null,
        `Tipo: ${o.tipo}`,
        `Fecha: ${new Date(o.fecha + 'T12:00:00').toLocaleDateString('es-AR')}`,
        o.superficie_ha_real ? `Superficie: ${o.superficie_ha_real} ha` : null,
        !o.es_propia && o.proveedor ? `Contratista: ${o.proveedor}` : null,
        (o.productos || []).length > 0 ? '\nInsumos aplicados:' : null,
        ...(['Pulverizacion', 'Fertilizacion'].includes(o.tipo) ? ordenarPorCarga(o.productos, stockAgro) : (o.productos || [])).map((p, i) => {
          const item = stockAgro.find(s => s.id === parseInt(p.id))
          return `${['Pulverizacion', 'Fertilizacion'].includes(o.tipo) ? `${i + 1}.` : '•'} ${item?.insumo || '—'}: ${fmtDosis(dosisProducto(p, o.superficie_ha_real))} ${item?.unidad || ''}/ha (${fmtCant(totalProducto(p, o.superficie_ha_real))} ${item?.unidad || ''} total)`
        }),
        o.observaciones ? `\nObs: ${o.observaciones}` : null,
      ].filter(Boolean).join('\n')

      return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: CM.bg, color: CM.text, fontFamily: CM.sans }}>
          <div style={{ background: CM.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${CM.border}` }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>✓ Orden registrada</div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
            <div style={{ background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 10, padding: '1rem', marginBottom: '1rem', whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.6 }}>
              {textoResumen}
            </div>
            <a href={`https://wa.me/?text=${encodeURIComponent(textoResumen)}`} target="_blank" rel="noopener noreferrer"
              style={{ display: 'block', textAlign: 'center', width: '100%', background: '#25D366', border: 'none', borderRadius: 10, padding: 14, fontSize: 15, fontWeight: 600, color: '#0A1A0A', textDecoration: 'none', boxSizing: 'border-box', marginBottom: 10 }}>
              📲 Enviar por WhatsApp
            </a>
            <button onClick={() => generarReciboOrden(o, campos, campanas, stockAgro)}
              style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.blue}`, borderRadius: 10, padding: 14, fontSize: 15, fontWeight: 600, color: CM.blue, cursor: 'pointer', fontFamily: CM.sans, marginBottom: 10 }}>
              🖨️ Ver / Descargar PDF
            </button>
            <button onClick={async () => { setOrdenGuardadaM(null); await cargar(); nav && nav('home') }}
              style={{ width: '100%', background: 'transparent', border: `1px solid ${CM.border}`, borderRadius: 10, padding: 12, fontSize: 14, color: CM.muted, cursor: 'pointer', fontFamily: CM.sans }}>
              Volver al inicio
            </button>
          </div>
        </div>
      )
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: CM.bg, color: CM.text, fontFamily: CM.sans }}>
        <div style={{ background: CM.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${CM.border}` }}>
          <button onClick={() => nav && nav('home')} style={{ background: 'none', border: 'none', color: CM.green, fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>
          <div style={{ fontSize: 15, fontWeight: 600 }}>Nueva orden de trabajo</div>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Campo(s) *</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {opcionesUnidades(campos).map(u => {
                const marcado = unidadMarcada(u, form.campo_ids)
                return (
                  <label key={u.key} style={{ display: 'flex', alignItems: 'center', gap: 8, background: CM.surface, border: `1px solid ${marcado ? CM.blue : CM.border}`, borderRadius: 8, padding: '9px 12px', fontSize: 14, color: CM.text, cursor: 'pointer' }}>
                    <input type="checkbox" checked={marcado} onChange={e => {
                      setForm({...form, campo_ids: toggleUnidad(u, form.campo_ids, e.target.checked), lote_ids: []})
                    }} />
                    <span>{u.nombre}{u.detalle && <span style={{ fontSize: 11, color: CM.muted }}> · {u.detalle}</span>}</span>
                  </label>
                )
              })}
            </div>
          </div>
          {lotesDelCampo.length > 0 && (
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Lote(s) — dejá vacío para todo el campo</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {lotesDelCampo.map(l => {
                  const marcado = (form.lote_ids || []).includes(String(l.id))
                  return (
                    <label key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8, background: CM.surface, border: `1px solid ${marcado ? CM.blue : CM.border}`, borderRadius: 8, padding: '9px 12px', fontSize: 14, color: CM.text, cursor: 'pointer' }}>
                      <input type="checkbox" checked={marcado} onChange={e => {
                        const ids = e.target.checked ? [...(form.lote_ids || []), String(l.id)] : (form.lote_ids || []).filter(x => x !== String(l.id))
                        setForm({...form, lote_ids: ids})
                      }} />
                      Lote {l.numero} ({l.superficie_ha} ha) · {l.campo_nombre}
                    </label>
                  )
                })}
              </div>
              {(lotesSeleccionados.length > 1 || camposSeleccionados.length > 1) && (
                <div style={{ fontSize: 11, color: CM.blue, marginTop: 4 }}>Se va a crear una orden por cada {lotesSeleccionados.length > 0 ? 'lote' : 'campo'} elegido, con los mismos productos y datos — {superficie.toLocaleString('es-AR')} ha en total.</div>
              )}
              {lotesSeleccionados.length === 1 && lotesSeleccionados[0]?.imagen_url && (
                <img src={lotesSeleccionados[0].imagen_url} alt={`Mapa lote ${lotesSeleccionados[0].numero}`}
                  style={{ width: '100%', borderRadius: 8, marginTop: 8, border: `1px solid ${CM.border}` }} />
              )}
              {campo?.imagen_url && (
                <a href={campo.imagen_url} target="_blank" rel="noopener noreferrer"
                  style={{ display: 'inline-block', marginTop: 6, fontSize: 11, color: CM.blue }}>
                  🖨 Ver/imprimir mapa completo del campo (en blanco)
                </a>
              )}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Tipo de trabajo *</div>
              <select value={form.tipo} onChange={e => setForm({...form, tipo: e.target.value})}
                style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans }}>
                <option value="">— Seleccioná —</option>
                {TIPOS_ORDEN.map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Fecha</div>
              <input type="date" value={form.fecha} onChange={e => setForm({...form, fecha: e.target.value})}
                style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans, boxSizing: 'border-box' }} />
            </div>
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Hectáreas a trabajar</div>
            {tablaHectareas({ muted: CM.muted, hint: CM.muted, border: CM.border, text: CM.text, accent: CM.green, bg: CM.surface, input: { background: CM.surface, color: CM.green } })}
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              {[{v:false,l:'Contratista'},{v:true,l:'Trabajo propio'}].map(o => (
                <button key={String(o.v)} onClick={() => setForm({...form, es_propia: o.v})}
                  style={{ flex: 1, padding: '9px', fontSize: 13, fontWeight: 600, borderRadius: 8, cursor: 'pointer', border: `1px solid ${form.es_propia === o.v ? CM.green : CM.border}`, background: form.es_propia === o.v ? '#1A3D26' : 'transparent', color: form.es_propia === o.v ? CM.green : CM.muted }}>
                  {o.l}
                </button>
              ))}
            </div>
            {!form.es_propia && (
              <>
                <SelectBuscable value={form.proveedor} onChange={e => setForm({...form, proveedor: e.target.value})}
                  style={{ width: '100%', marginTop: 8, background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans, boxSizing: 'border-box' }}>
                  <option value="">— Seleccioná el contratista —</option>
                  {contactos.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                </SelectBuscable>
                <div style={{ fontSize: 11, color: CM.muted, marginTop: 4 }}>¿No aparece? Cargalo primero en Contactos, desde la compu.</div>
              </>
            )}
          </div>

          <BloqueWD form={form} setForm={setForm} superficie={superficie} supProd={supProd} C={{ accent: CM.green, border: CM.border, muted: CM.muted, text: CM.text, bgOn: CM.surface2 }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase' }}>Insumos aplicados</div>
            <button onClick={addProducto} style={{ padding: '4px 10px', fontSize: 12, background: 'transparent', border: `1px solid ${CM.green}`, color: CM.green, borderRadius: 6, cursor: 'pointer' }}>+ Agregar</button>
          </div>
          {form.productos.map((p, idx) => {
            const item = stockAgro.find(s => s.id === parseInt(p.id))
            const modo = modoProductoM[idx] || 'dosis'
            const dosis = parseFloat(p.dosis) || 0
            const totalUsado = modo === 'dosis'
              ? (supProd ? Math.round(dosis * supProd * 100) / 100 : 0)
              : (parseFloat(p.total) || 0)
            const dosisCalculada = modo === 'total' && supProd ? redondearDosis(totalUsado / supProd, item) : dosis
            const libreM = p.aporta_contratista ? null : libreDespuesDeOrdenes(item)
            const reservadoM = item ? reservadoOtrasOrdenes(item.id) : 0
            const alcanza = libreM == null ? true : libreM >= totalUsado - 0.001
            return (
              <div key={idx} style={{ background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 10, padding: '.85rem', marginBottom: 8 }}>
                <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                  <SelectBuscable value={p.id} onChange={e => {
                    const it = stockAgro.find(s => String(s.id) === e.target.value)
                    updProducto(idx, { id: e.target.value, unidad: it?.unidad || '' })
                  }}
                    style={{ flex: 1, background: CM.surface2, border: `1px solid ${CM.border}`, borderRadius: 6, padding: '9px 10px', fontSize: 13, color: CM.text, fontFamily: CM.sans }}>
                    <option value="">— Insumo —</option>
                    {productosParaOrden(stockAgro, form.tipo, p.id).map(s => <option key={s.id} value={s.id}>{s.insumo}{textoPresentacion(s) ? ` · ${textoPresentacion(s)}` : ''} ({(s.cantidad||0).toLocaleString('es-AR')} {s.unidad} en stock{reservadoOtrasOrdenes(s.id) ? ` · libre ${libreDespuesDeOrdenes(s).toLocaleString('es-AR', { maximumFractionDigits: 1 })}` : ''})</option>)}
                  </SelectBuscable>
                  <button onClick={() => removeProducto(idx)} style={{ background: 'none', border: 'none', color: CM.red, fontSize: 16, cursor: 'pointer', padding: '0 6px' }}>✕</button>
                </div>
                {p.auto_cura && <div style={{ fontSize: 11, color: CM.green, marginTop: 4 }}>🔗 Curasemilla automático según los kg de semilla</div>}

                <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                  {[{ v: 'dosis', l: 'Cargar por dosis/ha' }, { v: 'total', l: 'Cargar por cantidad total' }].map(o => (
                    <button key={o.v} onClick={() => setModoProductoM({...modoProductoM, [idx]: o.v})}
                      style={{ flex: 1, padding: '6px 4px', fontSize: 11, fontWeight: 600, borderRadius: 6, cursor: 'pointer', border: `1px solid ${modo === o.v ? CM.green : CM.border}`, background: modo === o.v ? '#1A3D26' : 'transparent', color: modo === o.v ? CM.green : CM.muted }}>
                      {o.l}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 10, color: CM.muted, marginBottom: 3 }}>Dosis / ha{modo === 'total' ? ' (calculada)' : ''}</div>
                    {modo === 'dosis' ? (
                      <input type="number" value={p.dosis} onChange={e => updProducto(idx, { dosis: e.target.value, dosis_exacta: null, total: supProd && e.target.value ? String((parseFloat(e.target.value) * supProd).toFixed(2)) : '', ancla: 'dosis' })}
                        placeholder="ej. 1.5" style={{ width: '100%', background: CM.surface2, border: `1px solid ${CM.border}`, borderRadius: 6, padding: '8px 10px', fontSize: 14, fontFamily: CM.mono, fontWeight: 600, color: CM.green, boxSizing: 'border-box' }} />
                    ) : (
                      <div style={{ padding: '8px 10px', fontSize: 14, fontFamily: CM.mono, fontWeight: 600, color: CM.muted, background: CM.surface2, borderRadius: 6, border: `1px solid ${CM.border}` }}>
                        {supProd ? dosisCalculada.toLocaleString('es-AR') : '— sin superficie —'}
                      </div>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 10, color: CM.muted, marginBottom: 3 }}>Total a usar{modo === 'dosis' ? ' (calculado)' : ''}</div>
                    {modo === 'total' ? (
                      <input type="number" value={p.total} onChange={e => updProducto(idx, { total: e.target.value, dosis: supProd ? String(redondearDosis((parseFloat(e.target.value)||0) / supProd, item)) : p.dosis, dosis_exacta: supProd ? (parseFloat(e.target.value) || 0) / supProd : null, ancla: 'total' })}
                        placeholder={`ej. 30 ${p.unidad || item?.unidad || ''}`}
                        style={{ width: '100%', background: CM.surface2, border: `1px solid ${alcanza ? CM.green : CM.red}`, borderRadius: 6, padding: '8px 10px', fontSize: 14, fontFamily: CM.mono, fontWeight: 600, color: alcanza ? CM.green : CM.red, boxSizing: 'border-box' }} />
                    ) : (
                      <div style={{ padding: '8px 10px', fontSize: 14, fontFamily: CM.mono, fontWeight: 600, color: alcanza ? CM.text : CM.red, background: CM.surface2, borderRadius: 6, border: `1px solid ${alcanza ? CM.border : CM.red}` }}>
                        {totalUsado.toLocaleString('es-AR')} {p.unidad || item?.unidad || ''}
                      </div>
                    )}
                  </div>
                </div>
                {!p.auto_cura && <BotonesEnvaseCerrado total={totalUsado} item={item} C={{ accent: CM.green, border: CM.border, ok: CM.green }} onSet={t => {
                  setModoProductoM({ ...modoProductoM, [idx]: 'total' })
                  updProducto(idx, { total: String(t), dosis: supProd ? String(redondearDosis(t / supProd, item)) : p.dosis, dosis_exacta: supProd ? t / supProd : null, ancla: 'total' })
                }} />}
                {libreM != null && totalUsado > 0 && (
                  <div style={{ fontSize: 11, color: alcanza ? CM.muted : CM.red, fontWeight: alcanza ? 400 : 600, marginTop: 6 }}>
                    {alcanza ? '' : '⚠ '}Stock {(parseFloat(item.cantidad) || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })}
                    {reservadoM > 0 ? ` − ${reservadoM.toLocaleString('es-AR', { maximumFractionDigits: 1 })} en otras órdenes emitidas` : ''}
                    {` → después de esta te quedan ${(libreM - totalUsado).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ${item.unidad}`}
                  </div>
                )}
              </div>
            )
          })}

          <CostoAplicacion productos={form.productos} stockAgro={stockAgro} superficie={superficie} cotizacionDolar={cotizacionDolar}
            costoLaborArs={parseFloat(form.costo_total) || 0} P={{ surface: CM.surface, border: CM.border, accent: CM.green, text: CM.text, muted: CM.muted }} />

          <div style={{ marginTop: 14, marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Observaciones</div>
            <input type="text" value={form.observaciones} onChange={e => setForm({...form, observaciones: e.target.value})}
              style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans, boxSizing: 'border-box' }} />
          </div>

          {form.es_propia ? (
            <div style={{ marginTop: 14, marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Costo total $ (valor del trabajo propio)</div>
              <input type="number" value={form.costo_total} onChange={e => setForm({...form, costo_total: e.target.value})}
                placeholder="ej. combustible + hs de trabajo"
                style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans, boxSizing: 'border-box' }} />
              <div style={{ fontSize: 11, color: CM.muted, marginTop: 4 }}>Aunque sea con maquinaria propia, tiene un costo real — cargarlo hace más precisa la rentabilidad del lote.</div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.usa_maquinaria_servicios} onChange={e => setForm({...form, usa_maquinaria_servicios: e.target.checked})} />
                <span style={{ fontSize: 13, color: CM.text }}>Se usó maquinaria/personal de Servicios</span>
              </label>
              {LABORES_CON_MANO_OBRA.includes(form.tipo) && [1, 2].map(n => (
                <div key={n} style={{ marginTop: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Empleado {n} que trabajó</div>
                  <select value={form[`empleado${n}`] || ''} onChange={e => setForm({ ...form, [`empleado${n}`]: e.target.value, ...(e.target.value ? { usa_maquinaria_servicios: true } : {}) })}
                    style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans }}>
                    <option value="">— Nadie —</option>
                    {empleados.map(em => <option key={em.id} value={em.nombre}>{em.nombre}</option>)}
                  </select>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 11, color: CM.muted, marginBottom: 12 }}>
              El costo del contratista se carga después (cuando se paga), en la pestaña Órdenes de la PC.
            </div>
          )}

          <button onClick={guardar} disabled={guardando}
            style={{ width: '100%', background: CM.green, border: 'none', borderRadius: 10, padding: 14, fontSize: 15, fontWeight: 600, color: '#0A1A0A', cursor: 'pointer', fontFamily: CM.sans, marginBottom: 8 }}>
            {guardando ? 'Guardando...' : 'Registrar orden'}
          </button>
          <button onClick={() => nav && nav('home')}
            style={{ width: '100%', background: 'transparent', border: `1px solid ${CM.border}`, borderRadius: 10, padding: 12, fontSize: 14, color: CM.muted, cursor: 'pointer', fontFamily: CM.sans }}>
            Cancelar
          </button>
        </div>
      </div>
    )
  }

  const TIPOS_ALFALFA = ['Volteo', 'Rastrillado', 'Confeccion de rollo', 'Confeccion de silo']
  const ordenesFiltradas = ordenes.filter(o => {
    if (soloAlfalfa && !TIPOS_ALFALFA.includes(o.tipo)) return false
    if (filtroTipo && o.tipo !== filtroTipo) return false
    if (filtroCampo && o.campo_id !== parseInt(filtroCampo)) return false
    return true
  })
  const pendientes = ordenes.filter(o => !o.es_propia && o.estado_pago === 'pendiente' && o.estado !== 'emitida')
  const montoOrden = o => o.costo_total || (costosPend[o.id] ? parseFloat(costosPend[o.id]) : 0)
  const totalSelec = seleccionadas.reduce((s, id) => { const o = pendientes.find(x => x.id === id); return s + (o ? montoOrden(o) : 0) }, 0)
  const totalPagoGrupal = formPagoGrupal.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
  const faltaCosto = seleccionadas.some(id => { const o = pendientes.find(x => x.id === id); return o && !o.costo_total && !costosPend[id] })

  return (
    <div>
      {/* Tabs internos */}
      <div style={{ display: 'flex', gap: 4, marginBottom: '1.5rem' }}>
        {[
          { key: 'ordenes', label: '📋 Órdenes de trabajo' },
          { key: 'pagos', label: `💳 Pagos${pendientes.length > 0 ? ` (${pendientes.length} pend.)` : ''}` },
        ].map(t => (
          <button key={t.key} onClick={() => setTabInner(t.key)}
            style={{ padding: '8px 18px', fontSize: 13, fontWeight: tabInner === t.key ? 600 : 400, cursor: 'pointer', color: tabInner === t.key ? S.accent : S.muted, background: tabInner === t.key ? S.accentLight : 'transparent', border: `1px solid ${tabInner === t.key ? S.accent : S.border}`, borderRadius: 6 }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── TAB ÓRDENES ── */}
      {tabInner === 'ordenes' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <select value={filtroTipo} onChange={e => setFiltroTipo(e.target.value)} style={{ padding: '7px 12px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 13, background: S.surface }}>
                <option value="">Todos los tipos</option>
                {(soloAlfalfa ? TIPOS_ALFALFA : TIPOS_ORDEN).map(t => <option key={t}>{t}</option>)}
              </select>
              <select value={filtroCampo} onChange={e => setFiltroCampo(e.target.value)} style={{ padding: '7px 12px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 13, background: S.surface }}>
                <option value="">Todos los campos</option>
                {campos.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <button onClick={() => { if (editandoOrden) { setEditandoOrden(null); setForm(formOrdenVacio()); setShowForm(true) } else setShowForm(!showForm) }}
              style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
              + Nueva orden
            </button>
          </div>

          {showForm && (
            <Card titulo={editandoOrden ? `✏️ Editar orden #${editandoOrden.id} (emitida, todavía sin hacer)` : 'Nueva orden de trabajo'}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '1rem', marginBottom: '1rem' }}>
                <div style={{ gridColumn: 'span 3' }}><Label>Campo(s) *</Label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {opcionesUnidades(campos).map(u => {
                      const marcado = unidadMarcada(u, form.campo_ids)
                      return (
                        <label key={u.key} title={u.detalle || undefined} style={{ display: 'flex', alignItems: 'center', gap: 6, background: marcado ? S.accentLight : S.surface, border: `1px solid ${marcado ? S.accent : S.border}`, borderRadius: 6, padding: '6px 10px', fontSize: 13, color: S.text, cursor: 'pointer' }}>
                          <input type="checkbox" checked={marcado} onChange={e => {
                            setForm({...form, campo_ids: toggleUnidad(u, form.campo_ids, e.target.checked), lote_ids: []})
                          }} />
                          {u.nombre} ({u.ha} ha){u.detalle && <span style={{ fontSize: 11, color: S.muted }}>· {u.detalle}</span>}
                        </label>
                      )
                    })}
                  </div>
                </div>
                <div style={{ gridColumn: 'span 3' }}><Label>Lote(s) — dejá vacío para todo el campo</Label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {lotesDisponibles.map(l => {
                      const marcado = (form.lote_ids || []).includes(String(l.id))
                      return (
                        <label key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 6, background: marcado ? S.accentLight : S.surface, border: `1px solid ${marcado ? S.accent : S.border}`, borderRadius: 6, padding: '6px 10px', fontSize: 13, color: S.text, cursor: 'pointer' }}>
                          <input type="checkbox" checked={marcado} onChange={e => {
                            const ids = e.target.checked ? [...(form.lote_ids || []), String(l.id)] : (form.lote_ids || []).filter(x => x !== String(l.id))
                            setForm({...form, lote_ids: ids})
                          }} />
                          Lote {l.numero} ({l.superficie_ha} ha) · {l.campo_nombre}
                        </label>
                      )
                    })}
                  </div>
                  {camposSeleccionados.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6, fontSize: 11, color: S.muted }}>
                      {camposSeleccionados.map(c => <BotonMapa key={c.id} campoId={c.id} titulo={c.nombre} etiqueta={`🗺 ${c.nombre}`} />)}
                    </div>
                  )}
                  {(lotesSeleccionados.length > 1 || camposSeleccionados.length > 1) && (
                    <div style={{ fontSize: 11, color: S.accent, marginTop: 4 }}>
                      Se va a crear una orden por cada {lotesSeleccionados.length > 0 ? 'lote' : 'campo'} elegido, con los mismos productos y datos — {superficie.toLocaleString('es-AR')} ha en total.
                    </div>
                  )}
                  {lotesSeleccionados.length === 1 && lotesSeleccionados[0]?.imagen_url && (
                    <img src={lotesSeleccionados[0].imagen_url} alt={`Mapa lote ${lotesSeleccionados[0].numero}`}
                      style={{ width: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 8, marginTop: 8, border: `1px solid ${S.border}` }} />
                  )}
                  {campo?.imagen_url && (
                    <a href={campo.imagen_url} target="_blank" rel="noopener noreferrer"
                      style={{ display: 'inline-block', marginTop: 6, fontSize: 11, color: S.accent }}>
                      🖨 Ver/imprimir mapa completo del campo (en blanco, para marcar a mano si es solo una parte del lote)
                    </a>
                  )}
                </div>
                <div style={{ gridColumn: '1/-1' }}>
                  <Label>Hectáreas a trabajar (una línea por campo/lote, se pueden corregir)</Label>
                  {tablaHectareas({ bg: S.bg })}
                </div>
                {form.tipo === 'Confeccion de silo' && (
                  <div>
                    <Label>Kg de silo (aprox.)</Label>
                    <input type="number" value={form.kg_silo || ''} onChange={e => setForm({...form, kg_silo: e.target.value})} style={inputStyle} placeholder="ej. 62000" />
                    <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>Para la productividad del lote (kg de materia seca por ha).</div>
                  </div>
                )}
                {form.tipo === 'Confeccion de rollo' && (
                  <div>
                    <Label>Cantidad de rollos</Label>
                    <input type="number" value={form.cantidad_rollos || ''} onChange={e => setForm({...form, cantidad_rollos: e.target.value})} style={inputStyle} placeholder="ej. 45" />
                    <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>Esta labor se paga por rollo hecho, no por hectárea.</div>
                  </div>
                )}
                <div><Label>Campaña</Label><select value={form.campana_id} onChange={e => setForm({...form, campana_id: e.target.value})} style={inputStyle}><option value="">— Seleccioná —</option>{campanas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>
                <div><Label>Tipo de trabajo *</Label><select value={form.tipo} onChange={e => setForm({...form, tipo: e.target.value})} style={inputStyle}><option value="">— Seleccioná —</option>{TIPOS_ORDEN.map(t => <option key={t}>{t}</option>)}</select></div>
                <div><Label>Fecha</Label><input type="date" value={form.fecha} onChange={e => setForm({...form, fecha: e.target.value})} style={inputStyle} /></div>
                <CampoDolar value={form.cotizacion_usd} onChange={v => setForm({ ...form, cotizacion_usd: v })} sugerido={cotizacionDolar} style={inputStyle} />
                {!form.es_propia ? (
                  <div>
                    <Label>Proveedor (contratista)</Label>
                    <SelectBuscable value={form.proveedor} onChange={e => setForm({...form, proveedor: e.target.value})} style={inputStyle}>
                      <option value="">— Seleccioná —</option>
                      {contactos.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                    </SelectBuscable>
                    <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>¿No aparece? Primero hay que cargarlo en Contactos.</div>
                  </div>
                ) : (
                  <div><Label>Operario / Equipo</Label><input type="text" value={form.proveedor} onChange={e => setForm({...form, proveedor: e.target.value})} style={inputStyle} placeholder="Nombre del operario propio" /></div>
                )}
                <div><Label>Descripción</Label><input type="text" value={form.descripcion} onChange={e => setForm({...form, descripcion: e.target.value})} style={inputStyle} /></div>
                <div><Label>Observaciones</Label><input type="text" value={form.observaciones} onChange={e => setForm({...form, observaciones: e.target.value})} style={inputStyle} /></div>
              </div>

              {/* Tipo ejecución */}
              <div style={{ display: 'flex', gap: 10, marginBottom: '1rem' }}>
                {[{ v: false, l: '🤝 Contratista externo' }, { v: true, l: '🚜 Trabajo propio' }].map(opt => (
                  <button key={String(opt.v)} onClick={() => setForm({...form, es_propia: opt.v})}
                    style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, borderRadius: 6, cursor: 'pointer', border: `1px solid ${form.es_propia === opt.v ? S.accent : S.border}`, background: form.es_propia === opt.v ? S.accentLight : 'transparent', color: form.es_propia === opt.v ? S.accent : S.muted }}>
                    {opt.l}
                  </button>
                ))}
              </div>

              {/* Productos */}
              <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '12px', marginBottom: '1rem' }}>
                <BloqueWD form={form} setForm={setForm} superficie={superficie} supProd={supProd} C={{ accent: S.accent, border: S.border, muted: S.muted, text: S.text, bgOn: S.accentLight }} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase' }}>Productos a usar{supProd ? ` · ${Math.round(supProd * 10) / 10} ha${coberturaFactor < 1 ? ' con producto (WD)' : ''}` : ''}</div>
                  <button onClick={addProducto} style={{ padding: '4px 12px', fontSize: 12, background: 'transparent', border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer' }}>+ Agregar producto</button>
                </div>
                {form.productos.length === 0 && <div style={{ fontSize: 13, color: S.hint }}>Sin productos asignados.</div>}
                {form.productos.map((p, idx) => {
                  const item = stockAgro.find(s => s.id === parseInt(p.id))
                  const totalUso = p.total ? parseFloat(p.total) : (p.dosis && supProd ? parseFloat(p.dosis) * supProd : null)
                  return (
                    <div key={idx} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: 8, alignItems: 'flex-end', marginBottom: 8 }}>
                      <div><Label>Producto</Label>
                        <SelectBuscable value={p.id} onChange={e => { const s = stockAgro.find(x => x.id === parseInt(e.target.value)); updProducto(idx, { id: e.target.value, unidad: s?.unidad || '' }) }} style={inputStyle}>
                          <option value="">— Seleccioná —</option>
                          {productosParaOrden(stockAgro, form.tipo, p.id).map(s => <option key={s.id} value={s.id}>{s.insumo}{textoPresentacion(s) ? ` · ${textoPresentacion(s)}` : ''} ({s.cantidad?.toLocaleString('es-AR')} {s.unidad}{reservadoOtrasOrdenes(s.id) ? ` · libre ${libreDespuesDeOrdenes(s).toLocaleString('es-AR', { maximumFractionDigits: 1 })}` : ''})</option>)}
                        </SelectBuscable>
                        {p.auto_cura && <div style={{ fontSize: 10, color: S.green, marginTop: 3 }}>🔗 Automático: {kgSemillaDeProductos(form.productos, stockAgro).toLocaleString('es-AR')} kg de semilla ÷ {(parseFloat(item?.kg_semilla_por_unidad) || 0).toLocaleString('es-AR')} kg por {item?.unidad === 'dosis' ? 'dosis' : 'unidad'}</div>}
                      </div>
                      <div><Label>Dosis/ha</Label><input type="number" value={p.dosis} onChange={e => {
                        const dosis = e.target.value
                        const total = dosis && supProd ? String((parseFloat(dosis) * supProd).toFixed(2)) : ''
                        updProducto(idx, { dosis, total, dosis_exacta: null, ancla: 'dosis' })
                      }} style={inputStyle} placeholder="ej. 1.5" /></div>
                      <div><Label>Unidad</Label><input type="text" value={p.unidad || item?.unidad || ''} onChange={e => updProducto(idx, { unidad: e.target.value })} style={inputStyle} />
                        {!form.es_propia && (
                          <label title="El producto lo aporta el contratista: no se descuenta de tu stock y su costo va dentro de lo que cobra" style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 10, color: p.aporta_contratista ? S.accent : S.hint, marginTop: 3, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                            <input type="checkbox" checked={!!p.aporta_contratista} onChange={e => updProducto(idx, { aporta_contratista: e.target.checked })} /> Lo pone el contratista
                          </label>
                        )}
                        {item && (p.total || (p.dosis && supProd)) && !p.aporta_contratista && enPresentaciones(p.total || parseFloat(p.dosis) * supProd, item) && (
                          <div style={{ fontSize: 10, color: S.muted, marginTop: 2 }}>≈ {enPresentaciones(p.total || parseFloat(p.dosis) * supProd, item)}</div>
                        )}
                      </div>
                      <div><Label>Total {p.unidad || item?.unidad || ''}</Label>
                        <input type="number" value={p.total || (p.dosis && supProd ? (parseFloat(p.dosis) * supProd).toFixed(2) : '')}
                          onChange={e => {
                            const total = e.target.value
                            const dosis = total && supProd ? String(redondearDosis(parseFloat(total) / supProd, item)) : ''
                            updProducto(idx, { total, dosis, dosis_exacta: total && supProd ? parseFloat(total) / supProd : null, ancla: 'total' })
                          }}
                          style={{ ...inputStyle, fontFamily: 'monospace', fontWeight: 600, color: S.green }}
                          placeholder={supProd ? `ej. ${supProd}` : '—'} />
                        {!p.auto_cura && !p.aporta_contratista && <BotonesEnvaseCerrado total={totalUso} item={item} C={{ accent: S.accent, border: S.border, ok: S.green }} onSet={t => updProducto(idx, { total: String(t), dosis: supProd ? String(redondearDosis(t / supProd, item)) : p.dosis, dosis_exacta: supProd ? t / supProd : null, ancla: 'total' })} />}
                        {item && !p.aporta_contratista && totalUso > 0 && (() => {
                          const reservado = reservadoOtrasOrdenes(item.id)
                          const queda = libreDespuesDeOrdenes(item) - totalUso
                          const falta = queda < -0.001
                          return <div title="Stock actual menos lo reservado por otras órdenes emitidas (todavía sin hacer) y menos esta orden"
                            style={{ fontSize: 10, marginTop: 3, color: falta ? S.red : S.muted, fontWeight: falta ? 700 : 400 }}>
                            {falta ? '⚠ Faltan ' + (-queda).toLocaleString('es-AR', { maximumFractionDigits: 1 }) : 'Te quedan ' + queda.toLocaleString('es-AR', { maximumFractionDigits: 1 })} {item.unidad}
                            {reservado > 0 ? ` (stock ${(parseFloat(item.cantidad) || 0).toLocaleString('es-AR', { maximumFractionDigits: 1 })} − ${reservado.toLocaleString('es-AR', { maximumFractionDigits: 1 })} en otras órdenes)` : ''}
                          </div>
                        })()}
                      </div>
                      <button onClick={() => removeProducto(idx)} style={{ padding: '7px 10px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer', marginBottom: 2 }}>✕</button>
                    </div>
                  )
                })}
              </div>

              <CostoAplicacion productos={form.productos} stockAgro={stockAgro} superficie={superficie} cotizacionDolar={cotizacionDolar}
                costoLaborArs={parseFloat(form.costo_total) || ((parseFloat(form.costo_ha) || 0) * (parseFloat(superficie) || 0))} P={S} />

              {/* Costo */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                <div><Label>Costo total $ {form.es_propia ? '(valor del trabajo propio)' : '(opcional)'}</Label><input type="number" value={form.costo_total} onChange={e => setForm({...form, costo_total: e.target.value})} style={inputStyle} placeholder={form.es_propia ? 'ej. costo de combustible + hs de trabajo' : 'Se puede cargar al pagar'} /></div>
                <div><Label>Costo $/ha</Label><input type="number" value={form.costo_ha} onChange={e => setForm({...form, costo_ha: e.target.value})} style={inputStyle} /></div>
              </div>
              {form.es_propia && (
                <>
                  <div style={{ fontSize: 11, color: S.hint, marginTop: -8, marginBottom: '.6rem' }}>
                    Aunque sea trabajo con maquinaria propia, tiene un costo real (combustible, desgaste, hs de trabajo) — ponerle un valor acá hace que la rentabilidad del lote sea más precisa.
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '1rem', cursor: 'pointer' }}>
                    <input type="checkbox" checked={form.usa_maquinaria_servicios} onChange={e => setForm({...form, usa_maquinaria_servicios: e.target.checked})} />
                    <span style={{ fontSize: 13 }}>Se usó maquinaria/personal de <strong>Servicios</strong> — queda cargado en Servicios (sin mover caja). Si no sabés el valor todavía, dejalo vacío y completalo después desde Servicios.</span>
                  </label>
                  {LABORES_CON_MANO_OBRA.includes(form.tipo) && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '1rem' }}>
                    {[1, 2].map(n => (
                      <div key={n} style={{ width: 200 }}><Label>Empleado {n} que trabajó</Label>
                        <select value={form[`empleado${n}`] || ''} onChange={e => setForm({ ...form, [`empleado${n}`]: e.target.value, ...(e.target.value ? { usa_maquinaria_servicios: true } : {}) })} style={inputStyle}>
                          <option value="">— Nadie —</option>
                          {empleados.map(em => <option key={em.id} value={em.nombre}>{em.nombre}</option>)}
                        </select>
                      </div>
                    ))}
                    <div style={{ fontSize: 11, color: S.hint, flex: 1, minWidth: 220, paddingBottom: 6 }}>
                      Su % se paga desde Servicios → Mano de obra, sobre el costo/ha × hectáreas de esta orden (igual que en los servicios).
                    </div>
                  </div>}
                </>
              )}

              {['Pulverizacion', 'Fertilizacion'].includes(form.tipo) && (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: '1rem' }}>
                  <div style={{ width: 170 }}><Label>Caldo (L de agua/ha)</Label><input type="number" value={form.caldo_l_ha} onChange={e => setForm({ ...form, caldo_l_ha: e.target.value })} placeholder="ej. 80" style={inputStyle} /></div>
                  <div style={{ width: 190 }}><Label>Tanque del equipo (L)</Label><input type="number" value={form.capacidad_tanque_l} onChange={e => setForm({ ...form, capacidad_tanque_l: e.target.value })} placeholder="ej. 3000" style={inputStyle} /></div>
                  {parseFloat(form.caldo_l_ha) > 0 && parseFloat(form.capacidad_tanque_l) > 0 && superficie > 0 && (
                    <div style={{ alignSelf: 'flex-end', fontSize: 12, color: S.accent, paddingBottom: 8 }}>
                      {(parseFloat(form.capacidad_tanque_l) / parseFloat(form.caldo_l_ha)).toLocaleString('es-AR', { maximumFractionDigits: 1 })} ha por tanque · {Math.ceil(supProd * parseFloat(form.caldo_l_ha) / parseFloat(form.capacidad_tanque_l))} tanques en total (sale en la orden de aplicación)
                    </div>
                  )}
                </div>
              )}
              {!editandoOrden && <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                {[{ v: false, t: '✓ Ya se hizo', d: 'descuenta stock ahora' }, { v: true, t: '📝 Emitir orden', d: 'todavía no se hizo: el stock queda reservado' }].map(op => (
                  <button key={String(op.v)} type="button" onClick={() => setForm({ ...form, emitir: op.v })}
                    style={{ padding: '8px 14px', borderRadius: 8, cursor: 'pointer', textAlign: 'left', border: `2px solid ${form.emitir === op.v ? S.accent : S.border}`, background: form.emitir === op.v ? S.accentLight : S.surface }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: form.emitir === op.v ? S.accent : S.text }}>{op.t}</div>
                    <div style={{ fontSize: 11, color: S.muted }}>{op.d}</div>
                  </button>
                ))}
              </div>}
              {editandoOrden && <div style={{ fontSize: 12, color: S.muted, marginBottom: 10 }}>Sigue como orden emitida: el stock se descuenta cuando la marques ✓ Realizada.</div>}
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={guardar} disabled={guardando} style={{ padding: '8px 20px', fontSize: 13, fontWeight: 600, background: form.emitir ? S.accent : S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : editandoOrden ? '💾 Guardar cambios' : form.emitir ? '📝 Emitir orden' : '💾 Guardar orden'}</button>
                <button onClick={cerrarFormOrden} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
              </div>
            </Card>
          )}

          {/* Historial */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 10 }}>
            <button onClick={() => setShowLiquidar(true)} style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.amberLight, border: `1px solid ${S.amber}`, color: S.amber, borderRadius: 6, cursor: 'pointer' }}>
              💰 Liquidar servicio por proveedor
            </button>
          </div>
          {showLiquidar && (() => {
            // Todo lo hecho y no pagado, tenga precio o no. Las que ya tienen precio
            // lo conservan y se suman al total, salvo que se tilde "recalcular".
            // Las que tienen un pago parcial se terminan de pagar desde Pagos.
            const precioDe = o => parseFloat(o.costo_total) || 0
            const ordenesSinPagar = ordenes.filter(o => !o.es_propia && o.proveedor && o.estado !== 'emitida' && o.estado_pago !== 'pagado' && !(o.pagos_detalle || []).length)
            const proveedoresConPendientes = [...new Set(ordenesSinPagar.map(o => o.proveedor))]
            const ordenesDelProveedor = proveedorLiquidar ? ordenesSinPagar.filter(o => o.proveedor === proveedorLiquidar) : []
            const ordenesTarifa = ordenesDelProveedor.filter(o => !precioDe(o) || recalcularLiquidar.includes(o.id))
            const ordenesConPrecio = ordenesDelProveedor.filter(o => !ordenesTarifa.includes(o))
            const totalConPrecio = Math.round(ordenesConPrecio.reduce((s, o) => s + precioDe(o), 0) * 100) / 100
            // La confección de rollo se paga por rollo hecho, no por
            // hectárea — así que necesita su propia tarifa y su propio
            // total, separado del resto de las labores (que sí son por ha).
            const esRolloLiq = o => o.tipo === 'Confeccion de rollo'
            const sumaHa = l => l.filter(o => !esRolloLiq(o)).reduce((s, o) => s + (parseFloat(o.superficie_ha_real) || 0), 0)
            const sumaRollos = l => l.filter(esRolloLiq).reduce((s, o) => s + (parseFloat(o.cantidad_rollos) || 0), 0)
            const ordenesRollo = ordenesTarifa.filter(esRolloLiq)
            const ordenesHa = ordenesTarifa.filter(o => !esRolloLiq(o))
            const totalHa = sumaHa(ordenesTarifa), totalRollos = sumaRollos(ordenesTarifa)
            const haTodas = sumaHa(ordenesDelProveedor), rollosTodos = sumaRollos(ordenesDelProveedor)
            const tarifaNum = totalHa > 0 ? parseFloat(tarifaLiquidar) || 0 : 0
            const tarifaRolloNum = totalRollos > 0 ? parseFloat(tarifaRolloLiquidar) || 0 : 0
            const faltaTarifa = (ordenesHa.length > 0 && !tarifaNum) || (ordenesRollo.length > 0 && !tarifaRolloNum)
            const netoGeneral = (totalHa * tarifaNum) + (totalRollos * tarifaRolloNum)
            const ivaLiqNum = parseFloat(ivaLiquidar) || 0
            const factorIvaLiq = 1 + ivaLiqNum / 100
            // Se suma orden por orden, redondeado igual que como se guarda
            const costoHaLiq = o => Math.round((parseFloat(o.superficie_ha_real) || 0) * tarifaNum * factorIvaLiq)
            const costoRolloLiq = o => Math.round((parseFloat(o.cantidad_rollos) || 0) * tarifaRolloNum * factorIvaLiq)
            const totalTarifa = ordenesHa.reduce((s, o) => s + costoHaLiq(o), 0) + ordenesRollo.reduce((s, o) => s + costoRolloLiq(o), 0)
            const totalGeneral = Math.round((totalTarifa + totalConPrecio) * 100) / 100
            return (
              <Card>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>💰 Liquidar servicio por proveedor</div>
                <div style={{ fontSize: 12, color: S.muted, marginBottom: '1rem' }}>Juntá todas las órdenes sin pagar de un contratista, con o sin precio. La tarifa se aplica a las que no tienen precio; las que ya lo tienen lo conservan, salvo que tildes "recalcular". La confección de rollo se cobra por rollo, el resto de las labores por hectárea.</div>
                <div style={{ marginBottom: 12 }}>
                  <Label>Proveedor</Label>
                  <select value={proveedorLiquidar} onChange={e => { const p = e.target.value; setProveedorLiquidar(p); setRecalcularLiquidar([]); const ct = (contactos || []).find(c => c.nombre === p); setIvaLiquidar(/inscript/i.test(ct?.iva || '') ? '10.5' : '') }} style={inputStyle}>
                    <option value="">— Seleccioná —</option>
                    {proveedoresConPendientes.map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                  {proveedoresConPendientes.length === 0 && <div style={{ fontSize: 11, color: S.hint, marginTop: 4 }}>No hay órdenes sin pagar de ningún contratista por ahora.</div>}
                </div>
                {proveedorLiquidar && (
                  <>
                    <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden', marginBottom: 12 }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                        <thead><tr style={{ background: S.bg }}>
                          {['Fecha', 'Campo', 'Lote', 'Tipo', 'Cantidad', 'Precio'].map(h => (
                            <th key={h} style={{ padding: '7px 10px', textAlign: 'left', fontSize: 11, color: S.muted, textTransform: 'uppercase' }}>{h}</th>
                          ))}
                        </tr></thead>
                        <tbody>
                          {ordenesDelProveedor.map(o => {
                            const campoO = campos.find(c => c.id === o.campo_id)
                            const loteO = campoO?.lotes_agricolas?.find(l => l.id === o.lote_id)
                            const esRollo = o.tipo === 'Confeccion de rollo'
                            return (
                              <tr key={o.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                                <td style={{ padding: '7px 10px', fontFamily: 'monospace' }}>{o.fecha ? new Date(o.fecha + 'T12:00:00').toLocaleDateString('es-AR') : '—'}</td>
                                <td style={{ padding: '7px 10px' }}>{campoO?.nombre || '—'}</td>
                                <td style={{ padding: '7px 10px' }}>{loteO ? `Lote ${loteO.numero}` : 'Todo el campo'}</td>
                                <td style={{ padding: '7px 10px' }}>{o.tipo}</td>
                                <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                                  {esRollo ? `${(parseFloat(o.cantidad_rollos) || 0).toLocaleString('es-AR')} rollos` : `${(parseFloat(o.superficie_ha_real) || 0).toLocaleString('es-AR')} ha`}
                                </td>
                                <td style={{ padding: '7px 10px', fontSize: 12 }}>
                                  {precioDe(o) > 0 ? (
                                    <>
                                      <div style={{ fontFamily: 'monospace', fontWeight: 600, textDecoration: recalcularLiquidar.includes(o.id) ? 'line-through' : 'none' }}>${precioDe(o).toLocaleString('es-AR')}</div>
                                      <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: S.muted, cursor: 'pointer' }}>
                                        <input type="checkbox" checked={recalcularLiquidar.includes(o.id)} onChange={e => setRecalcularLiquidar(e.target.checked ? [...recalcularLiquidar, o.id] : recalcularLiquidar.filter(x => x !== o.id))} />
                                        recalcular
                                      </label>
                                    </>
                                  ) : <span style={{ color: S.amber }}>sin precio</span>}
                                </td>
                              </tr>
                            )
                          })}
                          <tr style={{ background: S.bg, fontWeight: 700 }}>
                            <td colSpan={4} style={{ padding: '8px 10px' }}>TOTAL — {ordenesDelProveedor.length} orden{ordenesDelProveedor.length !== 1 ? 'es' : ''}</td>
                            <td style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'monospace' }}>
                              {haTodas > 0 && `${haTodas.toLocaleString('es-AR')} ha`}{haTodas > 0 && rollosTodos > 0 && ' · '}{rollosTodos > 0 && `${rollosTodos.toLocaleString('es-AR')} rollos`}
                            </td>
                            <td style={{ padding: '8px 10px', fontFamily: 'monospace' }}>{totalConPrecio > 0 ? `$${totalConPrecio.toLocaleString('es-AR')}` : ''}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    {(() => {
                      // Resumen para mandarle al contratista y que lo controle antes de liquidar
                      const fmtF = f => f ? new Date(f + 'T12:00:00').toLocaleDateString('es-AR') : '—'
                      const filas = ordenesDelProveedor.map(o => {
                        const campoO = campos.find(c => c.id === o.campo_id)
                        const loteO = campoO?.lotes_agricolas?.find(l => l.id === o.lote_id)
                        const esRollo = o.tipo === 'Confeccion de rollo'
                        return {
                          fecha: fmtF(o.fecha), campo: campoO?.nombre || '—', lote: loteO ? `Lote ${loteO.numero}` : 'Todo el campo', tipo: o.tipo,
                          cant: esRollo ? `${(parseFloat(o.cantidad_rollos) || 0).toLocaleString('es-AR')} rollos` : `${(parseFloat(o.superficie_ha_real) || 0).toLocaleString('es-AR')} ha`,
                        }
                      })
                      const totalTxt = [haTodas > 0 ? `${haTodas.toLocaleString('es-AR')} ha` : '', rollosTodos > 0 ? `${rollosTodos.toLocaleString('es-AR')} rollos` : ''].filter(Boolean).join(' · ')
                      const conTarifa = totalGeneral > 0 && !faltaTarifa
                      const txtConPrecio = totalConPrecio > 0 ? `Ya con precio (${ordenesConPrecio.length} trabajo${ordenesConPrecio.length !== 1 ? 's' : ''}): $${totalConPrecio.toLocaleString('es-AR')}` : ''
                      const texto = [
                        `*Resumen de trabajos — ${proveedorLiquidar}*`,
                        'Ramonda Hnos S.A.',
                        '',
                        ...filas.map(f => `• ${f.fecha} · ${f.campo} · ${f.lote} · ${f.tipo} · *${f.cant}*`),
                        '',
                        `*TOTAL: ${totalTxt}* (${filas.length} trabajo${filas.length !== 1 ? 's' : ''})`,
                        ...(conTarifa ? [
                          tarifaNum ? `Tarifa: $${tarifaNum.toLocaleString('es-AR')}/ha` : '',
                          tarifaRolloNum ? `Tarifa: $${tarifaRolloNum.toLocaleString('es-AR')}/rollo` : '',
                          ivaLiqNum && totalTarifa > 0 ? `Neto: $${Math.round(netoGeneral).toLocaleString('es-AR')} + IVA ${String(ivaLiqNum).replace('.', ',')}%: $${(totalTarifa - Math.round(netoGeneral)).toLocaleString('es-AR')}` : '',
                          txtConPrecio,
                          `*A pagar: $${totalGeneral.toLocaleString('es-AR')}*`,
                        ].filter(Boolean) : []),
                        '',
                        '¿Me confirmás si está todo bien?',
                      ].join('\n')
                      const imprimir = () => {
                        const w = window.open('', '_blank'); if (!w) return
                        const esc = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
                        w.document.write(`<html><head><title>Resumen ${esc(proveedorLiquidar)}</title><style>body{font-family:Arial,sans-serif;font-size:12px;margin:24px}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left}td.n,th.n{text-align:right;font-family:monospace}h2{margin:0}</style></head><body>
                          <h2>Resumen de trabajos — ${esc(proveedorLiquidar)}</h2><div>Ramonda Hnos S.A. · ${new Date().toLocaleDateString('es-AR')}</div>
                          <table><thead><tr><th>Fecha</th><th>Campo</th><th>Lote</th><th>Trabajo</th><th class="n">Cantidad</th></tr></thead><tbody>
                          ${filas.map(f => `<tr><td>${f.fecha}</td><td>${esc(f.campo)}</td><td>${esc(f.lote)}</td><td>${esc(f.tipo)}</td><td class="n">${f.cant}</td></tr>`).join('')}
                          <tr><td colspan="4"><b>TOTAL — ${filas.length} trabajo${filas.length !== 1 ? 's' : ''}</b></td><td class="n"><b>${totalTxt}</b></td></tr>
                          </tbody></table>
                          ${conTarifa ? `<p>${tarifaNum ? `Tarifa: $${tarifaNum.toLocaleString('es-AR')}/ha. ` : ''}${tarifaRolloNum ? `Tarifa: $${tarifaRolloNum.toLocaleString('es-AR')}/rollo. ` : ''}${txtConPrecio ? `${txtConPrecio}. ` : ''}${ivaLiqNum && totalTarifa > 0 ? `Neto $${Math.round(netoGeneral).toLocaleString('es-AR')} + IVA ${ivaLiqNum}% $${(totalTarifa - Math.round(netoGeneral)).toLocaleString('es-AR')}. ` : ''}<b>A pagar: $${totalGeneral.toLocaleString('es-AR')}</b></p>` : ''}
                          </body></html>`)
                        w.document.close(); w.focus(); w.print()
                      }
                      const btn = { padding: '6px 14px', fontSize: 12, fontWeight: 600, borderRadius: 6, cursor: 'pointer', textDecoration: 'none', display: 'inline-block' }
                      return (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
                          <button onClick={async () => { try { await navigator.clipboard.writeText(texto); alert('Resumen copiado — pegalo en WhatsApp.') } catch { alert(texto) } }}
                            style={{ ...btn, background: S.surface, border: `1px solid ${S.border}`, color: S.text }}>📋 Copiar texto</button>
                          <button onClick={imprimir} style={{ ...btn, background: S.surface, border: `1px solid ${S.border}`, color: S.text }}>🖨 Imprimir / PDF</button>
                          <span style={{ fontSize: 11, color: S.hint }}>{conTarifa ? 'Incluye los precios y el total.' : 'Solo fechas, campos y hectáreas (todavía sin precio).'}</span>
                        </div>
                      )
                    })()}
                    <div style={{ display: 'grid', gridTemplateColumns: totalRollos > 0 && totalHa > 0 ? '1fr 1fr 1fr 1fr' : '1fr 1fr 1fr', gap: '1rem', marginBottom: 12 }}>
                      {totalHa > 0 && (
                        <div>
                          <Label>Tarifa $/ha acordada{ivaLiqNum ? ' (sin IVA)' : ''}</Label>
                          <input type="number" value={tarifaLiquidar} onChange={e => setTarifaLiquidar(e.target.value)} placeholder="ej. 12000" style={inputStyle} />
                        </div>
                      )}
                      {totalRollos > 0 && (
                        <div>
                          <Label>Tarifa $/rollo acordada{ivaLiqNum ? ' (sin IVA)' : ''}</Label>
                          <input type="number" value={tarifaRolloLiquidar} onChange={e => setTarifaRolloLiquidar(e.target.value)} placeholder="ej. 8000" style={inputStyle} />
                        </div>
                      )}
                      {ordenesTarifa.length > 0 && <div>
                        <Label>Factura</Label>
                        <select value={ivaLiquidar} onChange={e => setIvaLiquidar(e.target.value)} style={inputStyle}>
                          <option value="">Sin factura (sin IVA)</option>
                          <option value="10.5">Con factura · IVA 10,5%</option>
                          <option value="21">Con factura · IVA 21%</option>
                        </select>
                      </div>}
                      <div>
                        <Label>Total a pagar{ivaLiqNum && totalTarifa > 0 ? ' (con IVA)' : ''}</Label>
                        <div style={{ padding: '9px 12px', border: `1px solid ${S.border}`, borderRadius: 6, background: S.bg, fontFamily: 'monospace', fontWeight: 700, fontSize: 15, color: S.red }}>
                          ${totalGeneral.toLocaleString('es-AR')}
                        </div>
                        {totalConPrecio > 0 && totalTarifa > 0 && <div style={{ fontSize: 11, color: S.muted, marginTop: 3 }}>Con tarifa ${totalTarifa.toLocaleString('es-AR')} + ya con precio ${totalConPrecio.toLocaleString('es-AR')}</div>}
                        {faltaTarifa && totalConPrecio > 0 && <div style={{ fontSize: 11, color: S.amber, marginTop: 3 }}>Falta la tarifa de las órdenes sin precio</div>}
                        {ivaLiqNum > 0 && netoGeneral > 0 && <div style={{ fontSize: 11, color: S.muted, marginTop: 3 }}>Neto ${Math.round(netoGeneral).toLocaleString('es-AR')} + IVA ${(totalTarifa - Math.round(netoGeneral)).toLocaleString('es-AR')}</div>}
                      </div>
                    </div>
                  </>
                )}
                {(() => {
                  // Aplica la tarifa (y el IVA) a las órdenes sin precio y a las tildadas
                  // para recalcular; las demás quedan con el precio que tenían.
                  // Con "y pagar ahora" pasa directo a la pestaña Pagos con esas
                  // órdenes ya marcadas, el monto cargado y los datos del contacto
                  // para el recibo — se paga y sale el recibo sin buscar nada.
                  const aplicarTarifa = async (pagarAhora) => {
                    setGuardandoLiquidar(true)
                    for (const o of (tarifaNum ? ordenesHa : [])) {
                      // costo_total = lo que se paga (con IVA si hay factura); el
                      // neto para la rentabilidad sale de costo_total ÷ (1 + IVA).
                      const costoOrden = costoHaLiq(o)
                      const { error } = await supabase.from('ordenes_trabajo').update({ costo_ha: Math.round(tarifaNum * factorIvaLiq * 100) / 100, costo_total: costoOrden, iva_pct: ivaLiqNum || null }).eq('id', o.id)
                      if (error) { alert('Error al actualizar la orden #' + o.id + ': ' + error.message); setGuardandoLiquidar(false); return }
                    }
                    for (const o of (tarifaRolloNum ? ordenesRollo : [])) {
                      const costoOrden = costoRolloLiq(o)
                      const { error } = await supabase.from('ordenes_trabajo').update({ costo_total: costoOrden, iva_pct: ivaLiqNum || null }).eq('id', o.id)
                      if (error) { alert('Error al actualizar la orden #' + o.id + ': ' + error.message); setGuardandoLiquidar(false); return }
                    }
                    const ids = ordenesDelProveedor.map(o => o.id)
                    const prov = proveedorLiquidar
                    const total = totalGeneral
                    setGuardandoLiquidar(false)
                    setShowLiquidar(false)
                    setProveedorLiquidar('')
                    setTarifaLiquidar('')
                    setTarifaRolloLiquidar('')
                    setIvaLiquidar('')
                    setRecalcularLiquidar([])
                    await cargar()
                    if (pagarAhora && ids.length) {
                      const ct = (contactos || []).find(c => c.nombre === prov)
                      setSeleccionadas(ids)
                      setFormPagoGrupal({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_ORDEN, monto: String(total) }], domicilio: '', localidad: ct?.localidad || '', cuit: ct?.cuit || '', iva: ct?.iva || '', cbu: ct?.cbu || '' })
                      setTabInner('pagos')
                      try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch { /* nada */ }
                    } else {
                      alert(`Listo — se aplicó la tarifa a ${ordenesTarifa.length} ${ordenesTarifa.length !== 1 ? 'órdenes' : 'orden'} de ${prov}. Para pagarlas: pestaña Pagos, marcalas y pagá (sale el recibo).`)
                    }
                  }
                  const deshab = !proveedorLiquidar || (!tarifaNum && !tarifaRolloNum) || guardandoLiquidar
                  const deshabPagar = !proveedorLiquidar || !ordenesDelProveedor.length || faltaTarifa || guardandoLiquidar
                  return (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button disabled={deshabPagar} onClick={() => aplicarTarifa(true)}
                    style={{ padding: '8px 20px', fontSize: 13, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer', opacity: deshabPagar ? 0.5 : 1 }}>
                    {guardandoLiquidar ? 'Aplicando...' : ordenesTarifa.length ? '💳 Aplicar tarifa y pagar ahora' : '💳 Pagar ahora'}
                  </button>
                  <button disabled={deshab} onClick={() => aplicarTarifa(false)}
                    style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.amberLight, border: `1px solid ${S.amber}`, color: S.amber, borderRadius: 6, cursor: 'pointer', opacity: deshab ? 0.5 : 1 }}>
                    ✓ Solo aplicar tarifa (pagar después)
                  </button>
                  <button onClick={() => { setShowLiquidar(false); setProveedorLiquidar(''); setTarifaLiquidar(''); setTarifaRolloLiquidar(''); setRecalcularLiquidar([]) }} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                    Cancelar
                  </button>
                </div>
                  )
                })()}
              </Card>
            )
          })()}
          {visorOrden && <VisorOrdenes lista={ordenesFiltradas} idInicial={visorOrden} campos={campos} stockAgro={stockAgro} onCerrar={() => setVisorOrden(null)} />}
          {/* Plan de tanques: órdenes con la misma mezcla en una hoja para el pulverizador */}
          {!mostrarPlanTanques
            ? <div style={{ marginBottom: 10 }}><button onClick={() => setMostrarPlanTanques(true)} style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.surface, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer' }}>🚜 Plan de tanques (agrupar campos con la misma mezcla)</button></div>
            : <PlanTanques ordenes={ordenes} campos={campos} stockAgro={stockAgro} contactos={contactos} onCambio={cargar} S={S} Label={Label} inputStyle={inputStyle} onCerrar={() => setMostrarPlanTanques(false)} />}
          {ordenesParaCombinar.length >= 2 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: S.purpleLight, border: `1px solid ${S.purple}`, borderRadius: 8, padding: '10px 14px', marginBottom: 10 }}>
              <span style={{ fontSize: 12, color: S.purple, fontWeight: 600 }}>{ordenesParaCombinar.length} órdenes marcadas para combinar</span>
              <button onClick={() => {
                const elegidas = ordenesFiltradas.filter(o => ordenesParaCombinar.includes(o.id))
                const tiposDistintos = new Set(elegidas.map(o => o.tipo))
                if (tiposDistintos.size > 1) { alert('Las órdenes elegidas son de tipos distintos (' + [...tiposDistintos].join(', ') + ') — para la hoja de aplicación combinada tienen que ser todas del mismo tipo de trabajo.'); return }
                generarOrdenAplicacionCombinada(elegidas, campos, stockAgro)
              }} style={{ padding: '5px 12px', fontSize: 12, fontWeight: 600, background: S.purple, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                🖨 Imprimir orden combinada para el aplicador
              </button>
              <button onClick={() => setOrdenesParaCombinar([])} style={{ padding: '5px 10px', fontSize: 12, background: 'transparent', border: `1px solid ${S.purple}`, color: S.purple, borderRadius: 6, cursor: 'pointer' }}>
                Cancelar selección
              </button>
            </div>
          )}
          <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 700 }}>
              <thead><tr style={{ background: S.bg }}>
                {['', 'Fecha hecha', 'Campo', 'Lote', 'Tipo', 'Ejecución', 'Operario', 'Productos', 'Costo', 'Estado pago', ''].map(h => (
                  <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {ordenesFiltradas.length === 0 && <tr><td colSpan={11} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay órdenes registradas.</td></tr>}
                {ordenesFiltradas.map(o => {
                  const campoO = campos.find(c => c.id === o.campo_id)
                  const loteO = (o.campos?.lotes_agricolas || campoO?.lotes_agricolas || []).find(l => l.id === o.lote_id)
                  const emitida = o.estado === 'emitida'
                  return (
                    <React.Fragment key={o.id}>
                    <tr style={{ borderBottom: `1px solid ${S.border}`, background: emitida ? S.accentLight : 'transparent' }}>
                      <td style={{ padding: '8px 12px' }}>
                        <input type="checkbox" checked={ordenesParaCombinar.includes(o.id)}
                          onChange={e => setOrdenesParaCombinar(e.target.checked ? [...ordenesParaCombinar, o.id] : ordenesParaCombinar.filter(id => id !== o.id))} />
                      </td>
                      <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12, whiteSpace: 'nowrap' }}>
                        {(() => {
                          // Hecha: la fecha en que se realizó (al confirmarla se corrige a la real).
                          // Emitida: todavía no se hizo, se muestra cuándo se emitió.
                          // Debajo, cuándo se cargó la orden en el sistema, si es otro día.
                          const f2 = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'
                          const hecha = o.fecha_realizada || o.fecha
                          const cargada = o.creado_en ? String(o.creado_en).slice(0, 10) : null
                          return emitida ? (
                            <>
                              <div style={{ color: S.accent }}>Emitida {f2(o.fecha)}</div>
                              <div style={{ fontSize: 10, color: S.hint, fontFamily: 'inherit' }}>sin realizar</div>
                            </>
                          ) : (
                            <>
                              <div title="Fecha en que se hizo el trabajo">{f2(hecha)}</div>
                              {cargada && cargada !== hecha && <div style={{ fontSize: 10, color: S.hint }}>cargada {f2(cargada)}</div>}
                            </>
                          )
                        })()}
                      </td>
                      <td style={{ padding: '8px 12px', fontWeight: 600 }}>{campoO?.nombre || '—'} <BotonMapa campoId={o.campo_id} titulo={`${campoO?.nombre || ''}${loteO ? ` · Lote ${loteO.numero}` : ''}`} /></td>
                      <td style={{ padding: '8px 12px', color: S.muted }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span>{loteO ? `Lote ${loteO.numero}` : '—'}</span>
                          {(loteO?.imagen_url || campoO?.imagen_url) && (
                            <a href={loteO?.imagen_url || campoO?.imagen_url} target="_blank" rel="noopener noreferrer"
                              style={{ fontSize: 11, color: '#1A3D6B', background: '#E8EFF8', border: '1px solid #378ADD', borderRadius: 4, padding: '1px 6px', textDecoration: 'none', whiteSpace: 'nowrap' }}>
                              🗺 Ver mapa
                            </a>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '8px 12px' }}><span style={{ padding: '2px 8px', borderRadius: 4, background: S.accentLight, color: S.accent, fontSize: 11, fontWeight: 600 }}>{o.tipo}</span></td>
                      <td style={{ padding: '8px 12px' }}>{o.es_propia ? <span style={{ fontSize: 11, color: S.green }}>🚜 Propio</span> : <span style={{ fontSize: 11, color: S.muted }}>🤝 Contratista</span>}</td>
                      <td style={{ padding: '8px 12px', color: S.muted, fontSize: 12 }}>{o.proveedor || '—'}</td>
                      <td style={{ padding: '8px 12px', fontSize: 12, color: S.muted }}>
                        {o.tipo === 'Confeccion de rollo' ? (
                          <span onClick={async () => {
                            const val = prompt('¿Cuántos rollos salieron de esta confección?', o.cantidad_rollos || '')
                            if (val === null) return
                            const num = parseFloat(val)
                            if (!num || num <= 0) { alert('Ingresá un número mayor a 0'); return }
                            const { error } = await supabase.from('ordenes_trabajo').update({ cantidad_rollos: num }).eq('id', o.id)
                            if (error) { alert('Error: ' + error.message); return }
                            await cargar()
                          }} style={{ cursor: 'pointer', textDecoration: 'underline dotted', color: o.cantidad_rollos ? S.text : S.amber }}>
                            {o.cantidad_rollos ? `${o.cantidad_rollos} rollos` : '⚠ Cargar cantidad'}
                          </span>
                        ) : (o.productos?.length ? `${o.productos.length} prod.` : '—')}
                      </td>
                      <td style={{ padding: '8px 12px', fontFamily: 'monospace', color: S.red }}>{o.costo_total ? `$${o.costo_total.toLocaleString('es-AR')}` : '—'}</td>
                      <td style={{ padding: '8px 12px' }}>
                        {emitida ? <span style={{ padding: '2px 8px', borderRadius: 4, background: S.surface, border: `1px solid ${S.accent}`, color: S.accent, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>📝 Emitida · sin hacer</span>
                          : o.es_propia ? <span style={{ fontSize: 11, color: S.muted }}>Interno</span>
                          : o.estado_pago === 'pagado' ? <span style={{ padding: '2px 8px', borderRadius: 4, background: S.greenLight, color: S.green, fontSize: 11, fontWeight: 600 }}>✓ Pagado</span>
                          : <span style={{ padding: '2px 8px', borderRadius: 4, background: S.amberLight, color: S.amber, fontSize: 11, fontWeight: 600 }}>⏳ Pendiente</span>}
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {emitida && (
                            <button onClick={() => setConfirmando(confirmando?.id === o.id ? null : { id: o.id, fecha: hoyLocal(), ha: String(o.superficie_ha_real || ''), proveedor: o.proveedor || '', costo_ha: o.costo_ha != null ? String(o.costo_ha) : '', productos: (o.productos || []).map(p => ({ ...p })), empleado1: o.empleado1 || '', empleado2: o.empleado2 || '' })}
                              style={{ padding: '3px 8px', fontSize: 11, fontWeight: 700, background: S.green, border: 'none', color: '#fff', borderRadius: 5, cursor: 'pointer', whiteSpace: 'nowrap' }}>✓ Realizada</button>
                          )}
                          {emitida && <button onClick={() => editarOrden(o)} title="Cambiar campo, fecha, productos o dosis (todavía no se hizo)"
                            style={{ padding: '3px 8px', fontSize: 11, background: S.surface, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>✏️ Editar</button>}
                          {!emitida && <button onClick={() => setEditandoDatos(editandoDatos?.id === o.id ? null : { id: o.id, fecha: o.fecha_realizada || o.fecha || '', proveedor: o.proveedor || '', costo_ha: o.costo_ha != null ? String(o.costo_ha) : '', empleado1: o.empleado1 || '', empleado2: o.empleado2 || '', descripcion: o.descripcion || '', observaciones: o.observaciones || '' })}
                            title="Corregir quién la hizo, operarios, fecha u observaciones (no toca productos ni stock)"
                            style={{ padding: '3px 8px', fontSize: 11, background: S.surface, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer', whiteSpace: 'nowrap' }}>✏️ Datos</button>}
                          <button onClick={() => setVisorOrden(o.id)}
                            style={{ padding: '3px 8px', fontSize: 11, background: S.greenLight, border: `1px solid ${S.green}`, color: S.green, borderRadius: 5, cursor: 'pointer' }}>📋 Orden</button>
                          {o.estado_pago === 'pagado' && o.costo_total && <button onClick={() => {
                            generarReciboOrden(o, campos, campanas, stockAgro)
                          }} style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>🖨️ Recibo</button>}
                          <button onClick={async () => {
                            // Pagada junto con otras órdenes en un mismo pago: borrar sus cajas
                            // dejaría a las otras pagadas sin plata — no se elimina.
                            const gruposPago = [...new Set((o.pagos_detalle || []).map(p => p._pago_grupo).filter(Boolean))]
                            for (const g of gruposPago) {
                              const { data: otras } = await supabase.from('ordenes_trabajo').select('id, tipo, proveedor').contains('pagos_detalle', [{ _pago_grupo: g }]).neq('id', o.id)
                              if ((otras || []).length > 0) {
                                alert(`Esta orden se pagó en un mismo pago junto con ${otras.length} orden(es) más (${otras.map(x => [x.tipo, x.proveedor].filter(Boolean).join(' · ') || 'orden').join(', ')}).\n\nSi la elimino sola, esas órdenes quedarían como pagadas sin la plata en caja, así que no la elimino.\n\nNo se cambió nada.`)
                                return
                              }
                            }
                            if (!confirm('¿Eliminar esta orden? Se repondrá el stock de los insumos que se habían descontado, y se revertirá la caja y los cheques si estaba pagada.')) return
                            // TODAS las cajas y cheques del pago (antes solo la primera caja,
                            // y los cheques de tercero no volvían a la cartera).
                            const idsOfO = [...new Set([...(o.caja_oficial_ids || []), ...(o.caja_oficial_id ? [o.caja_oficial_id] : [])])]
                            const idsParO = [...new Set([...(o.caja_paralela_ids || []), ...(o.caja_paralela_id ? [o.caja_paralela_id] : [])])]
                            for (const chId of (o.cheque_emitido_ids || [])) await supabase.from('cheques').delete().eq('id', chId)
                            for (const id of idsOfO) {
                              await supabase.from('cheques').delete().eq('caja_oficial_id', id).eq('tipo', 'emitido')
                              await supabase.from('caja_oficial').delete().eq('id', id)
                            }
                            for (const id of idsParO) await supabase.from('caja_paralela').delete().eq('id', id)
                            for (const p of (o.pagos_detalle || [])) {
                              if (p.subtipo_cheque === 'tercero') for (const chId of (p.cheque_tercero_ids || [])) await supabase.from('cheques').update({ estado: 'en_cartera', beneficiario: null }).eq('id', parseInt(chId))
                            }
                            // Reponer stock de los insumos que se habían descontado al crear
                            // esta orden — se usa lo que REALMENTE se descontó en su momento
                            // (guardado en descontado_real), no lo recalculado de nuevo, porque
                            // si en ese momento no había suficiente stock, lo real pudo haber
                            // sido menos (y sumar de más crea stock de la nada).
                            for (const p of (o.productos || [])) {
                              if (!p.id || o.estado === 'emitida' || p.aporta_contratista) continue
                              const usado = p.descontado_real != null ? p.descontado_real : (p.dosis && o.superficie_ha_real ? parseFloat(p.dosis) * o.superficie_ha_real : 0)
                              if (!usado) continue
                              await supabase.rpc('incrementar_stock_agro', { p_id: parseInt(p.id), p_delta: usado })
                            }
                            await supabase.from('ordenes_trabajo').delete().eq('id', o.id)
                            await cargar()
                          }} style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                        </div>
                      </td>
                    </tr>
                    {editandoDatos?.id === o.id && (() => {
                      const d = editandoDatos, set = (k, v) => setEditandoDatos({ ...d, [k]: v })
                      const pagada = o.estado_pago === 'pagado'
                      return (
                      <tr style={{ background: S.accentLight }}>
                        <td colSpan={11} style={{ padding: '10px 14px' }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: S.accent, marginBottom: 8 }}>Corregir datos de la orden #{o.id} — productos, dosis y stock no se tocan</div>
                          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 8 }}>
                            <div style={{ width: 160 }}><Label>Fecha en que se hizo</Label><input type="date" value={d.fecha} onChange={e => set('fecha', e.target.value)} style={inputStyle} /></div>
                            {!o.es_propia && (pagada ? (
                              <div style={{ fontSize: 12, color: S.muted, alignSelf: 'center' }}>Contratista: <b>{o.proveedor || '—'}</b> · ya está pagada, el contratista y el costo no se cambian desde acá</div>
                            ) : (
                              <>
                                <div style={{ minWidth: 220 }}><Label>Lo hizo (contratista)</Label>
                                  <SelectBuscable value={d.proveedor} onChange={e => set('proveedor', e.target.value)} style={inputStyle}>
                                    <option value="">— Seleccioná —</option>
                                    {d.proveedor && !contactos.some(c => c.nombre === d.proveedor) && <option value={d.proveedor}>{d.proveedor}</option>}
                                    {contactos.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                                  </SelectBuscable>
                                </div>
                                <div style={{ width: 140 }}><Label>Costo $/ha</Label><input type="number" value={d.costo_ha} onChange={e => set('costo_ha', e.target.value)} style={inputStyle} /></div>
                              </>
                            ))}
                            {o.es_propia && [1, 2].map(n => (
                              <div key={n} style={{ width: 180 }}><Label>Empleado {n}</Label>
                                <select value={d[`empleado${n}`]} onChange={e => set(`empleado${n}`, e.target.value)} style={inputStyle}>
                                  <option value="">— Nadie —</option>
                                  {d[`empleado${n}`] && !empleados.some(em => em.nombre === d[`empleado${n}`]) && <option value={d[`empleado${n}`]}>{d[`empleado${n}`]}</option>}
                                  {empleados.map(em => <option key={em.id} value={em.nombre}>{em.nombre}</option>)}
                                </select>
                              </div>
                            ))}
                            <div style={{ flex: 1, minWidth: 200 }}><Label>Descripción</Label><input value={d.descripcion} onChange={e => set('descripcion', e.target.value)} style={inputStyle} /></div>
                          </div>
                          <div style={{ marginBottom: 8 }}><Label>Observaciones</Label><input value={d.observaciones} onChange={e => set('observaciones', e.target.value)} style={inputStyle} /></div>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button onClick={() => guardarDatosOrden(o)} style={{ padding: '7px 16px', fontSize: 12, fontWeight: 700, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>Guardar cambios</button>
                            <button onClick={() => setEditandoDatos(null)} style={{ padding: '7px 12px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                          </div>
                        </td>
                      </tr>
                      )
                    })()}
                    {confirmando?.id === o.id && (
                      <tr style={{ background: S.greenLight }}>
                        <td colSpan={11} style={{ padding: '10px 14px' }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: S.green, marginBottom: 8 }}>Confirmar como realizada — corregí lo que realmente se hizo</div>
                          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 8 }}>
                            <div style={{ width: 160 }}><Label>Fecha en que se hizo</Label><input type="date" value={confirmando.fecha} onChange={e => setConfirmando({ ...confirmando, fecha: e.target.value })} style={inputStyle} /></div>
                            <div style={{ width: 130 }}><Label>Hectáreas</Label><input type="number" step="0.1" value={confirmando.ha} onChange={e => {
                              const haN = parseFloat(e.target.value) || 0, haV = parseFloat(o.superficie_ha_real) || 0
                              // Si cambian las ha, los totales se recalculan con la misma dosis
                              setConfirmando({ ...confirmando, ha: e.target.value, productos: confirmando.productos.map(p => ({ ...p, total: haN && p.dosis ? String(Math.round(parseFloat(p.dosis) * haN * 100) / 100) : (haV && haN ? String(Math.round(parseFloat(p.total) / haV * haN * 100) / 100) : p.total) })) })
                            }} style={inputStyle} /></div>
                            {!o.es_propia && (
                              <>
                                <div style={{ minWidth: 220 }}><Label>Lo hizo (contratista)</Label>
                                  <SelectBuscable value={confirmando.proveedor} onChange={e => {
                                    // Otro contratista: se propone su último costo/ha de este tipo de labor
                                    const prov = e.target.value
                                    const ult = ordenes.filter(x => x.proveedor === prov && x.tipo === o.tipo && parseFloat(x.costo_ha) > 0).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))[0]
                                    setConfirmando({ ...confirmando, proveedor: prov, costo_ha: prov !== o.proveedor && ult ? String(ult.costo_ha) : confirmando.costo_ha })
                                  }} style={inputStyle}>
                                    <option value="">— Seleccioná —</option>
                                    {contactos.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                                  </SelectBuscable>
                                </div>
                                <div style={{ width: 140 }}><Label>Costo $/ha</Label><input type="number" value={confirmando.costo_ha} onChange={e => setConfirmando({ ...confirmando, costo_ha: e.target.value })} style={inputStyle} /></div>
                                {confirmando.proveedor !== (o.proveedor || '') && <div style={{ fontSize: 11, color: S.amber, alignSelf: 'center' }}>La deuda pasa a {confirmando.proveedor || '—'}</div>}
                              </>
                            )}
                            {o.es_propia && LABORES_CON_MANO_OBRA.includes(o.tipo) && [1, 2].map(n => (
                              <div key={n} style={{ width: 180 }}><Label>Empleado {n}</Label>
                                <select value={confirmando[`empleado${n}`] || ''} onChange={e => setConfirmando({ ...confirmando, [`empleado${n}`]: e.target.value })} style={inputStyle}>
                                  <option value="">— Nadie —</option>
                                  {empleados.map(em => <option key={em.id} value={em.nombre}>{em.nombre}</option>)}
                                </select>
                              </div>
                            ))}
                          </div>
                          {confirmando.productos.map((p, i) => {
                            const item = stockAgro.find(x => String(x.id) === String(p.id))
                            return (
                              <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 4, fontSize: 12 }}>
                                <span style={{ width: 220, fontWeight: 600 }}>{item?.insumo || 'Producto'}{p.aporta_contratista ? <span style={{ color: S.accent, fontWeight: 400 }}> · lo pone el contratista</span> : ''}</span>
                                <input type="number" step="0.01" value={p.total} onChange={e => setConfirmando({ ...confirmando, productos: confirmando.productos.map((x, j) => j === i ? { ...x, total: e.target.value } : x) })} style={{ ...inputStyle, width: 120 }} />
                                <span style={{ color: S.muted }}>{item?.unidad || p.unidad || ''} usados{item && !p.aporta_contratista ? ` · stock: ${(parseFloat(item.cantidad) || 0).toLocaleString('es-AR')}` : ''}</span>
                              </div>
                            )
                          })}
                          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                            <button onClick={() => confirmarRealizada(o)} style={{ padding: '7px 16px', fontSize: 12, fontWeight: 700, background: S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>✓ Confirmar y descontar stock</button>
                            <button onClick={() => setConfirmando(null)} style={{ padding: '7px 12px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB PAGOS ── */}
      {tabInner === 'pagos' && (
        <div>
          {pendientes.length === 0 ? (
            <div style={{ fontSize: 13, color: S.hint, padding: '3rem', textAlign: 'center' }}>No hay órdenes pendientes de pago.</div>
          ) : (
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: '1rem' }}>
                {pendientes.length} orden{pendientes.length !== 1 ? 'es' : ''} pendiente{pendientes.length !== 1 ? 's' : ''} · Total: <span style={{ fontFamily: 'monospace', color: S.red }}>${pendientes.reduce((s,o)=>s+(o.costo_total||0),0).toLocaleString('es-AR')}</span>
              </div>

              {/* Lista con checkboxes */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: '1.5rem' }}>
                {pendientes.map(o => {
                  const campoO = campos.find(c => c.id === o.campo_id)
                  const loteO = (o.campos?.lotes_agricolas || campoO?.lotes_agricolas || []).find(l => l.id === o.lote_id)
                  return (
                    <label key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', border: `1px solid ${seleccionadas.includes(o.id) ? S.accent : S.border}`, borderRadius: 8, background: seleccionadas.includes(o.id) ? S.accentLight : S.surface, cursor: 'pointer' }}>
                      <input type="checkbox" checked={seleccionadas.includes(o.id)} onChange={e => setSeleccionadas(e.target.checked ? [...seleccionadas, o.id] : seleccionadas.filter(id => id !== o.id))} />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{o.tipo} — {campoO?.nombre}{loteO ? ` Lote ${loteO.numero}` : ''}</div>
                        <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>
                          {o.fecha ? new Date(o.fecha+'T12:00:00').toLocaleDateString('es-AR') : '—'}
                          {o.proveedor ? ` · ${o.proveedor}` : ''}
                          {o.productos?.length ? ` · ${o.productos.length} productos` : ''}
                        </div>
                      </div>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700, color: S.red }}>
                        {o.costo_total
                          ? `$${o.costo_total.toLocaleString('es-AR')}`
                          : (
                            <div onClick={e => e.preventDefault()} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontSize: 11, color: S.amber, fontWeight: 400 }}>Costo $:</span>
                              <input type="number" value={costosPend[o.id] || ''} onChange={e => setCostosPend({...costosPend, [o.id]: e.target.value})}
                                placeholder="ej. 45000" style={{ width: 100, padding: '4px 8px', border: `1px solid ${S.amber}`, borderRadius: 5, fontSize: 12, fontFamily: 'monospace' }} />
                            </div>
                          )}
                      </span>
                    </label>
                  )
                })}
              </div>

              {seleccionadas.length > 0 && (
                <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                  <div style={{ fontSize: 14, fontWeight: 600, marginBottom: '1rem' }}>
                    Pagar {seleccionadas.length} orden{seleccionadas.length !== 1 ? 'es' : ''} · <span style={{ fontFamily: 'monospace', color: S.red }}>${totalSelec.toLocaleString('es-AR')}</span>
                  </div>

                  {/* Datos contratista para recibo */}
                  <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '12px', marginBottom: '1rem' }}>
                    <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 10 }}>Datos del contratista (para el recibo)</div>
                    <div style={{ marginBottom: 10 }}>
                      <Label>Seleccionar de contactos</Label>
                      <SelectBuscable onChange={e => { const ct = contactos.find(c => String(c.id) === e.target.value); if (ct) setFormPagoGrupal({...formPagoGrupal, domicilio: ct.banco||'', localidad: ct.localidad||'', cuit: ct.cuit||'', iva: ct.iva||'', cbu: ct.cbu||''}) }} style={inputStyle} defaultValue="">
                        <option value="">— Seleccionar contacto —</option>
                        {contactos.map(c => <option key={c.id} value={c.id}>{c.nombre}{c.cuit ? ` · ${c.cuit}` : ''}</option>)}
                      </SelectBuscable>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                      <div><Label>Localidad</Label><input type="text" value={formPagoGrupal.localidad} onChange={e => setFormPagoGrupal({...formPagoGrupal, localidad: e.target.value})} style={inputStyle} /></div>
                      <div><Label>CUIT</Label><input type="text" value={formPagoGrupal.cuit} onChange={e => setFormPagoGrupal({...formPagoGrupal, cuit: e.target.value})} style={inputStyle} /></div>
                      <div><Label>IVA</Label><input type="text" value={formPagoGrupal.iva} onChange={e => setFormPagoGrupal({...formPagoGrupal, iva: e.target.value})} style={inputStyle} /></div>
                      <div><Label>CBU</Label><input type="text" value={formPagoGrupal.cbu} onChange={e => setFormPagoGrupal({...formPagoGrupal, cbu: e.target.value})} style={inputStyle} /></div>
                    </div>
                  </div>

                  <div style={{ marginBottom: 12 }}>
                    <Label>Fecha de pago</Label>
                    <input type="date" value={formPagoGrupal.fecha} onChange={e => setFormPagoGrupal({...formPagoGrupal, fecha: e.target.value})} style={{ ...inputStyle, maxWidth: 200 }} />
                  </div>

                  <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>Formas de pago</div>
                  <ListaPagos pagos={formPagoGrupal.pagos} onChangePagos={n => setFormPagoGrupal({...formPagoGrupal, pagos: n})} chequesCartera={chequesCartera} S={S} soloTerceroSiParalelo  />


                  <div style={{ background: Math.abs(totalSelec-totalPagoGrupal) < 0.5 ? S.greenLight : S.amberLight, border: `1px solid ${Math.abs(totalSelec-totalPagoGrupal) < 0.5 ? '#97C459' : '#EF9F27'}`, borderRadius: 6, padding: '8px 12px', fontSize: 13, marginBottom: '1rem' }}>
                    Total órdenes: <strong>${totalSelec.toLocaleString('es-AR')}</strong> · Pagos: <strong>${totalPagoGrupal.toLocaleString('es-AR')}</strong>
                    {Math.abs(totalSelec-totalPagoGrupal) >= 0.5 && <span style={{ marginLeft: 12, color: S.amber, fontWeight: 600 }}>Diferencia: ${(totalSelec-totalPagoGrupal).toLocaleString('es-AR')}</span>}
                  </div>

                  {faltaCosto && <div style={{ fontSize: 12, color: S.amber, marginBottom: 10 }}>⚠ Cargá el costo de las órdenes marcadas en amarillo antes de pagar</div>}
                  <button onClick={pagarSeleccionadas} disabled={guardandoPago || faltaCosto}
                    style={{ padding: '9px 24px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: (guardandoPago || faltaCosto) ? 'default' : 'pointer', opacity: faltaCosto ? 0.6 : 1 }}>
                    {guardandoPago ? 'Registrando...' : `💾 Pagar ${seleccionadas.length} orden${seleccionadas.length !== 1 ? 'es' : ''} y generar recibos`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}


function TabCosechas({ cosechas, campos, campanas, campanaActiva, planes, cargar, contactos }) {
  const [showForm, setShowForm] = useBorrador('agro-cosecha-abierta', false)
  const [editandoCosecha, setEditandoCosecha] = useState(null)
  const [pagarAhora, setPagarAhora] = useState(true)
  const [showPagos, setShowPagos] = useState(false)
  const [seleccionadas, setSeleccionadas] = useState([])
  const [formPagoGrupal, setFormPagoGrupal] = useState({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_ORDEN }] })
  const [guardandoPago, setGuardandoPago] = useState(false)
  const [form, setForm] = useBorrador('agro-cosecha-form', { campo_id: '', campana_id: campanaActiva?.id || '', lote_id: '', cultivo: '', fecha: hoyLocal(), tn_totales: '', rendimiento_tn_ha: '', humedad_pct: '', destino: '', acopio: '', observaciones: '' })
  const [guardando, setGuardando] = useState(false)
  const [registrosMercaderia, setRegistrosMercaderia] = useState([])

  // Para poder "cerrar" desde acá una cosecha que se venía cargando sola
  // desde Mercadería (Servicios) — sin tener que ir a esa pantalla, donde
  // el botón quedaba muy a mano y se podía tocar por error en el campo.
  useEffect(() => {
    supabase.from('registros_mercaderia').select('id, campo, nro_lote, cosecha_id, cosecha_id_acopio, es_propio, archivado, oculto_movil').eq('es_propio', true).then(({ data }) => setRegistrosMercaderia((data || []).filter(r => r.cosecha_id || r.cosecha_id_acopio)))
  }, [cosechas])

  async function guardar() {
    if (!form.campo_id || !form.cultivo || !form.tn_totales) { alert('Completá campo, cultivo y tn totales'); return }
    setGuardando(true)
    const campo = campos.find(c => c.id === parseInt(form.campo_id))
    const lote = campo?.lotes_agricolas?.find(l => l.id === parseInt(form.lote_id))
    const supRef = haTrabajables(lote) || haTrabajables(campo)
    // La base sigue guardando en kg (la usa Contactos para "Mercadería
    // entregada"), pero acá se carga y se ve todo en toneladas — se
    // convierte solo, sin que haga falta tocar nada más.
    const kgTotales = parseFloat(form.tn_totales) * 1000
    const rendimiento = form.rendimiento_tn_ha || (kgTotales && supRef ? (kgTotales / 1000 / supRef).toFixed(2) : null)
    const datos = {
      campo_id: parseInt(form.campo_id),
      campana_id: parseInt(form.campana_id) || null,
      lote_id: form.lote_id ? parseInt(form.lote_id) : null,
      cultivo: form.cultivo,
      fecha: form.fecha,
      kg_totales: kgTotales,
      rendimiento_tn_ha: parseFloat(rendimiento) || null,
      humedad_pct: parseFloat(form.humedad_pct) || null,
      destino: form.destino || null,
      acopio: form.destino === 'acopio' ? (form.acopio || null) : null,
      observaciones: form.observaciones || null,
    }
    // Ubicación del grano (pestaña 🌾 Granos): la silobolsa de ese campo y
    // cultivo, o el acopio, en la campaña. Si no existe, se crea sola.
    if (form.destino === 'bolsa' || form.destino === 'acopio') {
      const tipo = form.destino === 'bolsa' ? 'silobolsa' : 'acopio'
      const nombre = tipo === 'silobolsa' ? `Silobolsa ${campo?.nombre || ''} · ${form.cultivo}` : `Acopio ${form.acopio || 'sin nombre'} · ${form.cultivo}`
      let q = supabase.from('ubicaciones_grano').select('id').eq('tipo', tipo).eq('cultivo', form.cultivo).eq('activa', true).eq('nombre', nombre)
      const { data: existentes } = await q
      if (existentes?.length) datos.ubicacion_id = existentes[0].id
      else {
        const { data: nueva } = await supabase.from('ubicaciones_grano').insert({ nombre, tipo, cultivo: form.cultivo, campo_id: tipo === 'silobolsa' ? parseInt(form.campo_id) : null, campana_id: parseInt(form.campana_id) || null }).select().single()
        if (nueva) datos.ubicacion_id = nueva.id
      }
    }
    const { error } = editandoCosecha
      ? await supabase.from('cosechas').update(datos).eq('id', editandoCosecha)
      : await supabase.from('cosechas').insert(datos)
    if (error) { alert('Error al guardar la cosecha: ' + error.message); setGuardando(false); return }
    await cargar()
    setShowForm(false)
    setEditandoCosecha(null)
    setForm({ campo_id: '', campana_id: campanaActiva?.id || '', lote_id: '', cultivo: '', fecha: hoyLocal(), tn_totales: '', rendimiento_tn_ha: '', humedad_pct: '', destino: '', acopio: '', observaciones: '' })
    setGuardando(false)
  }

  const kgTotal = cosechas.filter(c => c.campana_id === campanaActiva?.id).reduce((s, c) => s + (c.kg_totales || 0), 0)

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Cosechas</div>
          {kgTotal > 0 && <div style={{ fontSize: 12, color: S.green, marginTop: 2 }}>Campaña activa: {(kgTotal / 1000).toLocaleString('es-AR')} tn cosechadas</div>}
        </div>
        <button onClick={() => { setShowForm(!showForm); setEditandoCosecha(null); setForm({ campo_id: '', campana_id: campanaActiva?.id || '', lote_id: '', cultivo: '', fecha: hoyLocal(), tn_totales: '', rendimiento_tn_ha: '', humedad_pct: '', destino: '', acopio: '', observaciones: '' }) }}
          style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
          + Registrar cosecha
        </button>
      </div>

      {showForm && (
        <Card titulo={editandoCosecha ? 'Editar cosecha' : 'Registrar cosecha'}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <Label>Campo *</Label>
              <select value={form.campo_id} onChange={e => { setForm({...form, campo_id: e.target.value, lote_id: '', cultivo: ''}) }} style={inputStyle}>
                <option value="">— Seleccioná —</option>
                {campos.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            {(campos.find(c => c.id === parseInt(form.campo_id))?.lotes_agricolas || []).length > 0 && (
              <div>
                <Label>Lote</Label>
                <select value={form.lote_id} onChange={e => setForm({...form, lote_id: e.target.value})} style={inputStyle}>
                  <option value="">— Todo el campo —</option>
                  {(campos.find(c => c.id === parseInt(form.campo_id))?.lotes_agricolas || []).map(l => <option key={l.id} value={l.id}>Lote {l.numero} ({l.superficie_ha} ha)</option>)}
                </select>
              </div>
            )}
            <div>
              <Label>Cultivo *</Label>
              <select value={form.cultivo} onChange={e => setForm({...form, cultivo: e.target.value})} style={inputStyle}>
                <option value="">— Seleccioná —</option>
                {CULTIVOS.map(c => <option key={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <Label>Campaña</Label>
              <select value={form.campana_id} onChange={e => setForm({...form, campana_id: e.target.value})} style={inputStyle}>
                <option value="">— Seleccioná —</option>
                {campanas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <div>
              <Label>Fecha cosecha</Label>
              <input type="date" value={form.fecha} onChange={e => setForm({...form, fecha: e.target.value})} style={inputStyle} />
            </div>
            <div>
              <Label>Tn totales *</Label>
              <input type="number" step="0.01" value={form.tn_totales} onChange={e => setForm({...form, tn_totales: e.target.value})} placeholder="ej. 46.99" style={inputStyle} />
            </div>
            <div>
              <Label>Humedad %</Label>
              <input type="number" value={form.humedad_pct} onChange={e => setForm({...form, humedad_pct: e.target.value})} placeholder="ej. 13.5" style={inputStyle} />
            </div>
            <div>
              <Label>Rendimiento tn/ha (auto si hay tn)</Label>
              <input type="number" value={form.rendimiento_tn_ha} onChange={e => setForm({...form, rendimiento_tn_ha: e.target.value})}
                placeholder={(() => {
                  const campoSel = campos.find(c => c.id === parseInt(form.campo_id))
                  const loteSel = campoSel?.lotes_agricolas?.find(l => l.id === parseInt(form.lote_id))
                  const sup = haTrabajables(loteSel) || haTrabajables(campoSel)
                  return (form.tn_totales && sup) ? (parseFloat(form.tn_totales) / sup).toFixed(2) : ''
                })()} style={inputStyle} />
            </div>
            <div style={{ gridColumn: form.destino === 'acopio' ? '1/2' : '1/-1' }}>
              <Label>Destino</Label>
              <div style={{ display: 'flex', gap: 8 }}>
                {[{ v: 'bolsa', l: '🎒 Bolsa (en el campo)' }, { v: 'acopio', l: '🏭 Entregado a acopio' }].map(opt => (
                  <button key={opt.v} type="button" onClick={() => setForm({...form, destino: form.destino === opt.v ? '' : opt.v})}
                    style={{ padding: '8px 14px', fontSize: 12, fontWeight: 600, borderRadius: 6, cursor: 'pointer', border: `1px solid ${form.destino === opt.v ? S.accent : S.border}`, background: form.destino === opt.v ? S.accentLight : 'transparent', color: form.destino === opt.v ? S.accent : S.muted }}>
                    {opt.l}
                  </button>
                ))}
              </div>
            </div>
            {form.destino === 'acopio' && (
              <div>
                <Label>Acopio / Comprador</Label>
                <SelectBuscable value={form.acopio} onChange={e => setForm({...form, acopio: e.target.value})} style={inputStyle}>
                  <option value="">— Seleccioná —</option>
                  {(contactos || []).map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                </SelectBuscable>
                <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>¿No aparece? Cargalo primero en Contactos.</div>
              </div>
            )}
            <div style={{ gridColumn: '1/-1' }}>
              <Label>Observaciones</Label>
              <input type="text" value={form.observaciones} onChange={e => setForm({...form, observaciones: e.target.value})} style={inputStyle} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={guardar} disabled={guardando} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Guardar'}</button>
            <button onClick={() => { setShowForm(false); setEditandoCosecha(null); setForm({ campo_id: '', campana_id: campanaActiva?.id || '', lote_id: '', cultivo: '', fecha: hoyLocal(), tn_totales: '', rendimiento_tn_ha: '', humedad_pct: '', destino: '', acopio: '', observaciones: '' }) }} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </Card>
      )}

      <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: S.bg }}>
            {['Fecha', 'Campo', 'Lote', 'Campaña', 'Cultivo', 'Tn', 'Rend. tn/ha', 'Humedad', 'Destino', 'Obs.', ''].map(h => (
              <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
            ))}
          </tr></thead>
          <tbody>
            {cosechas.length === 0 && <tr><td colSpan={12} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay cosechas registradas.</td></tr>}
            {cosechas.map(c => {
              const loteC = campos.find(x => x.id === c.campo_id)?.lotes_agricolas?.find(l => l.id === c.lote_id)
              return (
              <tr key={c.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12 }}>{c.fecha ? new Date(c.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'}</td>
                <td style={{ padding: '8px 12px', fontWeight: 600 }}>{c.campos?.nombre}</td>
                <td style={{ padding: '8px 12px', fontSize: 12, color: S.muted }}>{c.lote_id ? `Lote ${loteC?.numero || c.lote_id}` : 'Todo el campo'}</td>
                <td style={{ padding: '8px 12px', fontSize: 12, color: S.muted }}>{c.campanas?.nombre}</td>
                <td style={{ padding: '8px 12px' }}><span style={{ padding: '2px 8px', borderRadius: 4, background: S.greenLight, color: S.green, fontSize: 11, fontWeight: 600 }}>{c.cultivo}</span></td>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 600 }}>{c.kg_totales ? (c.kg_totales / 1000).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</td>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 600, color: S.green }}>{c.rendimiento_tn_ha ? `${c.rendimiento_tn_ha} tn/ha` : '—'}</td>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', color: S.muted }}>{c.humedad_pct ? `${c.humedad_pct}%` : '—'}</td>
                <td style={{ padding: '8px 12px', fontSize: 12 }}>
                  {c.destino === 'bolsa' && <span style={{ padding: '2px 8px', borderRadius: 4, background: S.amberLight, color: S.amber, fontWeight: 600 }}>🎒 Bolsa</span>}
                  {c.destino === 'acopio' && <span style={{ padding: '2px 8px', borderRadius: 4, background: S.accentLight, color: S.accent, fontWeight: 600 }}>🏭 {c.acopio || 'Acopio'}</span>}
                  {!c.destino && '—'}
                </td>
                <td style={{ padding: '8px 12px', fontSize: 12, color: S.muted }}>{c.observaciones || '—'}</td>
                <td style={{ padding: '8px 12px', display: 'flex', gap: 4 }}>
                  <button onClick={() => {
                    setEditandoCosecha(c.id)
                    setForm({
                      campo_id: c.campo_id ? String(c.campo_id) : '', campana_id: c.campana_id ? String(c.campana_id) : '',
                      lote_id: c.lote_id ? String(c.lote_id) : '', cultivo: c.cultivo || '', fecha: c.fecha || hoyLocal(),
                      tn_totales: c.kg_totales ? String(c.kg_totales / 1000) : '', rendimiento_tn_ha: c.rendimiento_tn_ha ? String(c.rendimiento_tn_ha) : '',
                      humedad_pct: c.humedad_pct ? String(c.humedad_pct) : '', destino: c.destino || '', acopio: c.acopio || '', observaciones: c.observaciones || '',
                    })
                    setShowForm(true)
                  }} style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>Editar</button>
                  <button onClick={async () => { if (!confirm('¿Eliminar?')) return; await supabase.from('cosechas').delete().eq('id', c.id); cargar() }}
                    style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                  {(() => {
                    const regVinculado = registrosMercaderia.find(r => (r.cosecha_id === c.id || r.cosecha_id_acopio === c.id) && !r.oculto_movil && !r.archivado)
                    if (!regVinculado) return null
                    return (
                      <button onClick={async () => {
                        if (!confirm(`¿Terminaste de cosechar "${c.campos?.nombre || regVinculado.campo}"? Deja de aparecer en el celular (para que no se sigan cargando descargas nuevas ahí) — pero sigue disponible acá en la compu, con todos los viajes, para liquidar transporte y demás. La cosecha y el stock quedan igual.`)) return
                        await supabase.from('registros_mercaderia').update({ oculto_movil: true }).eq('id', regVinculado.id)
                        setRegistrosMercaderia(prev => prev.map(r => r.id === regVinculado.id ? { ...r, oculto_movil: true } : r))
                      }} title="Deja de aparecer en el celular — sigue disponible acá en la compu"
                        style={{ padding: '3px 8px', fontSize: 11, background: S.amberLight, border: `1px solid ${S.amber}`, color: S.amber, borderRadius: 5, cursor: 'pointer' }}>
                        🏁 Terminar cosecha
                      </button>
                    )
                  })()}
                </td>
              </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── TAB VENTAS DE GRANOS ──
function TabVentasGranos({ ventas, campos, campanas, campanaActiva, cosechas, ordenes, cargar, stockInsumosAlim, stockAgro, usuario, contactos, soloAlfalfa, cotizacionDolar }) {
  const [showForm, setShowForm] = useBorrador('agro-venta-abierta', false)
  const [pagarAhora, setPagarAhora] = useState(true)
  const [showPagos, setShowPagos] = useState(false)
  const [seleccionadas, setSeleccionadas] = useState([])
  const [formPagoGrupal, setFormPagoGrupal] = useState({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_ORDEN }] })
  const [guardandoPago, setGuardandoPago] = useState(false)
  const [form, setForm] = useBorrador('agro-venta-form', { contrato_id: '', precio_usd_tn: '', cotizacion_usd: '', campana_id: campanaActiva?.id || '', cultivo: '', fecha: hoyLocal(), tn: '', precio_tn: '', comprador: '', observaciones: '', esVentaInternaFeedlot: false, stock_insumo_id: '', esVentaEnNegro: false, total_negro: '' })
  const [guardando, setGuardando] = useState(false)
  const [editando, setEditando] = useBorrador('agro-venta-editando', null)

  const totalVendido = ventas.reduce((s, v) => s + (v.kg || 0), 0)
  const totalIngresos = ventas.reduce((s, v) => s + (v.total || 0), 0)

  // ── Contratos a futuro ──────────────────────────────────────────────────
  // Venta de grano que todavía no se entregó (ej. trigo vendido antes de la
  // cosecha) a precio fijo en USD/tn. Cada entrega se carga como una venta
  // normal "contra" el contrato: ahí se pone el dólar del día y el precio en
  // pesos sale solo. Lo pendiente de entregar queda "comprometido" y se
  // descuenta del disponible para vender.
  const [contratos, setContratos] = useState([])
  // Camiones y ubicaciones: para que "En bolsa"/"Entregado" descuenten lo que
  // ya salió de cada bolsa (ventas, traspasos al feedlot, ajustes de saldo).
  const [camionesGr, setCamionesGr] = useState([])
  const [ubicGrTipos, setUbicGrTipos] = useState({})
  useEffect(() => {
    (async () => {
      const [{ data: cg }, { data: ug }] = await Promise.all([
        supabase.from('camiones_granos').select('cultivo, kg_neto, destino_tipo, ubicacion_origen_id, ubicacion_destino_id'),
        supabase.from('ubicaciones_grano').select('id, tipo'),
      ])
      setCamionesGr(cg || [])
      const m = {}
      ;(ug || []).forEach(u => { m[u.id] = u.tipo })
      setUbicGrTipos(m)
    })()
  }, [ventas, cosechas])
  const [showFormContrato, setShowFormContrato] = useState(false)
  const [editandoContrato, setEditandoContrato] = useState(null)
  const CONTRATO_INIT = { fecha: hoyLocal(), campana_id: campanaActiva?.id || '', cultivo: '', comprador: '', numero_contrato: '', toneladas: '', precio_usd_tn: '', entrega_desde: '', entrega_hasta: '', lugar_entrega: '', observaciones: '' }
  const [formContrato, setFormContrato] = useState(CONTRATO_INIT)
  const [verContratosCerrados, setVerContratosCerrados] = useState(false)
  // Compras a cuenta de un contrato (canje) y las pendientes que se pueden
  // vincular (se pagan con la entrega del grano, en USD + interés).
  const [comprasCanje, setComprasCanje] = useState([])
  const [vinculando, setVinculando] = useState(null) // id del contrato
  async function cargarContratos() {
    const [{ data }, { data: cc }] = await Promise.all([
      supabase.from('contratos_granos').select('*, campanas(nombre)').order('entrega_desde', { ascending: true, nullsFirst: false }).order('id'),
      supabase.from('compras_insumos').select('id, fecha, insumo_nombre, cantidad, unidad, total, precio_unitario, precio_unitario_usd, cotizacion_dolar, proveedor, estado_pago, contrato_id, canje_usd, iva_pct, insumo_id, insumo_tipo, retirado').or('contrato_id.not.is.null,estado_pago.eq.pendiente').order('fecha'),
    ])
    setContratos(data || []); setComprasCanje(cc || [])
  }
  // USD de una compra a cuenta (capital) y su interés hasta una fecha
  // En USD CON IVA: el canje cancela la factura completa del acopio
  const usdCompra = c => parseFloat(c.canje_usd) || (parseFloat(c.precio_unitario_usd) ? parseFloat(c.precio_unitario_usd) * (parseFloat(c.cantidad) || 0) * (1 + (parseFloat(c.iva_pct) || 0) / 100) : (parseFloat(c.total) || 0) / (parseFloat(c.cotizacion_dolar) || cotizacionDolar || 1))
  const tasaAnual = ct => (parseFloat(ct?.canje_tasa_pct) || 0) * (ct?.canje_tasa_periodo === 'mensual' ? 12 : 1)
  const diasEntre = (a, b) => Math.max(0, Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000))
  const interesUsd = (c, ct, hasta) => usdCompra(c) * tasaAnual(ct) / 100 * diasEntre(c.fecha || hasta, hasta) / 365
  const canjeDeContrato = (ct, hasta) => {
    const pend = comprasCanje.filter(c => c.contrato_id === ct.id && c.estado_pago === 'pendiente')
    const capital = pend.reduce((t, c) => t + usdCompra(c), 0)
    const interes = pend.reduce((t, c) => t + interesUsd(c, ct, hasta), 0)
    return { pend, capital, interes, total: capital + interes, tn: ct.precio_usd_tn ? (capital + interes) / ct.precio_usd_tn : 0 }
  }
  async function vincularCompra(c, ct) {
    const usd = usdCompra(c)
    if (!(usd > 0) && !confirm(`${(c.insumo_nombre || 'Esta compra').trim()} todavía no tiene precio. Queda vinculada al contrato sin descontar trigo; cuando llegue la factura, tocá "cargar precio" al lado de la compra en el contrato.\n\n¿Vincular igual?`)) return
    const { error } = await supabase.from('compras_insumos').update({ contrato_id: ct.id, canje_usd: usd > 0 ? Math.round(usd * 100) / 100 : null }).eq('id', c.id)
    if (error) { alert('No se pudo vincular: ' + error.message); return }
    cargarContratos()
  }
  // Precio de una compra a cuenta que se vinculó antes de tener la factura:
  // en USD sin IVA por unidad; el precio en pesos sale con el dólar de hoy.
  async function cargarPrecioCanje(c) {
    const resp = prompt(`Precio de ${(c.insumo_nombre || '').trim()} en USD SIN IVA, por ${c.unidad || 'unidad'}\n(${c.cantidad} ${c.unidad || ''} · IVA ${c.iva_pct || 0}%):`, '')
    if (resp === null) return
    const pu = parseFloat(resp.replace(',', '.'))
    if (!(pu > 0)) { alert('Poné un precio mayor a 0.'); return }
    const cant = parseFloat(c.cantidad) || 0, iva = parseFloat(c.iva_pct) || 0, cot = parseFloat(cotizacionDolar) || 0
    const usdTotal = Math.round(pu * cant * (1 + iva / 100) * 100) / 100
    const datos = { precio_unitario_usd: pu, canje_usd: usdTotal }
    if (cot) {
      const puArs = Math.round(pu * cot * 100) / 100, neto = Math.round(puArs * cant * 100) / 100, total = Math.round(neto * (1 + iva / 100) * 100) / 100
      Object.assign(datos, { cotizacion_dolar: cot, precio_unitario: puArs, neto, total, iva_monto: Math.round((total - neto) * 100) / 100 })
    }
    if (!confirm(`${cant} ${c.unidad || ''} × USD ${pu} + IVA ${iva}% = USD ${usdTotal.toLocaleString('es-AR')}${cot ? ` ($${Math.round(datos.total).toLocaleString('es-AR')} al dólar ${cot})` : ''}.\n\n¿Es correcto?`)) return
    const { error } = await supabase.from('compras_insumos').update(datos).eq('id', c.id)
    if (error) { alert('No se pudo guardar el precio: ' + error.message); return }
    // El mismo precio va al stock (promedio ponderado con lo que ya había): de
    // ahí toman el costo las órdenes de trabajo.
    if (c.insumo_id && c.insumo_tipo === 'agro') {
      const { data: item } = await supabase.from('stock_agro').select('cantidad, precio_referencia, precio_referencia_usd').eq('id', c.insumo_id).maybeSingle()
      if (item) {
        const hay = Math.max(0, parseFloat(item.cantidad) || 0), deEsta = c.retirado === false ? 0 : Math.min(cant, hay), antes = hay - deEsta
        const prom = (viejo, nuevo) => { const v = parseFloat(viejo) || 0; return v && hay > 0 ? (antes * v + deEsta * nuevo) / hay : nuevo }
        const upd = { precio_referencia_usd: Math.round(prom(item.precio_referencia_usd, pu) * 10000) / 10000, actualizado_en: new Date().toISOString() }
        if (cot) { upd.precio_referencia = Math.round(prom(item.precio_referencia, datos.precio_unitario) * 100) / 100; upd.precio_ultima_compra = datos.precio_unitario }
        const { error: errSt } = await supabase.from('stock_agro').update(upd).eq('id', c.insumo_id)
        if (errSt) alert('El precio de la compra se guardó, pero no se pudo actualizar el stock: ' + errSt.message)
      }
    }
    cargarContratos()
  }
  async function desvincularCompra(c) {
    await supabase.from('compras_insumos').update({ contrato_id: null, canje_usd: null }).eq('id', c.id)
    cargarContratos()
  }
  useEffect(() => { cargarContratos() }, [ventas.length])
  const tnEntregadas = c => ventas.filter(v => v.contrato_id === c.id).reduce((s, v) => s + (parseFloat(v.kg) || 0), 0) / 1000
  const tnPendientes = c => c.estado === 'abierto' ? Math.max(0, (parseFloat(c.toneladas) || 0) - tnEntregadas(c)) : 0
  async function guardarContrato() {
    const f = formContrato
    if (!f.cultivo || !(parseFloat(f.toneladas) > 0) || !(parseFloat(f.precio_usd_tn) > 0)) { alert('Completá cultivo, toneladas y precio en USD/tn'); return }
    const datos = {
      fecha: f.fecha || hoyLocal(), campana_id: parseInt(f.campana_id) || null, cultivo: f.cultivo, comprador: f.comprador || null,
      numero_contrato: f.numero_contrato || null, toneladas: parseFloat(f.toneladas), precio_usd_tn: parseFloat(f.precio_usd_tn),
      entrega_desde: f.entrega_desde || null, entrega_hasta: f.entrega_hasta || null, lugar_entrega: f.lugar_entrega || null, observaciones: f.observaciones || null,
    }
    const { error } = editandoContrato
      ? await supabase.from('contratos_granos').update(datos).eq('id', editandoContrato)
      : await supabase.from('contratos_granos').insert({ ...datos, registrado_por: usuario?.id || null })
    if (error) { alert('No se pudo guardar el contrato: ' + error.message); return }
    setShowFormContrato(false); setEditandoContrato(null); setFormContrato(CONTRATO_INIT)
    await cargarContratos()
  }

  async function guardar() {
    if (!form.cultivo || !form.tn) { alert('Completá cultivo y toneladas'); return }
    if (form.contrato_id && !(parseFloat(form.cotizacion_usd) > 0)) { alert('Esta entrega es de un contrato en dólares: cargá el dólar del día'); return }
    const camposContrato = form.contrato_id
      ? { contrato_id: parseInt(form.contrato_id), precio_usd_tn: parseFloat(form.precio_usd_tn) || null, cotizacion_usd: parseFloat(form.cotizacion_usd) || null }
      : { contrato_id: null, precio_usd_tn: null, cotizacion_usd: parseFloat(form.cotizacion_usd) || cotizacionDolar || null }
    if (form.esVentaInternaFeedlot && !form.stock_insumo_id) { alert('Elegí a qué insumo del stock de Alimentación va este grano (ej. Maíz grano seco)'); return }
    setGuardando(true)
    // La venta de granos no se ata a un campo/lote puntual — cuando se manda
    // al acopio, se suele mezclar soja/maíz de varios campos y se vende todo
    // junto. El precio de venta se usa como promedio general del cultivo
    // (ver precioReferencia), no por campo específico.
    const kg = parseFloat(form.tn) * 1000
    const precioTn = parseFloat(form.precio_tn) || 0
    const total = precioTn ? Math.round(kg * precioTn / 1000) : null
    if (form.esVentaInternaFeedlot) {
      // Venta interna a Feedlot: se sabe el monto al toque, no hace falta
      // esperar contrato — queda confirmada de una.
      // Va como monto_negro/Caja 2, no facturado — no hay ninguna factura de
      // por medio (es la misma empresa), así que no corresponde marcarlo
      // como "Caja 1" (que implica algo facturado/oficial).
      const data = {
        campana_id: parseInt(form.campana_id) || null, cultivo: form.cultivo, fecha: form.fecha, kg,
        precio_tn: precioTn || null, total, monto_facturado: 0, monto_negro: total,
        cantidad_rollos: form.cantidadRollosTransferidos ? parseFloat(form.cantidadRollosTransferidos) : null,
        comprador: 'Ramonda Hnos SA', numero_contrato: null, observaciones: `Traspaso interno Agricultura → Feedlot${form.observaciones ? ' — ' + form.observaciones : ''}`,
        estado: 'confirmado', cotizacion_usd: parseFloat(form.cotizacion_usd) || cotizacionDolar || null,
      }
      const { data: vg, error: errVg } = await supabase.from('ventas_granos').insert(data).select().single()
      if (errVg) { alert('Error al guardar la venta: ' + errVg.message); setGuardando(false); return }
      // No se mueve ninguna caja — es la misma empresa. Del lado de
      // Alimentación, se refleja como una compra de insumo ya "pagada"
      // (sin caja tampoco), y el grano se suma directo a su stock para
      // poder usarlo en las dietas.
      const stockItem = stockInsumosAlim.find(s => s.id === parseInt(form.stock_insumo_id))
      const { error: errCompra } = await supabase.from('compras_insumos').insert({
        insumo_id: parseInt(form.stock_insumo_id), insumo_tipo: 'alimentacion',
        insumo_nombre: stockItem?.insumo || form.cultivo, unidad: 'kg',
        cantidad: kg, precio_unitario: precioTn ? Math.round(precioTn / 1000 * 100) / 100 : null, total,
        proveedor: 'Ramonda Hnos SA', fecha: form.fecha, es_paralelo: true,
        estado_pago: 'pagado', retirado: true, registrado_por: usuario?.id,
        observaciones: `Traspaso interno Agricultura → Feedlot — venta de granos #${vg?.id}`,
      })
      if (errCompra) {
        alert('La venta se guardó, pero no se pudo reflejar en Alimentación: ' + errCompra.message)
      } else {
        const { error: errRpc } = await supabase.rpc('incrementar_stock_insumo', { p_id: parseInt(form.stock_insumo_id), p_delta: kg })
        if (errRpc) alert('La venta y la compra se guardaron, pero no se pudo sumar al stock de Alimentación: ' + errRpc.message)
        // Precio de referencia del alimento (el que usa el costo de las
        // dietas): promedio ponderado entre lo que había en stock y lo que
        // entra. Antes no se tocaba y un insumo nuevo (ej. silo de alfalfa)
        // quedaba sin precio.
        const precioKg = precioTn ? precioTn / 1000 : null
        if (!errRpc && precioKg) {
          const antesKg = Math.max(0, parseFloat(stockItem?.cantidad_kg) || 0)
          const antesPr = parseFloat(stockItem?.precio_referencia) || 0
          const nuevoPr = antesKg > 0 && antesPr > 0 ? (antesKg * antesPr + kg * precioKg) / (antesKg + kg) : precioKg
          await supabase.from('stock_insumos').update({ precio_referencia: Math.round(nuevoPr * 100) / 100, precio_referencia_actualizado_en: new Date().toISOString() }).eq('id', parseInt(form.stock_insumo_id))
        }
      }
    } else if (form.esVentaEnNegro) {
      // Venta en negro: no hay contrato ni factura de por medio, así que no
      // hace falta esperar nada — se carga y se cobra en el momento, directo
      // a Caja 2.
      const totalNegro = parseFloat(form.total_negro) || total
      if (!totalNegro) { alert('Ingresá el total cobrado'); setGuardando(false); return }
      const { error: errVg } = await supabase.from('ventas_granos').insert({
        campana_id: parseInt(form.campana_id) || null, cultivo: form.cultivo, fecha: form.fecha, kg,
        precio_tn: precioTn || null, total: totalNegro, monto_facturado: 0, monto_negro: totalNegro,
        comprador: form.comprador || null, numero_contrato: null, observaciones: form.observaciones || null,
        estado: 'confirmado', cotizacion_usd: parseFloat(form.cotizacion_usd) || cotizacionDolar || null,
      })
      if (errVg) { alert('Error al guardar la venta: ' + errVg.message); setGuardando(false); return }
      const desc = `Venta ${form.cultivo} (en negro) — ${form.comprador || 'sin comprador'} · ${(kg / 1000).toLocaleString('es-AR')} tn`
      const { error: eCaja } = await supabase.from('caja_paralela').insert({ fecha: form.fecha, tipo: 'ingreso', descripcion: desc, monto: totalNegro })
      if (eCaja) alert('La venta se guardó, pero no se pudo cargar en Caja 2: ' + eCaja.message)
    } else if (editando) {
      // Editar una venta ya confirmada — antes esto NO actualizaba el total,
      // aunque se cambiara el kg o el precio (quedaba "congelado" con el
      // valor viejo, dando la sensación de que la edición no hacía nada).
      // Ahora si hay precio pactado, el total se recalcula con los datos
      // nuevos — si se cargó una liquidación real distinta (con "Agregar
      // otra liquidación"), esa sigue siendo la fuente de verdad aparte.
      const upd = {
        campana_id: parseInt(form.campana_id) || null, cultivo: form.cultivo, fecha: form.fecha, kg,
        precio_tn: precioTn || null, comprador: form.comprador || null, observaciones: form.observaciones || null,
        ...camposContrato,
      }
      if (precioTn) { upd.total = total; upd.monto_facturado = total }
      const { error } = await supabase.from('ventas_granos').update(upd).eq('id', editando)
      if (error) { alert('Error al guardar: ' + error.message); setGuardando(false); return }
    } else {
      // Venta recién pactada — se calza el precio hoy, pero el contrato y el
      // monto final a cobrar suelen tardar unos días. Queda "pactada", sin
      // monto ni movimiento de caja todavía — eso se completa después con
      // "Completar con contrato".
      const { error } = await supabase.from('ventas_granos').insert({
        campana_id: parseInt(form.campana_id) || null, cultivo: form.cultivo, fecha: form.fecha, kg,
        precio_tn: precioTn || null, total, comprador: form.comprador || null, observaciones: form.observaciones || null,
        estado: 'pactada', ...camposContrato,
      })
      if (error) { alert('Error al guardar la venta: ' + error.message); setGuardando(false); return }
    }
    // Si con esta entrega se completó el contrato, queda cumplido solo.
    if (form.contrato_id) {
      const c = contratos.find(x => String(x.id) === String(form.contrato_id))
      const { data: entregas } = await supabase.from('ventas_granos').select('kg').eq('contrato_id', parseInt(form.contrato_id))
      const tn = (entregas || []).reduce((s, v) => s + (parseFloat(v.kg) || 0), 0) / 1000
      if (c && c.estado === 'abierto' && tn >= (parseFloat(c.toneladas) || 0) * 0.995) await supabase.from('contratos_granos').update({ estado: 'cumplido' }).eq('id', c.id)
    }
    await cargar()
    setShowForm(false)
    setEditando(null)
    setForm({ contrato_id: '', precio_usd_tn: '', cotizacion_usd: '', campana_id: campanaActiva?.id || '', cultivo: '', fecha: hoyLocal(), tn: '', precio_tn: '', comprador: '', observaciones: '', esVentaInternaFeedlot: false, stock_insumo_id: '', esVentaEnNegro: false, total_negro: '' })
    setGuardando(false)
  }

  // Paso 2: cuando llega el contrato, se completa el monto final a cobrar y
  // el N° de contrato — recién ahí se registra el ingreso real en caja.
  const [completandoId, setCompletandoId] = useState(null)
  const [formCompletar, setFormCompletar] = useState({ total_facturado: '', neto: '', numero_contrato: '' })

  async function guardarCompletar(venta) {
    const montoLiquidacion = parseFloat(formCompletar.total_facturado)
    if (!montoLiquidacion) { alert('Ingresá el monto de esta liquidación'); return }
    setGuardando(true)
    // Si la venta ya estaba confirmada (viene de una liquidación anterior),
    // esto es una liquidación MÁS que se suma — no reemplaza lo que ya
    // había. El total se acumula, y el N° de contrato se va agregando a la
    // lista (separado por coma), para que quede el rastro de cada una.
    const esLiquidacionAdicional = venta.estado === 'confirmado'
    const totalFinal = esLiquidacionAdicional ? (venta.total || 0) + montoLiquidacion : montoLiquidacion
    const contratoFinal = esLiquidacionAdicional
      ? [venta.numero_contrato, formCompletar.numero_contrato].filter(Boolean).join(' + ')
      : (formCompletar.numero_contrato || null)
    // Neto sin IVA de la liquidación (subtotal): es el ingreso real para la
    // rentabilidad; el total cobrado trae IVA y retenciones.
    const netoLiq = parseFloat(formCompletar.neto) || null
    const netoFinal = netoLiq != null ? (esLiquidacionAdicional ? (parseFloat(venta.neto) || 0) + netoLiq : netoLiq) : (esLiquidacionAdicional ? venta.neto : null)
    const { error } = await supabase.from('ventas_granos').update({
      total: totalFinal, monto_facturado: totalFinal, monto_negro: 0,
      numero_contrato: contratoFinal, estado: 'confirmado', neto: netoFinal,
    }).eq('id', venta.id)
    if (error) { alert('Error al completar la venta: ' + error.message); setGuardando(false); return }
    // El cobro ya no se registra acá de una sola vez — queda "confirmado,
    // pendiente de cobro" y se cobra (total o en partes) desde el botón
    // "💰 Registrar cobro", igual que el resto de los módulos.
    await cargar()
    setCompletandoId(null)
    setFormCompletar({ total_facturado: '', neto: '', numero_contrato: '' })
    setGuardando(false)
  }

  // Cobro de una venta de granos ya confirmada — puede ser total o en
  // partes, igual que un pago en cualquier otro módulo. Cada forma de pago
  // genera su propio movimiento de caja (Caja 1 o Caja 2 según corresponda).
  const [cobrandoId, setCobrandoId] = useState(null)
  const [formCobro, setFormCobro] = useState({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_AGRO }] })
  const [deudasContacto, setDeudasContacto] = useState([])

  // Trae lo que le debemos a un contacto puntual (compras sin pagar, gastos,
  // órdenes de trabajo, fletes), para poder elegirlo directo al armar un
  // canje — así el canje queda calzado con la deuda real, no solo un texto
  // suelto describiéndola.
  async function cargarDeudasContacto(nombre) {
    if (!nombre) { setDeudasContacto([]); return }
    const [{ data: ci }, { data: gg }, { data: ot }, { data: fl }] = await Promise.all([
      supabase.from('compras_insumos').select('id, insumo_nombre, total, cantidad, unidad').eq('proveedor', nombre).eq('estado_pago', 'pendiente'),
      supabase.from('gastos_generales').select('id, descripcion, categoria, monto').eq('proveedor', nombre).eq('estado_pago', 'pendiente'),
      supabase.from('ordenes_trabajo').select('id, tipo, descripcion, costo_total').eq('proveedor', nombre).eq('estado_pago', 'pendiente'),
      supabase.from('fletes').select('id, monto').eq('transportista', nombre).eq('estado_pago', 'pendiente'),
    ])
    const deudas = [
      ...(ci || []).filter(c => c.total > 0).map(c => ({ id: `ci-${c.id}`, label: `${c.insumo_nombre || 'Insumo'} · ${c.cantidad || ''}${c.unidad ? ' ' + c.unidad : ''}`, monto: c.total })),
      ...(gg || []).filter(g => g.monto > 0).map(g => ({ id: `gg-${g.id}`, label: g.descripcion || g.categoria || 'Gasto', monto: g.monto })),
      ...(ot || []).filter(o => o.costo_total > 0).map(o => ({ id: `ot-${o.id}`, label: `${o.tipo || 'Orden'}${o.descripcion ? ' · ' + o.descripcion : ''}`, monto: o.costo_total })),
      ...(fl || []).filter(f => f.monto > 0).map(f => ({ id: `fl-${f.id}`, label: 'Flete', monto: f.monto })),
    ]
    setDeudasContacto(deudas)
  }

  async function guardarCobro(venta) {
    const sinFecha = formCobro.pagos.find(p => ['cheque', 'e-cheq'].includes(p.tipo) && (parseFloat(p.monto) || 0) > 0 && !p.cheque_recibido?.fecha_cobro)
    if (sinFecha) { alert('Poné la fecha de cobro del cheque'); return }
    setGuardando(true)
    const pagosDetalle = [...(venta.pagos_detalle || [])]
    for (const pago of formCobro.pagos) {
      const monto = parseFloat(pago.monto) || 0
      if (!monto) continue
      if (pago.tipo === 'canje') {
        pagosDetalle.push({ ...pago, monto })
        // Si el canje se vinculó a una o varias deudas puntuales (ej. varias
        // compras de insumos pendientes), cada una se marca como pagada con
        // canje del otro lado, POR SU PROPIO MONTO — así queda calzado de
        // verdad, no solo descripto en un texto.
        const idsDeuda = pago.canje_deuda_ids || (pago.canje_deuda_id ? [pago.canje_deuda_id] : [])
        for (const deudaIdStr of idsDeuda) {
          const [tabla, idStr] = deudaIdStr.split('-')
          const id = parseInt(idStr)
          const deudaOriginal = deudasContacto.find(d => String(d.id) === deudaIdStr)
          const montoEstaDeuda = deudaOriginal?.monto ?? monto
          const nuevoPago = { tipo: 'canje', monto: montoEstaDeuda, canje_detalle: `Compensado con venta ${venta.cultivo} — ${venta.comprador || ''}` }
          if (tabla === 'ci') {
            const { data } = await supabase.from('compras_insumos').select('pagos_detalle').eq('id', id).single()
            await supabase.from('compras_insumos').update({ estado_pago: 'pagado', pagos_detalle: [...(data?.pagos_detalle || []), nuevoPago] }).eq('id', id)
          } else if (tabla === 'gg') {
            const { data } = await supabase.from('gastos_generales').select('pagos_detalle').eq('id', id).single()
            await supabase.from('gastos_generales').update({ estado_pago: 'pagado', pagos_detalle: [...(data?.pagos_detalle || []), nuevoPago] }).eq('id', id)
          } else if (tabla === 'ot') {
            const { data } = await supabase.from('ordenes_trabajo').select('pagos_detalle').eq('id', id).single()
            await supabase.from('ordenes_trabajo').update({ estado_pago: 'pagado', pagos_detalle: [...(data?.pagos_detalle || []), nuevoPago] }).eq('id', id)
          } else if (tabla === 'fl') {
            await supabase.from('fletes').update({ estado_pago: 'pagado' }).eq('id', id)
          }
        }
        // Canje del contrato: lo que el canje cubre por encima de las compras
        // (en pesos al dólar de su fecha) es interés + diferencia de cambio.
        // Queda como gasto financiero de Agricultura, pagado con el mismo canje.
        if (pago.canje_contrato) {
          const cc = pago.canje_contrato
          const dif = Math.round(monto - (cc.pesos_deudas || 0))
          if (dif) {
            const { error: eG } = await supabase.from('gastos_generales').insert({
              fecha: formCobro.fecha, actividad: 'Agricultura', categoria: 'Intereses y diferencia de cambio',
              descripcion: `Canje contrato ${venta.cultivo} ${venta.comprador || ''}: interés USD ${cc.interes_usd} + diferencia de cambio`,
              monto: dif, proveedor: venta.comprador || null, campana_id: venta.campana_id || null,
              estado_pago: 'pagado', forma_pago: 'canje', cotizacion_usd: cc.dolar || null,
              pagos_detalle: [{ tipo: 'canje', monto: dif, canje_detalle: `Incluido en el canje de la venta ${venta.cultivo}` }],
            })
            if (eG) alert('El canje se registró, pero no se pudo cargar el interés como gasto: ' + eG.message)
          }
          await supabase.from('compras_insumos').update({ contrato_id: cc.contrato_id }).in('id', (pago.canje_deuda_ids || []).map(x => parseInt(x.split('-')[1])))
        }
        continue
      }
      const desc = `Cobro venta ${venta.cultivo} — ${venta.comprador || 'sin comprador'} · ${(venta.kg / 1000).toLocaleString('es-AR')} tn`
      const esChequeRecibido = ['cheque', 'e-cheq'].includes(pago.tipo)
      let cajaOfId = null, cajaParId = null
      if (pago.es_paralelo) {
        const { data: cp, error } = await supabase.from('caja_paralela').insert({ fecha: formCobro.fecha, tipo: 'ingreso', descripcion: desc, monto }).select().single()
        if (error) { alert('Error al registrar el cobro en Caja 2: ' + error.message); setGuardando(false); return }
        cajaParId = cp?.id || null
      } else {
        const { data: co, error } = await supabase.from('caja_oficial').insert({ fecha: formCobro.fecha, tipo: 'ingreso', categoria: 'Venta cereales', descripcion: desc, monto, forma_pago: esChequeRecibido ? pago.tipo : (pago.subtipo_cheque || pago.tipo) }).select().single()
        if (error) { alert('Error al registrar el cobro: ' + error.message); setGuardando(false); return }
        cajaOfId = co?.id || null
      }
      // Cheque recibido: entra a la CARTERA (antes el cobro de granos con
      // cheque cargaba la plata en caja pero el cheque no quedaba registrado).
      // Librador = quién lo firmó; recibido de = quién nos lo dio.
      if (esChequeRecibido) {
        const cr = pago.cheque_recibido || {}
        const fv = new Date(cr.fecha_cobro + 'T12:00:00'); fv.setDate(fv.getDate() + 30)
        const { error: eCh } = await supabase.from('cheques').insert({
          tipo: 'recibido', numero: cr.numero || null, banco: cr.banco || null, monto,
          fecha_emision: formCobro.fecha, fecha_cobro: cr.fecha_cobro,
          fecha_vencimiento: `${fv.getFullYear()}-${String(fv.getMonth() + 1).padStart(2, '0')}-${String(fv.getDate()).padStart(2, '0')}`,
          librador: (cr.librador || '').trim() || venta.comprador || null,
          recibido_de: (cr.recibido_de || '').trim() || venta.comprador || null,
          estado: 'en_cartera', es_paralelo: !!pago.es_paralelo, es_electronico: pago.tipo === 'e-cheq',
          caja_oficial_id: cajaOfId, caja_paralela_id: cajaParId,
        })
        if (eCh) alert(`El cobro se registró en caja, pero el cheque N° ${cr.numero || '(sin número)'} no se pudo guardar en la cartera: ${eCh.message}. Cargalo a mano en Comercial.`)
      }
      pagosDetalle.push({ ...pago, monto, fecha: pago.fecha || formCobro.fecha })
    }
    const { error } = await supabase.from('ventas_granos').update({ pagos_detalle: pagosDetalle }).eq('id', venta.id)
    if (error) { alert('El cobro se registró en caja, pero no se pudo guardar el detalle: ' + error.message); setGuardando(false); return }
    await cargar()
    setCobrandoId(null)
    setFormCobro({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_AGRO }] })
    setGuardando(false)
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>{soloAlfalfa ? 'Traspaso de rollo al Feedlot' : 'Ventas de granos'}</div>
          <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>
            {!soloAlfalfa && <>Total vendido: <strong>{(totalVendido / 1000).toLocaleString('es-AR')} tn</strong></>}
            {totalIngresos > 0 && <> {!soloAlfalfa && '· '}Ingresos: <strong style={{ color: S.green }}>${totalIngresos.toLocaleString('es-AR')}</strong></>}
          </div>
        </div>
        <button onClick={() => {
          if (!showForm && soloAlfalfa) setForm({ ...form, esVentaInternaFeedlot: true })
          setShowForm(!showForm); setEditando(null)
        }}
          style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
          {soloAlfalfa ? '+ Registrar traspaso de rollo' : '+ Registrar venta'}
        </button>
      </div>

      {/* ── Contratos a futuro ── */}
      {!soloAlfalfa && (() => {
        const abiertos = contratos.filter(c => c.estado === 'abierto')
        const cerrados = contratos.filter(c => c.estado !== 'abierto')
        const lista = verContratosCerrados ? contratos : abiertos
        const fmtF = f => f ? new Date(f + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'
        const inp2 = { ...inputStyle }
        return (
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1rem', marginBottom: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: (lista.length || showFormContrato) ? 10 : 0 }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>📑 Contratos a futuro</div>
                <div style={{ fontSize: 12, color: S.muted }}>Grano vendido a precio fijo en USD/tn que se entrega más adelante. Cada entrega se carga como una venta, eligiendo el contrato.</div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {cerrados.length > 0 && <button onClick={() => setVerContratosCerrados(!verContratosCerrados)} style={{ padding: '6px 12px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>{verContratosCerrados ? 'Ocultar cumplidos' : `Ver cumplidos (${cerrados.length})`}</button>}
                <button onClick={() => { setShowFormContrato(!showFormContrato); setEditandoContrato(null); setFormContrato(CONTRATO_INIT) }} style={{ padding: '6px 12px', fontSize: 12, fontWeight: 600, background: S.accent, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>+ Nuevo contrato</button>
              </div>
            </div>
            {showFormContrato && (
              <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '12px', marginBottom: 10 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                  <div><Label>Cultivo *</Label><select value={formContrato.cultivo} onChange={e => setFormContrato({ ...formContrato, cultivo: e.target.value })} style={inp2}><option value="">— Seleccioná —</option>{CULTIVOS.map(c => <option key={c}>{c}</option>)}</select></div>
                  <div><Label>Campaña</Label><select value={formContrato.campana_id} onChange={e => setFormContrato({ ...formContrato, campana_id: e.target.value })} style={inp2}><option value="">—</option>{campanas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>
                  <div><Label>Comprador / Acopio</Label>
                    <SelectBuscable value={formContrato.comprador} onChange={e => setFormContrato({ ...formContrato, comprador: e.target.value })} style={inp2}>
                      <option value="">— Seleccioná —</option>
                      {contactos.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
                    </SelectBuscable>
                  </div>
                  <div><Label>Fecha del contrato</Label><input type="date" value={formContrato.fecha} onChange={e => setFormContrato({ ...formContrato, fecha: e.target.value })} style={inp2} /></div>
                  <div><Label>Toneladas *</Label><input type="number" step="0.01" value={formContrato.toneladas} onChange={e => setFormContrato({ ...formContrato, toneladas: e.target.value })} style={inp2} /></div>
                  <div><Label>Precio USD/tn *</Label><input type="number" step="0.01" value={formContrato.precio_usd_tn} onChange={e => setFormContrato({ ...formContrato, precio_usd_tn: e.target.value })} style={inp2} /></div>
                  <div><Label>Entrega desde</Label><input type="date" value={formContrato.entrega_desde} onChange={e => setFormContrato({ ...formContrato, entrega_desde: e.target.value })} style={inp2} /></div>
                  <div><Label>Entrega hasta</Label><input type="date" value={formContrato.entrega_hasta} onChange={e => setFormContrato({ ...formContrato, entrega_hasta: e.target.value })} style={inp2} /></div>
                  <div><Label>N° de contrato</Label><input type="text" value={formContrato.numero_contrato} onChange={e => setFormContrato({ ...formContrato, numero_contrato: e.target.value })} style={inp2} /></div>
                  <div><Label>Lugar de entrega</Label><input type="text" value={formContrato.lugar_entrega} onChange={e => setFormContrato({ ...formContrato, lugar_entrega: e.target.value })} placeholder="ej. Planta Arroyito" style={inp2} /></div>
                  <div style={{ gridColumn: '1/-1' }}><Label>Observaciones</Label><input type="text" value={formContrato.observaciones} onChange={e => setFormContrato({ ...formContrato, observaciones: e.target.value })} style={inp2} /></div>
                </div>
                {formContrato.toneladas && formContrato.precio_usd_tn && (
                  <div style={{ marginTop: 8, fontSize: 13, color: S.accent }}>Total del contrato: <strong>USD {(parseFloat(formContrato.toneladas) * parseFloat(formContrato.precio_usd_tn)).toLocaleString('es-AR', { maximumFractionDigits: 0 })}</strong></div>
                )}
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button onClick={guardarContrato} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{editandoContrato ? 'Guardar cambios' : 'Guardar contrato'}</button>
                  <button onClick={() => { setShowFormContrato(false); setEditandoContrato(null); setFormContrato(CONTRATO_INIT) }} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                </div>
              </div>
            )}
            {lista.length === 0 && !showFormContrato && <div style={{ fontSize: 12, color: S.hint, marginTop: 6 }}>No hay contratos abiertos.</div>}
            {lista.map(c => {
              const entregadas = tnEntregadas(c)
              const total = parseFloat(c.toneladas) || 0
              const avance = total ? Math.min(100, entregadas / total * 100) : 0
              const entregas = ventas.filter(v => v.contrato_id === c.id)
              const vencido = c.estado === 'abierto' && c.entrega_hasta && c.entrega_hasta < hoyLocal() && entregadas < total
              return (
                <div key={c.id} style={{ border: `1px solid ${vencido ? S.amber : S.border}`, borderRadius: 8, padding: '10px 12px', marginBottom: 8, opacity: c.estado === 'abierto' ? 1 : 0.65 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{c.cultivo} · {c.comprador || 'sin comprador'}{c.numero_contrato ? <span style={{ fontWeight: 400, color: S.muted }}> · #{c.numero_contrato}</span> : null}</div>
                      <div style={{ fontSize: 12, color: S.muted }}>
                        {total.toLocaleString('es-AR')} tn × USD {Number(c.precio_usd_tn).toLocaleString('es-AR')}/tn = <strong>USD {(total * c.precio_usd_tn).toLocaleString('es-AR', { maximumFractionDigits: 0 })}</strong>
                        {' · '}entrega {fmtF(c.entrega_desde)} → {fmtF(c.entrega_hasta)}{c.lugar_entrega ? ` · ${c.lugar_entrega}` : ''}{c.campanas?.nombre ? ` · ${c.campanas.nombre}` : ''}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: c.estado === 'cumplido' ? S.green : c.estado === 'anulado' ? S.hint : vencido ? S.amber : S.accent }}>
                        {c.estado === 'cumplido' ? '✓ Cumplido' : c.estado === 'anulado' ? 'Anulado' : vencido ? '⚠ Venció el plazo de entrega' : `Faltan ${tnPendientes(c).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn`}
                      </div>
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 4 }}>
                        <button onClick={() => { setEditandoContrato(c.id); setShowFormContrato(true); setFormContrato({ fecha: c.fecha || hoyLocal(), campana_id: c.campana_id || '', cultivo: c.cultivo || '', comprador: c.comprador || '', numero_contrato: c.numero_contrato || '', toneladas: String(c.toneladas || ''), precio_usd_tn: String(c.precio_usd_tn || ''), entrega_desde: c.entrega_desde || '', entrega_hasta: c.entrega_hasta || '', lugar_entrega: c.lugar_entrega || '', observaciones: c.observaciones || '' }) }}
                          style={{ padding: '3px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer' }}>Editar</button>
                        {c.estado === 'abierto'
                          ? <button onClick={async () => { if (!confirm(entregadas > 0 ? `¿Dar el contrato por cumplido? Se entregaron ${entregadas.toLocaleString('es-AR')} de ${total.toLocaleString('es-AR')} tn y lo que falta deja de figurar como comprometido.` : '¿Anular este contrato? No tiene entregas.')) return; await supabase.from('contratos_granos').update({ estado: entregadas > 0 ? 'cumplido' : 'anulado' }).eq('id', c.id); cargarContratos() }}
                              style={{ padding: '3px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer' }}>{entregadas > 0 ? 'Dar por cumplido' : 'Anular'}</button>
                          : <button onClick={async () => { await supabase.from('contratos_granos').update({ estado: 'abierto' }).eq('id', c.id); cargarContratos() }}
                              style={{ padding: '3px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer' }}>Reabrir</button>}
                        {entregas.length === 0 && <button onClick={async () => { if (!confirm('¿Eliminar este contrato?')) return; const { error } = await supabase.from('contratos_granos').delete().eq('id', c.id); if (error) alert(error.message); cargarContratos() }}
                          style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>}
                      </div>
                    </div>
                  </div>
                  <div style={{ height: 6, background: S.bg, borderRadius: 3, marginTop: 8, overflow: 'hidden' }}>
                    <div style={{ width: `${avance}%`, height: '100%', background: c.estado === 'cumplido' ? S.green : S.accent }} />
                  </div>
                  {(() => {
                    // ── Insumos a cuenta (canje) ──
                    const vinc = comprasCanje.filter(x => x.contrato_id === c.id)
                    const libres = comprasCanje.filter(x => !x.contrato_id && x.estado_pago === 'pendiente' && c.comprador && x.proveedor === c.comprador)
                    if (!vinc.length && !libres.length && vinculando !== c.id) return null
                    const hoyS = hoyLocal()
                    const cj = canjeDeContrato(c, hoyS)
                    const u = v => `USD ${v.toLocaleString('es-AR', { maximumFractionDigits: 0 })}`
                    return (
                      <div style={{ marginTop: 10, padding: '8px 10px', background: S.bg, borderRadius: 6 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <div style={{ fontSize: 12, fontWeight: 700 }}>🔁 Insumos a cuenta (canje)</div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 11 }}>
                            Tasa
                            <input type="number" step="0.01" defaultValue={c.canje_tasa_pct || ''} placeholder="0" onBlur={async e => { const v = parseFloat(e.target.value) || null; if (v !== (parseFloat(c.canje_tasa_pct) || null)) { await supabase.from('contratos_granos').update({ canje_tasa_pct: v }).eq('id', c.id); cargarContratos() } }}
                              style={{ width: 60, padding: '3px 6px', fontSize: 12, border: `1px solid ${S.border}`, borderRadius: 4 }} />
                            <select value={c.canje_tasa_periodo || 'anual'} onChange={async e => { await supabase.from('contratos_granos').update({ canje_tasa_periodo: e.target.value }).eq('id', c.id); cargarContratos() }}
                              style={{ padding: '3px 4px', fontSize: 11, border: `1px solid ${S.border}`, borderRadius: 4 }}>
                              <option value="anual">% anual</option><option value="mensual">% mensual</option>
                            </select>
                            {<button onClick={() => { if (vinculando !== c.id) cargarContratos(); setVinculando(vinculando === c.id ? null : c.id) }} style={{ padding: '3px 8px', fontSize: 11, background: S.surface, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>+ Vincular compras</button>}
                          </div>
                        </div>
                        {vinculando === c.id && (
                          <div style={{ marginTop: 6, padding: '6px 8px', background: S.surface, border: `1px dashed ${S.accent}`, borderRadius: 6 }}>
                            <div style={{ fontSize: 11, color: S.muted, marginBottom: 4 }}>Compras pendientes de {c.comprador} — tocá las que se pagan con este contrato:</div>
                            {libres.map(x => (
                              <div key={x.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, padding: '3px 0' }}>
                                <span>{fmtF(x.fecha)} · {x.insumo_nombre} · {x.cantidad} {x.unidad || ''}</span>
                                <span>{u(usdCompra(x))} <button onClick={() => vincularCompra(x, c)} style={{ marginLeft: 6, padding: '2px 8px', fontSize: 11, background: S.accent, border: 'none', color: '#fff', borderRadius: 4, cursor: 'pointer' }}>Vincular</button></span>
                              </div>
                            ))}
                            {!libres.length && <div style={{ fontSize: 11, color: S.hint }}>No hay compras pendientes de {c.comprador} para vincular.</div>}
                          </div>
                        )}
                        {vinc.length > 0 && (
                          <div style={{ marginTop: 6 }}>
                            {vinc.map(x => (
                              <div key={x.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, padding: '2px 0', color: x.estado_pago === 'pagado' ? S.hint : S.text }}>
                                <span>{fmtF(x.fecha)} · {x.insumo_nombre}{x.estado_pago === 'pagado' ? ' · ✓ cancelado' : ''}</span>
                                <span style={{ fontFamily: 'monospace' }}>{usdCompra(x) > 0
                                  ? <>{u(usdCompra(x))}{x.estado_pago !== 'pagado' && tasaAnual(c) ? ` + int. ${u(interesUsd(x, c, hoyS))}` : ''}</>
                                  : <button onClick={() => cargarPrecioCanje(x)} title="Todavía sin factura: no descuenta trigo hasta que tenga precio" style={{ padding: '1px 8px', fontSize: 11, background: S.amberLight || '#FFF3DC', border: `1px solid ${S.amber || '#B07000'}`, color: S.amber || '#B07000', borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit' }}>sin precio · cargar precio</button>}
                                  {x.estado_pago !== 'pagado' && <button onClick={() => desvincularCompra(x)} title="Desvincular" style={{ marginLeft: 6, padding: '0 6px', fontSize: 11, background: 'none', border: 'none', color: S.red, cursor: 'pointer' }}>✕</button>}
                                </span>
                              </div>
                            ))}
                            {cj.pend.length > 0 && (
                              <div style={{ marginTop: 6, paddingTop: 6, borderTop: `1px solid ${S.border}`, fontSize: 12 }}>
                                A cancelar hoy: <b>{u(cj.total)}</b> ({u(cj.capital)} + interés {u(cj.interes)}) = <b>{cj.tn.toLocaleString('es-AR', { maximumFractionDigits: 1 })} tn</b> de {c.cultivo.toLowerCase()} al precio del contrato
                                {' · '}quedan <b style={{ color: S.green }}>{Math.max(0, tnPendientes(c) - cj.tn).toLocaleString('es-AR', { maximumFractionDigits: 1 })} tn</b> para cobrar en plata
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )
                  })()}
                  <div style={{ fontSize: 11, color: S.muted, marginTop: 4 }}>
                    Entregado {entregadas.toLocaleString('es-AR', { maximumFractionDigits: 2 })} de {total.toLocaleString('es-AR')} tn
                    {entregas.length > 0 && ` · ${entregas.length} entrega${entregas.length !== 1 ? 's' : ''}: ` + entregas.map(v => `${fmtF(v.fecha)} ${(v.kg / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn${v.cotizacion_usd ? ` (dólar $${Number(v.cotizacion_usd).toLocaleString('es-AR')})` : ''}`).join(' · ')}
                  </div>
                </div>
              )
            })}
          </div>
        )
      })()}

      {/* Disponible para vender — conectado a Cosechas: sube cuando se
          cosecha, baja cuando se vende. Separado en lo que sigue en bolsa
          (en el campo, sin mover) y lo que ya se entregó en algún acopio.
          No aplica en modo Alfalfa — es sobre granos (maíz/soja/trigo). */}
      {!soloAlfalfa && (() => {
        const porCultivo = {}
        cosechas.forEach(c => {
          if (!porCultivo[c.cultivo]) porCultivo[c.cultivo] = { bolsa: 0, acopio: 0, cosechado: 0 }
          const kg = parseFloat(c.kg_totales) || 0
          porCultivo[c.cultivo].cosechado += kg
          if (c.destino === 'bolsa') porCultivo[c.cultivo].bolsa += kg
          else if (c.destino === 'acopio') porCultivo[c.cultivo].acopio += kg
        })
        // Lo que salió de cada bolsa/acopio en camiones (ventas, feedlot,
        // ajustes, traslados) se descuenta de donde salió — si no, "En bolsa"
        // muestra lo cosechado histórico y no lo que de verdad queda adentro.
        camionesGr.forEach(cg => {
          const d = porCultivo[cg.cultivo]
          if (!d) return
          const kg = parseFloat(cg.kg_neto) || 0
          const tOrigen = ubicGrTipos[cg.ubicacion_origen_id] || 'silobolsa'
          if (cg.destino_tipo === 'ajuste') {
            // El ajuste ya viene con signo (positivo suma, negativo resta)
            if (tOrigen === 'acopio') d.acopio += kg; else d.bolsa += kg
          } else if (cg.destino_tipo === 'traslado' && cg.ubicacion_destino_id) {
            const tDestino = ubicGrTipos[cg.ubicacion_destino_id] || 'silobolsa'
            if (tOrigen === 'acopio') d.acopio -= kg; else d.bolsa -= kg
            if (tDestino === 'acopio') d.acopio += kg; else d.bolsa += kg
          } else if (cg.ubicacion_origen_id) {
            if (tOrigen === 'acopio') d.acopio -= kg; else d.bolsa -= kg
          }
        })
        ventas.forEach(v => {
          if (!porCultivo[v.cultivo]) porCultivo[v.cultivo] = { bolsa: 0, acopio: 0, cosechado: 0 }
          if (!porCultivo[v.cultivo].vendido) porCultivo[v.cultivo].vendido = 0
          porCultivo[v.cultivo].vendido += parseFloat(v.kg) || 0
        })
        // Lo vendido a futuro y todavía no entregado está comprometido.
        contratos.forEach(c => {
          const pend = tnPendientes(c) * 1000
          if (!pend) return
          if (!porCultivo[c.cultivo]) porCultivo[c.cultivo] = { bolsa: 0, acopio: 0, cosechado: 0 }
          porCultivo[c.cultivo].comprometido = (porCultivo[c.cultivo].comprometido || 0) + pend
        })
        const cultivosConDatos = Object.keys(porCultivo).filter(c => porCultivo[c].cosechado > 0 || porCultivo[c].comprometido > 0)
        if (cultivosConDatos.length === 0) return null
        return (
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(cultivosConDatos.length, 3)}, 1fr)`, gap: 12, marginBottom: '1.5rem' }}>
            {cultivosConDatos.map(cultivo => {
              const d = porCultivo[cultivo]
              const vendido = d.vendido || 0
              // Disponible real: lo contable (cosechado − vendido) topeado por lo
              // que de verdad queda en bolsas y acopios. Si hubo mermas o ajustes
              // de saldo, manda lo físico (ej.: soja ajustada a lo que hay en la
              // bolsa). Si las bolsas no tienen los camiones cargados (histórico),
              // manda lo contable.
              const contable = Math.max(0, d.cosechado - vendido)
              const fisico = Math.max(0, (d.bolsa || 0) + (d.acopio || 0))
              const disponible = Math.min(contable, fisico)
              const comprometido = d.comprometido || 0
              const libre = disponible - comprometido
              return (
                <div key={cultivo} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1rem' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>🌾 {cultivo}</div>
                  <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase' }}>Disponible para vender</div>
                  <div style={{ fontSize: 22, fontWeight: 700, fontFamily: 'monospace', color: disponible > 0 ? S.green : S.hint, marginBottom: 8 }}>
                    {(disponible / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn
                  </div>
                  <div style={{ display: 'flex', gap: 16, fontSize: 12, color: S.muted, flexWrap: 'wrap' }}>
                    <span>📦 En bolsa: <strong style={{ color: S.text }}>{(d.bolsa / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn</strong></span>
                    <span>🚛 Entregado: <strong style={{ color: S.text }}>{(d.acopio / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn</strong></span>
                  </div>
                  {contable - fisico > 1000 && (
                    <div style={{ fontSize: 11, color: S.amber, marginTop: 6 }}>
                      Además hay {((contable - fisico) / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn apartadas para uso propio (semilla, feedlot) o mermas — ver ajustes de saldo y stock de insumos
                    </div>
                  )}
                  {comprometido > 0 && (
                    <div style={{ marginTop: 8, padding: '6px 8px', borderRadius: 6, background: libre < 0 ? S.amberLight : S.bg, fontSize: 12 }}>
                      📑 Comprometido en contratos: <strong>{(comprometido / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn</strong>
                      <div style={{ color: libre < 0 ? S.amber : S.green, fontWeight: 600 }}>
                        {libre >= 0 ? `Libre para vender: ${(libre / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn` : `Falta cosechar ${(-libre / 1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn para cumplir los contratos`}
                      </div>
                    </div>
                  )}
                  <div style={{ fontSize: 10, color: S.hint, marginTop: 6 }}>Cosechado: {(d.cosechado/1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn · Vendido: {(vendido/1000).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn</div>
                </div>
              )
            })}
          </div>
        )
      })()}


      {/* Rollos disponibles — rollos hechos (Confección de rollo en Órdenes
          de trabajo) menos los ya transferidos al Feedlot. También estima
          la productividad de alfalfa por hectárea: usa el kg/rollo promedio
          de lo que YA se pesó y transfirió, multiplicado por el total de
          rollos hechos en el año (pesados o no todavía), para no tener que
          esperar a pesar cada rollo individualmente. */}
      {/* Solo en la pestaña Alfalfa: en Agricultura → Ventas de granos se
          repetía con lo que ya muestra Alfalfa. */}
      {soloAlfalfa && (() => {
        // Forraje de alfalfa: rollos (Confección de rollo) y silo (Confección
        // de silo, con los kg de silo cargados en la orden). La productividad
        // se suma en kg de MATERIA SECA por ha, porque un kg de silo (≈35% MS)
        // no vale lo mismo que un kg de rollo (≈80% MS).
        const ordenesRollo = (ordenes || []).filter(o => o.tipo === 'Confeccion de rollo' && o.cantidad_rollos > 0)
        const ordenesSilo = (ordenes || []).filter(o => o.tipo === 'Confeccion de silo')
        if (ordenesRollo.length === 0 && ordenesSilo.length === 0) return null
        const msDe = (nombre, def) => { const it = (stockInsumosAlim || []).find(x => (x.insumo || '').toLowerCase().includes(nombre)); const v = parseFloat(it?.pct_ms); return v > 0 ? v / 100 : def }
        const msRollo = msDe('rollo', 0.85), msSilo = msDe('silo de alfalfa', 0.35)
        const porCampo = {}
        const sumar = o => {
          const campoO = campos.find(c => c.id === o.campo_id)
          const loteO = campoO?.lotes_agricolas?.find(l => l.id === o.lote_id)
          const key = o.campo_id
          if (!porCampo[key]) porCampo[key] = { nombre: campoO?.nombre || '—', ha: haTrabajables(loteO) || haTrabajables(campoO) || 0, hechos: 0, kgSilo: 0 }
          return porCampo[key]
        }
        ordenesRollo.forEach(o => { sumar(o).hechos += parseFloat(o.cantidad_rollos) || 0 })
        ordenesSilo.forEach(o => { sumar(o).kgSilo += parseFloat(o.kg_silo) || 0 })
        const transferencias = (ventas || []).filter(v => v.cantidad_rollos > 0)
        const kgTransferido = transferencias.reduce((s, v) => s + (parseFloat(v.kg) || 0), 0)
        const rollosTransferidosTotal = transferencias.reduce((s, v) => s + (parseFloat(v.cantidad_rollos) || 0), 0)
        const kgPorRollo = rollosTransferidosTotal > 0 ? kgTransferido / rollosTransferidosTotal : null
        const soloUnCampo = Object.keys(porCampo).length === 1
        const tn = kg => (kg / 1000).toLocaleString('es-AR', { maximumFractionDigits: 1 })

        return (
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>🌾 Forraje de alfalfa — rollos y silo</div>
            <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem' }}>
              {kgPorRollo
                ? `Kg/rollo promedio, según lo ya pesado y transferido: ${Math.round(kgPorRollo).toLocaleString('es-AR')} kg. `
                : ordenesRollo.length ? 'Todavía no se transfirió ningún rollo al Feedlot con su peso cargado: con la primera transferencia se calcula el kg/rollo. ' : ''}
              La productividad va en kg de materia seca por ha (rollo {Math.round(msRollo * 100)}% MS · silo {Math.round(msSilo * 100)}% MS), para poder sumar rollos y silo.
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(Object.keys(porCampo).length, 3)}, 1fr)`, gap: 12, marginBottom: '1rem' }}>
              {Object.entries(porCampo).map(([campoId, d]) => {
                const disponibles = Math.max(0, d.hechos - (soloUnCampo ? rollosTransferidosTotal : 0))
                const kgRollosEst = kgPorRollo ? kgPorRollo * d.hechos : 0
                const kgMS = kgRollosEst * msRollo + d.kgSilo * msSilo
                const faltaPesoRollos = d.hechos > 0 && !kgPorRollo
                const productividad = kgMS > 0 && d.ha > 0 ? kgMS / d.ha : null
                return (
                  <div key={campoId} style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '0.85rem' }}>
                    <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{d.nombre} · {d.ha} ha</div>
                    {d.hechos > 0 && <>
                      <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase' }}>Rollos disponibles</div>
                      <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', color: disponibles > 0 ? S.green : S.hint, marginBottom: 6 }}>{disponibles}</div>
                      <div style={{ fontSize: 11, color: S.muted }}>Hechos: {d.hechos} · Transferidos: {soloUnCampo ? rollosTransferidosTotal : '—'}</div>
                    </>}
                    {d.kgSilo > 0 && <div style={{ fontSize: 11, color: S.muted, marginTop: d.hechos > 0 ? 4 : 0 }}>Silo: <strong>{tn(d.kgSilo)} tn</strong> ({tn(d.kgSilo * msSilo)} tn MS)</div>}
                    {productividad && (
                      <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${S.border}` }}>
                        <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase' }}>Productividad estimada</div>
                        <div style={{ fontSize: 15, fontWeight: 700, fontFamily: 'monospace', color: S.accent }}>{Math.round(productividad).toLocaleString('es-AR')} kg MS/ha</div>
                        <div style={{ fontSize: 10, color: S.hint, marginTop: 2 }}>
                          {tn(kgMS)} tn MS / {d.ha} ha{kgRollosEst > 0 ? ` · rollos ≈ ${tn(kgRollosEst)} tn` : ''}{d.kgSilo > 0 ? ` · silo ${tn(d.kgSilo)} tn` : ''}
                          {faltaPesoRollos ? ' · faltan los rollos (sin peso todavía)' : ''}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <details>
              <summary style={{ cursor: 'pointer', fontSize: 12, color: S.accent, fontWeight: 600 }}>Ver historial de confecciones</summary>
              <div style={{ marginTop: 10, border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead><tr style={{ background: S.bg }}>
                    {['Fecha', 'Campo', 'Lote', 'Qué', 'Cantidad'].map(h => (
                      <th key={h} style={{ padding: '6px 10px', textAlign: 'left', fontSize: 10, color: S.muted, textTransform: 'uppercase' }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {[...ordenesRollo, ...ordenesSilo].sort((a,b) => new Date(b.fecha) - new Date(a.fecha)).map(o => {
                      const campoO = campos.find(c => c.id === o.campo_id)
                      const loteO = campoO?.lotes_agricolas?.find(l => l.id === o.lote_id)
                      const esSilo = o.tipo === 'Confeccion de silo'
                      return (
                        <tr key={o.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                          <td style={{ padding: '6px 10px', fontFamily: 'monospace' }}>{o.fecha ? new Date(o.fecha+'T12:00:00').toLocaleDateString('es-AR') : '—'}</td>
                          <td style={{ padding: '6px 10px' }}>{campoO?.nombre || '—'}</td>
                          <td style={{ padding: '6px 10px' }}>{loteO ? `Lote ${loteO.numero}` : 'Todo el campo'}</td>
                          <td style={{ padding: '6px 10px' }}>{esSilo ? 'Silo' : 'Rollos'}</td>
                          <td style={{ padding: '6px 10px', fontFamily: 'monospace', fontWeight: 600 }}>
                            {esSilo
                              ? <span onClick={async () => {
                                  const val = prompt('¿Cuántos kg de silo salieron de esta confección?', o.kg_silo || '')
                                  if (val === null) return
                                  const num = parseFloat(String(val).replace(/\./g, '').replace(',', '.'))
                                  if (!(num > 0)) { alert('Poné los kg (un número mayor a 0).'); return }
                                  const { error } = await supabase.from('ordenes_trabajo').update({ kg_silo: num }).eq('id', o.id)
                                  if (error) { alert('No se pudo guardar: ' + error.message); return }
                                  cargar()
                                }} title="Tocá para cargar o corregir los kg" style={{ cursor: 'pointer', textDecoration: 'underline dotted', color: o.kg_silo ? S.text : S.amber }}>
                                  {o.kg_silo ? `${Number(o.kg_silo).toLocaleString('es-AR')} kg` : '⚠ Cargar kg'}
                                </span>
                              : `${o.cantidad_rollos} rollos`}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        )
      })()}

      {showForm && (
        <Card titulo={editando ? 'Editar venta' : 'Nueva venta de granos'}>
          {!form.esVentaInternaFeedlot && !form.esVentaEnNegro && contratos.some(c => c.estado === 'abierto' || String(c.id) === String(form.contrato_id)) && (
            <div style={{ background: S.accentLight || '#E8EFF8', border: `1px solid ${S.accent}`, borderRadius: 8, padding: '10px 12px', marginBottom: '1rem' }}>
              <Label>¿Es una entrega de un contrato a futuro?</Label>
              <select value={form.contrato_id} onChange={e => {
                const c = contratos.find(x => String(x.id) === e.target.value)
                if (!c) { setForm({ ...form, contrato_id: '', precio_usd_tn: '', cotizacion_usd: '' }); return }
                const pend = tnPendientes(c)
                const dolar = parseFloat(form.cotizacion_usd) || 0
                setForm({ ...form, contrato_id: String(c.id), cultivo: c.cultivo, comprador: c.comprador || form.comprador, campana_id: c.campana_id || form.campana_id,
                  precio_usd_tn: String(c.precio_usd_tn), tn: form.tn || (pend ? String(Math.round(pend * 100) / 100) : ''),
                  precio_tn: dolar ? String(Math.round(c.precio_usd_tn * dolar)) : form.precio_tn })
              }} style={inputStyle}>
                <option value="">No, es una venta suelta</option>
                {contratos.filter(c => c.estado === 'abierto' || String(c.id) === String(form.contrato_id)).map(c => (
                  <option key={c.id} value={c.id}>{c.cultivo} · {c.comprador || 'sin comprador'} · USD {Number(c.precio_usd_tn).toLocaleString('es-AR')}/tn · faltan {tnPendientes(c).toLocaleString('es-AR', { maximumFractionDigits: 2 })} tn{c.numero_contrato ? ` · #${c.numero_contrato}` : ''}</option>
                ))}
              </select>
              {form.contrato_id && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr', gap: 10, marginTop: 10, alignItems: 'end' }}>
                  <div><Label>Precio USD/tn</Label><input type="number" value={form.precio_usd_tn} onChange={e => { const u = e.target.value; const d = parseFloat(form.cotizacion_usd) || 0; setForm({ ...form, precio_usd_tn: u, precio_tn: d && u ? String(Math.round(parseFloat(u) * d)) : form.precio_tn }) }} style={inputStyle} /></div>
                  <div><Label>Dólar del día $ *</Label><input type="number" value={form.cotizacion_usd} onChange={e => { const d = e.target.value; const u = parseFloat(form.precio_usd_tn) || 0; setForm({ ...form, cotizacion_usd: d, precio_tn: d && u ? String(Math.round(u * parseFloat(d))) : form.precio_tn }) }} placeholder="ej. 1350" style={{ ...inputStyle, borderColor: S.amber }} /></div>
                  <div style={{ fontSize: 12, color: S.accent }}>
                    {form.precio_usd_tn && form.cotizacion_usd ? <>Precio en pesos: <strong>${Math.round(parseFloat(form.precio_usd_tn) * parseFloat(form.cotizacion_usd)).toLocaleString('es-AR')}/tn</strong> (ya cargado abajo)</> : 'Cargá el dólar del día y el precio en pesos se calcula solo.'}
                  </div>
                </div>
              )}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <Label>Cultivo *</Label>
              <select value={form.cultivo} onChange={e => setForm({...form, cultivo: e.target.value})} style={inputStyle}>
                <option value="">— Seleccioná —</option>
                {CULTIVOS.map(c => <option key={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <Label>Campaña</Label>
              <select value={form.campana_id} onChange={e => setForm({...form, campana_id: e.target.value})} style={inputStyle}>
                <option value="">— Seleccioná —</option>
                {campanas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <div>
              <Label>Fecha</Label>
              <input type="date" value={form.fecha} onChange={e => setForm({...form, fecha: e.target.value})} style={inputStyle} />
            </div>
            <div>
              <Label>Tn vendidas *</Label>
              <input type="number" step="0.01" value={form.tn} onChange={e => setForm({...form, tn: e.target.value})} placeholder="ej. 40.5" style={inputStyle} />
            </div>
            <div>
              <Label>Precio $/tn</Label>
              <input type="number" value={form.precio_tn} onChange={e => setForm({...form, precio_tn: e.target.value})} style={inputStyle} />
            </div>
            {!form.contrato_id && (
              <CampoDolar value={form.cotizacion_usd} onChange={v => setForm({ ...form, cotizacion_usd: v })} sugerido={cotizacionDolar} style={inputStyle} />
            )}
            {form.precio_tn && form.tn && (
              <div style={{ gridColumn: '1/-1', background: S.greenLight, border: '1px solid #97C459', borderRadius: 6, padding: '10px 12px', fontSize: 13, color: S.green }}>
                Total operación: <strong>${Math.round(parseFloat(form.tn) * parseFloat(form.precio_tn)).toLocaleString('es-AR')}</strong>
                {' '}· ({parseFloat(form.tn).toLocaleString('es-AR')} tn × ${parseFloat(form.precio_tn).toLocaleString('es-AR')}/tn)
              </div>
            )}
            <div style={{ gridColumn: '1/-1' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.esVentaInternaFeedlot} onChange={e => setForm({...form, esVentaInternaFeedlot: e.target.checked, esVentaEnNegro: false, comprador: ''})} />
                <span style={{ fontSize: 13 }}>🐄 Es venta interna al Feedlot (para alimentación) — sin caja, va directo al stock</span>
              </label>
            </div>
            {!form.esVentaInternaFeedlot && (
              <div style={{ gridColumn: '1/-1' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={form.esVentaEnNegro} onChange={e => setForm({...form, esVentaEnNegro: e.target.checked})} />
                  <span style={{ fontSize: 13 }}>🔒 Es venta en negro (Caja 2) — sin contrato, se cobra y se carga en el momento</span>
                </label>
              </div>
            )}
            {form.esVentaInternaFeedlot ? (
              <div style={{ gridColumn: '1/-1' }}>
                <Label>¿A qué insumo del stock de Alimentación va? *</Label>
                <select value={form.stock_insumo_id} onChange={e => setForm({...form, stock_insumo_id: e.target.value})} style={inputStyle}>
                  <option value="">— Seleccioná —</option>
                  {stockInsumosAlim.map(s => <option key={s.id} value={s.id}>{s.insumo}</option>)}
                </select>
                <div style={{ fontSize: 11, color: S.hint, marginTop: 4 }}>El kg cargado arriba se suma directo a ese insumo del stock de Alimentación, listo para usar en las dietas.</div>
                {stockInsumosAlim.find(s => String(s.id) === String(form.stock_insumo_id))?.insumo?.toLowerCase().includes('rollo') && (
                  <div style={{ marginTop: 10 }}>
                    <Label>¿Cuántos rollos representan estos kg?</Label>
                    <input type="number" value={form.cantidadRollosTransferidos || ''} onChange={e => setForm({...form, cantidadRollosTransferidos: e.target.value})} placeholder="ej. 20" style={inputStyle} />
                    <div style={{ fontSize: 11, color: S.hint, marginTop: 4 }}>Con esto se calcula el kg promedio por rollo, para estimar la producción total del lote (incluidos los rollos que todavía no se pesaron) y así saber la productividad de alfalfa por hectárea.</div>
                  </div>
                )}
                <div style={{ marginTop: 10, background: S.bg, border: `1px solid ${S.border}`, borderRadius: 6, padding: '10px 12px' }}>
                  <Label>Precio de pizarra $/tn (opcional — calcula el precio de transferencia solo)</Label>
                  <input type="number" value={form.precioPizarraInterno || ''} onChange={e => {
                    const pizarra = e.target.value
                    const precioCalc = pizarra ? String(Math.round(parseFloat(pizarra) * 0.9)) : ''
                    setForm({...form, precioPizarraInterno: pizarra, precio_tn: precioCalc || form.precio_tn})
                  }} placeholder="ej. 320000" style={inputStyle} />
                  {form.precioPizarraInterno && (
                    <div style={{ fontSize: 11, color: S.green, marginTop: 6 }}>
                      Precio de transferencia (pizarra − 10%): <strong>${Math.round(parseFloat(form.precioPizarraInterno) * 0.9).toLocaleString('es-AR')}/tn</strong> — ya cargado abajo en "Precio $/tn", se puede corregir a mano si hace falta.
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div>
                  <Label>Comprador / Acopio</Label>
                  <SelectBuscable value={form.comprador} onChange={e => setForm({...form, comprador: e.target.value})} style={inputStyle}>
                    <option value="">— Seleccioná —</option>
                    {contactos.map(c => <option key={c.id} value={c.nombre}>{c.nombre}{c.cuit ? ` · ${c.cuit}` : ''}</option>)}
                  </SelectBuscable>
                  <div style={{ fontSize: 11, color: S.hint, marginTop: 4 }}>¿No aparece? Primero hay que cargarlo en Contactos.</div>
                </div>
                {form.esVentaEnNegro && (
                  <div>
                    <Label>Total cobrado $ (Caja 2)</Label>
                    <input type="number" value={form.total_negro} onChange={e => setForm({...form, total_negro: e.target.value})}
                      placeholder={form.tn && form.precio_tn ? String(Math.round(parseFloat(form.tn) * parseFloat(form.precio_tn))) : ''} style={inputStyle} />
                  </div>
                )}
                {!editando && !form.esVentaEnNegro && (
                  <div style={{ gridColumn: '1/-1', fontSize: 11, color: S.hint, background: S.bg, borderRadius: 6, padding: '8px 10px' }}>
                    Esto queda como "pactada" — el monto final a cobrar (después de retenciones) y el N° de contrato se cargan después, con "Completar con contrato", cuando llegue.
                  </div>
                )}
              </>
            )}
            <div>
              <Label>Observaciones</Label>
              <input type="text" value={form.observaciones} onChange={e => setForm({...form, observaciones: e.target.value})} style={inputStyle} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={guardar} disabled={guardando} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Guardar'}</button>
            <button onClick={() => { setShowForm(false); setEditando(null); setForm({ contrato_id: '', precio_usd_tn: '', cotizacion_usd: '', campana_id: campanaActiva?.id || '', cultivo: '', fecha: hoyLocal(), tn: '', precio_tn: '', comprador: '', observaciones: '', esVentaInternaFeedlot: false, stock_insumo_id: '', esVentaEnNegro: false, total_negro: '' }) }} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </Card>
      )}

      <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 900 }}>
          <thead><tr style={{ background: S.bg }}>
            {['Fecha', 'Cultivo', 'Tn', '$/tn (pactado)', 'Total', 'Cobrado', 'Estado', 'Comprador', 'N° Contrato', ''].map(h => (
              <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
            ))}
          </tr></thead>
          <tbody>
            {ventas.length === 0 && <tr><td colSpan={10} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay ventas registradas.</td></tr>}
            {ventas.map(v => {
              const cobrado = (v.pagos_detalle || []).reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
              const pendiente = (v.total || 0) - cobrado
              return (
              <tr key={v.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12 }}>{v.fecha ? new Date(v.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'}</td>
                <td style={{ padding: '8px 12px' }}><span style={{ padding: '2px 8px', borderRadius: 4, background: S.greenLight, color: S.green, fontSize: 11, fontWeight: 600 }}>{v.cultivo}</span></td>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 600 }}>{v.kg ? (v.kg / 1000).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</td>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', color: S.muted }}>{v.precio_tn ? `$${v.precio_tn.toLocaleString('es-AR')}` : '—'}</td>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 600, color: S.green }}>{v.total ? `$${v.total.toLocaleString('es-AR')}` : '—'}</td>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12 }}>
                  {v.estado === 'confirmado' && v.total > 0 ? (
                    pendiente <= 0.5
                      ? <span style={{ color: S.green, fontWeight: 600 }}>✓ Cobrado</span>
                      : <span style={{ color: S.amber }}>${cobrado.toLocaleString('es-AR')} / ${v.total.toLocaleString('es-AR')}</span>
                  ) : '—'}
                </td>
                <td style={{ padding: '8px 12px' }}>
                  {v.estado === 'pactada'
                    ? <span style={{ padding: '2px 8px', borderRadius: 4, background: S.amberLight, color: S.amber, fontSize: 11, fontWeight: 600 }}>⏳ Pactada</span>
                    : <span style={{ padding: '2px 8px', borderRadius: 4, background: S.greenLight, color: S.green, fontSize: 11, fontWeight: 600 }}>✓ Confirmada</span>}
                </td>
                <td style={{ padding: '8px 12px', fontSize: 12, color: S.muted }}>{v.comprador || '—'}</td>
                <td style={{ padding: '8px 12px', fontSize: 12, color: S.muted }}>
                  {v.numero_contrato || '—'}
                  {v.contrato_id && <div style={{ fontSize: 10, color: S.accent }}>📑 entrega de contrato a futuro{v.precio_usd_tn ? ` · USD ${Number(v.precio_usd_tn).toLocaleString('es-AR')}/tn` : ''}</div>}
                </td>
                <td style={{ padding: '8px 12px', display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {v.estado === 'pactada' && (
                    <button onClick={() => { setCompletandoId(v.id); setFormCompletar({ total_facturado: v.total ? String(v.total) : '', numero_contrato: '' }) }}
                      style={{ padding: '3px 8px', fontSize: 11, background: S.greenLight, border: `1px solid ${S.green}`, color: S.green, borderRadius: 5, cursor: 'pointer', fontWeight: 600 }}>📄 Completar con contrato</button>
                  )}
                  {v.estado === 'confirmado' && (
                    <button onClick={() => { setCompletandoId(v.id); setFormCompletar({ total_facturado: '', numero_contrato: '' }) }}
                      style={{ padding: '3px 8px', fontSize: 11, background: S.purpleLight, border: `1px solid ${S.purple}`, color: S.purple, borderRadius: 5, cursor: 'pointer', fontWeight: 600 }}>📄 Agregar otra liquidación</button>
                  )}
                  {v.estado === 'confirmado' && v.total > 0 && pendiente > 0.5 && (
                    <button onClick={() => { setCobrandoId(v.id); setFormCobro({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_AGRO, monto: String(pendiente) }] }); cargarDeudasContacto(v.comprador) }}
                      style={{ padding: '3px 8px', fontSize: 11, background: S.greenLight, border: `1px solid ${S.green}`, color: S.green, borderRadius: 5, cursor: 'pointer', fontWeight: 600 }}>💰 Registrar cobro</button>
                  )}
                  <button onClick={() => { setEditando(v.id); setForm({ contrato_id: v.contrato_id ? String(v.contrato_id) : '', precio_usd_tn: v.precio_usd_tn ? String(v.precio_usd_tn) : '', cotizacion_usd: v.cotizacion_usd ? String(v.cotizacion_usd) : '', campana_id: v.campana_id || '', cultivo: v.cultivo || '', fecha: v.fecha || '', tn: v.kg ? String(v.kg / 1000) : '', precio_tn: v.precio_tn || '', comprador: v.comprador || '', observaciones: v.observaciones || '', esVentaInternaFeedlot: false, stock_insumo_id: '' }); setShowForm(true) }}
                    style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>Editar</button>
                  <button onClick={async () => { if (!confirm('¿Eliminar?')) return; await supabase.from('ventas_granos').delete().eq('id', v.id); cargar() }}
                    style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                </td>
              </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {completandoId && (() => {
        const venta = ventas.find(v => v.id === completandoId)
        if (!venta) return null
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}>
            <div style={{ background: '#fff', borderRadius: 10, padding: '1.5rem', width: '100%', maxWidth: 420 }}>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>{venta.estado === 'confirmado' ? 'Agregar otra liquidación' : 'Completar con contrato'}</div>
              <div style={{ fontSize: 12, color: S.muted, marginBottom: 8 }}>{venta.cultivo} · {(venta.kg / 1000).toLocaleString('es-AR')} tn · {venta.comprador || 'sin comprador'}</div>
              {venta.estado === 'confirmado' && (
                <div style={{ background: S.purpleLight, border: `1px solid ${S.purple}`, borderRadius: 6, padding: '8px 10px', fontSize: 12, color: S.purple, marginBottom: 12 }}>
                  Ya tiene ${(venta.total || 0).toLocaleString('es-AR')} confirmado{venta.numero_contrato ? ` (contrato ${venta.numero_contrato})` : ''} — lo que cargues acá se <b>suma</b> a eso, no lo reemplaza.
                </div>
              )}
              <Label>{venta.estado === 'confirmado' ? 'Monto de esta liquidación $ (ya con retenciones descontadas)' : 'Total facturado $ (ya con retenciones descontadas)'}</Label>
              <input type="number" value={formCompletar.total_facturado} onChange={e => setFormCompletar({...formCompletar, total_facturado: e.target.value})}
                placeholder={venta.estado !== 'confirmado' && venta.total ? String(venta.total) : ''} style={{...inputStyle, marginBottom: 12}} autoFocus />
              <Label>Subtotal sin IVA de la liquidación $ (neto)</Label>
              <input type="number" value={formCompletar.neto} onChange={e => setFormCompletar({...formCompletar, neto: e.target.value})} placeholder="precio × kg − gastos comerciales" style={{...inputStyle, marginBottom: 4}} />
              <div style={{ fontSize: 11, color: S.hint, marginBottom: 12 }}>Es el ingreso real de la venta (sin IVA ni retenciones). Se usa en Rentabilidad y Presupuesto. Si lo dejás vacío, se estima.</div>
              <Label>N° Contrato {venta.estado === 'confirmado' ? 'de esta liquidación' : ''}</Label>
              <input type="text" value={formCompletar.numero_contrato} onChange={e => setFormCompletar({...formCompletar, numero_contrato: e.target.value})} style={{...inputStyle, marginBottom: 16}} />
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => guardarCompletar(venta)} disabled={guardando} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : (venta.estado === 'confirmado' ? 'Sumar liquidación' : 'Confirmar venta')}</button>
                <button onClick={() => { setCompletandoId(null); setFormCompletar({ total_facturado: '', numero_contrato: '' }) }} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
              </div>
            </div>
          </div>
        )
      })()}

      {cobrandoId && (() => {
        const venta = ventas.find(v => v.id === cobrandoId)
        if (!venta) return null
        const cobrado = (venta.pagos_detalle || []).reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
        const pendiente = (venta.total || 0) - cobrado
        const totalCargado = formCobro.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}>
            <div style={{ background: '#fff', borderRadius: 10, padding: '1.5rem', width: '100%', maxWidth: 480 }}>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>Registrar cobro</div>
              <div style={{ fontSize: 12, color: S.muted, marginBottom: 4 }}>{venta.cultivo} · {(venta.kg / 1000).toLocaleString('es-AR')} tn · {venta.comprador || 'sin comprador'}</div>
              <div style={{ fontSize: 12, color: S.amber, marginBottom: 16 }}>Pendiente de cobro: ${pendiente.toLocaleString('es-AR')} de ${(venta.total || 0).toLocaleString('es-AR')}</div>
              <div><Label>Fecha</Label><input type="date" value={formCobro.fecha} onChange={e => setFormCobro({...formCobro, fecha: e.target.value})} style={{...inputStyle, marginBottom: 12}} /></div>
              {(() => {
                // Canje del contrato: insumos a cuenta + interés, en USD al dólar del día
                const ct = venta.contrato_id ? contratos.find(x => x.id === venta.contrato_id) : null
                if (!ct) return null
                const cj = canjeDeContrato(ct, formCobro.fecha || hoyLocal())
                if (!cj.pend.length) return null
                const dolar = parseFloat(formCobro.dolar_canje) || parseFloat(venta.cotizacion_usd) || cotizacionDolar || 0
                const pesos = Math.round(cj.total * dolar)
                const yaUsado = formCobro.pagos.some(pp => pp.canje_contrato)
                return (
                  <div style={{ background: S.accentLight, border: `1px solid ${S.accent}`, borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 12 }}>
                    <div style={{ fontWeight: 700, marginBottom: 4 }}>🔁 Canje del contrato</div>
                    <div>{cj.pend.length} compra{cj.pend.length !== 1 ? 's' : ''} a cuenta: USD {cj.capital.toLocaleString('es-AR', { maximumFractionDigits: 2 })} + interés USD {cj.interes.toLocaleString('es-AR', { maximumFractionDigits: 2 })} ({tasaAnual(ct)}% anual hasta el {new Date((formCobro.fecha || hoyLocal()) + 'T12:00:00').toLocaleDateString('es-AR')})</div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
                      Dólar <input type="number" value={formCobro.dolar_canje ?? (dolar || '')} onChange={e => setFormCobro({ ...formCobro, dolar_canje: e.target.value })} style={{ width: 90, padding: '4px 6px', fontSize: 12, border: `1px solid ${S.border}`, borderRadius: 4 }} />
                      = <b>${pesos.toLocaleString('es-AR')}</b>
                      <button disabled={yaUsado || !dolar} onClick={() => {
                        const linea = { ...PAGO_INIT_AGRO, tipo: 'canje', monto: String(pesos), canje_deuda_ids: cj.pend.map(c => `ci-${c.id}`),
                          canje_detalle: `Canje contrato ${ct.cultivo} ${ct.comprador || ''}: insumos USD ${cj.capital.toFixed(2)} + interés USD ${cj.interes.toFixed(2)} × $${dolar}`,
                          canje_contrato: { contrato_id: ct.id, capital_usd: Math.round(cj.capital * 100) / 100, interes_usd: Math.round(cj.interes * 100) / 100, dolar, pesos_deudas: cj.pend.reduce((t, c) => t + (parseFloat(c.total) || 0), 0) } }
                        const resto = formCobro.pagos.filter(pp => parseFloat(pp.monto) > 0)
                        setFormCobro({ ...formCobro, pagos: [linea, ...resto] })
                      }} style={{ padding: '5px 10px', fontSize: 12, fontWeight: 600, background: yaUsado ? S.bg : S.accent, border: 'none', color: yaUsado ? S.hint : '#fff', borderRadius: 5, cursor: yaUsado ? 'default' : 'pointer' }}>{yaUsado ? '✓ Agregado' : 'Usar este canje'}</button>
                    </div>
                    <div style={{ fontSize: 11, color: S.muted, marginTop: 4 }}>Las compras quedan pagadas con canje; el interés y la diferencia de dólar se registran solos como gasto financiero de Agricultura.</div>
                  </div>
                )
              })()}
              <Label>Formas de cobro</Label>
              <ListaPagos pagos={formCobro.pagos} onChangePagos={n => setFormCobro({...formCobro, pagos: n})} chequesCartera={[]} S={S} deudasPendientes={deudasContacto}
                modoCobro contraparte={venta.comprador || ''}
                opcionesInsumo={[
                  ...stockAgro.map(s => ({ tabla: 'agro', id: s.id, nombre: s.insumo, unidad: s.unidad })),
                  ...stockInsumosAlim.map(s => ({ tabla: 'alimentacion', id: s.id, nombre: s.insumo, unidad: s.unidad })),
                ]}
                onCrearDeuda={async ({ tabla, insumoId, insumoNombre, unidad, cantidad, precioUnitario, monto }) => {
                  // Se carga como pendiente de RETIRO (no suma al stock todavía)
                  // — el mismo criterio que usamos con el maíz de Matías, la urea
                  // de Galeazzi, etc: primero queda la deuda registrada, y el
                  // stock se actualiza recién cuando físicamente se retire.
                  const { data, error } = await supabase.from('compras_insumos').insert({
                    fecha: formCobro.fecha, insumo_id: insumoId, insumo_tipo: tabla, insumo_nombre: insumoNombre,
                    cantidad, unidad, precio_unitario: precioUnitario, total: monto,
                    proveedor: venta.comprador || null, estado_pago: 'pendiente', retirado: false, cantidad_retirada: 0,
                    observaciones: `Canje contra venta de ${venta.cultivo}`,
                  }).select().single()
                  if (error) { alert('Error al cargar la compra: ' + error.message); return null }
                  cargarDeudasContacto(venta.comprador)
                  return { id: `ci-${data.id}`, label: `${insumoNombre} · ${cantidad.toLocaleString('es-AR')} ${unidad}`, monto }
                }} />
              {totalCargado > 0 && Math.abs(totalCargado - pendiente) > 0.5 && (
                <div style={{ fontSize: 12, color: S.amber, marginTop: 8 }}>El total cargado (${totalCargado.toLocaleString('es-AR')}) no coincide con lo pendiente — se puede cobrar parcial, no hace falta que sea exacto.</div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                <button onClick={() => guardarCobro(venta)} disabled={guardando || totalCargado <= 0} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Registrar cobro'}</button>
                <button onClick={() => { setCobrandoId(null); setFormCobro({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_AGRO }] }) }} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}

// ── TAB GASTOS ──
function TabGastos({ gastos, campos, campanas, campanaActiva, cargar, contactos = [], cotizacionDolar }) {
  const [showForm, setShowForm] = useBorrador('agro-gasto-abierto', false)
  const [form, setForm] = useBorrador('agro-gasto-form', { campo_id: '', campana_id: campanaActiva?.id || '', concepto: '', monto: '', fecha: hoyLocal(), proveedor: '', observaciones: '', pagos: [{ ...PAGO_INIT }] })
  const [guardando, setGuardando] = useState(false)
  const [editando, setEditando] = useBorrador('agro-gasto-editando', null)
  const [chequesCartera, setChequesCartera] = useState([])

  useEffect(() => {
    supabase.from('cheques').select('*').eq('tipo', 'recibido').eq('estado', 'en_cartera').order('fecha_vencimiento').then(({ data }) => setChequesCartera(data || []))
  }, [])

  const totalGastos = gastos.reduce((s, g) => s + (g.monto || 0), 0)
  const totalPagos = form.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)

  async function guardar() {
    if (!form.concepto || !form.monto) { alert('Completá concepto y monto'); return }
    setGuardando(true)
    const monto = parseFloat(form.monto)

    // El pago solo se registra al crear el gasto (no se vuelve a cobrar caja
    // al editar). Mismo registro que Gastos generales: todas las cajas y
    // cheques quedan guardados (antes, solo la primera caja de cada tipo, y
    // un cheque de tercero de Caja 2 quedaba "en cartera").
    let reg = null
    if (!editando) {
      const desc = `${form.concepto} — Agricultura${form.proveedor ? ' — ' + form.proveedor : ''}`
      reg = await registrarPagos(supabase, form.pagos, {
        fecha: form.fecha, descripcion: desc, categoria: 'Gastos Agricultura',
        beneficiarioCheque: form.proveedor || null, beneficiarioTercero: form.proveedor || null,
        chequesCartera,
      })
      if (reg.error) { alert(mensajeErrorPago(reg) + (reg.lineas.length ? '\n\nOjo: una parte del pago ya quedó registrada en caja — revisala antes de volver a cargar el gasto.' : '')); setGuardando(false); return }
    }

    const data = {
      cotizacion_usd: parseFloat(form.cotizacion_usd) || cotizacionDolar || null,
      campo_id: parseInt(form.campo_id) || null, campana_id: parseInt(form.campana_id) || null,
      categoria: form.concepto, descripcion: form.concepto, monto, fecha: form.fecha,
      proveedor: form.proveedor || null, actividad: 'Agricultura',
    }
    if (!editando) {
      data.forma_pago = reg.lineas.map(p => p.subtipo_cheque || p.tipo).join('+') || null
      data.es_paralelo = reg.lineas.some(p => p.es_paralelo)
      data.pagos_detalle = reg.lineas
      data.caja_oficial_id = reg.cajaOficialIds[0] || null
      data.caja_paralela_id = reg.cajaParalelaIds[0] || null
      data.caja_oficial_ids = unirIds(reg.cajaOficialIds)
      data.caja_paralela_ids = unirIds(reg.cajaParalelaIds)
      data.cheque_emitido_ids = unirIds(reg.chequeEmitidoIds)
    }
    const { error } = editando
      ? await supabase.from('gastos_generales').update(data).eq('id', editando)
      : await supabase.from('gastos_generales').insert(data)
    if (error) { alert('Error al guardar el gasto: ' + error.message); setGuardando(false); return }
    await cargar()
    setShowForm(false)
    setEditando(null)
    setForm({ campo_id: '', campana_id: campanaActiva?.id || '', concepto: '', monto: '', fecha: hoyLocal(), proveedor: '', observaciones: '', pagos: [{ ...PAGO_INIT }] })
    setGuardando(false)
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Gastos de Agricultura</div>
          <div style={{ fontSize: 12, color: S.red, marginTop: 2 }}>Total: <strong>-${totalGastos.toLocaleString('es-AR')}</strong></div>
        </div>
        <button onClick={() => { setShowForm(!showForm); setEditando(null) }}
          style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
          + Registrar gasto
        </button>
      </div>
      <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem', marginTop: -8 }}>
        Si elegís un campo, el gasto también se va a sumar a la rentabilidad de ese lote — dejalo vacío para un gasto general de Agricultura (seguro, administración, etc.).
      </div>

      {showForm && (
        <Card titulo={editando ? 'Editar gasto' : 'Nuevo gasto'}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '1rem', marginBottom: '1rem' }}>
            <div><Label>Campo (opcional)</Label><select value={form.campo_id} onChange={e => setForm({...form, campo_id: e.target.value})} style={inputStyle}><option value="">— Gasto general —</option>{campos.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>
            <div><Label>Campaña</Label><select value={form.campana_id} onChange={e => setForm({...form, campana_id: e.target.value})} style={inputStyle}><option value="">— Seleccioná —</option>{campanas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>
            <div><Label>Concepto *</Label><input type="text" value={form.concepto} onChange={e => setForm({...form, concepto: e.target.value})} placeholder="ej. Seguro, Análisis de suelo, etc." style={inputStyle} /></div>
            <div><Label>Monto $ *</Label><input type="number" value={form.monto} onChange={e => setForm({...form, monto: e.target.value})} style={inputStyle} /></div>
            <div><Label>Fecha</Label><input type="date" value={form.fecha} onChange={e => setForm({...form, fecha: e.target.value})} style={inputStyle} /></div>
            <CampoDolar value={form.cotizacion_usd} onChange={v => setForm({ ...form, cotizacion_usd: v })} sugerido={cotizacionDolar} style={inputStyle} />
            <div>
              <Label>Proveedor</Label>
              <SelectBuscable value={form.proveedor} onChange={e => setForm({...form, proveedor: e.target.value})} style={inputStyle}>
                <option value="">— Sin proveedor —</option>
                {contactos.map(c => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
              </SelectBuscable>
            </div>
          </div>
          {!editando && (
            <div style={{ marginBottom: '1rem' }}>
              <Label>Formas de pago</Label>
              <div style={{ marginTop: 4 }}>
                <ListaPagos pagos={form.pagos} onChangePagos={n => setForm({...form, pagos: n})} chequesCartera={chequesCartera} S={S} />
              </div>
              <div style={{ fontSize: 12, color: Math.abs(totalPagos - (parseFloat(form.monto) || 0)) < 0.5 ? S.green : S.amber, marginTop: 4 }}>
                Total pagos: ${totalPagos.toLocaleString('es-AR')} {form.monto ? `de $${parseFloat(form.monto).toLocaleString('es-AR')}` : ''}
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={guardar} disabled={guardando} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Guardar'}</button>
            <button onClick={() => { setShowForm(false); setEditando(null) }} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </Card>
      )}

      <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: S.bg }}>
            {['Fecha', 'Campo', 'Campaña', 'Concepto', 'Proveedor', 'Monto', ''].map(h => (
              <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
            ))}
          </tr></thead>
          <tbody>
            {gastos.length === 0 && <tr><td colSpan={7} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay gastos registrados.</td></tr>}
            {gastos.map(g => (
              <tr key={g.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12 }}>{g.fecha ? new Date(g.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'}</td>
                <td style={{ padding: '8px 12px', fontWeight: 600, fontSize: 12 }}>{g.campos?.nombre || '— general —'}</td>
                <td style={{ padding: '8px 12px', fontSize: 12, color: S.muted }}>{g.campanas?.nombre || '—'}</td>
                <td style={{ padding: '8px 12px' }}>{g.categoria || g.descripcion}</td>
                <td style={{ padding: '8px 12px', color: S.muted }}>{g.proveedor || '—'}</td>
                <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 600, color: S.red }}>-${g.monto ? g.monto.toLocaleString('es-AR') : '—'}</td>
                <td style={{ padding: '8px 12px', display: 'flex', gap: 4 }}>
                  <button onClick={() => { setEditando(g.id); setForm({ campo_id: g.campo_id || '', campana_id: g.campana_id || '', concepto: g.categoria || g.descripcion || '', monto: g.monto || '', fecha: g.fecha || '', proveedor: g.proveedor || '', observaciones: '', pagos: [{ ...PAGO_INIT }] }); setShowForm(true) }}
                    style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>Editar</button>
                  <button onClick={async () => {
                    // Misma regla que Gastos generales: se deshace el pago completo
                    // (todas las cajas, cheque propio borrado, cheques de tercero a
                    // cartera). Antes solo se borraba la primera caja y los cheques
                    // quedaban como estaban.
                    const val = await validarDeshacerGasto(supabase, g)
                    if (!val.ok) { alert(val.motivo); return }
                    if (!confirm('¿Eliminar? Esto también va a sacar los movimientos de caja asociados y revertir los cheques.')) return
                    const rev = await revertirPagoDeGasto(supabase, g)
                    if (rev.error) { alert('No se pudo deshacer el pago de este gasto: ' + rev.error.message + '\n\nEl gasto NO se borró. Revisalo antes de volver a intentar.'); cargar(); return }
                    const { error } = await supabase.from('gastos_generales').delete().eq('id', g.id)
                    if (error) { alert('Error al eliminar: ' + error.message); return }
                    cargar()
                  }} style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── TAB ARRIENDOS ──

// Período (meses) que cubre un pago de arriendo, para que figure en el recibo.
// Se guarda al pagar (periodo_desde = día 1 del primer mes, periodo_meses).
// Para pagos viejos que no lo tienen se deduce: arranca en el mes del
// vencimiento y la cantidad de meses sale de las tn/ha pagadas sobre las
// tn/ha anuales del contrato (o de la forma de pago del campo).
const MESES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MESES_POR_FORMA = { mensual: 1, bimestral: 2, trimestral: 3, cuatrimestral: 4, semestral: 6, anual: 12 }
const capitalizar = t => t ? t.charAt(0).toUpperCase() + t.slice(1) : t
function periodoArriendo(v, campo) {
  const desde = (v.periodo_desde || v.fecha_vencimiento || '').slice(0, 7)
  let n = parseInt(v.periodo_meses) || 0
  if (!n && v.tn_ha && campo?.arrendamiento_tn_ha) n = Math.round(parseFloat(v.tn_ha) * 12 / parseFloat(campo.arrendamiento_tn_ha))
  if (!n) n = MESES_POR_FORMA[campo?.forma_pago_arriendo] || 1
  return { desde, meses: Math.max(1, Math.min(n, 24)) }
}
function listaMesesPeriodo(desde, meses) {
  if (!desde || !/^\d{4}-\d{2}$/.test(desde)) return []
  let [a, m] = desde.split('-').map(Number)
  const out = []
  for (let i = 0; i < meses; i++) { out.push({ mes: m, anio: a }); m++; if (m > 12) { m = 1; a++ } }
  return out
}
// "Noviembre 2026" · "Noviembre 2026 a Enero 2027 (3 meses: noviembre, diciembre y enero)"
function textoPeriodoArriendo(desde, meses) {
  const lista = listaMesesPeriodo(desde, meses)
  if (!lista.length) return ''
  const nom = x => `${capitalizar(MESES_LARGO[x.mes - 1])} ${x.anio}`
  if (lista.length === 1) return nom(lista[0])
  const primero = lista[0], ultimo = lista[lista.length - 1]
  const nombres = lista.map(x => MESES_LARGO[x.mes - 1])
  const enumerados = nombres.slice(0, -1).join(', ') + ' y ' + nombres[nombres.length - 1]
  return `${nom(primero)} a ${nom(ultimo)} (${lista.length} meses: ${enumerados})`
}

async function generarReciboArriendo(v, campo, pagos) {
  const numero = await siguienteNumeroRecibo(supabase)
  const fecha = v.pagado_en ? new Date(v.pagado_en + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : new Date().toLocaleDateString('es-AR')
  const totalMonto = pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
  const entero = Math.floor(totalMonto)
  const unidades = ['','UN','DOS','TRES','CUATRO','CINCO','SEIS','SIETE','OCHO','NUEVE','DIEZ','ONCE','DOCE','TRECE','CATORCE','QUINCE','DIECISÉIS','DIECISIETE','DIECIOCHO','DIECINUEVE']
  const decenas = ['','','VEINTE','TREINTA','CUARENTA','CINCUENTA','SESENTA','SETENTA','OCHENTA','NOVENTA']
  const centenas = ['','CIEN','DOSCIENTOS','TRESCIENTOS','CUATROCIENTOS','QUINIENTOS','SEISCIENTOS','SETECIENTOS','OCHOCIENTOS','NOVECIENTOS']
  function nAL(n) {
    if (n === 0) return 'CERO'; let r = ''
    if (n >= 1000000) { const m = Math.floor(n/1000000); r += (m===1?'UN MILLÓN ':nAL(m)+' MILLONES '); n %= 1000000 }
    if (n >= 1000) { const m = Math.floor(n/1000); r += (m===1?'MIL ':nAL(m)+' MIL '); n %= 1000 }
    if (n >= 100) { r += (n===100?'CIEN ':centenas[Math.floor(n/100)]+' '); n %= 100 }
    if (n >= 20) { r += decenas[Math.floor(n/10)]; if (n%10>0) r += ' Y '+unidades[n%10]; r += ' ' }
    else if (n > 0) r += unidades[n]+' '
    return r.trim()
  }
  const centavos = Math.round((totalMonto - entero) * 100)
  const enLetras = nAL(entero) + ' PESOS' + (centavos > 0 ? ' CON ' + nAL(centavos) + ' CENTAVOS' : '') + '.-'
  const fechaVenc = v.fecha_vencimiento ? new Date(v.fecha_vencimiento + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' }) : '—'
  const per = periodoArriendo(v, campo)
  const periodoTxt = textoPeriodoArriendo(per.desde, per.meses)
  const tnHaTxt = v.tn_ha ? (Math.round(parseFloat(v.tn_ha) * 1000) / 1000).toLocaleString('es-AR') : ''
  const concepto = `Arriendo — ${campo?.nombre || ''} · ${tnHaTxt} tn/ha · ${campo?.superficie_ha || ''} ha · Venc. ${fechaVenc}${v.precio_pizarra ? ` · $${v.precio_pizarra.toLocaleString('es-AR')}/tn` : ''}`
  const celda = 'padding:6px 8px;border-bottom:1px solid #eee;'
  const fmtPeso = m => '$' + (parseFloat(m) || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 })
  const filasPago = pagos.flatMap(p => {
    // Retención y descuento: el recibo sale por el total del arriendo.
    if (p.tipo === 'retencion') {
      const partes = (p.observaciones || `${p.retencion_impuesto || ''} · Cert. N° ${p.retencion_certificado || 's/n'}`).split(' · ')
      return [`<tr><td style="${celda}">RETENCIÓN ${(partes[0] || '').toUpperCase()}</td><td style="${celda}text-align:center;">${partes[1] || ''}</td><td style="${celda}text-align:center;">${p.fecha ? new Date(p.fecha + 'T12:00:00').toLocaleDateString('es-AR') : ''}</td><td style="${celda}text-align:right;font-weight:600;">${fmtPeso(p.monto)}</td></tr>`]
    }
    if (p.tipo === 'descuento') {
      return [`<tr><td style="${celda}">DESCUENTO: ${(p.observaciones || p.descuento_concepto || '').toUpperCase()}</td><td style="${celda}text-align:center;font-size:10px;">Se descuenta del arriendo</td><td style="${celda}text-align:center;">${p.fecha ? new Date(p.fecha + 'T12:00:00').toLocaleDateString('es-AR') : ''}</td><td style="${celda}text-align:right;font-weight:600;">${fmtPeso(p.monto)}</td></tr>`]
    }
    let desc = p.tipo === 'transferencia' ? 'TRANSFERENCIA' : p.tipo === 'efectivo' ? 'EFECTIVO' : p.tipo === 'cuenta_corriente' ? 'CUENTA CORRIENTE' : p.subtipo_cheque === 'propio' ? 'E-CHEQ PROPIO' : p.subtipo_cheque === 'tercero' ? 'E-CHEQ TERCERO' : (p.tipo || '').toUpperCase()
    if (p.es_paralelo) desc += ' (C2)'
    if (p.subtipo_cheque === 'propio' && p.cheque_propio?.fecha_vencimiento) {
      return [`<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${p.cheque_propio.numero || ''} · ${p.cheque_propio.banco || ''}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${new Date((p.cheque_propio.fecha_cobro || p.cheque_propio.fecha_vencimiento)+'T12:00:00').toLocaleDateString('es-AR')}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${parseFloat(p.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td></tr>`]
    }
    if (p.subtipo_cheque === 'tercero' && p.cheque_tercero_detalle?.length > 0) {
      return p.cheque_tercero_detalle.map(ch => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">#${ch.numero || '—'} · ${ch.banco || '—'}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;">${(ch.fecha_cobro || ch.fecha_vencimiento) ? new Date((ch.fecha_cobro || ch.fecha_vencimiento)+'T12:00:00').toLocaleDateString('es-AR') : '—'}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${(ch.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td></tr>`)
    }
    return [`<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;">${desc}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;"></td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center;"></td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:600;">$${parseFloat(p.monto||0).toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td></tr>`]
  }).join('')
  const bloque = `<div style="border:1px solid #333;padding:20px;font-family:Arial,sans-serif;font-size:12px;width:100%;box-sizing:border-box;">
    <table style="width:100%;margin-bottom:10px;"><tr>
      <td style="width:33%;vertical-align:top;"><div style="font-weight:bold;">Pedro Barciocco 1221</div><div>TEL: 3574-442656</div><div style="margin-top:8px;border:1px solid #333;display:inline-block;padding:2px 6px;font-weight:bold;">X NO VALIDO COMO FACTURA</div></td>
      <td style="width:34%;text-align:center;vertical-align:middle;"><div style="font-size:22px;font-weight:900;">RAMONDA</div><div style="font-size:14px;font-weight:600;">HNOS S.A.</div></td>
      <td style="width:33%;text-align:right;vertical-align:top;"><div>CUIT: 30-71682182-6</div><div>FECHA <strong>${fecha}</strong></div><div style="margin-top:6px;font-weight:bold;">N° ${numero ? String(numero).padStart(6, '0') : '—'}</div></td>
    </tr></table>
    <hr style="border:1px solid #333;margin:8px 0;">
    <table style="width:100%;border:1px solid #333;border-collapse:collapse;">
      <tr><td colspan="2" style="padding:4px 8px;font-weight:bold;background:#f5f5f5;">Entrego a:</td></tr>
      <tr><td colspan="2" style="padding:4px 8px;">Nombre: <strong>${campo?.propietario || ''}</strong></td></tr>
    </table>
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td colspan="2" style="padding:4px 8px;font-weight:bold;background:#f5f5f5;border-bottom:1px solid #333;">Concepto</td></tr>
      <tr><td colspan="2" style="padding:6px 8px;">${concepto}</td></tr>
      ${periodoTxt ? `<tr><td colspan="2" style="padding:6px 8px;border-top:1px solid #ccc;">${per.meses > 1 ? 'Meses que se pagan' : 'Mes que se paga'}: <strong style="font-size:13px;">${periodoTxt}</strong></td></tr>` : ''}
    </table>
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td colspan="4" style="padding:4px 8px;font-weight:bold;background:#f5f5f5;border-bottom:1px solid #333;">Medio de pago</td></tr>
      <tr style="background:#eee;"><th style="padding:6px 8px;text-align:left;border-bottom:1px solid #333;font-size:11px;">DESCRIPCIÓN</th><th style="padding:6px 8px;text-align:center;border-bottom:1px solid #333;font-size:11px;">NRO/CHEQUE</th><th style="padding:6px 8px;text-align:center;border-bottom:1px solid #333;font-size:11px;">FECHA COBRO</th><th style="padding:6px 8px;text-align:right;border-bottom:1px solid #333;font-size:11px;">IMPORTE</th></tr>
      ${filasPago}
      <tr style="border-top:1px solid #333;"><td colspan="3" style="padding:8px;text-align:right;font-weight:bold;">IMPORTE TOTAL $</td><td style="padding:8px;text-align:right;font-weight:bold;">${totalMonto.toLocaleString('es-AR', { minimumFractionDigits: 2 })}</td></tr>
    </table>
    <table style="width:100%;border:1px solid #333;border-top:none;border-collapse:collapse;">
      <tr><td style="padding:6px 8px;">Cantidad de pesos: ${enLetras}</td></tr>
      <tr><td style="padding:20px 8px 30px 8px;">&nbsp;</td></tr>
      <tr><td style="padding:8px;"><table style="width:100%;"><tr><td style="width:40%;text-align:center;border-top:1px solid #333;">Firma</td><td style="width:20%;"></td><td style="width:40%;text-align:center;border-top:1px solid #333;">DNI</td></tr></table></td></tr>
    </table>
  </div>`
  const win = window.open('', '_blank')
  win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Recibo arriendo</title><style>@media print{.no-print{display:none;}}body{font-family:Arial,sans-serif;background:#fff;padding:10px;}</style></head><body>
    <div style="text-align:right;margin-bottom:10px;" class="no-print"><button onclick="window.print()" style="padding:8px 20px;font-size:14px;cursor:pointer;background:#1A3D6B;color:#fff;border:none;border-radius:6px;">🖨️ Imprimir</button></div>
    ${bloque}<div style="border-top:2px dashed #999;margin:16px 0;text-align:center;font-size:11px;color:#999;padding:4px 0;">✂ CORTAR AQUÍ ✂</div>${bloque}
  </body></html>`)
  win.document.close()
}


function TabArriendos({ campos, cargar, contactos, usuario, cotizacionDolar }) {
  const [vencimientos, setVencimientos] = useState([])
  const [showForm, setShowForm] = useState(null)
  const [formVenc, setFormVenc] = useState({ fecha_vencimiento: '', tn_ha: '', precio_pizarra: '', observaciones: '' })
  const [guardando, setGuardando] = useState(false)
  const [loading, setLoading] = useState(true)
  const [pagoAbierto, setPagoAbierto] = useState(null) // id del vencimiento
  const [formPago, setFormPago] = useState({ fecha: hoyLocal(), precio_pizarra: '', meses: 1, desde: '', pagos: [{ ...PAGO_INIT_ARR }] })
  const [guardandoPago, setGuardandoPago] = useState(false)
  const [chequesCartera, setChequesCartera] = useState([])

  useEffect(() => { cargarVencimientos() }, [])

  async function cargarVencimientos() {
    const [{ data }, { data: ch }] = await Promise.all([
      supabase.from('vencimientos_arriendo').select('*, campos(nombre, propietario, superficie_ha, arrendamiento_tn_ha)').order('fecha_vencimiento'),
      supabase.from('cheques').select('*').eq('tipo', 'recibido').eq('estado', 'en_cartera').order('fecha_vencimiento', { ascending: true }),
    ])
    setVencimientos(data || [])
    setChequesCartera(ch || [])
    setLoading(false)
  }

  async function guardarVencimiento(campo_id) {
    if (!formVenc.fecha_vencimiento) { alert('Ingresá la fecha de vencimiento'); return }
    setGuardando(true)
    const tn = parseFloat(formVenc.tn_ha) || 0
    const precio = parseFloat(formVenc.precio_pizarra) || 0
    const campo = campos.find(c => c.id === campo_id)
    const sup = campo?.superficie_ha || 0
    const monto = tn && precio && sup ? Math.round(tn * precio * sup) : null
    await supabase.from('vencimientos_arriendo').insert({
      campo_id, fecha_vencimiento: formVenc.fecha_vencimiento,
      tn_ha: tn || null, precio_pizarra: precio || null,
      monto_total: monto, estado: 'pendiente',
      observaciones: formVenc.observaciones || null,
    })
    await cargarVencimientos()
    setShowForm(null)
    setFormVenc({ fecha_vencimiento: '', tn_ha: '', precio_pizarra: '', observaciones: '' })
    setGuardando(false)
  }

  async function pagarArriendo(v) {
    const totalPagos = formPago.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
    if (!totalPagos) { alert('Ingresá el monto del pago'); return }
    setGuardandoPago(true)
    const campo = campos.find(c => c.id === v.campo_id)
    const precio = parseFloat(formPago.precio_pizarra) || null
    const meses = formPago.meses || 1
    const tnMes = (campo?.arrendamiento_tn_ha || 0) / 12
    const sup = campo?.superficie_ha || null
    const montoCalc = precio && tnMes && sup ? Math.round(precio * tnMes * meses * sup) : null
    const tnPagado = tnMes * meses

    const desc = `Arriendo ${v.campos?.nombre || ''} — ${v.fecha_vencimiento ? new Date(v.fecha_vencimiento + 'T12:00:00').toLocaleDateString('es-AR') : ''}`
    // Caja + cheques de TODAS las formas de pago (antes: solo la primera caja
    // de cada tipo, y sin avisar si algo fallaba).
    // Retención y descuento no mueven caja: la retención queda "a depositar"
    // (sale de Caja 1 cuando se paga el VEP, desde Comercial) y el descuento
    // (ej. gastos de contador a cargo del dueño) solo cuenta como pagado.
    const esSinCaja = p => p.tipo === 'retencion' || p.tipo === 'descuento'
    const sinCaja = formPago.pagos.filter(p => esSinCaja(p) && (parseFloat(p.monto) || 0) > 0)
    const reg = await registrarPagos(supabase, formPago.pagos.filter(p => !esSinCaja(p)), {
      fecha: formPago.fecha, descripcion: desc, categoria: 'Arriendo agricultura',
      beneficiarioCheque: v.campos?.propietario || null, registradoPorCheque: usuario?.id,
      beneficiarioTercero: v.campos?.propietario || null, chequesCartera,
    })
    if (reg.error) { alert(mensajeErrorPago(reg) + (reg.lineas.length ? '\n\nOjo: una parte del pago ya quedó registrada en caja — revisala antes de volver a pagar.' : '')); setGuardandoPago(false); return }
    for (const p of sinCaja) {
      const monto = parseFloat(p.monto) || 0
      if (p.tipo === 'retencion') {
        const impuesto = p.retencion_impuesto || 'Impuesto a las Ganancias'
        const cert = (p.retencion_certificado || '').trim()
        const { error: errRet } = await supabase.from('retenciones').insert({
          fecha: formPago.fecha, impuesto, certificado: cert || null, monto,
          proveedor: v.campos?.propietario || v.campos?.nombre || null, origen: 'arriendo',
          vencimiento_arriendo_id: v.id, registrado_por: usuario?.id || null,
        })
        if (errRet) alert('Ojo: no se pudo registrar la retención en "Retenciones a depositar": ' + errRet.message + '\n\nEl pago se guarda igual; avisá para cargarla a mano.')
        reg.lineas.push({ ...p, fecha: formPago.fecha, _caja_id: null, observaciones: `${impuesto} · Cert. N° ${cert || 's/n'}` })
      } else {
        reg.lineas.push({ ...p, fecha: formPago.fecha, _caja_id: null, observaciones: (p.descuento_concepto || '').trim() || 'Descuento' })
      }
    }

    await supabase.from('vencimientos_arriendo').update({
      estado: 'pagado', pagado_en: formPago.fecha,
      precio_pizarra: precio || null,
      tn_ha: tnPagado || null,
      monto_total: montoCalc || totalPagos,
      caja_oficial_id: reg.cajaOficialIds[0] || null, caja_paralela_id: reg.cajaParalelaIds[0] || null,
      caja_oficial_ids: unirIds(reg.cajaOficialIds), caja_paralela_ids: unirIds(reg.cajaParalelaIds), cheque_emitido_ids: unirIds(reg.chequeEmitidoIds),
      cotizacion_usd: cotizacionDolar || null,
      pagos_detalle: reg.lineas,
      forma_pago: reg.lineas.map(p => p.subtipo_cheque || p.tipo).join('+'),
      periodo_desde: formPago.desde ? formPago.desde + '-01' : null,
      periodo_meses: meses,
    }).eq('id', v.id)

    const pagosFinal = [...reg.lineas]
    const fechaPago = formPago.fecha
    setPagoAbierto(null)
    const periodoGuardado = { periodo_desde: formPago.desde ? formPago.desde + '-01' : null, periodo_meses: meses, tn_ha: tnPagado || v.tn_ha }
    setFormPago({ fecha: hoyLocal(), precio_pizarra: '', meses: 1, desde: '', pagos: [{ ...PAGO_INIT_ARR }] })
    setGuardandoPago(false)
    await cargarVencimientos()
    await cargar()
    generarReciboArriendo({ ...v, ...periodoGuardado, pagado_en: fechaPago, pagos_detalle: pagosFinal }, campo, pagosFinal)
  }

  if (loading) return <div style={{ padding: '2rem', color: S.hint }}>Cargando...</div>

  const hoy = new Date()
  const en7dias = new Date(hoy.getTime() + 7 * 86400000)

  // Calcular próximos vencimientos automáticos por campo
  const proximosAutomaticos = campos.filter(c => c.arrendamiento_tn_ha && c.dia_vencimiento_arriendo).map(c => {
    const dia = c.dia_vencimiento_arriendo
    const freq = c.forma_pago_arriendo || 'mensual'
    const proximas = []

    // Cada cuántos meses se paga. El próximo vencimiento sale del último
    // registrado de ese campo + el período; si todavía no hay ninguno, es el
    // próximo día de vencimiento del mes. (Antes semestral/cuatrimestral solo
    // tomaban el mes siguiente y trimestral no existía.)
    const MESES = { mensual: 1, trimestral: 3, cuatrimestral: 4, semestral: 6, anual: 12 }
    const periodo = MESES[freq] || 1
    const ultimo = vencimientos.filter(v => v.campo_id === c.id && v.fecha_vencimiento).map(v => v.fecha_vencimiento).sort().pop()
    let fecha
    if (ultimo) {
      const u = new Date(ultimo + 'T12:00:00')
      fecha = new Date(u.getFullYear(), u.getMonth() + periodo, dia)
      while (fecha < new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())) fecha = new Date(fecha.getFullYear(), fecha.getMonth() + periodo, dia)
    } else {
      fecha = new Date(hoy.getFullYear(), hoy.getMonth(), dia)
      if (fecha < new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())) fecha = new Date(hoy.getFullYear(), hoy.getMonth() + 1, dia)
    }
    proximas.push(fecha)
    if (periodo === 1) proximas.push(new Date(fecha.getFullYear(), fecha.getMonth() + 1, dia))

    return proximas.map(fecha => ({
      campo: c,
      fecha,
      diasHasta: Math.round((fecha - hoy) / 86400000),
      yaRegistrado: vencimientos.some(v => v.campo_id === c.id && v.fecha_vencimiento === fechaLocal(fecha))
    }))
  }).flat().filter(v => v.diasHasta <= 30 && !v.yaRegistrado).sort((a, b) => a.diasHasta - b.diasHasta)

  const proximosManual = vencimientos.filter(v => v.estado === 'pendiente' && new Date(v.fecha_vencimiento) <= en7dias)

  return (
    <div>
      {/* Banner vencimientos automáticos próximos */}
      {proximosAutomaticos.length > 0 && (
        <div style={{ background: S.amberLight, border: '1px solid #EF9F27', borderRadius: 8, padding: '1rem', marginBottom: '1.25rem' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: S.amber, marginBottom: 8 }}>
            🔔 {proximosAutomaticos.length} vencimiento{proximosAutomaticos.length !== 1 ? 's' : ''} próximo{proximosAutomaticos.length !== 1 ? 's' : ''} (próximos 30 días)
          </div>
          {proximosAutomaticos.map((v, i) => (
            <div key={i} style={{ fontSize: 12, color: S.amber, marginBottom: 3 }}>
              <strong>{v.campo.nombre}</strong> — {v.fecha.toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })}
              {v.diasHasta === 0 ? ' · ¡Hoy!' : v.diasHasta === 1 ? ' · Mañana' : ` · en ${v.diasHasta} días`}
              {' · '}<span style={{ opacity: 0.8 }}>{v.campo.forma_pago_arriendo}</span>
            </div>
          ))}
        </div>
      )}

      {/* Banner vencimientos manuales próximos */}
      {proximosManual.length > 0 && (
        <div style={{ background: S.amberLight, border: '1px solid #EF9F27', borderRadius: 8, padding: '1rem', marginBottom: '1.25rem' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: S.amber, marginBottom: 6 }}>
            ⚠ {proximosManual.length} arriendo{proximosManual.length !== 1 ? 's' : ''} vence{proximosManual.length === 1 ? '' : 'n'} en los próximos 7 días
          </div>
          {proximosManual.map(v => (
            <div key={v.id} style={{ fontSize: 12, color: S.amber }}>
              {v.campos?.nombre} — {new Date(v.fecha_vencimiento + 'T12:00:00').toLocaleDateString('es-AR')}
              {v.monto_total ? ` · $${v.monto_total.toLocaleString('es-AR')}` : ''}
            </div>
          ))}
        </div>
      )}

      {campos.filter(c => c.arrendamiento_tn_ha).map(campo => {
        const vencsCampo = vencimientos.filter(v => v.campo_id === campo.id)
        return (
          <div key={campo.id} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{campo.nombre}</div>
                <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>
                  {campo.propietario} · {campo.superficie_ha} ha · {campo.arrendamiento_tn_ha} tn soja/ha/año
                  {campo.dia_vencimiento_arriendo ? ` · vence día ${campo.dia_vencimiento_arriendo} · ${campo.forma_pago_arriendo}` : ` · ${campo.forma_pago_arriendo}`}
                </div>
              </div>
              <button onClick={() => setShowForm(showForm === campo.id ? null : campo.id)}
                style={{ padding: '6px 12px', fontSize: 12, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer' }}>
                + Vencimiento
              </button>
            </div>

            {showForm === campo.id && (
              <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem', marginBottom: '1rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 10 }}>
                  <div><Label>Fecha vencimiento *</Label><input type="date" value={formVenc.fecha_vencimiento} onChange={e => setFormVenc({...formVenc, fecha_vencimiento: e.target.value})} style={inputStyle} /></div>
                  <div><Label>tn/ha</Label><input type="number" value={formVenc.tn_ha} onChange={e => setFormVenc({...formVenc, tn_ha: e.target.value})} style={inputStyle} placeholder={String(campo.arrendamiento_tn_ha || '')} /></div>
                  <div><Label>Observaciones</Label><input type="text" value={formVenc.observaciones} onChange={e => setFormVenc({...formVenc, observaciones: e.target.value})} style={inputStyle} /></div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => guardarVencimiento(campo.id)} disabled={guardando} style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Guardar'}</button>
                  <button onClick={() => setShowForm(null)} style={{ padding: '7px 14px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                </div>
              </div>
            )}

            {vencsCampo.length === 0
              ? <div style={{ fontSize: 13, color: S.hint }}>Sin vencimientos cargados.</div>
              : vencsCampo.map(v => {
                const isPagoAbierto = pagoAbierto === v.id
                const totalPagos = formPago.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
                return (
                  <div key={v.id} style={{ borderTop: `1px solid ${S.border}`, paddingTop: '1rem', marginTop: '1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>
                          {new Date(v.fecha_vencimiento + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })}
                        </div>
                        <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>
                          {v.tn_ha} tn/ha · ${v.precio_pizarra?.toLocaleString('es-AR')}/tn
                          {v.monto_total ? ` · Total: $${v.monto_total.toLocaleString('es-AR')}` : ''}
                          {v.observaciones ? ` · ${v.observaciones}` : ''}
                        </div>
                        {v.estado === 'pagado' && (() => { const per = periodoArriendo(v, campo); const t = textoPeriodoArriendo(per.desde, per.meses); return t ? <div style={{ fontSize: 12, color: S.green, marginTop: 2, fontWeight: 600 }}>📅 {per.meses > 1 ? 'Meses pagados' : 'Mes pagado'}: {t}</div> : null })()}
                      </div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        {v.estado === 'pagado'
                          ? <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                              <span style={{ padding: '3px 10px', borderRadius: 4, background: S.greenLight, color: S.green, fontSize: 12, fontWeight: 600 }}>✓ Pagado {v.pagado_en ? new Date(v.pagado_en + 'T12:00:00').toLocaleDateString('es-AR') : ''}</span>
                              {v.pagos_detalle && <button onClick={() => generarReciboArriendo(v, campo, v.pagos_detalle)}
                                style={{ padding: '3px 10px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer', fontWeight: 600 }}>🖨️ Recibo</button>}
                            </div>
                          : <button onClick={() => { setPagoAbierto(isPagoAbierto ? null : v.id); setFormPago({ fecha: hoyLocal(), precio_pizarra: '', meses: MESES_POR_FORMA[campo?.forma_pago_arriendo] || 1, desde: (v.fecha_vencimiento || hoyLocal()).slice(0, 7), pagos: [{ ...PAGO_INIT_ARR, monto: '' }] }) }}
                              style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                              💳 Registrar pago
                            </button>
                        }
                        <button onClick={async () => {
                          // Una retención ya depositada (VEP pagado) no se puede deshacer desde acá.
                          const { data: retsV } = await supabase.from('retenciones').select('id, estado').eq('vencimiento_arriendo_id', v.id)
                          if ((retsV || []).some(r => r.estado === 'depositada')) { alert('Este arriendo tiene una retención que ya se depositó (VEP pagado). Primero deshacé ese depósito en Comercial → Retenciones a depositar.'); return }
                          if (!confirm('¿Eliminar? Si estaba pagado, se revertirá la caja y los cheques.')) return
                          await supabase.from('retenciones').delete().eq('vencimiento_arriendo_id', v.id).eq('estado', 'a_depositar')
                          const idsOf = [...new Set([...(v.caja_oficial_ids || []), v.caja_oficial_id].filter(Boolean))]
                          const idsPar = [...new Set([...(v.caja_paralela_ids || []), v.caja_paralela_id].filter(Boolean))]
                          for (const id of idsOf) {
                            await supabase.from('cheques').delete().eq('caja_oficial_id', id).eq('tipo', 'emitido')
                            await supabase.from('caja_oficial').delete().eq('id', id)
                          }
                          for (const id of idsPar) await supabase.from('caja_paralela').delete().eq('id', id)
                          await supabase.from('vencimientos_arriendo').delete().eq('id', v.id)
                          cargarVencimientos()
                        }}
                          style={{ padding: '4px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                      </div>
                    </div>

                    {/* Formulario de pago */}
                    {isPagoAbierto && (
                      <div style={{ background: S.greenLight, border: `1px solid ${S.green}`, borderRadius: 8, padding: '1rem', marginTop: '1rem' }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: S.green, marginBottom: '1rem' }}>
                          Pago arriendo — {campo.nombre} · {campo.arrendamiento_tn_ha} tn/ha/año · {campo.superficie_ha} ha
                        </div>
                        {/* Meses + Precio pizarra */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 12 }}>
                          <div>
                            <Label>Meses a pagar</Label>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                              {[1,2,3,4,6,12].map(m => (
                                <button key={m} onClick={() => {
                                  const pp = parseFloat(formPago.precio_pizarra) || 0
                                  const tnMes = (campo.arrendamiento_tn_ha || 0) / 12
                                  const sup = campo.superficie_ha || 0
                                  const monto = pp && tnMes && sup ? String(Math.round(pp * tnMes * m * sup)) : ''
                                  setFormPago({...formPago, meses: m, pagos: formPago.pagos.map((p, i) => i === 0 ? {...p, monto} : p)})
                                }}
                                  style={{ padding: '5px 10px', fontSize: 12, fontWeight: 600, borderRadius: 6, cursor: 'pointer', border: `1px solid ${formPago.meses === m ? S.accent : S.border}`, background: formPago.meses === m ? S.accentLight : S.surface, color: formPago.meses === m ? S.accent : S.muted }}>
                                  {m === 1 ? '1 mes' : m === 12 ? '1 año' : `${m} meses`}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div>
                            <Label>Precio pizarra Rosario $/tn</Label>
                            <input type="number" value={formPago.precio_pizarra} onChange={e => {
                              const pp = e.target.value
                              const meses = formPago.meses || 1
                              const tnMes = (campo.arrendamiento_tn_ha || 0) / 12
                              const sup = campo.superficie_ha || 0
                              const monto = pp && tnMes && sup ? String(Math.round(parseFloat(pp) * tnMes * meses * sup)) : ''
                              setFormPago({...formPago, precio_pizarra: pp, pagos: formPago.pagos.map((p, i) => i === 0 ? {...p, monto} : p)})
                            }} style={inputStyle} placeholder="ej. 380000" />
                          </div>
                          <div>
                            <Label>Monto calculado</Label>
                            <div style={{ padding: '9px 12px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 14, fontFamily: 'monospace', fontWeight: 700, background: S.surface, color: S.green }}>
                              {formPago.precio_pizarra && formPago.meses && campo.arrendamiento_tn_ha && campo.superficie_ha
                                ? `$${Math.round(parseFloat(formPago.precio_pizarra) * (campo.arrendamiento_tn_ha / 12) * formPago.meses * campo.superficie_ha).toLocaleString('es-AR')}`
                                : '—'}
                            </div>
                            {formPago.meses && campo.arrendamiento_tn_ha && (
                              <div style={{ fontSize: 10, color: S.muted, marginTop: 3 }}>
                                {(campo.arrendamiento_tn_ha / 12 * formPago.meses).toFixed(2)} tn/ha × {campo.superficie_ha} ha
                              </div>
                            )}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 10 }}>
                          <div>
                            <Label>Fecha de pago</Label>
                            <input type="date" value={formPago.fecha} onChange={e => setFormPago({...formPago, fecha: e.target.value})} style={{ ...inputStyle, maxWidth: 200 }} />
                          </div>
                          <div>
                            <Label>{(formPago.meses || 1) > 1 ? 'Primer mes que se paga' : 'Mes que se paga'}</Label>
                            <input type="month" value={formPago.desde || ''} onChange={e => setFormPago({...formPago, desde: e.target.value})} style={{ ...inputStyle, maxWidth: 200 }} />
                          </div>
                          {formPago.desde && (
                            <div style={{ fontSize: 12, color: S.green, fontWeight: 600, paddingBottom: 9 }}>
                              📅 En el recibo: {textoPeriodoArriendo(formPago.desde, formPago.meses || 1)}
                            </div>
                          )}
                        </div>
                        <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>Formas de pago</div>
                        <ListaPagos pagos={formPago.pagos} onChangePagos={n => setFormPago({...formPago, pagos: n})} chequesCartera={chequesCartera} S={S} soloTerceroSiParalelo
                          opcionesExtra={[{ value: 'retencion', label: '🧾 Retención (ARCA / Rentas)' }, { value: 'descuento', label: '➖ Descuento (ej. gastos de contador a cargo del dueño)' }]} />
                        <div style={{ fontSize: 11, color: S.hint, margin: '-4px 0 10px' }}>
                          Si le retenés Ganancias o le descontás algo (ej. gastos de contador), cargalo como una línea más con "Retención" o "Descuento": el recibo sale por el total del arriendo y en caja solo sale lo que se transfiere.
                        </div>

                        {v.monto_total && (
                          <div style={{ background: Math.abs(v.monto_total - totalPagos) < 0.5 ? S.greenLight : S.amberLight, border: `1px solid ${Math.abs(v.monto_total - totalPagos) < 0.5 ? '#97C459' : '#EF9F27'}`, borderRadius: 6, padding: '8px 12px', fontSize: 13, marginBottom: 10 }}>
                            Total arriendo: <strong>${v.monto_total.toLocaleString('es-AR')}</strong> · Pagos: <strong>${totalPagos.toLocaleString('es-AR')}</strong>
                            {Math.abs(v.monto_total - totalPagos) >= 0.5 && <span style={{ marginLeft: 12, color: S.amber, fontWeight: 600 }}>Diferencia: ${(v.monto_total - totalPagos).toLocaleString('es-AR')}</span>}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button onClick={() => pagarArriendo(v)} disabled={guardandoPago}
                            style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                            {guardandoPago ? 'Registrando...' : '💾 Confirmar pago'}
                          </button>
                          <button onClick={() => setPagoAbierto(null)} style={{ padding: '8px 14px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
          </div>
        )
      })}
      {campos.filter(c => c.arrendamiento_tn_ha).length === 0 && (
        <div style={{ fontSize: 13, color: S.hint, padding: '2rem', textAlign: 'center' }}>No hay campos con arrendamiento configurado. Cargá el tn/ha en la sección Campos.</div>
      )}
    </div>
  )
}


function TabStockAgro({ stock, ingresos, contactos, cargar, usuario, mobile, nav, cotizacionDolar, ordenes = [] }) {
  const [editandoCotiz, setEditandoCotiz] = useState(false)
  const [nuevaCotiz, setNuevaCotiz] = useState(cotizacionDolar)
  const [filtroTipoStock, setFiltroTipoStock] = useState('')
  const [retirandoId, setRetirandoId] = useState(null)
  const [cantidadRetiro, setCantidadRetiro] = useState('')

  async function guardarCotizacion() {
    const valor = parseFloat(nuevaCotiz)
    if (!valor || valor <= 0) { alert('Ingresá un valor válido'); return }
    const { error } = await supabase.from('configuracion').update({ valor: String(valor) }).eq('clave', 'cotizacion_dolar_agro')
    if (error) { alert('Error al guardar: ' + error.message); return }
    setEditandoCotiz(false)
    await cargar()
  }

  // Recibo imprimible de pago de agroquímicos — acepta una compra sola o varias
  // juntas (pago agrupado), y arma un recibo doble (proveedor + empresa).
  async function generarReciboAgro(compraOCompras, pagos, stockRef) {
    const compras = Array.isArray(compraOCompras) ? compraOCompras : [compraOCompras]
    const totalMonto = compras.reduce((s, c) => s + (c.total || 0), 0)
    const proveedor = compras[0]?.proveedor || '—'
    const fecha = compras[0]?.fecha ? new Date(compras[0].fecha + 'T12:00:00').toLocaleDateString('es-AR') : new Date().toLocaleDateString('es-AR')
    const detalle = compras.map(c => `${c.insumo_nombre || 'Agroquímico'} · ${(c.cantidad || 0).toLocaleString('es-AR')} ${c.unidad || ''}`).join(' + ')
    const formaPago = (pagos || []).map(p => p.subtipo_cheque || p.tipo).filter(Boolean).join(' + ') || '—'
    await abrirReciboDoble(supabase, {
      titulo: 'Recibo de pago',
      fecha,
      filas: [
        ['Proveedor', proveedor],
        ['Insumo(s)', detalle],
        ['Forma de pago', formaPago],
      ],
      monto: `$ ${totalMonto.toLocaleString('es-AR')}`,
      colorMonto: '#1E5C2E',
      firmaIzq: 'Recibí conforme',
      firmaDer: 'Ramonda Hnos S.A.',
      etiquetaCopia1: 'Copia — ' + proveedor,
      etiquetaCopia2: 'Copia — Ramonda Hnos S.A.',
    })
  }

  const [tab, setTab] = useState('stock')
  const [showForm, setShowForm] = useState(false)
  const [editandoStock, setEditandoStock] = useState(null)
  // Ajuste por conteo físico: se carga lo que se contó y el motivo; la
  // diferencia queda registrada (antes había que editar el número a mano y
  // no quedaba rastro de por qué cambió).
  const [ajustando, setAjustando] = useState(null) // { id, contado, motivo, obs }
  const [verAjustes, setVerAjustes] = useState(false)
  const [ajustes, setAjustes] = useState([])
  const MOTIVOS_AJUSTE = ['Conteo físico', 'Rotura / derrame', 'Vencido / descarte', 'Préstamo o devolución', 'Error de carga', 'Otro']
  async function cargarAjustes() {
    const { data } = await supabase.from('ajustes_stock_agro').select('*').order('creado_en', { ascending: false }).limit(200)
    setAjustes(data || [])
  }
  useEffect(() => { if (verAjustes) cargarAjustes() }, [verAjustes])
  async function guardarAjuste(s) {
    const contado = parseFloat(String(ajustando?.contado ?? '').replace(',', '.'))
    if (isNaN(contado) || contado < 0) { alert('Poné la cantidad contada'); return }
    const anterior = parseFloat(s.cantidad) || 0
    const diferencia = Math.round((contado - anterior) * 10000) / 10000
    if (diferencia === 0) { setAjustando(null); return }
    if (!confirm(`${s.insumo}: el sistema tiene ${anterior.toLocaleString('es-AR')} ${s.unidad} y contaste ${contado.toLocaleString('es-AR')}.\n\n¿Ajustar ${diferencia > 0 ? '+' : ''}${diferencia.toLocaleString('es-AR')} ${s.unidad} (${ajustando.motivo})?`)) return
    const { error: e1 } = await supabase.from('ajustes_stock_agro').insert({ stock_agro_id: s.id, insumo: s.insumo, cantidad_anterior: anterior, cantidad_nueva: contado, diferencia, motivo: ajustando.motivo, observaciones: ajustando.obs || null, registrado_por: usuario?.id || null })
    if (e1) { alert('No se pudo registrar el ajuste: ' + e1.message); return }
    const { error: e2 } = await supabase.from('stock_agro').update({ cantidad: contado, actualizado_en: new Date().toISOString() }).eq('id', s.id)
    if (e2) { alert('Se registró el ajuste pero no se pudo actualizar el stock: ' + e2.message); return }
    setAjustando(null); cargar(); if (verAjustes) cargarAjustes()
  }
  const [formStock, setFormStock] = useState({ insumo: '', tipo: '', cantidad: '', unidad: 'litros', minimo_stock: '', precio_referencia: '', precio_referencia_usd: '', dosis_chica: false, presentacion_cant: '', presentacion_nombre: '' })
  const [showFormCompra, setShowFormCompra] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [pagarAhora, setPagarAhora] = useState(true)
  const [showPagosPend, setShowPagosPend] = useState(false)
  // Compras pendientes de pago: arranca plegado en un solo renglón (con el
  // total) para que no ocupe media pantalla cuando quedan pendientes viejos.
  const [pendDesplegado, setPendDesplegado] = useState(false)
  const [seleccionadas, setSeleccionadas] = useState([])
  const [formPagoGrupal, setFormPagoGrupal] = useState({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_AGRO }] })
  const [guardandoPago, setGuardandoPago] = useState(false)
  const [chequesCartera, setChequesCartera] = useState([])
  const [preciosPend, setPreciosPend] = useState({})
  const [monedasPend, setMonedasPend] = useState({})
  const [modosPend, setModosPend] = useState({})
  const [ivasPend, setIvasPend] = useState({})
  const ivaSugeridoAgro = c => { const it = stock.find(x => x.id === c.insumo_id); return it?.iva_pct != null ? it.iva_pct : (['Semilla', 'Fertilizante'].includes(it?.tipo) ? 10.5 : 21) }
  const [formCompra, setFormCompra] = useBorrador('agro-compra-form', {
    agroquimico_id: '', iva_pct: '', insumo_nombre: '', cantidad: '', precio_unitario: '', precio_unitario_usd: '', total: '',
    fecha: hoyLocal(), proveedor: '',
    domicilio: '', localidad: '', cuit: '', iva: '', cbu: '',
    numero_factura: '', numero_remito: '', observaciones: '', pagos: [{ ...PAGO_INIT_AGRO }], retirado: true,
  })

  const TIPOS = ['Herbicida', 'Fungicida', 'Insecticida', 'Curasemilla', 'Fertilizante', 'Coadyuvante', 'Semilla', 'Silobolsa', 'Otro']
  const UNIDADES = ['litros', 'kg', 'bolsas', 'unidades', 'dosis']

  // ── MODO CELULAR: solo lectura ──
  if (mobile) {
    const CM = { bg: '#1A2E1A', surface: '#243324', surface2: '#2E3F2E', border: '#3A4F3A', text: '#E8F0E8', muted: '#8FA88F', green: '#7EC87E', amber: '#F5C97A', red: '#F09595', mono: "'IBM Plex Mono', monospace", sans: "'IBM Plex Sans', sans-serif" }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: CM.bg, color: CM.text, fontFamily: CM.sans }}>
        <div style={{ background: CM.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${CM.border}` }}>
          <button onClick={() => nav && nav('home')} style={{ background: 'none', border: 'none', color: CM.green, fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>
          <div style={{ fontSize: 15, fontWeight: 600 }}>Stock de insumos</div>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
          <div style={{ fontSize: 12, color: CM.muted, marginBottom: '1rem', padding: '8px 12px', background: CM.surface, borderRadius: 8, border: `1px solid ${CM.border}` }}>
            📋 Solo lectura — los remitos y compras se cargan desde la PC.
          </div>
          {stock.length === 0 && <div style={{ padding: '2rem', textAlign: 'center', color: CM.muted, fontSize: 13 }}>No hay insumos cargados.</div>}
          {stock.map(s => {
            const bajo = (s.cantidad || 0) <= (s.minimo_stock || 0)
            return (
              <div key={s.id} style={{ background: CM.surface, border: `1px solid ${bajo ? CM.red : CM.border}`, borderRadius: 10, padding: '1rem', marginBottom: '.65rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700 }}>{s.insumo}</div>
                    <div style={{ fontSize: 11, color: CM.muted, marginTop: 2 }}>{s.tipo || '—'}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 18, fontWeight: 700, fontFamily: CM.mono, color: bajo ? CM.red : CM.green }}>{(s.cantidad || 0).toLocaleString('es-AR', s.dosis_chica ? {} : { maximumFractionDigits: 1 })}</div>
                    <div style={{ fontSize: 11, color: CM.muted }}>{s.unidad}</div>
                    {bajo && <div style={{ fontSize: 11, color: CM.red, fontWeight: 600 }}>⚠ Bajo mínimo</div>}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  }


  useEffect(() => {
    supabase.from('cheques').select('*').eq('tipo', 'recibido').eq('estado', 'en_cartera').order('fecha_vencimiento', { ascending: true })
      .then(({ data }) => setChequesCartera(data || []))
  }, [])

  async function guardarStock() {
    if (!formStock.insumo) { alert('Ingresá el nombre'); return }
    setGuardando(true)
    const data = { insumo: formStock.insumo, tipo: formStock.tipo || null, cantidad: parseFloat(formStock.cantidad) || 0, unidad: formStock.unidad, minimo_stock: parseFloat(formStock.minimo_stock) || 0, dosis_chica: !!formStock.dosis_chica, kg_semilla_por_unidad: esTipoInsumo(formStock, 'cura') ? (parseFloat(formStock.kg_semilla_por_unidad) || null) : null, presentacion_cant: parseFloat(formStock.presentacion_cant) || null, presentacion_nombre: formStock.presentacion_nombre || null, formulacion: formStock.formulacion || null, actualizado_en: new Date().toISOString() }
    // Si se cargó precio en dólares, el precio en pesos se calcula solo con
    // la cotización del momento — si se cargó directo en pesos, se respeta eso.
    if (formStock.precio_referencia_usd) {
      data.precio_referencia_usd = parseFloat(formStock.precio_referencia_usd)
      data.precio_referencia = Math.round(parseFloat(formStock.precio_referencia_usd) * cotizacionDolar)
    } else if (formStock.precio_referencia) {
      data.precio_referencia = parseFloat(formStock.precio_referencia)
    }
    const { error } = editandoStock
      ? await supabase.from('stock_agro').update(data).eq('id', editandoStock)
      : await supabase.from('stock_agro').insert(data)
    if (error) { alert('Error al guardar: ' + error.message); setGuardando(false); return }
    await cargar()
    setShowForm(false); setEditandoStock(null)
    setFormStock({ insumo: '', tipo: '', cantidad: '', unidad: 'litros', minimo_stock: '', precio_referencia: '', precio_referencia_usd: '', dosis_chica: false, presentacion_cant: '', presentacion_nombre: '' })
    setGuardando(false)
  }

  // IVA: los precios del stock y de las compras se cargan SIN IVA (es el costo
  // real: el IVA se recupera como crédito fiscal). El total de la compra (lo
  // que se paga y queda como deuda) es CON IVA.
  const ivaDefault = item => item?.iva_pct != null ? item.iva_pct : (['Semilla', 'Fertilizante'].includes(item?.tipo) ? 10.5 : 21)
  const factorIva = () => 1 + (parseFloat(formCompra.iva_pct) || 0) / 100
  const totalConIva = (cant, precio, f = factorIva()) => (cant && precio) ? String(Math.round(parseFloat(cant) * parseFloat(precio) * f)) : null

  async function guardarCompra() {
    if (!formCompra.agroquimico_id || !formCompra.cantidad) { alert('Completá insumo y cantidad'); return }
    if (formCompra.numero_remito && !(await confirmarRemitoNuevo(supabase, formCompra.numero_remito, { proveedor: formCompra.proveedor }))) return
    // Si se cargó precio en dólares, el precio unitario en pesos se calcula
    // solo con la cotización de hoy — si se cargó directo en pesos, se respeta eso.
    const precioUnitUsd = formCompra.precio_unitario_usd ? parseFloat(formCompra.precio_unitario_usd) : null
    const precioUnitDesdeUsd = precioUnitUsd ? Math.round(precioUnitUsd * cotizacionDolar) : null
    if (pagarAhora && !formCompra.precio_unitario && !precioUnitDesdeUsd) { alert('Para pagar ahora necesitás ingresar el precio unitario (en pesos o en dólares). Si todavía no llegó la factura, desmarcá "Pagar ahora" y cargá el remito sin precio.'); return }
    const cantidad = parseFloat(formCompra.cantidad)
    // Una cantidad muy grande de una sola vez suele ser un typo con algún
    // cero de más (nos pasó con una compra de semillas) — no bloquea, solo
    // pide confirmar antes de seguir.
    if (cantidad > 500000 && !confirm(`${cantidad.toLocaleString('es-AR')} es una cantidad muy grande para una sola compra — ¿es correcto, o se pasó algún cero de más?`)) return
    const precioUnit = precioUnitDesdeUsd || (formCompra.precio_unitario ? parseFloat(formCompra.precio_unitario) : null)
    const total = precioUnit ? (formCompra.total ? parseFloat(formCompra.total) : Math.round(cantidad * precioUnit * factorIva())) : null
    const ivaPct = parseFloat(formCompra.iva_pct) || 0
    const neto = total != null ? Math.round(total / (1 + ivaPct / 100) * 100) / 100 : null
    const totalPagos = formCompra.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
    if (pagarAhora && Math.abs(total - totalPagos) > 0.5) { alert(`El total de pagos ($${totalPagos.toLocaleString('es-AR')}) no coincide con el monto ($${total.toLocaleString('es-AR')})`); return }
    setGuardando(true)

    const desc = `Compra ${formCompra.insumo_nombre}${formCompra.proveedor ? ` — ${formCompra.proveedor}` : ''}`

    // La compra se guarda SIEMPRE como pendiente. Si se marcó "Pagar ahora",
    // se paga enseguida con el mismo código que "Pagar" en compras
    // pendientes (pagarComprasPendientes) — un solo lugar de pago para todas
    // las compras. Si el pago falla, la compra queda guardada como pendiente
    // (antes podía quedar plata en caja sin compra, o solo la primera caja
    // vinculada).
    const { data: compraInsertada, error: errIngresoAgro } = await supabase.from('compras_insumos').insert({
      insumo_id: parseInt(formCompra.agroquimico_id), insumo_tipo: 'agro', insumo_nombre: formCompra.insumo_nombre, unidad: formCompra.unidad || null,
      cantidad, precio_unitario: precioUnit, total,
      iva_pct: ivaPct, neto, iva_monto: total != null ? Math.round((total - neto) * 100) / 100 : null,
      precio_unitario_usd: precioUnitUsd, cotizacion_dolar: precioUnitUsd ? cotizacionDolar : null,
      proveedor: formCompra.proveedor || null, domicilio: formCompra.domicilio || null, localidad: formCompra.localidad || null,
      cuit: formCompra.cuit || null, iva: formCompra.iva || null, cbu: formCompra.cbu || null,
      numero_factura: formCompra.numero_factura || null, numero_remito: formCompra.numero_remito?.trim() || null, observaciones: formCompra.observaciones || null,
      // El pago (si se paga ahora) lo registra pagarComprasPendientes más
      // abajo: acá la compra nace pendiente y sin detalle de pago.
      forma_pago: null,
      es_paralelo: false,
      pagos_detalle: null,
      fecha: formCompra.fecha,
      registrado_por: usuario?.id,
      estado_pago: 'pendiente',
      retirado: formCompra.retirado,
    }).select().single()
    if (errIngresoAgro) { alert('Error al guardar la compra: ' + errIngresoAgro.message); setGuardando(false); return }

    // Actualizar stock: la cantidad se suma solo si ya se retiró físicamente.
    // Si se dejó marcado "todavía no lo retiramos", el stock queda igual hasta
    // que se marque como retirado más adelante.
    // El precio de referencia queda como PROMEDIO PONDERADO entre lo que ya
    // había en stock y esta compra nueva — así refleja el costo real de lo
    // que hay guardado, no solo el último precio pagado. El precio real de
    // esta compra puntual queda aparte, en precio_ultima_compra, para poder
    // compararlo y detectar si algo se cargó mal.
    const item = stock.find(s => s.id === parseInt(formCompra.agroquimico_id))
    if (item && formCompra.retirado) {
      const cantidadAnterior = parseFloat(item.cantidad) || 0
      const precioAnterior = parseFloat(item.precio_referencia) || precioUnit
      // Redondeado igual que en las órdenes (medio litro/kg, salvo "dosis
      // chica") — sin esto, una compra cargada con algún decimal de más
      // (ej. un dato de balanza) contamina el stock para siempre, porque
      // después se le va restando y resta arrastra el mismo error.
      const cantidadTotalCruda = cantidadAnterior + cantidad
      const cantidadTotal = item.dosis_chica ? Math.round(cantidadTotalCruda * 10000) / 10000 : Math.round(cantidadTotalCruda * 2) / 2
      const upd = { cantidad: cantidadTotal, actualizado_en: new Date().toISOString() }
      if (precioUnit) {
        upd.precio_referencia = cantidadTotal > 0
          ? Math.round(((cantidadAnterior * precioAnterior) + (cantidad * precioUnit)) / cantidadTotal * 100) / 100
          : precioUnit
        upd.precio_ultima_compra = precioUnit
      }
      // Precio en USD: el de la compra si fue en dólares; si fue en pesos, al
      // dólar de Stock. También como promedio ponderado.
      const usdCompra = precioUnitUsd || (precioUnit && cotizacionDolar ? precioUnit / cotizacionDolar : null)
      if (usdCompra) {
        const usdAnterior = parseFloat(item.precio_referencia_usd) || (precioAnterior && cotizacionDolar ? precioAnterior / cotizacionDolar : usdCompra)
        upd.precio_referencia_usd = cantidadTotal > 0
          ? Math.round(((cantidadAnterior * usdAnterior) + (cantidad * usdCompra)) / cantidadTotal * 10000) / 10000
          : usdCompra
      }
      await supabase.from('stock_agro').update(upd).eq('id', item.id)
    } else if (item && precioUnit) {
      const upd = { precio_ultima_compra: precioUnit, actualizado_en: new Date().toISOString() }
      // Si todavía no se retiró, no hay cantidad nueva sumándose al stock
      // todavía — el promedio ponderado se termina de ajustar recién cuando
      // se marque como retirado (ahí se sabe cuánto entra de verdad).
      if (!item.precio_referencia) upd.precio_referencia = precioUnit
      if (precioUnitUsd) upd.precio_referencia_usd = precioUnitUsd
      else if (!parseFloat(item.precio_referencia_usd) && cotizacionDolar) upd.precio_referencia_usd = Math.round(precioUnit / cotizacionDolar * 10000) / 10000
      await supabase.from('stock_agro').update(upd).eq('id', item.id)
    }

    // Pagar ahora: mismo camino que "Pagar" en compras pendientes (caja,
    // cheques y crédito si hubo). Se guardan todas las cajas del pago.
    let pagoOk = true
    if (pagarAhora && compraInsertada) {
      const { error: errPago } = await pagarComprasPendientes(supabase, {
        seleccionadas: [compraInsertada.id], pendientes: [compraInsertada], precios: {}, facturas: null,
        pagos: formCompra.pagos, fecha: formCompra.fecha, descripcion: desc,
        contactoNombre: formCompra.proveedor || null, registradoPor: usuario?.id,
        categoriaCaja: 'Compra insumos Agricultura',
        creditoEntidad: formCompra.credito_entidad, creditoCuotas: formCompra.credito_cuotas, creditoVencimiento: formCompra.credito_vencimiento,
        creditoEsDolares: formCompra.credito_es_dolares, cotizacionDolarCredito: cotizacionDolar, creditoMontoUsd: formCompra.credito_monto_usd,
      })
      if (errPago) {
        pagoOk = false
        alert('La compra se guardó (y el stock se actualizó), pero el pago no se pudo registrar: ' + errPago.message + '\n\nLa compra quedó PENDIENTE: pagala desde "Pagar" en compras pendientes. Revisá en Caja si llegó a registrarse alguna parte del pago antes de volver a pagar.')
      }
    }

    setShowFormCompra(false)
    setFormCompra({ agroquimico_id: '', iva_pct: '', insumo_nombre: '', cantidad: '', precio_unitario: '', precio_unitario_usd: '', total: '', fecha: hoyLocal(), proveedor: '', domicilio: '', localidad: '', cuit: '', iva: '', cbu: '', numero_factura: '', numero_remito: '', observaciones: '', pagos: [{ ...PAGO_INIT_AGRO }], retirado: true, credito_entidad: '', credito_cuotas: '', credito_vencimiento: '', credito_es_dolares: false, credito_monto_usd: '' })
    setPagarAhora(true)
    setGuardando(false)
    await cargar()
    // Generar recibo si pagó ahora
    if (pagarAhora && pagoOk) {
      generarReciboAgro({ ...formCompra, fecha: formCompra.fecha }, formCompra.pagos, stock)
    }
  }

  const sinPrecio = ingresos.filter(i => !i.precio_unitario || i.precio_unitario === 0)
  const stockBajo = stock.filter(s => s.minimo_stock > 0 && s.cantidad <= s.minimo_stock)

  return (
    <div>
      {/* Banner compras pendientes de pago */}
      {(() => {
        const pendientes = ingresos.filter(i => i.estado_pago === 'pendiente')
        if (pendientes.length === 0) return null
        const montoItem = i => {
          if (i.total) return i.total
          if (!preciosPend[i.id]) return 0
          const valor = parseFloat(preciosPend[i.id])
          const valorEnPesos = monedasPend[i.id] === 'USD' ? valor * cotizacionDolar : valor
          if (modosPend[i.id] === 'total') return Math.round(valorEnPesos)
          if (!i.cantidad) return 0
          return Math.round(i.cantidad * valorEnPesos)
        }
        const totalSel = seleccionadas.reduce((s, id) => { const i = pendientes.find(x => x.id === id); return s + (i ? montoItem(i) : 0) }, 0)
        const totalPagGrupal = formPagoGrupal.pagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0)
        const faltaPrecio = seleccionadas.some(id => { const i = pendientes.find(x => x.id === id); return i && !i.precio_unitario && !preciosPend[id] })

        const actualizarPrecioRefAgro = async (i, precioFinal) => {
          if (!i.insumo_id) return
          const { data: item } = await supabase.from('stock_agro').select('cantidad, precio_referencia').eq('id', i.insumo_id).single()
          // El stock ya incluye esta compra (se sumó al cargarla) — así
          // que lo que había ANTES es el total actual menos esta compra.
          // Eso, valuado al precio promedio viejo, más esta compra al
          // precio nuevo, da el promedio ponderado correcto.
          // Ojo: si de esta compra ya se usó una parte (stock actual menor
          // que lo comprado), lo que queda en stock es todo de esta compra.
          // Antes se dividía el total de la compra por el stock que quedaba
          // (ej. 25 L comprados, 3 L en stock → precio × 8,3).
          const cantidadTotal = parseFloat(item?.cantidad) || 0
          const cantidadEstaCompra = Math.min(parseFloat(i.cantidad) || 0, cantidadTotal)
          const cantidadAnterior = Math.max(0, cantidadTotal - cantidadEstaCompra)
          const precioAnterior = parseFloat(item?.precio_referencia) || precioFinal
          const nuevoPromedio = cantidadTotal > 0
            ? Math.round(((cantidadAnterior * precioAnterior) + (cantidadEstaCompra * precioFinal)) / cantidadTotal * 100) / 100
            : precioFinal
          // También en USD (al dólar de Stock), promedio ponderado.
          const usdCompra = cotizacionDolar ? precioFinal / cotizacionDolar : null
          const usdAnterior = parseFloat(item?.precio_referencia_usd) || (cotizacionDolar ? precioAnterior / cotizacionDolar : usdCompra)
          const nuevoPromUsd = usdCompra == null ? undefined : (cantidadTotal > 0 ? Math.round(((cantidadAnterior * usdAnterior) + (cantidadEstaCompra * usdCompra)) / cantidadTotal * 10000) / 10000 : usdCompra)
          await supabase.from('stock_agro').update({ precio_referencia: nuevoPromedio, precio_ultima_compra: precioFinal, ...(nuevoPromUsd != null ? { precio_referencia_usd: nuevoPromUsd } : {}), actualizado_en: new Date().toISOString() }).eq('id', i.insumo_id)
        }
        // Solo ponerle precio a una compra (ej. llegó la factura de algo que se
        // paga con grano o más adelante) — sin pago, sin caja y sin recibo.
        const sinPrecioSel = seleccionadas.filter(id => { const i = pendientes.find(x => x.id === id); return i && !i.precio_unitario && !i.total })
        async function guardarSoloPrecio() {
          if (!sinPrecioSel.length) { alert('Marcá la compra que no tiene precio y cargale el precio de la factura.'); return }
          if (sinPrecioSel.some(id => !preciosPend[id])) { alert('Falta el precio en alguna de las compras marcadas.'); return }
          setGuardandoPago(true)
          const { error } = await pagarComprasPendientes(supabase, {
            seleccionadas: sinPrecioSel, pendientes, precios: preciosPend, facturas: null,
            monedas: monedasPend, cotizacionDolar, modos: modosPend, ivas: ivasPend, ivaSugerido: ivaSugeridoAgro,
            pagos: [], fecha: hoyLocal(), descripcion: 'Precio compras insumos Agricultura', registradoPor: usuario?.id,
            categoriaCaja: 'Compra insumos Agricultura', actualizarPrecioReferencia: actualizarPrecioRefAgro,
          })
          setGuardandoPago(false)
          if (error) { alert('No se pudo guardar el precio: ' + error.message); return }
          setSeleccionadas([]); setPreciosPend({}); setShowPagosPend(false)
          await cargar()
        }

        async function pagarSeleccionadas() {
          if (seleccionadas.length === 0) { alert('Seleccioná al menos una compra'); return }
          if (faltaPrecio) { alert('Falta cargar el precio de la factura en alguna de las compras seleccionadas.'); return }
          // Se permite dejar el pago en $0 — sirve para fijar el precio de una
          // compra sin sacar plata todavía (se paga después, de a poco).
          if (totalPagGrupal === 0 && !confirm('No cargaste ningún pago — esto solo va a fijar el precio de la compra, dejándola pendiente por el total completo. ¿Es lo que querés?')) return
          // Se permite pagar MENOS que el total (deja el resto pendiente) —
          // solo se bloquea si se carga de más.
          if (totalSel > 0 && totalPagGrupal - totalSel > 0.5) { alert('El total de pagos es mayor que el total de las compras — revisá los montos.'); return }
          setGuardandoPago(true)
          const comprasPagadas = seleccionadas.map(id => {
            const i = ingresos.find(x => x.id === id)
            if (!i) return null
            // Si la compra no tenía precio cargado, usar el que se acaba de
            // definir ahora al pagar — si no, el recibo sale con $0.
            return { ...i, total: montoItem(i) }
          }).filter(Boolean)
          const { error } = await pagarComprasPendientes(supabase, {
            seleccionadas, pendientes, precios: preciosPend, facturas: null,
            monedas: monedasPend, cotizacionDolar, modos: modosPend, ivas: ivasPend, ivaSugerido: ivaSugeridoAgro,
            pagos: formPagoGrupal.pagos, fecha: formPagoGrupal.fecha,
            descripcion: 'Pago compras insumos Agricultura', registradoPor: usuario?.id,
            categoriaCaja: 'Compra insumos Agricultura',
            creditoEntidad: formPagoGrupal.credito_entidad, creditoCuotas: formPagoGrupal.credito_cuotas, creditoVencimiento: formPagoGrupal.credito_vencimiento,
            creditoEsDolares: formPagoGrupal.credito_es_dolares, cotizacionDolarCredito: cotizacionDolar, creditoMontoUsd: formPagoGrupal.credito_monto_usd,
            actualizarPrecioReferencia: actualizarPrecioRefAgro,
          })
          if (error) { alert('Error al registrar el pago: ' + error.message); setGuardandoPago(false); return }
          setSeleccionadas([])
          setShowPagosPend(false)
          setFormPagoGrupal({ fecha: hoyLocal(), pagos: [{ ...PAGO_INIT_AGRO }], credito_entidad: '', credito_cuotas: '', credito_vencimiento: '', credito_es_dolares: false, credito_monto_usd: '' })
          setPreciosPend({})
          setGuardandoPago(false)
          await cargar()
          generarReciboAgro(comprasPagadas, formPagoGrupal.pagos, stock)
        }

        return (
          <div style={{ background: S.amberLight, border: '1px solid #EF9F27', borderRadius: 10, padding: pendDesplegado ? '1.25rem' : '0.6rem 1.25rem', marginBottom: '1.25rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: pendDesplegado ? '1rem' : 0 }}>
              <div onClick={() => { if (pendDesplegado) setShowPagosPend(false); setPendDesplegado(!pendDesplegado) }} title={pendDesplegado ? 'Plegar' : 'Ver las compras pendientes'}
                style={{ fontSize: 13, fontWeight: 700, color: S.amber, cursor: 'pointer', flex: 1, userSelect: 'none' }}>
                <span style={{ display: 'inline-block', width: 14 }}>{pendDesplegado ? '▾' : '▸'}</span>⏳ {pendientes.length} compra{pendientes.length !== 1 ? 's' : ''} pendiente{pendientes.length !== 1 ? 's' : ''} de pago · ${pendientes.reduce((s,i)=>s+(i.total||0),0).toLocaleString('es-AR')}
                {pendientes.some(i => !i.precio_unitario) && <span style={{ color: S.amber, fontWeight: 400 }}> · {pendientes.filter(i=>!i.precio_unitario).length} sin precio todavía</span>}
              </div>
              <button onClick={() => { if (!showPagosPend) setPendDesplegado(true); setShowPagosPend(!showPagosPend) }}
                style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: S.amber, border: `1px solid ${S.amber}`, color: '#fff', borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {showPagosPend ? 'Cerrar' : 'Registrar pago'}
              </button>
            </div>
            {pendDesplegado && <>
            {sinPrecioSel.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                <button onClick={guardarSoloPrecio} disabled={guardandoPago}
                  style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: S.surface, border: `1px solid ${S.amber}`, color: S.amber, borderRadius: 6, cursor: 'pointer' }}>
                  {guardandoPago ? 'Guardando...' : `💾 Guardar solo el precio${sinPrecioSel.length > 1 ? ` (${sinPrecioSel.length})` : ''}`}
                </button>
                <span style={{ fontSize: 11, color: S.muted }}>Sin pagar: la compra sigue pendiente (o a cuenta del contrato, si está vinculada).</span>
              </div>
            )}
            <ChecklistComprasPendientes pendientes={pendientes} seleccionadas={seleccionadas} setSeleccionadas={setSeleccionadas}
              precios={preciosPend} setPrecios={setPreciosPend} S={S} cotizacionDolar={cotizacionDolar} monedas={monedasPend} setMonedas={setMonedasPend} modos={modosPend} setModos={setModosPend}
              ivas={ivasPend} setIvas={setIvasPend} ivaSugerido={ivaSugeridoAgro} />
            {showPagosPend && seleccionadas.length > 0 && (
              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem' }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: '1rem' }}>
                  Pagar {seleccionadas.length} compra{seleccionadas.length !== 1 ? 's' : ''} · <span style={{ fontFamily: 'monospace', color: S.red }}>${totalSel.toLocaleString('es-AR')}</span>
                  {faltaPrecio && <span style={{ display: 'block', fontSize: 11, color: S.amber, fontWeight: 400, marginTop: 4 }}>⚠ Cargá el precio de las compras marcadas arriba antes de pagar</span>}
                </div>
                <div style={{ marginBottom: 10 }}>
                  <Label>Fecha de pago</Label>
                  <input type="date" value={formPagoGrupal.fecha} onChange={e => setFormPagoGrupal({...formPagoGrupal, fecha: e.target.value})} style={{ ...inputStyle, maxWidth: 200 }} />
                </div>
                <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>Formas de pago</div>
                <ListaPagos pagos={formPagoGrupal.pagos} onChangePagos={n => setFormPagoGrupal({...formPagoGrupal, pagos: n})} chequesCartera={chequesCartera} S={S} soloTerceroSiParalelo opcionesExtra={[{ value: 'credito', label: '🏦 Crédito (financiera/banco)' }]} />
                {formPagoGrupal.pagos.some(p => p.tipo === 'credito') && (
                  <div style={{ background: '#F0EAFB', border: '1px solid #9F8ED4', borderRadius: 8, padding: 12, marginBottom: 10 }}>
                    <div style={{ fontSize: 12, color: '#3D1A6B', marginBottom: 8 }}>
                      El proveedor ya cobró (se lo pagó la financiera) — la deuda queda registrada en Créditos, y esta compra queda marcada como pagada.
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                      <div><Label>Entidad (banco/financiera)</Label><input type="text" value={formPagoGrupal.credito_entidad || ''} onChange={e => setFormPagoGrupal({...formPagoGrupal, credito_entidad: e.target.value})} style={inputStyle} placeholder="ej. Banco Macro" /></div>
                      <div><Label>Cant. de cuotas</Label><input type="number" value={formPagoGrupal.credito_cuotas || '1'} onChange={e => setFormPagoGrupal({...formPagoGrupal, credito_cuotas: e.target.value})} style={inputStyle} /></div>
                      <div><Label>Vencimiento (1ra cuota)</Label><input type="date" value={formPagoGrupal.credito_vencimiento || ''} onChange={e => setFormPagoGrupal({...formPagoGrupal, credito_vencimiento: e.target.value})} style={inputStyle} /></div>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, cursor: 'pointer' }}>
                      <input type="checkbox" checked={formPagoGrupal.credito_es_dolares || false} onChange={e => setFormPagoGrupal({...formPagoGrupal, credito_es_dolares: e.target.checked})} />
                      <span style={{ fontSize: 12, color: '#3D1A6B' }}>💵 El crédito es en dólares</span>
                    </label>
                    {formPagoGrupal.credito_es_dolares && (
                      <div style={{ marginTop: 10 }}>
                        <Label>Monto del crédito en US$ (no en pesos)</Label>
                        <input type="number" value={formPagoGrupal.credito_monto_usd || ''} onChange={e => {
                          const usd = e.target.value
                          const pesos = usd && cotizacionDolar ? Math.round(parseFloat(usd) * cotizacionDolar) : ''
                          // El monto en pesos de la fila "Crédito" se calcula solo, a
                          // partir de lo que cargaste acá en dólares — no hace falta
                          // tocar el campo "Monto $" de arriba.
                          const pagos = formPagoGrupal.pagos.map(p => p.tipo === 'credito' ? { ...p, monto: String(pesos) } : p)
                          setFormPagoGrupal({...formPagoGrupal, credito_monto_usd: usd, pagos})
                        }} style={{...inputStyle, maxWidth: 200}} placeholder="ej. 12980.88" />
                        {formPagoGrupal.credito_monto_usd && cotizacionDolar > 0 && (
                          <div style={{ fontSize: 12, color: S.green, marginTop: 4 }}>= ${Math.round(parseFloat(formPagoGrupal.credito_monto_usd) * cotizacionDolar).toLocaleString('es-AR')} (a ${cotizacionDolar.toLocaleString('es-AR')})</div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div style={{ background: Math.abs(totalSel-totalPagGrupal) < 0.5 ? S.greenLight : S.amberLight, border: `1px solid ${Math.abs(totalSel-totalPagGrupal) < 0.5 ? '#97C459' : '#EF9F27'}`, borderRadius: 6, padding: '8px 12px', fontSize: 13, marginBottom: 10 }}>
                  Total: <strong>${totalSel.toLocaleString('es-AR')}</strong> · Pagos: <strong>${totalPagGrupal.toLocaleString('es-AR')}</strong>
                  {Math.abs(totalSel-totalPagGrupal) >= 0.5 && <span style={{ marginLeft: 12, color: S.amber, fontWeight: 600 }}>Diferencia: ${(totalSel-totalPagGrupal).toLocaleString('es-AR')}</span>}
                </div>
                <button onClick={pagarSeleccionadas} disabled={guardandoPago || faltaPrecio}
                  style={{ padding: '8px 20px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: (guardandoPago || faltaPrecio) ? 'default' : 'pointer', opacity: faltaPrecio ? 0.6 : 1 }}>
                  {guardandoPago ? 'Registrando...' : `💾 Pagar ${seleccionadas.length} compra${seleccionadas.length !== 1 ? 's' : ''}`}
                </button>
              </div>
            )}
            </>}
          </div>
        )
      })()}

      {/* Cotización del dólar — usada para traducir los precios en USD a pesos */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#EAF4EC', border: '1px solid #97C459', borderRadius: 8, padding: '8px 14px', marginBottom: '1rem' }}>
        <span style={{ fontSize: 13 }}>💵 Cotización del dólar (Agricultura):</span>
        {editandoCotiz ? (
          <>
            <input type="number" value={nuevaCotiz} onChange={e => setNuevaCotiz(e.target.value)}
              style={{ width: 100, padding: '4px 8px', border: '1px solid #97C459', borderRadius: 5, fontSize: 13, fontFamily: 'monospace' }} autoFocus />
            <button onClick={guardarCotizacion} style={{ padding: '4px 10px', fontSize: 12, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 5, cursor: 'pointer' }}>Guardar</button>
            <button onClick={() => { setEditandoCotiz(false); setNuevaCotiz(cotizacionDolar) }} style={{ padding: '4px 10px', fontSize: 12, background: 'transparent', border: '1px solid #97C459', color: S.green, borderRadius: 5, cursor: 'pointer' }}>Cancelar</button>
          </>
        ) : (
          <>
            <strong style={{ fontFamily: 'monospace', fontSize: 14 }}>${cotizacionDolar?.toLocaleString('es-AR')}</strong>
            <button onClick={() => { setNuevaCotiz(cotizacionDolar); setEditandoCotiz(true) }} style={{ padding: '3px 10px', fontSize: 11, background: 'transparent', border: '1px solid #97C459', color: S.green, borderRadius: 5, cursor: 'pointer' }}>Actualizar</button>
          </>
        )}
      </div>

      {/* Tabs internos */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', gap: 4 }}>
          {[{ key: 'stock', label: 'Stock' }, { key: 'historial', label: 'Historial de compras' }].map(t => (
            <button key={t.key} onClick={() => setTab(t.key)}
              style={{ padding: '7px 14px', fontSize: 13, fontWeight: tab === t.key ? 600 : 400, cursor: 'pointer', color: tab === t.key ? S.accent : S.muted, background: tab === t.key ? S.accentLight : 'transparent', border: `1px solid ${tab === t.key ? S.accent : S.border}`, borderRadius: 6, fontFamily: "'IBM Plex Sans', sans-serif" }}>
              {t.label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => { setShowFormCompra(!showFormCompra); setShowForm(false) }}
            style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
            + Registrar compra
          </button>
          <button onClick={() => { setShowForm(!showForm); setShowFormCompra(false); setEditandoStock(null); setFormStock({ insumo: '', tipo: '', cantidad: '', unidad: 'litros', minimo_stock: '', precio_referencia: '', precio_referencia_usd: '', dosis_chica: false, presentacion_cant: '', presentacion_nombre: '' }) }}
            style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
            + Nuevo insumo
          </button>
        </div>
      </div>

      {/* Banner sin precio */}
      {sinPrecio.length > 0 && (
        <div style={{ background: S.amberLight, border: '1px solid #EF9F27', borderRadius: 8, padding: '1rem', marginBottom: '1rem', fontSize: 13, color: S.amber }}>
          ⚠ {sinPrecio.length} remito{sinPrecio.length !== 1 ? 's' : ''} sin precio todavía — cargalo cuando llegue la factura, en "Registrar pago" más arriba
        </div>
      )}

      {/* Stock bajo */}
      {stockBajo.length > 0 && (
        <div style={{ background: S.redLight, border: '1px solid #F09595', borderRadius: 8, padding: '1rem', marginBottom: '1rem' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: S.red, marginBottom: 4 }}>⚠ Stock bajo</div>
          {stockBajo.map(s => <div key={s.id} style={{ fontSize: 12, color: S.red }}>{s.insumo}: {s.cantidad} {s.unidad} (mínimo: {s.minimo_stock})</div>)}
        </div>
      )}

      {/* Form nuevo insumo */}
      {showForm && (
        <Card titulo={editandoStock ? 'Editar insumo' : 'Nuevo insumo'}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '1rem', marginBottom: '1rem' }}>
            <div><Label>Nombre *</Label><input type="text" value={formStock.insumo} onChange={e => setFormStock({...formStock, insumo: e.target.value})} style={inputStyle} /></div>
            <div><Label>Tipo</Label><select value={formStock.tipo} onChange={e => setFormStock({...formStock, tipo: e.target.value})} style={inputStyle}><option value="">— Seleccioná —</option>{TIPOS.map(t => <option key={t}>{t}</option>)}</select></div>
            <div><Label>Unidad</Label><select value={formStock.unidad} onChange={e => setFormStock({...formStock, unidad: e.target.value})} style={inputStyle}>{UNIDADES.map(u => <option key={u}>{u}</option>)}</select></div>
            <div><Label>Cantidad inicial</Label><input type="number" value={formStock.cantidad} onChange={e => setFormStock({...formStock, cantidad: e.target.value})} style={inputStyle} /></div>
            <div><Label>Precio en USD sin IVA (si aplica)</Label><input type="number" value={formStock.precio_referencia_usd} onChange={e => setFormStock({...formStock, precio_referencia_usd: e.target.value})} placeholder="ej. 8.5" style={{...inputStyle, borderColor: '#97C459'}} /></div>
            <div><Label>Precio en $ sin IVA {formStock.precio_referencia_usd ? '(calculado)' : ''}</Label><input type="number" value={formStock.precio_referencia_usd ? Math.round(parseFloat(formStock.precio_referencia_usd) * cotizacionDolar) : formStock.precio_referencia} onChange={e => setFormStock({...formStock, precio_referencia: e.target.value})} disabled={!!formStock.precio_referencia_usd} style={{...inputStyle, background: formStock.precio_referencia_usd ? S.bg : '#fff'}} /></div>
            <div><Label>Stock mínimo alerta</Label><input type="number" value={formStock.minimo_stock} onChange={e => setFormStock({...formStock, minimo_stock: e.target.value})} style={inputStyle} /></div>
            <div><Label>Presentación</Label>
              <div style={{ display: 'flex', gap: 6 }}>
                <select value={formStock.presentacion_nombre} onChange={e => setFormStock({...formStock, presentacion_nombre: e.target.value})} style={{ ...inputStyle, flex: 1 }}>
                  <option value="">—</option>{['bidón', 'bolsa', 'bolsón', 'caja', 'envase'].map(x => <option key={x}>{x}</option>)}
                </select>
                <input type="number" value={formStock.presentacion_cant} onChange={e => setFormStock({...formStock, presentacion_cant: e.target.value})} placeholder={`${formStock.unidad === 'kg' ? 'kg' : 'L'} c/u`} style={{ ...inputStyle, width: 80 }} />
              </div>
            </div>
            {['Herbicida', 'Insecticida', 'Fungicida', 'Coadyuvante', 'Otro'].includes(formStock.tipo) && (
              <div><Label>Formulación (orden de carga)</Label>
                <select value={formStock.formulacion || ''} onChange={e => setFormStock({...formStock, formulacion: e.target.value})} style={inputStyle}>
                  <option value="">Automática ({FORMULACIONES.find(f => f.id === adivinarFormulacion(formStock))?.nombre})</option>
                  {FORMULACIONES.map(f => <option key={f.id} value={f.id}>{f.paso}º · {f.nombre}</option>)}
                </select>
              </div>
            )}
          </div>
          {esTipoInsumo(formStock, 'cura') && (
            <div style={{ background: S.greenLight, border: '1px solid #97C459', borderRadius: 8, padding: '10px 12px', marginBottom: '1rem' }}>
              <Label>Kg de semilla que trata cada {formStock.unidad === 'dosis' ? 'dosis' : (formStock.unidad || 'unidad').replace(/s$/, '')}</Label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <input type="number" value={formStock.kg_semilla_por_unidad || ''} onChange={e => setFormStock({...formStock, kg_semilla_por_unidad: e.target.value})} placeholder="ej. 50" style={{ ...inputStyle, maxWidth: 140 }} />
                <span style={{ fontSize: 12, color: S.muted }}>
                  Ej.: caja de 60 dosis para 3.000 kg → unidad <strong>dosis</strong> y <strong>50</strong> kg por dosis. Con esto se agrega solo en las órdenes de siembra según los kg de semilla.
                </span>
              </div>
            </div>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '1rem', fontSize: 13, color: S.text, cursor: 'pointer', background: S.bg, border: `1px solid ${S.border}`, borderRadius: 6, padding: '8px 12px', width: 'fit-content' }}>
            <input type="checkbox" checked={!!formStock.dosis_chica} onChange={e => setFormStock({...formStock, dosis_chica: e.target.checked})} />
            Se usa en dosis chicas — no redondear al medio {formStock.unidad === 'kg' ? 'kg' : 'litro'} en las órdenes
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={guardarStock} disabled={guardando} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Guardar'}</button>
            <button onClick={() => { setShowForm(false); setEditandoStock(null) }} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </Card>
      )}

      {/* Form registrar compra */}
      {showFormCompra && (
        <Card titulo="Registrar compra">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
            <div>
              <Label>Insumo *</Label>
              <select value={formCompra.agroquimico_id} onChange={e => {
                const item = stock.find(s => s.id === parseInt(e.target.value))
                const ivaN = ivaDefault(item)
                setFormCompra({...formCompra, agroquimico_id: e.target.value, insumo_nombre: item?.insumo || '', unidad: item?.unidad || '', iva_pct: String(ivaN), total: totalConIva(formCompra.cantidad, formCompra.precio_unitario, 1 + ivaN / 100) || formCompra.total})
              }} style={inputStyle}>
                <option value="">— Seleccioná —</option>
                {stock.map(s => <option key={s.id} value={s.id}>{s.insumo} ({s.unidad})</option>)}
              </select>
            </div>
            <div><Label>Cantidad</Label><input type="number" value={formCompra.cantidad} onChange={e => { const c = e.target.value; const t = totalConIva(c, formCompra.precio_unitario) || formCompra.total; setFormCompra({...formCompra, cantidad: c, total: t}) }} style={inputStyle} /></div>
            <div><Label>Precio en USD sin IVA (opcional)</Label><input type="number" value={formCompra.precio_unitario_usd} onChange={e => {
              const pu = e.target.value
              const puArs = pu ? String(Math.round(parseFloat(pu) * cotizacionDolar)) : ''
              const t = totalConIva(formCompra.cantidad, puArs) || formCompra.total
              setFormCompra({...formCompra, precio_unitario_usd: pu, precio_unitario: puArs || formCompra.precio_unitario, total: t})
            }} placeholder="ej. 8.5" style={{...inputStyle, borderColor: '#97C459'}} /></div>
            <div><Label>Precio unitario $ sin IVA {formCompra.precio_unitario_usd ? '(calculado)' : (!pagarAhora && <span style={{ fontWeight: 400, textTransform: 'none', color: S.hint }}>(opcional, si aún no llegó la factura)</span>)}</Label><input type="number" value={formCompra.precio_unitario} disabled={!!formCompra.precio_unitario_usd} onChange={e => { const p = e.target.value; const t = totalConIva(formCompra.cantidad, p) || formCompra.total; setFormCompra({...formCompra, precio_unitario: p, total: t}) }} style={{...inputStyle, background: formCompra.precio_unitario_usd ? S.bg : '#fff'}} placeholder={pagarAhora ? '' : 'se puede cargar después, al pagar'} /></div>
            <div><Label>IVA %</Label>
              <select value={formCompra.iva_pct} onChange={e => { const f = 1 + (parseFloat(e.target.value) || 0) / 100; setFormCompra({ ...formCompra, iva_pct: e.target.value, total: totalConIva(formCompra.cantidad, formCompra.precio_unitario, f) || formCompra.total }) }} style={inputStyle}>
                <option value="">—</option><option value="21">21%</option><option value="10.5">10,5%</option><option value="27">27%</option><option value="0">Sin IVA (exento / monotributo)</option>
              </select>
            </div>
            <div><Label>Total con IVA $</Label><input type="number" value={formCompra.total} onChange={e => setFormCompra({...formCompra, total: e.target.value})} style={inputStyle} />
              {formCompra.total && parseFloat(formCompra.iva_pct) > 0 && (() => { const t = parseFloat(formCompra.total) || 0; const ne = t / (1 + parseFloat(formCompra.iva_pct) / 100); return <div style={{ fontSize: 10, color: S.muted, marginTop: 3 }}>Neto ${Math.round(ne).toLocaleString('es-AR')} + IVA ${Math.round(t - ne).toLocaleString('es-AR')}</div> })()}
            </div>
            <div><Label>Fecha</Label><input type="date" value={formCompra.fecha} onChange={e => setFormCompra({...formCompra, fecha: e.target.value})} style={inputStyle} /></div>
            <div><Label>N° Remito</Label><input type="text" value={formCompra.numero_remito || ''} onChange={e => setFormCompra({...formCompra, numero_remito: e.target.value})} placeholder="el del papel de la entrega" style={inputStyle} /></div>
            <div><Label>N° Factura</Label><input type="text" value={formCompra.numero_factura} onChange={e => setFormCompra({...formCompra, numero_factura: e.target.value})} placeholder={pagarAhora ? '' : 'si ya llegó'} style={inputStyle} /></div>
          </div>

          {/* Datos proveedor */}
          <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '12px', marginBottom: '1rem' }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 10 }}>Proveedor (para el recibo)</div>
            <div style={{ marginBottom: 10 }}>
              <Label>Seleccionar de contactos</Label>
              <SelectBuscable onChange={e => { const ct = contactos.find(c => String(c.id) === e.target.value); if (ct) setFormCompra({...formCompra, proveedor: ct.nombre, cuit: ct.cuit || '', localidad: ct.localidad || '', iva: ct.iva || '', cbu: ct.cbu || ''}) }} style={inputStyle} defaultValue="">
                <option value="">— Seleccionar contacto —</option>
                {contactos.map(c => <option key={c.id} value={c.id}>{c.nombre}{c.cuit ? ` · ${c.cuit}` : ''}</option>)}
              </SelectBuscable>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              <div>
                <Label>Proveedor</Label>
                <SelectBuscable value={formCompra.proveedor} onChange={e => setFormCompra({...formCompra, proveedor: e.target.value})} style={inputStyle}>
                  <option value="">— Seleccioná —</option>
                  {contactos.map(c => <option key={c.id} value={c.nombre}>{c.nombre}{c.cuit ? ` · ${c.cuit}` : ''}</option>)}
                </SelectBuscable>
                <div style={{ fontSize: 11, color: S.hint, marginTop: 4 }}>¿No aparece? Primero hay que cargarlo en Contactos.</div>
              </div>
              <div><Label>Localidad</Label><input type="text" value={formCompra.localidad} onChange={e => setFormCompra({...formCompra, localidad: e.target.value})} style={inputStyle} /></div>
              <div><Label>CUIT</Label><input type="text" value={formCompra.cuit} onChange={e => setFormCompra({...formCompra, cuit: e.target.value})} style={inputStyle} /></div>
              <div><Label>Condición IVA</Label><input type="text" value={formCompra.iva} onChange={e => setFormCompra({...formCompra, iva: e.target.value})} style={inputStyle} /></div>
              <div><Label>CBU</Label><input type="text" value={formCompra.cbu} onChange={e => setFormCompra({...formCompra, cbu: e.target.value})} style={inputStyle} /></div>
            </div>
          </div>

          {/* Toggle pagar ahora / pendiente */}
          <div style={{ display: 'flex', gap: 10, marginBottom: '1rem', alignItems: 'center' }}>
            <div style={{ fontSize: 13, color: S.muted }}>Pago:</div>
            {[{ v: true, l: '💳 Pagar ahora' }, { v: false, l: '⏳ Dejar pendiente' }].map(opt => (
              <button key={String(opt.v)} onClick={() => setPagarAhora(opt.v)}
                style={{ padding: '7px 16px', fontSize: 12, fontWeight: 600, borderRadius: 6, cursor: 'pointer', border: `1px solid ${pagarAhora === opt.v ? S.accent : S.border}`, background: pagarAhora === opt.v ? S.accentLight : 'transparent', color: pagarAhora === opt.v ? S.accent : S.muted }}>
                {opt.l}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '1rem' }}>
            <input type="checkbox" id="agro_no_retirado" checked={!formCompra.retirado} onChange={e => setFormCompra({...formCompra, retirado: !e.target.checked})} />
            <label htmlFor="agro_no_retirado" style={{ fontSize: 13, cursor: 'pointer' }}>
              Todavía no lo retiramos (no suma al stock hasta que se marque como retirado)
            </label>
          </div>

          {/* Formas de pago */}
          {pagarAhora && <div style={{ marginBottom: '1rem' }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 10 }}>Formas de pago</div>
            <ListaPagos pagos={formCompra.pagos} onChangePagos={n => setFormCompra({...formCompra, pagos: n})} chequesCartera={chequesCartera} S={S} soloTerceroSiParalelo opcionesExtra={[{ value: 'credito', label: '🏦 Crédito (financiera/banco)' }]} />
            {formCompra.pagos.some(p => p.tipo === 'credito') && (
              <div style={{ background: '#F0EAFB', border: '1px solid #9F8ED4', borderRadius: 8, padding: 12, marginBottom: '1rem' }}>
                <div style={{ fontSize: 12, color: '#3D1A6B', marginBottom: 8 }}>
                  El proveedor ya cobró (se lo pagó la financiera) — la deuda queda registrada en Créditos, a nombre de esta entidad, y esta compra queda marcada como pagada.
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                  <div><Label>Entidad (banco/financiera)</Label><input type="text" value={formCompra.credito_entidad || ''} onChange={e => setFormCompra({...formCompra, credito_entidad: e.target.value})} style={inputStyle} placeholder="ej. Banco Galicia" /></div>
                  <div><Label>Cant. de cuotas</Label><input type="number" value={formCompra.credito_cuotas || '1'} onChange={e => setFormCompra({...formCompra, credito_cuotas: e.target.value})} style={inputStyle} /></div>
                  <div><Label>Vencimiento (1ra cuota)</Label><input type="date" value={formCompra.credito_vencimiento || ''} onChange={e => setFormCompra({...formCompra, credito_vencimiento: e.target.value})} style={inputStyle} /></div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, cursor: 'pointer' }}>
                  <input type="checkbox" checked={formCompra.credito_es_dolares || false} onChange={e => setFormCompra({...formCompra, credito_es_dolares: e.target.checked})} />
                  <span style={{ fontSize: 12, color: '#3D1A6B' }}>💵 El crédito es en dólares</span>
                </label>
                {formCompra.credito_es_dolares && (
                  <div style={{ marginTop: 10 }}>
                    <Label>Monto del crédito en US$ (no en pesos)</Label>
                    <input type="number" value={formCompra.credito_monto_usd || ''} onChange={e => {
                      const usd = e.target.value
                      const pesos = usd && cotizacionDolar ? Math.round(parseFloat(usd) * cotizacionDolar) : ''
                      const pagos = formCompra.pagos.map(p => p.tipo === 'credito' ? { ...p, monto: String(pesos) } : p)
                      setFormCompra({...formCompra, credito_monto_usd: usd, pagos})
                    }} style={{...inputStyle, maxWidth: 200}} placeholder="ej. 12980.88" />
                    {formCompra.credito_monto_usd && cotizacionDolar > 0 && (
                      <div style={{ fontSize: 12, color: S.green, marginTop: 4 }}>= ${Math.round(parseFloat(formCompra.credito_monto_usd) * cotizacionDolar).toLocaleString('es-AR')} (a ${cotizacionDolar.toLocaleString('es-AR')})</div>
                    )}
                  </div>
                )}
              </div>
            )}

            {formCompra.total && (() => {
              const tp = formCompra.pagos.reduce((s,p) => s + (parseFloat(p.monto)||0), 0)
              const t = parseFloat(formCompra.total) || 0
              const dif = t - tp
              return (
                <div style={{ background: Math.abs(dif) < 0.5 ? S.greenLight : S.amberLight, border: `1px solid ${Math.abs(dif) < 0.5 ? '#97C459' : '#EF9F27'}`, borderRadius: 6, padding: '8px 12px', fontSize: 13 }}>
                  Total: <strong>${t.toLocaleString('es-AR')}</strong> · Pagos: <strong>${tp.toLocaleString('es-AR')}</strong>
                  {Math.abs(dif) >= 0.5 && <span style={{ marginLeft: 12, color: S.amber, fontWeight: 600 }}>Diferencia: ${dif.toLocaleString('es-AR')}</span>}
                </div>
              )
            })()}
          </div>}

          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={guardarCompra} disabled={guardando} style={{ padding: '8px 20px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : '💾 Guardar compra'}</button>
            <button onClick={() => setShowFormCompra(false)} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </Card>
      )}

      {/* TAB STOCK */}
      {tab === 'stock' && (
        <div>
          <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
            <select value={filtroTipoStock} onChange={e => setFiltroTipoStock(e.target.value)}
              style={{ padding: '6px 10px', fontSize: 12, border: `1px solid ${S.border}`, borderRadius: 6, background: S.surface, color: filtroTipoStock ? S.accent : S.muted, fontWeight: filtroTipoStock ? 600 : 400 }}>
              <option value="">Todos los tipos</option>
              {[...new Set(stock.map(s => s.tipo).filter(Boolean))].sort().map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            {filtroTipoStock && <button onClick={() => setFiltroTipoStock('')} style={{ padding: '6px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>✕</button>}
            <button onClick={() => setVerAjustes(!verAjustes)} style={{ marginLeft: 'auto', padding: '6px 10px', fontSize: 11, background: verAjustes ? S.amberLight : 'transparent', border: `1px solid ${verAjustes ? S.amber : S.border}`, color: verAjustes ? S.amber : S.muted, borderRadius: 6, cursor: 'pointer' }}>
              {verAjustes ? 'Ocultar ajustes' : '📋 Historial de ajustes'}
            </button>
          </div>
        {verAjustes && (
          <div style={{ border: `1px solid ${S.amber}`, borderRadius: 8, padding: '10px 12px', marginBottom: 12, background: S.surface }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Ajustes de stock</div>
            {ajustes.length === 0 ? <div style={{ fontSize: 12, color: S.hint }}>Todavía no hay ajustes registrados.</div> : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead><tr>{['Fecha', 'Insumo', 'Antes', 'Contado', 'Diferencia', 'Motivo', 'Obs.'].map(h => <th key={h} style={{ padding: '6px 8px', textAlign: 'left', fontSize: 10, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>)}</tr></thead>
                  <tbody>
                    {ajustes.map(a => (
                      <tr key={a.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{new Date(a.fecha + 'T12:00:00').toLocaleDateString('es-AR')}</td>
                        <td style={{ padding: '6px 8px', fontWeight: 600 }}>{a.insumo}</td>
                        <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{Number(a.cantidad_anterior).toLocaleString('es-AR')}</td>
                        <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{Number(a.cantidad_nueva).toLocaleString('es-AR')}</td>
                        <td style={{ padding: '6px 8px', fontFamily: 'monospace', fontWeight: 700, color: a.diferencia >= 0 ? S.green : S.red }}>{a.diferencia > 0 ? '+' : ''}{Number(a.diferencia).toLocaleString('es-AR')}</td>
                        <td style={{ padding: '6px 8px' }}>{a.motivo}</td>
                        <td style={{ padding: '6px 8px', color: S.muted }}>{a.observaciones || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ background: S.bg }}>
              {['Insumo', 'Tipo', 'Stock', 'Comprometido', 'Libre', 'Unidad', 'Precio s/IVA', 'Mínimo', 'Estado', ''].map(h => (
                <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {stock.filter(s => !filtroTipoStock || s.tipo === filtroTipoStock).length === 0 && <tr><td colSpan={10} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay insumos cargados.</td></tr>}
              {stock.filter(s => !filtroTipoStock || s.tipo === filtroTipoStock).map(s => {
                // Comprometido = lo que piden las órdenes EMITIDAS (todavía sin hacer);
                // Libre = stock − comprometido (lo que realmente queda para órdenes nuevas)
                const ordenesReserva = ordenes.filter(o => o.estado === 'emitida' && (o.productos || []).some(p => String(p.id) === String(s.id) && !p.aporta_contratista))
                const comprometido = ordenesReserva.flatMap(o => o.productos || []).filter(p => String(p.id) === String(s.id) && !p.aporta_contratista).reduce((t, p) => t + (parseFloat(p.total) || 0), 0)
                const libre = (parseFloat(s.cantidad) || 0) - comprometido
                const falta = libre < -0.001
                const bajo = falta || (s.minimo_stock > 0 && libre <= s.minimo_stock)
                return (
                  <React.Fragment key={s.id}>
                  <tr style={{ borderBottom: `1px solid ${S.border}`, background: bajo ? S.redLight : 'transparent' }}>
                    <td style={{ padding: '8px 12px', fontWeight: 600 }}>{s.insumo}</td>
                    <td style={{ padding: '8px 12px' }}>{s.tipo ? <span style={{ padding: '2px 8px', borderRadius: 4, background: S.accentLight, color: S.accent, fontSize: 11 }}>{s.tipo}</span> : '—'}</td>
                    <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 700, color: bajo ? S.red : S.green }}>
                      {s.cantidad?.toLocaleString('es-AR', s.dosis_chica ? {} : { maximumFractionDigits: 1 })}
                      {enPresentaciones(s.cantidad, s) && <div style={{ fontSize: 10, fontWeight: 400, color: S.muted }}>≈ {enPresentaciones(s.cantidad, s)}</div>}
                    </td>
                    <td style={{ padding: '8px 12px', fontFamily: 'monospace', color: comprometido ? S.accent : S.hint }}
                      title={ordenesReserva.map(o => `#${o.id} ${o.campos?.nombre || ''} · ${(o.productos || []).filter(p => String(p.id) === String(s.id)).reduce((t, p) => t + (parseFloat(p.total) || 0), 0).toLocaleString('es-AR')} ${s.unidad}`).join('\n')}>
                      {comprometido ? comprometido.toLocaleString('es-AR', { maximumFractionDigits: 1 }) : '—'}
                      {comprometido > 0 && <div style={{ fontSize: 10, color: S.muted, fontFamily: "'IBM Plex Sans', sans-serif" }}>{ordenesReserva.length} {ordenesReserva.length === 1 ? 'orden' : 'órdenes'} emitida{ordenesReserva.length === 1 ? '' : 's'}</div>}
                    </td>
                    <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 700, fontSize: 14, color: falta ? S.red : bajo ? S.amber : S.green }}>
                      {libre.toLocaleString('es-AR', s.dosis_chica ? {} : { maximumFractionDigits: 1 })}
                      {!falta && enPresentaciones(libre, s) && <div style={{ fontSize: 10, fontWeight: 400, color: S.muted }}>≈ {enPresentaciones(libre, s)}</div>}
                    </td>
                    <td style={{ padding: '8px 12px', color: S.muted }}>{s.unidad}</td>
                    <td style={{ padding: '8px 12px', fontFamily: 'monospace', color: S.muted }}>
                      {s.precio_referencia ? <div>${s.precio_referencia.toLocaleString('es-AR')} <span style={{ fontSize: 10, color: S.hint, fontFamily: "'IBM Plex Sans', sans-serif" }}>prom.</span></div> : '—'}
                      {s.precio_ultima_compra && s.precio_ultima_compra !== s.precio_referencia && (
                        <div style={{ fontSize: 11, color: S.accent }}>última: ${s.precio_ultima_compra.toLocaleString('es-AR')}</div>
                      )}
                      {s.precio_referencia_usd ? <div style={{ fontSize: 11, color: S.green }}>US$ {s.precio_referencia_usd.toLocaleString('es-AR')}</div> : null}
                    </td>
                    <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12, color: S.muted }}>{s.minimo_stock || '—'}</td>
                    <td style={{ padding: '8px 12px' }}>
                      {falta ? <span style={{ padding: '2px 8px', borderRadius: 4, background: S.redLight, color: S.red, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>⚠ No alcanza</span>
                        : bajo ? <span style={{ padding: '2px 8px', borderRadius: 4, background: S.redLight, color: S.red, fontSize: 11, fontWeight: 600 }}>⚠ Stock bajo</span>
                        : <span style={{ padding: '2px 8px', borderRadius: 4, background: S.greenLight, color: S.green, fontSize: 11 }}>OK</span>}
                    </td>
                    <td style={{ padding: '8px 12px' }}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button onClick={() => { setEditandoStock(s.id); setFormStock({ formulacion: s.formulacion || '', kg_semilla_por_unidad: s.kg_semilla_por_unidad || '', presentacion_cant: s.presentacion_cant || '', presentacion_nombre: s.presentacion_nombre || '', insumo: s.insumo, tipo: s.tipo||'', cantidad: s.cantidad||'', unidad: s.unidad||'litros', minimo_stock: s.minimo_stock||'', precio_referencia: s.precio_referencia||'', precio_referencia_usd: s.precio_referencia_usd||'', dosis_chica: s.dosis_chica || false }); setShowForm(true); setShowFormCompra(false) }}
                          style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>Editar</button>
                        <button onClick={() => setAjustando(ajustando?.id === s.id ? null : { id: s.id, contado: String(s.cantidad ?? ''), motivo: 'Conteo físico', obs: '' })}
                          title="Ajustar por conteo físico (queda registrado)"
                          style={{ padding: '3px 8px', fontSize: 11, background: S.amberLight, border: `1px solid ${S.amber}`, color: S.amber, borderRadius: 5, cursor: 'pointer' }}>Contar</button>
                        <button onClick={async () => { if (!confirm('¿Eliminar?')) return; await supabase.from('stock_agro').delete().eq('id', s.id); cargar() }}
                          style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                      </div>
                    </td>
                  </tr>
                  {ajustando?.id === s.id && (
                    <tr style={{ background: S.amberLight }}>
                      <td colSpan={10} style={{ padding: '10px 12px' }}>
                        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                          <div style={{ fontSize: 12 }}>Sistema: <b>{(parseFloat(s.cantidad) || 0).toLocaleString('es-AR')} {s.unidad}</b></div>
                          <div style={{ width: 130 }}><Label>Contado</Label><input type="number" step="0.01" autoFocus value={ajustando.contado} onChange={e => setAjustando({ ...ajustando, contado: e.target.value })} style={inputStyle} /></div>
                          <div style={{ width: 190 }}><Label>Motivo</Label><select value={ajustando.motivo} onChange={e => setAjustando({ ...ajustando, motivo: e.target.value })} style={inputStyle}>{MOTIVOS_AJUSTE.map(m => <option key={m}>{m}</option>)}</select></div>
                          <div style={{ flex: 1, minWidth: 160 }}><Label>Observaciones</Label><input value={ajustando.obs} onChange={e => setAjustando({ ...ajustando, obs: e.target.value })} style={inputStyle} /></div>
                          {(() => { const d = (parseFloat(ajustando.contado) || 0) - (parseFloat(s.cantidad) || 0); return <div style={{ fontSize: 12, fontWeight: 700, color: d === 0 ? S.muted : d > 0 ? S.green : S.red }}>{d === 0 ? 'Sin diferencia' : `${d > 0 ? '+' : ''}${d.toLocaleString('es-AR', { maximumFractionDigits: 2 })} ${s.unidad}`}</div> })()}
                          <button onClick={() => guardarAjuste(s)} style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.amber, border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer' }}>Ajustar</button>
                          <button onClick={() => setAjustando(null)} style={{ padding: '7px 12px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                        </div>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        </div>
      )}

      {/* TAB HISTORIAL */}
      {tab === 'historial' && (
        <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 700 }}>
            <thead><tr style={{ background: S.bg }}>
              {['Fecha', 'Insumo', 'Cantidad', 'Precio unit.', 'Total', 'Proveedor', 'Pago', 'Estado', ''].map(h => (
                <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {ingresos.length === 0 && <tr><td colSpan={8} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay compras registradas.</td></tr>}
              {ingresos.map(i => (
                <tr key={i.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                  <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontSize: 12, whiteSpace: 'nowrap' }}>{new Date(i.fecha).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>
                  <td style={{ padding: '8px 12px', fontWeight: 600 }}>{i.insumo_nombre || '—'}</td>
                  <td style={{ padding: '8px 12px', fontFamily: 'monospace' }}>{i.cantidad?.toLocaleString('es-AR', { maximumFractionDigits: 1 })} {i.unidad || ''}</td>
                  <td style={{ padding: '8px 12px', fontFamily: 'monospace', color: S.muted }}>{i.precio_unitario ? `$${i.precio_unitario.toLocaleString('es-AR')}` : <span style={{ color: S.amber, fontSize: 11 }}>Pendiente</span>}</td>
                  <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 600 }}>{i.total ? `$${i.total.toLocaleString('es-AR', { maximumFractionDigits: 0 })}` : '—'}</td>
                  <td style={{ padding: '8px 12px', color: S.muted }}>{i.proveedor || '—'}</td>
                  <td style={{ padding: '8px 12px', fontSize: 11 }}>{i.es_paralelo ? <span style={{ color: '#3D1A6B', fontWeight: 600 }}>Caja 2</span> : i.forma_pago || '—'}</td>
                  <td style={{ padding: '8px 12px' }}>
                    {i.estado_pago === 'pagado'
                      ? <span style={{ padding: '2px 8px', borderRadius: 4, background: S.greenLight, color: S.green, fontSize: 11, fontWeight: 600 }}>✓ Pagado</span>
                      : <span style={{ padding: '2px 8px', borderRadius: 4, background: S.amberLight, color: S.amber, fontSize: 11, fontWeight: 600 }}>⏳ Pendiente</span>}
                    {i.retirado === false && (
                      <span style={{ marginLeft: 4, padding: '2px 8px', borderRadius: 4, background: '#F0EAFB', color: '#3D1A6B', fontSize: 11, fontWeight: 600 }}>
                        📦 {(i.cantidad_retirada || 0) > 0 ? `${(i.cantidad_retirada || 0).toLocaleString('es-AR')} / ${(i.cantidad || 0).toLocaleString('es-AR')} retirado` : 'No retirado'}
                      </span>
                    )}
                  </td>
                  <td style={{ padding: '8px 12px' }}>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                      {i.retirado === false && (
                        <button onClick={async () => {
                          const yaRetirado = i.cantidad_retirada || 0
                          const restante = (i.cantidad || 0) - yaRetirado
                          const respuesta = prompt(`¿Cuánto ${i.insumo_nombre || 'del insumo'} se retiró ahora?\n\nQueda pendiente: ${restante.toLocaleString('es-AR')}\n\nEscribí la cantidad (podés retirar menos que el total, o todo):`, '')
                          if (respuesta === null) return
                          const cant = parseFloat(respuesta.replace(',', '.'))
                          if (!cant || cant <= 0) { alert('No se registró nada — hay que escribir un número mayor a 0.'); return }
                          if (cant > restante + 0.01) { alert(`Solo queda ${restante.toLocaleString('es-AR')} por retirar de esta compra.`); return }
                          const nroRemito = await pedirRemitoRetiro(supabase)
                          if (nroRemito === null) return
                          if (!confirm(`Confirmá: se van a sumar ${cant.toLocaleString('es-AR')} de ${i.insumo_nombre || 'insumo'} al stock (remito ${nroRemito}).\n\n¿Es correcto?`)) return
                          const item = stock.find(s => s.id === i.insumo_id)
                          if (item) {
                            const nuevaCantidadCruda = (item.cantidad || 0) + cant
                            const nuevaCantidad = item.dosis_chica ? Math.round(nuevaCantidadCruda * 10000) / 10000 : Math.round(nuevaCantidadCruda * 2) / 2
                            await supabase.from('stock_agro').update({ cantidad: nuevaCantidad, actualizado_en: new Date().toISOString() }).eq('id', item.id)
                          }
                          const nuevaCantidadRetirada = yaRetirado + cant
                          // Si con este retiro se completa toda la cantidad comprada, se
                          // marca como retirado del todo; si no, sigue "en partes".
                          const completo = nuevaCantidadRetirada >= (i.cantidad || 0) - 0.01
                          await supabase.from('compras_insumos').update({ cantidad_retirada: nuevaCantidadRetirada, retirado: completo }).eq('id', i.id)
                          const hoyRetiro3 = new Date()
                          await supabase.from('retiros_insumos_log').insert({ compra_insumo_id: i.id, fecha: `${hoyRetiro3.getFullYear()}-${String(hoyRetiro3.getMonth()+1).padStart(2,'0')}-${String(hoyRetiro3.getDate()).padStart(2,'0')}`, cantidad: cant, numero_remito: nroRemito, registrado_por: usuario?.id })
                          await cargar()
                        }} style={{ padding: '3px 8px', fontSize: 11, background: '#F0EAFB', border: '1px solid #9F8ED4', color: '#3D1A6B', borderRadius: 5, cursor: 'pointer' }}>
                          📦 {(i.cantidad_retirada || 0) > 0 ? `${(i.cantidad_retirada || 0).toLocaleString('es-AR')}/${(i.cantidad || 0).toLocaleString('es-AR')}` : 'Registrar retiro'}
                        </button>
                      )}
                      {i.pagos_detalle && i.estado_pago === 'pagado' && (
                        <button onClick={() => generarReciboAgro(i, i.pagos_detalle, stock)}
                          style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>🖨️ Recibo</button>
                      )}
                      <button onClick={async () => {
                        // Si se pagó en un mismo pago junto con otras compras, borrar sus
                        // cajas dejaría a las otras pagadas sin plata: no se elimina.
                        const grupos = [...new Set((i.pagos_detalle || []).map(p => p._pago_grupo).filter(Boolean))]
                        for (const g of grupos) {
                          const { data: otras } = await supabase.from('compras_insumos').select('id, insumo_nombre').contains('pagos_detalle', [{ _pago_grupo: g }]).neq('id', i.id)
                          if ((otras || []).length > 0) {
                            alert(`Esta compra se pagó en un mismo pago junto con: ${otras.map(o => o.insumo_nombre || 'otra compra').join(', ')}.\n\nSi la elimino sola, esas compras quedarían como pagadas sin la plata en caja, así que no la elimino.\n\nNo se cambió nada.`)
                            return
                          }
                        }
                        if (!confirm('¿Eliminar esta compra? Se eliminará de la caja y se revertirán los cheques usados.')) return
                        // TODOS los movimientos de caja y cheques emitidos (antes solo el primero).
                        const idsOf = [...new Set([...(i.caja_oficial_ids || []), ...(i.caja_oficial_id ? [i.caja_oficial_id] : [])])]
                        const idsPar = [...new Set([...(i.caja_paralela_ids || []), ...(i.caja_paralela_id ? [i.caja_paralela_id] : [])])]
                        for (const chId of (i.cheque_emitido_ids || [])) await supabase.from('cheques').delete().eq('id', chId)
                        for (const id of idsOf) {
                          await supabase.from('cheques').delete().eq('caja_oficial_id', id).eq('tipo', 'emitido')
                          await supabase.from('caja_oficial').delete().eq('id', id)
                        }
                        for (const id of idsPar) await supabase.from('caja_paralela').delete().eq('id', id)
                        for (const p of (i.pagos_detalle || [])) {
                          if (p.subtipo_cheque === 'tercero' && p.cheque_tercero_ids?.length > 0) {
                            for (const chId of p.cheque_tercero_ids) await supabase.from('cheques').update({ estado: 'en_cartera', beneficiario: null }).eq('id', parseInt(chId))
                          }
                        }
                        // Si nunca se retiró nada, no hay nada que restar del stock. Si se
                        // retiró una parte, se resta solo esa parte (no la cantidad total
                        // comprada, que puede no coincidir si el retiro fue parcial).
                        const cantidadASacar = i.retirado === false ? (i.cantidad_retirada || 0) : (i.cantidad || 0)
                        if (cantidadASacar > 0) {
                          const item = stock.find(s => s.id === i.insumo_id)
                          if (item) await supabase.from('stock_agro').update({ cantidad: Math.max(0, (item.cantidad || 0) - cantidadASacar), actualizado_en: new Date().toISOString() }).eq('id', item.id)
                        }
                        await supabase.from('compras_insumos').delete().eq('id', i.id)
                        await cargar()
                      }} style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>
                        Eliminar
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
} 

// ── TAB RENTABILIDAD POR LOTE ──
function TabRentabilidad({ campos, campanas, campanaActiva, ordenes, cosechas, ventasGranos, stockAgro, planes, gastos, cotizacionDolar }) {
  const [vencimientos, setVencimientos] = useState([])
  const [loading, setLoading] = useState(true)
  const [filtroCampana, setFiltroCampana] = useState(campanaActiva?.id ? String(campanaActiva.id) : '')
  const [filtroCampo, setFiltroCampo] = useState('')
  const [filtroLote, setFiltroLote] = useState('')
  const [filtroCultivo, setFiltroCultivo] = useState('')
  const [detalleAbierto, setDetalleAbierto] = useState(null)
  // Moneda del cuadro. En USD cada monto se pasa a dólares con el dólar del
  // día de SU operación (el que se cargó al hacerla); si una operación vieja
  // no lo tiene, se usa el dólar cargado más cercano en fecha (o la
  // cotización actual) y se avisa cuántos montos quedaron estimados.
  const [moneda, setMoneda] = useState('USD')

  // Precio para proyectar cuando el lote está cosechado pero no vendido:
  // contratos a futuro de ese cultivo, y si no hay, un precio de pizarra que
  // se carga a mano (USD/tn por cultivo) y queda guardado.
  const [contratos, setContratos] = useState([])
  const [preciosManual, setPreciosManual] = useState({})
  useEffect(() => {
    Promise.all([
      supabase.from('vencimientos_arriendo').select('*').eq('estado', 'pagado').order('fecha_vencimiento'),
      supabase.from('contratos_granos').select('*'),
      supabase.from('configuracion').select('valor').eq('clave', 'precios_ref_granos').maybeSingle(),
    ]).then(([{ data }, { data: ct }, { data: pr }]) => {
      setVencimientos(data || [])
      setContratos((ct || []).filter(c => c.estado !== 'anulado'))
      try { setPreciosManual(pr?.valor ? JSON.parse(pr.valor) : {}) } catch { setPreciosManual({}) }
      setLoading(false)
    })
  }, [])
  async function guardarPrecioManual(cultivo, valor) {
    const v = parseFloat(String(valor).replace(',', '.'))
    const nuevo = { ...preciosManual }
    if (v > 0) nuevo[cultivo] = v; else delete nuevo[cultivo]
    setPreciosManual(nuevo)
    await supabase.from('configuracion').upsert({ clave: 'precios_ref_granos', valor: JSON.stringify(nuevo) }, { onConflict: 'clave' })
  }

  if (loading) return <Loader />

  const campana = campanas.find(c => String(c.id) === String(filtroCampana))
  const campoFiltro = campos.find(c => String(c.id) === String(filtroCampo))
  const numAR = (n, dec = 0) => (n || n === 0) ? n.toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : '—'
  const M = moneda === 'USD' ? 'USD ' : '$'
  // Dólares conocidos por fecha (de todas las operaciones de agricultura que lo tienen)
  const serieDolar = [
    ...ventasGranos.map(v => [v.fecha, v.cotizacion_usd]),
    ...ordenes.map(o => [o.fecha, o.cotizacion_usd]),
    ...(gastos || []).map(g => [g.fecha, g.cotizacion_usd]),
    ...vencimientos.map(v => [v.fecha_pago || v.fecha_vencimiento, v.cotizacion_usd]),
  ].filter(([f, c]) => f && parseFloat(c) > 0).map(([f, c]) => [f, parseFloat(c)]).sort((a, b) => a[0].localeCompare(b[0]))
  let estimados = 0
  const dolarDe = (fecha, propio) => {
    if (parseFloat(propio) > 0) return parseFloat(propio)
    estimados++
    if (fecha && serieDolar.length) {
      const antes = serieDolar.filter(([f]) => f <= fecha)
      if (antes.length) return antes[antes.length - 1][1]
      return serieDolar[0][1]
    }
    return cotizacionDolar || 1
  }
  // Pasa un monto en pesos a la moneda elegida
  const conv = (pesos, fecha, propio) => moneda === 'USD' ? (pesos || 0) / dolarDe(fecha, propio) : (pesos || 0)

  // Precio de referencia $/tn: promedio de lo efectivamente vendido (de ese campo si hay, sino de todos los campos con ese cultivo/campaña)
  function precioReferencia(cultivo) {
    // La venta de granos no se ata a un campo puntual — se promedia el precio
    // de todas las ventas de ese cultivo en la campaña filtrada, sin importar
    // de qué campo salió cada una (así se vende en la práctica: mezclado).
    // Solo cuentan las ventas ya CONFIRMADAS (con contrato) — las "pactadas"
    // todavía tienen un total provisorio sin descontar retenciones, y
    // mezclarlas con las reales daría un promedio incorrecto.
    const pool = ventasGranos.filter(v => v.cultivo === cultivo && v.estado !== 'pactada' && (!filtroCampana || v.campana_id === parseInt(filtroCampana)) && v.kg && v.total)
    const kgTot = pool.reduce((s, v) => s + (v.kg || 0), 0)
    // Ingreso SIN IVA: el total cargado es lo cobrado (con IVA). Se usa el
    // precio pactado × kg (los precios de grano son sin IVA); si no hay
    // precio, el total menos el IVA (10,5% en granos).
    const netoVenta = v => netoVentaGrano(v)
    const monTot = pool.reduce((s, v) => s + conv(netoVenta(v), v.fecha, v.cotizacion_usd), 0)
    return precioInfo(cultivo, kgTot, monTot).precio
  }
  // De dónde sale el precio: lo vendido + lo que falta entregar de los
  // contratos a futuro (a su precio en USD); si no hay nada de eso, el precio
  // de pizarra cargado a mano. Así un lote trillado y sin vender ya muestra
  // un resultado aproximado.
  function precioInfo(cultivo, kgVend = 0, monVend = 0) {
    const usdA = usd => moneda === 'USD' ? usd : usd * (cotizacionDolar || 0)
    const entregadoDe = c => ventasGranos.filter(v => v.contrato_id === c.id).reduce((s, v) => s + (v.kg || 0), 0) / 1000
    const pend = contratos.filter(c => c.cultivo === cultivo && (!filtroCampana || !c.campana_id || c.campana_id === parseInt(filtroCampana)))
      .map(c => ({ tn: Math.max(0, (parseFloat(c.toneladas) || 0) - entregadoDe(c)), precio: usdA(parseFloat(c.precio_usd_tn) || 0) }))
      .filter(c => c.tn > 0 && c.precio > 0)
    const tnPend = pend.reduce((s, c) => s + c.tn, 0)
    const monPend = pend.reduce((s, c) => s + c.tn * c.precio, 0)
    const tnTot = kgVend / 1000 + tnPend
    if (tnTot > 0) return { precio: (monVend + monPend) / tnTot, fuente: kgVend > 0 && tnPend > 0 ? 'vendido + contratos a futuro' : kgVend > 0 ? 'vendido' : 'contratos a futuro' }
    const man = parseFloat(preciosManual[cultivo])
    if (man > 0) return { precio: usdA(man), fuente: 'pizarra (cargado a mano)' }
    return { precio: null, fuente: null }
  }
  const fuentePrecio = cultivo => {
    const pool = ventasGranos.filter(v => v.cultivo === cultivo && v.estado !== 'pactada' && (!filtroCampana || v.campana_id === parseInt(filtroCampana)) && v.kg && v.total)
    return precioInfo(cultivo, pool.reduce((s, v) => s + (v.kg || 0), 0), pool.reduce((s, v) => s + conv(netoVentaGrano(v), v.fecha, v.cotizacion_usd), 0)).fuente
  }

  // Cosechas que entran en el filtro actual, agrupadas por Campo + Lote + Cultivo
  const cosechasFiltradas = cosechas.filter(c =>
    (!filtroCampana || c.campana_id === parseInt(filtroCampana)) &&
    (!filtroCultivo || c.cultivo === filtroCultivo) &&
    (!filtroCampo || c.campo_id === parseInt(filtroCampo))
  )
  // Lo sembrado (plan_cultivos con fecha de siembra) que entra en el mismo
  // filtro — así el lote ya aparece en el cuadro con sus costos apenas se
  // siembra, aunque todavía falten meses para la cosecha.
  const planesFiltrados = (planes || []).filter(p =>
    p.fecha_siembra &&
    (!filtroCampana || p.campana_id === parseInt(filtroCampana)) &&
    (!filtroCultivo || p.cultivo === filtroCultivo) &&
    (!filtroCampo || p.campo_id === parseInt(filtroCampo))
  )
  const grupos = {}
  planesFiltrados.forEach(p => {
    const key = `${p.campo_id}_${p.lote_id || 'campo'}_${p.cultivo}`
    if (!grupos[key]) grupos[key] = { campo_id: p.campo_id, lote_id: p.lote_id || null, cultivo: p.cultivo, kg: 0 }
  })
  cosechasFiltradas.forEach(c => {
    const key = `${c.campo_id}_${c.lote_id || 'campo'}_${c.cultivo}`
    if (!grupos[key]) grupos[key] = { campo_id: c.campo_id, lote_id: c.lote_id || null, cultivo: c.cultivo, kg: 0 }
    grupos[key].kg += c.kg_totales || 0
  })
  // Órdenes de trabajo del lote — igual que planes y cosechas, arman fila
  // propia si hace falta. Sin esto, un lote con solo una pulverización
  // cargada (sin siembra ni cosecha todavía, ej. recién empieza la
  // campaña) no aparecía para nada en el cuadro, y no había forma de ir
  // viendo los gastos que se le iban cargando hasta que se cosechara.
  ;(ordenes || []).filter(o =>
    (!filtroCampana || o.campana_id === parseInt(filtroCampana)) &&
    (!filtroCampo || o.campo_id === parseInt(filtroCampo))
  ).forEach(o => {
    const key = `${o.campo_id}_${o.lote_id || 'campo'}_sin_cultivo`
    // Si ya hay una fila de este campo+lote por otro cultivo con siembra/
    // cosecha, no se duplica — se deja que esa fila absorba el costo (pasa
    // más abajo, al sumar ordenesRel por campo_id/lote_id sin filtrar por
    // cultivo). Solo se crea una fila "sin cultivo" cuando el campo+lote no
    // tiene NINGUNA fila todavía.
    // Orden de TODO el campo en un campo que tiene lotes: no va a una fila
    // "campo" aparte (antes se contaba dos veces: prorrateada en cada lote y
    // entera en esa fila), sino que se reparte entre sus lotes.
    const campoO = campos.find(c => c.id === o.campo_id)
    const lotesCampo = campoO?.lotes_agricolas || []
    if (!o.lote_id && lotesCampo.length) {
      lotesCampo.forEach(l => {
        const existe = Object.values(grupos).some(g => g.campo_id === o.campo_id && g.lote_id === l.id)
        const k = `${o.campo_id}_${l.id}_sin_cultivo`
        if (!existe && !grupos[k]) grupos[k] = { campo_id: o.campo_id, lote_id: l.id, cultivo: null, kg: 0 }
      })
      return
    }
    const yaExiste = Object.values(grupos).some(g => g.campo_id === o.campo_id && (g.lote_id || null) === (o.lote_id || null))
    if (!yaExiste && !grupos[key]) grupos[key] = { campo_id: o.campo_id, lote_id: o.lote_id || null, cultivo: null, kg: 0 }
  })

  // ── Cada orden va al cultivo que estaba en el lote en esa fecha ──
  // Ciclos de cultivo de un campo/lote en una campaña (de TODOS los planes y
  // cosechas, sin el filtro de cultivo): siembra y cosecha de cada uno.
  // Antes cada fila sumaba todas las órdenes del lote en la campaña, así el
  // trigo se llevaba también el barbecho y la siembra de la soja que vino
  // después (y si había fila de los dos, esas órdenes se contaban dos veces).
  function ciclosDelLugar(campoId, loteId, campanaId) {
    const mismo = x => x.campo_id === campoId && (!x.lote_id || !loteId || x.lote_id === loteId) && (!campanaId || !x.campana_id || x.campana_id === campanaId)
    const c = {}
    ;(planes || []).filter(mismo).forEach(pl => { if (!pl.cultivo) return; c[pl.cultivo] = c[pl.cultivo] || { cultivo: pl.cultivo, siembra: null, cosecha: null }; if (pl.fecha_siembra && (!c[pl.cultivo].siembra || pl.fecha_siembra < c[pl.cultivo].siembra)) c[pl.cultivo].siembra = pl.fecha_siembra })
    ;(cosechas || []).filter(mismo).forEach(co => { if (!co.cultivo) return; c[co.cultivo] = c[co.cultivo] || { cultivo: co.cultivo, siembra: null, cosecha: null }; if (co.fecha && (!c[co.cultivo].cosecha || co.fecha > c[co.cultivo].cosecha)) c[co.cultivo].cosecha = co.fecha })
    return Object.values(c)
  }
  function cultivoDeOrden(o, loteId) {
    const ciclos = ciclosDelLugar(o.campo_id, loteId, o.campana_id)
    const d = o.fecha || ''
    if (ciclos.length === 1) {
      // Un solo cultivo y ya cosechado: lo que se hace después (que no sea la
      // cosecha) es del cultivo que viene, aunque todavía no esté cargado
      const c = ciclos[0]
      if (c.cosecha && d > c.cosecha && !/cosecha/i.test(o.tipo || '')) return '__siguiente__'
      return c.cultivo
    }
    if (!ciclos.length) return null
    const dias = (a, b) => Math.abs(new Date(a) - new Date(b)) / 86400000
    // La cosecha es del cultivo cosechado más cerca de esa fecha
    if (/cosecha/i.test(o.tipo || '')) {
      const cos = ciclos.filter(c => c.cosecha).sort((a, b) => dias(a.cosecha, d) - dias(b.cosecha, d))
      if (cos.length) return cos[0].cultivo
    }
    // Lo demás: el cultivo que todavía no se cosechó a esa fecha (el que está
    // en el lote, o el que viene: barbecho y siembra), el más temprano
    const vivos = ciclos.filter(c => !c.cosecha || c.cosecha >= d).sort((a, b) => (a.siembra || a.cosecha || '9999').localeCompare(b.siembra || b.cosecha || '9999'))
    if (vivos.length) return vivos[0].cultivo
    // Después de todas las cosechas: al último cultivo cosechado
    return ciclos.sort((a, b) => (b.cosecha || '').localeCompare(a.cosecha || ''))[0].cultivo
  }

  const filas = Object.values(grupos).map(g => {
    const campo = campos.find(c => c.id === g.campo_id)
    const lote = g.lote_id ? campo?.lotes_agricolas?.find(l => l.id === g.lote_id) : null
    const ha = haTrabajables(lote) || haTrabajables(campo) || 0
    if (!ha) return null
    if (filtroLote && String(g.lote_id || '') !== String(filtroLote)) return null

    const rtoQqHa = ha ? (g.kg / 1000) / ha : 0

    // Órdenes de trabajo del lote (o de "todo el campo" sin lote, prorateadas por ha)
    // Las órdenes EMITIDAS (todavía no hechas) no son costo real
    const ordenesRel = ordenes.filter(o => o.estado !== 'emitida' &&
      o.campo_id === g.campo_id &&
      (!filtroCampana || o.campana_id === parseInt(filtroCampana)) &&
      (o.lote_id ? o.lote_id === g.lote_id : true) &&
      // Solo las órdenes de ESTE cultivo (si el lote tuvo más de uno en la campaña)
      (!g.cultivo || (() => { const c = cultivoDeOrden(o, g.lote_id); return !c || c === g.cultivo })())
    )
    let costoInsumos = 0, costoLabores = 0
    const detalleInsumos = []
    const detalleOrdenes = []
    // Parte de una orden de todo el campo que le toca a este lote: sus ha
    // sobre la suma de las ha de los lotes del campo (así se reparte el 100%)
    const haLotesCampo = (campo?.lotes_agricolas || []).reduce((t, l) => t + (haTrabajables(l) || 0), 0)
    ordenesRel.forEach(o => {
      const factor = o.lote_id ? 1 : (g.lote_id && haLotesCampo ? ha / haLotesCampo : (haTrabajables(campo) ? ha / haTrabajables(campo) : 1))
      const insumosOrden = []
      ;(o.productos || []).filter(p => !p.aporta_contratista).forEach(p => {
        const item = stockAgro.find(s => s.id === parseInt(p.id))
        const qty = (parseFloat(p.total) || 0) * factor
        // Insumos: en USD se usa su precio en dólares si lo tiene (los
        // agroquímicos se compran en USD); si no, el precio en pesos al
        // dólar de la orden.
        // Precio guardado en la orden (el del momento); las órdenes viejas sin
        // ese dato usan el precio actual del stock.
        const precio = moneda === 'USD'
          ? (parseFloat(p.precio_usd) || parseFloat(item?.precio_referencia_usd) || (item?.precio_referencia ? item.precio_referencia / dolarDe(o.fecha, o.cotizacion_usd) : 0))
          : (parseFloat(p.precio_ars) || item?.precio_referencia || 0)
        const subtotal = qty * precio
        costoInsumos += subtotal
        if (qty > 0) {
          const fila = { nombre: item?.insumo || '—', fecha: o.fecha, dosis: p.dosis, unidad: p.unidad || item?.unidad || '', cantHa: ha ? (qty / ha) : null, cantTotal: qty, precio, subtotal }
          detalleInsumos.push(fila)
          insumosOrden.push(fila)
        }
      })
      const costoLaboresOrden = conv((o.costo_total || 0) * factor, o.fecha, o.cotizacion_usd)
      costoLabores += costoLaboresOrden
      const totalInsumosOrden = insumosOrden.reduce((s, i) => s + i.subtotal, 0)
      detalleOrdenes.push({
        id: o.id, tipo: o.tipo, fecha: o.fecha, proveedor: o.proveedor, estadoPago: o.estado_pago, esPropia: !!o.es_propia, sinPrecio: !(parseFloat(o.costo_total) > 0),
        costoLabores: costoLaboresOrden, costoInsumos: totalInsumosOrden,
        costoTotal: costoLaboresOrden + totalInsumosOrden, insumos: insumosOrden,
      })
    })
    detalleOrdenes.sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''))

    // Arriendo del campo del año de la campaña (1° de julio a 30 de junio),
    // prorrateado por ha. Antes tomaba los dos años calendario enteros de la
    // campaña (ej. 2026/27 = ene-2026 a dic-2027) y cargaba dos años de
    // alquiler a un solo cultivo.
    const iniCamp = campana ? `${campana.año_inicio || 0}-07-01` : null
    const finCamp = campana ? `${campana.año_fin || ((campana.año_inicio || 0) + 1)}-06-30` : null
    const arriendosCampo = vencimientos.filter(v => v.campo_id === g.campo_id && (!campana || (
      (v.fecha_vencimiento || '') >= iniCamp && (v.fecha_vencimiento || '') <= finCamp
    )))
    // El alquiler se reparte según las ha de CONTRATO (es lo que se paga):
    // la parte de este lote es su contrato sobre el del campo entero.
    const partAlquiler = lote ? ((parseFloat(lote.superficie_ha) || 0) / (parseFloat(campo?.superficie_ha) || 1)) : 1
    // Reparto del alquiler del año entre cultivos: si en ese lote se hace
    // trigo, el trigo lleva el 30% y la gruesa que sigue (soja, maíz…) el
    // 70%. Sin trigo, la gruesa lleva el 100%.
    const mismoLugar = x => x.campo_id === g.campo_id && (!x.lote_id || !g.lote_id || x.lote_id === g.lote_id)
    const enCamp = x => !campana || x.campana_id === campana.id
    const cultivosLugar = [...(planes || []).filter(p => enCamp(p) && mismoLugar(p)).map(p => p.cultivo), ...(cosechas || []).filter(c => enCamp(c) && mismoLugar(c)).map(c => c.cultivo)]
    const esTrigo = /trigo/i.test(g.cultivo || '')
    const hayTrigo = cultivosLugar.some(c => /trigo/i.test(c || ''))
    const pctAlquiler = esTrigo ? 0.30 : hayTrigo ? 0.70 : 1
    const detalleArriendo = arriendosCampo.map(v => {
      const montoTotal = conv(v.monto_total || 0, v.fecha_pago || v.fecha_vencimiento, v.cotizacion_usd)
      return { fecha: v.fecha_vencimiento, montoTotal, estadoPago: v.estado, montoProrrateado: montoTotal * partAlquiler * pctAlquiler }
    })
    const costoAlquiler = detalleArriendo.reduce((s, a) => s + a.montoProrrateado, 0)

    // Gastos puntuales de este campo (los que se cargaron con campo elegido en
    // "Gastos" — seguro de ese campo, análisis de suelo, etc.), prorrateados
    // por hectárea igual que el arriendo. Los gastos generales (sin campo) no
    // entran acá, solo cuentan para el total de la actividad en Reportes.
    const gastosCampo = (gastos || []).filter(gg => gg.campo_id === g.campo_id && (!filtroCampana || gg.campana_id === parseInt(filtroCampana)))
    const totalGastosCampo = gastosCampo.reduce((s, gg) => s + conv(gg.monto || 0, gg.fecha, gg.cotizacion_usd), 0)
    const costoGastos = haTrabajables(campo) ? totalGastosCampo * (ha / haTrabajables(campo)) : 0

    const costosDirectos = costoInsumos + costoLabores + costoAlquiler + costoGastos
    const sinCosechaAun = g.kg === 0
    const precioTn = precioReferencia(g.cultivo)
    const fuentePrecioTn = fuentePrecio(g.cultivo)
    const ingresos = (!sinCosechaAun && precioTn) ? (g.kg / 1000) * precioTn : 0

    const mb = sinCosechaAun ? null : ingresos - costosDirectos
    const mbHa = (sinCosechaAun || !ha) ? null : mb / ha
    const mbCD = (!sinCosechaAun && costosDirectos) ? mb / costosDirectos : null
    const rentabilidadPct = mbCD !== null ? mbCD * 100 : null
    const rtoIndifTnHa = (precioTn && ha) ? ((costosDirectos / ha) / precioTn) : null

    return {
      key: `${g.campo_id}_${g.lote_id || 'campo'}_${g.cultivo}`,
      campoNombre: campo?.nombre || '—', loteNombre: lote ? `Lote ${lote.numero}` : 'Todo el campo',
      campo_id: g.campo_id, lote_id: g.lote_id, cultivo: g.cultivo, sinCosechaAun,
      ha, kg: g.kg, rtoQqHa, costoInsumos, costoLabores, costoAlquiler, costoGastos, costosDirectos, pctAlquiler, esTrigo, hayTrigo,
      precioTn, fuentePrecioTn, ingresos, mb, mbHa, mbCD, rentabilidadPct, rtoIndifTnHa, detalleInsumos, detalleOrdenes, detalleArriendo,
    }
  }).filter(Boolean)

  const lotesDelCampoFiltro = campoFiltro?.lotes_agricolas || []

  // ── Resumen imprimible (PDF) de lo que se está viendo con los filtros ──
  function imprimirRentabilidad() {
    if (!filas.length) { alert('No hay lotes para imprimir con estos filtros'); return }
    const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const $ = n => `${M}${numAR(n)}`
    const fd = f => f ? new Date(f + 'T12:00:00').toLocaleDateString('es-AR') : '—'
    const tot = filas.reduce((t, f) => ({
      ha: t.ha + (f.ha || 0), kg: t.kg + (f.kg || 0), ins: t.ins + f.costoInsumos, lab: t.lab + f.costoLabores, alq: t.alq + f.costoAlquiler, gas: t.gas + (f.costoGastos || 0),
      cd: t.cd + f.costosDirectos, ing: t.ing + (f.ingresos || 0), mb: t.mb + (f.mb || 0),
    }), { ha: 0, kg: 0, ins: 0, lab: 0, alq: 0, gas: 0, cd: 0, ing: 0, mb: 0 })
    const titulo = [filtroCultivo || 'Todos los cultivos', campana?.nombre ? `Campaña ${campana.nombre}` : 'Todas las campañas', campoFiltro?.nombre].filter(Boolean).join(' · ')
    const filasResumen = filas.map(f => `<tr>
      <td>${esc(f.campoNombre)}<br><span class="sub">${esc(f.loteNombre)} · ${esc(f.cultivo || 'sin cultivo')}</span></td>
      <td class="n">${numAR(f.ha, 1)}</td><td class="n">${f.sinCosechaAun ? '—' : numAR(f.kg / 1000, 1)}</td><td class="n">${f.sinCosechaAun ? '—' : numAR(f.rtoQqHa, 2)}</td>
      <td class="n">${$(f.costoInsumos)}</td><td class="n">${$(f.costoLabores)}</td><td class="n">${$(f.costoAlquiler)}</td><td class="n">${f.costoGastos ? $(f.costoGastos) : '—'}</td>
      <td class="n b">${$(f.costosDirectos)}</td><td class="n">${f.sinCosechaAun || !f.precioTn ? '—' : $(f.ingresos)}</td>
      <td class="n b ${f.mb === null ? '' : f.mb >= 0 ? 'pos' : 'neg'}">${f.mb === null ? '—' : $(f.mb)}</td><td class="n">${f.mbHa === null ? '—' : $(f.mbHa)}</td></tr>`).join('')
    const detalles = filas.map(f => `
      <div class="lote">
        <h3>${esc(f.campoNombre)} — ${esc(f.loteNombre)} · ${esc(f.cultivo || 'sin cultivo')} · ${numAR(f.ha, 1)} ha</h3>
        <div class="kpis">
          <span>Rendimiento: <b>${f.sinCosechaAun ? 'sin cosechar' : numAR(f.rtoQqHa, 2) + ' tn/ha (' + numAR(f.kg / 1000, 1) + ' tn)'}</b></span>
          <span>Precio: <b>${f.precioTn ? $(f.precioTn) + '/tn' : '—'}</b>${f.fuentePrecioTn ? ' (' + esc(f.fuentePrecioTn) + ')' : ''}</span>
          <span>Rto. indiferencia: <b>${f.rtoIndifTnHa !== null ? numAR(f.rtoIndifTnHa, 2) + ' tn/ha' : '—'}</b></span>
          <span>Rentabilidad: <b>${f.rentabilidadPct !== null ? numAR(f.rentabilidadPct, 1) + '%' : '—'}</b></span>
        </div>
        <table><thead><tr><th>Fecha</th><th>Orden / insumo</th><th class="n">Dosis</th><th class="n">Cantidad</th><th class="n">Precio</th><th class="n">Total</th></tr></thead><tbody>
          ${f.detalleOrdenes.map(o => `
            <tr class="orden"><td>${fd(o.fecha)}</td><td colspan="5">${esc(o.tipo)}</td></tr>
            ${(o.insumos || []).map(i => `<tr><td></td><td class="ins">${esc(i.nombre)}</td><td class="n">${i.cantHa ? numAR(i.cantHa, 2) + ' ' + esc(i.unidad) + '/ha' : ''}</td><td class="n">${numAR(i.cantTotal, 2)} ${esc(i.unidad)}</td><td class="n">${i.precio ? `${M}${numAR(i.precio, 2)}` : 'sin precio'}</td><td class="n">${$(i.subtotal)}</td></tr>`).join('')}
            <tr><td></td><td class="ins">Labor — ${o.esPropia ? 'trabajo propio' : esc(o.proveedor || 'contratista')}</td><td></td><td class="n">${f.ha ? numAR(f.ha, 1) + ' ha' : ''}</td><td class="n">${o.costoLabores && f.ha ? `${M}${numAR(o.costoLabores / f.ha, 2)}/ha` : ''}</td><td class="n ${o.costoLabores ? '' : 'sub'}">${o.costoLabores ? $(o.costoLabores) : (o.esPropia ? '—' : 'sin precio (falta la factura)')}</td></tr>
            <tr class="subtotal"><td></td><td colspan="4">Total ${esc(o.tipo)} ${fd(o.fecha)}</td><td class="n">${$(o.costoTotal)}</td></tr>`).join('') || '<tr><td colspan="6" class="sub">Sin órdenes</td></tr>'}
          ${f.detalleArriendo.map(a => `<tr class="orden"><td>${fd(a.fecha)}</td><td>Alquiler (${numAR(f.pctAlquiler * 100)}% del año al ${esc(f.cultivo || 'cultivo')})</td><td></td><td></td><td class="n sub">total ${$(a.montoTotal)}</td><td class="n b">${$(a.montoProrrateado)}</td></tr>`).join('')}
          ${f.costoGastos ? `<tr class="orden"><td></td><td>Gastos del campo (prorrateados por ha)</td><td></td><td></td><td></td><td class="n b">${$(f.costoGastos)}</td></tr>` : ''}
          <tr class="total"><td></td><td>Costos directos</td><td></td><td></td><td></td><td class="n">${$(f.costosDirectos)}</td></tr>
        </tbody></table>
      </div>`).join('')
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Rentabilidad — ${esc(titulo)}</title><style>
      @page{size:A4 landscape;margin:12mm} body{font-family:'IBM Plex Sans',Arial,sans-serif;font-size:11px;color:#1A1916;margin:0;padding:16px}
      h1{font-size:17px;margin:0 0 2px} h3{font-size:13px;margin:0 0 6px} .meta{color:#6B6760;margin-bottom:14px}
      table{width:100%;border-collapse:collapse;margin-bottom:8px} th,td{border-bottom:1px solid #E2DDD6;padding:5px 7px;text-align:left;vertical-align:top}
      th{background:#F7F5F0;font-size:10px;text-transform:uppercase;color:#6B6760} .n{text-align:right;font-family:monospace;white-space:nowrap} .b{font-weight:700}
      .sub{color:#6B6760;font-size:10px} .pos{color:#1E5C2E} .neg{color:#7A1A1A} tfoot td{background:#E8F4EB;font-weight:700}
      .lote{page-break-inside:avoid;margin-top:18px;border:1px solid #E2DDD6;border-radius:8px;padding:10px 12px}
      .kpis{display:flex;gap:18px;flex-wrap:wrap;margin-bottom:8px;color:#6B6760} .kpis b{color:#1A1916}
      tr.orden td{background:#FAF9F6;font-weight:600;border-top:1px solid #C9C4BC} tr.subtotal td{font-weight:700;border-bottom:1px solid #C9C4BC} td.ins{padding-left:18px} tr.total td{font-weight:700;border-top:2px solid #1A1916}
      .no-print{text-align:center;margin:16px} @media print{.no-print{display:none}}
    </style></head><body>
      <h1>Rentabilidad — ${esc(titulo)}</h1>
      <div class="meta">Ramonda Hnos S.A. · ${moneda === 'USD' ? 'En dólares (cada monto al dólar de su operación)' : 'En pesos'} · Emitido el ${new Date().toLocaleDateString('es-AR')}${filtroCultivo ? ` · Solo órdenes del ${esc(filtroCultivo.toLowerCase())}: lo que se hizo después de su cosecha va al cultivo siguiente` : ''}</div>
      <table><thead><tr><th>Campo / lote</th><th class="n">Ha</th><th class="n">Tn</th><th class="n">Tn/ha</th><th class="n">Insumos</th><th class="n">Labores</th><th class="n">Alquiler</th><th class="n">Gastos</th><th class="n">Costos dir.</th><th class="n">Ingresos</th><th class="n">Margen bruto</th><th class="n">MB/ha</th></tr></thead>
        <tbody>${filasResumen}</tbody>
        <tfoot><tr><td>Total (${filas.length} lote${filas.length !== 1 ? 's' : ''})</td><td class="n">${numAR(tot.ha, 1)}</td><td class="n">${numAR(tot.kg / 1000, 1)}</td><td class="n">${tot.ha ? numAR(tot.kg / 1000 / tot.ha, 2) : '—'}</td>
          <td class="n">${$(tot.ins)}</td><td class="n">${$(tot.lab)}</td><td class="n">${$(tot.alq)}</td><td class="n">${$(tot.gas)}</td><td class="n">${$(tot.cd)}</td><td class="n">${$(tot.ing)}</td><td class="n">${$(tot.mb)}</td><td class="n">${tot.ha ? $(tot.mb / tot.ha) : '—'}</td></tr></tfoot>
      </table>
      ${detalles}
      <div class="no-print"><button onclick="window.print()" style="padding:9px 18px;background:#1E5C2E;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px">🖨 Imprimir / Guardar como PDF</button></div>
    </body></html>`
    const win = window.open('', '_blank')
    if (!win) { alert('El navegador bloqueó la ventana: permití ventanas emergentes para esta página'); return }
    win.document.write(html)
    win.document.close()
  }

  return (
    <div>
      <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Rentabilidad por lote</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: '1.25rem' }}>
        <div style={{ fontSize: 12, color: S.muted }}>
          Insumos desde las Órdenes de trabajo de cada lote · Alquiler del año de campaña (jul–jun) prorrateado por hectárea: 30% al trigo y 70% a la gruesa que sigue (100% si no hay trigo) · Precio de venta proyectado sobre lo efectivamente vendido
          {moneda === 'USD' && <div style={{ marginTop: 4 }}>En dólares: cada monto se convierte con el dólar del día de su operación{estimados > 0 ? <span style={{ color: S.amber }}> · {estimados} monto{estimados !== 1 ? 's' : ''} sin dólar cargado (se usó el más cercano en fecha)</span> : ''}.</div>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button onClick={imprimirRentabilidad} title="Resumen de lo que estás viendo con los filtros (cultivo, campaña, campo, lote), listo para imprimir o guardar en PDF"
          style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: S.surface, border: `1px solid ${S.border}`, color: S.accent, borderRadius: 6, cursor: 'pointer' }}>🖨 PDF</button>
        <div style={{ display: 'flex', border: `1px solid ${S.border}`, borderRadius: 6, overflow: 'hidden' }}>
          {['USD', 'ARS'].map(m => (
            <button key={m} onClick={() => setMoneda(m)} style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, border: 'none', cursor: 'pointer', background: moneda === m ? S.accent : S.surface, color: moneda === m ? '#fff' : S.muted }}>{m === 'USD' ? 'USD' : 'Pesos'}</button>
          ))}
        </div>
        </div>
      </div>

      {/* Filtros */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '.75rem', marginBottom: '1.25rem' }}>
        <div><Label>Campaña</Label>
          <select value={filtroCampana} onChange={e => setFiltroCampana(e.target.value)} style={inputStyle}>
            <option value="">Todas</option>
            {campanas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>
        <div><Label>Campo</Label>
          <select value={filtroCampo} onChange={e => { setFiltroCampo(e.target.value); setFiltroLote('') }} style={inputStyle}>
            <option value="">Todos</option>
            {campos.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>
        <div><Label>Lote</Label>
          <select value={filtroLote} onChange={e => setFiltroLote(e.target.value)} style={inputStyle} disabled={!filtroCampo}>
            <option value="">{filtroCampo ? 'Todos los lotes' : '— Elegí un campo —'}</option>
            {lotesDelCampoFiltro.map(l => <option key={l.id} value={l.id}>Lote {l.numero}</option>)}
          </select>
        </div>
        <div><Label>Cultivo</Label>
          <select value={filtroCultivo} onChange={e => setFiltroCultivo(e.target.value)} style={inputStyle}>
            <option value="">Todos</option>
            {CULTIVOS.map(c => <option key={c}>{c}</option>)}
          </select>
        </div>
      </div>

      {(() => {
        const cultivosF = [...new Set(filas.map(f => f.cultivo).filter(Boolean))]
        if (!cultivosF.length) return null
        return (
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '10px 14px', marginBottom: '1rem' }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Precio para proyectar lo cosechado sin vender</div>
            <div style={{ fontSize: 11, color: S.hint, marginBottom: 8 }}>Se usa primero lo vendido y los contratos a futuro de ese cultivo. Si no hay, el precio de pizarra que cargues acá (USD/tn, queda guardado).</div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {cultivosF.map(c => {
                const fte = fuentePrecio(c)
                const usaManual = !fte || fte.startsWith('pizarra')
                return (
                  <div key={c} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <strong>{c}</strong>
                    <span style={{ color: S.muted }}>pizarra USD</span>
                    <input key={c + (preciosManual[c] || '')} type="number" defaultValue={preciosManual[c] || ''} placeholder="ej. 210"
                      onBlur={e => { if (String(e.target.value) !== String(preciosManual[c] || '')) guardarPrecioManual(c, e.target.value) }}
                      style={{ width: 80, padding: '4px 6px', fontSize: 12, border: `1px solid ${S.border}`, borderRadius: 4, fontFamily: 'monospace' }} />
                    <span style={{ color: S.muted }}>/tn</span>
                    <span style={{ fontSize: 11, color: usaManual ? S.amber : S.green }}>{fte ? `· usa: ${fte}` : '· sin precio'}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })()}

      {filas.length === 0 && (
        <div style={{ padding: '2rem', textAlign: 'center', color: S.hint, background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8 }}>
          No hay cosechas cargadas que coincidan con estos filtros. Cargá la cosecha del lote en la pestaña "Cosechas" para que aparezca acá.
        </div>
      )}

      {filas.map(f => {
        const abierto = detalleAbierto === f.key
        return (
          <Card key={f.key} style={{ marginBottom: '1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{f.campoNombre} · {f.loteNombre}</div>
                <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>{f.cultivo || 'sin cultivo cargado aún'} · {numAR(f.ha, 1)} ha</div>
                {f.sinCosechaAun && (
                  <div style={{ fontSize: 11, color: S.amber, background: S.amberLight, display: 'inline-block', padding: '2px 8px', borderRadius: 4, marginTop: 4, fontWeight: 600 }}>
                    🌱 Sembrado, sin cosechar todavía — los costos ya se van acumulando
                  </div>
                )}
              </div>
              <button onClick={() => setDetalleAbierto(abierto ? null : f.key)}
                style={{ padding: '6px 14px', fontSize: 12, background: 'transparent', border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer' }}>
                {abierto ? 'Ocultar detalle de insumos' : 'Ver detalle de insumos'}
              </button>
            </div>

            {/* Indicadores */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10, marginBottom: abierto ? '1.25rem' : 0 }}>
              {[
                { label: 'Rendimiento', val: f.sinCosechaAun ? 'Sin cosechar' : `${numAR(f.rtoQqHa, 1)} tn/ha`, sub: f.sinCosechaAun ? '—' : `${numAR(f.kg / 1000, 1)} tn totales` },
                { label: 'Ingresos (proy.)', val: f.sinCosechaAun ? '—' : (f.precioTn ? `${M}${numAR(f.ingresos)}` : 'Sin precio ref.'), sub: f.sinCosechaAun ? 'todavía no hay cosecha' : (f.precioTn ? `${M}${numAR(f.precioTn)}/tn · ${f.fuentePrecioTn}` : 'poné un precio de pizarra arriba'), color: S.green },
                { label: 'Costos directos', val: `${M}${numAR(f.costosDirectos)}`, sub: `Insumos ${M}${numAR(f.costoInsumos)} · Labores ${M}${numAR(f.costoLabores)} · Alquiler ${M}${numAR(f.costoAlquiler)}${f.costoGastos ? ' · Gastos $' + numAR(f.costoGastos) : ''}`, color: S.red },
                { label: 'Margen Bruto', val: f.mb === null ? '—' : `${M}${numAR(f.mb)}`, sub: f.mb === null ? 'a definir con la cosecha' : `${M}${numAR(f.mbHa)}/ha`, color: f.mb === null ? S.muted : (f.mb >= 0 ? S.green : S.red) },
              ].map((m, i) => (
                <div key={i} style={{ background: S.bg, borderRadius: 8, padding: '.75rem .9rem' }}>
                  <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', marginBottom: 4 }}>{m.label}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'monospace', color: m.color || S.text }}>{m.val}</div>
                  <div style={{ fontSize: 11, color: S.hint, marginTop: 2 }}>{m.sub}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginTop: 10 }}>
              {[
                { label: 'MB / Costos Directos', val: f.mbCD !== null ? f.mbCD.toFixed(2) : '—' },
                { label: 'Rentabilidad', val: f.rentabilidadPct !== null ? `${numAR(f.rentabilidadPct, 1)}%` : '—' },
                { label: 'Rto. indiferencia', val: f.rtoIndifTnHa !== null ? `${numAR(f.rtoIndifTnHa, 2)} tn/ha` : '—', sub: 'necesario para cubrir costos' },
              ].map((m, i) => (
                <div key={i} style={{ background: S.accentLight, borderRadius: 8, padding: '.75rem .9rem' }}>
                  <div style={{ fontSize: 10, color: S.accent, textTransform: 'uppercase', marginBottom: 4 }}>{m.label}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'monospace', color: S.accent }}>{m.val}</div>
                  {m.sub && <div style={{ fontSize: 10, color: S.muted, marginTop: 2 }}>{m.sub}</div>}
                </div>
              ))}
            </div>

            {abierto && (
              <div style={{ marginTop: '1.25rem' }}>
                {f.detalleArriendo.length > 0 && (
                  <div style={{ marginBottom: '1.25rem' }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>
                      Alquiler del campo · {Math.round(f.pctAlquiler * 100)}% del año {f.esTrigo ? '(trigo: el 70% va a la gruesa que sigue)' : f.hayTrigo ? '(gruesa después de trigo: el 30% lo lleva el trigo)' : '(sin trigo en la campaña: todo a este cultivo)'}
                    </div>
                    <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                      {f.detalleArriendo.map((a, i) => (
                        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 10px', fontSize: 12, borderBottom: i < f.detalleArriendo.length - 1 ? `1px solid ${S.border}` : 'none' }}>
                          <span>{a.fecha ? new Date(a.fecha + 'T12:00:00').toLocaleDateString('es-AR') : '—'} {a.estadoPago === 'pendiente' && <span style={{ color: S.amber, fontWeight: 600 }}> · pendiente de pago</span>}</span>
                          <span style={{ fontFamily: 'monospace' }}>{M}{numAR(a.montoTotal)} total <strong style={{ marginLeft: 8 }}>{M}{numAR(a.montoProrrateado)} en este lote</strong></span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>Órdenes de trabajo de este lote</div>
                {f.detalleOrdenes.length === 0
                  ? <div style={{ fontSize: 13, color: S.hint }}>Sin órdenes de trabajo cargadas todavía para este lote.</div>
                  : f.detalleOrdenes.map((o, oi) => (
                    <div key={oi} style={{ border: `1px solid ${S.border}`, borderRadius: 8, marginBottom: 8, overflow: 'hidden' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: S.bg }}>
                        <div>
                          <span style={{ fontWeight: 700, fontSize: 13 }}>{o.tipo}</span>
                          <span style={{ color: S.muted, fontSize: 12, marginLeft: 8 }}>{o.fecha ? new Date(o.fecha + 'T12:00:00').toLocaleDateString('es-AR') : '—'}</span>
                          {/* Trabajo propio (maquinaria de Servicios): no hay pago, es un canje
                              interno valorizado — nunca "pendiente de pago" */}
                          {o.esPropia
                            ? <span style={{ color: o.sinPrecio ? S.amber : S.muted, fontWeight: 600, fontSize: 11, marginLeft: 8 }}>🔧 trabajo propio{o.sinPrecio ? ' · sin precio' : ''}</span>
                            : o.estadoPago === 'pendiente' && <span style={{ color: S.amber, fontWeight: 600, fontSize: 11, marginLeft: 8 }}>⏳ pendiente de pago</span>}
                        </div>
                      </div>
                      {/* Igual que el PDF: productos, la labor en su propio renglón y el total al pie */}
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, tableLayout: 'fixed' }}>
                        <colgroup><col style={{ width: '36%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /><col style={{ width: '16%' }} /></colgroup>
                        <tbody>
                          {o.insumos.map((d, di) => (
                            <tr key={di} style={{ borderTop: `1px solid ${S.border}` }}>
                              <td style={{ padding: '5px 12px', fontWeight: 600 }}>{d.nombre}</td>
                              <td style={{ padding: '5px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{d.cantHa ? `${numAR(d.cantHa, 2)} ${d.unidad}/ha` : ''}</td>
                              <td style={{ padding: '5px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{numAR(d.cantTotal, 2)} {d.unidad}</td>
                              <td style={{ padding: '5px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{d.precio ? `${M}${numAR(d.precio, 2)}` : <span style={{ color: S.amber }}>sin precio ref.</span>}</td>
                              <td style={{ padding: '5px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{M}{numAR(d.subtotal)}</td>
                            </tr>
                          ))}
                          <tr style={{ borderTop: `1px solid ${S.border}` }}>
                            <td style={{ padding: '5px 12px', fontWeight: 600 }}>Labor — {o.esPropia ? 'trabajo propio' : (o.proveedor || 'contratista')}</td>
                            <td></td>
                            <td style={{ padding: '5px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{f.ha ? `${numAR(f.ha, 1)} ha` : ''}</td>
                            <td style={{ padding: '5px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{o.costoLabores && f.ha ? `${M}${numAR(o.costoLabores / f.ha, 2)}/ha` : ''}</td>
                            <td style={{ padding: '5px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: o.costoLabores ? S.text : S.amber }}>
                              {o.costoLabores ? `${M}${numAR(o.costoLabores)}` : (o.esPropia ? '—' : 'sin precio (falta la factura)')}
                            </td>
                          </tr>
                          <tr style={{ borderTop: `2px solid ${S.text}`, background: S.bg }}>
                            <td style={{ padding: '6px 12px', fontWeight: 700, fontSize: 12 }} colSpan={4}>Total {o.tipo} {o.fecha ? new Date(o.fecha + 'T12:00:00').toLocaleDateString('es-AR') : ''}</td>
                            <td style={{ padding: '6px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, fontSize: 12 }}>{M}{numAR(o.costoTotal)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  ))
                }
              </div>
            )}
          </Card>
        )
      })}
    </div>
  )
}

// ── TAB LLUVIAS ──
const MESES_LLUVIA = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

// Lugar por defecto de las lluvias: el campo donde está el feedlot (igual
// que en el celular). Antes la PC usaba "Feedlot" y el celular "Bobo/Ramonda",
// así que en la PC no aparecía lo que se cargaba desde el celular.
const LUGAR_LLUVIA_DEF = 'Bobo/Ramonda'

function TabLluvias({ usuario }) {
  const [lluvias, setLluvias] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ fecha: hoyLocal(), mm: '', lugar: LUGAR_LLUVIA_DEF, observaciones: '' })
  // Cada lugar (feedlot y cada campo) tiene su pluviómetro: los totales son por lugar
  const [lugares, setLugares] = useState([LUGAR_LLUVIA_DEF])
  const [filtroLugar, setFiltroLugar] = useState(LUGAR_LLUVIA_DEF)
  const [nombres, setNombres] = useState({})
  const [guardando, setGuardando] = useState(false)
  const [filtroAnio, setFiltroAnio] = useState(new Date().getFullYear())

  useEffect(() => { cargar() }, [])

  async function cargar() {
    setLoading(true)
    const [{ data }, { data: ca }, { data: us }] = await Promise.all([
      supabase.from('lluvias').select('*').order('fecha', { ascending: false }),
      supabase.from('campos').select('nombre').order('nombre'),
      supabase.from('usuarios').select('id, nombre'),
    ])
    setLluvias(data || [])
    setLugares([LUGAR_LLUVIA_DEF, ...(ca || []).map(c => c.nombre).filter(n => n !== LUGAR_LLUVIA_DEF)])
    setNombres(Object.fromEntries((us || []).map(u => [u.id, u.nombre])))
    setLoading(false)
  }

  async function guardar() {
    if (!form.fecha || !form.mm) { alert('Completá la fecha y los milímetros'); return }
    const yaExiste = lluvias.find(l => l.fecha === form.fecha && (l.lugar || LUGAR_LLUVIA_DEF) === form.lugar)
    if (yaExiste && !confirm(`Ya hay un registro para el ${new Date(form.fecha+'T12:00:00').toLocaleDateString('es-AR')} (${yaExiste.mm} mm). ¿Agregar otro de todas formas?`)) return
    setGuardando(true)
    await supabase.from('lluvias').insert({ fecha: form.fecha, mm: parseFloat(form.mm), lugar: form.lugar || LUGAR_LLUVIA_DEF, observaciones: form.observaciones || null, registrado_por: usuario?.id })
    await cargar()
    setShowForm(false)
    setForm({ fecha: hoyLocal(), mm: '', lugar: form.lugar, observaciones: '' })
    setGuardando(false)
  }

  async function eliminar(id) {
    if (!confirm('¿Eliminar este registro de lluvia?')) return
    await supabase.from('lluvias').delete().eq('id', id)
    await cargar()
  }

  if (loading) return <Loader />

  const anios = [...new Set(lluvias.map(l => new Date(l.fecha + 'T12:00:00').getFullYear()))].sort((a, b) => b - a)
  if (anios.length === 0) anios.push(new Date().getFullYear())

  const lluviasL = lluvias.filter(l => !filtroLugar || (l.lugar || LUGAR_LLUVIA_DEF) === filtroLugar)
  const delAnio = lluviasL.filter(l => new Date(l.fecha + 'T12:00:00').getFullYear() === filtroAnio)
  const totalAnio = delAnio.reduce((s, l) => s + (l.mm || 0), 0)
  const hoy = new Date()
  const totalMesActual = lluviasL.filter(l => {
    const f = new Date(l.fecha + 'T12:00:00')
    return f.getFullYear() === hoy.getFullYear() && f.getMonth() === hoy.getMonth()
  }).reduce((s, l) => s + (l.mm || 0), 0)
  const ultimos30 = lluviasL.filter(l => new Date(l.fecha + 'T12:00:00') >= new Date(Date.now() - 30 * 86400000)).reduce((s, l) => s + (l.mm || 0), 0)

  // Totales por mes del año filtrado, para la tabla y el gráfico
  const porMes = Array.from({ length: 12 }, (_, i) => ({
    mes: i,
    label: MESES_LLUVIA[i],
    mm: delAnio.filter(l => new Date(l.fecha + 'T12:00:00').getMonth() === i).reduce((s, l) => s + (l.mm || 0), 0),
  }))
  const maxMm = Math.max(...porMes.map(m => m.mm), 10)

  // Gráfico de barras simple, en SVG, sin librerías externas
  const chartW = 700, chartH = 220, padL = 40, padB = 30, padT = 10
  const barW = (chartW - padL - 10) / 12
  const escalaY = (chartH - padT - padB) / maxMm

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Registro de lluvias</div>
          <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>Registro general del establecimiento</div>
        </div>
        <button onClick={() => setShowForm(!showForm)}
          style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
          + Registrar lluvia
        </button>
      </div>

      {showForm && (
        <Card titulo="Nuevo registro de lluvia">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '1rem', marginBottom: '1rem' }}>
            <div><Label>Fecha *</Label><input type="date" value={form.fecha} onChange={e => setForm({...form, fecha: e.target.value})} style={inputStyle} /></div>
            <div><Label>Lugar *</Label><select value={form.lugar} onChange={e => setForm({...form, lugar: e.target.value})} style={inputStyle}>{lugares.map(l => <option key={l} value={l}>{l}</option>)}</select></div>
            <div><Label>Milímetros *</Label><input type="number" value={form.mm} onChange={e => setForm({...form, mm: e.target.value})} placeholder="ej. 25" style={{ ...inputStyle, fontFamily: 'monospace', fontWeight: 600 }} /></div>
            <div><Label>Observaciones</Label><input type="text" value={form.observaciones} onChange={e => setForm({...form, observaciones: e.target.value})} placeholder="opcional" style={inputStyle} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={guardar} disabled={guardando} style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Guardar'}</button>
            <button onClick={() => setShowForm(false)} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </Card>
      )}

      {/* Métricas rápidas */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: '1.25rem' }}>
        {[
          { label: 'Últimos 30 días', val: `${ultimos30.toLocaleString('es-AR')} mm` },
          { label: `Este mes (${MESES_LLUVIA[hoy.getMonth()]})`, val: `${totalMesActual.toLocaleString('es-AR')} mm` },
          { label: `Acumulado ${filtroAnio}`, val: `${totalAnio.toLocaleString('es-AR')} mm`, color: S.accent },
        ].map((m, i) => (
          <div key={i} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem' }}>
            <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', marginBottom: 4 }}>{m.label}</div>
            <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', color: m.color || S.text }}>{m.val}</div>
          </div>
        ))}
      </div>

      {/* Selector de año */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '1rem' }}>
        <Label>Año</Label>
        <select value={filtroAnio} onChange={e => setFiltroAnio(parseInt(e.target.value))} style={{ ...inputStyle, width: 120 }}>
          {anios.map(a => <option key={a} value={a}>{a}</option>)}
        </select>
        <Label>Lugar</Label>
        <select value={filtroLugar} onChange={e => setFiltroLugar(e.target.value)} style={{ ...inputStyle, width: 220 }}>
          {[...new Set([...lugares, ...lluvias.map(l => l.lugar || LUGAR_LLUVIA_DEF)])].map(l => <option key={l} value={l}>{l}{lluvias.some(x => (x.lugar || LUGAR_LLUVIA_DEF) === l) ? '' : ' (sin datos)'}</option>)}
        </select>
      </div>

      {/* Gráfico de barras por mes */}
      <Card titulo={`Lluvia por mes — ${filtroAnio}`}>
        <svg viewBox={`0 0 ${chartW} ${chartH}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
          {/* Líneas guía horizontales */}
          {[0.25, 0.5, 0.75, 1].map(f => (
            <line key={f} x1={padL} x2={chartW - 10} y1={chartH - padB - maxMm * f * escalaY} y2={chartH - padB - maxMm * f * escalaY} stroke={S.border} strokeWidth="1" />
          ))}
          {porMes.map((m, i) => {
            const h = m.mm * escalaY
            const x = padL + i * barW + barW * 0.15
            const w = barW * 0.7
            const y = chartH - padB - h
            return (
              <g key={i}>
                <rect x={x} y={y} width={w} height={h} rx={3} fill={m.mes === hoy.getMonth() && filtroAnio === hoy.getFullYear() ? S.accent : '#6FA8DC'} />
                {m.mm > 0 && <text x={x + w / 2} y={y - 4} textAnchor="middle" fontSize="10" fill={S.muted} fontFamily="monospace">{m.mm}</text>}
                <text x={x + w / 2} y={chartH - padB + 14} textAnchor="middle" fontSize="10" fill={S.muted}>{m.label}</text>
              </g>
            )
          })}
          <line x1={padL} x2={padL} y1={padT} y2={chartH - padB} stroke={S.border} strokeWidth="1" />
          <line x1={padL} x2={chartW - 10} y1={chartH - padB} y2={chartH - padB} stroke={S.border} strokeWidth="1" />
        </svg>
      </Card>

      {/* Tabla mensual */}
      <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden', marginBottom: '1.5rem' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: S.bg }}>
            {['Mes', 'Mm acumulados'].map(h => (
              <th key={h} style={{ padding: '8px 12px', textAlign: h === 'Mm acumulados' ? 'right' : 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
            ))}
          </tr></thead>
          <tbody>
            {porMes.map(m => (
              <tr key={m.mes} style={{ borderBottom: `1px solid ${S.border}` }}>
                <td style={{ padding: '7px 12px' }}>{m.label}</td>
                <td style={{ padding: '7px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: m.mm > 0 ? 700 : 400, color: m.mm > 0 ? S.accent : S.hint }}>{m.mm > 0 ? `${m.mm.toLocaleString('es-AR')} mm` : '—'}</td>
              </tr>
            ))}
            <tr style={{ background: S.bg, borderTop: `2px solid ${S.border}` }}>
              <td style={{ padding: '7px 12px', fontWeight: 700 }}>Total {filtroAnio}</td>
              <td style={{ padding: '7px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: S.accent }}>{totalAnio.toLocaleString('es-AR')} mm</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Listado de registros individuales */}
      <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>Registros individuales</div>
      <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ background: S.bg }}>
            {['Fecha', 'Lugar', 'Mm', 'Cargó', 'Observaciones', ''].map(h => (
              <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
            ))}
          </tr></thead>
          <tbody>
            {lluvias.length === 0 && <tr><td colSpan={4} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay lluvias registradas.</td></tr>}
            {lluvias.map(l => (
              <tr key={l.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                <td style={{ padding: '7px 12px', fontFamily: 'monospace', fontSize: 12 }}>{new Date(l.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })}</td>
                <td style={{ padding: '7px 12px', fontSize: 12 }}>{l.lugar || LUGAR_LLUVIA_DEF}</td>
                <td style={{ padding: '7px 12px', fontFamily: 'monospace', fontWeight: 700, color: S.accent }}>{l.mm} mm</td>
                <td style={{ padding: '7px 12px', fontSize: 12, color: S.muted }}>{nombres[l.registrado_por] || '—'}</td>
                <td style={{ padding: '7px 12px', color: S.muted, fontSize: 12 }}>{l.observaciones || '—'}</td>
                <td style={{ padding: '7px 12px' }}>
                  <button onClick={() => eliminar(l.id)} style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
