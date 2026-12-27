// admin-whatsapp.js — El plan del día, en el formato de WhatsApp del jefe.
//
// POR QUÉ EXISTE. Julián (jefe de operación) recibe y devuelve la programación
// de rutas en texto plano de WhatsApp. El formato está escrito en
// rendio-backend/scripts/planes-jefe/FORMATO.md y el backend ya lo escribe
// (rendio-backend/scripts/plan-a-whatsapp.mjs, a partir del JSON de
// plan-del-dia.mjs). Esto hace lo mismo desde la pantalla de Asignación: lo que
// está en el tablero, tal cual, listo para pegar en el chat. Transcribir la
// pantalla a mano es justo lo que no tiene que pasar.
//
// CONTRATO (window.RendioWhatsApp):
//   · texto({ carros })  → string con el plan cargado en Asignación, o '' si no
//                          hay plan. `carros: true` antepone «[R01] » a la primera
//                          línea de cada vuelta (= plan-a-whatsapp.mjs --carros).
//   · abrir({dia, fuente}) → la hoja «PreRuta» (0192): el borrador automático del día
//                          y/o lo que hay en el tablero, en texto EDITABLE, con
//                          «Copiar», «Abrir WhatsApp» y «Pasar al tablero». Sin
//                          nada que mostrar, dice por qué.
//   · cerrar()
//   · plan()             → el plan con la MISMA forma del JSON de plan-del-dia.mjs
//                          (null si no hay). La prueba se lo pasa al generador
//                          del backend para comprobar que los dos dicen lo mismo.
//   · formatear(plan, { carros }) → el texto de un plan con esa forma.
//
// DE DÓNDE LEE. Del estado en memoria de admin-rutas.js (`rt`, ámbito global
// compartido), nunca de la BD:
//   rt.day, rt.cars[].id, rt.aux{id → n, zona, dl, type, vuelo, hotel, tierra},
//   rt.lanes[] (id, car, vuelta, type, start), rt.order[lane.id] (las paradas EN
//   ORDEN), rt.pool (sin rutear), rt.AIRPORT_BUFFER y rt.diaLentoNombre /
//   esDiaLento / HOLIDAY_SHIFT.
//   La hora de cada parada y el «deben estar» NO se recalculan aquí: salen de
//   rtCarCompute(), la misma función que pinta el tablero (stops[].eta y
//   hardDL), y se arman con la misma receta de plan-del-dia.mjs. Si el solver
//   cambia, el mensaje cambia con él: el papel dice lo mismo que la pantalla.
//
// EL HOTEL (0121, 25-oct-2026). Hasta hoy `hotel` en el tablero era la
// PERNOCTA (duerme fuera), no el destino, y por eso aquí no se escribía —Julián
// ya lo había cazado: "no sé por qué puso que iba a hotel, Juan Martínez
// LLEGA"—. Ahora el tripulante dice si va DE RESERVA y dónde (Río Verde, Movich
// o Aero), y eso sí se escribe como él: la llegada desde el hotel «(Hotel
// Movich)», la de reserva en el aeropuerto «(Aero R)», y la salida al hotel en
// el renglón del deadline: «Debe estar 11:20 (Hotel Movich)» si van todos, o
// «Deben estar 11:20 y Hotel Movich» si el carro pasa primero por JMC. Sin el
// dato de la reserva (lo que manda el generador del backend) queda la regla
// de antes: `hotel` sin vuelo → «(Aero R)».
//
// Botón: #rt-waBtn en la barra de Asignación (index.html). La v2 de esa
// pantalla llama RendioWhatsApp.abrir() desde el suyo.
(function () {
  'use strict';

  // ════════════════════════════════════════════════════════════════════
  // FORMATO — port fiel de rendio-backend/scripts/plan-a-whatsapp.mjs.
  // Los porqués de cada regla están allá, con fecha y caso; aquí solo lo
  // indispensable. Si se cambia una regla, se cambia en los dos lados
  // (_smoke-whatsapp-dom.mjs compara la salida de ambos).
  // ════════════════════════════════════════════════════════════════════
  const rwaMin = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + m; };
  // De reserva (0121): el lugar ({name, hotel}) o null.
  const rwaRes = (q) => (q && q.reserva && typeof Api !== 'undefined' && Api && typeof Api.reservePlace === 'function' ? Api.reservePlace(q.reserva) : null);
  // Hora como la escribe él: 3:10, no 03:10. Envuelve en 24 h (un «deben estar»
  // de las 00:05 menos el colchón es 23:55, no "-1:55").
  const rwaHM = (t) => { const x = ((t % 1440) + 1440) % 1440; return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
  // Recogida: múltiplo de 5 hacia ABAJO, la misma hora que muestra y publica el
  // tablero (rtCita en admin-rutas.js; el porqué está allá).
  const rwaSuave = (hm) => rwaHM(Math.floor(rwaMin(hm) / 5) * 5);
  // La hora de un suelto: en una salida la recogida estimada, redonda como las
  // demás; en una llegada (o sin estimación) la hora tal cual.
  const rwaHoraSuelto = (v) => (v.eta ? rwaSuave(v.eta) : rwaCrudo(v.dl));
  // Hora exacta (vuelos, sin carro): solo se le quita el cero de la izquierda.
  const rwaCrudo = (hm) => `${Number(String(hm).split(':')[0]) % 24}:${String(hm).split(':')[1]}`;
  // «Deben estar» = presentación − colchón del aeropuerto, hacia ABAJO a múltiplo
  // de 5 (Julián, 17-ago: "presentación 15:55, el vehículo por más tardar debe
  // llegar 15:45").
  const rwaDeben = (hm, colchon) => rwaHM(Math.floor((rwaMin(hm) - colchon) / 5) * 5);

  // La sigla de la aerolínea: el jefe siempre escribe AV/JA/P5.
  //   1xxx · 2xxx · 8xxx · 9xxx → AV · 5xxx → JA · 7xxx → P5 · 2-3 dígitos → AV
  // «Reserva» / «No aplica» no son vuelos (null). «J6» es como la tripulación
  // teclea JetSmart: se escribe JA.
  function rwaSigla(v) {
    if (!v) return 'Aero';
    const s = String(v).trim();
    if (/^[a-z]/i.test(s)) {
      if (/^reserva/i.test(s) || /^n\s*\/?\s*a$|^no\s*aplica/i.test(s) || /^ningun/i.test(s)) return null;
      const j6 = s.replace(/\s+/g, '').match(/^j6\s*(\d{4})$/i);
      if (j6) return 'JA' + j6[1];
      return s.toUpperCase().replace(/\s+/g, '');
    }
    const n = s.replace(/^0+(?=\d)/, '');
    if (!/^\d{2,4}$/.test(n)) return n;
    if (n.length <= 3) return 'AV' + n;
    return (n[0] === '7' ? 'P5' : n[0] === '5' ? 'JA' : 'AV') + n;
  }

  // "Erika, Jolene y Juanita" — el nombre tal como lo escribió la persona; solo
  // se limpian los espacios de más.
  const rwaLimpio = (n) => String(n == null ? '' : n).replace(/\s+/g, ' ').trim();
  const rwaListar = (ns0) => {
    const ns = ns0.map(rwaLimpio);
    return ns.length === 1 ? ns[0] : ns.slice(0, -1).join(', ') + ' y ' + ns[ns.length - 1];
  };

  // Orden del mensaje: la PRIMERA hora que va a leer quien lo recibe (en una
  // llegada, el vuelo más temprano; en una salida, la primera recogida; un
  // suelto, la hora que se imprime).
  const rwaOrden = (v) => v.sinCarro ? rwaMin(v.tipo === 'lle' ? v.dl : (v.eta || v.dl))
    : v.tipo === 'lle'
      ? Math.min(...v.paradas.flatMap((p) => p.personas.map((q) => rwaMin(q.dl))))
      : rwaMin(v.paradas[0].eta);

  function rwaFormatear(plan, opts) {
    if (!plan) return '';
    const conCarro = !!(opts && opts.carros);
    const L = [];
    // Los que no caben van DENTRO del itinerario, en la hora que les toca, con
    // el paréntesis que pidió él ("que nos ponga un paréntesis de que quizás no
    // haya carro").
    const sueltos = (plan.sinRutear || []).map((s) => Object.assign({}, s, { sinCarro: true }));
    const bloques = [...(plan.vueltas || []), ...sueltos].sort((a, b) => rwaOrden(a) - rwaOrden(b));
    const nCarros = (plan.carros || []).length;

    L.push(`Programación ${plan.dia} · ${plan.traslados} traslados (${plan.salidas} salidas + ${plan.llegadas} llegadas) · ${nCarros} carros`);
    if (plan.diaLento) L.push(plan.diaLentoShift
      ? `${plan.diaLento} — se recoge ${plan.diaLentoShift} min más tarde de lo normal`
      : `${plan.diaLento} — programado como día normal (falta definir cuánto más tarde sacarlos)`);
    L.push('');

    // Madrugada (20-oct-2026): lo que arranca antes del corte (02:00) es el cierre
    // del turno PM del día anterior; él lo escribe al final de ESE día. Aquí vive
    // en el plan de hoy, así que va primero pero con su rótulo, para que no se
    // lea como la primera vuelta del día. Sin corte en el plan, como siempre.
    const corte = plan.corteMadrugada;
    const esMad = (v) => corte != null && (v.sinCarro ? rwaOrden(v) : rwaMin(v.sale)) < corte;
    const hayMad = bloques.some(esMad), hayDia = bloques.some((v) => !esMad(v));
    if (hayMad) L.push(`— Madrugada: cierre del turno PM del ${plan.diaAnterior || 'día anterior'} —`, '');
    let rotuloDia = !hayMad || !hayDia;
    for (const v of bloques) {
      if (!rotuloDia && !esMad(v)) { L.push(`— ${plan.diaNombre || 'El día'} desde las ${rwaCrudo(rtToHM(corte))} —`, ''); rotuloDia = true; }
      const etiqueta = conCarro ? `[${v.carro}] ` : '';
      if (v.sinCarro) {
        // Salida: la hora de RECOGIDA estimada (eta), no la presentación.
        L.push(`${rwaHoraSuelto(v)} ${v.n} (${v.zona}) (QUIZÁS NO HAYA CARRO)`);
        L.push('');
        continue;
      }
      if (v.tipo === 'lle') {
        // LLEGADA: una línea por VUELO (hora de aterrizaje + número); los del
        // mismo vuelo y la misma hora van juntos. Los de reserva: «(Hotel X)» si
        // se recogen en el hotel, «(Aero R)» si en el aeropuerto (0121).
        const porVuelo = new Map();
        for (const p of v.paradas) for (const q of p.personas) {
          const sg = q.vuelo ? rwaSigla(q.vuelo) : null;
          const R = rwaRes(q);
          const donde = R ? (R.hotel ? R.name : 'Aero R') : (sg || (q.hotel ? 'Aero R' : 'Aero'));
          const k = `${q.dl}|${donde}`;
          if (!porVuelo.has(k)) porVuelo.set(k, { hora: q.dl, vuelo: donde, gente: [] });
          porVuelo.get(k).gente.push(q.n);
        }
        let primera = true;
        for (const { hora, vuelo, gente } of [...porVuelo.values()].sort((a, b) => rwaMin(a.hora) - rwaMin(b.hora))) {
          L.push(`${etiqueta && primera ? etiqueta : ''}${rwaCrudo(hora)} ${rwaListar(gente)} (${vuelo})`);
          primera = false;
        }
      } else {
        // SALIDA: una línea por parada con la hora de recogida, y el deadline.
        let primera = true;
        let pax = 0;
        for (const p of v.paradas) {
          const gente = p.personas.map((q) => q.n);
          pax += gente.length;
          L.push(`${etiqueta && primera ? etiqueta : ''}${rwaSuave(p.eta)} ${rwaListar(gente)} (${p.zona})`);
          primera = false;
        }
        const colchon = plan.ajustes && plan.ajustes.colchonAeropuerto != null ? plan.ajustes.colchonAeropuerto : 10;
        // Al hotel (0121): todos al mismo → «(Hotel X)»; alguno → «y Hotel X».
        const hs = v.paradas.flatMap((p) => p.personas).map(rwaRes);
        const H = hs.length && hs.every((P) => P && P.hotel && P.name === hs[0].name) ? hs[0] : null;
        const h1 = H ? null : hs.find((P) => P && P.hotel);
        L.push(`${pax > 1 ? 'Deben' : 'Debe'} estar ${rwaDeben(v.presentacion, colchon)}${H ? ` (${H.name})` : (h1 ? ` y ${h1.name}` : '')}`);
      }
      L.push('');
    }

    if (plan.sinRutear && plan.sinRutear.length) {
      L.push(`(${plan.sinRutear.length} marcados "quizás no haya carro" — con ${nCarros} carros no alcanzan)`);
    }
    // Los que el generador del formulario no pudo programar (el tablero no los
    // produce, pero el formato es el mismo y se respeta entero).
    const pendientes = [];
    if (plan.faltaPin && plan.faltaPin.length) pendientes.push(`Sin programar, nos falta la coordenada de la casa: ${plan.faltaPin.join(' · ')}`);
    if (plan.sinCasa && plan.sinCasa.length) pendientes.push(`Sin programar, no sabemos dónde vive: ${plan.sinCasa.join(' · ')}`);
    if (plan.ambiguos && plan.ambiguos.length) pendientes.push(`Sin programar, no sabemos quién es (el nombre empata con dos personas): ${plan.ambiguos.join(' · ')}`);
    if (plan.habituales && plan.habituales.length) pendientes.push(`Suelen ir y hoy el formulario no los trae — ¿van?: ${plan.habituales.join(' · ')}`);
    if (pendientes.length) { L.push(''); pendientes.forEach((l) => L.push(l)); }
    return L.join('\n').replace(/\s+$/, '');
  }

  // ════════════════════════════════════════════════════════════════════
  // LECTURA DEL TABLERO — `rt` de admin-rutas.js → plan con la forma del JSON
  // de plan-del-dia.mjs (misma receta, línea por línea).
  // ════════════════════════════════════════════════════════════════════
  const rwaHay = () => typeof rt !== 'undefined' && rt && typeof rtCarCompute === 'function'
    && typeof rtStopKey === 'function' && typeof rtToHM === 'function' && typeof rtToMin === 'function';

  function rwaVuelta(l) {
    const c = rtCarCompute(l.id);
    const paradas = [];
    c.stops.forEach((s) => {
      const a = rt.aux[s.id];
      if (!a) return;
      const ult = paradas[paradas.length - 1];
      const k = rtStopKey(s.id);
      const p = { n: a.n, dl: a.dl, vuelo: a.vuelo || '', hotel: !!a.hotel, tierra: !!a.tierra, reserva: a.reserva || null };
      // Los de la misma portería son UNA parada: "Sofía y José (Cámbulo)".
      if (ult && ult.key === k) { ult.personas.push(p); return; }
      paradas.push({ key: k, zona: a.zona, eta: rtToHM(s.eta), personas: [p] });
    });
    // Las vueltas que nacen vacías (rtLoad) o armadas a mano no traen `type`:
    // rtCarCompute las trata como salida, y aquí también.
    const tipo = l.type === 'lle' ? 'lle' : 'sal';
    return {
      id: l.id, carro: l.car, vuelta: l.vuelta, tipo, sale: l.start || '00:00',
      presentacion: tipo === 'sal' && c.hardDL != null && isFinite(c.hardDL) ? rtToHM(c.hardDL) : null,
      paradas,
    };
  }

  // Hora de recogida ESTIMADA de alguien sin carro, con el mismo modelo de las
  // vueltas (como plan-desde-formulario.mjs). Sin esto el renglón llevaba la
  // presentación: "puso a Jolene a las 15:04 de recogida, y a esa hora tiene
  // que estar en el aeropuerto" (Julián, 18-ago).
  function rwaEtaSuelto(a, id) {
    if (a.type !== 'sal') return null;
    try {
      const { dur, hastaUltima } = rtTripParts([id], null);
      const llegar = rtToMin(a.dl) - (Number(rt.AIRPORT_BUFFER) || 10);
      return rtToHM(Math.max(0, llegar - rtDurProg([id], llegar, dur, hastaUltima)));
    } catch (_) { return null; }
  }

  // → { plan, motivo, sinRutear, hotel, total }
  //   motivo: null | 'sin-tablero' | 'sin-carros' | 'sin-traslados' | 'sin-armar' | 'error'
  function rwaLeer() {
    if (!rwaHay()) return { plan: null, motivo: 'sin-tablero', sinRutear: [], hotel: [], total: 0 };
    const aux = rt.aux || {};
    const ids = Object.keys(aux);
    const hotel = ids.filter((id) => aux[id] && aux[id].hotel).map((id) => rwaLimpio(aux[id].n));
    if (!ids.length) {
      return { plan: null, motivo: rt.emptyReason === 'vehiculos' ? 'sin-carros' : 'sin-traslados', sinRutear: [], hotel, total: 0 };
    }
    const order = rt.order || {};
    const conParadas = (rt.lanes || []).filter((l) => (order[l.id] || []).length);
    // Nadie en ningún carro = el plan no está armado. Imprimir a todos con
    // «QUIZÁS NO HAYA CARRO» diría que faltan carros cuando lo que falta es
    // pulsar Optimizar.
    if (!conParadas.length) return { plan: null, motivo: 'sin-armar', sinRutear: [], hotel, total: ids.length };
    try {
      const vueltas = conParadas.map(rwaVuelta).filter((v) => v.paradas.length)
        .sort((a, b) => rtToMin(a.sale) - rtToMin(b.sale));
      // Sin rutear = todo el que no va en un carro, en el orden del pool. Se mira
      // contra las vueltas y no solo contra rt.pool: que alguien se caiga del
      // mensaje en silencio es peor que dejarlo sin carro.
      const enCarro = new Set(conParadas.flatMap((l) => order[l.id]));
      const pool = [];
      (rt.pool || []).concat(ids).forEach((id) => {
        if (aux[id] && !enCarro.has(id) && !pool.includes(id)) pool.push(id);
      });
      const sinRutear = pool.map((id) => {
        const a = aux[id];
        return { n: a.n, zona: a.zona, dl: a.dl, eta: rwaEtaSuelto(a, id), tipo: a.type === 'lle' ? 'lle' : 'sal' };
      });
      const salidas = ids.filter((id) => aux[id].type !== 'lle').length;
      const plan = {
        dia: rt.day || '',
        // Para rotular la madrugada (cierre del turno PM del día anterior).
        corteMadrugada: typeof rtCut === 'function' ? rtCut() : null,
        diaAnterior: typeof rtDiaAnterior === 'function' ? rtDiaAnterior() : null,
        diaNombre: rwaDiaNombre(rt.day),
        traslados: ids.length, salidas, llegadas: ids.length - salidas,
        carros: (rt.cars || []).map((c) => ({ id: c.id, cupo: c.capacity || rt.CAP })),
        ajustes: { colchonAeropuerto: rt.AIRPORT_BUFFER != null ? Number(rt.AIRPORT_BUFFER) : 10 },
        diaLento: rt.diaLentoNombre || null,
        diaLentoShift: rt.esDiaLento ? (Number(rt.HOLIDAY_SHIFT) || 0) : 0,
        vueltas, sinRutear,
      };
      return { plan, motivo: null, sinRutear, hotel, total: ids.length };
    } catch (e) {
      return { plan: null, motivo: 'error', error: (e && e.message) || String(e), sinRutear: [], hotel, total: ids.length };
    }
  }

  function rwaDiaNombre(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
    if (!m) return null;
    return ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  }
  const rwaTexto = (opts) => { const r = rwaLeer(); return r.plan ? rwaFormatear(r.plan, opts) : ''; };

  // ════════════════════════════════════════════════════════════════════
  // MODAL
  // ════════════════════════════════════════════════════════════════════
  // Ícono monocromo (burbuja + auricular), dibujado aquí: sin logo de marca.
  const RWA_ICONO = '<svg class="rwa-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M3.5 20.5l1.2-4.3A8.4 8.4 0 1 1 8 19.4z"/>'
    + '<path fill="currentColor" stroke="none" d="M9.1 7.6c.3-.3.8-.3 1 .1l.9 1.6c.2.3.1.7-.1 1l-.6.6c.6 1.3 1.6 2.3 2.9 2.9l.6-.6c.3-.2.7-.3 1-.1l1.6.9c.4.2.4.7.1 1l-.7.7c-.6.6-1.5.8-2.3.5-2.4-.9-4.3-2.8-5.2-5.2-.3-.8-.1-1.7.5-2.3z"/></svg>';
  const RWA_X = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const RWA_COPIA = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
  const RWA_MAX_LISTA = 6;   // «lista corta» de sin rutear; el resto, «y N más»

  const rwaEsc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const rwaFecha = (iso) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return '';
    try {
      const s = new Date(iso + 'T12:00:00Z').toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
      return s.charAt(0).toUpperCase() + s.slice(1);
    } catch (_) { return iso; }
  };
  const RWA_MOTIVO = {
    'sin-tablero': 'La pantalla de Asignación todavía no ha cargado el día. Ábrela y vuelve a intentarlo.',
    'sin-carros': 'No hay vehículos en la flota: sin carros no hay vueltas que mandar.',
    'sin-traslados': 'No hay traslados cargados en Asignación para este día.',
    'error': 'No se pudo leer el tablero. Recarga la pantalla de Asignación y vuelve a intentarlo.',
  };

  let rwaFocoPrevio = null, rwaTimer = null;

  function rwaMontar() {
    let ovl = document.getElementById('rwa-ovl');
    if (ovl) return ovl;
    ovl = document.createElement('div');
    ovl.id = 'rwa-ovl';
    ovl.className = 'rwa-ovl';
    ovl.innerHTML = `<div class="rwa-box" role="dialog" aria-modal="true" aria-labelledby="rwa-titulo">
      <div class="rwa-h">
        <span class="rwa-hic">${RWA_ICONO}</span>
        <div class="rwa-ht"><b id="rwa-titulo">PreRuta</b><span id="rwa-sub"></span></div>
        <button type="button" class="rwa-x" data-rwa-cerrar aria-label="Cerrar" title="Cerrar">${RWA_X}</button>
      </div>
      <div class="rwa-seg" id="rwa-seg" role="group" aria-label="Qué texto ver" hidden></div>
      <div class="rwa-b" id="rwa-cuerpo"></div>
      <div class="rwa-f">
        <label class="rwa-chk" id="rwa-chkWrap"><input type="checkbox" id="rwa-carros"> Marcar el carro de cada vuelta</label>
        <button type="button" class="rwa-link" id="rwa-sinAvisos" hidden>Quitar los avisos ⚠</button>
        <button type="button" class="rwa-link" id="rwa-restablecer" hidden>Deshacer mis cambios</button>
        <span class="rwa-ok" id="rwa-ok" role="status" aria-live="polite"></span>
        <button type="button" class="rwa-btn ghost" id="rwa-tablero" hidden>Pasar al tablero</button>
        <button type="button" class="rwa-btn ghost" id="rwa-copiar">${RWA_COPIA}Copiar</button>
        <a class="rwa-btn wa" id="rwa-wa" target="_blank" rel="noopener noreferrer">${RWA_ICONO}Abrir WhatsApp</a>
      </div>
    </div>`;
    document.body.appendChild(ovl);
    ovl.addEventListener('click', (e) => {
      if (e.target === ovl || e.target.closest('[data-rwa-cerrar]')) { rwaCerrar(); return; }
      if (e.target.closest('#rwa-copiar')) { rwaAccionCopiar(); return; }
      const seg = e.target.closest('[data-rwa-fuente]');
      if (seg) { rwaFuente = seg.getAttribute('data-rwa-fuente'); rwaPintar(); return; }
      if (e.target.closest('#rwa-sinAvisos')) { rwaQuitarAvisos(); return; }
      if (e.target.closest('#rwa-restablecer')) { if (rwaVista) delete rwaEditado[rwaVista.llave]; rwaPintar(); return; }
      if (e.target.closest('#rwa-tablero')) { rwaPasarAlTablero(); return; }
      const wa = e.target.closest('#rwa-wa');
      if (wa && wa.getAttribute('aria-disabled') === 'true') e.preventDefault();
    });
    ovl.addEventListener('change', (e) => { if (e.target && e.target.id === 'rwa-carros') rwaPintar(); });
    // 0192: el texto se puede cambiar; lo cambiado se recuerda mientras no cambie el original.
    ovl.addEventListener('input', (e) => { if (e.target && e.target.id === 'rwa-ta') rwaAlEscribir(); });
    // Escape cierra; Tab no se escapa del modal.
    ovl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); rwaCerrar(); return; }
      if (e.key !== 'Tab') return;
      const f = [...ovl.querySelectorAll('button:not([disabled]), a[href], input, textarea')].filter((x) => !x.closest('[hidden]'));
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    });
    return ovl;
  }

  function rwaListaSinRutear(lista) {
    const orden = lista.map((s) => Object.assign({}, s, { sinCarro: true })).sort((a, b) => rwaOrden(a) - rwaOrden(b));
    const filas = orden.slice(0, RWA_MAX_LISTA).map((s) =>
      `<li><span class="rwa-hr">${rwaEsc(rwaHoraSuelto(s))}</span>${rwaEsc(rwaLimpio(s.n))} <span class="rwa-z">(${rwaEsc(s.zona)}) · ${s.tipo === 'lle' ? 'llegada' : 'salida'}</span></li>`).join('');
    const resto = orden.length > RWA_MAX_LISTA ? `<li class="rwa-mas">y ${orden.length - RWA_MAX_LISTA} más</li>` : '';
    return `<div class="rwa-nota warn" id="rwa-sinRutear"><b>${orden.length} sin carro.</b> Van en el mensaje con «QUIZÁS NO HAYA CARRO»: revísalos antes de mandar.<ul>${filas}${resto}</ul></div>`;
  }

  // ════════════════════════════════════════════════════════════════════
  // PRERUTA (0192, 3-dic-2026) — el borrador que el optimizador arma solo
  // ════════════════════════════════════════════════════════════════════
  // Harold: «en este botón, también el borrador en formato WhatsApp para que
  // Julián pueda editarlo si quiere; cambiar el nombre y poner PreRuta». El
  // servidor corre el optimizador a las 7:45, 8:15, 9:00 y 11:00 p. m. con los
  // pedidos de mañana y guarda el texto (route_prerutas). Aquí se muestra el
  // último, se puede cambiar, copiar, mandar a WhatsApp o pasar al tablero por
  // «Pegar la ruta» (el mismo camino de siempre: nada entra al tablero solo).
  // Lo que ya hacía este botón —el texto de lo que hay en el tablero— sigue
  // aquí: con los dos a la mano, se elige arriba cuál ver.
  const rwaPre = { dia: null, filas: null, cargando: false };
  let rwaFuente = null;          // 'pre' | 'tab' (null = la que toque)
  let rwaDiaPedido = null;       // el día que trae el aviso (#/rutas?preruta=AAAA-MM-DD)
  let rwaVista = null;           // lo que está pintado: { fuente, llave, original }
  const rwaEditado = {};         // llave → { original, texto } como lo dejó el jefe
  const rwaDiaTablero = () => ((typeof rt !== 'undefined' && rt && rt.day) || null);
  const rwaDia = () => rwaDiaPedido || rwaDiaTablero();
  // 26-dic: con la pantalla en lista (admin-asignacion-lista.js) va a la derecha y dice «lista», no «tablero».
  const rwaEnLista = () => { const m = window.RendioAsignacionLista; return !!(m && m.activa()); };
  const rwaHora12 = (hm) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || '')); if (!m) return '';
    const h = +m[1]; return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'a. m.' : 'p. m.'}`;
  };
  function rwaHoraFila(f) {
    const deSlot = rwaHora12(f && f.slot);
    if (deSlot) return deSlot;
    try { return rwaHora12(new Date(f.created_at).toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' })); } catch (_) { return ''; }
  }
  const rwaFilas = () => (rwaPre.dia === rwaDia() && Array.isArray(rwaPre.filas) ? rwaPre.filas : []);
  const rwaBorrador = () => rwaFilas().find((f) => f.estado === 'ok' && f.texto) || null;
  const rwaYaPublicado = () => { const f = rwaFilas()[0]; return !!(f && f.estado === 'publicado'); };
  async function rwaCargarPre() {
    const dia = rwaDia();
    if (!dia || typeof Api === 'undefined' || !Api || typeof Api.listPrerutas !== 'function') return;
    rwaPre.cargando = dia;
    let filas = null;
    try { filas = await Api.listPrerutas(dia); } catch (_) { filas = null; }
    if (rwaPre.cargando !== dia) return;       // pidieron otro día mientras tanto
    rwaPre.cargando = false; rwaPre.dia = dia; rwaPre.filas = Array.isArray(filas) ? filas : [];
    const ovl = document.getElementById('rwa-ovl');
    if (ovl && ovl.classList.contains('show')) rwaPintar();
  }
  function rwaResumenPre(f) {
    const r = (f && f.resumen) || {}, n = (x) => Number(x) || 0, out = [];
    if (n(r.pedidos)) out.push(`${n(r.pedidos)} pedido${n(r.pedidos) === 1 ? '' : 's'}`);
    if (n(r.vueltas)) out.push(`${n(r.vueltas)} vuelta${n(r.vueltas) === 1 ? '' : 's'}`);
    if (n(r.sinCarro)) out.push(`${n(r.sinCarro)} sin carro libre`);
    return out.join(' · ');
  }
  const RWA_RE_AVISO = /^\s*⚠/;
  const rwaTexto0 = () => { const ta = document.getElementById('rwa-ta'); return ta ? ta.value : ''; };
  // Lo que cambia con cada tecla: el enlace de WhatsApp y los botones (el textarea no se repinta).
  function rwaSincronizar() {
    const ovl = document.getElementById('rwa-ovl'); if (!ovl) return;
    const txt = rwaTexto0(), copiar = ovl.querySelector('#rwa-copiar'), wa = ovl.querySelector('#rwa-wa');
    const editado = !!(rwaVista && rwaEditado[rwaVista.llave] && rwaEditado[rwaVista.llave].texto !== rwaVista.original);
    copiar.disabled = !txt;
    if (txt) { wa.setAttribute('href', 'https://wa.me/?text=' + encodeURIComponent(txt)); wa.removeAttribute('aria-disabled'); wa.classList.remove('off'); }
    else { wa.removeAttribute('href'); wa.setAttribute('aria-disabled', 'true'); wa.classList.add('off'); }
    ovl.querySelector('#rwa-sinAvisos').hidden = !txt.split('\n').some((l) => RWA_RE_AVISO.test(l));
    ovl.querySelector('#rwa-restablecer').hidden = !editado;
    const J = window.RendioRutaJulian;
    ovl.querySelector('#rwa-tablero').hidden = !(txt && rwaVista && rwaVista.fuente === 'pre' && rwaDia() === rwaDiaTablero() && J && typeof J.abrir === 'function');
  }
  function rwaAlEscribir() {
    if (!rwaVista) return;
    const txt = rwaTexto0();
    if (txt === rwaVista.original) delete rwaEditado[rwaVista.llave];
    else rwaEditado[rwaVista.llave] = { original: rwaVista.original, texto: txt };
    rwaSincronizar();
  }
  function rwaQuitarAvisos() {
    const ta = document.getElementById('rwa-ta'); if (!ta) return;
    ta.value = ta.value.split('\n').filter((l) => !RWA_RE_AVISO.test(l)).join('\n');
    rwaAlEscribir();
    rwaAviso('Avisos quitados del texto', true);
  }
  // «Pasar al tablero»: el texto (como lo dejó) queda en «Pegar la ruta» de ese día y se
  // abre esa hoja. De ahí en adelante es lo de siempre: leer, revisar y pasar.
  function rwaPasarAlTablero() {
    const dia = rwaDia(), txt = rwaTexto0(), J = window.RendioRutaJulian;
    if (!dia || !txt || !J || typeof J.abrir !== 'function') return;
    try { localStorage.setItem('rendio.rutaJulian.' + dia, txt); } catch (_) { rwaAviso('No se pudo pasar: copia el texto y pégalo en «Pegar la ruta».', false); return; }
    rwaCerrar();
    try { J.abrir(); } catch (e) { /* la hoja avisa */ }
    // En la lista el texto ya lo leyó aquí: se pasa derecho a revisar los nombres.
    if (rwaEnLista()) { const b = document.querySelector('#rv2-sheet [data-rj="leer"]'); if (b) b.click(); }
  }

  function rwaPintar() {
    const ovl = rwaMontar();
    const dia = rwaDia();
    const enTablero = !rwaDiaPedido;   // sin día pedido se habla del tablero (aunque todavía no tenga día)
    const conCarro = !!(ovl.querySelector('#rwa-carros') || {}).checked;
    const r = enTablero ? rwaLeer() : { plan: null, motivo: 'otro-dia', sinRutear: [], hotel: [], total: 0 };
    const txtTab = r.plan ? rwaFormatear(r.plan, { carros: conCarro }) : '';
    const pre = rwaBorrador();
    // Cuál se ve: la que eligió; si no, lo del tablero cuando ya hay plan y, si no, el borrador.
    let fuente = rwaFuente;
    if ((fuente === 'pre' && !pre) || (fuente === 'tab' && !txtTab)) fuente = null;
    if (!fuente) fuente = txtTab ? 'tab' : (pre ? 'pre' : 'tab');
    const cuerpo = ovl.querySelector('#rwa-cuerpo');
    const sub = ovl.querySelector('#rwa-sub');
    const seg = ovl.querySelector('#rwa-seg');
    ovl.querySelector('#rwa-chkWrap').hidden = !(fuente === 'tab' && txtTab);
    rwaAviso('');
    { const l = rwaEnLista(); ovl.querySelector('#rwa-tablero').textContent = l ? 'Pasar a la lista' : 'Pasar al tablero'; ovl.querySelector('#rwa-chkWrap').lastChild.textContent = l ? ' Marcar el carro' : ' Marcar el carro de cada vuelta'; ovl.querySelector('#rwa-sinAvisos').textContent = l ? 'Quitar avisos ⚠' : 'Quitar los avisos ⚠'; }

    seg.hidden = !(pre && txtTab);
    seg.innerHTML = seg.hidden ? '' : [['pre', rwaEnLista() ? `Borrador ${rwaHoraFila(pre)}` : `Borrador de las ${rwaHoraFila(pre)}`], ['tab', rwaEnLista() ? 'Lo de la lista' : 'Lo del tablero']]
      .map(([k, t]) => `<button type="button" class="rwa-segb${fuente === k ? ' on' : ''}" data-rwa-fuente="${k}" aria-pressed="${fuente === k}">${rwaEsc(t)}</button>`).join('');

    const original = fuente === 'pre' ? pre.texto : txtTab;
    if (!original) {
      const buscando = rwaPre.cargando && rwaPre.cargando === dia;
      const motivo = buscando ? 'Buscando el borrador de este día…'
        : !enTablero ? (rwaYaPublicado() ? 'Este día ya está publicado: no se arman borradores.' : 'Todavía no hay borrador automático para este día. Se arma solo a las 7:45, 8:15, 9:00 y 11:00 p. m. de la víspera.')
          : r.motivo === 'sin-armar'
            ? `Hay ${r.total} traslado${r.total === 1 ? '' : 's'} pero todavía no van en ningún carro. Pulsa «Optimizar» (o arrástralos a los carros) y vuelve a abrir esto.`
            : (RWA_MOTIVO[r.motivo] || RWA_MOTIVO['sin-traslados']);
      sub.textContent = rwaFecha(dia || '');
      cuerpo.innerHTML = `<div class="rwa-vacio" id="rwa-vacio"><b>${buscando ? 'Un momento' : 'No hay plan para copiar'}</b><p>${rwaEsc(motivo)}</p></div>`;
      rwaVista = null;
      rwaSincronizar();
      return;
    }

    const notas = [];
    if (fuente === 'pre') {
      const res = rwaResumenPre(pre);
      sub.textContent = [rwaFecha(dia), `borrador de las ${rwaHoraFila(pre)}`].filter(Boolean).join(' · ');
      if (rwaEnLista()) {
        const hay = typeof rt !== 'undefined' && rt.lanes ? rt.lanes.filter((l) => (rt.order[l.id] || []).length).length : 0;
        if (enTablero && !rwaYaPublicado()) notas.push(`<div class="rwa-nota al-nt" id="rwa-preNota">${hay ? `Ya hay ${hay} ${hay === 1 ? 'vuelta' : 'vueltas'} en la lista. ` : ''}La lista no cambia hasta que la pases, y nadie se entera hasta que publiques.</div>`);
      } else notas.push(`<div class="rwa-nota" id="rwa-preNota"><b>Borrador de las ${rwaEsc(rwaHoraFila(pre))}</b>${res ? ' · ' + rwaEsc(res) : ''}. Lo armó el optimizador con los pedidos que había a esa hora. Puedes cambiarlo aquí antes de copiarlo${enTablero ? ' o de pasarlo al tablero' : ''}: el tablero no se toca solo.</div>`);
      if (rwaYaPublicado()) notas.push('<div class="rwa-nota warn" id="rwa-prePub"><b>Este día ya está publicado.</b> No se arman más borradores; este es el último que quedó.</div>');
      else if (!enTablero) notas.push('<div class="rwa-nota" id="rwa-preOtro">Para pasarlo al tablero, abre ese día en Asignación y vuelve a tocar PreRuta.</div>');
    } else {
      const nV = r.plan.vueltas.length;
      sub.textContent = [rwaFecha(r.plan.dia), `${nV} vuelta${nV === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
      if (r.sinRutear.length) notas.push(rwaListaSinRutear(r.sinRutear));
      if (r.hotel.length) {
        notas.push(`<div class="rwa-nota" id="rwa-hotel">De reserva en hotel: <b>${rwaEsc(r.hotel.join(', '))}</b>. El mensaje ya dice a qué hotel va o de cuál sale; el carro está programado como si fuera a JMC (queda a 1–2 km).</div>`);
      }
    }
    const llave = fuente === 'pre' ? 'pre:' + pre.id : 'tab:' + dia + ':' + (conCarro ? 1 : 0);
    const ed = rwaEditado[llave];
    if (ed && ed.original !== original) delete rwaEditado[llave];   // el original cambió: lo editado ya no aplica
    rwaVista = { fuente, llave, original };
    cuerpo.innerHTML = notas.join('')
      + '<textarea class="rwa-ta" id="rwa-ta" spellcheck="false" aria-label="Texto de la ruta para WhatsApp (se puede editar)"></textarea>';
    cuerpo.querySelector('#rwa-ta').value = rwaEditado[llave] ? rwaEditado[llave].texto : original;
    rwaSincronizar();
  }

  function rwaAviso(msg, ok) {
    const el = document.getElementById('rwa-ok');
    if (!el) return;
    clearTimeout(rwaTimer);
    el.textContent = msg || '';
    el.classList.toggle('err', !!msg && !ok);
    el.classList.toggle('show', !!msg);
    if (msg && ok) rwaTimer = setTimeout(() => { el.textContent = ''; el.classList.remove('show'); }, 2500);
  }

  // Portapapeles con respaldo: navigator.clipboard pide contexto seguro y
  // permiso; si no está, se selecciona el textarea y se usa execCommand. Si
  // tampoco, el texto queda seleccionado para copiarlo a mano.
  async function rwaCopiar(texto, ta) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(texto);
        return true;
      }
    } catch (_) { /* sin permiso: respaldo */ }
    if (!ta) return false;
    try {
      ta.focus();
      ta.select();
      try { ta.setSelectionRange(0, ta.value.length); } catch (_) {}
      return !!(document.execCommand && document.execCommand('copy'));
    } catch (_) { return false; }
  }

  async function rwaAccionCopiar() {
    const ta = document.getElementById('rwa-ta');
    if (!ta || !ta.value) return;
    const ok = await rwaCopiar(ta.value, ta);
    rwaAviso(ok ? 'Copiado' : 'No se pudo copiar: el texto quedó seleccionado, cópialo a mano.', ok);
  }

  // opts (0192): { dia: 'AAAA-MM-DD', fuente: 'pre' | 'tab' }. Sin nada, el día del tablero.
  function rwaAbrir(opts) {
    const o = opts && typeof opts === 'object' && typeof opts.preventDefault !== 'function' ? opts : {};
    rwaDiaPedido = /^\d{4}-\d{2}-\d{2}$/.test(o.dia || '') && o.dia !== rwaDiaTablero() ? o.dia : null;
    rwaFuente = o.fuente === 'pre' || o.fuente === 'tab' ? o.fuente : null;
    const ovl = rwaMontar();
    rwaFocoPrevio = document.activeElement;
    if (rwaPre.dia !== rwaDia()) { rwaPre.filas = null; rwaPre.dia = null; }
    rwaPre.cargando = rwaDia() && typeof Api !== 'undefined' && Api && typeof Api.listPrerutas === 'function' ? rwaDia() : false;
    rwaPintar();
    ovl.classList.add('show');
    const copiar = ovl.querySelector('#rwa-copiar');
    (copiar && !copiar.disabled ? copiar : ovl.querySelector('.rwa-x')).focus();
    rwaCargarPre();   // siempre se vuelve a leer: en la noche llega un borrador nuevo cada rato
  }

  function rwaCerrar() {
    const ovl = document.getElementById('rwa-ovl');
    if (!ovl || !ovl.classList.contains('show')) return;
    ovl.classList.remove('show');
    rwaAviso('');
    if (rwaFocoPrevio && typeof rwaFocoPrevio.focus === 'function' && document.contains(rwaFocoPrevio)) rwaFocoPrevio.focus();
    rwaFocoPrevio = null;
  }

  // El botón de la barra de Asignación. Delegado en document: no toca los
  // manejadores de admin-rutas.js (rtBindOnce) ni depende de cuándo se pinte.
  document.addEventListener('click', (e) => {
    if (e.target && e.target.closest && e.target.closest('#rt-waBtn')) { e.preventDefault(); rwaAbrir(); }
  });

  window.RendioWhatsApp = {
    texto: rwaTexto,
    abrir: rwaAbrir,
    cerrar: rwaCerrar,
    plan: () => rwaLeer().plan,
    formatear: rwaFormatear,
    _pre: rwaPre,   // 0192: las corridas leídas (la prueba las mira)
  };
})();
