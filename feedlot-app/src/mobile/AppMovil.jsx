// AppMovil v2
import { useState, useEffect, useRef } from 'react'
import { supabase } from '../supabase'
import { confirmarVacunacionIngreso, registrarTratamientoSanitario, cargarStockSanitario, yaVacunadoIngreso } from '../shared/sanidadLogic'
import { confirmarRacionesDia, agregarRolloExtra } from '../shared/alimentacionLogic'
import { registrarIngresoLote } from '../shared/ingresosLogic'
import { registrarVenta } from '../shared/ventasLogic'
import { registrarServicioTercero } from '../shared/serviciosLogic'
import Corrales from '../components/Corrales'
import Ingresos from '../components/Ingresos'
import Ventas from '../components/Ventas'
import Pesada from '../components/Pesada'
import Alimentacion from '../components/Alimentacion'
import Sanidad from '../components/Sanidad'
import Servicios from '../components/Servicios'
import BannerOffline from './BannerOffline'
import Agricultura from '../components/Agricultura'
import { confirmarPesadaClasificacion } from '../shared/pesadaLogic'
var C = {
  bg: '#1A2E1A', surface: '#243324', surface2: '#2E3F2E',
  border: '#3A4F3A', text: '#E8F0E8', muted: '#8FA88F',
  green: '#7EC87E', amber: '#F5C97A', red: '#F09595',
  blue: '#7EB8F7', mono: "'IBM Plex Mono', monospace", sans: "'IBM Plex Sans', sans-serif",
}
export default function AppMovil({ usuario, onLogout }) {
  const [pantalla, setPantalla] = useState('home')
  const [datos, setDatos] = useState({ corrales: [], proximaPesada: null, alertas: [] })
  const nav = (p) => setPantalla(p)
  const esEncargado = ['dueno', 'encargado'].includes(usuario?.rol)

  useEffect(() => { cargarDatos() }, [])

  // Botón "atrás" del celular (el de abajo en Samsung, o el gesto): en vez de
  // salir de la app, hace lo mismo que la flechita ‹ de arriba a la izquierda
  // de la pantalla que se está viendo. Se deja siempre una entrada extra en
  // el historial del navegador para "atajar" el atrás. En el inicio, el
  // primer atrás avisa y el segundo (dentro de 2 segundos) sale.
  const contRef = useRef(null)
  const [avisoSalir, setAvisoSalir] = useState(false)
  useEffect(() => {
    let ultimoAtrasInicio = 0
    const empujar = () => { try { window.history.pushState({ feedlotApp: true }, '') } catch { /* nada */ } }
    empujar()
    const alVolver = () => {
      const cont = contRef.current
      const flecha = cont && [...cont.querySelectorAll('button')].find(b => b.textContent.trim() === '‹' && b.offsetParent !== null)
      if (flecha) { flecha.click(); empujar(); return }
      const ahora = Date.now()
      if (ahora - ultimoAtrasInicio < 2000) { window.history.back(); return }
      ultimoAtrasInicio = ahora
      setAvisoSalir(true); setTimeout(() => setAvisoSalir(false), 2000)
      empujar()
    }
    window.addEventListener('popstate', alVolver)
    return () => window.removeEventListener('popstate', alVolver)
  }, [])

  async function cargarDatos() {
    const [{ data: corrales }, { data: cfg }, { data: alertas }, { data: lotes }, { data: ventas }, { data: stockBajo }, { data: movimientos }, { data: stockSan }] = await Promise.all([
      supabase.from('corrales').select('*').not('rol', 'eq', 'deshabilitado').order('numero'),
      supabase.from('pesadas').select('fecha, creado_en').order('creado_en', { ascending: false }).limit(1).single(),
      supabase.from('alertas').select('*').eq('resuelta', false).order('fecha_vence'),
      supabase.from('lotes').select('id, codigo, procedencia, fecha_ingreso, corral_cuarentena_id, cantidad, vacunado_ingreso').order('created_at', { ascending: false }),
      supabase.from('ventas').select('id, comprador, precio_kg, kg_vivo_total, kg_neto, cantidad, corral_id, creado_en, corrales(numero)').is('precio_kg', null).order('creado_en', { ascending: false }),
      supabase.from('stock_insumos').select('*'),
      supabase.from('movimientos').select('corral_destino_id, fecha').order('fecha', { ascending: false }),
      cargarStockSanitario(supabase),
    ])
    const ayer = new Date(); ayer.setDate(ayer.getDate() - 1)
    const ayerStr = ayer.toISOString().split('T')[0]
    const [{ data: formulasDB }, { data: cfgMixer }, { data: racionesAyer }, { data: revisionesHoy }, { data: remitosSinPrecio }, { data: insumosSinRetirar }] = await Promise.all([
      supabase.from('formulas_mixer').select('*').order('orden'),
      supabase.from('configuracion').select('clave, valor').in('clave', ['capacidad_mixer_terminacion', 'capacidad_mixer_recria', 'capacidad_mixer_acostumbramiento', 'fecha_term_c', 'alerta_remitos_snooze_hasta', 'alerta_insumos_snooze_hasta']),
      supabase.from('raciones_app').select('corral_id, kg_total, fecha, creado_en, tipo_dieta, corrales(numero)').order('creado_en', { ascending: false }).limit(500),
      supabase.from('revisiones').select('id, creado_en').eq('tipo', 'bisemanal').order('creado_en', { ascending: false }).limit(1),
      supabase.from('compras_insumos').select('id, insumo_nombre, fecha, proveedor').is('total', null).neq('insumo_tipo', 'agro').order('fecha'),
      supabase.from('compras_insumos').select('id, insumo_nombre, fecha, proveedor, cantidad, unidad').eq('retirado', false).eq('estado_pago', 'pagado').neq('insumo_tipo', 'agro').order('fecha'),
    ])
    // Construir formulas desde BD
    const formulasObj = {
      seco: { acostumbramiento: [], recria: [], terminacion: [] },
      humedo: { acostumbramiento: [], recria: [], terminacion: [] }
    }
    ;(formulasDB || []).forEach(row => {
      if (formulasObj[row.dieta] && formulasObj[row.dieta][row.etapa]) {
        formulasObj[row.dieta][row.etapa].push({ n: row.ingrediente, kg: row.kg, c: row.color || '#888' })
      }
    })
    const procedencias = [...new Set((lotes || []).map(x => x.procedencia).filter(Boolean))].sort()
    const compradores = [...new Set((ventas || []).filter(v => v.comprador).map(v => v.comprador))].sort()
    const corralesOrdenados = (corrales || []).sort((a, b) => parseInt(a.numero) - parseInt(b.numero))
    const capMixer = {
      acostumbramiento: parseInt((cfgMixer || []).find(c => c.clave === 'capacidad_mixer_acostumbramiento')?.valor || '2000'),
      recria: parseInt((cfgMixer || []).find(c => c.clave === 'capacidad_mixer_recria')?.valor || '2500'),
      terminacion: parseInt((cfgMixer || []).find(c => c.clave === 'capacidad_mixer_terminacion')?.valor || '4200'),
    }
    const fechaTermC = (cfgMixer || []).find(c => c.clave === 'fecha_term_c')?.valor || null
    // Usar el kg_total mas reciente por corral
    // Encontrar la fecha más reciente de raciones (puede ser hoy o ayer)
    const fechasRaciones = [...new Set((racionesAyer || []).map(r => r.fecha))].sort().reverse()
    const fechaUltimaRacion = fechasRaciones[0] || null
    const kgsAyer = {}
    let dietaAyer = 'seco'
    ;(racionesAyer || []).filter(r => r.fecha === fechaUltimaRacion).forEach(r => {
      if (kgsAyer[r.corral_id] === undefined) kgsAyer[r.corral_id] = r.kg_total ?? 0
      if (r.tipo_dieta) dietaAyer = r.tipo_dieta
    })
    // Calcular próxima pesada: última pesada + 40 días
    const ultimaPesadaFecha = cfg?.fecha || cfg?.creado_en?.split('T')[0]
    let proximaPesadaCalc = null
    if (ultimaPesadaFecha) {
      const d = new Date(ultimaPesadaFecha + 'T12:00:00')
      d.setDate(d.getDate() + 40)
      proximaPesadaCalc = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    // OJO: no usar toISOString() acá — convierte a UTC, y como Argentina va 3
    // horas atrás, entre las 21:00 y la medianoche el sistema pensaría que ya
    // es "mañana" (por eso una revisión hecha a la tarde/noche podía volver a
    // aparecer como pendiente al ratito). Se arma la fecha con la hora local,
    // y también se convierte creado_en a hora local antes de comparar — la
    // fecha guardada en la base viene en UTC.
    const fechaLocal = (fechaIso) => {
      if (!fechaIso) return null
      const d = new Date(fechaIso)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    const hoy = new Date()
    const hoyStr = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`
    const revisionHoyHecha = (revisionesHoy || []).some(r => fechaLocal(r.creado_en) === hoyStr)
    const diasDesde = (fecha) => fecha ? Math.floor((new Date(hoyStr) - new Date(fecha)) / (1000 * 60 * 60 * 24)) : null
    // Solo avisar de lo que ya lleva unos días — recién cargado no es urgente
    const remitosSinPrecioViejos = (remitosSinPrecio || []).filter(r => (diasDesde(r.fecha) || 0) >= 3)
    const insumosSinRetirarViejos = (insumosSinRetirar || []).filter(r => (diasDesde(r.fecha) || 0) >= 5)
    // Si se tocó "Entendido" hace poco, no se vuelve a mostrar hasta que pase
    // la fecha guardada — pero sigue apareciendo si de verdad no se hizo nada.
    const snoozeRemitos = (cfgMixer || []).find(c => c.clave === 'alerta_remitos_snooze_hasta')?.valor
    const snoozeInsumos = (cfgMixer || []).find(c => c.clave === 'alerta_insumos_snooze_hasta')?.valor
    const remitosSinPrecioFiltrados = (snoozeRemitos && snoozeRemitos >= hoyStr) ? [] : remitosSinPrecioViejos
    const insumosSinRetirarFiltrados = (snoozeInsumos && snoozeInsumos >= hoyStr) ? [] : insumosSinRetirarViejos
    setDatos({ corrales: corralesOrdenados, proximaPesada: proximaPesadaCalc, alertas: alertas || [], procedencias, compradores, ventasSinPrecio: ventas || [], stockBajo: (stockBajo || []).filter(s => (s.cantidad_kg || 0) <= (s.minimo_kg || 0) && (!s.pedido_realizado_hasta || s.pedido_realizado_hasta < hoyStr)), stockSanitario: (stockSan || []).filter(p => !p.pedido_realizado_hasta || p.pedido_realizado_hasta < hoyStr), formulas: formulasObj, capMixer, fechaTermC, kgsAyer, dietaAyer, lotes: lotes || [], movimientos: movimientos || [], revisionHoyHecha, remitosSinPrecio: remitosSinPrecioFiltrados, insumosSinRetirar: insumosSinRetirarFiltrados })
  }

  const pantallas = {
    home:        <Home usuario={usuario} nav={nav} onLogout={onLogout} datos={datos} onReload={cargarDatos} />,
    corrales:    <Corrales usuario={usuario} mobile={true} nav={nav} />,
    ingreso:     <Ingresos usuario={usuario} mobile={true} nav={nav} />,
    pesada:      <Pesada usuario={usuario} mobile={true} nav={nav} />,
    alimentacion:<Alimentacion usuario={usuario} mobile={true} nav={nav} />,
    sanidad:     <Sanidad usuario={usuario} mobile={true} nav={nav} />,
    venta:       <Ventas usuario={usuario} mobile={true} nav={nav} />,
    novedad:     <PlaceholderMovil titulo="Novedad / Movimiento" nav={nav} />,
    servicios:   <Servicios usuario={usuario} mobile={true} nav={nav} />,
    agricultura: <Agricultura usuario={usuario} mobile={true} nav={nav} />,
    lluvia:      <LluviaMovil usuario={usuario} nav={nav} />,
  }
  return (
    <div ref={contRef} style={{ maxWidth: 420, margin: '0 auto', height: '100vh', display: 'flex', flexDirection: 'column', background: C.bg, fontFamily: C.sans, color: C.text, position: 'relative', overflow: 'hidden' }}>
      <BannerOffline />
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
        {pantallas[pantalla] || pantallas.home}
      </div>
      {avisoSalir && (
        <div style={{ position: 'absolute', bottom: 24, left: '50%', transform: 'translateX(-50%)', background: '#000C', color: '#fff', padding: '8px 16px', borderRadius: 20, fontSize: 13, zIndex: 9999, whiteSpace: 'nowrap' }}>
          Tocá atrás de nuevo para salir
        </div>
      )}
    </div>
  )
}
function Topbar({ titulo, sub, onBack, onLogout }) {
  return (
    <div style={{ background: C.surface, padding: '1rem', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, borderBottom: `1px solid ${C.border}` }}>
      {onBack && <button onClick={onBack} style={{ background: 'none', border: 'none', color: C.green, fontSize: 22, cursor: 'pointer', padding: 0, lineHeight: 1 }}>‹</button>}
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>{titulo}</div>
        {sub && <div style={{ fontSize: 11, color: C.muted, marginTop: 1 }}>{sub}</div>}
      </div>
      {onLogout && <button onClick={onLogout} style={{ background: 'none', border: `1px solid ${C.border}`, borderRadius: 6, color: C.muted, fontSize: 11, padding: '4px 10px', cursor: 'pointer', fontFamily: C.sans }}>Salir</button>}
    </div>
  )
}
function Scroll({ children }) {
  return <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>{children}</div>
}
function Home({ usuario, nav, onLogout, datos, onReload }) {
  const { proximaPesada, alertas, corrales, stockBajo, stockSanitario, remitosSinPrecio, insumosSinRetirar } = datos
  const proximaDate = proximaPesada ? new Date(proximaPesada + 'T12:00:00') : null
  const diasPesada = proximaDate ? Math.ceil((proximaDate - new Date()) / (1000 * 60 * 60 * 24)) : null
  const totalAnimales = corrales.reduce((s, c) => s + (c.animales || 0), 0)
  const esSoloLectura = usuario?.rol === 'lectura'

  const tareas = []
  if (diasPesada !== null && diasPesada <= 7) {
    tareas.push({ icon: '⚖️', titulo: 'Pesada proxima', sub: `${proximaDate.toLocaleDateString('es-AR')} - en ${diasPesada} dias`, pantalla: 'pesada', urgente: true })
  }
  alertas.slice(0, 3).forEach(a => {
    tareas.push({ icon: '💉', titulo: a.titulo, sub: a.descripcion, pantalla: 'sanidad', urgente: true })
  })
  // Stock bajo mínimo — Alimentos
  if (stockBajo && stockBajo.length > 0) {
    stockBajo.forEach(s => {
      tareas.push({ icon: '📦', titulo: `Stock bajo: ${s.insumo}`, sub: `${s.cantidad_kg?.toLocaleString('es-AR')} kg · mínimo ${s.minimo_kg?.toLocaleString('es-AR')} kg · Avisar para reponer`, pantalla: 'alimentacion', tabDestino: 'stock', urgente: true, stockId: s.id, stockTabla: 'stock_insumos' })
    })
  }
  // Stock bajo mínimo — Sanitario
  if (stockSanitario && stockSanitario.length > 0) {
    stockSanitario.filter(p => p.activo !== false && (p.cantidad_ml || 0) <= (p.minimo_stock || 0) && p.minimo_stock > 0).forEach(p => {
      tareas.push({ icon: '💊', titulo: `Stock bajo: ${p.producto}`, sub: `${(p.cantidad_ml||0).toLocaleString('es-AR')} ${p.unidad||'ml'} · mínimo ${(p.minimo_stock||0).toLocaleString('es-AR')} ${p.unidad||'ml'} · Avisar para reponer`, pantalla: 'sanidad', tabDestino: 'stock', urgente: true, stockId: p.id, stockTabla: 'stock_sanitario' })
    })
  }

  // Corrales en cuarentena próximos a vencer (ingresados hace más de 8 días)
  // Busca el lote de un corral seleccionado — si no hay uno directo (puede
  // pasar tras un movimiento PARCIAL entre corrales, donde a propósito no
  // se mueve el registro del lote porque no se sabe con certeza a cuál de
  // los dos grupos pertenece), sigue el historial de traslados hacia atrás
  // — las veces que haga falta — hasta encontrar el lote real, en vez de
  // tratar a esos animales como recién llegados. Misma lógica que ya se
  // usa en Sanidad, duplicada acá porque esta pantalla arma sus tareas por
  // separado.
  function buscarLoteDeCorralM(corralId, vistos = new Set()) {
    if (vistos.has(corralId) || vistos.size > 10) return null
    vistos.add(corralId)
    const directo = (datos.lotes || []).find(l => l.corral_cuarentena_id === corralId)
    if (directo) return directo
    const ultimoTraslado = (datos.movimientos || [])
      .filter(m => m.tipo === 'traslado' && m.corral_destino_id === corralId)
      .sort((a, b) => new Date(b.fecha) - new Date(a.fecha))[0]
    if (ultimoTraslado?.corral_origen_id) {
      return buscarLoteDeCorralM(ultimoTraslado.corral_origen_id, vistos)
    }
    return null
  }
  const corralesCuarentena = corrales.filter(c => c.rol === 'cuarentena' && (c.animales || 0) > 0)
  corralesCuarentena.forEach(c => {
    // Usar fecha del último lote en ese corral (más reciente primero)
    const ultimoLote = buscarLoteDeCorralM(c.id)
    const ultimaFecha = ultimoLote?.fecha_ingreso || ((datos.movimientos || []).find(m => m.corral_destino_id === c.id)?.fecha?.split('T')[0]) || null
    const diasDesde = ultimaFecha
      ? (() => {
          const hoy = new Date()
          const hoyStr = `${hoy.getFullYear()}-${String(hoy.getMonth()+1).padStart(2,'0')}-${String(hoy.getDate()).padStart(2,'0')}`
          const diff = new Date(hoyStr) - new Date(ultimaFecha)
          return Math.floor(diff / (1000 * 60 * 60 * 24))
        })()
      : null
    tareas.push({
      icon: '🐄',
      titulo: `Cuarentena C-${c.numero} — ${diasDesde !== null ? `${diasDesde} días` : 'fecha desconocida'}`,
      sub: `${c.animales || 0} animales · último ingreso ${ultimaFecha ? new Date(ultimaFecha + 'T12:00:00').toLocaleDateString('es-AR') : '?'}`,
      pantalla: 'sanidad',
      urgente: diasDesde === null || diasDesde >= 8
    })
  })

  // Revision bisemanal los lunes (1) y jueves (4) — pero no si ya se confirmó hoy
  const diaSemana = new Date().getDay()
  if ((diaSemana === 1 || diaSemana === 4) && !datos.revisionHoyHecha) {
    tareas.unshift({ icon: '🔍', titulo: 'Revision bisemanal de corrales', sub: 'Hoy corresponde revisar todos los corrales', pantalla: 'sanidad', tabDestino: 'revision', urgente: true })
  }

  // Estas dos alertas (remitos sin precio, insumos sin retirar) son temas de
  // gestión/pago — solo le sirven a quien maneja esa parte, no a todo el equipo.
  const puedeVerAlertasGestion = ['matias_eu@hotmail.com', 'martin@campo.com'].includes(usuario?.email) || usuario?.rol === 'secretaria'

  // Remitos sin precio acumulándose (3+ días) — avisar para que alguien lo
  // complete en Insumos antes de que se junten muchos.
  if (puedeVerAlertasGestion && remitosSinPrecio && remitosSinPrecio.length > 0) {
    const nombres = [...new Set(remitosSinPrecio.map(r => r.insumo_nombre).filter(Boolean))].slice(0, 3).join(', ')
    tareas.push({
      icon: '🧾',
      titulo: `${remitosSinPrecio.length} remito${remitosSinPrecio.length !== 1 ? 's' : ''} sin precio hace días`,
      sub: `${nombres}${remitosSinPrecio.length > 3 ? '...' : ''} · completar en Insumos, desde la compu`,
      urgente: true,
      snoozeKey: 'alerta_remitos_snooze_hasta',
    })
  }
  // Insumos ya pagados pero sin retirar hace rato — avisar para que alguien
  // vaya a buscarlos antes de que se olviden.
  if (puedeVerAlertasGestion && insumosSinRetirar && insumosSinRetirar.length > 0) {
    const porProveedor = {}
    insumosSinRetirar.forEach(r => { porProveedor[r.proveedor || 'sin proveedor'] = (porProveedor[r.proveedor || 'sin proveedor'] || 0) + 1 })
    const proveedores = Object.keys(porProveedor).slice(0, 3).join(', ')
    tareas.push({
      icon: '📦',
      titulo: `${insumosSinRetirar.length} insumo${insumosSinRetirar.length !== 1 ? 's' : ''} pagado${insumosSinRetirar.length !== 1 ? 's' : ''} sin retirar`,
      sub: `Hace más de 5 días · ${proveedores} · marcar retirado en Contactos, desde la compu`,
      urgente: true,
      snoozeKey: 'alerta_insumos_snooze_hasta',
    })
  }

  if (tareas.length === 0) {
    tareas.push({ icon: '✅', titulo: 'Sin tareas urgentes', sub: 'Todo en orden', pantalla: 'sanidad', urgente: false })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Topbar titulo="Feedlot" sub={`Hola, ${usuario?.nombre || 'Empleado'} - ${totalAnimales} animales`} onLogout={onLogout} />
      <Scroll>
        {esSoloLectura && (
          <div style={{ background: '#1A3D6B', border: `1px solid #2E5FA3`, borderRadius: 10, padding: '.75rem .9rem', marginBottom: '.9rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 16 }}>👁️</span>
            <span style={{ fontSize: 12, color: '#D6E4F5' }}>Modo solo lectura — podés ver todo, pero no se pueden guardar cambios.</span>
          </div>
        )}
        <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: '.65rem' }}>Tareas del dia</div>
        {tareas.map((t, i) => (
          <div key={i}
            style={{ background: C.surface, border: `1px solid ${t.urgente ? C.amber : C.border}`, borderRadius: 12, padding: '.9rem', marginBottom: '.65rem', display: 'flex', alignItems: 'center', gap: 12 }}>
            <div onClick={() => { 
                  if (!t.pantalla) return
                  if (t.tabDestino) { window.__sanidadTab = t.tabDestino; window.__alimentacionTab = t.tabDestino }
                  nav(t.pantalla) 
                }}
              style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, cursor: t.pantalla ? 'pointer' : 'default' }}>
              <div style={{ fontSize: 24 }}>{t.icon}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{t.titulo}</div>
                <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{t.sub}</div>
              </div>
            </div>
            {t.stockId ? (
              <button onClick={async (e) => {
                e.stopPropagation()
                const hasta = new Date(); hasta.setDate(hasta.getDate() + 4)
                const hastaStr = `${hasta.getFullYear()}-${String(hasta.getMonth() + 1).padStart(2, '0')}-${String(hasta.getDate()).padStart(2, '0')}`
                await supabase.from(t.stockTabla).update({ pedido_realizado_hasta: hastaStr }).eq('id', t.stockId)
                if (onReload) await onReload()
              }} style={{ padding: '6px 10px', fontSize: 11, fontWeight: 600, background: C.greenLight || '#1A3D2E', border: `1px solid ${C.green}`, color: C.green, borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                ✓ Pedido hecho
              </button>
            ) : t.snoozeKey ? (
              <button onClick={async (e) => {
                e.stopPropagation()
                // No se descarta del todo — vuelve a aparecer en unos días si
                // para entonces nadie lo solucionó de verdad.
                const hasta = new Date(); hasta.setDate(hasta.getDate() + 4)
                const hastaStr = `${hasta.getFullYear()}-${String(hasta.getMonth() + 1).padStart(2, '0')}-${String(hasta.getDate()).padStart(2, '0')}`
                await supabase.from('configuracion').upsert({ clave: t.snoozeKey, valor: hastaStr }, { onConflict: 'clave' })
                if (onReload) await onReload()
              }} style={{ padding: '6px 10px', fontSize: 11, fontWeight: 600, background: C.greenLight || '#1A3D2E', border: `1px solid ${C.green}`, color: C.green, borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                ✓ Entendido
              </button>
            ) : t.pantalla ? (
              <div onClick={() => nav(t.pantalla)} style={{ fontSize: 18, color: C.muted, cursor: 'pointer' }}>›</div>
            ) : null}
          </div>
        ))}
        <div style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: '.07em', margin: '1rem 0 .65rem' }}>Acciones rapidas</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {[
            { icon: '📍', label: 'Corrales', p: 'corrales' },
            { icon: '🐄', label: 'Nuevo ingreso', p: 'ingreso' },
            { icon: '⚖️', label: 'Pesada', p: 'pesada' },
            { icon: '🌾', label: 'Alimentacion', p: 'alimentacion' },
            { icon: '💊', label: 'Sanidad', p: 'sanidad' },
            { icon: '💰', label: 'Carga venta', p: 'venta' },
            ...(['matias_eu@hotmail.com','martin@campo.com','braian@campo.com','oscar@campo.com'].includes(usuario?.email) ? [{ icon: '🚜', label: 'Servicios', p: 'servicios' }] : []),
            // Agricultura: dueño, lectura y usuarios habilitados por mail (Martín: acceso completo)
            ...(usuario?.rol === 'dueno' || usuario?.rol === 'lectura' || ['martin@campo.com'].includes(usuario?.email) ? [{ icon: '🌱', label: 'Agricultura', p: 'agricultura' }] : []),
            // Lluvias: la puede cargar cualquier usuario
            { icon: '🌧️', label: 'Lluvia', p: 'lluvia' },
          ].map((a, i) => (
            <div key={i} onClick={() => nav(a.p)}
              style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10, padding: '.85rem', cursor: 'pointer', textAlign: 'center' }}>
              <div style={{ fontSize: 22, marginBottom: 4 }}>{a.icon}</div>
              <div style={{ fontSize: 12, fontWeight: 500 }}>{a.label}</div>
            </div>
          ))}
        </div>
      </Scroll>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Lluvias desde el celular (cualquier usuario): fecha, milímetros y dónde.
