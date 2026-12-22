// admin-ruta-julian.js — Rutas del día › La ruta de Julián (0125, 25-oct-2026).
//
// LA ESTRATEGIA DEL JEFE (Camilo, 25-oct-2026, 11:04 p. m.), con las respuestas de
// la dueña (vuelta completa, se puede soltar, aviso si nadie la toma, se pega):
//   1. Los tripulantes piden todo por la app.
//   2. Julián descarga el Excel del día («Excel del día»: la hoja RESPUESTAS con las
//      columnas del Formulario + conjunto, sector y teléfono) y arma la ruta a mano.
//   3. La pega aquí: el MISMO mensaje que manda al grupo (scripts/planes-jefe/
//      FORMATO.md). Se lee, se empareja cada nombre con los pedidos del día y se
//      publica: a cada tripulante le llega su hora de recogida.
//   4. El sistema no asigna: los conductores toman cada vuelta (un bloque del
//      WhatsApp = un carro) en su app (driver-rutas.js).
//
// EMPAREJAR. Julián escribe apodos («Karol L», «cano», «Lau idarraga») y a veces
// varios en una línea («Juanita y Pacho»). Cada persona se compara contra los
// pedidos del día (más la madrugada siguiente): el apodo aprendido manda; si no, el
// nombre, el vuelo, la hora y el conjunto. Lo que no queda claro lo elige Julián en
// una lista, y lo que elige se aprende (crew_aliases) para la próxima vez. Quien
// no pidió por la app (un familiar, alguien sin cuenta) no se avisa.
//
// Contrato (todo con guarda): window.RendioRutaJulian = { abrir(), excel(),
//   diaHTML(vueltas, dia), barraHTML(vueltas, dia), filaLista(vuelta, o),
//   abrirHora(id), _leer(texto, dia), _emparejar(personas, candidatos, apodos), _st }.
// Lo usa admin-rutas-v2.js (botones «Ruta de Julián» y «Excel del día», la vista
// del día solo de Julián y, en el día mezclado, cada vuelta pegada en la lista).
(function () {
  'use strict';
  const W = window;
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const pad = (n) => String(n).padStart(2, '0');
  const hmTxt = (m) => `${Math.floor(((m % 1440) + 1440) % 1440 / 60)}:${pad(((m % 60) + 60) % 60)}`;
  const toMin = (hm) => { const x = /^(\d{1,2}):(\d{2})/.exec(hm || ''); return x ? (+x[1]) * 60 + (+x[2]) : null; };
  const sumarDia = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const isoDe = (dia, min) => `${dia}T${pad(Math.floor(min / 60))}:${pad(min % 60)}:00-05:00`;
  const bogHM = (iso) => { try { return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(/^0/, ''); } catch (_) { return ''; } };
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const diaTxt = (d) => { const x = new Date(d + 'T12:00:00Z'); return `${DIAS[x.getUTCDay()]} ${x.getUTCDate()} ${MES[x.getUTCMonth()]}`; };
  const LS = (dia) => 'rendio.rutaJulian.' + dia;

  // ── 1. Leer el WhatsApp ─────────────────────────────────────────────────────
  // Tolera los mismos dedazos que el lector de los planes del backend
  // (scripts/planes-jefe/lib-plan.mjs), que salieron de mensajes reales: «18;35»,
  // «10/55», «Deben estar 3:40», «Deben 15:30», «Estar hotel y aero 11:20»,
  // «Dstad 12:40», «Eestar 20:40», «Estás 4:50», paréntesis sin cerrar «(Av9717».
  const RE_HORA = /^(\d{1,2})\s*[:.;,\/h]{1,2}\s*(\d{2})(?!\d)\s*(.*)$/i;
  const RE_DEAD = /^(?:deben?\b|d?e{0,2}st[aáe][a-zá]*)/i;
  const RE_ALGUNA = /(\d{1,2})\s*[:.;,\/]{1,2}\s*(\d{2})(?!\d)/;
  function lugarDe(resto) {
    const cerrado = /\(([^)]*)\)/.exec(resto);
    if (cerrado) return { lugar: cerrado[1].trim().replace(/[(!¡]+$/, ''), quien: resto.replace(/\([^)]*\)/g, ' ') };
    const abierto = /\(([^)]*)$/.exec(resto);
    if (abierto) return { lugar: abierto[1].trim().replace(/[(!¡]+$/, ''), quien: resto.replace(/\(.*$/, ' ') };
    return { lugar: '', quien: resto };
  }
  const RE_VUELO = /^(av|ja|jec|p5|p|la|lan|wg|vh)\s*-?\s*(\d{2,5})$/i;
  function vueloDe(lugar) {
    const m = RE_VUELO.exec(String(lugar || '').replace(/\s+/g, ' ').trim());
    if (!m) return null;
    let pre = m[1].toUpperCase();
    if (pre === 'P') pre = 'P5';
    return pre + m[2];
  }
  // De dónde lo recogen (audios del 26-oct-2026, 4:26 p. m.: «si uno coloca aero que
  // sepa que es desde el JMC, aero r que es desde el JMC, Río Verde que es desde el
  // hotel Río Verde»). Ese día «(aero r)» se leyó como una salida desde la casa y la
  // vuelta quedó al revés. Así escribe Julián las llegadas de reserva (0121) y las
  // de tierra: «16:00 lesmes (Aero r)», «11:30 juan y Juanita (Hotel)», «23:59
  // Fernando (Hotel R)», en un bloque de llegadas, sin «Deben estar». Con «Deben
  // estar» es una salida y el paréntesis es solo dónde lo recogen.
  // → 'aero' | 'hotel' (cualquiera de los dos) | 'rio_verde' | 'movich' | null.
  function desdeDe(lugar) {
    const n = norm(lugar);
    if (!n) return null;
    if (/^(aero|aeropuerto|aerop|jmc)( ?r| reserva)?$/.test(n)) return 'aero';
    if (/^(hotel )?rio ?verde( ?r| reserva)?$/.test(n)) return 'rio_verde';
    if (/^(hotel )?movich( ?r| reserva)?$/.test(n)) return 'movich';
    if (/^hotel( ?r| reserva)?$/.test(n)) return 'hotel';
    return null;
  }
  const DESDE_TXT = { aero: 'JMC', hotel: 'el hotel', rio_verde: 'el Hotel Río Verde', movich: 'el Hotel Movich' };
  // «Juanita y Pacho», «Erika, Jolene y Juanita» → una por persona.
  const personas = (quien) => String(quien || '').split(/\s*,\s*|\s+y\s+|\s*&\s*/i).map((x) => x.trim()).filter(Boolean);

  function leer(texto, dia) {
    const bloques = [];
    let cur = null;
    const cerrar = () => { if (cur && (cur.lineas.length || cur.notas.length)) bloques.push(cur); cur = null; };
    const raras = [];
    let vioTarde = false;
    for (const raw of String(texto || '').split(/\r?\n/)) {
      const l = raw.replace(/‎|‏/g, '').trim();
      if (!l) { cerrar(); continue; }
      if (!cur) cur = { lineas: [], deadline: null, notas: [] };
      // Una línea que empieza por hora es una recogida; el «Deben estar» nunca
      // empieza por hora.
      const h = RE_HORA.exec(l);
      if (h && +h[1] <= 23 && +h[2] <= 59) {
        const ld = lugarDe(h[3] || '');
        const lugar = ld.lugar;
        // 28-oct: un paréntesis suelto («Isabella Páez Gómez ) (Marinilla…») no es parte del nombre.
        const quien = ld.quien.replace(/[()]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[,\s]+|[,\s]+$/g, '').replace(/\s+y$/i, '').trim();
        if (!quien) { raras.push(l); continue; }
        const min = (+h[1]) * 60 + (+h[2]);
        // Madrugada: una hora antes de las 4 a. m. DESPUÉS de una de la tarde es del
        // día siguiente (los turnos van de 2 a 2).
        const dd = (min < 240 && vioTarde) ? sumarDia(dia, 1) : dia;
        if (min >= 720) vioTarde = true;
        cur.lineas.push({ min, dia: dd, quien, lugar, vuelo: vueloDe(lugar), desde: desdeDe(lugar), personas: personas(quien), texto: l });
        continue;
      }
      const d = RE_DEAD.test(l) ? RE_ALGUNA.exec(l) : null;
      if (d && +d[1] <= 23 && +d[2] <= 59) {
        cur.deadline = { min: (+d[1]) * 60 + (+d[2]) };
        const resto = l.replace(RE_ALGUNA, ' ').replace(/^\s*(?:deben?\s+)?(?:d?e{0,2}st[aáe][a-zá]*)?\s*/i, '').replace(/\s+/g, ' ').trim();
        if (resto) cur.notas.push(resto);
        continue;
      }
      cur.notas.push(l);
    }
    cerrar();
    bloques.forEach((b) => {
      if (!b.deadline) return;
      const l0 = b.lineas[0], lN = b.lineas[b.lineas.length - 1];
      b.deadline.dia = l0 ? l0.dia : dia;
      if (!l0) return;
      // El «Deben estar» va el día de la primera recogida; al siguiente solo si
      // cruza la medianoche (23:40 → «Deben estar 0:20»). Si queda antes de la
      // última recogida es un dedazo («Deben estar 10:20» con recogidas 10:40–10:55):
      // se avisa y no se usa.
      let dl = b.deadline.min;
      if (dl < l0.min && l0.min - dl > 600) { dl += 1440; b.deadline.dia = sumarDia(l0.dia, 1); }
      const ultima = (lN.dia === l0.dia ? 0 : 1440) + lN.min;
      if (dl < ultima) b.deadline.mala = true;
    });
    return { bloques: bloques.filter((b) => b.lineas.length), raras };
  }

  // Una vuelta de llegadas: cada línea trae vuelo o dice que lo recogen en JMC / el
  // hotel («(Aero r)», «(Río Verde)»), y no tiene «Deben estar».
  const esLlegada = (b) => b.lineas.every((l) => l.vuelo || (l.desde && !b.deadline));

  // ── 2. Emparejar ────────────────────────────────────────────────────────────
  // candidato: { rid, auxId, n, type: 'sal'|'lle', dia, dl: 'HH:MM', vuelo, zona, sector }
  // Cuánto se parece el nombre escrito al del pedido (sin horas ni lugar).
  // Una inicial sola («Pepe M» y alguien con apellido en M) no basta: tiene que
  // parecerse una palabra de verdad; la inicial solo ayuda a escoger («Karol L»).
  function puntosNombre(np, c) {
    const tk = np.split(' '), cn = norm(c.n).split(' ');
    let s = 0, palabra = false;
    tk.forEach((t, i) => {
      if (cn.includes(t)) { s += (i === 0 ? 35 : 30); if (t.length >= 2) palabra = true; }
      else if (t.length >= 3 && cn.some((x) => x.startsWith(t))) { s += 20; palabra = true; }
      else if (t.length >= 4 && cn.some((x) => x.startsWith(t.slice(0, 4)))) { s += 10; palabra = true; }
      else if (t.length === 1 && cn.slice(1).some((x) => x.startsWith(t))) s += 8;
    });
    return palabra ? s : 0;
  }
  function puntaje(p, c, apodos) {
    const np = norm(p.nombre);
    if (!np) return 0;
    let s = puntosNombre(np, c);
    // El apodo aprendido SUMA, pero ya no decide solo (27-oct-2026, 2ª). Valía 200
    // fijo para TODOS los pedidos de esa persona: su salida y su llegada empataban, y
    // al pegar una actualización sin la línea de la mañana, «cano (AV9340)» de la
    // noche quedaba emparejada con la salida. Ahora el sentido y la hora deciden entre
    // sus pedidos, como con cualquier nombre.
    if (apodos[np] && apodos[np] === c.auxId) s = Math.max(s, 60) + 100;
    // Sin parecido en el nombre (un apodo que aún no se aprende: «La flaca
    // (Piedemonte)»): si el paréntesis es SU conjunto y la hora le cuadra, sale de
    // opción, pero nunca se elige sola. Antes quedaba «sin la app» y la tripulante de
    // verdad, sin carro.
    let porLugar = false;
    if (!s) {
      const lz = norm(p.lugar), cz = norm(c.zona || '').split(' ');
      if (p.vuelo || !lz || !lz.split(' ').some((t) => t.length >= 4 && cz.includes(t))) return 0;
      porLugar = true; s = 1;
    }
    const dl = toMin(c.dl);
    if (p.vuelo) {
      const dig = (x) => String(x || '').replace(/\D/g, '');
      if (c.type !== 'lle') return 0;
      if (c.vuelo && dig(c.vuelo) === dig(p.vuelo)) s += 40;
      if (dl != null && Math.abs(dl - p.min) <= 10) s += 15;
    } else if (p.desde) {
      // «(Aero r)», «(Río Verde)»: de JMC o del hotel a la casa, una LLEGADA. Su
      // salida (de la casa a JMC) queda de opción pero nunca se elige sola: así
      // salió la vuelta al revés el 26-oct.
      if (c.type !== 'lle') return 1;
      const lugar = p.desde === 'hotel' ? (c.reserva === 'rio_verde' || c.reserva === 'movich' || c.hotel) : c.reserva === p.desde;
      if (lugar) s += 40;
      else if (p.desde === 'aero' && c.tierra && !c.reserva) s += 25;   // solo por tierra: sale del terminal
      if (dl != null && Math.abs(dl - p.min) <= 10) s += 15; else if (dl != null && Math.abs(dl - p.min) > 120) s -= 15;
    } else if (p.deadline != null) {
      s += c.type === 'sal' ? 10 : -10;
      if (c.type === 'sal' && dl != null) {
        const d = dl - p.deadline;
        if (d >= -5 && d <= 40) s += 25; else if (d >= -15 && d <= 75) s += 12; else if (Math.abs(d) > 150) s -= 25;
      }
    } else if (dl != null) {
      // 27-oct (Camilo, «Leslie» a las 2:50 sin «Deben estar»): sin vuelo, sin lugar
      // de llegada y sin «Deben estar» la línea es una SALIDA. Sin este empujón la
      // salida de Leslie (03:30) y su llegada (11:35) quedaban «parecidos» y ninguna se
      // elegía sola.
      s += c.type === 'sal' ? 10 : -10;
      const ref = c.type === 'sal' ? dl - 40 : dl;
      if (Math.abs(ref - p.min) <= 30) s += 12; else if (Math.abs(ref - p.min) > 180) s -= 20;
    }
    if (p.dia && c.dia && p.dia !== c.dia) s -= 30;
    const lz = norm(p.lugar), cz = norm(c.zona + ' ' + (c.sector || ''));
    if (lz && !p.vuelo && cz && lz.split(' ').some((t) => t.length >= 3 && cz.includes(t))) s += 15;
    if (porLugar) return s >= 36 ? Math.min(s, 30) : 0;   // la hora tiene que cuadrar
    return s;
  }
  // personas: [{ key, nombre, min, dia, vuelo, deadline, lugar }] → { [key]: { auto, rid, opciones } }
  function emparejar(pers, cands, apodos) {
    apodos = apodos || {};
    const pares = [];
    const porPersona = {};
    pers.forEach((p) => {
      const ops = cands.map((c) => ({ c, s: puntaje(p, c, apodos) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
      porPersona[p.key] = ops;
      ops.forEach((o) => pares.push({ k: p.key, rid: o.c.rid, s: o.s }));
    });
    // Asignación codiciosa: el par más seguro primero; cada pedido y cada persona, una vez.
    pares.sort((a, b) => b.s - a.s);
    const usadoR = new Set(), hecho = {};
    pares.forEach((x) => {
      if (hecho[x.k] || usadoR.has(x.rid)) return;
      const ops = porPersona[x.k];
      const segundo = ops.find((o) => o.c.rid !== x.rid && !usadoR.has(o.c.rid));
      const seguro = x.s >= 200 || (x.s >= 50 && (!segundo || x.s - segundo.s >= 15));
      if (!seguro) return;
      hecho[x.k] = x.rid; usadoR.add(x.rid);
    });
    const out = {};
    pers.forEach((p) => {
      const ops = porPersona[p.key].slice(0, 8);
      out[p.key] = { auto: !!hecho[p.key], rid: hecho[p.key] || null, opciones: ops.map((o) => o.c.rid),
        puntos: Object.fromEntries(ops.map((o) => [o.c.rid, o.s])), nombre: Object.fromEntries(ops.map((o) => [o.c.rid, puntosNombre(norm(p.nombre), o.c)])) };
    });
    return out;
  }

  // ── 3. Los pedidos del día (y la madrugada siguiente) ───────────────────────
  function candidatosDe(aux, dia) {
    return Object.keys(aux || {}).map((k) => {
      const a = aux[k];
      return { rid: a.reservationId, auxId: a.auxId || null, n: a.n || 'Tripulante', type: a.type === 'lle' ? 'lle' : 'sal', dia,
        dl: a.dl || '', vuelo: a.vuelo || '', zona: a.zona || '', sector: a.sector || '', tel: a.tel || '',
        reserva: a.reserva || null, hotel: !!a.hotel, pernocta: !!a.pernocta, tierra: !!a.tierra,
        creada: a.createdAt || null, at: a.at || null };   // 0130: para el corte de las 7:40 p. m.
    }).filter((c) => c.rid);
  }
  async function cargarCandidatos(dia) {
    // LOS PEDIDOS SE LEEN DE LA BASE, FRESCOS (27-oct-2026, 2ª). La profa: «al subir
    // una actualización no se empareja con la base de datos correctamente». Se
    // emparejaba contra lo que el tablero leyó al abrir el día (rt.aux): quien pidió
    // después (o cambió su pedido) no estaba, y la lista ofrecía a otros parecidos.
    // Ahora cada «Leer la ruta» vuelve a leer los pedidos del día; los nuevos entran
    // al tablero al pasar (meterPegado, opts.nuevos). Sin conexión, lo del tablero:
    // en el día mezclado (26-oct) eso incluye rt.rv2AuxPegadas, que el tablero sacó de
    // rt.aux pero siguen siendo pedidos del día.
    const enPantalla = typeof rt !== 'undefined' && rt.day === dia && rt.aux;
    let fresco = null;
    try { fresco = W.Api && Api.listRoutePlanning ? await Api.listRoutePlanning('all', dia) : null; } catch (_) { fresco = null; }
    if (fresco && (!fresco.aux || (fresco.day && fresco.day !== dia))) fresco = null;
    st.frescos = fresco ? { aux: fresco.aux, colors: fresco.colors || {} } : null;
    // La madrugada que va en una vuelta pegada con el día anterior no se vuelve a ofrecer.
    // 28-oct (Camilo: «aparecen servicios a tomar… ya asignados y finalizados»): la
    // gente de las vueltas para tomar que armó el sistema SÍ. Antes también se
    // escondía, el pegado la buscaba entre los tripulantes «sin pedido», la base no
    // dejaba crearle otro («ya tenía un pedido cerca de esa hora») y entraba sin
    // cuenta: iba en el tablero Y en la para tomar, que les seguía saliendo a los
    // conductores.
    const enSolas = new Set((enPantalla && rt.rv2EnSolas) || []);
    const ajenas = new Set(((enPantalla && rt.rv2Ajenas) || []).filter((rid) => !enSolas.has(rid)));
    const hoy = fresco ? candidatosDe(fresco.aux, dia).filter((c) => !ajenas.has(c.rid))
      : (enPantalla ? candidatosDe(Object.assign({}, rt.aux, rt.rv2AuxPegadas || {}), dia) : []);
    let mad = [];
    try {
      const sig = W.Api && Api.listRoutePlanning ? await Api.listRoutePlanning('all', sumarDia(dia, 1)) : null;
      if (sig && sig.day === sumarDia(dia, 1)) mad = candidatosDe(sig.aux, sumarDia(dia, 1)).filter((c) => (toMin(c.dl) ?? 9999) < 240);
    } catch (_) { mad = []; }
    return hoy.concat(mad);
  }

  // ── 3b. Los tripulantes con cuenta que no pidieron ese día ──────────────────
  // 28-oct (Camilo): «el que se debe pegar es de la base de datos de tripulantes,
  // para que se asocie a la cuenta de cada uno y le refleje la info». Antes solo se
  // buscaba en los pedidos del día: quien estaba en la ruta sin haber pedido por la
  // app («Isabella Páez Gómez») salía «No encontré…» y el jefe la metía como «no tiene
  // la app», sin cuenta: no le llegaba nada y su vuelta no se podía publicar sola.
  // Ahora se ofrece su cuenta; al pasar al tablero se le crea el pedido a su nombre
  // (0153, sin que el sistema lo acomode por su lado) y entra a su vuelta como
  // cualquiera: le llega el aviso y lo ve en su app. «No tiene la app» queda para
  // quien de verdad no tiene cuenta (una delegada, un familiar).
  const SIN = 'aux:';
  const esSinPedido = (v) => typeof v === 'string' && v.startsWith(SIN);
  async function cargarTripulantes() {
    try {
      const xs = W.Api && Api.listAuxiliares ? await Api.listAuxiliares() : [];
      return (xs || []).filter((a) => a && a.id && !a.deleted && a.active !== false && a.name && a.name !== '—')
        .map((a) => ({ rid: SIN + a.id, auxId: a.id, n: a.name, sinPedido: true, externo: !!a.external,
          zona: (a.res1 && a.res1.name) || '', sector: (a.res1 && a.res1.sector) || '', tel: a.phone || '' }));
    } catch (_) { return []; }
  }
  // Los tripulantes que se parecen por el nombre (o el apodo aprendido), sin los que
  // ya tienen un pedido de ese sentido ese día (esos ya salen como pedido).
  function tripulantesPara(p, apodos) {
    const np = norm(p.nombre); if (!np) return [];
    const conPedido = new Set(st.cands.filter((c) => c.type === p.tipo).map((c) => c.auxId).filter(Boolean));
    return (st.todos || []).filter((t) => !conPedido.has(t.auxId)).map((t) => {
      let s = puntosNombre(np, t);
      if (apodos[np] && apodos[np] === t.auxId) s = Math.max(s, 60) + 100;
      return { t, s };
    }).filter((x) => x.s >= 20).sort((a, b) => b.s - a.s);
  }

  // ── 4. La hoja: pegar → revisar → publicar ──────────────────────────────────
  const st = { dia: null, texto: '', lectura: null, cands: [], apodos: {}, elegido: {}, auto: {}, opciones: {}, puntos: {}, ocupado: false,
    frescos: null, modo: 'rearmar', modoMano: false, sinApp: {}, todos: [], tripOps: {}, tripPts: {}, errores: {}, yaPasoTrip: {} };
  const V2 = () => W.RendioRutasV2 || null;
  const sheet = () => (V2() && V2()._sheet) || null;
  const say = (m, ms) => { const v = V2(); if (v && v.toast) v.toast(m, false, ms || 0); else if (W.toast) W.toast(m); };
  const diaActual = () => (V2() && typeof V2().diaActual === 'function' ? V2().diaActual() : null) || (typeof rt !== 'undefined' ? rt.day : null);

  function abrir() {
    const S = sheet(); if (!S) return;
    st.dia = diaActual();
    if (!st.dia) { say('Elige primero el día en Rutas del día.'); return; }
    try { st.texto = localStorage.getItem(LS(st.dia)) || ''; } catch (_) { st.texto = ''; }
    st.lectura = null;
    S.open(S.head(`Ruta de Julián · ${esc(diaTxt(st.dia))}`, 'Pega el mismo mensaje que mandas al grupo. Se emparejan los nombres con los pedidos del día y cada vuelta entra al tablero con tus horas; se publica con «Publicar», como siempre.')
      + `<div class="rv2-sh-body rj-body"><textarea class="rj-ta" id="rj-ta" rows="12" spellcheck="false" placeholder="3:10 Isa rivera (Mota)&#10;3:15 Karol L (Viverdi)&#10;Deben estar 3:40&#10;&#10;12:00 Jessica y Erika (av9563)">${esc(st.texto)}</textarea>`
      + '<div class="rj-prev" id="rj-prev"></div></div>'
      + '<div class="rv2-sh-foot"><button class="rv2-btn" data-act="sclose">Cancelar</button><button class="rv2-btn" data-rj="leer">Leer la ruta</button>'
      + '<button class="rv2-btn rv2-btn--cta" data-rj="publicar" disabled>Pasar al tablero</button></div>');
    atar();
  }
  let atado = false;
  function atar() {
    if (atado) return;
    const sh = document.getElementById('rv2-sheet'); if (!sh) return;
    atado = true;
    sh.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rj]'); if (!b || b.disabled) return;
      const k = b.getAttribute('data-rj');
      if (k === 'leer') leerYMostrar();
      else if (k === 'publicar') publicar();
      else if (k === 'hora-ok') guardarHora();   // 0145
      else if (k === 'sube') moverHora(b, -1);   // 21-dic-2026
      else if (k === 'baja') moverHora(b, 1);
      else if (k === 'hora-corregir') limpiarAviso();
      else if (k === 'xl') descargarDelAviso(b.getAttribute('data-dia'));
    });
    sh.addEventListener('change', (e) => {
      if (e.target && e.target.name === 'rj-modo') { st.modo = e.target.value === 'parte' ? 'parte' : 'rearmar'; st.modoMano = true; pintarPrevia(); return; }
      const s = e.target.closest('[data-rj-pick]'); if (!s) return;
      const k = s.getAttribute('data-rj-pick');
      let v = s.value || '';
      delete st.sinApp[k];
      if (v === APP) { v = conLaApp(k); if (!v) st.sinApp[k] = true; }
      st.elegido[k] = v;
      pintarPrevia();
    });
    sh.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'rj-ta') { st.texto = e.target.value; try { localStorage.setItem(LS(st.dia), st.texto); } catch (_) { /* */ } }
      if (e.target && e.target.classList && e.target.classList.contains('rj-h-in')) { correrHora(e.target); limpiarAviso(); }   // 0145
    });
  }
  async function leerYMostrar() {
    const ta = document.getElementById('rj-ta'); if (ta) st.texto = ta.value;
    const L = leer(st.texto, st.dia);
    st.lectura = L;
    const prev = document.getElementById('rj-prev');
    if (!L.bloques.length) { if (prev) prev.innerHTML = '<p class="rj-warn">No encontré vueltas en el texto. Cada línea va como «3:10 Isa rivera (Mota)» y las vueltas separadas por una línea en blanco.</p>'; return; }
    if (prev) prev.innerHTML = '<p class="rj-note">Buscando a cada uno en los pedidos del día…</p>';
    [st.cands, st.todos] = await Promise.all([cargarCandidatos(st.dia), cargarTripulantes()]);
    st.apodos = {};
    try { ((W.Api && Api.listCrewAliases) ? await Api.listCrewAliases() : []).forEach((a) => { st.apodos[norm(a.alias)] = a.auxId; }); } catch (_) { /* */ }
    const pers = [];
    L.bloques.forEach((b, bi) => b.lineas.forEach((l, li) => l.personas.forEach((nombre, pi) => pers.push({
      key: `${bi}.${li}.${pi}`, nombre, min: l.min, dia: l.dia, vuelo: l.vuelo, lugar: l.lugar, deadline: b.deadline && !b.deadline.mala ? b.deadline.min : null,
      desde: b.deadline ? null : l.desde, tipo: esLlegada(b) ? 'lle' : 'sal' }))));
    const r = emparejar(pers, st.cands, st.apodos);
    // 0133: los conjuntos, para ubicar al que no tiene cuenta por lo que dice el paréntesis.
    st.residencias = [];
    try { st.residencias = (W.Api && Api.listResidencesAdmin) ? ((await Api.listResidencesAdmin()) || []).filter((x) => x.is_active !== false) : []; } catch (_) { st.residencias = []; }
    st.elegido = {}; st.auto = {}; st.opciones = {}; st.puntos = {}; st.nombre = {}; st.sinApp = {}; st.tripOps = {}; st.tripPts = {}; st.errores = {}; st.yaPasoTrip = {};
    Object.keys(r).forEach((k) => { st.elegido[k] = r[k].rid || ''; st.auto[k] = r[k].rid || ''; st.opciones[k] = r[k].opciones; st.puntos[k] = r[k].puntos || {}; st.nombre[k] = r[k].nombre || {}; });
    // 28-oct: quien no salió en los pedidos se busca entre los tripulantes con cuenta.
    // Se elige solo si el nombre se parece de verdad (dos palabras: «Isabella Páez»),
    // nadie más se le acerca y ningún pedido del día se le parece casi igual (un
    // apellido suelto, «Gómez» de Laura Gómez, no cuenta); si no, queda de opción
    // («Karol L» con tres Karol).
    // 28-oct (2ª, video de Camilo «no pasa al tablero»): lo que YA PASÓ (la mañana, al
    // volver a pegar el día) no se le crea pedido: la base no deja pedir hacia atrás y
    // esa gente ya viajó. Queda como antes (sin cuenta si trae lugar).
    const yaPaso = (p) => Date.parse(isoDe(p.dia, p.min)) < Date.now() - 30 * 60000;
    const tomadosTrip = new Set();
    pers.forEach((p) => {
      const ts = tripulantesPara(p, st.apodos);
      st.tripOps[p.key] = ts.slice(0, 6).map((x) => x.t.rid);
      st.tripPts[p.key] = Object.fromEntries(ts.slice(0, 6).map((x) => [x.t.rid, x.s]));
      // 28-oct (2ª): el pedido que se eligió solo por un apellido y la hora («Isabella
      // Paez Gomez» → Laura Gómez, que sale a la misma hora) no vale si alguien con
      // cuenta tiene el nombre casi completo: era otra persona.
      const auto = st.auto[p.key];
      if (auto && esPersona(auto) && !esSinPedido(auto) && ts.length && ts[0].s >= 60 && ts[0].s - ((st.nombre[p.key] || {})[auto] || 0) >= 30) {
        st.elegido[p.key] = ''; st.auto[p.key] = '';
      }
      if (st.elegido[p.key] || !ts.length) return;
      const nomPedido = Math.max(0, ...Object.values(st.nombre[p.key] || {}));
      const [a, b] = ts;
      if (a.s >= 60 && a.s - nomPedido >= 20 && (!b || a.s - b.s >= 20) && !tomadosTrip.has(a.t.rid)) {
        // Ya pasó: es ella, pero ya viajó. Va sin cuenta, como antes (no se pide hacia atrás).
        if (yaPaso(p)) { st.elegido[p.key] = GUEST; st.auto[p.key] = GUEST; st.yaPasoTrip[p.key] = a.t.n; return; }
        st.elegido[p.key] = a.t.rid; st.auto[p.key] = a.t.rid; tomadosTrip.add(a.t.rid);
      }
    });
    // 0133 (lista de los jefes, 26-oct): quien no pidió por la app pero Julián lo
    // puso con lugar (o vuelo) VA en la ruta, sin cuenta (Kriss). Solo si no se
    // parece a nadie del día: si hay parecidos («Revisa: elige quién es»), decide
    // el jefe. Siempre se puede cambiar a «Va en la ruta (tiene la app)».
    // 28-oct: si se parece a alguien con cuenta (el nombre de pila al menos), decide el jefe.
    const pareceTrip = (k) => Object.values(st.tripPts[k] || {}).some((x) => x >= 35);
    pers.forEach((p) => { if (!st.elegido[p.key] && !(st.opciones[p.key] || []).length && (!pareceTrip(p.key) || yaPaso(p)) && (p.lugar || p.vuelo)) { st.elegido[p.key] = GUEST; st.auto[p.key] = GUEST; } });
    // ¿El texto es el día entero o unas vueltas? Si trae a la mayoría de los que
    // siguen por mover en el tablero, se rearma el día (lo de siempre al mandar la
    // ruta al grupo); si son unas pocas, solo esas. El jefe lo puede cambiar.
    if (!st.modoMano) {
      const v2 = V2();
      const pend = v2 && typeof v2.pendientesDelTablero === 'function' && typeof rt !== 'undefined' && rt.day === st.dia ? v2.pendientesDelTablero() : [];
      const elegidos = new Set(Object.values(st.elegido).filter(esPersona));
      const traidos = pend.filter((x) => elegidos.has(x)).length;
      st.modo = !pend.length || traidos * 2 >= pend.length ? 'rearmar' : 'parte';
    }
    pintarPrevia();
  }
  // 0133: el pasajero sin cuenta («Va sin cuenta»).
  const GUEST = '__guest';
  // 27-oct (Camilo): «no entiendo qué significan esas dos opciones», y si no elegía
  // nada la persona no entraba y «nunca aparece en el listado». '' es FALTA ELEGIR
  // (no deja pasar al tablero).
  // 27-oct (2ª, la profa): «No va en esta ruta» no servía: al actualizar, quien la
  // elegía no subía. Si está en el texto, VA. Las dos opciones son:
  //   · «Va en la ruta (tiene la app y le llega aviso)»: su pedido en la base, el que
  //     más se parece (o el que el jefe elija de la lista);
  //   · «Va, pero no tiene la app (no le llegan avisos)»: sin pedido; entra al
  //     tablero igual y se mueve como cualquiera.
  const APP = '__app';
  const esPersona = (rid) => !!rid && rid !== GUEST && rid !== APP;
  // «Va en la ruta (tiene la app)»: el pedido que se eligió solo; si no hubo, el más
  // parecido que nadie más tenga, con el nombre de verdad parecido (no solo la hora).
  function conLaApp(k) {
    const otros = new Set(Object.entries(st.elegido).filter(([x, r]) => x !== k && esPersona(r)).map(([, r]) => r));
    if (esPersona(st.auto[k]) && !otros.has(st.auto[k])) return st.auto[k];
    const pts = st.puntos[k] || {}, nom = st.nombre[k] || {};
    const libres = (st.opciones[k] || []).filter((rid) => !otros.has(rid) && (pts[rid] || 0) >= 25);
    // Con el nombre parecido, el primero; si no (un apodo), solo si hay UNO que cuadra
    // por su conjunto y su hora.
    const delDia = libres.find((rid) => (nom[rid] || 0) >= 20) || (libres.length === 1 ? libres[0] : '');
    if (delDia) return delDia;
    // 28-oct: no pidió ese día: su cuenta (se le crea el pedido al pasar al tablero).
    const tp = st.tripPts[k] || {};
    return (st.tripOps[k] || []).find((rid) => !otros.has(rid) && (tp[rid] || 0) >= 20) || '';
  }
  // El conjunto que dice el paréntesis («Campus Reservado»), si está en el catálogo.
  function conjuntoDe(lugar) {
    const n = norm(lugar || ''); if (n.length < 3) return null;
    const rs = st.residencias || [];
    return rs.find((x) => norm(x.name) === n)
      || rs.find((x) => { const m = norm(x.name); return m.length >= 4 && (m.includes(n) || n.includes(m)); }) || null;
  }
  const cand = (rid) => (esSinPedido(rid) ? (st.todos || []).find((c) => c.rid === rid) : st.cands.find((c) => c.rid === rid)) || null;
  // 27-oct (Camilo: a Sara le salía «AV9358» debajo del nombre en la app del
  // conductor): en una llegada el paréntesis es el vuelo («(av9358)») o de dónde la
  // recogen («(Aero r)», «(Río Verde)»), no su casa. Solo es la casa si no es eso.
  const casaDe = (l) => (l.vuelo || l.desde ? '' : (l.lugar || ''));
  const etiqueta = (c) => (c.sinPedido ? `${c.n} · ${c.externo ? 'sin app (cargado por Coordinación)' : 'tiene la app'}, no pidió este día${c.zona ? ' · ' + c.zona : ''}`
    : `${c.n} · ${c.type === 'lle' ? 'llega' : 'sale'} ${c.dl}${c.vuelo ? ' ' + c.vuelo : ''}${c.zona ? ' · ' + c.zona : ''}`);
  function pintarPrevia() {
    const prev = document.getElementById('rj-prev'); const L = st.lectura;
    if (!prev || !L) return;
    const usados = new Map();
    Object.entries(st.elegido).forEach(([k, rid]) => { if (esPersona(rid)) usados.set(rid, (usados.get(rid) || []).concat(k)); });
    let h = '';
    let nOk = 0, nRev = 0, nGuest = 0, nFalta = 0, nCrear = 0;
    L.bloques.forEach((b, bi) => {
      const lle = esLlegada(b);
      // Dónde los recoge una llegada que no es (solo) de vuelos: «Recoge en JMC», «…en el Hotel Río Verde».
      const donde = lle && b.lineas.some((l) => l.desde)
        ? [...new Set(b.lineas.map((l) => (l.desde ? DESDE_TXT[l.desde] : 'JMC')))].join(' y ') : '';
      h += `<div class="rj-b"><div class="rj-bh"><b>${lle ? 'Llegada' : 'Salida'} · ${esc(hmTxt(b.lineas[0].min))}</b>${donde ? `<span>Recoge en ${esc(donde)} y los lleva a la casa</span>` : ''}${b.deadline ? (b.deadline.mala ? `<span class="rj-bad">«Deben estar ${esc(hmTxt(b.deadline.min))}» es antes de la última recogida: no se usa</span>` : `<span>Deben estar ${esc(hmTxt(b.deadline.min))}</span>`) : ''}${b.notas.length ? `<span>${esc(b.notas.join(' · '))}</span>` : ''}</div>`;
      b.lineas.forEach((l, li) => l.personas.forEach((nombre, pi) => {
        const k = `${bi}.${li}.${pi}`, rid = st.elegido[k];
        const desde = b.deadline ? null : l.desde;
        const esG = rid === GUEST;
        const c = esPersona(rid) ? cand(rid) : null;
        const doble = esPersona(rid) && (usados.get(rid) || []).length > 1;
        const estado = esG ? 'guest' : !rid ? 'falta' : (doble ? 'rev' : esSinPedido(rid) ? 'crear' : (st.auto[k] === rid ? 'ok' : 'man'));
        if (estado === 'ok' || estado === 'man') nOk++; else if (estado === 'crear') nCrear++; else if (estado === 'rev') nRev++; else if (estado === 'guest') nGuest++; else nFalta++;
        const casa = casaDe(l);
        const cj = esG ? conjuntoDe(casa) : null;
        const ops = [...new Set([...(st.opciones[k] || []), ...(esPersona(rid) && !esSinPedido(rid) ? [rid] : [])])].map(cand).filter(Boolean);
        const resto = st.cands.filter((x) => !ops.includes(x)).sort((a, z) => a.n.localeCompare(z.n));
        // 28-oct: los que tienen cuenta y no pidieron ese día (se les crea el pedido).
        const trip = [...new Set([...(st.tripOps[k] || []), ...(esSinPedido(rid) ? [rid] : [])])].map(cand).filter(Boolean);
        const todosTrip = estado === 'falta' || estado === 'crear'
          ? (st.todos || []).filter((x) => !trip.includes(x)).sort((a, z) => a.n.localeCompare(z.n)) : [];
        const hora = esLlegada(b) ? hmTxt(l.min) : (b.deadline && !b.deadline.mala ? hmTxt(b.deadline.min) : hmTxt(l.min));
        h += `<div class="rj-p" data-st="${estado}"><span class="rj-t">${esc(hmTxt(l.min))}</span><span class="rj-w">${esc(nombre)}${l.lugar ? ` <em>(${esc(l.lugar)})</em>` : ''}</span>`
          + `<select data-rj-pick="${k}" aria-label="${esc('Quién es ' + nombre)}">${!rid ? '<option value="" selected disabled>— Elige quién es —</option>' : ''}`
          + `<option value="${APP}">Va en la ruta (tiene la app y le llega aviso)</option>`
          + `<option value="${GUEST}"${esG ? ' selected' : ''}>Va, pero no tiene la app (no le llegan avisos)</option>`
          + (ops.length ? `<optgroup label="Más probables">${ops.map((x) => `<option value="${esc(x.rid)}"${x.rid === rid ? ' selected' : ''}>${esc(etiqueta(x))}</option>`).join('')}</optgroup>` : '')
          + (resto.length ? `<optgroup label="Todos los del día">${resto.map((x) => `<option value="${esc(x.rid)}">${esc(etiqueta(x))}</option>`).join('')}</optgroup>` : '')
          + (trip.length ? `<optgroup label="Tienen cuenta y no pidieron este día (se les crea el pedido)">${trip.map((x) => `<option value="${esc(x.rid)}"${x.rid === rid ? ' selected' : ''}>${esc(etiqueta(x))}</option>`).join('')}</optgroup>` : '')
          + (todosTrip.length ? `<optgroup label="Todos los tripulantes">${todosTrip.map((x) => `<option value="${esc(x.rid)}">${esc(x.n)}${x.zona ? ' · ' + esc(x.zona) : ''}</option>`).join('')}</optgroup>` : '')
          + `</select>${doble ? '<small class="rj-bad">Está dos veces</small>'
            : st.errores[k] ? `<small class="rj-bad">No se pudo crear su pedido: ${esc(st.errores[k])}</small>`
            : estado === 'crear' && c ? `<small class="rj-warn">${c.externo ? 'Cargado por Coordinación, sin app' : 'Tiene la app'} y no pidió este día: al pasar al tablero se le crea el pedido (${esLlegada(b) ? 'llegada' : 'salida'} ${esc(hora)}${l.vuelo ? ' · ' + esc(l.vuelo) : ''})${c.externo ? '' : ' y lo ve en su app'}. Revisa que sea ${esc(c.n.split(' ').slice(0, 2).join(' '))}.</small>`
            // Una llegada en una vuelta de salidas (o al revés) se publica aparte.
            : (c && !c.sinPedido && c.type !== (lle ? 'lle' : 'sal') ? (desde && c.type === 'sal'
                ? `<small class="rj-bad">Pidió una salida (de la casa a JMC), no el regreso desde ${esc(DESDE_TXT[desde])}: va en otra vuelta. Revisa que sea ella</small>`
                : `<small class="rj-bad">Es ${c.type === 'lle' ? 'una llegada' : 'una salida'}: va en otra vuelta. Revisa que sea ella</small>`)
              : esG && st.yaPasoTrip[k] ? `<small>Su vuelta ya pasó: va en la ruta sin cuenta (${esc(corto(st.yaPasoTrip[k]))} tiene cuenta, pero no se le crea un pedido hacia atrás).</small>`
              : esG ? `<small>Sin la app: va en la ruta${cj ? ' · ' + esc(cj.name) : (casa ? ' · «' + esc(casa) + '» (sin ubicar en el mapa)' : ' sin dirección: el conductor no sabrá dónde es')}. No le llegan avisos; en el tablero se mueve como cualquiera.</small>`
              : (estado === 'falta' ? `<small class="rj-bad">${st.sinApp[k] ? `No encontré a «${esc(nombre)}» ni en los pedidos del día ni entre los tripulantes con cuenta. Búscala en «Todos los tripulantes»; si no tiene cuenta, elige «Va, pero no tiene la app»`
                : !ops.length ? 'No está en los pedidos del día: búscala en «Todos los tripulantes» (se le crea el pedido), o elige «Va, pero no tiene la app»'
                : (desde && ops.every((x) => x.type === 'sal') ? `Pidió una salida, no el regreso desde ${esc(DESDE_TXT[desde])}: elige quién es` : 'Hay pedidos parecidos: elige quién es')}</small>`
                : (estado === 'man' && c ? '<small>Elegido a mano: se aprende</small>' : '')))}</div>`;
      }));
      h += '</div>';
    });
    const elegidos = new Set(Object.values(st.elegido).filter(esPersona));
    const fuera = st.cands.filter((c) => !elegidos.has(c.rid));
    const resumen = `<div class="rj-sum"><b>${L.bloques.length} vueltas · ${nOk} emparejados</b>`
      + (nFalta ? `<span class="rj-bad">${nFalta} sin elegir: elige quién es (o «Va, pero no tiene la app») antes de pasar al tablero</span>` : '')
      + (nCrear ? `<span class="rj-warn">${nCrear} ${nCrear === 1 ? 'tiene cuenta y no pidió: se le crea el pedido' : 'tienen cuenta y no pidieron: se les crea el pedido'} al pasar al tablero</span>` : '')
      + (nRev ? `<span class="rj-bad">${nRev} repetidos: corrígelos antes de publicar</span>` : '')
      + (nGuest ? `<span>${nGuest} sin la app: van en la ruta, sin aviso</span>` : '')
      + (fuera.length ? `<span class="rj-warn">Pidieron por la app y no están en tu ruta: ${esc(fuera.map((c) => `${c.n.split(' ')[0]} (${c.type === 'lle' ? 'llega' : 'sale'} ${c.dl})`).join(', '))}</span>` : '')
      + (L.raras.length ? `<span class="rj-warn">No entendí: ${esc(L.raras.join(' · '))}</span>` : '')
      + '</div>';
    // Qué hace con el tablero (27-oct-2026, 2ª): rearmar el día o solo esas vueltas.
    const v2 = V2();
    const pend = v2 && typeof v2.pendientesDelTablero === 'function' && typeof rt !== 'undefined' && rt.day === st.dia ? v2.pendientesDelTablero() : [];
    const quedan = pend.filter((x) => !elegidos.has(x)).length;
    const modo = `<div class="rj-modo" role="radiogroup" aria-label="Qué hace con el tablero">`
      + `<label class="rj-modo-op"><input type="radio" name="rj-modo" value="rearmar"${st.modo !== 'parte' ? ' checked' : ''}><span><b>Rearmar el día con esta ruta</b>`
      + `<small>El tablero queda como el texto, sin repetidos. ${quedan ? `${quedan} ${quedan === 1 ? 'pedido que no está en el texto queda' : 'pedidos que no están en el texto quedan'} sin carro (en Avisos).` : 'Nadie queda sin carro.'} Las vueltas que no cambian se quedan con su conductor; lo que ya arrancó no se toca.</small></span></label>`
      + `<label class="rj-modo-op"><input type="radio" name="rj-modo" value="parte"${st.modo === 'parte' ? ' checked' : ''}><span><b>Solo cambiar estas vueltas</b>`
      + '<small>Para cuando pegas unas pocas: el resto del tablero queda como está.</small></span></label></div>';
    prev.innerHTML = resumen + modo + h;
    const pub = document.querySelector('#rv2-sheet [data-rj="publicar"]');
    if (pub) {
      pub.disabled = !(nOk + nGuest + nCrear) || nRev > 0 || nFalta > 0 || st.ocupado;
      const nCon = nOk + nCrear;
      pub.textContent = st.ocupado ? (nCrear ? `Creando ${nCrear} ${nCrear === 1 ? 'pedido' : 'pedidos'}…` : 'Pasando al tablero…') : nFalta ? `Falta elegir ${nFalta}` : nCon ? `Pasar al tablero · ${nCon}${nGuest ? ` y ${nGuest} sin cuenta` : ''}` : (nGuest ? `Pasar al tablero · ${nGuest} sin cuenta` : 'Pasar al tablero');
    }
  }
  // Los bloques para la base: horas resueltas a fecha y hora; un bloque con
  // salidas y llegadas mezcladas se parte en dos (son carros distintos).
  function bloquesParaBase() {
    const out = [];
    st.lectura.bloques.forEach((b, bi) => {
      const grupos = { sal: [], lle: [] };
      // 0133: el sin cuenta va con el tipo de su bloque (el de los que tienen pedido;
      // si no hay ninguno, llegada si la línea trae vuelo).
      const tipos = [];
      b.lineas.forEach((l, li) => l.personas.forEach((_, pi) => { const c = cand(st.elegido[`${bi}.${li}.${pi}`]); if (c) tipos.push(c.type); }));
      const tipoBloque = (l) => (tipos.length ? (tipos.filter((x) => x === 'lle').length > tipos.length / 2 ? 'lle' : 'sal') : (l.vuelo || (l.desde && !b.deadline) ? 'lle' : 'sal'));
      b.lineas.forEach((l, li) => l.personas.forEach((nombre, pi) => {
        const rid = st.elegido[`${bi}.${li}.${pi}`];
        if (rid === GUEST) {
          const casa = casaDe(l);
          const cj = conjuntoDe(casa);
          // Su punto y su zona, para que el tablero la ubique y la mida como a los demás.
          grupos[tipoBloque(l)].push({ guest: { name: nombre, place: casa || (cj ? cj.name : null), residence_id: cj ? cj.id : null,
            lat: cj && cj.latitude != null ? cj.latitude : null, lng: cj && cj.longitude != null ? cj.longitude : null,
            zona: cj ? cj.zona_jefe || null : null, vuelo: l.vuelo || '' }, at: isoDe(l.dia, l.min), vuelo: l.vuelo });
          return;
        }
        const c = esPersona(rid) ? cand(rid) : null;
        if (!c) return;
        grupos[c.type].push({ reservation_id: rid, at: isoDe(l.dia, l.min), vuelo: l.vuelo });
      }));
      ['sal', 'lle'].forEach((t) => {
        if (!grupos[t].length) return;
        out.push({ type: t, stops: grupos[t].map(({ reservation_id, guest, at }) => (guest ? { guest, at } : { reservation_id, at })),
          deadline_at: t === 'sal' && b.deadline && !b.deadline.mala ? isoDe(b.deadline.dia, b.deadline.min) : null,
          note: b.notas.join(' · ') || null, flight: t === 'lle' ? (grupos[t].find((x) => x.vuelo) || {}).vuelo || null : null });
      });
    });
    return out;
  }
  function apodosNuevos() {
    const out = [];
    st.lectura.bloques.forEach((b, bi) => b.lineas.forEach((l, li) => l.personas.forEach((nombre, pi) => {
      const k = `${bi}.${li}.${pi}`, rid = st.elegido[k];
      if (!rid || st.auto[k] === rid) return;
      const c = cand(rid); if (!c || !c.auxId) return;
      if (norm(nombre) === norm(c.n)) return;
      out.push({ alias: norm(nombre), auxiliar_profile_id: c.auxId });
    })));
    return out;
  }
  // PEGAR = LLENAR EL TABLERO (27-oct-2026). La profa: «lo único que debería
  // cambiar es cuando alguien suba». Antes esto publicaba por su lado
  // (admin_manual_route_publish): vueltas «para tomar», sin carro ni conductor, con
  // otra tarjeta, sin trayecto y con sus propios avisos. Ahora cada bloque entra al
  // tablero como una vuelta más (RendioRutasV2.meterPegado), con las horas del
  // jefe, en un carro libre y con el conductor del turno (17-nov: solo las salidas;
  // las llegadas quedan en espera, sin conductor); y se publica con la hoja de
  // siempre, que es la que avisa. Lo que arranca en la madrugada SIGUIENTE (las
  // últimas líneas, después de medianoche) es del plan de ese día: entra a su
  // tablero cuando se abre.
  const minDesde = (dia, iso) => Math.round((Date.parse(iso) - Date.parse(dia + 'T00:00:00-05:00')) / 60000);
  function vueltasParaTablero() {
    const sig = sumarDia(st.dia, 1);
    const out = { hoy: [], sig: [] };
    bloquesParaBase().forEach((b) => {
      if (!b.stops.length) return;
      const ats = b.stops.map((s) => Date.parse(s.at));
      const primera = new Date(Math.min(...ats)).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      const dia = primera === sig ? sig : st.dia;
      (dia === sig ? out.sig : out.hoy).push({
        type: b.type,
        deadline: b.deadline_at ? minDesde(dia, b.deadline_at) : null,
        stops: b.stops.map((s) => (s.guest ? { guest: s.guest, min: minDesde(dia, s.at) } : { rid: s.reservation_id, min: minDesde(dia, s.at) })),
      });
    });
    return out;
  }
  async function publicar() {
    if (st.ocupado || !st.lectura) return;
    const v2 = V2();
    if (!v2 || typeof v2.meterPegado !== 'function') { say('No se pudo pasar al tablero: recarga la página.'); return; }
    if (typeof rt !== 'undefined' && rt.day && rt.day !== st.dia) { say('El tablero está en otro día: vuelve al ' + diaTxt(st.dia) + ' y pega otra vez.'); return; }
    st.ocupado = true; pintarPrevia();
    // 28-oct: primero el pedido de quien tiene cuenta y no pidió. Si a alguno no se le
    // puede crear, NO frena el pegado (así se quedaba «Pasando al tablero…» y volvía,
    // con el motivo en una fila escondida arriba): va en la ruta sin cuenta, como
    // antes, y el aviso final dice a quién y por qué.
    let noCreados = [];
    try { noCreados = await crearPedidos(); }
    catch (e) { noCreados = sinPedidoAGuest((e && e.message) || 'error'); }
    // 15-nov (0163): el día SIN NINGÚN pedido antes de pegar. Con la app del
    // tripulante en pausa todos piden por el Form, así que este es el caso de todos
    // los días: el tablero había cargado el día «vacío» (sin carros ni conductores)
    // y lo pegado entraba a un día que seguía diciendo «Sin traslados», con
    // «Llegadas en espera» y Publicar apagados. Con los pedidos ya creados, el día
    // se vuelve a cargar como cualquier otro y ahí sí se pega.
    if (typeof rt !== 'undefined' && rt && rt.source !== 'live' && typeof v2.cargarDia === 'function') {
      try { await v2.cargarDia(st.dia); } catch (_) { /* abajo se dice */ }
      if (rt.source !== 'live') {
        st.ocupado = false; pintarPrevia();
        say('Este día no tiene pedidos y nadie de la ruta tiene cuenta en la app: no hay con qué armar el tablero. Revisa los nombres o crea un pedido en Reservas.');
        return;
      }
    }
    const { hoy, sig } = vueltasParaTablero();
    if (!hoy.length && !sig.length) { st.ocupado = false; pintarPrevia(); return; }
    try {
      // Los apodos que el jefe eligió a mano se aprenden (0149). Si falla, igual se pega.
      const ap = apodosNuevos();
      if (ap.length && W.Api && typeof Api.saveCrewAliases === 'function') { try { await Api.saveCrewAliases(ap); } catch (_) { /* la próxima vez se elige otra vez */ } }
      // Lista de los jefes (26-oct): sus llegadas con vuelo pasan solas a Vuelos.
      let vuelos = 0;
      try { vuelos = W.renderVuelos && typeof W.renderVuelos.seguirDesdeTexto === 'function' ? await W.renderVuelos.seguirDesdeTexto(st.texto, st.dia) : 0; } catch (_) { vuelos = 0; }
      const S = sheet(); if (S) S.close();
      const r = hoy.length ? v2.meterPegado(hoy, { rearmar: st.modo !== 'parte', nuevos: st.frescos }) : null;
      if (sig.length && typeof v2.guardarPegado === 'function') v2.guardarPegado(sumarDia(st.dia, 1), sig);
      const partes = [];
      if (r && r.vueltas) partes.push(`${r.vueltas} ${r.vueltas === 1 ? 'vuelta quedó' : 'vueltas quedaron'} en el tablero${r.carros.length ? ` (${r.carros.join(', ')})` : ''}`);
      // 17-nov: la que sigue igual conserva su conductor solo si es salida (las llegadas van en espera).
      if (r && r.iguales) partes.push(`${r.iguales} ${r.iguales === 1 ? 'sigue igual' : 'siguen iguales'}${!r.igualesSal ? '' : r.igualesSal === r.iguales ? ', con su conductor' : ` (${r.igualesSal === 1 ? 'la salida' : 'las salidas'} con su conductor)`}`);
      if (r && r.enEspera) partes.push(`${r.enEspera} ${r.enEspera === 1 ? 'llegada queda' : 'llegadas quedan'} en espera, sin conductor: ${r.despacho ? `el sistema ${r.enEspera === 1 ? 'se la da' : 'se las da'} al conductor que esté en JMC cuando el vuelo confirme la hora` : `${r.enEspera === 1 ? 'la toman' : 'las toman'} los conductores del turno`}`);
      if (r && r.sinCarro && r.sinCarro.length) partes.push(`${r.sinCarro.length === 1 ? 'quedó sin carro' : 'quedaron sin carro'} (no ${r.sinCarro.length === 1 ? 'está' : 'están'} en tu ruta): ${r.sinCarro.join(', ')}`);
      if (r && r.nuevosCarros && r.nuevosCarros.length) partes.push(`no cabían en los carros del día: se agregó ${r.nuevosCarros.join(', ')}`);
      if (r && r.enCurso && r.enCurso.length) partes.push(`${r.enCurso.join(', ')} ya ${r.enCurso.length === 1 ? 'va' : 'van'} en una vuelta en curso y ${r.enCurso.length === 1 ? 'se queda' : 'se quedan'} ahí`);
      if (sig.length) partes.push(`la madrugada del ${diaTxt(sumarDia(st.dia, 1))} (${sig.length} ${sig.length === 1 ? 'vuelta' : 'vueltas'}) entra cuando abras ese día`);
      if (vuelos) partes.push(`${vuelos} ${vuelos === 1 ? 'vuelo' : 'vuelos'} a Vuelos`);
      if (st.creados) partes.push(`se ${st.creados === 1 ? 'le creó el pedido a 1 tripulante que no había pedido' : `les creó el pedido a ${st.creados} tripulantes que no habían pedido`}`);
      if (noCreados.length) partes.push(`a ${noCreados.length === 1 ? 'este no se le pudo' : 'estos no se les pudo'} crear el pedido y ${noCreados.length === 1 ? 'va' : 'van'} sin cuenta: ${noCreados.join('; ')}`);
      // Con «Deshacer», como cualquier cambio del tablero.
      const msg = (partes.length ? partes.join(' · ') : 'No entró ninguna vuelta') + '. Nadie ha recibido aviso: revisa y dale Publicar.';
      if (r && r.vueltas && typeof v2.toast === 'function') v2.toast(msg, true); else say(msg);
      // La hoja de siempre: lo que falta, y el botón que publica y avisa.
      if (r && r.vueltas && typeof v2.abrirPublicar === 'function') v2.abrirPublicar();
    } catch (e) {
      say('No se pudo pasar al tablero: ' + ((e && e.message) || 'error'));
    } finally { st.ocupado = false; }
  }

  // El pedido de cada uno que tiene cuenta y no pidió (esSinPedido): salida con la
  // hora de «Deben estar» (la presentación en JMC; sin ella, 40 min después de la
  // recogida), llegada con la hora y el vuelo de la línea. Después se releen los
  // pedidos del día: el tablero los necesita con su punto, como a los demás.
  const masMin = (iso, n) => new Date(Date.parse(iso) + n * 60000).toISOString();
  const quienes = () => {
    const out = [];
    st.lectura.bloques.forEach((b, bi) => b.lineas.forEach((l, li) => l.personas.forEach((nombre, pi) => {
      const k = `${bi}.${li}.${pi}`, v = st.elegido[k];
      if (esSinPedido(v)) out.push({ k, b, l, nombre, v, auxId: v.slice(SIN.length) });
    })));
    return out;
  };
  // A quien no se le pudo crear: va en la ruta sin cuenta (lo de antes de 0153).
  const corto = (n) => String(n || '').trim().split(/\s+/).slice(0, 2).join(' ');
  function aGuest(f, motivo) { st.elegido[f.k] = GUEST; st.errores[f.k] = motivo; return `${corto(f.nombre)} (${motivo})`; }
  function sinPedidoAGuest(motivo) { return quienes().map((f) => aGuest(f, motivo)); }
  // Devuelve a quién NO se le pudo crear (nombre y motivo); a esos los deja sin cuenta.
  async function crearPedidos() {
    const faltan = quienes();
    st.errores = {}; st.creados = 0;
    if (!faltan.length) return [];
    if (!W.Api || typeof Api.adminCreateReservation !== 'function') return faltan.map((f) => aGuest(f, 'recarga la página'));
    const malos = [];
    for (const f of faltan) {
      const lle = esLlegada(f.b);
      const when = lle ? isoDe(f.l.dia, f.l.min)
        : (f.b.deadline && !f.b.deadline.mala ? isoDe(f.b.deadline.dia, f.b.deadline.min) : masMin(isoDe(f.l.dia, f.l.min), 40));
      // La base no deja pedir hacia atrás (2 h): esa vuelta ya pasó.
      if (Date.parse(when) < Date.now() - 100 * 60000) { malos.push(aGuest(f, 'su vuelta ya pasó')); continue; }
      try {
        f.rid = await Api.adminCreateReservation({ auxId: f.auxId, type: lle ? 'lle' : 'sal', whenIso: when,
          flight: lle ? (f.l.vuelo || null) : null, note: 'Desde la ruta de Julián.', acomodar: false });
      } catch (e) {
        const m = (e && e.message) || 'error';
        malos.push(aGuest(f, /Ya tiene una/.test(m) ? 'ya tenía un pedido cerca de esa hora: revísalo en Reservas' : m));
      }
    }
    const hechos = faltan.filter((f) => f.rid);
    if (hechos.length) {
      try { st.cands = await cargarCandidatos(st.dia); } catch (_) { /* abajo: no se pudo leer */ }
      hechos.forEach((f) => {
        if (!cand(f.rid)) { malos.push(aGuest(f, 'se le creó el pedido pero no se pudo leer: revísalo en Reservas')); return; }
        // Elegido a mano (no lo eligió el sistema): se aprende el apodo como siempre.
        if (st.auto[f.k] === f.v) st.auto[f.k] = f.rid;
        st.elegido[f.k] = f.rid; st.creados++;
      });
    }
    return malos;
  }

  // ── 5. El Excel del día (la estructura del Formulario) ──────────────────────
  const COLS = ['NOMBRE Y APELLIDO', 'FECHA', 'HORA DE PRESENTACIÓN', 'HORA DE LLEGADA', 'VUELO DE LLEGADA', '¿ES UNA RESERVA?', '¿ES UNA PERNOCTA?', 'CONJUNTO', 'SECTOR', 'TELÉFONO'];
  // Una fila por persona y día, como el Formulario: la salida en «presentación» y
  // la llegada en «llegada» (si alguien tiene dos del mismo tipo, va otra fila).
  function filasExcel(cands) {
    const por = new Map();
    cands.slice().sort((a, b) => (a.dia + a.dl).localeCompare(b.dia + b.dl)).forEach((c) => {
      const k = c.n + '|' + c.dia;
      let filas = por.get(k); if (!filas) { filas = []; por.set(k, filas); }
      let f = filas.find((x) => (c.type === 'sal' ? !x.pres : !x.lleg));
      if (!f) { f = { n: c.n, dia: c.dia, pres: '', lleg: '', vuelo: '', reserva: false, pernocta: false, zona: c.zona, sector: c.sector, tel: c.tel }; filas.push(f); }
      if (c.type === 'sal') f.pres = c.dl; else { f.lleg = c.dl; f.vuelo = c.vuelo || ''; }
      f.reserva = f.reserva || !!c.reserva; f.pernocta = f.pernocta || c.pernocta;
    });
    return [...por.values()].flat().sort((a, b) => (a.dia + (a.pres || a.lleg)).localeCompare(b.dia + (b.pres || b.lleg)));
  }
  // `diaPedido` (0130): el día que pide el aviso de las 7:40 p. m.; sin él, el de
  // la pantalla. El Excel no depende del tablero: lee los pedidos de ese día.
  async function excel(diaPedido) {
    const dia = (typeof diaPedido === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(diaPedido)) ? diaPedido : diaActual();
    if (!dia) { say('Elige primero el día en Rutas del día.'); return null; }
    if (typeof ExcelJS === 'undefined') { say('No se pudo cargar la librería de Excel. Revisa la conexión y reintenta.'); return null; }
    const cands = await cargarCandidatos(dia);
    // 0130 (lista de los jefes, 26-oct): la hoja RESPUESTAS es el consolidado del
    // corte (7:40 p. m. del día anterior, Ajustes), tal cual el Formulario. Lo que
    // se pidió después del corte («Late», Reservas) va aparte, en la hoja LATE, con
    // la hora en que se pidió: Julián lo programa con lo que vaya faltando.
    let cfg = null;
    try { cfg = W.Api && Api.getRequestCutoff ? await Api.getRequestCutoff() : null; } catch (_) { cfg = null; }
    const esLate = (c) => !!(cfg && W.Api && Api.isLateRequest && Api.isLateRequest(c.at, c.creada, cfg) === true);
    const late = cands.filter(esLate);
    const filas = filasExcel(cands.filter((c) => !esLate(c)));
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Rendio';
    const fila = (f) => ({
      'NOMBRE Y APELLIDO': f.n, 'FECHA': f.dia.split('-').reverse().join('/'), 'HORA DE PRESENTACIÓN': f.pres, 'HORA DE LLEGADA': f.lleg,
      'VUELO DE LLEGADA': f.vuelo, '¿ES UNA RESERVA?': f.reserva ? 'SI' : 'NO', '¿ES UNA PERNOCTA?': f.pernocta ? 'SI' : 'NO',
      'CONJUNTO': f.zona, 'SECTOR': f.sector, 'TELÉFONO': f.tel });
    const hoja = (nombre, cols) => {
      const ws = wb.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = cols.map((h) => ({ header: h, key: h, width: h === 'NOMBRE Y APELLIDO' ? 30 : (h.length < 12 ? 14 : h.length + 4) }));
      ws.getRow(1).font = { bold: true };
      return ws;
    };
    // 26-oct: filtros en la fila de títulos (la flechita de Excel en cada columna),
    // para que Julián filtre por sector, conjunto, hora… sin armarlos él.
    const filtros = (ws) => { ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, ws.rowCount), column: ws.columnCount } }; };
    const ws = hoja('RESPUESTAS', COLS);
    filas.forEach((f) => ws.addRow(fila(f)));
    filtros(ws);
    if (late.length) {
      const wl = hoja('LATE', COLS.concat(['PIDIÓ']));
      const pidio = new Map(late.map((c) => [c.n + '|' + c.dia, c.creada]));
      filasExcel(late).forEach((f) => {
        const t = pidio.get(f.n + '|' + f.dia);
        wl.addRow(Object.assign(fila(f), { 'PIDIÓ': t ? new Date(t).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '' }));
      });
      filtros(wl);
    }
    const buf = await wb.xlsx.writeBuffer();
    const nombre = `PROGRAMACIÓN RENDIO ${dia}.xlsx`;
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (_) { /* */ } }, 1000);
    } catch (e) { say('No se pudo descargar el Excel: ' + ((e && e.message) || 'error')); return null; }
    const corteTxt = cfg && W.Api && Api.hm12 ? Api.hm12(cfg.corte) : '7:40 p. m.';
    say(`Excel del ${diaTxt(dia)}: ${filas.length} filas (${cands.length - late.length} pedidos hasta las ${corteTxt})${late.length ? ` · ${late.length} Late en su hoja` : ''}.`);
    return { nombre, filas: filas.length, late: late.length, buf };
  }

  // 0130 · El aviso de las 7:40 p. m. («📋 El Excel de mañana está listo») abre
  // #/rutas?excel=AAAA-MM-DD: se abre esta hoja, se arma el Excel de ESE día y se
  // descarga solo. Si el teléfono no deja bajarlo sin un toque, queda el botón.
  async function ofrecer(dia) {
    if (!(typeof dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dia))) return null;
    let cfg = null;
    try { cfg = W.Api && Api.getRequestCutoff ? await Api.getRequestCutoff() : null; } catch (_) { cfg = null; }
    const corte = W.Api && Api.hm12 ? Api.hm12(cfg && cfg.corte != null ? cfg.corte : 1180) : '7:40 p. m.';
    const S = sheet();
    if (S) {
      S.open(S.head(`Excel del ${esc(diaTxt(dia))}`, `Lo pedido hasta las ${esc(corte)} de la víspera, como el Formulario. Lo que llegue después sale como «Late» en Reservas y en la hoja LATE.`)
        + '<div class="rv2-sh-body"><p class="rv2-impact" id="rj-xl-msg">Armando el Excel…</p></div>'
        + `<div class="rv2-sh-foot"><button class="rv2-btn" data-act="sclose">Cerrar</button><button class="rv2-btn rv2-btn--cta" data-rj="xl" data-dia="${esc(dia)}">Descargar</button></div>`);
      atar();
    }
    return descargarDelAviso(dia);
  }
  // 27-oct (Camilo): «no lo deja descargar sino una sola vez. Ayer cuando descargué
  // solo me mostró el del 27 una vez, después me descargaba era lo del 26». El aviso
  // de la noche baja el de MAÑANA (ofrecer), pero el botón «Excel del día» bajaba
  // siempre el día que está en pantalla, que de noche es el de hoy. Ahora, si son
  // distintos, pregunta cuál: mañana primero.
  const hoyBog = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  function elegirExcel() {
    const enPantalla = diaActual();
    const hoy = hoyBog(), manana = sumarDia(hoy, 1);
    const dias = [...new Set([manana, enPantalla].filter(Boolean))];
    const S = sheet();
    if (dias.length <= 1 || !S) return excel(enPantalla || manana);
    const que = (d) => { const t = [d === manana ? 'Mañana' : d === hoy ? 'Hoy' : '', d === enPantalla ? 'el que estás viendo' : ''].filter(Boolean).join(' · '); return t.charAt(0).toUpperCase() + t.slice(1); };
    S.open(S.head('¿El Excel de qué día?', 'Lo pedido hasta el corte de la víspera, como el Formulario. Lo que llegó después va en la hoja LATE.')
      + '<div class="rv2-sh-body"><div style="display:flex;flex-direction:column;gap:8px">'
      + dias.map((d) => `<button class="rv2-opt" data-rj="xl" data-dia="${esc(d)}"><span class="t"><b>${esc(diaTxt(d))}</b></span><small>${esc(que(d))}</small></button>`).join('')
      + '</div><p class="rv2-impact" id="rj-xl-msg" hidden></p></div>'
      + '<div class="rv2-sh-foot"><button class="rv2-btn" data-act="sclose">Cerrar</button></div>');
    atar();
    return null;
  }
  async function descargarDelAviso(dia) {
    const r = await excel(dia);
    const m = document.getElementById('rj-xl-msg');
    if (m) m.hidden = false;
    // En la hoja del aviso hay un botón «Descargar»; en la de elegir, se toca el día otra vez.
    const otraVez = document.querySelector('#rv2-sheet .rv2-btn[data-rj="xl"]') ? 'toca «Descargar»' : 'toca el día otra vez';
    if (m) m.textContent = r
      ? `Listo: ${diaTxt(dia)} · ${r.filas} ${r.filas === 1 ? 'fila' : 'filas'}${r.late ? ` · ${r.late} Late en su hoja` : ''}. Si no se descargó solo, ${otraVez}.`
      : `No se pudo armar el Excel. ${otraVez[0].toUpperCase() + otraVez.slice(1)} para intentar otra vez.`;
    return r;
  }

  // ── 6. El día con la ruta de Julián ────────────────────────────────────────
  // Cada vuelta pegada se ve en dos lugares: en el día SOLO de Julián (diaHTML, en
  // lugar del tablero) y en el día MEZCLADO, dentro de la lista del tablero en su
  // hora (filaLista; arriba queda solo la barra: barraHTML). Su estado y sus botones
  // son los mismos en los dos.
  // 0137: la hora que se lee de cada vuelta (la de Julián): la salida de JMC en una
  // llegada, la primera recogida en una salida.
  const horaDe = (v) => {
    const gente = [...(v.atendidas || []), ...(v.pendientes || [])].sort((a, b) => a.order - b.order);
    return v.type === 'lle' ? v.startAt : ((gente[0] && gente[0].etaAt) || v.startAt);
  };
  // Pendientes de los jefes (26-oct): lo terminado baja a un renglón al final (10 min
  // después de su última entrega; la que pasó su hora sin marcar y la delegada
  // pasada, también). fin.ocultaDesde lo calcula Api._opResultado.
  const bajaDeLista = (v) => (v.fin && v.fin.ocultaDesde ? Date.now() >= v.fin.ocultaDesde
    : v.status === 'completed' || !!(v.fin && (v.fin.estado === 'ok' || v.fin.estado === 'bad')));
  const diaUi = { verHechas: false };
  const gentePeg = (v) => [...(v.atendidas || []), ...(v.pendientes || [])].sort((a, b) => a.order - b.order);
  // El resultado de la vuelta (0137): antes «En curso» salía con cualquier parada
  // marcada y se quedaba así todo el día, porque la base nunca la cierra.
  const finPeg = (v) => (v.fin && v.fin.estado) || '';
  const arrancoPeg = (v) => finPeg(v) === 'curso' || (!finPeg(v) && (v.status === 'in_progress' || (v.atendidas || []).length > 0));
  function horaPeg(v) {
    const g = gentePeg(v);
    return v.type === 'lle' ? bogHM(v.startAt) : (g[0] && g[0].etaAt ? bogHM(g[0].etaAt) : bogHM(v.startAt));
  }
  // [clave, texto] — el texto va sin escapar: se escapa donde se pinta.
  function estadoPeg(v) {
    const fe = finPeg(v);
    return v.status === 'completed' || fe === 'ok' ? ['hecha', `Terminada${v.fin && v.fin.at ? ' ' + v.fin.at : ''}`]
      : fe === 'bad' ? ['hecha', `Terminada · ${(v.fin.motivos || []).join(' · ')}`]
      : fe === 'sinmarcar' ? ['pasada', `Pasó su hora · ${v.fin.faltan === 1 ? '1 parada' : `${v.fin.faltan} paradas`} sin marcar`]
      : fe === 'delegada' ? ['delegada', `Delegada${v.delegateName ? ' · ' + v.delegateName : ''} · ya pasó su hora`]
      : arrancoPeg(v) ? ['curso', v.delegated ? 'En curso · delegada' : `En curso · ${v.conductor}`]
        : v.delegated ? ['delegada', v.delegateName ? `Delegada · ${v.delegateName}${v.delegatePhone ? ' · ' + v.delegatePhone : ''}` : 'Delegada · la hace alguien de afuera']
          : v.driverProfileId ? ['tomada', `Tomada por ${v.conductor}${v.placa ? ' · ' + v.placa : ''}`]
            : ['libre', 'Disponible'];
  }
  // Las acciones de una vuelta pegada (o que armó el sistema) que no ha arrancado:
  // [{ k, attrs, t }]. k: 'hora' | 'drv' | 'quien' | 'deleg'; attrs: los data-rj-* de
  // siempre (los lee el clic de abajo); t: el texto del botón.
  // 22-dic-2026: salen como lista porque en Asignación la tarjeta ya solo muestra UNA
  // (el conductor) y lo demás va en la hoja «⋯» (admin-rutas-v2.js · openMasPeg). El
  // día SOLO pegado (diaHTML) las sigue pintando todas con botonesPeg.
  function accionesPeg(v) {
    if (v.status === 'completed' || arrancoPeg(v) || ['ok', 'bad', 'sinmarcar', 'delegada'].includes(finPeg(v))) return [];
    const t0 = horaPeg(v);
    // 0126: delegar (o devolver) mientras no haya arrancado. Aplica al momento.
    const quienes = gentePeg(v).map((g) => g.name.split(' ')[0] + (g.guest ? ' (sin cuenta)' : '')).join(', ');
    const out = [];
    // 0145: correr la hora de ESTA vuelta sin volver a pegar el día.
    if (W.Api && W.Api.adminManualRouteSetTimes) out.push({ k: 'hora', attrs: `data-rj-hora="${esc(v.id)}"`, t: 'Cambiar hora' });
    // 0129: el jefe le da la vuelta a un conductor (o se la quita) sin que la tome.
    if (W.Api && W.Api.setVueltaDriver) out.push({ k: 'drv', attrs: `data-rj-drv="${esc(v.id)}" data-hora="${esc(t0)}" data-actual="${esc(v.driverProfileId || '')}"`, t: v.driverProfileId ? 'Cambiar conductor' : 'Asignar conductor' });
    // 0131: a quién se delegó (de la libreta o a mano); una delegada lo puede cambiar.
    if (v.delegated && W.Api && W.Api.delegateRoute) out.push({ k: 'quien', attrs: `data-rj-deleg="${esc(v.id)}" data-on="1" data-hora="${esc(t0)}" data-quienes="${esc(quienes)}" data-tomada="" data-dn="${esc(v.delegateName || '')}" data-dp="${esc(v.delegatePhone || '')}"`, t: v.delegateName ? 'Cambiar a quién' : 'A quién' });
    out.push({ k: 'deleg', attrs: `data-rj-deleg="${esc(v.id)}" data-on="${v.delegated ? 0 : 1}" data-hora="${esc(t0)}" data-quienes="${esc(quienes)}" data-tomada="${!v.delegated && v.driverProfileId ? esc(v.conductor) : ''}"`, t: v.delegated ? 'Devolver' : 'Delegar' });
    return out;
  }
  const botonesPeg = (v) => accionesPeg(v).map((a) => `<button class="rv2-btn rv2-btn--sm" ${a.attrs}>${a.t}</button>`).join('');
  // El encabezado del día pegado: cuántas, cuántas sin tomar o delegadas, y
  // «Volver a pegar», «Excel del día» y «Quitar la ruta».
  // Libres y delegadas se cuentan entre las que siguen en la lista; aparte, las terminadas.
  function cabezaPeg(todas, dia, mixto) {
    const vs = todas.filter((v) => !bajaDeLista(v)), hechas = todas.length - vs.length;
    const libres = vs.filter((v) => !v.driverProfileId && !v.delegated && v.status !== 'completed').length;
    const delegadas = vs.filter((v) => v.delegated).length;
    const n = mixto ? `${todas.length} ${todas.length === 1 ? 'vuelta pegada' : 'vueltas pegadas'}` : `${todas.length} vueltas`;
    return `<div class="rj-dia-h"><div><b>Ruta de Julián · ${esc(diaTxt(dia))}</b><span>${n} · ${libres ? `${libres} sin tomar` : 'todas tomadas'}${delegadas ? ` · ${delegadas} ${delegadas === 1 ? 'delegada' : 'delegadas'}` : ''}${hechas ? ` · ${hechas} ${hechas === 1 ? 'terminada' : 'terminadas'}` : ''}</span></div>`
      + '<div class="rj-dia-a"><button class="rv2-btn rv2-btn--sm" data-rj-dia="pegar">Volver a pegar</button><button class="rv2-btn rv2-btn--sm" data-rj-dia="excel">Excel del día</button>'
      + `<button class="rv2-btn rv2-btn--sm" data-rj-dia="quitar"${mixto ? ' data-mixto="1"' : ''}>Quitar la ruta</button></div></div>`;
  }
  // Día SOLO de Julián: la lista de sus vueltas en lugar del tablero, en el orden de
  // la hora que se lee; lo terminado baja a un renglón al final (pendientes, 26-oct).
  function diaHTML(vueltas, dia, otras) {
    const todas = (vueltas || []).slice().sort((a, b) => Date.parse(horaDe(a)) - Date.parse(horaDe(b)));
    const hechas = todas.filter(bajaDeLista);
    const vs = todas.filter((v) => !bajaDeLista(v));
    let h = `<div class="rj-dia" data-k="julian">${cabezaPeg(todas, dia, false)}`;
    if (otras) h += `<p class="rj-note">Además hay ${otras} ${otras === 1 ? 'vuelta' : 'vueltas'} del tablero publicadas ese día.</p>`;
    if (!vs.length && hechas.length) h += '<p class="rj-note">Ya terminaron todas las vueltas de este día. Quedan abajo, por si quieres revisarlas.</p>';
    const fila = (v) => {
      const gente = gentePeg(v), estado = estadoPeg(v);
      return `<div class="rj-v" data-st="${estado[0]}" data-julian="${esc(v.id)}"><div class="rj-v-t"><b>${esc(horaPeg(v))}</b><small>${v.type === 'lle' ? 'Llegada' : 'Salida'}</small></div>`
        + `<div class="rj-v-m"><span>${esc(gente.map((g) => g.name.split(' ')[0]).join(', ') || '—')}</span>`
        + `<small>${esc([v.deadlineAt ? 'Deben estar ' + bogHM(v.deadlineAt) : '', v.nota || '', `${gente.length} ${gente.length === 1 ? 'persona' : 'personas'}`].filter(Boolean).join(' · '))}</small></div>`
        + `<div class="rj-v-r"><span class="rj-v-st">${esc(estado[1])}</span>${botonesPeg(v)}</div></div>`;
    };
    vs.forEach((v) => { h += fila(v); });
    if (hechas.length) {
      h += `<button class="rj-hechas" data-rj-dia="hechas" aria-expanded="${diaUi.verHechas}"><b>✓ ${hechas.length} ${hechas.length === 1 ? 'vuelta terminada' : 'vueltas terminadas'}</b><small>${diaUi.verHechas ? 'Ocultar' : 'Ver'}</small></button>`;
      if (diaUi.verHechas) hechas.forEach((v) => { h += fila(v); });
    }
    return h + '</div>';
  }
  // Día MEZCLADO (audios de los jefes, 26-oct-2026, 4:22 p. m.: «no lo está montando
  // en el listado con el resto del itinerario poniéndolo en orden de horas, sino que
  // lo deja aparte, arriba»). Arriba queda solo esta barra; cada vuelta va en la lista
  // del tablero, en su hora (admin-rutas-v2.js · renderList → filaLista).
  function barraHTML(vueltas, dia) {
    return `<div class="rj-dia rj-barra is-mixto" data-k="julian">${cabezaPeg(vueltas || [], dia, true)}`
      + '<p class="rj-note">Van en la lista, en su hora, con la etiqueta «Ruta de Julián»: los conductores las toman en su app y Publicar el tablero no las toca.</p></div>';
  }
  // Una vuelta pegada como fila de la lista del tablero: la misma forma que las del
  // tablero (hora a la izquierda; tipo, quién la hace y la gente a la derecha), con
  // los nombres completos (los jefes no sabían si «Paula» era Paula Londoño) y sus
  // botones. No se abre en el detalle ni recibe gente arrastrada: no es del tablero.
  // o: { hl(texto) para resaltar lo buscado, aux(rid) → el pedido (conjunto, reserva),
  //      fin: 'ok' | 'bad' | 'sinmarcar' | '' }.
  function filaLista(v, o) {
    o = o || {};
    const hl = typeof o.hl === 'function' ? o.hl : esc;
    const aux = typeof o.aux === 'function' ? o.aux : () => null;
    const gente = gentePeg(v), estado = estadoPeg(v), lle = v.type === 'lle';
    const t0 = horaPeg(v), dl = !lle && v.deadlineAt ? bogHM(v.deadlineAt) : '';
    const pad2 = (hm) => (/^\d:/.test(hm) ? '0' + hm : hm);
    // Una llegada de reserva en el hotel sale del hotel (0121); si no, de JMC.
    const lugares = [...new Set(gente.map((g) => { const a = aux(g.rid); const P = a && a.reserva && W.Api && Api.reservePlace ? Api.reservePlace(a.reserva) : null; return P && P.hotel ? 'del ' + P.name : 'de JMC'; }))];
    const sub = lle ? `Sale ${lugares.join(' y ')} → casas` : (dl ? 'Recoge → deben estar en JMC' : 'Primera recogida');
    // 17-nov-2026 (Julián: «solamente la hora a la que aterriza el avión»): una
    // llegada se lee por la hora del vuelo, no por la salida de JMC. La arma el
    // tablero (admin-rutas-v2.js · vistaFila) para que las tres clases de fila
    // digan lo mismo; sin ella (día solo pegado, pruebas) queda como antes.
    const L = lle && o.llegada && typeof o.llegada.hora === 'function' ? o.llegada : null;
    const cuando = L
      ? `${L.html || `<b class="mono">${esc(L.hm)}</b><small${L.late ? ' class="late"' : ''}>${esc(L.rotulo)}${L.txt ? ' · ' + esc(L.txt) : ''}</small>`}${lugares.some((x) => x !== 'de JMC') ? `<small>${esc(sub)}</small>` : ''}`
      // 9-dic-2026 (Harold: «las salidas no nos aparecen a qué horas tiene presentación
      // cada uno»): debajo va la presentación que pidió cada quien (la arma el tablero,
      // admin-rutas-v2.js · presVista); sin ella queda como antes.
      : `<b class="mono">${esc(pad2(t0))}${dl ? ' → ' + esc(pad2(dl)) : ''}</b><small>${esc(sub)}</small>${!lle && o.salida && o.salida.html ? o.salida.html : ''}`;
    const que = [v.nota || '', `${gente.length} ${gente.length === 1 ? 'persona' : 'personas'}`].filter(Boolean).join(' · ');
    // Cómo terminó (0137 de los pendientes: «Terminada 4:05», «Pasó su hora · …»), como en el tablero.
    const resultado = estado[0] === 'hecha' || estado[0] === 'pasada'
      ? `<small${finPeg(v) === 'bad' ? ' class="late"' : (estado[0] === 'hecha' ? ' class="done"' : '')}>${esc(estado[1])}</small>` : '';
    // 22-dic-2026 · UNA acción a la vista: el conductor. Si el tablero pasa o.conductor
    // (quien pinta el botón) y o.mas (el «⋯»), quién la hace ES el botón —se toca y se
    // cambia— y lo demás (Cambiar hora, Delegar, Cancelar traslado, pasar a alguien) va
    // en la hoja de «⋯». Sin ellos (otra pantalla, pruebas viejas) la fila sale como antes.
    const aDrv = typeof o.conductor === 'function' && typeof o.mas === 'function' ? accionesPeg(v).find((a) => a.k === 'drv') : null;
    const drv = (cls, html) => (aDrv ? o.conductor(aDrv.attrs, cls, html, v) : `<span class="drv${cls ? ' ' + cls : ''}">${html}</span>`);
    const quien = estado[0] === 'libre' ? (aDrv ? drv('none', 'Asignar conductor') + '<span class="rv2-drvnote">Disponible · nadie la ha tomado</span>' : '<span class="drv none">Disponible · nadie la ha tomado</span>')
      : estado[0] === 'delegada' ? drv('deleg', hl(estado[1]))
        : estado[0] === 'tomada' ? drv('', hl(estado[1]))
          : `<span class="drv">${v.delegated ? 'Delegada' + (v.delegateName ? ' · ' + hl(v.delegateName) : '') : hl(v.conductor)}</span>`;
    const chips = gente.map((g) => {
      const a = aux(g.rid) || {};
      const lugar = a.zona || '';
      // 0167: la cajita se arrastra o se toca para pasarla a otra vuelta (admin-rutas-v2.js · openPasar).
      const mv = o.pasar && g.rid && (v.pendientes || []).includes(g) && !arrancoPeg(v) && v.status !== 'completed'
        ? ` draggable="true" role="button" tabindex="0" data-pasar="${esc(g.rid)}" data-act="pasar" data-rid="${esc(g.rid)}" data-from="${esc(v.id)}" data-tipo="${lle ? 'lle' : 'sal'}" data-nm="${esc(g.name || 'Tripulante')}" title="Arrástralo a otra vuelta o tócalo para pasarlo"` : '';
      // 17-nov: en una llegada, junto al nombre va la hora de SU vuelo (como en el tablero).
      const hv = L && a.dl ? L.hora(a) : '';
      return `<span class="rv2-p ${mv ? 'rv2-p--mv' : 'is-fijo'}"${mv}>${!lle && g.etaAt ? `<span class="mono">${esc(pad2(bogHM(g.etaAt)))}</span>` : (hv ? `<span class="mono">${esc(hv)}</span>` : '')}<span class="nm">${hl(g.name)}${g.guest ? ' <em>(sin cuenta)</em>' : ''}</span>${lugar ? `<span class="pl">${hl(lugar)}</span>` : ''}</span>`;
    }).join('');
    const btns = botonesPeg(v);
    const mas = btns && typeof o.mas === 'function' ? o.mas(v, `${lle ? 'Llegada' : 'Salida'} de las ${t0}`) : '';
    const aria = `Ruta de Julián, ${lle ? 'llegada' : 'salida'}${L ? ', ' + L.rotulo.toLowerCase() + ' ' + L.hm : ' de las ' + t0}, ${estado[1]}, ${gente.map((g) => g.name).join(', ')}`;
    return `<div class="rv2-row rv2-row--julian" data-julian="${esc(v.id)}" data-st="${estado[0]}" data-s="${estado[0] === 'libre' ? 'nodriver' : 'ok'}"${o.fin ? ` data-fin="${o.fin}"` : ''} aria-label="${esc(aria)}">`
      + `<div class="when">${cuando}<small>${esc(que)}</small>${resultado}</div>`
      + `<div class="main"><div class="l1"><span class="rv2-pill ${lle ? 'llegada' : 'salida'}">${lle ? 'Llegada' : 'Salida'}</span>`
      + '<span class="tag rj-tag" title="La pegó Julián: la toman los conductores en su app y Publicar el tablero no la toca">Ruta de Julián</span>'
      + `${quien}${estado[0] === 'curso' ? ' <span class="tag">en curso</span>' : ''}${!mas && btns && typeof o.cancelar === 'function' ? o.cancelar((v.pendientes || []).map((g) => ({ rid: g.rid, nm: g.name || 'Tripulante' }))) : ''}</div>`
      + `<div class="people">${chips}</div>${mas || (btns ? `<div class="rj-acts">${btns}</div>` : '')}</div></div>`;
  }

  // ── 7. «Cambiar hora» de UNA vuelta pegada (0145) ───────────────────────────
  // Pedido de los jefes (audio del 26-oct, 4:22 p. m.): «que uno seleccione una ruta
  // y le deje cambiar las horas». En una salida, la hora de cada recogida y el «Deben
  // estar»; en una llegada, cuando sale el carro. Mover la primera corre las demás y
  // el «Deben estar» igual (lo que no se haya tocado a mano). La base avisa a cada
  // tripulante su hora nueva y al conductor que la tomó; nadie más se toca.
  const hm24 = (iso) => { try { return iso ? new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : ''; } catch (_) { return ''; } };
  const diaBog = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  // «16:50» → la fecha y hora más cercana a `ref` (23:50 → 0:10 es del día siguiente).
  function isoCerca(hm, ref) {
    const m = toMin(hm); if (m == null || !ref) return null;
    const d = diaBog(ref);
    const ops = [-1, 0, 1].map((n) => isoDe(sumarDia(d, n), m));
    return ops.sort((a, b) => Math.abs(Date.parse(a) - Date.parse(ref)) - Math.abs(Date.parse(b) - Date.parse(ref)))[0];
  }
  const pegadaPorId = (id) => { const v2 = V2(); const vs = (v2 && typeof v2.pegadas === 'function' && v2.pegadas()) || []; return vs.find((x) => x.id === id) || null; };
  function abrirHora(id) {
    const S = sheet(); const v = pegadaPorId(id);
    if (!S || !v) return;
    const lle = v.type === 'lle';
    // 21-dic-2026: la hoja dice «el orden de recogida es el de las horas», así que las filas salen
    // por hora (en empate, por su orden en la base). Una vuelta con horas cambiadas con la función
    // vieja podía tener `stop_order` distinto del de las horas.
    const gente = gentePeg(v).filter((g) => g.stopId).map((g, i) => ({ g, i, at: Date.parse(g.etaAt || v.startAt || '') }))
      .sort((a, b) => (isFinite(a.at) && isFinite(b.at) ? a.at - b.at : 0) || a.i - b.i).map((x) => x.g);
    st.hora = { id, lle, antes: horaPeg(v), orden: gente.map((g) => g.stopId), firma: null };
    const fila = (attrs, txt, valor) => `<label class="rj-h-p"><input type="time" class="rj-h-in" ${attrs} value="${esc(valor)}"><span>${txt}</span></label>`;
    // 21-dic-2026: lo que cada quien pidió (presentación) junto a su hora, para ver de un vistazo si cabe.
    const pedido = (rid) => { try { const x = V2() && typeof V2().auxPedido === 'function' ? V2().auxPedido(rid) : null; return x || null; } catch (_) { return null; } };
    const cuerpo = lle
      ? fila(`data-rj-h="start" data-orig="${esc(v.startAt || '')}"`, `Sale a recogerlos · ${esc(gente.map((g) => g.name).join(', ') || '—')}`, hm24(v.startAt))
      : '<div class="rj-h-rows">' + gente.map((g, i) => {
        const a = pedido(g.rid);
        const pres = a && !g.guest && !a.guest && a.dl && a.type !== 'lle' ? a.dl : '';
        const nom = String(g.name || 'Tripulante');
        return '<div class="rj-h-row">'
          + fila(`data-rj-h="stop" data-i="${i}" data-stop="${esc(g.stopId)}" data-orig="${esc(g.etaAt || v.startAt || '')}" data-nm="${esc(nom.split(' ')[0])}"${pres ? ` data-pres="${esc(pres)}"` : ''}`,
            `${esc(nom)}${g.guest ? ' <em>(sin cuenta)</em>' : ''}${pres ? `<small class="rj-h-pres">se presenta ${esc(pres)}</small>` : ''}`, hm24(g.etaAt || v.startAt))
          + `<span class="rj-h-mv"><button type="button" class="rv2-btn rv2-btn--sm" data-rj="sube" aria-label="Subir a ${esc(nom)}: cambia su hora con la de arriba">↑</button>`
          + `<button type="button" class="rv2-btn rv2-btn--sm" data-rj="baja" aria-label="Bajar a ${esc(nom)}: cambia su hora con la de abajo">↓</button></span></div>`;
      }).join('') + '</div>'
        + fila(`data-rj-h="dl" data-orig="${esc(v.deadlineAt || '')}"`, '<b>Deben estar</b> en JMC', hm24(v.deadlineAt));
    const regla = !lle && gente.length > 1
      ? '<p class="rv2-impact" id="rj-h-orden">El orden de recogida es el de las horas: se recoge primero a quien tiene la hora más temprana. Para cambiar el orden usa ↑ y ↓: la persona cambia su hora con la de al lado.</p>' : '';
    S.open(S.head(`Cambiar hora · ${lle ? 'llegada' : 'salida'} de las ${esc(st.hora.antes)}`, lle
      ? 'La hora en que el carro sale a recogerlos. A cada tripulante le llega su hora nueva y al conductor que la tomó, que la vuelta cambió.'
      : 'Si mueves la primera recogida, las demás y el «Deben estar» se corren igual. A cada tripulante le llega su hora nueva y al conductor que la tomó, que la vuelta cambió.')
      + `<div class="rv2-sh-body rj-hora">${regla}${cuerpo}<div class="rj-aviso" id="rj-h-aviso" hidden></div><p class="rj-warn" id="rj-h-msg" hidden></p></div>`
      + '<div class="rv2-sh-foot"><button class="rv2-btn" data-act="sclose">Cancelar</button><button class="rv2-btn rv2-btn--cta" data-rj="hora-ok">Guardar y avisar</button></div>');
    atar();
    pintarMv();
    const p1 = document.querySelector('#rv2-sheet .rj-h-in'); if (p1 && typeof p1.focus === 'function') p1.focus();
  }
  // Subir y bajar: la persona cambia su hora con la de la vecina y su fila se mueve con ella.
  // El orden de recogida es el de las horas (la base lo renumera al guardar).
  function pintarMv() {
    const filas = [...document.querySelectorAll('#rv2-sheet .rj-h-row')];
    filas.forEach((f, i) => {
      const u = f.querySelector('[data-rj="sube"]'), d = f.querySelector('[data-rj="baja"]');
      if (u) u.disabled = i === 0;
      if (d) d.disabled = i === filas.length - 1;
    });
    filas.forEach((f, i) => { const x = f.querySelector('.rj-h-in'); if (x) x.setAttribute('data-i', String(i)); });
  }
  function moverHora(btn, dir) {
    const fila = btn.closest('.rj-h-row'); if (!fila) return;
    const vecina = dir < 0 ? fila.previousElementSibling : fila.nextElementSibling;
    if (!vecina || !vecina.classList.contains('rj-h-row')) return;
    const a = fila.querySelector('.rj-h-in'), b = vecina.querySelector('.rj-h-in');
    const va = a.value, vb = b.value, oa = a.getAttribute('data-orig') || '', ob = b.getAttribute('data-orig') || '';
    a.value = vb; b.value = va; a.setAttribute('data-orig', ob); b.setAttribute('data-orig', oa);
    a.setAttribute('data-tocado', '1'); b.setAttribute('data-tocado', '1');
    if (dir < 0) fila.parentNode.insertBefore(fila, vecina); else fila.parentNode.insertBefore(vecina, fila);
    pintarMv(); limpiarAviso();
    const otra = btn.disabled ? fila.querySelector(dir < 0 ? '[data-rj="baja"]' : '[data-rj="sube"]') : btn;
    if (otra && typeof otra.focus === 'function') otra.focus();
  }
  function limpiarAviso() {
    if (st.hora) st.hora.firma = null;
    const sh = document.getElementById('rv2-sheet'); if (!sh) return;
    const av = sh.querySelector('#rj-h-aviso'); if (av) { av.hidden = true; av.innerHTML = ''; }
    const ok = sh.querySelector('[data-rj="hora-ok"]'); if (ok && !ok.disabled) ok.textContent = 'Guardar y avisar';
  }
  // Mover la primera (o la salida de una llegada) corre lo que no se tocó a mano.
  function correrHora(inp) {
    inp.setAttribute('data-tocado', '1');
    const sh = document.getElementById('rv2-sheet'); if (!sh) return;
    if (!(inp.getAttribute('data-rj-h') === 'stop' && inp.getAttribute('data-i') === '0')) return;
    const orig = inp.getAttribute('data-orig'), nuevo = isoCerca(inp.value, orig);
    if (!orig || !nuevo) return;
    const delta = Date.parse(nuevo) - Date.parse(orig);
    sh.querySelectorAll('.rj-h-in').forEach((x) => {
      if (x === inp || x.getAttribute('data-tocado') === '1') return;
      const o = x.getAttribute('data-orig'); if (!o) return;
      x.value = hm24(new Date(Date.parse(o) + delta).toISOString());
    });
  }
  // Quién se presenta antes del «Deben estar» (deadline, ISO). ins: las horas de las recogidas.
  function deben(ins, deadline) {
    const out = [];
    if (!deadline) return out;
    ins.forEach((x) => {
      const pres = x.getAttribute('data-pres'); if (!pres) return;
      const at = isoCerca(x.value, x.getAttribute('data-orig')), p = at ? isoCerca(pres, at) : null;
      if (!p) return;
      const min = Math.round((Date.parse(deadline) - Date.parse(p)) / 60000);
      if (min > 0) out.push({ nm: x.getAttribute('data-nm') || 'Alguien', pres: bogHM(p), min, pm: Date.parse(p) });
    });
    return out.sort((a, b) => a.pm - b.pm);
  }
  async function guardarHora() {
    const sh = document.getElementById('rv2-sheet'); if (!sh || !st.hora || st.ocupado) return;
    const msg = sh.querySelector('#rj-h-msg');
    const decir = (t) => { if (msg) { msg.textContent = t; msg.hidden = !t; } };
    const ins = [...sh.querySelectorAll('.rj-h-in')];
    const de = (k) => ins.filter((x) => x.getAttribute('data-rj-h') === k);
    let args, nueva;
    if (st.hora.lle) {
      const x = de('start')[0];
      const at = x && isoCerca(x.value, x.getAttribute('data-orig'));
      if (!at) { decir('Pon la hora en que sale el carro.'); return; }
      args = { start: at }; nueva = bogHM(at);
    } else {
      const stops = de('stop').map((x) => ({ stop_id: x.getAttribute('data-stop'), at: isoCerca(x.value, x.getAttribute('data-orig')) }));
      if (!stops.length || stops.some((p) => !p.at)) { decir('Cada recogida necesita su hora.'); return; }
      const ultima = stops.reduce((m, p) => Math.max(m, Date.parse(p.at)), 0);
      const dx = de('dl')[0];
      let deadline = null;
      if (dx && dx.value) {
        deadline = isoCerca(dx.value, dx.getAttribute('data-orig') || new Date(ultima).toISOString());
        if (Date.parse(deadline) < ultima) { decir(`«Deben estar» (${bogHM(deadline)}) queda antes de la última recogida (${bogHM(new Date(ultima).toISOString())}).`); return; }
      }
      args = { stops, deadline };
      nueva = bogHM(stops.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0].at);
      // 21-dic-2026 (Lina, 16:50, con «Deben estar» 17:05): antes de guardar, si «Deben estar»
      // queda después de la presentación de alguien se dice quién y se pide confirmación. Se
      // compara con el «Deben estar» (no con la llegada que calcula la base): se llama por su nombre.
      // No bloquea: el jefe puede tener una razón que el sistema no conoce.
      const tardes = deben(de('stop'), deadline);
      const firma = JSON.stringify([deadline, tardes.map((t) => t.nm + t.pres)]);
      if (tardes.length && st.hora.firma !== firma) {
        st.hora.firma = firma;
        const av = sh.querySelector('#rj-h-aviso');
        if (av) {
          av.innerHTML = `<b>Con «Deben estar» a las ${esc(bogHM(deadline))}, alguien se presenta antes:</b><ul>`
            + tardes.map((t) => `<li>${esc(t.nm)} se presenta ${esc(t.pres)} · deben estar ${esc(bogHM(deadline))} (${t.min} min después)</li>`).join('')
            + '</ul>Puedes corregir las horas o guardar de todos modos.'
            + ' <button type="button" class="rv2-btn rv2-btn--sm" data-rj="hora-corregir">Corregir</button>';
          av.hidden = false;
        }
        const okb = sh.querySelector('[data-rj="hora-ok"]'); if (okb) okb.textContent = 'Guardar de todos modos';
        return;
      }
    }
    decir('');
    st.ocupado = true;
    const ok = sh.querySelector('[data-rj="hora-ok"]'); if (ok) { ok.disabled = true; ok.textContent = 'Guardando…'; }
    try {
      const r = await Api.adminManualRouteSetTimes(st.hora.id, args);
      const S = sheet(); if (S) S.close();
      const n = (r && r.notified) || 0;
      // 21-dic-2026: la base (0200) devuelve `tarde` (quién llega después de presentarse) y
      // `orden`. Contra la función vieja no vienen: todo es opcional y nada falla sin ellos.
      const tarde = r && Array.isArray(r.tarde) ? r.tarde : [];
      const horaTxt = (x) => { if (x == null || x === '') return ''; const s = String(x); return /^\d{1,2}:\d{2}$/.test(s) ? s.replace(/^0/, '') : (bogHM(s) || s); };
      // `tarde` trae a quien se presenta antes de la llegada + el colchón del sistema. Con
      // holgura negativa llega DESPUÉS de presentarse; con cero o más llega a tiempo, con poco margen.
      const dePres = (t) => (horaTxt(t.presentacion) ? ' (' + horaTxt(t.presentacion) + ')' : '');
      const hol = (t) => (t && t.holgura_min != null && t.holgura_min !== '' && isFinite(Number(t.holgura_min)) ? Math.round(Number(t.holgura_min)) : null);
      const textoTarde = (t) => {
        const h = hol(t), nm = t.nombre || 'Alguien';
        return h == null ? `${nm}: revisa su presentación${dePres(t)}`
          : h < 0 ? `${nm} llega ${-h} min después de su presentación${dePres(t)}`
          : `${nm} llega a tiempo, con solo ${h} min de margen${dePres(t)}`;
      };
      const avisoTarde = tarde.length ? ' · ' + tarde.slice().sort((x, y) => (hol(x) == null ? 0 : hol(x)) - (hol(y) == null ? 0 : hol(y))).map(textoTarde).join(' · ') : '';
      // Reordenó (subió o bajó a alguien) pero la base todavía no devuelve el orden: la función vieja.
      const porHora = st.hora.lle ? [] : ins.filter((x) => x.getAttribute('data-rj-h') === 'stop').map((x, i) => ({ id: x.getAttribute('data-stop'), at: Date.parse(isoCerca(x.value, x.getAttribute('data-orig')) || ''), i }))
        .sort((p, q) => p.at - q.at || p.i - q.i).map((x) => x.id);
      const cambioOrden = !st.hora.lle && st.hora.orden && porHora.join() !== st.hora.orden.join();
      const faltaOrden = cambioOrden && !(r && Array.isArray(r.orden)) ? ' · Ojo: la base todavía no reordena la lista (falta la actualización 0200); las horas sí quedaron.' : '';
      say(r && r.unchanged ? 'No cambió ninguna hora.'
        : `${st.hora.lle ? 'Llegada' : 'Salida'} de las ${st.hora.antes}${nueva && nueva !== st.hora.antes ? ` ahora a las ${nueva}` : ': horas cambiadas'}${n ? ` · avisamos a ${n} ${n === 1 ? 'tripulante' : 'tripulantes'}` : ''}${r && r.driver_notified ? ' y al conductor' : ''}.${avisoTarde}${faltaOrden}`,
        tarde.length || faltaOrden ? 12000 : 0);
      const dia = diaActual();
      if (dia && V2() && typeof V2().cargarDia === 'function') await V2().cargarDia(dia);
    } catch (e) {
      decir('No se pudo: ' + ((e && e.message) || 'error'));
      if (ok) { ok.disabled = false; ok.textContent = st.hora && st.hora.firma ? 'Guardar de todos modos' : 'Guardar y avisar'; }
    } finally { st.ocupado = false; }
  }
  // 22-dic-2026 · Preguntar con la hoja de la app (RendioRutasV2.confirmar), no con el
  // cuadro del navegador: mismo texto y misma consecuencia («Sí» sigue; «No» no hace nada).
  const preguntar = (texto, si) => {
    const v = V2();
    if (v && typeof v.confirmar === 'function') return v.confirmar(texto, { si });
    say('No se pudo preguntar: recarga la página para terminar de actualizar la app.');
    return Promise.resolve(false);
  };
  // 22-dic-2026 · El conductor de una vuelta pegada (o que armó el sistema) en DOS
  // toques: tocar el conductor → elegir. Antes salía una lista desplegable dentro de la
  // tarjeta y había que tocar «Asignar» (cuatro toques, y en el celular quedaba
  // apretada). Elegir hace lo mismo que hacía «Asignar»: guarda ya
  // (admin_route_set_driver), avisa y vuelve a leer el día.
  let drvAbierta = 0;
  function elegirConductor(id, hora, actual) {
    const S = V2() && V2()._sheet; if (!S) return;
    drvAbierta = Date.now();
    const lista = ((W.rt && W.rt.drivers) || (typeof rt !== 'undefined' && rt.drivers) || []).slice()
      .filter((d) => d && d.id && d.id !== actual)
      .sort((a, b) => String(a.n || '').localeCompare(String(b.n || ''), 'es'));
    const opt = (val, t, sub, cls) => `<button type="button" class="rv2-opt${cls || ''}" data-rj-drv-pick="${esc(val)}" data-id="${esc(id)}" data-hora="${esc(hora)}" data-nombre="${esc(t)}"><span class="t"><b>${esc(t)}</b></span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
    S.open(S.head('Conductor de esta vuelta', `Vuelta de las ${esc(hora)} · al tocar un conductor se guarda y se avisa ya, sin Publicar`)
      + '<div class="rv2-sh-body"><div id="rj-drv-opts" role="group" aria-label="Conductor de esta vuelta" style="display:flex;flex-direction:column;gap:8px">'
      + (lista.length ? lista.map((d) => opt(d.id, d.n || 'Conductor', d.tel || '')).join('') : '<p class="rv2-impact">No hay otros conductores para elegir.</p>')
      + (actual ? opt('__none', 'Sin conductor', 'Vuelve a la lista para que la tomen.', ' rv2-opt--drop') : '')
      + '</div></div><div class="rv2-sh-foot"><button class="rv2-btn" data-act="sclose">Cancelar</button></div>');
  }
  // El clic de los botones de una vuelta pegada. Se ata a #routes-v2 (la lista) y a
  // #rv2-sheet: desde el 22-dic «Cambiar hora» y «Delegar» van en la hoja «⋯».
  async function alClic(e) {
    // 0145: «Cambiar hora» → la hoja con las horas de esa vuelta.
    const hb = e.target.closest('[data-rj-hora]');
    if (hb) { abrirHora(hb.getAttribute('data-rj-hora')); return; }
    // 0129: el conductor → la hoja con la lista; elegir guarda al momento.
    const dv = e.target.closest('[data-rj-drv]');
    if (dv) { elegirConductor(dv.getAttribute('data-rj-drv'), dv.getAttribute('data-hora'), dv.getAttribute('data-actual') || ''); return; }
    const pk = e.target.closest('[data-rj-drv-pick]');
    if (pk) {
      if (pk.disabled) return;
      // Sin botón de confirmar: un doble toque sobre la tarjeta no elige lo que quede bajo
      // el dedo cuando sube la hoja (solo cuenta para una persona, no para las pruebas).
      if (e.isTrusted && Date.now() - drvAbierta < 400) return;
      const val = pk.getAttribute('data-rj-drv-pick'), hora = pk.getAttribute('data-hora');
      const todos = [...document.querySelectorAll('#rv2-sheet [data-rj-drv-pick]')];
      todos.forEach((b) => { b.disabled = true; });
      try {
        const r = await Api.setVueltaDriver(pk.getAttribute('data-id'), val === '__none' ? null : val);
        const nombre = val === '__none' ? '' : pk.getAttribute('data-nombre') || 'el conductor';
        if (V2() && V2()._sheet) V2()._sheet.close();
        say(val === '__none'
          ? `La vuelta de las ${hora} quedó sin conductor: vuelve a la lista para que la tomen.`
          : `${nombre} hace la vuelta de las ${hora}${r && r.notified ? ` · avisamos a ${r.notified} ${r.notified === 1 ? 'tripulante' : 'tripulantes'}` : ''}.`);
        const dia = diaActual();
        if (dia && V2() && typeof V2().cargarDia === 'function') await V2().cargarDia(dia);
      } catch (err) { todos.forEach((b) => { b.disabled = false; }); say('No se pudo: ' + ((err && err.message) || 'error')); }
      return;
    }
    const dl = e.target.closest('[data-rj-deleg]');
    if (dl) {
      const on = dl.getAttribute('data-on') === '1';
      const hora = dl.getAttribute('data-hora'), quienes = dl.getAttribute('data-quienes'), tomada = dl.getAttribute('data-tomada');
      // 0131: delegar A ALGUIEN (libreta o a mano) en la hoja «Delegar a…» de Asignación.
      if (on && V2() && typeof V2().delegar === 'function' && W.Api && Api.delegateRoute) {
        const id = dl.getAttribute('data-rj-deleg');
        const dn = dl.getAttribute('data-dn') || '', dp = dl.getAttribute('data-dp') || '';
        V2().delegar({
          titulo: 'Delegar a…',
          sub: `Vuelta de las ${esc(hora)}${quienes ? ' · ' + esc(quienes) : ''}${tomada ? ` · ${esc(tomada)} la había tomado: se le avisa que ya no la hace` : ''} · se le avisa a cada tripulante quién lo recoge y su número`,
          actual: dn ? { name: dn, phone: dp } : null,
          // Caja (0188): de qué vuelta es el valor que se pone en la hoja.
          caja: { day: diaActual(), ref: 'ra:' + id, label: 'Vuelta de las ' + hora },
          publicar: async (name, phone) => {
            const r = await Api.delegateRoute(id, name, phone);
            say(r && r.unchanged ? `La vuelta de las ${hora} ya estaba con ${name}.` : `Vuelta de las ${hora} delegada a ${name}${r && r.notified ? ` · avisamos a ${r.notified} ${r.notified === 1 ? 'tripulante' : 'tripulantes'}` : ''}.`);
            const dia = diaActual();
            if (dia && V2() && typeof V2().cargarDia === 'function') await V2().cargarDia(dia);
          },
        });
        return;
      }
      const pregunta = on
        ? `¿Delegar la vuelta de las ${hora}${quienes ? ' (' + quienes + ')' : ''}? La hace alguien de afuera: ningún conductor la verá y a cada tripulante le llega «Tu servicio fue delegado, te contactaremos por WhatsApp».${tomada ? ` ${tomada} la había tomado: se le avisa que ya no la hace.` : ''}`
        : `¿Devolver la vuelta de las ${hora}? Vuelve a la lista para que un conductor la tome, y se le avisa al tripulante.`;
      const id = dl.getAttribute('data-rj-deleg'), enHoja = !!dl.closest('#rv2-sheet');
      if (!(await preguntar(pregunta, on ? 'Sí, delegar' : 'Sí, devolver'))) return;
      // Venía de la hoja «⋯» (que volvió a quedar abierta al responder): ya no hace falta.
      if (enHoja && V2() && V2()._sheet) V2()._sheet.close();
      dl.disabled = true;
      try {
        const r = await Api.setRouteDelegated(id, on);
        say(on ? `Vuelta de las ${hora} delegada${r && r.notified ? ` · avisamos a ${r.notified} ${r.notified === 1 ? 'tripulante' : 'tripulantes'}` : ''}.` : `Vuelta de las ${hora} devuelta: ya la pueden tomar.`);
        const dia = diaActual();
        if (dia && V2() && typeof V2().cargarDia === 'function') await V2().cargarDia(dia);
      } catch (err) { dl.disabled = false; say('No se pudo: ' + ((err && err.message) || 'error')); }
      return;
    }
    const b = e.target.closest('[data-rj-dia]'); if (!b) return;
    const k = b.getAttribute('data-rj-dia');
    if (k === 'hechas') { diaUi.verHechas = !diaUi.verHechas; const v2 = V2(); if (v2 && typeof v2.render === 'function') v2.render(); return; }
    if (k === 'pegar') abrir();
    else if (k === 'excel') elegirExcel();
    else if (k === 'quitar') {
      const dia = diaActual(); if (!dia) return;
      const pregunta = b.getAttribute('data-mixto') === '1'
        ? `¿Quitar la ruta de Julián del ${diaTxt(dia)}? Se borran sus vueltas que no han arrancado (también las ya tomadas) y esos tripulantes quedan sin carro en el tablero: ubícalos y publica. Las vueltas del tablero no cambian.`
        : `¿Quitar la ruta de Julián del ${diaTxt(dia)}? Se borran las vueltas que no han arrancado (también las ya tomadas) y el día vuelve al tablero.`;
      if (!(await preguntar(pregunta, 'Sí, quitar la ruta'))) return;
      try {
        const n = await Api.adminManualRouteClear(dia);
        say(`Se quitaron ${n} vueltas de la ruta de Julián.`);
        if (V2() && typeof V2().cargarDia === 'function') await V2().cargarDia(dia);
      } catch (err) { say('No se pudo quitar: ' + ((err && err.message) || 'error')); }
    }
  }
  let atadoDia = false;
  function atarDia() {
    if (atadoDia) return;
    const root = document.getElementById('routes-v2'); if (!root) return;
    atadoDia = true;
    root.addEventListener('click', alClic);
    const hoja = document.getElementById('rv2-sheet');
    if (hoja) hoja.addEventListener('click', alClic);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', atarDia); else atarDia();

  W.RendioRutaJulian = { abrir, excel, elegirExcel, ofrecer, diaHTML, barraHTML, filaLista, abrirHora, botones: botonesPeg, acciones: accionesPeg,
    _leer: leer, _emparejar: emparejar, _filasExcel: filasExcel, _st: st, _norm: norm, _isoCerca: isoCerca,
    _bloques: () => bloquesParaBase(), _paraTablero: () => vueltasParaTablero() };
})();
