// PRE-RUTA — núcleo puro (3-dic-2026).
//
// Es el arnés scripts/plan30.mjs (el «plan del día» que corre el optimizador REAL
// de la app fuera del navegador y saca la lista en el formato de WhatsApp del
// jefe) vuelto una función: sin `process`, sin disco, sin `console`. Corre igual
// en Node y en una Edge Function (Deno).
//
// PORT MECÁNICO. No reimplementa ni cambia ninguna regla: el optimizador sigue
// siendo el de admin-rutas.js (llega ya construido en `crearSolver`) y lo de aquí
// es lo mismo que hacía el arnés con UNA sola invocación:
//
//   OFFLINE=<foto.json> V2=<ajustes.json> RUTAS_DIR=<rendio-turnos>
//   node --import fetch-cache-unicos.mjs plan30.mjs .env.main <día> --json=… --formato=jefe
//
// Lo que el arnés tenía para otras invocaciones (REPASO, los MANUAL04…09, SONDA,
// EVAL, ESTILO, EXPLORA, MATRIZ, --carros, --extra, --trafico…, y el listado que
// no es el del jefe) NO está: con esa invocación era código muerto.
//
// DE DÓNDE SALEN LOS DATOS. De `foto`, la misma forma que escribe el arnés en
// OFFLINE (snap04.json). El arnés leía la foto SIN filtrar ni ordenar (su
// `fakeAdmin` ignora is/gte/lt/order), y aquí igual: quien arme la foto es quien
// aplica lo que el arnés le pedía a la base —
//   reservations      sin canceladas (cancelled_at null), required_arrival_at en
//                     [día 02:00 −05:00, +24 h), en orden de required_arrival_at.
//                     Columnas: id, direction, pickup_address, pickup_latitude,
//                     pickup_longitude, required_arrival_at, notes, is_overnight,
//                     is_firm, residence_id, residences(name, zona_jefe, sector),
//                     ground_ops, reserve_place, flight_code,
//                     auxiliar_profiles(profiles(full_name)), flights(flight_number)
//   vehicles          sin borrados (deleted_at null), en orden de internal_code:
//                     id, internal_code, license_plate, capacity, status
//   app_settings      la fila id = 'singleton', completa
//   route_zones       name, polygon, sort_order (en orden de sort_order, name)
//   route_zone_times  zone, band_from, band_to, min_minutes, max_minutes, asumida
//   route_leg_times   band_from, band_to, min_minutes, max_minutes, asumida
//   holidays          day, name (aquí se busca la fila del día)
// Lo demás que traiga la foto no se lee.
//
// LOS AYUDANTES de admin-consola.js (rtToMin, rtToHM…) no se pasan aparte: el
// arnés los pega DENTRO de la fábrica del solver y de ahí salen (S.rtToMin,
// S.rtToHM). Por eso no hay parámetro `ayudantes`.
//
// Globales que usa: solo las de siempre (Date, Math, JSON, Map, Set, Promise) y
// setTimeout, para las mismas esperas entre reintentos que hacía el arnés.

const OSRM_TABLA = 'https://router.project-osrm.org/table/v1/driving/';

// El envoltorio de bench/fetch-cache-unicos.mjs, EN MEMORIA. El OSRM público
// rechaza tablas de más de 100 coordenadas («TooBig») y el solver caía a línea
// recta: se piden solo los puntos DISTINTOS (un día tiene ~35 porterías) y se arma
// la tabla completa repitiendo filas/columnas — mismos tiempos que la tabla entera.
// El caché, que allá era una carpeta en disco, aquí es un Map que vive lo que dura
// UNA corrida: no queda nada guardado entre una llamada y la siguiente.
function fetchPuntosUnicos(orig, anotar) {
  const cache = new Map();
  const resp = (body) => ({ ok: true, json: async () => JSON.parse(body), text: async () => body });
  async function pedir(u) {
    if (cache.has(u)) return cache.get(u);
    for (let i = 0; i < 4; i++) {
      const r = await orig(u); const body = await r.text();
      try { const j = JSON.parse(body); if (j.code === 'Ok') { cache.set(u, body); return body; } } catch {}
      await new Promise((s) => setTimeout(s, 2000));
    }
    return null;
  }
  return async (url, opts) => {
    const u = String(url);
    if (!u.startsWith(OSRM_TABLA)) return orig(url, opts);
    const [ruta, qs] = u.slice(OSRM_TABLA.length).split('?');
    const pts = ruta.split(';');
    if (pts.length <= 100) { const b = await pedir(u); return b ? resp(b) : orig(url, opts); }
    const unicos = [...new Set(pts)];
    const b = await pedir(OSRM_TABLA + unicos.join(';') + '?' + qs);
    if (!b) return orig(url, opts);
    const j = JSON.parse(b); const ix = pts.map((p) => unicos.indexOf(p));
    anotar(`OSRM: ${pts.length} puntos → ${unicos.length} distintos`);
    return resp(JSON.stringify({ code: 'Ok', durations: ix.map((a) => ix.map((c) => j.durations[a][c])) }));
  };
}

