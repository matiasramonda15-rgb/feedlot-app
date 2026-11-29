// ─────────────────────────────────────────────────────────────────────────────
// Modo sin conexión (por ahora solo lo usa Servicios en el celular)
//
// Tres piezas:
//  1. CACHÉ de datos de consulta: la última vez que hubo señal se guardan en
//     el celular las listas que hacen falta para completar un formulario
//     (campos, lotes, campañas, empleados, clientes, stock). Sin señal, la
//     pantalla arma los desplegables con eso.
//  2. COLA de cargas pendientes: lo que se guarda sin señal queda en el
//     celular (localStorage) con todo lo necesario para mandarlo después.
//  3. ENVÍO: cuando vuelve la señal (o cada 30 s mientras haya pendientes)
//     se manda todo, en el orden en que se cargó.
//
// Cada tipo de carga (ej. 'servicio') registra su propia función de envío con
// registrarProcesador(). Esa función recibe la carga y un "progreso" que se
// guarda paso a paso: si la señal se corta a mitad de camino (ej. ya se creó
// el servicio pero no la orden de Agricultura), al reintentar se sigue desde
// donde quedó en vez de duplicar lo que ya se había guardado.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect } from 'react'
import { supabase } from '../supabase'

const CLAVE_COLA = 'cola-offline'
const PREFIJO_CACHE = 'cache-offline:'
const EVENTO = 'cola-offline-cambio'

// ── Caché de datos de consulta ──────────────────────────────────────────────
export function guardarCache(clave, datos) {
  try { localStorage.setItem(PREFIJO_CACHE + clave, JSON.stringify({ datos, t: Date.now() })) } catch (e) { /* lleno */ }
}
export function leerCache(clave) {
  try {
    const g = localStorage.getItem(PREFIJO_CACHE + clave)
    return g ? JSON.parse(g) : null // { datos, t }
  } catch (e) { return null }
}

// ── ¿Es un error de señal o un error "de verdad"? ───────────────────────────
// Sin señal, Supabase no tira excepción: devuelve { error } con mensajes tipo
// "Failed to fetch" (Chrome), "Load failed" (iPhone) o "NetworkError". Un
// token vencido mientras no había señal también se reintenta (se renueva solo
// al volver la conexión). Cualquier otro error (dato inválido, permisos) NO
// se reintenta: queda marcado para que alguien lo vea.
export function esErrorDeRed(error) {
  if (!error) return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  const msg = String(error.message || error || '')
  return /failed to fetch|load failed|networkerror|network request failed|fetch failed|timeout|jwt expired|aborted/i.test(msg)
}

// Espera una promesa como máximo `ms`; si no llegó, devuelve `siVence`.
// Hace falta porque con la sesión vencida y sin señal, Supabase reintenta
// renovarla durante ~30 s antes de dar error, y todo pedido queda esperando.
export function conTiempo(promesa, ms, siVence) {
  return Promise.race([Promise.resolve(promesa), new Promise(r => setTimeout(() => r(siVence), ms))])
}
export const sinSenal = () => typeof navigator !== 'undefined' && navigator.onLine === false

// ── Cola ────────────────────────────────────────────────────────────────────
function leerCola() {
  try { return JSON.parse(localStorage.getItem(CLAVE_COLA) || '[]') } catch (e) { return [] }
}
function escribirCola(cola) {
  try { localStorage.setItem(CLAVE_COLA, JSON.stringify(cola)) } catch (e) { /* lleno */ }
  try { window.dispatchEvent(new CustomEvent(EVENTO)) } catch (e) { /* nada */ }
}
function actualizarItem(id, cambios) {
  escribirCola(leerCola().map(it => it.id === id ? { ...it, ...cambios } : it))
}

export function encolar(tipo, payload, resumen) {
  const id = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)
  escribirCola([...leerCola(), { id, tipo, payload, resumen: resumen || tipo, creado: Date.now(), progreso: {}, error: null }])
  return id
}
export function verCola() { return leerCola() }

