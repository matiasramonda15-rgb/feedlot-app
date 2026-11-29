// Franja de arriba en la app del celular: avisa cuando no hay señal y cuántas
// cargas quedaron guardadas en el teléfono sin enviar. También se encarga del
// envío automático de esas cargas (al volver la señal, al volver a abrir la
// app y cada 30 s mientras haya pendientes).
import { useState } from 'react'
import { useOnline, useCola, useEnvioAutomatico, procesarCola } from '../shared/offline'

export default function BannerOffline() {
  const online = useOnline()
  const cola = useCola()
  const [aviso, setAviso] = useState('')
  const [enviando, setEnviando] = useState(false)

  const mostrarResultado = r => {
    if (r.enviados.length) {
      setAviso(`✓ Se ${r.enviados.length === 1 ? 'envió 1 carga pendiente' : `enviaron ${r.enviados.length} cargas pendientes`}`)
      setTimeout(() => setAviso(''), 4000)
      r.enviados.forEach(e => { if (e.aviso) alert(e.aviso) })
    }
  }
  useEnvioAutomatico(mostrarResultado)

  const pendientes = cola.filter(it => !it.error).length
  const conError = cola.filter(it => it.error).length

  if (aviso) return <Franja color="#4CAF82">{aviso}</Franja>
  if (!online) {
    return (
      <Franja color="#F5A623">
        📴 Sin señal{pendientes ? ` · ${pendientes} ${pendientes === 1 ? 'carga' : 'cargas'} sin enviar` : ''} — Servicios y Mercadería se pueden cargar igual
      </Franja>
    )
  }
  if (conError) return <Franja color="#F55B5B">⚠ {conError} {conError === 1 ? 'carga' : 'cargas'} con error — revisalas en Servicios / Mercadería</Franja>
  if (pendientes) {
    return (
      <Franja color="#F5A623">
        ⏳ {pendientes} {pendientes === 1 ? 'carga' : 'cargas'} sin enviar
        <button disabled={enviando} onClick={async () => { setEnviando(true); mostrarResultado(await procesarCola()); setEnviando(false) }}
          style={{ marginLeft: 10, padding: '3px 10px', fontSize: 11, fontWeight: 600, background: 'transparent', border: '1px solid currentColor', color: 'inherit', borderRadius: 6, cursor: 'pointer' }}>
          {enviando ? 'Enviando…' : 'Enviar ahora'}
        </button>
      </Franja>
    )
  }
  return null
}

function Franja({ color, children }) {
  return (
    <div style={{ background: color + '22', color, borderBottom: `1px solid ${color}`, padding: '6px 12px', fontSize: 12, fontWeight: 600, textAlign: 'center', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </div>
  )
}
