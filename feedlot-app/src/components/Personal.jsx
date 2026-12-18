import { useState, useEffect } from 'react'
import { supabase } from '../supabase'
import { hoyLocal, fechaLocal } from '../shared/dateUtils'
import { Loader } from './UI'
import { abrirReciboDoble } from '../shared/reciboLogic'
import { PAGO_INIT, ListaPagos, armarDetalleChequesTercero } from './PagoFormulario'
import { registrarMovimientoDePago, mensajeErrorPago, revertirPagoDePersonal } from '../shared/pagosLogic'

const PAGO_INIT_P = PAGO_INIT

// Las fechas vienen de la base como 'AAAA-MM-DD'. new Date('2026-09-28') las
// toma como medianoche UTC, que en Argentina es el día ANTERIOR a las 21 hs:
// por eso la tabla mostraba 27/09 para un pago del 28/09 (y un pago del 1/1
// contaba para el año anterior). Tomándolas al mediodía no se corren nunca.
const diaDe = f => new Date(f + 'T12:00:00')
const fmtCorta = f => f ? diaDe(f).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'
const fmtLarga = f => f ? diaDe(f).toLocaleDateString('es-AR') : '—'
const pesos = n => '$' + (Number(n) || 0).toLocaleString('es-AR')

// Una línea de "forma de pago" en palabras, para el recibo. Si es con cheques
// de tercero, lista cada cheque (número, banco, monto, vencimiento).
function describirFormaPago(p) {
  const caja = p.es_paralelo ? 'Caja 2' : 'Caja 1'
  const medio = p.tipo === 'e-cheq' ? 'E-cheq' : p.tipo === 'cheque' ? 'Cheque' : p.tipo === 'efectivo' ? 'Efectivo' : p.tipo === 'transferencia' ? 'Transferencia' : (p.tipo || 'Pago')
  if ((p.tipo === 'cheque' || p.tipo === 'e-cheq') && p.subtipo_cheque === 'tercero') {
    const cheques = (p.cheque_tercero_detalle || []).map(c =>
      `#${c.numero || 's/n'} ${c.banco || ''} ${pesos(c.monto)} (vto ${fmtCorta(c.fecha_vencimiento)})`.replace(/\s+/g, ' '))
    return `${medio} de tercero — ${cheques.join(' · ') || pesos(p.monto)} — ${caja}`
  }
  if ((p.tipo === 'cheque' || p.tipo === 'e-cheq') && p.subtipo_cheque === 'propio') {
    const c = p.cheque_propio || {}
    return `${medio} propio #${c.numero || 's/n'} ${c.banco || ''} ${pesos(p.monto)} (vto ${fmtCorta(c.fecha_vencimiento)}) — ${caja}`.replace(/\s+/g, ' ')
  }
  return `${medio} ${pesos(p.monto)} — ${caja}`
}


const S = {
  bg: '#F7F5F0', surface: '#fff', border: '#E2DDD6',
  text: '#1A1916', muted: '#6B6760', hint: '#9E9A94',
  accent: '#1A3D6B', accentLight: '#E8EFF8',
  green: '#1E5C2E', greenLight: '#E8F4EB',
  amber: '#7A4500', amberLight: '#FDF0E0',
  red: '#7A1A1A', redLight: '#FDF0F0',
}

const inputStyle = { width: '100%', padding: '9px 12px', border: `1px solid ${S.border}`, borderRadius: 6, fontSize: 13, background: S.surface, boxSizing: 'border-box', fontFamily: "'IBM Plex Sans', sans-serif", color: S.text }

function Label({ children }) {
  return <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 }}>{children}</div>
}

function Card({ children, style = {} }) {
  return <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 10, padding: '1.25rem', marginBottom: '1rem', ...style }}>{children}</div>
}

const TIPOS_PAGO = ['sueldo', 'jornal', 'bonificacion', 'adelanto', 'vacaciones', 'aguinaldo', 'otro']

