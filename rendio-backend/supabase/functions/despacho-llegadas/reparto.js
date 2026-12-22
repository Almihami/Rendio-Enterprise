// REPARTO EN VIVO (22-dic-2026).
//
// Por qué existe. El 22-dic dos personas esperaron 35 min en JMC: el reparto de
// llegadas le dio la vuelta al conductor que venía con una salida (llegaba 6:22)
// cuando otro iba a estar en JMC a las 6:10. El reparto viejo
// (despacho-llegadas.js) mira cada llegada sola, trata la salida siguiente de un
// conductor como un muro («compromiso») y nunca propone cambiar quién hace qué.
// En 21 días los jefes reasignaron ~33 vueltas al día a mano.
//
// Este archivo es SOLO la decisión: no lee la base ni pinta nada. Recibe una
// foto (la arma la base: reparto_foto_de, migración 0201) con los conductores
// —dónde están y cuándo quedan libres— y las vueltas de las próximas horas con
// su duración MEDIDA, y arma la cadena de cada conductor: qué vuelta hace
// después de cuál y a qué hora llega a cada una. Lo usan igual el tablero del
// jefe (propuestas de un toque), la app del conductor («tú llegas primero») y
// el servidor (reparto de llegadas), para que los tres digan lo mismo.
//
// Reglas:
//   1. Una vuelta que ya arrancó no se mueve: de ahí sale cuándo y dónde queda
//      libre su conductor.
//   2. Que nadie espere y que ninguna salida llegue tarde: se busca el reparto
//      con menos minutos de espera (llegadas) y de atraso (salidas) en total.
//   3. Cambiar de conductor una vuelta que ya tenía uno cuesta: solo se propone
//      si ahorra más de lo que incomoda (cfg.costoCambio).
//   4. El carro de apoyo se paga por vuelta: entra solo si ahorra de verdad.
//   5. Sin conductor es lo peor: se prefiere una espera larga a nadie.
(function (root) {
  'use strict';

  const DEF = {
    ventanaMin: 180,     // se reparte lo que arranca en las próximas 3 h…
    atrasMin: 45,        // …y lo pendiente que debió arrancar hace 45 min o menos
    turnJmc: 6,          // min entre dejar una salida en JMC (salidas) y estar en llegadas para recoger
    turnCasa: 2,         // min tras la última entrega (o tras dejar en JMC) antes de arrancar para otro lado
    sinPosicion: 20,     // min a cualquier parte de quien no se sabe dónde está
    gpsFrescoSeg: 900,   // un punto de GPS vale 15 min
    kmh: 30, curva: 1.4, // sin dato medido: km × 1,4 a 30 km/h (la cuenta del tablero)
    trafico: 1.05,
    esperaMax: 15,       // espera a partir de la cual se avisa
    horizonte: 30,       // min antes de que salga la gente en que el servidor reparte
    costoSin: 120,       // una vuelta sin conductor «cuesta» como 2 h de espera
    costoCambio: 8,      // cambiarle el conductor a una salida que ya lo tenía
    costoCambioLle: 4,   // …a una llegada
    costoApoyo: 12,      // darle una vuelta al carro de apoyo
    toleraSal: 3,        // min que una salida puede arrancar tarde sin contarse
    sinMarcarMin: 20,    // vuelta CON conductor que debió arrancar hace 20+ min y nadie marcó: se da por andando
    propuestaMin: 10,    // min que debe ahorrar un cambio para proponerlo desde el servidor
    alertaAntes: 15,     // el servidor avisa a los jefes una llegada en apuros estos min ANTES de repartirla
  };

  const R = 6371;
  function km(a, b) {
    if (!a || !b || a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
    const p = Math.PI / 180, dLa = (b.lat - a.lat) * p, dLo = (b.lng - a.lng) * p;
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * p) * Math.cos(b.lat * p) * Math.sin(dLo / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const num = (x) => (x == null || x === '' || isNaN(Number(x)) ? null : Number(x));
  const ms = (x) => (x == null ? null : (typeof x === 'number' ? x : Date.parse(x)));

  function hm(t, tz) {
    if (t == null) return '--';
    const d = new Date(t + (tz == null ? -5 : tz) * 3600000);
    const h = d.getUTCHours(), m = d.getUTCMinutes();
    return h + ':' + (m < 10 ? '0' : '') + m;
  }

  // La foto de la base, pasada a minutos desde «ahora».
  function leer(foto, cfg) {
    const ahora = ms(foto.ahora) || Date.now();
    const rel = (x) => (ms(x) == null ? null : (ms(x) - ahora) / 60000);
    const vueltas = (foto.vueltas || []).map((v) => ({
      ra: v.ra, tipo: v.tipo === 'lle' ? 'lle' : 'sal', dp: v.dp || null,
      delegada: !!v.delegada, pool: !!v.pool, jefe: !!v.jefe, cedida: !!v.cedida,
      estado: v.estado || 'pendiente',
      t0: rel(v.t0 != null ? v.t0 : v.inicio), inicio: rel(v.inicio), limite: rel(v.limite), finEst: rel(v.fin_est),
      dur: Math.max(1, num(v.dur) == null ? 25 : num(v.dur)),
      jmcIni: num(v.jmc_ini), finJmc: num(v.fin_jmc),
      ini: v.ini || {}, fin: v.fin || {},
      pax: num(v.pax) || 1, quien: v.quien || '', zona: v.zona || '', vuelo: v.vuelo || null,
      raw: v,
    }));
    const conductores = (foto.conductores || []).map((c) => ({
      dp: c.dp, nombre: c.nombre || 'Conductor', corto: c.corto || (c.nombre || 'Conductor').split(' ')[0],
      turno: !!c.turno, apoyo: !!c.apoyo, cupo: num(c.cupo) || 4, placa: c.placa || null,
      hasta: rel(c.hasta), desde: rel(c.desde),
      gps: c.gps && c.gps.lat != null ? { lat: Number(c.gps.lat), lng: Number(c.gps.lng), seg: num(c.gps.seg) || 0, air: !!c.gps.air } : null,
      raw: c,
    }));
    return { ahora, aeropuerto: foto.aeropuerto || { lat: 6.1715, lng: -75.427 }, vueltas, conductores, cfg };
  }

  function manejo(a, b, cfg, aire) {
    const k = km(a, b);
    if (k == null) return 15;                                   // sin coordenadas: un tramo prudente, nunca cero
    return Math.max(2, k * cfg.curva / cfg.kmh * 60) * cfg.trafico * (aire ? (cfg.factorJmc || 1) : 1);
  }

  // Dónde y cuándo queda libre un conductor con lo que YA tiene andando.
  function arranque(M, c) {
    const cfg = M.cfg;
    const suyas = M.vueltas.filter((v) => v.dp === c.dp && !v.delegada);
    const curso = suyas.filter((v) => v.estado === 'curso').sort((a, b) => (b.finEst == null ? 0 : b.finEst) - (a.finEst == null ? 0 : a.finEst))[0];
    if (curso) {
      const fin = Math.max(curso.finEst == null ? curso.dur : curso.finEst, 1);
      return { t: fin + cfg.turnCasa, pos: curso.fin, air: !!curso.fin.air, de: curso, modo: 'curso', fin };
    }
    if (c.gps && c.gps.seg <= cfg.gpsFrescoSeg) return { t: 0, pos: c.gps, air: c.gps.air, de: null, modo: 'gps' };
    const hecha = suyas.filter((v) => v.estado === 'hecha' && v.finEst != null && v.finEst > -90).sort((a, b) => b.finEst - a.finEst)[0];
    if (hecha) return { t: 0, pos: hecha.fin, air: !!hecha.fin.air, de: hecha, modo: 'hecha' };
    return { t: 0, pos: null, air: false, de: null, modo: 'nada' };
  }

  // Minutos de manejo desde donde está (o queda) hasta donde EMPIEZA la vuelta.
  function tramo(M, desde, v) {
    const cfg = M.cfg, A = M.aeropuerto;
    if (desde.modo === 'nada') return cfg.sinPosicion;
    // Viene de dejar una salida arriba, en salidas: bajar a llegadas y encontrarse toma unos minutos.
    if (desde.air && v.ini.air) return (desde.de && desde.de.tipo === 'sal' && (desde.modo === 'curso' || desde.modo === 'plan')) ? Math.max(0, cfg.turnJmc - cfg.turnCasa) : 0;
    if (desde.air) return v.jmcIni != null ? v.jmcIni : manejo(A, v.ini, cfg, true);
    if (v.ini.air) return (desde.de && desde.modo !== 'gps' && desde.de.finJmc != null) ? desde.de.finJmc : manejo(desde.pos, A, cfg, true);
    const directo = manejo(desde.pos, v.ini, cfg, false);
    return directo;
  }
  function aJmc(M, desde) {
    if (desde.modo === 'nada') return M.cfg.sinPosicion;
    if (desde.air) return 0;
    return (desde.de && desde.modo !== 'gps' && desde.de.finJmc != null) ? desde.de.finJmc : manejo(desde.pos, M.aeropuerto, M.cfg, true);
  }

  // Lo que pasa con una vuelta si el conductor llega a su inicio en el minuto `llega`.
  function paso(M, v, llega) {
    const cfg = M.cfg;
    if (v.tipo === 'lle') {
      const recoge = Math.max(llega, v.t0), espera = Math.max(0, llega - v.t0);
      const fin = recoge + v.dur;
      return { llega, inicio: recoge, fin, espera, tarde: 0, tardeJmc: 0,
        costo: espera + Math.max(0, espera - 15) + 2 * Math.max(0, espera - 30) };
    }
    const tarde0 = Math.max(0, llega - v.t0), tarde = tarde0 <= cfg.toleraSal ? 0 : tarde0;
    const inicio = Math.max(llega, v.t0), fin = inicio + v.dur;
    const tardeJmc = v.limite == null ? 0 : Math.max(0, fin - v.limite);
    return { llega, inicio, fin, espera: 0, tarde, tardeJmc, costo: 2 * tarde + 10 * tardeJmc };
  }

  // La cadena de un conductor: sus vueltas pendientes, una tras otra.
  function recorrer(M, c, orden, ini) {
    let st = ini, costo = 0; const pasos = [];
    for (const v of orden) {
      let llega = st.t + tramo(M, st, v);
      // Sin ubicación al día (el GPS solo marca con una vuelta en curso): a la vuelta que
      // YA era suya se supone que llega a tiempo —iba para allá—; a una ajena, no.
      // Si se sabe dónde y cuándo terminó la anterior, a tiempo solo si le daba el tiempo.
      if (st === ini && v.dp === c.dp) {
        if (st.modo === 'nada') llega = Math.max(st.t, Math.min(llega, v.t0));
        else if (st.modo === 'hecha' && st.de && st.de.finEst != null) llega = Math.max(st.de.finEst + M.cfg.turnCasa + (llega - st.t), Math.min(llega, v.t0));
      }
      const p = paso(M, v, llega);
      p.ra = v.ra; p.dp = c.dp; pasos.push(p); costo += p.costo;
      st = { t: p.fin + M.cfg.turnCasa, pos: v.fin, air: !!v.fin.air, de: v, modo: 'plan' };
    }
    return { pasos, costo, fin: st };
  }
  // En orden de hora; dos vueltas a menos de 45 min una de otra se prueban también
  // al revés (una llegada y una salida a la misma hora: primero la que menos daña).
  function cadena(M, c, lista, ini) {
    const orden = lista.slice().sort((a, b) => a.t0 - b.t0 || (a.ra < b.ra ? -1 : 1));
    let mejor = recorrer(M, c, orden, ini);
    for (let pasada = 0; pasada < orden.length; pasada++) {
      let cambio = false;
      for (let i = 0; i + 1 < orden.length; i++) {
        if (Math.abs(orden[i].t0 - orden[i + 1].t0) >= 45) continue;
        const alt = orden.slice(); alt[i] = orden[i + 1]; alt[i + 1] = orden[i];
        const r = recorrer(M, c, alt, ini);
        if (r.costo < mejor.costo - 0.01) { mejor = r; orden.splice(0, orden.length, ...alt); cambio = true; }
      }
      if (!cambio) break;
    }
    return mejor;
  }

  function puede(M, c, v) {
    if (v.pax > c.cupo) return false;
    if (c.hasta != null && v.t0 > c.hasta) return false;       // ya se acabó su turno
    if (c.desde != null && v.t0 < c.desde - 15) return false;  // todavía no entra
    return c.activo;
  }

  // Costo total de un reparto (Map ra → dp|null) y el detalle por vuelta.
  function evaluar(M, asig) {
    const cfg = M.cfg; let total = 0; const det = new Map();
    for (const c of M.conductores) {
      const lista = M.movibles.filter((v) => asig.get(v.ra) === c.dp);
      if (!lista.length) continue;
      const r = cadena(M, c, lista, c.ini);
      total += r.costo + (c.apoyo ? cfg.costoApoyo * lista.length : 0);
      r.pasos.forEach((p) => det.set(p.ra, p));
    }
    for (const v of M.movibles) {
      const dp = asig.get(v.ra);
      if (!dp) { total += cfg.costoSin; continue; }
      if (v.dp && dp !== v.dp) total += v.tipo === 'lle' ? cfg.costoCambioLle : cfg.costoCambio;
    }
    return { total, det };
  }

  function preparar(foto, opts) {
    const cfg = Object.assign({}, DEF, (foto && foto.cfg) || {}, opts || {});
    const M = leer(foto || {}, cfg);
    // Lección del detector de cadena (27-oct): una vuelta con conductor que ya debió
    // arrancar y nadie marcó casi siempre SÍ se está haciendo (hay quien no marca).
    // No se usa para inferir atrasos ni se propone cambiarla: se cuenta como andando
    // a su hora. Una SIN conductor sigue pendiente: ahí sí hay gente esperando.
    M.vueltas.forEach((v) => {
      if (v.estado === 'pendiente' && v.dp && !v.delegada && v.t0 != null && v.t0 < -cfg.sinMarcarMin) {
        v.estado = 'curso'; v.sinMarcar = true; v.finEst = v.t0 + v.dur;
      }
    });
    M.conductores.forEach((c) => { c.ini = arranque(M, c); });
    // En el reparto entran las pendientes de la ventana que no están delegadas.
    M.movibles = M.vueltas.filter((v) => v.estado === 'pendiente' && !v.delegada && v.t0 != null && v.t0 >= -cfg.atrasMin && v.t0 <= cfg.ventanaMin);
    const conAlgo = new Set(M.vueltas.filter((v) => v.dp && !v.delegada && (v.estado === 'curso' || (v.estado === 'pendiente' && v.t0 != null && v.t0 >= -cfg.atrasMin && v.t0 <= cfg.ventanaMin))).map((v) => v.dp));
    M.conductores.forEach((c) => { c.activo = c.turno || c.apoyo || c.desde != null || conAlgo.has(c.dp); });
    return M;
  }

  // Búsqueda: parte de un reparto y prueba mover una vuelta a otro conductor o
  // intercambiar dos, hasta que nada mejore. `fijas` = vueltas que no se tocan.
  function mejorar(M, asig0, fijas) {
    const asig = new Map(asig0); let mejor = evaluar(M, asig).total;
    const libres = M.movibles.filter((v) => !fijas || !fijas.has(v.ra));
    for (let vuelta = 0; vuelta < 60; vuelta++) {
      let jug = null;
      for (const v of libres) {
        const de = asig.get(v.ra);
        for (const c of M.conductores) {
          if (c.dp === de || !puede(M, c, v)) continue;
          asig.set(v.ra, c.dp); const t = evaluar(M, asig).total; asig.set(v.ra, de);
          if (t < mejor - 0.01 && (!jug || t < jug.t)) jug = { t, hacer: [[v.ra, c.dp]] };
        }
      }
      for (let i = 0; i < libres.length; i++) for (let j = i + 1; j < libres.length; j++) {
        const a = libres[i], b = libres[j], da = asig.get(a.ra), db = asig.get(b.ra);
        if (da === db || !da || !db) continue;
        const ca = M.porDp.get(da), cb = M.porDp.get(db);
        if (!ca || !cb || !puede(M, cb, a) || !puede(M, ca, b)) continue;
        asig.set(a.ra, db); asig.set(b.ra, da); const t = evaluar(M, asig).total; asig.set(a.ra, da); asig.set(b.ra, db);
        if (t < mejor - 0.01 && (!jug || t < jug.t)) jug = { t, hacer: [[a.ra, db], [b.ra, da]] };
      }
      if (!jug) break;
      jug.hacer.forEach(([ra, dp]) => asig.set(ra, dp)); mejor = jug.t;
    }
    return asig;
  }

  function textoConductor(M, c) {
    const i = c.ini, tz = M.cfg.tz;
    const h = (min) => hm(M.ahora + min * 60000, tz);
    if (i.modo === 'curso') {
      const v = i.de;
      if (v.sinMarcar) return (v.tipo === 'sal' ? 'Salida de ' : 'Llegada de ') + h(v.t0) + ' sin marcar · se cuenta libre ~' + h(i.fin);
      return v.tipo === 'sal'
        ? 'Lleva la salida de ' + h(v.t0) + ' · llega a JMC ~' + h(i.fin)
        : 'Entrega la llegada de ' + h(v.inicio != null ? v.inicio : v.t0) + ' · libre ~' + h(i.fin) + (v.zona ? ' en ' + v.zona.split('→').pop().trim() : '');
    }
    // Lo que sigue manda sobre «libre»: si su próxima vuelta es ya, va para allá.
    const sig = (M.movibles || []).filter((v) => v.dp === c.dp).sort((a, b) => a.t0 - b.t0)[0];
    if (sig && sig.t0 <= 45) {
      const cual = (sig.tipo === 'sal' ? 'la salida de ' : 'la llegada de ') + h(sig.t0) + (sig.quien ? ' (' + sig.quien + ')' : '');
      if (sig.tipo === 'lle' && i.air) return 'En JMC · espera ' + cual;
      if (i.modo !== 'nada' || c.turno) return 'Va por ' + cual;
    }
    if (i.modo === 'gps') return i.air ? 'Libre en JMC' : 'Libre · a ' + Math.round(aJmc(M, i)) + ' min de JMC';
    if (i.modo === 'hecha') return i.air ? 'Terminó en JMC a las ' + h(i.de.finEst) : 'Terminó a las ' + h(i.de.finEst) + (i.de.zona ? ' en ' + i.de.zona.split('→').pop().trim() : '');
    return c.turno ? 'En turno · sin ubicación' : (c.desde != null ? 'Entra a las ' + h(c.desde) : 'Sin turno abierto');
  }

  // EL PLAN. Devuelve el reparto de hoy tal como está, el propuesto y la diferencia.
  function planear(foto, opts) {
    const M = preparar(foto, opts), cfg = M.cfg, tz = cfg.tz;
    M.porDp = new Map(M.conductores.map((c) => [c.dp, c]));
    const h = (min) => hm(M.ahora + min * 60000, tz), abs = (min) => M.ahora + min * 60000;
    const nom = (dp) => (M.porDp.get(dp) ? M.porDp.get(dp).corto : 'otro conductor');

    const actual = new Map(M.movibles.map((v) => [v.ra, v.dp && M.porDp.has(v.dp) ? v.dp : null]));
    const evA = evaluar(M, actual);
    const fijas = opts && opts.soloSinConductor ? new Set(M.movibles.filter((v) => actual.get(v.ra)).map((v) => v.ra)) : null;
    const prop = mejorar(M, actual, fijas);
    const evP = evaluar(M, prop);

    const vueltas = M.movibles.map((v) => {
      const a = evA.det.get(v.ra) || null, p = evP.det.get(v.ra) || null, dpA = actual.get(v.ra), dpP = prop.get(v.ra);
      return {
        ra: v.ra, tipo: v.tipo, quien: v.quien, zona: v.zona, vuelo: v.vuelo, pax: v.pax, t0: abs(v.t0), hora: h(v.t0),
        enMin: Math.round(v.t0), pool: v.pool, jefe: v.jefe, cedida: v.cedida,
        actual: dpA, propuesto: dpP, cambia: dpA !== dpP,
        hoy: a && { llega: abs(a.llega), hora: h(a.llega), espera: Math.round(a.espera), tarde: Math.round(a.tarde), tardeJmc: Math.round(a.tardeJmc), fin: abs(a.fin) },
        plan: p && { llega: abs(p.llega), hora: h(p.llega), espera: Math.round(p.espera), tarde: Math.round(p.tarde), tardeJmc: Math.round(p.tardeJmc), fin: abs(p.fin) },
      };
    }).sort((a, b) => a.t0 - b.t0);
    const porRa = new Map(vueltas.map((x) => [x.ra, x]));

    // Los cambios, con su porqué.
    const cambios = vueltas.filter((x) => x.cambia && x.propuesto).map((x) => {
      const P = nom(x.propuesto), A = x.actual ? nom(x.actual) : null, quien = x.quien || (x.tipo === 'lle' ? 'la llegada' : 'la salida');
      let porque;
      if (x.tipo === 'lle') {
        const lleP = x.plan.espera > 0 ? P + ' llega a JMC ' + x.plan.hora + ' (esperan ' + x.plan.espera + ' min)' : P + ' ya está en JMC a esa hora: no esperan';
        porque = A ? 'Con ' + A + ' esperarían ' + x.hoy.espera + ' min (llega ' + x.hoy.hora + '). ' + lleP + '.' : lleP + '.';
      } else if (!A) {
        porque = x.plan.tarde > 0 ? P + ' es quien llega primero: ' + x.plan.hora + ' (' + x.plan.tarde + ' min tarde).' : P + ' alcanza: llega a la primera casa ' + x.plan.hora + '.';
      } else if (x.hoy.tarde > x.plan.tarde + 3) {
        porque = 'Con ' + A + ' arrancaría ' + x.hoy.tarde + ' min tarde (llega ' + x.hoy.hora + '). ' + P + (x.plan.tarde > 0 ? ' llega ' + x.plan.tarde + ' min tarde.' : ' llega a tiempo.');
      } else {
        const libera = vueltas.find((y) => y.cambia && y.propuesto === x.actual && y.ra !== x.ra);
        porque = libera ? 'Para que ' + A + ' pueda ' + (libera.tipo === 'lle' ? 'recoger a ' : 'llevar a ') + (libera.quien || 'la otra vuelta') + ' (' + libera.hora + '). ' + P + (x.plan.tarde > 0 ? ' llega ' + x.plan.tarde + ' min tarde.' : ' llega a tiempo.')
          : P + ' queda mejor ubicado para esta vuelta.';
      }
      if (x.tipo === 'sal' && x.plan.tardeJmc > 0) porque += ' Llegaría a JMC ' + x.plan.tardeJmc + ' min después de la presentación.';
      const antes = x.hoy ? x.hoy.espera + x.hoy.tarde : null, despues = x.plan.espera + x.plan.tarde;
      return { ra: x.ra, tipo: x.tipo, hora: x.hora, quien, de: x.actual, a: x.propuesto, deNombre: A, aNombre: P, porque,
        gana: antes == null ? null : antes - despues, espera: x.plan.espera, tarde: x.plan.tarde };
    });

    // Se agrupan los cambios que dependen entre sí (comparten conductor): una
    // propuesta se aplica entera o no se aplica.
    const grupo = new Map(); const raiz = (k) => { while (grupo.get(k) !== k) k = grupo.get(k); return k; };
    const unir = (a, b) => { if (!grupo.has(a)) grupo.set(a, a); if (!grupo.has(b)) grupo.set(b, b); grupo.set(raiz(a), raiz(b)); };
    cambios.forEach((c) => { unir(c.a, c.a); if (c.de) unir(c.de, c.a); });
    const propuestas = [];
    cambios.forEach((c) => {
      const k = raiz(c.a); let p = propuestas.find((q) => q.k === k);
      if (!p) { p = { k, cambios: [], conductores: [] }; propuestas.push(p); }
      p.cambios.push(c);
    });
    propuestas.forEach((p) => {
      const dps = new Set(); p.cambios.forEach((c) => { dps.add(c.a); if (c.de) dps.add(c.de); });
      p.conductores = [...dps];
      const afect = vueltas.filter((x) => dps.has(x.actual) || dps.has(x.propuesto));
      let antes = 0, despues = 0, sinA = 0;
      afect.forEach((x) => { if (x.hoy) antes += x.hoy.espera + x.hoy.tarde; else if (!x.actual) sinA++; if (x.plan) despues += x.plan.espera + x.plan.tarde; });
      p.ahorra = Math.round(antes - despues); p.cubre = sinA;
      p.id = p.cambios.map((c) => c.ra + '>' + c.a).sort().join('|');
      // Al re-publicar el día las vueltas cambian de id: para no avisar dos veces lo mismo, la clave va por gente y hora.
      p.clave = p.cambios.map((c) => c.tipo + ' ' + c.hora + ' ' + c.quien + '>' + c.a).sort().join('|');
      const pri = p.cambios.slice().sort((a, b) => (b.gana == null ? 999 : b.gana) - (a.gana == null ? 999 : a.gana))[0];
      p.titulo = p.cambios.length === 1
        ? (pri.deNombre ? 'Pasar a ' + pri.aNombre + ' la ' : pri.aNombre + ' para la ') + (pri.tipo === 'lle' ? 'llegada' : 'salida') + ' de ' + pri.hora
        : pri.aNombre + ' para la ' + (pri.tipo === 'lle' ? 'llegada' : 'salida') + ' de ' + pri.hora + ' y ' + (p.cambios.length - 1) + (p.cambios.length === 2 ? ' cambio más' : ' cambios más');
      p.resumen = p.cubre && p.ahorra <= 0 ? (p.cubre === 1 ? 'Deja con conductor una vuelta que no tenía' : 'Deja con conductor ' + p.cubre + ' vueltas que no tenían')
        : p.ahorra > 0 ? 'Ahorra ' + p.ahorra + ' min de espera' + (p.cubre ? ' y cubre ' + p.cubre + ' sin conductor' : '') : 'Mismo tiempo, mejor repartido';
      delete p.k;
    });
    propuestas.sort((a, b) => (b.cubre - a.cubre) || (b.ahorra - a.ahorra));

    // Riesgos del reparto tal como está hoy (lo que el jefe debería mirar).
    // ¿Y SI…? Lo que queda mal aun con el mejor reparto (nadie la cubre, esperan de más o
    // una salida llega tarde): qué pasaría dándosela a cada uno de los otros, con lo que le
    // cuesta al resto. No lo decide el sistema: se le muestra al jefe para que escoja.
    const mal = (p, tipo) => !p || (tipo === 'lle' ? p.espera > cfg.esperaMax : (p.tarde > 0 || p.tardeJmc > 0));
    const dano = (p, tipo) => (!p ? 999 : tipo === 'lle' ? p.espera : p.tarde + p.tardeJmc);
    const cual = (o) => (o.tipo === 'lle' ? 'la llegada de ' : 'la salida de ') + h(o.t0) + (o.quien ? ' (' + o.quien + ')' : '');
    function opcionesDe(v, x) {
      const out = [];
      for (const c of M.conductores) {
        if (!c.activo || c.dp === x.propuesto || !puede(M, c, v)) continue;
        const forzada = new Map(prop); forzada.set(v.ra, c.dp);
        const alt = mejorar(M, forzada, new Set([v.ra])), ev = evaluar(M, alt), p = ev.det.get(v.ra);
        if (!p) continue;
        if (dano(evP.det.get(v.ra), v.tipo) - dano(p, v.tipo) < 5) continue;      // no mejora esta vuelta: no es opción
        const efectos = [];
        M.movibles.forEach((o) => {
          if (o.ra === v.ra) return;
          const a0 = evP.det.get(o.ra), a1 = ev.det.get(o.ra), d0 = prop.get(o.ra), d1 = alt.get(o.ra);
          const peor = dano(a1, o.tipo) - dano(a0, o.tipo) > 3;
          if (d0 === d1 && !peor) return;
          let t = cual(o);
          if (!d1) t += ' queda sin conductor';
          else {
            if (d0 !== d1) t += ' pasa a ' + nom(d1);
            if (peor && o.tipo === 'lle') t += (d0 !== d1 ? ' y' : '') + ' espera ' + Math.round(a1.espera) + ' min';
            else if (peor) t += (d0 !== d1 ? ', que' : '') + (a1.tarde > 0 ? ' arranca ' + Math.round(a1.tarde) + ' min tarde' : ' arranca a tiempo')
              + (a1.tardeJmc > 0 ? ' y llega a JMC ' + Math.round(a1.tardeJmc) + ' min después de la presentación' : '');
          }
          efectos.push({ ra: o.ra, tipo: o.tipo, hora: h(o.t0), quien: o.quien, de: d0, a: d1, peor, sin: !d1,
            espera: a1 ? Math.round(a1.espera) : null, tarde: a1 ? Math.round(a1.tarde) : null, tardeJmc: a1 ? Math.round(a1.tardeJmc) : null, texto: t });
        });
        const danina = efectos.some((e) => e.peor || e.sin);
        // Lo que hay que mover para dejarlo así (contra lo de hoy), sin arrastrar otras propuestas que no dependen de esta.
        const mover = [{ ra: v.ra, a: c.dp }];
        M.movibles.forEach((o) => { if (o.ra !== v.ra && alt.get(o.ra) && alt.get(o.ra) !== prop.get(o.ra) && alt.get(o.ra) !== actual.get(o.ra)) mover.push({ ra: o.ra, a: alt.get(o.ra) }); });
        const esta = v.tipo === 'lle'
          ? (p.espera > 0 ? 'esperan ' + Math.round(p.espera) + ' min (llega a JMC ' + h(p.llega) + ')' : 'no esperan')
          : (p.tarde > 0 ? 'llega ' + Math.round(p.tarde) + ' min tarde' : 'llega a tiempo') + (p.tardeJmc > 0 ? ' y a JMC ' + Math.round(p.tardeJmc) + ' min después de la presentación' : '');
        out.push({ dp: c.dp, nombre: c.corto, hora: h(p.llega), espera: Math.round(p.espera), tarde: Math.round(p.tarde), tardeJmc: Math.round(p.tardeJmc),
          efectos, danina, cambios: mover,
          texto: 'Con ' + c.corto + ' ' + esta + '.' + (efectos.length ? ' A cambio: ' + efectos.map((e) => e.texto).join('; ') + '.' : ' Nadie más se afecta.') });
      }
      return out.sort((a, b) => (a.danina - b.danina) || ((a.espera + a.tarde + a.tardeJmc) - (b.espera + b.tarde + b.tardeJmc))).slice(0, 2);
    }
    const apuros = [];
    if (!(opts && (opts.soloSinConductor || opts.sinOpciones))) {
      vueltas.forEach((x) => {
        const v = M.movibles.find((m) => m.ra === x.ra), p = evP.det.get(x.ra);
        if (!mal(p, x.tipo)) return;
        const P = x.propuesto ? nom(x.propuesto) : null, quien = x.quien || (x.tipo === 'lle' ? 'la llegada de ' + x.hora : 'la salida de ' + x.hora);
        const texto = !P ? (x.tipo === 'lle' ? 'Llegada' : 'Salida') + ' de ' + x.hora + (x.quien ? ' · ' + x.quien : '') + ': ningún conductor la alcanza'
          : x.tipo === 'lle' ? quien + ' (' + x.hora + '): el que llega primero es ' + P + ', a las ' + x.plan.hora + ' — esperarían ' + x.plan.espera + ' min'
          : quien + ' (' + x.hora + '): ' + P + (x.plan.tarde > 0 ? ' llega ' + x.plan.tarde + ' min tarde' : ' llega a tiempo')
            + (x.plan.tardeJmc > 0 ? ' y a JMC ' + x.plan.tardeJmc + ' min después de la presentación' : '');
        x.opciones = opcionesDe(v, x);
        apuros.push({ ra: x.ra, tipo: x.tipo, hora: x.hora, quien: x.quien, enMin: x.enMin, dp: x.propuesto, nombre: P, actual: x.actual,
          espera: x.plan ? x.plan.espera : null, tarde: x.plan ? x.plan.tarde : null, tardeJmc: x.plan ? x.plan.tardeJmc : null,
          texto, opciones: x.opciones, clave: x.tipo + ' ' + x.hora + ' ' + x.quien });
      });
    }

    const riesgos = vueltas.filter((x) => x.hoy && (x.hoy.espera > cfg.esperaMax || x.hoy.tarde > 0 || x.hoy.tardeJmc > 0)).map((x) => ({
      ra: x.ra, tipo: x.tipo, hora: x.hora, quien: x.quien, dp: x.actual, nombre: nom(x.actual),
      espera: x.hoy.espera, tarde: x.hoy.tarde, tardeJmc: x.hoy.tardeJmc, llega: x.hoy.hora,
      texto: x.tipo === 'lle' ? nom(x.actual) + ' llega a JMC ' + x.hoy.hora + ': ' + (x.quien || 'la llegada de ' + x.hora) + ' esperaría ' + x.hoy.espera + ' min'
        : nom(x.actual) + (x.hoy.tarde > 0 ? ' llega ' + x.hoy.tarde + ' min tarde a la salida de ' : ' llega justo a la salida de ') + x.hora + (x.quien ? ' (' + x.quien + ')' : '')
          + (x.hoy.tardeJmc > 0 ? ' · a JMC ' + x.hoy.tardeJmc + ' min después de la presentación' : ''),
    }));
    const sin = vueltas.filter((x) => !x.actual);

    // Cuándo está cada uno en JMC la próxima vez: si lleva o va a llevar una salida
    // en la próxima hora, cuando la deje; si va por una llegada, cuando llegue por
    // ella; si no, de donde está.
    const conductores = M.conductores.filter((c) => c.activo).map((c) => {
      const sig = vueltas.filter((x) => x.actual === c.dp)[0] || null;
      let j = c.ini.t + aJmc(M, c.ini);
      if (c.ini.modo !== 'curso' && sig && sig.hoy && sig.enMin <= 60) j = ((sig.tipo === 'sal' ? sig.hoy.fin : sig.hoy.llega) - M.ahora) / 60000;
      return { dp: c.dp, nombre: c.nombre, corto: c.corto, placa: c.placa, apoyo: c.apoyo, turno: c.turno,
        modo: c.ini.modo, enJmc: c.ini.modo !== 'curso' && c.ini.modo !== 'nada' && c.ini.air, texto: textoConductor(M, c),
        libre: abs(c.ini.t), libreHora: h(c.ini.t), jmc: abs(j), jmcHora: h(j), jmcMin: Math.round(j),
        siguiente: sig && { ra: sig.ra, tipo: sig.tipo, hora: sig.hora, quien: sig.quien },
        carga: vueltas.filter((x) => x.actual === c.dp).length };
    }).sort((a, b) => a.jmc - b.jmc);

    const suma = (ev) => { let e = 0, t = 0; ev.det.forEach((p) => { e += p.espera; t += p.tarde; }); return { espera: Math.round(e), tarde: Math.round(t) }; };
    return { ahora: M.ahora, conductores, vueltas, porRa, cambios, propuestas, riesgos, apuros, sinConductor: sin,
      resumen: { hoy: suma(evA), plan: suma(evP), sin: sin.length, cambios: cambios.length } };
  }

  // Para el SERVIDOR: qué llegadas sin conductor repartir ahora. No toca a quien
  // ya tiene conductor; lo que se ganaría moviendo a otros sale como propuesta.
  function despachar(foto, opts) {
    const cfg = Object.assign({}, DEF, (foto && foto.cfg) || {}, opts || {});
    const firme = planear(foto, Object.assign({}, opts, { soloSinConductor: true }));
    const asignar = [], avisos = [];
    // Se reparte dentro del horizonte; el aviso de «necesita apoyo» sale un rato ANTES
    // (alertaAntes), para que un jefe alcance a delegar o mandar el apoyo.
    firme.vueltas.filter((x) => x.tipo === 'lle' && !x.actual && x.pool && x.enMin <= cfg.horizonte + cfg.alertaAntes).forEach((x) => {
      if (!x.propuesto) { avisos.push({ ra: x.ra, tipo: 'sin_carro', sale: x.t0, espera: null, nombre: null }); return; }
      if (x.enMin <= cfg.horizonte) asignar.push({ ra: x.ra, dp: x.propuesto, recoge: Math.max(x.plan.llega, x.t0), sale: x.t0, espera: x.plan.espera });
      if (x.plan.espera > cfg.esperaMax) avisos.push({ ra: x.ra, tipo: 'espera_larga', sale: x.t0, espera: x.plan.espera,
        nombre: (firme.conductores.find((c) => c.dp === x.propuesto) || {}).corto || null });
    });
    // Lo que se ganaría moviendo también a los que ya tienen vuelta: se compara
    // contra lo que queda después de repartir sin mover a nadie.
    const foto2 = Object.assign({}, foto, { vueltas: (foto.vueltas || []).map((v) => {
      const x = firme.porRa.get(v.ra);
      return x && !x.actual && x.propuesto ? Object.assign({}, v, { dp: x.propuesto }) : v;
    }) });
    const libre = planear(foto2, opts);
    const propuestas = libre.propuestas.filter((p) => p.ahorra >= cfg.propuestaMin);
    // Con «el sistema aplica los cambios» encendido: el mejor reparto de una vez
    // (la llegada va directo a quien llega primero y la otra vuelta cambia de manos).
    const todo = planear(foto, opts), auto = { asignar: [], mover: [] };
    // El aviso lleva las opciones con su costo (o el cambio que lo evita), no solo el problema.
    avisos.forEach((a) => {
      const ap = todo.apuros.find((y) => y.ra === a.ra);
      const pr = todo.propuestas.find((q) => q.cambios.length > 1 && q.cambios.some((c) => c.ra === a.ra));
      a.detalle = ap ? (ap.opciones.length ? ap.opciones.map((o) => o.texto).join(' ') : (a.tipo === 'sin_carro' ? '' : 'Ningún otro conductor llega antes.'))
        : pr ? 'Se evita con un cambio: ' + pr.cambios.map((c) => c.porque).join(' ') : '';
    });
    const enJuego = new Set();
    todo.propuestas.forEach((p) => {
      const urge = p.cambios.some((c) => { const x = todo.porRa.get(c.ra); return x.tipo === 'lle' && !x.actual && x.pool && x.enMin <= cfg.horizonte; });
      const vale = propuestas.some((q) => q.cambios.some((c) => p.cambios.some((d) => d.ra === c.ra)));
      if (urge || vale) p.cambios.forEach((c) => enJuego.add(c.ra));
    });
    todo.vueltas.filter((x) => enJuego.has(x.ra) && x.propuesto).forEach((x) => {
      if (!x.actual) { if (x.tipo === 'lle' && x.pool && x.enMin <= cfg.horizonte) auto.asignar.push({ ra: x.ra, dp: x.propuesto, recoge: Math.max(x.plan.llega, x.t0), sale: x.t0, espera: x.plan.espera }); }
      else auto.mover.push({ ra: x.ra, de: x.actual, a: x.propuesto, porque: (todo.cambios.find((c) => c.ra === x.ra) || {}).porque || '' });
    });
    // Lo que no entró en ningún cambio se reparte como en `firme`.
    asignar.forEach((a) => { if (!auto.asignar.some((b) => b.ra === a.ra) && !enJuego.has(a.ra)) auto.asignar.push(a); });
    return { asignar, avisos, propuestas, auto, plan: firme };

  }

  // Para el CONDUCTOR: qué puede tomar ahora y si es quien llega primero.
  function paraMi(foto, miDp, opts) {
    const M = preparar(foto, opts), cfg = M.cfg;
    M.porDp = new Map(M.conductores.map((c) => [c.dp, c]));
    const yo = M.porDp.get(miDp); if (!yo) return { lista: [], yo: null };
    const abs = (min) => M.ahora + min * 60000, h = (min) => hm(abs(min), cfg.tz);
    const actual = new Map(M.movibles.map((v) => [v.ra, v.dp && M.porDp.has(v.dp) ? v.dp : null]));
    const evA = evaluar(M, actual);
    const plan = planear(foto, opts);
    const lista = [];
    M.movibles.forEach((v) => {
      if (v.dp === miDp || v.pax > yo.cupo) return;
      const x = plan.porRa.get(v.ra);
      const recomendada = !!x && x.propuesto === miDp;
      // Lo mío que el plan le pasaría a otro si tomo esta.
      const prop = recomendada ? plan.propuestas.find((q) => q.cambios.some((k) => k.ra === v.ra)) : null;
      const libera = prop ? prop.cambios.filter((k) => k.de === miDp).map((k) => ({ ra: k.ra, tipo: k.tipo, hora: k.hora, quien: k.quien, a: k.a, aNombre: k.aNombre })) : [];
      const con = new Map(actual); con.set(v.ra, miDp);
      const ev = evaluar(M, con), p = ev.det.get(v.ra), a = evA.det.get(v.ra) || null;
      // ¿Tomarla me hace llegar tarde a algo mío?
      let choca = null;
      M.movibles.filter((w) => w.dp === miDp).forEach((w) => {
        const antes = evA.det.get(w.ra), des = ev.det.get(w.ra);
        if (des && antes && (des.tarde + des.espera) - (antes.tarde + antes.espera) > 4 && !choca) choca = { ra: w.ra, hora: h(w.t0), tipo: w.tipo, quien: w.quien, tarde: Math.round((des.tarde + des.espera) - (antes.tarde + antes.espera)),
          // minutos después de la presentación con que llegaría a JMC esa salida mía (0 = alcanza)
          tardeJmc: Math.round(Math.max(0, (des.tardeJmc || 0) - (antes.tardeJmc || 0))) };
      });
      // ¿A quién se la da el plan, si no es a mí?
      const mejorOtro = x && x.propuesto && x.propuesto !== miDp && x.plan
        ? { dp: x.propuesto, nombre: (M.porDp.get(x.propuesto) || {}).corto || 'otro conductor', hora: x.plan.hora } : null;
      const miMetrica = p.espera + p.tarde, suMetrica = a ? a.espera + a.tarde : null;
      lista.push({
        ra: v.ra, tipo: v.tipo, hora: h(v.t0), t0: abs(v.t0), enMin: Math.round(v.t0), quien: v.quien, zona: v.zona, vuelo: v.vuelo, pax: v.pax,
        de: v.dp, deNombre: v.dp ? (M.porDp.get(v.dp) ? M.porDp.get(v.dp).corto : 'otro') : null, cedida: v.cedida, pool: v.pool,
        yoLlego: abs(p.llega), yoHora: h(p.llega), espera: Math.round(p.espera), tarde: Math.round(p.tarde),
        hoyEspera: a ? Math.round(a.espera) : null, hoyTarde: a ? Math.round(a.tarde) : null, hoyHora: a ? h(a.llega) : null,
        // «primero» = el reparto me la da a mí: soy quien menos hace esperar contando lo de todos.
        primero: recomendada, recomendada, libera,
        gana: suMetrica == null ? null : Math.round(suMetrica - miMetrica),
        otro: mejorOtro && { nombre: mejorOtro.nombre, hora: mejorOtro.hora },
        choca, alcanza: miMetrica <= (v.tipo === 'lle' ? cfg.esperaMax : 0),
        tomableDesde: v.raw && v.raw.tomable_desde ? ms(v.raw.tomable_desde) : null,
      });
    });
    lista.sort((a, b) => a.t0 - b.t0);
    return { lista, yo: { dp: yo.dp, texto: textoConductor(M, yo), jmcHora: h(yo.ini.t + aJmc(M, yo.ini)) } };
  }

  const api = { DEF, planear, despachar, paraMi, hm, _preparar: preparar, _evaluar: evaluar };
  root.RendioReparto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
