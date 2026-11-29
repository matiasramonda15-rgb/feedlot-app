import { useState, useEffect } from 'react'
import { supabase, setModoSoloLectura } from './supabase'
import { conTiempo, sinSenal } from './shared/offline'
import Login from './components/Login'
import AppEscritorio from './components/AppEscritorio'
import AppMovil from './mobile/AppMovil'

// ── Arranque sin señal ──────────────────────────────────────────────────────
// La sesión de Supabase vence cada 1 hora y se renueva sola, pero para
// renovarla hace falta señal. Si se abre la app en el campo sin conexión con
// la sesión vencida, Supabase dice "no hay sesión" y mandaría al login (que
// sin señal tampoco funciona). Mientras la sesión siga guardada en el celular
// (Supabase la borra solo si de verdad dejó de valer), se entra igual con esa
// copia y con los datos del usuario guardados la última vez. Al volver la
// señal, Supabase la renueva sola.
const CLAVE_SESION = 'sb-jmxulljagtgcszdxlebo-auth-token'
const CLAVE_USUARIO = 'usuario-guardado'
function sesionGuardada() {
  try {
    const s = JSON.parse(localStorage.getItem(CLAVE_SESION) || 'null')
    return s?.refresh_token && s?.user?.id ? s : null
  } catch (e) { return null }
}
function usuarioGuardado(userId) {
  try {
    const u = JSON.parse(localStorage.getItem(CLAVE_USUARIO) || 'null')
    return u && u.id === userId ? u : null
  } catch (e) { return null }
}

export default function App() {
  const [session, setSession] = useState(null)
  const [usuario, setUsuario] = useState(null)
  const [loading, setLoading] = useState(true)
  const [esMobil, setEsMobil] = useState(false)

  useEffect(() => {
    // Detectar si es móvil
    setEsMobil(window.innerWidth < 768)
    window.addEventListener('resize', () => setEsMobil(window.innerWidth < 768))

    // Verificar sesión activa
    // Si hay una sesión guardada, no se espera más de 3 s (sin señal y con la
    // sesión vencida, Supabase tarda ~30 s en rendirse)
    const espera = sesionGuardada() ? 3000 : 60000
    conTiempo(supabase.auth.getSession(), espera, { data: { session: null } }).then(({ data: { session } }) => {
      const s = session || sesionGuardada()
      setSession(s)
      if (s) cargarUsuario(s.user.id)
      else setLoading(false)
    })

    // Escuchar cambios de auth. Solo "Salir" (SIGNED_OUT) cierra la sesión de
    // verdad; si llega vacía por falta de señal, se sigue con la guardada.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const s = session || (event === 'SIGNED_OUT' ? null : sesionGuardada())
      setSession(s)
      if (s) cargarUsuario(s.user.id)
      else {
        try { localStorage.removeItem(CLAVE_USUARIO) } catch (e) { /* nada */ }
        setUsuario(null); setModoSoloLectura(false); setLoading(false)
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  async function cargarUsuario(userId) {
    const guardado = usuarioGuardado(userId)
    const { data } = (sinSenal() && guardado) ? { data: null } : await conTiempo(supabase
      .from('usuarios')
      .select('*')
      .eq('id', userId)
      .single()
      .then(r => r, () => ({ data: null })), guardado ? 4000 : 60000, { data: null })
    // Sin señal no se puede leer el usuario: se usa el guardado la última vez
    const u = data || guardado
    if (data) { try { localStorage.setItem(CLAVE_USUARIO, JSON.stringify(data)) } catch (e) { /* nada */ } }
    setUsuario(u)
    // Activar el bloqueo central de guardado si el usuario es de solo lectura —
    // a partir de acá, ningún insert/update/upsert/delete/rpc de toda la app
    // va a llegar a tocar la base, sin importar desde qué pantalla se intente.
    setModoSoloLectura(u?.rol === 'lectura')
    setLoading(false)
  }

  if (loading) return <Splash />

  if (!session) return <Login />

  // Empleados de campo y usuarios de solo lectura → app móvil (también si
  // acceden desde celu, como cualquier otro usuario)
  const esEmpleado = usuario?.rol === 'empleado' || usuario?.rol === 'encargado' || usuario?.rol === 'lectura'
 if (esEmpleado || esMobil) {
    return <AppMovil usuario={usuario} onLogout={() => { setModoSoloLectura(false); supabase.auth.signOut() }} />
  }

  return <AppEscritorio usuario={usuario} onLogout={() => { setModoSoloLectura(false); supabase.auth.signOut() }} />
}

function Splash() {
  return (
    <div style={{
      height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: '#F7F5F0', fontFamily: "'IBM Plex Sans', sans-serif"
    }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: '#1A3D6B', letterSpacing: '.1em', textTransform: 'uppercase', marginBottom: 8 }}>
          Feedlot
        </div>
        <div style={{ fontSize: 12, color: '#9E9A94' }}>Cargando...</div>
      </div>
    </div>
  )
}
