import React from 'react'
import { useState, useEffect } from 'react'
import { supabase } from '../supabase'
import { hoyLocal, fechaLocal } from '../shared/dateUtils'
import { Loader } from './UI'
import { registrarVenta } from '../shared/ventasLogic'
import { parsearReporteCaravanas, guardarLecturasCaravana } from '../shared/caravanasLogic'
import SelectBuscable from './SelectBuscable'
import { useBorrador } from '../shared/useBorrador'
import { calcularIndicadoresFeedlot } from '../shared/gdpLogic'
import { traerTodo } from '../shared/traerTodo'
import { armarPesadasPorCorral, estimarPesosCorrales } from '../shared/pesoCorralLogic'

const CM = { bg: '#1A2E1A', surface: '#243324', surface2: '#2E3F2E', border: '#3A4F3A', text: '#E8F0E8', muted: '#8FA88F', green: '#7EC87E', amber: '#F5C97A', red: '#F09595', blue: '#7EB8F7', mono: "'IBM Plex Mono', monospace", sans: "'IBM Plex Sans', sans-serif" }

// Suma días corridos a una fecha (YYYY-MM-DD) y devuelve el resultado en el
// mismo formato — usado para calcular solo el vencimiento a partir del
// plazo en días, sin tener que escribirlo a mano por separado.
function calcularVencimiento(fechaBase, plazoDias) {
  if (!fechaBase || !plazoDias) return null
  const d = new Date(fechaBase + 'T12:00:00')
  d.setDate(d.getDate() + parseInt(plazoDias))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function MobileTopbar({ titulo, sub, onBack }) {
  return (
    <div style={{ background: CM.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${CM.border}` }}>
      {onBack && <button onClick={onBack} style={{ background: 'none', border: 'none', color: CM.green, fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>}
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
  bg: '#F7F5F0', surface: '#fff', border: '#E2DDD6', borderStrong: '#C8C2B8',
  text: '#1A1916', muted: '#6B6760', hint: '#9E9A94',
  accent: '#1A3D6B', accentLight: '#E8EFF8',
  green: '#1E5C2E', greenLight: '#E8F4EB',
  amber: '#7A4500', amberLight: '#FDF0E0',
  red: '#7A1A1A', redLight: '#FDF0F0',
}

function Badge({ children, type = 'neutral' }) {
  const styles = {
    ok:      { background: S.greenLight, color: S.green },
    warn:    { background: S.amberLight, color: S.amber },
    red:     { background: S.redLight, color: S.red },
    info:    { background: S.accentLight, color: S.accent },
    neutral: { background: S.bg, color: S.muted, border: `1px solid ${S.border}` },
  }
  return <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 5, fontSize: 10, fontWeight: 600, fontFamily: 'monospace', ...styles[type] }}>{children}</span>
}

function Campo({ label, children, hint }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <label style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</label>
      {children}
      {hint && <span style={{ fontSize: 10, color: S.hint }}>{hint}</span>}
    </div>
  )
}

const inputStyle = { width: '100%', padding: '9px 12px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 13, background: S.surface, boxSizing: 'border-box', fontFamily: "'IBM Plex Sans', sans-serif", color: S.text }
const inputReadonly = { ...inputStyle, background: S.bg, color: S.muted, cursor: 'default' }

// Carga jsPDF desde CDN y genera PDF descargable
async function generarPdfVenta(titulo, filas, info) {
  if (!window.jspdf) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
      script.onload = resolve
      script.onerror = reject
      document.head.appendChild(script)
    })
  }
  const { jsPDF } = window.jspdf
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })

  // Header
  doc.setFillColor(26, 61, 107)
  doc.rect(0, 0, 210, 22, 'F')
  doc.setTextColor(255, 255, 255)
  doc.setFontSize(14)
  doc.setFont('helvetica', 'bold')
  doc.text('RAMONDA HNOS. S.A.', 14, 10)
  doc.setFontSize(9)
  doc.setFont('helvetica', 'normal')
  doc.text('Resumen de Venta', 14, 17)
  doc.text(`Generado: ${new Date().toLocaleDateString('es-AR')}`, 196, 17, { align: 'right' })

  // Título
  doc.setTextColor(0, 0, 0)
  doc.setFontSize(12)
  doc.setFont('helvetica', 'bold')
  doc.text(titulo, 14, 32)

  // Info general
  doc.setFontSize(9)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(100, 100, 100)
  let y = 40
  info.forEach(([label, val]) => {
    doc.setFont('helvetica', 'bold')
    doc.text(label + ':', 14, y)
    doc.setFont('helvetica', 'normal')
    doc.text(String(val || '—'), 55, y)
    y += 6
  })

  // Tabla
  y += 4
  doc.setFillColor(240, 240, 240)
  doc.rect(14, y - 4, 182, 7, 'F')
  doc.setFontSize(8)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(60, 60, 60)
  const cols = filas[0]
  const colW = Math.floor(182 / cols.length)
  cols.forEach((h, i) => doc.text(h, 14 + i * colW, y))
  y += 6

  doc.setFont('helvetica', 'normal')
  doc.setTextColor(0, 0, 0)
  filas.slice(1).forEach((row, ri) => {
    if (ri % 2 === 0) { doc.setFillColor(250, 250, 250); doc.rect(14, y - 4, 182, 6, 'F') }
    row.forEach((cell, i) => doc.text(String(cell || '—'), 14 + i * colW, y))
    y += 6
    if (y > 270) { doc.addPage(); y = 20 }
  })

  // Footer
  doc.setFontSize(7)
  doc.setTextColor(150, 150, 150)
  doc.text('Ramonda Hnos. S.A. — Sistema de gestión', 14, 285)

  const nombreArchivo = titulo.replace(/[^a-zA-Z0-9]/g, '_') + '_' + hoyLocal() + '.pdf'
  doc.save(nombreArchivo)
}

export default function Ventas({ usuario, mobile, nav }) {
  const [tab, setTab] = useState('ventas')
  const [loading, setLoading] = useState(true)
  const [ventas, setVentas] = useState([])
  const [lotes, setLotes] = useState([])
  const [corrales, setCorrales] = useState([])
  const [gdpPorCorral, setGdpPorCorral] = useState({})
  const [caravanasVentaGuardadas, setCaravanasVentaGuardadas] = useState({}) // { [ventaId]: [...] | 'cargando' }

  async function cargarCaravanasDeVenta(ventaId) {
    setCaravanasVentaGuardadas(prev => ({ ...prev, [ventaId]: 'cargando' }))
    const { data, error } = await supabase.from('caravanas_lecturas').select('*').eq('venta_id', ventaId).eq('tipo', 'venta').order('numero_caravana')
    if (error) { alert('Error al cargar las caravanas guardadas: ' + error.message); setCaravanasVentaGuardadas(prev => ({ ...prev, [ventaId]: [] })); return }
    setCaravanasVentaGuardadas(prev => ({ ...prev, [ventaId]: data || [] }))
  }

  async function borrarCaravanaVenta(id, ventaId) {
    if (!confirm('¿Borrar esta lectura de caravana?')) return
    const { error } = await supabase.from('caravanas_lecturas').delete().eq('id', id)
    if (error) { alert('Error al borrar: ' + error.message); return }
    await cargarCaravanasDeVenta(ventaId)
  }
  const [compradores, setCompradores] = useState([])

  const [ventasSinPrecio, setVentasSinPrecio] = useState([])
  const [todasVentasSinPrecio, setTodasVentasSinPrecio] = useState([])
  const [editandoVenta, setEditandoVenta] = useState(null)
  const [editandoBanner, setEditandoBanner] = useState(null)
  const [pagosVenta, setPagosVenta] = useState({})
  const [registrandoPago, setRegistrandoPago] = useState(null)
  const [guardandoPagoVenta, setGuardandoPagoVenta] = useState(false)
  const [pagosExpandidos, setPagosExpandidos] = useState({})
  const [mostrarArchivadas, setMostrarArchivadas] = useState(false)
  const [verPagosArchivadaVenta, setVerPagosArchivadaVenta] = useState(null)
  // Cheque rechazado: el comprador lo reemplaza por efectivo/transferencia.
  // { pagoId, forma, fecha, caja2 } del cobro que se está reemplazando.
  const [reemplazoCheque, setReemplazoCheque] = useState(null)
  const [guardandoReemplazo, setGuardandoReemplazo] = useState(false)
  const [filtroArchivadas, setFiltroArchivadas] = useState({ comprador: '', desde: '', hasta: '' })
  const [filtroVentas, setFiltroVentas] = useState('')
  const [grupoExpandido, setGrupoExpandido] = useState(null)
  const [filtroGestion, setFiltroGestion] = useState('')
  const [filtroCuentas, setFiltroCuentas] = useState('')
  const [showDetalleMeses, setShowDetalleMeses] = useState(false)
  const [showDetalleListos, setShowDetalleListos] = useState(false)
  const [showDetalleKg, setShowDetalleKg] = useState(false)
  const [showDetallePrecio, setShowDetallePrecio] = useState(false)
  const [editandoComercial, setEditandoComercial] = useState(null)
  const [gcVersion, setGcVersion] = useState(0)
  const [formComercial, setFormComercial] = useState({ monto_facturado: '', iva_pct: '10.5', descuento_monto: '', descuento_descripcion: '', tiene_retencion: false, plazo_dias: '', fecha_vencimiento: '', sinGuia: {} })
  const [formPagoVto, setFormPagoVto] = useState('')
  const [formPagos, setFormPagos] = useState([])
  const [chequesParalelos, setChequesParalelos] = useState([])
  // Nueva venta - pasos
  const [paso, setPaso] = useState(1)
  const [form, setForm] = useBorrador('venta-form', {
    fecha: hoyLocal(),
    corral_id: '', cantidad: '', kg_vivo: '', desbaste: '8',
    precio_kg: '', comprador: '', remito: '', forma_pago: 'Contado', observaciones: '',
    monto_facturado: '', iva_pct: '10.5', plazo_dias: '',
  })
  // Multi-corral
  const [corralesVenta, setCorralesVenta] = useState([{ corral_id: '', cantidad: '', kg_vivo: '' }])
  // Estado simple del formulario cuando se usa desde el celular (sin precio/comercial)
  const [compradorM, setCompradorM] = useState('')
  const [observacionesM, setObservacionesM] = useState('')
  const [guardandoM, setGuardandoM] = useState(false)
  const [vistaM, setVistaM] = useState('cargar') // celular: 'cargar' o 'negocio'

  async function guardarVentaMobile() {
    const validos = corralesVenta.filter(c => c.corral_id && c.cantidad && c.kg_vivo)
    if (validos.length === 0) { alert('Completá al menos un corral con cantidad y kg'); return }
    setGuardandoM(true)
    const compradorFinal = compradorM || null
    const { error, cantidadVentas } = await registrarVenta(supabase, {
      corralesVenta: validos, desbastePct: 8,
      comprador: compradorFinal, observaciones: observacionesM, usuario,
    })
    if (error) { alert('Error al guardar: ' + error.message); setGuardandoM(false); return }
    await cargar()
    alert(`${cantidadVentas > 1 ? `${cantidadVentas} ventas registradas` : 'Venta registrada'} correctamente.`)
    nav && nav('home')
    setGuardandoM(false)
  }
  const [guardando, setGuardando] = useState(false)
  const [ventaConfirmada, setVentaConfirmada] = useState(null)

  useEffect(() => { cargar(); cargarChequesParalelos() }, [])

  // ── Cheque rechazado ──────────────────────────────────────────────────────
  // Cuando un cheque recibido en un cobro vuelve rechazado y el comprador lo
  // reemplaza por efectivo o transferencia: el cheque queda en la cartera
  // como RECHAZADO (no se borra, así queda la historia), el ingreso de caja
  // del cheque se reemplaza por uno nuevo con la fecha y la caja del pago
  // real, y el cobro pasa a decir con qué se pagó. El monto del cobro no
  // cambia, así que la venta sigue igual de cobrada.
  async function reemplazarChequeRechazado(p, v, corralesStr) {
    const r = reemplazoCheque
    if (!r || !r.fecha) { alert('Poné la fecha en que te pagó'); return }
    if (guardandoReemplazo) return
    const { data: chs } = await supabase.from('cheques').select('id, numero, estado, beneficiario').eq('pago_venta_id', p.id)
    const numero = p.numero_cheque || chs?.[0]?.numero || 's/n'
    const entregados = (chs || []).filter(c => c.estado === 'entregado')
    let aviso = `¿Marcar el cheque #${numero} como RECHAZADO y registrar que ${v.comprador || 'el comprador'} lo pagó en ${r.forma} (${r.caja2 ? 'Caja 2' : 'Caja 1'}) el ${new Date(r.fecha + 'T12:00:00').toLocaleDateString('es-AR')}?`
    if (entregados.length > 0) aviso += `\n\nOjo: este cheque figura ENTREGADO${entregados[0].beneficiario ? ' a ' + entregados[0].beneficiario : ''}. Si te lo devolvieron, ese pago quedó sin cubrir: revisalo en su módulo.`
    if (!confirm(aviso)) return
    setGuardandoReemplazo(true)
    const monto = p.monto
    const desc = 'Venta ' + corralesStr + ' ' + (v.comprador || '') + ` (reemplaza cheque #${numero} rechazado)`
    // 1) El ingreso nuevo, con la fecha y la caja reales del pago.
    const { data: nuevo, error: eIns } = r.caja2
      ? await supabase.from('caja_paralela').insert({ fecha: r.fecha, tipo: 'ingreso', descripcion: desc, monto, pago_venta_id: p.id }).select().single()
      : await supabase.from('caja_oficial').insert({ fecha: r.fecha, tipo: 'ingreso', categoria: 'Cobro venta hacienda', descripcion: desc, monto, forma_pago: r.forma, pago_venta_id: p.id }).select().single()
    if (eIns) { alert('No se pudo registrar el ingreso: ' + eIns.message + '\n\nNo se cambió nada.'); setGuardandoReemplazo(false); return }
    // 2) El cheque queda RECHAZADO y se desvincula del ingreso viejo.
    const { error: eCh } = await supabase.from('cheques').update({ estado: 'rechazado', caja_oficial_id: null, caja_paralela_id: null, observaciones: `Rechazado — reemplazado por ${r.forma} el ${r.fecha}` }).eq('pago_venta_id', p.id)
    if (eCh) {
      await (r.caja2 ? supabase.from('caja_paralela') : supabase.from('caja_oficial')).delete().eq('id', nuevo.id)
      alert('No se pudo marcar el cheque como rechazado: ' + eCh.message + '\n\nNo se cambió nada.'); setGuardandoReemplazo(false); return
    }
    // 3) Se borra el ingreso viejo del cheque (el nuevo queda).
    if (r.caja2) {
      await supabase.from('caja_paralela').delete().eq('pago_venta_id', p.id).neq('id', nuevo.id)
      await supabase.from('caja_oficial').delete().eq('pago_venta_id', p.id)
    } else {
      await supabase.from('caja_oficial').delete().eq('pago_venta_id', p.id).neq('id', nuevo.id)
      await supabase.from('caja_paralela').delete().eq('pago_venta_id', p.id)
    }
    // 4) El cobro pasa a decir con qué se pagó.
    const { error: ePago } = await supabase.from('pagos_ventas').update({
      forma_pago: r.forma, fecha: r.fecha, es_paralelo: !!r.caja2,
      numero_cheque: null, banco: null, fecha_vencimiento_cheque: null, subtipo_cheque: null, librador_real: null,
      observaciones: `Reemplaza cheque #${numero} rechazado${p.observaciones ? ' — ' + p.observaciones : ''}`,
    }).eq('id', p.id)
    if (ePago) alert('El cheque quedó rechazado y la caja actualizada, pero no se pudo actualizar el cobro: ' + ePago.message)
    setReemplazoCheque(null); setGuardandoReemplazo(false)
    await cargar()
  }

  // Botón "↩ Rechazado" (solo en cobros con cheque) + el formulario chico.
  function botonChequeRechazado(p) {
    if (!['cheque', 'e-cheq'].includes(p.forma_pago)) return null
    const abierto = reemplazoCheque?.pagoId === p.id
    return (
      <button onClick={() => setReemplazoCheque(abierto ? null : { pagoId: p.id, forma: 'efectivo', fecha: hoyLocal(), caja2: !!p.es_paralelo })}
        title="El cheque volvió rechazado y el comprador lo pagó de otra forma"
        style={{ padding: '2px 8px', fontSize: 11, background: abierto ? S.amberLight : 'transparent', border: `1px solid ${S.amber}`, color: S.amber, borderRadius: 5, cursor: 'pointer', whiteSpace: 'nowrap' }}>
        ↩ Rechazado
      </button>
    )
  }
  function formChequeRechazado(p, v, corralesStr) {
    if (reemplazoCheque?.pagoId !== p.id) return null
    const r = reemplazoCheque
    const inp = { padding: '5px 8px', fontSize: 12, border: `1px solid ${S.border}`, borderRadius: 5, background: S.surface }
    return (
      <div style={{ padding: '8px 10px', background: S.amberLight, borderTop: `1px solid ${S.border}`, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12 }}>
        <span style={{ color: S.amber, fontWeight: 600 }}>Cheque rechazado → lo pagó en</span>
        <select value={r.forma} onChange={e => setReemplazoCheque({ ...r, forma: e.target.value })} style={inp}>
          <option value="efectivo">Efectivo</option>
          <option value="transferencia">Transferencia</option>
        </select>
        <input type="date" value={r.fecha} onChange={e => setReemplazoCheque({ ...r, fecha: e.target.value })} style={inp} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <input type="checkbox" checked={!!r.caja2} onChange={e => setReemplazoCheque({ ...r, caja2: e.target.checked })} /> Caja 2
        </label>
        <button onClick={() => reemplazarChequeRechazado(p, v, corralesStr)} disabled={guardandoReemplazo}
          style={{ padding: '5px 12px', fontSize: 12, fontWeight: 600, background: S.amber, border: 'none', color: '#fff', borderRadius: 5, cursor: 'pointer' }}>
          {guardandoReemplazo ? 'Guardando...' : `Confirmar ($${(p.monto || 0).toLocaleString('es-AR')})`}
        </button>
        <button onClick={() => setReemplazoCheque(null)} style={{ padding: '5px 10px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer' }}>Cancelar</button>
      </div>
    )
  }

  // Aviso antes de deshacer un cobro con un cheque que ya no está en cartera.
  async function confirmarDeshacerCobro(p) {
    const { data: chs } = await supabase.from('cheques').select('numero, estado, beneficiario').eq('pago_venta_id', p.id)
    const usado = (chs || []).find(c => c.estado && c.estado !== 'en_cartera')
    if (usado) {
      return confirm(`El cheque #${usado.numero || 's/n'} de este cobro figura "${usado.estado}"${usado.beneficiario ? ' (' + usado.beneficiario + ')' : ''}.\n\nSi volvió rechazado, usá "↩ Rechazado" en vez de borrarlo: así queda la historia del cheque.\n\n¿Borrar el cobro y el cheque igual?`)
    }
    return confirm('¿Deshacer este pago? Se eliminará de la caja y el cheque, si tenía.')
  }

  async function cargar() {
    try {
    const [{ data: v }, { data: l }, { data: c }, { data: ps }] = await Promise.all([
      supabase.from('ventas').select('*, corrales(numero), grupo_venta_id').order('creado_en', { ascending: false }),
      supabase.from('lotes').select('*').order('created_at', { ascending: false }),
      supabase.from('corrales').select('*').not('rol', 'eq', 'libre').not('rol', 'eq', 'deshabilitado').order('numero'),
      supabase.from('pesadas').select('*, corrales(numero), pesada_animales(rango, cantidad, peso_promedio)').order('creado_en', { ascending: false }).limit(500),
    ])
    setVentas(v || [])
    setLotes(l || [])
    setCorrales(c || [])
    // Compradores: SOLO desde Contactos — no se completa más con nombres sueltos
    // de ventas anteriores, para no perpetuar variantes mal escritas (ver política
    // "todo contacto se crea desde Contactos" que se aplica en toda la app).
    const { data: contactosData } = await supabase.from('contactos').select('nombre').eq('activo', true).in('tipo', ['comprador_hacienda', 'otro'])
    const comps = [...new Set((contactosData || []).map(c => c.nombre))].sort()
    setCompradores(comps)
    // Deduplicar por grupo_venta_id - mostrar solo una por grupo
    const todasSinPrecio = (v || []).filter(x => !x.precio_kg && !x.monto_total_con_iva && !x.total)
    const gruposVistos = new Set()
    const sinPrecioDedup = todasSinPrecio.filter(x => {
      if (x.grupo_venta_id) {
        if (gruposVistos.has(x.grupo_venta_id)) return false
        gruposVistos.add(x.grupo_venta_id)
      }
      return true
    })
    setVentasSinPrecio(sinPrecioDedup)
    setTodasVentasSinPrecio(todasSinPrecio)
    // Cargar pagos de ventas
    const { data: pagos } = await supabase.from('pagos_ventas').select('*').order('fecha', { ascending: false })
    const pagosPorVenta = {}
    ;(pagos || []).forEach(p => {
      if (!pagosPorVenta[p.venta_id]) pagosPorVenta[p.venta_id] = []
      pagosPorVenta[p.venta_id].push(p)
    })
    setPagosVenta(pagosPorVenta)

    // Peso estimado a hoy por corral — MISMO cálculo que el Tablero
    // (shared/pesoCorralLogic): última pesada + GDP × días desde esa pesada;
    // con una sola pesada o sin pesadas usa el GDP promedio de 6 meses.
    // Antes acá se tomaba el peso de la última pesada sin proyectarlo a hoy,
    // y la tarjeta "Listos para vender" quedaba en 0.
    const { gdpPorCorral: gdpPropio, ultimaPesadaPorCorral } = armarPesadasPorCorral(ps)
    let gdpGlobal = null
    try {
      const desde = new Date(); desde.setMonth(desde.getMonth() - 13)
      const [{ data: todosCorrales }, { data: raciones }, { data: stockItems }, { data: formulasMixerDB }] = await Promise.all([
        supabase.from('corrales').select('*').not('rol', 'eq', 'deshabilitado'),
        traerTodo(() => supabase.from('raciones_app').select('id, corral_id, kg_total, creado_en, tipo_dieta, mezclador, solo_rollo, kg_rollo_extra, cantidad_animales, corrales(animales)').gte('creado_en', desde.toISOString()).order('creado_en', { ascending: false }).order('id', { ascending: false })),
        supabase.from('stock_insumos').select('*'),
        supabase.from('formulas_mixer').select('*'),
      ])
      const ind = calcularIndicadoresFeedlot({
        corrales: todosCorrales || [], lotes: l || [], ventas: v || [],
        raciones: raciones || [], stock: stockItems || [], formulasMixer: formulasMixerDB || [],
      })
      gdpGlobal = (ind.prom6 || ind.prom3)?.gdp || null
    } catch (e) { console.error('GDP global (Ventas):', e.message) }
    const gdp = estimarPesosCorrales(c || [], { gdpPorCorral: gdpPropio, ultimaPesadaPorCorral, gdpGlobal })
    setGdpPorCorral(gdp)
    setLoading(false)
    } catch(e) { console.error('CARGAR ERROR:', e.message, e.stack) }
  }


  // Cálculos de la operación
  const kgBruto = corralesVenta.reduce((s, c) => s + (parseFloat(c.kg_vivo) || 0), 0)
  const cantVender = corralesVenta.reduce((s, c) => s + (parseInt(c.cantidad) || 0), 0)
  const desbastePct = parseFloat(form.desbaste) || 8
  const kgDescuento = Math.round(kgBruto * desbastePct / 100 * 10) / 10
  const kgNeto = Math.round((kgBruto - kgDescuento) * 10) / 10
  const precioKg = parseFloat(form.precio_kg) || 0
  const totalVenta = Math.round(kgNeto * precioKg)

  // Corral seleccionado (para compatibilidad)
  const corralSel = corrales.find(c => String(c.id) === String(form.corral_id))
  const gdpCorral = corralSel ? gdpPorCorral[corralSel.numero] : null
  const animalesListos = gdpCorral?.pesoActual >= 400 ? corralSel.animales : 0
  const diasParaVenta = gdpCorral?.gdp && gdpCorral?.pesoActual < 400
    ? Math.ceil((400 - gdpCorral.pesoActual) / gdpCorral.gdp)
    : null

  // Corrales con animales ≥400 kg (para alerta)
  const corralesListos = corrales.filter(c => {
    const g = gdpPorCorral[c.numero]
    return g && g.pesoActual >= 400 && (c.animales || 0) > 0
  })

  // Métricas ventas
  const totalVentasAnio = ventas.reduce((s, v) => s + (v.total || 0), 0)
  const totalAnimVendidos = ventas.reduce((s, v) => s + (v.cantidad || 0), 0)
  const totalKgVendidos = ventas.reduce((s, v) => s + (v.kg_vivo_total || 0), 0)
  const kgPromAnimal = totalAnimVendidos > 0 && totalKgVendidos > 0 ? Math.round(totalKgVendidos / totalAnimVendidos) : null
  const precioPromedio = ventas.filter(v => v.precio_kg).length > 0
    ? Math.round(ventas.filter(v => v.precio_kg).reduce((s, v) => s + v.precio_kg, 0) / ventas.filter(v => v.precio_kg).length)
    : null

  // Detalle por mes
  const ventasPorMes = {}
  ventas.forEach(v => {
    const fecha = new Date(v.creado_en)
    const key = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}`
    if (!ventasPorMes[key]) ventasPorMes[key] = { total: 0, cantidad: 0, ops: 0, gruposVistos: new Set() }
    ventasPorMes[key].total += v.total || 0
    ventasPorMes[key].cantidad += v.cantidad || 0
    // Una venta multi-corral genera varias filas (una por corral) — cuentan como
    // UNA sola operación, no una por fila.
    const opKey = v.grupo_venta_id || v.id
    if (!ventasPorMes[key].gruposVistos.has(opKey)) {
      ventasPorMes[key].gruposVistos.add(opKey)
      ventasPorMes[key].ops += 1
    }
  })
  const mesesOrdenados = Object.entries(ventasPorMes).sort((a, b) => b[0].localeCompare(a[0]))
  // Total de operaciones reales del año (no filas — una venta multi-corral es 1 operación)
  const operacionesReales = new Set(ventas.map(v => v.grupo_venta_id || v.id)).size

  // Detalle kg prom y precio prom por mes
  const kgPreciosPorMes = {}
  ventas.forEach(v => {
    const fecha = new Date(v.creado_en)
    const key = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}`
    if (!kgPreciosPorMes[key]) kgPreciosPorMes[key] = { totalKg: 0, cantidad: 0, precioSum: 0, precioCount: 0 }
    kgPreciosPorMes[key].totalKg += v.kg_vivo_total || 0
    kgPreciosPorMes[key].cantidad += v.cantidad || 0
    if (v.precio_kg) { kgPreciosPorMes[key].precioSum += v.precio_kg; kgPreciosPorMes[key].precioCount += 1 }
  })
  const kgPreciosMeses = Object.entries(kgPreciosPorMes).sort((a, b) => b[0].localeCompare(a[0]))

  // Métricas compras (lotes)
  const totalGastado = lotes.reduce((s, l) => s + ((l.kg_bascula || 0) * (l.precio_compra || 0)), 0)
  const totalAnimComprados = lotes.reduce((s, l) => s + (l.cantidad || 0), 0)

  // Al corregir una venta que YA tiene la factura cargada (cambio de desbaste,
  // de precio o de monto), la factura no cambia: lo que se ajusta es la parte
  // en negro, que es lo que queda del total. Antes el negro quedaba con el
  // valor viejo y aparecía una diferencia a cobrar que no existía, y además
  // la venta volvía a "pendiente de factura".
  function ajusteFacturaYa(fila, montoNuevo) {
    const tieneFactura = (parseFloat(fila.monto_facturado) || 0) > 0 || ['facturado', 'cobrado'].includes(fila.estado_comercial)
    if (!tieneFactura) return { estado_comercial: 'pendiente_factura' }
    const fact = parseFloat(fila.monto_facturado) || 0, iva = parseFloat(fila.iva_monto) || 0
    const out = { estado_comercial: fila.estado_comercial === 'pendiente_factura' ? 'facturado' : fila.estado_comercial }
    if (montoNuevo != null && (fact > 0 || fila.monto_negro != null)) out.monto_negro = Math.max(0, Math.round(montoNuevo - fact - iva))
    return out
  }

  async function guardarDatosVenta(venta) {
    const ep = editandoVenta
    if (!ep?.precio_kg && !ep?.monto_total_con_iva && !Object.values(ep?.filaOverrides || {}).some(o => o.precio_kg)) {
      alert('Ingresá el precio por kg o el monto total de la operación'); return
    }
    const precioKg = ep.precio_kg ? parseFloat(ep.precio_kg) : null
    const desbastePct = ep.desbaste ? parseFloat(ep.desbaste) : (venta.desbaste_pct || 8)
    const overrides = ep.filaOverrides || {}
    const plazo = parseInt(ep.plazo_dias || 0)
    const fechaBase = new Date(venta.creado_en)
    const fechaVto = plazo > 0 ? new Date(fechaBase.getTime() + plazo * 86400000).toISOString().split('T')[0] : null
    const compradorFinal = ep.comprador || venta.comprador || null

    const grupoId = venta.grupo_venta_id
    let corralIdParaCaravana = venta.corral_id || null
    if (grupoId) {
      const { data: grupo } = await supabase.from('ventas').select('*').eq('grupo_venta_id', grupoId)
      corralIdParaCaravana = grupo?.[0]?.corral_id || corralIdParaCaravana
      // Kg netos y monto de cada fila, respetando su propio override si lo tiene
      const filas = (grupo || []).map(gv => {
        const ov = overrides[gv.id] || {}
        const desbCv = (ov.desbaste_pct !== undefined && ov.desbaste_pct !== '') ? parseFloat(ov.desbaste_pct) : desbastePct
        const precioCv = (ov.precio_kg !== undefined && ov.precio_kg !== '') ? parseFloat(ov.precio_kg) : (precioKg || 0)
        const kgNetoCv = gv.kg_vivo_total ? Math.round(gv.kg_vivo_total * (1 - desbCv / 100) * 10) / 10 : (gv.kg_neto || 0)
        const montoCv = precioCv && kgNetoCv ? Math.round(precioCv * kgNetoCv) : null
        return { gv, desbCv, precioCv, kgNetoCv, montoCv }
      })
      const totalKgNetoGrupo = filas.reduce((s, f) => s + f.kgNetoCv, 0)
      const hayPreciosPorFila = filas.some(f => f.montoCv != null)
      // Si cargaron un monto total a mano, se reparte proporcional a los kg netos;
      // si no, se usa la suma de los montos calculados por fila (respetando overrides)
      const montoTotalGrupo = ep.monto_total_con_iva
        ? parseFloat(ep.monto_total_con_iva)
        : (hayPreciosPorFila ? filas.reduce((s, f) => s + (f.montoCv || 0), 0) : null)

      for (const { gv, desbCv, precioCv, kgNetoCv, montoCv } of filas) {
        const montoV = ep.monto_total_con_iva && totalKgNetoGrupo > 0
          ? Math.round(montoTotalGrupo * kgNetoCv / totalKgNetoGrupo)
          : montoCv
        const sinGuiaV = (ep.sinGuia || {})[gv.id] !== undefined && (ep.sinGuia || {})[gv.id] !== ''
          ? Math.max(0, Math.min(gv.cantidad || 0, parseInt(ep.sinGuia[gv.id]) || 0))
          : (gv.cantidad_sin_guia || null)
        const { error } = await supabase.from('ventas').update({
          precio_kg: precioCv || null,
          desbaste_pct: desbCv,
          kg_neto: kgNetoCv,
          total: montoV,
          monto_total_con_iva: montoV,
          monto_total_grupo: montoTotalGrupo,
          plazo_dias: plazo || null,
          fecha_vencimiento_cobro: fechaVto,
          ...ajusteFacturaYa(gv, montoV),
          comprador: compradorFinal,
          observaciones: ep.observaciones || venta.observaciones || null,
          cantidad_sin_guia: sinGuiaV,
        }).eq('id', gv.id)
        if (error) { alert('Error al guardar los datos de la venta: ' + error.message); return }
      }
    } else {
      const kgNeto = Math.round((venta.kg_vivo_total || 0) * (1 - desbastePct / 100) * 10) / 10
      const montoTotal = ep.monto_total_con_iva ? parseFloat(ep.monto_total_con_iva) : (precioKg ? Math.round(kgNeto * precioKg * 100) / 100 : null)
      const sinGuiaSolo = (ep.sinGuia || {})[venta.id] !== undefined && (ep.sinGuia || {})[venta.id] !== ''
        ? Math.max(0, Math.min(venta.cantidad || 0, parseInt(ep.sinGuia[venta.id]) || 0))
        : (venta.cantidad_sin_guia || null)
      const { error } = await supabase.from('ventas').update({
        precio_kg: precioKg,
        desbaste_pct: desbastePct,
        kg_neto: kgNeto,
        total: montoTotal,
        monto_total_con_iva: montoTotal,
        plazo_dias: plazo || null,
        fecha_vencimiento_cobro: fechaVto,
        ...ajusteFacturaYa(venta, montoTotal),
        comprador: compradorFinal,
        observaciones: ep.observaciones || venta.observaciones || null,
        cantidad_sin_guia: sinGuiaSolo,
      }).eq('id', venta.id)
      if (error) { alert('Error al guardar los datos de la venta: ' + error.message); return }
    }
    // Si se pegó un reporte de caravanas, se guarda vinculado a esta venta
    // (o al grupo, si es multi-corral) — no bloquea el guardado del resto
    // si algo falla acá, solo avisa.
    const preview = parsearReporteCaravanas(ep?.textoCaravanas || '')
    if (preview.length > 0) {
      const { error: errCarav } = await guardarLecturasCaravana(supabase, {
        lecturas: preview, tipo: 'venta', fecha: venta.creado_en ? venta.creado_en.split('T')[0] : hoyLocal(),
        ventaId: venta.id, corralId: corralIdParaCaravana, usuario,
      })
      if (errCarav) alert('Los datos de la venta se guardaron bien, pero las caravanas no: ' + errCarav.message)
    }
    setEditandoBanner(null)
    setEditandoVenta(null)
    await cargar()
  }

  async function cargarChequesParalelos() {
    const { data } = await supabase.from('cheques').select('*').eq('tipo', 'recibido').eq('estado', 'en_cartera').order('fecha_vencimiento')
    setChequesParalelos(data || [])
  }

  async function confirmarVenta() {
    const corralesValidos = corralesVenta.filter(c => c.corral_id && c.cantidad && c.kg_vivo)
    if (corralesValidos.length === 0) { alert('Completá al menos un corral con cantidad y kg.'); return }
    setGuardando(true)

    const desbPct = parseFloat(form.desbaste) || 8
    const compradorFinal = form.comprador || null

    const { error, totalKgNeto, totalKgBruto, montoTotal } = await registrarVenta(supabase, {
      corralesVenta: corralesValidos,
      desbastePct: desbPct,
      precioKg: form.precio_kg,
      montoFacturado: form.monto_facturado,
      ivaPct: parseFloat(form.iva_pct || 10.5),
      plazoDias: parseInt(form.plazo_dias || 0),
      comprador: compradorFinal,
      observaciones: form.observaciones,
      usuario,
    })
    if (error) { alert('Error al guardar la venta: ' + error.message); setGuardando(false); return }

    const primCorral = corrales.find(c => String(c.id) === String(corralesValidos[0].corral_id))
    setVentaConfirmada({
      ...form, kgNeto: totalKgNeto, totalVenta: montoTotal,
      kgDescuento: Math.round(totalKgBruto * desbPct / 100),
      desbastePct: desbPct,
      corralNumero: corralesValidos.length > 1 ? `${corralesValidos.length} corrales` : primCorral?.numero,
      cantidad: corralesValidos.reduce((s, c) => s + (parseInt(c.cantidad) || 0), 0)
    })
    await cargar()
    setGuardando(false)
  }

  function resetNuevaVenta() {
    setForm({ fecha: hoyLocal(), corral_id: '', cantidad: '', kg_vivo: '', desbaste: '8', precio_kg: '', comprador: '', remito: '', forma_pago: 'Contado', observaciones: '', monto_facturado: '', iva_pct: '10.5', plazo_dias: '' })
    setCorralesVenta([{ corral_id: '', cantidad: '', kg_vivo: '' }])
    setPaso(1)
    setVentaConfirmada(null)
    setTab('ventas')
  }

  if (loading) return <Loader />

  // ── MODO CELULAR: formulario simple de carga de venta (sin precio/comercial) ──
  if (mobile) {
    const corralesConAnimales = corrales.filter(c => (c.animales || 0) > 0 && c.rol !== 'deshabilitado')
    const totalKgVivo = corralesVenta.reduce((s, c) => s + (parseFloat(c.kg_vivo) || 0), 0)
    const totalCant = corralesVenta.reduce((s, c) => s + (parseInt(c.cantidad) || 0), 0)
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <MobileTopbar titulo={vistaM === 'cargar' ? 'Carga venta' : 'Negocio y resumen'} sub={vistaM === 'cargar' ? 'Desbaste 8% · podés agregar varios corrales' : 'Condiciones del negocio y resumen en PDF'} onBack={() => nav && nav('home')} />
        <div style={{ display: 'flex', gap: 8, padding: '0 1rem', marginBottom: '.65rem' }}>
          {[['cargar', '➕ Cargar venta'], ['negocio', '💼 Negocio / Resumen']].map(([k, lbl]) => (
            <button key={k} onClick={() => { setVistaM(k); if (k === 'cargar') { setEditandoBanner(null); setEditandoVenta(null) } }}
              style={{ flex: 1, padding: '9px 6px', fontSize: 13, fontWeight: 600, borderRadius: 9, cursor: 'pointer', fontFamily: CM.sans,
                background: vistaM === k ? CM.green : 'transparent', color: vistaM === k ? '#0A1A0A' : CM.muted,
                border: `1px solid ${vistaM === k ? CM.green : CM.border}` }}>
              {lbl}
            </button>
          ))}
        </div>
        {vistaM === 'negocio' && (
          <MobileScroll>
            {ventasSinPrecio.length > 0 && (
              <div style={{ fontSize: 11, fontWeight: 600, color: '#E8A020', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 10 }}>
                ⚠ Falta completar el negocio ({ventasSinPrecio.length})
              </div>
            )}
            {ventasSinPrecio.map(v => {
              const vKey = v.grupo_venta_id || v.id
              const grupo = v.grupo_venta_id ? (todasVentasSinPrecio.filter(vv => vv.grupo_venta_id === v.grupo_venta_id) || [v]) : [v]
              const kgBrutoTotal = grupo.reduce((s, gv) => s + (gv.kg_vivo_total || 0), 0)
              const animTotal = grupo.reduce((s, gv) => s + (gv.cantidad || 0), 0)
              const corralesNums = grupo.map(gv => `C-${gv.corrales?.numero || gv.corral_id}`).join(', ')
              const isEditing = editandoBanner === vKey
              if (editandoBanner && editandoBanner !== vKey) return null
              return (
                <div key={vKey} style={{ background: isEditing ? '#FFFFFF' : CM.surface, border: `1px solid ${isEditing ? '#E8A020' : CM.border}`, borderRadius: 12, padding: '1rem', marginBottom: '.65rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: isEditing ? '#1A2B3C' : CM.text }}>{corralesNums}{v.grupo_venta_id ? ' · Multi-corral' : ''} · {animTotal} anim.</div>
                      <div style={{ fontSize: 12, color: isEditing ? '#667788' : CM.muted, marginTop: 2, fontFamily: CM.mono }}>
                        {kgBrutoTotal.toLocaleString('es-AR')} kg brutos · {new Date((v.fecha || v.creado_en?.split('T')[0] || v.creado_en) + 'T12:00:00').toLocaleDateString('es-AR')}
                      </div>
                    </div>
                    {!isEditing ? (
                      <button onClick={() => { setEditandoBanner(vKey); setEditandoVenta({ id: v.id, grupo_venta_id: v.grupo_venta_id, precio_kg: '', monto_total_con_iva: '', comprador: v.comprador || '', compradorNuevo: '', observaciones: v.observaciones || '', desbaste: '8', plazo_dias: '' }) }}
                        style={{ padding: '9px 13px', fontSize: 12, fontWeight: 600, background: CM.green, border: 'none', color: '#0A1A0A', borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans, whiteSpace: 'nowrap' }}>
                        Completar
                      </button>
                    ) : (
                      <button onClick={() => { setEditandoBanner(null); setEditandoVenta(null) }}
                        style={{ padding: '9px 13px', fontSize: 12, background: 'transparent', border: '1px solid #CCCCCC', color: '#667788', borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans }}>
                        Cancelar
                      </button>
                    )}
                  </div>
                  {isEditing && <div style={{ marginTop: 12, color: '#1A1916' }}>{renderFormVenta(v)}</div>}
                </div>
              )
            })}
            {ventasSinPrecio.length === 0 && (
              <div style={{ background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 12, padding: '1rem', marginBottom: '.65rem', fontSize: 13, color: CM.muted, textAlign: 'center' }}>
                ✓ No hay ventas con el negocio sin completar
              </div>
            )}
            {!editandoBanner && (<>
            <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', letterSpacing: '.05em', margin: '14px 0 10px' }}>Últimas ventas — resumen en PDF</div>
            {(() => {
              const conPrecio = (ventas || []).filter(v => v.precio_kg || v.total || v.monto_total_con_iva)
              const vistosG = new Set()
              const items = []
              for (const v of conPrecio) {
                if (v.grupo_venta_id) {
                  if (vistosG.has(v.grupo_venta_id)) continue
                  vistosG.add(v.grupo_venta_id)
                  items.push(conPrecio.filter(x => x.grupo_venta_id === v.grupo_venta_id))
                } else items.push([v])
                if (items.length >= 10) break
              }
              return items.map(g => {
                const v0 = g[0]
                const esGrupo = g.length > 1
                const totalKgVivo = g.reduce((s2, x) => s2 + (x.kg_vivo_total || 0), 0)
                const totalKgNeto = Math.round(g.reduce((s2, x) => s2 + (x.kg_neto || 0), 0) * 10) / 10
                const totalAnim = g.reduce((s2, x) => s2 + (x.cantidad || 0), 0)
                const totalMonto = esGrupo ? g.reduce((s2, x) => s2 + (x.total || 0), 0) : (v0.monto_total_con_iva || v0.total || 0)
                const corralesStr = g.map(gv => `C-${gv.corrales?.numero || gv.corral_id}`).join(', ')
                const fechaV = new Date((v0.fecha || v0.creado_en?.split('T')[0] || v0.creado_en) + 'T12:00:00').toLocaleDateString('es-AR')
                const desbastesUnicos = [...new Set(g.map(x => x.desbaste_pct).filter(d => d != null))]
                const preciosUnicos = [...new Set(g.map(x => x.precio_kg).filter(pz => pz != null))]
                const variosPrecios = desbastesUnicos.length > 1 || preciosUnicos.length > 1
                return (
                  <div key={v0.grupo_venta_id || v0.id} style={{ background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 12, padding: '0.85rem 1rem', marginBottom: '.55rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: CM.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{corralesStr} · {totalAnim} anim. · {v0.comprador || 'sin comprador'}</div>
                      <div style={{ fontSize: 12, color: CM.muted, marginTop: 2, fontFamily: CM.mono }}>{fechaV}{totalMonto ? ` · $${totalMonto.toLocaleString('es-AR')}` : ''}{!variosPrecios && v0.precio_kg ? ` · $${v0.precio_kg.toLocaleString('es-AR')}/kg` : ''}</div>
                    </div>
                    <button onClick={async () => {
                      const vto0 = v0.fecha_vencimiento_cobro || calcularVencimiento(v0.fecha || v0.creado_en?.split('T')[0], v0.plazo_dias)
                      await generarPdfVenta(
                        `Venta ${corralesStr}`,
                        [
                          ['Campo', 'Dato'],
                          ['Fecha', fechaV],
                          [esGrupo ? 'Corrales' : 'Corral', corralesStr],
                          ['Comprador', v0.comprador || '—'],
                          ['Cantidad', `${totalAnim} animales`],
                          ['Kg vivos', `${totalKgVivo.toLocaleString('es-AR')} kg`],
                          ...(variosPrecios
                            ? [
                                ...g.map(gv => [`C-${gv.corrales?.numero || gv.corral_id}`, `${gv.cantidad} anim. · ${(gv.kg_vivo_total || 0).toLocaleString('es-AR')} kg · ${gv.desbaste_pct}% desb. · ${(gv.kg_neto || 0).toLocaleString('es-AR')} kg netos${gv.precio_kg ? ` · $${gv.precio_kg.toLocaleString('es-AR')}/kg` : ''}`]),
                                ['Kg netos', `${totalKgNeto.toLocaleString('es-AR')} kg`],
                              ]
                            : [
                                ['Desbaste', `${v0.desbaste_pct || 8}%`],
                                ['Kg netos', `${totalKgNeto.toLocaleString('es-AR')} kg`],
                                ['$/kg', v0.precio_kg ? `$${v0.precio_kg.toLocaleString('es-AR')}` : '—'],
                              ]),
                          ['Total', `$${totalMonto.toLocaleString('es-AR')}`],
                          ...(vto0 ? [['Vencimiento', new Date(vto0 + 'T12:00:00').toLocaleDateString('es-AR')]] : []),
                          ...(v0.observaciones ? [['Observaciones', v0.observaciones]] : []),
                        ],
                        [
                          ['Comprador', v0.comprador],
                          ['Fecha', fechaV],
                          [esGrupo ? 'Corrales' : 'Corral', corralesStr],
                        ]
                      )
                    }}
                      style={{ padding: '8px 11px', fontSize: 12, fontWeight: 600, background: 'transparent', border: `1px solid ${CM.blue}`, color: CM.blue, borderRadius: 8, cursor: 'pointer', fontFamily: CM.sans, whiteSpace: 'nowrap' }}>
                      📄 PDF
                    </button>
                  </div>
                )
              })
            })()}
            </>)}
          </MobileScroll>
        )}
        {vistaM === 'cargar' && (
        <MobileScroll>
          {corralesVenta.map((cv, i) => {
            const kgVivoCv = parseFloat(cv.kg_vivo) || 0
            return (
              <div key={i} style={{ background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 12, padding: '1rem', marginBottom: '.65rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '.65rem' }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: CM.green }}>Corral {i + 1}</div>
                  {corralesVenta.length > 1 && (
                    <button onClick={() => setCorralesVenta(corralesVenta.filter((_, j) => j !== i))}
                      style={{ background: 'transparent', border: `1px solid ${CM.border}`, borderRadius: 6, color: CM.muted, fontSize: 11, padding: '3px 8px', cursor: 'pointer', fontFamily: CM.sans }}>
                      Quitar
                    </button>
                  )}
                </div>
                <div style={{ marginBottom: '.65rem' }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Corral</div>
                  <select value={cv.corral_id} onChange={e => { const n = [...corralesVenta]; n[i].corral_id = e.target.value; setCorralesVenta(n) }}
                    style={{ width: '100%', background: CM.surface2, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans }}>
                    <option value="">Seleccioná un corral</option>
                    {corralesConAnimales.map(c => <option key={c.id} value={c.id}>C-{c.numero} · {c.rol === 'clasificado' && c.sub ? `Rango ${c.sub}` : c.rol} · {c.animales} anim.</option>)}
                  </select>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: kgVivoCv > 0 ? '.65rem' : 0 }}>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Cantidad</div>
                    <input type="number" inputMode="numeric" placeholder="ej. 20" value={cv.cantidad}
                      onChange={e => { const n = [...corralesVenta]; n[i].cantidad = e.target.value; setCorralesVenta(n) }}
                      style={{ width: '100%', background: CM.surface2, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 16, fontFamily: CM.mono, fontWeight: 600, color: CM.green, boxSizing: 'border-box' }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Kg vivo (báscula)</div>
                    <input type="number" inputMode="numeric" placeholder="ej. 8000" value={cv.kg_vivo}
                      onChange={e => { const n = [...corralesVenta]; n[i].kg_vivo = e.target.value; setCorralesVenta(n) }}
                      style={{ width: '100%', background: CM.surface2, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 16, fontFamily: CM.mono, fontWeight: 600, color: CM.green, boxSizing: 'border-box' }} />
                  </div>
                </div>
                {kgVivoCv > 0 && (
                  <div style={{ fontSize: 12, fontFamily: CM.mono, color: CM.blue }}>
                    Peso prom: <strong>{Math.round(kgVivoCv / (parseInt(cv.cantidad) || 1)).toLocaleString('es-AR')} kg/cabeza</strong>
                  </div>
                )}
              </div>
            )
          })}

          <button onClick={() => setCorralesVenta([...corralesVenta, { corral_id: '', cantidad: '', kg_vivo: '' }])}
            style={{ width: '100%', background: 'transparent', border: `1px solid ${CM.border}`, borderRadius: 10, padding: 12, fontSize: 13, color: CM.muted, cursor: 'pointer', fontFamily: CM.sans, marginBottom: '.85rem' }}>
            + Agregar otro corral
          </button>

          {totalKgVivo > 0 && (
            <div style={{ background: '#0F2040', border: `1px solid ${CM.blue}`, borderRadius: 12, padding: '1rem', marginBottom: '.85rem' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: CM.blue, textTransform: 'uppercase', marginBottom: 10 }}>Resumen total</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 12 }}>
                {[
                  { label: 'KG vivo total', value: totalKgVivo.toLocaleString('es-AR') + ' kg' },
                  { label: 'Total animales', value: totalCant + ' cab.' },
                  { label: 'Peso prom. bruto', value: totalCant > 0 ? Math.round(totalKgVivo / totalCant).toLocaleString('es-AR') + ' kg' : '—' },
                ].map(s => (
                  <div key={s.label}>
                    <div style={{ fontSize: 10, color: CM.muted, marginBottom: 2 }}>{s.label}</div>
                    <div style={{ fontSize: 13, fontWeight: 700, fontFamily: CM.mono, color: CM.blue }}>{s.value}</div>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 8, fontSize: 12, color: CM.muted }}>{corralesVenta.filter(c => c.corral_id).length} corrales</div>
            </div>
          )}

          <div style={{ marginBottom: '.85rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Comprador</div>
            <SelectBuscable value={compradorM} onChange={e => setCompradorM(e.target.value)}
              style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans }}>
              <option value="">— Seleccioná —</option>
              {(compradores || []).map(o => <option key={o} value={o}>{o}</option>)}
            </SelectBuscable>
            <div style={{ fontSize: 10, color: CM.muted, marginTop: 3 }}>¿No aparece? Primero hay que cargarlo en Contactos, desde la PC.</div>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: CM.muted, textTransform: 'uppercase', marginBottom: 4 }}>Observaciones</div>
            <input type="text" placeholder="observaciones opcionales..." value={observacionesM}
              onChange={e => setObservacionesM(e.target.value)}
              style={{ width: '100%', background: CM.surface, border: `1px solid ${CM.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 14, color: CM.text, fontFamily: CM.sans, boxSizing: 'border-box' }} />
          </div>

          <button onClick={guardarVentaMobile} disabled={guardandoM}
            style={{ width: '100%', background: CM.green, border: 'none', borderRadius: 10, padding: 14, fontSize: 15, fontWeight: 600, color: '#0A1A0A', cursor: 'pointer', fontFamily: CM.sans, marginBottom: 8 }}>
            {guardandoM ? 'Guardando...' : 'Registrar venta'}
          </button>
          <button onClick={() => nav && nav('home')}
            style={{ width: '100%', background: 'transparent', border: `1px solid ${CM.border}`, borderRadius: 10, padding: 12, fontSize: 14, color: CM.muted, cursor: 'pointer', fontFamily: CM.sans }}>
            Cancelar
          </button>
        </MobileScroll>
        )}
      </div>
    )
  }
  // ── FIN MODO CELULAR — de acá para abajo sigue el modo PC, sin cambios ──

  const TABS = [
    { key: 'ventas', label: 'Ventas' },
    { key: 'gestion', label: 'Gestión comercial' },
    { key: 'nueva-venta', label: '+ Nueva venta' },
  ]

  function renderFormVenta(v) {
    const grupo = v.grupo_venta_id
      ? [...new Map([...ventasSinPrecio, ...ventas].map(vv => [vv.id, vv])).values()].filter(vv => vv.grupo_venta_id === v.grupo_venta_id)
      : [v]
    const kgBruto = grupo.reduce((s, vv) => s + (vv.kg_vivo_total || 0), 0)
    const desbPctBase = parseFloat(editandoVenta?.desbaste || 8)
    const overrides = editandoVenta?.filaOverrides || {}
    // Kg netos y total respetando los overrides por fila (si los hay)
    const filasCalc = grupo.map(gv => {
      const ov = overrides[gv.id] || {}
      const desbCv = (ov.desbaste_pct !== undefined && ov.desbaste_pct !== '') ? parseFloat(ov.desbaste_pct) : desbPctBase
      const precioCv = (ov.precio_kg !== undefined && ov.precio_kg !== '') ? parseFloat(ov.precio_kg) : (parseFloat(editandoVenta?.precio_kg) || 0)
      const kgNetoCv = Math.round((gv.kg_vivo_total || 0) * (1 - desbCv / 100) * 10) / 10
      const montoCv = precioCv && kgNetoCv ? Math.round(precioCv * kgNetoCv) : null
      return { gv, desbCv, precioCv, kgNetoCv, montoCv }
    })
    const kgNeto = Math.round(filasCalc.reduce((s, f) => s + f.kgNetoCv, 0) * 10) / 10
    const hayPreciosPorFila = filasCalc.some(f => f.montoCv != null)
    const montoCalc = hayPreciosPorFila ? filasCalc.reduce((s, f) => s + (f.montoCv || 0), 0) : null
    const montoTotal = editandoVenta?.monto_total_con_iva ? parseFloat(editandoVenta.monto_total_con_iva) : montoCalc
    // Precio ↔ monto total: se completa uno y el otro se calcula solo.
    // calcCon recalcula kg netos y total con un precio/desbaste general
    // distinto (respetando los corrales que tienen precio o desbaste propio).
    const calcCon = (precioGen, desbGen) => {
      let kgN = 0, monto = 0, kgNSinPrecioPropio = 0, montoConPrecioPropio = 0
      grupo.forEach(gv => {
        const ov = overrides[gv.id] || {}
        const d = (ov.desbaste_pct !== undefined && ov.desbaste_pct !== '') ? parseFloat(ov.desbaste_pct) : desbGen
        const kn = Math.round((gv.kg_vivo_total || 0) * (1 - d / 100) * 10) / 10
        const tienePrecioPropio = ov.precio_kg !== undefined && ov.precio_kg !== ''
        const pr = tienePrecioPropio ? parseFloat(ov.precio_kg) : precioGen
        kgN += kn
        monto += pr && kn ? Math.round(pr * kn) : 0
        if (tienePrecioPropio) montoConPrecioPropio += Math.round(parseFloat(ov.precio_kg) * kn)
        else kgNSinPrecioPropio += kn
      })
      return { kgN, monto, kgNSinPrecioPropio, montoConPrecioPropio }
    }
    const montoDesdePrecio = (precioStr, desbGen) => {
      const pr = parseFloat(precioStr)
      if (!pr) return ''
      const { monto } = calcCon(pr, desbGen)
      return monto ? String(Math.round(monto)) : ''
    }
    const precioDesdeMonto = (montoStr, desbGen) => {
      const m = parseFloat(montoStr)
      if (!m) return ''
      const { kgNSinPrecioPropio, montoConPrecioPropio } = calcCon(0, desbGen)
      if (!kgNSinPrecioPropio) return editandoVenta?.precio_kg || ''
      return String(Math.round((m - montoConPrecioPropio) / kgNSinPrecioPropio * 100) / 100)
    }
    const inp = { width: '100%', border: `1px solid ${S.border}`, borderRadius: 6, padding: '8px 10px', fontSize: 13, background: S.surface, boxSizing: 'border-box', fontFamily: 'monospace' }
    const Lbl = ({ children }) => <label style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', display: 'block', marginBottom: 3 }}>{children}</label>
    return (
      <div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 8 }}>
          <div>
            <Lbl>Kg Brutos</Lbl>
            <div style={{ padding: '8px 10px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 14, fontFamily: 'monospace', fontWeight: 700, background: S.bg }}>{kgBruto > 0 ? `${kgBruto.toLocaleString('es-AR')} kg` : '—'}</div>
          </div>
          <div>
            <Lbl>Desbaste % (general)</Lbl>
            <input type="number" placeholder="8" value={editandoVenta?.desbaste || ''} onChange={e => {
              const desb = e.target.value
              const desbNum = parseFloat(desb || 8)
              if (editandoVenta?.precio_kg) setEditandoVenta({...editandoVenta, desbaste: desb, monto_total_con_iva: montoDesdePrecio(editandoVenta.precio_kg, desbNum)})
              else if (editandoVenta?.monto_total_con_iva) setEditandoVenta({...editandoVenta, desbaste: desb, precio_kg: precioDesdeMonto(editandoVenta.monto_total_con_iva, desbNum)})
              else setEditandoVenta({...editandoVenta, desbaste: desb})
            }} style={inp} />
          </div>
          <div>
            <Lbl>Precio $/kg final (general)</Lbl>
            <input type="number" placeholder="ej. 3100" value={editandoVenta?.precio_kg || ''} onChange={e => {
              setEditandoVenta({...editandoVenta, precio_kg: e.target.value, monto_total_con_iva: montoDesdePrecio(e.target.value, desbPctBase)})
            }} style={{ ...inp, border: `1px solid ${S.accent}`, fontWeight: 600 }} />
          </div>
        </div>

        {grupo.length > 1 && (
          <div style={{ marginBottom: 10 }}>
            <Lbl>Corrales de esta venta — tocá si alguno va a otro precio/desbaste</Lbl>
            {filasCalc.map(({ gv, desbCv, precioCv, kgNetoCv }) => {
              const ov = overrides[gv.id] || {}
              const tieneOverride = ov.desbaste_pct !== undefined || ov.precio_kg !== undefined
              const setOv = patch => setEditandoVenta({...editandoVenta, monto_total_con_iva: '', filaOverrides: {...overrides, [gv.id]: {...ov, ...patch}}})
              return (
                <div key={gv.id} style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 6, padding: '.65rem .85rem', marginBottom: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ fontSize: 12 }}>
                      <strong>C-{gv.corrales?.numero || gv.corral_id}</strong> · {gv.cantidad} anim. · {(gv.kg_vivo_total || 0).toLocaleString('es-AR')} kg brutos
                      {tieneOverride && <span style={{ color: S.purple, marginLeft: 6 }}>· {desbCv}% desb.{precioCv ? ` · $${precioCv}/kg` : ''} → {kgNetoCv.toLocaleString('es-AR')} kg netos</span>}
                    </div>
                    {!tieneOverride ? (
                      <button onClick={() => setOv({ desbaste_pct: String(desbPctBase), precio_kg: editandoVenta?.precio_kg || '' })}
                        style={{ padding: '3px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.purple}`, color: S.purple, borderRadius: 5, cursor: 'pointer' }}>
                        Otro precio/desbaste
                      </button>
                    ) : (
                      <button onClick={() => { const n = {...overrides}; delete n[gv.id]; setEditandoVenta({...editandoVenta, filaOverrides: n}) }}
                        style={{ padding: '3px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer' }}>
                        Quitar
                      </button>
                    )}
                  </div>
                  {tieneOverride && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                      <div>
                        <Lbl>Desbaste % (este corral)</Lbl>
                        <input type="number" value={ov.desbaste_pct ?? ''} onChange={e => setOv({ desbaste_pct: e.target.value })} style={{...inp, borderColor: S.purple}} />
                      </div>
                      <div>
                        <Lbl>Precio $/kg (este corral)</Lbl>
                        <input type="number" value={ov.precio_kg ?? ''} placeholder="opcional" onChange={e => setOv({ precio_kg: e.target.value })} style={{...inp, borderColor: S.purple}} />
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <div style={{ border: `1px solid ${S.amber}`, borderRadius: 6, padding: '10px 12px', marginBottom: 10, background: S.amberLight }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: S.amber, textTransform: 'uppercase', marginBottom: 8 }}>De estos animales, ¿cuántos salieron sin guía? (en negro)</div>
          {grupo.map(gv => (
            <div key={gv.id} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, alignItems: 'center', marginBottom: 6 }}>
              <div style={{ fontSize: 12, color: S.muted }}>C-{gv.corrales?.numero || gv.corral_id} · {gv.cantidad} animales</div>
              <input type="number" min="0" max={gv.cantidad} placeholder="0"
                value={(editandoVenta?.sinGuia || {})[gv.id] ?? (gv.cantidad_sin_guia || '')}
                onChange={e => setEditandoVenta({...editandoVenta, sinGuia: {...(editandoVenta?.sinGuia || {}), [gv.id]: e.target.value}})}
                style={{ ...inp, border: `1px solid ${S.amber}` }} />
            </div>
          ))}
        </div>

        <div style={{ border: `1px solid ${S.green}`, borderRadius: 6, padding: '10px 12px', marginBottom: 10, background: S.greenLight }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: S.green, textTransform: 'uppercase' }}>📡 Caravanas electrónicas (opcional) — pegá el reporte de pesaje de salida</div>
            <button onClick={() => cargarCaravanasDeVenta(v.id)} style={{ padding: '3px 8px', fontSize: 10, fontWeight: 600, background: 'transparent', border: `1px solid ${S.green}`, color: S.green, borderRadius: 4, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              🔄 Ver guardadas
            </button>
          </div>
          {caravanasVentaGuardadas[v.id] === 'cargando' ? (
            <div style={{ fontSize: 11, color: S.hint, marginBottom: 8 }}>Cargando...</div>
          ) : caravanasVentaGuardadas[v.id]?.length > 0 && (
            <div style={{ marginBottom: 10, border: `1px solid ${S.border}`, borderRadius: 6, overflow: 'hidden', maxHeight: 180, overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, background: S.surface }}>
                <tbody>
                  {caravanasVentaGuardadas[v.id].map(c => (
                    <tr key={c.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                      <td style={{ padding: '4px 10px', fontFamily: 'monospace', userSelect: 'all' }}>{c.numero_caravana}</td>
                      <td style={{ padding: '4px 10px', fontFamily: 'monospace', textAlign: 'right' }}>{c.peso} kg</td>
                      <td style={{ padding: '4px 10px', color: S.hint, textAlign: 'right' }}>{c.hora || '—'}</td>
                      <td style={{ padding: '4px 10px', textAlign: 'right' }}>
                        <button onClick={() => borrarCaravanaVenta(c.id, v.id)} style={{ padding: '2px 7px', fontSize: 10, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 4, cursor: 'pointer' }}>Borrar</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {caravanasVentaGuardadas[v.id]?.length === 0 && (
            <div style={{ fontSize: 11, color: S.hint, marginBottom: 8 }}>Todavía no hay ninguna guardada para esta venta.</div>
          )}
          <textarea value={editandoVenta?.textoCaravanas || ''} onChange={e => setEditandoVenta({...editandoVenta, textoCaravanas: e.target.value})} rows={5}
            placeholder={'032010031451655 245 17:44\n032010031451658 268 17:45\n...'}
            style={{ width: '100%', fontFamily: 'monospace', fontSize: 11, padding: 10, border: `1px solid ${S.border}`, borderRadius: 6, boxSizing: 'border-box' }} />
          {(() => {
            const preview = parsearReporteCaravanas(editandoVenta?.textoCaravanas || '')
            return preview.length > 0 ? (
              <div style={{ fontSize: 11, color: S.green, marginTop: 6 }}>✓ {preview.length} caravanas detectadas — se guardan al tocar "Guardar" abajo</div>
            ) : (
              <div style={{ fontSize: 11, color: S.hint, marginTop: 6 }}>Si no tenés el reporte a mano, dejalo vacío y guardá igual — lo podés cargar después.</div>
            )
          })()}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 8 }}>
          <div>
            <Lbl>Monto Total Operación $ (IVA incluido)</Lbl>
            <input type="number" value={editandoVenta?.monto_total_con_iva || ''} onChange={e => setEditandoVenta({...editandoVenta, monto_total_con_iva: e.target.value, precio_kg: precioDesdeMonto(e.target.value, desbPctBase)})}
              style={{ ...inp, border: `1px solid ${S.accent}`, fontWeight: 700 }} placeholder="Total que paga el frigorífico" />
          </div>
          <div>
            <Lbl>Comprador</Lbl>
            <SelectBuscable value={editandoVenta?.comprador || ''} onChange={e => setEditandoVenta({...editandoVenta, comprador: e.target.value})}
              style={{ ...inp, fontFamily: 'inherit' }}>
              <option value="">— Sin comprador —</option>
              {compradores.map(c => <option key={c} value={c}>{c}</option>)}
            </SelectBuscable>
            <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>¿No aparece? Cargalo primero en Contactos.</div>
          </div>
          <div>
            <Lbl>Plazo (días)</Lbl>
            <input type="number" placeholder="0 = contado" value={editandoVenta?.plazo_dias || ''} onChange={e => setEditandoVenta({...editandoVenta, plazo_dias: e.target.value})} style={inp} />
          </div>
        </div>
        <div style={{ marginBottom: 8 }}>
          <Lbl>Observación</Lbl>
          <input type="text" placeholder="remito, condiciones, etc." value={editandoVenta?.observaciones || ''} onChange={e => setEditandoVenta({...editandoVenta, observaciones: e.target.value})}
            style={{ ...inp, fontFamily: 'inherit' }} />
        </div>
        {(montoTotal > 0 || kgNeto > 0) && (
          <div style={{ background: S.greenLight, border: '1px solid #97C459', borderRadius: 6, padding: '10px 14px', fontSize: 13, color: S.green, display: 'flex', gap: 24, marginBottom: 10 }}>
            <span>Kg brutos = <strong>{kgBruto.toLocaleString('es-AR')} kg</strong></span>
            <span>Kg netos = <strong>{kgNeto.toLocaleString('es-AR')} kg</strong></span>
            {montoTotal > 0 && <span>Total = <strong>${montoTotal.toLocaleString('es-AR')}</strong></span>}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => guardarDatosVenta(v)} style={{ flex: 1, padding: '8px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>Guardar</button>
          <button onClick={() => setEditandoVenta(null)} style={{ padding: '8px 14px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
        </div>
      </div>
    )
  }

  function renderFormGC(v, isGroup, grupo, gcKey, montoTotal, _cargar, _supabase) {
    const neto = parseFloat(formComercial.monto_facturado) || 0
    const iva = parseFloat(formComercial.iva_pct || 10.5)
    const ivaMonto = neto ? Math.round(neto * iva / 100) : 0
    const totalFact = neto + ivaMonto
    const descuento = parseFloat(formComercial.descuento_monto) || 0
    const netoFinal = totalFact - descuento
    const paralelo = montoTotal > 0 ? Math.max(0, montoTotal - totalFact) : 0
    const retMonto = formComercial.tiene_retencion && neto ? Math.max(0, Math.round((neto - 224000) * 0.02)) : 0
    const Lbl = ({ c }) => null
    const inp = { width: '100%', border: `1px solid ${S.border}`, borderRadius: 6, padding: '8px 10px', fontSize: 13, background: S.surface, boxSizing: 'border-box' }

    return (
      <div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 3 }}>Neto Facturado $ (sin IVA)</div>
            <input type="number" value={formComercial.monto_facturado} onChange={e => setFormComercial({...formComercial, monto_facturado: e.target.value})}
              style={{ ...inp, border: `1px solid ${S.accent}`, fontFamily: 'monospace', fontWeight: 600 }} />
          </div>
          <div>
            <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 3 }}>IVA %</div>
            <select value={formComercial.iva_pct} onChange={e => setFormComercial({...formComercial, iva_pct: e.target.value})} style={inp}>
              <option value="0">Sin IVA</option>
              <option value="10.5">10.5%</option>
              <option value="21">21%</option>
            </select>
          </div>
          <div>
            <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 3 }}>IVA $</div>
            <div style={{ padding: '8px 10px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 13, fontFamily: 'monospace', background: S.bg, fontWeight: 700, color: S.green }}>
              {neto ? `$${ivaMonto.toLocaleString('es-AR')}` : '—'}
            </div>
          </div>
        </div>
        {(neto >= 0 && formComercial.monto_facturado !== '') && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div style={{ background: S.greenLight, border: '1px solid #97C459', borderRadius: 6, padding: '10px 12px' }}>
              <div style={{ fontSize: 10, color: S.green, fontWeight: 600, textTransform: 'uppercase', marginBottom: 3 }}>Total Facturado (Neto + IVA)</div>
              <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'monospace', color: S.green }}>${totalFact.toLocaleString('es-AR')}</div>
              <div style={{ fontSize: 11, color: S.green, marginTop: 2 }}>Neto: ${neto.toLocaleString('es-AR')} + IVA: ${ivaMonto.toLocaleString('es-AR')}</div>
            </div>
            <div style={{ background: paralelo > 0 ? '#F0EAFB' : S.bg, border: `1px solid ${paralelo > 0 ? '#9F8ED4' : S.border}`, borderRadius: 6, padding: '10px 12px' }}>
              <div style={{ fontSize: 10, color: paralelo > 0 ? '#3D1A6B' : S.hint, fontWeight: 600, textTransform: 'uppercase', marginBottom: 3 }}>Caja 2</div>
              <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'monospace', color: paralelo > 0 ? '#3D1A6B' : S.hint }}>${paralelo.toLocaleString('es-AR')}</div>
              {montoTotal > 0 && <div style={{ fontSize: 11, color: S.muted, marginTop: 2 }}>Total op: ${montoTotal.toLocaleString('es-AR')}</div>}
            </div>
          </div>
        )}
        <div style={{ border: `1px solid ${S.amber}`, borderRadius: 6, padding: '10px 12px', marginBottom: 10, background: S.amberLight }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: S.amber, textTransform: 'uppercase', marginBottom: 8 }}>De estos animales, ¿cuántos salieron sin guía? (en negro)</div>
          {(grupo || []).map(gv => (
            <div key={gv.id} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, alignItems: 'center', marginBottom: 6 }}>
              <div style={{ fontSize: 12, color: S.muted }}>C-{gv.corrales?.numero || gv.corral_id} · {gv.cantidad} animales</div>
              <input type="number" min="0" max={gv.cantidad} placeholder="0"
                value={(formComercial.sinGuia || {})[gv.id] ?? (gv.cantidad_sin_guia || '')}
                onChange={e => setFormComercial({...formComercial, sinGuia: {...(formComercial.sinGuia || {}), [gv.id]: e.target.value}})}
                style={{ ...inp, border: `1px solid ${S.amber}`, fontFamily: 'monospace' }} />
            </div>
          ))}
          <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>Esto lo sabés vos, no quien carga la venta desde el celular — se completa acá.</div>
        </div>
        <div style={{ border: `1px solid ${S.border}`, borderRadius: 6, padding: '10px 12px', marginBottom: 10 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>Descuentos varios (opcional)</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
            <div>
              <div style={{ fontSize: 10, color: S.muted, marginBottom: 3 }}>Monto $</div>
              <input type="number" value={formComercial.descuento_monto || ''} onChange={e => setFormComercial({...formComercial, descuento_monto: e.target.value})} placeholder="0" style={{ ...inp, fontFamily: 'monospace' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, color: S.muted, marginBottom: 3 }}>Descripción</div>
              <input type="text" value={formComercial.descuento_descripcion || ''} onChange={e => setFormComercial({...formComercial, descuento_descripcion: e.target.value})} placeholder="ej. flete, merma, comisión, etc." style={inp} />
            </div>
          </div>
          {descuento > 0 && <div style={{ fontSize: 12, color: S.red, marginTop: 6, fontFamily: 'monospace' }}>Neto final: ${(totalFact - descuento).toLocaleString('es-AR')} (descuento: -${descuento.toLocaleString('es-AR')})</div>}
        </div>
        <div style={{ border: `1px solid ${S.border}`, borderRadius: 6, padding: '10px 12px', marginBottom: 10 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>Plazo de cobro (opcional)</div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div>
              <label style={{ fontSize: 11, color: S.muted, display: 'block', marginBottom: 4 }}>Días</label>
              <input type="number" min="0" placeholder="0 = contado" value={formComercial.plazo_dias || ''}
                onChange={e => setFormComercial({...formComercial, plazo_dias: e.target.value})}
                style={{ ...inp, width: 100, fontFamily: 'monospace' }} />
            </div>
            {parseInt(formComercial.plazo_dias) > 0 && (() => {
              const fechaBase = v.fecha || v.creado_en?.split('T')[0]
              const vto = fechaBase ? calcularVencimiento(fechaBase, parseInt(formComercial.plazo_dias)) : null
              return vto ? (
                <div style={{ fontSize: 12, color: S.amber, fontWeight: 600 }}>
                  Vence el {new Date(vto + 'T12:00:00').toLocaleDateString('es-AR')}
                </div>
              ) : null
            })()}
          </div>
        </div>
        <div style={{ border: `1px solid ${S.border}`, borderRadius: 6, padding: '10px 12px', marginBottom: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer', fontWeight: 600 }}>
            <input type="checkbox" checked={formComercial.tiene_retencion || false} onChange={e => setFormComercial({...formComercial, tiene_retencion: e.target.checked})} />
            Retención de Ganancias
          </label>
          {formComercial.tiene_retencion && neto > 0 && (
            <div style={{ marginTop: 8, background: S.redLight, border: '1px solid #F09595', borderRadius: 6, padding: '8px 12px', fontSize: 12 }}>
              <div>Retención: <strong style={{ fontFamily: 'monospace', color: S.red }}>-${retMonto.toLocaleString('es-AR')}</strong></div>
              <div style={{ fontWeight: 700, color: S.red, fontSize: 14, marginTop: 4 }}>
                Neto a cobrar: ${(totalFact - descuento - retMonto).toLocaleString('es-AR')}
                {paralelo > 0 && <span style={{ color: '#3D1A6B', marginLeft: 12 }}>+ Caja 2: ${paralelo.toLocaleString('es-AR')}</span>}
              </div>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={async () => {
            const netoVal = parseFloat(formComercial.monto_facturado) || 0
            const ivaVal = parseFloat(formComercial.iva_pct || 10.5)
            const ivaMVal = netoVal ? Math.round(netoVal * ivaVal / 100) : 0
            const descuentoVal = parseFloat(formComercial.descuento_monto) || 0
            const netoFinalVal = netoVal + ivaMVal
            const paraleloVal = montoTotal > 0 ? Math.max(0, montoTotal - netoFinalVal) : 0
            const retMontoVal = formComercial.tiene_retencion && netoVal ? Math.max(0, Math.round((netoVal - 224000) * 0.02)) : 0
            const plazoVal = formComercial.plazo_dias ? parseInt(formComercial.plazo_dias) : 0
            const fechaBaseVto = v.fecha || v.creado_en?.split('T')[0]
            const updateData = {
              monto_facturado: netoVal || null, monto_negro: paraleloVal,
              iva_pct: ivaVal, iva_monto: ivaMVal,
              descuento_monto: descuentoVal || null,
              descuento_descripcion: formComercial.descuento_descripcion || null,
              estado_comercial: 'facturado',
              tiene_retencion: formComercial.tiene_retencion || false,
              retencion_monto: retMontoVal || null,
              plazo_dias: plazoVal || null,
              // Se calcula sola a partir del plazo — antes había que escribir la
              // fecha a mano por separado, y quedaba desalineada del plazo.
              fecha_vencimiento_cobro: plazoVal > 0 && fechaBaseVto ? calcularVencimiento(fechaBaseVto, plazoVal) : null,
            }
            if (isGroup) {
              const totalKgNet = (grupo || []).reduce((s, gv) => s + (gv.kg_neto || 0), 0)
              for (const gv of grupo) {
                const prop = totalKgNet > 0 ? gv.kg_neto / totalKgNet : 1 / (grupo || []).length
                const netoV = netoVal ? Math.round(netoVal * prop) : null
                const ivaMV = netoV ? Math.round(netoV * ivaVal / 100) : 0
                const descV = descuentoVal ? Math.round(descuentoVal * prop) : 0
                const paraleloV = montoTotal ? Math.max(0, Math.round(montoTotal * prop) - ((netoV || 0) + ivaMV - descV)) : 0
                const retV = retMontoVal ? Math.round(retMontoVal * prop) : 0
                const sinGuiaV = (formComercial.sinGuia || {})[gv.id] !== undefined && (formComercial.sinGuia || {})[gv.id] !== ''
                  ? Math.max(0, Math.min(gv.cantidad || 0, parseInt(formComercial.sinGuia[gv.id]) || 0))
                  : (gv.cantidad_sin_guia || 0)
                await _supabase.from('ventas').update({ ...updateData, monto_facturado: netoV, iva_monto: ivaMV, monto_negro: paraleloV, descuento_monto: descV || null, retencion_monto: retV || null, cantidad_sin_guia: sinGuiaV }).eq('id', gv.id)
              }
            } else {
              const sinGuiaSolo = (formComercial.sinGuia || {})[gcKey] !== undefined && (formComercial.sinGuia || {})[gcKey] !== ''
                ? Math.max(0, Math.min(v?.cantidad || 0, parseInt(formComercial.sinGuia[gcKey]) || 0))
                : (v?.cantidad_sin_guia || 0)
              await _supabase.from('ventas').update({ ...updateData, cantidad_sin_guia: sinGuiaSolo }).eq('id', gcKey)
            }
            setEditandoComercial(null)
            setFormComercial({ monto_facturado: '', iva_pct: '10.5', descuento_monto: '', descuento_descripcion: '', tiene_retencion: false, plazo_dias: '', fecha_vencimiento: '', sinGuia: {} })
            await _cargar()
            setGcVersion(v => v + 1)
          }} style={{ flex: 1, padding: '8px', fontSize: 13, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>Guardar</button>
          <button onClick={() => setEditandoComercial(null)} style={{ padding: '8px 14px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
        </div>
      </div>
    )
  }

  // Solo para los filtros (no para el select de "elegir comprador" al cargar/editar,
  // que sigue mostrando todos los contactos) — acá solo los que ya aparecen en ventas reales
  const compradoresEnHistorial = [...new Set(ventas.map(v => v.comprador).filter(Boolean))].sort()

  return (
    <div>
      <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 3 }}>Compra y venta</div>
      <div style={{ fontSize: 12, color: S.muted, fontFamily: 'monospace', marginBottom: '1.5rem' }}>
        Registro de operaciones · feedlot {new Date().getFullYear()}
      </div>

      {/* TABS */}
      <div style={{ display: 'flex', border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden', marginBottom: '1.5rem', width: 'fit-content' }}>
        {TABS.map((t, i) => (
          <button key={t.key} onClick={() => { setTab(t.key); if (t.key === 'nueva-venta') { setPaso(1); setVentaConfirmada(null) } }}
            style={{ padding: '8px 20px', fontSize: 13, cursor: 'pointer', color: tab === t.key ? '#fff' : S.muted, background: tab === t.key ? S.accent : S.surface, borderRight: i < TABS.length - 1 ? `1px solid ${S.border}` : 'none', fontWeight: 500, border: 'none', fontFamily: "'IBM Plex Sans', sans-serif" }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── VENTAS ── */}
      {tab === 'ventas' && (
        <div>
          {/* Métricas */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1rem' }}>
            {/* Vendido este año con detalle por mes */}
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.9rem 1rem' }}>
              <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 }}>Vendido este año</div>
              <div style={{ fontSize: 22, fontWeight: 700, fontFamily: 'monospace', lineHeight: 1, color: S.green }}>{totalVentasAnio > 0 ? `$${totalVentasAnio.toLocaleString('es-AR')}` : '$0'}</div>
              <div style={{ fontSize: 11, color: S.hint, marginTop: 3, marginBottom: 6 }}>{operacionesReales} operaciones · {totalAnimVendidos} animales</div>
              <button onClick={() => setShowDetalleMeses(!showDetalleMeses)}
                style={{ fontSize: 11, color: S.accent, background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>
                {showDetalleMeses ? '▴ Ocultar detalle' : '▾ Ver por mes'}
              </button>
            </div>
            {/* Listos para vender — el detalle por corral se despliega al tocar la tarjeta */}
            <div onClick={() => corralesListos.length > 0 && setShowDetalleListos(!showDetalleListos)}
              style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.9rem 1rem', cursor: corralesListos.length > 0 ? 'pointer' : 'default' }}>
              <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 }}>Listos para vender</div>
              <div style={{ fontSize: 22, fontWeight: 700, fontFamily: 'monospace', lineHeight: 1, color: corralesListos.length > 0 ? S.green : S.text }}>{corralesListos.reduce((s, c) => s + (c.animales || 0), 0)}</div>
              <div style={{ fontSize: 11, color: S.hint, marginTop: 3, marginBottom: 6 }}>{corralesListos.length > 0 ? `animales ≥ 400 kg · ${corralesListos.map(c => `C-${c.numero}`).join(', ')}` : 'ningún corral llegó a 400 kg'}</div>
              {corralesListos.length > 0 && (
                <span style={{ fontSize: 11, color: S.accent, textDecoration: 'underline' }}>
                  {showDetalleListos ? '▴ Ocultar detalle' : '▾ Ver por corral'}
                </span>
              )}
            </div>
            {/* Kg prom por animal — expandible */}
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.9rem 1rem' }}>
              <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 }}>Kg prom. por animal</div>
              <div style={{ fontSize: 22, fontWeight: 700, fontFamily: 'monospace', lineHeight: 1, color: S.text }}>{kgPromAnimal ? `${kgPromAnimal.toLocaleString('es-AR')} kg` : '—'}</div>
              <div style={{ fontSize: 11, color: S.hint, marginTop: 3, marginBottom: 6 }}>{totalKgVendidos > 0 ? `${(totalKgVendidos/1000).toFixed(1)} tn totales vendidas` : ''}</div>
              <button onClick={() => setShowDetalleKg(!showDetalleKg)}
                style={{ fontSize: 11, color: S.accent, background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>
                {showDetalleKg ? '▴ Ocultar detalle' : '▾ Ver por mes'}
              </button>
            </div>
            {/* Precio prom — expandible */}
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.9rem 1rem' }}>
              <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 }}>Precio prom. obtenido</div>
              <div style={{ fontSize: 22, fontWeight: 700, fontFamily: 'monospace', lineHeight: 1, color: S.text }}>{precioPromedio ? `$${precioPromedio.toLocaleString('es-AR')}` : '—'}</div>
              <div style={{ fontSize: 11, color: S.hint, marginTop: 3, marginBottom: 6 }}>$/kg vivo neto (con desbaste)</div>
              <button onClick={() => setShowDetallePrecio(!showDetallePrecio)}
                style={{ fontSize: 11, color: S.accent, background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>
                {showDetallePrecio ? '▴ Ocultar detalle' : '▾ Ver por mes'}
              </button>
            </div>
          </div>

          {/* Detalle por mes */}
          {showDetalleMeses && mesesOrdenados.length > 0 && (
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, marginBottom: '1.5rem', overflow: 'hidden' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', padding: '10px 14px', borderBottom: `1px solid ${S.border}` }}>Detalle de ventas por mes</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={{ background: S.bg }}>
                  {['Mes', 'Operaciones', 'Animales', 'Total'].map(h => (
                    <th key={h} style={{ padding: '8px 14px', textAlign: h === 'Total' ? 'right' : 'left', fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {mesesOrdenados.map(([key, data]) => {
                    const [anio, mes] = key.split('-')
                    const nombreMes = new Date(parseInt(anio), parseInt(mes) - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })
                    return (
                      <tr key={key} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <td style={{ padding: '9px 14px', fontWeight: 600, textTransform: 'capitalize' }}>{nombreMes}</td>
                        <td style={{ padding: '9px 14px', color: S.muted }}>{data.ops} venta{data.ops !== 1 ? 's' : ''}</td>
                        <td style={{ padding: '9px 14px', fontFamily: 'monospace' }}>{data.cantidad.toLocaleString('es-AR')}</td>
                        <td style={{ padding: '9px 14px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: S.green }}>${data.total.toLocaleString('es-AR')}</td>
                      </tr>
                    )
                  })}
                  <tr style={{ background: S.bg, borderTop: `2px solid ${S.border}` }}>
                    <td style={{ padding: '9px 14px', fontWeight: 700 }}>Total</td>
                    <td style={{ padding: '9px 14px', color: S.muted }}>{operacionesReales} ventas</td>
                    <td style={{ padding: '9px 14px', fontFamily: 'monospace', fontWeight: 700 }}>{totalAnimVendidos.toLocaleString('es-AR')}</td>
                    <td style={{ padding: '9px 14px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: S.green }}>${totalVentasAnio.toLocaleString('es-AR')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

                    {/* Detalle kg por mes */}
          {showDetalleKg && kgPreciosMeses.length > 0 && (
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, marginBottom: '1.5rem', overflow: 'hidden' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', padding: '10px 14px', borderBottom: `1px solid ${S.border}` }}>Kg promedio por animal — por mes</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={{ background: S.bg }}>
                  {['Mes', 'Animales', 'Kg totales', 'Kg prom./animal'].map(h => (
                    <th key={h} style={{ padding: '8px 14px', textAlign: h === 'Kg prom./animal' ? 'right' : 'left', fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {kgPreciosMeses.map(([key, data]) => {
                    const [anio, mes] = key.split('-')
                    const nombreMes = new Date(parseInt(anio), parseInt(mes) - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })
                    const kgProm = data.cantidad > 0 ? Math.round(data.totalKg / data.cantidad) : null
                    return (
                      <tr key={key} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <td style={{ padding: '9px 14px', fontWeight: 600, textTransform: 'capitalize' }}>{nombreMes}</td>
                        <td style={{ padding: '9px 14px', fontFamily: 'monospace' }}>{data.cantidad.toLocaleString('es-AR')}</td>
                        <td style={{ padding: '9px 14px', fontFamily: 'monospace', color: S.muted }}>{(data.totalKg/1000).toFixed(1)} tn</td>
                        <td style={{ padding: '9px 14px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700 }}>{kgProm ? `${kgProm.toLocaleString('es-AR')} kg` : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Detalle precio por mes */}
          {showDetallePrecio && kgPreciosMeses.length > 0 && (
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, marginBottom: '1.5rem', overflow: 'hidden' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', padding: '10px 14px', borderBottom: `1px solid ${S.border}` }}>Precio promedio obtenido — por mes</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={{ background: S.bg }}>
                  {['Mes', 'Operaciones con precio', 'Precio prom. $/kg'].map(h => (
                    <th key={h} style={{ padding: '8px 14px', textAlign: h === 'Precio prom. $/kg' ? 'right' : 'left', fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {kgPreciosMeses.map(([key, data]) => {
                    const [anio, mes] = key.split('-')
                    const nombreMes = new Date(parseInt(anio), parseInt(mes) - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })
                    const precioProm = data.precioCount > 0 ? Math.round(data.precioSum / data.precioCount) : null
                    return (
                      <tr key={key} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <td style={{ padding: '9px 14px', fontWeight: 600, textTransform: 'capitalize' }}>{nombreMes}</td>
                        <td style={{ padding: '9px 14px', color: S.muted }}>{data.precioCount} venta{data.precioCount !== 1 ? 's' : ''}</td>
                        <td style={{ padding: '9px 14px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: precioProm ? S.green : S.hint }}>{precioProm ? `$${precioProm.toLocaleString('es-AR')}` : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Detalle de corrales listos (solo si se tocó la tarjeta) */}
          {showDetalleListos && corralesListos.length > 0 && (
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, marginBottom: '1.5rem', overflow: 'hidden' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', padding: '10px 14px', borderBottom: `1px solid ${S.border}` }}>Corrales arriba de 400 kg</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={{ background: S.bg }}>
                  {['Corral', 'Animales', 'Peso prom.', 'GDP'].map(h => (
                    <th key={h} style={{ padding: '8px 14px', textAlign: 'left', fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {corralesListos.map(c => {
                    const g = gdpPorCorral[c.numero]
                    return (
                      <tr key={c.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <td style={{ padding: '9px 14px', fontWeight: 600, fontFamily: 'monospace' }}>C-{c.numero}</td>
                        <td style={{ padding: '9px 14px', fontFamily: 'monospace' }}>{c.animales}</td>
                        <td style={{ padding: '9px 14px', fontFamily: 'monospace', fontStyle: g.esEstimado ? 'italic' : 'normal' }}>{g.esEstimado ? '~' : ''}{Math.round(g.pesoActual)} kg</td>
                        <td style={{ padding: '9px 14px', fontFamily: 'monospace', color: S.muted }}>{g.gdp ? `${g.gdp.toFixed(2)} kg/día` : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <div style={{ fontSize: 11, color: S.hint, padding: '8px 14px' }}>~ = peso estimado a hoy (última pesada o rango de clasificación + GDP × días)</div>
            </div>
          )}

          {/* Ventas sin precio cargado - Jesús cargó pero falta completar */}
          {ventasSinPrecio.length > 0 && (
            <div style={{ background: S.amberLight, border: '1px solid #EF9F27', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: S.amber, marginBottom: '1rem' }}>
                ⚠ {ventasSinPrecio.length} venta{ventasSinPrecio.length !== 1 ? 's' : ''} sin precio cargado
              </div>
              {ventasSinPrecio.map(v => {
                const vKey = v.grupo_venta_id || v.id
                const grupo = v.grupo_venta_id ? (todasVentasSinPrecio.filter(vv => vv.grupo_venta_id === v.grupo_venta_id) || [v]) : [v]
                if (!grupo || (grupo || []).length === 0) return null
                const kgBrutoTotal = (grupo || []).reduce((s, gv) => s + (gv.kg_vivo_total || 0), 0)
                const animTotal = (grupo || []).reduce((s, gv) => s + (gv.cantidad || 0), 0)
                const corralesNumsP = (grupo || []).map(gv => `C-${gv.corrales?.numero || gv.corral_id}`).join(', ')
                const isEditing = editandoBanner === vKey
                if (editandoBanner && editandoBanner !== vKey) return null
                return (
                  <div key={vKey} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem', marginBottom: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isEditing ? 12 : 0 }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{corralesNumsP}{v.grupo_venta_id ? ` · Multi-corral` : ''} · {animTotal} animales</div>
                        <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>{kgBrutoTotal.toLocaleString('es-AR')} kg brutos · {new Date((v.fecha || v.creado_en?.split('T')[0] || v.creado_en)+'T12:00:00').toLocaleDateString('es-AR')}</div>
                      </div>
                      {!isEditing && (
                        <button onClick={() => { setEditandoBanner(vKey); setEditandoVenta({ id: v.id, grupo_venta_id: v.grupo_venta_id, precio_kg: '', monto_total_con_iva: '', comprador: v.comprador || '', compradorNuevo: '', observaciones: v.observaciones || '', desbaste: '8', plazo_dias: '' }) }}
                          style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                          Completar datos
                        </button>
                      )}
                      {isEditing && (
                        <button onClick={() => { setEditandoBanner(null); setEditandoVenta(null) }}
                          style={{ padding: '6px 14px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                          Cancelar
                        </button>
                      )}
                    </div>
                    {isEditing && renderFormVenta(v)}
                  </div>
                )
              })}
            </div>
          )}


          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em' }}>Historial de ventas</div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <SelectBuscable value={filtroVentas} onChange={e => setFiltroVentas(e.target.value)}
                  style={{ padding: '6px 10px', fontSize: 12, border: `1px solid ${S.border}`, borderRadius: 6, background: S.surface, color: filtroVentas ? S.accent : S.muted, fontWeight: filtroVentas ? 600 : 400 }}>
                  <option value="">Todos los compradores</option>
                  {compradoresEnHistorial.map(c => <option key={c} value={c}>{c}</option>)}
                </SelectBuscable>
                {filtroVentas && <button onClick={() => setFiltroVentas('')} style={{ padding: '6px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>✕</button>}
                <button onClick={() => { setTab('nueva-venta'); setPaso(1); setVentaConfirmada(null) }}
                  style={{ padding: '5px 10px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
                  + Nueva venta
                </button>
              </div>
            </div>
            <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: S.bg }}>
                    {['Fecha', 'Corral', 'Anim.', 'Comprador', 'Kg brutos', 'Kg prom.', 'Desbaste', 'Kg netos', '$/kg', '$/kg real', 'Total', ''].map(h => (
                      <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ventas.length === 0 && (
                    <tr><td colSpan={11} style={{ padding: '2rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>No hay ventas registradas.</td></tr>
                  )}
                  {(() => {
                    const hoy40v = new Date(Date.now() - 40 * 86400000)
                    // Agrupar por grupo_venta_id — solo ventas recientes
                    const grupos = {}
                    const ventasOrden = []
                    ventas.filter(v => new Date(v.creado_en) >= hoy40v).filter(v => !filtroVentas || v.comprador === filtroVentas).forEach(v => {
                      if (v.grupo_venta_id) {
                        if (!grupos[v.grupo_venta_id]) {
                          grupos[v.grupo_venta_id] = []
                          ventasOrden.push({ tipo: 'grupo', id: v.grupo_venta_id })
                        }
                        grupos[v.grupo_venta_id].push(v)
                      } else {
                        ventasOrden.push({ tipo: 'simple', venta: v })
                      }
                    })
                    // Deduplicar grupos — solo ventas recientes
                    const vistos = new Set()
                    const filas = []
                    ventas.filter(v => new Date(v.creado_en) >= hoy40v).filter(v => !filtroVentas || v.comprador === filtroVentas).forEach(v => {
                      if (v.grupo_venta_id) {
                        if (!vistos.has(v.grupo_venta_id)) {
                          vistos.add(v.grupo_venta_id)
                          filas.push({ tipo: 'grupo', grupo: grupos[v.grupo_venta_id] })
                        }
                      } else {
                        filas.push({ tipo: 'simple', venta: v })
                      }
                    })
                    return filas.map((f, fi) => {
                      if (f.tipo === 'simple') {
                        const v = f.venta
                        return (
                          <React.Fragment key={v.id}>
                          <tr style={{ borderBottom: `1px solid ${S.border}` }}>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontSize: 12 }}>{new Date((v.fecha || v.creado_en?.split('T')[0] || v.creado_en) + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>
                            <td style={{ padding: '9px 12px' }}>C-{v.corrales?.numero || v.corral_id}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{v.cantidad}</td>
                            <td style={{ padding: '9px 12px', fontSize: 12 }}>{v.comprador || '—'}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{v.kg_vivo_total?.toLocaleString('es-AR')}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace', color: S.muted }}>{v.kg_vivo_total && v.cantidad ? Math.round(v.kg_vivo_total / v.cantidad).toLocaleString('es-AR') : '—'}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{v.desbaste_pct}%</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{v.kg_neto?.toLocaleString('es-AR')}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace', color: S.muted }}>{v.precio_kg ? `$${v.precio_kg.toLocaleString('es-AR')}` : '—'}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{(() => {
                              if (v.kg_neto && (v.monto_facturado != null || v.monto_negro != null)) {
                                const montoTotalV = (v.monto_facturado || 0) + (v.monto_negro || 0)
                                const precioReal = Math.round((montoTotalV - (v.descuento_monto || 0)) / parseFloat(v.kg_neto))
                                return `$${precioReal.toLocaleString('es-AR')}`
                              }
                              return <span style={{ color: S.hint, fontSize: 11 }}>—</span>
                            })()}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontWeight: 600, color: v.total ? S.green : S.hint }}>{(() => {
                              if (!v.total) return '—'
                              const com = (!v.comision_es_paralela && v.comision_monto) ? v.comision_monto : 0
                              const ret = v.retencion_monto || 0
                              const neto = v.total - com - ret
                              return `$${neto.toLocaleString('es-AR')}`
                            })()}</td>
                            <td style={{ padding: '9px 12px', display: 'flex', gap: 6 }}>
                              <button onClick={async () => {
                                const fecha = new Date((v.fecha || v.creado_en?.split('T')[0] || v.creado_en) + 'T12:00:00').toLocaleDateString('es-AR')
                                const total = v.monto_total_con_iva || v.total || 0
                                const vto = v.fecha_vencimiento_cobro || calcularVencimiento(v.fecha || v.creado_en?.split('T')[0], v.plazo_dias)
                                await generarPdfVenta(
                                  `Venta C-${v.corrales?.numero || v.corral_id}`,
                                  [
                                    ['Campo', 'Dato'],
                                    ['Fecha', fecha],
                                    ['Corral', `C-${v.corrales?.numero || v.corral_id}`],
                                    ['Comprador', v.comprador || '—'],
                                    ['Cantidad', `${v.cantidad} animales`],
                                    ['Kg vivos', `${(v.kg_vivo_total || 0).toLocaleString('es-AR')} kg`],
                                    ['Desbaste', `${v.desbaste_pct || 8}%`],
                                    ['Kg netos', `${(v.kg_neto || 0).toLocaleString('es-AR')} kg`],
                                    ['$/kg', v.precio_kg ? `$${v.precio_kg.toLocaleString('es-AR')}` : '—'],
                                    ['Total', `$${total.toLocaleString('es-AR')}`],
                                    ...(vto ? [['Vencimiento', new Date(vto + 'T12:00:00').toLocaleDateString('es-AR')]] : []),
                                    ...(v.observaciones ? [['Observaciones', v.observaciones]] : []),
                                  ],
                                  [
                                    ['Comprador', v.comprador],
                                    ['Fecha', fecha],
                                    ['Corral', `C-${v.corrales?.numero || v.corral_id}`],
                                  ]
                                )
                              }} style={{ padding: '3px 8px', fontSize: 11, background: '#F0F0F0', border: '1px solid #CCC', color: '#333', borderRadius: 5, cursor: 'pointer' }}>
                                📄 PDF
                              </button>
                              <button onClick={() => { setEditandoComercial(null); setEditandoVenta({ id: v.id, precio_kg: v.precio_kg ? String(v.precio_kg) : '', monto_total_con_iva: v.monto_total_con_iva ? String(v.monto_total_con_iva) : (v.total ? String(v.total) : ''), comprador: v.comprador || '', compradorNuevo: '', observaciones: v.observaciones || '', desbaste: String(v.desbaste_pct || 8), plazo_dias: v.plazo_dias ? String(v.plazo_dias) : '' }) }}
                                style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>
                                ✏️ Editar
                              </button>
                              <button onClick={async () => {
                                if (!confirm('¿Eliminar esta venta? Se devuelven los animales al corral, y se revierten los pagos/cheques ya cobrados si tenía.')) return
                                const { data: corral } = await supabase.from('corrales').select('animales, rol').eq('id', v.corral_id).single()
                                const updateCorral = { animales: (corral?.animales || 0) + v.cantidad }
                                if (corral?.rol === 'libre') updateCorral.rol = 'clasificado'
                                const { error: errC } = await supabase.from('corrales').update(updateCorral).eq('id', v.corral_id)
                                if (errC) { alert('Error al devolver los animales al corral: ' + errC.message); return }
                                // Antes esto no limpiaba los pagos ya cobrados — si la venta tenía
                                // algo cobrado, la caja y los cheques quedaban sueltos, apuntando a
                                // una venta que ya no existía más.
                                const { data: pagosVenta } = await supabase.from('pagos_ventas').select('id').eq('venta_id', v.id)
                                for (const pv of (pagosVenta || [])) {
                                  await supabase.from('cheques').delete().eq('pago_venta_id', pv.id)
                                  await supabase.from('caja_oficial').delete().eq('pago_venta_id', pv.id)
                                  await supabase.from('caja_paralela').delete().eq('pago_venta_id', pv.id)
                                }
                                await supabase.from('pagos_ventas').delete().eq('venta_id', v.id)
                                const { error: errV } = await supabase.from('ventas').delete().eq('id', v.id)
                                if (errV) { alert('Error al eliminar la venta: ' + errV.message); return }
                                cargar()
                              }} style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>
                                Eliminar
                              </button>
                            </td>
                          </tr>
                          {editandoVenta?.id === v.id && !editandoBanner && (
                            <tr style={{ background: '#FDF8F0' }}>
                              <td colSpan={11} style={{ padding: '1.25rem' }}>
                                <div style={{ fontSize: 12, fontWeight: 700, color: S.amber, textTransform: 'uppercase', marginBottom: 12 }}>✏️ Editar venta — C-{v.corrales?.numero}</div>
                                {renderFormVenta(v)}
                              </td>
                            </tr>
                          )}
                          {editandoComercial === v.id && !editandoVenta?.id && (() => {
                            const gcId = v.id
                            const isGroup = false
                            const montoTotalGC = v.monto_total_con_iva || v.total || 0
                            return (
                            <tr style={{ background: S.accentLight }}>
                              <td colSpan={11} style={{ padding: '1.25rem' }}>
                                <div style={{ fontSize: 12, fontWeight: 700, color: S.accent, textTransform: 'uppercase', marginBottom: 12 }}>G. Comercial — C-{v.corrales?.numero}</div>
                                {renderFormGC(v, false, [v], gcId, montoTotalGC, cargar, supabase)}
                              </td>
                            </tr>
                            )
                          })()}
                        </React.Fragment>
                        )
                      } else {
                        // Grupo de ventas multi-corral
                        const g = f.grupo
                        const totalKgVivo = (g || []).reduce((s, v) => s + (v.kg_vivo_total || 0), 0)
                        const totalKgNeto = (g || []).reduce((s, v) => s + (v.kg_neto || 0), 0)
                        const totalAnim = (g || []).reduce((s, v) => s + (v.cantidad || 0), 0)
                        const totalMonto = (g || []).reduce((s, v) => s + (v.total || 0), 0)
                        const corralesNums = (g || []).map(v => `C-${v.corrales?.numero || v.corral_id}`).join(', ')
                        const sinPrecio = (g || []).some(v => !v.precio_kg && !v.monto_total_con_iva && !v.total)
                        const v0 = (g || [])[0]
                        if (!v0) return null
                        // Si dentro del grupo hay más de un desbaste o precio distinto,
                        // se muestran todos separados por "/" en vez de solo el primero.
                        const desbastesUnicos = [...new Set((g || []).map(v => v.desbaste_pct).filter(d => d != null))]
                        const preciosUnicos = [...new Set((g || []).map(v => v.precio_kg).filter(p => p != null))]
                        const tieneVariosGrupos = desbastesUnicos.length > 1 || preciosUnicos.length > 1
                        const expandido = grupoExpandido === v0.grupo_venta_id
                        return (
                          <React.Fragment key={v0.grupo_venta_id}>
                          <tr style={{ borderBottom: `1px solid ${S.border}`, background: S.accentLight }}>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontSize: 12 }}>{new Date((v0.fecha || v0.creado_en?.split('T')[0] || v0.creado_en) + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>
                            <td style={{ padding: '9px 12px', fontSize: 12 }}>
                              <div style={{ fontWeight: 600 }}>{corralesNums}</div>
                              <div style={{ fontSize: 10, color: S.accent }}>
                                Venta multi-corral
                                {tieneVariosGrupos && (
                                  <button onClick={() => setGrupoExpandido(expandido ? null : v0.grupo_venta_id)}
                                    style={{ marginLeft: 6, padding: '1px 6px', fontSize: 10, background: 'transparent', border: `1px solid ${S.purple}`, color: S.purple, borderRadius: 4, cursor: 'pointer' }}>
                                    {expandido ? '▲ ocultar detalle' : '▾ ver detalle'}
                                  </button>
                                )}
                              </div>
                            </td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{totalAnim}</td>
                            <td style={{ padding: '9px 12px', fontSize: 12 }}>{v0.comprador || '—'}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{totalKgVivo.toLocaleString('es-AR')}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace', color: S.muted }}>{totalKgVivo && totalAnim ? Math.round(totalKgVivo / totalAnim).toLocaleString('es-AR') : '—'}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{tieneVariosGrupos ? desbastesUnicos.map(d => `${d}%`).join(' / ') : `${v0.desbaste_pct}%`}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{totalKgNeto.toLocaleString('es-AR')}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace', color: S.muted }}>{tieneVariosGrupos ? preciosUnicos.map(p => `$${p.toLocaleString('es-AR')}`).join(' / ') : (v0.precio_kg ? `$${v0.precio_kg.toLocaleString('es-AR')}` : '—')}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{(() => {
                              const totalNetoFact = (g || []).reduce((s, gv) => s + (gv.monto_facturado || 0), 0)
                              const totalNegro = (g || []).reduce((s, gv) => s + (gv.monto_negro || 0), 0)
                              const totalDescuento = (g || []).reduce((s, gv) => s + (gv.descuento_monto || 0), 0)
                              const totalKgNetoG = (g || []).reduce((s, gv) => s + (gv.kg_neto || 0), 0)
                              if (totalKgNetoG && (totalNetoFact || totalNegro)) {
                                return `$${Math.round((totalNetoFact + totalNegro - totalDescuento) / totalKgNetoG).toLocaleString('es-AR')}`
                              }
                              return <span style={{ color: S.hint, fontSize: 11 }}>—</span>
                            })()}</td>
                            <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontWeight: 600, color: totalMonto > 0 ? S.green : S.hint }}>{totalMonto > 0 ? `$${totalMonto.toLocaleString('es-AR')}` : '—'}</td>
                            <td style={{ padding: '9px 12px' }}>
                              <div style={{ display: 'flex', gap: 6 }}>
                              <button onClick={async () => {
                                const fecha = new Date((v0.fecha || v0.creado_en?.split('T')[0] || v0.creado_en) + 'T12:00:00').toLocaleDateString('es-AR')
                                const corralesStr = (g || []).map(gv => `C-${gv.corrales?.numero || gv.corral_id}`).join(', ')
                                const vto0 = v0.fecha_vencimiento_cobro || calcularVencimiento(v0.fecha || v0.creado_en?.split('T')[0], v0.plazo_dias)
                                await generarPdfVenta(
                                  `Venta ${corralesStr}`,
                                  [
                                    ['Campo', 'Dato'],
                                    ['Fecha', fecha],
                                    ['Corrales', corralesStr],
                                    ['Comprador', v0.comprador || '—'],
                                    ['Cantidad', `${totalAnim} animales`],
                                    ['Kg vivos', `${totalKgVivo.toLocaleString('es-AR')} kg`],
                                    ...(tieneVariosGrupos
                                      ? (g || []).map(gv => [`C-${gv.corrales?.numero || gv.corral_id}`, `${gv.cantidad} anim. · ${(gv.kg_vivo_total||0).toLocaleString('es-AR')} kg brutos · ${gv.desbaste_pct}% desb. · ${(gv.kg_neto||0).toLocaleString('es-AR')} kg netos · ${gv.precio_kg ? '$'+gv.precio_kg.toLocaleString('es-AR')+'/kg' : 'sin precio'} · $${(gv.total||0).toLocaleString('es-AR')}`])
                                      : [
                                          ['Desbaste', `${v0.desbaste_pct || 8}%`],
                                          ['Kg netos', `${totalKgNeto.toLocaleString('es-AR')} kg`],
                                          ['$/kg', v0.precio_kg ? `$${v0.precio_kg.toLocaleString('es-AR')}` : '—'],
                                        ]),
                                    ['Total', `$${totalMonto.toLocaleString('es-AR')}`],
                                    ...(vto0 ? [['Vencimiento', new Date(vto0 + 'T12:00:00').toLocaleDateString('es-AR')]] : []),
                                    ...(v0.observaciones ? [['Observaciones', v0.observaciones]] : []),
                                  ],
                                  [
                                    ['Comprador', v0.comprador],
                                    ['Fecha', fecha],
                                    ['Corrales', corralesStr],
                                  ]
                                )
                              }} style={{ padding: '3px 8px', fontSize: 11, background: '#F0F0F0', border: '1px solid #CCC', color: '#333', borderRadius: 5, cursor: 'pointer' }}>
                                📄 PDF
                              </button>
                              <button onClick={() => { setEditandoComercial(null); const mt = v0.monto_total_grupo || (g || []).reduce((s,gv)=>s+(gv.monto_total_con_iva||gv.total||0),0)||0; setEditandoVenta({ id: v0.id, grupo_venta_id: v0.grupo_venta_id, precio_kg: v0.precio_kg ? String(v0.precio_kg) : '', monto_total_con_iva: String(mt), comprador: v0.comprador || '', compradorNuevo: '', observaciones: v0.observaciones || '', desbaste: String(v0.desbaste_pct || 8), plazo_dias: v0.plazo_dias ? String(v0.plazo_dias) : '' }) }}
                                style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>
                                ✏️ Editar
                              </button>
                              <button onClick={async () => {
                                if (!confirm(`¿Eliminar esta venta? Se devuelven los animales a ${(g || []).length} corrales, y se revierten los pagos/cheques ya cobrados si tenía.`)) return
                                // Antes esto no limpiaba los pagos ya cobrados del grupo — la caja y
                                // los cheques quedaban sueltos, apuntando a una venta que ya no existía.
                                const { data: pagosGrupo } = await supabase.from('pagos_ventas').select('id').eq('grupo_venta_id', v0.grupo_venta_id)
                                for (const pv of (pagosGrupo || [])) {
                                  await supabase.from('cheques').delete().eq('pago_venta_id', pv.id)
                                  await supabase.from('caja_oficial').delete().eq('pago_venta_id', pv.id)
                                  await supabase.from('caja_paralela').delete().eq('pago_venta_id', pv.id)
                                }
                                await supabase.from('pagos_ventas').delete().eq('grupo_venta_id', v0.grupo_venta_id)
                                for (const v of g) {
                                  const { data: corral } = await supabase.from('corrales').select('animales, rol').eq('id', v.corral_id).single()
                                  const updateCorral = { animales: (corral?.animales || 0) + v.cantidad }
                                  if (corral?.rol === 'libre') updateCorral.rol = 'clasificado'
                                  const { error: errC } = await supabase.from('corrales').update(updateCorral).eq('id', v.corral_id)
                                  if (errC) { alert('Error al devolver los animales al corral: ' + errC.message); return }
                                  const { error: errV } = await supabase.from('ventas').delete().eq('id', v.id)
                                  if (errV) { alert('Error al eliminar la venta: ' + errV.message); return }
                                }
                                cargar()
                              }} style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
                                Eliminar
                              </button>
                              </div>
                            </td>
                          </tr>
                          {expandido && (
                            <tr style={{ background: '#FBF8FF' }}>
                              <td colSpan={11} style={{ padding: '.85rem 1.25rem' }}>
                                <div style={{ fontSize: 11, fontWeight: 700, color: S.purple, textTransform: 'uppercase', marginBottom: 8 }}>Detalle por grupo de precio/desbaste</div>
                                {(g || []).map(v => (
                                  <div key={v.id} style={{ display: 'flex', gap: 16, fontSize: 12, padding: '5px 0', borderBottom: `1px solid ${S.border}` }}>
                                    <span style={{ fontWeight: 600 }}>C-{v.corrales?.numero || v.corral_id}</span>
                                    <span style={{ color: S.muted }}>{v.cantidad} anim.</span>
                                    <span style={{ color: S.muted }}>{(v.kg_vivo_total || 0).toLocaleString('es-AR')} kg brutos</span>
                                    <span style={{ color: S.purple, fontWeight: 600 }}>{v.desbaste_pct}% desbaste</span>
                                    <span style={{ color: S.muted }}>{(v.kg_neto || 0).toLocaleString('es-AR')} kg netos</span>
                                    <span style={{ color: S.purple, fontWeight: 600 }}>{v.precio_kg ? `$${v.precio_kg.toLocaleString('es-AR')}/kg` : 'sin precio'}</span>
                                    <span style={{ marginLeft: 'auto', fontWeight: 700, color: S.green }}>{v.total ? `$${v.total.toLocaleString('es-AR')}` : '—'}</span>
                                  </div>
                                ))}
                                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8, fontSize: 13, fontWeight: 700, color: S.green }}>
                                  Total combinado: ${totalMonto.toLocaleString('es-AR')}
                                </div>
                              </td>
                            </tr>
                          )}
                          {editandoVenta?.grupo_venta_id === v0.grupo_venta_id && !editandoBanner && (
                            <tr style={{ background: S.accentLight }}>
                              <td colSpan={11} style={{ padding: '1.25rem' }}>
                                <div style={{ fontSize: 12, fontWeight: 700, color: S.accent, textTransform: 'uppercase', marginBottom: 12 }}>Editar venta — Multi-corral · {corralesNums}</div>
                                {renderFormVenta(v0)}
                              </td>
                            </tr>
                          )}
                          {editandoComercial === v0.grupo_venta_id && !editandoVenta?.id && (() => {
                            const montoTotalGCM = v0.monto_total_grupo || (g || []).reduce((s, gv) => s + (gv.monto_total_con_iva || gv.total || 0), 0) || 0
                            return (
                            <tr style={{ background: S.accentLight }}>
                              <td colSpan={11} style={{ padding: '1.25rem' }}>
                                <div style={{ fontSize: 12, fontWeight: 700, color: S.accent, textTransform: 'uppercase', marginBottom: 12 }}>G. Comercial — Multi-corral · {corralesNums}</div>
                                {renderFormGC(v0, true, g, v0.grupo_venta_id, montoTotalGCM, cargar, supabase)}
                              </td>
                            </tr>
                            )
                          })()}
                          </React.Fragment>
                        )
                      }
                    })
                  })()}
                </tbody>
              </table>
            </div>
            {/* Archivadas ventas */}
            {(() => {
              const hoy40v = new Date(Date.now() - 40 * 86400000)
              const archivadasV = ventas.filter(v => new Date(v.creado_en) < hoy40v)
                .filter((v, i, arr) => !v.grupo_venta_id || arr.findIndex(x => x.grupo_venta_id === v.grupo_venta_id) === i)
              if (archivadasV.length === 0) return null
              return (
                <div style={{ marginTop: '1rem' }}>
                  <button onClick={() => setMostrarArchivadas(m => !m)}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', fontSize: 12, fontWeight: 600, background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, cursor: 'pointer', color: S.muted, width: '100%' }}>
                    <span>📁</span>
                    <span>Archivadas ({archivadasV.length})</span>
                    <span style={{ marginLeft: 'auto' }}>{mostrarArchivadas ? '▲' : '▼'}</span>
                  </button>
                  {mostrarArchivadas && (
                    <div style={{ marginTop: 10, border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr style={{ background: S.bg }}>
                            {['Fecha', 'Corral', 'Anim.', 'Comprador', 'Kg netos', '$/kg', 'Total', ''].map(h => (
                              <th key={h} style={{ padding: '7px 10px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {archivadasV.map(v => {
                            const g = v.grupo_venta_id ? ventas.filter(vv => vv.grupo_venta_id === v.grupo_venta_id) : [v]
                            const totalA = v.grupo_venta_id ? (v.monto_total_grupo || (g || []).reduce((s,gv)=>s+(gv.monto_total_con_iva||gv.total||0),0)) : (v.monto_total_con_iva||v.total||0)
                            const corrStr = v.grupo_venta_id ? (g || []).map(gv=>`C-${gv.corrales?.numero||gv.corral_id}`).join(', ') : `C-${v.corrales?.numero||v.corral_id}`
                            const kgNeto = (g || []).reduce((s,gv)=>s+(gv.kg_neto||0),0)
                            // $/kg real (sin IVA) de TODA la venta: facturado + negro − descuento de
                            // todos los corrales, sobre los kg netos de todos. Antes tomaba la plata
                            // de un solo corral dividida por los kg del grupo y daba precios bajísimos.
                            const montoReal = (g || []).reduce((s,gv)=>s+(gv.monto_facturado||0)+(gv.monto_negro||0)-(gv.descuento_monto||0),0)
                            const conMonto = (g || []).some(gv => gv.monto_facturado || gv.monto_negro)
                            const precioPactado = kgNeto ? Math.round((g || []).reduce((s,gv)=>s+(gv.precio_kg||0)*(gv.kg_neto||0),0)/kgNeto) : v.precio_kg
                            const precioReal = kgNeto && conMonto ? Math.round(montoReal/kgNeto) : precioPactado
                            return (
                              <tr key={v.grupo_venta_id||v.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                                <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontSize: 11 }}>{new Date((v.fecha||v.creado_en?.split('T')[0]||v.creado_en)+'T12:00:00').toLocaleDateString('es-AR', { day:'2-digit', month:'2-digit', year:'2-digit' })}</td>
                                <td style={{ padding: '7px 10px', fontWeight: 600 }}>{corrStr}{v.grupo_venta_id && <div style={{ fontSize: 10, color: S.muted }}>Multi-corral</div>}</td>
                                <td style={{ padding: '7px 10px' }}>{(g || []).reduce((s,gv)=>s+(gv.cantidad||0),0)}</td>
                                <td style={{ padding: '7px 10px' }}>{v.comprador||'—'}</td>
                                <td style={{ padding: '7px 10px', fontFamily: 'monospace' }}>{kgNeto > 0 ? kgNeto.toLocaleString('es-AR') : '—'}</td>
                                <td style={{ padding: '7px 10px', fontFamily: 'monospace' }}>{precioReal ? `$${precioReal.toLocaleString('es-AR')}` : '—'}</td>
                                <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontWeight: 600, color: totalA > 0 ? S.green : S.hint }}>{totalA > 0 ? `$${totalA.toLocaleString('es-AR')}` : '—'}</td>
                                <td style={{ padding: '7px 10px' }}>
                                  <button onClick={() => setEditandoVenta({ id: v.id, precio_kg: v.precio_kg ? String(v.precio_kg) : '', monto_total_con_iva: totalA ? String(totalA) : '', comprador: v.comprador||'', compradorNuevo: '', observaciones: v.observaciones||'', desbaste: String(v.desbaste_pct||8), plazo_dias: v.plazo_dias ? String(v.plazo_dias) : '' })}
                                    style={{ padding: '3px 8px', fontSize: 10, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 4, cursor: 'pointer' }}>✏️ Editar</button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )
            })()}
          </div>
        </div>
      )}

      {/* ── COMPRAS ── */}
      {tab === 'compras' && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.5rem' }}>
            {[
              { label: 'Gastado este año', val: totalGastado > 0 ? `$${totalGastado.toLocaleString('es-AR')}` : '$0', sub: `${lotes.length} compras · ${totalAnimComprados} animales` },
              { label: 'Precio prom. pagado', val: lotes.filter(l => l.precio_compra).length > 0 ? `$${Math.round(lotes.filter(l => l.precio_compra).reduce((s, l) => s + l.precio_compra, 0) / lotes.filter(l => l.precio_compra).length).toLocaleString('es-AR')}` : '—', sub: '$/kg vivo promedio' },
              { label: 'Dif. báscula promedio', val: '—', sub: 'vs factura del vendedor' },
              { label: 'Último ingreso', val: lotes[0]?.cantidad || '—', sub: lotes[0] ? `animales · ${lotes[0].codigo} · ${new Date(lotes[0].fecha_ingreso).toLocaleDateString('es-AR')}` : 'sin ingresos' },
            ].map((m, i) => (
              <div key={i} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.9rem 1rem' }}>
                <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 }}>{m.label}</div>
                <div style={{ fontSize: 22, fontWeight: 700, fontFamily: 'monospace', lineHeight: 1 }}>{m.val}</div>
                <div style={{ fontSize: 11, color: S.hint, marginTop: 3 }}>{m.sub}</div>
              </div>
            ))}
          </div>

          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Historial de compras</div>
            <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: S.bg }}>
                    {['Fecha', 'Lote', 'Anim.', 'Procedencia', 'Kg factura', 'Kg báscula', 'Diferencia', '$/kg', 'Total', 'Estado'].map(h => (
                      <th key={h} style={{ padding: '8px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lotes.length === 0 && (
                    <tr><td colSpan={11} style={{ padding: '2rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>No hay ingresos registrados.</td></tr>
                  )}
                  {lotes.map(l => {
                    const diff = (l.kg_bascula || 0) - (l.kg_factura || l.kg_bascula || 0)
                    const total = (l.kg_bascula || 0) * (l.precio_compra || 0)
                    return (
                      <tr key={l.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontSize: 12 }}>{new Date(l.fecha_ingreso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontSize: 12 }}>{l.codigo}</td>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{l.cantidad}</td>
                        <td style={{ padding: '9px 12px', fontSize: 12 }}>{l.procedencia}</td>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{l.kg_factura?.toLocaleString('es-AR') || '—'}</td>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{l.kg_bascula?.toLocaleString('es-AR') || '—'}</td>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace', color: diff > 0 ? S.green : diff < 0 ? S.amber : S.muted }}>
                          {l.kg_factura ? (diff > 0 ? '+' : '') + diff.toLocaleString('es-AR') + ' kg' : '—'}
                        </td>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{l.precio_compra ? `$${l.precio_compra.toLocaleString('es-AR')}` : <span style={{ color: S.hint }}>—</span>}</td>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{total > 0 ? `${total.toLocaleString('es-AR')}` : '—'}</td>
                        <td style={{ padding: '9px 12px' }}>
                          <Badge type={l.corral_cuarentena_id ? 'warn' : 'ok'}>{l.corral_cuarentena_id ? 'Cuarentena' : 'Activo'}</Badge>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div style={{ background: S.accentLight, border: '1px solid #85B7EB', borderRadius: 8, padding: '.85rem 1rem', fontSize: 13, color: S.accent, lineHeight: 1.6 }}>
            El registro de compras se hace desde el módulo de <strong>Ingresos</strong>, donde se carga el lote, se verifica el pesaje y se asigna cuarentena. Todo queda vinculado acá automáticamente.
          </div>
        </div>
      )}

      {/* ── NUEVA VENTA ── */}
      {tab === 'nueva-venta' && (
        <div>
          {ventaConfirmada ? (
            // CONFIRMADO
            <div>
              <div style={{ background: S.greenLight, border: '1px solid #97C459', borderRadius: 8, padding: '1.1rem', fontSize: 14, marginBottom: '1.25rem', color: S.green }}>
                <strong>Venta registrada.</strong> Los animales fueron dados de baja del corral y el registro quedó guardado.
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.25rem' }}>
                {[
                  { label: 'Animales vendidos', val: ventaConfirmada.cantidad, sub: `dados de baja · corral ${ventaConfirmada.corralNumero}` },
                  { label: 'Total operación', val: ventaConfirmada.totalVenta ? `$${ventaConfirmada.totalVenta.toLocaleString('es-AR')}` : '—', sub: `${ventaConfirmada.kgNeto?.toLocaleString('es-AR')} kg netos · ${ventaConfirmada.desbastePct}% desb.` },
                  { label: 'Kg netos', val: ventaConfirmada.kgNeto?.toLocaleString('es-AR'), sub: `desbaste: ${ventaConfirmada.kgDescuento?.toLocaleString('es-AR')} kg` },
                  { label: 'Precio $/kg', val: ventaConfirmada.precio_kg ? `$${parseFloat(ventaConfirmada.precio_kg).toLocaleString('es-AR')}` : '—', sub: 'kg vivo neto' },
                ].map((m, i) => (
                  <div key={i} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.9rem 1rem' }}>
                    <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 }}>{m.label}</div>
                    <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', lineHeight: 1, color: S.green }}>{m.val}</div>
                    <div style={{ fontSize: 11, color: S.hint, marginTop: 3 }}>{m.sub}</div>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={resetNuevaVenta} style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
                  Ver historial de ventas
                </button>
                <button onClick={() => { setVentaConfirmada(null); setPaso(1); setForm({ fecha: hoyLocal(), corral_id: '', cantidad: '', kg_vivo: '', desbaste: '8', precio_kg: '', comprador: '', remito: '', forma_pago: 'Contado', observaciones: '' }) }}
                  style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
                  Nueva venta
                </button>
              </div>
            </div>
          ) : (
            // WIZARD
            <div>
              {/* STEPPER */}
              <div style={{ display: 'flex', border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden', marginBottom: '1.5rem' }}>
                {[
                  { n: 1, label: 'Seleccionar animales' },
                  { n: 2, label: 'Pesaje y desbaste' },
                  { n: 3, label: 'Precio y comprador' },
                  { n: 4, label: 'Confirmación' },
                ].map((s, i) => {
                  const done = paso > s.n
                  const active = paso === s.n
                  return (
                    <div key={s.n} style={{ flex: 1, padding: '9px 14px', borderRight: i < 3 ? `1px solid ${S.border}` : 'none', display: 'flex', alignItems: 'center', gap: 8, background: active ? S.accentLight : done ? S.greenLight : 'transparent' }}>
                      <div style={{ width: 20, height: 20, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, flexShrink: 0, background: active ? S.accent : done ? S.green : S.bg, color: (active || done) ? '#fff' : S.muted }}>
                        {done ? '✓' : s.n}
                      </div>
                      <div style={{ fontSize: 11, fontWeight: 500, color: active ? S.accent : done ? S.green : S.muted }}>{s.label}</div>
                    </div>
                  )
                })}
              </div>

              {/* PASO 1 */}
              {paso === 1 && (
                <div>
                  <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1rem' }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>¿Qué animales vas a vender?</div>
                    <div style={{ background: S.accentLight, border: '1px solid #85B7EB', borderRadius: 8, padding: '.85rem 1rem', fontSize: 13, color: S.accent, marginBottom: '1rem', lineHeight: 1.6 }}>
                      Podés seleccionar uno o más corrales para venderle a un mismo comprador.
                    </div>

                    <Campo label="Fecha de venta" style={{ marginBottom: '1rem' }}>
                      <input type="date" value={form.fecha} onChange={e => setForm({ ...form, fecha: e.target.value })} style={{ ...inputStyle, maxWidth: 220 }} />
                    </Campo>

                    {/* Corrales */}
                    {corralesVenta.map((cv, i) => {
                      const cSel = corrales.find(c => String(c.id) === String(cv.corral_id))
                      const g = cSel ? gdpPorCorral[cSel.numero] : null
                      const tieneOverride = cv.desbaste_pct !== undefined && cv.desbaste_pct !== '' || cv.precio_kg !== undefined && cv.precio_kg !== ''
                      return (
                        <div key={i} style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem', marginBottom: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                            <div style={{ fontSize: 12, fontWeight: 600, color: S.muted }}>Corral {i + 1}</div>
                            {corralesVenta.length > 1 && (
                              <button onClick={() => setCorralesVenta(corralesVenta.filter((_, j) => j !== i))}
                                style={{ background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, padding: '3px 8px', fontSize: 11, cursor: 'pointer' }}>Quitar</button>
                            )}
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem' }}>
                            <div>
                              <label style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 4 }}>Corral</label>
                              <select value={cv.corral_id} onChange={e => { const n = [...corralesVenta]; n[i].corral_id = e.target.value; setCorralesVenta(n) }} style={inputStyle}>
                                <option value="">— Seleccioná —</option>
                                {corrales.filter(c => (c.animales || 0) > 0).map(c => {
                                  const g = gdpPorCorral[c.numero]
                                  const listo = g && g.pesoActual >= 400
                                  return <option key={c.id} value={c.id}>C-{c.numero} · {c.animales} anim.{g ? ` · ${Math.round(g.pesoActual)}kg` : ''}{listo ? ' ★' : ''}</option>
                                })}
                              </select>
                            </div>
                            <div>
                              <label style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 4 }}>Animales a vender</label>
                              <input type="number" value={cv.cantidad} placeholder={cSel ? `Máx. ${cSel.animales}` : 'ej. 48'}
                                onChange={e => { const n = [...corralesVenta]; n[i].cantidad = e.target.value; setCorralesVenta(n) }} style={inputStyle} />
                            </div>
                            <div>
                              <label style={{ fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 4 }}>Kg báscula</label>
                              <input type="number" value={cv.kg_vivo} placeholder="ej. 19800"
                                onChange={e => { const n = [...corralesVenta]; n[i].kg_vivo = e.target.value; setCorralesVenta(n) }} style={inputStyle} />
                            </div>
                          </div>
                          {cSel && g && (
                            <div style={{ fontSize: 12, color: S.muted, marginTop: 8 }}>
                              Peso prom.: <strong>{Math.round(g.pesoActual)} kg</strong>
                              {g.gdp ? ` · GDP: ${g.gdp.toFixed(2)} kg/día` : ''}
                              {g.pesoActual >= 400 ? <span style={{ color: S.green, marginLeft: 6 }}>★ Listos para venta</span> : ''}
                            </div>
                          )}
                          {!tieneOverride ? (
                            <button onClick={() => { const n = [...corralesVenta]; n[i].desbaste_pct = form.desbaste || '8'; n[i].precio_kg = form.precio_kg || ''; setCorralesVenta(n) }}
                              style={{ marginTop: 10, padding: '4px 10px', fontSize: 11, background: 'transparent', border: `1px solid ${S.purple}`, color: S.purple, borderRadius: 5, cursor: 'pointer' }}>
                              + Este grupo va a otro precio/desbaste
                            </button>
                          ) : (
                            <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px dashed ${S.border}`, display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '.75rem', alignItems: 'flex-end' }}>
                              <div>
                                <label style={{ fontSize: 10, fontWeight: 600, color: S.purple, textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 4 }}>Desbaste % (este grupo)</label>
                                <input type="number" value={cv.desbaste_pct} onChange={e => { const n = [...corralesVenta]; n[i].desbaste_pct = e.target.value; setCorralesVenta(n) }} style={{...inputStyle, borderColor: S.purple}} />
                              </div>
                              <div>
                                <label style={{ fontSize: 10, fontWeight: 600, color: S.purple, textTransform: 'uppercase', letterSpacing: '.06em', display: 'block', marginBottom: 4 }}>Precio $/kg (este grupo)</label>
                                <input type="number" value={cv.precio_kg} placeholder="opcional" onChange={e => { const n = [...corralesVenta]; n[i].precio_kg = e.target.value; setCorralesVenta(n) }} style={{...inputStyle, borderColor: S.purple}} />
                              </div>
                              <button onClick={() => { const n = [...corralesVenta]; delete n[i].desbaste_pct; delete n[i].precio_kg; setCorralesVenta(n) }}
                                style={{ padding: '7px 10px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer' }}>
                                Quitar
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}

                    <button onClick={() => setCorralesVenta([...corralesVenta, { corral_id: '', cantidad: '', kg_vivo: '' }])}
                      style={{ padding: '7px 14px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer', marginTop: 4, fontFamily: "'IBM Plex Sans', sans-serif" }}>
                      + Agregar otro corral
                    </button>

                    {/* Resumen */}
                    {corralesVenta.some(c => c.cantidad && c.kg_vivo) && (
                      <div style={{ background: S.accentLight, border: '1px solid #85B7EB', borderRadius: 8, padding: '1rem', marginTop: '1rem' }}>
                        <div style={{ fontSize: 11, fontWeight: 600, color: S.accent, textTransform: 'uppercase', marginBottom: 8 }}>Resumen de la operación</div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, fontSize: 13 }}>
                          <div><div style={{ color: S.muted, fontSize: 11 }}>Total animales</div><div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{corralesVenta.reduce((s, c) => s + (parseInt(c.cantidad) || 0), 0)}</div></div>
                          <div><div style={{ color: S.muted, fontSize: 11 }}>Kg brutos totales</div><div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{corralesVenta.reduce((s, c) => s + (parseFloat(c.kg_vivo) || 0), 0).toLocaleString('es-AR')} kg</div></div>
                          <div><div style={{ color: S.muted, fontSize: 11 }}>Corrales incluidos</div><div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{corralesVenta.filter(c => c.corral_id).length}</div></div>
                        </div>
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button onClick={() => setTab('ventas')} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>Cancelar</button>
                    <button onClick={() => {
                      const validos = corralesVenta.filter(c => c.corral_id && c.cantidad)
                      if (validos.length === 0) { alert('Agregá al menos un corral con cantidad.'); return }
                      setPaso(2)
                    }}
                      style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
                      Continuar →
                    </button>
                  </div>
                </div>
              )}

              {/* PASO 2 */}
              {paso === 2 && (() => {
                const totalKgBruto = corralesVenta.reduce((s, c) => s + (parseFloat(c.kg_vivo) || 0), 0)
                const totalCant = corralesVenta.reduce((s, c) => s + (parseInt(c.cantidad) || 0), 0)
                const desbPct = parseFloat(form.desbaste) || 8
                const totalKgNeto = Math.round(totalKgBruto * (1 - desbPct / 100))
                const totalKgDesc = Math.round(totalKgBruto - totalKgNeto)
                return (
                  <div>
                    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1rem' }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Desbaste</div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                        <Campo label="% Desbaste" hint="8% por defecto · modificable">
                          <input type="number" value={form.desbaste} onChange={e => setForm({ ...form, desbaste: e.target.value })} step="0.5" min="0" max="20" style={inputStyle} />
                        </Campo>
                        <Campo label="Kg brutos totales">
                          <input type="text" value={totalKgBruto > 0 ? totalKgBruto.toLocaleString('es-AR') + ' kg' : ''} readOnly style={inputReadonly} />
                        </Campo>
                        <Campo label="Kg netos totales">
                          <input type="text" value={totalKgNeto > 0 ? totalKgNeto.toLocaleString('es-AR') + ' kg' : ''} readOnly style={inputReadonly} />
                        </Campo>
                      </div>
                      {totalKgBruto > 0 && (
                        <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem 1.25rem' }}>
                          {[
                            ['Kg brutos báscula', totalKgBruto.toLocaleString('es-AR') + ' kg'],
                            ['Desbaste', `−${totalKgDesc.toLocaleString('es-AR')} kg (${desbPct}%)`],
                            ['Kg netos a facturar', totalKgNeto.toLocaleString('es-AR') + ' kg'],
                            ['Animales totales', totalCant],
                            ['Prom. neto por animal', totalCant > 0 ? Math.round(totalKgNeto / totalCant) + ' kg/animal' : '—'],
                          ].map(([label, val], i, arr) => (
                            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: i < arr.length - 1 ? `1px solid ${S.border}` : 'none', fontSize: 13 }}>
                              <span style={{ color: S.muted }}>{label}</span>
                              <span style={{ fontFamily: 'monospace', fontWeight: 600, color: i === 2 ? S.accent : S.text }}>{val}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button onClick={() => setPaso(1)} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>← Atrás</button>
                      <button onClick={() => setPaso(3)}
                        style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
                        Continuar →
                      </button>
                    </div>
                  </div>
                )
              })()}

              {/* PASO 3 */}
              {paso === 3 && (() => {
                const kgNetoP3 = Math.round(corralesVenta.reduce((s, c) => s + (parseFloat(c.kg_vivo) || 0), 0) * (1 - (parseFloat(form.desbaste) || 8) / 100) * 10) / 10
                const montoTotal = Math.round(parseFloat(form.precio_kg || 0) * kgNetoP3 * 100) / 100
                const montoFacturado = form.monto_facturado ? parseFloat(form.monto_facturado) : montoTotal
                const montoNegro = montoTotal > 0 ? Math.max(0, montoTotal - montoFacturado) : 0
                const ivaMonto = montoFacturado * ((parseFloat(form.iva_pct || 10.5)) / 100)
                return (
                  <div>
                    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1rem' }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Precio y condiciones comerciales</div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                        <Campo label="Comprador">
                          <SelectBuscable value={form.comprador} onChange={e => setForm({ ...form, comprador: e.target.value })} style={inputStyle}>
                            <option value="">— Seleccioná —</option>
                            {compradores.map(o => <option key={o} value={o}>{o}</option>)}
                          </SelectBuscable>
                          <div style={{ fontSize: 10, color: S.hint, marginTop: 3 }}>¿No aparece? Cargalo primero en Contactos.</div>
                        </Campo>
                        <Campo label="Precio $/kg neto">
                          <input type="number" value={form.precio_kg} onChange={e => setForm({ ...form, precio_kg: e.target.value })} placeholder="ej. 3100" style={inputStyle} />
                        </Campo>
                        <Campo label="Plazo (días)">
                          <input type="number" value={form.plazo_dias || ''} onChange={e => setForm({ ...form, plazo_dias: e.target.value })} placeholder="0 = contado" style={inputStyle} />
                        </Campo>
                      </div>

                      {parseFloat(form.precio_kg) > 0 && kgNetoP3 > 0 && (
                        <>
                          <div style={{ height: 1, background: S.border, margin: '1rem 0' }} />
                          <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: '1rem' }}>Distribución de la operación</div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                            <Campo label="Monto total de la operación $">
                              <input type="text" value={kgNetoP3 > 0 && parseFloat(form.precio_kg) > 0 ? `$${Math.round(montoTotal).toLocaleString('es-AR')}` : '—'} readOnly style={{ ...inputStyle, background: S.bg, fontWeight: 600, fontFamily: 'monospace' }} />
                            </Campo>
                            <Campo label="Monto facturado $" hint="Dejá vacío para facturar el total">
                              <input type="number" value={form.monto_facturado || ''} onChange={e => setForm({ ...form, monto_facturado: e.target.value })} placeholder={Math.round(montoTotal).toString()} style={inputStyle} />
                            </Campo>
                            <Campo label="% IVA">
                              <select value={form.iva_pct || '10.5'} onChange={e => setForm({ ...form, iva_pct: e.target.value })} style={inputStyle}>
                                <option value="0">Sin IVA</option>
                                <option value="10.5">10.5%</option>
                                <option value="21">21%</option>
                              </select>
                            </Campo>
                            <Campo label="IVA $ (calculado)">
                              <input type="text" value={montoFacturado > 0 ? `$${Math.round(ivaMonto).toLocaleString('es-AR')}` : '—'} readOnly style={{ ...inputStyle, background: S.bg, fontFamily: 'monospace' }} />
                            </Campo>
                          </div>

                          {/* Resumen facturado vs negro */}
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                            <div style={{ background: S.greenLight, border: '1px solid #97C459', borderRadius: 8, padding: '1rem' }}>
                              <div style={{ fontSize: 11, fontWeight: 600, color: S.green, textTransform: 'uppercase', marginBottom: 6 }}>Parte facturada</div>
                              <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', color: S.green }}>${Math.round(montoFacturado).toLocaleString('es-AR')}</div>
                              {parseFloat(form.iva_pct) > 0 && <div style={{ fontSize: 12, color: S.green, marginTop: 3 }}>+ IVA ${Math.round(ivaMonto).toLocaleString('es-AR')}</div>}
                            </div>
                            <div style={{ background: montoNegro > 0 ? '#F0EAFB' : S.bg, border: `1px solid ${montoNegro > 0 ? '#9F8ED4' : S.border}`, borderRadius: 8, padding: '1rem' }}>
                              <div style={{ fontSize: 11, fontWeight: 600, color: montoNegro > 0 ? '#3D1A6B' : S.hint, textTransform: 'uppercase', marginBottom: 6 }}>Parte en negro</div>
                              <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', color: montoNegro > 0 ? '#3D1A6B' : S.hint }}>${Math.round(montoNegro).toLocaleString('es-AR')}</div>
                              {montoNegro === 0 && <div style={{ fontSize: 12, color: S.hint, marginTop: 3 }}>Operación 100% facturada</div>}
                            </div>
                          </div>
                        </>
                      )}

                      <div style={{ marginTop: '1rem' }}>
                        <Campo label="Observaciones">
                          <input type="text" value={form.observaciones} onChange={e => setForm({ ...form, observaciones: e.target.value })} placeholder="condición de animales, acuerdos, etc." style={inputStyle} />
                        </Campo>
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button onClick={() => setPaso(2)} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>← Atrás</button>
                      <button onClick={() => setPaso(4)} style={{ padding: '8px 18px', fontSize: 13, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
                        Ver resumen →
                      </button>
                    </div>
                  </div>
                )
              })()}

              {/* PASO 4 - RESUMEN */}
              {paso === 4 && (
                <div>
                  <div style={{ background: S.greenLight, border: '1px solid #97C459', borderRadius: 8, padding: '.85rem 1rem', fontSize: 13, color: S.green, marginBottom: '1rem', lineHeight: 1.6 }}>
                    Revisá el resumen antes de confirmar. Al confirmar, los animales se dan de baja del corral.
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Detalle de la operación</div>
                      <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem 1.25rem' }}>
                        {[
                          ['Fecha', new Date(form.fecha).toLocaleDateString('es-AR')],
                          ['Corral', `Corral ${corralSel?.numero} · ${corralSel?.rol}`],
                          ['Animales', form.cantidad],
                          ['Kg brutos', (kgBruto).toLocaleString('es-AR') + ' kg'],
                          ['Desbaste', `${desbastePct}%`],
                          ['Kg netos', kgNeto.toLocaleString('es-AR') + ' kg'],
                          ['Comprador', form.comprador || '—'],
                          ['Forma de pago', form.forma_pago],
                          ['Remito', form.remito || '—'],
                        ].map(([l, v], i, arr) => (
                          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: i < arr.length - 1 ? `1px solid ${S.border}` : 'none', fontSize: 13 }}>
                            <span style={{ color: S.muted }}>{l}</span>
                            <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{v}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Resultado económico</div>
                      <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem 1.25rem' }}>
                        {[
                          ['Precio $/kg', precioKg > 0 ? '$' + precioKg.toLocaleString('es-AR') : '—'],
                          ['Kg netos', kgNeto.toLocaleString('es-AR') + ' kg'],
                          ['Total venta', totalVenta > 0 ? '$' + totalVenta.toLocaleString('es-AR') : '—'],
                        ].map(([l, v], i, arr) => (
                          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: i < arr.length - 1 ? `1px solid ${S.border}` : 'none', fontSize: 13, fontWeight: i === arr.length - 1 ? 700 : 400 }}>
                            <span style={{ color: S.muted }}>{l}</span>
                            <span style={{ fontFamily: 'monospace', color: i === arr.length - 1 && totalVenta > 0 ? S.green : S.text }}>{v}</span>
                          </div>
                        ))}
                      </div>
                      {!precioKg && (
                        <div style={{ fontSize: 12, color: S.muted, marginTop: '.75rem', lineHeight: 1.6 }}>
                          Podés confirmar sin precio ahora y cargarlo después desde el historial.
                        </div>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button onClick={() => setPaso(3)} style={{ padding: '8px 16px', fontSize: 13, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>← Revisar</button>
                    <button onClick={confirmarVenta} disabled={guardando}
                      style={{ padding: '10px 22px', fontSize: 14, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer', fontFamily: "'IBM Plex Sans', sans-serif" }}>
                      {guardando ? 'Guardando...' : '✓ Confirmar venta'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* GESTIÓN COMERCIAL */}
      {tab === 'gestion' && (
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Gestión comercial</div>
          <div style={{ fontSize: 12, color: S.muted, marginBottom: '1.25rem' }}>Seguimiento de cobros, facturas, retenciones y cheques</div>

          {/* Banner completar datos G. Comercial — se oculta mientras se está
              editando algo puntual, porque ese mismo formulario ya se muestra
              abajo en la tabla del historial (si no, aparecían los dos juntos). */}
          {!editandoComercial && ventas.filter(v => (v.estado_comercial === 'pendiente_factura' || v.estado_comercial === 'precio_cargado' || v.estado_comercial === 'pendiente') && v.estado_comercial !== 'facturado').filter((v, i, arr) => !v.grupo_venta_id || arr.findIndex(x => x.grupo_venta_id === v.grupo_venta_id) === i).length > 0 && (
            <div key={gcVersion} style={{ background: S.amberLight, border: '1px solid #EF9F27', borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: S.amber, marginBottom: '1rem' }}>
                📋 Ventas pendientes de completar en G. Comercial
              </div>
              {ventas.filter(v => (v.estado_comercial === 'pendiente_factura' || v.estado_comercial === 'precio_cargado' || v.estado_comercial === 'pendiente') && v.estado_comercial !== 'facturado').filter((v, i, arr) => !v.grupo_venta_id || arr.findIndex(x => x.grupo_venta_id === v.grupo_venta_id) === i).filter(v => {
                const gcKey = v.grupo_venta_id || v.id
                return !editandoComercial || editandoComercial === gcKey
              }).map(v => {
                const isGroup = !!v.grupo_venta_id
                const grupo = isGroup ? ventas.filter(vv => vv.grupo_venta_id === v.grupo_venta_id) : [v]
                const totalAnimales = (grupo || []).reduce((s, gv) => s + (gv.cantidad || 0), 0)
                const montoTotal = isGroup ? (v.monto_total_grupo || (grupo || []).reduce((s, gv) => s + (gv.monto_total_con_iva || gv.total || 0), 0)) : (v.monto_total_con_iva || v.total || 0)
                const corralesStr = isGroup ? (grupo || []).map(gv => `C-${gv.corrales?.numero || gv.corral_id}`).join(', ') : `C-${v.corrales?.numero || v.corral_id}`
                const gcKey = isGroup ? v.grupo_venta_id : v.id
                const isEditGC = editandoComercial === gcKey
                return (
                  <div key={gcKey} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem', marginBottom: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: isEditGC ? '1rem' : 0 }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{isGroup ? 'Venta multi-corral' : corralesStr} · {totalAnimales} animales</div>
                        <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>
                          {new Date((v.fecha || v.creado_en?.split('T')[0]) + 'T12:00:00').toLocaleDateString('es-AR')} · {v.comprador || '—'}
                          {montoTotal > 0 && ` · $${montoTotal.toLocaleString('es-AR')}`}
                        </div>
                      </div>
                      {!isEditGC && (
                        <div style={{ display: 'flex', gap: 6, flexShrink: 0, marginLeft: 12 }}>
                          <button onClick={() => {
                            // Si es venta multi-corral, cada fila guardó su porción proporcional del
                            // total — hay que sumarlas todas para reconstruir el monto agregado real.
                            const montoFactAgg = isGroup
                              ? (grupo.some(gv => gv.monto_facturado != null) ? grupo.reduce((s, gv) => s + (gv.monto_facturado || 0), 0) : null)
                              : v.monto_facturado
                            const descAgg = isGroup ? grupo.reduce((s, gv) => s + (gv.descuento_monto || 0), 0) : v.descuento_monto
                            setEditandoComercial(gcKey)
                            setFormComercial({
                              monto_facturado: montoFactAgg != null ? String(montoFactAgg) : (montoTotal ? String(montoTotal) : ''),
                              iva_pct: v.iva_pct != null ? String(v.iva_pct) : '10.5',
                              descuento_monto: descAgg ? String(descAgg) : '',
                              descuento_descripcion: v.descuento_descripcion || '',
                              tiene_retencion: v.tiene_retencion || false,
                              plazo_dias: v.plazo_dias ? String(v.plazo_dias) : '',
                              fecha_vencimiento: v.fecha_vencimiento_cobro || '',
                              sinGuia: {},
                            })
                          }}
                            style={{ padding: '6px 12px', fontSize: 12, fontWeight: 600, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer' }}>
                            ✏️ G. Comercial
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditGC && renderFormGC(v, isGroup, grupo, gcKey, montoTotal, cargar, supabase)}
                  </div>
                )
              })}
            </div>
          )}


          <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
            <SelectBuscable value={filtroGestion} onChange={e => setFiltroGestion(e.target.value)}
              style={{ padding: '7px 12px', fontSize: 12, border: '1px solid #E2DDD6', borderRadius: 6, background: '#fff', color: filtroGestion ? '#1A3D6B' : '#6B6760', fontWeight: filtroGestion ? 600 : 400 }}>
              <option value="">Todos los compradores</option>
              {compradoresEnHistorial.map(c => <option key={c} value={c}>{c}</option>)}
            </SelectBuscable>
            {filtroGestion && <button onClick={() => setFiltroGestion('')} style={{ padding: '6px 8px', fontSize: 11, background: 'transparent', border: '1px solid #E2DDD6', color: '#6B6760', borderRadius: 6, cursor: 'pointer' }}>✕</button>}
          </div>
          <div style={{ border: '1px solid #E2DDD6', borderRadius: 8, overflow: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 900 }}>
              <thead><tr style={{ background: '#F7F5F0' }}>
                {['Fecha','Corral/es','Comprador','Total','Facturado','Negro','IVA','Vence','Estado','Factura','Retencion','Cobro'].map(h => (
                  <th key={h} style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600, color: '#6B6760', fontSize: 10, textTransform: 'uppercase', borderBottom: '1px solid #E2DDD6', whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {ventas.length === 0 && <tr><td colSpan={12} style={{ padding: '2rem', textAlign: 'center', color: '#9E9A94' }}>No hay ventas.</td></tr>}
                {(() => {
                  const hoy40g = new Date(Date.now() - 40 * 86400000)
                  const vistos = new Set()
                  return ventas.filter(v => {
                    // Excluir archivadas (cobradas y más de 40 días)
                    if (v.estado_comercial === 'cobrado' && new Date(v.creado_en) < hoy40g) return false
                    if (filtroGestion && v.comprador !== filtroGestion) return false
                    if (v.grupo_venta_id) {
                      if (vistos.has(v.grupo_venta_id)) return false
                      vistos.add(v.grupo_venta_id)
                    }
                    return true
                  }).map(v => {
                    const esGrupo = !!v.grupo_venta_id
                    const grupo = esGrupo ? ventas.filter(vv => vv.grupo_venta_id === v.grupo_venta_id) : [v]
                    const totalGrupo = (grupo || []).reduce((s, vv) => s + (vv.total || 0), 0)
                    const totalFact = (grupo || []).reduce((s, vv) => s + (vv.monto_facturado || 0), 0)
                    const totalNegro = (grupo || []).reduce((s, vv) => s + (vv.monto_negro || 0), 0)
                    const totalIva = (grupo || []).reduce((s, vv) => s + (vv.iva_monto || 0), 0)
                    const totalCom = (grupo || []).reduce((s, vv) => s + ((!vv.comision_es_paralela && vv.comision_monto) ? vv.comision_monto : 0), 0)
                    const totalRet = (grupo || []).reduce((s, vv) => s + (vv.retencion_monto || 0), 0)
                    const netoACobrarGrupo = (totalFact + totalIva) - totalCom - totalRet
                    // El total "real" a cobrar es Neto a cobrar + Paralelo (lo que ya
                    // calcula Gestión Comercial) — no el total original de cuando se
                    // cargó la venta, que puede haber quedado desactualizado si después
                    // se ajustó el monto facturado/negro.
                    const totalRealGrupo = (totalFact + totalIva > 0 || totalNegro > 0) ? (netoACobrarGrupo + totalNegro) : totalGrupo
                    const corralesStr = esGrupo ? (grupo || []).map(vv => `C-${vv.corrales?.numero}`).join(', ') : `C-${v.corrales?.numero}`
                    const pagosList = (grupo || []).flatMap(vv => (pagosVenta && pagosVenta[vv.id]) || [])
                    const totalPagado = pagosList.reduce((s, p) => s + (p.monto || 0), 0)
                    const saldo = totalRealGrupo - totalPagado
                    const rowKey = esGrupo ? v.grupo_venta_id : v.id
                    const isReg = registrandoPago === rowKey
                    const ec = { pendiente: { bg: '#FDF0E0', color: '#7A4500' }, precio_cargado: { bg: '#E8EFF8', color: '#1A3D6B' }, facturado: { bg: '#F0EAFB', color: '#3D1A6B' }, cobrado: { bg: '#E8F4EB', color: '#1E5C2E' } }[v.estado_comercial] || { bg: '#F7F5F0', color: '#6B6760' }
                    const venceProx = v.fecha_vencimiento_cobro && v.estado_comercial !== 'cobrado' && new Date(v.fecha_vencimiento_cobro) <= new Date(Date.now() + 7 * 86400000)
                    return (
                      <React.Fragment key={rowKey}>
                      <tr style={{ borderBottom: '1px solid #E2DDD6', background: esGrupo ? S.accentLight : venceProx ? '#FFF5F5' : 'transparent' }}>
                        <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontSize: 11 }}>{new Date((v.fecha || v.creado_en?.split('T')[0] || v.creado_en) + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>
                        <td style={{ padding: '7px 10px', fontWeight: 600 }}>
                          {corralesStr}
                          {esGrupo && <div style={{ fontSize: 10, color: S.accent }}>Multi-corral</div>}
                        </td>
                        <td style={{ padding: '7px 10px' }}>{v.comprador || '—'}</td>
                        <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontWeight: 600, color: '#1E5C2E' }}>{totalRealGrupo > 0 ? '$' + Math.round(totalRealGrupo).toLocaleString('es-AR') : '—'}</td>
                        <td style={{ padding: '7px 10px', fontFamily: 'monospace', color: '#1E5C2E' }}>{totalFact ? '$' + totalFact.toLocaleString('es-AR') : '—'}</td>
                        <td style={{ padding: '7px 10px', fontFamily: 'monospace', color: '#3D1A6B' }}>{totalNegro > 0 ? '$' + totalNegro.toLocaleString('es-AR') : '—'}</td>
                        <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontSize: 11 }}>{totalIva ? '$' + totalIva.toLocaleString('es-AR') : '—'}</td>
                        <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontSize: 11, fontWeight: venceProx ? 700 : 400, color: venceProx ? '#7A1A1A' : '#1A1916' }}>
                          {v.fecha_vencimiento_cobro ? new Date(v.fecha_vencimiento_cobro + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : '—'}
                        </td>
                        <td style={{ padding: '7px 10px' }}>
                          <select value={v.estado_comercial || 'pendiente'} onChange={async e => {
                            const nuevoEstado = e.target.value
                            for (const vv of grupo) await supabase.from('ventas').update({ estado_comercial: nuevoEstado }).eq('id', vv.id)
                            if (nuevoEstado === 'pendiente') for (const vv of grupo) await supabase.from('ventas').update({ forma_cobro: null, fecha_cobro: null }).eq('id', vv.id)
                            await cargar()
                          }} style={{ padding: '3px 6px', fontSize: 11, fontWeight: 600, border: '1px solid ' + ec.color, borderRadius: 5, background: ec.bg, color: ec.color, cursor: 'pointer' }}>
                            <option value="pendiente">Pendiente</option>
                            <option value="precio_cargado">Precio cargado</option>
                            <option value="facturado">Facturado</option>
                            <option value="cobrado">Cobrado</option>
                          </select>
                        </td>
                        <td style={{ padding: '7px 10px', textAlign: 'center' }}>
                          <input type="checkbox" checked={v.factura_enviada || false} title="Factura enviada" onChange={async e => { for (const vv of grupo) await supabase.from('ventas').update({ factura_enviada: e.target.checked }).eq('id', vv.id); await cargar() }} />
                        </td>
                        <td style={{ padding: '7px 10px', textAlign: 'center' }}>
                          <input type="checkbox" checked={v.retencion_enviada || false} title="Retencion enviada" onChange={async e => { for (const vv of grupo) await supabase.from('ventas').update({ retencion_enviada: e.target.checked }).eq('id', vv.id); await cargar() }} />
                        </td>
                        <td style={{ padding: '7px 10px', textAlign: 'center' }}>
                          <button onClick={() => {
                            const mt = v.monto_total_con_iva || v.total || 0
                            const montoFactAgg = esGrupo
                              ? (grupo.some(gv => gv.monto_facturado != null) ? grupo.reduce((s, gv) => s + (gv.monto_facturado || 0), 0) : null)
                              : v.monto_facturado
                            const descAgg = esGrupo ? grupo.reduce((s, gv) => s + (gv.descuento_monto || 0), 0) : v.descuento_monto
                            setEditandoComercial(rowKey)
                            setFormComercial({
                              monto_facturado: montoFactAgg != null ? String(montoFactAgg) : String(mt),
                              iva_pct: v.iva_pct != null ? String(v.iva_pct) : '10.5',
                              descuento_monto: descAgg ? String(descAgg) : '',
                              descuento_descripcion: v.descuento_descripcion || '',
                              tiene_retencion: v.tiene_retencion || false,
                              plazo_dias: v.plazo_dias ? String(v.plazo_dias) : '',
                              fecha_vencimiento: v.fecha_vencimiento_cobro || '',
                              sinGuia: {},
                            })
                          }}
                            style={{ padding: '3px 8px', fontSize: 10, fontWeight: 600, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 4, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                            ✏️ Editar
                          </button>
                        </td>
                        <td style={{ padding: '7px 10px', minWidth: 160 }}>
                          <button onClick={() => setPagosExpandidos(prev => ({...prev, [rowKey]: !prev[rowKey]}))}
                            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '6px 10px', fontSize: 11, fontWeight: 600, borderRadius: 5, cursor: 'pointer', border: `1px solid ${saldo > 0 ? '#F09595' : '#1E5C2E'}`, background: saldo > 0 ? '#FDF0F0' : '#E8F4EB', color: saldo > 0 ? '#7A1A1A' : '#1E5C2E' }}>
                            {saldo > 0 ? `Saldo $${Math.round(saldo).toLocaleString('es-AR')}` : pagosList.length > 0 ? '✓ Cobrado' : '— Sin pagos —'}
                            <span style={{ fontSize: 9 }}>{pagosExpandidos[rowKey] ? '▲' : '▼'}</span>
                          </button>
                        </td>
                      </tr>

                      {pagosExpandidos[rowKey] && (
                        <tr style={{ background: S.bg }}>
                          <td colSpan={20} style={{ padding: 0, borderBottom: `1px solid ${S.border}` }}>
                            <div style={{ padding: '1.25rem' }}>
                              <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase', marginBottom: 8, fontWeight: 600 }}>Pagos realizados</div>
                              {pagosList.length === 0 && <div style={{ fontSize: 13, color: S.hint, marginBottom: 12 }}>Sin pagos registrados.</div>}
                              {pagosList.length > 0 && (
                                <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 6, overflow: 'hidden', marginBottom: 12, maxWidth: 480 }}>
                                  {pagosList.map((p, pi) => (
                                    <React.Fragment key={p.id}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', borderBottom: pi < pagosList.length - 1 ? `1px solid ${S.border}` : 'none' }}>
                                      <span style={{ fontSize: 13 }}>{p.forma_pago}{p.numero_cheque ? ` #${p.numero_cheque}` : ''}{p.es_paralelo ? ' · Caja 2' : ''}{p.observaciones?.startsWith('Reemplaza cheque') ? <span style={{ fontSize: 11, color: S.amber }}> · {p.observaciones.split(' — ')[0]}</span> : null}</span>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                        <span style={{ fontSize: 13, fontFamily: 'monospace' }}>${p.monto?.toLocaleString('es-AR')}</span>
                                        {botonChequeRechazado(p)}
                                        <button onClick={async () => {
                                          if (!(await confirmarDeshacerCobro(p))) return
                                          // Antes esto borraba el pago directo, dejando la caja y el
                                          // cheque recibido sueltos.
                                          await supabase.from('cheques').delete().eq('pago_venta_id', p.id)
                                          await supabase.from('caja_oficial').delete().eq('pago_venta_id', p.id)
                                          await supabase.from('caja_paralela').delete().eq('pago_venta_id', p.id)
                                          await supabase.from('pagos_ventas').delete().eq('id', p.id)
                                          // Si la venta había quedado marcada "cobrado" porque este pago
                                          // completaba el total, hay que destildarla — si no, queda
                                          // "cobrada" en el sistema sin tener ningún pago real adentro,
                                          // y no se puede volver a cargar un pago bien (por eso Paula no
                                          // podía cargar los pagos de nuevo después de borrar el viejo).
                                          const idsGrupoDeshacer = grupo.map(vv => vv.id)
                                          const { data: pagosRestantes } = await supabase.from('pagos_ventas').select('monto').in('venta_id', idsGrupoDeshacer)
                                          const totalRestante = (pagosRestantes || []).reduce((s, pp) => s + (pp.monto || 0), 0)
                                          if (totalRestante < totalRealGrupo - 1000) {
                                            for (const vv of grupo) await supabase.from('ventas').update({ estado_comercial: vv.monto_facturado != null ? 'facturado' : 'pendiente' }).eq('id', vv.id)
                                          }
                                          await cargar()
                                        }} style={{ background: 'none', border: 'none', color: '#7A1A1A', cursor: 'pointer', fontSize: 14 }}>✕</button>
                                      </div>
                                    </div>
                                    {formChequeRechazado(p, v, corralesStr)}
                                    </React.Fragment>
                                  ))}
                                </div>
                              )}
                              {!isReg ? (
                              <button onClick={() => { setRegistrandoPago(rowKey); setFormPagos([{ monto: saldo > 0 ? String(Math.round(saldo)) : '', forma_pago: 'transferencia', fecha: hoyLocal(), numero_cheque: '', banco: '', fecha_cobro_cheque: '', fecha_vencimiento_cheque: '', es_paralela: false, observaciones: '', subtipo_cheque: '', librador_real: '' }]) }}
                                style={{ fontSize: 10, padding: '3px 8px', background: '#E8EFF8', border: '1px solid #1A3D6B', color: '#1A3D6B', borderRadius: 4, cursor: 'pointer', width: '100%' }}>
                                + Registrar pago
                              </button>
                            ) : null}
                            {/* Diferencia chica que no se va a reclamar: se da por saldada sin
                                mover caja (queda registrada como "diferencia" en los pagos) */}
                            {!isReg && saldo > 0 && saldo <= 50000 && (
                              <button onClick={async () => {
                                if (!confirm(`¿Dar por saldada la diferencia de $${Math.round(saldo).toLocaleString('es-AR')} de ${v.comprador || 'esta venta'}?\n\nNo mueve ninguna caja: queda registrada como "diferencia de cobro" y la venta pasa a cobrada.`)) return
                                const { error } = await supabase.from('pagos_ventas').insert({ venta_id: v.id, grupo_venta_id: v.grupo_venta_id || null, fecha: hoyLocal(), monto: Math.round(saldo * 100) / 100, forma_pago: 'diferencia', observaciones: 'Diferencia de cobro no reclamada (se da por saldada)', registrado_por: usuario?.id || null })
                                if (error) { alert('No se pudo registrar: ' + error.message); return }
                                for (const vv of grupo) await supabase.from('ventas').update({ estado_comercial: 'cobrado' }).eq('id', vv.id)
                                await cargar()
                              }} style={{ marginTop: 4, fontSize: 10, padding: '3px 8px', background: '#F7F5F0', border: '1px solid #C8C2B8', color: '#6B6760', borderRadius: 4, cursor: 'pointer', width: '100%' }}>
                                ✓ Saldar diferencia (${Math.round(saldo).toLocaleString('es-AR')})
                              </button>
                            )}
                            {isReg && (
                              <div style={{ marginTop: 12 }}>
                            {formPagos.map((fp, fpi) => {
                              const setFp = patch => { const n = [...formPagos]; n[fpi] = {...n[fpi], ...patch}; setFormPagos(n) }
                              return (
                              <div key={fpi} style={{ border: '1px solid #E2DDD6', borderRadius: 6, padding: 8, marginBottom: 8, background: fpi % 2 === 0 ? 'transparent' : '#FAFAF8' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                                  <div style={{ fontSize: 10, fontWeight: 700, color: '#6B6760' }}>Pago {fpi + 1}</div>
                                  {formPagos.length > 1 && (
                                    <button onClick={() => setFormPagos(formPagos.filter((_, j) => j !== fpi))}
                                      style={{ padding: '2px 6px', fontSize: 10, background: 'transparent', border: '1px solid #E2DDD6', color: '#6B6760', borderRadius: 4, cursor: 'pointer' }}>
                                      ✕ Quitar
                                    </button>
                                  )}
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 8, marginBottom: 8 }}>
                                  <div>
                                    <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>Monto $</div>
                                    <input type="number" value={fp.monto} onChange={e => setFp({ monto: e.target.value })}
                                      style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 12, fontFamily: 'monospace', boxSizing: 'border-box' }} />
                                  </div>
                                  <div>
                                    <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>Forma</div>
                                    <select value={fp.forma_pago} onChange={e => setFp({ forma_pago: e.target.value })}
                                      style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 11 }}>
                                      <option value="transferencia">Transferencia</option>
                                      <option value="cheque">Cheque</option>
                                      <option value="e-cheq">E-Cheq</option>
                                      <option value="efectivo">Efectivo</option>
                                      <option value="canje">🔄 Canje / Trueque</option>
                                    </select>
                                  </div>
                                  {fp.forma_pago === 'canje' && (
                                    <div style={{ gridColumn: '1/-1' }}>
                                      <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>A cambio de</div>
                                      <input type="text" value={fp.canje_detalle || ''} placeholder="ej. servicio de fletes del 3/7" onChange={e => setFp({ canje_detalle: e.target.value })}
                                        style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 12, boxSizing: 'border-box' }} />
                                    </div>
                                  )}
                                  <div>
                                    <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>Fecha</div>
                                    <input type="date" value={fp.fecha} onChange={e => setFp({ fecha: e.target.value })}
                                      style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 11, boxSizing: 'border-box' }} />
                                  </div>
                                  {/* Checkbox paralela */}
                                  <div style={{ gridColumn: '1/-1' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#3D1A6B', cursor: 'pointer' }}>
                                      <input type="checkbox" checked={fp.es_paralela || false} onChange={e => setFp({ es_paralela: e.target.checked })} />
                                      Cobro en Caja 2
                                    </label>
                                  </div>
                                  {/* Cheque recibido - datos del cheque que nos entregan */}
                                  {['cheque','e-cheq'].includes(fp.forma_pago) && (
                                    <>
                                      <div style={{ gridColumn: '1/-1', display: 'flex', gap: 6, marginTop: 2 }}>
                                        {['propio', 'tercero'].map(t => (
                                          <button key={t} type="button" onClick={() => setFp({ subtipo_cheque: fp.subtipo_cheque === t ? '' : t })}
                                            style={{ padding: '3px 10px', fontSize: 11, fontWeight: 600, borderRadius: 5, cursor: 'pointer', border: `1px solid ${fp.subtipo_cheque === t ? '#1A3D6B' : '#E2DDD6'}`, background: fp.subtipo_cheque === t ? '#E8EFF8' : 'transparent', color: fp.subtipo_cheque === t ? '#1A3D6B' : '#6B6760' }}>
                                            {t === 'propio' ? 'Propio del comprador' : 'De tercero (endosado)'}
                                          </button>
                                        ))}
                                      </div>
                                      {fp.subtipo_cheque === 'tercero' && (
                                        <div style={{ gridColumn: '1/-1' }}>
                                          <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>Librador real (quién lo emitió)</div>
                                          <input type="text" value={fp.librador_real} onChange={e => setFp({ librador_real: e.target.value })}
                                            placeholder="ej. otro cliente, no el comprador"
                                            style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 11, boxSizing: 'border-box' }} />
                                        </div>
                                      )}
                                      <div>
                                        <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>N° cheque</div>
                                        <input type="text" value={fp.numero_cheque} onChange={e => setFp({ numero_cheque: e.target.value })}
                                          style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 11, boxSizing: 'border-box' }} />
                                      </div>
                                      <div>
                                        <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>Banco</div>
                                        <input type="text" value={fp.banco} onChange={e => setFp({ banco: e.target.value })}
                                          style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 11, boxSizing: 'border-box' }} />
                                      </div>
                                      <div>
                                        <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>Fecha de cobro</div>
                                        <input type="date" value={fp.fecha_cobro_cheque} onChange={e => {
                                          const fechaCobro = e.target.value
                                          const fechaVto = fechaCobro ? new Date(new Date(fechaCobro + 'T12:00:00').getTime() + 30 * 86400000).toISOString().split('T')[0] : ''
                                          setFp({ fecha_cobro_cheque: fechaCobro, fecha_vencimiento_cheque: fechaVto })
                                        }}
                                          style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 11, boxSizing: 'border-box' }} />
                                      </div>
                                      <div>
                                        <div style={{ fontSize: 9, color: '#6B6760', textTransform: 'uppercase', marginBottom: 2 }}>Vencimiento (auto +30d)</div>
                                        <input type="date" value={fp.fecha_vencimiento_cheque} onChange={e => setFp({ fecha_vencimiento_cheque: e.target.value })}
                                          style={{ width: '100%', border: '1px solid #E2DDD6', borderRadius: 4, padding: '4px 6px', fontSize: 11, boxSizing: 'border-box' }} />
                                      </div>
                                    </>
                                  )}
                                </div>
                              </div>
                              )
                            })}
                            <button onClick={() => setFormPagos([...formPagos, { monto: '', forma_pago: 'transferencia', fecha: hoyLocal(), numero_cheque: '', banco: '', fecha_cobro_cheque: '', fecha_vencimiento_cheque: '', es_paralela: false, observaciones: '', subtipo_cheque: '', librador_real: '' }])}
                              style={{ width: '100%', padding: '6px', fontSize: 11, fontWeight: 600, background: 'transparent', border: '1px dashed #85B7EB', color: '#1A3D6B', borderRadius: 5, cursor: 'pointer', marginBottom: 8 }}>
                              + Agregar otra forma de pago
                            </button>
                            {formPagos.length > 1 && (
                              <div style={{ fontSize: 11, fontWeight: 600, color: '#1A1916', marginBottom: 8, textAlign: 'right' }}>
                                Total a registrar: ${formPagos.reduce((s, fp) => s + (parseFloat(fp.monto) || 0), 0).toLocaleString('es-AR')}
                              </div>
                            )}
                                <div style={{ display: 'flex', gap: 4 }}>
                                  <button onClick={async () => {
                                    // Sin esto, un doble clic (algo fácil que pase sin querer,
                                    // sobre todo con varias formas de pago cargadas) dispara todo
                                    // el guardado dos veces y duplica cheques y movimientos de caja.
                                    if (guardandoPagoVenta) return
                                    setGuardandoPagoVenta(true)
                                    const entradasValidas = formPagos.filter(fp => fp.monto)
                                    if (entradasValidas.length === 0) { setGuardandoPagoVenta(false); return }
                                    const montoTotalPagos = entradasValidas.reduce((s, fp) => s + (parseFloat(fp.monto) || 0), 0)
                                    // Si la suma de todos los pagos es mayor al saldo pendiente, queda un
                                    // excedente a favor del comprador (para descontar en una próxima venta).
                                    const excedente = Math.round((montoTotalPagos - saldo) * 100) / 100
                                    let notaExcedente = null
                                    if (excedente > 0) {
                                      if (!confirm(`Este pago ($${montoTotalPagos.toLocaleString('es-AR')}) es mayor al saldo pendiente ($${Math.round(saldo).toLocaleString('es-AR')}).\n\nQueda $${excedente.toLocaleString('es-AR')} a favor del comprador. ¿Confirmás?`)) { setGuardandoPagoVenta(false); return }
                                      notaExcedente = `Sobrepago: $${excedente.toLocaleString('es-AR')} a favor del comprador`
                                    }
                                    for (const fp of entradasValidas) {
                                      const monto = parseFloat(fp.monto)
                                      const esCanje = fp.forma_pago === 'canje'
                                      const obsCanje = esCanje && fp.canje_detalle ? `Canje — a cambio de: ${fp.canje_detalle}` : null
                                      const obsFinal = `${obsCanje || fp.observaciones || ''}${notaExcedente ? ((obsCanje || fp.observaciones) ? ' — ' : '') + notaExcedente : ''}` || null
                                      const esCheque = ['cheque','e-cheq'].includes(fp.forma_pago)
                                      const { data: pagoInsertado, error: errPagoIns } = await supabase.from('pagos_ventas').insert({ venta_id: v.id, grupo_venta_id: v.grupo_venta_id || null, fecha: fp.fecha, monto, forma_pago: fp.forma_pago, numero_cheque: fp.numero_cheque || null, banco: fp.banco || null, fecha_vencimiento_cheque: fp.fecha_vencimiento_cheque || null, es_paralelo: fp.es_paralela || false, subtipo_cheque: esCheque ? (fp.subtipo_cheque || null) : null, librador_real: (esCheque && fp.subtipo_cheque === 'tercero') ? (fp.librador_real || null) : null, observaciones: obsFinal }).select().single()
                                      if (errPagoIns) { alert('No se registró el cobro: ' + errPagoIns.message); setGuardandoPagoVenta(false); return }
                                      const pagoId = pagoInsertado?.id || null
                                      const esParalela = fp.es_paralela || false
                                      // Canje: no sale ni entra plata de ninguna caja — el pago ya queda
                                      // registrado arriba (pagos_ventas), y se compensa solo en Contactos
                                      // contra la otra operación (la que se recibió a cambio).
                                      let cajaOficialId = null, cajaParalelaId = null
                                      if (!esCanje) {
                                        if (esParalela) {
                                          const { data: cp, error: eCp } = await supabase.from('caja_paralela').insert({ fecha: fp.fecha, tipo: 'ingreso', descripcion: 'Venta hacienda ' + corralesStr + ' ' + (v.comprador || ''), monto, pago_venta_id: pagoId }).select().single()
                                          if (eCp) { alert('Error al registrar en Caja 2: ' + eCp.message + ' — el pago no se terminó de confirmar, revisá e intentá de nuevo.'); setGuardandoPagoVenta(false); return }
                                          cajaParalelaId = cp?.id || null
                                        } else {
                                          const { data: co, error: eCo } = await supabase.from('caja_oficial').insert({ fecha: fp.fecha, tipo: 'ingreso', categoria: 'Cobro venta hacienda', descripcion: 'Venta ' + corralesStr + ' ' + (v.comprador || ''), monto, forma_pago: fp.forma_pago, pago_venta_id: pagoId }).select().single()
                                          if (eCo) { alert('Error al registrar en caja oficial: ' + eCo.message + ' — el pago no se terminó de confirmar, revisá e intentá de nuevo.'); setGuardandoPagoVenta(false); return }
                                          cajaOficialId = co?.id || null
                                        }
                                      }
                                      if (esCheque && fp.fecha_vencimiento_cheque) {
                                        const { error: eCheq } = await supabase.from('cheques').insert({ tipo: 'recibido', numero: fp.numero_cheque || null, banco: fp.banco || null, monto, fecha_emision: fp.fecha, fecha_cobro: fp.fecha_cobro_cheque || null, fecha_vencimiento: fp.fecha_vencimiento_cheque, librador: (fp.subtipo_cheque === 'tercero' ? fp.librador_real : v.comprador) || null, recibido_de: v.comprador || null, estado: 'en_cartera', es_paralelo: esParalela, es_electronico: fp.forma_pago === 'e-cheq', pago_venta_id: pagoId, caja_oficial_id: cajaOficialId, caja_paralela_id: cajaParalelaId })
                                        // Antes esto no revisaba ningún error — si fallaba, la caja quedaba
                                        // cargada pero el cheque se perdía sin ningún aviso. Ahora se corta
                                        // el pago si no se puede guardar el cheque.
                                        if (eCheq) { alert(`El cheque N° ${fp.numero_cheque || '(sin número)'} no se pudo guardar en la cartera (${eCheq.message}). El pago NO se terminó de confirmar — revisá e intentá de nuevo.`); setGuardandoPagoVenta(false); return }
                                      }
                                    }
                                    // Sumar los pagos de TODO el grupo (si la venta es de varios corrales
                                    // juntos) — antes solo miraba los pagos de un corral puntual, así que
                                    // el total nunca llegaba al 100% del grupo y la venta nunca pasaba a
                                    // "cobrado" del todo, aunque ya se hubiera cobrado todo en la práctica.
                                    const idsGrupo = grupo.map(vv => vv.id)
                                    const { data: todosPageos } = await supabase.from('pagos_ventas').select('monto').in('venta_id', idsGrupo)
                                    const totalPag = (todosPageos || []).reduce((s, p) => s + (p.monto || 0), 0)
                                    // Antes se toleraba un 1% del total — con ventas grandes eso
                                    // puede ser un saldo real de cientos de miles de pesos, no un
                                    // simple redondeo. Ahora es un monto fijo chico.
                                    if (totalPag >= totalRealGrupo - 1000) for (const vv of grupo) await supabase.from('ventas').update({ estado_comercial: 'cobrado' }).eq('id', vv.id)
                                    setRegistrandoPago(null)
                                    setGuardandoPagoVenta(false)
                                    await cargar()
                                  }} disabled={guardandoPagoVenta} style={{ flex: 1, padding: '4px', fontSize: 11, fontWeight: 600, background: '#1E5C2E', border: '1px solid #1E5C2E', color: '#fff', borderRadius: 4, cursor: 'pointer', opacity: guardandoPagoVenta ? 0.6 : 1 }}>
                                    {guardandoPagoVenta ? 'Guardando...' : `Guardar ${formPagos.length > 1 ? 'todo' : ''}`}
                                  </button>
                                  <button onClick={() => setRegistrandoPago(null)}
                                    style={{ padding: '4px 8px', fontSize: 11, background: 'transparent', border: '1px solid #E2DDD6', color: '#6B6760', borderRadius: 4, cursor: 'pointer' }}>
                                    ✕
                                  </button>
                                </div>
                              </div>
                            )}
                            </div>
                          </td>
                        </tr>
                      )}
                      {editandoComercial === rowKey && (
                        <tr style={{ background: S.accentLight }}>
                          <td colSpan={20} style={{ padding: '1.25rem' }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: S.accent, textTransform: 'uppercase', marginBottom: 12 }}>G. Comercial — {corralesStr}</div>
                            {renderFormGC(v, v.grupo_venta_id ? true : false, grupo, rowKey, v.grupo_venta_id ? (v.monto_total_grupo || grupo.reduce((s, gv) => s + (gv.monto_total_con_iva || gv.total || 0), 0)) : (v.monto_total_con_iva || v.total || 0), cargar, supabase)}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                    )
                  })
                })()}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ARCHIVADAS */}
      {tab === 'gestion' && (() => {
        const hoy40 = new Date(Date.now() - 40 * 86400000)
        const archivadas = ventas.filter(v => {
          if (v.estado_comercial !== 'cobrado') return false
          const fecha = new Date(v.creado_en)
          return fecha < hoy40
        }).filter((v, i, arr) => !v.grupo_venta_id || arr.findIndex(x => x.grupo_venta_id === v.grupo_venta_id) === i)
        if (archivadas.length === 0) return null
        const archFiltradas = archivadas.filter(v => {
          if (filtroArchivadas.comprador && !((v.comprador || '').toLowerCase().includes(filtroArchivadas.comprador.toLowerCase()))) return false
          if (filtroArchivadas.desde && v.creado_en < filtroArchivadas.desde) return false
          if (filtroArchivadas.hasta && v.creado_en > filtroArchivadas.hasta + 'T23:59:59') return false
          return true
        })
        return (
          <div style={{ marginTop: '1.5rem' }}>
            <button onClick={() => setMostrarArchivadas(m => !m)}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', fontSize: 13, fontWeight: 600, background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, cursor: 'pointer', color: S.muted, width: '100%' }}>
              <span>📁</span>
              <span>Archivadas ({archivadas.length})</span>
              <span style={{ marginLeft: 'auto' }}>{mostrarArchivadas ? '▲' : '▼'}</span>
            </button>
            {mostrarArchivadas && (
              <div style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
                  <input type="text" placeholder="Filtrar por comprador..." value={filtroArchivadas.comprador}
                    onChange={e => setFiltroArchivadas(f => ({...f, comprador: e.target.value}))}
                    style={{ flex: 1, padding: '7px 10px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 12, background: S.surface }} />
                  <input type="date" value={filtroArchivadas.desde} onChange={e => setFiltroArchivadas(f => ({...f, desde: e.target.value}))}
                    style={{ padding: '7px 10px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 12, background: S.surface }} />
                  <input type="date" value={filtroArchivadas.hasta} onChange={e => setFiltroArchivadas(f => ({...f, hasta: e.target.value}))}
                    style={{ padding: '7px 10px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 12, background: S.surface }} />
                  {(filtroArchivadas.comprador || filtroArchivadas.desde || filtroArchivadas.hasta) && (
                    <button onClick={() => setFiltroArchivadas({ comprador: '', desde: '', hasta: '' })}
                      style={{ padding: '7px 12px', fontSize: 12, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 6, cursor: 'pointer' }}>✕ Limpiar</button>
                  )}
                </div>
                <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                  {archFiltradas.length === 0
                    ? <div style={{ padding: '2rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>Sin resultados</div>
                    : archFiltradas.map(v => {
                      const grupo = v.grupo_venta_id ? ventas.filter(vv => vv.grupo_venta_id === v.grupo_venta_id) : [v]
                      const totalArch = v.grupo_venta_id ? (v.monto_total_grupo || (grupo || []).reduce((s,gv)=>s+(gv.monto_total_con_iva||gv.total||0),0)) : (v.monto_total_con_iva||v.total||0)
                      const corrStr = v.grupo_venta_id ? (grupo || []).map(gv=>`C-${gv.corrales?.numero||gv.corral_id}`).join(', ') : `C-${v.corrales?.numero||v.corral_id}`
                      const rowKeyArch = v.grupo_venta_id || v.id
                      const pagosArch = (grupo || []).flatMap(vv => (pagosVenta && pagosVenta[vv.id]) || [])
                      const expandidoArch = verPagosArchivadaVenta === rowKeyArch
                      return (
                        <div key={rowKeyArch} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px' }}>
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 600 }}>{corrStr} · {v.comprador || '—'}</div>
                            <div style={{ fontSize: 11, color: S.muted }}>{new Date((v.fecha||v.creado_en?.split('T')[0]||v.creado_en)+'T12:00:00').toLocaleDateString('es-AR')} · {(grupo || []).reduce((s,gv)=>s+(gv.cantidad||0),0)} animales</div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div style={{ fontFamily: 'monospace', fontWeight: 700, color: S.green, fontSize: 14 }}>
                              {totalArch > 0 ? `$${totalArch.toLocaleString('es-AR')}` : '—'}
                            </div>
                            <button onClick={() => setVerPagosArchivadaVenta(expandidoArch ? null : rowKeyArch)}
                              style={{ padding: '5px 10px', fontSize: 11, background: expandidoArch ? S.amberLight : S.surface, border: `1px solid ${expandidoArch ? S.amber : S.border}`, color: expandidoArch ? S.amber : S.text, borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                              {expandidoArch ? '▲ Cerrar' : '💳 Ver / corregir pagos'}
                            </button>
                          </div>
                        </div>
                        {expandidoArch && (
                          <div style={{ padding: '0 14px 14px' }}>
                            <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase', marginBottom: 8, fontWeight: 600 }}>Pagos realizados — ✕ deshace un cobro cargado por error · ↩ Rechazado si un cheque volvió y lo pagaron de otra forma</div>
                            {pagosArch.length === 0 && <div style={{ fontSize: 13, color: S.hint }}>Sin pagos registrados.</div>}
                            {pagosArch.length > 0 && (
                              <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 6, overflow: 'hidden' }}>
                                {pagosArch.map((p, pi) => (
                                  <React.Fragment key={p.id}>
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', borderBottom: pi < pagosArch.length - 1 ? `1px solid ${S.border}` : 'none' }}>
                                    <span style={{ fontSize: 13 }}>{p.forma_pago}{p.numero_cheque ? ` #${p.numero_cheque}` : ''}{p.es_paralelo ? ' · Caja 2' : ''}{p.observaciones?.startsWith('Reemplaza cheque') ? <span style={{ fontSize: 11, color: S.amber }}> · {p.observaciones.split(' — ')[0]}</span> : null}</span>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                      <span style={{ fontSize: 13, fontFamily: 'monospace' }}>${p.monto?.toLocaleString('es-AR')}</span>
                                      {botonChequeRechazado(p)}
                                      <button onClick={async () => {
                                        if (!(await confirmarDeshacerCobro(p))) return
                                        await supabase.from('cheques').delete().eq('pago_venta_id', p.id)
                                        await supabase.from('caja_oficial').delete().eq('pago_venta_id', p.id)
                                        await supabase.from('caja_paralela').delete().eq('pago_venta_id', p.id)
                                        await supabase.from('pagos_ventas').delete().eq('id', p.id)
                                        // Igual que en las ventas activas: si al sacar este cobro la
                                        // venta ya no está cobrada del todo, vuelve a pendiente/facturada
                                        // y sale de Archivadas, así se le puede cargar el cobro correcto.
                                        const idsG = grupo.map(vv => vv.id)
                                        const { data: restantes } = await supabase.from('pagos_ventas').select('monto').in('venta_id', idsG)
                                        const totalRest = (restantes || []).reduce((s, pp) => s + (pp.monto || 0), 0)
                                        if (totalRest < totalArch - 1000) {
                                          for (const vv of grupo) await supabase.from('ventas').update({ estado_comercial: vv.monto_facturado != null ? 'facturado' : 'pendiente' }).eq('id', vv.id)
                                          alert('La venta quedó con saldo pendiente y volvió a la lista de ventas en curso: cargale ahí el cobro correcto.')
                                        }
                                        await cargar()
                                      }} style={{ background: 'none', border: 'none', color: S.red, cursor: 'pointer', fontSize: 14 }}>✕</button>
                                    </div>
                                  </div>
                                  {formChequeRechazado(p, v, corrStr)}
                                  </React.Fragment>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        </div>
                      )
                    })
                  }
                </div>
              </div>
            )}
          </div>
        )
      })()}


    </div>
  )
}  