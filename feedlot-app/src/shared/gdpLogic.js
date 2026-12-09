// Lógica compartida de indicadores del feedlot (GDP, permanencia, conversión,
// consumo diario) — la misma que se usa en Reportes y en el Tablero, para que
// nunca queden desincronizados ni haya dos cálculos distintos del mismo número.
//
// Arreglos de julio 2026 ya incluidos acá:
// - La existencia (cuántos animales había en una fecha pasada) se reconstruye
//   PARA ATRÁS desde el conteo real de HOY (siempre correcto), en vez de sumar
//   todo el historial de ingresos/ventas desde el principio de los tiempos
//   (que no está completo porque el sistema es nuevo).
// - El mes en curso usa "hoy" como fin del período, no el fin de mes teórico
//   (si no, se cuentan días que todavía no pasaron y que por lo tanto no
//   tienen ventas, inflando la permanencia).
// - La conversión usa el % de materia seca real de cada insumo (cargado en
//   Alimentación → Fórmulas de mixer), no un % fijo aproximado.
// - Los promedios (3/6/12 meses) excluyen del todo (numerador Y peso) los
//   meses sin conversión calculable, en vez de contarlos como cero.

// Arma los diccionarios de % materia seca por insumo y composición de cada
// fórmula, a partir de los datos ya cargados de stock_insumos y formulas_mixer.
export function construirLookupsMS(stock, formulasMixer) {
  const pctMSPorInsumo = {}
  ;(stock || []).forEach(s => { pctMSPorInsumo[s.insumo] = s.pct_ms || 0 })
  const formulasPorDietaEtapa = {}
  ;(formulasMixer || []).forEach(f => {
    const key = `${f.dieta}_${f.etapa}`
    if (!formulasPorDietaEtapa[key]) formulasPorDietaEtapa[key] = []
    formulasPorDietaEtapa[key].push({ n: f.ingrediente, kg: f.kg })
  })
  return { pctMSPorInsumo, formulasPorDietaEtapa }
}

// Kg de materia seca real de una ración (separa rollo extra del mixer, y aplica
// el % MS de cada insumo de la fórmula correspondiente)
export function kgMSDeRacion(r, lookups) {
  const { pctMSPorInsumo, formulasPorDietaEtapa } = lookups
  const kgRollo = r.kg_rollo_extra || (r.solo_rollo ? (r.kg_total || 0) : 0)
  const kgMixer = (r.kg_total || 0) - kgRollo
  let msTotal = 0
  if (kgRollo > 0) {
    const msRollo = pctMSPorInsumo['Rollo (heno)'] || 0
    msTotal += kgRollo * msRollo / 100
  }
  if (kgMixer > 0) {
    const etapa = r.mezclador === 'Acostumbramiento' ? 'acostumbramiento' : r.mezclador === 'Recria' ? 'recria' : 'terminacion'
    const dietaR = r.tipo_dieta || 'seco'
    const formula = formulasPorDietaEtapa[`${dietaR}_${etapa}`] || []
    formula.forEach(ing => {
      const kgIng = ing.kg * kgMixer / 100
      const msIng = pctMSPorInsumo[ing.n] ?? 0
      msTotal += kgIng * msIng / 100
    })
  }
  return msTotal
}