// ── Ids provisorios ─────────────────────────────────────────────────────────
// Algo creado sin señal (ej. un registro de mercadería) todavía no tiene id
// en la base: se le da uno provisorio ('tmp-...') y lo que se cargue colgado
// de él (los camiones) lo usa. Al enviarse, se anota cuál es el id real.
const CLAVE_IDS = 'ids-offline'
export const esIdProvisorio = id => String(id || '').startsWith('tmp-')
export function nuevoIdProvisorio() { return 'tmp-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }
export function guardarIdReal(tmp, real) {
  try { const m = JSON.parse(localStorage.getItem(CLAVE_IDS) || '{}'); m[tmp] = real; localStorage.setItem(CLAVE_IDS, JSON.stringify(m)) } catch (e) { /* nada */ }
}
export function idReal(id) {
  if (!esIdProvisorio(id)) return id
  try { return JSON.parse(localStorage.getItem(CLAVE_IDS) || '{}')[id] || null } catch (e) { return null }
}
export function descartarItem(id) { escribirCola(leerCola().filter(it => it.id !== id)) }
export function reintentarItem(id) { actualizarItem(id, { error: null }) }

// ── Procesadores por tipo ───────────────────────────────────────────────────
const procesadores = {}
// fn(payload, progreso, guardarProgreso) → { aviso? }  — tira { error } si falla
export function registrarProcesador(tipo, fn) { procesadores[tipo] = fn }

let procesando = null
// Manda todo lo pendiente. Devuelve { enviados: [...], conError: [...], quedan }
// soloId: procesa únicamente esa carga (se usa al guardar con señal, para
// saber enseguida cómo le fue a ESA carga).
export function procesarCola(soloId) {
  if (procesando) return procesando.then(() => procesarCola(soloId))
  const tarea = (async () => {
    const res = { enviados: [], conError: [], quedan: 0 }
    try {
      const pendientes = leerCola().filter(it => !it.error && (!soloId || it.id === soloId))
      if (!pendientes.length) return res
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return res
      // Antes de mandar, asegurar una sesión válida: si el token venció
      // mientras no había señal, getSession() lo renueva acá. Si no hay
      // sesión (o no se pudo renovar), se espera al próximo intento.
      const r = await conTiempo(supabase.auth.getSession(), 8000, null)
      if (!r?.data?.session) return res
      for (const item of pendientes) {
        const fn = procesadores[item.tipo]
        if (!fn) continue
        const progreso = { ...(item.progreso || {}) }
        const guardarProgreso = cambios => { Object.assign(progreso, cambios); actualizarItem(item.id, { progreso: { ...progreso } }) }
        try {
          const r = await fn(item.payload, progreso, guardarProgreso)
          descartarItem(item.id)
          res.enviados.push({ ...item, aviso: r?.aviso || null, data: r?.data || null })
        } catch (e) {
          const error = e?.error || e
          if (esErrorDeRed(error)) break // sin señal de nuevo: se sigue después, desde donde quedó
          // Si todavía no se había guardado nada, el error se puede mostrar y
          // descartar; si ya se guardó una parte, queda en la lista para verlo.
          actualizarItem(item.id, { error: String(error?.message || error) })
          res.conError.push({ ...item, error: String(error?.message || error), sinNadaGuardado: !Object.keys(progreso).length })
        }
      }
    } finally {
      res.quedan = leerCola().length
    }
    return res
  })()
  // (se libera recién cuando termina — si se liberara adentro, cuando no hay
  // nada que esperar quedaría trabado para siempre)
  procesando = tarea.finally(() => { if (procesando === tareaEnCurso) procesando = null })
  const tareaEnCurso = procesando
  return tarea
}

// ── Hooks para la interfaz ──────────────────────────────────────────────────
export function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return online
}

export function useCola(tipo) {
  const filtrar = () => leerCola().filter(it => !tipo || it.tipo === tipo)
  const [cola, setCola] = useState(filtrar)
  useEffect(() => {
    const h = () => setCola(filtrar())
    window.addEventListener(EVENTO, h)
    window.addEventListener('storage', h)
    return () => { window.removeEventListener(EVENTO, h); window.removeEventListener('storage', h) }
  }, [tipo])
  return cola
}

// Envío automático: al abrir, al volver la señal, al volver a la app y cada
// 30 s mientras haya pendientes. onEnviados recibe lo que se mandó.
export function useEnvioAutomatico(onResultado) {
  useEffect(() => {
    let vivo = true
    const intentar = async () => {
      if (!leerCola().some(it => !it.error)) return
      const r = await procesarCola()
      if (vivo && onResultado && (r.enviados.length || r.conError.length)) onResultado(r)
    }
    intentar()
    const vis = () => { if (document.visibilityState === 'visible') intentar() }
    window.addEventListener('online', intentar)
    document.addEventListener('visibilitychange', vis)
    const t = setInterval(intentar, 30000)
    return () => { vivo = false; window.removeEventListener('online', intentar); document.removeEventListener('visibilitychange', vis); clearInterval(t) }
  }, [])
}