export default function Personal({ usuario }) {
  const [loading, setLoading] = useState(true)
  const [empleados, setEmpleados] = useState([])
  const [chequesCartera, setChequesCartera] = useState([])
  const [pagos, setPagos] = useState([])
  const [empleadoSelId, setEmpleadoSelId] = useState('')
  const [editandoEmp, setEditandoEmp] = useState(null) // { id, nombre, rol, sueldo_base, tipo, aparece_en_servicios }
  const [showFormEmp, setShowFormEmp] = useState(false)
  const [showFormPago, setShowFormPago] = useState(false)
  const [guardando, setGuardando] = useState(false)

  const [formEmp, setFormEmp] = useState({ nombre: '', rol: '', sueldo_base: '', tipo: 'fijo', aparece_en_servicios: true, actividad: 'General' })
  const [formPago, setFormPago] = useState({
    empleado_id: '', fecha: hoyLocal(),
    monto: '', concepto: '', tipo: 'sueldo'
  })
  const [pagosForm, setPagosForm] = useState([{ ...PAGO_INIT_P }])

  useEffect(() => { cargar() }, [])

  async function cargar() {
    const [{ data: e }, { data: p }, { data: ch }] = await Promise.all([
      supabase.from('empleados').select('*').order('nombre'),
      supabase.from('pagos_empleados').select('*, empleados(nombre)').order('fecha', { ascending: false }),
      supabase.from('cheques').select('*').eq('tipo', 'recibido').eq('estado', 'en_cartera').order('fecha_vencimiento'),
    ])
    setEmpleados(e || [])
    setPagos(p || [])
    setChequesCartera(ch || [])
    setLoading(false)
  }

  async function guardarEditEmpleado() {
    if (!editandoEmp?.nombre?.trim()) { alert('Ingresá el nombre'); return }
    const { error } = await supabase.from('empleados').update({
      nombre: editandoEmp.nombre.trim(),
      rol: editandoEmp.rol || null,
      sueldo_base: editandoEmp.sueldo_base ? parseFloat(editandoEmp.sueldo_base) : null,
      tipo: editandoEmp.tipo || 'fijo',
      aparece_en_servicios: editandoEmp.aparece_en_servicios !== false,
      actividad: editandoEmp.actividad || 'General',
    }).eq('id', editandoEmp.id)
    if (error) { alert('Error al guardar los cambios: ' + error.message); return }
    setEditandoEmp(null)
    await cargar()
  }

  async function guardarEmpleado() {
    if (!formEmp.nombre) { alert('Ingresá el nombre'); return }
    setGuardando(true)
    const { error } = await supabase.from('empleados').insert({ nombre: formEmp.nombre, rol: formEmp.rol || null, sueldo_base: formEmp.sueldo_base ? parseFloat(formEmp.sueldo_base) : null, tipo: formEmp.tipo || 'fijo', aparece_en_servicios: formEmp.aparece_en_servicios !== false, actividad: formEmp.actividad || 'General', activo: true })
    if (error) { alert('Error al guardar el empleado: ' + error.message); setGuardando(false); return }
    await cargar()
    setShowFormEmp(false)
    setFormEmp({ nombre: '', rol: '', sueldo_base: '', tipo: 'fijo', aparece_en_servicios: true, actividad: 'General' })
    setGuardando(false)
  }

  async function guardarPago() {
    if (!formPago.empleado_id) { alert('Seleccioná un empleado'); return }
    const totalPagos = pagosForm.reduce((a, p) => a + (parseFloat(p.monto) || 0), 0)
    if (!totalPagos) { alert('Ingresá al menos una forma de pago con monto'); return }
    setGuardando(true)
    const emp = empleados.find(e => String(e.id) === String(formPago.empleado_id))
    const desc = `Personal — ${emp?.nombre || ''} · ${formPago.tipo}${formPago.concepto ? ' · ' + formPago.concepto : ''}`
    let caja_oficial_id = null, caja_paralela_id = null
    const cajaOficialIds = [], cajaParalelaIds = [], chequeEmitidoIds = []
    for (const p of pagosForm.filter(p => p.monto)) {
      const monto = parseFloat(p.monto) || 0
      if (!monto) continue
      const r = await registrarMovimientoDePago(supabase, p, {
        fecha: formPago.fecha, descripcion: desc, categoria: 'Personal', monto,
        beneficiarioCheque: emp?.nombre || null, devolverIdCheque: true,
        // Un cheque de tercero con el que se le paga a un empleado queda
        // ENTREGADO a su nombre (antes quedaba "depositado", que no es lo que
        // pasó: le pasó a Oscar y a Braian). Y se marca también si es de Caja 2.
        estadoChequeTercero: 'entregado', beneficiarioTercero: emp?.nombre || null,
        marcarTerceroEnCaja2: true,
      })
      if (r.error) { alert(mensajeErrorPago(r)); setGuardando(false); return }
      if (p.es_paralelo) { if (!caja_paralela_id) caja_paralela_id = r.cajaParalelaId; if (r.cajaParalelaId) cajaParalelaIds.push(r.cajaParalelaId) }
      else { if (!caja_oficial_id) caja_oficial_id = r.cajaOficialId; if (r.cajaOficialId) cajaOficialIds.push(r.cajaOficialId) }
      if (r.chequeEmitidoId) chequeEmitidoIds.push(r.chequeEmitidoId)
    }
    // Detalle de cada forma de pago (qué cheques, de qué caja) — lo usan el
    // recibo y el "Eliminar" para devolver los cheques a la cartera. Antes
    // Personal no lo guardaba y después no había forma de saber con qué se pagó.
    const pagosDetalle = pagosForm.filter(p => parseFloat(p.monto) > 0).map(p => ({
      ...p,
      cheque_tercero_detalle: p.subtipo_cheque === 'tercero'
        ? ((p.cheque_tercero_detalle?.length > 0) ? p.cheque_tercero_detalle : armarDetalleChequesTercero(p.cheque_tercero_ids, chequesCartera))
        : [],
    }))
    // Se guardan TODOS los ids (no solo el primero) — antes, un pago dividido
    // en varias formas de pago (ej. 2 cheques de tercero) solo recordaba la
    // última caja creada, y las anteriores quedaban sueltas sin poder
    // revertirse. Ya pasó de verdad con un pago de Oscar Ramonda.
    const { error: errPago } = await supabase.from('pagos_empleados').insert({
      ...formPago,
      monto: totalPagos,
      empleado_id: parseInt(formPago.empleado_id),
      registrado_por: usuario?.id,
      caja_oficial_id,
      caja_paralela_id,
      caja_oficial_ids: cajaOficialIds.length > 0 ? cajaOficialIds : null,
      caja_paralela_ids: cajaParalelaIds.length > 0 ? cajaParalelaIds : null,
      cheque_emitido_ids: chequeEmitidoIds.length > 0 ? chequeEmitidoIds : null,
      pagos_detalle: pagosDetalle,
    })
    if (errPago) { alert('El pago se registró en caja, pero no se pudo guardar el detalle del pago: ' + errPago.message); setGuardando(false); return }
    await cargar()
    setShowFormPago(false)
    setFormPago({ empleado_id: '', fecha: hoyLocal(), monto: '', concepto: '', tipo: 'sueldo' })
    setPagosForm([{ ...PAGO_INIT_P }])
    setGuardando(false)
  }

  async function eliminarPago(p) {
    if (!confirm('¿Eliminar este pago? Se eliminará también de la caja y se revertirá el cheque si tenía.')) return
    // Misma función que usa Caja para deshacer un pago de personal desde ahí
    // — así las dos formas de eliminar hacen exactamente lo mismo.
    const r = await revertirPagoDePersonal(supabase, p)
    if (r.error) { alert('Error al eliminar: ' + r.error.message); return }
    await cargar()
  }

  async function toggleActivo(id, activo) {
    const { error } = await supabase.from('empleados').update({ activo: !activo }).eq('id', id)
    if (error) { alert('Error: ' + error.message); return }
    await cargar()
  }

  // Resumen imprimible de todos los pagos de un empleado — pensado para
  // entregarle una copia, o para tener un registro prolijo (no es una cuenta
  // corriente como en Contactos, porque acá no hay "deuda": la empresa le
  // paga a él, en un solo sentido).
  function imprimirResumenEmpleado(emp, pagosEmp) {
    const ordenados = [...pagosEmp].sort((a, b) => diaDe(a.fecha) - diaDe(b.fecha))
    const total = ordenados.reduce((s, p) => s + (p.monto || 0), 0)
    const filas = ordenados.map(p => `
      <tr>
        <td>${p.fecha ? new Date(p.fecha + 'T12:00:00').toLocaleDateString('es-AR') : '—'}</td>
        <td>${p.tipo || '—'}</td>
        <td>${p.concepto || '—'}</td>
        <td style="text-align:right;font-family:monospace">$${(p.monto || 0).toLocaleString('es-AR')}</td>
      </tr>`).join('')
    const html = `<!DOCTYPE html><html><head><title>Resumen de pagos — ${emp.nombre}</title><style>
      @page{size:A4;margin:14mm} body{font-family:'IBM Plex Sans',Arial,sans-serif;margin:0;font-size:12px;color:#1A1916}
      h2{margin:0 0 4px;font-size:17px} p{color:#6B6760;font-size:11px;margin:0 0 16px}
      table{width:100%;border-collapse:collapse;margin-bottom:16px}
      th{text-align:left;background:#F7F5F0;padding:8px 10px;font-size:11px;color:#6B6760;text-transform:uppercase;border-bottom:2px solid #E2DDD6}
      td{padding:7px 10px;border-bottom:1px solid #f0f0f0;font-size:12px}
      tfoot td{font-weight:700;border-top:2px solid #1A1916;border-bottom:none;padding-top:10px}
      .no-print{text-align:center;margin-top:16px} @media print{.no-print{display:none}}
    </style></head><body>
      <h2>Resumen de pagos — ${emp.nombre}</h2>
      <p>${emp.rol ? emp.rol + ' · ' : ''}Emitido el ${new Date().toLocaleDateString('es-AR')} · ${ordenados.length} pago${ordenados.length !== 1 ? 's' : ''}</p>
      <table>
        <thead><tr><th>Fecha</th><th>Tipo</th><th>Concepto</th><th style="text-align:right">Monto</th></tr></thead>
        <tbody>${filas || '<tr><td colspan="4" style="text-align:center;color:#9E9A94;padding:20px">Sin pagos registrados.</td></tr>'}</tbody>
        <tfoot><tr><td colspan="3">Total</td><td style="text-align:right;font-family:monospace">$${total.toLocaleString('es-AR')}</td></tr></tfoot>
      </table>
      <div class="no-print"><button onclick="window.print()" style="padding:8px 16px;background:#1A3D6B;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px">🖨 Imprimir</button></div>
    </body></html>`
    const w = window.open('', '_blank')
    w.document.write(html)
    w.document.close()
  }

  if (loading) return <Loader />

  const empleadoSel = empleados.find(e => String(e.id) === String(empleadoSelId))
  const pagosSel = empleadoSelId ? pagos.filter(p => String(p.empleado_id) === String(empleadoSelId)) : pagos
  const anio = new Date().getFullYear()
  const pagosAnio = pagos.filter(p => diaDe(p.fecha).getFullYear() === anio)
  const totalAnio = pagosAnio.reduce((s, p) => s + (p.monto || 0), 0)
  // Gasto mensual promedio en personal: lo realmente pagado (pagos registrados)
  // en los meses cerrados desde septiembre 2026 (corte de carga completa),
  // últimos 6 como máximo. Antes mostraba la suma de los sueldos base cargados
  // en cada empleado, que no refleja lo que se paga de verdad.
  const mesHoy = new Date().toISOString().slice(0, 7)
  const porMes = {}
  pagos.forEach(p => {
    const mk = (p.fecha || '').slice(0, 7)
    if (mk >= '2026-09' && mk < mesHoy) porMes[mk] = (porMes[mk] || 0) + (parseFloat(p.monto) || 0)
  })
  const mesesProm = Object.keys(porMes).sort().slice(-6)
  const promedioMensual = mesesProm.length ? Math.round(mesesProm.reduce((s, mk) => s + porMes[mk], 0) / mesesProm.length) : 0

  return (
    <div>
      <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 3 }}>Personal</div>
      <div style={{ fontSize: 12, color: S.muted, fontFamily: 'monospace', marginBottom: '1.5rem' }}>
        Empleados · sueldos · pagos registrados
      </div>

      {/* Métricas */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: '1.5rem' }}>
        {[
          { label: 'Empleados activos', val: empleados.filter(e => e.activo).length },
          { label: `Gasto mensual promedio${mesesProm.length ? ` (${mesesProm.length} ${mesesProm.length === 1 ? 'mes' : 'meses'})` : ''}`, val: `$${promedioMensual.toLocaleString('es-AR')}` },
          { label: `Pagado en ${anio}`, val: `$${totalAnio.toLocaleString('es-AR')}`, color: S.green },
          { label: 'Pagos registrados', val: pagos.length },
        ].map((m, i) => (
          <div key={i} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem' }}>
            <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 }}>{m.label}</div>
            <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'monospace', color: m.color || S.text }}>{m.val}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr', gap: '1rem' }}>
        {/* Lista empleados */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Empleados</div>
            <button onClick={() => setShowFormEmp(!showFormEmp)}
              style={{ padding: '5px 10px', fontSize: 11, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 5, cursor: 'pointer' }}>
              + Agregar
            </button>
          </div>

          {showFormEmp && (
            <div style={{ background: S.bg, border: `1px solid ${S.border}`, borderRadius: 8, padding: '1rem', marginBottom: '1rem' }}>
              <div style={{ display: 'grid', gap: '.75rem', marginBottom: '.75rem' }}>
                <div><Label>Nombre</Label><input type="text" value={formEmp.nombre} onChange={e => setFormEmp({...formEmp, nombre: e.target.value})} style={inputStyle} /></div>
                <div><Label>Rol / cargo</Label><input type="text" value={formEmp.rol} onChange={e => setFormEmp({...formEmp, rol: e.target.value})} style={inputStyle} placeholder="ej. Encargado" /></div>
                <div><Label>Sueldo base $</Label><input type="number" value={formEmp.sueldo_base} onChange={e => setFormEmp({...formEmp, sueldo_base: e.target.value})} style={inputStyle} /></div>
                <div>
                  <Label>Tipo</Label>
                  <select value={formEmp.tipo} onChange={e => setFormEmp({...formEmp, tipo: e.target.value})} style={inputStyle}>
                    <option value="fijo">Fijo</option>
                    <option value="temporal">Temporal</option>
                  </select>
                </div>
                <div>
                  <Label>Actividad (para repartir el costo en Reportes)</Label>
                  <select value={formEmp.actividad} onChange={e => setFormEmp({...formEmp, actividad: e.target.value})} style={inputStyle}>
                    <option value="Feedlot">Feedlot (100%)</option>
                    <option value="Agricultura">Agricultura (100%)</option>
                    <option value="Servicios">Servicios (100%)</option>
                    <option value="General">General (se reparte 1/3 y 1/3 y 1/3)</option>
                  </select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" checked={formEmp.aparece_en_servicios} onChange={e => setFormEmp({...formEmp, aparece_en_servicios: e.target.checked})} id="aparece_svc" />
                  <label htmlFor="aparece_svc" style={{ fontSize: 13, cursor: 'pointer' }}>Aparece en Servicios</label>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button onClick={() => setShowFormEmp(false)} style={{ flex: 1, padding: '7px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                <button onClick={guardarEmpleado} disabled={guardando} style={{ flex: 1, padding: '7px', fontSize: 12, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? '...' : 'Guardar'}</button>
              </div>
            </div>
          )}

          <div onClick={() => setEmpleadoSelId('')}
            style={{ border: `1px solid ${!empleadoSelId ? S.accent : S.border}`, borderRadius: 8, padding: '.75rem', marginBottom: 6, cursor: 'pointer', background: !empleadoSelId ? S.accentLight : S.surface }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Todos los empleados</div>
            <div style={{ fontSize: 11, color: S.muted }}>{pagos.length} pagos registrados</div>
          </div>

          {empleados.map(e => {
            const pagosEmp = pagos.filter(p => p.empleado_id === e.id)
            const totalEmp = pagosEmp.filter(p => diaDe(p.fecha).getFullYear() === anio).reduce((s, p) => s + (p.monto || 0), 0)
            const isSel = String(e.id) === String(empleadoSelId)
            return (
              <div key={e.id} style={{ border: `1px solid ${editandoEmp?.id === e.id ? S.accent : isSel ? S.accent : S.border}`, borderRadius: 8, marginBottom: 6, overflow: 'hidden', opacity: e.activo ? 1 : 0.6 }}>
                {editandoEmp?.id !== e.id ? (
                  <div onClick={() => setEmpleadoSelId(String(e.id))}
                    style={{ padding: '.75rem', cursor: 'pointer', background: isSel ? S.accentLight : e.activo ? S.surface : S.bg }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 13, fontWeight: 600 }}>{e.nombre}</span>
                          {e.tipo === 'temporal' && <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, background: S.amberLight, color: S.amber }}>Temporal</span>}
                          {e.aparece_en_servicios && <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, background: S.accentLight, color: S.accent }}>Servicios</span>}
                          <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, background: S.purpleLight, color: S.purple }}>{e.actividad || 'sin actividad'}</span>
                        </div>
                        <div style={{ fontSize: 11, color: S.muted }}>{e.rol || '—'}</div>
                        <div style={{ fontSize: 11, fontFamily: 'monospace', marginTop: 4, display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: S.muted }}>Base: ${e.sueldo_base?.toLocaleString('es-AR') || '—'}</span>
                          <span style={{ color: S.green }}>${totalEmp.toLocaleString('es-AR')} {anio}</span>
                        </div>
                      </div>
                      <button onClick={ev => { ev.stopPropagation(); setEditandoEmp({ id: e.id, nombre: e.nombre, rol: e.rol || '', sueldo_base: e.sueldo_base ? String(e.sueldo_base) : '', tipo: e.tipo || 'fijo', aparece_en_servicios: e.aparece_en_servicios !== false, actividad: e.actividad || 'General' }) }}
                        style={{ padding: '4px 8px', fontSize: 11, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 5, cursor: 'pointer', marginLeft: 8, flexShrink: 0 }}>
                        ✏ Editar
                      </button>
                    </div>
                    <div style={{ fontSize: 10, color: e.activo ? S.green : S.hint, marginTop: 4 }}>{e.activo ? '● Activo' : '○ Inactivo'}</div>
                  </div>
                ) : (
                  <div style={{ padding: '1rem', background: S.accentLight }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: S.accent, marginBottom: 10 }}>Editar empleado</div>
                    <div style={{ display: 'grid', gap: '.75rem', marginBottom: '.75rem' }}>
                      <div><Label>Nombre</Label><input type="text" value={editandoEmp.nombre} onChange={ev => setEditandoEmp({...editandoEmp, nombre: ev.target.value})} style={inputStyle} /></div>
                      <div><Label>Rol / cargo</Label><input type="text" value={editandoEmp.rol} onChange={ev => setEditandoEmp({...editandoEmp, rol: ev.target.value})} style={inputStyle} /></div>
                      <div><Label>Sueldo base $</Label><input type="number" value={editandoEmp.sueldo_base} onChange={ev => setEditandoEmp({...editandoEmp, sueldo_base: ev.target.value})} style={inputStyle} /></div>
                      <div>
                        <Label>Tipo</Label>
                        <select value={editandoEmp.tipo} onChange={ev => setEditandoEmp({...editandoEmp, tipo: ev.target.value})} style={inputStyle}>
                          <option value="fijo">Fijo</option>
                          <option value="temporal">Temporal</option>
                        </select>
                      </div>
                      <div>
                        <Label>Actividad (para repartir el costo en Reportes)</Label>
                        <select value={editandoEmp.actividad} onChange={ev => setEditandoEmp({...editandoEmp, actividad: ev.target.value})} style={inputStyle}>
                          <option value="Feedlot">Feedlot (100%)</option>
                          <option value="Agricultura">Agricultura (100%)</option>
                          <option value="Servicios">Servicios (100%)</option>
                          <option value="General">General (se reparte 1/3 y 1/3 y 1/3)</option>
                        </select>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <input type="checkbox" checked={editandoEmp.aparece_en_servicios} onChange={ev => setEditandoEmp({...editandoEmp, aparece_en_servicios: ev.target.checked})} id={`svc_${e.id}`} />
                        <label htmlFor={`svc_${e.id}`} style={{ fontSize: 13, cursor: 'pointer' }}>Aparece en Servicios</label>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button onClick={() => setEditandoEmp(null)} style={{ flex: 1, padding: '7px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                      <button onClick={guardarEditEmpleado} style={{ flex: 1, padding: '7px', fontSize: 12, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>Guardar</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Pagos */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              {empleadoSel ? `Pagos — ${empleadoSel.nombre}` : 'Historial de pagos'}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {empleadoSel && (
                <>
                  <button onClick={() => toggleActivo(empleadoSel.id, empleadoSel.activo)}
                    style={{ padding: '6px 12px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>
                    {empleadoSel.activo ? 'Dar de baja' : 'Reactivar'}
                  </button>
                  <button onClick={() => imprimirResumenEmpleado(empleadoSel, pagosSel)}
                    style={{ padding: '6px 12px', fontSize: 12, background: 'transparent', border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 6, cursor: 'pointer' }}>
                    🖨 Imprimir resumen
                  </button>
                </>
              )}
              <button onClick={() => { setFormPago({...formPago, empleado_id: empleadoSelId}); setShowFormPago(true) }}
                style={{ padding: '6px 12px', fontSize: 12, fontWeight: 600, background: S.accent, border: `1px solid ${S.accent}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>
                + Registrar pago
              </button>
            </div>
          </div>

          {/* Detalle empleado seleccionado */}
          {empleadoSel && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: '1rem' }}>
              {[
                { label: 'Sueldo base', val: empleadoSel.sueldo_base ? `$${empleadoSel.sueldo_base.toLocaleString('es-AR')}` : '—' },
                { label: `Pagado en ${anio}`, val: `$${pagosSel.filter(p => diaDe(p.fecha).getFullYear() === anio).reduce((s, p) => s + (p.monto || 0), 0).toLocaleString('es-AR')}`, color: S.green },
                { label: 'Total histórico', val: `$${pagosSel.reduce((s, p) => s + (p.monto || 0), 0).toLocaleString('es-AR')}` },
              ].map((m, i) => (
                <div key={i} style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.85rem' }}>
                  <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase', marginBottom: 4 }}>{m.label}</div>
                  <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'monospace', color: m.color || S.text }}>{m.val}</div>
                </div>
              ))}
            </div>
          )}

          {/* Desglose mensual del año en curso */}
          {empleadoSel && (() => {
            const MESES_L = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
            const porMes = MESES_L.map((m, i) => ({
              mes: m,
              monto: pagosSel.filter(p => { const d = new Date(p.fecha + 'T12:00:00'); return d.getFullYear() === anio && d.getMonth() === i }).reduce((s, p) => s + (p.monto || 0), 0),
            }))
            const maxMonto = Math.max(...porMes.map(m => m.monto), 1)
            return (
              <div style={{ background: S.surface, border: `1px solid ${S.border}`, borderRadius: 8, padding: '.85rem 1rem', marginBottom: '1rem' }}>
                <div style={{ fontSize: 11, color: S.muted, textTransform: 'uppercase', marginBottom: 8 }}>Pagado por mes — {anio}</div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', height: 70 }}>
                  {porMes.map((m, i) => (
                    <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }} title={`${m.mes}: $${m.monto.toLocaleString('es-AR')}`}>
                      <div style={{ width: '100%', height: Math.max((m.monto / maxMonto) * 50, m.monto > 0 ? 3 : 0), background: m.monto > 0 ? S.accent : S.border, borderRadius: 2 }} />
                      <div style={{ fontSize: 9, color: S.hint }}>{m.mes}</div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}

          {showFormPago && (
            <Card>
              <div style={{ fontSize: 11, fontWeight: 600, color: S.muted, textTransform: 'uppercase', marginBottom: '1rem' }}>Nuevo pago</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                <div><Label>Empleado</Label>
                  <select value={formPago.empleado_id} onChange={e => setFormPago({...formPago, empleado_id: e.target.value})} style={inputStyle}>
                    <option value="">— Seleccioná —</option>
                    {empleados.filter(e => e.activo).map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}
                  </select>
                </div>
                <div><Label>Tipo</Label>
                  <select value={formPago.tipo} onChange={e => setFormPago({...formPago, tipo: e.target.value})} style={inputStyle}>
                    {TIPOS_PAGO.map(t => <option key={t}>{t}</option>)}
                  </select>
                </div>
                <div><Label>Fecha</Label><input type="date" value={formPago.fecha} onChange={e => setFormPago({...formPago, fecha: e.target.value})} style={inputStyle} /></div>
                <div style={{ gridColumn: '1/-1' }}><Label>Concepto</Label><input type="text" value={formPago.concepto} onChange={e => setFormPago({...formPago, concepto: e.target.value})} placeholder="ej. Sueldo abril, % cosecha..." style={inputStyle} /></div>
              </div>

              {/* Formas de pago */}
              <Label>Formas de pago</Label>
              <div style={{ marginTop: 4 }}>
                <ListaPagos pagos={pagosForm} onChangePagos={setPagosForm} chequesCartera={chequesCartera} S={S} mostrarCanje={false} soloTerceroSiParalelo />
              </div>
              <div style={{ padding: '8px 12px', background: S.greenLight, borderRadius: 6, fontSize: 13, color: S.green, fontWeight: 600, marginTop: 8, marginBottom: 12 }}>
                Total: ${pagosForm.reduce((a, p) => a + (parseFloat(p.monto) || 0), 0).toLocaleString('es-AR')}
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button onClick={() => { setShowFormPago(false); setPagosForm([{ ...PAGO_INIT_P }]) }} style={{ padding: '7px 14px', fontSize: 12, background: 'transparent', border: `1px solid ${S.border}`, color: S.muted, borderRadius: 6, cursor: 'pointer' }}>Cancelar</button>
                <button onClick={guardarPago} disabled={guardando} style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, background: S.green, border: `1px solid ${S.green}`, color: '#fff', borderRadius: 6, cursor: 'pointer' }}>{guardando ? 'Guardando...' : 'Guardar pago'}</button>
              </div>
            </Card>
          )}

          <Card>
            <div style={{ border: `1px solid ${S.border}`, borderRadius: 8, overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={{ background: S.bg }}>
                  {['Fecha','Empleado','Tipo','Concepto','Monto',''].map(h => (
                    <th key={h} style={{ padding: '9px 12px', textAlign: 'left', fontWeight: 600, color: S.muted, fontSize: 11, textTransform: 'uppercase', borderBottom: `1px solid ${S.border}` }}>{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {pagosSel.length === 0 && <tr><td colSpan={6} style={{ padding: '2rem', textAlign: 'center', color: S.hint }}>No hay pagos registrados.</td></tr>}
                  {pagosSel.map(p => (
                    <tr key={p.id} style={{ borderBottom: `1px solid ${S.border}` }}>
                      <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontSize: 12 }}>{fmtCorta(p.fecha)}</td>
                      <td style={{ padding: '9px 12px', fontWeight: 600 }}>{p.empleados?.nombre}</td>
                      <td style={{ padding: '9px 12px' }}><span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: S.accentLight, color: S.accent }}>{p.tipo}</span></td>
                      <td style={{ padding: '9px 12px', color: S.muted }}>{p.concepto || '—'}</td>
                      <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontWeight: 600, color: S.green }}>${p.monto?.toLocaleString('es-AR')}</td>
                      <td style={{ padding: '9px 12px' }}>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button onClick={async () => {
                            await abrirReciboDoble(supabase, {
                              titulo: 'Recibo de Pago',
                              fecha: fmtLarga(p.fecha),
                              filas: [
                                ['Empleado', p.empleados?.nombre || '—'],
                                ['Fecha de pago', fmtLarga(p.fecha)],
                                ['Tipo', p.tipo],
                                ['Concepto', p.concepto || '—'],
                                // Una fila por forma de pago, con cada cheque
                                // detallado. Los pagos viejos no tienen detalle
                                // guardado y salen como antes.
                                ...(Array.isArray(p.pagos_detalle) ? p.pagos_detalle : []).map((fp, i, arr) =>
                                  [arr.length > 1 ? `Forma de pago ${i + 1}` : 'Forma de pago', describirFormaPago(fp)]),
                              ],
                              montoLabel: 'TOTAL ABONADO',
                              monto: `$${p.monto?.toLocaleString('es-AR')}`,
                              colorMonto: '#1E5C2E',
                              firmaIzq: 'Firma empleado',
                              firmaDer: 'Firma empleador',
                              etiquetaCopia1: 'Copia — ' + (p.empleados?.nombre || 'empleado'),
                              etiquetaCopia2: 'Copia — Ramonda Hnos S.A.',
                            })
                          }} style={{ padding: '3px 8px', fontSize: 11, background: S.accentLight, border: `1px solid ${S.accent}`, color: S.accent, borderRadius: 5, cursor: 'pointer' }}>🖨 Recibo</button>
                          <button onClick={() => eliminarPago(p)} style={{ padding: '3px 8px', fontSize: 11, background: S.redLight, border: '1px solid #F09595', color: S.red, borderRadius: 5, cursor: 'pointer' }}>Eliminar</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
