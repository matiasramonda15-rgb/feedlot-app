// Subí este número cada vez que despliegues un cambio importante — fuerza a que
// todos los celulares con la app instalada limpien la caché vieja y tomen la nueva.
const CACHE_NAME = 'feedlot-v3'

// Al instalar una versión nueva se guarda ya la app completa (la página y
// sus archivos de /assets/), para que abra sin señal desde la primera vez —
// sin tener que abrirla dos veces con conexión.
self.addEventListener('install', e => {
  self.skipWaiting()
  e.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME)
      const res = await fetch('/', { cache: 'no-store' })
      const html = await res.clone().text()
      await cache.put('/', res)
      const archivos = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]))]
      await cache.addAll(archivos)
    } catch (err) { /* sin señal al instalar: se guarda después, al usarla */ }
  })())
})

self.addEventListener('activate', e => {
  e.waitUntil(
    Promise.all([
      caches.keys().then(keys =>
        Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
      ),
      self.clients.claim(), // toma control de las pestañas/app ya abiertas, sin esperar a que se cierren
    ])
  )
})

self.addEventListener('fetch', e => {
  // Solo cachear requests GET
  if (e.request.method !== 'GET') return
  // No cachear requests a Supabase
  if (e.request.url.includes('supabase.co')) return

  // El documento principal (index.html / navegación) es la "puerta de entrada":
  // ahí es donde se define qué versión de la app se carga. Este SIEMPRE se pide
  // fresco de la red, sin pasar por caché — así, apenas hay conexión, la app
  // detecta la versión nueva. Si no hay conexión, recién ahí se usa la copia
  // guardada como respaldo.
  // Con señal muy floja (una rayita en el campo) el pedido puede quedar
  // colgado mucho rato: si en 5 segundos no contestó, se abre la copia
  // guardada (si hay) y la versión nueva se toma la próxima vez.
  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      const red = fetch(e.request, { cache: 'no-store' }).then(res => {
        const clone = res.clone()
        caches.open(CACHE_NAME).then(cache => cache.put('/', clone))
        return res
      })
      const guardada = await caches.match('/')
      if (!guardada) return red
      const espera = new Promise(resolve => setTimeout(() => resolve(guardada), 5000))
      return Promise.race([red.catch(() => guardada), espera])
    })())
    return
  }

  // Los archivos de /assets/ (JS y CSS que arma Vite) tienen nombre único por
  // versión: si ya están guardados, se usan directo sin esperar a la red.
  if (new URL(e.request.url).pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(e.request).then(guardado => guardado || fetch(e.request).then(res => {
        const clone = res.clone()
        caches.open(CACHE_NAME).then(cache => cache.put(e.request, clone))
        return res
      }))
    )
    return
  }

  // El resto de los archivos (JS, CSS, imágenes) sí se pueden cachear normalmente:
  // como Vite les pone un nombre distinto cada vez que cambian, no hay riesgo de
  // quedarse con una versión vieja — un archivo con nombre nuevo simplemente se
  // pide de nuevo.
  e.respondWith(
    fetch(e.request)
      .then(res => {
        const clone = res.clone()
        caches.open(CACHE_NAME).then(cache => cache.put(e.request, clone))
        return res
      })
      .catch(() => caches.match(e.request))
  )
})
