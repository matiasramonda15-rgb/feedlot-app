import { useState, useEffect, Fragment } from 'react'
import { supabase } from '../supabase'
import { Loader } from './UI'
import { calcularIndicadoresFeedlot, promMovil } from '../shared/gdpLogic'
import { emparejarCaravanas } from '../shared/caravanasLogic'
import { traerTodo } from '../shared/traerTodo'

const S = {
  bg: '#F7F5F0', surface: '#fff', border: '#E2DDD6', borderStrong: '#C8C2B8',
  text: '#1A1916', muted: '#6B6760', hint: '#9E9A94',
  accent: '#1A3D6B', accentLight: '#E8EFF8',
  green: '#1E5C2E', greenLight: '#E8F4EB',
  amber: '#7A4500', amberLight: '#FDF0E0',
  red: '#7A1A1A', redLight: '#FDF0F0',
  purple: '#3D1A6B', purpleLight: '#F0EAFB',
}

// Primer mes con TODOS los datos de todas las actividades cargados (gastos
// generales, sueldos, arriendos, servicios...). Los meses anteriores se
// cargaron de a poco y distorsionan los resultados: no entran en ningún
// resultado anual. En 2027 en adelante no afecta (el año arranca en enero).
const INICIO_DATOS_COMPLETOS = '2026-09'
const nombreMesCorto = mes => new Date(mes + '-01T12:00:00').toLocaleDateString('es-AR', { month: 'long' })

function Stat({ label, val, sub, color, size = 22 }) {
  return (
    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem' }}>
      <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 }}>{label}</div>
      <div style={{ fontSize: size, fontWeight: 700, fontFamily: 'monospace', lineHeight: 1, color: color || S.text }}>{val}</div>
      {sub && <div style={{ fontSize: 11, color: S.hint, marginTop: 4 }}>{sub}</div>}
    </div>
  )
}