// Se ven en Agricultura → 🌧️ Lluvias (PC) con el total del mes por lugar.
// ─────────────────────────────────────────────────────────────────────────────
function LluviaMovil({ usuario, nav }) {
  const LUGAR_DEF = 'Bobo/Ramonda'   // donde está el feedlot
  const hoyS = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })()
  const [lugares, setLugares] = useState([LUGAR_DEF])
  const [lluvias, setLluvias] = useState([])
  const [nombres, setNombres] = useState({})
  const [form, setForm] = useState({ fecha: hoyS, mm: '', lugar: LUGAR_DEF, observaciones: '' })
  const [guardando, setGuardando] = useState(false)
  const [ok, setOk] = useState('')
  const [mesAbierto, setMesAbierto] = useState(null)
  async function cargar() {
    const desde = (() => { const d = new Date(); d.setMonth(d.getMonth() - 12); d.setDate(1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` })()
    const [{ data: ca }, { data: ll }, { data: us }] = await Promise.all([
      supabase.from('campos').select('nombre').order('nombre'),
      supabase.from('lluvias').select('*').gte('fecha', desde).order('fecha', { ascending: false }).order('creado_en', { ascending: false }),
      supabase.from('usuarios').select('id, nombre'),
    ])
    const nombresCampos = (ca || []).map(c => c.nombre)
    setLugares([LUGAR_DEF, ...nombresCampos.filter(n => n !== LUGAR_DEF)])
    setLluvias(ll || [])
    setNombres(Object.fromEntries((us || []).map(u => [u.id, u.nombre])))
  }
  useEffect(() => { cargar() }, [])
  async function guardar() {
    const mm = parseFloat(String(form.mm).replace(',', '.'))
    if (!form.fecha || !(mm >= 0)) { alert('Poné la fecha y los milímetros'); return }
    const ya = lluvias.find(l => l.fecha === form.fecha && (l.lugar || LUGAR_DEF) === form.lugar)
    if (ya && !confirm(`Ya hay ${ya.mm} mm cargados el ${new Date(form.fecha + 'T12:00:00').toLocaleDateString('es-AR')} en ${form.lugar}${ya.registrado_por && nombres[ya.registrado_por] ? ` (los cargó ${nombres[ya.registrado_por]})` : ''}. ¿Cargar igual?`)) return
    setGuardando(true)
    const { error } = await supabase.from('lluvias').insert({ fecha: form.fecha, mm, lugar: form.lugar, observaciones: form.observaciones || null, registrado_por: usuario?.id || null })
    setGuardando(false)
    if (error) { alert('No se pudo guardar: ' + error.message); return }
    setOk(`✓ ${mm} mm en ${form.lugar}`); setTimeout(() => setOk(''), 2500)
    setForm({ ...form, mm: '', observaciones: '' })
    cargar()
  }
  const inp = { width: '100%', background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 8, padding: '11px 12px', fontSize: 16, color: C.text, boxSizing: 'border-box', fontFamily: C.sans }
  const lbl = { fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', marginBottom: 4 }
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  const nombreMes = k => { const [y, m] = k.split('-'); return `${MESES[parseInt(m) - 1]} ${y}` }
  const mesS = hoyS.slice(0, 7)
  // Agrupar por mes; dentro de cada mes, total por lugar
  const porMes = {}
  lluvias.forEach(l => { const k = (l.fecha || '').slice(0, 7); (porMes[k] ||= []).push(l) })
  const totalesLugar = arr => { const t = {}; arr.forEach(l => { const k = l.lugar || LUGAR_DEF; t[k] = (t[k] || 0) + (parseFloat(l.mm) || 0) }); return t }
  const fila = l => (
    <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, background: C.surface2, border: `1px solid ${C.border}`, borderRadius: 8, padding: '.6rem .8rem', marginTop: 6, fontSize: 13 }}>
      <div>
        <div style={{ fontWeight: 600 }}>{new Date(l.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })} · {l.lugar || LUGAR_DEF}</div>
        <div style={{ fontSize: 11, color: C.muted }}>{l.registrado_por && nombres[l.registrado_por] ? `cargó ${nombres[l.registrado_por]}` : ''}{l.observaciones ? ` · ${l.observaciones}` : ''}</div>
      </div>
      <div style={{ fontSize: 16, fontWeight: 700, color: C.blue, fontFamily: C.mono }}>{parseFloat(l.mm).toLocaleString('es-AR')} mm</div>
    </div>
  )
  const tarjetaMes = (k, abierto, clickable) => {
    const arr = porMes[k] || []
    const tot = totalesLugar(arr)
    return (
      <div key={k} style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: '.85rem 1rem', marginBottom: 10 }}>
        <div onClick={clickable ? () => setMesAbierto(mesAbierto === k ? null : k) : undefined} style={{ cursor: clickable ? 'pointer' : 'default' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <div style={{ fontSize: 14, fontWeight: 700, textTransform: 'capitalize' }}>{k === mesS ? `Este mes · ${nombreMes(k)}` : nombreMes(k)}</div>
            {clickable && <span style={{ color: C.muted, fontSize: 13 }}>{abierto ? '▲' : '▼'} {arr.length} lluvia{arr.length !== 1 ? 's' : ''}</span>}
          </div>
          {Object.entries(tot).map(([l, mm]) => <div key={l} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '2px 0' }}><span>{l}</span><b style={{ color: C.blue }}>{mm.toLocaleString('es-AR')} mm</b></div>)}
          {!arr.length && <div style={{ fontSize: 12, color: C.muted }}>Sin lluvias cargadas</div>}
        </div>
        {abierto && arr.map(fila)}
      </div>
    )
  }
  const mesesAnteriores = Object.keys(porMes).filter(k => k !== mesS).sort().reverse()
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Topbar titulo="🌧️ Registrar lluvia" onBack={() => nav('home')} />
      <Scroll>
        <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, padding: '1rem', marginBottom: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div><div style={lbl}>Fecha</div><input type="date" value={form.fecha} onChange={e => setForm({ ...form, fecha: e.target.value })} style={inp} /></div>
            <div><div style={lbl}>Milímetros</div><input type="number" inputMode="decimal" value={form.mm} onChange={e => setForm({ ...form, mm: e.target.value })} placeholder="mm" style={{ ...inp, fontSize: 22, fontWeight: 700, textAlign: 'center' }} /></div>
          </div>
          <div style={lbl}>Dónde</div>
          <select value={form.lugar} onChange={e => setForm({ ...form, lugar: e.target.value })} style={{ ...inp, marginBottom: 10 }}>
            {lugares.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
          <div style={lbl}>Observación (opcional)</div>
          <input value={form.observaciones} onChange={e => setForm({ ...form, observaciones: e.target.value })} placeholder="ej. con piedra, de noche…" style={{ ...inp, marginBottom: 12 }} />
          <button onClick={guardar} disabled={guardando} style={{ width: '100%', padding: '13px', fontSize: 15, fontWeight: 700, borderRadius: 10, border: 'none', background: C.green, color: '#10200F', cursor: 'pointer' }}>{guardando ? 'Guardando…' : '💾 Guardar lluvia'}</button>
          {ok && <div style={{ textAlign: 'center', color: C.green, fontWeight: 700, marginTop: 10 }}>{ok}</div>}
        </div>
        {/* Mes en curso: con el detalle de cada lluvia */}
        {tarjetaMes(mesS, true, false)}
        {/* Meses anteriores: solo el total; tocando se despliega el detalle */}
        {mesesAnteriores.length > 0 && <div style={{ ...lbl, margin: '14px 0 6px' }}>Meses anteriores</div>}
        {mesesAnteriores.map(k => tarjetaMes(k, mesAbierto === k, true))}
      </Scroll>
    </div>
  )
}

function PlaceholderMovil({ titulo, nav }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Topbar titulo={titulo} onBack={() => nav('home')} />
      <Scroll>
        <div style={{ textAlign: 'center', padding: '3rem 1rem', color: C.muted, fontSize: 13 }}>
          Modulo en integracion.<br />Disponible pronto.
        </div>
      </Scroll>
    </div>
  )
}

