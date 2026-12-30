// admin-rutas.js — Admin: Asignación de rutas de auxiliares + asignador real (sectores, cupo, deadline).
// Porteado de feat/rutas-consola (2026-07-10) a la estructura modular; lógica intacta.
// Comparte scope global; el orden de carga está en index.html.
  // ---------------- ASIGNACIÓN (planeación de rutas) ----------------
  // Base de los carros y aeropuerto (coords reales del Oriente antioqueño).
  const RT_DEPOT = { lat: 6.1537, lng: -75.3738 };   // Plaza de la Libertad, Rionegro (base)
  // OJO: la coord del "aeropuerto" debe ser la ROTONDA DEL TERMINAL DE PASAJEROS
  // (acceso occidental). El punto geocodificado genérico caía del lado oriental
  // de la pista y OSRM ruteaba por la zona de carga/CACOM 5 (prohibida).
  // 10-ago-2026: pin de la profa, el punto donde de verdad para el carro. Está
  // 126 m al sur del que había; sigue siendo el acceso occidental (comprobado:
  // OSRM rutea igual de bien, Río Vivo→MDE 28.0 min vs 28.5 del punto anterior).
  // Mismo valor en la BD (airports, migración 0059).
  const RT_AIRPORT = { lat: 6.170795254426601, lng: -75.42788741654356 }; // JMC · terminal de pasajeros
  // 2026-07-25: se eliminaron RT_DEMO_AUX / RT_DEMO_CARS / RT_DEMO_DRIVERS
  // (25 auxiliares, 2 carros y 4 conductores inventados). Servían para enseñar
  // el tablero antes de que hubiera reservas reales, pero con la app en pruebas
  // mentían: se podía "planear" y hasta creer que se publicó un plan de gente
  // que no existe. Ver [feedback-no-inventar-datos]. Sin reservas reales el
  // tablero ahora queda vacío y dice qué falta.
  const RT_PALETTE = ['#3B82F6', '#0EA5A0', '#8B5CF6', '#2563A8', '#16936A', '#7C5CD6', '#D98A12', '#0EA5E9', '#E2551A', '#DB4B7A', '#5B8A2B', '#B45309', '#4F46E5', '#0D9488', '#9D174D'];

  const rt = {
    aux: {}, colors: {}, cars: [], drivers: [], plan: {},
    // MULTI-VIAJE: cada carro hace varias vueltas al día. Un "lane" = un viaje
    // (carro + vuelta + hora de salida + origen). rt.order se indexa por lane.id.
    lanes: [], order: {}, pool: [], optimized: false, drawerCar: null,
    shift: null, shiftLoaded: false, pendingAM: null, pendingPM: null,
    expandedLane: null, _dragging: false, // UI: vuelta expandida en la tarjeta del carro / drag activo
    tripType: 'sal', source: 'empty', bound: false, emptyReason: 'reservas',
    CAP: 4, AIRPORT_LEG: 16, MARGIN_TIGHT: 15, dragId: null, dragSrc: null,
    // ---- Modelo de tiempos (todo parametrizable desde Ajustes/app_settings) ----
    SERVICE_MIN: 4,      // min por parada: frenar, timbrar, subir gente y maletas
    AIRPORT_BUFFER: 10,  // min de colchón al entregar: bajar maletas + entrar a tiempo
    TRAFFIC_FACTOR: 1.25,// multiplica el tiempo de manejo (OSRM da flujo libre, sin tráfico)
    // Corrección SOLO del tramo a/desde MDE. Medido contra 99 vueltas reales del
    // jefe (6 mensajes de WhatsApp): entre casa y casa OSRM acierta —él deja 8.5
    // min donde OSRM dice 5.8, y esos 2.7 de más son el tiempo de subir gente—,
    // pero en el corredor a MDE OSRM sobreestima: él promete 20 min desde Olivar,
    // Río Vivo o Cerezos donde OSRM dice 27.5, y la operación cumple todos los
    // días. Por eso NO se corrige con TRAFFIC_FACTOR (dañaría los pasos entre
    // casas, que están bien): el tramo al aeropuerto lleva su propio factor.
    // 1 = comportamiento de antes. Ver scripts/comparar-con-jefe.mjs.
    AIRPORT_FACTOR: 1,
    // Techo de lo que el PRIMERO recogido va montado antes de presentarse. Es una
    // regla del jefe medida sobre 99 vueltas suyas: nunca la pasa (máximos reales
    // 45 y 60). El 60 en las dos horas pico —6-9 a.m. y 12-6 p.m.— es su modelo de
    // tráfico, aprendido en terreno. 0 = sin techo (comportamiento anterior).
    MAX_WAIT: 0, MAX_WAIT_PEAK: 0,
    // ---- LA TABLA DE JULIÁN (0062) ----
    // Hasta aquí el modelo CALCULA cuánto tarda un traslado. Julián no quiere
    // que se calcule: quiere que se CONSULTE en su tabla. Las dos cosas
    // conviven porque responden preguntas distintas — lo que el carro PUEDE
    // hacer (OSRM, para saber si la vuelta es viable) y a qué hora hay que
    // RECOGER (su tabla, que trae margen adentro a propósito). Por eso se usa
    // el MAYOR de los dos: ver rtDurProg.
    ZONAS: null,         // {zona: [{band_from, band_to, min_minutes, max_minutes}]}
    TRAMOS: null,        // [{band_from, band_to, min_minutes, max_minutes}] — tramo final
    HOLIDAY_SHIFT: 0,    // min que se RECORTA la anticipación en domingo/festivo
    esDiaLento: false,   // el día operativo es domingo o festivo
    diaLentoNombre: null,// nombre del festivo, para poder decirlo en pantalla
    zonasSinConfirmar: [],// conjuntos que Julián todavía no clasificó
    TURNAROUND: 8,       // min en JMC entre entregar y arrancar la siguiente vuelta
    DEPLANE: 20,         // min entre que el vuelo aterriza y el pasajero sale (migración+maletas)
    // Semáforo de una LLEGADA: hasta 5 min de espera es «A tiempo», hasta 15
    // «Ajustado», más es «Espera larga» (fijo, no está en Ajustes). Con el mismo
    // 5 se decide si alguien que trabaja en tierra (0092) puede ir en una vuelta
    // con gente de vuelo: ver `juntableLle` en rtSolveDay.
    LLE_A_TIEMPO: 5,
    CUSHION: 15,        // min extra de margen al programar la salida de cada vuelta
    MERGE_WINDOW: 0,     // min de ventana para juntar oleadas cercanas (0 = no juntar)
    etaSource: null,     // 'tomtom' | 'osrm' | 'haversine' — de dónde salieron los tiempos
    M: null, // matriz de tiempos reales (min) entre depot/aeropuerto/paradas
    // Cuando los tiempos vienen de TomTom YA traen el tráfico de la hora en que
    // se va a rodar: aplicarles además el TRAFFIC_FACTOR sería contarlo dos veces.
    mHasTraffic: false,
    trafficDelay: 0,     // min de demora por tráfico en la peor pareja (para avisar)
    _mCache: null,       // última matriz de TomTom {key, at, data} — ver rtBuildMatrix
    trafficMode: null,   // 'live' | 'historical' — con qué tráfico se calculó
  };

  function rtCfg() {
    const s = state.settings || {};
    rt.CAP = Number(s.route_default_capacity) || 4;
    rt.AIRPORT_LEG = Number(s.route_airport_leg_min) || 16;
    rt.MARGIN_TIGHT = Number(s.route_margin_tight_min) || 15;
    rt.SERVICE_MIN = Number(s.route_service_min) || 4;
    rt.AIRPORT_BUFFER = Number(s.route_airport_buffer_min) || 10;
    rt.TRAFFIC_FACTOR = Number(s.route_traffic_factor) || 1.25;
    rt.AIRPORT_FACTOR = Number(s.route_airport_factor) || 1;
    // 0 es un valor válido ("sin techo"), así que no se usa `|| default`.
    rt.MAX_WAIT = s.route_max_wait_min != null ? Number(s.route_max_wait_min) : 0;
    rt.MAX_WAIT_PEAK = s.route_max_wait_peak_min != null ? Number(s.route_max_wait_peak_min) : 0;
    rt.TURNAROUND = Number(s.route_turnaround_min) || 8;
    rt.DEPLANE = Number(s.route_deplane_min) || 20;
    // Desembarque por aerolínea (0058). Si la migración no está, cada uno cae al
    // respaldo y el tablero se comporta como antes.
    rt.DEPLANE_TABLE = {
      avNac: Number(s.route_deplane_av_nac_min) || rt.DEPLANE,
      avInt: Number(s.route_deplane_av_int_min) || rt.DEPLANE,
      jsNac: Number(s.route_deplane_js_nac_min) || rt.DEPLANE,
      jsInt: Number(s.route_deplane_js_int_min) || rt.DEPLANE,
      wingo: Number(s.route_deplane_wingo_min) || rt.DEPLANE,
    };
    rt.CUSHION = Number(s.route_depart_cushion_min) || 15;
    // Ventana para fusionar oleadas cercanas. 0 = no fusionar (comportamiento
    // anterior, agrupando solo por hora exacta). Si la columna no existe todavía
    // (main sin la 0056) queda en 0 y el tablero se comporta como siempre.
    rt.MERGE_WINDOW = s.route_merge_window_min != null ? Number(s.route_merge_window_min) : 0;
    // 0 = sin corrimiento; es el valor con el que nace, porque Julián dijo
    // "domingos y festivos no sacarlos tan temprano" pero no dio el número.
    rt.HOLIDAY_SHIFT = s.route_holiday_shift_min != null ? Number(s.route_holiday_shift_min) : 0;
    // 0107: hasta qué hora (min desde medianoche) las vueltas son del turno PM del
    // día anterior. Sin la columna, 02:00: los turnos van de 2 a 2.
    rt.NIGHT_CUTOFF = s.route_night_cutoff_min != null ? Math.min(240, Math.max(0, Number(s.route_night_cutoff_min) || 0)) : 120;
    // Colchón que trae adentro su tabla de zona y que no es tiempo de manejo
    // (0071). Si la columna no existe todavía queda en 0 y el solver se comporta
    // como antes de esa migración.
    rt.ZONE_CUSHION = s.route_zone_cushion_min != null ? Number(s.route_zone_cushion_min) : 0;
    // ADELANTAR ANTES DE DEJAR SIN CARRO. Regla de Julián, no un invento nuestro
    // (ver el paso 4 de rtSolveDay). Nace ENCENDIDO porque solo puede quitar
    // traslados sin carro: el rescate se acepta únicamente si nadie de la vuelta
    // queda tarde y si el carro sigue llegando a lo que ya tenía después.
    rt.RESCUE_EARLY = s.route_rescue_early != null ? !!Number(s.route_rescue_early) : true;
    // CUÁNTO SE PUEDE MADRUGAR A ALGUIEN PARA MONTARLO EN OTRA VUELTA. Él dio el
    // número: "30 minutos es lo máximo que acepto madrugar a alguien para
    // montarlo con otro". Su propio rescate de Melisa Arcila la dejó 40 min
    // antes de la presentación. Sin este tope el rescate del paso 4 acepta
    // cualquier vuelta más temprana —"llegar antes no es tarde"— y saca a una
    // persona de las 13:00 en la vuelta de las 3 de la mañana.
    rt.RESCUE_MAX_EARLY = s.route_rescue_max_early_min != null ? Number(s.route_rescue_max_early_min) : 45;
    // Preferir los primeros carros (llenar) en vez de repartir parejo.
    rt.CAR_PRIORITY = s.route_car_priority != null ? !!Number(s.route_car_priority) : true;
    // OPTIMIZADOR V2 (10-nov-2026). Apagado mientras no exista el ajuste: el
    // tablero se comporta como siempre. Encendido cambia tres cosas de rtSolveDay
    // (ver «V2» allá): reparte por la hora en que de verdad ARRANCA cada vuelta,
    // antes de dejar a alguien sin carro busca huecos y reacomoda, y abre un carro
    // de APOYO solo si con los carros fijos no alcanza.
    rt.V2 = s.route_solver_v2 != null ? !!Number(s.route_solver_v2) : false;
    rt.APOYO = s.route_apoyo_car != null ? !!Number(s.route_apoyo_car) : false;
    // Cuántos minutos del colchón de entrega se pueden gastar ANTES de pedir el
    // carro de apoyo (0 = ninguno). Con 3 y colchón de 10, una salida que llega 7
    // min antes de la presentación todavía vale; nunca pasa de la presentación.
    rt.BUFFER_FLEX = s.route_buffer_flex_min != null ? Math.max(0, Number(s.route_buffer_flex_min) || 0) : 0;
    // TIEMPOS POR FRANJA. OSRM da UN tiempo para todo el día y las marcas de los
    // conductores (26–28 oct) dicen otra cosa: de madrugada Olivar→JMC son 15–17
    // min (el modelo decía 25) y de 6 a 9 Balcones→JMC son 38 (decía 24). Julián
    // lo tenía dicho en su tabla de tramos (15 de madrugada, 35 en el pico). Es
    // una lista [{from, to, f}] en horas; f multiplica el manejo de esa franja.
    // null = un solo tiempo, como antes. No aplica con TomTom (ya trae la hora).
    rt.FRANJAS = null;
    try { const fr = typeof s.route_band_factors === 'string' ? JSON.parse(s.route_band_factors) : s.route_band_factors; if (Array.isArray(fr) && fr.length) rt.FRANJAS = fr; } catch (_) { rt.FRANJAS = null; }
    rt._hora = null; rt._tipo = null;
    // EL BARRIDO. Dictado por Julián el 21-ago-2026: "que hagan un barrido desde
    // lo más lejano hasta el aeropuerto siempre... llega hasta donde Javier,
    // desde ahí solo coja El Porvenir, Llanogrande o el aeropuerto". O sea: una
    // vuelta de salida arranca en la parada MÁS LEJANA (en minutos de carretera,
    // no en kilómetros) y de ahí solo puede acercarse. Nunca volver a salirse.
    // La tolerancia existe porque él sí salta DENTRO de un mismo anillo: su
    // propio plan del 22-ago hace Cerezos(28)→Río Vivo(28) y Piedemonte(27)→
    // Olivar(28). Empatar no es salirse; devolverse sí.
    rt.SWEEP_TOL = s.route_sweep_tol_min != null ? Number(s.route_sweep_tol_min) : 2;
    // Cuánto recorrido extra se acepta para respetar el barrido. Él prefiere una
    // vuelta que cierre a una vuelta corta que zigzaguee, y con 0 el desempate
    // no alcanzaba a ganarle a un orden 2 min más rápido pero que se devolvía.
    rt.SWEEP_SLACK = s.route_sweep_slack_pct != null ? Number(s.route_sweep_slack_pct) : 12;
    // CUÁNTO SE PUEDE MADRUGAR A ALGUIEN PARA LLENAR UN CARRO. Medido sobre las
    // 20 vueltas de su corrección del 22-ago: la anticipación (presentación
    // menos recogida) va de 20 a 60 minutos y NUNCA pasa de 60. Las tres
    // fusiones que deshizo pasaban de 60 — Erika iba a quedar 95 min antes de su
    // presentación por acompañar a Sara Villegas. Preferió sacar otra vuelta.
    // OJO: no confundir con route_max_wait_min (rtTechoEspera), que limita el
    // recorrido del PRIMERO. Ese se probó como techo duro y empeora: bloquea
    // fusiones buenas, satura los carros y todo el mundo madruga (MAE 13,8 → 27,2).
    rt.MAX_EARLY = s.route_max_early_min != null ? Number(s.route_max_early_min) : 60;
  }

  // `day` (YYYY-MM-DD, opcional): el día que se quiere planear. Sin él, como
  // siempre, el próximo día con reservas — que con algo pendiente de hoy nunca
  // dejaba planear mañana (la barra ‹ día › de Asignación v2 pasa el día).
  //
  // 26-oct-2026 · CAMBIAR DE DÍA TARDABA 5–10 s (y una vez se quedó colgado más
  // de 10 min). Todo esto se pedía una consulta detrás de otra. Ahora lo que no
  // depende de otra cosa sale a la vez —con el día pedido, es todo— y lo leído se
  // pone en `rt` AL FINAL, de un solo golpe y solo si `opts.vigente()` sigue
  // diciendo que sí: si el jefe cambió de día a mitad de la carga, una carga
  // vieja no pinta encima de la nueva (Asignación v2). Devuelve false si se
  // descartó. Las reglas y los respaldos de cada pieza son los de siempre.
  async function rtLoad(day, opts = {}) {
    rtCfg();
    const vigente = typeof opts.vigente === 'function' ? opts.vigente : () => true;
    // Arranca la lectura YA; su error sale cuando se espere, en el mismo try de siempre.
    const lanza = (f) => { let p; try { p = Promise.resolve(f()); } catch (e) { p = Promise.reject(e); } p.catch(() => {}); return p; };
    const leer = (p) => (p ? p.then((v) => ({ v }), (e) => ({ e })) : Promise.resolve({ v: undefined }));
    const val = (r) => { if (r.e) throw r.e; return r.v; };
    const hoyBog = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const ayerDe = (dia) => { const d = new Date(dia + 'T12:00:00-05:00'); d.setUTCDate(d.getUTCDate() - 1); return d.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }); };
    // Lo que depende del día. El horario y los turnos abiertos solo se usan si el
    // día tiene reservas (abajo); si no, se piden de balde, pero no se espera más.
    const delDia = (dia) => ({
      dia,
      tablas: Api.getRouteTables ? lanza(() => Api.getRouteTables(dia, { corta: true })) : null,
      turno: dia && Api.listDriversOnShift ? lanza(() => Api.listDriversOnShift(dia, { corta: true })) : null,
      turnoAyer: dia && Api.listDriversOnShift ? lanza(() => Api.listDriversOnShift(ayerDe(dia), { corta: true })) : null,
      activos: dia && dia === hoyBog && Api.listActiveShifts ? lanza(() => Api.listActiveShifts()) : null,
    });
    // opts.callado (30-dic-2026, ponerAlDia): relee el día SIN que se note. Si algo no se pudo leer no toca nada
    // (devuelve false y se vuelve a intentar), y espera a `opts.antes` para cambiarlo todo de un solo golpe.
    const pPlanning = Api.listRoutePlanning ? lanza(() => Api.listRoutePlanning('all', day || undefined, opts.callado ? { estricto: true } : undefined)) : null;
    const pCorte = Api.getRouteNightCutoff ? lanza(() => Api.getRouteNightCutoff({ corta: true })) : null;
    // 26-dic-2026: sin día pedido casi siempre es hoy: se pide ya, y si salió otro se vuelve a pedir.
    let porDia = delDia(day || hoyBog);
    let loaded = null;
    try { loaded = pPlanning ? await pPlanning : null; }
    catch (e) { if (opts.callado) return false; loaded = null; }
    if (opts.callado && loaded && loaded.noVehicles) return false;   // sin la flota no se arma: no se borra lo que hay
    const live = !!(loaded && loaded.aux && Object.keys(loaded.aux).length);
    const dia = live ? (loaded.day || day || null) : (day || null);
    // Sin día pedido (o si el día salió otro), lo del día va ahora, ya sabiendo cuál es.
    if (!porDia || porDia.dia !== dia) porDia = delDia(dia);
    const [corte, tablas, turno, turnoAyer, activosR] = await Promise.all([pCorte, porDia.tablas, porDia.turno, porDia.turnoAyer, porDia.activos].map(leer));
    if (opts.callado && [corte, tablas, turno, turnoAyer, activosR].some((r) => r.e)) return false;
    if (opts.antes) await opts.antes;
    if (!vigente()) return false;

    if (live) {
      rt.aux = loaded.aux; rt.colors = loaded.colors || {}; rt.cars = loaded.cars || [];
      rt.drivers = loaded.drivers || []; rt.plan = loaded.plan || {}; rt.source = 'live';
      rt.day = loaded.day || day || null; // día operativo real (para persistir el plan)
      rt.flota = loaded.flota || null;    // la flota ya leída (placa de «Carro 1», 0132)
    } else {
      // Sin reservas reales para ese día: tablero VACÍO.
      // `reason` explica qué falta (reservas o vehículos), no se inventa nada.
      // Si se pidió un día, se queda ese día (para poder decir «sin traslados
      // para el martes» y seguir navegando); publicar sigue exigiendo 'live'.
      rt.aux = {}; rt.colors = {}; rt.cars = []; rt.drivers = [];
      rt.plan = {}; rt.source = 'empty'; rt.day = day || null; rt.flota = null;
      rt.emptyReason = (loaded && loaded.noVehicles) ? 'vehiculos' : 'reservas';
    }
    // Lo publicado de ESTE día se vuelve a leer en cada carga (Asignación v2):
    // la firma dice si lo que hay en pantalla es lo que ya tienen los conductores.
    rt.firmaPublicada = null; rt.rv2Fijas = {}; rt.rv2Atendidas = {}; rt.horasPub = {}; rt.rv2Fin = {};
    rt.pubBase = null;   // 17-nov: el registro por vuelta lo arma Asignación v2 al leer lo publicado
    rt.etaSource = null;
    // 0107: el corte de la madrugada (lectura propia; sin la columna, 02:00).
    if (Api.getRouteNightCutoff) {
      try { const v = val(corte); if (v != null) rt.NIGHT_CUTOFF = Math.min(240, Math.max(0, v)); } catch (e) { /* 02:00 */ }
    }
    // Estado inicial: una vuelta vacía por carro; todos los auxiliares en el pool.
    rt.lanes = rt.cars.map(c => ({ id: `${c.id}·V1`, car: c.id, vuelta: 1, start: rtToHM(rtCut()), origin: null }));
    rt.order = {}; rt.lanes.forEach(l => { rt.order[l.id] = []; });
    rt.pool = Object.keys(rt.aux);
    rt.optimized = false;
    rt.M = null;
    // TABLA DE JULIÁN (0062). Si la migración no está, getRouteTables devuelve
    // null y todo el tablero programa como antes: la tabla no es un requisito,
    // es una capa encima.
    rt.ZONAS = null; rt.TRAMOS = null; rt.esDiaLento = false; rt.diaLentoNombre = null; rt.zonasSinConfirmar = [];
    if (Api.getRouteTables) {
      try {
        const t = val(tablas);
        if (t && Object.keys(t.zonas || {}).length) {
          rt.ZONAS = t.zonas; rt.TRAMOS = t.tramos || [];
          rt.esDiaLento = !!(t.esDomingo || t.esFestivo);
          rt.diaLentoNombre = t.esFestivo ? (t.festivo || 'festivo') : (t.esDomingo ? 'domingo' : null);
          rt.zonasSinConfirmar = t.sinConfirmar || [];
        }
      } catch (e) { /* sin tabla → modelo calculado, como siempre */ }
    }
    // Conductores EN TURNO por franja (del horario publicado) para asignar AM/PM.
    rt.shift = null; rt.shiftLoaded = false;
    if (rt.source === 'live' && rt.day && Api.listDriversOnShift) {
      try {
        const sh = val(turno);
        if (sh) {
          const byId = {}; rt.drivers.forEach(d => { byId[d.id] = d; });
          const enr = arr => (arr || []).map(x => ({ id: x.id, n: x.n, c: (byId[x.id] && byId[x.id].c) || '#8895a7' }));
          rt.shift = { am: enr(sh.am), pm: enr(sh.pm), coordAm: enr(sh.coordAm), coordPm: enr(sh.coordPm) };
          rt.shiftLoaded = true;
        }
      } catch (e) { /* sin horario → fallback a todos */ }
    }
    // La madrugada (antes del corte) la hace el turno PM del DÍA ANTERIOR (0107).
    rt.shiftPrev = null; rt.shiftPrevLoaded = false;
    if (rt.source === 'live' && rt.day && Api.listDriversOnShift) {
      try {
        const sh = val(turnoAyer);
        if (sh) {
          const byId = {}; rt.drivers.forEach(x => { byId[x.id] = x; });
          rt.shiftPrev = { pm: (sh.pm || []).map(x => ({ id: x.id, n: x.n, c: (byId[x.id] && byId[x.id].c) || '#8895a7' })) };
          rt.shiftPrevLoaded = true;
        }
      } catch (e) { /* sin horario de ayer → todos */ }
    }
    // Turnos ABIERTOS ahora, solo si el día que se planea es hoy: quién tiene qué
    // carro en la vida real (25-oct-2026, línea «También en turno» de la v2).
    rt.activos = null;
    if (rt.source === 'live' && rt.day === hoyBog && Api.listActiveShifts) {
      try {
        const rows = val(activosR);
        rt.activos = (rows || []).map(s => {
          const p = s && s.driver_profiles && s.driver_profiles.profiles;
          const v = (s && s.vehicles) || {};
          return p && p.id ? { id: p.id, n: p.full_name || 'Conductor', car: v.internal_code || v.license_plate || null } : null;
        }).filter(Boolean);
      } catch (e) { rt.activos = null; /* sin turnos abiertos → solo el horario */ }
    }
    rt.cargadoEn = Date.now();
    return true;
  }
  // Huella del plan EN MEMORIA tal como lo publicaría rtSavePlan: vueltas
  // (carro, tipo, hora, paradas en orden) y conductores. Si es igual a la del
  // último plan publicado/leído, lo que se ve es lo que tienen los conductores.
  function rtFirmaPlan() {
    const lanes = (rt.lanes || []).filter(l => rt.order[l.id] && rt.order[l.id].length)
      // 0131: a quién se delegó también es parte del plan.
      .map(l => [l.car, l.type || 'sal', l.start, rt.order[l.id].join(','), l.drv === undefined ? null : l.drv, l.deleg ? 1 : 0, l.deleg && l.delegName ? [l.delegName, l.delegPhone || ''] : null, l.tomar ? 1 : 0]);   // 0151: + para tomar
    // 0132: el carro de la flota que el plan le pone a «Carro N».
    const drv = (rt.cars || []).map(c => [c.id, c.driverAM || null, c.driverPM || null, c.driverMad || null, c.planVehicleId || null]);
    return JSON.stringify([lanes, drv]);
  }
  // 17-nov-2026 · PUBLICAR VUELTA POR VUELTA. El 17-nov un jefe movió a UNA persona
  // y Publicar reescribió el día entero con lo que tenía esa pantalla (ver
  // saveRoutePlan). Ahora cada vuelta publicada tiene su huella y un registro de
  // cómo estaba la última vez que la pantalla y la base coincidieron (al leer el
  // día, al tomar un cambio del sistema, al publicar):
  //   rt.pubBase = { <id de la fila> : { firma, rids } }   ·   null = sin registro
  // Al publicar solo viajan como «cambio» las vueltas nuevas o cuya huella ya no es
  // la del registro. Sin registro (la vista anterior) se publica el día entero.
  // La huella es lo que se publicaría de ESA vuelta: carro, tipo, hora, gente en
  // orden, conductor de verdad (el suyo o el del carro), delegada y a quién, para
  // tomar, y en una salida la hora de cada parada (las puestas o publicadas).
  function rtFirmaLane(l) {
    if (!l) return '';
    const ids = rt.order[l.id] || [];
    const hp = rt.horasPub && rt.horasPub[l.id];
    const horas = (l.type || 'sal') !== 'lle' && hp && hp.sig === ids.join(',') && hp.etas ? ids.map(k => (hp.etas[k] == null ? null : hp.etas[k])) : null;
    return JSON.stringify([l.car, l.type || 'sal', l.start, ids.join(','), l.deleg ? null : (rtDriverOf(l) || null), l.deleg ? 1 : 0,
      l.deleg && l.delegName ? [l.delegName, l.delegPhone || ''] : null, l.tomar ? 1 : 0, horas]);
  }
  // Las reservas de una vuelta, ordenadas: con esto la base dice si esa fila sigue
  // teniendo la misma gente que cuando la pantalla la leyó.
  const rtRidsLane = (l) => (rt.order[l.id] || []).map(k => rt.aux[k] && rt.aux[k].reservationId).filter(Boolean).sort().join(',');
  // «Esta vuelta está en la pantalla como en la base.» ridsDe: { id de la fila: reservas }
  // cuando se acaban de leer de la base; si no, se conservan las que ya tenía.
  function rtBaseMarcar(lanes, ridsDe) {
    if (!rt.pubBase) return;
    (lanes || []).forEach(l => {
      if (!l || !l.raId) return;
      const antes = rt.pubBase[l.raId];
      const rids = ridsDe && ridsDe[l.raId] != null ? ridsDe[l.raId] : (antes ? antes.rids : rtRidsLane(l));
      rt.pubBase[l.raId] = { firma: rtFirmaLane(l), rids };
    });
  }
  // ¿El jefe NO ha tocado esta vuelta desde la última vez que coincidió con la base?
  const rtBaseLimpia = (l) => !!(rt.pubBase && l && l.raId && rt.pubBase[l.raId] && rt.pubBase[l.raId].firma === rtFirmaLane(l));
  const rtCarOf = (lane) => rt.cars.find(c => c.id === lane.car);
  const rtLaneOf = (laneId) => rt.lanes.find(l => l.id === laneId);

  const rtCapOf = (car) => (car && car.capacity) || rt.CAP;

  // ---- Asignación por franja de turno (13-oct-2026: los turnos van de 2 a 2) ----
  // Una vuelta pertenece a una franja según su hora de ARRANQUE:
  //   'mad' (madrugada) → antes de rt.NIGHT_CUTOFF (02:00 por defecto, se cambia en
  //          Calibración): la hace el turno PM del DÍA ANTERIOR con sus últimas
  //          rutas (un vuelo que aterriza a las 00:40 del jueves es del PM del
  //          miércoles). Antes el tablero arrancaba los carros a la 01:30 y le daba
  //          esas vueltas al PM del mismo día: no las programaba nadie.
  //   'am'  → del corte a las 14:00 · 'pm' → de las 14:00 a la medianoche.
  const rtCut = () => (rt.NIGHT_CUTOFF != null ? rt.NIGHT_CUTOFF : 120);
  function rtBandOf(lane) {
    const m = rtToMin((lane && lane.start) || '00:00');
    if (m < rtCut()) return 'mad';
    return m < 840 ? 'am' : 'pm';
  }
  // El conductor de un carro en una franja (y ponerlo). Un solo lugar para las tres.
  const rtCarDrv = (car, b) => (!car ? null : b === 'am' ? car.driverAM : b === 'mad' ? car.driverMad : car.driverPM) || null;
  function rtSetCarDrv(car, b, id) { if (!car) return; if (b === 'am') car.driverAM = id || null; else if (b === 'mad') car.driverMad = id || null; else car.driverPM = id || null; }
  // Conductores EN TURNO de una franja (horario publicado). La madrugada sale del
  // PM del día anterior. Sin horario publicado (demo o semana sin publicar) → todos.
  function rtPoolFor(band) {
    if (band === 'mad') return (rt.shiftPrevLoaded && rt.shiftPrev) ? (rt.shiftPrev.pm || []) : rt.drivers;
    if (rt.shiftLoaded && rt.shift) return (band === 'am' ? rt.shift.am : rt.shift.pm) || [];
    return rt.drivers;
  }
  // Conductor asignado a una vuelta, según SU franja.
  // Conductor PROPIO de la vuelta (26-oct-2026): la profa quería darle UNA vuelta
  // a otro conductor y la hoja del carro cambiaba todas las de ese turno. Si la
  // vuelta trae `lane.drv`, manda eso: el id de otro conductor, o `false` = sin
  // conductor solo en esta vuelta. Sin `lane.drv`, sigue al del carro.
  function rtDriverOf(lane) {
    if (lane && lane.drv !== undefined) return lane.drv || null;
    const car = rtCarOf(lane); if (!car) return null; return rtCarDrv(car, rtBandOf(lane));
  }
  // Franjas que realmente cubre un carro (por sus vueltas con paradas), en orden del día.
  const RT_BANDS = ['mad', 'am', 'pm'];
  function rtBandsOfCar(carId) { return [...new Set(rt.lanes.filter(l => l.car === carId && rt.order[l.id] && rt.order[l.id].length).map(rtBandOf))].sort((a, b) => RT_BANDS.indexOf(a) - RT_BANDS.indexOf(b)); }
  const rtHHc = () => rtToHM(rtCut());
  // La franja PM de ESTE día termina a la medianoche: su madrugada (00:00 al
  // corte) vive en el plan del día siguiente, como franja 'mad'.
  const rtBandLabel = (b) => b === 'am' ? `${rtHHc()}–14:00` : b === 'mad' ? `00:00–${rtHHc()} · turno PM del ${rtDiaAnterior()}` : `14:00–24:00`;
  const rtBandIcon = (b) => b === 'am' ? '☀' : '☾';
  // Nombre corto de la franja para los textos («Conductor AM», «Sin conductor PM
  // del lunes»). Antes decía «PM de ayer», que mirando el día de mañana no es ayer.
  const rtBandName = (b) => b === 'am' ? 'AM' : b === 'mad' ? `PM del ${rtDiaAnterior()}` : 'PM';
  // Nombre del día anterior al que se está planeando («lunes»), o «día anterior».
  function rtDiaAnterior() {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rt.day || '');
    if (!m) return 'día anterior';
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] - 1));
    return ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][d.getUTCDay()];
  }

  // ---- Desembarque: cuánto tarda el pasajero en salir del terminal ----
  // No es un número solo. La operación mide entre 15 y 35 minutos según la
  // aerolínea y si el vuelo es nacional o internacional (ver 0058). Se saca del
  // código de vuelo, que es lo único que tenemos.
  //
  // OJO con los vuelos SIN SIGLA: el formulario pedía "vuelo de llegada" en
  // texto libre y dos de cada tres tripulantes escribían solo los dígitos
  // ("5116"). Lo que sigue es INFERENCIA, no dato: los 4 dígitos que empiezan
  // por 5 se toman como JetSmart porque el mismo vuelo llegó escrito de las dos
  // formas el 7-ago (Fernando puso "JA5116" y Paulina "5116"). Si algún día
  // Avianca opera un 5xxx, aquí es donde se corrige.
  //
  // DESDE EL 11-SEP-2026 EL FORMULARIO YA PIDE LA SIGLA: el pedido del
  // tripulante entra con un chip (la aerolínea de su perfil, cambiable) y un
  // campo de solo dígitos, y guarda SIGLA+DÍGITOS pegados ("AV9412"). La
  // adivinanza de abajo NO se borra —las reservas de antes siguen en la tabla
  // con sus dígitos pelados, y quien no tenga aerolínea en el perfil sigue
  // pudiendo mandarlos— pero deja de ser el caso normal.
  function rtDeplaneVuelo(v) {
    const s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!s) return null;
    const T = rt.DEPLANE_TABLE || {};
    // Las siglas van de la más larga a la más corta: si 'JE' fuera antes que
    // 'JEC', "JEC123" quedaría partido en 'JE' + "C123" y se descartaría.
    // J6 y JE también son JetSmart (confirmado por Julián el 17-ago-2026: los
    // vuelos J65417 y J65435 del plan de ese día caían fuera de la regla).
    // 'LA' (LATAM) entra el 11-sep-2026, al final porque no es prefijo de
    // ninguna de las otras ni ninguna es prefijo suyo: donde se ponga da igual,
    // mientras las de 3 letras sigan primero. Estaba FALTANDO, y hasta hoy no
    // dolía porque los vuelos llegaban sin sigla; con el prefijo puesto en el
    // formulario, un "LA1234" se caía por el `if (!/^\d+$/...)` de abajo y esa
    // parada perdía su tiempo de desembarque EN SILENCIO — el carro salía por
    // la persona antes de que ella pudiera estar afuera.
    const sigla = ['JEC', 'J6', 'JA', 'JE', 'AV', 'P5', 'LA'].find(p => s.startsWith(p)) || '';
    const num = s.slice(sigla.length);
    if (!/^\d+$/.test(num)) return null;
    if (sigla === 'P5') return T.wingo;
    // LATAM NO TIENE COLUMNA PROPIA en Ajustes (la 0058 trajo av_nac, av_int,
    // js_nac, js_int y wingo, y ahí se quedó). Se le da el respaldo general
    // —route_deplane_min, 20 min— que es un número honesto mientras el jefe no
    // mida el suyo: nacional o internacional, LATAM sale del mismo terminal.
    // Si algún día alguien mide "LATAM internacional tarda 35", esto es lo
    // primero que hay que partir en dos.
    if (sigla === 'LA') return rt.DEPLANE;
    if (sigla === 'JEC' || sigla === 'JA' || sigla === 'J6' || sigla === 'JE')
      return num.startsWith('58') ? T.jsInt : T.jsNac;
    if (sigla === 'AV') return num.length <= 3 ? T.avInt : T.avNac;
    // Sin sigla: se deduce por la forma del número.
    if (num.length <= 3) return T.avInt;                      // 033, 231, 43
    if (num.length === 4 && num.startsWith('58')) return T.jsInt;
    if (num.length === 4 && num.startsWith('5')) return T.jsNac;
    return T.avNac;
  }
  // Desembarque de un GRUPO: manda el que más tarda. El carro no se puede ir con
  // medio grupo, y en una vuelta fusionada conviven vuelos de aerolíneas
  // distintas. Sin ningún vuelo clasificable, el respaldo de Ajustes.
  //
  // TRABAJO EN TIERRA (0092, 29-sep-2026). El personal de operaciones del
  // aeropuerto no viene en un vuelo: su hora (dl) ya ES la de salir del
  // terminal, así que no se le suma desembarque —ni el de la aerolínea ni el de
  // respaldo—. Con `landingMin` (la hora de la vuelta: la del último que
  // aterriza; ver horaVuelta en rtSolveDay), lo que devuelve son los minutos
  // que hay que sumarle a esa hora para que salgan TODOS: los de vuelo a su
  // aterrizaje + su desembarque, los de tierra a su hora, y manda el último.
  // Sin nadie en tierra el resultado es exactamente el de siempre (y no se mira
  // landingMin). Todos en tierra = 0.
  // DE RESERVA (0121): llega con tierra=true (api.js), así que tampoco suma
  // desembarque: su hora ya es la de fin de la asignación.
  function rtDeplaneOf(ids, landingMin) {
    const todos = ids || [];
    const tierra = todos.filter(id => rt.aux[id] && rt.aux[id].tierra);
    const vuelo = tierra.length ? todos.filter(id => !tierra.includes(id)) : todos;
    let mx = null;
    vuelo.forEach(id => {
      const d = rtDeplaneVuelo(rt.aux[id] && rt.aux[id].vuelo);
      if (d != null && (mx == null || d > mx)) mx = d;
    });
    const dep = mx == null ? rt.DEPLANE : mx;
    if (!tierra.length) return dep;
    if (landingMin == null || isNaN(landingMin)) return vuelo.length ? dep : 0;
    // La salida del terminal de cada parte, y manda la más tarde.
    let sale = -Infinity;
    if (vuelo.length) sale = Math.max(...vuelo.map(id => rtToMin(rt.aux[id].dl))) + dep;
    tierra.forEach(id => { sale = Math.max(sale, rtToMin(rt.aux[id].dl)); });
    // Nunca antes de la hora de la vuelta: si el jefe arrastró a alguien de otra
    // hora, la vuelta sigue anclada a la suya (como con los de vuelo).
    return Math.max(0, Math.round(sale - landingMin));
  }

  // Coordenadas de un punto (depot / aeropuerto / parada).
  function rtCoordsOf(key) {
    if (key === 'depot') return RT_DEPOT;
    if (key === 'airport') return RT_AIRPORT;
    const a = rt.aux[key];
    return (a && a.lat != null) ? { lat: a.lat, lng: a.lng } : null;
  }
  // Tiempo aprox por carretera (min) entre 2 coords (respaldo si no hay OSRM).
  function rtHaversineMin(a, b) {
    if (!a || !b) return 8;
    const R = 6371, toR = x => x * Math.PI / 180;
    const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
    const km = 2 * R * Math.asin(Math.sqrt(s)) * 1.4; // ×1.4 factor de desvío de vías
    return Math.max(2, km / 30 * 60); // ~30 km/h promedio en el Oriente
  }
  // Tiempo de un tramo: usa la matriz real (OSRM) si está; si no, haversine.
  // Se multiplica por TRAFFIC_FACTOR: OSRM devuelve flujo libre (sin tráfico,
  // sin lluvia, sin madrugada); el factor lo aterriza. Prioridad #1 = nunca tarde.
  function rtLegMin(aKey, bKey) {
    const real = rt.M && rt.M[aKey] && rt.M[aKey][bKey] != null;
    const raw = real ? rt.M[aKey][bKey] : rtHaversineMin(rtCoordsOf(aKey), rtCoordsOf(bKey));
    // Con tiempos de TomTom el tráfico ya está dentro; el factor solo corrige a
    // OSRM/haversine, que calculan como si la vía estuviera libre. Si el valor
    // salió del respaldo haversine (celda sin datos), sí lleva factor.
    if (rt.mHasTraffic && real) return raw;
    // El corredor a MDE lleva ADEMÁS su propio factor: OSRM lo sobreestima ahí y
    // no entre casas (ver AIRPORT_FACTOR). Con tiempos de TomTom no se toca
    // ninguno de los dos: esos ya vienen medidos de la vía.
    const aero = (aKey === 'airport' || bKey === 'airport') ? rt.AIRPORT_FACTOR : 1;
    return raw * rt.TRAFFIC_FACTOR * aero * rtFranjaF();
  }
  // Factor de la franja horaria en la que se está calculando (rt._hora, en
  // minutos; lo fija quien evalúa una vuelta). Sin franjas o sin hora, 1.
  //
  // POR TIPO DE VUELTA (25-nov-2026). Las marcas de 19-nov→25-nov dicen que la
  // franja no es la misma de ida que de vuelta: casa→JMC calza con lo de antes,
  // pero JMC→casa tarda más de lo que el modelo calcula en casi todo el día
  // (12–15 ×1,23 y 15–19 ×1,48 sobre OSRM). Una franja puede traer `tipo`
  // ('sal' | 'lle'); rt._tipo lo fija quien fija rt._hora. Manda la franja de su
  // tipo y, si no hay, la que no dice tipo: un ajuste viejo (sin `tipo`) da
  // exactamente lo mismo que antes.
  function rtFranjaF() {
    if (!rt.FRANJAS || rt._hora == null) return 1;
    const h = (((rt._hora % 1440) + 1440) % 1440) / 60;
    const en = (x) => h >= Number(x.from) && h < Number(x.to);
    const f = (rt._tipo && rt.FRANJAS.find(x => x.tipo === rt._tipo && en(x)))
      || rt.FRANJAS.find(x => !x.tipo && en(x));
    return f && Number(f.f) > 0 ? Number(f.f) : 1;
  }
  // Como rtToHM pero sin darle la vuelta al reloj: 1450 → «24:10» (lo de después
  // de medianoche del mismo día operativo). rtToMin lo lee bien de vuelta.
  const rtToHM24 = (m) => { m = Math.round(m); return m < 1440 ? rtToHM(m) : String(Math.floor(m / 60)) + ':' + String(m % 60).padStart(2, '0'); };

  // LA HORA QUE SE LE DA A LA GENTE ES REDONDA (pedido del jefe, 24-oct-2026):
  // «nosotros siempre programamos horas en punto, 5:10, 5:00, 5:20, 5:15… si les
  // ponemos 4:44 salen a las y 50; si les ponemos y 37 salen a las y 40». Una
  // hora rara la gente la corre al siguiente múltiplo de 5, o más.
  // En sus 18 planes escritos (ago–oct) el 99 % de las horas van en múltiplos
  // de 5 (543 de 550), y entre dos porterías seguidas deja 5 o 10 min.
  // Se redondea HACIA ABAJO: la persona queda lista antes de que llegue el carro,
  // y «la siguiente de 5», que es cuando de verdad sale, coincide con el carro.
  // Es la única forma de redondear que no mueve el plan: el carro nunca espera a
  // nadie al que se le dio una hora más tarde de cuando él llega, así que la
  // vuelta llega a MDE igual o antes. Si se redondeara al más cercano (4:43 → 4:45),
  // el carro esperaría hasta 2 min en cada portería y eso se suma vuelta abajo.
  // Costo: la persona espera afuera hasta 4 min (2 en promedio).
  // SOLO para mostrar y publicar: el modelo (holgura, techo de madrugada,
  // 'late') sigue con `eta`, la llegada real del carro.
  const RT_PASO_CITA = 5;
  function rtCita(min) {
    return min == null || !isFinite(min) ? min : Math.floor(min / RT_PASO_CITA) * RT_PASO_CITA;
  }

  // HORAS PUBLICADAS (25-oct-2026). Un día ya publicado se rearma (Asignación v2,
  // rearmarPublicado) con la hora que quedó guardada: la de cada parada en las
  // salidas y la de salida de JMC en las llegadas. Mientras nadie toque esa
  // vuelta (mismas paradas, mismo orden, mismo arranque) se muestra y se vuelve a
  // publicar ESA hora, no la que calcula el modelo. Antes la pantalla recalculaba
  // todo al abrir el día: el plan del jefe del 26-oct (horas puestas a mano) salía
  // con otras horas y «tarde» aunque el conductor y el tripulante tuvieran las
  // del jefe, y «Publicar cambios» se las habría cambiado a todos. Una vuelta que
  // se toca vuelve al modelo, como siempre.
  function rtHorasPub(laneId) {
    const a = rt.horasPub && rt.horasPub[laneId];
    if (!a) return null;
    const lane = rtLaneOf(laneId);
    if (!lane || lane.start !== a.start || (rt.order[laneId] || []).join(',') !== a.sig) return null;
    return a;
  }

  // Evalúa una VUELTA (lane): ETAs por parada, llegada a MDE, holgura y estado.
  // En una salida cada parada lleva además `cita`: la hora redonda que se le da
  // al tripulante (ver rtCita). Las llegadas no llevan cita: ahí no se le da hora
  // a nadie en la casa, lo que se le dice es la hora del vuelo.
  function rtCarCompute(laneId) {
    const lane = rtLaneOf(laneId);
    if (lane.type === 'lle') return rtCarComputeLle(lane);
    const pub = rtHorasPub(laneId);
    rt._hora = rtToMin(lane.start); rt._tipo = 'sal';   // franja horaria de esta vuelta (rtFranjaF)
    let t = rtToMin(lane.start), prev = lane.origin, stops = [], pax = 0, hardDL = Infinity;
    let prevKey = null, eta = Math.round(t);
    rt.order[laneId].forEach(id => {
      const k = rtStopKey(id);
      const fija = pub && pub.etas[id] != null ? pub.etas[id] : null;   // hora publicada (rtHorasPub)
      if (k !== prevKey) {                  // portería nueva: manejar y frenar
        if (fija != null) t = fija;
        else if (prev) t += rtLegMin(prev, id);
        eta = Math.round(t);                // ETA = cuando el carro LLEGA a la parada
        t += rt.SERVICE_MIN;                // subir gente + maletas antes de arrancar
        prev = id; prevKey = k;
      }
      // Los de la misma portería comparten el frenazo y la misma ETA.
      pax += rt.aux[id].pax;
      stops.push(fija != null ? { id, eta: fija, cita: fija } : { id, eta, cita: rtCita(eta) });
      hardDL = Math.min(hardDL, rtToMin(rt.aux[id].dl));
    });
    const hastaUltima = t - rtToMin(lane.start);   // antes del tramo final
    const arrival = rt.order[laneId].length ? Math.round(t + rtLegMin(prev, 'airport')) : null;
    // Holgura contra el deadline DESCONTANDO el colchón de entrega (bajar
    // maletas + entrar): llegar "justo" a la hora de presentación ES tarde.
    const holg = arrival != null ? hardDL - arrival - rt.AIRPORT_BUFFER : null;
    let status = 'empty';
    if (arrival != null) status = holg < 0 ? 'late' : (holg < rt.MARGIN_TIGHT ? 'tight' : 'ontime');
    // Hora de salida recomendada: lo más tarde que puede arrancar esta vuelta
    // y aún entregar con colchón — la palanca del despachador. Se calcula con
    // el tiempo PROGRAMADO, no con el medido: si no, este ajuste retrasaría la
    // salida hasta el tiempo de OSRM y desharía la tabla de Julián.
    const durProg = arrival != null
      ? rtDurProg(rt.order[laneId], hardDL, arrival - rtToMin(lane.start), hastaUltima)
      : null;
    const depart = arrival != null ? hardDL - rt.AIRPORT_BUFFER - durProg : null;
    return { stops, pax, arrival, hardDL, holg, status, depart, durProg };
  }

  // Vuelta de LLEGADA: recoge en MDE cuando el vuelo suelta a la gente y
  // reparte a las casas. El semáforo mide cuánto ESPERARÍA el pasajero.
  function rtCarComputeLle(lane) {
    const ideal = rtToMin(lane.landing) + rtDeplaneOf(rt.order[lane.id], rtToMin(lane.landing)); // cuándo sale la gente del terminal (en tierra, 0092: sin desembarque)
    const inicio = rtToMin(lane.start);
    rt._hora = Math.max(inicio, ideal); rt._tipo = 'lle';   // franja horaria de esta vuelta (rtFranjaF)
    // Publicada y sin tocar (rtHorasPub): sale de JMC a la hora guardada, que es
    // la que tienen el conductor y el tripulante (el jefe puede ponerla a mano).
    const pub = !!rtHorasPub(lane.id);
    // El carro sale de JMC cuando la gente ya salió: si está antes (la vuelta
    // de las 23:59 de un vuelo que suelta a la gente a las 00:05), espera.
    let t = pub ? inicio : Math.max(inicio, ideal), prev = 'airport', stops = [], pax = 0;
    let prevKey = null, eta = Math.round(t);
    rt.order[lane.id].forEach(id => {
      const k = rtStopKey(id);
      if (k !== prevKey) {                  // se deja a varios en la misma portería de una
        t += rtLegMin(prev, id);
        eta = Math.round(t);
        t += rt.SERVICE_MIN;
        prev = id; prevKey = k;
      }
      pax += rt.aux[id].pax;
      stops.push({ id, eta });
    });
    const arrival = rt.order[lane.id].length ? Math.round(t) : null; // termina en la última casa
    let wait = Math.max(0, inicio - ideal);
    // TRABAJO EN TIERRA (0092): `ideal` es cuándo sale el ÚLTIMO, y con eso el
    // semáforo solo mide si el carro llegó tarde. Al de tierra se le prometió
    // «te recogemos a esa hora»: si la vuelta lo recoge después —va con gente de
    // un vuelo que sale más tarde, o el jefe lo arrastró a otra vuelta—, esa
    // espera es suya y es la que se muestra. Sin nadie en tierra, lo de siempre.
    rt.order[lane.id].forEach(id => {
      const a = rt.aux[id];
      if (a && a.tierra) wait = Math.max(wait, inicio - rtToMin(a.dl));
    });
    let status = 'empty';
    if (arrival != null) status = wait > 15 ? 'late' : (wait > rt.LLE_A_TIEMPO ? 'tight' : 'ontime');
    // tierra: todos los de la vuelta trabajan en tierra (0092) → nadie «aterriza»
    // (lo usa el tablero para decir «sale del terminal» en vez de «aterriza»).
    const tierra = stops.length > 0 && stops.every(x => rt.aux[x.id] && rt.aux[x.id].tierra);
    // reserva (0121): todos de reserva → la hora es la de fin de la asignación.
    const reserva = tierra && stops.every(x => rt.aux[x.id].reserva);
    return { stops, pax, arrival, hardDL: ideal, holg: -wait, status, depart: pub ? inicio : ideal, wait, lle: true, tierra, reserva };
  }

  function rtDayStats() {
    let rut = 0, onTime = 0, routes = 0, late = 0;
    rt.lanes.forEach(l => { const r = rtCarCompute(l.id); rut += rt.order[l.id].length; if (r.status !== 'empty') { routes++; if (r.status !== 'late') onTime++; else late++; } });
    return { rut, onTime, routes, late };
  }

  // Si la vuelta sale dentro de menos de esto, se pide tráfico EN VIVO: a menos
  // de una hora lo que está pasando en la vía pesa más que el patrón histórico.
  const RT_LIVE_WINDOW_MIN = 60;
  // Lo más que se espera la tabla de OSRM (82 puntos tardan ~1 s). Pasado esto, línea recta.
  const RT_OSRM_PLAZO_MS = 15000;

  // La hora para la que hay que pedir el tráfico: la salida MÁS TEMPRANA que se
  // está planeando, no "ahora". Ese es todo el punto — a las 4pm preguntar cómo
  // va a estar la vía a las 5pm, para saber antes de salir si la vuelta cuadra.
  // Si esa hora ya pasó (se está replaneando sobre la marcha) se devuelve null y
  // TomTom usa su histórico general.
  function rtDepartAtISO() {
    if (!rt.day) return null;
    const mins = rt.lanes.map(l => rtToMin(l.start || '00:00')).filter(n => !isNaN(n));
    if (!mins.length) return null;
    const m = Math.min(...mins);
    const iso = `${rt.day}T${rtToHM(m)}:00-05:00`;   // Colombia (sin horario de verano)
    const t = new Date(iso).getTime();
    if (isNaN(t) || t < Date.now() + 5 * 60000) return null;  // ya pasó o es inminente
    return iso;
  }

  // ---- Solver real: matriz de tiempos + agrupar por sector + mejor orden ----
  // Construye la matriz de tiempos (min) entre depot, aeropuerto y todas las
  // paradas, en cascada de mejor a peor:
  //   1) TomTom  → tiempos CON tráfico para la hora en que se va a rodar. Es lo
  //      que permite ver a las 4pm que la vuelta de las 5pm ya no cuadra.
  //   2) OSRM    → tiempos reales por carretera, pero de vía libre.
  //   3) haversine → línea recta ×1.4. Último recurso.
  // Los niveles 2 y 3 se corrigen con TRAFFIC_FACTOR; el 1 no (ver rtLegMin).
  // opts.sinTrafico (Asignación v2, al LEER un plan ya publicado): no se le pide
  // nada nuevo a TomTom —cobra por celda, ~400 transacciones en un día de 80
  // traslados— solo por abrir la pantalla. Se usa su respuesta en caché si
  // sigue fresca y, si no, OSRM. Optimizar sigue pidiendo TomTom como siempre.
  // opts.vigente (26-oct-2026, Asignación v2): si devuelve false cuando llega la
  // respuesta, la carga ya es otra (el jefe cambió de día) y no se toca `rt`.
  async function rtBuildMatrix(opts = {}) {
    const keys = ['depot', 'airport', ...Object.keys(rt.aux)];
    const pts = keys.map(rtCoordsOf);
    const vigente = typeof opts.vigente === 'function' ? opts.vigente : () => true;
    rt.mHasTraffic = false; rt.trafficDelay = 0;

    // 1) TomTom, vía Edge Function (la llave vive en el servidor, no en la PWA).
    //
    // CACHÉ, y no es un lujo: TomTom cobra por CELDA, no por llamada — con más
    // de 5 puntos son max(orígenes,destinos)×5 transacciones, o sea 410 en un
    // día de 80 traslados. Como el admin re-optimiza varias veces mientras
    // acomoda el día, sin caché una sola sesión de planeación gastaría miles.
    // El tráfico previsto para una hora dada no cambia entre un clic y otro:
    // mismos puntos + misma hora = misma respuesta, se reusa por 10 minutos.
    // OTRO DÍA CON FRANJAS MEDIDAS (25-nov-2026): no se le pide nada a TomTom. Su
    // matriz es de UNA hora (la de la primera vuelta, o la de ahora si el tablero
    // está vacío) y con ella rtLegMin se salta las franjas: un día entero quedaba
    // con el tráfico de las 3 a. m. o el de las 9 p. m. de la víspera. Las franjas
    // salen de las marcas de los conductores, hora por hora. Para HOY (re-optimizar
    // en caliente, choque en la vía) TomTom en vivo sigue mandando.
    const hoyBog = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const otroDiaConFranjas = !!(rt.FRANJAS && rt.day && rt.day !== hoyBog);
    if (window.Api && Api.trafficMatrix && !otroDiaConFranjas) {
      try {
        const departAt = rtDepartAtISO();
        // Vivo vs histórico: el histórico dice "esta vía suele estar así a esta
        // hora" y sirve para planear mañana, pero NO ve un accidente de hace
        // diez minutos. Medido en el corredor Rionegro→MDE durante un choque
        // real: histórico 16 min, en vivo 36. Planear con el histórico en ese
        // momento habría hecho perder el vuelo por 20 minutos.
        // Por eso: si la salida es inminente (o ya pasó), manda el tráfico real.
        const mins = departAt ? (new Date(departAt).getTime() - Date.now()) / 60000 : 0;
        const mode = (!departAt || mins <= RT_LIVE_WINDOW_MIN) ? 'live' : 'historical';
        const coords = pts.map(p => ({ lat: p.lat, lng: p.lng }));
        const ck = coords.map(p => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`).join('|')
          + '#' + (mode === 'live' ? 'live' : (departAt || 'any'));
        const hit = rt._mCache;
        // El tráfico en vivo cambia solo: se cachea 3 minutos, no 10.
        const ttl = (mode === 'live' ? 3 : 10) * 60000;
        const fresco = hit && hit.key === ck && Date.now() - hit.at < ttl;
        const r = fresco ? hit.data : (opts.sinTrafico ? null : await Api.trafficMatrix(coords, departAt, mode));
        if (!vigente()) return null;
        if (r) rt.trafficMode = mode;
        if (r && Array.isArray(r.durations)) {
          rt._mCache = { key: ck, at: (hit && hit.key === ck) ? hit.at : Date.now(), data: r };
          const M = {};
          let peor = 0, celdas = 0;
          keys.forEach((ka, i) => {
            M[ka] = {};
            keys.forEach((kb, jx) => {
              const v = r.durations[i] ? r.durations[i][jx] : null;
              // Celda que TomTom no resolvió: se rellena con haversine y esa SÍ
              // lleva factor de tráfico (rtLegMin lo distingue).
              M[ka][kb] = (v == null) ? rtHaversineMin(pts[i], pts[jx]) : v;
              if (v != null) celdas++;
              const d = r.delays && r.delays[i] ? r.delays[i][jx] : 0;
              if (typeof d === 'number' && d > peor) peor = d;
            });
          });
          // Si TomTom resolvió menos de la mitad, no vale la pena: mejor OSRM
          // completo que una matriz con huecos rellenados a ojo.
          if (celdas >= keys.length * keys.length / 2) {
            rt.M = M; rt.mHasTraffic = true; rt.trafficDelay = peor;
            return 'tomtom';
          }
        }
      } catch (e) { /* sin tráfico: cae a OSRM */ }
    }

    // OSRM con plazo (26-oct-2026): el servidor público a veces no contesta y
    // fetch espera sin fin. Vencido, cae a línea recta como con cualquier error.
    // 26-dic-2026: los mismos puntos dan los mismos minutos (sin tráfico): volver a entrar al día
    // no los vuelve a pedir. Solo en memoria.
    const ckO = pts.map(p => `${Number(p.lng).toFixed(5)},${Number(p.lat).toFixed(5)}`).join(';');
    const arma = (dur) => { const M = {}; keys.forEach((ka, i) => { M[ka] = {}; keys.forEach((kb, jx) => { const s = dur[i][jx]; M[ka][kb] = (s == null) ? rtHaversineMin(pts[i], pts[jx]) : Math.max(1, s / 60); }); }); rt.M = M; return 'osrm'; };
    if (rt._osrmCache && rt._osrmCache.key === ckO && Date.now() - rt._osrmCache.at < 6 * 3600000) return arma(rt._osrmCache.dur);
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const plazo = ctl ? setTimeout(() => ctl.abort(), RT_OSRM_PLAZO_MS) : null;
    try {
      const coords = pts.map(p => `${p.lng},${p.lat}`).join(';');
      const url = `https://router.project-osrm.org/table/v1/driving/${coords}?annotations=duration`;
      const j = await (await fetch(url, ctl ? { signal: ctl.signal } : undefined)).json();
      if (!vigente()) return null;
      if (j.code === 'Ok' && j.durations) {
        rt._osrmCache = { key: ckO, at: Date.now(), dur: j.durations };
        return arma(j.durations);
      }
    } catch (e) { /* cae a haversine */ }
    finally { if (plazo) clearTimeout(plazo); }
    if (!vigente()) return null;
    const M = {};
    keys.forEach((ka, i) => { M[ka] = {}; keys.forEach((kb, jx) => { M[ka][kb] = (i === jx) ? 0 : rtHaversineMin(pts[i], pts[jx]); }); });
    rt.M = M; return 'haversine';
  }

  // Todas las permutaciones (paradas ≤4 → ≤24, trivial).
  function rtPermutations(arr) {
    if (arr.length <= 1) return [arr.slice()];
    const out = [];
    arr.forEach((x, i) => { const rest = arr.slice(0, i).concat(arr.slice(i + 1)); rtPermutations(rest).forEach(p => out.push([x, ...p])); });
    return out;
  }
  // ---- Una PORTERÍA = una parada ----
  // Nicol y Cata Rico viven las dos en el Edificio Cámbulo: el carro para UNA
  // vez y suben las dos. Antes cada reserva era una parada distinta — se cobraba
  // el servicio dos veces y la fuerza bruta permutaba el orden entre ellas, que
  // es un orden que no existe. La llave sale del catálogo de residencias (0055);
  // si la reserva no tiene residencia (pin manual) cae a la coordenada.
  function rtStopKey(id) {
    const a = rt.aux[id];
    if (!a) return id;
    if (a.resId) return 'r:' + a.resId;
    return (a.lat != null && a.lng != null) ? `c:${a.lat.toFixed(5)},${a.lng.toFixed(5)}` : 'i:' + id;
  }
  // Agrupa ids por portería conservando el orden de aparición.
  function rtGroupByStop(ids) {
    const g = new Map();
    ids.forEach(id => { const k = rtStopKey(id); if (!g.has(k)) g.set(k, []); g.get(k).push(id); });
    return [...g.values()];
  }
  const rtPaxOf = (ids) => ids.reduce((s, id) => s + ((rt.aux[id] && rt.aux[id].pax) || 1), 0);

  // Techo de espera del PRIMERO recogido, por franja de la hora de presentación.
  // Las dos horas pico (6-9 a.m. y 12-6 p.m.) son las del jefe, no las nuestras:
  // es su modelo de tráfico y aguanta más espera ahí. 0 = sin techo.
  function rtTechoEspera(dlMin) {
    const h = Math.floor(dlMin / 60) % 24;
    const pico = (h >= 6 && h < 9) || (h >= 12 && h < 18);
    return pico ? (rt.MAX_WAIT_PEAK || rt.MAX_WAIT) : rt.MAX_WAIT;
  }
  // Lo que va montado el primero de una salida: el recorrido completo más el
  // colchón de entrega. En una llegada no aplica —ahí nadie espera dentro del
  // carro, el pasajero sale del terminal y arranca.
  const rtEsperaDe = (tipo, ids) => tipo === 'lle' ? 0 : rtTripDur(ids, null) + rt.AIRPORT_BUFFER;
  // Lo que se le madruga al MÁS PERJUDICADO de una salida: su presentación menos
  // la hora en que SU puerta recibe el carro. Hay que recorrer la vuelta parada
  // por parada: el que va de último en el barrido es el más cercano al
  // aeropuerto y casi no madruga, así que medirlos todos contra el arranque
  // castiga fusiones que él sí hace (deshacía la de Sara Jaramillo por 10 min
  // que ella nunca iba a esperar).
  //   arranque T = deadline más apretado − recorrido completo
  //   madrugada de i = (dl_i + colchón) − (T + su desplazamiento en la vuelta)
  const rtAnticipa = (tipo, ids) => {
    if (tipo === 'lle' || !ids.length) return 0;
    const ord = rtBestOrder(ids, null);
    const off = {};
    let t = 0, prev = null, prevKey = null, tPuerta = 0;
    ord.forEach(id => {
      const k = rtStopKey(id);
      if (k === prevKey) { off[id] = tPuerta; return; }   // misma portería: mismo momento
      if (prev) t += rtLegMin(prev, id);
      off[id] = tPuerta = t;
      t += rt.SERVICE_MIN; prev = id; prevKey = k;
    });
    const dur = t + rtLegMin(prev, 'airport');
    const minDl = Math.min(...ids.map(id => rtToMin(rt.aux[id].dl)));
    // CONTRA LA SALIDA QUE DE VERDAD SE PROGRAMA, no contra la justa. La vuelta
    // se coloca con rtDurProg (la tabla, más larga que el recorrido medido) y la
    // hora se redondea hacia abajo a múltiplos de 5; si el techo se mide con la
    // salida justa, esos minutos se cuelan. Medido el 7 y 8 de sep-2026: con el
    // techo en 60 pasaban personas con 62, 64, 65 y 69.
    const durP = rtDurProg(ids, minDl, dur, t);
    const salida = Math.floor((minDl - rt.AIRPORT_BUFFER - durP) / 5) * 5;
    return Math.max(...ids.map(id => rtToMin(rt.aux[id].dl) - salida - (off[id] || 0)));
  };

  // ---- LA TABLA DE JULIÁN ----------------------------------------------------
  // Franja horaria a la que pertenece una hora (minutos desde medianoche). Las
  // franjas las dictó él: 2-6, 6-9, 9-12, 12-19 y 19-24. La de 0-2 no la dio y
  // se sembró por analogía con la de 19-24 (marcada `asumida` en la BD).
  function rtFranja(tabla, dlMin) {
    const h = Math.floor((((dlMin % 1440) + 1440) % 1440) / 60);
    return (tabla || []).find(r => h >= r.band_from && h < r.band_to) || null;
  }
  // Dentro del rango manda cuánta gente va: "si van solo pueden ir con el
  // tiempo mínimo, si van con personas dependiendo de la lejanía y qué tantas
  // vayan". 1 → mínimo · 2 → el punto medio · 3 o más → máximo.
  function rtPorGente(row, pax) {
    if (!row) return 0;
    if (pax <= 1) return Number(row.min_minutes) || 0;
    if (pax >= 3) return Number(row.max_minutes) || 0;
    return Math.round(((Number(row.min_minutes) || 0) + (Number(row.max_minutes) || 0)) / 2);
  }
  // Zona de una vuelta que toca varias: manda la MÁS LENTA. Un carro que pasa
  // por Porvenir y sigue a Marinilla se rige por Marinilla, no al revés.
  // Si alguna parada no tiene zona confirmada, la tabla NO se aplica a esa
  // vuelta: preferimos el modelo calculado antes que inventarle una zona.
  function rtZonaDe(ids, dlMin, pax) {
    if (!rt.ZONAS) return null;
    let mejor = null, mejorMin = -1;
    for (const id of ids) {
      const z = rt.aux[id] && rt.aux[id].zonaJefe;
      if (!z || !rt.ZONAS[z]) return null;      // alguna sin clasificar → no aplica
      const m = rtPorGente(rtFranja(rt.ZONAS[z], dlMin), pax);
      if (m > mejorMin) { mejorMin = m; mejor = z; }
    }
    return mejor ? { zona: mejor, min: mejorMin } : null;
  }
  // EL NÚMERO CON EL QUE SE PROGRAMA UNA SALIDA.
  // Nunca menos de lo que el carro puede hacer (durReal, de OSRM): la tabla no
  // puede prometer imposibles. Nunca menos de lo que Julián recogería (su
  // tabla): por eso el máximo y no un reemplazo.
  //   · durReal        — recorrido completo medido, incluido el tramo final.
  //   · hastaUltima    — del arranque a la última recogida (sin el tramo final).
  function rtDurProg(ids, dlMin, durReal, hastaUltima) {
    if (!rt.ZONAS || !ids || !ids.length) return durReal;
    const pax = rtPaxOf(ids);
    const z = rtZonaDe(ids, dlMin, pax);
    if (!z) return durReal;                     // sin zona confirmada → como antes
    // Su tabla de zona NO es tiempo de manejo: es manejo + colchón (ver 0071).
    // Medido sobre sus 7 planes, pide el doble de lo que él mismo programa, y
    // se contradice con su propia regla del tramo final por 25 min en las 20
    // combinaciones de zona × franja. Se le descuenta el colchón, que ya está
    // modelado aparte en route_airport_buffer_min.
    //
    // "Domingos y festivos no sacarlos tan temprano": se recorta la
    // anticipación. Sigue en 0 — y medir sus planes lo respalda: el del viernes
    // 7-ago (día normal) se aparta de la tabla lo mismo que el del festivo.
    // EL COLCHÓN SOLO APLICA A VUELTAS DE VARIAS PARADAS. Medido sobre las 31
    // vueltas de salida de sus dos correcciones (18 y 19 de agosto): con varias
    // paradas el tramo final le da 18 min de promedio —nueve de dieciséis son
    // exactamente 15—, y con UNA sola parada 29. Es lógico: su tabla de zona va
    // "del primero al aeropuerto", así que en una vuelta multi-parada ya lleva
    // adentro el recorrido entre casas que el solver calcula aparte, y sumarlo
    // dos veces era lo que inflaba. Con una sola parada no hay nada que
    // duplicar: el número de la tabla ES el viaje.
    // Se comprueba con el caso que él corrigió: Jolene sola en Olivar
    // (= Fontibón, franja 12-19 → 50 min), presentación 15:04, colchón de
    // aeropuerto 10 → recogerla 14:04, que es exactamente lo que dijo
    // ("tenía que haber puesto 14:04 o 14:05").
    const colchon = ids.length > 1 ? rt.ZONE_CUSHION : 0;
    // CON UNA SOLA PARADA LA TABLA DE ZONA NO PROGRAMA. Medido el 7-sep-2026
    // sobre 20 planes suyos (310 vueltas de salida): de la ÚLTIMA recogida al
    // "deben estar" él pone 20 min —mediana 20 en las seis franjas, sola o con
    // varias; máximo 30 de noche, 35 de día—. Su tabla de zona dice 40-60 para
    // una persona y él no la cumple ni una vez: lo de Jolene (14:04 para 15:04)
    // era la cola, no la regla, y con ella generalizada Danna León salía
    // recogida a las 2:25 para presentarse a las 3:20, con el carro parado en
    // el terminal media hora a las 3 de la mañana. Con una parada el viaje ES
    // el tramo final (su segunda regla), y ese piso queda abajo.
    const total = ids.length > 1 ? Math.max(0, z.min - colchon - (rt.esDiaLento ? rt.HOLIDAY_SHIFT : 0)) : 0;
    // Segunda regla suya: el tramo desde la ÚLTIMA persona recogida. En una
    // vuelta de varias paradas tiene que caber dentro del total, así que
    // funciona como piso propio.
    const tramo = rtPorGente(rtFranja(rt.TRAMOS, dlMin), pax);
    return Math.max(durReal, total, hastaUltima + tramo);
  }
  // Partes de una vuelta: recorrido completo y cuánto de eso es antes del
  // tramo final. Se necesitan las dos para aplicar los dos pisos de la tabla.
  function rtTripParts(ids, origin) {
    const e = rtRouteEval(0, ids, origin);
    return { dur: e.arrival || 0, hastaUltima: e.hastaUltima || 0 };
  }
  // La operación habla en múltiplos de 5: "recoge a las 3:15", no "a las 3:13".
  // El lado seguro depende del tipo: en una SALIDA salir antes es gratis, así que
  // va hacia abajo; en una LLEGADA adelantarse es plantarse en el terminal antes
  // de que el pasajero salga, así que va hacia arriba.
  const rtRedondea5 = (m) => Math.floor(m / 5) * 5;
  const rtRedondea5Arr = (m) => Math.ceil(m / 5) * 5;
  // Hora de una vuelta de LLEGADA. Si el carro tendría que estar en JMC pasada la
  // medianoche (vuelo de las 23:45 + desembarque), se queda en las 23:59 de ESTE
  // día: rtToHM da la vuelta al reloj y «24:05» salía «00:05», así que la vuelta
  // se guardaba 24 h ANTES (a las 00:05 del mismo día, en la madrugada del turno
  // PM de ayer y «a tiempo»). El carro espera unos minutos en JMC; las entregas
  // se calculan desde que sale la gente (rtCarComputeLle). 20-oct-2026.
  const rtInicioLle = (m) => rtToHM(Math.min(rtRedondea5Arr(m), 1439));
  // Coherencia geográfica: cuántas veces la ruta SALE de un sector y luego
  // VUELVE a él (San Antonio → Abreo → San Antonio = 1 reentrada). A igualdad
  // práctica de tiempo, la ruta que no zigzaguea es más clara para el
  // conductor y más robusta ante tráfico real.
  function rtZoneReentries(perm) {
    const runs = []; let prev = null;
    perm.forEach(id => { const z = rt.aux[id].zona; if (z !== prev) { runs.push(z); prev = z; } });
    const seen = {}; let re = 0;
    runs.forEach(z => { seen[z] = (seen[z] || 0) + 1; if (seen[z] > 1) re++; });
    return re;
  }
  // Mejor orden de recogida de un carro (fuerza bruta = exacto para ≤4 paradas):
  // 1º minimiza el tiempo depot → paradas → aeropuerto; 2º entre órdenes
  // empatadas en la práctica (≤2 min o 6% del mejor), gana la de MENOS
  // reentradas de sector — el cronómetro no distingue 6 segundos, la operación sí.
  // El tiempo de servicio por parada es constante (mismas paradas en toda
  // permutación), así que no afecta cuál orden gana — no se suma aquí.
  // origin: 'airport' (encadenada, sale de MDE), o null → la vuelta arranca EN
  // la primera recogida (el punto de partida del conductor se define en SU
  // módulo, no aquí — decisión de la operación 2026-07-10).
  // Permuta PORTERÍAS, no pasajeros: con 4 personas en 2 conjuntos son 2
  // permutaciones, no 24 — y el resultado deja juntos a los de la misma puerta.
  // Minutos que la vuelta se DEVUELVE: suma de los pasos en que la siguiente
  // parada queda MÁS LEJOS del aeropuerto que la anterior (más allá de la
  // tolerancia del anillo). 0 = barre limpio de afuera hacia adentro.
  // Solo aplica a SALIDAS: en una llegada el carro sale del aeropuerto y se
  // aleja, el barrido es al revés y de eso no hay dictado suyo todavía.
  function rtSweepBack(perm) {
    let back = 0;
    for (let i = 0; i < perm.length - 1; i++) {
      const a = rtLegMin(perm[i][0], 'airport'), b = rtLegMin(perm[i + 1][0], 'airport');
      if (b - a > rt.SWEEP_TOL) back += b - a - rt.SWEEP_TOL;
    }
    return back;
  }
  function rtBestOrder(ids, origin = null, endAtAirport = true) {
    if (ids.length <= 1) return ids.slice();
    const groups = rtGroupByStop(ids);
    if (groups.length === 1) return groups[0].slice();
    const scored = rtPermutations(groups).map(perm => {
      let t = 0, prev = origin;
      perm.forEach(g => { if (prev) t += rtLegMin(prev, g[0]); prev = g[0]; });
      if (endAtAirport) t += rtLegMin(prev, 'airport');
      return { perm, t, flat: perm.flat() };
    });
    const best = Math.min(...scored.map(s => s.t));
    // En una salida se abre la ventana (SWEEP_SLACK) para que un orden que barre
    // limpio pueda ganarle a uno un par de minutos más rápido que se devuelve.
    const tol = endAtAirport ? Math.max(2, best * (rt.SWEEP_SLACK / 100)) : Math.max(2, best * 0.06);
    // Desempates (en orden): 1) EL BARRIDO — no devolverse (solo salidas);
    // 2) no zigzaguear entre sectores; 3) "fluir hacia el destino" — terminar en
    // la parada más cercana al aeropuerto; 4) tiempo.
    const finalLeg = (perm) => rtLegMin(perm[perm.length - 1][0], 'airport');
    const back = (perm) => endAtAirport ? rtSweepBack(perm) : 0;
    return scored
      .filter(s => s.t <= best + tol)
      .sort((a, b) => (back(a.perm) - back(b.perm))
        || (rtZoneReentries(a.flat) - rtZoneReentries(b.flat))
        || (finalLeg(a.perm) - finalLeg(b.perm))
        || (a.t - b.t))[0].flat;
  }
  // Evalúa un carro (lista de paradas): mejor ruta → llegada al aeropuerto,
  // deadline más exigente y minutos de atraso (0 si llega a tiempo).
  function rtRouteEval(carStart, ids, origin = null) {
    if (!ids.length) return { arrival: null, minDL: Infinity, late: 0 };
    const ord = rtBestOrder(ids, origin);
    let t = carStart, prev = origin, prevKey = null;
    ord.forEach(id => {
      const k = rtStopKey(id);
      if (k === prevKey) return;            // misma portería: un solo frenazo
      if (prev) t += rtLegMin(prev, id);
      t += rt.SERVICE_MIN; prev = id; prevKey = k;
    });
    const hastaUltima = t;                  // antes del tramo final (piso de la tabla)
    const arrival = t + rtLegMin(prev, 'airport');
    const minDL = Math.min(...ids.map(id => rtToMin(rt.aux[id].dl)));
    // "Tarde" = no alcanza el deadline con el colchón de entrega incluido.
    return { arrival, hastaUltima, minDL, late: Math.max(0, arrival + rt.AIRPORT_BUFFER - minDL) };
  }
  // ---- Solver MULTI-VIAJE ----
  // La unidad real de trabajo es la OLEADA: un grupo con el mismo "deben estar".
  // Cada carro hace varias vueltas al día; el solver asigna cada viaje al carro
  // disponible que pueda salir a tiempo, balanceando la carga entre los dos.
  function rtTripDur(ids, origin) {
    // duración del viaje (manejo + servicio por parada), independiente de la hora
    return rtRouteEval(0, ids, origin).arrival;
  }
  // Vuelta de LLEGADA: arranca en MDE y reparte a las casas (no vuelve al aeropuerto).
  function rtHomesPlan(ids) {
    const ord = rtBestOrder(ids, 'airport', false);
    let t = 0, prev = 'airport', last = 'airport', prevKey = null;
    ord.forEach(id => {
      const k = rtStopKey(id);
      if (k === prevKey) return;            // misma portería: ya se paró ahí
      t += rtLegMin(prev, id) + rt.SERVICE_MIN;
      prev = id; last = id; prevKey = k;
    });
    return { ord, dur: t, last };
  }

  // ---- V2 · REPASO: REACOMODAR ANTES DE DEJAR A ALGUIEN SIN CARRO ----
  // El reparto de rtSolveDay va hacia adelante y no se devuelve: cada carro tiene
  // UNA hora «libre desde» y lo que no cabe después de ella queda sin carro,
  // aunque el carro haya estado parado dos horas antes. Aquí se mira el día de
  // cada carro como lo que es —vueltas con HUECOS entre una y otra— y se prueba:
  //   1. meter cada viaje que quedó por fuera en un hueco de algún carro,
  //      corriendo las vueltas siguientes de ese carro si aguantan;
  //   2. si el viaje entero no cabe, por porterías y después persona por persona
  //      (una llegada suelta también puede subirse a una llegada ya armada);
  //   3. sacar una salida que quedó tarde y buscarle un hueco donde llegue a tiempo;
  //   4. solo si aun así queda alguien por fuera (o tarde) y hay permiso, abrir
  //      UN carro de APOYO con lo mínimo: lo que los carros fijos no cubren.
  // Reglas que no se tocan: cupo, nadie tarde, techo de madrugada (MAX_EARLY) y
  // la espera máxima de una llegada (15 min). Cada intento se hace sobre una
  // copia y se deshace entero si algo no cumple.
  function rtRepasoV2({ lanes, order, unassigned, fallidos, libreDe, conApoyo }) {
    // ESPERA_MAX y rt.MAX_EARLY se aflojan SOLO en el último paso (colocar con aviso)
    // y SOLO para la persona que se está metiendo; a los demás los cuidan siempre
    // ESPERA_OTROS y EARLY_OTROS. Fuera de ese paso valen lo mismo: nada cambia.
    let ESPERA_MAX = 15;
    const ESPERA_OTROS = 15, EARLY_OTROS = rt.MAX_EARLY;
    let flex = 0;                              // minutos del colchón que se pueden gastar (ver rt.BUFFER_FLEX)
    const M = rtToMin, ceil5 = (m) => Math.ceil(m / 5) * 5;
    const dlDe = (id) => M(rt.aux[id].dl);
    let nuevo = 0;
    const foto = () => ({ lanes: lanes.map(l => ({ ...l })), order: Object.fromEntries(Object.entries(order).map(([k, v]) => [k, v.slice()])), un: unassigned.slice(), cars: rt.cars.length });
    const volver = (f) => {
      lanes.length = 0; f.lanes.forEach(l => lanes.push({ ...l }));
      Object.keys(order).forEach(k => delete order[k]); Object.entries(f.order).forEach(([k, v]) => { order[k] = v.slice(); });
      unassigned.length = 0; unassigned.push(...f.un);
      rt.cars.length = f.cars;
    };
    const delCarro = (car) => lanes.filter(l => l.car === car).sort((a, b) => (M(a.start) - M(b.start)) || (a.vuelta - b.vuelta));
    const finDe = (l) => { const c = rtCarCompute(l.id); return l.type === 'sal' ? c.arrival + rt.TURNAROUND : c.arrival + 2; };
    const posDe = (l) => (l.type === 'sal' ? 'airport' : order[l.id][order[l.id].length - 1]);
    const madrugaDe = (r) => Math.max(...r.stops.map(x => dlDe(x.id) - x.eta));
    // Lo que espera EL QUE MÁS ESPERA de una llegada: cada uno desde que sale él
    // (su vuelo + su desembarque; en tierra, su hora), no desde que sale el último.
    // rtCarComputeLle mide contra el último, y con eso se colaba en la vuelta de las
    // 24:00 uno que había salido a las 23:21 (11-nov).
    const saleDeUno = (id) => dlDe(id) + rtDeplaneOf([id], dlDe(id));
    const esperaLle = (lane) => Math.max(...order[lane.id].map(id => Math.max(M(lane.start), saleDeUno(id)) - saleDeUno(id)));
    // Holgura con la que YA venía cada salida: correr una vuelta no puede dejarla
    // peor que como la dejó el reparto (que tolera unos minutos dentro del colchón).
    const holg0 = {};
    lanes.forEach(l => { if (l.type === 'sal') holg0[l.id] = Math.min(0, rtCarCompute(l.id).holg); });
    // El carro queda libre a `fin` en `pos`: ¿aguantan sus vueltas desde la k-ésima?
    // Corre lo que haga falta (origen y hora) y devuelve false si alguna no cumple.
    const encadenar = (cc, k, fin, pos) => {
      for (let i = k; i < cc.length; i++) {
        const l = cc[i];
        if (l.type === 'lle') {
          const listo = fin + (pos && pos !== 'airport' ? rtLegMin(pos, 'airport') : 0);
          if (listo <= M(l.start)) return true;                   // llega antes: nada cambia de aquí en adelante
          const ideal = rtCarCompute(l.id).hardDL;
          const ini = rtRedondea5Arr(listo);
          if (ini - ideal > ESPERA_OTROS) return false;
          l.start = rtToHM24(ini);
          const c = rtCarCompute(l.id);
          if (c.wait > ESPERA_OTROS || esperaLle(l) > ESPERA_OTROS) return false;
          fin = c.arrival + 2; pos = posDe(l);
        } else {
          const mismo = (l.origin || null) === (pos || null);
          if (mismo && fin <= M(l.start)) return true;
          const finAntes = finDe(l);
          l.origin = pos || null;
          let ini = rtRedondea5(rtCarCompute(l.id).depart);
          if (ini < fin) ini = ceil5(fin);
          l.start = rtToHM24(ini);
          // la franja horaria pudo cambiar con la hora nueva: una segunda pasada
          const d2 = rtRedondea5(rtCarCompute(l.id).depart);
          if (d2 >= fin && d2 !== ini) l.start = rtToHM24(d2);
          const c = rtCarCompute(l.id);
          if (c.holg < (holg0[l.id] != null ? holg0[l.id] : 0)) return false;
          if (EARLY_OTROS && madrugaDe(c) > EARLY_OTROS) return false;
          const finAhora = c.arrival + rt.TURNAROUND;
          if (finAhora <= finAntes) return true;
          fin = finAhora; pos = 'airport';
        }
      }
      return true;
    };
    // Mete un viaje como vuelta NUEVA en el hueco i del carro. Devuelve el costo
    // (menor es mejor) o null si no cumple. Deja el estado cambiado: quien llama
    // toma la foto antes.
    const meter = (car, idx, i, tipo, ids, dlMin) => {
      if (rtPaxOf(ids) > rtCapOf(car)) return null;
      const cc = delCarro(car.id), prev = cc[i - 1];
      const libre = prev ? finDe(prev) : libreDe(car), pos = prev ? posDe(prev) : null;
      const lane = { id: `${car.id}·X${++nuevo}`, car: car.id, vuelta: (prev ? prev.vuelta : 0) + 0.5, type: tipo, start: '00:00', origin: tipo === 'lle' ? 'airport' : pos };
      lanes.push(lane);
      let fin, posFin, costo;
      if (tipo === 'sal') {
        order[lane.id] = rtBestOrder(ids, pos);
        const minDl = Math.min(...ids.map(dlDe));
        lane.start = rtToHM24(Math.max(0, minDl - 45));         // franja aproximada para medir
        let ini = rtRedondea5(rtCarCompute(lane.id).depart);
        if (ini < libre) ini = ceil5(libre);
        lane.start = rtToHM24(ini);
        const d2 = rtRedondea5(rtCarCompute(lane.id).depart);
        if (d2 >= libre && d2 !== ini) lane.start = rtToHM24(d2);
        const r = rtCarCompute(lane.id);
        const techo = rtTechoEspera(minDl);
        if (r.holg < -flex) return null;
        if (rt.MAX_EARLY && madrugaDe(r) > rt.MAX_EARLY) return null;
        if (techo && rtEsperaDe('sal', order[lane.id]) > techo) return null;
        holg0[lane.id] = Math.min(0, r.holg);
        fin = r.arrival + rt.TURNAROUND; posFin = 'airport';
        // Entre huecos posibles: primero los carros fijos en su orden; y dentro
        // del carro, el que menos lo hace rodar vacío hasta la primera casa.
        costo = idx * 1000 + (pos ? rtLegMin(pos, order[lane.id][0]) : 0);
      } else {
        lane.landing = rtToHM24(dlMin);
        const plan = rtHomesPlan(ids);
        order[lane.id] = plan.ord;
        rt._hora = dlMin + 20; rt._tipo = 'lle';
        const ideal = dlMin + rtDeplaneOf(ids, dlMin);
        const listo = libre + (pos && pos !== 'airport' ? rtLegMin(pos, 'airport') : 0);
        const ini = rtRedondea5Arr(Math.max(ideal, listo));
        if (ini - ideal > ESPERA_MAX) return null;
        lane.start = rtToHM24(ini);
        const r = rtCarCompute(lane.id);
        if (r.wait > ESPERA_MAX || esperaLle(lane) > ESPERA_MAX) return null;
        fin = r.arrival + 2; posFin = plan.last;
        costo = (ini - ideal) * 10000 + idx * 1000;               // primero, que nadie espere
      }
      if (!encadenar(delCarro(car.id).filter(l => l.id !== lane.id), i, fin, posFin)) return null;
      return costo;
    };
    // Sube a UNA persona a una llegada ya armada (misma espera máxima, cupo).
    const subirALlegada = (lane, id) => {
      const car = rt.cars.find(c => c.id === lane.car) || {};
      const previo = order[lane.id];
      if (rtPaxOf(previo) + rt.aux[id].pax > rtCapOf(car)) return null;
      const dl = dlDe(id);
      const ideal = dl + rtDeplaneOf([id], dl), ini = M(lane.start);
      if (ini < ideal) {                                         // el vuelo de él sale después: la vuelta lo espera
        const c0 = rtCarCompute(lane.id);
        const nuevoIni = rtRedondea5Arr(ideal);
        if (nuevoIni - c0.hardDL > ESPERA_OTROS) return null;    // los que ya iban esperarían de más
        lane.start = rtToHM24(nuevoIni);
        if (dl > M(lane.landing)) lane.landing = rtToHM24(dl);
      } else if (ini - ideal > ESPERA_MAX) return null;
      const plan = rtHomesPlan(previo.concat([id]));
      order[lane.id] = plan.ord;
      const r = rtCarCompute(lane.id);
      if (r.wait > ESPERA_MAX || esperaLle(lane) > ESPERA_MAX) return null;
      if (previo.some(x => Math.max(M(lane.start), saleDeUno(x)) - saleDeUno(x) > ESPERA_OTROS)) return null;
      const cc = delCarro(lane.car), k = cc.findIndex(l => l.id === lane.id);
      if (!encadenar(cc, k + 1, r.arrival + 2, plan.last)) return null;
      return Math.max(0, M(lane.start) - ideal) * 10000 + 500;
    };
    // Sube a UNA persona a una salida ya armada, corriendo la hora de la vuelta y
    // las que siguen en ese carro. Nadie de la vuelta puede quedar tarde ni pasar
    // el techo de madrugada.
    const subirASalida = (lane, id) => {
      const car = rt.cars.find(c => c.id === lane.car) || {};
      const previo = order[lane.id];
      if (rtPaxOf(previo) + rt.aux[id].pax > rtCapOf(car)) return null;
      const cc = delCarro(lane.car), k = cc.findIndex(l => l.id === lane.id), prev = cc[k - 1];
      const libre = prev ? finDe(prev) : libreDe(car);
      const dur0 = rtCarCompute(lane.id).arrival - M(lane.start);
      order[lane.id] = rtBestOrder(previo.concat([id]), lane.origin);
      if (rtSweepBack(rtGroupByStop(order[lane.id])) > 0) return null;   // el barrido manda
      let ini = rtRedondea5(rtCarCompute(lane.id).depart);
      if (ini < libre) ini = ceil5(libre);
      lane.start = rtToHM24(ini);
      const r = rtCarCompute(lane.id);
      const techo = rtTechoEspera(r.hardDL);
      if (r.holg < Math.min(-flex, holg0[lane.id] != null ? holg0[lane.id] : 0)) return null;
      if (rt.MAX_EARLY && madrugaDe(r) > rt.MAX_EARLY) return null;
      if (EARLY_OTROS && r.stops.some(x => x.id !== id && dlDe(x.id) - x.eta > EARLY_OTROS)) return null;
      if (techo && rtEsperaDe('sal', order[lane.id]) > techo) return null;
      holg0[lane.id] = Math.min(holg0[lane.id] != null ? holg0[lane.id] : 0, r.holg);
      if (!encadenar(cc, k + 1, r.arrival + rt.TURNAROUND, 'airport')) return null;
      const carIdx = rt.cars.indexOf(car);
      return carIdx * 1000 + 200 + Math.max(0, (r.arrival - M(lane.start)) - dur0);
    };
    // Prueba todas las formas de colocar `ids` y se queda con la mejor. true si quedó.
    const colocar = (tipo, ids, dlMin, soloCarro) => {
      const antes = foto();
      let mejor = null;
      const probar = (fn) => {
        const costo = fn();
        if (costo != null && (!mejor || costo < mejor.costo)) mejor = { costo, estado: foto() };
        volver(antes);
      };
      rt.cars.forEach((car, idx) => {
        if (soloCarro ? car.id !== soloCarro : car.apoyo) return;
        const n = delCarro(car.id).length;
        for (let i = 0; i <= n; i++) probar(() => meter(car, idx, i, tipo, ids, dlMin));
      });
      if (tipo === 'sal' && ids.length === 1 && !soloCarro) {
        lanes.filter(l => l.type === 'sal').map(l => l.id).forEach(lid => probar(() => { const l = lanes.find(x => x.id === lid); return l ? subirASalida(l, ids[0]) : null; }));
      }
      if (tipo === 'lle' && ids.length === 1 && !soloCarro) {
        lanes.filter(l => l.type === 'lle').map(l => l.id).forEach(lid => probar(() => { const l = lanes.find(x => x.id === lid); return l ? subirALlegada(l, ids[0]) : null; }));
      }
      if (!mejor) return false;
      volver(mejor.estado);
      ids.forEach(id => { const k = unassigned.indexOf(id); if (k >= 0) unassigned.splice(k, 1); });
      return true;
    };
    const horaVuelta = (tipo, ids) => {
      if (tipo === 'sal') return Math.min(...ids.map(dlDe));
      const vuelo = ids.filter(id => !rt.aux[id].tierra);
      return Math.max(...(vuelo.length ? vuelo : ids).map(dlDe));
    };
    // Un viaje: entero → por porterías → persona por persona.
    const colocarViaje = (tr, soloCarro) => {
      let ids = tr.ids.filter(id => unassigned.includes(id));
      if (!ids.length) return;
      if (colocar(tr.type, ids, horaVuelta(tr.type, ids), soloCarro)) return;
      if (ids.length === 1) return;
      rtGroupByStop(ids).forEach(port => { if (port.length < ids.length) colocar(tr.type, port, horaVuelta(tr.type, port), soloCarro); });
      ids = ids.filter(id => unassigned.includes(id));
      ids.forEach(id => colocar(tr.type, [id], dlDe(id), soloCarro));
    };
    const tardes = () => lanes.filter(l => l.type === 'sal' && rtCarCompute(l.id).holg < -Math.min(rt.BUFFER_FLEX || 0, rt.AIRPORT_BUFFER)).sort((a, b) => M(a.start) - M(b.start)).map(l => l.id);
    // Saca una salida tarde de su carro y le busca un hueco donde llegue a tiempo.
    const moverTarde = (lid, soloCarro) => {
      const antes = foto();
      const lane = lanes.find(l => l.id === lid); if (!lane) return false;
      const ids = order[lid].slice(), cc = delCarro(lane.car), k = cc.findIndex(l => l.id === lid), prev = cc[k - 1];
      const car = rt.cars.find(c => c.id === lane.car);
      lanes.splice(lanes.indexOf(lane), 1); delete order[lid];
      encadenar(cc.filter(l => l.id !== lid), k, prev ? finDe(prev) : libreDe(car), prev ? posDe(prev) : null);
      unassigned.push(...ids);
      if (colocar('sal', ids, Math.min(...ids.map(dlDe)), soloCarro)) return true;
      volver(antes); return false;
    };

    const porHora = (a, b) => (a._ini ?? a.dlMin) - (b._ini ?? b.dlMin);
    // DESARMAR Y VOLVER A ARMAR. Cuando un viaje no cabe en ningún hueco, a veces sí
    // cabe si OTRA vuelta cercana se cambia de sitio (es lo que se hacía a mano cada
    // noche: «este carro toma la llegada y el otro saca a estos dos»). Se saca una
    // vuelta vecina, se mete el viaje que estaba por fuera y se le busca sitio a la
    // que se sacó. Solo vale si las DOS quedan con carro; si no, todo vuelve atrás.
    const reubicar = (tr) => {
      const ids = tr.ids.filter(id => unassigned.includes(id));
      if (!ids.length) return false;
      const antes = foto();
      const hora = tr._ini != null ? tr._ini : tr.dlMin;
      const vecinas = lanes.filter(l => Math.abs(M(l.start) - hora) <= 90).map(l => l.id);
      for (const lid of vecinas) {
        const lane = lanes.find(l => l.id === lid); if (!lane) continue;
        const suyos = order[lid].slice(), tipo = lane.type;
        const cc = delCarro(lane.car), k = cc.findIndex(l => l.id === lid), prev = cc[k - 1];
        const car = rt.cars.find(c => c.id === lane.car);
        lanes.splice(lanes.indexOf(lane), 1); delete order[lid];
        const sigue = encadenar(cc.filter(l => l.id !== lid), k, prev ? finDe(prev) : libreDe(car), prev ? posDe(prev) : null);
        unassigned.push(...suyos);
        if (sigue && colocar(tr.type, ids, horaVuelta(tr.type, ids), null) && colocar(tipo, suyos, horaVuelta(tipo, suyos), null)) return true;
        volver(antes);
      }
      return false;
    };
    const pasada = () => {
      fallidos.slice().sort(porHora).forEach(tr => colocarViaje(tr, null));
      tardes().forEach(lid => moverTarde(lid, null));
      // Mover una tarde pudo abrir un hueco para alguien que seguía por fuera.
      fallidos.slice().sort(porHora).forEach(tr => colocarViaje(tr, null));
      if (unassigned.length) {
        fallidos.slice().sort(porHora).forEach(tr => reubicar(tr));
        // y lo que quede, persona por persona
        unassigned.slice().forEach(id => reubicar({ type: rt.aux[id].type, ids: [id], dlMin: dlDe(id) }));
      }
    };
    pasada();
    // Antes de pedir apoyo: gastar unos minutos del colchón, si está permitido.
    if (unassigned.length && rt.BUFFER_FLEX > 0) { flex = Math.min(rt.BUFFER_FLEX, rt.AIRPORT_BUFFER); pasada(); flex = 0; }

    // APOYO: un carro más, solo con lo que los fijos no cubren.
    let apoyo = null;
    if (conApoyo && (unassigned.length || tardes().length)) {
      const cap = Math.max(...rt.cars.map(rtCapOf));
      const car = { id: 'Carro ' + (rt.cars.length + 1), avail0: '00:00', capacity: cap, vehicleId: null, apoyo: true };
      rt.cars.push(car);
      fallidos.slice().sort(porHora).forEach(tr => colocarViaje(tr, car.id));
      tardes().forEach(lid => moverTarde(lid, car.id));
      const suyas = delCarro(car.id);
      if (!suyas.length) rt.cars.pop();
      else {
        // Tramos seguidos: si entre dos vueltas del apoyo pasan más de 90 min, son
        // dos llamados distintos (no se tiene a alguien parado toda la mañana).
        const tramos = [];
        suyas.forEach(l => {
          const ini = M(l.start), fin = finDe(l), t = tramos[tramos.length - 1];
          if (t && ini - t.hasta <= 90) { t.hasta = fin; t.vueltas++; t.pax += rtPaxOf(order[l.id]); }
          else tramos.push({ desde: ini, hasta: fin, vueltas: 1, pax: rtPaxOf(order[l.id]) });
        });
        apoyo = { car: car.id, vueltas: suyas.length, tramos: tramos.map(t => ({ desde: rtToHM24(t.desde), hasta: rtToHM24(t.hasta), vueltas: t.vueltas, pax: t.pax })) };
      }
    }

    // COLOCAR CON AVISO (26-nov-2026, Harold: «métetelos en la ruta y coloca que no hay
    // carro, o dónde se supone que se puede colocar; ¿de qué sirve el optimizador si no
    // puede hacer eso?»). Lo que quedó por fuera se prueba otra vez aflojando los topes
    // SOLO para esa persona: todo el colchón de entrega, recogerla hasta 90 min antes y
    // dejarla esperar hasta 40 min en JMC. A los demás los siguen cuidando los topes de
    // siempre (ESPERA_OTROS, EARLY_OTROS, encadenar). La vuelta donde entra lleva escrito
    // qué regla se rompe y por cuánto (lane.avisos): el jefe decide. Quien ni así cabe
    // queda sin carro, pero con dónde iría y cuántos minutos le faltan (rt.sugerencias).
    const infracciones = () => {
      const v = {};
      lanes.forEach(l => {
        const c = rtCarCompute(l.id);
        if (l.type === 'sal') {
          c.stops.forEach(s => { const md = Math.round(dlDe(s.id) - s.eta); if (EARLY_OTROS && md > EARLY_OTROS) v[s.id + '|mad'] = md; });
          if (c.holg < 0) v[l.id + '|col'] = Math.round(c.holg);
        } else {
          order[l.id].forEach(id => { const w = Math.round(Math.max(M(l.start), saleDeUno(id)) - saleDeUno(id)); if (w > ESPERA_OTROS) v[id + '|esp'] = w; });
        }
      });
      return v;
    };
    const nom = (id) => String((rt.aux[id] && rt.aux[id].n) || 'Tripulante').split(' ')[0];
    const sugerir = (id) => {
      const a = rt.aux[id], dl = dlDe(id);
      let mejor = null;
      rt.cars.forEach(car => {
        const cc = delCarro(car.id);
        for (let i = 0; i <= cc.length; i++) {
          const prev = cc[i - 1], next = cc[i];
          const libre = prev ? finDe(prev) : libreDe(car), pos = prev ? posDe(prev) : null;
          if (prev && libre > dl + 120) continue;
          if (next && M(next.start) < dl - 240) continue;
          const lane = { id: '__sugerir', car: car.id, vuelta: 99, type: a.type, start: '00:00', origin: a.type === 'lle' ? 'airport' : pos };
          lanes.push(lane); order[lane.id] = [id];
          let falta = null, txt = '';
          const quien = car.apoyo ? 'El carro de apoyo' : 'El ' + car.id;
          const donde = pos === 'airport' ? ' en JMC' : (pos ? ' en ' + ((rt.aux[pos] && rt.aux[pos].zona) || 'otra casa') : '');
          try {
            if (a.type === 'sal') {
              lane.start = rtToHM24(Math.max(0, dl - 45));
              let ini = rtRedondea5(rtCarCompute(lane.id).depart);
              if (ini < libre) ini = ceil5(libre);
              lane.start = rtToHM24(ini);
              const r = rtCarCompute(lane.id);
              const sinColchon = Math.max(0, Math.round(-r.holg));
              const tarde = Math.max(0, sinColchon - rt.AIRPORT_BUFFER);
              const choque = next ? Math.max(0, Math.round(r.arrival + rt.TURNAROUND - M(next.start))) : 0;
              falta = sinColchon + choque;
              txt = `${quien} queda libre ${rtToHM24(libre)}${donde}: la recogería ${rtToHM24(r.stops[0].cita != null ? r.stops[0].cita : rtCita(r.stops[0].eta))} y llegaría a JMC ${rtToHM24(r.arrival)}`
                + (tarde ? `, ${tarde} min después de la presentación` : sinColchon ? `, ${rt.AIRPORT_BUFFER - sinColchon} min antes de la presentación (sin colchón)` : '')
                + (choque ? `; su vuelta de las ${next.start} saldría ${choque} min tarde` : '');
            } else {
              rt._hora = dl + 20; rt._tipo = 'lle';
              const ideal = dl + rtDeplaneOf([id], dl);
              const listo = libre + (pos && pos !== 'airport' ? rtLegMin(pos, 'airport') : 0);
              lane.landing = rtToHM24(dl);
              lane.start = rtToHM24(rtRedondea5Arr(Math.max(ideal, listo)));
              const r = rtCarCompute(lane.id);
              const espera = Math.max(0, Math.round(listo - ideal));
              let choque = 0;
              if (next) { rt._hora = r.arrival; rt._tipo = next.type; choque = Math.max(0, Math.round(r.arrival + 2 + (next.type === 'lle' ? rtLegMin(id, 'airport') : 0) - M(next.start))); }
              falta = Math.max(0, espera - ESPERA_OTROS) + choque;
              txt = `${quien} llega a JMC ${rtToHM24(listo)}${donde ? ' (viene de' + donde.replace(/^ en/, '') + ')' : ''}: esperaría ${espera} min`
                + (choque ? `; su vuelta de las ${next.start} saldría ${choque} min tarde` : '');
            }
          } catch (e) { falta = null; }
          lanes.pop(); delete order[lane.id];
          if (falta != null && (!mejor || falta < mejor.falta)) mejor = { falta, txt };
        }
      });
      // Subirla a una vuelta ya armada de su mismo tipo, cerca de su hora: dice a
      // quién perjudica (que ese es el motivo por el que no entró).
      lanes.filter(L => L.type === a.type).forEach(L => {
        const car = rt.cars.find(c => c.id === L.car) || {};
        const previo = order[L.id].slice(), start0 = L.start, landing0 = L.landing;
        if (rtPaxOf(previo) + (a.pax || 1) > rtCapOf(car)) return;
        const quien = car.apoyo ? 'el carro de apoyo' : 'el ' + car.id;
        const con = previo.map(nom).join(', ');
        let falta = null, txt = '';
        try {
          const c0 = rtCarCompute(L.id);
          const hora0 = a.type === 'sal' ? c0.hardDL : M(L.landing || L.start);
          if (Math.abs(hora0 - dl) > 75) return;
          const cc = delCarro(L.car), k = cc.findIndex(l => l.id === L.id), prev = cc[k - 1], next = cc[k + 1];
          const partes = [];
          if (a.type === 'sal') {
            order[L.id] = rtBestOrder(previo.concat([id]), L.origin);
            const libre = prev ? finDe(prev) : libreDe(car);
            let ini = rtRedondea5(rtCarCompute(L.id).depart);
            if (ini < libre) ini = ceil5(libre);
            L.start = rtToHM24(ini);
            const r = rtCarCompute(L.id);
            const sinColchon = Math.max(0, Math.round(-r.holg));
            const otros = r.stops.filter(s => s.id !== id).map(s => ({ id: s.id, md: Math.round(dlDe(s.id) - s.eta) })).sort((x, y) => y.md - x.md);
            const yo = r.stops.find(s => s.id === id);
            const madYo = yo ? Math.round(dl - yo.eta) : 0;
            const choque = next ? Math.max(0, Math.round(r.arrival + rt.TURNAROUND - M(next.start))) : 0;
            const madOtros = otros.length ? otros[0].md : 0;
            falta = sinColchon + Math.max(0, madOtros - (EARLY_OTROS || 999)) + Math.max(0, madYo - 90) + choque;
            if (sinColchon > rt.AIRPORT_BUFFER) partes.push(`llegarían ${sinColchon - rt.AIRPORT_BUFFER} min después de la presentación`);
            else if (sinColchon) partes.push(`llegarían ${rt.AIRPORT_BUFFER - sinColchon} min antes de la presentación (sin colchón)`);
            if (EARLY_OTROS && madOtros > EARLY_OTROS) partes.push(`a ${nom(otros[0].id)} la recogerían ${madOtros} min antes`);
            if (madYo > (EARLY_OTROS || 999)) partes.push(`a ${nom(id)} la recogerían ${madYo} min antes`);
            if (choque) partes.push(`su vuelta de las ${next.start} saldría ${choque} min tarde`);
            txt = `Cabe con ${con} en ${quien} (sale ${rtToHM24(ini)})` + (partes.length ? ', pero ' + partes.join('; ') : '');
          } else {
            const sale = dl + rtDeplaneOf([id], dl);
            const ini = Math.max(M(L.start), rtRedondea5Arr(sale));
            if (L.landing && dl > M(L.landing)) L.landing = rtToHM24(dl);
            L.start = rtToHM24(ini);
            order[L.id] = rtHomesPlan(previo.concat([id])).ord;
            const r = rtCarCompute(L.id);
            const esperaYo = Math.max(0, Math.round(ini - sale));
            const otros = previo.map(x => ({ id: x, w: Math.round(Math.max(ini, saleDeUno(x)) - saleDeUno(x)) })).sort((x, y) => y.w - x.w);
            const wOtros = otros.length ? otros[0].w : 0;
            let choque = 0;
            if (next) { rt._hora = r.arrival; rt._tipo = next.type; choque = Math.max(0, Math.round(r.arrival + 2 + (next.type === 'lle' ? rtLegMin(order[L.id][order[L.id].length - 1], 'airport') : 0) - M(next.start))); }
            falta = Math.max(0, esperaYo - ESPERA_OTROS) + Math.max(0, wOtros - ESPERA_OTROS) + choque;
            if (esperaYo > ESPERA_OTROS) partes.push(`${nom(id)} esperaría ${esperaYo} min`);
            if (wOtros > ESPERA_OTROS) partes.push(`${nom(otros[0].id)} esperaría ${wOtros} min`);
            if (choque) partes.push(`su vuelta de las ${next.start} saldría ${choque} min tarde`);
            txt = `Cabe con ${con} en ${quien} (sale de JMC ${rtToHM24(ini)})` + (partes.length ? ', pero ' + partes.join('; ') : '');
          }
        } catch (e) { falta = null; }
        order[L.id] = previo; L.start = start0; L.landing = landing0;
        if (falta != null && (!mejor || falta < mejor.falta)) mejor = { falta, txt };
      });
      return mejor ? mejor.txt : 'Ningún carro la alcanza ese día';
    };
    rt.sugerencias = {};
    if (unassigned.length) {
      const antes = infracciones();
      const sueltos = unassigned.slice().sort((a, b) => dlDe(a) - dlDe(b));
      const early0 = rt.MAX_EARLY;
      ESPERA_MAX = 40; flex = rt.AIRPORT_BUFFER; if (rt.MAX_EARLY) rt.MAX_EARLY = Math.max(rt.MAX_EARLY, 90);
      const apoyoCar = rt.cars.find(c => c.apoyo);
      try {
        sueltos.forEach(id => {
          if (!unassigned.includes(id)) return;
          const tr = { type: rt.aux[id].type, ids: [id], dlMin: dlDe(id) };
          colocarViaje(tr, null);
          if (unassigned.includes(id) && apoyoCar) colocarViaje(tr, apoyoCar.id);
        });
      } finally { ESPERA_MAX = 15; flex = 0; rt.MAX_EARLY = early0; }
      const despues = infracciones();
      lanes.forEach(l => {
        const metidos = order[l.id].filter(id => sueltos.includes(id));
        if (!metidos.length) return;
        const av = [];
        if (l.type === 'sal') {
          const h = despues[l.id + '|col'];
          if (h != null && !(antes[l.id + '|col'] <= h)) av.push(h < -rt.AIRPORT_BUFFER ? `Llega a JMC ${-h - rt.AIRPORT_BUFFER} min después de la presentación` : `Llega a JMC ${rt.AIRPORT_BUFFER + h} min antes de la presentación (sin colchón)`);
        }
        order[l.id].forEach(id => {
          const md = despues[id + '|mad'], es = despues[id + '|esp'];
          if (md != null && !(antes[id + '|mad'] >= md)) av.push(`${nom(id)}: la recogen ${md} min antes de la presentación`);
          if (es != null && !(antes[id + '|esp'] >= es)) av.push(`${nom(id)}: espera ${es} min en JMC`);
        });
        av.unshift(`${metidos.map(nom).join(' y ')} ${metidos.length > 1 ? 'entraron' : 'entró'} sin carro libre`);
        l.avisos = av;
      });
      unassigned.forEach(id => { rt.sugerencias[id] = sugerir(id); });
    }
    // Numerar las vueltas de cada carro en el orden en que ruedan.
    const renom = {};
    rt.cars.forEach(car => delCarro(car.id).forEach((l, i) => { renom[l.id] = { id: `${car.id}·V${i + 1}`, vuelta: i + 1 }; }));
    const ordenNuevo = {};
    lanes.forEach(l => { const r = renom[l.id]; ordenNuevo[r.id] = order[l.id]; l.id = r.id; l.vuelta = r.vuelta; });
    Object.keys(order).forEach(k => delete order[k]); Object.assign(order, ordenNuevo);
    lanes.sort((a, b) => (M(a.start) - M(b.start)) || a.car.localeCompare(b.car));
    return apoyo;
  }

  // opts (27-oct-2026, Camilo: «cuando doy optimizar me toma la programación completa
  // de todo el día, incluyendo servicios que ya se finalizaron»):
  //   solo:  Set de tripulantes a programar (los demás no se tocan: ya van en una
  //          vuelta terminada, en curso o delegada). Sin él, todos, como siempre.
  //   libre: { carro: minuto } desde cuándo está libre cada carro (después de lo que
  //          ya hizo o está haciendo). Sin él, desde su avail0, como siempre.
  function rtSolveDay(opts = {}) {
    rt.sugerencias = {};   // 26-nov: dónde iría cada sin carro (lo llena rtRepasoV2)
    const soloIds = opts.solo instanceof Set ? opts.solo : null;
    const libreDe = (c) => Math.max(rtToMin(c.avail0 || '00:00'), (opts.libre && opts.libre[c.id]) || 0);
    // TABLERO GENERAL: salidas y llegadas conviven — el carro que deja en el
    // puerto ahí mismo recoge. 1) OLEADAS: agrupar por tipo + hora (salidas:
    // "deben estar"; llegadas: hora en que aterriza el vuelo), cronológico.
    const byKey = {};
    // Una LLEGADA EN TIERRA (0092) tiene su propia oleada: su hora es la de salir
    // del terminal, no la de aterrizar, y que los dos números coincidan no quiere
    // decir que salgan juntos (el de vuelo sale un desembarque después). La
    // fusión de oleadas cercanas puede juntarlas, pero midiendo cuándo SALE cada
    // uno y no su hora escrita (ver `juntableLle`).
    Object.keys(rt.aux).filter(id => !soloIds || soloIds.has(id)).forEach(id => { const a = rt.aux[id]; const k = a.type + '|' + a.dl + (a.type === 'lle' && a.tierra ? '|tierra' : ''); (byKey[k] = byKey[k] || []).push(id); });
    const waves = Object.entries(byKey).map(([k, ids]) => ({ type: k.split('|')[0], dlMin: rtToMin(k.split('|')[1]), ids }))
      .sort((a, b) => a.dlMin - b.dlMin);
    const capMax = Math.max(...rt.cars.map(rtCapOf));
    // LLENAR ANTES QUE REPARTIR. El desempate era `s.vuelta * 1000`: reparto
    // parejo entre los carros. Julián hace lo contrario — llena un carro y saca
    // el siguiente solo cuando el anterior no alcanza, porque el tercero es su
    // propio carro o un Uber. Con reparto parejo, al darle 3 carros el solver
    // abría vueltas nuevas en vez de juntar gente y se alejaba de sus horas.
    const rtDesempate = (s) => (rt.CAR_PRIORITY ? s.idx : s.vuelta) * 1000;

    // 1.b) FUSIÓN DE OLEADAS CERCANAS.
    // Los jefes no despachan por hora exacta. Si a las 03:50 se presentan dos y
    // a las 04:00 otros dos, y viven del mismo lado, los montan en UN carro y
    // los dejan a todos a las 03:40. El código agrupaba por minuto exacto, así
    // que 03:50 y 04:00 eran oleadas distintas que jamás se cruzaban: salían dos
    // carros con dos pasajeros cada uno.
    //
    // Regla de fusión, que es la económica: se fusiona solo si UN carro haciendo
    // las dos tarda MENOS que dos carros haciendo una cada uno. Eso solo se
    // cumple cuando el desvío es corto, y rechaza por sí mismo los casos caros
    // (pegarle Marinilla a una vuelta de Rionegro cuesta +50 min → no fusiona).
    // El deadline no corre riesgo: manda el MÁS APRETADO del grupo, y los de
    // hora más tarde simplemente llegan antes — que es lo que hacen ellos.
    //
    // Con route_merge_window_min = 0 no fusiona nada: comportamiento idéntico al
    // anterior. Es la palanca para apagar esto sin tocar código.
    const durDe = (tipo, ids) => tipo === 'lle' ? rtHomesPlan(ids).dur : rtTripDur(ids, null);
    const fusionables = (tipo, base, extra, dlMin) => {
      const cand = base.concat(extra);
      if (rtPaxOf(cand) > capMax) return false;
      // TECHO DE ESPERA, como límite duro MIENTRAS arma y no solo verificado al
      // final: juntar dos oleadas alarga el recorrido, y al primero que sube le
      // toca todo. Antes esto se revisaba cuando ya estaba armado, y salían
      // vueltas de 67 min montado — cosa que el jefe no hace nunca.
      if (rtTechoEspera(dlMin) && rtEsperaDe(tipo, cand) > rtTechoEspera(dlMin)) return false;
      // NO ROMPER EL BARRIDO PARA FUSIONAR. Es la parte que faltaba: reordenar
      // dentro de la vuelta no sirve si la vuelta ya nació mal compuesta. El
      // 22-ago él deshizo tres de mis fusiones justo por esto — Javier (Ébano)
      // pegado a Fontibón, y Sara Villegas (Cámbulo, la más cerca del
      // aeropuerto) de cabeza en una vuelta que después salía a Piedemonte y
      // Olivar. En los tres casos prefirió sacar otra vuelta corta. O sea: el
      // barrido es restricción, llenar el carro es preferencia.
      if (tipo === 'sal' && rtSweepBack(rtGroupByStop(rtBestOrder(cand, null))) > 0) return false;
      // Y no madrugar a nadie más de la cuenta por acompañar a otro.
      if (rt.MAX_EARLY && rtAnticipa(tipo, cand) > rt.MAX_EARLY) return false;
      // ¿un carro sale más barato que dos? (comparten el tramo al aeropuerto)
      //
      // Se probó añadir un segundo freno —"el desvío no puede costar más que la
      // ventana"— para evitar la vuelta tarde de las 13:00. MEDIDO: empeora.
      // Bloquea fusiones que sí servían, los carros quedan más ocupados y los
      // tarde suben de 0 a 3. La prueba económica sola es mejor freno.
      return durDe(tipo, cand) <= durDe(tipo, base) + durDe(tipo, extra);
    };
    // MISMA PORTERÍA, MISMO CARRO. Lo cazó el jefe revisando el plan del 11-ago:
    // Josmar y Jessica viven los dos en Solare y salieron en vueltas distintas
    // con diez minutos de diferencia. Pasó porque sus oleadas (3:50 y 4:00) no se
    // fusionaron —juntas daban 5 pax y el cupo es 4— y el reparto por portería
    // del paso 2 solo mira DENTRO de una oleada, así que nunca las vio juntas.
    //
    // Si comparten portería se fusionan igual, sin exigir cupo ni prueba
    // económica: el paso 2 parte por cupo AGRUPANDO por portería, de modo que la
    // pareja termina en el mismo carro y lo que se desplaza es un tercero.
    // Mandar dos carros a la misma puerta con diez minutos de diferencia no lo
    // hace nadie en la operación.
    const mismaPorteria = (a, b) => {
      const ka = new Set(a.map(rtStopKey));
      return b.some(id => ka.has(rtStopKey(id)));
    };
    const W = rt.MERGE_WINDOW;
    // En una LLEGADA el carro no puede recoger antes de que salgan TODOS, así que
    // el que salió primero espera la diferencia. Se acota con el mismo margen que
    // ya define "ajustado" en el resto del tablero.
    const LIM_LLE = Math.min(W, rt.MARGIN_TIGHT);
    // TRABAJO EN TIERRA (0092, 29-sep-2026). Entre gente de vuelo basta comparar
    // horas de aterrizaje: todos le suman un desembarque parecido. Con alguien de
    // tierra eso ya no vale —su hora es la de SALIR del terminal— y comparar el
    // número crudo los pegaba: tierra 17:00 + JetSmart internacional 17:00 salía
    // a las 17:30 y al de tierra lo dejaba media hora esperando, con el tablero
    // diciendo «A tiempo». Si hay alguien de tierra se compara cuándo SALE cada
    // parte (rtDeplaneOf ya sabe sumar eso) y la regla es asimétrica:
    //   · al de tierra se le prometió «te recogemos a esa hora»: la vuelta no
    //     puede recogerlo después de la banda «A tiempo» del semáforo
    //     (rt.LLE_A_TIEMPO, 5 min), contada con la hora ya redondeada como la
    //     pone el paso 3. En la práctica: va con gente de un vuelo que para su
    //     hora ya está afuera, nunca con uno que todavía está desembarcando;
    //   · los de vuelo pueden esperarlo a él lo mismo que ya esperan hoy a otro
    //     vuelo del grupo (LIM_LLE).
    // Sin nadie de tierra, la prueba de siempre, idéntica.
    const hayTierra = (ids) => ids.some(id => rt.aux[id] && rt.aux[id].tierra);
    const dlDe = (id) => rtToMin(rt.aux[id].dl);
    const saleDe = (ids) => { const base = Math.max(...ids.map(dlDe)); return base + rtDeplaneOf(ids, base); };
    const juntableLle = (g, w) => {
      const cand = g.ids.concat(w.ids);
      // V2 · SIN CADENAS. La regla de abajo compara contra la hora del grupo, que
      // sube con cada vuelo que se suma: 23:20 + 23:35 + 23:50 pasaban de a 15 y la
      // de las 23:20 terminaba esperando 40 min. Se mide del PRIMERO que sale al
      // último, cada uno con su desembarque.
      if (rt.V2) {
        const sale1 = (id) => dlDe(id) + rtDeplaneOf([id], dlDe(id));
        const salen = cand.map(sale1);
        if (Math.max(...salen) - Math.min(...salen) > LIM_LLE) return false;
        if (!hayTierra(cand)) return true;
      }
      if (!hayTierra(cand)) return w.dlMin - g.dlMin <= LIM_LLE;
      const tierra = cand.filter(id => rt.aux[id].tierra), vuelo = cand.filter(id => !rt.aux[id].tierra);
      const sale = saleDe(cand);
      if (rtRedondea5Arr(sale) - Math.min(...tierra.map(dlDe)) > rt.LLE_A_TIEMPO) return false;
      if (vuelo.length && sale - (Math.min(...vuelo.map(dlDe)) + rtDeplaneOf(vuelo)) > LIM_LLE) return false;
      return true;
    };
    // La hora de una vuelta de llegada (lane.landing): la del último que
    // aterriza. Con alguien de tierra, la del último VUELO (si no, el tablero
    // diría «aterriza» a la hora del de tierra); todos de tierra, la del último
    // en salir. rtDeplaneOf suma desde ahí lo que falte. Sin tierra, `respaldo`.
    const horaVuelta = (ids, respaldo) => {
      if (!hayTierra(ids)) return respaldo;
      const vuelo = ids.filter(id => !rt.aux[id].tierra);
      return Math.max(...(vuelo.length ? vuelo : ids).map(dlDe));
    };
    // A qué hora se RUEDA un viaje, más o menos: la salida, antes de su hora de
    // presentación; la llegada, después de aterrizar. Es la franja con la que se
    // miden sus tramos mientras se arma (rtFranjaF).
    const horaDe = (tipo, dlMin) => tipo === 'sal' ? dlMin - 40 : dlMin + 20;
    const pend = waves.slice();
    const oleadas = [];
    while (pend.length) {
      const base = pend.shift();
      rt._tipo = base.type; rt._hora = horaDe(base.type, base.dlMin);
      const g = { type: base.type, dlMin: base.dlMin, ids: base.ids.slice() };
      // El corte natural está donde se ABRE UN HUECO entre hora y hora, no a una
      // distancia fija de la primera. Mirando el día: 3:30 · 3:30 · 3:40 · 3:50 ·
      // 4:00 · 4:00 son saltos de 10 min —un solo racimo, que el cupo parte en
      // 4+2— y el corte de verdad viene en 4:00 → 4:30. Midiendo desde la primera
      // hora, Jesús Taborda (3:50) quedaba a 20 min de Juan Martínez (3:30) y se
      // caía del grupo que la operación arma sin pensarlo.
      let ultimo = g.dlMin;                          // hora de la última absorbida
      if (W > 0) {
        for (let i = 0; i < pend.length; i++) {
          const w = pend[i];
          if (w.dlMin - ultimo > W) break;           // hueco: aquí corta el racimo
          if (w.type !== g.type) continue;
          // En una LLEGADA el carro no puede recoger antes de que salgan TODOS
          // (LIM_LLE; con alguien de tierra, juntableLle). Va ANTES de la misma
          // portería: vivir juntos no le quita a nadie la espera en el terminal.
          if (g.type === 'lle' && !juntableLle(g, w)) continue;
          if (!mismaPorteria(g.ids, w.ids) && !fusionables(g.type, g.ids, w.ids, g.dlMin)) {
            // LA OLEADA VECINA NO SE TOMA ENTERA O NADA. Con la de las 3:55
            // (Ana Lucía sola) y la de las 4:00 con cinco personas, 1+5 pasa del
            // cupo y aquí se dejaba de probar; Ana Lucía salía sola, el tercer
            // carro se gastaba en ella y las tres de las 4:30 quedaban sin carro.
            // Julián (9-sep-2026) toma PARTE: Sara Valencia + Ana Lucía + Carlos
            // en un carro, Sara Jaramillo + Alfonso en otro, y el tercero libre
            // para Olivar y Llanogrande. Se prueban las porterías una a una con
            // las mismas cuatro pruebas (cupo, barrido, techo, económica); las
            // que no pasan siguen como oleada propia. Medido sobre 7 días con
            // corrección suya: ninguno empeora, el 9-sep pasa de 3 sin carro a 0.
            if (g.type !== 'sal') continue;
            let tomados = [];
            for (const port of rtGroupByStop(w.ids)) {
              if (fusionables(g.type, g.ids.concat(tomados), port, g.dlMin)) tomados = tomados.concat(port);
            }
            if (!tomados.length) continue;
            g.ids = g.ids.concat(tomados);
            w.ids = w.ids.filter(id => !tomados.includes(id));
            ultimo = w.dlMin;
            continue;                                // el resto de la oleada sigue pendiente
          }
          g.ids = g.ids.concat(w.ids);
          ultimo = w.dlMin;                          // el racimo sigue desde aquí
          // La llegada se rige por el ÚLTIMO que aterriza; la salida, por el
          // primero que debe presentarse (ya es dlMin, no cambia). Con alguien
          // de tierra (0092), ver horaVuelta.
          if (g.type === 'lle') g.dlMin = horaVuelta(g.ids, Math.max(g.dlMin, w.dlMin));
          pend.splice(i, 1); i--;
        }
      }
      oleadas.push(g);
    }

    // 2) VIAJES: partir oleadas más grandes que el cupo (agrupando por portería,
    //    para no separar a dos personas de la misma puerta en carros distintos).
    const trips = [];
    oleadas.forEach(w => {
      rt._tipo = w.type; rt._hora = horaDe(w.type, w.dlMin);
      // Un viaje cabe si NO se pasa del cupo y NO se pasa del techo de espera.
      // El techo importa aquí y no solo al fusionar: una oleada de 4 personas
      // regadas por todo Rionegro cabe de sobra en el carro y aun así deja al
      // primero 67 min montado. Antes esta rama se devolvía de una por caber en
      // cupo y nadie miraba el recorrido.
      const techo = rtTechoEspera(w.dlMin);
      const cabe = (ids) => rtPaxOf(ids) <= capMax && (!techo || rtEsperaDe(w.type, ids) <= techo)
        && (!rt.MAX_EARLY || rtAnticipa(w.type, ids) <= rt.MAX_EARLY);
      // Al partir una llegada con gente de tierra (0092), cada viaje lleva SU
      // hora (horaVuelta): el de tierra que quedó en otro carro se recoge a la
      // suya y no a la del vuelo con el que venía en la oleada, ni el tablero le
      // dice «aterriza». Sin nadie de tierra, la de la oleada, como siempre.
      const viaje = (ids) => ({ type: w.type, dlMin: w.type === 'lle' ? horaVuelta(ids, w.dlMin) : w.dlMin, ids });
      if (cabe(w.ids)) { trips.push(viaje(w.ids.slice())); return; }
      let actual = [];
      rtGroupByStop(w.ids).forEach(porteria => {
        let resto = porteria.slice();
        if (actual.length && !cabe(actual.concat(resto))) { trips.push(viaje(actual)); actual = []; }
        // Una portería con más gente que el cupo se parte igual (no cabe de otra forma).
        while (rtPaxOf(resto) > capMax) { trips.push(viaje(resto.slice(0, capMax))); resto = resto.slice(capMax); }
        actual = actual.concat(resto);
      });
      if (actual.length) trips.push(viaje(actual));
    });
    // 3) ASIGNAR cada viaje (cronológico) al mejor carro. El carro tiene POSICIÓN
    //    (null = aún no sale; 'airport' = en MDE; id de parada = última casa de
    //    una llegada) — el tramo desde donde quedó SÍ cuenta.
    // El ORDEN de los carros importa: en la operación hay 2 carros de los
    // trabajadores y el tercero es el del jefe o un Uber, o sea el último
    // recurso. `idx` permite preferir los primeros en vez de repartir parejo
    // (ver el desempate de la asignación).
    // Los carros están desde la medianoche: lo que arranca antes del corte lo hace
    // el turno PM del día anterior (0107). Antes arrancaban a la 01:30 y una llegada
    // de las 00:40 quedaba sin carro en todos los días.
    const cs = rt.cars.map((c, idx) => ({ car: c, idx, avail: libreDe(c), vuelta: 0, pos: null }));
    const lanes = [], order = {}, unassigned = [];
    // rtCarCompute busca la vuelta en rt.lanes: se apunta al arreglo que se está
    // llenando para poder evaluar una vuelta apenas queda armada (ver el ajuste
    // de la hora de salida más abajo). El llamador los vuelve a asignar al final.
    rt.lanes = lanes; rt.order = order;
    // V2 · REPARTIR POR LA HORA EN QUE ARRANCA, NO POR LA HORA ESCRITA. Los viajes
    // venían ordenados por «deben estar» / «aterriza». Pero una llegada de las
    // 10:00 arranca a las 10:20 y una salida de las 10:30 arranca a las 9:45: al
    // repartir la llegada primero, el carro quedaba «ocupado hasta las 10:50» y la
    // salida —que cabía de sobra ANTES— salía sin carro. 10-nov: 13 sin carro.
    const fallidos = [];
    if (rt.V2) {
      const arranca = (tr) => { rt._tipo = tr.type; rt._hora = horaDe(tr.type, tr.dlMin); return tr.type === 'lle' ? tr.dlMin + rtDeplaneOf(tr.ids, tr.dlMin) : tr.dlMin - rt.AIRPORT_BUFFER - rtTripDur(tr.ids, null); };
      trips.forEach(tr => { tr._ini = arranca(tr); });
      trips.sort((a, b) => (a._ini - b._ini) || (a.dlMin - b.dlMin));
    }
    trips.forEach(tr => {
      let best = null;
      rt._tipo = tr.type; rt._hora = horaDe(tr.type, tr.dlMin);
      if (tr.type === 'lle') {
        // LLEGADA: hay que ESTAR en MDE cuando salgan (aterriza + desembarque;
        // los de tierra, 0092, a su hora).
        const idealPickup = tr.dlMin + rtDeplaneOf(tr.ids, tr.dlMin);
        cs.forEach(s => {
          const goLeg = (s.pos && s.pos !== 'airport') ? rtLegMin(s.pos, 'airport') : 0;
          const readyAtMDE = s.avail + goLeg;
          const wait = Math.max(0, readyAtMDE - idealPickup); // min que esperaría el pasajero
          const key = wait * 100000 + rtDesempate(s) + s.avail;
          if (!best || key < best.key) best = { key, s, wait, pickup: Math.max(idealPickup, readyAtMDE) };
        });
        if (!best || best.wait > 15) { unassigned.push(...tr.ids); fallidos.push(tr); return; }
        const s = best.s; s.vuelta++;
        const plan = rtHomesPlan(tr.ids);
        // V2: lo de después de medianoche conserva su hora («24:10»). Con el reloj
        // dado la vuelta, el vuelo «aterrizaba» 24 h antes y la espera salía 1.400 min.
        const lane = { id: `${s.car.id}·V${s.vuelta}`, car: s.car.id, vuelta: s.vuelta, type: 'lle', start: rt.V2 ? rtToHM24(rtRedondea5Arr(best.pickup)) : rtInicioLle(best.pickup), origin: 'airport', landing: rt.V2 ? rtToHM24(tr.dlMin) : rtToHM(tr.dlMin) };
        lanes.push(lane);
        order[lane.id] = plan.ord;
        s.avail = best.pickup + plan.dur + 2; // termina en la última casa
        s.pos = plan.last;
        return;
      }
      // SALIDA (casa → MDE), como siempre — pero el origen es donde QUEDÓ el carro.
      cs.forEach(s => {
        const origin = s.pos; // null = arranca en la 1ª recogida; 'airport' o casa = tramo real
        // El tiempo con el que se PROGRAMA no es el medido: es el mayor entre
        // lo que el carro puede hacer y lo que la tabla de Julián manda.
        const p = rtTripParts(tr.ids, origin);
        const dur = rtDurProg(tr.ids, tr.dlMin, p.dur, p.hastaUltima);
        const salmax = tr.dlMin - rt.AIRPORT_BUFFER - dur;
        // SIN COLCHÓN ENCIMA DEL COLCHÓN. `route_depart_cushion_min` restaba 5
        // min más a una salida que ya apunta a llegar `route_airport_buffer_min`
        // antes de la presentación —el único margen que Julián dio ("por más
        // tardar debe llegar 15:45")—, y luego la hora se redondea hacia abajo.
        // Esos 5-9 min no los pagaba el carro: los pagaba montado el primero
        // que sube (medido el 7-sep: los carros llegaban 9,5 min antes de lo
        // que apuntaban, mediana 8). El margen es uno y ya está en el buffer.
        const depart = Math.max(s.avail, salmax);
        const late = Math.max(0, depart - salmax);
        const key = late * 100000 + rtDesempate(s) + s.avail;  // factible → carro → quien lleve más rato libre
        if (!best || key < best.key) best = { key, s, origin, depart, late, dur };
      });
      // V2: una salida no se programa tarde; si a su hora no hay carro, va al
      // repaso (hueco, otro carro o apoyo) en vez de salir «15 min tarde».
      if (!best || best.late > (rt.V2 ? 0 : 15)) { unassigned.push(...tr.ids); fallidos.push(tr); return; }
      const s = best.s; s.vuelta++;
      // Hora redonda, como la maneja la operación: las 46 horas del plan manual
      // de Julián son múltiplos de 5. Se redondea HACIA ABAJO — salir un par de
      // minutos antes es gratis, salir después se come la holgura.
      const lane = { id: `${s.car.id}·V${s.vuelta}`, car: s.car.id, vuelta: s.vuelta, type: 'sal', start: rtToHM(rtRedondea5(best.depart)), origin: best.origin };
      lanes.push(lane);
      order[lane.id] = rtBestOrder(tr.ids, best.origin);
      // AJUSTE DE LA HORA DE SALIDA. La hora se eligió con una estimación hecha
      // ANTES de fijar el orden de las paradas; con la ruta ya armada el recorrido
      // suele salir más corto, y entonces el carro arrancaba antes de lo necesario.
      // Eso no lo paga el carro: lo paga montado el primero que sube. Medido en el
      // día del 11-ago, hasta 19 minutos de más. Se recalcula con la ruta de verdad
      // y se retrasa la salida lo que se pueda — nunca antes de que el carro esté
      // libre, nunca más tarde de lo que aguanta la hora de presentación.
      const real = rtCarCompute(lane.id);
      if (real.depart != null) {
        const tarde = rtRedondea5(Math.max(s.avail, real.depart));
        if (tarde > rtToMin(lane.start)) lane.start = rtToHM(tarde);
      }
      // tras entregar queda en MDE, disponible para la siguiente vuelta
      const fin = rtCarCompute(lane.id);
      s.avail = (fin.arrival != null ? fin.arrival : rtToMin(lane.start)) + rt.TURNAROUND;
      s.pos = 'airport';
    });

    // 4) ANTES DE DEJAR A ALGUIEN SIN CARRO, ADELANTARLO. Es regla suya, dicha
    //    con sus palabras y vista dos veces: a Melisa Arcila (presentación
    //    13:20) la sacó a las 12:20 con "estar 12:40" en vez de dejarla sin
    //    carro, y en su corrección del 21-ago metió juntos a los que nosotros
    //    dejábamos afuera (Melina 9:50 + Erika 10:00 en una vuelta a las 9:10,
    //    Duvan + Francisco a las 12:40). El principio: **salir antes es gratis,
    //    llegar tarde no**.
    //
    //    El paso 3 los descarta porque a SU hora ya no hay carro libre. Acá se
    //    intenta montarlos en una vuelta de salida YA ARMADA que sale antes,
    //    adelantando la salida de esa vuelta lo necesario. Se acepta solo si:
    //      · cabe en el cupo del carro,
    //      · con la parada nueva NADIE de la vuelta queda tarde (rtCarCompute
    //        mide contra el deadline más apretado de los que van, que ahora
    //        incluye al rescatado),
    //      · el carro puede salir a esa hora (no estaba ocupado antes), y
    //      · sigue llegando a tiempo a la vuelta que ya tenía después.
    //    Si no se cumple algo, la persona se queda sin carro y se reporta: es
    //    justo donde él pone su propio carro o un Uber.
    if (rt.RESCUE_EARLY && unassigned.length) {
      const techoDe = (ids) => { const dl = Math.min(...ids.map(id => rtToMin(rt.aux[id].dl))); return rtTechoEspera(dl); };
      const siguienteDelCarro = (lane) => lanes.find(l => l.car === lane.car && l.vuelta === lane.vuelta + 1);
      const anteriorDelCarro = (lane) => lanes.find(l => l.car === lane.car && l.vuelta === lane.vuelta - 1);
      const quedan = [];
      for (const id of unassigned) {
        if (rt.aux[id]?.type !== 'sal') { quedan.push(id); continue; }
        let mejor = null;
        for (const lane of lanes) {
          if (lane.type !== 'sal') continue;
          const previo = order[lane.id] || [];
          if (!previo.length) continue;
          const cap = rtCapOf(rt.cars.find(c => c.id === lane.car) || {});
          if (rtPaxOf(previo) + rt.aux[id].pax > cap) continue;
          // Solo hacia ATRÁS en el tiempo: la vuelta tiene que entregar antes de
          // la hora del rescatado, nunca después.
          const antes = { order: previo, start: lane.start };
          const dur0 = (rtCarCompute(lane.id).arrival ?? 0) - rtToMin(lane.start);
          order[lane.id] = rtBestOrder(previo.concat([id]), lane.origin);
          const r = rtCarCompute(lane.id);
          let ok = false, arranque = null;
          if (r.arrival != null && r.depart != null) {
            const prev = anteriorDelCarro(lane);
            const libre = prev ? (rtCarCompute(prev.id).arrival ?? rtToMin(prev.start)) + rt.TURNAROUND
                               : libreDe(rt.cars.find(c => c.id === lane.car) || {});
            arranque = rtRedondea5(Math.max(libre, r.depart));
            lane.start = rtToHM(arranque);
            const r2 = rtCarCompute(lane.id);
            const techo = techoDe(order[lane.id]);
            const sig = siguienteDelCarro(lane);
            // Tope de madrugada: al rescatado no se le puede entregar mucho antes
            // de SU hora (r2.holg mide contra el más apretado de la vuelta, que
            // suele ser otro).
            const suyo = rtToMin(rt.aux[id].dl) - rt.AIRPORT_BUFFER - r2.arrival;
            ok = r2.status !== 'late' && r2.holg >= 0
              && suyo <= rt.RESCUE_MAX_EARLY
              // Y a los que YA IBAN en la vuelta: adelantarla los arrastra a
              // ellos también. Se mide con las ETAs recalculadas, que es la hora
              // a la que de verdad les timbran (7-sep-2026: David Estrada y
              // Sebastián González quedaban en 68 con el techo en 60).
              && (!rt.MAX_EARLY || Math.max(...r2.stops.map(s2 => rtToMin(rt.aux[s2.id].dl) - s2.eta)) <= rt.MAX_EARLY)
              && arranque >= libre
              && (!techo || rtEsperaDe('sal', order[lane.id]) <= techo)
              && (!sig || (r2.arrival + rt.TURNAROUND) <= rtToMin(sig.start));
            // Entre varias vueltas posibles gana la que MENOS se alarga: es la
            // que menos tiempo extra le mete montado al que ya iba.
            if (ok) {
              const costo = (r2.arrival - rtToMin(lane.start)) - dur0;
              if (!mejor || costo < mejor.costo) mejor = { lane, order: order[lane.id], start: lane.start, costo };
            }
          }
          order[lane.id] = antes.order; lane.start = antes.start;   // deshacer la prueba
        }
        if (mejor) { order[mejor.lane.id] = mejor.order; mejor.lane.start = mejor.start; }
        else quedan.push(id);
      }
      unassigned.length = 0; unassigned.push(...quedan);
    }
    let apoyo = null;
    if (rt.V2) apoyo = rtRepasoV2({ lanes, order, unassigned, fallidos, libreDe, conApoyo: opts.apoyo != null ? !!opts.apoyo : rt.APOYO });
    return { lanes, order, unassigned, apoyo };
  }

  // De reserva (0121): el nombre corto del lugar, o '' si va en vuelo/tierra.
  // `tierra` viene en true también con reserva (misma lógica de llegadas): los
  // textos miran esto primero.
  function rtReservaTxt(a, largo) {
    const P = a && a.reserva && typeof Api !== 'undefined' && Api && typeof Api.reservePlace === 'function' ? Api.reservePlace(a.reserva) : null;
    if (!P) return '';
    return P.hotel ? (largo ? 'De reserva en el ' + P.name : P.short) : (largo ? 'De reserva en el aeropuerto (sin vuelo)' : 'Reserva JMC');
  }
  function rtSinVueloTxt(a) { return rtReservaTxt(a, true) || 'Trabajo en tierra (sin vuelo)'; }

  // Tarjeta del pool. Antes solo decía nombre + zona + hora: para saber de qué
  // vuelo era, a qué teléfono llamar o qué pidió el auxiliar había que irse a
  // Reservas. Ahora el dato está donde se toma la decisión.
  function rtAuxCard(id) {
    const a = rt.aux[id];
    const tt = a.hotel ? 'hotel' : a.type;
    const ttl = a.hotel ? 'Hotel' : (a.type === 'sal' ? 'Salida' : 'Llegada');
    // En tierra (0092): sin vuelo, y se dice («Tierra») en vez de dejar el hueco.
    const tip = [a.dir || a.zona, a.tierra ? rtSinVueloTxt(a) : (a.vuelo && ('Vuelo ' + a.vuelo)), a.tel, a.notas].filter(Boolean).join(' · ');
    return `<div class="aux" draggable="true" data-aux="${id}" data-src="pool" title="${rtEsc(tip)}">
      <span class="pax">${a.pax > 1 ? '×' + a.pax : ''}</span>
      <div class="a-top"><span class="a-av" style="background:${rt.colors[id] || '#888'}">${rtIni(a.n)}</span>
        <div class="a-nm"><b>${a.n}</b><span>${rtEsc(a.dir || a.zona)}</span></div></div>
      <div class="a-meta">
        <span class="triptype ${tt}"><svg class="icon"><use href="#${a.hotel ? 'i-home' : (a.type === 'lle' ? 'i-down' : 'i-up')}"/></svg>${ttl}</span>
        ${a.tierra ? `<span class="a-flight">${rtEsc(rtReservaTxt(a) || 'Tierra')}</span>` : (a.vuelo ? `<span class="a-flight">${rtEsc(a.vuelo)}</span>` : '')}
        <span class="dl hard"><svg class="icon"><use href="#i-clock"/></svg>${a.dl}</span>
      </div>
      ${a.notas ? `<div class="a-note" title="${rtEsc(a.notas)}"><svg class="icon"><use href="#i-info"/></svg>${rtEsc(a.notas)}</div>` : ''}
      ${a.tel ? `<a class="a-tel" href="tel:${rtEsc(a.tel)}" draggable="false"><svg class="icon"><use href="#i-phone"/></svg>${rtEsc(a.tel)}</a>` : ''}
    </div>`;
  }

  function rtRenderPool() {
    // Todos ruteados → la columna se oculta (reaparece al arrastrar una parada).
    const stage = $('#routes-ui .stage');
    if (stage) stage.classList.toggle('nopool', rt.optimized && !rt.pool.length && !rt._dragging);
    $('#rt-poolCount').textContent = rt.pool.length;
    $('#rt-dsTotal').textContent = Object.keys(rt.aux).length;
    const list = $('#rt-poolList');
    if (rt.source === 'empty') {
      // Estado vacío honesto: se dice qué falta. Antes aquí salían 25
      // auxiliares inventados y se podía "planear" un día que no existe.
      list.innerHTML = rt.emptyReason === 'vehiculos'
        ? `<div class="pool-empty"><div class="circle"><svg class="icon"><use href="#i-warn"/></svg></div><b>No hay vehículos</b><span>Registra la flota en Turnos › Revisión › Flota para poder armar rutas.</span></div>`
        : `<div class="pool-empty"><div class="circle"><svg class="icon"><use href="#i-clock"/></svg></div><b>Sin traslados por rutear</b><span>Aquí aparecen los auxiliares cuando piden su traslado desde la app. Puedes verlos uno por uno en Reservas.</span></div>`;
    }
    else if (!rt.pool.length) list.innerHTML = `<div class="pool-empty"><div class="circle"><svg class="icon"><use href="#i-check"/></svg></div><b>Todos ruteados</b><span>Cada auxiliar está en un carro.</span></div>`;
    else list.innerHTML = rt.pool.map(rtAuxCard).join('');
  }

  function rtStopHTML(cid, s, idx) {
    const a = rt.aux[s.id];
    const overDL = s.eta > rtToMin(a.dl);
    const p = a.n.split(' ');
    // El title carga el detalle completo: en una parada estrecha no cabe, pero el
    // admin necesita poder consultarlo sin abrir Reservas.
    const tip = [a.n, a.dir || a.zona, a.tierra ? rtSinVueloTxt(a) : (a.vuelo && ('Vuelo ' + a.vuelo)), a.tel, a.notas].filter(Boolean).join('\n');
    return `<div class="stop ${overDL ? 'over-dl' : ''}" draggable="true" data-aux="${s.id}" data-src="${cid}" title="${rtEsc(tip)}">
      <div class="s-top"><span class="s-n">${idx + 1}</span><span class="s-av" style="background:${rt.colors[s.id] || '#888'}">${rtIni(a.n)}</span><span class="s-nm">${rtEsc(p[0] + ' ' + (p[1] ? p[1][0] + '.' : ''))}</span></div>
      <div class="s-meta"><span class="s-zona">${rtEsc(a.zona)}</span><span class="s-eta">${rtToHM(s.cita ?? s.eta)}</span></div>
      <div class="s-dl"><svg class="icon" style="width:10px;height:10px"><use href="#i-clock"/></svg>pres. ${a.dl}${a.tierra ? ' · ' + rtEsc(rtReservaTxt(a) || 'tierra') : (a.vuelo ? ' · ' + rtEsc(a.vuelo) : '')}${a.pax > 1 ? ' · ×' + a.pax : ''}</div>
      ${a.notas ? `<div class="s-note"><svg class="icon" style="width:10px;height:10px"><use href="#i-info"/></svg>${rtEsc(a.notas)}</div>` : ''}
    </div>`;
  }

  function rtLaneHTML(lane) {
    const car = rtCarOf(lane);
    const r = rtCarCompute(lane.id);
    const st = r.status;
    const capFull = r.pax >= rtCapOf(car);
    const pips = Array.from({ length: rtCapOf(car) }, (_, i) => `<span class="pip ${i < r.pax ? 'f' : ''}"></span>`).join('');
    const dId = rtDriverOf(lane);
    const drv = dId ? rt.drivers.find(d => d.id === dId) : null;
    const drvHTML = drv
      ? `<span class="drv set">${rtBandIcon(rtBandOf(lane))} <span class="av" style="background:${drv.c}">${rtIni(drv.n)}</span>${drv.n}</span>`
      : `<span class="drv none">${rtBandIcon(rtBandOf(lane))} <svg class="icon" style="width:13px;height:13px"><use href="#i-warn"/></svg>Sin conductor ${rtBandName(rtBandOf(lane))} (borrador)</span>`;
    const sema = r.lle
      ? (st === 'ontime'
        ? `<div class="holg"><div class="big" style="color:var(--green)">al bajar</div><div class="sm">${r.tierra ? (r.reserva ? 'termina la asignación' : 'sale del terminal') : 'aterriza'} ${lane.landing} · recoge ${lane.start} · termina ${rtToHM(r.arrival)}</div></div><span class="spill ontime"><svg class="icon"><use href="#i-check"/></svg>A tiempo</span>`
        : `<div class="holg"><div class="big" style="color:${st === 'late' ? 'var(--red)' : 'var(--amber)'}">espera ${r.wait} min</div><div class="sm">${r.tierra ? (r.reserva ? 'termina la asignación' : 'sale del terminal') : 'aterriza'} ${lane.landing} · recoge ${lane.start} · termina ${rtToHM(r.arrival)}</div></div><span class="spill ${st}"><svg class="icon"><use href="#${st === 'late' ? 'i-warn' : 'i-clock'}"/></svg>${st === 'late' ? 'Espera larga' : 'Ajustado'}</span>`)
      : st === 'empty'
      ? `<span class="spill empty">Vacío</span>`
      : st === 'late'
        ? `<div class="holg"><div class="big" style="color:var(--red)">${Math.abs(Math.round(r.holg))} min tarde</div><div class="sm">llega ${rtToHM(r.arrival)} · pres. ${rtToHM(r.hardDL)} · <b>sal ${rtToHM(r.depart)}</b></div></div><span class="spill late"><svg class="icon"><use href="#i-warn"/></svg>No llega</span>`
        : st === 'tight'
          ? `<div class="holg"><div class="big" style="color:var(--amber)">+${Math.round(r.holg)} min</div><div class="sm">llega ${rtToHM(r.arrival)} · pres. ${rtToHM(r.hardDL)} · sal máx ${rtToHM(r.depart)}</div></div><span class="spill tight"><svg class="icon"><use href="#i-clock"/></svg>Ajustado</span>`
          : `<div class="holg"><div class="big" style="color:var(--green)">+${Math.round(r.holg)} min</div><div class="sm">llega ${rtToHM(r.arrival)} · pres. ${rtToHM(r.hardDL)} · sal máx ${rtToHM(r.depart)}</div></div><span class="spill ontime"><svg class="icon"><use href="#i-check"/></svg>A tiempo</span>`;
    let body;
    if (!rt.order[lane.id].length) {
      body = `<div class="lane-empty" data-drop="${lane.id}"><svg class="icon"><use href="#i-arrow"/></svg>Arrastra auxiliares aquí para armar la ruta de ${car.id}.</div>`;
    } else {
      const stops = r.stops.map((s, i) => rtStopHTML(lane.id, s, i)).join('<span class="arrow"><svg class="icon"><use href="#i-arrow"/></svg></span>');
      // Llegadas: el chip de MDE va AL INICIO (ahí recoge); salidas: al final (ahí entrega).
      const apt = r.lle
        ? `<div class="airport lle ${st}"><svg class="icon"><use href="#i-plane"/></svg><b>JMC</b><span class="arr">${lane.start}</span></div><span class="arrow"><svg class="icon"><use href="#i-arrow"/></svg></span>`
        : `<span class="arrow"><svg class="icon"><use href="#i-arrow"/></svg></span><div class="airport ${st}"><svg class="icon"><use href="#i-plane"/></svg><b>JMC</b><span class="arr">${rtToHM(r.arrival)}</span></div>`;
      body = r.lle
        ? `<div class="seq" data-drop="${lane.id}">${apt}${stops}</div>`
        : `<div class="seq" data-drop="${lane.id}">${stops}${apt}</div>`;
    }
    const assignBtn = rt.order[lane.id].length
      ? `<button class="mapbtn" data-map="${lane.id}" title="Ver el trayecto real por carretera"><svg class="icon" style="width:14px;height:14px"><use href="#i-route"/></svg>Trayecto</button>
         <button class="mapbtn" data-expand="${lane.id}" title="Colapsar esta vuelta"><svg class="icon" style="width:14px;height:14px"><use href="#i-collapse"/></svg></button>`
      : '';
    // Etiqueta de la vuelta: carro · Vn · sale HH:MM (desde base o desde MDE).
    const salida = lane.type === 'lle' ? `recoge en JMC ${lane.start}` : (lane.origin === 'airport' ? `sale ${lane.start} desde JMC` : `1ª recogida ${lane.start}`);
    return `<div class="lane ${st}" data-lane="${lane.id}">
      <div class="lane-h">
        <div class="car"><span class="cav"><svg class="icon"><use href="#i-van"/></svg></span>
          <div class="cinfo"><b>${car.id} · Vuelta ${lane.vuelta} <span style="font-weight:600;color:var(--ink3);font-size:12px">· ${salida}</span></b>${drvHTML}</div></div>
        <div class="cap ${capFull ? 'full' : ''}"><span class="pips">${pips}</span>${r.pax}/${rtCapOf(car)}</div>
        <div class="sema">${sema}${assignBtn}</div>
      </div>
      ${body}
    </div>`;
  }

  // Fila compacta de un trayecto dentro de la tarjeta del vehículo.
  function rtTripRowHTML(lane) {
    const r = rtCarCompute(lane.id);
    const hotel = r.stops.some(x => rt.aux[x.id].hotel);
    const tipo = lane.type === 'lle' ? 'lle' : (hotel ? 'hotel' : 'sal');
    const ruta = lane.type === 'lle'
      ? `JMC ${lane.start} → ${r.stops.length} casa${r.stops.length > 1 ? 's' : ''} (${rtToHM(r.arrival)})`
      : `${lane.start} → JMC ${rtToHM(r.arrival)}`;
    const sema = r.status === 'late'
      ? `<span class="spill late"><svg class="icon"><use href="#i-warn"/></svg>${r.lle ? 'Espera larga' : 'No llega'}</span>`
      : r.status === 'tight'
        ? `<span class="spill tight"><svg class="icon"><use href="#i-clock"/></svg>Ajustado</span>`
        : `<span class="spill ontime"><svg class="icon"><use href="#i-check"/></svg>A tiempo</span>`;
    const zonas = [...new Set(r.stops.map(s => rt.aux[s.id].zona))].slice(0, 3).join(', ');
    return `<div class="triprow ${r.status}" data-drop="${lane.id}" data-expand="${lane.id}" title="Toca para ver y editar las paradas">
      <span class="tr-dot ${tipo}"></span><b class="tr-v">V${lane.vuelta}</b>
      <span class="tr-time">${ruta}</span>
      <span class="tr-info">${r.stops.length}p · ${r.pax} pax · ${zonas}</span>
      ${sema}
      <button class="mapbtn sm" data-map="${lane.id}" title="Ver trayecto en el mapa"><svg class="icon" style="width:13px;height:13px"><use href="#i-route"/></svg></button>
      <svg class="icon tr-chev"><use href="#i-chev"/></svg>
    </div>`;
  }
  // Una tarjeta por VEHÍCULO: su ruta completa del día (lista de trayectos).
  function rtRenderLanes() {
    const wrap = $('#rt-laneWrap');
    wrap.innerHTML = rt.cars.map(car => {
      const lanes = rt.lanes.filter(l => l.car === car.id);
      const bands = rtBandsOfCar(car.id);
      const drvHTML = (bands.length ? bands : []).map(b => {
        const id = rtCarDrv(car, b);
        const d = id ? rt.drivers.find(x => x.id === id) : null;
        return d
          ? `<span class="drv set">${rtBandIcon(b)} <span class="av" style="background:${d.c}">${rtIni(d.n)}</span>${d.n}</span>`
          : `<span class="drv none">${rtBandIcon(b)} <svg class="icon" style="width:13px;height:13px"><use href="#i-warn"/></svg>Sin conductor ${rtBandName(b)}</span>`;
      }).join('') || `<span class="drv none">Sin vueltas</span>`;
      const allAssigned = bands.length && bands.every(b => rtCarDrv(car, b));
      const paxTotal = lanes.reduce((t, l) => t + rtCarCompute(l.id).pax, 0);
      const rows = lanes.length
        ? lanes.map(l => rt.expandedLane === l.id ? rtLaneHTML(l) : rtTripRowHTML(l)).join('')
        : `<div class="lane-empty" data-drop="${car.id}·V1">Sin vueltas — pulsa Optimizar o arrastra auxiliares.</div>`;
      const assignBtn = lanes.length
        ? `<button class="assignbtn ${!allAssigned ? 'cta' : ''}" data-assign="${lanes[0].id}"><svg class="icon" style="width:14px;height:14px"><use href="#i-user"/></svg>${allAssigned ? 'Cambiar conductores' : 'Asignar conductor'}</button>`
        : '';
      return `<div class="carcard">
        <div class="cc-h">
          <span class="cav"><svg class="icon"><use href="#i-van"/></svg></span>
          <div class="cc-t"><b>${car.id}</b>${drvHTML}</div>
          <span class="cc-n">${lanes.length} vuelta${lanes.length === 1 ? '' : 's'} · ${paxTotal} pax</span>
          ${assignBtn}
        </div>
        <div class="cc-b">${rows}</div>
      </div>`;
    }).join('');
  }

  function rtRenderStats() {
    const s = rtDayStats();
    $('#rt-dsRut').querySelector('b').textContent = s.rut;
    const dt = $('#rt-dsTime');
    dt.querySelector('b').textContent = s.routes ? `${s.onTime}/${s.routes}` : '—';
    dt.className = 'ds ' + (s.routes ? (s.late ? 'bad' : (s.onTime === s.routes ? 'ok' : 'warn')) : 'ok');
    const al = $('#rt-alert');
    if (s.late > 0) { al.classList.add('show'); $('#rt-alertTx').textContent = s.late === 1 ? 'Una ruta no llega a tiempo a la hora de presentación. Reequilibra moviendo una parada a un carro con holgura.' : `${s.late} rutas no llegan a tiempo. Reequilibra moviendo paradas a carros con holgura.`; }
    else al.classList.remove('show');
    // Transparencia del modelo: de dónde salen los tiempos y con qué colchones.
    const de = $('#rt-dsEta');
    if (de) {
      const modelo = `manejo ×${rt.TRAFFIC_FACTOR} tráfico + ${rt.SERVICE_MIN} min/parada + ${rt.AIRPORT_BUFFER} min entrega`;
      if (!rt.etaSource) { de.querySelector('b').textContent = '—'; de.title = 'Pulsa Optimizar para calcular tiempos reales.'; de.className = 'ds'; }
      else if (rt.etaSource === 'tomtom') {
        // El único caso en que los tiempos ya traen el trancón: se dice, porque
        // cambia cuánta confianza merece el plan. Y se distingue en vivo de
        // previsto: "hay un choque ahora" no es lo mismo que "suele congestionarse".
        const vivo = rt.trafficMode === 'live';
        de.querySelector('b').textContent = vivo ? 'En vivo' : 'Tráfico';
        de.title = vivo
          ? `Tiempos con el tráfico REAL de este momento (TomTom, incluye accidentes y cierres)`
            + ` + ${rt.SERVICE_MIN} min/parada + ${rt.AIRPORT_BUFFER} min entrega.`
            + ` No se aplica el factor ×${rt.TRAFFIC_FACTOR}: el tráfico ya está contado.`
          : `Tiempos CON tráfico previsto para la hora de salida (TomTom)`
          + `${rt.trafficDelay ? ` · hasta ${rt.trafficDelay} min de demora por trancón en el tramo más cargado` : ''}`
          + ` + ${rt.SERVICE_MIN} min/parada + ${rt.AIRPORT_BUFFER} min entrega. No se aplica el factor ×${rt.TRAFFIC_FACTOR}: el tráfico ya está contado.`;
        de.className = 'ds ok';
      }
      else if (rt.etaSource === 'osrm') { de.querySelector('b').textContent = 'OSRM'; de.title = `Tiempos por carretera real (OSRM), SIN tráfico en vivo: ${modelo}.`; de.className = 'ds ok'; }
      else { de.querySelector('b').textContent = 'Estimado'; de.title = `Sin conexión a OSRM — estimado por distancia (30 km/h, ×1.4 vías): ${modelo}.`; de.className = 'ds warn'; }
    }
  }

  function rtRenderAll() { rtRenderPool(); rtRenderLanes(); rtRenderStats(); rtRenderClock(); }

  const RT_STEPS = ['Leyendo sectores de Rionegro…', 'Calculando tiempos reales por carretera…', 'Agrupando por sector y cercanía…', 'Eligiendo el mejor orden de cada carro…'];
  // opts.toast: a dónde va el aviso final (Asignación v2 lo muestra en su
  // propio aviso, con «Deshacer»). Sin opts, como siempre.
  async function rtOptimize(opts = {}) {
    const say = typeof opts.toast === 'function' ? opts.toast : toast;
    $('#rt-ovl').classList.add('show');
    let i = 0; $('#rt-ovlStep').textContent = RT_STEPS[0];
    const iv = setInterval(() => { i++; if (i < RT_STEPS.length) $('#rt-ovlStep').textContent = RT_STEPS[i]; }, 480);
    // Tiempos reales (OSRM) + un piso de ~900ms para que se vea el proceso.
    const [src] = await Promise.all([rtBuildMatrix(), new Promise(r => setTimeout(r, 900))]);
    rt.etaSource = src; // 'tomtom' = con tráfico | 'osrm' = carretera real | 'haversine' = línea recta
    rt.horasPub = {};   // el día se arma desde cero: ninguna hora publicada se conserva
    const day = rtSolveDay({ solo: opts.solo, libre: opts.libre }); // oleadas → vueltas encadenadas entre los carros
    clearInterval(iv); $('#rt-ovl').classList.remove('show');
    rt.lanes = day.lanes;
    rt.order = day.order;
    rt.pool = day.unassigned.slice();
    rt.optimized = true;
    $('#rt-optBtn').innerHTML = '<svg class="icon"><use href="#i-bolt"/></svg>Re-optimizar';
    // "Publicar plan" solo con reservas reales (para que el conductor lo vea).
    const saveBtn = $('#rt-saveBtn'); if (saveBtn) saveBtn.style.display = (rt.source === 'live' && rt.day) ? '' : 'none';
    rtRenderAll();
    const s = rtDayStats();
    const how = src === 'tomtom' ? 'tiempos con tráfico previsto'
      : src === 'osrm' ? 'tiempos reales OSRM' : 'distancia estimada';
    const vueltas = rt.lanes.length;
    // El tipo de día cambia a qué hora se recoge, así que se dice al programar:
    // si el corrimiento está en 0, el festivo se trató como un día normal y eso
    // también hay que decirlo, para no dar por hecho un trato que no se dio.
    const dia = rt.diaLentoNombre
      ? ` · ${rt.diaLentoNombre}${rt.HOLIDAY_SHIFT ? `, se recoge ${rt.HOLIDAY_SHIFT} min más tarde` : ', tratado como día normal'}`
      : '';
    say((s.late ? `${vueltas} vueltas programadas (${how}) — ${s.late} ${s.late === 1 ? 'llega tarde, revísala' : 'llegan tarde, revísalas'}.` : `${vueltas} vueltas programadas entre ${rt.cars.length} carros (${how}). Todas llegan a tiempo.`) + dia);
  }

  // «Te recogemos mañana a las 4:30.» para el aviso de «Conductor asignado»: la hora
  // que se acaba de publicar (la cita de su parada). En una llegada, solo dónde lo
  // esperan: la hora de salida del carro es un cálculo y no se le dice.
  function rtTextoRecogida(rid, lanes) {
    const l = (lanes || []).find(x => (x.stops || []).includes(rid));
    if (!l || !rt.day) return null;
    const lle = l.type === 'lle';
    const ini = rtToMin(String(l.startAt || '').slice(11, 16));
    const m = !lle && l.etas && l.etas[rid] != null ? l.etas[rid] : ini;
    if (m == null || !isFinite(m)) return null;
    const h = `${Math.floor(((m % 1440) + 1440) % 1440 / 60)}:${String(((Math.round(m) % 60) + 60) % 60).padStart(2, '0')}`;
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const manana = new Date(Date.parse(hoy + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const dia = rt.day === hoy ? 'hoy' : rt.day === manana ? 'mañana' : `el ${DIAS[new Date(rt.day + 'T12:00:00Z').getUTCDay()]} ${Number(rt.day.slice(8, 10))}`;
    if (!lle) return `Te recogemos ${dia} a las ${h}. Ábrelo para seguirlo en vivo.`;
    const a = Object.values(rt.aux || {}).find(x => x.reservationId === rid) || {};
    const P = a.reserva && Api.reservePlace ? Api.reservePlace(a.reserva) : null;
    // 28-dic-2026 (Julián: «quitarles el estimado a los tripulantes»): tierra y reserva, igual.
    if (P) return `Te esperamos ${dia} ${P.hotel ? 'en el ' + P.name : 'en JMC'} cuando termines. Ábrelo para seguirlo en vivo.`;
    if (a.tierra) return `Te esperamos ${dia} en JMC cuando salgas. Ábrelo para seguirlo en vivo.`;
    // 17-nov-2026 (Julián: «quitar esa hora aproximada a la que van a salir del
    // aeropuerto»): a quien llega en un vuelo no se le promete una hora de salida de
    // JMC (es un cálculo: sale antes o después).
    return `Cuando aterrices ${dia} te esperamos en JMC. Ábrelo para seguirlo en vivo.`;
  }

  // 0179: el texto del aviso a quien va en una vuelta SIN conductor (día publicado). El día
  // sale de la hora misma (la madrugada de la vuelta de las 1:40 es «pasado mañana» si el
  // día del plan es mañana). Sin conductor no hay nada que «seguir en vivo».
  function rtTextoHoraBorrador(iso, cambio) {
    const ms = Date.parse(iso || '');
    if (!isFinite(ms)) return null;
    const TZ = 'America/Bogota';
    const h = new Date(ms).toLocaleTimeString('es-CO', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: false });
    if (cambio) return `Ahora te recogemos a las ${h}.`;
    const d = new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
    const manana = new Date(Date.parse(hoy + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const dia = d === hoy ? 'hoy' : d === manana ? 'mañana' : `el ${DIAS[new Date(d + 'T12:00:00Z').getUTCDay()]} ${Number(d.slice(8, 10))}`;
    return `Te recogemos ${dia} a las ${h}. Te avisamos quién te recoge.`;
  }

  // Persiste el plan del día: cada vuelta → route_assignment + route_stops.
  // Las vueltas con conductor asignado quedan visibles para ese conductor.
  // opts.toast: igual que en rtOptimize. Devuelve { ok, saved, … } para que
  // quien llama sepa si quedó publicado (antes no devolvía nada).
  // 29-nov-2026 · «QUEDARON SIN VUELTA». El 28-nov un Publicar borró una vuelta y
  // una parada y no escribió nada después: dos tripulantes quedaron sin carro y
  // nadie lo supo hasta 7 min más tarde, por una alerta que a la hora se cerró
  // sola. Ahora, apenas termina el Publicar, se dice con nombres en un aviso FIJO
  // (no se va solo: se cierra con «Entendido»). Sale también cuando el jefe quita
  // una vuelta a propósito: es informativo, no bloquea nada. Va con estilos en
  // línea para no tocar ninguna hoja de estilos del tablero.
  function rtAvisoSinVuelta(rids, cortado) {
    const viejo = document.getElementById('rt-sin-vuelta');
    if (viejo) viejo.remove();
    const ids = Array.isArray(rids) ? rids : [];
    if (!cortado && !ids.length) return;
    const nombres = ids.map((rid) => {
      const a = Object.values((typeof rt !== 'undefined' && rt && rt.aux) || {}).find(x => x && x.reservationId === rid);
      return a && a.n ? String(a.n) : null;
    });
    const con = nombres.filter(Boolean), sin = nombres.length - con.length;
    const lista = con.slice(0, 8).join(', ') + (con.length > 8 ? '…' : '')
      + (sin ? `${con.length ? ' y ' : ''}${sin} ${con.length ? 'más' : (sin === 1 ? 'tripulante' : 'tripulantes')}` : '');
    const txt = (cortado ? 'El Publicar se cortó a la mitad. ' : '')
      + (ids.length
        ? `${ids.length === 1 ? 'Quedó' : 'Quedaron'} SIN VUELTA: ${lista}. ${ids.length === 1 ? 'Ubícalo' : 'Ubícalos'} en Asignación.`
        : 'Revisa que nadie haya quedado sin vuelta.');
    const d = document.createElement('div');
    d.id = 'rt-sin-vuelta'; d.setAttribute('role', 'alert');
    d.style.cssText = ['position:fixed', 'top:calc(12px + env(safe-area-inset-top))', 'left:50%', 'transform:translateX(-50%)', 'z-index:9998',
      'width:max-content', 'max-width:calc(100vw - 24px)', 'background:#7F1D1D', 'color:#fff', 'padding:12px 14px 12px 16px',
      'border-radius:14px', 'display:flex', 'align-items:center', 'gap:12px', 'box-shadow:0 8px 24px rgba(0,0,0,.35)',
      'font:600 14px/1.35 Inter,system-ui,-apple-system,sans-serif'].join(';');
    const s = document.createElement('span');
    s.textContent = '⚠️ ' + txt;
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Entendido';
    b.style.cssText = 'flex:none;background:#fff;color:#7F1D1D;border:0;padding:6px 12px;border-radius:999px;font-weight:700;font-size:13px;cursor:pointer';
    b.onclick = () => d.remove();
    d.appendChild(s); d.appendChild(b);
    document.body.appendChild(d);
  }

  async function rtSavePlan(opts = {}) {
    const say = typeof opts.toast === 'function' ? opts.toast : toast;
    if (rt.source !== 'live' || !rt.day) { say('Solo se publica con reservas reales.'); return { ok: false }; }
    // 0125: el día va con la ruta de Julián: el tablero no publica encima.
    if (rt.manualDia) { say('Este día va con la ruta de Julián: quítala para publicar el tablero.'); return { ok: false }; }
    const lanes = rt.lanes.filter(l => rt.order[l.id] && rt.order[l.id].length).map(l => {
      const car = rt.cars.find(c => c.id === l.car);
      // La hora a la que el carro llega a CADA parada ya está calculada: es la
      // que alimenta el semáforo. Antes se botaba al guardar, y por eso el
      // vigilante de rutas (0053) terminaba juzgando la recogida en la casa
      // contra la hora de presentación en el aeropuerto — una o dos horas más
      // tarde de la que toca. Con esto, la alerta de "va tarde" por fin mide
      // contra el compromiso real de esa parada.
      const comp = rtCarCompute(l.id);
      const etas = {}, etaDe = {};
      (comp.stops || []).forEach(s => {
        const a = rt.aux[s.id];
        // Se publica la hora REDONDA (cita): es la que leen el conductor, el
        // tripulante y el aviso «Te recogen a las…». Ver rtCita.
        if (a && a.reservationId) etas[a.reservationId] = s.cita ?? s.eta;
        etaDe[s.id] = s.cita ?? s.eta;
      });
      // 17-nov, por vuelta: la fila que esta vuelta tenía en la base y si el jefe la
      // cambió desde entonces (sin registro —la vista anterior— no viaja ninguno).
      const porVuelta = rt.pubBase ? { raId: l.raId || null, cambio: !rtBaseLimpia(l) } : {};
      return {
        ...porVuelta,
        laneId: l.id,   // 28-oct: para quedarse con la fila nueva de la vuelta (r.ids)
        vehicleId: car ? car.vehicleId : null,
        planCar: car ? car.id : null,   // 0124: «Carro 1»; la placa la pone el turno del conductor
        planVehicleId: car ? (car.planVehicleId || null) : null,   // 0132: «Carro 1 = PRW443» (la indicación)
        driverProfileId: l.deleg ? null : rtDriverOf(l), // conductor de la FRANJA de esta vuelta (AM/PM)
        delegated: l.deleg === true,    // 0126: la hace alguien de afuera
        delegateName: l.deleg ? (l.delegName || null) : null,     // 0131: a quién
        delegatePhone: l.deleg ? (l.delegPhone || null) : null,
        paraTomar: !l.deleg && l.tomar === true,   // 0151: Coordinación la dejó para tomar
        type: l.type || 'sal',
        startAt: rt.day + 'T' + (l.start || '04:00') + ':00-05:00',
        stops: rt.order[l.id].map(k => rt.aux[k] && rt.aux[k].reservationId).filter(Boolean),
        etas,
        // 0133 en el tablero (27-oct-2026): el sin cuenta (Kriss) va en su lugar de
        // la vuelta. `paradas` es el orden completo; `stops` sigue siendo el de las reservas.
        paradas: rt.order[l.id].map(k => {
          const a = rt.aux[k];
          if (!a) return null;
          if (a.reservationId) return { rid: a.reservationId };
          return a.guest ? { guest: a.guest, eta: etaDe[k] ?? null } : null;
        }).filter(Boolean),
      };
    });
    const withDriver = lanes.filter(l => l.driverProfileId).length;
    const delegadas = lanes.filter(l => l.delegated).length;
    const saveBtn = $('#rt-saveBtn');
    if (saveBtn) saveBtn.innerHTML = '<svg class="icon"><use href="#i-save"/></svg>Publicando…';
    let result = { ok: false };
    try {
      const firma = rtFirmaPlan();
      // 17-nov, por vuelta: además de las vueltas, viajan las filas que el jefe quitó
      // (las del registro que ya no lleva ninguna vuelta con gente: la vació, la
      // borró o re-optimizó), la gente que cada fila tenía al leerla y las reservas
      // que esta pantalla conoce. Lo que la pantalla no conoce no se toca.
      let porVuelta = null;
      if (rt.pubBase) {
        const llevadas = new Set(lanes.map(x => x.raId).filter(Boolean));
        const base = {}; Object.keys(rt.pubBase).forEach(id => { base[id] = rt.pubBase[id].rids; });
        const deAux = (o) => Object.values(o || {}).map(a => a && a.reservationId).filter(Boolean);
        porVuelta = { quitadas: Object.keys(rt.pubBase).filter(id => !llevadas.has(id)), base,
          // …las de las vueltas del sistema, las pegadas y la madrugada de otro día también
          // las conoce (se ven en su fila), aunque no estén en el tablero.
          conocidas: [...new Set(deAux(rt.aux).concat(deAux(rt.rv2AuxSolas), deAux(rt.rv2AuxPegadas), rt.rv2Ajenas || [], rt.rv2EnSolas || []))] };
      }
      const r = porVuelta ? await Api.saveRoutePlan(rt.day, lanes, { porVuelta }) : await Api.saveRoutePlan(rt.day, lanes);
      const conf = (r && r.conflictos) || [];
      // 28-oct (Camilo, «No deja cambiar conductor · Esa vuelta no existe»): publicar
      // vuelve a crear las vueltas que no han arrancado, con id nuevo. El tablero se
      // queda con el nuevo; la que no se volvió a crear y no arrancó ya no existe.
      // 17-nov: por vuelta, solo las que cambiaron estrenan fila; las demás conservan la suya.
      if (r && r.ids) {
        const pub = {}; lanes.forEach(x => { if (x.laneId) pub[x.laneId] = x; });
        const nuevas = [], susRids = {};
        rt.lanes.forEach(l => {
          const x = r.ids[l.id];
          if (x && (x.intacta || x.conflicto)) { l.raStatus = x.status; return; }   // su fila sigue; su registro también
          if (x) {
            if (rt.pubBase && l.raId && l.raId !== x.id) delete rt.pubBase[l.raId];
            l.raId = x.id; l.raStatus = x.status;
            // 0154: lo publicado es lo que queda en la base (para ver después si el
            // sistema le cambió algo a esta vuelta sin que el jefe la tocara).
            const p = pub[l.id];
            l.raStart = p ? p.startAt : l.raStart; l.raDbDrv = p ? (p.driverProfileId || null) : l.raDbDrv;
            l.raHm = l.start; l.raDrv = rtDriverOf(l) || null; l.raTomar = l.tomar === true;
            nuevas.push(l);
            if (Array.isArray(x.rids)) susRids[x.id] = x.rids.slice().sort().join(',');
          }
          else if (l.raId && !(rt.rv2Fijas && rt.rv2Fijas[l.id])) { if (rt.pubBase) delete rt.pubBase[l.raId]; delete l.raId; delete l.raStatus; }
        });
        if (rt.pubBase) {
          (r.borradas || []).forEach(id => { if (!nuevas.some(l => l.raId === id)) delete rt.pubBase[id]; });
          rtBaseMarcar(nuevas, susRids);
        }
      }
      // Si alguna vuelta no entró, el plan NO queda como publicado: el botón sigue
      // pidiendo publicar y el jefe lo ve (antes se contaba en silencio como «skipped»).
      if (!r.failed && !conf.length) rt.firmaPublicada = firma;
      result = { ok: !r.failed && !conf.length, saved: r.saved, skipped: r.skipped, kept: r.kept, failed: r.failed, withDriver, lanes: lanes.length,
        conflictos: conf.length, intactas: r.intactas || 0, quitadas: (r.quitadas || []).length, viejas: (r.viejas || []).length,
        sinVuelta: Array.isArray(r.sinVuelta) ? r.sinVuelta : [] };   // 29-nov: los que este Publicar dejó sin vuelta
      // 17-nov, por vuelta: se dice lo que de verdad se guardó, y lo que no y por qué.
      const nQ = (r.quitadas || []).length, nI = r.intactas || 0, nV = (r.viejas || []).length;
      const hmDe = (c) => {
        const l = c.laneId ? rt.lanes.find(x => x.id === c.laneId) : null;
        if (l && l.start) return l.start;
        try { return new Date(c.startAt).toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); } catch (_) { return ''; }
      };
      const horasConf = [...new Set(conf.map(hmDe).filter(Boolean))].sort();
      const txtConf = conf.length
        ? `No se ${conf.length === 1 ? 'guardó la vuelta' : `guardaron ${conf.length} vueltas`}${horasConf.length ? ` de las ${horasConf.slice(0, 4).join(', ')}${horasConf.length > 4 ? '…' : ''}` : ''}: alguien más ${conf.length === 1 ? 'la' : 'las'} cambió después de que abriste el día. Vuelve a leer el día y repite el cambio.`
        : '';
      const txtViejas = nV ? ` Ojo: ${nV === 1 ? 'una vuelta de tu pantalla ya no está' : `${nV} vueltas de tu pantalla ya no están`} así en la app (alguien más ${nV === 1 ? 'la' : 'las'} cambió): vuelve a leer el día.` : '';
      const cambiaron = `${r.saved === 1 ? '1 vuelta cambió' : `${r.saved} vueltas cambiaron`}${nQ ? ` y ${nQ === 1 ? 'se quitó 1' : `se quitaron ${nQ}`}` : ''}`;
      say(r.failed
        ? `Ojo: ${r.failed} ${r.failed === 1 ? 'vuelta no se pudo guardar' : 'vueltas no se pudieron guardar'} (${r.failMsg || 'error de la base'}). Se publicaron ${r.saved}. Vuelve a publicar.${txtConf ? ' ' + txtConf : ''}`
        : conf.length
          ? `${txtConf}${r.saved || nQ ? ` Lo demás sí se publicó (${cambiaron}).` : ' No se publicó nada.'}${txtViejas}`
          : r.porVuelta && !r.saved && !nQ
            ? `No hay cambios por publicar: los conductores ya tienen este plan.${txtViejas}`
            : r.porVuelta && nI
              ? `Publicado: ${cambiaron}. ${nI === 1 ? 'La otra quedó' : `Las otras ${nI} quedaron`} como ${nI === 1 ? 'estaba' : 'estaban'}, sin tocar.${txtViejas}`
              : withDriver
                ? `Plan publicado: ${r.saved} vueltas (${withDriver} con conductor asignado${delegadas ? `, ${delegadas} delegada${delegadas === 1 ? '' : 's'}` : ''})${r.kept ? ` · ${r.kept} paradas ya en curso quedaron intactas` : ''}. Los conductores ya lo ven.${txtViejas}`
                : `Plan publicado (${r.saved} vueltas). Asigna conductores para que los vean en su turno.${txtViejas}`);
      // Push a los auxiliares cuya asignación CAMBIÓ de verdad. Antes se le
      // avisaba a todos en cada republicación, así que quien ya tenía conductor
      // recibía "Conductor asignado 🚗" otra vez — y a quien SÍ le cambiaron el
      // conductor le llegaba el mismo texto, sin decirle que había cambiado.
      // Aterrizan en «Viajes» (#/viajes, rediseño del auxiliar 27-sep-2026): un
      // mismo push puede hablar de varios traslados del tripulante, así que no
      // se abre uno en particular.
      try {
        // 27-oct: `hora` = solo le cambió la hora (va aparte, abajo).
        const fresh = (r.notify || []).filter(n => !n.hora && !n.delegated && !n.changed).map(n => n.reservationId);
        const moved = (r.notify || []).filter(n => !n.hora && !n.delegated && n.changed).map(n => n.reservationId);
        // 0126: delegada = la hace alguien de afuera; lo contactan por WhatsApp.
        const deleg = (r.notify || []).filter(n => !n.hora && n.delegated && !n.delegateName).map(n => n.reservationId);
        if (deleg.length && Api.auxiliarUserIdsForReservations && Api.sendPush) {
          const ids = await Api.auxiliarUserIdsForReservations(deleg);
          if (ids.length) await Api.sendPush({ profileIds: ids,
            title: 'Tu servicio fue delegado 🤝',
            body: 'Te contactaremos por WhatsApp para coordinar tu traslado.', url: '/#/viajes' });
        }
        // 0131: delegada A ALGUIEN: «Te recogerá X · su número es Y» (un push por persona).
        const porQuien = {};
        (r.notify || []).filter(n => !n.hora && n.delegated && n.delegateName).forEach(n => {
          const k = n.delegateName + '|' + (n.delegatePhone || '');
          (porQuien[k] = porQuien[k] || { name: n.delegateName, phone: n.delegatePhone || '', rids: [] }).rids.push(n.reservationId);
        });
        for (const g of Object.values(porQuien)) {
          if (!Api.auxiliarUserIdsForReservations || !Api.sendPush) break;
          const ids = await Api.auxiliarUserIdsForReservations(g.rids);
          const corto = g.name.split(' ').slice(0, 2).join(' ');
          if (ids.length) await Api.sendPush({ profileIds: ids,
            title: `Te recogerá ${corto} 🤝`,
            body: `Tu traslado lo hace ${corto}.${g.phone ? ` Su número de contacto es ${g.phone}.` : ''}`, url: '/#/viajes' });
        }
        // 27-oct (2ª): «Conductor asignado» trae LA HORA. Los tripulantes: «como en el
        // chat dijeron que ya se podía ver en la app la hora de recogida»: el aviso no
        // la decía y había que abrir la app a buscarla. Un push por texto (los de la
        // misma hora y lugar van juntos); sin hora, el texto de siempre.
        if (fresh.length && Api.auxiliarUserIdsForReservations && Api.sendPush) {
          const porTexto = {};
          fresh.forEach(rid => { const b = rtTextoRecogida(rid, lanes) || 'Ya tienes conductor para tu traslado. Ábrelo para seguirlo en vivo.'; (porTexto[b] = porTexto[b] || []).push(rid); });
          for (const [body, rids] of Object.entries(porTexto)) {
            const ids = await Api.auxiliarUserIdsForReservations(rids);
            if (ids.length) await Api.sendPush({ profileIds: ids,
              title: 'Conductor asignado 🚗',
              body, url: '/#/viajes' });
          }
        }
        if (moved.length && Api.auxiliarUserIdsForReservations && Api.sendPush) {
          const ids = await Api.auxiliarUserIdsForReservations(moved);
          if (ids.length) await Api.sendPush({ profileIds: ids,
            title: 'Te cambiamos el conductor 🔄',
            body: 'Tu traslado sigue en pie, pero lo atiende otro conductor. Ábrelo para ver quién es.', url: '/#/viajes' });
        }
        // 27-oct («Cambiar hora» en cualquier vuelta): a quien le cambió la hora, su
        // hora nueva, con los mismos textos que «Cambiar hora» de la ruta pegada (0147).
        // Un push por hora y lugar (los de la misma vuelta van juntos).
        const porHora = {};
        (r.notify || []).filter(n => n.hora).forEach(n => {
          // 17-nov-2026: a quien llega en un vuelo ya no se le dice la hora de salida de
          // JMC, así que correrla por dentro no es noticia para él: no se le avisa.
          // 28-dic-2026 (Julián): tampoco a quien va de tierra o de reserva.
          if (n.lle) return;
          const h = new Date(n.hora).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', minute: '2-digit', hour12: false });
          const body = `Ahora te recogemos a las ${h}.`;
          (porHora[body] = porHora[body] || { body, rids: [] }).rids.push(n.reservationId);
        });
        for (const g of Object.values(porHora)) {
          if (!Api.auxiliarUserIdsForReservations || !Api.sendPush) break;
          const ids = await Api.auxiliarUserIdsForReservations(g.rids);
          if (ids.length) await Api.sendPush({ profileIds: ids,
            title: 'Cambió tu hora de recogida 🕒', body: g.body, url: '/#/viajes' });
        }
        // 0179 (24-nov, Harold: «tenga o no conductor, debería mostrar la hora»): la salida
        // en una vuelta SIN conductor ya ve su hora en la app (día publicado): se le avisa.
        // Un push por texto (los de la misma hora van juntos).
        const porBorr = {};
        (r.horasBorrador || []).forEach(n => {
          const b = rtTextoHoraBorrador(n.hora, n.cambio);
          if (!b) return;
          const k = (n.cambio ? 'c' : 'n') + '|' + b;
          (porBorr[k] = porBorr[k] || { cambio: n.cambio, body: b, rids: [] }).rids.push(n.reservationId);
        });
        for (const g of Object.values(porBorr)) {
          if (!Api.auxiliarUserIdsForReservations || !Api.sendPush) break;
          const ids = await Api.auxiliarUserIdsForReservations(g.rids);
          if (ids.length) await Api.sendPush({ profileIds: ids,
            title: g.cambio ? 'Cambió tu hora de recogida 🕒' : 'Tu hora de recogida 🕒', body: g.body, url: '/#/viajes' });
        }
        // …y al conductor de esas vueltas, una vez.
        const condHora =[...new Set((r.notify || []).filter(n => n.hora && n.conductorHora).map(n => n.conductorHora))];
        if (condHora.length && Api.sendPush) await Api.sendPush({ profileIds: condHora,
          title: 'Cambió la hora de una vuelta 🕒', body: 'Coordinación cambió la hora de una de tus vueltas. Revísala en Ruta.', url: '/#/ruta' });
      } catch (_) {}
      // 0151: «Hay una vuelta para tomar» a los del turno (solo las nuevas).
      try { if (r.ofrecer && r.ofrecer.length && Api.offerRoutes) await Api.offerRoutes(r.ofrecer); } catch (_) { /* el reloj de 60 min avisa igual */ }
      // Push "ruta asignada" al CONDUCTOR de cada vuelta con conductor. Su
      // driverProfileId aquí es el id de PERFIL (lo que indexa las suscripciones
      // push), no el de driver_profiles. Best-effort, igual que el de arriba.
      // Solo a los conductores que reciben algo NUEVO (antes le llegaba a todos en cada
      // republicación). La ruta se ve en Inicio con o sin turno iniciado.
      try {
        const driverIds = [...new Set((r.notify || []).map(n => n.driverProfileId).filter(Boolean))];
        if (driverIds.length && Api.sendPush) await Api.sendPush({
          profileIds: driverIds,
          title: 'Ruta asignada 🗺️',
          body: 'Tienes vueltas nuevas en tu ruta. Ábrela en Inicio › Tu día.',
          url: '/',
        });
      } catch (_) {}
    } catch (e) {
      say('No se pudo publicar: ' + (e.message || 'error')); result = { ok: false, error: e };
      // 29-nov-2026: se cortó DESPUÉS de haber borrado (Api.saveRoutePlan lo marca).
      // La pantalla quedó vieja: `viejas` hace que el tablero vuelva a leer el día
      // (admin-rutas-v2.js · publicar), y abajo se dice quién quedó sin vuelta.
      if (e && e.despuesDeBorrar) { result.cortado = true; result.viejas = 1; result.sinVuelta = Array.isArray(e.sinVuelta) ? e.sinVuelta : []; }
    }
    // 29-nov-2026: quién tenía vuelta antes de este Publicar y quedó sin ninguna.
    try { rtAvisoSinVuelta(result.sinVuelta, result.cortado === true); } catch (_) { /* el aviso no puede tumbar el Publicar */ }
    if (saveBtn) saveBtn.innerHTML = '<svg class="icon"><use href="#i-save"/></svg>Publicar plan';
    return result;
  }

  function rtOpenDrawer(laneId) {
    rt.drawerCar = laneId;
    const lane = rtLaneOf(laneId);
    const car = rtCarOf(lane);
    rt.pendingAM = car.driverAM || null;
    rt.pendingPM = car.driverPM || null;
    rt.pendingMad = car.driverMad || null;
    const hasDrv = car.driverAM || car.driverPM || car.driverMad;
    // Franjas que cubre este carro; el drawer muestra un selector por cada una.
    const bands = rtBandsOfCar(car.id); if (!bands.length) bands.push(rtBandOf(lane));
    const pend = (b) => b === 'am' ? rt.pendingAM : b === 'mad' ? rt.pendingMad : rt.pendingPM;
    const driverSecs = bands.map(b => {
      const pool = rtPoolFor(b);
      const cargado = b === 'mad' ? rt.shiftPrevLoaded : rt.shiftLoaded;
      const nota = cargado ? `en turno ${rtBandName(b)} (horario publicado)` : `turno ${rtBandName(b)}`;
      const opts = pool.length
        ? pool.map(d => `<div class="drv-opt ${pend(b) === d.id ? 'sel' : ''}" data-rtdrv="${d.id}" data-rtband="${b}">
            <span class="av" style="background:${d.c || '#8895a7'}">${rtIni(d.n)}</span>
            <div class="info"><b>${d.n}</b><span>En ${nota}</span></div>
            <span class="tick"><svg class="icon" style="width:13px;height:13px"><use href="#i-check"/></svg></span>
          </div>`).join('')
        : `<p style="font-size:12.5px;color:var(--ink2)">Nadie en turno ${rtBandName(b)} ese día en el horario publicado. Publica/ajusta el horario o cambia la hora de la vuelta.</p>`;
      return `<div class="dsec"><h3>${rtBandIcon(b)} Conductor ${rtBandName(b)} · ${rtBandLabel(b)}</h3>${opts}</div>`;
    }).join('');
    const r = rtCarCompute(laneId);
    const semaPill = r.status === 'late' ? `<span class="spill late"><svg class="icon"><use href="#i-warn"/></svg>No llega</span>`
      : r.status === 'tight' ? `<span class="spill tight"><svg class="icon"><use href="#i-clock"/></svg>Ajustado</span>`
      : `<span class="spill ontime"><svg class="icon"><use href="#i-check"/></svg>A tiempo</span>`;
    $('#rt-drawer').innerHTML = `
      <div class="dr-h"><span class="cav"><svg class="icon"><use href="#i-van"/></svg></span>
        <div><b>${car.id} · Vuelta ${lane.vuelta}</b><span>Ruta en ${hasDrv ? 'borrador con conductor' : 'borrador · sin conductor'}</span></div>
        <button class="x" data-rtclose><svg class="icon"><use href="#i-x"/></svg></button></div>
      <div class="dr-b">
        <div class="dsec"><h3>Resumen de la ruta</h3>
          <div class="sumcard">
            <div class="sumrow"><span class="k">Paradas</span><span class="v">${r.stops.length} · ${r.pax}/${rtCapOf(car)} pax</span></div>
            <div class="sumrow"><span class="k">${lane.origin === 'airport' ? 'Sale de JMC' : 'Primera recogida'}</span><span class="v mono">${lane.start}</span></div>
            <div class="sumrow"><span class="k">Llegada a JMC</span><span class="v mono">${rtToHM(r.arrival)}</span></div>
            <div class="sumrow"><span class="k">Presentación más temprana</span><span class="v mono">${rtToHM(r.hardDL)}</span></div>
            <div class="sumrow hl"><span class="k">Holgura</span><span class="v">${semaPill}</span></div>
          </div>
        </div>
        <div class="dsec"><h3>Paradas en orden</h3>
          <div class="stoplist">${r.stops.map((s, i) => { const a = rt.aux[s.id]; return `<div class="sl"><span class="n">${i + 1}</span><span class="av" style="background:${rt.colors[s.id] || '#888'}">${rtIni(a.n)}</span><div class="nm"><b>${a.n}</b><span>${a.zona} · pres. ${a.dl}</span></div><span class="eta">${rtToHM(s.cita ?? s.eta)}</span></div>`; }).join('')}</div>
        </div>
        ${driverSecs}
      </div>
      <div class="dr-f">
        <button class="btn ghost" data-rtclose>Cancelar</button>
        <button class="btn" data-rtconfirm><svg class="icon"><use href="#i-check"/></svg>${hasDrv ? 'Actualizar' : 'Confirmar ruta'}</button>
      </div>`;
    $('#rt-scrim').classList.add('show');
    $('#rt-drawer').classList.add('show');
  }
  function rtCloseDrawer() { $('#rt-scrim').classList.remove('show'); $('#rt-drawer').classList.remove('show'); rt.drawerCar = null; }

  // ---- RELOJ 24h DUAL (diseño /Visual/admin-clock.jsx — propuesta ganadora) ----
  // Un anillo por carro; cada vuelta es un arco (salida→llegada a MDE). Línea
  // radial = ahora. Click en un arco baja al carril de esa vuelta.
  const RT_TYPE_COLOR = { sal: '#F26522', lle: '#10B981', hotel: '#F59E0B' };
  const rtHourAngle = (min) => -Math.PI / 2 + (min / 1440) * Math.PI * 2; // 00h arriba
  let rtScrubMin = null; // aguja: null = hora actual; número = minuto "visitado" por el admin
  function rtArcPath(cx, cy, rO, rI, a1, a2) {
    const large = a2 - a1 > Math.PI ? 1 : 0;
    const p = (r, a) => `${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`;
    return `M ${p(rO, a1)} A ${rO} ${rO} 0 ${large} 1 ${p(rO, a2)} L ${p(rI, a2)} A ${rI} ${rI} 0 ${large} 0 ${p(rI, a1)} Z`;
  }
  function rtRenderClock() {
    const host = $('#rt-clock'); if (!host) return;
    const size = 560, cx = 280, cy = 280;
    const RINGS = [{ rO: 250, rI: 212 }, { rO: 202, rI: 164 }, { rO: 154, rI: 122 }]; // hasta 3 carros
    let s = `<svg viewBox="0 0 ${size} ${size}" style="width:100%;max-width:420px;overflow:visible" role="img" aria-label="Día completo de rutas">`;
    // rejilla horaria
    for (let h = 0; h < 24; h++) {
      const a = rtHourAngle(h * 60), q = h % 6 === 0;
      const r1 = 112, r2 = 258;
      s += `<line x1="${cx + r1 * Math.cos(a)}" y1="${cy + r1 * Math.sin(a)}" x2="${cx + r2 * Math.cos(a)}" y2="${cy + r2 * Math.sin(a)}" stroke="var(--line2)" stroke-width="${q ? 1.2 : 0.5}" opacity="${q ? 1 : 0.6}"/>`;
    }
    [0, 3, 6, 9, 12, 15, 18, 21].forEach(h => {
      const a = rtHourAngle(h * 60), r = 271;
      s += `<text x="${cx + r * Math.cos(a)}" y="${cy + r * Math.sin(a)}" text-anchor="middle" dominant-baseline="middle" font-size="11" font-weight="600" fill="var(--ink3)" font-family="var(--mono)">${String(h).padStart(2, '0')}</text>`;
    });
    // pistas de fondo (una por carro) con placa
    rt.cars.forEach((c, i) => {
      const ring = RINGS[i]; if (!ring) return;
      const rm = (ring.rO + ring.rI) / 2;
      s += `<circle cx="${cx}" cy="${cy}" r="${rm}" fill="none" stroke="var(--panel2)" stroke-width="${ring.rO - ring.rI}"/>`;
      s += `<text x="${cx}" y="${cy - rm + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--ink3)" font-family="var(--mono)" letter-spacing="1">${c.id}</text>`;
    });
    // arcos: una vuelta = salida → llegada a MDE. Si la aguja está "visitando"
    // una hora, se resaltan solo las vueltas activas en ese momento.
    const scrub = rtScrubMin;
    rt.lanes.forEach(l => {
      const i = rt.cars.findIndex(c => c.id === l.car);
      const ring = RINGS[i]; if (!ring) return;
      const r = rtCarCompute(l.id);
      if (!r.stops.length) return;
      const dep = rtToMin(l.start);
      const a1 = rtHourAngle(dep), a2 = rtHourAngle(r.arrival);
      const hotel = r.stops.some(x => rt.aux[x.id].hotel);
      const color = hotel ? RT_TYPE_COLOR.hotel : RT_TYPE_COLOR[l.type || 'sal'];
      const late = r.status === 'late';
      const activa = scrub == null || (scrub >= dep && scrub <= r.arrival);
      s += `<path d="${rtArcPath(cx, cy, ring.rO - 3, ring.rI + 3, a1, a2)}" fill="${color}" opacity="${activa ? 0.9 : 0.18}" data-arc="${l.id}" style="cursor:pointer;transition:opacity .15s">` +
           `<title>${l.car} · Vuelta ${l.vuelta} · sale ${l.start} → JMC ${rtToHM(r.arrival)} · ${r.stops.length} parada${r.stops.length > 1 ? 's' : ''} · pres. ${rtToHM(r.hardDL)}${late ? ' · NO LLEGA' : ''}</title></path>`;
      if (late) s += `<path d="${rtArcPath(cx, cy, ring.rO - 1, ring.rI + 1, a1, a2)}" fill="none" stroke="#EF4444" stroke-width="2" stroke-dasharray="4 3" pointer-events="none" transform-origin="center"/>`;
    });
    // AGUJA: por defecto marca AHORA; el admin puede ARRASTRARLA para recorrer
    // el día (resalta las vueltas activas a esa hora). Doble clic = volver a ahora.
    const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
    const needleMin = scrub != null ? scrub : nowMin;
    const na = rtHourAngle(needleMin);
    const needleColor = scrub != null ? '#F26522' : 'var(--ink)';
    s += `<line x1="${cx + 112 * Math.cos(na)}" y1="${cy + 112 * Math.sin(na)}" x2="${cx + 262 * Math.cos(na)}" y2="${cy + 262 * Math.sin(na)}" stroke="${needleColor}" stroke-width="2" stroke-linecap="round" pointer-events="none"/>`;
    s += `<circle cx="${cx + 262 * Math.cos(na)}" cy="${cy + 262 * Math.sin(na)}" r="7" fill="${needleColor}" pointer-events="none"/>`;
    // zona de agarre invisible y generosa sobre la aguja
    s += `<line x1="${cx + 100 * Math.cos(na)}" y1="${cy + 100 * Math.sin(na)}" x2="${cx + 274 * Math.cos(na)}" y2="${cy + 274 * Math.sin(na)}" stroke="rgba(0,0,0,0)" stroke-width="26" data-needle="1" style="cursor:grab"/>`;
    // centro: hora + resumen del día
    const st = rtDayStats();
    const paxTotal = rt.lanes.reduce((t, l) => t + rtCarCompute(l.id).pax, 0);
    s += `<circle cx="${cx}" cy="${cy}" r="104" fill="var(--panel)" stroke="var(--line2)"/>`;
    s += `<text x="${cx}" y="${cy - 34}" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="1.5" fill="${scrub != null ? '#F26522' : 'var(--ink3)'}">${scrub != null ? 'VIENDO · doble clic: ahora' : 'AHORA'}</text>`;
    s += `<text x="${cx}" y="${cy + 2}" text-anchor="middle" font-size="34" font-weight="700" fill="var(--ink)" font-family="var(--mono)">${rtToHM(needleMin)}</text>`;
    s += rt.optimized
      ? `<text x="${cx}" y="${cy + 28}" text-anchor="middle" font-size="11.5" fill="var(--ink2)">${rt.lanes.length} vueltas · ${paxTotal} aux</text>` +
        `<text x="${cx}" y="${cy + 46}" text-anchor="middle" font-size="11.5" fill="${st.late ? '#EF4444' : '#16936A'}">${st.late ? st.late + ' no llega' : 'todas a tiempo'}</text>`
      : `<text x="${cx}" y="${cy + 28}" text-anchor="middle" font-size="11.5" fill="var(--ink3)">Pulsa Optimizar</text>` +
        `<text x="${cx}" y="${cy + 46}" text-anchor="middle" font-size="11.5" fill="var(--ink3)">para planear el día</text>`;
    s += '</svg>';
    host.innerHTML = s;
  }

  // ---- Previsualización del trayecto (mapa Leaflet + geometría real OSRM) ----
  const rtMap = { map: null, layer: null };
  function rtCloseMap() { $('#rt-mapOvl')?.classList.remove('show'); }
  async function rtOpenMap(laneId) {
    const r = rtCarCompute(laneId);
    if (!r.stops.length || typeof L === 'undefined') return;
    const ovl = $('#rt-mapOvl'); if (!ovl) return;
    const lane = rtLaneOf(laneId);
    $('#rt-mapTitle').textContent = `Trayecto ${lane.car} · Vuelta ${lane.vuelta}`;
    $('#rt-mapSub').textContent = lane.type === 'lle'
      ? `${r.tierra ? (r.reserva ? 'termina la asignación' : 'sale del terminal') : 'aterriza'} ${lane.landing} · recoge en JMC ${lane.start} · ${r.stops.length} paradas · termina ${rtToHM(r.arrival)}`
      : `${lane.origin === 'airport' ? 'sale de JMC ' + lane.start : '1ª recogida ' + lane.start} · ${r.stops.length} paradas · llega a JMC ${rtToHM(r.arrival)} (pres. ${rtToHM(r.hardDL)})`;
    ovl.classList.add('show');
    // Mapa una sola vez; capa de ruta se redibuja por carro.
    if (!rtMap.map) {
      rtMap.map = L.map('rt-mapCanvas', { zoomControl: true, attributionControl: true });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(rtMap.map);
    }
    if (rtMap.layer) { rtMap.layer.remove(); rtMap.layer = null; }
    const layer = rtMap.layer = L.layerGroup().addTo(rtMap.map);
    // La previsualización verifica LA RUTA. Salidas: paradas → MDE (el punto de
    // partida del conductor no se dibuja). Llegadas: MDE → casas.
    const pts = r.lle ? [RT_AIRPORT, ...r.stops.map(s => rtCoordsOf(s.id))] : [...r.stops.map(s => rtCoordsOf(s.id)), RT_AIRPORT];
    // Marcadores: base, paradas numeradas (con dirección y ETA) y aeropuerto.
    const mk = (p, html, pop) => { const m = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(layer); if (pop) m.bindPopup(pop); return m; };
    const pin = (bg, tx) => `<div style="width:26px;height:26px;border-radius:50%;background:${bg};color:#fff;display:flex;align-items:center;justify-content:center;font:800 12px Inter,sans-serif;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35)">${tx}</div>`;
    const stopColor = r.lle ? '#10B981' : '#E2551A';
    r.stops.forEach((s, i) => { const a = rt.aux[s.id]; mk(rtCoordsOf(s.id), pin(stopColor, String(i + 1)), `<b>${i + 1}. ${a.n}</b><br>${a.dir || a.zona}<br>${r.lle ? 'Lo dejan' : 'Recogida'} ${rtToHM(s.cita ?? s.eta)}${r.lle ? '' : ' · pres. ' + a.dl}`); });
    // De reserva (0121): el hotel no es una parada del optimizador todavía (está a
    // 1–2 km de JMC), pero se marca para que el jefe vea a dónde va o de dónde sale.
    const hoteles = {};
    r.stops.forEach(s => { const a = rt.aux[s.id]; const P = a && a.reserva && typeof Api !== 'undefined' && Api && typeof Api.reservePlace === 'function' ? Api.reservePlace(a.reserva) : null; if (P && P.hotel) (hoteles[P.key] = hoteles[P.key] || { P, n: [] }).n.push(a.n); });
    Object.values(hoteles).forEach(({ P, n }) => mk(P, pin('#F59E0B', 'H'), `<b>${rtEsc(P.name)}</b><br>De reserva: ${rtEsc(n.join(', '))}<br>${r.lle ? 'Se recoge aquí' : 'Se deja aquí'}`));
    mk(RT_AIRPORT, pin('#16936A', '✈'), r.lle ? `<b>JMC</b> · recoge ${lane.start} (${r.tierra ? (r.reserva ? 'termina la asignación' : 'sale del terminal') : 'aterriza'} ${lane.landing})` : `<b>JMC</b> · José María Córdova<br>Llega ${rtToHM(r.arrival)} · pres. ${rtToHM(r.hardDL)}`);
    // Geometría real por carretera (OSRM route). Si falla → línea recta punteada.
    let drew = false;
    try {
      const coords = pts.map(p => `${p.lng},${p.lat}`).join(';');
      const j = await (await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`)).json();
      if (j.code === 'Ok' && j.routes && j.routes[0]) {
        const line = j.routes[0].geometry.coordinates.map(c => [c[1], c[0]]);
        L.polyline(line, { color: '#E2551A', weight: 5, opacity: 0.85 }).addTo(layer);
        const km = (j.routes[0].distance / 1000).toFixed(1);
        $('#rt-mapSub').textContent += ` · ${km} km por carretera`;
        drew = true;
      }
    } catch (e) { /* sin red → respaldo */ }
    if (!drew) {
      L.polyline(pts.map(p => [p.lat, p.lng]), { color: '#E2551A', weight: 4, dashArray: '8 8', opacity: 0.7 }).addTo(layer);
      $('#rt-mapSub').textContent += ' · trayecto estimado (sin OSRM)';
    }
    rtMap.map.invalidateSize();
    rtMap.map.fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lng])), { padding: [36, 36] });
  }

  function rtBindOnce() {
    if (rt.bound) return;
    const root = $('#routes-ui');
    if (!root) return;
    rt.bound = true;

    root.addEventListener('dragstart', (e) => {
      const el = e.target.closest('[data-aux]'); if (!el) return;
      rt.dragId = el.dataset.aux; rt.dragSrc = el.dataset.src;
      rt._dragging = true; $('#routes-ui .stage')?.classList.remove('nopool'); // el pool reaparece para poder soltar ahí
      el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text', rt.dragId); } catch (_) {}
    });
    root.addEventListener('dragend', (e) => {
      const el = e.target.closest('[data-aux]'); if (el) el.classList.remove('dragging');
      root.querySelectorAll('.dragover').forEach(x => x.classList.remove('dragover'));
      rt._dragging = false; rtRenderPool();
    });
    root.addEventListener('dragover', (e) => {
      if (!rt.dragId) return;
      const dz = e.target.closest('[data-drop]') || e.target.closest('.pool-list');
      if (dz) { e.preventDefault(); root.querySelectorAll('.dragover').forEach(x => { if (x !== dz) x.classList.remove('dragover'); }); dz.classList.add('dragover'); }
    });
    root.addEventListener('drop', (e) => {
      if (!rt.dragId) return;
      e.preventDefault();
      root.querySelectorAll('.dragover').forEach(x => x.classList.remove('dragover'));
      const poolDrop = e.target.closest('.pool-list');
      const laneDrop = e.target.closest('[data-drop]');
      const stopTarget = e.target.closest('.stop[data-aux]');
      const removeFromSrc = () => { if (rt.dragSrc === 'pool') rt.pool = rt.pool.filter(x => x !== rt.dragId); else rt.order[rt.dragSrc] = rt.order[rt.dragSrc].filter(x => x !== rt.dragId); };
      if (poolDrop) { if (rt.dragSrc !== 'pool') { removeFromSrc(); rt.pool.push(rt.dragId); } }
      else if (laneDrop) {
        const cid = laneDrop.dataset.drop;
        const lane = rtLaneOf(cid);
        if ((lane.type || 'sal') !== rt.aux[rt.dragId].type) { toast('No se mezclan salidas y llegadas en la misma vuelta.'); rt.dragId = null; return; }
        const cur = rtCarCompute(cid);
        const cap = rtCapOf(rtCarOf(lane));
        const incoming = rt.aux[rt.dragId].pax;
        const already = rt.order[cid].includes(rt.dragId);
        if (!already && cur.pax + incoming > cap) { toast(`${cid} llegaría a ${cur.pax + incoming}/${cap} — supera la capacidad.`); rt.dragId = null; return; }
        removeFromSrc();
        if (stopTarget && stopTarget.dataset.src === cid) {
          const idx = rt.order[cid].indexOf(stopTarget.dataset.aux);
          rt.order[cid].splice(idx < 0 ? rt.order[cid].length : idx, 0, rt.dragId);
        } else { rt.order[cid].push(rt.dragId); }
      }
      rt.dragId = null; rt.dragSrc = null;
      rtRenderAll();
    });

    // Aguja del reloj arrastrable: recorre el día y resalta las vueltas activas.
    const clockMinAt = (ev) => {
      const svg = $('#rt-clock svg'); if (!svg) return null;
      const b = svg.getBoundingClientRect();
      const x = (ev.clientX - b.left) / b.width * 560 - 280;
      const y = (ev.clientY - b.top) / b.height * 560 - 280;
      let a = Math.atan2(y, x) + Math.PI / 2; // 00h arriba
      if (a < 0) a += Math.PI * 2;
      return Math.round((a / (Math.PI * 2)) * 1440 / 5) * 5 % 1440; // pasos de 5 min
    };
    let needleDrag = false, needleRaf = null;
    root.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('[data-needle]')) return;
      needleDrag = true; e.preventDefault();
      document.addEventListener('pointermove', onNeedleMove);
      document.addEventListener('pointerup', onNeedleUp, { once: true });
    });
    function onNeedleMove(e) {
      if (!needleDrag || needleRaf) return;
      needleRaf = requestAnimationFrame(() => {
        needleRaf = null;
        const m = clockMinAt(e); if (m == null) return;
        rtScrubMin = m; rtRenderClock();
      });
    }
    function onNeedleUp() { needleDrag = false; document.removeEventListener('pointermove', onNeedleMove); }

    root.addEventListener('click', (e) => {
      if (e.target.closest('#rt-optBtn')) { rtOptimize(); return; }
      if (e.target.closest('#rt-saveBtn')) { rtSavePlan(); return; }
      const mp = e.target.closest('[data-map]'); if (mp) { rtOpenMap(mp.dataset.map); return; }
      const ex = e.target.closest('[data-expand]'); if (ex) {
        rt.expandedLane = rt.expandedLane === ex.dataset.expand ? null : ex.dataset.expand;
        rtRenderLanes(); return;
      }
      const arc = e.target.closest('[data-arc]'); if (arc) {
        rt.expandedLane = arc.dataset.arc; rtRenderLanes();
        const el = root.querySelector(`[data-lane="${arc.dataset.arc}"]`);
        if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }
        return;
      }
      // clic en el dial = mover la aguja a esa hora; clic en el centro = volver a AHORA
      if (e.target.closest('#rt-clock')) {
        const svg = $('#rt-clock svg');
        if (svg) {
          const b = svg.getBoundingClientRect();
          const x = (e.clientX - b.left) / b.width * 560 - 280;
          const y = (e.clientY - b.top) / b.height * 560 - 280;
          const rad = Math.hypot(x, y);
          if (rad <= 104) { if (rtScrubMin != null) { rtScrubMin = null; rtRenderClock(); } }
          else if (rad <= 292) { const m = clockMinAt(e); if (m != null) { rtScrubMin = m; rtRenderClock(); } }
        }
        return;
      }
      if (e.target.closest('[data-mapclose]') || e.target === $('#rt-mapOvl')) { rtCloseMap(); return; }
      const as = e.target.closest('[data-assign]'); if (as) { rtOpenDrawer(as.dataset.assign); return; }
      if (e.target === $('#rt-scrim') || e.target.closest('[data-rtclose]')) { rtCloseDrawer(); return; }
      const dv = e.target.closest('[data-rtdrv]'); if (dv) {
        const band = dv.dataset.rtband;
        // toca de nuevo al ya seleccionado → lo quita (deja esa franja sin conductor)
        const cur = band === 'am' ? rt.pendingAM : band === 'mad' ? rt.pendingMad : rt.pendingPM;
        const val = (cur === dv.dataset.rtdrv) ? null : dv.dataset.rtdrv;
        if (band === 'am') rt.pendingAM = val; else if (band === 'mad') rt.pendingMad = val; else rt.pendingPM = val;
        $('#rt-drawer').querySelectorAll(`.drv-opt[data-rtband="${band}"]`).forEach(o => o.classList.toggle('sel', val && o === dv));
        return;
      }
      if (e.target.closest('[data-rtconfirm]')) {
        const lane = rtLaneOf(rt.drawerCar); const car = lane && rtCarOf(lane);
        if (!car) { rtCloseDrawer(); return; }
        const bands = rtBandsOfCar(car.id);
        const pendDe = (b) => b === 'am' ? rt.pendingAM : b === 'mad' ? rt.pendingMad : rt.pendingPM;
        if (!bands.some(b => pendDe(b))) { toast('Elige al menos un conductor de una franja.'); return; }
        // Una persona no maneja dos carros a la vez (27-sep-2026). Con las dobles
        // la misma persona puede estar en AM y PM, pero no en dos carros de la
        // misma franja.
        for (const b of RT_BANDS) {
          const id = pendDe(b); if (!id) continue;
          const otro = (rt.cars || []).find(c => c.id !== car.id && rtCarDrv(c, b) === id);
          if (otro) {
            const d = rt.drivers.find(x => x.id === id);
            toast(`${d ? d.n.split(' ')[0] : 'Ese conductor'} ya maneja ${otro.id} en la franja ${rtBandName(b)}: no puede estar en dos carros a la vez.`);
            return;
          }
        }
        car.driverAM = rt.pendingAM || null; car.driverPM = rt.pendingPM || null; car.driverMad = rt.pendingMad || null;
        const names = bands.map(b => { const id = rtCarDrv(car, b); const d = id && rt.drivers.find(x => x.id === id); return d ? `${rtBandName(b)} ${d.n.split(' ')[0]}` : null; }).filter(Boolean).join(' · ');
        rtCloseDrawer(); rtRenderAll(); toast(`${car.id} confirmada (${names || 'sin conductor'}).`); return;
      }
      if (e.target.closest('#rt-alertFix')) {
        const bad = rt.lanes.find(l => rtCarCompute(l.id).status === 'late');
        if (bad) { rt.expandedLane = bad.id; rtRenderLanes(); const el = root.querySelector(`[data-lane="${bad.id}"]`); if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); toast(`${bad.id} no llega: sal más temprano (ver "sal máx") o mueve una parada a otra vuelta.`); }
        return;
      }
      if (e.target.closest('#rt-dayprev') || e.target.closest('#rt-daynext')) {
        // El cambio de día lo lleva Asignación v2 (rtLoad con el día pedido) y
        // repinta la vista que esté abierta.
        if (window.RendioRutasV2) window.RendioRutasV2.cambiarDia(e.target.closest('#rt-dayprev') ? -1 : 1);
        else toast('Navegación de día disponible al conectar reservas reales.');
        return;
      }
    });
  }

  async function renderRoutes() {
    // Asignación v2 es la vista por defecto (admin-rutas-v2.js). Esta función
    // sigue siendo la puerta de la pestaña; la vista anterior queda entera y se
    // usa si se elige «Vista anterior» o si el archivo nuevo no cargó.
    // Entrar a la pestaña lee fresco lo que guarda la caché corta (api.js): lo
    // que se cambió en Ajustes o en Flota se ve. Entre ‹ › de días, se reusa.
    if (window.Api && typeof Api.limpiarCacheCorta === 'function') Api.limpiarCacheCorta();
    if (window.RendioRutasV2 && window.RendioRutasV2.activa()) return window.RendioRutasV2.entrar();
    if (window.RendioRutasV2) window.RendioRutasV2.ocultar();
    await rtLoad();
    if (window.RendioRutasV2) window.RendioRutasV2.rotularVieja();
    $('#rt-optBtn').innerHTML = '<svg class="icon"><use href="#i-bolt"/></svg>Optimizar';
    $('#rt-h1').textContent = 'Rutas del día';
    rtRenderAll();
    rtBindOnce();
    // Optimizar no tiene sentido sin nada que rutear.
    const opt = $('#rt-optBtn'); if (opt) opt.disabled = rt.source === 'empty';
  }