function SectionHeader({ title, sub }) {
  return (
    <div style={{ marginBottom: '1.25rem' }}>
      <div style={{ fontSize: 16, fontWeight: 600 }}>{title}</div>
      {sub && <div style={{ fontSize: 12, color: S.muted, marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

export default function Reportes({ usuario }) {
  const [tab, setTab] = useState('gdp')
  // La pestaña "Calculadora" no está en el menú, pero su código usa este
  // estado: se define para que no quede una referencia rota.
  const [calc, setCalc] = useState({})
  const [loading, setLoading] = useState(true)
  const [corrales, setCorrales] = useState([])
  const [pesadas, setPesadas] = useState([])
  const [raciones, setRaciones] = useState([])
  const [stock, setStock] = useState([])
  const [gastosGenerales, setGastosGenerales] = useState([])
  const [eventosSanitarios, setEventosSanitarios] = useState([])
  const [stockSanitario, setStockSanitario] = useState([])
  const [caravanasLecturas, setCaravanasLecturas] = useState([])
  const [pagosEmpleados, setPagosEmpleados] = useState([])
  const [comprasAgro, setComprasAgro] = useState([])
  const [serviciosTerceros, setServiciosTerceros] = useState([])
  const [manoObraServicios, setManoObraServicios] = useState([])
  const [ventasGranos, setVentasGranos] = useState([])
  const [activos, setActivos] = useState([])
  const [pagosCreditos, setPagosCreditos] = useState([])
  const [actividadVista, setActividadVista] = useState('feedlot')
  const [lotes, setLotes] = useState([])
  const [ventas, setVentas] = useState([])
  const [formulasMixer, setFormulasMixer] = useState([])
  const [mortalidad, setMortalidad] = useState([])
  const [ajustesStock, setAjustesStock] = useState([])
  const [fletes, setFletes] = useState([])
  const [dolarHoy, setDolarHoy] = useState(null)
  const [ordenesAgro, setOrdenesAgro] = useState([])
  const [arriendosAgro, setArriendosAgro] = useState([])
  // Para valuar la cosecha al cosechar (no al vender): cosechas, campos con
  // sus lotes, cultivo de cada lote, contratos a futuro y precios de pizarra
  const [agroExtra, setAgroExtra] = useState({ cosechas: [], campos: [], planes: [], contratos: [], preciosManual: {} })
  // Moneda de toda la pestaña de Reportes. Todo se calcula en pesos y, si se
  // elige USD, se divide por UNA sola cotización (la que se ve arriba), no
  // por el dólar del día de cada operación. La cotización arranca con la de
  // Agricultura; se puede cambiar solo para mirar, o guardarla.
  const [moneda, setMoneda] = useState(() => { try { return localStorage.getItem('reportes-moneda') || 'ARS' } catch { return 'ARS' } })
  const [cotizVista, setCotizVista] = useState('')
  const [guardandoCotiz, setGuardandoCotiz] = useState(false)

  useEffect(() => { cargar() }, [])

  async function cargar() {
    const [{ data: c }, { data: p }, { data: r }, { data: s }, { data: l }, { data: v }, { data: fm }, { data: m }, { data: gg }, { data: pe }, { data: iag }, { data: st }, { data: mos }, { data: vg }, { data: ac }, { data: pcr }, { data: es }, { data: ss }, { data: cl }, { data: ajs }, { data: fle }, { data: dolarCfg }, { data: otAgro }, { data: arrAgro }] = await Promise.all([
      supabase.from('corrales').select('*').not('rol', 'eq', 'deshabilitado').order('numero'),
      supabase.from('pesadas').select('*, corrales(numero), pesada_animales(rango, cantidad, peso_promedio)').order('creado_en', { ascending: false }).limit(100),
      // Todas las raciones de los últimos 13 meses (de a páginas: Supabase corta en 1000)
      traerTodo(() => supabase.from('raciones_app').select('*, corrales(numero, animales)').gte('creado_en', (() => { const d = new Date(); d.setMonth(d.getMonth() - 13); return d.toISOString() })()).order('creado_en', { ascending: false }).order('id', { ascending: false })),
      supabase.from('stock_insumos').select('*'),
      supabase.from('lotes').select('*').order('created_at', { ascending: false }),
      supabase.from('ventas').select('*, corrales(numero)').order('creado_en', { ascending: false }),
      supabase.from('formulas_mixer').select('*'),
      supabase.from('mortalidad').select('*').order('fecha', { ascending: false }),
      supabase.from('gastos_generales').select('*'),
      supabase.from('pagos_empleados').select('*, empleados(nombre, actividad)'),
      supabase.from('compras_insumos').select('total, fecha, creado_en').eq('insumo_tipo', 'agro'),
      supabase.from('servicios_terceros').select('total, monto_negro, iva_pct, cliente, es_prueba, fecha, creado_en, tipo_servicio, orden_trabajo_id').or('tipo_servicio.eq.tercero,orden_trabajo_id.not.is.null'),
      supabase.from('mano_obra_servicios').select('monto_calculado, creado_en'),
      supabase.from('ventas_granos').select('id, cultivo, contrato_id, estado, total, neto, kg, precio_tn, iva_pct, comprador, observaciones, fecha, creado_en'),
      supabase.from('activos').select('id, valor_compra, valor_actual, valor_usd, vida_util_anios, pct_feedlot, pct_agricultura, pct_servicios, pct_alfalfa, estado, fecha_compra'),
      supabase.from('pagos_creditos').select('monto, fecha_pago, estado, creditos(activo_id, compras_insumos(insumo_tipo))').eq('estado', 'pagado'),
      supabase.from('eventos_sanitarios').select('producto, cantidad_ml, creado_en').order('creado_en', { ascending: false }).limit(3000),
      supabase.from('stock_sanitario').select('producto, precio_referencia'),
      supabase.from('caravanas_lecturas').select('*, lotes(procedencia), corrales(numero)'),
      supabase.from('movimientos').select('fecha, cantidad, tipo, motivo').in('tipo', ['ajuste_manual', 'conteo_fisico', 'correccion_datos']),
      supabase.from('fletes').select('lote_id, fecha, monto, cantidad'),
      supabase.from('configuracion').select('valor').eq('clave', 'cotizacion_dolar_agro').maybeSingle(),
      supabase.from('ordenes_trabajo').select('fecha, costo_total, iva_pct, productos, es_propia, estado, tipo, campo_id, lote_id, campana_id').eq('estado', 'completado'),
      supabase.from('vencimientos_arriendo').select('fecha_vencimiento, pagado_en, monto_total, estado, periodo_desde, periodo_meses').eq('estado', 'pagado'),
    ])
    const [{ data: cos }, { data: cam }, { data: pla }, { data: ctr }, { data: prRef }] = await Promise.all([
      supabase.from('cosechas').select('fecha, campo_id, lote_id, cultivo, kg_totales, campana_id'),
      supabase.from('campos').select('id, nombre, lotes_agricolas(id, superficie_ha)'),
      supabase.from('plan_cultivos').select('campo_id, lote_id, cultivo, campana_id, fecha_siembra'),
      supabase.from('contratos_granos').select('id, cultivo, toneladas, precio_usd_tn, estado'),
      supabase.from('configuracion').select('valor').eq('clave', 'precios_ref_granos').maybeSingle(),
    ])
    let preciosManual = {}
    try { preciosManual = prRef?.valor ? JSON.parse(prRef.valor) : {} } catch { preciosManual = {} }
    setAgroExtra({ cosechas: cos || [], campos: cam || [], planes: pla || [], contratos: (ctr || []).filter(c => c.estado !== 'anulado'), preciosManual })
    setOrdenesAgro(otAgro || [])
    setArriendosAgro(arrAgro || [])
    setDolarHoy(parseFloat(dolarCfg?.valor) || null)
    setCotizVista(v => v || (dolarCfg?.valor ? String(parseFloat(dolarCfg.valor)) : ''))
    setAjustesStock(ajs || [])
    setFletes(fle || [])
    setCorrales((c || []).sort((a, b) => parseInt(a.numero) - parseInt(b.numero)))
    setPesadas(p || [])
    setRaciones(r || [])
    setStock(s || [])
    setLotes(l || [])
    setVentas(v || [])
    setFormulasMixer(fm || [])
    setMortalidad(m || [])
    setGastosGenerales(gg || [])
    setEventosSanitarios(es || [])
    setStockSanitario(ss || [])
    setCaravanasLecturas(cl || [])
    setPagosEmpleados(pe || [])
    setComprasAgro(iag || [])
    setServiciosTerceros(st || [])
    setManoObraServicios(mos || [])
    setVentasGranos(vg || [])
    setActivos(ac || [])
    setPagosCreditos(pcr || [])
    setLoading(false)
  }

  // ── GDP por corral ──
  const gdpPorCorral = {}
  const porCorral = {}
  pesadas.forEach(p => {
    const num = p.corrales?.numero
    if (!num) return
    if (!porCorral[num]) porCorral[num] = []
    porCorral[num].push(p)
  })
  Object.entries(porCorral).forEach(([num, ps]) => {
    const sorted = ps.sort((a, b) => new Date(a.creado_en) - new Date(b.creado_en))
    if (sorted.length >= 2) {
      const primera = sorted[0]
      const ultima = sorted[sorted.length - 1]
      const dias = Math.max(1, (new Date(ultima.creado_en) - new Date(primera.creado_en)) / (1000 * 60 * 60 * 24))
      const pp1 = calcPesoProm(primera.pesada_animales)
      const pp2 = calcPesoProm(ultima.pesada_animales)
      if (pp1 && pp2) {
        gdpPorCorral[num] = {
          gdp: (pp2 - pp1) / dias,
          pesoIngreso: pp1,
          pesoActual: pp2,
          diasEngorde: Math.round(dias),
          fechaInicio: primera.creado_en,
          fechaUltima: ultima.creado_en,
        }
      }
    } else if (sorted.length === 1) {
      const pp = calcPesoProm(sorted[0].pesada_animales)
      if (pp) gdpPorCorral[num] = {
        gdp: null, pesoIngreso: pp, pesoActual: pp,
        diasEngorde: 0, fechaInicio: sorted[0].creado_en, fechaUltima: sorted[0].creado_en,
      }
    }
  })

  // ── Costo alimentación por corral/día ──
  const hace30 = new Date(); hace30.setDate(hace30.getDate() - 30)
  // Precio promedio ponderado de alimentación (kg × precio_referencia) — se usa
  // solo como respaldo cuando no se puede calcular el precio específico de la dieta
  const stockConPrecio = stock.filter(s => s.precio_referencia && s.cantidad_kg > 0)
  const totalKgStock = stockConPrecio.reduce((s, i) => s + i.cantidad_kg, 0)
  const precioPromAlim = totalKgStock > 0
    ? stockConPrecio.reduce((s, i) => s + i.precio_referencia * i.cantidad_kg, 0) / totalKgStock
    : null

  // Precio real $/kg MF de cada dieta, según su fórmula (% de cada ingrediente
  // x precio de referencia de ese ingrediente) — mucho más preciso que un
  // promedio general del stock, porque una dieta de terminación (más grano)
  // no cuesta lo mismo que una de acostumbramiento.
  const precioPorDieta = {}
  ;['seco', 'humedo'].forEach(dieta => {
    ;['acostumbramiento', 'recria', 'terminacion'].forEach(etapa => {
      const ingredientes = formulasMixer.filter(f => f.dieta === dieta && f.etapa === etapa)
      let totalKgF = 0, totalCostoF = 0, faltaPrecio = false
      ingredientes.forEach(ing => {
        const stockItem = stock.find(s => s.insumo === ing.ingrediente)
        if (!stockItem?.precio_referencia) faltaPrecio = true
        totalKgF += ing.kg || 0
        totalCostoF += (ing.kg || 0) * (stockItem?.precio_referencia || 0)
      })
      precioPorDieta[`${dieta}_${etapa}`] = totalKgF > 0 ? { precio: totalCostoF / totalKgF, completo: !faltaPrecio } : null
    })
  })
  const rolloStockItem = stock.find(s => s.insumo === 'Rollo (heno)')
  const precioRollo = rolloStockItem?.precio_referencia || null

  const raciones30 = raciones.filter(r => new Date(r.creado_en) >= hace30)

  // Consumo diario promedio de los últimos 30 días (independiente del mes calendario)
  const diasConsumo30 = {}
  raciones30.forEach(r => {
    const dia = r.creado_en.split('T')[0]
    if (!diasConsumo30[dia]) diasConsumo30[dia] = { kgTotal: 0, animales: 0, corralesVistos: new Set() }
    diasConsumo30[dia].kgTotal += r.kg_total || 0
    if (r.corral_id && !diasConsumo30[dia].corralesVistos.has(r.corral_id)) {
      diasConsumo30[dia].animales += (r.cantidad_animales ?? r.corrales?.animales) || 0
      diasConsumo30[dia].corralesVistos.add(r.corral_id)
    }
  })
  const diasConDatos30 = Object.values(diasConsumo30).filter(d => d.animales > 0 && d.kgTotal > 0)
  const consumoDiarioProm30 = diasConDatos30.length > 0
    ? diasConDatos30.reduce((s, d) => s + d.kgTotal / d.animales, 0) / diasConDatos30.length
    : null

  const costoAlimPorCorral = {}
  raciones30.forEach(r => {
    const num = r.corrales?.numero
    if (!num) return
    if (!costoAlimPorCorral[num]) costoAlimPorCorral[num] = { totalCosto: 0, totalKg: 0, dias: new Set() }
    // Separar rollo (precio propio) del resto del mixer (precio según fórmula
    // real de esa dieta/etapa) — si falta algún dato, cae al promedio general.
    const kgRollo = r.kg_rollo_extra || (r.solo_rollo ? (r.kg_total || 0) : 0)
    const kgMixer = (r.kg_total || 0) - kgRollo
    const dietaH = r.tipo_dieta || 'seco'
    const etapaH = r.mezclador === 'Acostumbramiento' ? 'acostumbramiento' : r.mezclador === 'Recria' ? 'recria' : 'terminacion'
    const precioMixer = precioPorDieta[`${dietaH}_${etapaH}`]?.precio ?? precioPromAlim ?? 0
    const precioRolloUsado = precioRollo ?? precioPromAlim ?? 0
    const costo = kgRollo * precioRolloUsado + kgMixer * precioMixer
    costoAlimPorCorral[num].totalCosto += costo
    costoAlimPorCorral[num].totalKg += r.kg_total || 0
    costoAlimPorCorral[num].dias.add(new Date(r.creado_en).toDateString())
  })

  // ── GDP GLOBAL FEEDLOT — Metodología por movimientos mensuales ──
  const hoy = new Date()
  // Calcula por mes calendario usando lotes y ventas

  // ── GDP, permanencia, conversión y consumo diario — lógica compartida con el
  // Tablero, para que los dos muestren siempre el mismo número. ──
  const { mesesGDP, mesActual: mesCalendario, ultimos30, prom3, prom6, prom12 } = calcularIndicadoresFeedlot({ corrales, lotes, ventas, raciones, stock, formulasMixer, mortalidad, ajustesStock })
  // El cuadro "reciente" usa los últimos 30 días corridos (no el mes
  // calendario, que los primeros días da números sin sentido).
  const mesActual = ultimos30 || mesCalendario

  // GDP para display (usa mes actual o prom3 como fallback)
  const gdpFeedlotGlobal = prom6?.gdp || prom3?.gdp || mesActual?.gdp || null
  const permanenciaPromedio = prom6?.permanencia || prom3?.permanencia || mesActual?.permanencia || null
  const kgGanadosPorAnimal = mesActual ? mesActual.pesoProm_venta - mesActual.pesoProm_ingreso : null
  const conversionGlobal = prom6?.conversion || prom3?.conversion || mesActual?.conversion || null
  // Ganancia diaria estimada (movimientos de stock, no depende de repesar los
  // mismos animales en el mismo corral — los animales se mueven de corral, así
  // que esto es más confiable que comparar dos pesadas sueltas).
  const gdpEstimado = prom6?.gdp || prom3?.gdp || mesActual?.gdp || null
  // Para la GANANCIA POR ANIMAL específicamente, se usa un promedio de
  // permanencia/GDP que excluye el mes actual — el mes en curso todavía está
  // abierto, así que cada lote nuevo que entra corre su número (lo vimos con
  // el GDP de septiembre) y esa inestabilidad se filtraba directo a la
  // ganancia, haciendo que subiera o bajara con cada ingreso nuevo sin que
  // haya cambiado nada real del negocio. Con solo meses ya cerrados, la
  // ganancia queda estable entre un ingreso y el siguiente.
  const mesesCerrados = mesesGDP.slice(0, -1)
  const prom6Cerrado = promMovil(mesesCerrados, 6)
  const prom3Cerrado = promMovil(mesesCerrados, 3)
  const permanenciaEstable = prom6Cerrado?.permanencia || prom3Cerrado?.permanencia || permanenciaPromedio
  const gdpEstable = prom6Cerrado?.gdp || prom3Cerrado?.gdp || gdpEstimado
  const totalKgAlimConsumido = Object.values(costoAlimPorCorral).reduce((s, c) => s + c.totalKg, 0)

  // Rentabilidad por venta
  const rentabilidadVentas = ventas.map(v => {
    const lote = lotes.find(l => l.corral_cuarentena_id === v.corral_id) || lotes[0]
    const costoCompra = lote?.precio_compra && v.kg_vivo_total ? v.kg_vivo_total * lote.precio_compra : null
    const ingreso = v.total || null
    const margen = costoCompra && ingreso ? ingreso - costoCompra : null
    const margenPct = costoCompra && margen ? (margen / costoCompra * 100) : null
    return { ...v, costoCompra, ingreso, margen, margenPct }
  })

  // El costo de sanidad se calcula por CONSUMO real (evento sanitario ×
  // precio del producto), no por fecha de factura — si se compra sanidad
  // para varios meses de una sola vez, la fecha de compra no representa
  // cuándo se usó de verdad.
  const precioSanitarioPorProducto = {}
  stockSanitario.forEach(p => { precioSanitarioPorProducto[p.producto] = p.precio_referencia || 0 })
  const costoEventoSanitario = e => (e.cantidad_ml > 0 ? e.cantidad_ml * (precioSanitarioPorProducto[e.producto] || 0) : 0)

  // ── Rentabilidad mensual/anual — toda la inversión del feedlot (compra de
  // hacienda + alimentación + gastos generales) contra todo el ingreso (ventas) ──
  const mesKey = f => f ? String(f).slice(0, 7) : null
  const rentabilidadPorMes = {}
  const asegurarMes = key => {
    if (!rentabilidadPorMes[key]) rentabilidadPorMes[key] = { ingreso: 0, costoHacienda: 0, costoAlim: 0, costoSanidad: 0, costoManoObra: 0, costoGastos: 0 }
  }
  ventas.forEach(v => {
    const key = mesKey(v.fecha || v.creado_en)
    if (!key) return
    asegurarMes(key)
    rentabilidadPorMes[key].ingreso += v.total || 0
  })
  lotes.forEach(l => {
    const key = mesKey(l.fecha_ingreso || l.created_at)
    if (!key) return
    asegurarMes(key)
    rentabilidadPorMes[key].costoHacienda += (l.kg_bascula || 0) * (l.precio_compra || 0)
  })
  raciones.forEach(r => {
    const key = mesKey(r.creado_en)
    if (!key) return
    asegurarMes(key)
    const kgRollo = r.kg_rollo_extra || (r.solo_rollo ? (r.kg_total || 0) : 0)
    const kgMixer = (r.kg_total || 0) - kgRollo
    const dietaH = r.tipo_dieta || 'seco'
    const etapaH = r.mezclador === 'Acostumbramiento' ? 'acostumbramiento' : r.mezclador === 'Recria' ? 'recria' : 'terminacion'
    const precioMixer = precioPorDieta[`${dietaH}_${etapaH}`]?.precio ?? precioPromAlim ?? 0
    const precioRolloUsado = precioRollo ?? precioPromAlim ?? 0
    rentabilidadPorMes[key].costoAlim += kgRollo * precioRolloUsado + kgMixer * precioMixer
  })
  eventosSanitarios.forEach(e => {
    const key = mesKey(e.creado_en)
    const costo = costoEventoSanitario(e)
    if (!key || !costo) return
    asegurarMes(key)
    rentabilidadPorMes[key].costoSanidad += costo
  })
  pagosEmpleados.forEach(pe => {
    const key = mesKey(pe.fecha || pe.creado_en)
    if (!key) return
    asegurarMes(key)
    const actividad = pe.empleados?.actividad
    // Feedlot = cuenta entero. General = se reparte entre las 3 actividades de
    // la empresa (Feedlot/Agricultura/Servicios). Cualquier otra (ej. Servicios,
    // Agricultura) no se cuenta acá, porque no es costo del feedlot.
    if (actividad === 'Feedlot') rentabilidadPorMes[key].costoManoObra += pe.monto || 0
    else if (actividad === 'General') rentabilidadPorMes[key].costoManoObra += (pe.monto || 0) / 3
  })
  // Gastos generales del feedlot (los "General" se reparten en 3 partes
  // iguales, igual que los sueldos del personal General). No suman:
  //  - los marcados como inversión / no recurrente (obra, equipamiento…);
  //  - los marcados "ya contado en alimento/sanidad" (en_consumo): pagos de
  //    alimento, urea, rollos, vacunas… que ya entran por consumo real —
  //    sumarlos acá era contarlos dos veces.
  // Los marcados como anuales (prorrateo_meses) se reparten en partes
  // iguales desde el mes del gasto (ej. limpieza de fosa ÷ 12).
  const sumarMeses = (key, n) => { const [a, m] = key.split('-').map(Number); const d = new Date(a, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
  gastosGenerales.forEach(g => {
    const factor = g.actividad === 'Feedlot' ? 1 : g.actividad === 'General' ? 1 / 3 : 0
    if (!factor || g.no_recurrente || g.en_consumo) return
    const key = mesKey(g.fecha)
    if (!key) return
    const partes = g.prorrateo_meses > 1 ? g.prorrateo_meses : 1
    const mesHoy = mesKey(new Date().toISOString())
    for (let i = 0; i < partes; i++) {
      const k = sumarMeses(key, i)
      if (k > mesHoy) break // los meses que todavía no llegaron se suman cuando llegan
      asegurarMes(k)
      rentabilidadPorMes[k].costoGastos += (g.monto || 0) * factor / partes
    }
  })
  const rentabilidadMensual = Object.entries(rentabilidadPorMes).sort((a, b) => b[0].localeCompare(a[0])).map(([mes, d]) => {
    const costoTotal = d.costoHacienda + d.costoAlim + d.costoSanidad + d.costoManoObra + d.costoGastos
    const resultado = d.ingreso - costoTotal
    const indice = costoTotal > 0 ? (resultado / costoTotal * 100) : null
    return { mes, ...d, costoTotal, resultado, indice }
  })
  const anioActualStr = String(new Date().getFullYear())
  // Desde qué mes cuenta el "resultado anual": enero, o el inicio de los
  // datos completos si cae dentro de este año (2026: desde septiembre).
  const inicioAnual = `${anioActualStr}-01` < INICIO_DATOS_COMPLETOS ? INICIO_DATOS_COMPLETOS : `${anioActualStr}-01`
  const mesInicioAnual = inicioAnual.startsWith(anioActualStr) ? parseInt(inicioAnual.slice(5, 7)) : 13
  const enPeriodoAnual = mes => !!mes && mes.startsWith(anioActualStr) && mes >= inicioAnual
  const anioLabel = mesInicioAnual > 1 ? `${anioActualStr} (desde ${nombreMesCorto(inicioAnual)})` : anioActualStr
  const esCargaParcial = mes => mes < INICIO_DATOS_COMPLETOS

  // ── Amortización de maquinaria/herramientas, repartida por actividad ──
  // Reparte el valor de compra de cada activo entre los años de vida útil
  // definidos (o el estimado por tipo, si no se cargó ninguno), y ese costo
  // anual se reparte entre las actividades según el % de uso que ya tenés
  // cargado en cada activo. Si se compró durante este año, se prorratea solo
  // por los meses que ya pasaron desde la compra.
  const amortizacionPorActividad = { feedlot: 0, agricultura: 0, servicios: 0 }
  // Amortización de UN mes (año completo ÷ 12), para cálculos por período
  const amortMensualPorActividad = { feedlot: 0, agricultura: 0, servicios: 0 }
  // Si el activo tiene VALOR DE REPOSICIÓN EN USD, la amortización se calcula
  // con ese valor al dólar del día: se mantiene actualizada y no se "termina"
  // aunque la máquina haya pasado su vida útil (lo que importa es cuánto
  // cuesta reponerla). Si no, con el valor de compra en pesos, como antes.
  const baseAmort = a => (parseFloat(a.valor_usd) > 0 && dolarHoy) ? parseFloat(a.valor_usd) * dolarHoy : (parseFloat(a.valor_compra) || 0)
  activos.filter(a => a.estado !== 'vendido' && baseAmort(a) > 0 && a.vida_util_anios > 0).forEach(a => {
    const amortAnioCompleto = baseAmort(a) / a.vida_util_anios
    // Solo los meses del período anual (desde el inicio de los datos
    // completos o desde la compra, lo que sea más tarde), incluido ese mes
    let desdeMes = mesInicioAnual
    if (a.fecha_compra && a.fecha_compra.startsWith(anioActualStr)) desdeMes = Math.max(desdeMes, parseInt(a.fecha_compra.slice(5, 7)))
    let amortEsteAnio = amortAnioCompleto * (Math.max(0, 13 - desdeMes) / 12)
    if (a.fecha_compra && a.fecha_compra.slice(0, 4) > anioActualStr) {
      amortEsteAnio = 0 // se compró después de este año (no debería pasar, pero por las dudas)
    }
    amortMensualPorActividad.feedlot += amortAnioCompleto / 12 * ((a.pct_feedlot || 0) / 100)
    amortizacionPorActividad.feedlot += amortEsteAnio * ((a.pct_feedlot || 0) / 100)
    amortizacionPorActividad.agricultura += amortEsteAnio * (((a.pct_agricultura || 0) + (a.pct_alfalfa || 0)) / 100)
    amortizacionPorActividad.servicios += amortEsteAnio * ((a.pct_servicios || 0) / 100)
  })

  // ── Cuotas de crédito pagadas, repartidas por actividad ──
  // Si el crédito está vinculado a un activo (ej. la sembradora), se reparte
  // con el mismo % de uso que ya tiene cargado ese activo — igual criterio
  // que la amortización. Si en cambio viene de una compra de insumos (ej. el
  // Roundup con el Banco Macro), se manda entera a la actividad de ese
  // insumo (Alimentación/Sanidad → Feedlot, Agro → Agricultura). Si no hay
  // ninguna de las dos referencias, se asume Feedlot por defecto.
  const costoCreditosPorActividad = { feedlot: 0, agricultura: 0, servicios: 0 }
  pagosCreditos.filter(p => p.fecha_pago && enPeriodoAnual(p.fecha_pago.slice(0, 7))).forEach(p => {
    const monto = p.monto || 0
    const activo = p.creditos?.activo_id ? activos.find(a => a.id === p.creditos.activo_id) : null
    if (activo) {
      costoCreditosPorActividad.feedlot += monto * ((activo.pct_feedlot || 0) / 100)
      costoCreditosPorActividad.agricultura += monto * (((activo.pct_agricultura || 0) + (activo.pct_alfalfa || 0)) / 100)
      costoCreditosPorActividad.servicios += monto * ((activo.pct_servicios || 0) / 100)
    } else {
      const tipoInsumo = p.creditos?.compras_insumos?.insumo_tipo
      if (tipoInsumo === 'agro') costoCreditosPorActividad.agricultura += monto
      else costoCreditosPorActividad.feedlot += monto  // alimentacion, sanitario, o sin clasificar
    }
  })

  const mesesDelAnio = rentabilidadMensual.filter(m => enPeriodoAnual(m.mes))
  const rentabilidadAnual = mesesDelAnio.reduce((acc, m) => ({
    ingreso: acc.ingreso + m.ingreso, costoTotal: acc.costoTotal + m.costoTotal, resultado: acc.resultado + m.resultado,
  }), { ingreso: 0, costoTotal: 0, resultado: 0 })
  rentabilidadAnual.costoAmortizacion = amortizacionPorActividad.feedlot
  rentabilidadAnual.costoTotal += amortizacionPorActividad.feedlot
  rentabilidadAnual.resultado -= amortizacionPorActividad.feedlot
  // Las cuotas de crédito son solo dato: no se restan del resultado, porque lo
  // que se financió ya está contado (máquinas por amortización, terneros como
  // compra de hacienda, insumos por consumo). La cuota es salida de caja.
  rentabilidadAnual.costoCreditos = costoCreditosPorActividad.feedlot
  const indiceAnual = rentabilidadAnual.costoTotal > 0 ? (rentabilidadAnual.resultado / rentabilidadAnual.costoTotal * 100) : null

  // El costo real de compra de un lote se recalcula acá con la misma lógica
  // que usa Gestión Comercial (Ingresos), en vez de leer el campo guardado
  // monto_total_con_iva directo — ese campo puede haber quedado
  // desactualizado en varios lotes (les falta sumar el IVA o el ajuste de
  // factura de feria), lo que infla artificialmente la ganancia calculada.
  // Se usa el NETO (sin IVA) — el IVA de una compra es un crédito fiscal que
  // se recupera después contra AFIP, no es plata que realmente sale del
  // negocio, así que no corresponde contarlo como costo real acá.
  const totalLoteReal = l => {
    const totalFacturasNeto = (l.facturas_feria || []).reduce((s, f) => s + ((parseFloat(f.monto_neto) || 0) + (parseFloat(f.gastos_total) || 0)), 0)
    // Cuando hay facturas de feria cargadas, los gastos y la comisión de esa
    // operación ya están adentro de cada factura (en gastos_total) — no hay
    // que sumarlos de nuevo. Si no hay factura de feria, recién ahí se suma
    // la comisión suelta (si la hay) al monto facturado neto + negro.
    if (totalFacturasNeto > 0) return totalFacturasNeto + (l.monto_negro || 0)
    const totalGC = (l.monto_facturado != null || l.monto_negro != null) ? (l.monto_facturado || 0) + (l.monto_negro || 0) + (l.comision_monto || 0) : null
    const kgBase = l.kg_factura > 0 ? l.kg_factura : l.kg_bascula
    // Sin factura, precio_compra ya es lo que se pagó de bolsillo (no hay
    // IVA que restar), así que ese caso queda igual que antes.
    return totalGC || l.monto_total_con_iva || (l.precio_compra && kgBase ? Math.round(kgBase * l.precio_compra) : 0)
  }

  // ── Ganancia promedio por animal — últimos 30 días (compra-venta, sin FIFO) ──
  // El método anterior (FIFO por lote) daba ciclos de compra→venta de apenas
  // 5 a 38 días — imposible para un engorde real — porque en este feedlot
  // hay varios lotes engordando a la vez y se vende del que está más
  // terminado, no necesariamente del más viejo. Sin trazabilidad animal por
  // animal, tratar de emparejar "este lote con esta venta" no funciona bien acá.
  // En cambio, se compara el negocio como flujo continuo — precio de
  // reposición vs. precio de venta, como se mide habitualmente un feedlot: 
  // ingreso promedio por animal vendido (últimos 30 días) menos costo
  // promedio por animal comprado (últimos 60 días, más margen porque las
  // compras no son todos los meses) menos costo operativo promedio por
  // animal en el feedlot (últimos 30 días).
  // ── Ventanas de DÍAS CERRADOS (hasta ayer inclusive) ──
  // Antes cada ventana arrancaba en "ahora menos 30 días", con hora incluida:
  // a medida que pasaban las horas entraban y salían movimientos del borde y
  // el número se movía durante el día. Además la mano de obra y los gastos
  // se tomaban de 30 días: según el día, la ventana agarraba uno o dos pagos
  // de sueldo, o un gasto grande que después salía, y la ganancia saltaba.
  // Ahora:
  //  - todo se cuenta por días completos, hasta ayer, con fecha local: el
  //    número cambia como mucho una vez por día (o cuando se carga/corrige
  //    un dato);
  //  - ventas y compras: promedio de los últimos 60 días;
  //  - alimentación y sanidad (consumo real): últimos 60 días, por
  //    animal-día;
  //  - mano de obra y gastos: últimos 3 MESES CERRADOS, por animal-día —
  //    los sueldos se pagan una vez por mes y los gastos vienen de a
  //    golpes, así que por mes cerrado se promedian sin saltos;
  //  - permanencia: promedio de meses cerrados (ya era así).
  const VENTANA_VENTAS = 60, VENTANA_COMPRAS = 60, VENTANA_CONSUMO = 60, MESES_FIJOS = 3
  const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const diaLocal = x => !x ? null : (/^\d{4}-\d{2}-\d{2}$/.test(x) ? x : isoLocal(new Date(x)))
  const hoyStr = isoLocal(new Date())
  const haceDias = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoLocal(d) }
  const enVentana = (f, n) => { const d = diaLocal(f); return !!d && d >= haceDias(n) && d < hoyStr }

  // Ingreso neto (sin IVA) de una venta: el IVA cobrado es una deuda con
  // AFIP, no ingreso real del negocio, así que se usa monto_facturado (ya
  // sin IVA) + monto_negro, menos retención/comisión/descuento (que sí
  // achican lo que efectivamente entra).
  // Ingreso neto (sin IVA) de una venta: el IVA cobrado es una deuda con
  // AFIP, no ingreso real del negocio. Se usa "total" (que sí está cargado
  // desde el momento de la venta, aunque todavía no se haya completado la
  // Gestión Comercial) menos el IVA — no "monto_facturado", que recién se
  // completa más tarde y en casi la mitad de las ventas recientes todavía
  // está vacío (eso hacía que esas ventas contaran 0 de ingreso, aunque sí
  // sumaban en la cantidad de animales — daba una ganancia negativa falsa).
  // Si el IVA todavía no está cargado en esa venta puntual, no se resta
  // nada — mejor un poco de IVA de más en esa venta que perderla entera.
  // La retención (Ganancias/IIBB) NO se resta: es un pago a cuenta de
  // impuestos que se recupera, no plata que se pierde en la venta. Antes se
  // restaba y bajaba el ingreso unos $12.000 por animal.
  const ingresoVentaNeto = v => (v.total || 0) - (v.iva_monto || 0) - (v.comision_monto || 0) - (v.descuento_monto || 0)

  const ventasV = ventas.filter(v => v.cantidad > 0 && enVentana(v.creado_en, VENTANA_VENTAS))
  const totalAnimVendidosV = ventasV.reduce((s, v) => s + v.cantidad, 0)
  const totalIngresoV = ventasV.reduce((s, v) => s + ingresoVentaNeto(v), 0)
  const ingresoPromedioPorAnimalVendido = totalAnimVendidosV > 0 ? totalIngresoV / totalAnimVendidosV : null

  // Compras de los últimos 60 días, incluidas las de HOY (las ventas y el
  // consumo usan días completos hasta ayer, pero un lote que entró hoy ya se
  // puede evaluar: si no, el último lote no aparecía hasta el día siguiente)
  const lotesV = lotes.filter(l => l.cantidad > 0 && (enVentana(l.fecha_ingreso, VENTANA_COMPRAS) || l.fecha_ingreso === hoyStr))
  const totalAnimCompradosV = lotesV.reduce((s, l) => s + l.cantidad, 0)
  const totalCostoCompraV = lotesV.reduce((s, l) => s + totalLoteReal(l), 0)
  const costoPromedioPorAnimalComprado = totalAnimCompradosV > 0 ? totalCostoCompraV / totalAnimCompradosV : null

  // Consumo (alimentación + sanidad), últimos 60 días cerrados, por animal-día.
  // Animal-días = suma, día por día, de los animales de los corrales que
  // comieron ese día (el mismo dato que se usa para el consumo diario).
  const costoRacion = r => {
    const kgRollo = r.kg_rollo_extra || (r.solo_rollo ? (r.kg_total || 0) : 0)
    const kgMixer = (r.kg_total || 0) - kgRollo
    const dietaH = r.tipo_dieta || 'seco'
    const etapaH = r.mezclador === 'Acostumbramiento' ? 'acostumbramiento' : r.mezclador === 'Recria' ? 'recria' : 'terminacion'
    const precioMixer = precioPorDieta[`${dietaH}_${etapaH}`]?.precio ?? precioPromAlim ?? 0
    const precioRolloUsado = precioRollo ?? precioPromAlim ?? 0
    return kgRollo * precioRolloUsado + kgMixer * precioMixer
  }
  const diasConsumoV = {}
  raciones.filter(r => enVentana(r.creado_en, VENTANA_CONSUMO)).forEach(r => {
    const dia = diaLocal(r.creado_en)
    if (!diasConsumoV[dia]) diasConsumoV[dia] = { animales: 0, corrales: new Set(), costo: 0 }
    diasConsumoV[dia].costo += costoRacion(r)
    if (r.corral_id && !diasConsumoV[dia].corrales.has(r.corral_id)) {
      diasConsumoV[dia].animales += (r.cantidad_animales ?? r.corrales?.animales) || 0
      diasConsumoV[dia].corrales.add(r.corral_id)
    }
  })
  const diasConsumoValidos = Object.values(diasConsumoV).filter(d => d.animales > 0)
  const animalDiasConsumo = diasConsumoValidos.reduce((s, d) => s + d.animales, 0)
  const costoAlimV = diasConsumoValidos.reduce((s, d) => s + d.costo, 0)
  const costoSanidadV = eventosSanitarios.filter(e => enVentana(e.creado_en, VENTANA_CONSUMO)).reduce((s, e) => s + costoEventoSanitario(e), 0)
  const existenciaPromV = diasConsumoValidos.length > 0 ? animalDiasConsumo / diasConsumoValidos.length : null
  const costoConsumoDiario = animalDiasConsumo > 0 ? (costoAlimV + costoSanidadV) / animalDiasConsumo : null

  // Mano de obra y gastos, últimos 3 meses cerrados, por animal-día (mismos
  // montos que la tabla de rentabilidad mensual, y la existencia promedio de
  // cada mes del cálculo de GDP).
  // (mesesGDP trae el mes como etiqueta, "sep 26": la clave AAAA-MM de la
  // tabla de rentabilidad sale de su fecha de inicio)
  const claveMesGDP = m => m.fechaInicio ? isoLocal(new Date(m.fechaInicio)).slice(0, 7) : null
  const mesesFijos = mesesCerrados.slice(-MESES_FIJOS).filter(m => m.existenciaPromedio > 0 && m.dias > 0)
  const costoManoObraMeses = mesesFijos.reduce((s, m) => s + (rentabilidadPorMes[claveMesGDP(m)]?.costoManoObra || 0), 0)
  const costoGastosMeses = mesesFijos.reduce((s, m) => s + (rentabilidadPorMes[claveMesGDP(m)]?.costoGastos || 0), 0)
  const animalDiasMeses = mesesFijos.reduce((s, m) => s + m.existenciaPromedio * m.dias, 0)
  const costoFijoDiario = animalDiasMeses > 0 ? (costoManoObraMeses + costoGastosMeses) / animalDiasMeses : null
  const periodoFijos = mesesFijos.length ? `${mesesFijos[0].mes}–${mesesFijos[mesesFijos.length - 1].mes}` : '—'

  const costoOperativoDiarioPorAnimal = (costoConsumoDiario != null && costoFijoDiario != null) ? costoConsumoDiario + costoFijoDiario : null
  const costoOperativoCicloCompleto = (costoOperativoDiarioPorAnimal !== null && permanenciaEstable) ? costoOperativoDiarioPorAnimal * permanenciaEstable : null

  // ── Ganancia esperada por lote de compra ──
  // Cada lote comprado en los últimos 60 días se lleva hasta el peso de venta
  // promedio: los DÍAS dependen de su peso de ingreso (kilos a producir ÷ GDP),
  // así un ternero chico gana por costar menos y producir más kilos, pero paga
  // los días de más que necesita. (Antes todos usaban la permanencia promedio
  // y la ganancia saltaba según el tamaño del lote que justo había entrado.)
  const pesoVentaProm = (() => { const k = ventasV.reduce((t, v) => t + (parseFloat(v.kg_neto) || 0), 0); return totalAnimVendidosV > 0 && k > 0 ? k / totalAnimVendidosV : null })()
  const gdpCiclo = gdpEstable
  // Fletes de compra: el del propio lote (Fletes tiene el lote); si no tiene,
  // el promedio por animal de los fletes de los últimos 60 días.
  const fletesPorLote = {}
  fletes.forEach(f => { if (f.lote_id) fletesPorLote[f.lote_id] = (fletesPorLote[f.lote_id] || 0) + (parseFloat(f.monto) || 0) })
  const fletesV = fletes.filter(f => f.lote_id && enVentana(f.fecha, VENTANA_COMPRAS))
  const animFletesV = fletesV.reduce((t, f) => t + (lotes.find(l => l.id === f.lote_id)?.cantidad || 0), 0)
  const fletePromAnimal = animFletesV > 0 ? fletesV.reduce((t, f) => t + (parseFloat(f.monto) || 0), 0) / animFletesV : 0
  const gananciaEsperadaLotes = (ingresoPromedioPorAnimalVendido != null && costoOperativoDiarioPorAnimal != null && pesoVentaProm && gdpCiclo > 0)
    ? lotesV.map(l => {
        const pesoIng = parseFloat(l.peso_prom_ingreso) || ((parseFloat(l.kg_bascula) || 0) / (l.cantidad || 1))
        const diasNec = Math.max(0, (pesoVentaProm - pesoIng) / gdpCiclo)
        const costoAnimal = totalLoteReal(l) / (l.cantidad || 1)
        const costoMantener = diasNec * costoOperativoDiarioPorAnimal
        const flete = fletesPorLote[l.id] != null ? fletesPorLote[l.id] / (l.cantidad || 1) : fletePromAnimal
        const ganancia = ingresoPromedioPorAnimalVendido - costoAnimal - costoMantener - flete
        // Rentabilidad: ganancia sobre todo lo que se pone por animal
        // (compra + flete + alimento y estructura). Anualizada (simple, sin
        // capitalizar) para poder comparar tropas que tardan distinto en salir.
        const inversion = costoAnimal + flete + costoMantener
        const rentab = inversion > 0 ? ganancia / inversion : null
        const rentabAnual = rentab != null && diasNec >= 1 ? rentab * 365 / diasNec : null
        return { lote: l, pesoIng, diasNec, costoAnimal, costoMantener, flete, fleteEstimado: fletesPorLote[l.id] == null, ganancia, inversion, rentab, rentabAnual }
      }).sort((a, b) => (b.lote.fecha_ingreso || '').localeCompare(a.lote.fecha_ingreso || '') || (b.lote.id || 0) - (a.lote.id || 0)) // últimas compras arriba
    : []
  const animGanancia = gananciaEsperadaLotes.reduce((t, g) => t + (g.lote.cantidad || 0), 0)
  const gananciaPromedioPorAnimal = animGanancia > 0
    ? gananciaEsperadaLotes.reduce((t, g) => t + g.ganancia * (g.lote.cantidad || 0), 0) / animGanancia
    : ((ingresoPromedioPorAnimalVendido != null && costoPromedioPorAnimalComprado != null && costoOperativoCicloCompleto != null)
      ? ingresoPromedioPorAnimalVendido - costoPromedioPorAnimalComprado - costoOperativoCicloCompleto
      : null)

  // ── Parámetros promedio para la Calculadora de compra (Ingresos) ──
  // Los mismos números que usa el cuadro de "Ganancia esperada por lote":
  // se guardan en configuracion (parametros_feedlot) cada vez que cambian,
  // así la calculadora parte exactamente de lo mismo que ve Reportes.
  const pesoVentaVivoProm = (() => { const k = ventasV.reduce((t, v) => t + (parseFloat(v.kg_vivo_total) || 0), 0); return totalAnimVendidosV > 0 && k > 0 ? k / totalAnimVendidosV : null })()
  const cabComprasV = lotesV.reduce((t, l) => t + (l.cantidad || 0), 0)
  const kgComprasV = lotesV.reduce((t, l) => t + (parseFloat(l.peso_prom_ingreso) || ((parseFloat(l.kg_bascula) || 0) / (l.cantidad || 1))) * (l.cantidad || 0), 0)
  const plataComprasV = lotesV.reduce((t, l) => t + totalLoteReal(l), 0)
  const paramsCalculadora = (!loading && ingresoPromedioPorAnimalVendido && pesoVentaProm && gdpCiclo > 0 && costoConsumoDiario != null && costoFijoDiario != null)
    ? {
        precioVentaKg: Math.round(ingresoPromedioPorAnimalVendido / pesoVentaProm),
        pesoVenta: Math.round(pesoVentaProm), pesoVentaVivo: pesoVentaVivoProm ? Math.round(pesoVentaVivoProm) : null,
        gdp: Math.round(gdpCiclo * 100) / 100,
        costoAlimDia: Math.round(costoConsumoDiario), costoFijoDia: Math.round(costoFijoDiario),
        // Separado para la calculadora: alimento solo, sanidad, y la
        // conversión (kg MS / kg producido) del mismo período que el GDP.
        costoAlimentoDia: animalDiasConsumo > 0 ? Math.round(costoAlimV / animalDiasConsumo) : null,
        costoSanidadDia: animalDiasConsumo > 0 ? Math.round(costoSanidadV / animalDiasConsumo) : null,
        conversion: (prom6Cerrado?.conversion || prom3Cerrado?.conversion) ? Math.round((prom6Cerrado?.conversion || prom3Cerrado?.conversion) * 100) / 100 : null,
        fleteAnimal: Math.round(fletePromAnimal || 0),
        pesoCompra: cabComprasV ? Math.round(kgComprasV / cabComprasV) : null,
        precioCompraKg: kgComprasV ? Math.round(plataComprasV / kgComprasV) : null,
        cabVentas: totalAnimVendidosV, cabCompras: cabComprasV,
      }
    : null
  const paramsCalculadoraKey = paramsCalculadora ? JSON.stringify(paramsCalculadora) : ''
  useEffect(() => {
    if (!paramsCalculadoraKey) return
    supabase.from('configuracion').upsert({ clave: 'parametros_feedlot', valor: JSON.stringify({ ...JSON.parse(paramsCalculadoraKey), actualizado: new Date().toISOString() }) }, { onConflict: 'clave' }).then(() => {})
  }, [paramsCalculadoraKey])

  // ── Resultado REAL del feedlot: últimos 3 meses cerrados ──
  // Lo que efectivamente pasó (no una proyección): ventas netas − compras −
  // fletes − alimento − sanidad − sueldos − gastos, más/menos lo que cambió el
  // valor de la hacienda en los corrales (cabezas de más o de menos ×
  // costo de reposición). Sirve para ver si se ganó plata o si la plata
  // quedó metida en animales.
  const resultadoReal = (() => {
    const ms = mesesCerrados.slice(-3).filter(m => m.fechaInicio)
    if (!ms.length) return null
    const ini = isoLocal(new Date(ms[0].fechaInicio))
    const ult = new Date(ms[ms.length - 1].fechaInicio); const fin = isoLocal(new Date(ult.getFullYear(), ult.getMonth() + 1, 1))
    const enRango = f => { const d = f && f.length > 10 ? diaLocal(f) : f; return !!d && d >= ini && d < fin }
    const vs = ventas.filter(v => v.cantidad > 0 && !v.es_prueba && enRango(v.creado_en))
    const ls = lotes.filter(l => l.cantidad > 0 && enRango(l.fecha_ingreso))
    const ventasNetas = vs.reduce((t, v) => t + ingresoVentaNeto(v), 0)
    const cabVend = vs.reduce((t, v) => t + v.cantidad, 0)
    const compras = ls.reduce((t, l) => t + totalLoteReal(l), 0)
    const cabComp = ls.reduce((t, l) => t + l.cantidad, 0)
    const fletesP = fletes.filter(f => enRango(f.fecha)).reduce((t, f) => t + (parseFloat(f.monto) || 0), 0)
    const k = ms.map(m => rentabilidadPorMes[claveMesGDP(m)] || {})
    const alim = k.reduce((t, x) => t + (x.costoAlim || 0), 0)
    const sanidad = k.reduce((t, x) => t + (x.costoSanidad || 0), 0)
    const mo = k.reduce((t, x) => t + (x.costoManoObra || 0), 0)
    const gastos = k.reduce((t, x) => t + (x.costoGastos || 0), 0)
    // Existencia al inicio: se reconstruye desde la del final con los
    // movimientos registrados del período (compras, ventas, muertes y
    // ajustes por conteo). No se toma el primer conteo del período porque
    // puede no ser del día 1 (en julio el conteo arrancó el 07/07, después
    // de que ya habían entrado 102 animales y salido 45: eso aparecía como
    // si hubieran desaparecido ~50 animales, unos $57 M de pérdida falsa).
    const muertesP = (mortalidad || []).filter(m => enRango(m.fecha)).reduce((t, m) => t + (parseInt(m.cantidad) || 0), 0)
    // Las "correcciones de datos" (errores del sistema: animales que nunca
    // existieron) no son animales perdidos ni ganados: no entran acá.
    const ajustesP = (ajustesStock || []).filter(a => a.tipo !== 'correccion_datos' && enRango(a.fecha)).reduce((t, a) => t + (parseInt(a.cantidad) || 0), 0)
    const stockFin = ms[ms.length - 1].stockFinal
    const stockIni = stockFin - cabComp + cabVend + muertesP - ajustesP
    const valorCab = cabComp > 0 ? compras / cabComp : (costoPromedioPorAnimalComprado || 0)
    const varHacienda = (stockFin - stockIni) * valorCab
    // Amortización de máquinas y equipos del feedlot (parte proporcional del período)
    const amort = (amortMensualPorActividad.feedlot || 0) * ms.length
    const resultado = ventasNetas - compras - fletesP - alim - sanidad - mo - gastos + varHacienda - amort
    return { periodo: `${ms[0].mes} – ${ms[ms.length - 1].mes}`, meses: ms.length, ventasNetas, cabVend, compras, cabComp, fletesP, alim, sanidad, mo, gastos, stockIni, stockFin, valorCab, varHacienda, resultado, muertesP, ajustesP, amort }
  })()

  // ── Costo de producir un kilo vs precio de venta, por rango de peso ──
  // Sirve para ver hasta qué peso conviene seguir engordando: mientras el
  // precio de venta de ese rango esté por encima del costo de producir el
  // kilo, cada kilo extra deja margen positivo.
  const costoPorKgProducido = (costoOperativoDiarioPorAnimal != null && gdpEstable) ? costoOperativoDiarioPorAnimal / gdpEstable : null
  const BANDAS_PESO = [
    { desde: 0, hasta: 380, label: '< 380 kg' },
    { desde: 380, hasta: 410, label: '380-410 kg' },
    { desde: 410, hasta: 430, label: '410-430 kg' },
    { desde: 430, hasta: 450, label: '430-450 kg' },
    { desde: 450, hasta: 9999, label: '> 450 kg' },
  ]
  const hace30dBandas = new Date(); hace30dBandas.setDate(hace30dBandas.getDate() - 30)
  const preciosPorBanda = BANDAS_PESO.map(b => {
    let kgTot = 0, ingresoTot = 0, cabTot = 0
    ventas.filter(v => v.cantidad > 0 && v.kg_vivo_total > 0 && new Date(v.creado_en) >= hace30dBandas).forEach(v => {
      const pesoProm = v.kg_vivo_total / v.cantidad
      if (pesoProm < b.desde || pesoProm >= b.hasta) return
      kgTot += v.kg_vivo_total
      cabTot += v.cantidad
      ingresoTot += ingresoVentaNeto(v)
    })
    const precioKg = kgTot > 0 ? ingresoTot / kgTot : null
    return { ...b, precioKg, cabTot, margenKg: (precioKg != null && costoPorKgProducido != null) ? precioKg - costoPorKgProducido : null }
  })

  // ── Caravanas electrónicas: permanencia y GDP REALES, medidos animal por
  // animal (no estimados por flujo) — se emparejan las lecturas de ingreso
  // y de venta por número de caravana. ──
  // El peso de ingreso ya viene desbastado (el ternero se pesa desbastado),
  // pero el de venta es LLENO: se le aplica el mismo desbaste que se usó en
  // esa venta (desbaste_pct de la fila de venta = lo que da kg_neto; 8% si
  // no tiene). Así el GDP real se calcula igual que el estimado por flujo.
  const paresCaravana = emparejarCaravanas(caravanasLecturas).map(p => {
    const venta = ventas.find(v => v.id === p.ventaId)
    const pctDesbVenta = venta?.desbaste_pct != null && venta.desbaste_pct !== '' ? parseFloat(venta.desbaste_pct) : 8
    const pesoVentaNeto = p.pesoVenta * (1 - pctDesbVenta / 100)
    const aumentoPeso = pesoVentaNeto - p.pesoIngreso
    return {
      ...p, pctDesbVenta, pesoVentaNeto, aumentoPeso, gdpIndividual: aumentoPeso / p.dias,
      procedencia: lotes.find(l => l.id === p.loteId)?.procedencia || null,
      comprador: venta?.comprador || null,
    }
  })
  const totalPares = paresCaravana.length
  const permanenciaPromReal = totalPares > 0 ? paresCaravana.reduce((s, p) => s + p.dias, 0) / totalPares : null
  const gdpPromReal = totalPares > 0 ? paresCaravana.reduce((s, p) => s + p.gdpIndividual, 0) / totalPares : null
  const gdpOrdenadosCarav = [...paresCaravana].map(p => p.gdpIndividual).sort((a, b) => a - b)
  const gdpMedianaReal = gdpOrdenadosCarav.length > 0 ? gdpOrdenadosCarav[Math.floor(gdpOrdenadosCarav.length / 2)] : null
  // Conversión REAL: materia seca que comió cada animal durante su estadía
  // real (ingreso → venta leídos por caravana) ÷ kilos que ganó. La comida se
  // carga por corral, así que el consumo por cabeza de cada día sale del
  // promedio del feedlot de ese mes (kg MS ÷ existencia ÷ días). Solo entran
  // los animales con al menos el 80% de su estadía cubierta por datos de raciones.
  const msCabDiaMes = (mesesGDP || []).filter(m => m.kgAlimentoMS && m.existenciaPromedio > 0 && m.dias > 0 && m.fechaInicio).map(m => {
    const ini = new Date(m.fechaInicio)
    return { ini, fin: new Date(ini.getTime() + m.dias * 86400000), ms: m.kgAlimentoMS / (m.existenciaPromedio * m.dias) }
  })
  let msTotReal = 0, kgTotReal = 0, paresConv = 0
  paresCaravana.forEach(p => {
    if (!(p.aumentoPeso > 0) || !p.fechaIngreso || !p.fechaVenta) return
    const a = new Date(p.fechaIngreso + 'T12:00:00'), b = new Date(p.fechaVenta + 'T12:00:00')
    let ms = 0, diasCub = 0
    msCabDiaMes.forEach(m => { const d = (Math.min(b, m.fin) - Math.max(a, m.ini)) / 86400000; if (d > 0) { ms += m.ms * d; diasCub += d } })
    if (diasCub < p.dias * 0.8 || diasCub <= 0) return
    msTotReal += ms * p.dias / diasCub; kgTotReal += p.aumentoPeso; paresConv++
  })
  const conversionReal = kgTotReal > 0 ? msTotReal / kgTotReal : null
  const msCabDiaReal = paresConv > 0 && permanenciaPromReal ? msTotReal / paresCaravana.filter(p => p.aumentoPeso > 0).reduce((t, p) => t + p.dias, 0) : null
  const porProcedenciaCarav = {}
  paresCaravana.forEach(p => {
    const key = p.procedencia || 'Sin dato'
    if (!porProcedenciaCarav[key]) porProcedenciaCarav[key] = []
    porProcedenciaCarav[key].push(p)
  })
  const lecturasIngresoSinPar = caravanasLecturas.filter(l => l.tipo === 'ingreso' && !paresCaravana.some(p => p.numero_caravana === l.numero_caravana)).length
  const lecturasVentaSinPar = caravanasLecturas.filter(l => l.tipo === 'venta' && !paresCaravana.some(p => p.numero_caravana === l.numero_caravana)).length
  // Cobertura por venta: cuántos animales vendidos tenían caravana leída y
  // cuántos de esos tienen su lectura de ingreso. No todos entran con
  // caravana, así que "sin par" no siempre es un error de lectura.
  // Las ventas partidas en varios corrales (mismo grupo_venta_id) van juntas.
  const numerosIngreso = new Set(caravanasLecturas.filter(l => l.tipo === 'ingreso').map(l => l.numero_caravana))
  const coberturaVentas = (() => {
    const grupos = {}
    caravanasLecturas.filter(l => l.tipo === 'venta' && l.venta_id != null).forEach(l => {
      const v = ventas.find(x => x.id === l.venta_id)
      const key = v?.grupo_venta_id || `v${l.venta_id}`
      if (!grupos[key]) {
        const filas = v?.grupo_venta_id ? ventas.filter(x => x.grupo_venta_id === v.grupo_venta_id) : (v ? [v] : [])
        grupos[key] = {
          key,
          comprador: v?.comprador || '—',
          vendidos: filas.reduce((s, f) => s + (parseInt(f.cantidad) || 0), 0),
          leidas: new Set(), conIngreso: 0, fecha: l.fecha,
        }
      }
      const g = grupos[key]
      if (!g.leidas.has(l.numero_caravana)) {
        g.leidas.add(l.numero_caravana)
        if (numerosIngreso.has(l.numero_caravana)) g.conIngreso++
      }
      if (l.fecha && (!g.fecha || l.fecha > g.fecha)) g.fecha = l.fecha
    })
    return Object.values(grupos)
      .map(g => ({ ...g, leidas: g.leidas.size }))
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')))
  })()
  // Bandas de peso de ingreso, para ver si el GDP real cambia según qué tan
  // liviano/pesado entra el animal.
  const BANDAS_PESO_INGRESO = [
    { desde: 0, hasta: 200, label: '< 200 kg' },
    { desde: 200, hasta: 250, label: '200-250 kg' },
    { desde: 250, hasta: 300, label: '250-300 kg' },
    { desde: 300, hasta: 9999, label: '> 300 kg' },
  ]
  const gdpPorBandaIngreso = BANDAS_PESO_INGRESO.map(b => {
    const enBanda = paresCaravana.filter(p => p.pesoIngreso >= b.desde && p.pesoIngreso < b.hasta)
    const gdpProm = enBanda.length > 0 ? enBanda.reduce((s, p) => s + p.gdpIndividual, 0) / enBanda.length : null
    return { ...b, cantidad: enBanda.length, gdpProm }
  })

  // ── Ganancia promedio por animal, mes a mes (mismo método de arriba, pero
  // por mes calendario en vez de ventana móvil de 30/60 días) ──
  const ingresoNetoPorMes = {}
  ventas.forEach(v => {
    const key = mesKey(v.creado_en)
    if (!key || !(v.cantidad > 0)) return
    ingresoNetoPorMes[key] = (ingresoNetoPorMes[key] || 0) + ingresoVentaNeto(v)
  })
  const costoCompraPorMes = {}
  lotes.forEach(l => {
    const key = mesKey(l.fecha_ingreso || l.created_at)
    if (!key || !(l.cantidad > 0)) return
    costoCompraPorMes[key] = (costoCompraPorMes[key] || 0) + totalLoteReal(l)
  })
  const gananciaMensual = mesesGDP.map(m => {
    // La clave AAAA-MM sale de la fecha de inicio del mes (m.mes es solo la
    // etiqueta "sep 26" — antes se usaba como clave y no encontraba nada).
    const k = claveMesGDP(m)
    const ingresoProm = m.cabVendidas > 0 ? (ingresoNetoPorMes[k] || 0) / m.cabVendidas : null
    const compraProm = m.cabIngresadas > 0 ? (costoCompraPorMes[k] || 0) / m.cabIngresadas : null
    const rp = rentabilidadPorMes[k]
    const costoOpTotalMes = rp ? (rp.costoAlim + rp.costoSanidad + rp.costoManoObra + rp.costoGastos) : 0
    const costoOpDiarioMes = (m.existenciaPromedio > 0 && m.dias > 0) ? costoOpTotalMes / m.existenciaPromedio / m.dias : null
    // Se usa la permanencia de ESE mes si hay dato — si no, la permanencia
    // general actual como respaldo.
    const permanenciaMes = m.permanencia || permanenciaPromedio
    const costoOpCicloMes = (costoOpDiarioMes != null && permanenciaMes) ? costoOpDiarioMes * permanenciaMes : null
    const ganancia = (ingresoProm != null && compraProm != null && costoOpCicloMes != null) ? ingresoProm - compraProm - costoOpCicloMes : null
    return { mes: m.mes, ganancia }
  }).filter(m => m.ganancia !== null)

  // ── Ganancia neta por animal, ciclo completo (compra → venta) — se
  // mantiene el detalle por lote (FIFO) solo como referencia informativa
  // en la tabla de abajo, ya no como la métrica principal de arriba. ──
  const costoOperativoHistorico = mesesDelAnio.length > 0
    ? rentabilidadMensual.reduce((s, m) => s + m.costoAlim + m.costoSanidad + m.costoManoObra + m.costoGastos, 0)
    : 0
  const animalDiasHistorico = mesesGDP.reduce((s, m) => s + ((m.existenciaPromedio || 0) * (m.dias || 0)), 0)
  const costoPorAnimalDia = animalDiasHistorico > 0 ? costoOperativoHistorico / animalDiasHistorico : 0

  // Las ventas de ANTES del primer lote registrado son de animales que ya
  // estaban en el feedlot cuando empezó a cargarse el sistema (stock previo,
  // sin ninguna compra rastreada) — si se dejaran en la cola, el FIFO las
  // emparejaría igual contra el primer lote nuevo, corrompiendo el cálculo
  // de ese lote y de todos los que siguen. Se excluyen del todo.
  const primerLoteFecha = lotes.filter(l => l.cantidad > 0).reduce((min, l) => !min || l.fecha_ingreso < min ? l.fecha_ingreso : min, null)
  const ventasOrdenadas = [...ventas].filter(v => v.cantidad > 0 && (!primerLoteFecha || v.creado_en >= primerLoteFecha)).sort((a, b) => new Date(a.creado_en) - new Date(b.creado_en))
    .map(v => ({ cantidadRestante: v.cantidad, totalRestante: v.total || 0, fecha: v.creado_en }))
  let punteroVenta = 0

  const gananciaPorLote = [...lotes].filter(l => l.cantidad > 0).sort((a, b) => new Date(a.fecha_ingreso) - new Date(b.fecha_ingreso)).map(l => {
    const costoCompra = totalLoteReal(l)
    let faltante = l.cantidad
    let ingresoVenta = 0
    let ultimaFechaVenta = null
    while (faltante > 0 && punteroVenta < ventasOrdenadas.length) {
      const v = ventasOrdenadas[punteroVenta]
      const tomar = Math.min(faltante, v.cantidadRestante)
      if (tomar > 0) {
        const montoTomado = v.cantidadRestante > 0 ? (v.totalRestante * tomar / v.cantidadRestante) : 0
        ingresoVenta += montoTomado
        v.totalRestante -= montoTomado
        v.cantidadRestante -= tomar
        faltante -= tomar
        ultimaFechaVenta = v.fecha
      }
      if (v.cantidadRestante <= 0) punteroVenta++
    }
    const cicloCompleto = faltante === 0
    const cantidadVendida = l.cantidad - faltante
    const fechaFin = cicloCompleto ? ultimaFechaVenta : hoy.toISOString()
    const dias = Math.max(1, Math.round((new Date(fechaFin) - new Date(l.fecha_ingreso)) / 86400000))
    const costoOperativo = costoPorAnimalDia * l.cantidad * dias
    const gananciaNeta = ingresoVenta - costoCompra - costoOperativo
    return {
      id: l.id, cantidad: l.cantidad, cantidadVendida, fechaIngreso: l.fecha_ingreso, fechaFin, dias,
      costoCompra, ingresoVenta, costoOperativo, gananciaNeta,
      gananciaPorAnimal: cantidadVendida > 0 ? gananciaNeta / cantidadVendida : null,
      cicloCompleto,
    }
  })
  const lotesCompletos = gananciaPorLote.filter(l => l.cicloCompleto)
  // Este promedio por FIFO queda solo como referencia secundaria — no es la
  // métrica principal (ver gananciaPromedioPorAnimal, arriba, calculada por
  // flujo de 30/60 días) porque el FIFO da ciclos de compra→venta
  // irrealmente cortos en un feedlot con varios lotes engordando a la vez.
  const gananciaPromedioPorAnimalFIFO = lotesCompletos.length > 0
    ? lotesCompletos.reduce((s, l) => s + l.gananciaPorAnimal * l.cantidad, 0) / lotesCompletos.reduce((s, l) => s + l.cantidad, 0)
    : null

  // ── Rentabilidad Agricultura (ingreso = ventas de granos; costo = agroquímicos + gastos generales + mano de obra) ──
  // Reparte un gasto general en los meses con las mismas reglas que el
  // feedlot: no suman las inversiones ni lo "ya contado en consumo"; los
  // anuales se reparten en N meses. (Antes Agricultura y Servicios sumaban
  // todo, incluido el galpón y otras inversiones, en el mes del gasto.)
  const repartirGasto = (g, factor, sumarA) => {
    if (!factor || g.no_recurrente || g.en_consumo) return
    const key = mesKey(g.fecha); if (!key) return
    const partes = g.prorrateo_meses > 1 ? g.prorrateo_meses : 1
    const mesHoy = mesKey(new Date().toISOString())
    for (let i = 0; i < partes; i++) { const k = sumarMeses(key, i); if (k > mesHoy) break; sumarA(k, (g.monto || 0) * factor / partes) }
  }
  const rentabilidadPorMesAgro = {}
  const asegurarMesAgro = key => { if (!rentabilidadPorMesAgro[key]) rentabilidadPorMesAgro[key] = { ingreso: 0, ingresoProduccion: 0, ingresoComercial: 0, ingresoOtras: 0, costoInsumos: 0, costoLabores: 0, costoArriendos: 0, costoManoObra: 0, costoGastos: 0 } }
  // Ingreso NETO de granos (igual que en Agricultura): el neto de la
  // liquidación si está; las ventas internas al feedlot sin IVA; si no, el
  // precio pactado × kg o el total sin el IVA de granos
  const netoGrano = v => {
    if (parseFloat(v.neto) > 0) return parseFloat(v.neto)
    const total = parseFloat(v.total) || 0
    if (/ramonda hnos/i.test(v.comprador || '') || /traspaso interno/i.test(v.observaciones || '')) return total
    const pactado = (parseFloat(v.precio_tn) || 0) * (parseFloat(v.kg) || 0) / 1000
    if (pactado > 0 && total > 0 && Math.abs(pactado - total) / total > 0.01) return pactado
    return total / (1 + (parseFloat(v.iva_pct) || 10.5) / 100)
  }
  // ── Agricultura por lo PRODUCIDO, no por lo vendido (criterio RT 22) ──
  // 1) La cosecha es ingreso el mes que se cosecha: kg × precio de
  //    referencia (pizarra cargada a mano o contratos a futuro, menos 10% de
  //    gastos de comercialización; si no hay ninguno, el promedio neto de lo
  //    vendido de ese cultivo, que ya viene neto).
  // 2) Al vender un grano que tiene cosecha registrada, entra solo la
  //    diferencia entre lo cobrado (neto) y su valor en stock: el resultado
  //    comercial de haber guardado/vendido. Lo que no tiene cosecha cargada
  //    (rollos, alfalfa, urea...) sigue entrando al venderse.
  // 3) Los insumos y labores de un lote quedan como "sementera en curso"
  //    (activo, al costo) y pasan a costo el mes en que ese lote se cosecha.
  const GASTOS_COMERCIALIZACION = 0.10
  const cultivosConCosecha = new Set(agroExtra.cosechas.map(c => c.cultivo).filter(Boolean))
  const precioRefTn = {} // $/tn neto, por cultivo
  const fuentePrecioRef = {}
  cultivosConCosecha.forEach(cultivo => {
    const man = parseFloat(agroExtra.preciosManual?.[cultivo])
    if (man > 0 && dolarHoy) { precioRefTn[cultivo] = man * dolarHoy * (1 - GASTOS_COMERCIALIZACION); fuentePrecioRef[cultivo] = `pizarra US$ ${man}/tn −10%`; return }
    const entregado = c => ventasGranos.filter(v => v.contrato_id === c.id).reduce((t, v) => t + (parseFloat(v.kg) || 0), 0) / 1000
    const ctr = agroExtra.contratos.filter(c => c.cultivo === cultivo).map(c => ({ tn: Math.max(0, (parseFloat(c.toneladas) || 0) - entregado(c)), usd: parseFloat(c.precio_usd_tn) || 0 })).filter(c => c.tn > 0 && c.usd > 0)
    const tnC = ctr.reduce((t, c) => t + c.tn, 0)
    if (tnC > 0 && dolarHoy) { const usd = ctr.reduce((t, c) => t + c.tn * c.usd, 0) / tnC; precioRefTn[cultivo] = usd * dolarHoy * (1 - GASTOS_COMERCIALIZACION); fuentePrecioRef[cultivo] = `contratos US$ ${Math.round(usd)}/tn −10%`; return }
    const vend = ventasGranos.filter(v => v.cultivo === cultivo && v.estado !== 'pactada' && parseFloat(v.kg) > 0)
    const kgV = vend.reduce((t, v) => t + parseFloat(v.kg), 0)
    if (kgV > 0) { precioRefTn[cultivo] = vend.reduce((t, v) => t + netoGrano(v), 0) / kgV * 1000; fuentePrecioRef[cultivo] = 'promedio neto vendido' }
  })
  const valorStockKg = cultivo => (precioRefTn[cultivo] || 0) / 1000
  const kgStockGranos = {}
  agroExtra.cosechas.forEach(c => {
    const key = mesKey(c.fecha); if (!key) return
    asegurarMesAgro(key)
    rentabilidadPorMesAgro[key].ingresoProduccion += (parseFloat(c.kg_totales) || 0) * valorStockKg(c.cultivo)
    kgStockGranos[c.cultivo] = (kgStockGranos[c.cultivo] || 0) + (parseFloat(c.kg_totales) || 0)
  })
  ventasGranos.forEach(vg => {
    const key = mesKey(vg.fecha || vg.creado_en)
    if (!key) return
    asegurarMesAgro(key)
    const neto = netoGrano(vg)
    const kg = parseFloat(vg.kg) || 0
    if (cultivosConCosecha.has(vg.cultivo) && kg > 0 && precioRefTn[vg.cultivo]) {
      rentabilidadPorMesAgro[key].ingresoComercial += neto - kg * valorStockKg(vg.cultivo)
      kgStockGranos[vg.cultivo] = (kgStockGranos[vg.cultivo] || 0) - kg
    } else {
      rentabilidadPorMesAgro[key].ingresoOtras += neto
    }
  })
  const stockGranosValuado = Object.entries(kgStockGranos).reduce((t, [cult, kg]) => t + Math.max(0, kg) * valorStockKg(cult), 0)

  // Sementera: costo de cada orden, acumulado por campo/lote hasta su cosecha
  const lotesDeCampo = id => agroExtra.campos.find(c => c.id === id)?.lotes_agricolas || []
  const cultivoLote = (campoId, loteId, fecha) => {
    const ps = agroExtra.planes.filter(pl => pl.campo_id === campoId && (pl.lote_id || null) === (loteId || null) && (!pl.fecha_siembra || pl.fecha_siembra <= fecha))
      .sort((x, y) => (y.fecha_siembra || '').localeCompare(x.fecha_siembra || ''))
    return ps[0]?.cultivo || null
  }
  const vaDirectoACosto = (o, loteId) => /cosecha|volteo|rollo|silo/i.test(o.tipo || '') || /alfalfa/i.test(cultivoLote(o.campo_id, loteId, o.fecha) || '')
  const costosOrden = o => ({
    labores: (parseFloat(o.costo_total) || 0) / (1 + (parseFloat(o.iva_pct) || 0) / 100), // IVA de la labor = crédito fiscal
    insumos: (o.productos || []).filter(p => !p.aporta_contratista).reduce((t, p) => t + (parseFloat(p.total) || 0) * (parseFloat(p.precio_ars) || 0), 0),
  })
  const pendientes = [] // { campo_id, lote_id, fecha, insumos, labores }
  ordenesAgro.forEach(o => {
    const key = mesKey(o.fecha); if (!key) return
    const { labores, insumos } = costosOrden(o)
    // Orden de todo el campo en un campo con lotes: se reparte por hectárea
    const lotes = lotesDeCampo(o.campo_id)
    const partes = !o.lote_id && lotes.length
      ? (() => { const haT = lotes.reduce((t, l) => t + (parseFloat(l.superficie_ha) || 0), 0) || lotes.length; return lotes.map(l => ({ lote_id: l.id, f: (parseFloat(l.superficie_ha) || (haT === lotes.length ? 1 : 0)) / haT })) })()
      : [{ lote_id: o.lote_id || null, f: 1 }]
    partes.forEach(({ lote_id, f }) => {
      if (vaDirectoACosto(o, lote_id)) {
        asegurarMesAgro(key)
        rentabilidadPorMesAgro[key].costoLabores += labores * f
        rentabilidadPorMesAgro[key].costoInsumos += insumos * f
      } else {
        pendientes.push({ campo_id: o.campo_id, lote_id, fecha: o.fecha, insumos: insumos * f, labores: labores * f })
      }
    })
  })
  // Cada cosecha libera lo acumulado de su campo/lote (si se cargó sin lote en
  // un campo con lotes, libera todos los lotes del campo)
  ;[...agroExtra.cosechas].sort((x, y) => (x.fecha || '').localeCompare(y.fecha || '')).forEach(c => {
    const key = mesKey(c.fecha); if (!key) return
    pendientes.forEach(pd => {
      if (pd.liberado || pd.campo_id !== c.campo_id || pd.fecha > c.fecha) return
      if (c.lote_id && (pd.lote_id || null) !== c.lote_id) return
      pd.liberado = key
      asegurarMesAgro(key)
      rentabilidadPorMesAgro[key].costoInsumos += pd.insumos
      rentabilidadPorMesAgro[key].costoLabores += pd.labores
    })
  })
  const sementeraEnCurso = pendientes.filter(pd => !pd.liberado).reduce((t, pd) => t + pd.insumos + pd.labores, 0)

  // Arriendos: repartidos mes a mes en su período (si está cargado); si no,
  // el mes en que se pagaron
  arriendosAgro.forEach(a => {
    const monto = parseFloat(a.monto_total) || 0
    const meses = parseInt(a.periodo_meses) || 0
    if (a.periodo_desde && meses > 0) {
      const k0 = mesKey(a.periodo_desde); if (!k0) return
      for (let i = 0; i < meses; i++) { const k = sumarMeses(k0, i); asegurarMesAgro(k); rentabilidadPorMesAgro[k].costoArriendos += monto / meses }
      return
    }
    const key = mesKey(a.pagado_en || a.fecha_vencimiento); if (!key) return
    asegurarMesAgro(key)
    rentabilidadPorMesAgro[key].costoArriendos += monto
  })
  gastosGenerales.forEach(g => repartirGasto(g, g.actividad === 'Agricultura' ? 1 : g.actividad === 'General' ? 1 / 3 : 0, (k, m) => { asegurarMesAgro(k); rentabilidadPorMesAgro[k].costoGastos += m }))
  pagosEmpleados.forEach(pe => {
    const key = mesKey(pe.fecha || pe.creado_en)
    if (!key) return
    const actividad = pe.empleados?.actividad
    if (actividad === 'Agricultura') { asegurarMesAgro(key); rentabilidadPorMesAgro[key].costoManoObra += pe.monto || 0 }
    else if (actividad === 'General') { asegurarMesAgro(key); rentabilidadPorMesAgro[key].costoManoObra += (pe.monto || 0) / 3 }
  })
  const rentabilidadMensualAgro = Object.entries(rentabilidadPorMesAgro).sort((a, b) => b[0].localeCompare(a[0])).map(([mes, d0]) => {
    const d = { ...d0, ingreso: d0.ingresoProduccion + d0.ingresoComercial + d0.ingresoOtras }
    const costoTotal = d.costoInsumos + (d.costoLabores || 0) + (d.costoArriendos || 0) + d.costoManoObra + d.costoGastos
    const resultado = d.ingreso - costoTotal
    const indice = costoTotal > 0 ? (resultado / costoTotal * 100) : null
    return { mes, ...d, costoTotal, resultado, indice }
  })
  const mesesDelAnioAgro = rentabilidadMensualAgro.filter(mm => enPeriodoAnual(mm.mes))
  const rentabilidadAnualAgro = mesesDelAnioAgro.reduce((acc, mm) => ({
    ingreso: acc.ingreso + mm.ingreso, costoTotal: acc.costoTotal + mm.costoTotal, resultado: acc.resultado + mm.resultado,
  }), { ingreso: 0, costoTotal: 0, resultado: 0 })
  rentabilidadAnualAgro.costoAmortizacion = amortizacionPorActividad.agricultura
  rentabilidadAnualAgro.costoTotal += amortizacionPorActividad.agricultura
  rentabilidadAnualAgro.resultado -= amortizacionPorActividad.agricultura
  rentabilidadAnualAgro.costoCreditos = costoCreditosPorActividad.agricultura // solo dato (no se resta: ver feedlot)
  const indiceAnualAgro = rentabilidadAnualAgro.costoTotal > 0 ? (rentabilidadAnualAgro.resultado / rentabilidadAnualAgro.costoTotal * 100) : null

  // ── Rentabilidad Servicios (ingreso = servicios a terceros + trabajo interno
  // para otras actividades, ej. Agricultura usando la maquinaria de Servicios;
  // costo = mano de obra de esos servicios + gastos generales + personal) ──
  const rentabilidadPorMesServ = {}
  const asegurarMesServ = key => { if (!rentabilidadPorMesServ[key]) rentabilidadPorMesServ[key] = { ingreso: 0, ingresoTerceros: 0, ingresoInterno: 0, costoManoObraServ: 0, costoManoObra: 0, costoGastos: 0 } }
  serviciosTerceros.forEach(st => {
    const key = mesKey(st.fecha || st.creado_en)
    if (!key) return
    asegurarMesServ(key)
    if (st.es_prueba) return
    // Neto: si ya se cobró, el total quedó con IVA → se le saca
    const neto = (parseFloat(st.total) || 0) / (1 + (parseFloat(st.iva_pct) || 0) / 100)
    const monto = neto + (parseFloat(st.monto_negro) || 0)
    rentabilidadPorMesServ[key].ingreso += monto
    // Se distingue el ingreso "real" (con cliente externo) del interno (otra
    // actividad usando la maquinaria/personal de Servicios, sin caja de por
    // medio) — así queda claro en el desglose de dónde sale cada parte.
    if (st.orden_trabajo_id || /ramonda hnos/i.test(st.cliente || '')) rentabilidadPorMesServ[key].ingresoInterno += monto
    else rentabilidadPorMesServ[key].ingresoTerceros += monto
  })
  manoObraServicios.forEach(mo => {
    const key = mesKey(mo.creado_en)
    if (!key) return
    asegurarMesServ(key)
    rentabilidadPorMesServ[key].costoManoObraServ += mo.monto_calculado || 0
  })
  gastosGenerales.forEach(g => repartirGasto(g, g.actividad === 'Servicios' ? 1 : g.actividad === 'General' ? 1 / 3 : 0, (k, m) => { asegurarMesServ(k); rentabilidadPorMesServ[k].costoGastos += m }))
  pagosEmpleados.forEach(pe => {
    const key = mesKey(pe.fecha || pe.creado_en)
    if (!key) return
    const actividad = pe.empleados?.actividad
    if (actividad === 'Servicios') { asegurarMesServ(key); rentabilidadPorMesServ[key].costoManoObra += pe.monto || 0 }
    else if (actividad === 'General') { asegurarMesServ(key); rentabilidadPorMesServ[key].costoManoObra += (pe.monto || 0) / 3 }
  })
  const rentabilidadMensualServ = Object.entries(rentabilidadPorMesServ).sort((a, b) => b[0].localeCompare(a[0])).map(([mes, d]) => {
    const costoTotal = d.costoManoObraServ + d.costoManoObra + d.costoGastos
    const resultado = d.ingreso - costoTotal
    const indice = costoTotal > 0 ? (resultado / costoTotal * 100) : null
    return { mes, ...d, costoTotal, resultado, indice }
  })
  const mesesDelAnioServ = rentabilidadMensualServ.filter(mm => enPeriodoAnual(mm.mes))
  const rentabilidadAnualServ = mesesDelAnioServ.reduce((acc, mm) => ({
    ingreso: acc.ingreso + mm.ingreso, ingresoTerceros: acc.ingresoTerceros + (mm.ingresoTerceros || 0), ingresoInterno: acc.ingresoInterno + (mm.ingresoInterno || 0),
    costoTotal: acc.costoTotal + mm.costoTotal, resultado: acc.resultado + mm.resultado,
  }), { ingreso: 0, ingresoTerceros: 0, ingresoInterno: 0, costoTotal: 0, resultado: 0 })
  rentabilidadAnualServ.costoAmortizacion = amortizacionPorActividad.servicios
  rentabilidadAnualServ.costoTotal += amortizacionPorActividad.servicios
  rentabilidadAnualServ.resultado -= amortizacionPorActividad.servicios
  rentabilidadAnualServ.costoCreditos = costoCreditosPorActividad.servicios // solo dato (no se resta: ver feedlot)
  const indiceAnualServ = rentabilidadAnualServ.costoTotal > 0 ? (rentabilidadAnualServ.resultado / rentabilidadAnualServ.costoTotal * 100) : null

  // ── Comparativa entre actividades ──
  const actividadesComparativa = [
    { key: 'feedlot', label: 'Feedlot', icon: '🐄', color: S.accent, anual: rentabilidadAnual, indice: indiceAnual, mensual: rentabilidadMensual },
    { key: 'agricultura', label: 'Agricultura', icon: '🌾', color: S.green, anual: rentabilidadAnualAgro, indice: indiceAnualAgro, mensual: rentabilidadMensualAgro },
    { key: 'servicios', label: 'Servicios', icon: '🚜', color: '#B5651D', anual: rentabilidadAnualServ, indice: indiceAnualServ, mensual: rentabilidadMensualServ },
  ]
  const ingresoTotalEmpresa = actividadesComparativa.reduce((s, a) => s + a.anual.ingreso, 0)
  const inversionTotalEmpresa = actividadesComparativa.reduce((s, a) => s + a.anual.costoTotal, 0)
  const resultadoTotalEmpresa = actividadesComparativa.reduce((s, a) => s + a.anual.resultado, 0)
  const indiceTotalEmpresa = inversionTotalEmpresa > 0 ? (resultadoTotalEmpresa / inversionTotalEmpresa * 100) : null

  // ── Moneda: formateadores para toda la pestaña ──
  const cotiz = parseFloat(String(cotizVista).replace(',', '.')) || 0
  const enUsd = moneda === 'USD' && cotiz > 0
  const simb = enUsd ? 'US$' : '$'
  // Monto completo: $1.234.567 o US$ 881 (con decimales si es chico, ej. $/kg)
  const fm = (n) => {
    if (n == null || isNaN(n)) return '—'
    if (!enUsd) return `$${Math.round(n).toLocaleString('es-AR')}`
    const v = n / cotiz
    const d = Math.abs(v) < 1 ? 3 : Math.abs(v) < 100 ? 2 : 0
    return `US$ ${v.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d })}`
  }
  // Monto abreviado: $12.3M o US$ 8.8k / US$ 1.2M
  const fM = (n, dec = 1) => {
    if (n == null || isNaN(n)) return '—'
    if (!enUsd) return `$${(n / 1000000).toFixed(dec)}M`
    const v = n / cotiz
    return Math.abs(v) >= 1000000 ? `US$ ${(v / 1000000).toFixed(dec)}M` : `US$ ${(v / 1000).toFixed(dec)}k`
  }
  function cambiarMoneda(m) {
    if (m === 'USD' && !(cotiz > 0)) { alert('Cargá la cotización del dólar para ver en USD'); return }
    setMoneda(m)
    try { localStorage.setItem('reportes-moneda', m) } catch { /* sin storage */ }
  }
  async function guardarCotizacion() {
    if (!(cotiz > 0)) return
    setGuardandoCotiz(true)
    const { error } = await supabase.from('configuracion').upsert({ clave: 'cotizacion_dolar_agro', valor: String(cotiz) }, { onConflict: 'clave' })
    setGuardandoCotiz(false)
    if (error) { alert('No se pudo guardar la cotización: ' + error.message); return }
    setDolarHoy(cotiz)
  }

  // Resumen de resultados para Administración → Indicadores (se guarda cuando
  // cambia, así esa pantalla no tiene que repetir todos estos cálculos).
  const resumenResultados = loading ? null : JSON.stringify({
    desde: inicioAnual, meses: mesesDelAnio.length,
    anual: Object.fromEntries(actividadesComparativa.map(a => [a.key, { ingreso: Math.round(a.anual.ingreso || 0), costo: Math.round(a.anual.costoTotal || 0), resultado: Math.round(a.anual.resultado || 0) }])),
    mensual: [...new Set(actividadesComparativa.flatMap(a => (a.mensual || []).map(m => m.mes)))].filter(m => m && m >= INICIO_DATOS_COMPLETOS).sort().map(mes => ({
      mes, ...Object.fromEntries(actividadesComparativa.map(a => [a.key, Math.round((a.mensual || []).find(m => m.mes === mes)?.resultado || 0)])),
    })),
  })
  useEffect(() => {
    if (!resumenResultados) return
    const t = setTimeout(() => {
      supabase.from('configuracion').upsert({ clave: 'resultados_reportes', valor: JSON.stringify({ ...JSON.parse(resumenResultados), fecha: new Date().toISOString() }) }, { onConflict: 'clave' })
        .then(({ error }) => { if (error) console.error('No se guardó resultados_reportes:', error.message) })
    }, 1500)
    return () => clearTimeout(t)
  }, [resumenResultados])

  if (loading) return <Loader />

  const corralesActivos = corrales.filter(c => c.rol !== 'libre')
  const totalAnimales = corralesActivos.reduce((s, c) => s + (c.animales || 0), 0)
  const corralesConGDP = corralesActivos.filter(c => gdpPorCorral[c.numero]?.gdp)
  const gdpGlobal = corralesConGDP.length
    ? corralesConGDP.reduce((s, c) => s + gdpPorCorral[c.numero].gdp * (c.animales || 0), 0) /
      corralesConGDP.reduce((s, c) => s + (c.animales || 0), 0)
    : null

  const TABS = [
    { key: 'gdp', label: '📊 GDP estimado' },
    { key: 'costos', label: 'Costos' },
    { key: 'rentabilidad', label: 'Rentabilidad' },
    { key: 'caravanas', label: '📏 GDP real (caravanas)' },
  ]

  return (
    <div>
      <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 3 }}>Reportes</div>
      <div style={{ fontSize: 12, color: S.muted, fontFamily: 'monospace', marginBottom: '1.25rem' }}>
        Análisis de performance · {new Date().getFullYear()}
      </div>

      {/* Moneda de los reportes: pesos o dólares, con la cotización a mano */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: '#EAF4EC', border: '1px solid #97C459', borderRadius: 8, padding: '8px 14px', marginBottom: '1rem' }}>
        <span style={{ fontSize: 13 }}>💵 Cotización del dólar:</span>
        <input type="number" value={cotizVista} onChange={e => setCotizVista(e.target.value)} placeholder="ej. 1450"
          style={{ width: 100, padding: '4px 8px', border: '1px solid #97C459', borderRadius: 5, fontSize: 13, fontFamily: 'monospace' }} />
        {cotiz > 0 && cotiz !== dolarHoy && (
          <button onClick={guardarCotizacion} disabled={guardandoCotiz} title="Guarda esta cotización como la del sistema (la misma que usa Agricultura)"
            style={{ padding: '4px 10px', fontSize: 12, fontWeight: 600, background: S.green, border: 'none', color: '#fff', borderRadius: 5, cursor: 'pointer' }}>{guardandoCotiz ? 'Guardando…' : 'Guardar'}</button>
        )}
        <div style={{ display: 'flex', border: `1px solid ${S.border}`, borderRadius: 6, overflow: 'hidden', marginLeft: 'auto' }}>
          {['ARS', 'USD'].map(m => (
            <button key={m} onClick={() => cambiarMoneda(m)} style={{ padding: '6px 14px', fontSize: 12, fontWeight: 600, border: 'none', cursor: 'pointer', background: (m === 'USD') === enUsd ? S.accent : S.surface, color: (m === 'USD') === enUsd ? '#fff' : S.muted }}>{m === 'USD' ? 'USD' : 'Pesos'}</button>
          ))}
        </div>
        {enUsd && <div style={{ width: '100%', fontSize: 11, color: S.muted }}>En dólares: todos los montos de Reportes se pasan a USD con esta cotización (una sola para todo, no el dólar del día de cada operación). La calculadora de compra sigue en pesos.</div>}
      </div>

      {mesInicioAnual > 1 && (
        <div style={{ fontSize: 11, color: S.muted, marginBottom: '1rem' }}>
          Los resultados anuales de {anioActualStr} cuentan desde {nombreMesCorto(inicioAnual)}: los meses anteriores se cargaron de forma parcial (en las tablas mensuales aparecen atenuados) y la amortización se toma solo por esos meses. Desde enero de {Number(anioActualStr) + 1} el año se cuenta completo.
        </div>
      )}

      {/* Selector de actividad */}
      <div style={{ display: 'flex', gap: 8, marginBottom: '1.5rem' }}>
        {[
          { key: 'feedlot', icon: '🐄', label: 'Feedlot' },
          { key: 'agricultura', icon: '🌾', label: 'Agricultura' },
          { key: 'servicios', icon: '🚜', label: 'Servicios' },
          { key: 'comparativa', icon: '📊', label: 'Comparativa' },
        ].map(a => (
          <button key={a.key} onClick={() => setActividadVista(a.key)}
            style={{ padding: '9px 18px', fontSize: 13, fontWeight: 600, borderRadius: 8, cursor: 'pointer',
              border: `1px solid ${actividadVista === a.key ? S.accent : S.border}`,
              background: actividadVista === a.key ? S.accentLight : S.surface,
              color: actividadVista === a.key ? S.accent : S.muted }}>
            {a.icon} {a.label}
          </button>
        ))}
      </div>

      {actividadVista === 'feedlot' && (<>
      <div style={{ display: 'flex', borderBottom: `1px solid ${S.border}`, marginBottom: '1.5rem' }}>
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            style={{ padding: '10px 20px', fontSize: 13, fontWeight: tab === t.key ? 600 : 500, cursor: 'pointer', color: tab === t.key ? S.accent : S.muted, background: 'transparent', border: 'none', borderBottom: tab === t.key ? `2px solid ${S.accent}` : '2px solid transparent', marginBottom: -1, fontFamily: "'IBM Plex Sans', sans-serif" }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── GDP Y CONVERSIÓN ── */}
      {tab === 'gdp' && (
        <div>
          <SectionHeader title="GDP y conversión — ESTIMADO" sub="Calculado por flujo: entradas, ventas y existencia del feedlot · no se mide animal por animal" />
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#FFF7E0', border: '1px solid #E8C25A', borderRadius: 8, padding: '8px 12px', marginBottom: '1rem', fontSize: 12, color: '#7A5A00' }}>
            <span style={{ fontWeight: 800, letterSpacing: '.05em', padding: '2px 8px', borderRadius: 4, background: '#E8C25A', color: '#fff', fontSize: 11 }}>ESTIMADO</span>
            <span>Estos números salen de cuántos animales entran, cuántos salen y con qué peso. Los datos medidos con caravana están en la pestaña <b>📏 GDP real (caravanas)</b>.</span>
          </div>
          <div style={{ fontSize: 11, color: S.muted, marginBottom: '.85rem', marginTop: -8 }}>
            La conversión usa el % de materia seca real de cada insumo (editable en Alimentación → Fórmulas de mixer → Ingredientes).
          </div>

          {/* Indicador principal: promedio de los últimos 6 meses — más estable que un solo mes,
              porque los animales que se venden un mes casi nunca son los que entraron ese mismo
              mes (el ciclo del feedlot dura varios meses), así que comparar un solo mes calendario
              da resultados con mucho ruido. Con 6 meses ese efecto se compensa. */}
          {prom6 && (
            <div style={{ background: S.accentLight, border: `2px solid ${S.accent}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: S.accent, marginBottom: '1rem' }}>📊 Indicadores — promedio últimos 6 meses (principal)</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                <Stat label="Ganancia diaria (por animal)" val={prom6.gdp ? `${prom6.gdp.toFixed(2)} kg/día` : '—'} sub="promedio del feedlot, por cabeza" color={prom6.gdp >= 1.1 ? S.green : prom6.gdp >= 0.9 ? S.amber : S.red} />
                <Stat label="Kg ganados x animal" val={prom6.gdp && prom6.permanencia ? `${Math.round(prom6.gdp * prom6.permanencia)} kg` : '—'} sub="total durante toda la estadía" color={S.green} />
                <Stat label="Permanencia" val={prom6.permanencia ? `${prom6.permanencia} días` : '—'} sub="tiempo promedio en el feedlot" />
                <Stat label="Conversión (6 meses)" val={prom6.conversion ? prom6.conversion.toFixed(2) : '—'} sub="kg materia seca / kg carne producido" color={prom6.conversion <= 7 ? S.green : prom6.conversion <= 9 ? S.amber : S.red} />
              </div>
              <div style={{ fontSize: 11, color: S.muted, marginTop: 10 }}>
                {prom3 && <>3 meses: GDP {prom3.gdp?.toFixed(3) || '—'} · Perm. {prom3.permanencia || '—'}d · Conv. {prom3.conversion?.toFixed(2) || '—'}{'  ·  '}</>}
                {prom12 && <>12 meses: GDP {prom12.gdp?.toFixed(3) || '—'} · Perm. {prom12.permanencia || '—'}d · Conv. {prom12.conversion?.toFixed(2) || '—'}</>}
              </div>
            </div>
          )}

          {/* GDP Global — metodología por movimientos mensuales */}
          {mesActual ? (
            <>
              {/* Tarjetas resumen mes actual */}
              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>Últimos 30 días — {mesActual.fechaInicio ? `${new Date(mesActual.fechaInicio).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })} al ${new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })}` : mesActual.mes} <span style={{ fontWeight: 400, color: S.muted, fontSize: 11 }}>(lectura reciente{mesActual.cabVendidas < 20 ? ` — ojo: solo ${mesActual.cabVendidas} animales vendidos, puede tener ruido` : ''}; el dato firme es el promedio de 6 meses de arriba)</span></div>
                  {Math.abs(mesActual.variacionStock) > 20 && (
                    <span style={{ fontSize: 11, padding: '3px 10px', background: S.redLight, color: S.red, borderRadius: 4, fontWeight: 600 }}>⚠ Variación stock {mesActual.variacionStock.toFixed(0)}% — resultado puede tener sesgo</span>
                  )}
                  {Math.abs(mesActual.variacionStock) > 10 && Math.abs(mesActual.variacionStock) <= 20 && (
                    <span style={{ fontSize: 11, padding: '3px 10px', background: S.amberLight, color: S.amber, borderRadius: 4, fontWeight: 600 }}>⚠ Variación stock {mesActual.variacionStock.toFixed(0)}% — precaución</span>
                  )}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 10 }}>
                  <Stat label="GDP estimado" val={mesActual.gdp ? `${mesActual.gdp.toFixed(3)} kg/d` : '—'} sub="normal" color={mesActual.gdp >= 1.1 ? S.green : mesActual.gdp >= 0.9 ? S.amber : S.red} />
                  {Math.abs(mesActual.variacionStock) > 10 && <Stat label="GDP corregido" val={mesActual.gdpCorregido ? `${mesActual.gdpCorregido.toFixed(3)} kg/d` : '—'} sub="por variación stock" color={S.purple} />}
                  <Stat label="Permanencia" val={`${Math.round(mesActual.permanencia)} días`} sub={`corregida: ${Math.round(mesActual.permanenciaCorregida)} días`} />
                  <Stat label="Conversión (30 días)" val={mesActual.conversion ? mesActual.conversion.toFixed(2) : '—'} sub="kg materia seca / kg carne producido" color={mesActual.conversion <= 7 ? S.green : mesActual.conversion <= 9 ? S.amber : S.red} />
                  <Stat label="Consumo diario (30 días)" val={consumoDiarioProm30 ? `${consumoDiarioProm30.toFixed(1)} kg/cab/d` : '—'} sub={`promedio móvil · ${diasConDatos30.length} días con datos`} color={S.accent} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                  <Stat label="Peso prom. ingreso" val={`${Math.round(mesActual.pesoProm_ingreso)} kg`} sub={`${mesActual.cabIngresadas} animales`} />
                  <Stat label="Peso prom. venta" val={`${Math.round(mesActual.pesoProm_venta)} kg`} sub={`desbastado · ${Math.round(mesActual.pesoProm_venta_vivo || 0)} kg vivo · ${mesActual.cabVendidas} animales`} />
                  <Stat label="Existencia promedio (feedlot)" val={Math.round(mesActual.existenciaPromedio)} sub={`total de cabezas · inicio: ${Math.round(mesActual.stockInicial)} → fin: ${Math.round(mesActual.stockFinal)}`} />
                  <Stat label="Ganancia por ternero" val={gananciaPromedioPorAnimal !== null ? fm(gananciaPromedioPorAnimal) : '—'} sub={animGanancia > 0 ? `esperada · compras de 60 días llevadas a ${Math.round(pesoVentaProm)} kg` : 'promedios de 60 días y 3 meses cerrados'} color={gananciaPromedioPorAnimal >= 0 ? S.green : S.red} />
                </div>
                {/* Ganancia esperada por lote de compra */}
                {gananciaEsperadaLotes.length > 0 && (
                  <div style={{ marginTop: 12, border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'auto' }}>
                    <div style={{ padding: '8px 12px', fontSize: 12, fontWeight: 600, background: S.bg }}>
                      Ganancia esperada por lote de compra <span style={{ fontWeight: 400, color: S.muted }}>· últimos 60 días · llevados a {Math.round(pesoVentaProm)} kg con GDP {gdpCiclo.toFixed(2)} kg/día · costo diario {fm(costoOperativoDiarioPorAnimal)}</span>
                    </div>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                      <thead><tr>{['Lote', 'Ingreso', 'Cab.', 'Peso ingreso', 'Costo por animal', 'Flete', 'Días necesarios', 'Alimento y estructura', 'Ganancia esperada', 'Rentab.', 'Anual'].map(h => <th key={h} style={{ padding: '6px 10px', textAlign: h === 'Lote' ? 'left' : 'right', fontSize: 10, color: S.muted, fontWeight: 600, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>)}</tr></thead>
                      <tbody>
                        {gananciaEsperadaLotes.map(g => (
                          <tr key={g.lote.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                            <td style={{ padding: '6px 10px' }}>{g.lote.procedencia || '—'} <span style={{ color: S.hint }}>{g.lote.codigo}</span></td>
                            <td style={{ padding: '6px 10px', textAlign: 'right' }}>{g.lote.fecha_ingreso ? new Date(g.lote.fecha_ingreso + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : '—'}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right' }}>{g.lote.cantidad}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{Math.round(g.pesoIng)} kg</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{fm(g.costoAnimal)}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', color: g.fleteEstimado ? S.hint : S.text }} title={g.fleteEstimado ? 'Sin flete cargado para este lote: promedio de los últimos 60 días' : 'Flete cargado para este lote'}>{fm(g.flete)}{g.fleteEstimado ? '*' : ''}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{Math.round(g.diasNec)}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{fm(g.costoMantener)}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: g.ganancia >= 0 ? S.green : S.red }}>{fm(g.ganancia)}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', color: (g.rentab || 0) >= 0 ? S.text : S.red }} title={`Ganancia ÷ inversión por animal (${fm(g.inversion)})`}>{g.rentab != null ? `${(g.rentab * 100).toFixed(1)}%` : '—'}</td>
                            <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: (g.rentabAnual || 0) >= 0 ? S.green : S.red }} title={`${(g.rentab * 100).toFixed(1)}% en ${Math.round(g.diasNec)} días, llevado a 365 días`}>{g.rentabAnual != null ? `${(g.rentabAnual * 100).toFixed(0)}%` : '—'}</td>
                          </tr>
                        ))}
                        {(() => {
                          // Promedio ponderado por plata invertida (inversión × cabezas)
                          const pesos = gananciaEsperadaLotes.filter(g => g.rentabAnual != null).map(g => ({ g, w: g.inversion * (g.lote.cantidad || 0) }))
                          const W = pesos.reduce((t, x) => t + x.w, 0)
                          if (!W) return null
                          const prom = k => pesos.reduce((t, x) => t + x.g[k] * x.w, 0) / W
                          return (
                            <tr style={{ background: S.bg }}>
                              <td colSpan={9} style={{ padding: '6px 10px', fontWeight: 600, textAlign: 'right' }}>Promedio (ponderado por plata invertida)</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{(prom('rentab') * 100).toFixed(1)}%</td>
                              <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: prom('rentabAnual') >= 0 ? S.green : S.red }}>{(prom('rentabAnual') * 100).toFixed(0)}%</td>
                            </tr>
                          )
                        })()}
                      </tbody>
                    </table>
                    <div style={{ padding: '6px 12px', fontSize: 11, color: S.muted }}>Valor de venta por animal: {fm(ingresoPromedioPorAnimalVendido)} (ventas de los últimos 60 días). La ganancia por ternero de arriba es el promedio de estos lotes, ponderado por cabezas. Flete con * = el lote no tiene flete cargado (se usa el promedio). Rentab. = ganancia ÷ (costo del animal + flete + alimento y estructura). Anual = esa rentabilidad llevada a 365 días según los días que tarda la tropa (simple, sin capitalizar): sirve para comparar tropas que salen en 90 días con las que salen en 200. No incluye costo financiero, impuestos ni amortizaciones.</div>
                  </div>
                )}
                {/* Resultado real de los últimos 3 meses cerrados */}
                {resultadoReal && (() => {
                  const r = resultadoReal
                  const $m = x => `${x < 0 ? '−' : ''}${fm(Math.abs(x))}`
                  const fila = (t, x, sub, fuerte) => (
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', borderTop: `1px solid ${S.border}`, fontSize: 13, fontWeight: fuerte ? 700 : 400 }}>
                      <span>{t}{sub && <span style={{ fontWeight: 400, color: S.hint, fontSize: 11 }}> · {sub}</span>}</span>
                      <span style={{ fontFamily: 'monospace', color: x < 0 ? S.red : S.green }}>{$m(x)}</span>
                    </div>
                  )
                  const esperado = gananciaPromedioPorAnimal != null ? gananciaPromedioPorAnimal * r.cabVend : null
                  return (
                    <div style={{ marginTop: 12, border: `1px solid ${S.border}`, borderRadius: 8, padding: '10px 14px' }}>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>Resultado real del feedlot <span style={{ fontWeight: 400, color: S.muted, fontSize: 12 }}>· últimos {r.meses} meses cerrados ({r.periodo})</span></div>
                      <div style={{ fontSize: 11, color: S.muted, marginBottom: 6 }}>Lo que efectivamente pasó, no una proyección. Sin impuestos ni costo financiero.</div>
                      {fila('Ventas netas', r.ventasNetas, `${r.cabVend} animales`)}
                      {fila('Compras de hacienda', -r.compras, `${r.cabComp} animales`)}
                      {fila('Fletes', -r.fletesP)}
                      {fila('Alimento', -r.alim)}
                      {fila('Sanidad', -r.sanidad)}
                      {fila('Sueldos', -r.mo)}
                      {fila('Gastos generales', -r.gastos)}
                      {r.amort > 0 && fila('Amortización de máquinas y equipos', -r.amort, 'según Activos (valor de reposición USD al dólar de hoy, si está cargado)')}
                      {fila('Cambio en la hacienda de los corrales', r.varHacienda, `${Math.round(r.stockIni)} → ${Math.round(r.stockFin)} cab.${r.muertesP ? ` (${r.muertesP} muerte${r.muertesP !== 1 ? 's' : ''})` : ''} × ${fm(r.valorCab)} (reposición)`)}
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '8px 0 2px', borderTop: `2px solid ${S.text}`, fontSize: 15, fontWeight: 700 }}>
                        <span>Resultado del período</span>
                        <span style={{ fontFamily: 'monospace', color: r.resultado < 0 ? S.red : S.green }}>{$m(r.resultado)} <span style={{ fontSize: 12, fontWeight: 400, color: S.muted }}>· {$m(r.resultado / r.meses)} por mes{r.cabVend ? ` · ${$m(r.resultado / r.cabVend)} por animal vendido` : ''}</span></span>
                      </div>
                      {esperado != null && (
                        <div style={{ fontSize: 12, color: S.muted, marginTop: 6 }}>
                          Para comparar: con la ganancia esperada de hoy ({$m(gananciaPromedioPorAnimal)} por animal), esos {r.cabVend} animales vendidos darían {$m(esperado)}.
                          {Math.abs(r.resultado) < Math.abs(r.varHacienda) && r.varHacienda > 0 ? ' Ojo: buena parte del resultado es hacienda de más en los corrales, no plata en caja.' : ''}
                        </div>
                      )}
                    </div>
                  )
                })()}
              </div>

              {/* Promedios móviles */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: '1.5rem' }}>
                {[
                  { label: 'Prom. móvil 3 meses', data: prom3 },
                  { label: 'Prom. móvil 6 meses', data: prom6 },
                  { label: 'Prom. móvil 12 meses ★', data: prom12 },
                ].map(({ label, data }) => (
                  <div key={label} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem' }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: 10 }}>{label}</div>
                    {data ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 12, color: S.muted }}>GDP</span>
                          <span style={{ fontSize: 14, fontWeight: 700, fontFamily: 'monospace', color: data.gdp >= 1.1 ? S.green : data.gdp >= 0.9 ? S.amber : S.red }}>{data.gdp.toFixed(3)} kg/d</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 12, color: S.muted }}>Conversión</span>
                          <span style={{ fontSize: 14, fontWeight: 700, fontFamily: 'monospace', color: data.conversion <= 7 ? S.green : data.conversion <= 9 ? S.amber : S.red }}>{data.conversion ? data.conversion.toFixed(2) : '—'}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 12, color: S.muted }}>Permanencia</span>
                          <span style={{ fontSize: 14, fontWeight: 700, fontFamily: 'monospace' }}>{data.permanencia} días</span>
                        </div>
                      </div>
                    ) : <div style={{ fontSize: 13, color: S.hint }}>Sin datos suficientes</div>}
                  </div>
                ))}
              </div>

              {/* Tabla historial mensual */}
              {mesesGDP.length > 1 && (
                <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: '1rem' }}>Historial mensual</div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                      <thead>
                        <tr style={{ background: S.bg }}>
                          {['Mes', 'Exist. prom.', 'Ingr.', 'Vend.', 'Muertes', 'P. ingreso', 'P. venta', 'Permanencia', 'GDP', 'GDP corr.', 'Conversión', 'Var. existencia', 'Ajustes', 'Sin explicar'].map(h => (
                            <th key={h} style={{ padding: '7px 10px', textAlign: 'right', fontSize: 10, fontWeight: 600, color: S.muted, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {[...mesesGDP].reverse().map((m, i) => {
                          // Mes en curso: se muestran ingresos, ventas y pesos, pero
                          // no GDP / permanencia / conversión, que con pocos días no
                          // tienen sentido (están en "Últimos 30 días").
                          const hoyR = new Date()
                          const enCurso = m.fechaInicio && new Date(m.fechaInicio).getMonth() === hoyR.getMonth() && new Date(m.fechaInicio).getFullYear() === hoyR.getFullYear()
                          const enCursoTxt = <span style={{ color: S.hint, fontSize: 11, fontStyle: 'italic' }}>en curso</span>
                          return (
                          <tr key={i} style={{ borderBottom: `1px solid ${S.border}`, background: enCurso ? S.bg : 'transparent' }}>
                            <td style={{ padding: '7px 10px', fontWeight: 600 }}>{m.mes}{enCurso && <span style={{ fontWeight: 400, color: S.hint, fontSize: 11 }}> · en curso</span>}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{Math.round(m.existenciaPromedio)}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{m.cabIngresadas}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{m.cabVendidas}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', color: m.cabMuertes ? S.red : S.hint }}>{m.cabMuertes || '—'}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{Math.round(m.pesoProm_ingreso)} kg</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{Math.round(m.pesoProm_venta)} kg</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{enCurso ? enCursoTxt : `${Math.round(m.permanencia)} d`}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: m.gdp >= 1.1 ? S.green : m.gdp >= 0.9 ? S.amber : S.red }}>{enCurso ? enCursoTxt : m.gdp?.toFixed(3)}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', color: S.purple }}>{!enCurso && Math.abs(m.variacionStock) > 10 ? m.gdpCorregido?.toFixed(3) : '—'}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', color: m.conversion <= 7 ? S.green : m.conversion <= 9 ? S.amber : S.red }}>{enCurso ? enCursoTxt : (m.conversion?.toFixed(2) || '—')}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }} title="Cuánto subió o bajó la existencia en el mes (por compras y ventas: no es un error)">{enCurso ? enCursoTxt : `${m.variacionStock > 0 ? '+' : ''}${m.variacionStock.toFixed(0)}%`}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', color: m.cabAjusteConteo ? S.purple : S.hint }} title="Ajustes por conteo físico y correcciones de datos (errores del sistema) del mes">{enCurso ? enCursoTxt : (m.cabAjusteConteo ? `${m.cabAjusteConteo > 0 ? '+' : ''}${m.cabAjusteConteo}` : '—')}</td>
                            <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: enCurso || m.cabSinExplicar == null ? S.hint : Math.abs(m.cabSinExplicar) > Math.max(5, m.existenciaPromedio * 0.02) ? S.red : Math.abs(m.cabSinExplicar) > 2 ? S.amber : S.green }} title="Cabezas que no cierran: final − (inicio + ingresadas − vendidas − muertes ± ajustes por conteo). Debería ser 0: si no, hay algo sin registrar.">{enCurso ? enCursoTxt : (m.cabSinExplicar == null ? '—' : `${m.cabSinExplicar > 0 ? '+' : ''}${m.cabSinExplicar} cab`)}</td>
                          </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div style={{ background: S.amberLight, border: `1px solid #EF9F27`, borderRadius: 8, padding: '1rem', marginBottom: '1.5rem', fontSize: 13, color: S.amber }}>
              ⚠ Sin datos suficientes — se necesitan ingresos y ventas en el mismo mes para calcular GDP.
            </div>
          )}

          {corralesConGDP.length === 0 ? null : (
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Detalle por corral</div>
              <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: S.bg }}>
                      {['Corral', 'Rol', 'Animales', 'Peso ingreso', 'Peso actual', 'GDP kg/d', 'Días engorde', 'Días para 400kg', 'Estado'].map(h => (
                        <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {corralesActivos.filter(c => gdpPorCorral[c.numero]).map(c => {
                      const g = gdpPorCorral[c.numero]
                      const gdpColor = g.gdp ? (g.gdp >= 1.1 ? S.green : g.gdp >= 0.9 ? S.amber : S.red) : S.hint
                      const diasVenta = g.gdp && g.pesoActual < 400 ? Math.ceil((400 - g.pesoActual) / g.gdp) : g.pesoActual >= 400 ? 0 : null
                      let estado, estadoColor, estadoBg
                      if (g.pesoActual >= 400) { estado = 'Listo ★'; estadoColor = S.green; estadoBg = S.greenLight }
                      else if (diasVenta !== null && diasVenta <= 30) { estado = 'Pronto'; estadoColor = S.green; estadoBg = S.greenLight }
                      else if (diasVenta !== null && diasVenta <= 60) { estado = 'En curso'; estadoColor = S.accent; estadoBg = S.accentLight }
                      else { estado = 'Largo plazo'; estadoColor = S.muted; estadoBg = S.bg }
                      return (
                        <tr key={c.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                          <td style={{ padding: '10px 12px', fontWeight: 600, fontFamily: 'monospace' }}>C-{c.numero}</td>
                          <td style={{ padding: '10px 12px', fontSize: 12, color: S.muted }}>{c.rol === 'clasificado' && c.sub ? `Rango ${c.sub}` : c.rol}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{c.animales || 0}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: S.muted }}>{Math.round(g.pesoIngreso)} kg</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontWeight: 600 }}>{Math.round(g.pesoActual)} kg</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontWeight: 600, color: gdpColor }}>{g.gdp ? g.gdp.toFixed(2) : '—'}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: S.muted }}>{g.diasEngorde > 0 ? g.diasEngorde + ' días' : '—'}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: diasVenta === 0 ? S.green : S.text }}>{diasVenta === 0 ? 'Listo' : diasVenta !== null ? diasVenta + ' días' : '—'}</td>
                          <td style={{ padding: '10px 12px' }}>
                            <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 5, fontSize: 11, fontWeight: 600, background: estadoBg, color: estadoColor }}>{estado}</span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Barra visual de GDP */}
              <div style={{ marginTop: '1.5rem' }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: '.75rem' }}>GDP comparativo por corral</div>
                {corralesActivos.filter(c => gdpPorCorral[c.numero]?.gdp).sort((a, b) => (gdpPorCorral[b.numero]?.gdp || 0) - (gdpPorCorral[a.numero]?.gdp || 0)).map(c => {
                  const g = gdpPorCorral[c.numero]
                  const maxGDP = Math.max(...corralesActivos.filter(x => gdpPorCorral[x.numero]?.gdp).map(x => gdpPorCorral[x.numero].gdp), 1.5)
                  const pct = Math.round(g.gdp / maxGDP * 100)
                  const color = g.gdp >= 1.1 ? S.green : g.gdp >= 0.9 ? S.amber : S.red
                  return (
                    <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                      <div style={{ fontSize: 12, color: S.muted, minWidth: 60, textAlign: 'right', fontFamily: 'monospace' }}>C-{c.numero}</div>
                      <div style={{ flex: 1, height: 10, background: S.bg, borderRadius: 5, overflow: 'hidden', border: `1px solid ${S.border}` }}>
                        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 4, background: color, transition: 'width .5s ease' }} />
                      </div>
                      <div style={{ fontSize: 12, fontFamily: 'monospace', fontWeight: 600, color, minWidth: 60 }}>{g.gdp.toFixed(2)} kg/d</div>
                      <div style={{ fontSize: 11, color: S.hint, minWidth: 80 }}>{c.animales || 0} animales</div>
                    </div>
                  )
                })}
                <div style={{ display: 'flex', gap: 12, marginTop: 8, fontSize: 11, color: S.muted }}>
                  <span><span style={{ display: 'inline-block', width: 10, height: 4, background: S.green, borderRadius: 2, marginRight: 4, verticalAlign: 'middle' }} />GDP ≥ 1,1 kg/d</span>
                  <span><span style={{ display: 'inline-block', width: 10, height: 4, background: S.amber, borderRadius: 2, marginRight: 4, verticalAlign: 'middle' }} />0,9 – 1,1 kg/d</span>
                  <span><span style={{ display: 'inline-block', width: 10, height: 4, background: S.red, borderRadius: 2, marginRight: 4, verticalAlign: 'middle' }} />menor a 0,9 kg/d</span>
                </div>
              </div>
            </div>
          )}

          {/* Mortalidad anual */}
          {(() => {
            const anioActual = new Date().getFullYear()
            const anioAnterior = anioActual - 1
            const existenciaActualM = corrales.reduce((s, c) => s + (c.animales || 0), 0)
            const calcAnio = (anio) => {
              const delAnio = mortalidad.filter(m => m.fecha && !/consumo propio/i.test(m.causa || '') && new Date(m.fecha + 'T12:00:00').getFullYear() === anio)
              const total = delAnio.reduce((s, m) => s + (m.cantidad || 0), 0)
              // Mismo criterio que ya se usa en Sanidad: % sobre la población que
              // pudo haber estado expuesta (existencia actual + las que murieron)
              const pct = (existenciaActualM + total) > 0 ? (total / (existenciaActualM + total)) * 100 : 0
              const porCausa = {}
              delAnio.forEach(m => { if (m.causa) porCausa[m.causa] = (porCausa[m.causa] || 0) + (m.cantidad || 0) })
              const causaPrincipal = Object.entries(porCausa).sort((a, b) => b[1] - a[1])[0]
              return { total, pct, causaPrincipal }
            }
            const actual = calcAnio(anioActual)
            const anterior = calcAnio(anioAnterior)
            return (
              <div style={{ marginTop: '2rem' }}>
                <SectionHeader title="Mortalidad" sub={`Índice anual · ${anioActual}`} />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                  <Stat label={`Muertes ${anioActual}`} val={actual.total} color={S.red} />
                  <Stat label="Índice de mortalidad" val={`${actual.pct.toFixed(2)}%`} sub="sobre la existencia actual + muertes" color={actual.pct > 2 ? S.red : actual.pct > 1 ? S.amber : S.green} />
                  <Stat label="Causa principal" val={actual.causaPrincipal?.[0] || '—'} sub={actual.causaPrincipal ? `${actual.causaPrincipal[1]} casos` : ''} />
                  <Stat label={`Año anterior (${anioAnterior})`} val={anterior.total ? `${anterior.total} · ${anterior.pct.toFixed(2)}%` : '—'} sub="para comparar" />
                </div>
                <div style={{ fontSize: 11, color: S.muted, marginTop: 10 }}>
                  El índice de mortalidad es anual (no tiene mucho sentido verlo mes a mes, dado el volumen bajo de casos) — compara cuántos animales murieron en el año contra la población total expuesta (existencia actual + las que murieron).
                </div>
              </div>
            )
          })()}
        </div>
      )}

      {/* ── COSTOS ── */}
      {tab === 'costos' && (
        <div>
          <SectionHeader title="Costos de producción" sub="Alimentación · últimos 30 días con precios de referencia cargados" />

          {/* Precio por kg de cada dieta */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.25rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Precio por kg MF de cada dieta</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              {['acostumbramiento', 'recria', 'terminacion'].map(etapa => (
                <div key={etapa} style={{ border: `1px solid ${S.border}`, borderRadius: 8, padding: '.9rem' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: S.text, textTransform: 'capitalize', marginBottom: 8 }}>{etapa}</div>
                  {['seco', 'humedo'].map(dieta => {
                    const d = precioPorDieta[`${dieta}_${etapa}`]
                    return (
                      <div key={dieta} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '3px 0' }}>
                        <span style={{ color: S.muted, textTransform: 'capitalize' }}>{dieta}</span>
                        <span style={{ fontFamily: 'monospace', fontWeight: 600, color: d?.precio ? (d.completo ? S.text : S.amber) : S.hint }}>
                          {d?.precio ? `${fm(d.precio)}/kg${!d.completo ? ' *' : ''}` : '—'}
                        </span>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
            <div style={{ fontSize: 11, color: S.hint, marginTop: 10 }}>
              Calculado con la fórmula real de cada dieta (% de cada ingrediente) y el precio de referencia de cada insumo en Insumos.
              {' * '}= a algún ingrediente de esa dieta todavía le falta precio de referencia, así que el número es aproximado.
            </div>
          </div>

          {/* Resumen global */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.5rem' }}>
            {(() => {
              const totalCostoAlim = Object.values(costoAlimPorCorral).reduce((s, c) => s + c.totalCosto, 0)
              const totalKgAlim = Object.values(costoAlimPorCorral).reduce((s, c) => s + c.totalKg, 0)
              const diasMedidos = Object.values(costoAlimPorCorral).reduce((s, c) => s + c.dias.size, 0)
              const costoPorAnimal = totalAnimales > 0 && totalCostoAlim > 0 ? totalCostoAlim / totalAnimales : null
              // Ganancia diaria: se prioriza la estimada por movimientos (no depende
              // de repesar los mismos animales) — la de pesadas queda de respaldo.
              const gdpParaCosto = gdpEstimado || gdpGlobal
              const costoPorKgProd = gdpParaCosto && costoPorAnimal ? costoPorAnimal / gdpParaCosto : null
              return [
                { label: 'Costo alim. total (30d)', val: totalCostoAlim > 0 ? fm(totalCostoAlim) : '—', sub: precioPromAlim ? `${fm(precioPromAlim)}/kg prom. ponderado` : 'sin precio de referencia en stock' },
                { label: 'Costo por animal/día', val: costoPorAnimal ? fm(costoPorAnimal / 30) : '—', sub: 'promedio últimos 30 días' },
                { label: 'Kg alimento total', val: totalKgAlim > 0 ? totalKgAlim.toLocaleString('es-AR') + ' kg' : '—', sub: 'últimos 30 días' },
                { label: 'Costo por kg producido', val: costoPorKgProd ? fm(costoPorKgProd) : '—', sub: gdpParaCosto ? `costo alim. / ${gdpParaCosto.toFixed(2)} kg/d ganados` : 'sin ganancia diaria calculable todavía' },
              ]
            })().map((m, i) => <Stat key={i} {...m} />)}
          </div>

          {/* Detalle por corral */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.25rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Costo por corral — últimos 30 días</div>
            {Object.keys(costoAlimPorCorral).length === 0 ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>
                No hay raciones confirmadas con precios de referencia en los últimos 30 días.
              </div>
            ) : (
              <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: S.bg }}>
                      {['Corral', 'Animales', 'Días con datos', 'Costo total', 'Costo/día', 'Costo/animal/día', 'Kg consumidos', 'Costo/kg prod.'].map(h => (
                        <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(costoAlimPorCorral).sort((a, b) => parseInt(a[0]) - parseInt(b[0])).map(([num, datos]) => {
                      const corral = corrales.find(c => c.numero === num)
                      const animales = corral?.animales || 0
                      const diasCount = datos.dias.size
                      const costoDia = diasCount > 0 ? datos.totalCosto / diasCount : 0
                      const costoAnimalDia = animales > 0 && costoDia > 0 ? costoDia / animales : null
                      const gdp = gdpPorCorral[num]?.gdp || gdpEstimado
                      const costoKgProd = costoAnimalDia && gdp ? costoAnimalDia / gdp : null
                      return (
                        <tr key={num} style={{ borderBottom: `1px solid ${S.border}` }}>
                          <td style={{ padding: '10px 12px', fontWeight: 600, fontFamily: 'monospace' }}>C-{num}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{animales}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: S.muted }}>{diasCount}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontWeight: 600 }}>{fm(datos.totalCosto)}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{fm(costoDia)}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: S.accent }}>{costoAnimalDia ? fm(costoAnimalDia) : '—'}</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: S.muted }}>{Math.round(datos.totalKg).toLocaleString('es-AR')} kg</td>
                          <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: costoKgProd ? S.purple : S.hint, fontWeight: costoKgProd ? 600 : 400 }}>
                            {costoKgProd ? fm(costoKgProd) : '—'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Precios de referencia de insumos */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Precios de referencia de insumos</div>
            <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: S.bg }}>
                    {['Insumo', 'Stock actual', `Precio ref. ${simb}/kg`, 'Última actualización'].map(h => (
                      <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {stock.map(s => (
                    <tr key={s.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                      <td style={{ padding: '10px 12px', fontWeight: 600 }}>{s.insumo}</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{s.cantidad_kg?.toLocaleString('es-AR')} kg</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontWeight: 600, color: s.precio_referencia ? S.green : S.hint }}>
                        {s.precio_referencia ? fm(s.precio_referencia) : '—'}
                      </td>
                      <td style={{ padding: '10px 12px', fontSize: 12, color: S.muted }}>
                        {s.precio_referencia_actualizado_en ? new Date(s.precio_referencia_actualizado_en).toLocaleDateString('es-AR') : '—'}
                      </td>
                    </tr>
                  ))}
                  {stock.length === 0 && (
                    <tr><td colSpan={4} style={{ padding: '2rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>No hay insumos registrados.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── RENTABILIDAD ── */}
      {tab === 'rentabilidad' && (
        <div>
          <SectionHeader title="Rentabilidad" sub="Análisis económico de ventas realizadas" />

          {/* Índice de rentabilidad — toda la inversión vs todo el ingreso */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>
              Índice de rentabilidad — {anioLabel}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.25rem' }}>
              <Stat label={`Ingreso ${anioLabel}`} val={rentabilidadAnual.ingreso > 0 ? fM(rentabilidadAnual.ingreso, 1) : '—'} color={S.green} />
              <Stat label={`Inversión total ${anioLabel}`} val={rentabilidadAnual.costoTotal > 0 ? fM(rentabilidadAnual.costoTotal, 1) : '—'} sub="hacienda + alimentación + sanidad + mano de obra + gastos + amortización" />
              <Stat label="Resultado" val={rentabilidadAnual.costoTotal > 0 ? fM(rentabilidadAnual.resultado, 1) : '—'} color={rentabilidadAnual.resultado >= 0 ? S.green : S.red} />
              <Stat label="Índice de rentabilidad anual" val={indiceAnual !== null ? `${indiceAnual.toFixed(1)}%` : '—'} sub="resultado / inversión total del año en curso" color={indiceAnual !== null ? (indiceAnual >= 0 ? S.green : S.red) : S.hint} />
            </div>
            <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem' }}>
              Compara, mes a mes, todo lo que entró (ventas) contra todo lo que salió (compra de hacienda, alimentación, sanidad, mano de obra y gastos generales del feedlot).
              La mano de obra cuenta entero para el personal asignado a Feedlot, y un tercio para el personal "General" (se reparte entre Feedlot, Agricultura y Servicios).
              La amortización de maquinaria ({fM(rentabilidadAnual.costoAmortizacion, 1)} en {anioLabel}) se suma solo al total anual de arriba, no a la tabla mes a mes de abajo.
              Las cuotas de crédito pagadas ({fM(rentabilidadAnual.costoCreditos, 1)} en {anioLabel}) son solo un dato: no se restan, porque lo que se financió (máquinas, terneros, insumos) ya está contado como costo.
            </div>
            {rentabilidadMensual.length === 0 ? (
              <div style={{ padding: '1.5rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>Sin datos suficientes todavía.</div>
            ) : (
              <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: S.bg }}>
                      {['Mes', 'Ingreso (ventas)', 'Compra hacienda', 'Alimentación', 'Sanidad', 'Mano de obra', 'Gastos generales', 'Inversión total', 'Resultado', 'Índice'].map(h => (
                        <th key={h} style={{ padding: '9px 12px', textAlign: h === 'Mes' ? 'left' : 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rentabilidadMensual.map(m => (
                      <tr key={m.mes} style={{ borderBottom: `1px solid ${S.border}`, opacity: esCargaParcial(m.mes) ? 0.45 : 1 }} title={esCargaParcial(m.mes) ? 'Mes con carga parcial de datos: no entra en el resultado anual' : undefined}>
                        <td style={{ padding: '9px 12px', fontWeight: 600, fontFamily: 'monospace' }}>
                          {new Date(m.mes + '-01T12:00:00').toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })}
                        </td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.green }}>{m.ingreso > 0 ? fM(m.ingreso, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{m.costoHacienda > 0 ? fM(m.costoHacienda, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{m.costoAlim > 0 ? fM(m.costoAlim, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{m.costoSanidad > 0 ? fM(m.costoSanidad, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{m.costoManoObra > 0 ? fM(m.costoManoObra, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{m.costoGastos > 0 ? fM(m.costoGastos, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{m.costoTotal > 0 ? fM(m.costoTotal, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: m.resultado >= 0 ? S.green : S.red }}>{m.costoTotal > 0 || m.ingreso > 0 ? fM(m.resultado, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: m.indice !== null ? (m.indice >= 0 ? S.green : S.red) : S.hint }}>{m.indice !== null ? `${m.indice.toFixed(1)}%` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Ganancia promedio por animal — flujo 30/60 días */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>
              💰 Ganancia promedio por animal
            </div>
            <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem' }}>
              Se mide como flujo continuo, comparando precio de reposición contra precio de venta — no lote por lote,
              porque en un feedlot con varios lotes engordando a la vez, tratar de emparejar "esta compra con esta
              venta" no refleja bien la realidad (ver la tabla de abajo, que muestra por qué). Ingreso promedio por
              animal vendido (últimos 60 días) menos costo promedio por animal comprado (últimos 60 días) menos costo
              operativo del ciclo completo: costo por animal por día × permanencia promedio en el feedlot. El costo
              por día suma alimentación y sanidad (consumo real de los últimos 60 días) y mano de obra y gastos
              (últimos 3 meses cerrados, para que un sueldo o un gasto grande no hagan saltar el número). Se cuentan
              solo días completos, hasta ayer: el valor cambia de a poco, no durante el día.
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.25rem' }}>
              <Stat label="Ganancia promedio por animal" val={gananciaPromedioPorAnimal !== null ? fm(gananciaPromedioPorAnimal) : '—'}
                sub="ingreso − compra − operativo" color={gananciaPromedioPorAnimal >= 0 ? S.green : S.red} />
              <Stat label="Ingreso / animal vendido" val={ingresoPromedioPorAnimalVendido !== null ? fm(ingresoPromedioPorAnimalVendido) : '—'}
                sub={`${totalAnimVendidosV} animales · últimos 60 días`} color={S.green} />
              <Stat label="Costo / animal comprado" val={costoPromedioPorAnimalComprado !== null ? fm(costoPromedioPorAnimalComprado) : '—'}
                sub={`${totalAnimCompradosV} animales · últimos 60 días`} />
              <Stat label="Costo operativo / animal" val={costoOperativoCicloCompleto !== null ? fm(costoOperativoCicloCompleto) : '—'}
                sub={permanenciaEstable ? `${Math.round(permanenciaEstable)} días promedio en el feedlot × ${costoOperativoDiarioPorAnimal ? fm(costoOperativoDiarioPorAnimal) : '—'}/día` : 'falta permanencia promedio'} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8, marginBottom: '1.25rem', padding: '10px 12px', background: S.bg, borderRadius: 8, fontSize: 11 }}>
              <div><div style={{ color: S.hint, textTransform: 'uppercase', marginBottom: 3 }}>Alimentación (60d)</div><div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{fm(costoAlimV)}</div></div>
              <div><div style={{ color: S.hint, textTransform: 'uppercase', marginBottom: 3 }}>Sanidad (60d)</div><div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{fm(costoSanidadV)}</div></div>
              <div><div style={{ color: S.hint, textTransform: 'uppercase', marginBottom: 3 }}>Mano de obra ({periodoFijos})</div><div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{fm(costoManoObraMeses)}</div></div>
              <div><div style={{ color: S.hint, textTransform: 'uppercase', marginBottom: 3 }}>Gastos ({periodoFijos})</div><div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{fm(costoGastosMeses)}</div></div>
              <div><div style={{ color: S.hint, textTransform: 'uppercase', marginBottom: 3 }}>Existencia prom. (60d)</div><div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{existenciaPromV !== null ? Math.round(existenciaPromV) : '—'} anim.</div></div>
            </div>
            {gananciaMensual.length > 1 && (() => {
              const maxAbs = Math.max(...gananciaMensual.map(m => Math.abs(m.ganancia)), 1)
              return (
                <div style={{ marginTop: '.5rem' }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: '.75rem' }}>Ganancia promedio por animal — mes a mes</div>
                  {gananciaMensual.map(m => {
                    const pct = Math.round(Math.abs(m.ganancia) / maxAbs * 100)
                    const esNeg = m.ganancia < 0
                    return (
                      <div key={m.mes} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                        <div style={{ fontSize: 12, color: S.muted, minWidth: 60, textAlign: 'right', fontFamily: 'monospace' }}>{m.mes}</div>
                        <div style={{ flex: 1, height: 10, background: S.bg, borderRadius: 5, overflow: 'hidden', border: `1px solid ${S.border}` }}>
                          <div style={{ width: `${pct}%`, height: '100%', borderRadius: 4, background: esNeg ? S.red : S.green, transition: 'width .5s ease' }} />
                        </div>
                        <div style={{ fontSize: 12, fontFamily: 'monospace', fontWeight: 700, color: esNeg ? S.red : S.green, minWidth: 100, textAlign: 'right' }}>{fm(m.ganancia)}</div>
                      </div>
                    )
                  })}
                  <div style={{ fontSize: 10, color: S.hint, marginTop: 6 }}>Mismo método que la tarjeta de arriba, calculado mes a mes en vez de con la ventana móvil de 30/60 días.</div>
                </div>
              )
            })()}
          </div>

          {/* Costo de producir un kilo vs precio de venta, por rango de peso */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>
              ⚖️ Costo de producir un kilo vs precio de venta, por peso
            </div>
            <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem' }}>
              Para ver hasta qué peso conviene seguir engordando un animal: mientras el precio de venta de ese rango
              esté por encima del costo de producir el kilo, cada kilo extra todavía deja margen. Costo de producir
              un kilo: {costoPorKgProducido !== null ? fm(costoPorKgProducido) : '—'}
              (costo operativo diario ÷ ganancia diaria de peso actual).
            </div>
            {preciosPorBanda.every(b => b.cabTot === 0) ? (
              <div style={{ padding: '1rem', textAlign: 'center', color: S.hint, fontSize: 12 }}>Sin ventas en los últimos 30 días para comparar por rango de peso.</div>
            ) : (
              <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: S.bg }}>
                      {['Rango de peso', 'Animales', `${simb}/kg venta (real)`, 'Costo de producir 1 kg', 'Margen por kg'].map(h => (
                        <th key={h} style={{ padding: '9px 12px', textAlign: h === 'Rango de peso' ? 'left' : 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preciosPorBanda.filter(b => b.cabTot > 0).map(b => (
                      <tr key={b.label} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <td style={{ padding: '9px 12px', fontWeight: 600 }}>{b.label}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{b.cabTot}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.green }}>{fm(b.precioKg)}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{costoPorKgProducido !== null ? fm(costoPorKgProducido) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: b.margenKg >= 0 ? S.green : S.red }}>{b.margenKg !== null ? `${b.margenKg >= 0 ? '+' : ''}${fm(b.margenKg)}` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ padding: '8px 12px', fontSize: 10, color: S.hint, borderTop: `1px solid ${S.border}` }}>
                  Con pocas ventas en un rango, el $/kg de esa fila puede no ser representativo — mirá también la cantidad de animales antes de sacar conclusiones.
                </div>
              </div>
            )}
          </div>

          {/* Ganancia neta por animal — ciclo completo (compra → venta), FIFO — referencia */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>
              📋 Detalle por lote (FIFO) — referencia, no usar como ganancia real
            </div>
            <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem' }}>
              Lo que deja cada lote comprado, de punta a punta, emparejando cada compra con las ventas más cercanas en
              el tiempo (FIFO — el lote más viejo se considera el primero en venderse). En este feedlot da ciclos de
              compra→venta de apenas días o pocas semanas — imposible para un engorde real — porque hay varios lotes
              engordando a la vez y se vende del que está más terminado, no necesariamente del más viejo. Se deja acá
              solo para ver el detalle de cada compra, no como medida de ganancia real (para eso, mirá la tarjeta de arriba).
            </div>
            <div style={{ marginBottom: '1.25rem' }}>
              <Stat label="Ganancia promedio por animal (FIFO)" val={gananciaPromedioPorAnimalFIFO !== null ? fm(gananciaPromedioPorAnimalFIFO) : '—'}
                sub={`${lotesCompletos.length} lote${lotesCompletos.length !== 1 ? 's' : ''} con ciclo completo — no confiable, ver nota arriba`} color={S.hint} />
            </div>
            {gananciaPorLote.length === 0 ? (
              <div style={{ padding: '1.5rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>Sin lotes de compra cargados todavía.</div>
            ) : (
              <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: S.bg }}>
                      {['Ingreso', 'Cab.', 'Días', 'Compra', 'Costo oper.', 'Venta', 'Ganancia neta', `${simb}/animal`, 'Estado'].map(h => (
                        <th key={h} style={{ padding: '9px 12px', textAlign: h === 'Ingreso' ? 'left' : 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {gananciaPorLote.map(l => (
                      <tr key={l.id} style={{ borderBottom: `1px solid ${S.border}`, opacity: l.cicloCompleto ? 1 : 0.6 }}>
                        <td style={{ padding: '9px 12px', fontFamily: 'monospace' }}>{new Date(l.fechaIngreso + 'T12:00:00').toLocaleDateString('es-AR')}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{l.cantidad}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{l.dias}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{fM(l.costoCompra, 2)}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{fM(l.costoOperativo, 2)}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.green }}>{l.ingresoVenta > 0 ? fM(l.ingresoVenta, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: l.gananciaNeta >= 0 ? S.green : S.red }}>{l.cicloCompleto ? fM(l.gananciaNeta, 2) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: l.gananciaPorAnimal >= 0 ? S.green : S.red }}>{l.cicloCompleto && l.gananciaPorAnimal !== null ? fm(l.gananciaPorAnimal) : '—'}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'right', fontSize: 11 }}>{l.cicloCompleto ? '✓ Completo' : `${l.cantidadVendida}/${l.cantidad} vendidos`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Resumen */}
          {(() => {
            const ventasConDatos = rentabilidadVentas.filter(v => v.total && v.costoCompra)
            const totalIngreso = ventas.reduce((s, v) => s + (v.total || 0), 0)
            const totalCostoComp = lotes.reduce((s, l) => s + ((l.kg_bascula || 0) * (l.precio_compra || 0)), 0)
            const margenBruto = totalIngreso - totalCostoComp
            const margenPct = totalCostoComp > 0 ? (margenBruto / totalCostoComp * 100) : null
            const totalAnimVendidos = ventas.reduce((s, v) => s + (v.cantidad || 0), 0)
            const precioPromVenta = (() => {
      const ventasConPrecioReal = ventas.filter(v => v.kg_neto && (v.monto_facturado || v.monto_negro))
      if (ventasConPrecioReal.length === 0) return ventas.filter(v => v.precio_kg).length > 0
        ? Math.round(ventas.filter(v => v.precio_kg).reduce((s, v) => s + v.precio_kg, 0) / ventas.filter(v => v.precio_kg).length)
        : null
      const totalNeto = ventasConPrecioReal.reduce((s, v) => s + ((v.monto_facturado||0) + (v.monto_negro||0) - (v.descuento_monto||0)), 0)
      const totalKg = ventasConPrecioReal.reduce((s, v) => s + (v.kg_neto||0), 0)
      return totalKg > 0 ? Math.round(totalNeto / totalKg) : null
    })()
            const precioPromCompra = lotes.filter(l => l.precio_compra).length > 0
              ? lotes.filter(l => l.precio_compra).reduce((s, l) => s + l.precio_compra, 0) / lotes.filter(l => l.precio_compra).length
              : null
            return (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.5rem' }}>
                <Stat label="Ingreso total ventas" val={totalIngreso > 0 ? fM(totalIngreso, 1) : '—'} sub={`${ventas.length} ventas · ${totalAnimVendidos} animales`} color={S.green} />
                <Stat label="Costo total compras" val={totalCostoComp > 0 ? fM(totalCostoComp, 1) : '—'} sub={`${lotes.length} lotes ingresados`} />
                <Stat label="Margen bruto" val={totalIngreso > 0 && totalCostoComp > 0 ? fM(margenBruto, 1) : '—'} sub={margenPct ? `${margenPct.toFixed(1)}% sobre costo` : 'sin datos suficientes'} color={margenBruto > 0 ? S.green : S.red} />
                <Stat label="Spread precio" val={precioPromVenta && precioPromCompra ? `${fm(precioPromVenta - precioPromCompra)}/kg` : '—'} sub={`compra ${fm(precioPromCompra || 0)} · venta ${fm(precioPromVenta || 0)}`} color={S.accent} />
              </div>
            )
          })()}

          {/* Historial de ventas */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.25rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 4 }}>Detalle por venta</div>
            <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem' }}>
              No muestra costo de compra ni margen por venta individual — no hay forma confiable de saber de qué lote
              de compra viene cada venta puntual (los corrales mezclan animales de distintos lotes con el tiempo).
              Para ver la ganancia real, con el costo de compra correspondiente, mirá el cuadro de "Ganancia neta por
              animal — ciclo completo" más arriba.
            </div>
            <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: S.bg }}>
                    {['Fecha', 'Corral', 'Animales', 'Kg netos', 'Precio venta', 'Total venta'].map(h => (
                      <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ventas.length === 0 && (
                    <tr><td colSpan={6} style={{ padding: '2rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>No hay ventas registradas.</td></tr>
                  )}
                  {rentabilidadVentas.map(v => (
                    <tr key={v.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 12 }}>{new Date(v.creado_en).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>
                      <td style={{ padding: '10px 12px' }}>C-{v.corrales?.numero || v.corral_id}</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{v.cantidad}</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{v.kg_neto?.toLocaleString('es-AR')} kg</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{(() => {
                        if (v.kg_neto && (v.monto_facturado || v.monto_negro)) {
                          return fm(((v.monto_facturado||0) + (v.monto_negro||0) - (v.descuento_monto||0)) / v.kg_neto)
                        }
                        return v.precio_kg ? fm(v.precio_kg) : <span style={{ color: S.amber, fontSize: 11 }}>Pendiente</span>
                      })()}</td>
                      <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontWeight: 600, color: v.total ? S.green : S.hint }}>{v.total ? fM(v.total, 2) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Historial de compras */}
          <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Historial de compras</div>
            <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: S.bg }}>
                    {['Fecha', 'Lote', 'Animales', 'Procedencia', 'Kg báscula', `Precio ${simb}/kg`, 'Total compra', 'Peso prom.'].map(h => (
                      <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lotes.length === 0 && (
                    <tr><td colSpan={8} style={{ padding: '2rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>No hay compras registradas.</td></tr>
                  )}
                  {lotes.map(l => {
                    const total = (l.kg_bascula || 0) * (l.precio_compra || 0)
                    return (
                      <tr key={l.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                        <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 12 }}>{new Date(l.fecha_ingreso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>
                        <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 12 }}>{l.codigo}</td>
                        <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{l.cantidad}</td>
                        <td style={{ padding: '10px 12px', fontSize: 12 }}>{l.procedencia || '—'}</td>
                        <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{l.kg_bascula?.toLocaleString('es-AR')} kg</td>
                        <td style={{ padding: '10px 12px', fontFamily: 'monospace' }}>{l.precio_compra ? fm(l.precio_compra) : <span style={{ color: S.amber, fontSize: 11 }}>Pendiente</span>}</td>
                        <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontWeight: 600 }}>{total > 0 ? fM(total, 2) : '—'}</td>
                        <td style={{ padding: '10px 12px', fontFamily: 'monospace', color: S.muted }}>{l.peso_prom_ingreso ? `${l.peso_prom_ingreso} kg` : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}


      {tab === 'calculadora' && (
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Calculadora de precio maximo de compra</div>
          <div style={{ fontSize: 12, color: S.muted, marginBottom: '1.5rem' }}>Ingresa los parametros estimados y el sistema calcula el precio maximo a pagar por kg en la compra</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: S.green, textTransform: 'uppercase', marginBottom: '1rem' }}>Venta estimada</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {[
                    { label: 'Precio venta $/kg vivo', key: 'precio_venta', placeholder: '4250' },
                    { label: 'Kg venta por animal', key: 'kg_venta', placeholder: '380' },
                    { label: 'Desbaste venta %', key: 'desbaste_venta', placeholder: '8' },
                    { label: 'Flete venta $/animal', key: 'flete_venta', placeholder: '0' },
                    { label: 'Comision venta %', key: 'comision_venta_pct', placeholder: '0' },
                  ].map(f => (
                    <div key={f.key}>
                      <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', marginBottom: 3 }}>{f.label}</div>
                      <input type="number" value={calc[f.key]} onChange={e => setCalc({...calc, [f.key]: e.target.value})} placeholder={f.placeholder}
                        style={{ width: '100%', border: `1px solid ${S.border}`, borderRadius: 6, padding: '8px 10px', fontSize: 13, background: S.bg, boxSizing: 'border-box', fontFamily: 'monospace' }} />
                    </div>
                  ))}
                </div>
              </div>
              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: S.accent, textTransform: 'uppercase', marginBottom: '1rem' }}>Parametros feedlot</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {[
                    { label: 'Kg compra por animal', key: 'kg_compra', placeholder: '267' },
                    { label: 'Aumento diario kg', key: 'aumento_diario', placeholder: '1.25' },
                    { label: 'Conversion MF/kg carne', key: 'conversion_mf', placeholder: '6.8' },
                    { label: 'Costo dieta $/kg comida', key: 'costo_dieta', placeholder: '220' },
                  ].map(f => (
                    <div key={f.key}>
                      <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', marginBottom: 3 }}>{f.label}</div>
                      <input type="number" value={calc[f.key]} onChange={e => setCalc({...calc, [f.key]: e.target.value})} placeholder={f.placeholder}
                        style={{ width: '100%', border: `1px solid ${S.border}`, borderRadius: 6, padding: '8px 10px', fontSize: 13, background: S.bg, boxSizing: 'border-box', fontFamily: 'monospace' }} />
                    </div>
                  ))}
                </div>
              </div>
              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: S.red, textTransform: 'uppercase', marginBottom: '1rem' }}>Gastos por animal</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {[
                    { label: 'Sanidad $/animal', key: 'sanidad_animal', placeholder: '9500' },
                    { label: 'Gastos fijos $/animal/mes', key: 'gastos_fijos_mes', placeholder: '20000' },
                    { label: 'Flete compra $/animal', key: 'flete_compra', placeholder: '12000' },
                    { label: 'Comision compra %', key: 'comision_compra_pct', placeholder: '0' },
                  ].map(f => (
                    <div key={f.key}>
                      <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', marginBottom: 3 }}>{f.label}</div>
                      <input type="number" value={calc[f.key]} onChange={e => setCalc({...calc, [f.key]: e.target.value})} placeholder={f.placeholder}
                        style={{ width: '100%', border: `1px solid ${S.border}`, borderRadius: 6, padding: '8px 10px', fontSize: 13, background: S.bg, boxSizing: 'border-box', fontFamily: 'monospace' }} />
                    </div>
                  ))}
                </div>
              </div>
              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: S.amber, textTransform: 'uppercase', marginBottom: 8 }}>Rentabilidad anual deseada %</div>
                <input type="number" value={calc.margen_deseado} onChange={e => setCalc({...calc, margen_deseado: e.target.value})} placeholder="15"
                  style={{ width: '100%', border: `1px solid ${S.amber}`, borderRadius: 6, padding: '8px 10px', fontSize: 13, background: S.bg, boxSizing: 'border-box', fontFamily: 'monospace', fontWeight: 600 }} />
              </div>
            </div>
            <div>
              {(() => {
                const pV = parseFloat(calc.precio_venta)||0, kgV = parseFloat(calc.kg_venta)||0
                const desbaste = parseFloat(calc.desbaste_venta)/100||0.08
                const kgC = parseFloat(calc.kg_compra)||0
                const aumDia = parseFloat(calc.aumento_diario)||1.25
                const convMF = parseFloat(calc.conversion_mf)||6.8
                const costDieta = parseFloat(calc.costo_dieta)||220
                const sanidad = parseFloat(calc.sanidad_animal)||9500
                const gfMes = parseFloat(calc.gastos_fijos_mes)||20000
                const flC = parseFloat(calc.flete_compra)||0
                const flV = parseFloat(calc.flete_venta)||0
                const comV = parseFloat(calc.comision_venta_pct)/100||0
                const comC = parseFloat(calc.comision_compra_pct)/100||0
                const margen = parseFloat(calc.margen_deseado)/100||0.15
                if (!pV||!kgV||!kgC) return (
                  <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '2rem', textAlign: 'center', color: S.hint }}>
                    Completa precio de venta, kg venta y kg compra para ver el calculo.
                  </div>
                )
                const kgNetoV = kgV*(1-desbaste)
                const aumento = kgV-kgC
                const dias = aumDia>0 ? Math.round(aumento/aumDia) : 0
                const meses = dias/30
                const kgComida = aumento*convMF
                const costComida = kgComida*costDieta
                const gfTotal = gfMes*meses
                const comVMonto = kgNetoV*pV*comV
                const comCMonto = kgC*comC
                const ingresoNeto = kgNetoV*pV - flV - comVMonto
                const costosSinCompra = costComida+sanidad+gfTotal+flC+comCMonto
                const precioMaxEq = (ingresoNeto-costosSinCompra)/kgC
                const factorM = 1+(margen*meses/12)
                const precioMaxConM = (ingresoNeto-costosSinCompra*factorM)/(kgC*factorM)
                const costos = [
                  {label:'Alimentacion', val:Math.round(costComida)},
                  {label:'Sanidad', val:Math.round(sanidad)},
                  {label:'Gastos fijos', val:Math.round(gfTotal)},
                  {label:'Flete compra', val:Math.round(flC)},
                  {label:'Flete venta', val:Math.round(flV)},
                  {label:'Comision venta', val:Math.round(comVMonto)},
                ].filter(c=>c.val>0)
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
                      {[
                        {label:'Dias feedlot', val:`${dias} dias`, sub:`${meses.toFixed(1)} meses`},
                        {label:'Aumento total', val:`${aumento} kg`, sub:`${kgC} a ${kgV} kg`},
                        {label:'Kg comida total', val:`${Math.round(kgComida).toLocaleString('es-AR')} kg`, sub:`Conv. ${convMF}`},
                      ].map((c,i) => (
                        <div key={i} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem' }}>
                          <div style={{ fontSize: 10, color: S.muted, textTransform: 'uppercase', marginBottom: 4 }}>{c.label}</div>
                          <div style={{ fontSize: 15, fontWeight: 700, fontFamily: 'monospace', color: S.accent }}>{c.val}</div>
                          <div style={{ fontSize: 11, color: S.hint }}>{c.sub}</div>
                        </div>
                      ))}
                    </div>
                    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: S.red, textTransform: 'uppercase', marginBottom: '1rem' }}>Costos sin compra</div>
                      {costos.map((c,i) => (
                        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0', borderBottom: `1px solid ${S.border}` }}>
                          <span style={{ color: S.muted }}>{c.label}</span>
                          <span style={{ fontFamily: 'monospace', color: S.red }}>-${c.val.toLocaleString('es-AR')}</span>
                        </div>
                      ))}
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '8px 0', fontWeight: 700 }}>
                        <span>Total costos sin compra</span>
                        <span style={{ fontFamily: 'monospace', color: S.red }}>-${Math.round(costosSinCompra).toLocaleString('es-AR')}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '5px 0', borderTop: `1px solid ${S.border}` }}>
                        <span style={{ color: S.green }}>Ingreso neto venta</span>
                        <span style={{ fontFamily: 'monospace', color: S.green }}>+${Math.round(ingresoNeto).toLocaleString('es-AR')}</span>
                      </div>
                    </div>
                    <div style={{ background: S.accent, borderRadius: 10, padding: '1.5rem', color: '#fff' }}>
                      <div style={{ fontSize: 12, textTransform: 'uppercase', opacity: 0.7, marginBottom: 8 }}>Precio maximo de compra - Punto de equilibrio</div>
                      <div style={{ fontSize: 36, fontWeight: 800, fontFamily: 'monospace' }}>${Math.max(0,Math.round(precioMaxEq)).toLocaleString('es-AR')}</div>
                      <div style={{ fontSize: 13, opacity: 0.8, marginTop: 4 }}>por kg vivo</div>
                      <div style={{ height: 1, background: 'rgba(255,255,255,0.2)', margin: '12px 0' }} />
                      <div style={{ fontSize: 12, textTransform: 'uppercase', opacity: 0.7, marginBottom: 6 }}>Con rentabilidad del {calc.margen_deseado}% anual</div>
                      <div style={{ fontSize: 28, fontWeight: 700, fontFamily: 'monospace' }}>${Math.max(0,Math.round(precioMaxConM)).toLocaleString('es-AR')}</div>
                      <div style={{ fontSize: 13, opacity: 0.8, marginTop: 4 }}>por kg vivo</div>
                    </div>
                    <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: S.muted, textTransform: 'uppercase', marginBottom: '1rem' }}>Sensibilidad - precio compra vs rentabilidad</div>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead><tr style={{ background: S.bg }}>
                          {['Precio compra $/kg','Costo total','Ingreso neto','Ganancia','Rent. anual'].map(h => (
                            <th key={h} style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                          ))}
                        </tr></thead>
                        <tbody>
                          {[0.85,0.90,0.95,1.0,1.05,1.10].map(factor => {
                            const pC = Math.round(precioMaxEq*factor)
                            const cTotal = pC*kgC+costosSinCompra
                            const gan = ingresoNeto-cTotal
                            const rentA = meses>0 ? ((gan/cTotal)*(12/meses)*100) : 0
                            const esRef = factor===1.0
                            return (
                              <tr key={factor} style={{ borderBottom: `1px solid ${S.border}`, background: esRef ? S.accentLight : 'transparent' }}>
                                <td style={{ padding:'6px 10px', textAlign:'right', fontFamily:'monospace', fontWeight:esRef?700:400 }}>${pC.toLocaleString('es-AR')}</td>
                                <td style={{ padding:'6px 10px', textAlign:'right', fontFamily:'monospace', color:S.red }}>-${cTotal.toLocaleString('es-AR')}</td>
                                <td style={{ padding:'6px 10px', textAlign:'right', fontFamily:'monospace', color:S.green }}>+${Math.round(ingresoNeto).toLocaleString('es-AR')}</td>
                                <td style={{ padding:'6px 10px', textAlign:'right', fontFamily:'monospace', fontWeight:600, color:gan>=0?S.green:S.red }}>{gan>=0?'+':''}{Math.round(gan).toLocaleString('es-AR')}</td>
                                <td style={{ padding:'6px 10px', textAlign:'right', fontFamily:'monospace', fontWeight:600, color:rentA>=0?S.green:S.red }}>{rentA.toFixed(1)}%</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Caravanas: este bloque había quedado por error adentro de la sección
          Comparativa (donde "tab" no existe) — por eso la Comparativa quedaba en
          blanco y la pestaña Caravanas no mostraba nada. */}
      {tab === 'caravanas' && (
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>📏 Permanencia, GDP y conversión — REAL</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: S.greenLight, border: `1px solid ${S.green}`, borderRadius: 8, padding: '8px 12px', marginBottom: '0.75rem', fontSize: 12, color: S.green }}>
            <span style={{ fontWeight: 800, letterSpacing: '.05em', padding: '2px 8px', borderRadius: 4, background: S.green, color: '#fff', fontSize: 11 }}>REAL</span>
            <span>Medido animal por animal con la caravana electrónica: mismo animal pesado al entrar y al salir.</span>
          </div>
          <div style={{ fontSize: 12, color: S.muted, marginBottom: '1.5rem' }}>
            Se arma solo cuando el mismo número de caravana aparece en una lectura de ingreso y una de venta. El peso de venta se desbasta con el mismo % que se cargó en esa venta.
          </div>

          {coberturaVentas.length > 0 && (
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: S.muted, textTransform: 'uppercase', marginBottom: 4 }}>Cobertura de caravanas por venta</div>
              <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem' }}>
                No todos los animales entran con caravana, y los lotes anteriores al 19/09 no tienen lectura de ingreso: "sin ingreso" no es necesariamente un error.
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr>
                    {['Fecha', 'Comprador', 'Vendidos', 'Con caravana', 'Con ingreso', 'Sin ingreso'].map(h => (
                      <th key={h} style={{ padding: '6px 10px', textAlign: h === 'Fecha' || h === 'Comprador' ? 'left' : 'right', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {coberturaVentas.map(c => (
                    <tr key={c.key} style={{ borderBottom: `1px solid ${S.border}` }}>
                      <td style={{ padding: '6px 10px', fontFamily: 'monospace' }}>{c.fecha ? new Date(c.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) : '—'}</td>
                      <td style={{ padding: '6px 10px' }}>{c.comprador}</td>
                      <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{c.vendidos || '—'}</td>
                      <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{c.vendidos ? `${c.leidas} de ${c.vendidos}` : c.leidas}</td>
                      <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: c.conIngreso > 0 ? S.green : S.hint }}>{c.conIngreso}</td>
                      <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', color: S.hint }}>{c.leidas - c.conIngreso}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {totalPares === 0 ? (
            <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '3rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>
              Todavía no hay ningún par ingreso→venta completo.
              {(lecturasIngresoSinPar > 0 || lecturasVentaSinPar > 0) && (
                <div style={{ marginTop: 8, fontSize: 12 }}>
                  Hay {lecturasIngresoSinPar} lecturas de ingreso y {lecturasVentaSinPar} de venta cargadas, esperando su otra mitad.
                </div>
              )}
            </div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: '1.5rem' }}>
                <Stat label="Animales con par completo" val={totalPares} sub={`${lecturasIngresoSinPar} ingresos y ${lecturasVentaSinPar} ventas todavía sin su par`} />
                <Stat label="Permanencia real promedio" val={permanenciaPromReal !== null ? `${Math.round(permanenciaPromReal)} días` : '—'}
                  sub="días entre el ingreso y la venta de cada animal" color={S.accent} />
                <Stat label="GDP real promedio" val={gdpPromReal !== null ? `${gdpPromReal.toFixed(2)} kg/día` : '—'}
                  sub="kg ganados ÷ días, animal por animal" color={S.green} />
                <Stat label="GDP real — mediana" val={gdpMedianaReal !== null ? `${gdpMedianaReal.toFixed(2)} kg/día` : '—'} sub="la mitad de los animales está arriba, la mitad abajo" />
                <Stat label="Conversión real" val={conversionReal !== null ? conversionReal.toFixed(2) : '—'}
                  sub={conversionReal !== null ? `kg MS / kg ganado · ${paresConv} animales${msCabDiaReal ? ` · ${msCabDiaReal.toFixed(1)} kg MS/cab/d` : ''}` : 'faltan datos de raciones para esas estadías'}
                  color={conversionReal === null ? undefined : conversionReal <= 7 ? S.green : conversionReal <= 9 ? S.amber : S.red} />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', marginBottom: '1.5rem' }}>
                <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: S.muted, textTransform: 'uppercase', marginBottom: '1rem' }}>GDP real según peso de ingreso</div>
                  {gdpPorBandaIngreso.filter(b => b.cantidad > 0).length === 0 ? (
                    <div style={{ fontSize: 12, color: S.hint }}>Sin datos suficientes todavía.</div>
                  ) : gdpPorBandaIngreso.filter(b => b.cantidad > 0).map(b => (
                    <div key={b.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: `1px solid ${S.border}`, fontSize: 12 }}>
                      <span>{b.label} <span style={{ color: S.hint }}>({b.cantidad})</span></span>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700, color: S.green }}>{b.gdpProm.toFixed(2)} kg/día</span>
                    </div>
                  ))}
                </div>
                <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: S.muted, textTransform: 'uppercase', marginBottom: '1rem' }}>GDP real por procedencia</div>
                  {Object.keys(porProcedenciaCarav).length === 0 ? (
                    <div style={{ fontSize: 12, color: S.hint }}>Sin datos suficientes todavía.</div>
                  ) : Object.entries(porProcedenciaCarav).map(([proc, arr]) => (
                    <div key={proc} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: `1px solid ${S.border}`, fontSize: 12 }}>
                      <span>{proc} <span style={{ color: S.hint }}>({arr.length})</span></span>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700, color: S.green }}>{(arr.reduce((s, p) => s + p.gdpIndividual, 0) / arr.length).toFixed(2)} kg/día</span>
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: S.muted, textTransform: 'uppercase', marginBottom: '1rem' }}>Detalle por animal</div>
                <div style={{ maxHeight: 420, overflowY: 'auto', border: `1px solid ${S.border}`, borderRadius: 8 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: S.bg, position: 'sticky', top: 0 }}>
                        {['Caravana', 'Procedencia', 'Ingreso', 'Kg ing.', 'Venta', 'Comprador', 'Kg vta. lleno', 'Desb.', 'Kg vta. neto', 'Días', 'GDP'].map(h => (
                          <th key={h} style={{ padding: '8px 10px', textAlign: ['Caravana', 'Procedencia', 'Comprador'].includes(h) ? 'left' : 'right', fontWeight: 600, color: S.muted, fontSize: 10, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[...paresCaravana].sort((a, b) => new Date(b.fechaVenta) - new Date(a.fechaVenta) || (a.comprador || '').localeCompare(b.comprador || '') || (a.ventaId || 0) - (b.ventaId || 0)).map(p => (
                        <tr key={p.numero_caravana} style={{ borderBottom: `1px solid ${S.border}` }}>
                          <td style={{ padding: '7px 10px', fontFamily: 'monospace', fontSize: 10, userSelect: 'all' }}>{p.numero_caravana}</td>
                          <td style={{ padding: '7px 10px' }}>{p.procedencia || '—'}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{new Date(p.fechaIngreso + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{p.pesoIngreso}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{new Date(p.fechaVenta + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })}</td>
                          <td style={{ padding: '7px 10px' }}>{p.comprador || '—'}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{p.pesoVenta}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{p.pctDesbVenta}%</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{Math.round(p.pesoVentaNeto)}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace' }}>{p.dias}</td>
                          <td style={{ padding: '7px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: S.green }}>{p.gdpIndividual.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}
      </>)}

      {actividadVista === 'agricultura' && (
        <SeccionRentabilidadActividad
          S={S} fm={fm} fM={fM} titulo="Agricultura" anio={anioLabel} esCargaParcial={esCargaParcial}
          anual={rentabilidadAnualAgro} indiceAnual={indiceAnualAgro} mensual={rentabilidadMensualAgro}
          columnas={[
            { key: 'ingresoProduccion', label: 'Cosecha valuada', color: S.green },
            { key: 'ingresoComercial', label: 'Venta vs. valor en stock', color: S.green },
            { key: 'ingresoOtras', label: 'Otras ventas (rollos, etc.)', color: S.green },
            { key: 'costoInsumos', label: 'Insumos (lotes cosechados)', color: S.muted },
            { key: 'costoLabores', label: 'Labores (lotes cosechados)', color: S.muted },
            { key: 'costoArriendos', label: 'Arriendos', color: S.muted },
            { key: 'costoManoObra', label: 'Mano de obra', color: S.muted },
            { key: 'costoGastos', label: 'Gastos generales', color: S.muted },
          ]}
          subInversion="insumos usados + labores + arriendos + mano de obra + gastos + amortización de maquinaria"
          nota="Criterio de lo producido: la cosecha entra como ingreso el mes en que se cosecha (kg × precio de referencia: pizarra o contratos −10% de gastos de comercialización; si no hay, el promedio neto vendido). Al vender, entra solo la diferencia entre lo cobrado y el valor en stock. Los insumos y labores de cada lote quedan como sementera en curso y pasan a costo el mes que se cosecha ese lote (cosecha, volteo, rollos, silo y alfalfa van directo). Arriendos repartidos en su período; mano de obra (General en tercios) y gastos de Agricultura en el mes. La amortización de maquinaria se suma solo al total anual."
          extras={[
            { label: 'Sementera en curso', val: fM(sementeraEnCurso, 1), sub: 'insumos y labores de lotes todavía sin cosechar (al costo)' },
            { label: 'Stock de granos valuado', val: fM(stockGranosValuado, 1), sub: Object.entries(kgStockGranos).filter(([, kg]) => kg > 0).map(([c, kg]) => `${c} ${Math.round(kg / 1000)} tn`).join(' · ') || 'sin stock' },
            { label: 'Precios de referencia', val: Object.keys(precioRefTn).length ? Object.entries(precioRefTn).map(([c, pr]) => `${c} ${fm(pr)}/tn`).join(' · ') : '—', sub: Object.entries(fuentePrecioRef).map(([c, f]) => `${c}: ${f}`).join(' · '), size: 13 },
          ]}
        />
      )}

      {actividadVista === 'servicios' && (
        <SeccionRentabilidadActividad
          S={S} fm={fm} fM={fM} titulo="Servicios" anio={anioLabel} esCargaParcial={esCargaParcial}
          anual={rentabilidadAnualServ} indiceAnual={indiceAnualServ} mensual={rentabilidadMensualServ}
          columnas={[
            { key: 'ingreso', label: 'Ingreso neto (terceros + internos)', color: S.green },
            { key: 'costoManoObraServ', label: 'Mano de obra (por servicio)', color: S.muted },
            { key: 'costoManoObra', label: 'Sueldos', color: S.muted },
            { key: 'costoGastos', label: 'Gastos generales', color: S.muted },
          ]}
          subInversion="mano de obra por servicio + sueldos + gastos + amortización de maquinaria"
          nota="Compara lo cobrado por servicios a terceros contra la mano de obra de esos trabajos, los sueldos del personal de Servicios (Feedlot no incluido, General se reparte en tercios) y los gastos generales de Servicios. La amortización de maquinaria se suma solo al total anual de arriba, no a la tabla mes a mes. Con pocos datos cargados todavía, muchos meses van a aparecer vacíos — a medida que cargues servicios, se va completando solo."
        />
      )}

      {actividadVista === 'comparativa' && (
        <SeccionComparativa S={S} fm={fm} fM={fM} anio={anioLabel} actividades={actividadesComparativa}
          ingresoTotal={ingresoTotalEmpresa} inversionTotal={inversionTotalEmpresa}
          resultadoTotal={resultadoTotalEmpresa} indiceTotal={indiceTotalEmpresa} />
      )}

    </div>
  )
}

// Cuadro de rentabilidad mensual/anual reutilizable, para Agricultura y Servicios
// (Feedlot tiene el suyo propio más completo, arriba, con más pestañas).
function SeccionRentabilidadActividad({ S, fm, fM, esCargaParcial = () => false, extras = [], titulo, anio, anual, indiceAnual, mensual, columnas, subInversion, nota }) {
  return (
    <div>
      <SectionHeader title={`Rentabilidad — ${titulo}`} sub={`Índice de rentabilidad ${anio}`} />
      <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.25rem' }}>
          <Stat label={`Ingreso ${anio}`} val={anual.ingreso > 0 ? fM(anual.ingreso, 1) : '—'}
            sub={anual.ingresoInterno > 0 ? `de eso, ${fM(anual.ingresoInterno, 1)} es trabajo interno (sin caja)` : undefined} color={S.green} />
          <Stat label={`Inversión total ${anio}`} val={anual.costoTotal > 0 ? fM(anual.costoTotal, 1) : '—'} sub={subInversion} />
          <Stat label="Resultado" val={anual.costoTotal > 0 || anual.ingreso > 0 ? fM(anual.resultado, 1) : '—'} color={anual.resultado >= 0 ? S.green : S.red} />
          <Stat label="Índice de rentabilidad anual" val={indiceAnual !== null ? `${indiceAnual.toFixed(1)}%` : '—'} sub="resultado / inversión total del año en curso" color={indiceAnual !== null ? (indiceAnual >= 0 ? S.green : S.red) : S.hint} />
        </div>
        {extras.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${extras.length}, 1fr)`, gap: 10, marginBottom: '1.25rem' }}>
            {extras.map(e => <Stat key={e.label} label={e.label} val={e.val} sub={e.sub} size={e.size} />)}
          </div>
        )}
        <div style={{ fontSize: 11, color: S.hint, marginBottom: '1rem' }}>{nota}</div>
        {mensual.length === 0 ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>Todavía no hay datos suficientes de {titulo} para calcular nada acá — a medida que cargues información, esta pantalla se va a ir completando sola.</div>
        ) : (
          <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: S.bg }}>
                  <th style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>Mes</th>
                  {columnas.map(c => (
                    <th key={c.key} style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{c.label}</th>
                  ))}
                  <th style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>Inversión total</th>
                  <th style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>Resultado</th>
                  <th style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>Índice</th>
                </tr>
              </thead>
              <tbody>
                {mensual.map(m => (
                  <tr key={m.mes} style={{ borderBottom: `1px solid ${S.border}`, opacity: esCargaParcial(m.mes) ? 0.45 : 1 }} title={esCargaParcial(m.mes) ? 'Mes con carga parcial de datos: no entra en el resultado anual' : undefined}>
                    <td style={{ padding: '9px 12px', fontWeight: 600, fontFamily: 'monospace' }}>
                      {new Date(m.mes + '-01T12:00:00').toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })}
                    </td>
                    {columnas.map(c => (
                      <td key={c.key} style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', color: (m[c.key] || 0) < 0 ? S.red : c.color }}>{Math.abs(m[c.key] || 0) >= 1 ? fM(m[c.key], 2) : '—'}</td>
                    ))}
                    <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>{m.costoTotal > 0 ? fM(m.costoTotal, 2) : '—'}</td>
                    <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: m.resultado >= 0 ? S.green : S.red }}>{m.costoTotal > 0 || m.ingreso > 0 ? fM(m.resultado, 2) : '—'}</td>
                    <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: m.indice !== null ? (m.indice >= 0 ? S.green : S.red) : S.hint }}>{m.indice !== null ? `${m.indice.toFixed(1)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

// Sección "Comparativa" — participación de cada actividad en el total de la
// empresa, índice de rentabilidad comparado, y evolución mensual del resultado.
function SeccionComparativa({ S, fm, fM, anio, actividades, ingresoTotal, inversionTotal, resultadoTotal, indiceTotal }) {
  const fmtM = (n) => n ? fM(n, 1) : '—'
  const pct = (parte, total) => total > 0 ? (parte / total * 100) : 0

  // Gráfico de torta con CSS conic-gradient
  function Donut({ valores }) {
    let acumulado = 0
    const stops = valores.filter(v => v.valor > 0).map(v => {
      const desde = acumulado
      acumulado += pct(v.valor, valores.reduce((s, x) => s + x.valor, 0))
      return `${v.color} ${desde}% ${acumulado}%`
    })
    const total = valores.reduce((s, x) => s + x.valor, 0)
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <div style={{
          width: 120, height: 120, borderRadius: '50%', flexShrink: 0,
          background: total > 0 ? `conic-gradient(${stops.join(', ')})` : S.border,
        }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {valores.map(v => (
            <div key={v.label} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <div style={{ width: 10, height: 10, borderRadius: 3, background: v.color, flexShrink: 0 }} />
              <span style={{ color: S.text }}>{v.label}</span>
              <span style={{ color: S.muted, fontFamily: 'monospace' }}>{total > 0 ? pct(v.valor, total).toFixed(0) : 0}%</span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // Meses unificados de las tres actividades, para el gráfico de evolución
  const todosLosMeses = [...new Set(actividades.flatMap(a => a.mensual.map(m => m.mes)))].sort()
  const ultimos12 = todosLosMeses.slice(-12)
  const maxAbs = Math.max(1, ...ultimos12.flatMap(mes => actividades.map(a => Math.abs((a.mensual.find(m => m.mes === mes)?.resultado) || 0))))

  // Ganancia neta por actividad, mes a mes, desde el mes elegido. Por
  // defecto desde septiembre 2026: antes no estaban cargadas todas las
  // actividades completas y los números no son comparables.
  const nombreMes = mes => `${new Date(mes + '-01T12:00:00').toLocaleDateString('es-AR', { month: 'long' })} ${mes.slice(0, 4)}`
  const [desdeTabla, setDesdeTabla] = useState(() => { try { return localStorage.getItem('reportes-ganancia-desde') || INICIO_DATOS_COMPLETOS } catch { return INICIO_DATOS_COMPLETOS } })
  function cambiarDesde(v) {
    setDesdeTabla(v)
    try { localStorage.setItem('reportes-ganancia-desde', v) } catch { /* sin storage */ }
  }
  // Todos los meses desde ahí hasta el último con datos, sin saltear los vacíos
  const ultimoMes = todosLosMeses[todosLosMeses.length - 1]
  const mesesTabla = []
  if (ultimoMes && desdeTabla <= ultimoMes) {
    let [y, mm] = desdeTabla.split('-').map(Number)
    while (`${y}-${String(mm).padStart(2, '0')}` <= ultimoMes) {
      mesesTabla.push(`${y}-${String(mm).padStart(2, '0')}`)
      mm++; if (mm > 12) { mm = 1; y++ }
    }
  }
  // Opciones del selector: todos los meses desde el primero con datos
  const opcionesDesde = []
  if (todosLosMeses.length) {
    let [y, mm] = todosLosMeses[0].split('-').map(Number)
    while (`${y}-${String(mm).padStart(2, '0')}` <= ultimoMes) {
      opcionesDesde.push(`${y}-${String(mm).padStart(2, '0')}`)
      mm++; if (mm > 12) { mm = 1; y++ }
    }
  }
  const resMes = (a, mes) => {
    const d = a.mensual.find(m => m.mes === mes)
    return d && (d.costoTotal > 0 || d.ingreso > 0) ? d.resultado : null
  }
  const totalAct = a => mesesTabla.reduce((s, mes) => s + (resMes(a, mes) || 0), 0)
  const totalMes = mes => actividades.reduce((s, a) => s + (resMes(a, mes) || 0), 0)
  const totalAnioTabla = mesesTabla.reduce((s, mes) => s + totalMes(mes), 0)
  const celdaRes = (v, fuerte) => (
    <td style={{ padding: '9px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: fuerte ? 700 : 600, color: v == null ? S.hint : v >= 0 ? S.green : S.red }}>{v == null ? '—' : fM(v, 2)}</td>
  )

  return (
    <div>
      <SectionHeader title="Comparativa entre actividades" sub={`Participación e índices comparados · ${anio}`} />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.5rem' }}>
        <Stat label={`Ingreso total empresa ${anio}`} val={fmtM(ingresoTotal)} color={S.green} />
        <Stat label={`Inversión total empresa ${anio}`} val={fmtM(inversionTotal)} />
        <Stat label="Resultado total" val={fmtM(resultadoTotal)} color={resultadoTotal >= 0 ? S.green : S.red} />
        <Stat label="Índice general anual" val={indiceTotal !== null ? `${indiceTotal.toFixed(1)}%` : '—'} sub="resultado / inversión total del año en curso" color={indiceTotal !== null ? (indiceTotal >= 0 ? S.green : S.red) : S.hint} />
      </div>

      {/* Tabla comparativa */}
      <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Resumen por actividad</div>
        <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: S.bg }}>
                {['Actividad', 'Ingreso', '% del ingreso', 'Inversión', '% de la inversión', 'Resultado', 'Índice'].map(h => (
                  <th key={h} style={{ padding: '9px 12px', textAlign: h === 'Actividad' ? 'left' : 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {actividades.map(a => (
                <tr key={a.key} style={{ borderBottom: `1px solid ${S.border}` }}>
                  <td style={{ padding: '10px 12px', fontWeight: 600 }}>{a.icon} {a.label}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.green }}>{fmtM(a.anual.ingreso)}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{ingresoTotal > 0 ? `${pct(a.anual.ingreso, ingresoTotal).toFixed(0)}%` : '—'}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtM(a.anual.costoTotal)}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.muted }}>{inversionTotal > 0 ? `${pct(a.anual.costoTotal, inversionTotal).toFixed(0)}%` : '—'}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 600, color: a.anual.resultado >= 0 ? S.green : S.red }}>{fmtM(a.anual.resultado)}</td>
                  <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: a.indice !== null ? (a.indice >= 0 ? S.green : S.red) : S.hint }}>{a.indice !== null ? `${a.indice.toFixed(1)}%` : '—'}</td>
                </tr>
              ))}
              <tr style={{ background: S.bg, fontWeight: 700 }}>
                <td style={{ padding: '10px 12px' }}>Total empresa</td>
                <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: S.green }}>{fmtM(ingresoTotal)}</td>
                <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace' }}>100%</td>
                <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtM(inversionTotal)}</td>
                <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace' }}>100%</td>
                <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: resultadoTotal >= 0 ? S.green : S.red }}>{fmtM(resultadoTotal)}</td>
                <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: indiceTotal !== null ? (indiceTotal >= 0 ? S.green : S.red) : S.hint }}>{indiceTotal !== null ? `${indiceTotal.toFixed(1)}%` : '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Ganancia neta por actividad, mes a mes */}
      <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: '1rem' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em' }}>Ganancia neta por actividad, mes a mes</div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: S.muted }}>
            Desde
            <select value={desdeTabla} onChange={e => cambiarDesde(e.target.value)}
              style={{ padding: '4px 8px', fontSize: 12, border: `1px solid ${S.border}`, borderRadius: 5, background: S.surface, textTransform: 'capitalize' }}>
              {!opcionesDesde.includes(desdeTabla) && <option value={desdeTabla}>{nombreMes(desdeTabla)}</option>}
              {opcionesDesde.map(m => <option key={m} value={m}>{nombreMes(m)}</option>)}
            </select>
          </label>
        </div>
        {mesesTabla.length === 0 ? (
          <div style={{ padding: '1.5rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>No hay meses con datos desde {nombreMes(desdeTabla)}.</div>
        ) : (
          <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: S.bg }}>
                  <th style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>Mes</th>
                  {actividades.map(a => (
                    <th key={a.key} style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>{a.icon} {a.label}</th>
                  ))}
                  <th style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}`, whiteSpace: 'nowrap' }}>Total empresa</th>
                </tr>
              </thead>
              <tbody>
                {mesesTabla.map(mes => {
                  const hayAlgo = actividades.some(a => resMes(a, mes) != null)
                  return (
                    <tr key={mes} style={{ borderBottom: `1px solid ${S.border}` }}>
                      <td style={{ padding: '9px 12px', fontWeight: 600, fontFamily: 'monospace', textTransform: 'capitalize' }}>
                        {nombreMes(mes)}
                      </td>
                      {actividades.map(a => <Fragment key={a.key}>{celdaRes(resMes(a, mes))}</Fragment>)}
                      {celdaRes(hayAlgo ? totalMes(mes) : null, true)}
                    </tr>
                  )
                })}
                <tr style={{ background: S.bg }}>
                  <td style={{ padding: '10px 12px', fontWeight: 700 }}>Total desde {nombreMes(desdeTabla)}</td>
                  {actividades.map(a => <Fragment key={a.key}>{celdaRes(totalAct(a), true)}</Fragment>)}
                  {celdaRes(totalAnioTabla, true)}
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <div style={{ fontSize: 11, color: S.hint, marginTop: 8 }}>
          Ganancia neta del mes = ingreso − inversión del mes de cada actividad (mismo cálculo que la tabla mensual de cada una). La amortización de maquinaria no está repartida por mes: por eso el total de acá puede dar más que el resultado anual de arriba. En Agricultura, mes a mes se cobra en la cosecha lo que se gastó antes: mirala por campaña.
        </div>
      </div>

      {/* Participación en ingreso e inversión */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: '1.5rem' }}>
        <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Participación en el ingreso</div>
          <Donut valores={actividades.map(a => ({ label: a.label, valor: a.anual.ingreso, color: a.color }))} />
        </div>
        <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Participación en la inversión</div>
          <Donut valores={actividades.map(a => ({ label: a.label, valor: a.anual.costoTotal, color: a.color }))} />
        </div>
      </div>

      {/* Índice de rentabilidad comparado */}
      <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1.5rem' }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Índice de rentabilidad anual comparado — dónde rinde más cada peso invertido en lo que va del año</div>
        {actividades.map(a => {
          const maxIndice = Math.max(1, ...actividades.map(x => Math.abs(x.indice || 0)))
          const ancho = a.indice !== null ? Math.min(100, Math.abs(a.indice) / maxIndice * 100) : 0
          return (
            <div key={a.key} style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                <span>{a.icon} {a.label}</span>
                <span style={{ fontFamily: 'monospace', fontWeight: 700, color: a.indice !== null ? (a.indice >= 0 ? S.green : S.red) : S.hint }}>{a.indice !== null ? `${a.indice.toFixed(1)}%` : 'sin datos'}</span>
              </div>
              <div style={{ background: S.bg, borderRadius: 6, height: 10, overflow: 'hidden' }}>
                <div style={{ width: `${ancho}%`, height: '100%', background: a.indice !== null ? (a.indice >= 0 ? a.color : S.red) : 'transparent', borderRadius: 6 }} />
              </div>
            </div>
          )
        })}
      </div>

      {/* Evolución mensual del resultado */}
      <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem' }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '1rem' }}>Evolución mensual del resultado (últimos {ultimos12.length} meses con datos)</div>
        {ultimos12.length === 0 ? (
          <div style={{ padding: '1.5rem', textAlign: 'center', color: S.hint, fontSize: 13 }}>Todavía no hay suficientes meses con datos para ver una evolución.</div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 180, borderBottom: `1px solid ${S.border}`, paddingBottom: 4 }}>
            {ultimos12.map(mes => (
              <div key={mes} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, height: '100%', justifyContent: 'flex-end' }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: '100%' }}>
                  {actividades.map(a => {
                    const val = a.mensual.find(m => m.mes === mes)?.resultado || 0
                    const alturaPx = Math.max(2, Math.abs(val) / maxAbs * 140)
                    return (
                      <div key={a.key} title={`${a.label}: ${fmtM(val)}`}
                        style={{ width: 8, height: alturaPx, background: val >= 0 ? a.color : S.red, borderRadius: '2px 2px 0 0', alignSelf: 'flex-end' }} />
                    )
                  })}
                </div>
                <div style={{ fontSize: 9, color: S.hint, writingMode: 'vertical-rl', textOrientation: 'mixed', whiteSpace: 'nowrap' }}>
                  {new Date(mes + '-01T12:00:00').toLocaleDateString('es-AR', { month: 'short', year: '2-digit' })}
                </div>
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', gap: 14, marginTop: 10 }}>
          {actividades.map(a => (
            <div key={a.key} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: S.muted }}>
              <div style={{ width: 8, height: 8, borderRadius: 2, background: a.color }} /> {a.label}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function calcPesoProm(pa) {
  if (!pa || pa.length === 0) return null
  const conPeso = pa.filter(p => p.peso_promedio && p.rango !== 'menores')
  if (!conPeso.length) return null
  const tot = conPeso.reduce((s, p) => s + (p.cantidad || 0), 0)
  if (!tot) return null
  return conPeso.reduce((s, p) => s + p.peso_promedio * (p.cantidad || 0), 0) / tot
} 