// Calcula GDP, permanencia, conversión y consumo diario para un período dado.
// corralesData: array de corrales (para la existencia real de hoy)
export function calcMesGDP(lotesData, ventasData, racionesData, fechaInicio, fechaFin, existenciaActualGlobal, lookups) {
  const dias = Math.round((fechaFin - fechaInicio) / 86400000)
  if (dias <= 0) return null
  const hoy = new Date()

  function existenciaEn(fecha) {
    const ingresosDespues = lotesData.filter(l => {
      const f = new Date(l.fecha_ingreso + 'T12:00:00')
      return f > fecha && f <= hoy
    }).reduce((s, l) => s + (l.cantidad || 0), 0)
    const ventasDespues = ventasData.filter(v => {
      const f = new Date(v.creado_en)
      return f > fecha && f <= hoy
    }).reduce((s, v) => s + (v.cantidad || 0), 0)
    return Math.max(0, existenciaActualGlobal - ingresosDespues + ventasDespues)
  }

  const lotesPeriodo = lotesData.filter(l => {
    const f = new Date(l.fecha_ingreso + 'T12:00:00')
    return f >= fechaInicio && f < fechaFin
  })
  const cabIngresadas = lotesPeriodo.reduce((s, l) => s + (l.cantidad || 0), 0)
  const kgIngresados = lotesPeriodo.reduce((s, l) => s + (l.kg_bascula || 0), 0)

  const ventasPeriodo = ventasData.filter(v => {
    const f = new Date(v.creado_en)
    return f >= fechaInicio && f < fechaFin
  })
  const cabVendidas = ventasPeriodo.reduce((s, v) => s + (v.cantidad || 0), 0)
  // Peso de venta DESBASTADO (kg neto), igual que el de ingreso. Antes se
  // usaba el peso vivo (lleno) contra un ingreso desbastado, y el GDP daba
  // ~0,25 kg/día de más. Si una venta no tiene kg neto, se desbasta el vivo
  // con su % de desbaste.
  const kgNetoVenta = v => (parseFloat(v.kg_neto) > 0) ? parseFloat(v.kg_neto) : (parseFloat(v.kg_vivo_total) || 0) * (1 - (parseFloat(v.desbaste_pct) || 0) / 100)
  const kgVendidos = ventasPeriodo.reduce((s, v) => s + kgNetoVenta(v), 0)
  const kgVendidosVivo = ventasPeriodo.reduce((s, v) => s + (parseFloat(v.kg_vivo_total) || 0), 0)

  if (cabIngresadas === 0 || cabVendidas === 0 || kgIngresados === 0 || kgVendidos === 0) return null

  const pesoProm_ingreso = kgIngresados / cabIngresadas
  const pesoProm_venta = kgVendidos / cabVendidas
  const pesoProm_venta_vivo = kgVendidosVivo / cabVendidas

  // Consumo diario por animal (promedio de kg_dia/animales_ese_dia, por cada día con raciones)
  const racionesPeriodo = (racionesData || []).filter(r => {
    const f = new Date(r.creado_en)
    return f >= fechaInicio && f < fechaFin
  })
  const porDia = {}
  racionesPeriodo.forEach(r => {
    const dia = r.creado_en.split('T')[0]
    if (!porDia[dia]) porDia[dia] = { kgTotal: 0, animales: 0, animalesReal: 0, corralesVistos: new Set() }
    porDia[dia].kgTotal += r.kg_total || 0
    if (r.corral_id && !porDia[dia].corralesVistos.has(r.corral_id)) {
      // "animales" (con respaldo del conteo actual del corral) sirve para
      // estimar el consumo diario, donde no importa tanto si ese día puntual
      // no tenía el dato cargado. "animalesReal" es SOLO el valor cargado
      // ese mismo día — nunca el conteo de HOY — porque se usa para
      // reconstruir la existencia histórica, y ahí meter el número de hoy
      // en una fecha vieja da un salto falso (pasó con julio: los primeros
      // días de ese mes no tenían el dato cargado todavía).
      porDia[dia].animales += (r.cantidad_animales ?? r.corrales?.animales) || 0
      if (r.cantidad_animales != null) porDia[dia].animalesReal += r.cantidad_animales
      porDia[dia].corralesVistos.add(r.corral_id)
    }
  })
  const diasConDatos = Object.values(porDia).filter(d => d.animales > 0 && d.kgTotal > 0)
  const diasOrdenados = Object.entries(porDia).filter(([, d]) => d.animalesReal > 0).sort((a, b) => a[0].localeCompare(b[0]))
  const consumoDiario = diasConDatos.length > 0
    ? diasConDatos.reduce((s, d) => s + d.kgTotal / d.animales, 0) / diasConDatos.length
    : null
  const consumoDiarioCalc = consumoDiario && consumoDiario <= 30 ? consumoDiario : null

  // La existencia se calcula con el conteo diario REAL que ya se carga en
  // Alimentación (cuántos animales había ese día en cada corral) — no
  // reconstruyendo "hacia atrás" desde el total de HOY. Un mes ya cerrado
  // tiene que quedar fijo: antes, cualquier venta o ingreso de HOY corría
  // el número de existencia (y con él, GDP, permanencia y conversión) de
  // TODOS los meses pasados por igual, aunque ya estuvieran cerrados hace
  // rato — eso es lo que se veía saltar de un día para el otro. Si no hay
  // datos de Alimentación para ese mes (meses muy viejos, antes de que se
  // empezara a cargar), se usa el método viejo como respaldo.
  // Se promedian los primeros/últimos 3 días con datos (no un solo día
  // suelto) — si justo el primer o el último día tiene una carga
  // incompleta (ej. faltó cargar un corral ese día en particular), un solo
  // día pinchado no distorsiona todo el "inicio → fin" del mes.
  const promedioExtremos = (entradas) => entradas.length > 0 ? entradas.reduce((s, [, d]) => s + d.animalesReal, 0) / entradas.length : null
  const stockInicial = diasOrdenados.length > 0 ? promedioExtremos(diasOrdenados.slice(0, 3)) : existenciaEn(fechaInicio)
  const stockFinalReal = diasOrdenados.length > 0 ? promedioExtremos(diasOrdenados.slice(-3)) : Math.max(0, existenciaEn(fechaInicio) + cabIngresadas - cabVendidas)
  const stockFinal = Math.max(0, stockFinalReal)
  // Mismo criterio acá: solo días con el dato realmente cargado ese día,
  // nunca el respaldo del conteo de hoy — este es el número que alimenta
  // GDP, permanencia y la ganancia por animal, así que tiene que ser
  // igual de confiable que el de arriba.
  const diasConDatosReal = Object.values(porDia).filter(d => d.animalesReal > 0 && d.kgTotal > 0)
  const existenciaPromedio = diasConDatosReal.length > 0
    ? diasConDatosReal.reduce((s, d) => s + d.animalesReal, 0) / diasConDatosReal.length
    : (stockInicial + stockFinal) / 2
  if (existenciaPromedio <= 0) return null

  const permanencia = (existenciaPromedio * dias) / cabVendidas
  const variacionStock = stockInicial > 0 ? ((stockFinal - stockInicial) / stockInicial) * 100 : 0
  // Cabezas que no cierran: lo que hay al final contra lo que debería haber
  // (inicio + ingresados − vendidos). La variación de stock de arriba es real
  // (ej. un mes con ventas y sin compras baja la existencia); lo que hay que
  // mirar es esto: muertes, animales sin registrar o errores de carga.
  // Se mide entre el primer y el último día con conteo cargado en
  // Alimentación, y con las compras/ventas de ese mismo tramo (si el mes
  // arrancó a cargarse a mitad, no se mezclan movimientos de antes).
  let cabSinExplicar = null, cabMuertes = 0, cabAjusteConteo = 0
  if (diasOrdenados.length >= 2) {
    // El conteo de cada día se carga a la mañana, con la comida: refleja lo
    // que pasó HASTA el día anterior (lo que se vende o entra ese día recién
    // aparece en el conteo del día siguiente). Por eso se mide del conteo
    // del primer día del mes al conteo del primer día del mes SIGUIENTE, con
    // los movimientos del mes completo [inicio, fin). Antes se cortaba en el
    // último día del mes y con (inicio, fin]: una compra del día 1 o una
    // venta del último día quedaban afuera o adentro de más y aparecían como
    // "cabezas sin explicar" (pasó en octubre: +25 = el lote de Minetti del
    // 01/10; en septiembre: +16 = la venta a Bertea del 30/09).
    const [d0, e0] = diasOrdenados[0]
    let [d1, e1] = diasOrdenados[diasOrdenados.length - 1]
    const d1Mes = d1
    const finIso = `${fechaFin.getFullYear()}-${String(fechaFin.getMonth() + 1).padStart(2, '0')}-${String(fechaFin.getDate()).padStart(2, '0')}`
    const limiteIso = (() => { const x = new Date(fechaFin); x.setDate(x.getDate() + 4); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` })()
    const sig = {}
    ;(racionesData || []).forEach(r => {
      const dia = (r.creado_en || '').split('T')[0]
      if (dia < finIso || dia > limiteIso || !r.corral_id || r.cantidad_animales == null) return
      if (!sig[dia]) sig[dia] = { animalesReal: 0, vistos: new Set() }
      if (sig[dia].vistos.has(r.corral_id)) return
      sig[dia].vistos.add(r.corral_id); sig[dia].animalesReal += r.cantidad_animales
    })
    const primerDiaSig = Object.keys(sig).sort()[0]
    if (primerDiaSig) { d1 = primerDiaSig; e1 = sig[primerDiaSig] }
    const local = f => { const x = new Date(f); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
    const ing = lotesData.filter(l => l.fecha_ingreso >= d0 && l.fecha_ingreso < d1).reduce((t, l) => t + (l.cantidad || 0), 0)
    const ven = ventasData.filter(v => { const f = local(v.creado_en); return f >= d0 && f < d1 }).reduce((t, v) => t + (v.cantidad || 0), 0)
    // Muertes (Sanidad) y ajustes por conteo físico (Corrales) del mismo tramo
    // La muerte se cuenta el día en que se CARGÓ (no el día en que murió el
    // animal): el corral la descuenta recién cuando se carga, igual que las
    // ventas. Una muerte del 29/11 cargada el 01/12 aparecía como +1 cab
    // "sin explicar" en noviembre y −1 en diciembre.
    const fechaMuerte = m => { const c = m.creado_en ? local(m.creado_en) : null; return c && c > (m.fecha || '') ? c : m.fecha }
    const muertes = (lookups?.mortalidad || []).filter(m => { const f = fechaMuerte(m); return f >= d0 && f < d1 }).reduce((t, m) => t + (parseInt(m.cantidad) || 0), 0)
    // Los ajustes por conteo siguen con el tramo de antes (hasta el último
    // conteo del mes): las correcciones de datos del 31/08 a la noche eran de
    // corrales que no figuraban en los conteos, y con el tramo nuevo
    // aparecían como diferencia falsa en agosto.
    const ajustes = (lookups?.ajustesStock || []).filter(a => { const f = local(a.fecha); return f >= d0 && f < d1Mes }).reduce((t, a) => t + (parseInt(a.cantidad) || 0), 0)
    cabMuertes = muertes; cabAjusteConteo = ajustes
    cabSinExplicar = Math.round(e1.animalesReal - (e0.animalesReal + ing - ven - muertes + ajustes))
  }
  const existenciaCorregida = Math.max(stockInicial, stockFinal)
  const permanenciaCorregida = existenciaCorregida > 0 ? (existenciaCorregida * dias) / cabVendidas : permanencia

  const gdp = permanencia > 0 ? (pesoProm_venta - pesoProm_ingreso) / permanencia : null
  const gdpCorregido = permanenciaCorregida > 0 ? (pesoProm_venta - pesoProm_ingreso) / permanenciaCorregida : null

  const kgAlimento = racionesPeriodo.reduce((s, r) => s + (r.kg_total || 0), 0)
  const kgAlimentoMS = lookups ? racionesPeriodo.reduce((s, r) => s + kgMSDeRacion(r, lookups), 0) : null

  const conversion = gdp && consumoDiarioCalc && kgAlimentoMS != null ? (kgAlimentoMS / (gdp * existenciaPromedio * dias)) : null
  const conversionCorregida = gdpCorregido && consumoDiarioCalc && kgAlimentoMS != null ? (kgAlimentoMS / (gdpCorregido * existenciaPromedio * dias)) : null
  // Kg producidos estimados = cuánto engordó, en total, todo lo que había en el
  // feedlot en el período (GDP diario × cuántos animales en promedio × cuántos días)
  const kgProducidos = gdp ? gdp * existenciaPromedio * dias : null
  const kgProducidosCorregido = gdpCorregido ? gdpCorregido * existenciaPromedio * dias : null

  return {
    dias, stockInicial, stockFinal, existenciaPromedio, cabIngresadas, kgIngresados,
    cabVendidas, kgVendidos, pesoProm_ingreso, pesoProm_venta, pesoProm_venta_vivo, permanencia, permanenciaCorregida,
    variacionStock, cabSinExplicar, cabMuertes, cabAjusteConteo, gdp, gdpCorregido, consumoDiario, consumoDiarioCalc, kgAlimento, kgAlimentoMS,
    conversion, conversionCorregida, kgProducidos, kgProducidosCorregido,
  }
}

// Promedio ponderado de N meses — pondera por "cabeza-días" (existenciaPromedio × dias)
// de cada mes. La conversión se promedia solo entre los meses que tienen un valor
// válido: si un mes no aporta numerador, tampoco debe aportar peso al denominador.
export function promMovil(meses, n) {
  const ultimos = meses.slice(-n).filter(m => m.gdp)
  if (ultimos.length === 0) return null
  const totalAnim = ultimos.reduce((s, m) => s + m.existenciaPromedio * m.dias, 0)
  const mesesConConversion = ultimos.filter(m => m.conversion)
  const pesoConversion = mesesConConversion.reduce((s, m) => s + m.existenciaPromedio * m.dias, 0)
  return {
    gdp: ultimos.reduce((s, m) => s + m.gdp * m.existenciaPromedio * m.dias, 0) / totalAnim,
    conversion: mesesConConversion.length > 0
      ? mesesConConversion.reduce((s, m) => s + m.conversion * m.existenciaPromedio * m.dias, 0) / pesoConversion
      : null,
    permanencia: Math.round(ultimos.reduce((s, m) => s + m.permanencia * m.existenciaPromedio * m.dias, 0) / totalAnim),
  }
}

// Función de conveniencia todo-en-uno: dado los datos ya cargados, arma los
// últimos 12 meses y devuelve mesActual + promedios móviles de 3/6/12 meses.
export function calcularIndicadoresFeedlot({ corrales, lotes, ventas, raciones, stock, formulasMixer, mortalidad = [], ajustesStock = [] }) {
  const existenciaActualGlobal = (corrales || []).reduce((s, c) => s + (c.animales || 0), 0)
  const lookups = { ...construirLookupsMS(stock, formulasMixer), mortalidad, ajustesStock }
  const hoy = new Date()

  const mesesGDP = []
  for (let i = 0; i < 12; i++) {
    const inicio = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1)
    // Para el mes actual, el límite de arriba tiene que ser el inicio de
    // MAÑANA, no el momento exacto de ahora — si no, un ingreso cargado hoy
    // mismo queda afuera del cálculo cuando se mira la pantalla antes del
    // mediodía (los lotes se comparan al mediodía de su fecha, así que
    // "ahora" a las 10 de la mañana es "antes" que "hoy a las 12").
    const fin = i === 0 ? new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1) : new Date(hoy.getFullYear(), hoy.getMonth() - i + 1, 1)
    const resultado = calcMesGDP(lotes || [], ventas || [], raciones || [], inicio, fin, existenciaActualGlobal, lookups)
    if (resultado) mesesGDP.unshift({ mes: inicio.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' }), fechaInicio: inicio, ...resultado })
  }

  const mesActual = mesesGDP[mesesGDP.length - 1] || null
  // Los promedios móviles usan solo MESES CERRADOS: el mes en curso, los
  // primeros días, da permanencias absurdas (ej. 688 días con 3 días y 3
  // ventas) y aunque pese poco, corría el promedio (permanencia 3 meses 145 d).
  const mesEnCurso = mesesGDP.length && mesesGDP[mesesGDP.length - 1].fechaInicio
    && new Date(mesesGDP[mesesGDP.length - 1].fechaInicio).getMonth() === hoy.getMonth()
    && new Date(mesesGDP[mesesGDP.length - 1].fechaInicio).getFullYear() === hoy.getFullYear()
  const mesesCerradosGDP = mesEnCurso ? mesesGDP.slice(0, -1) : mesesGDP
  const prom3 = promMovil(mesesCerradosGDP, 3)
  const prom6 = promMovil(mesesCerradosGDP, 6)
  const prom12 = promMovil(mesesCerradosGDP, 12)

  // Últimos 30 días corridos (hasta hoy inclusive): la lectura "reciente".
  // El mes calendario en curso, los primeros días, tiene muy pocos datos
  // (ej. 3 días y 3 animales vendidos → permanencia de 688 días, GDP 0,38).
  const inicio30 = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 29)
  const fin30 = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1)
  const r30 = calcMesGDP(lotes || [], ventas || [], raciones || [], inicio30, fin30, existenciaActualGlobal, lookups)
  const ultimos30 = r30 ? { mes: 'últimos 30 días', fechaInicio: inicio30, ...r30 } : null

  return { mesesGDP, mesActual, ultimos30, prom3, prom6, prom12, existenciaActualGlobal }
}