// dia          'AAAA-MM-DD'
// foto         la foto de la base (ver arriba)
// ajustes      opcional: se mezcla sobre los ajustes de la foto (lo que hacía V2).
//              No toca la foto: se mezcla sobre una copia.
// crearSolver  la fábrica del solver, ya construida: (state, Api, window, toast, $, fetch) => S
//              (scripts/preruta/fuentes-node.mjs en Node, ./fuentes.gen.js en el servidor)
// zonaEfectiva la de zonas-dibujo.js (misma procedencia)
// fetch        el fetch a usar; aquí se envuelve con fetchPuntosUnicos
//
// Devuelve { texto, plan, resumen, registro }:
//   texto     lo que el arnés imprimía con --formato=jefe desde «──────── PROGRAMACIÓN»
//             hasta el final, byte por byte (cada línea con su salto, también la última)
//   plan      el objeto que el arnés escribía con --json (ya sin referencias al solver)
//   resumen   { pedidos, salidas, llegadas, vueltas, sinCarro, avisos }
//   registro  lo que el arnés mandaba a stderr, línea por línea
//
// Donde el arnés hacía process.exit(n) se lanza un Error con el mismo mensaje;
// lleva además `codigo` (el n) y `registro` (lo anotado hasta ahí).
export async function prerutaCorrer({ dia, foto, ajustes, crearSolver, zonaEfectiva, fetch } = {}) {
  const registro = [];
  // console.error del arnés: una entrada por línea.
  const anotar = (s) => { String(s).split('\n').forEach((l) => registro.push(l)); };
  const salir = (mensaje, codigo) => { const e = new Error(mensaje); e.codigo = codigo; e.registro = registro; return e; };

  if (typeof crearSolver !== 'function') throw new TypeError('prerutaCorrer: falta crearSolver (la fábrica del solver)');
  if (typeof zonaEfectiva !== 'function') throw new TypeError('prerutaCorrer: falta zonaEfectiva (zonas-dibujo.js)');
  if (typeof fetch !== 'function') throw new TypeError('prerutaCorrer: falta fetch');
  if (!foto || typeof foto !== 'object') throw new TypeError('prerutaCorrer: falta la foto');

  const DIA = typeof dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : null;
  if (!DIA) { const m = 'Falta el día: node scripts/plan-del-dia.mjs .env.dev YYYY-MM-DD'; anotar(m); throw salir(m, 1); }

  // La foto, leída como la leía el `fakeAdmin` del arnés: la tabla entera, y con
  // .eq() las filas cuyo valor coincide como texto.
  const tabla = (t) => (foto[t] || []).slice();
  const unaFila = (t, c, v) => tabla(t).filter((r) => String(r[c]) === String(v))[0] || null;

  // ── 2) Datos: las mismas columnas que Api.listRoutePlanning ─────────────────
  const bogDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const hhmm = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' });

  const rows = tabla('reservations');
  const delDia = rows; // ya viene la ventana 02:00 → 02:00 del día siguiente
  if (!delDia.length) { const m = `No hay reservas para ${DIA}. Días con datos: ${[...new Set(rows.map((r) => bogDay(r.required_arrival_at)))].sort().join(', ')}`; anotar(m); throw salir(m, 1); }

  const vs = tabla('vehicles');
  const flota = (vs || []).filter((v) => v.status !== 'inactive');

  const stFoto = unaFila('app_settings', 'id', 'singleton');
  const st = stFoto ? Object.assign({}, stFoto) : null;

  // ── 3) Montar el estado del tablero y optimizar ─────────────────────────────
  if (ajustes) {
    if (!st) throw new Error('La foto no trae app_settings (id = singleton): no hay ajustes sobre los que mezclar');
    Object.assign(st, ajustes);
  }
  // Stubs de navegador. `window` va vacío a propósito: así rtBuildMatrix salta
  // TomTom (que necesita la Edge Function) y usa OSRM.
  const S = crearSolver({ settings: st || {} }, {}, {}, () => {}, () => null, fetchPuntosUnicos(fetch, anotar));
  S.rtCfg();

  const dibujos = tabla('route_zones');
  const RESERVE = { rio_verde: { hotel: true }, movich: { hotel: true }, aero: { hotel: false } };
  const resKey = (k) => (k && RESERVE[k] ? k : null);
  const aux = {};
  delDia.forEach((r) => {
    const key = 'r' + String(r.id).slice(0, 8);
    aux[key] = {
      n: r.auxiliar_profiles?.profiles?.full_name || 'Auxiliar',
      zona: r.residences?.name || (r.pickup_address || '—').split(',').pop().trim(),
      resId: r.residence_id || null,
      zonaJefe: zonaEfectiva(r.residences?.zona_jefe || null, dibujos || [], r.pickup_latitude, r.pickup_longitude).zona,
      sector: r.residences?.sector || '',
      dir: r.pickup_address || '',
      lat: r.pickup_latitude, lng: r.pickup_longitude,
      dl: bogDay(r.required_arrival_at) === DIA ? hhmm(r.required_arrival_at) : (() => { const [h, m] = hhmm(r.required_arrival_at).split(':').map(Number); return `${h + 24}:${String(m).padStart(2, '0')}`; })(),
      pax: 1,
      type: r.direction === 'airport_to_home' ? 'lle' : 'sal',
      reservationId: r.id,
      // El número de vuelo entra por el formulario y hoy vive en las notas
      // ("Vuelo 8437."). Viene como lo escribió el tripulante: unos con sigla
      // (AV9717, JA5116) y otros solo los dígitos.
      // En tierra (0092) no hay vuelo aunque las notas traigan uno viejo.
      vuelo: r.ground_ops === true || resKey(r.reserve_place) ? '' : (r.flight_code || r.flights?.flight_number || (r.notes || '').match(/Vuelo\s+([A-Za-z]{0,3}\s?\d+)/)?.[1]?.replace(/\s/g, '') || ''),
      // Trabajo en tierra (0092): en la llegada, la hora es la de salir del
      // terminal y el solver (rtDeplaneOf) no le suma desembarque.
      tierra: r.ground_ops === true || !!resKey(r.reserve_place),
      notas: r.notes || '',
      reserva: resKey(r.reserve_place),
      hotel: !!(resKey(r.reserve_place) && RESERVE[r.reserve_place].hotel),
      pernocta: !!r.is_overnight,
      firme: !!r.is_firm,
    };
  });
  S.rt.aux = aux;
  S.rt.day = DIA;
  {
    const nCarros = Math.max(1, Number(st?.route_cars_count) || 2);
    const cuenta = {}; flota.forEach((v) => { const c = Number(v.capacity) || 4; cuenta[c] = (cuenta[c] || 0) + 1; });
    const cupo = Number(Object.keys(cuenta).sort((a, b) => (cuenta[b] - cuenta[a]) || (a - b))[0]) || 4;
    S.rt.cars = Array.from({ length: nCarros }, (_, i) => ({ id: 'Carro ' + (i + 1), avail0: '00:00', capacity: cupo, vehicleId: null }));
  }
  // Tabla de Julián (0062) + zonas dibujadas (0108), como rtLoad/getRouteTables.
  {
    const z = { data: tabla('route_zone_times') }, l = { data: tabla('route_leg_times') };
    const zonas = {};
    (z.data || []).forEach((r) => { (zonas[r.zone] = zonas[r.zone] || []).push(r); });
    Object.values(zonas).forEach((a) => a.sort((x, y) => x.band_from - y.band_from));
    if (Object.keys(zonas).length) { S.rt.ZONAS = zonas; S.rt.TRAMOS = (l.data || []).sort((x, y) => x.band_from - y.band_from); }
    const fest = unaFila('holidays', 'day', DIA);
    S.rt.esDiaLento = new Date(DIA + 'T12:00:00').getDay() === 0 || !!fest;
    anotar(`tabla de Julián: ${Object.keys(zonas).length} zonas, ${S.rt.TRAMOS ? S.rt.TRAMOS.length : 0} tramos · día lento: ${S.rt.esDiaLento} · carros: ${S.rt.cars.length} de ${S.rt.cars[0].capacity}`);
  }

  // OSRM es un servicio público y a veces no contesta. Cuando falla, el solver
  // cae a distancia en LÍNEA RECTA y el plan sale optimista: en el 7-ago la
  // diferencia fue de 5 traslados sin carro contra 10. Un plan así no se puede
  // enseñar como si fuera real, así que se reintenta y, si igual no hay, se grita.
  let fuente = await S.rtBuildMatrix();
  for (let i = 0; i < 3 && fuente === 'haversine'; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    fuente = await S.rtBuildMatrix();
  }
  if (fuente === 'haversine') {
    anotar('\n⚠  SIN OSRM — los tiempos son en línea recta, NO por carretera.');
    anotar('   Este plan sale optimista y no sirve para enseñar. Vuelve a correrlo.\n');
    throw salir('⚠  SIN OSRM — los tiempos son en línea recta, NO por carretera.\n   Este plan sale optimista y no sirve para enseñar. Vuelve a correrlo.', 3);
  }

  const { lanes, order, unassigned } = S.rtSolveDay({});
  S.rt.lanes = lanes; S.rt.order = order;

  // ── 4) Salida ───────────────────────────────────────────────────────────────
  const vueltas = lanes.map((l) => {
    const c = S.rtCarCompute(l.id);
    const paradas = [];
    c.stops.forEach((s) => {
      const a = aux[s.id];
      const ult = paradas[paradas.length - 1];
      const k = S.rtStopKey(s.id);
      const p = { rid: a.reservationId, n: a.n, dl: a.dl, vuelo: a.vuelo, hotel: a.hotel, reserva: a.reserva, pernocta: a.pernocta, firme: a.firme, tierra: !!a.tierra };
      if (ult && ult.key === k) { ult.personas.push(p); return; }
      paradas.push({ key: k, zona: a.zona, eta: S.rtToHM(s.cita != null ? s.cita : Math.floor(s.eta / 5) * 5), etaModelo: S.rtToHM(s.eta), personas: [p] });
    });
    return {
      id: l.id, carro: l.car, vuelta: l.vuelta, tipo: l.type,
      sale: l.start,
      origen: l.origin === 'airport' ? 'MDE' : (l.origin ? (aux[l.origin]?.zona || 'casa') : 'base'),
      aterriza: l.landing || null,
      llega: c.arrival != null ? S.rtToHM(c.arrival) : null,
      presentacion: l.type === 'sal' && c.hardDL != null ? S.rtToHM(c.hardDL) : null,
      holgura: c.holg, espera: c.wait || 0, estado: c.status, pax: c.pax, avisos: l.avisos || [],
      // Lo más tarde que ESTA vuelta podía arrancar y aún entregar con colchón. Si
      // queda muy por encima de `sale`, el carro salió antes de lo necesario y esa
      // diferencia se la come montado el primero que sube.
      saleTarde: c.depart != null ? S.rtToHM(Math.round(c.depart)) : null,
      paradas,
    };
  }).sort((a, b) => S.rtToMin(a.sale) - S.rtToMin(b.sale));

  // Igual que plan-desde-formulario.mjs: a la salida sin carro se le estima la hora
  // de recogida con el mismo modelo, para que el mensaje no diga la presentación.
  const sinRutear = unassigned.map((id) => {
    const a = aux[id]; let eta = null;
    if (a.type === 'sal') { try { const { dur, hastaUltima } = S.rtTripParts([id], null); const llegar = S.rtToMin(a.dl) - S.rt.AIRPORT_BUFFER; eta = S.rtToHM(Math.floor(Math.max(0, llegar - S.rtDurProg([id], llegar, dur, hastaUltima)) / 5) * 5); } catch { eta = null; } }
    return { rid: a.reservationId, n: a.n, zona: a.zona, dl: a.dl, eta, tipo: a.type, tierra: !!a.tierra, vuelo: a.vuelo || '', sugerencia: (S.rt.sugerencias || {})[id] || null };
  });

  const salida = {
    dia: DIA, fuenteTiempos: fuente,
    ajustes: {
      hueco: S.rt.MERGE_WINDOW, servicio: S.rt.SERVICE_MIN, colchonAeropuerto: S.rt.AIRPORT_BUFFER,
      trafico: S.rt.TRAFFIC_FACTOR, turnaround: S.rt.TURNAROUND, desembarque: S.rt.DEPLANE,
      colchonSalida: S.rt.CUSHION, cupo: S.rt.CAP,
      factorAeropuerto: S.rt.AIRPORT_FACTOR, techoEspera: S.rt.MAX_WAIT, techoEsperaPico: S.rt.MAX_WAIT_PEAK,
    },
    carros: S.rt.cars.map((c) => ({ id: c.id, cupo: c.capacity })),
    traslados: delDia.length,
    salidas: delDia.filter((r) => r.direction !== 'airport_to_home').length,
    llegadas: delDia.filter((r) => r.direction === 'airport_to_home').length,
    vueltas, sinRutear,
  };

  // Lo que el arnés escribía con --json: se pasa por JSON para que lo que se
  // devuelve sea ese archivo y no objetos vivos del solver.
  const plan = JSON.parse(JSON.stringify(salida));

  // ── Formato del jefe ────────────────────────────────────────────────────────
  // Como Julián escribe la programación: UNA sola lista en orden de reloj, con
  // salidas y llegadas mezcladas. Cada bloque es una vuelta.
  //   · salida  → una línea por portería y al cierre "Debe/Deben estar HH:MM"
  //   · llegada → una línea por vuelo, con la hora en que aterriza y el código
  //     entre paréntesis; sin hora de presentación, porque no la tiene.
  const hm = (t) => t.replace(/^0/, '');
  const deben = (t) => { const x = ((Math.floor((S.rtToMin(t) - S.rt.AIRPORT_BUFFER) / 5) * 5) % 1440 + 1440) % 1440; return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
  const pilas = {};
  Object.values(aux).forEach((a) => { const p = a.n.split(' ')[0]; pilas[p] = (pilas[p] || new Set()).add(a.n); });
  const corto = (n) => { const p = n.split(' '); return pilas[p[0]].size > 1 ? `${p[0]} ${(p[1] || '')[0]}.` : p[0]; };
  const lista = (xs) => xs.length > 1 ? xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1] : xs[0];
  const lugar = (z) => z.replace(/^(Edificio|Urb\.|Condominio|Club|Casa azul|Conjunto)\s+/i, '')
    .replace(/\s+(Apartamentos|Apartamento)$/i, '').replace(/\s*\/.*$/, '').trim();
  // El mismo vuelo escrito de dos formas ("8437" y "Av8437") es UN vuelo; gana
  // la versión con sigla, que es la que dice la aerolínea.
  const codVuelo = (xs) => {
    const m = new Map();
    xs.filter(Boolean).forEach((v) => { const k = v.toUpperCase().replace(/^[A-Z]+/, ''); const a = m.get(k); if (!a || /^[A-Z]/i.test(v)) m.set(k, v.toUpperCase()); });
    return [...m.values()];
  };

  // Cada bloque se ordena por la hora de su PRIMERA línea, que es como queda la
  // hoja: la salida por la primera recogida, la llegada por el aterrizaje.
  const bloques = vueltas.map((v) => {
    if (v.tipo === 'sal') {
      const lineas = v.paradas.map((p) => `${hm(p.eta)} ${lista(p.personas.map((x) => corto(x.n)))} (${lugar(p.zona)})`);
      const pax = v.paradas.reduce((n, p) => n + p.personas.length, 0);
      lineas.push(`${pax > 1 ? 'Deben' : 'Debe'} estar ${deben(v.presentacion)}`);
      (v.avisos || []).forEach((t) => lineas.push('⚠ ' + t.replace(/\b0(\d:\d\d)/g, '$1')));
      return { orden: S.rtToMin(v.paradas[0].eta), lineas };
    }
    // Llegada: se agrupa por VUELO —a él le importa de qué avión baja la gente,
    // no en qué orden la dejan— y la hora es la de ESE vuelo, no la de la vuelta:
    // un carro puede recoger dos aterrizajes seguidos y son dos líneas.
    // La pernocta va aparte aunque comparta vuelo: el destino es otro.
    const porVuelo = new Map();
    v.paradas.forEach((p) => p.personas.forEach((x) => {
      // Los de tierra (0092) no bajan de ningún avión: van en su propia línea.
      const k = (x.tierra ? 'tierra' : ((x.vuelo || '').toUpperCase().replace(/^[A-Z]+/, '') || 'sin')) + (x.hotel ? '|hotel' : '');
      if (!porVuelo.has(k)) porVuelo.set(k, { nombres: [], vuelos: [], hotel: x.hotel, hora: x.dl, tierra: x.tierra });
      const g = porVuelo.get(k); g.nombres.push(corto(x.n)); g.vuelos.push(x.vuelo);
      if (x.dl < g.hora) g.hora = x.dl;
    }));
    const grupos = [...porVuelo.values()].sort((a, b) => a.hora.localeCompare(b.hora));
    const lineas = grupos.map((g) => {
      const cod = codVuelo(g.vuelos);
      return `${hm(g.hora)} ${lista(g.nombres)} (${g.tierra ? 'Tierra' : (cod[0] || 'Aero')})${g.hotel ? ' — hotel' : ''}`;
    });
    (v.avisos || []).forEach((t) => lineas.push('⚠ ' + t));
    return { orden: S.rtToMin(grupos[0].hora), lineas };
  }).concat(sinRutear.map((x) => ({
    // 26-nov: el que no tiene carro va EN SU HORA, con dónde iría y cuánto le falta.
    orden: S.rtToMin(x.tipo === 'sal' && x.eta ? x.eta : x.dl),
    lineas: [`${hm(x.tipo === 'sal' && x.eta ? x.eta : x.dl)} ${corto(x.n)} (${x.tipo === 'sal' ? lugar(x.zona) : (x.tierra ? 'Tierra' : ((x.vuelo || '').toUpperCase() || 'Aero'))})`,
      x.tipo === 'sal' ? `Debe estar ${deben(x.dl)}` : `${x.tierra ? 'Sale del terminal' : 'Aterriza'} ${hm(x.dl)}`,
      '⚠ SIN CARRO' + (x.sugerencia ? ' — ' + x.sugerencia.replace(/\b0(\d:\d\d)/g, '$1') : '')],
  }))).sort((a, b) => a.orden - b.orden);

  // console.log del arnés: cada llamada es su texto más un salto de línea.
  const impreso = [];
  const imprimir = (s) => { impreso.push(s + '\n'); };
  imprimir(`──────── PROGRAMACIÓN ${DIA} ────────`);
  imprimir(`${S.rt.cars.length} carros, ${S.rt.CAP} puestos cada uno · tiempos por carretera (${fuente})\n`);
  bloques.forEach((b) => imprimir(b.lineas.join('\n') + '\n'));
  if (sinRutear.length) {
    imprimir(`SIN CARRO (${sinRutear.length})\n`);
    sinRutear.forEach((x) => imprimir(`${hm(x.dl)} ${corto(x.n)} (${lugar(x.zona)}) — ${x.tipo === 'sal' ? 'debe estar' : (x.tierra ? 'sale del terminal' : 'aterriza')}`));
  }
  const texto = impreso.join('');

  // ── Resumen (esto no lo tenía el arnés) ─────────────────────────────────────
  // sinCarro = personas para las que NO hubo carro libre, cada una una sola vez:
  //   · las de `sinRutear` (ni aflojando los topes cupieron), más
  //   · las que el solver metió «con aviso» en una vuelta. Esas las nombra el
  //     primer aviso de la vuelta — «Ana y Luis entraron sin carro libre» — y es
  //     lo único que el solver deja saber de ellas, así que se cuentan los nombres
  //     de esa frase (un nombre de pila por persona, unidos con « y »).
  // Nadie está en dos vueltas ni en una vuelta y en sinRutear a la vez.
  const conAviso = vueltas.reduce((n, v) => n + (v.avisos || []).reduce((m, t) => {
    const x = /^(.+) (?:entró|entraron) sin carro libre$/.exec(t);
    return m + (x ? x[1].split(' y ').length : 0);
  }, 0), 0);
  const resumen = {
    pedidos: salida.traslados, salidas: salida.salidas, llegadas: salida.llegadas,
    vueltas: vueltas.length,
    sinCarro: sinRutear.length + conAviso,
    avisos: texto.split('\n').filter((l) => l.startsWith('⚠')).length,
  };

  return { texto, plan, resumen, registro };
}
