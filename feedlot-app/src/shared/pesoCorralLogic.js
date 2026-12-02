// Peso estimado de cada corral, HOY. Lo usan el Tablero (tabla de corrales y
// alerta de listos) y Ventas (tarjeta "Listos para vender", alerta y selector
// de corral), así los tres muestran siempre el mismo número.
//
// Antes cada pantalla lo calculaba distinto: Ventas tomaba el peso de la
// última pesada tal cual (sin sumarle los días que pasaron desde entonces) y
// sin estimación para corrales con una sola pesada o sin pesadas. Por eso la
// tarjeta daba 0 aunque el Tablero mostrara corrales arriba de 400 kg.

// Peso de referencia (punto medio) de cada rango de clasificación — se usa
// como último recurso para un corral sin ninguna pesada propia.
export const RANGOS_PESO = {
  A: 215, B: 245.5, C: 275.5, D: 305.5, E: 335.5, F: 365.5, G: 395.5, H: 425.5,
}

export const PESO_VENTA = 400

export function calcPesoProm(pesadaAnimales) {
  if (!pesadaAnimales || pesadaAnimales.length === 0) return null
  const conPeso = pesadaAnimales.filter(p => p.peso_promedio)
  if (conPeso.length === 0) return null
  const totalAnim = conPeso.reduce((s, p) => s + (p.cantidad || 0), 0)
  if (totalAnim === 0) return null
  return conPeso.reduce((s, p) => s + p.peso_promedio * (p.cantidad || 0), 0) / totalAnim
}

// A partir de las pesadas (con corrales(numero) y pesada_animales) arma:
// - gdpPorCorral: GDP propio del corral (necesita 2 pesadas o más)
// - ultimaPesadaPorCorral: peso y fecha de la última pesada (aunque sea una sola)
export function armarPesadasPorCorral(pesadas) {
  const gdpPorCorral = {}
  const ultimaPesadaPorCorral = {}
  const porCorral = {}
  ;(pesadas || []).forEach(p => {
    const num = p.corrales?.numero
    if (!num) return
    if (!porCorral[num]) porCorral[num] = []
    porCorral[num].push(p)
  })
  Object.entries(porCorral).forEach(([num, ps]) => {
    const sorted = [...ps].sort((a, b) => new Date(a.creado_en) - new Date(b.creado_en))
    const ultima = sorted[sorted.length - 1]
    const pesoUltima = calcPesoProm(ultima.pesada_animales)
    if (pesoUltima) ultimaPesadaPorCorral[num] = { peso: pesoUltima, fecha: ultima.creado_en }
    if (sorted.length >= 2) {
      const primera = sorted[0]
      const diasDiff = Math.max(1, (new Date(ultima.creado_en) - new Date(primera.creado_en)) / 86400000)
      const pesoPrimera = calcPesoProm(primera.pesada_animales)
      if (pesoPrimera && pesoUltima) {
        gdpPorCorral[num] = {
          gdp: (pesoUltima - pesoPrimera) / diasDiff,
          pesoUltimaPesada: pesoUltima,
          fechaUltimaPesada: ultima.creado_en,
          diasEngorde: Math.round(diasDiff),
        }
      }
    }
  })
  return { gdpPorCorral, ultimaPesadaPorCorral }
}

// Peso estimado al día de hoy de un corral. Devuelve
// { pesoActual, gdp, esEstimado, base } o null si no hay con qué estimar.
//  1) Con GDP propio (2+ pesadas): última pesada + GDP propio × días desde esa pesada.
//  2) Con una sola pesada: esa pesada + GDP promedio 6 meses × días.
//  3) Sin pesadas, corral clasificado: punto medio del rango + GDP promedio × días
//     desde que se clasificó.
// "esEstimado" queda en true cuando el peso no es el de una pesada de hoy.
export function estimarPesoCorral(corral, { gdpPorCorral = {}, ultimaPesadaPorCorral = {}, gdpGlobal = null } = {}) {
  if (!corral) return null
  const diasDesde = f => Math.max(0, (new Date() - new Date(f)) / 86400000)
  const propio = gdpPorCorral[corral.numero]
  if (propio) {
    // Si el GDP propio salió negativo o en cero (datos raros, mezcla de
    // corrales), no se usa para proyectar: se usa el promedio general.
    const gdpProy = propio.gdp > 0 ? propio.gdp : gdpGlobal
    const dias = diasDesde(propio.fechaUltimaPesada)
    const pesoActual = propio.pesoUltimaPesada + (gdpProy ? gdpProy * dias : 0)
    return { pesoActual, gdp: propio.gdp, esEstimado: dias >= 1 && !!gdpProy, base: 'gdp_propio', diasEngorde: propio.diasEngorde }
  }
  const ultima = ultimaPesadaPorCorral[corral.numero]
  if (ultima) {
    const dias = diasDesde(ultima.fecha)
    return {
      pesoActual: ultima.peso + (gdpGlobal ? gdpGlobal * dias : 0),
      gdp: gdpGlobal,
      esEstimado: dias >= 1 && !!gdpGlobal,
      base: 'una_pesada',
    }
  }
  if (corral.rol === 'clasificado' && corral.sub && RANGOS_PESO[corral.sub] && gdpGlobal && corral.actualizado) {
    return {
      pesoActual: RANGOS_PESO[corral.sub] + gdpGlobal * diasDesde(corral.actualizado),
      gdp: gdpGlobal,
      esEstimado: true,
      base: 'rango',
    }
  }
  return null
}

// Mapa numero de corral → peso estimado, para todos los corrales dados.
export function estimarPesosCorrales(corrales, datos) {
  const out = {}
  ;(corrales || []).forEach(c => {
    const g = estimarPesoCorral(c, datos)
    if (g) out[c.numero] = g
  })
  return out
}
