// driver-rutas.js — Ruta del conductor v2.
//
// DISEÑO: entrega del diseñador del 12-oct-2026 (Visual/entrega-ruta-conductor-2026-10-12/:
// rt-core, rt-screens, rt-exec, rt-sheets, rt-app .jsx + rt.css sobre el sistema rx del
// auxiliar). Se porta FIEL: mismas clases, misma estructura, mismos textos y las mismas
// animaciones (el CSS lo copia regla por regla _portar-css-ruta-conductor.mjs →
// rt-conductor.css; los ajustes de la app viven en rt-conductor-app.css). Ver
// [feedback-seguir-diseno-ux] y [feedback-animaciones-fieles].
//
// Lo que el prototipo simulaba se conecta a lo real:
//   · mapa abstracto (RtMap)        → Leaflet + OSM con el tono del diseño: mismos pines
//                                     numerados, tramos hechos / ahora / siguientes, y el
//                                     carro en la posición REAL del GPS (sin GPS no hay carro).
//   · datos demo (RT_V)             → Api.listMyVueltasForDriver (vueltas publicadas).
//   · tell() de la demo             → los avisos los manda la base (0097) al cambiar el estado.
//   · código validado en el cliente → driver_board_with_code (la base lo vuelve a validar).
//   · distancia simulada            → GPS en vivo (una sola distancia).
//
// CAMBIOS DE LÓGICA de la entrega (README, «Cambios que tocan lógica»):
//   1. La ubicación sigue activa al salir de Ejecución mientras la vuelta esté en curso
//      (barra «Ruta en curso» para volver con un toque).
//   2. «Llegué al aeropuerto» en llegadas compara con el GPS: si está lejos, pide confirmar
//      antes de avisar a los auxiliares. Lo mismo con «Llegué» en una casa: el aviso falso
//      «¡Tu conductor llegó!» le llegaba igual al tripulante.
//   3. «No se presentó» pide confirmación.
//   4. Chat con cualquier auxiliar de la vuelta desde el Detalle y la lista del aeropuerto.
//   5. Una sola distancia en Ejecución: la del GPS en vivo.
//
// Escrituras a la base: si no hay señal, se encolan (localStorage) y se reintentan en el
// siguiente punto de GPS o al volver la conexión. El avance local nunca se bloquea.

(function () {
  'use strict';

  // ── Constantes ────────────────────────────────────────────────────────────────
  const MDE = { lat: 6.1715, lng: -75.4270 };
  const PING_MS = 6000;                       // cada cuánto se escribe la posición
  const FL_POLL_MS = 120000;                  // cada cuánto se relee el estado de los vuelos
  const FAR_APT_KM = 1.5;                     // «Llegué al aeropuerto» lejos de JMC
  const FAR_HOME_KM = 0.6;                    // «Llegué» lejos de la casa
  const RT_ON = ['onboard', 'nocode', 'delivered'];
  const RT_NO = ['noshow', 'notarrived'];
  const RT_RES = { onboard: ['A bordo', 'ok'], nocode: ['A bordo sin código', 'warn'], noshow: ['No se presentó', 'err'], notarrived: ['No llegó al aeropuerto', 'err'], delivered: ['Entregado', 'ok'] };
  const RT_QR = ['Ya llegué, estoy afuera', 'Voy 5 min tarde', 'Estoy en la portería', 'No encuentro la dirección'];
  const RT_KINDS = [['mec', 'Falla mecánica', 'Wrench'], ['tra', 'Trancón', 'Traffic'], ['dir', 'No encuentro la dirección', 'MapPin'], ['otr', 'Otra cosa', 'Help']];
  const RT_CAT = { mec: 'vehicle_problem', tra: 'traffic', dir: 'wrong_address', otr: 'other' };

  // Íconos que la ruta agrega a los del auxiliar (rt-core.jsx, Object.assign(RXI, …)).
  // Se inyectan en el mismo sprite #rx-sprite con los trazos copiados tal cual.
  const RT_ICONS = {
    Expand: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
    Bag: '<rect x="5" y="7" width="14" height="13" rx="2"/><path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7"/><line x1="9" y1="11" x2="9" y2="16"/><line x1="15" y1="11" x2="15" y2="16"/>',
    Quiet: '<path d="M11 5 6 9H2v6h4l5 4z"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/>',
    Send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    Door: '<path d="M4 21h16"/><path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><circle cx="14.5" cy="12" r="1"/>',
    Note: '<path d="M4 4h16v12H8l-4 4z"/><line x1="8" y1="8.5" x2="16" y2="8.5"/><line x1="8" y1="12" x2="13" y2="12"/>',
    Help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.2 9a3 3 0 0 1 5.8 1c0 2-3 2.8-3 2.8"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    Traffic: '<rect x="8" y="2" width="8" height="20" rx="3"/><circle cx="12" cy="7" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="17" r="1.5"/>',
    Ban: '<circle cx="12" cy="12" r="9.5"/><line x1="5.3" y1="5.3" x2="18.7" y2="18.7"/>',
    Play: '<polygon points="7 4 20 12 7 20 7 4"/>',
  };

  // ── Estado ────────────────────────────────────────────────────────────────────
  const RT = {
    profile: null, source: 'empty', driverProfileId: null, vueltas: [], loaded: false,
    libres: [],                // 0125: vueltas de la ruta de Julián que nadie ha tomado
    stack: [],                 // capas sobre Mi día: { id:'detail'|'exec'|'done', vid, key }
    maps: {},                  // key de capa (o 'big') → manejador del mapa
    sheet: null,               // { kind, close, ... }
    unread: {}, lastMsg: {}, unreadPoll: null,
    chat: null, chatMsgs: [], chatPoll: null, chatSending: false, chatWarned: false,
    watchId: null, sharing: false, lastPos: null, lastPingAt: 0,
    tick: null, toastT: null, pushT: null, bound: false, open: false,
    code: {},                  // rid → { val, st }   (código que se está escribiendo)
    nc: {},                    // rid → true  («No tiene el código» elegido)
    ask: {},                   // rid → 'nocode'|'notarrived'  (confirmación en la fila)
    report: null, busy: false, keySeq: 0,
    flPoll: null,              // relee el estado de los vuelos cada 2 min con la ruta abierta
    showDone: false,           // «Completadas» abierta (se cierra cada vez que se entra a la ruta)
    showPast: false,           // 0137: «Pasaron sin marcar» abierta (igual)
    fl: null,                  // la hoja «Ver avión» abierta: { vid, code, libre, map, plane, timer }
    vista: 'mias',             // 0169: 'mias' | 'equipo' | 'vuelos' (el interruptor de Mi día)
    board: null,               // 0169: { day, vueltas } de driver_day_board
    boardPoll: null, boardErr: '', boardAt: 0,
    showTeamDone: false, showFlPast: false,
    vivoPoll: null, vivoAt: 0, vivoBusy: false,   // 17-nov: «Mis vueltas» se trae sola
    nuevas: {},                // assignmentId → hasta cuándo lleva la etiqueta «Nueva»
    avisadas: {},              // firma de la vuelta ya anunciada (no repetir el aviso)
    porVer: [],                // 26-dic: [{ aid, nueva }] avisos que el conductor aún no ha visto
    faltaEncajar: false,       // 26-dic: hay una lista más nueva esperando a que termine lo que hace
  };
  window.DriverRutas = { open: rtOpen, close: rtClose, background: rtBackground, deepLink: rtDeepLink };

  // ── Utilidades ────────────────────────────────────────────────────────────────
  const host = () => document.getElementById('driver-ruta-root');
  // 0205 · La operación nueva (driver-op.js). Encendida, ella pinta y este archivo sigue
  // siendo el motor: avance, GPS, cola sin señal, vuelos y chat. Apagada, nada cambia.
  const OP = () => (window.DriverOp && DriverOp.on() ? DriverOp : null);
  const ui = () => document.getElementById('driver-ruta-ui');
  // Búsquedas DENTRO de la ruta (y no «#driver-ruta-ui X» sobre el documento: el motor de
  // selectores de jsdom, el de las pruebas, no resuelve bien ese descendiente).
  const uiq = (sel) => { const u = ui(); return u ? u.querySelector(sel) : null; };
  const uiqa = (sel) => { const u = ui(); return u ? [...u.querySelectorAll(sel)] : []; };
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const first = (n) => String(n || '').trim().split(/\s+/)[0] || '';
  const initials = (n) => (window.AuxRxUI ? AuxRxUI.initials(n) : (first(n)[0] || 'A').toUpperCase());
  const waitMin = () => (typeof state !== 'undefined' && state.settings && state.settings.aux_wait_minutes != null) ? Number(state.settings.aux_wait_minutes) : 5;
  // 0163: con el despacho encendido las llegadas las reparte el sistema.
  const despachoOn = () => typeof state !== 'undefined' && !!state.settings && state.settings.despacho_activo === true;
  const waitSec = () => Math.max(60, waitMin() * 60);
  const key = () => 'k' + (++RT.keySeq);
  const fmtSec = (sec) => { const s = Math.max(0, Math.ceil(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const kmTxt = (k) => `${k.toFixed(1).replace('.', ',')} km`;
  function hav(a, b) {
    const R = 6371, r = (x) => x * Math.PI / 180;
    const dLat = r(b[0] - a[0]), dLng = r(b[1] - a[1]);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  function bogHM(d) {
    try { return new Date(d).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }); }
    catch (e) { return ''; }
  }
  // «LUN 12 OCT» (rt-core.jsx, RT_DAY), del día de Bogotá AAAA-MM-DD.
  const DOW = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];
  const MON = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
  function fmtDay(day) {
    const d = day || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d); if (!m) return 'HOY';
    const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
    return `${DOW[dt.getUTCDay()]} ${+m[3]} ${MON[+m[2] - 1]}`;
  }
  // La vuelta de después de medianoche que es del turno de esta noche (opDay ≠ day,
  // ver listMyVueltasForDriver): «Madrugada del MAR 21 OCT». 20-oct-2026.
  const madrugadaDe = (v) => (v && v.opDay && v.day && v.day !== v.opDay ? `Madrugada del ${fmtDay(v.day)}` : '');
  function hmToMin(hm) { const m = /^(\d{1,2}):(\d{2})/.exec(hm || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; }

  // Sprite: los íconos del auxiliar (AuxRxUI) + los de la ruta.
  function ensureIcons() {
    const sp = window.AuxRxUI ? AuxRxUI.ensureSprite() : null;
    if (!sp) return;
    Object.keys(RT_ICONS).forEach((n) => {
      if (document.getElementById('rx-' + n)) return;
      const sym = document.createElementNS('http://www.w3.org/2000/svg', 'symbol');
      sym.setAttribute('id', 'rx-' + n); sym.setAttribute('viewBox', '0 0 24 24');
      sym.innerHTML = RT_ICONS[n];
      sp.appendChild(sym);
    });
  }
  // <Ic n s style/> del diseño, con el mismo marcado que AuxRxUI.ic.
  function ic(n, s, style) {
    s = s == null ? 20 : s;
    return '<svg class="rx-ic lucide" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"'
      + (style ? ' style="' + esc(style) + '"' : '') + '><use href="#rx-' + n + '"></use></svg>';
  }
  function attrs(a) {
    if (!a) return '';
    return Object.keys(a).map((k) => (a[k] == null || a[k] === false) ? '' : ' ' + k + (a[k] === true ? '' : '="' + esc(a[k]) + '"')).join('');
  }
  // <RxBtn kind icon className …/>
  function btn(label, o) {
    o = o || {};
    return '<button type="button" class="rx-btn ' + (o.kind || 'pri') + (o.cls ? ' ' + o.cls : '') + '"' + (o.disabled ? ' disabled' : '')
      + (o.style ? ' style="' + esc(o.style) + '"' : '') + attrs(o.attrs) + '>' + (o.icon ? ic(o.icon, 19) : '') + esc(label) + '</button>';
  }
  const av = (ini, size) => '<span class="rx-av ' + (size || 'md') + '">' + esc(ini) + '</span>';
  const chip = (icon, tone, text) => '<span class="rt-chip ' + (tone || '') + '">' + (icon ? ic(icon, 13) : '') + '<span class="rt-chip-t">' + esc(text) + '</span></span>';
  const check = (size, tone) => '<div class="rx-check t-' + (tone || 'ok') + '" style="width:' + size + 'px;height:' + size + 'px"><svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"></circle><polyline points="15 27 23 35 38 18"></polyline></svg></div>';
  function confetti() {
    const C = ['#F26522', '#10B981', '#F59E0B', '#6A3FC0', '#3B82F6']; let h = '';
    for (let i = 0; i < 26; i++) h += '<i style="left:' + ((i * 37) % 100) + '%;animation-delay:' + ((i % 8) * 60) + 'ms;--r:' + ((i * 53) % 360) + 'deg;--c:' + C[i % C.length] + '"></i>';
    return '<div class="rx-confetti">' + h + '</div>';
  }

  // ── Modelo: vueltas de la API → forma del diseño ─────────────────────────────
  const tone = (v) => v.type === 'llegada'
    ? { c: 'var(--r-a2h)', s: 'var(--r-a2h-soft)', fg: 'var(--rx-ok)', l: 'Llegada' }
    : { c: 'var(--r-h2a)', s: 'var(--r-h2a-soft)', fg: 'var(--rx-acc)', l: 'Salida' };
  const crew = (v) => v.legs.filter((l) => l.k !== 'apt');
  const vById = (id) => RT.vueltas.find((v) => v.id === id);
  const S = (v) => v._s;
  const legNum = (v, i) => v.legs.slice(0, i + 1).filter((l) => l.k !== 'apt').length;
  const names = (v) => { const f = crew(v).map((c) => first(c.name)); return f.length > 1 ? `${f.slice(0, -1).join(', ')} y ${f[f.length - 1]}` : (f[0] || ''); };
  const quiet = (l) => !!(l && l.quiet === true && l.level === 'private' && l.privateStatus === 'approved');
  // La dirección escrita en el registro ya trae la unidad («Olivar · Torre 2 · 504»):
  // se agrega solo si no está, para no pintarla dos veces.
  const hasUnit = (l) => !!(l.unit && String(l.addr || '').toLowerCase().includes(String(l.unit).toLowerCase()));
  const unitTxt = (l) => (l.unit && !hasUnit(l) ? l.unit : '');

  // Presentación en MDE de una salida = la hora límite más temprana de su gente.
  // (9-dic: en orden de hora real, no de texto: con 23:45 y 00:05 la primera es 23:45.)
  function present(v) {
    const t = horasPres(crew(v));
    return t.length ? t[0].hm : '';
  }
  // 9-dic-2026 (Harold: «las horas de las llegadas están segmentadas, nos aparece a qué
  // horas llegan; pero las salidas no nos aparecen a qué horas tiene presentación cada
  // uno»): la presentación de CADA persona de una salida (la que pidió), juntando a
  // quienes tienen la misma, en orden. Quien va sin cuenta no tiene y no sale aquí.
  //   gente: [{ name, dl: '07:30', reqAt }] → [{ hm, ms, n: ['Laura', …] }]
  function horasPres(gente) {
    const por = new Map();
    (gente || []).forEach((l) => {
      const hm = l.dl || '';
      if (!hm) return;
      const ms = l.reqAt ? Date.parse(l.reqAt) : NaN;
      const g = por.get(hm) || { hm, ms: isFinite(ms) ? ms : null, n: [] };
      g.n.push(first(l.name) || 'Tripulante');
      por.set(hm, g);
    });
    return [...por.values()].sort((a, b) => (a.ms != null && b.ms != null ? a.ms - b.ms : a.hm < b.hm ? -1 : a.hm > b.hm ? 1 : 0));
  }
  //   { lista, varias, hm (la primera) } | null (es una llegada, o nadie tiene presentación)
  function presDe(v) {
    if (!v || v.type !== 'salida') return null;
    const lista = horasPres(crew(v));
    return lista.length ? { lista, varias: lista.length > 1, hm: lista[0].hm } : null;
  }
  // «07:30 Laura, Lady · 07:45 Dayana»
  const presQuienes = (P) => P.lista.map((g) => `${g.hm} ${g.n.join(', ')}`).join(' · ');
  // Fin de la vuelta: salida → presentación; llegada → entrega estimada de la última casa.
  function endOf(v) {
    if (v.type === 'salida') return present(v);
    const c = crew(v); const last = c[c.length - 1];
    return (last && last.eta) || '';
  }
  // Duración estimada (min): distancia por carretera aprox. + 3 min por parada.
  function minsOf(v) {
    const pts = v.legs.filter((l) => l.lat != null).map((l) => [l.lat, l.lng]);
    let km = 0; for (let i = 1; i < pts.length; i++) km += hav(pts[i - 1], pts[i]) * 1.4;
    return Math.max(8, Math.round(km / 30 * 60 + crew(v).length * 3));
  }
  function soon(v) {
    if (!v.startAt) return '';
    const m = Math.round((Date.parse(v.startAt) - Date.now()) / 60000);
    if (m >= 60) return `En ${Math.floor(m / 60)} h`;
    if (m > 0) return `Arranca en ${m} min`;
    return `Salía a las ${v.start}`;
  }
  // Vuelo de la vuelta: uno solo si todos comparten el mismo.
  //   { code, st, tone, e, quienes, reqAt } | null
  // e = el estado que guardó la base (Flightradar24), o null. Se busca con el día
  // de la HORA PEDIDA del tripulante (reqDay = el flight_date con que se guarda),
  // no con el de la vuelta: el mismo vuelo sale todos los días, y una llegada de
  // las 23:50 que se recoge a las 00:10 no debe leer el vuelo de mañana.
  // Hasta el 26-oct-2026 solo se veía el código: describir no estaba exportado.
  const flCode = (c) => String(c || '').replace(/[\s-]/g, '').toUpperCase();
  function flightOf(v, leg) {
    const codes = leg ? [flCode(leg.flight)].filter(Boolean) : [...new Set(crew(v).map((l) => flCode(l.flight)).filter(Boolean))];
    if (codes.length !== 1) return null;
    const code = codes[0];
    const con = crew(v).filter((l) => flCode(l.flight) === code);
    const ref = con.find((l) => l.reqDay) || {};
    let st = '', tn = '', e = null;
    try {
      if (window.RendioVuelos && RendioVuelos.describir) {
        e = RendioVuelos.para(code, ref.reqDay || v.day, v.type === 'llegada' ? 'lle' : 'sal');
        const d = RendioVuelos.describir(e, Date.now());
        if (d) {
          st = d.text.replace(/^[^·]*·\s*/, '');
          // «a tiempo» sin hora no le dice al conductor cuándo aterriza.
          if (/^a tiempo/.test(st) && (e.estimatedAt || e.schedAt)) st = st.replace(/^a tiempo/, 'a tiempo · ' + bogHM(e.estimatedAt || e.schedAt));
          tn = d.tone === 'ok' ? 'ok' : d.tone === 'warn' ? 'warn' : d.tone === 'bad' ? 'err' : '';
        }
      }
    } catch (e2) { /* sin dato de vuelo: solo el código */ }
    return { code, st, tone: tn, e: e || null, quienes: con.map((l) => l.name), reqAt: ref.reqAt || null };
  }
  // 17-nov-2026 (Harold: «a veces recogemos gente de diferentes vuelos, necesitamos
  // ver todos»): TODOS los vuelos de la vuelta, uno por código. flightOf(v) sigue
  // dando uno solo (o null si hay varios) para lo que necesita «el» vuelo.
  function flightsOf(v) {
    const vistos = new Set(), out = [];
    crew(v).forEach((l) => { const c = flCode(l.flight); if (!c || vistos.has(c)) return; vistos.add(c); const f = flightOf(v, l); if (f) out.push(f); });
    return out;
  }
  // 17-nov-2026 (Julián: «quitar esa hora aproximada a la que van a salir a puertas,
  // solamente la hora en la que aterriza el vuelo… y que se actualice sola»): una
  // LLEGADA se lee por la hora de su vuelo, no por la de recoger en JMC (v.start),
  // que es un cálculo del sistema y se confundía con la de aterrizaje. Con varios
  // vuelos manda el último que aterriza. Quien no tiene vuelo (tierra, reserva en
  // hotel) muestra la hora que dio. v.start sigue por dentro (orden, «arranca en»).
  //   { hm, rot: 'Aterriza' | 'Aterrizó' | 'Sale del terminal' | …, nota } | null
  //   null = es una salida, o no se sabe ninguna hora (queda v.start).
  // 17-nov-2026 (Harold: «debería salir la hora y la persona que aterriza cuando son
  // varias; cuando solo es una, pues solo una hora; así mismo la información a los
  // conductores»): la hora de CADA persona de una llegada (la de su vuelo en vivo si
  // se sabe; si no, la que pidió), juntando a quienes tienen la misma, en orden.
  //   [{ hm, ms, n: ['Laura', …], marca: '' | 'hotel' | 'terminal' | 'aterrizó', tarde }]
  function horasLle(gente, dia) {
    const por = new Map();
    (gente || []).forEach((l) => {
      const code = flCode(l.flight), pedida = l.reqAt ? Date.parse(l.reqAt) : NaN;
      let e = null;
      if (code) {
        try { e = window.RendioVuelos && RendioVuelos.para ? RendioVuelos.para(code, l.reqDay || dia, 'lle') : null; } catch (_) { e = null; }
        if (e && e.status === 'unknown') e = null;
      }
      let ms = Date.parse((e && (e.actualAt || e.estimatedAt || e.schedAt)) || '');
      // A más de 6 h de lo pedido es otro vuelo (el de mañana, un código repetido).
      if (!isFinite(ms) || (isFinite(pedida) && Math.abs(ms - pedida) > 6 * 3600000)) { ms = pedida; e = null; }
      if (!isFinite(ms)) return;
      const hm = bogHM(ms), g = por.get(hm) || { hm, ms, n: [], marca: '', tarde: '' };
      g.n.push(first(l.name) || 'Tripulante');
      const landed = !!e && e.status === 'landed';
      const m = l.reserva ? 'hotel' : !code ? 'terminal' : landed ? 'aterrizó' : '';
      if (m && !g.marca) g.marca = m;
      if (e && !landed && (e.status === 'cancelled' || (e.delayMin != null && e.delayMin >= 30))) g.tarde = e.status === 'cancelled' ? 'cancelado' : `${e.delayMin} min tarde`;
      por.set(hm, g);
    });
    return [...por.values()].sort((a, b) => a.ms - b.ms);
  }
  // «23:30 Laura · 23:40 Lady · 23:55 Dayana (hotel)» y «23:30–23:55».
  const lleQuienes = (L) => (L.lista || []).map((g) => `${g.hm} ${g.n.join(', ')}${g.marca ? ` (${g.marca})` : ''}${g.tarde ? ` · ${g.tarde}` : ''}`).join(' · ');
  const lleRango = (L) => (L.varias ? `${L.lista[0].hm}–${L.lista[L.lista.length - 1].hm}` : L.hm);
  function llegadaDe(v) {
    const L = llegadaUna(v);
    if (!L) return null;
    L.lista = horasLle(crew(v), v.day);
    L.varias = L.lista.length > 1;
    return L;
  }
  function llegadaUna(v) {
    if (!v || v.type !== 'llegada') return null;
    let top = null;
    flightsOf(v).forEach((f) => {
      const e = f.e && f.e.status !== 'unknown' ? f.e : null;
      const iso = (e && (e.actualAt || e.estimatedAt || e.schedAt)) || f.reqAt;
      const ms = iso ? Date.parse(iso) : NaN;
      if (isFinite(ms) && (!top || ms > top.ms)) top = { ms, e };
    });
    if (top) {
      const e = top.e, d = e ? e.delayMin : null, landed = !!e && e.status === 'landed';
      const nota = !e || landed ? '' : e.status === 'cancelled' ? 'cancelado' : e.status === 'diverted' ? 'desviado'
        : [e.status === 'in_air' ? 'en vuelo' : '', d == null ? '' : d >= 5 ? `${d} min tarde` : d <= -5 ? `${-d} min antes` : (e.status === 'in_air' ? '' : 'a tiempo')].filter(Boolean).join(' · ');
      return { hm: bogHM(top.ms), rot: landed ? 'Aterrizó' : 'Aterriza', nota };
    }
    const con = crew(v).filter((l) => l.dl);
    if (!con.length) return null;
    const vuelo = con.filter((l) => flCode(l.flight));
    const hm = (vuelo.length ? vuelo : con).map((l) => l.dl).sort().pop();
    return { hm, nota: '', rot: vuelo.length ? 'Aterriza' : con.every((l) => l.reserva) ? 'Termina la asignación' : (con.length > 1 ? 'Salen del terminal' : 'Sale del terminal') };
  }
  // La hora que se lee de una vuelta: en una llegada, la del vuelo.
  const horaV = (v) => { const L = llegadaDe(v); return L ? lleRango(L) : v.start; };
  const lleTxt = (L) => L.rot.toLowerCase() + (L.nota ? ' · ' + L.nota : '');
  // «Ver avión» solo en llegadas (Flightradar24 sigue las llegadas a JMC) y solo con
  // el seguimiento encendido: apagado, la hoja diría siempre lo mismo.
  const flSeguible = (v, f) => !!(f && v.type === 'llegada' && window.RendioVuelos && RendioVuelos.habilitada && RendioVuelos.habilitada() === true);
  // Cómo va el vuelo, para el conductor: { t (título), s (detalle), tone }.
  function flSituacion(f, now) {
    const e = f && f.e, ref = f && f.reqAt ? Date.parse(f.reqAt) : null, H = 3600000;
    const origen = e && window.RendioVuelos && RendioVuelos.aeropuerto ? RendioVuelos.aeropuerto(e.originIcao) : null;
    const desde = origen ? origen.city : (e && e.originIcao) || '';
    const d = e ? e.delayMin : null;
    const atraso = d == null ? '' : d >= 5 ? `${d} min tarde` : d <= -5 ? `${-d} min antes` : 'a tiempo';
    const atTone = d == null ? '' : d >= 30 ? 'err' : d >= 5 ? 'warn' : 'ok';
    if (!e) {
      if (ref && now < ref - 2 * H) return { t: 'Todavía no se sigue', s: `Flightradar24 lo empieza a seguir 2 horas antes: desde las ${bogHM(ref - 2 * H)}.`, tone: '' };
      if (ref && now > ref + 3 * H) return { t: 'Sin datos del vuelo', s: 'Flightradar24 no lo vio.', tone: 'err' };
      return { t: 'Esperando a Flightradar24', s: 'Todavía no hay datos de este vuelo.', tone: '' };
    }
    if (e.status === 'unknown') {
      if (ref && now > ref + 3 * H) return { t: 'No apareció en Flightradar24', s: 'Pregúntale a coordinación por este vuelo.', tone: 'err' };
      return { t: 'Flightradar24 todavía no lo ve', s: 'Puede que no haya despegado o que la aerolínea use otro número.', tone: '' };
    }
    if (e.status === 'cancelled') return { t: 'Vuelo cancelado', s: 'Pregúntale a coordinación qué hacer.', tone: 'err' };
    if (e.status === 'diverted') return { t: 'Vuelo desviado', s: 'No va a llegar a JMC. Pregúntale a coordinación.', tone: 'err' };
    if (e.status === 'landed') return { t: `Aterrizó ${bogHM(e.actualAt || e.estimatedAt || e.schedAt)}`, s: atraso ? `Llegó ${atraso}` : 'Ya está en JMC', tone: 'ok' };
    if (e.status === 'in_air') return { t: 'En el aire', s: [e.estimatedAt ? `Llega ${bogHM(e.estimatedAt)}` : '', atraso].filter(Boolean).join(' · '), tone: atTone || 'ok' };
    if (e.status === 'delayed') return { t: 'Retrasado', s: [desde ? `En tierra en ${desde}` : '', e.estimatedAt ? `llegaría ${bogHM(e.estimatedAt)}` : ''].filter(Boolean).join(' · '), tone: 'warn' };
    return { t: desde ? `En tierra en ${desde}` : 'Todavía no despega', s: (e.estimatedAt || e.schedAt) ? `Previsto en JMC a las ${bogHM(e.estimatedAt || e.schedAt)}` : '', tone: '' };
  }
  function rtBuild(list) {
    return (list || []).map((v) => {
      v.n = v.id;
      v.type = v.type === 'lle' ? 'llegada' : 'salida';
      v.legs.forEach((l) => {
        l.k = l.kind === 'airport' ? 'apt' : (l.kind === 'pickup' ? 'pick' : 'drop');
        // 0133: el pasajero sin cuenta no tiene reserva: su llave es la de la parada
        // («g:<id>»). Todo lo demás (estado, deshacer, la cola) va igual.
        l.rid = l.reservationId || (l.guestStopId ? 'g:' + l.guestStopId : null);
        l.guest = !!l.guestStopId;
        if (l.k !== 'apt') l.ini = initials(l.name);
      });
      v.from = v.type === 'salida' ? 'Casas' : 'JMC';
      v.to = v.type === 'salida' ? 'JMC' : 'Casas';
      return v;
    });
  }
  // Resultado de cada tripulante según la base.
  function resOf(v, l) {
    if (l.stopStatus === 'picked_up') return l.boardedNoCode ? 'nocode' : 'onboard';
    if (l.stopStatus === 'delivered') return 'delivered';
    if (l.stopStatus === 'no_show') return v.type === 'llegada' ? 'notarrived' : 'noshow';
    return null;
  }
  // Dónde va la vuelta según la BASE (0045/0097): sirve para retomar aunque se haya
  // perdido el teléfono, y para no repetirle el «Eres el siguiente» al primero.
  function serverProgress(v) {
    const c = crew(v);
    if (!c.some((l) => l.stopStatus && l.stopStatus !== 'pending')) return null;
    if (v.type === 'llegada') {
      if (c.some((l) => l.stopStatus === 'pending' || l.stopStatus === 'arrived')) return { idx: 0, phase: 'at' };
      const i = v.legs.findIndex((l) => l.k === 'drop' && l.stopStatus === 'picked_up');
      return i >= 0 ? { idx: i, phase: 'road' } : null;
    }
    const i = v.legs.findIndex((l) => l.k === 'pick' && (l.stopStatus === 'pending' || l.stopStatus === 'arrived'));
    if (i >= 0) return { idx: i, phase: v.legs[i].stopStatus === 'arrived' ? 'at' : 'road' };
    return { idx: v.legs.length - 1, phase: 'road' };
  }

  // ── Avance guardado en el teléfono ────────────────────────────────────────────
  const PKEY = () => 'rendio-rt-v2-' + ((RT.profile && RT.profile.id) || 'anon');
  function loadSaved() { try { return JSON.parse(localStorage.getItem(PKEY()) || '{}') || {}; } catch (e) { return {}; } }
  function save() {
    try {
      const out = { v: {} };
      RT.vueltas.forEach((v) => {
        const s = S(v); if (!s || !s.started) return;
        out.v[v.assignmentId] = { day: v.day, idx: s.idx, phase: s.phase, at: s.at, startedAt: s.startedAt, finishedAt: s.finishedAt, aptAt: s.aptAt, done: s.done, nocode: Object.keys(s.res).filter((r) => s.res[r] === 'nocode') };
      });
      localStorage.setItem(PKEY(), JSON.stringify(out));
    } catch (e) { /* modo privado */ }
  }
  function initProgress(v, saved) {
    const s = { started: false, idx: 0, phase: 'road', at: null, res: {}, done: !!v.done, startedAt: null, finishedAt: null, aptAt: null };
    crew(v).forEach((l) => { const r = resOf(v, l); if (r && l.rid) s.res[l.rid] = r; });
    const sp = serverProgress(v);
    if (sp) { s.started = true; s.idx = sp.idx; s.phase = sp.phase; }
    const sv = saved && saved.v && saved.v[v.assignmentId];
    if (sv && (!sv.day || sv.day === v.day)) {
      s.started = true;
      if (sv.idx > s.idx || (sv.idx === s.idx && sv.phase === 'at')) { s.idx = Math.min(sv.idx, v.legs.length - 1); s.phase = sv.phase || 'road'; }
      s.startedAt = sv.startedAt || null; s.at = sv.at || null; s.aptAt = sv.aptAt || null;
      s.finishedAt = sv.finishedAt || null;
      (sv.nocode || []).forEach((r) => { if (s.res[r] === 'onboard') s.res[r] = 'nocode'; });
      if (sv.done) s.done = true;
    }
    // La hora real de «Llegué» viene de la base: el reloj de espera sigue donde iba.
    const l = v.legs[s.idx];
    if (s.phase === 'at' && l && l.arrivedAt && l.k === 'pick') { const t = Date.parse(l.arrivedAt); if (isFinite(t)) s.at = t; }
    if (s.phase === 'at' && !s.at) s.at = Date.now();
    if (v.done) { s.done = true; s.started = true; }
    v._s = s;
  }

  // ── 29-nov-2026 · La vuelta que ya no existe ──────────────────────────────────
  // 28-nov, 4:22–4:25 p. m.: un Publicar había borrado la llegada de las 4:15 hacía
  // 19 min y su conductor siguió 3 minutos operándola: «Iniciar ruta» (la base
  // contestó `false` y nadie lo miraba), «Llegué al aeropuerto», 4 abordajes, 8
  // «deshacer» y 14 marcas de un pasajero sin cuenta, todo rechazado. La pantalla
  // decía «No se pudo guardar: esa vuelta no es una ruta activa…» y lo dejaba seguir.
  // Ahora, cuando la base dice que esa vuelta (o esa parada) ya no es suya, se deja
  // de operar, se le dice en claro y «Mi día» se vuelve a leer de la base.
  //
  // CUÁNDO, y solo entonces:
  //   · una marca rechazada con uno de estos tres textos, letra por letra
  //     (driver_mark_airport_arrival · _driver_trip_guard · driver_set_guest_stop_status);
  //   · un punto de GPS que la base solo recibió sin la vuelta (Api.sendDriverLocation
  //     resuelve { vueltaNoExiste: true }: la fila de esa vuelta ya no está);
  //   · «Iniciar ruta» contestó `false`. Ese `false` también sale cuando el aviso a
  //     los jefes ya se había mandado, así que por sí solo no decide nada: se confirma
  //     con la fila de la vuelta (reorgNoExiste).
  // NUNCA por un fallo de red ni por otro error: eso sigue como siempre (la cola sin
  // señal no cambia). Y antes de mover nada se leen las vueltas de la base: si esa
  // lectura falla, o la vuelta sigue ahí con esa persona, no se toca nada.
  const REORG_TXT = 'Coordinación reorganizó esta vuelta. Te mostramos tus vueltas de ahora.';
  const REORG_CALMA_MS = 20000;   // entre una revisión y la siguiente (una ráfaga de rechazos = una sola lectura)
  // «está» con cualquier forma de la tilde (compuesta o no): lo demás, exacto.
  const RE_YA_NO = /esa vuelta no es una ruta activa de este conductor|no est\S{1,2} en una ruta activa asignada a este conductor|esa parada no est\S{1,2} en una vuelta activa tuya/;
  function yaNoEsSuya(e) { try { return !!e && RE_YA_NO.test(String(e.message || '')); } catch (_) { return false; } }
  let reorgBusy = false, reorgAt = 0, reorgVisto = '', reorgVistoAt = 0;
  // De qué vuelta (y de qué parada) habla esa escritura. Solo cuenta una vuelta que este
  // teléfono tiene a la vista y sin terminar: una marca vieja de la cola (de una vuelta
  // de ayer, o de una ya entregada) no saca a nadie de la que va haciendo ahora.
  function reorgDe(op) {
    if (!op) return null;
    const v = op.ra ? RT.vueltas.find((x) => x.assignmentId === op.ra)
      : op.rid ? RT.vueltas.find((x) => (x.legs || []).some((l) => l.rid === op.rid)) : null;
    if (!v || !v.assignmentId || !S(v) || S(v).done) return null;
    return { aid: v.assignmentId, rid: op.ra ? null : op.rid };
  }
  // Lo llaman write(), la cola, «estoy cerca» y el GPS. No lanza nunca y no se espera:
  // la marca del conductor sigue su camino de siempre mientras esto averigua.
  //   e = el error de la base (o null) · r = lo que contestó (solo importa en 'ini')
  function reorgSiToca(op, r, e) {
    try {
      if (e ? yaNoEsSuya(e) : (!!op && op.f === 'ini' && r === false)) reorgRevisar(op, !!e);
    } catch (_) { /* como siempre */ }
  }
  async function reorgRevisar(op, exacto) {
    if (reorgBusy) return false;
    reorgBusy = true;
    try { return await reorgHacer(op, exacto); }
    catch (err) { try { console.warn('[ruta] vuelta reorganizada: no se pudo revisar', err); } catch (_) { /* */ } return false; }
    finally { reorgBusy = false; }
  }
  // ¿De verdad esa vuelta ya no es suya? Lo mismo que mira driver_route_started: la
  // fila existe, es de este conductor (la base solo le deja leer las suyas) y sigue
  // planeada o en curso. true = seguro que no · false = existe, o no se pudo saber.
  async function reorgNoExiste(aid) {
    try {
      const c = window.sb;
      if (!aid || !c || typeof c.from !== 'function') return false;
      const { data, error } = await c.from('route_assignments').select('id, status').eq('id', aid).limit(1);
      if (error || !Array.isArray(data)) return false;
      if (!data.length) return true;
      return !['planned', 'in_progress'].includes(data[0].status);
    } catch (e) { return false; }
  }
  async function reorgHacer(op, exacto) {
    if (RT.source !== 'live' || !RT.loaded || !RT.profile || !RT.profile.id) return false;
    if (!(window.Api && typeof Api.listMyVueltasForDriver === 'function')) return false;
    const t = reorgDe(op);
    if (!t || !t.aid) return false;
    // Lo mismo, recién mirado: no se vuelve a leer (el GPS y «estoy cerca» insisten cada pocos segundos).
    const que = t.aid + '|' + (t.rid || '');
    if (que === reorgVisto && Date.now() - reorgVistoAt < REORG_CALMA_MS) return false;
    // Con la novedad o el SOS a medio escribir no se le mueve la pantalla: la próxima marca lo vuelve a mirar.
    const escribiendo = () => !!(RT.sheet && RT.sheet.kind === 'report');
    if (escribiendo()) return false;
    reorgVisto = que; reorgVistoAt = Date.now();
    let vs = null;
    try { vs = await Api.listMyVueltasForDriver(RT.profile.id); } catch (e) { vs = null; }
    if (!Array.isArray(vs)) return false;                       // sin señal o sin respuesta: como hoy
    const ridDe = (l) => (l && (l.reservationId || (l.guestStopId ? 'g:' + l.guestStopId : null))) || null;
    const en = vs.find((x) => x && x.assignmentId === t.aid);
    // Sigue en sus vueltas (y con esa persona): es una vuelta que SÍ existe. No se toca.
    if (en && (!t.rid || (en.legs || []).some((l) => ridDe(l) === t.rid))) return false;
    // La lista solo trae el día de turno (al corte de la madrugada una vuelta en curso
    // sale de ella sin haberse borrado): el `false` de «Iniciar ruta» se confirma con la fila.
    if (!exacto && !(await reorgNoExiste(t.aid))) return false;
    // Si justo está guardando otra marca, que termine (como soltarEnJMC).
    for (let i = 0; RT.busy && i < 20; i++) await new Promise((res) => setTimeout(res, 150));
    if (RT.busy || escribiendo()) return false;
    if (RT.suelta && RT.suelta.aid === t.aid) { try { clearTimeout(RT.suelta.t); } catch (_) { /* */ } RT.suelta = null; }
    reorgAt = Date.now();
    const antes = new Set(RT.vueltas.map((v) => v.assignmentId));
    // Primero se cierra lo que estaba abierto sobre esa vuelta (mientras se rearma la
    // lista ninguna pantalla debe quedar apuntando a una vuelta que cambia de número).
    if (RT.open) { closeSheet(true); popAll(); }
    await load(RT.profile, vs);
    if (!active()) gpsStop();   // sin vuelta en curso no hay ubicación que compartir (ni pantalla que mantener encendida)
    // La que Coordinación volvió a armar llega con otro id: lleva «Nueva» para que la encuentre.
    try { RT.vueltas.forEach((v) => { if (v.assignmentId && !antes.has(v.assignmentId) && !S(v).done) RT.nuevas[v.assignmentId] = Date.now() + 10 * 60000; }); } catch (_) { /* sin etiqueta */ }
    if (RT.open) { popAll(); sonar(); }
    toast(REORG_TXT, 'AlertTriangle', 9000);
    return true;
  }

  // ── Cola de escrituras (sin señal no se pierde ningún avance) ─────────────────
  const QKEY = () => 'rendio-rt-v2-cola-' + ((RT.profile && RT.profile.id) || 'anon');
  function qLoad() { try { return JSON.parse(localStorage.getItem(QKEY()) || '[]') || []; } catch (e) { return []; } }
  function qSave(q) { try { localStorage.setItem(QKEY(), JSON.stringify(q)); } catch (e) { /* modo privado */ } }
  async function qRun(op) {
    if (!window.Api) throw new Error('sin Api');
    // 0133: la parada de un sin cuenta va por su propia función (mismos estados).
    if (typeof op.rid === 'string' && op.rid.indexOf('g:') === 0) {
      const st = op.f === 'status' ? op.st : op.f === 'board' ? 'on_board' : op.f === 'aptno' ? 'no_show' : op.f === 'undo' ? 'at_pickup' : null;
      return st && Api.driverSetGuestStopStatus ? Api.driverSetGuestStopStatus(op.rid.slice(2), st) : null;
    }
    if (op.f === 'status') return Api.driverSetStopStatus(op.rid, op.st);
    if (op.f === 'board') return Api.driverBoardWithCode(op.rid, op.code, op.sin);
    if (op.f === 'apt') return Api.driverMarkAirportArrival(op.ra);
    if (op.f === 'ini') return Api.driverRouteStarted ? Api.driverRouteStarted(op.ra) : null;
    if (op.f === 'aptno') return Api.driverAirportNoShow(op.rid);
    if (op.f === 'undo') return Api.driverAirportUndo(op.rid);
    return null;
  }
  // «Deshacer» de verdad (0205): en la operación nueva, la marca se guarda en la cola del
  // teléfono y espera 8 s antes de salir. Si se arrepiente, se saca de la cola y nadie se
  // enteró. Sale antes si marca otra cosa, si deja la app o si se cierra (la cola queda en
  // el teléfono y se manda al volver a abrir).
  let retenida = null, retieneId = null, flushP = null;   // retenida = { id, t } la que está esperando
  function retener(ms, fn) {
    soltarRetenidas();
    const id = 'h' + Date.now() + (++RT.keySeq);
    retieneId = id;
    try { fn(); } finally { retieneId = null; }
    if (!qLoad().some((o) => o.h === id)) return null;   // no había nada que mandar
    retenida = { id, t: setTimeout(() => { if (retenida && retenida.id === id) soltarRetenidas(); }, ms) };
    return id;
  }
  function soltarRetenidas() {
    if (retenida) { clearTimeout(retenida.t); retenida = null; }
    return qLoad().length ? flushQueue() : Promise.resolve();
  }
  // true = todavía no había salido nada: se quitó de la cola.
  function quitarRetenida(id) {
    if (!retenida || retenida.id !== id) return false;
    clearTimeout(retenida.t); retenida = null;
    qSave(qLoad().filter((o) => o.h !== id));
    return true;
  }
  try {
    document.addEventListener('visibilitychange', () => { if (document.hidden && retenida) soltarRetenidas(); });
    window.addEventListener('pagehide', () => { if (retenida) soltarRetenidas(); });
  } catch (e) { /* sin documento */ }
  // Escribe ya; si falla por red, queda en cola. Devuelve true si entró.
  async function write(op) {
    if (RT.source !== 'live') return true;
    if (retieneId) { op.h = retieneId; const q0 = qLoad(); q0.push(op); qSave(q0); return true; }
    // Todo sale en el orden en que se tocó. 27-dic: con mala señal, «Llegué» esperaba aquí su
    // turno mientras la cola mandaba el «a bordo» que se tocó después, y la base quedaba con la
    // gente sin recoger. Todas se forman en la misma cola y cada quien espera su respuesta
    // (el código que escribe lo contesta la base).
    if (OP()) {
      if (retenida) { clearTimeout(retenida.t); retenida = null; }
      const q1 = qLoad(); op.w = 'w' + Date.now() + (++RT.keySeq); q1.push(op); qSave(q1);
      const p = new Promise((si, no) => { esperan[op.w] = { si, no }; });
      flushQueue(); return p;
    }
    const q = qLoad();
    if (q.length) { q.push(op); qSave(q); flushQueue(); return false; }
    try { const r = await qRun(op); reorgSiToca(op, r, null); return true; }
    catch (e) {
      if (isNetErr(e)) { q.push(op); qSave(q); toast('Sin señal: lo guardamos y lo enviamos apenas vuelva', 'CloudOff'); return false; }
      // 29-nov: si el rechazo es «esa vuelta ya no es tuya», además se relee «Mi día»
      // (reorgSiToca). El error sigue subiendo igual: quien llamó lo dice como siempre.
      reorgSiToca(op, undefined, e);
      throw e;
    }
  }
  // ¿Vale la pena reintentar? Sí: sin red, servidor caído (5xx) o la base ocupada
  // (timeout, bloqueo). No: lo que la base RECHAZA (no es tu ruta, código malo…): eso
  // se le dice al conductor de una vez, no se esconde en la cola.
  function isNetErr(e) {
    if (!e) return true;
    const m = String(e.message || e) + ' ' + String(e.code || '') + ' ' + String(e.details || '');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
    if (e.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed|network request|offline/i.test(m)) return true;
    if (Number(e.status || e.statusCode || 0) >= 500) return true;
    return /timeout|57014|40P01|55P03|PGRST00[0-3]|503|502|504/i.test(m);
  }
  const OP_TXT = { status: 'el estado de la parada', board: 'el abordaje', apt: 'la llegada al aeropuerto', aptno: '«no llegó»', undo: 'el «deshacer»' };
  let flushing = false;
  const esperan = {};   // marcas de la cola que alguien está esperando: { si, no }
  const contesta = (op, como, x) => { const e = op.w && esperan[op.w]; if (!e) return false; delete esperan[op.w]; e[como](x); return true; };
  function flushQueue() {
    if (flushing) return flushP || Promise.resolve();
    const p = flushYa(), fin = () => { if (flushP === p) flushP = null; };
    flushP = p; p.then(fin, fin);
    return p;
  }
  async function flushYa() {
    if (flushing || RT.source !== 'live') return;
    flushing = true;
    try {
      let q = qLoad();
      while (q.length) {
        const op = q[0];
        if (op.h && retenida && op.h === retenida.id) break;   // todavía se puede deshacer
        try { const r = await qRun(op); contesta(op, 'si', true); reorgSiToca(op, r, null); }
        catch (e) {
          op.n = (op.n || 0) + 1;
          // Reintentable y todavía con intentos: se queda primero en la cola. Se relee: lo que
          // se tocó mientras tanto ya está formado detrás y no se puede pisar.
          if (isNetErr(e) && op.n < 40) { q = qLoad(); q[0] = op; qSave(q); break; }
          // Quien la tocó la está esperando: se le contesta a él (código malo, «no es tu vuelta»…).
          if (contesta(op, 'no', e)) { reorgSiToca(op, undefined, e); q = qLoad(); q.shift(); qSave(q); continue; }
          // Nunca en silencio: el conductor ve qué no quedó guardado (y por qué).
          // Menos el aviso de inicio a los jefes (0136): no es una marca suya.
          console.error('[ruta] no se pudo guardar', op, e);
          // 29-nov: …y menos lo que quedaba en la cola de una vuelta que Coordinación
          // acaba de reorganizar: ya se le dijo en claro (reorgHacer) y este globo se lo taparía.
          if (op.f !== 'ini' && !(yaNoEsSuya(e) && Date.now() - reorgAt < REORG_CALMA_MS)) toast(`No se guardó ${OP_TXT[op.f] || 'un cambio'}: ${(e && e.message) || 'error'}`, 'AlertTriangle');
          reorgSiToca(op, undefined, e);
        }
        q = qLoad(); q.shift(); qSave(q);
      }
    } finally {
      flushing = false;
      // Sin señal: lo que quedó en la cola sale después; quien esperaba no se queda colgado.
      const van = Object.keys(esperan); van.forEach((k) => { const e = esperan[k]; delete esperan[k]; e.si(false); });
      if (van.length) toast('Sin señal: lo guardamos y lo enviamos apenas vuelva', 'CloudOff');
    }
  }
  window.addEventListener('online', () => flushQueue());

  // ── Abrir / cerrar ────────────────────────────────────────────────────────────
  // 29-nov-2026: `pre` = las vueltas que quien llama ACABA de leer de la base
  // (reorgHacer). Así no se piden dos veces, y un corte de señal entre las dos
  // lecturas no deja «Mi día» en blanco. Sin `pre` se lee como siempre.
  async function load(profile, pre) {
    RT.profile = profile;
    let vs = null;
    if (Array.isArray(pre)) vs = pre;
    else { try { if (window.Api && Api.listMyVueltasForDriver && profile && profile.id) vs = await Api.listMyVueltasForDriver(profile.id); } catch (e) { vs = null; } }
    // 0205: sin señal no es «no tienes vueltas». Lo que ya estaba en pantalla se queda.
    RT.fallo = vs == null;
    if (RT.fallo && OP() && RT.vueltas.length) { RT.loaded = true; flushQueue(); return; }
    RT.source = (vs && vs.length) ? 'live' : 'empty';
    RT.vueltas = rtBuild(vs && vs.length ? vs : []);
    // 0125: las vueltas pegadas por Julián que todavía no tienen conductor.
    try { RT.libres = (window.Api && Api.driverOpenRoutes) ? await Api.driverOpenRoutes() : []; } catch (e) { RT.libres = []; }
    const saved = loadSaved();
    RT.vueltas.forEach((v) => initProgress(v, saved));
    if (RT.source === 'live' && window.Api && Api.getMyDriverProfileId) {
      try { RT.driverProfileId = await Api.getMyDriverProfileId(profile.id); } catch (e) { RT.driverProfileId = null; }
    }
    RT.loaded = true;
    loadFlights();
    flushQueue();
  }
  const active = () => RT.vueltas.find((v) => S(v).started && !S(v).done);

  // ── «Mis vueltas» EN VIVO (17-nov-2026) ─────────────────────────────────────
  // Audios del 16 y 17: «que se actualice sin tener que refrescar», «no me llegó la
  // notificación… la persona ya estaba al lado mío». La lista solo se traía al abrir
  // la pantalla. Ahora se vuelve a leer cada 30 s y, si aparece una vuelta nueva o le
  // cambian la hora o la gente a una, lo dice DENTRO de la app, con sonido y
  // vibración: así no depende de que el teléfono muestre la notificación.
  const firmaV = (v) => `${v.assignmentId}|${v.start}|${crew(v).map((l) => l.rid).join(',')}`;
  let actx = null;
  function sonar() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        actx = actx || new AC(); if (actx.state === 'suspended') actx.resume();
        const t = actx.currentTime;
        [880, 1175, 880, 1175].forEach((f, i) => { const o = actx.createOscillator(), g = actx.createGain(), a = t + i * 0.2;
          o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
          g.gain.setValueAtTime(0.0001, a); g.gain.exponentialRampToValueAtTime(0.3, a + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, a + 0.17);
          o.start(a); o.stop(a + 0.19); });
      }
    } catch (e) { /* sin sonido */ }
    try { if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate([160, 90, 160]); } catch (e) { /* */ }
  }
  // iPhone solo deja sonar después de un toque: se prepara con el primero.
  function desbloquearSonido() { try { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; actx = actx || new AC(); if (actx.state === 'suspended') actx.resume(); } catch (e) { /* */ } }
  async function vivoTick() {
    if (!RT.open || RT.vivoBusy || document.hidden || !RT.loaded || !RT.profile) return;
    if (!(window.Api && Api.listMyVueltasForDriver)) return;
    RT.vivoBusy = true;
    try {
      let vs = null;
      try { vs = await Api.listMyVueltasForDriver(RT.profile.id); } catch (e) { return; }
      if (!RT.open || vs == null) return;
      RT.vivoAt = Date.now();
      // 0205: volvió la señal y la lista nunca había llegado: se carga, no se anuncia como nueva.
      if (RT.fallo && OP()) {
        await load(RT.profile, vs);
        RT.vueltas.forEach((v) => { RT.avisadas[v.assignmentId] = firmaV(v); });
        if (active()) gpsStart();
        repaintBase(); return;
      }
      const nv = rtBuild(vs.length ? vs : []);
      const antes = new Map(RT.vueltas.map((v) => [v.assignmentId, firmaV(v)]));
      const cambio = nv.length !== RT.vueltas.length || nv.some((v) => antes.get(v.assignmentId) !== firmaV(v));
      // 0205: «Publicar» borra la vuelta y la crea otra vez con otro número. En la operación
      // nueva se reconoce por su gente: igual no se anuncia, y con otra hora es «Cambió tu vuelta».
      const sinId = (v) => firmaV(v).slice(String(v.assignmentId).length);
      const gemela = (v) => (OP() && !antes.has(v.assignmentId) ? RT.vueltas.find((o) => !S(o).started && o.type === v.type
        && !nv.some((x) => x.assignmentId === o.assignmentId) && crew(o).some((l) => crew(v).some((z) => z.rid === l.rid))) : null);
      const otraVez = new Map(nv.map((v) => [v.assignmentId, gemela(v)]).filter((x) => x[1]));
      nv.forEach((v) => { const g = otraVez.get(v.assignmentId); if (g && sinId(g) === sinId(v)) RT.avisadas[v.assignmentId] = firmaV(v); });
      const renacidas = new Set([...otraVez.values()].map((g) => g.assignmentId));
      const nuevas = nv.filter((v) => !antes.has(v.assignmentId) && !otraVez.has(v.assignmentId)), movidas = nv.filter((v) => otraVez.has(v.assignmentId) || (antes.has(v.assignmentId) && antes.get(v.assignmentId) !== firmaV(v)));
      // 29-nov-2026 (revisado tras lo del 28-nov; se deja como estaba, a propósito):
      //   · `quitadas` no cuenta las iniciadas, y así se queda: esta lista NO sirve para
      //     decir que una vuelta en curso dejó de existir. Solo trae el día de turno, y al
      //     corte de la madrugada la vuelta que el conductor va haciendo sale de ella sin
      //     haberse borrado. Decirle «ya no haces la vuelta» ahí sería falso.
      //   · con el detalle o la ruta abiertos la lista no se vuelve a CARGAR: las vueltas se
      //     numeran por orden (V1, V2…) y la pantalla abierta quedaría apuntando a otra. Desde
      //     el 26-dic se ENCAJA (encajarLista): cada pantalla se amarra a la suya por su id real.
      // La vuelta iniciada que de verdad borraron la detecta la base misma: el rechazo
      // de la siguiente marca, el punto de GPS o el `false` de «Iniciar ruta» (reorgSiToca).
      // 0205: lo que acaba de hacer él mismo (tomarla, pasarla, cambiarla) no se le anuncia.
      const mio = (v) => !!OP() && OP().loHiceYo(v.assignmentId);
      const quitadas = RT.vueltas.filter((v) => !nv.some((x) => x.assignmentId === v.assignmentId) && !S(v).done && !mio(v) && !renacidas.has(v.assignmentId)
        && (!S(v).started || (!!OP() && OP().yaNoEsMia(v))));
      let aviso = null;
      nuevas.concat(movidas).filter(mio).forEach((v) => { RT.avisadas[v.assignmentId] = firmaV(v); });
      const sinAvisar = nuevas.concat(movidas).filter((v) => RT.avisadas[v.assignmentId] !== firmaV(v));
      if (sinAvisar.length || quitadas.length) {
        nuevas.forEach((v) => { RT.nuevas[v.assignmentId] = Date.now() + 10 * 60000; });
        sinAvisar.forEach((v) => { RT.avisadas[v.assignmentId] = firmaV(v); });
        const una = sinAvisar[0];
        const que = (v) => `${v.type === 'salida' ? 'salida' : 'llegada'} ${v.start}, ${names(v)}`;
        const msg = nuevas.length && una && nuevas.includes(una) ? `Vuelta nueva para ti: ${que(una)}${sinAvisar.length > 1 ? ` (y ${sinAvisar.length - 1} más)` : ''}`
          : una ? `Cambió tu vuelta: ${que(una)}`
            : `Ya no haces la vuelta de las ${quitadas[0].start}: coordinación la cambió`;
        aviso = [msg, una ? 'Route' : 'AlertTriangle'];
      }
      // En «Mi día» la lista se trae completa. Con el detalle, la ruta o «¡Vuelta
      // completa!» abiertos (26-dic) se encaja por debajo, sin mover lo que está haciendo.
      if (cambio && !OP() && RT.stack.length === 0 && !RT.sheet && !RT.busy) { RT.faltaEncajar = false; await load(RT.profile); if (RT.open) repaintBase(); }
      else if (cambio && encajarSePuede()) { RT.faltaEncajar = false; encajarLista(nv); }
      else if (cambio) RT.faltaEncajar = true;   // arrastra, chatea, guarda una marca…: apenas termine (tick)
      // El aviso va DESPUÉS de repintar: repintar borraba el globo antes de que se leyera.
      if (aviso && RT.open) {
        sonar();
        sinAvisar.forEach((v) => porVerPoner(v.assignmentId, nuevas.includes(v)));
        // Con la lista tapada se queda arriba; si no hay qué dejar fijo (cambió la que va haciendo, le quitaron una), el globo de siempre.
        // 0205: en la operación nueva se dice quién la tiene ahora, no solo que cambió.
        if (OP() && !sinAvisar.length) quitadas.forEach((v) => OP().meLaQuitaron(v));
        else if (!porVerPintar()) toast(aviso[0], aviso[1], 9000);
      }
      else if (RT.stack.length === 0 && !RT.sheet) { const p = document.querySelector('#driver-ruta-ui .rt-live.vivo'); if (p) p.title = 'Actualizado ' + bogHM(new Date().toISOString()); }
    } finally { RT.vivoBusy = false; }
  }

  // ── 26-dic-2026 · La vuelta nueva aparece aunque haya otra abierta ─────────────
  // 24-dic, 5:34 a. m.: a un conductor le pasaron la salida de las 6:15 mientras hacía la
  // de las 5:40. Su celular la bajó 8 veces entre 5:46 y 6:08 y ninguna la pintó: la lista
  // solo se rehacía sin nada abierto encima, y «¡Vuelta completa!» le anunció la de las
  // 8:45. El globo salió una vez, 9 s, mientras marcaba a otra persona. Ahora:
  //   · la lista se encaja por debajo de lo que tenga abierto, de una sola vez (sin
  //     esperas de red a la mitad: ningún toque cae con los números cambiados);
  //   · la vuelta que va haciendo —y la que acaba de terminar, si la está viendo— se queda
  //     EXACTAMENTE como está en este teléfono: ni su avance ni su gente se tocan aquí;
  //   · si el aviso llega con la lista tapada, se queda arriba hasta que lo toque.
  const listaALaVista = () => (OP() ? OP().listaALaVista() : RT.stack.length === 0 && !RT.sheet && RT.vista === 'mias');
  // La casilla del código no lo frena: al esperar en una casa queda con el cursor puesto
  // sola, y paintExec ya no la repinta mientras lo tenga.
  const encajarSePuede = () => !(RT.sheet || RT.busy || RT.drag || RT.suelta);
  function encajarLista(nv) {
    const saved = loadSaved();
    nv.forEach((v) => initProgress(v, saved));
    const numAntes = {}; RT.vueltas.forEach((v) => { numAntes[v.id] = v.assignmentId; });
    const abiertas = RT.stack.map((L) => numAntes[L.vid] || null);
    // Las que se quedan como están: en curso, o terminada y todavía en pantalla.
    const fijas = RT.vueltas.filter((v) => v.assignmentId && S(v) && S(v).started && (!S(v).done || abiertas.includes(v.assignmentId)));
    // En la operación nueva los conductores se pasan gente: la que va haciendo se queda como
    // está, menos quien ya no va en ella y nadie había marcado.
    const lista = nv.map((v) => { const o = fijas.find((x) => x.assignmentId === v.assignmentId); return o ? (OP() ? OP().fundir(o, v) : o) : v; });
    // Una fija que ya no viene (el corte de la madrugada la saca de la lista sin haberse
    // borrado) no se le quita de las manos: vuelve a su puesto por hora.
    fijas.filter((o) => !lista.includes(o) && !(OP() && OP().yaNoEsMia(o))).forEach((o) => {
      const t = Date.parse(o.startAt || '') || 0;
      const i = lista.findIndex((v) => (Date.parse(v.startAt || '') || 0) > t);
      if (i < 0) lista.push(o); else lista.splice(i, 0, o);
    });
    lista.forEach((v, i) => { v.id = v.n = 'V' + (i + 1); });
    RT.vueltas = lista; RT.source = lista.length ? 'live' : 'empty';
    if (OP() && RT.watchId != null && !active()) gpsStop();   // la que iba haciendo ya la hace otro
    else if (OP() && RT.watchId == null && active()) gpsStart();   // le pasaron una que ya va en camino
    const num = {}; lista.forEach((v) => { num[v.assignmentId] = v.id; });
    // Miraba el detalle de una vuelta que ya no hace: a «Mi día» (el aviso ya lo dice). Si debajo
    // tiene la que va haciendo, solo se cierra el detalle: nunca se le quita su ruta de la pantalla.
    const ida = (aid) => !!aid && !num[aid];
    if (RT.stack.length > 1 && ida(abiertas[abiertas.length - 1]) && !abiertas.slice(0, -1).some(ida)) {
      const L = RT.stack.pop(), el = layerEl(L.key); abiertas.pop(); mapDrop(L.key);
      if (el) { el.classList.add('out'); setTimeout(() => el.remove(), 270); }
      syncBehind();
    }
    if (abiertas.some(ida)) { popAll(); encajarResto(); return; }
    RT.stack.forEach((L, i) => {
      const aid = abiertas[i]; if (!aid) return;
      const cambioNum = L.vid !== num[aid]; L.vid = num[aid];
      const el = layerEl(L.key), h = RT.maps[L.key], v = vById(L.vid);
      if (h) h.v = v;
      if (!el) return;
      if (cambioNum && L.id === 'detail') { mapDrop(L.key); el.innerHTML = layerHTML(L); afterMount(L); return; }
      el.querySelectorAll('[data-v]').forEach((b) => { const a = numAntes[b.dataset.v]; if (a && num[a]) b.dataset.v = num[a]; });
    });
    refreshVisible(); porVerPintar();
    encajarResto();
  }
  // Lo que acompaña a la lista (para tomar, vuelos, sin leer) llega después: no la detiene.
  function encajarResto() {
    if (window.Api && Api.driverOpenRoutes) Promise.resolve().then(() => Api.driverOpenRoutes()).then((x) => { RT.libres = x || []; if (RT.open && RT.stack.length === 0) repaintBase(); }, () => {});
    loadFlights(); syncUnread();
  }
  // El aviso que se queda. Se quita al tocarlo (abre la vuelta), con la X, o cuando la
  // lista queda a la vista (ahí la vuelta ya sale con «Nueva»).
  function porVerPoner(aid, nueva) { if (aid) { RT.porVer = RT.porVer.filter((x) => x.aid !== aid); RT.porVer.push({ aid, nueva: !!nueva }); } }
  function porVerQuitar(aid) { RT.porVer = aid ? RT.porVer.filter((x) => x.aid !== aid) : []; porVerPintar(); }
  function porVerPintar() {
    const box = document.getElementById('rt-push-host'); if (!box) return 0;
    const puesto = box.querySelector('.rx-push.fijo');
    if (listaALaVista()) RT.porVer = [];
    const vivos = RT.porVer.map((x) => ({ x, v: RT.vueltas.find((v) => v.assignmentId === x.aid) })).filter((o) => o.v && !S(o.v).done && !S(o.v).started);
    if (!vivos.length) { if (puesto) puesto.remove(); return 0; }
    if (box.querySelector('.rx-push:not(.fijo)')) return vivos.length;   // un mensaje del chat encima: vuelve cuando se vaya
    const { x, v } = vivos[vivos.length - 1], k = x.aid + '|' + firmaV(v) + '|' + vivos.length;
    if (puesto && puesto.dataset.k === k) { puesto.dataset.v = v.id; return vivos.length; }
    box.innerHTML = '<div class="rx-push fijo" role="alert" data-k="' + esc(k) + '" data-rt="nueva-ver" data-v="' + esc(v.id) + '"><span class="rx-push-ic">' + ic('Route', 16) + '</span>'
      + '<div><b>' + esc(`${x.nueva ? 'Vuelta nueva para ti' : 'Cambió tu vuelta'} · ${horaV(v)}`) + '</b><div>' + esc(`${v.type === 'salida' ? 'Salida' : 'Llegada'}: ${names(v)}`) + (vivos.length > 1 ? esc(` · y ${vivos.length - 1} más`) : '') + '</div></div>'
      + '<button type="button" class="rx-push-x" data-rt="nueva-x" aria-label="Entendido">' + ic('X', 18) + '</button></div>';
    return vivos.length;
  }

  // opts.startAssignment: abre directo en Ejecución esa vuelta («Iniciar ruta» del Inicio).
  async function rtOpen(profile, opts) {
    const root = host(); if (!root) return;
    ensureIcons();
    RT.open = true;
    RT.showDone = false; RT.showPast = false;
    root.classList.remove('hidden');
    root.classList.add('rt-v2');
    root.innerHTML = shellHTML(OP() ? OP().marco() : '<div class="rt-scr"><div class="rt-body rt-loading"><div class="rt-title"><span>Rutas</span><h1>Mi día</h1><p>Cargando tu ruta…</p></div></div></div>');
    if (OP()) { bindOnce(); OP().alAbrir(); }
    RT.vista = 'mias'; RT.showTeamDone = false; RT.showFlPast = false;   // 0169: siempre abre en «Mis vueltas»
    if (RT.boardPoll) { clearInterval(RT.boardPoll); RT.boardPoll = null; }
    desbloquearSonido();
    RT.cargando = true;
    try { await load(profile); } finally { RT.cargando = false; }
    if (!RT.open) return;
    RT.stack = []; RT.porVer = []; RT.faltaEncajar = false;
    if (OP()) OP().paint(); else root.innerHTML = shellHTML(dayHTML());
    bindOnce();
    if (active()) gpsStart();
    syncUnread();
    // 27-nov-2026 (batería): con la app atrás no se consulta nada. Los sin leer, el
    // chat de la parada y los vuelos seguían pidiendo a la red sin que nadie los
    // viera; al volver a la app se traen de una (alVolver).
    if (RT.unreadPoll) clearInterval(RT.unreadPoll);
    RT.unreadPoll = setInterval(() => { if (!document.hidden) syncUnread(); }, 15000);
    if (!RT.tick) RT.tick = setInterval(tick, 1000);
    // Cómo vienen los vuelos (la base los consulta cada 15 min en la última hora).
    if (RT.flPoll) clearInterval(RT.flPoll);
    RT.flPoll = setInterval(() => { if (!document.hidden) loadFlights(); }, FL_POLL_MS);
    if (RT.vivoPoll) clearInterval(RT.vivoPoll);
    RT.vueltas.forEach((v) => { RT.avisadas[v.assignmentId] = firmaV(v); });   // lo que ya está a la vista no se anuncia
    RT.vivoPoll = setInterval(vivoTick, 30000);
    const pedida = opts && opts.startAssignment ? RT.vueltas.find((v) => v.assignmentId === opts.startAssignment && !S(v).done) : null;
    if (pedida) start(pedida.id);
    // 0173: la pestaña «Chat» y su globo (opts.vista === 'chat': abre directo en el chat).
    if (OP()) { OP().abierta(opts || {}); return; }
    if (window.ChatTurno) {
      if (!RT.chatOye) RT.chatOye = ChatTurno.alCambiar(() => { if (RT.open) pintarSeg(); });
      if (opts && opts.vista === 'chat' && !pedida) irAlChat();
      else ChatTurno.refrescarResumen().then(() => { if (RT.open) pintarSeg(); }, () => {});
    }
  }
  function rtClose() {
    RT.open = false;
    if (OP()) { OP().alCerrar(); soltarRetenidas(); }
    closeSheet(true);
    Object.keys(RT.maps).forEach(mapDrop);
    if (RT.unreadPoll) { clearInterval(RT.unreadPoll); RT.unreadPoll = null; }
    if (RT.chatPoll) { clearInterval(RT.chatPoll); RT.chatPoll = null; }
    if (RT.tick) { clearInterval(RT.tick); RT.tick = null; }
    if (RT.flPoll) { clearInterval(RT.flPoll); RT.flPoll = null; }
    if (RT.boardPoll) { clearInterval(RT.boardPoll); RT.boardPoll = null; }
    if (RT.vivoPoll) { clearInterval(RT.vivoPoll); RT.vivoPoll = null; }
    if (window.ChatTurno) ChatTurno.desmontar();   // 0173
    // La ubicación sigue si hay una vuelta en curso (cambio 1 de la entrega).
    if (!active()) gpsStop();
    const root = host();
    if (root) { root.classList.add('hidden'); root.innerHTML = ''; }
    RT.stack = [];
    if (window.setDriverTab) try { setDriverTab('home'); } catch (e) { /* sin pestañas */ }
  }
  // Desde el Inicio del conductor: si al abrir la app hay una vuelta en curso, la
  // ubicación vuelve a compartirse sin tener que entrar a la ruta.
  async function rtBackground(profile, vueltas) {
    try {
      if (!profile || !vueltas || !vueltas.length || RT.open) return;
      if (!vueltas.some((v) => (v.legs || []).some((l) => l.stopStatus && l.stopStatus !== 'pending') && !v.done)) return;
      if (RT.watchId != null) return;
      await load(profile);
      if (active()) gpsStart();
    } catch (e) { /* best-effort */ }
  }

  // Avisos del chat: «Mensaje de tu pasajero» y «Mensaje de Rendio» traen
  // #/viaje?r=<reserva> (el mismo enlace que abre el viaje en la app del tripulante).
  // En el conductor abre la ruta con el chat de ESE traslado.
  function hashRid() {
    const m = /^#\/(?:viaje|ruta)\?(?:r|chat)=([0-9a-f-]{36})/i.exec(String(location.hash || ''));
    return m ? m[1] : null;
  }
  async function rtDeepLink(profile) {
    // 0173: «💬 Julián · jefe» trae #/chat-turno: Mi día, en la pestaña del chat.
    if (/^#\/chat-turno/i.test(String(location.hash || ''))) {
      if (!profile || profile.role !== 'driver') return false;
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* */ }
      if (!RT.open) await rtOpen(profile, { vista: 'chat' }); else if (OP()) OP().irChat(null); else irAlChat();
      return true;
    }
    // 0205: «Carlos te pasa la de las 5:00» trae #/ruta?pase=<id>.
    const pase = OP() && /^#\/ruta\?pase=([0-9a-f-]{36})/i.exec(String(location.hash || ''));
    if (pase) {
      if (!profile || profile.role !== 'driver') return false;
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* */ }
      if (!RT.open) await rtOpen(profile);
      OP().verPase(pase[1]);
      return true;
    }
    // 0205: «Luis dice que tú alcanzas la de las 8:20» trae #/ruta?ver=<vuelta>.
    const verla = OP() && /^#\/ruta\?ver=([0-9a-f-]{36})/i.exec(String(location.hash || ''));
    if (verla) {
      if (!profile || profile.role !== 'driver') return false;
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* */ }
      if (!RT.open) await rtOpen(profile);
      OP().verVuelta(verla[1]);
      return true;
    }
    const rid = hashRid();
    if (!rid || !profile || profile.role !== 'driver') return false;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* */ }
    if (!RT.open) await rtOpen(profile);
    const v = RT.vueltas.find((x) => x.legs.some((l) => l.rid === rid));
    if (v) chatOpen(v.id, rid);
    else toast('Ese traslado ya no está en tu ruta', 'Info');
    return true;
  }
  window.addEventListener('hashchange', () => {
    try { if (typeof state !== 'undefined' && state.profile) rtDeepLink(state.profile); } catch (e) { /* */ }
  });

  // ── Armazón: Mi día de base + capas + hoja + avisos ───────────────────────────
  // Nocturno = el tema oscuro que el conductor eligió en su Perfil (driver-tabs.js).
  function night() {
    try { return typeof rcTheme === 'function' ? rcTheme() === 'dark' : localStorage.getItem('rendio.driver.theme') === 'dark'; }
    catch (e) { return false; }
  }
  function shellHTML(baseHTML) {
    const n = night();
    const root = host(); if (root) root.classList.toggle('night', n);
    return '<div id="driver-ruta-ui" class="rx-phone" data-ax-night="' + (n ? 'on' : 'off') + '">'
      + '<div class="rx-base" id="rt-base">' + baseHTML + '</div>'
      + '<div id="rt-layers"></div><div id="rt-sheet-host"></div><div id="rt-toast-host"></div><div id="rt-push-host"></div>'
      + '</div>';
  }
  function repaintBase() {
    const b = document.getElementById('rt-base'); if (!b) return;
    if (OP()) { OP().paint(); return; }
    // 0173: con el chat a la vista el día no se repinta (cada 30 s se relee): se
    // perdería lo que el conductor va escribiendo. Se rehace al salir de la pestaña.
    if (RT.vista === 'chat' && window.ChatTurno && ChatTurno.montado() && b.querySelector('#rt-chatturno')) return;
    b.innerHTML = dayHTML();
    b.classList.add('rx-noanim');
    if (RT.vista === 'chat') chatTurnoMontar();
  }

  // ── Pila de pantallas (rt-app.jsx: push / pop / popAll / reset / swapExec) ────
  function layerHTML(L) {
    const v = vById(L.vid);
    if (!v) return '<div class="rt-scr"></div>';
    if (L.id === 'detail') return detailHTML(v);
    if (L.id === 'exec') return execHTML(v);
    if (L.id === 'done') return doneHTML(v);
    return '<div class="rt-scr"></div>';
  }
  function syncBehind() {
    const base = document.getElementById('rt-base');
    const els = [...document.querySelectorAll('#rt-layers > .rx-layer:not(.out)')];
    if (base) base.classList.toggle('behind', els.length > 0);
    els.forEach((el, i) => el.classList.toggle('behind', i < els.length - 1));
  }
  function push(id, vid) {
    if (OP()) { OP().ver(id, vid); return; }   // sin capas: todo pasa en la misma pantalla
    const L = { id, vid, key: key() };
    RT.stack.push(L);
    const box = document.getElementById('rt-layers'); if (!box) return;
    box.insertAdjacentHTML('beforeend', '<div class="rx-layer" data-key="' + L.key + '">' + layerHTML(L) + '</div>');
    syncBehind();
    afterMount(L);
  }
  function afterMount(L) {
    const el = layerEl(L.key); if (!el) return;
    // Repintar la misma capa no repite las entradas (rx-noanim, tramo generado).
    setTimeout(() => { if (el.isConnected) el.classList.add('rx-noanim'); }, 700);
    const v = vById(L.vid);
    if (L.id === 'detail') mapMount(L.key, el.querySelector('.rt-mapcard .rt-lf'), v, 'detail');
    if (L.id === 'exec') { mapMount(L.key, el.querySelector('.rt-map-full .rt-lf'), v, 'exec'); focusCode(el); sueltaPista(el, v); }
    bindCodes(el);
  }
  const layerEl = (k) => document.querySelector('#rt-layers > .rx-layer[data-key="' + k + '"]');
  function pop() {
    const L = RT.stack[RT.stack.length - 1]; if (!L) { rtClose(); return; }
    const el = layerEl(L.key);
    RT.stack.pop();
    mapDrop(L.key);
    if (el) { el.classList.add('out'); setTimeout(() => el.remove(), 270); }
    syncBehind();
    refreshVisible();
  }
  function popAll() {
    RT.stack.forEach((L) => mapDrop(L.key));
    RT.stack = [];
    const box = document.getElementById('rt-layers'); if (box) box.innerHTML = '';
    syncBehind();
    repaintBase();
  }
  function reset(list) {
    popAll();
    list.forEach((x) => push(x.id, x.vid));
  }
  // Ejecución reemplaza a la Ejecución anterior (y a Vuelta completa de la misma vuelta).
  function swapExec(id, vid) {
    const keep = [];
    RT.stack.forEach((L) => {
      if (L.id === 'exec' || (L.id === 'done' && L.vid === vid)) { mapDrop(L.key); const el = layerEl(L.key); if (el) el.remove(); }
      else keep.push(L);
    });
    RT.stack = keep;
    push(id, vid);
  }
  // Repinta lo que se ve cuando cambia el estado (sin re-animar entradas).
  function refreshVisible() {
    repaintBase();
    RT.stack.forEach((L) => {
      const el = layerEl(L.key); if (!el) return;
      const v = vById(L.vid); if (!v) return;
      if (L.id === 'detail') paintDetail(el, v);
      else if (L.id === 'exec') paintExec(el, v, false);
      else if (L.id === 'done') { el.innerHTML = doneHTML(v); }
    });
  }

  // ── Mi día (RtDay) ────────────────────────────────────────────────────────────
  // 17-nov-2026 (Harold: «hora recomendada de recogida y pum la hora»): la llegada
  // se lee por la hora del vuelo, pero el conductor necesita saber a qué hora estar
  // en JMC. Es la salida que calculó el sistema (último en aterrizar + salir del
  // avión) y se mueve sola con los vuelos. Pequeña y con su nombre, debajo de las
  // horas del vuelo, para que no se confunda con la de aterrizaje (lo de Julián).
  const recoHTML = (v, L) => (L && v.start ? '<div class="rt-hero-reco">Recogida recomendada <b>' + esc(v.start) + '</b> · en JMC</div>' : '');
  function heroHTML(v) {
    const s = S(v), t = tone(v), c = crew(v);
    const unread = c.reduce((a, l) => a + (RT.unread[l.rid] || 0), 0);
    const end = endOf(v);
    const L = llegadaDe(v);   // 17-nov: una llegada se lee por la hora del vuelo
    const P = presDe(v);      // 9-dic: una salida dice la presentación de cada quien
    return '<div class="rt-hero rx-in" style="--tone:' + t.c + '">'
      + '<div class="rt-hero-top"><span class="rt-hero-tag"><b>' + esc(v.n) + '</b>' + t.l + (esNueva(v) ? '<b class="rt-nueva">Nueva</b>' : '') + '</span>'
      + '<span class="rt-hero-st ' + (s.started ? 'live' : '') + '">' + (s.started ? '<i></i>' + esc(`En curso · parada ${s.idx + 1} de ${v.legs.length}`) : esc(soon(v))) + '</span></div>'
      + '<div class="rt-hero-time' + ((L && L.varias) || (P && P.varias) ? ' varias' : '') + '"><b>' + esc(L ? lleRango(L) : v.start) + '</b><span>' + (madrugadaDe(v) ? esc(madrugadaDe(v)) + '<br>' : '') + (v.type === 'salida'
        // 9-dic: con presentaciones distintas, una por renglón con su gente.
        ? 'sale hacia la 1.ª casa<br>' + (P && P.varias ? 'presentación en JMC<br>' + P.lista.map((g) => '<em>' + esc(g.hm) + '</em> ' + esc(g.n.join(', '))).join('<br>')
          : end ? 'presentación en JMC ' + esc(end) : 'destino JMC')
        // 17-nov: con varias horas, una persona por renglón, con la suya.
        : L && L.varias ? L.lista.map((g) => '<em>' + esc(g.hm) + '</em> ' + esc(g.n.join(', ')) + (g.marca ? ' (' + esc(g.marca) + ')' : '') + (g.tarde ? ' · ' + esc(g.tarde) : '')).join('<br>') + (v.start ? '' : '<br>recoges en JMC')
        : L ? esc(lleTxt(L)) + (v.start ? '' : '<br>recoges en JMC')
          : 'recoges en JMC<br>' + (end ? 'última casa ~' + esc(end) : 'reparte en las casas')) + '</span></div>'
      + recoHTML(v, L)
      + '<div class="rt-hero-route"><span>' + v.from.toUpperCase() + '</span><i></i><span class="rt-hero-pl">' + ic(v.type === 'salida' ? 'Plane' : 'Home', 15) + '</span><i></i><span>' + v.to.toUpperCase() + '</span></div>'
      + heroFlightHTML(v)
      + '<button type="button" class="rt-crew" data-rt="detail" data-v="' + esc(v.id) + '">'
      + '<span class="rt-stack">' + c.map((l) => '<span>' + esc(l.ini) + '</span>').join('') + '</span>'
      + '<span class="rt-crew-tx"><b>' + c.length + ' auxiliares</b><span>' + esc(s.started ? doing(v) : names(v)) + '</span></span>'
      + (unread > 0 ? '<span class="rt-badge in">' + ic('MessageCircle', 11) + unread + '</span>' : '')
      + ic('ChevronRight', 18) + '</button>'
      + btn(s.started ? `Seguir ruta · parada ${s.idx + 1}` : (L ? 'Iniciar ruta' : `Iniciar ruta · ${v.start}`), { cls: 'tone', icon: s.started ? 'Nav' : 'Play', attrs: { 'data-rt': 'start', 'data-v': v.id } })
      + '</div>';
  }
  // El vuelo en la tarjeta de Mi día (26-oct-2026): cómo viene y un toque para verlo.
  function heroFlightHTML(v) { return flightsOf(v).map((f) => heroFlightOne(v, f)).join(''); }
  function heroFlightOne(v, f) {
    if (!flSeguible(v, f)) return '';
    const x = flSituacion(f, Date.now());
    return '<button type="button" class="rt-hero-fl" data-rt="flight" data-v="' + esc(v.id) + '" data-code="' + esc(f.code) + '" aria-label="' + esc(`Ver avión ${f.code}`) + '">'
      + '<span class="rt-hero-fl-ic ' + x.tone + '">' + ic('Plane', 15) + '</span>'
      + '<span class="rt-hero-fl-tx"><b>' + esc(`${f.code} · ${x.t}`) + '</b>' + (x.s ? '<span>' + esc(x.s) + '</span>' : '') + '</span>'
      + '<em>Ver avión</em>' + ic('ChevronRight', 16) + '</button>';
  }
  function vcardHTML(v, i) {
    const s = S(v), t = tone(v), c = crew(v), end = endOf(v);
    const f = v.type === 'llegada' && !s.done ? flightOf(v) : null;
    return '<button type="button" class="rt-vc rx-in ' + (s.done ? 'done' : '') + '" style="--tone:' + t.c + ';--d:' + i + '" data-rt="' + (s.done ? 'done' : 'detail') + '" data-v="' + esc(v.id) + '">'
      + '<span class="rt-vc-t"><em>' + esc(`${v.n} · ${t.l}`) + '</em><b>' + esc(horaV(v)) + '</b>' + (madrugadaDe(v) ? '<em title="' + esc(madrugadaDe(v)) + '">Madrugada</em>' : '') + (esNueva(v) ? '<em class="rt-nueva-s">Nueva</em>' : '') + '</span>'
      + '<span class="rt-vc-m"><b>' + esc(`${v.from} → ${v.to}`) + '</b><span>' + esc(v.type === 'llegada' && llegadaDe(v) && llegadaDe(v).varias ? `Aterrizan ${lleQuienes(llegadaDe(v))}`
        : presDe(v) && presDe(v).varias ? `Presentación ${presQuienes(presDe(v))}`   // 9-dic
          : `${c.length} auxiliares · ${v.type === 'salida' ? (end ? `presentación ${end}` : 'destino JMC') : (f && f.st ? `${f.code} ${f.st}` : 'recoge en JMC')}`) + '</span></span>'
      + (s.done ? chip('Check', 'ok', 'Hecha') : ic('ChevronRight', 18, 'color: var(--r-text-3);'))
      + '</button>';
  }
  function nowbarHTML(hide) {
    const v = active();
    if (!v || v.id === hide) return '';
    const t = tone(v);
    return '<button type="button" class="rt-nowbar" style="--tone:' + t.c + '" data-rt="exec" data-v="' + esc(v.id) + '">'
      + '<span class="rt-nb-ic">' + ic('Nav', 18) + '</span>'
      + '<span class="rt-nb-tx"><em><i></i>' + esc(`${v.n} en curso · ${RT.sharing ? 'ubicación activa' : 'sin GPS'}`) + '</em><b>' + esc(doing(v)) + '</b></span>'
      + ic('ChevronRight', 20) + '</button>';
  }
  // 0125: «Vueltas para tomar» (la ruta de Julián). El conductor toma la vuelta
  // completa: es un bloque del WhatsApp, un carro.
  function libresHTML() {
    const list = RT.libres || [];
    if (!list.length) return '';
    return '<div class="rx-lbl">Vueltas para tomar</div>' + list.map((o, i) => {
      const lle = o.direction === 'airport_to_home';
      const st = o.stops || [];
      const A = lle ? bAterriza(st, o.planned_start_at) : null;   // 17-nov: la llegada se lee por la hora del vuelo
      const t = A ? lleRango(A) : lle ? bogHM(o.planned_start_at) : (st[0] && st[0].at ? bogHM(st[0].at) : bogHM(o.planned_start_at));
      const nombres = st.map((x) => String(x.name || '').split(' ')[0]).join(', ');
      const lugares = [...new Set(st.map((x) => x.place).filter(Boolean))].join(' · ');
      const sub = [lle ? (A ? (A.varias ? 'Aterrizan ' + lleQuienes(A) : A.rot) + ' · recoges en JMC' : 'Recoges en JMC') : (o.deadline_at ? 'Deben estar ' + bogHM(o.deadline_at) : 'Destino JMC'), o.note || '', lugares].filter(Boolean).join(' · ');
      // Bajo la hora, solo si no es de hoy: «Madrugada» (0:20 de la ruta de esta
      // noche), «Mañana» o la fecha.
      const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      const t0 = lle ? o.planned_start_at : ((st[0] && st[0].at) || o.planned_start_at);
      const diaT0 = t0 ? new Date(t0).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }) : o.day;
      const cuando = (o.day && diaT0 > o.day) ? 'Madrugada'
        : (diaT0 && diaT0 > hoy ? (diaT0 === new Date(Date.parse(hoy + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10) ? 'Mañana' : fmtDay(diaT0)) : '');
      // 0151 (Camilo, 27-oct): si se cruza con una vuelta suya se puede tomar igual;
      // se dice y a Coordinación le llega el aviso para decidir (antes no dejaba).
      const accion = (o.cruza === true ? '<span class="rt-libre-x" role="note">Se cruza con otra vuelta tuya</span>' : '')
        + btn('Tomar', { cls: 'tone', attrs: { 'data-rt': 'take', 'data-id': o.id, 'data-cruza': o.cruza === true ? '1' : '', 'aria-label': `Tomar la vuelta de las ${t}` } });
      return '<div class="rt-vc rt-libre rx-in' + (o.cruza === true ? ' is-cruza' : '') + '" style="--d:' + i + '"><span class="rt-vc-t"><em>' + (lle ? 'Llegada' : 'Salida') + '</em><b>' + esc(t) + '</b>' + (cuando ? '<em>' + esc(cuando) + '</em>' : '') + '</span>'
        + '<span class="rt-vc-m"><b>' + esc(`${st.length} ${st.length === 1 ? 'persona' : 'personas'} · ${nombres}`) + '</b><span>' + esc(sub) + '</span></span>'
        + accion + '</div>';
    }).join('');
  }
  // ── 0169 · Mis vueltas · Todo el equipo · Vuelos (17-nov-2026) ──────────────
  // Va encima de la tarjeta verde (Harold: «quiero mantener ese estilo verde»).
  // «Mis vueltas» es la pantalla de siempre. Las otras dos son de SOLO LECTURA y
  // salen de driver_day_board: lo publicado del día para todo el equipo.
  // 0173 (17-nov-2026): + «Chat», el chat del turno con los jefes y los compañeros
  // (chat-turno.js). Solo sale si la base ya lo tiene; el globo son los sin leer.
  const chatOn = () => !!(window.ChatTurno && ChatTurno.resumen().falta === false);
  function vistaHTML() {
    const tablero = !!(window.Api && typeof Api.driverDayBoard === 'function'), chat = chatOn();
    if (!tablero && !chat) return '';
    const op = [['mias', 'Mis vueltas']];
    if (tablero) op.push(['equipo', 'Todo el equipo'], ['vuelos', 'Vuelos']);
    if (chat) op.push(['chat', 'Chat']);
    const sin = chat && RT.vista !== 'chat' ? (ChatTurno.resumen().n || 0) : 0;
    return '<div class="rt-seg' + (chat ? ' con-chat' : '') + '" role="tablist" aria-label="Qué ver">' + op.map(([k, t]) => '<button type="button" role="tab" data-rt="vista" data-k="' + k + '" aria-selected="' + (RT.vista === k) + '" class="' + (RT.vista === k ? 'on' : '') + '">' + t
      + (k === 'chat' && sin ? '<i class="ct-n" aria-label="' + sin + ' sin leer">' + (sin > 9 ? '9+' : sin) + '</i>' : '') + '</button>').join('') + '</div>';
  }
  // Lo que va debajo de las pestañas cuando no es «Mis vueltas».
  const otraVistaHTML = () => (RT.vista === 'equipo' ? equipoHTML() : RT.vista === 'chat' ? '<div id="rt-chatturno"></div>' : vuelosHTML());
  // Solo las pestañas (el globo cambió, o el chat quedó disponible): no se repinta el día.
  function pintarSeg() {
    const b = document.getElementById('rt-base'); if (!b || !RT.open) return;
    const seg = b.querySelector('.rt-seg'), h = vistaHTML();
    if (seg) { if (h && seg.outerHTML !== h) seg.outerHTML = h; }
    else if (h && RT.stack.length === 0 && !RT.sheet) repaintBase();
  }
  function chatTurnoMontar() {
    const h = document.getElementById('rt-chatturno'); if (!h || !window.ChatTurno) return;
    const sc = h.closest('.rt-scr'); if (sc) sc.scrollTop = 0;   // el chat ocupa lo que queda de la pantalla
    ChatTurno.montar(h, { rol: 'driver' });
  }
  // Abre el chat desde afuera (la fila del Inicio o el aviso): primero se sabe si la base lo tiene.
  function irAlChat() {
    if (!window.ChatTurno) return;
    ChatTurno.refrescarResumen().then(() => { if (!RT.open || RT.stack.length > 0 || RT.sheet) return; pintarSeg(); setVista('chat'); }, () => {});
  }
  const bLle = (o) => o.direction === 'airport_to_home';
  const bHecha = (o) => o.status === 'completed' || ((o.stops || []).length > 0 && o.stops.every((x) => x.status === 'delivered' || x.status === 'no_show'));
  const bCurso = (o) => !bHecha(o) && (o.status === 'in_progress' || (o.stops || []).some((x) => x.status !== 'pending'));
  // 17-nov-2026 (Julián: «solamente la hora en la que aterriza el vuelo»): una
  // llegada se lee por la hora del vuelo (la real de Flightradar24 si se sabe; si
  // no, la que pidió), no por la de salir de JMC. Sin vuelo, la hora que dio.
  //   inicio: la salida de JMC que lleva el sistema (para no leer el vuelo de otro día).
  function bAterriza(stops, inicio) {
    const ref = inicio ? Date.parse(inicio) : NaN;
    const una = (x) => {
      let e = null;
      if (x.flight) {
        try { e = window.RendioVuelos && RendioVuelos.para ? RendioVuelos.para(x.flight, bDia(x.req_at || inicio), 'lle') : null; } catch (err) { e = null; }
        if (e && e.status === 'unknown') e = null;
      }
      const ms = Date.parse((e && (e.actualAt || e.estimatedAt || e.schedAt)) || x.req_at || '');
      return isFinite(ms) && (!isFinite(ref) || Math.abs(ms - ref) <= 6 * 3600000) ? { ms, landed: !!e && e.status === 'landed' } : null;
    };
    const mayor = (xs) => xs.map(una).filter(Boolean).sort((a, b) => b.ms - a.ms)[0] || null;
    const st = stops || [];
    // 17-nov: además, la hora de cada persona (como en Mi día).
    const conLista = (A) => { if (!A) return A; A.lista = horasLle(st.map((x) => ({ name: x.name, flight: x.flight, reqAt: x.req_at, reqDay: bDia(x.req_at || inicio), reserva: x.reserva || null })), bDia(inicio)); A.varias = A.lista.length > 1; return A; };
    const v = mayor(st.filter((x) => x.flight));
    if (v) return conLista({ hm: bogHM(v.ms), rot: v.landed ? 'Aterrizó' : 'Aterriza' });
    const t = mayor(st.filter((x) => !x.flight && x.req_at));
    return t ? conLista({ hm: bogHM(t.ms), rot: 'Sale del terminal' }) : null;
  }
  const bHora = (o) => { const st = o.stops || []; const A = bLle(o) ? bAterriza(st, o.start_at) : null; return A ? lleRango(A) : bogHM(bLle(o) ? o.start_at : ((st[0] && st[0].at) || o.start_at)); };
  const bDia = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }) : '');
  const lista = (xs) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + (/^(i|hi)/i.test(xs[xs.length - 1]) ? ' e ' : ' y ') + xs[xs.length - 1]);
  // Quién la lleva, a la derecha: verde = tú, azul = un compañero, ámbar = nadie.
  function bQuien(o) {
    if (o.mine) return '<span class="rt-who tu">Tú</span>';
    if (o.delegated) return '<span class="rt-who del">' + esc(o.delegate ? 'Delegada · ' + first(o.delegate) : 'Delegada') + '</span>';
    if (o.driver) return '<span class="rt-who otro">' + esc(o.driver) + '</span>';
    return '<span class="rt-who nadie">Sin conductor</span>';
  }
  function bVuelosDe(o) {
    if (!bLle(o)) return [];
    const m = new Map();
    (o.stops || []).forEach((x) => { if (!x.flight) return; const k = x.flight + '|' + bDia(x.req_at); if (!m.has(k)) m.set(k, { code: x.flight, day: bDia(x.req_at), ref: x.req_at, quienes: [] }); m.get(k).quienes.push(first(x.name)); });
    return [...m.values()];
  }
  const bPuedeVuelo = () => !!(window.RendioVuelos && RendioVuelos.habilitada && RendioVuelos.habilitada() === true);
  function bChipVuelo(fl, o) {
    const e = window.RendioVuelos && RendioVuelos.para ? RendioVuelos.para(fl.code, fl.day, 'lle') : null;
    const d = e && RendioVuelos.describir ? RendioVuelos.describir(e, Date.now()) : null;
    const txt = d ? d.text : fl.code;
    const tn = d ? d.tone : 'muted';
    const datos = ' data-code="' + esc(fl.code) + '" data-day="' + esc(fl.day) + '" data-ra="' + esc(o.id) + '"';
    return bPuedeVuelo()
      ? '<button type="button" class="rt-bfl ' + tn + '" data-rt="bfl"' + datos + ' aria-label="' + esc('Ver avión ' + fl.code) + '">' + ic('Plane', 12) + esc(txt) + '</button>'
      : '<span class="rt-bfl muted">' + ic('Plane', 12) + esc(fl.code) + '</span>';
  }
  function bFila(o, i) {
    const lle = bLle(o), st = o.stops || [];
    const t = lle ? 'var(--r-a2h)' : 'var(--r-h2a)';
    const hotel = lle && st.some((x) => x.reserve) && window.Api && Api.reservePlace ? (st.map((x) => x.reserve && Api.reservePlace(x.reserve)).find((P) => P && P.hotel) || null) : null;
    const estado = bHecha(o) ? '<span class="rt-est gr">Terminada</span>' : bCurso(o) ? '<span class="rt-est ok">En curso</span>' : '';
    const vuelos = bVuelosDe(o).map((fl) => bChipVuelo(fl, o)).join('');
    // 9-dic: en una salida, la presentación de cada quien (req_at = la hora que pidió).
    const PB = lle ? [] : horasPres(st.map((x) => ({ name: x.name, reqAt: x.req_at, dl: x.req_at ? bogHM(x.req_at) : '' })));
    const pres = !PB.length ? '' : PB.length > 1 ? 'Presentación ' + PB.map((g) => `${g.hm} ${g.n.join(', ')}`).join(' · ') : 'Presentación ' + PB[0].hm;
    return '<div class="rt-vc rt-eq' + (o.mine ? ' mia' : '') + (bHecha(o) ? ' hecha' : '') + '" style="--tone:' + ((!o.mine && !o.driver && !o.delegated && !bHecha(o)) ? 'var(--r-warn)' : t) + ';--d:' + i + '">'
      + '<span class="rt-vc-t"><em>' + (lle ? 'Llegada' : 'Salida') + '</em><b>' + esc(bHora(o)) + '</b></span>'
      + '<span class="rt-vc-m"><b>' + esc(lle ? (hotel ? hotel.name + ' → Casas' : 'JMC → Casas') : 'Casas → JMC') + '</b><span>' + esc(lista(st.map((x) => first(x.name))) || 'Sin gente') + '</span>'
      + (pres ? '<span class="rt-eq-pres">' + esc(pres) + '</span>' : '')
      + (estado || vuelos ? '<span class="rt-eq-x">' + estado + vuelos + '</span>' : '') + '</span>'
      + bQuien(o) + '</div>';
  }
  function boardEstadoHTML() {
    if (RT.boardErr) return '<div class="rx-note">' + ic('AlertTriangle', 15) + esc(RT.boardErr) + '</div>';
    if (!RT.board) return '<div class="rt-alldone rx-in"><span class="rt-empty-ic">' + ic('Route', 30) + '</span><b>Cargando…</b></div>';
    return '';
  }
  function equipoHTML() {
    const x = boardEstadoHTML(); if (x) return x;
    const vs = RT.board.vueltas || [];
    if (!vs.length) return '<div class="rt-alldone rx-in"><span class="rt-empty-ic">' + ic('Route', 30) + '</span><b>No hay vueltas publicadas hoy</b><span>Cuando coordinación publique el día, aquí se ve quién lleva a quién.</span></div>';
    const curso = vs.filter(bCurso), hechas = vs.filter(bHecha), sig = vs.filter((o) => !bCurso(o) && !bHecha(o));
    const open = !!RT.showTeamDone;
    return (curso.length ? '<div class="rx-lbl">Ahora</div>' + curso.map(bFila).join('') : '')
      + (sig.length ? '<div class="rx-lbl">' + (curso.length ? 'Más tarde' : 'Siguen') + '</div>' + sig.map(bFila).join('') : '')
      + (hechas.length ? '<button type="button" class="rt-donetg" data-rt="toggle-team-done" aria-expanded="' + open + '"><span>' + esc(`Hechas · ${hechas.length}`) + '</span><em>' + (open ? 'Ocultar' : 'Ver') + ic('ChevronDown', 16, open ? 'transform:rotate(180deg)' : '') + '</em></button>' + (open ? hechas.map(bFila).join('') : '') : '')
      + boardPieHTML();
  }
  const boardPieHTML = () => (RT.boardAt ? '<p class="rt-board-pie">Actualizado ' + esc(bogHM(new Date(RT.boardAt).toISOString())) + ' · se actualiza solo. Solo lectura.</p>' : '');
  // Todos los vuelos de las llegadas del día, uno por vuelo (aunque vengan en vueltas distintas).
  function boardVuelos() {
    const m = new Map();
    ((RT.board && RT.board.vueltas) || []).forEach((o) => bVuelosDe(o).forEach((fl) => {
      const k = fl.code + '|' + fl.day;
      if (!m.has(k)) m.set(k, { code: fl.code, day: fl.day, ref: fl.ref, quienes: [], llevan: [], mio: false, ras: [] });
      const g = m.get(k); fl.quienes.forEach((n) => g.quienes.push(n));
      if (fl.ref && (!g.ref || Date.parse(fl.ref) < Date.parse(g.ref))) g.ref = fl.ref;
      const quien = o.mine ? 'tú' : o.delegated ? 'delegada' : (o.driver || 'sin conductor');
      if (!g.llevan.includes(quien)) g.llevan.push(quien);
      if (o.mine) g.mio = true;
      g.ras.push({ hora: bHora(o), quien });
    }));
    return [...m.values()].sort((a, b) => (Date.parse(a.ref) || 0) - (Date.parse(b.ref) || 0) || a.code.localeCompare(b.code));
  }
  const FL_GRACIA = 20 * 60000;   // como en Vuelos del jefe: aterrizó hace más de 20 min = ya pasó
  function bVueloPaso(g, e, now) {
    if (e && e.status === 'landed') { const t = Date.parse(e.actualAt || g.ref); return !!t && now - t > FL_GRACIA; }
    if (!e || e.status === 'unknown') return !!g.ref && now > Date.parse(g.ref) + 3 * 3600000;
    return false;
  }
  function bVueloFila(g, i) {
    const RV = window.RendioVuelos, e = RV && RV.para ? RV.para(g.code, g.day, 'lle') : null;
    const d = e && RV.describir ? RV.describir(e, Date.now()) : null;
    const origen = e && RV.aeropuerto ? RV.aeropuerto(e.originIcao) : null;
    const st = d ? d.text.replace(/^[^·]*·\s*/, '') : (bPuedeVuelo() ? 'Sin dato todavía' : '');
    const puede = bPuedeVuelo();
    const tag = puede ? 'button type="button"' : 'div';
    return '<' + tag + ' class="rt-vc rt-eq rt-vl' + (g.mio ? ' mia' : '') + '" style="--tone:' + (g.mio ? 'var(--r-a2h)' : 'var(--r-border-strong)') + ';--d:' + i + '"' + (puede ? ' data-rt="bfl" data-code="' + esc(g.code) + '" data-day="' + esc(g.day) + '" aria-label="' + esc('Ver avión ' + g.code) + '"' : '') + '>'
      + '<span class="rt-vc-t"><em>Prevista</em><b>' + esc(g.ref ? bogHM(g.ref) : '—') + '</b></span>'
      + '<span class="rt-vc-m"><b>' + esc(g.code) + (origen ? '<i class="rt-vl-de"> · desde ' + esc(origen.city) + '</i>' : '') + '</b><span>' + esc(lista(g.quienes) + ' · ' + (g.mio && g.llevan.length === 1 ? 'la llevas tú' : g.llevan.join(', '))) + '</span>'
      + (st ? '<span class="rt-eq-x"><span class="rt-est ' + (d ? (d.tone === 'ok' ? 'ok' : d.tone === 'bad' ? 'bad' : d.tone === 'warn' ? 'warn' : d.tone === 'info' ? 'info' : 'gr') : 'gr') + '">' + esc(st) + '</span></span>' : '') + '</span>'
      + (puede ? ic('ChevronRight', 18) : '') + '</' + (puede ? 'button' : 'div') + '>';
  }
  function vuelosHTML() {
    const x = boardEstadoHTML(); if (x) return x;
    const gs = boardVuelos(), now = Date.now(), RV = window.RendioVuelos;
    const sin = ((RT.board && RT.board.vueltas) || []).filter(bLle).flatMap((o) => (o.stops || []).filter((s) => !s.flight && !s.reserve)).length;
    if (!gs.length) return '<div class="rt-alldone rx-in"><span class="rt-empty-ic">' + ic('Plane', 30) + '</span><b>No hay llegadas con vuelo hoy</b><span>Aquí salen los vuelos de las llegadas publicadas.</span></div>';
    const con = gs.map((g) => ({ g, e: RV && RV.para ? RV.para(g.code, g.day, 'lle') : null }));
    const pas = con.filter((c) => bVueloPaso(c.g, c.e, now)), vig = con.filter((c) => !pas.includes(c));
    const open = !!RT.showFlPast;
    return (bPuedeVuelo() ? '' : '<div class="rx-note">' + ic('Info', 15) + 'El seguimiento de vuelos está apagado: se ven los vuelos, pero no cómo van.</div>')
      + '<div class="rx-lbl">' + esc(`Llegadas de hoy · ${gs.length} ${gs.length === 1 ? 'vuelo' : 'vuelos'}`) + '</div>'
      + (vig.length ? vig.map((c, i) => bVueloFila(c.g, i)).join('') : '<p class="rt-board-pie">Ya pasaron todos los vuelos de hoy.</p>')
      + (pas.length ? '<button type="button" class="rt-donetg" data-rt="toggle-fl-past" aria-expanded="' + open + '"><span>' + esc(`Ya pasaron · ${pas.length}`) + '</span><em>' + (open ? 'Ocultar' : 'Ver') + ic('ChevronDown', 16, open ? 'transform:rotate(180deg)' : '') + '</em></button>' + (open ? pas.map((c, i) => bVueloFila(c.g, i)).join('') : '') : '')
      + (sin ? '<p class="rt-board-pie">' + esc(`${sin} ${sin === 1 ? 'llegada no dijo' : 'llegadas no dijeron'} su vuelo: no se ${sin === 1 ? 'puede' : 'pueden'} seguir.`) + '</p>' : '')
      + boardPieHTML();
  }
  async function loadBoard(silencio) {
    if (!(window.Api && typeof Api.driverDayBoard === 'function')) return;
    try {
      const b = await Api.driverDayBoard();
      RT.board = b || { day: null, vueltas: [] }; RT.boardErr = ''; RT.boardAt = Date.now();
      if (window.RendioVuelos && RendioVuelos.cargar) {
        const days = [...new Set((RT.board.vueltas || []).flatMap((o) => bVuelosDe(o).map((f) => f.day)).filter(Boolean))];
        if (days.length) { try { await RendioVuelos.cargar(days); } catch (e) { /* sin vuelos */ } }
      }
    } catch (e) {
      if (!silencio || !RT.board) RT.boardErr = 'No se pudo cargar el día del equipo: ' + ((e && e.message) || 'revisa la señal') + '.';
    }
    if (RT.open && deTablero(RT.vista)) { repaintBase(); if (RT.fl) flightPaint(); }
  }
  const deTablero = (k) => k === 'equipo' || k === 'vuelos';
  function setVista(k) {
    if (!['mias', 'equipo', 'vuelos', 'chat'].includes(k) || k === RT.vista) return;
    if (k === 'chat' && !chatOn()) return;
    const era = RT.vista;
    RT.vista = k;
    if (RT.boardPoll) { clearInterval(RT.boardPoll); RT.boardPoll = null; }
    if (era === 'chat' && window.ChatTurno) ChatTurno.desmontar();
    repaintBase();
    if (deTablero(k)) { loadBoard(false); RT.boardPoll = setInterval(() => { if (RT.open && deTablero(RT.vista) && !document.hidden) loadBoard(true); }, 45000); }
  }
  // Tocar un vuelo de la lista o de una fila del equipo: el mismo «Ver avión».
  function boardFlightOpen(code, day) {
    const g = boardVuelos().find((x) => x.code === code && x.day === day); if (!g) return;
    const mia = RT.vueltas.find((v) => v.type === 'llegada' && flightsOf(v).some((f) => f.code === code));
    if (mia) return flightOpen(mia.id, code);
    flightOpen(null, code, { code, day, quienes: g.quienes.slice(), reqAt: g.ref, recoge: g.ras.map((r) => `${r.hora} · ${r.quien}`).join(' · ') });
  }
  function liveHTML(on) {
    return (RT.source === 'live' || RT.loaded ? '<span class="rt-live vivo" title="Esta pantalla se actualiza sola"><i></i>En vivo</span>' : '')
      + '<span class="rt-live ' + (on ? '' : 'off') + '"><i></i>' + (on ? 'Compartiendo ubicación' : 'Ubicación off') + '</span>';
  }
  const esNueva = (v) => !!(RT.nuevas[v.assignmentId] && RT.nuevas[v.assignmentId] > Date.now() && !S(v).started);
  function dayHTML() {
    const list = RT.vueltas;
    const head = '<div class="rt-head"><button type="button" class="rx-ib" data-rt="close" aria-label="Volver">' + ic('ChevronLeft', 22) + '</button><span style="flex:1"></span>' + liveHTML(RT.sharing && !!active()) + '</div>';
    if (!list.length) {
      return '<div class="rt-scr">' + head + '<div class="rt-body">'
        + '<div class="rt-title"><span>Rutas · ' + esc(fmtDay(null)) + '</span><h1>Mi día</h1><p>Sin vueltas asignadas</p></div>'
        + vistaHTML()
        + (RT.vista !== 'mias' ? otraVistaHTML() : '<div class="rt-alldone rx-in"><span class="rt-empty-ic">' + ic('Route', 30) + '</span><b>No tienes ruta asignada</b><span>' + ((RT.libres || []).length
          ? 'Toma una de las vueltas de abajo: es tuya y los tripulantes saben que los recoges.'
          : 'Cuando coordinación publique el plan con tu nombre, o haya vueltas para tomar, aparecen aquí y te llega una notificación.') + '</span></div>'
        + libresHTML())
        + '</div></div>';
    }
    // 0137: la que pasó su hora sin que nadie la iniciara no se queda de «siguiente»
    // (tapaba la que de verdad seguía): baja con las hechas y se puede abrir para marcarla.
    const focus = list.find((v) => !S(v).done && !pasada(v));
    const later = list.filter((v) => v !== focus && !S(v).done && !pasada(v));
    const done = list.filter((v) => S(v).done);
    const pasadas = list.filter((v) => pasada(v));
    const crewN = list.reduce((a, v) => a + crew(v).length, 0);
    const cab = '<div class="rt-scr">' + head + '<div class="rt-body">'
      + '<div class="rt-title"><span>' + esc(`Rutas · ${fmtDay(list[0].opDay || list[0].day)}`) + '</span><h1>Mi día</h1><p>' + esc(`${list.length} ${list.length === 1 ? 'vuelta' : 'vueltas'} · ${crewN} auxiliares · JMC`) + '</p></div>'
      + '<div class="rt-dayprog"><div>' + list.map((v) => '<i class="' + (S(v).done ? 'on' : v === focus ? 'now' : '') + '"></i>').join('') + '</div><span>' + esc(`${done.length} de ${list.length} ${list.length === 1 ? 'vuelta' : 'vueltas'}`) + '</span></div>'
      + vistaHTML();
    if (RT.vista !== 'mias') return cab + otraVistaHTML() + '</div>' + nowbarHTML() + '</div>';
    return cab
      + (focus ? '<div class="rx-lbl">' + (S(focus).started ? 'Ahora' : 'Tu siguiente vuelta') + '</div>' + heroHTML(focus)
        : pasadas.length
          ? '<div class="rt-alldone rx-in">' + check(64) + '<b>No te quedan vueltas por delante</b><span>' + esc(`${pasadas.length === 1 ? 'Una pasó' : pasadas.length + ' pasaron'} sin marcar: ábrela${pasadas.length === 1 ? '' : 's'} abajo y marca cómo salió${pasadas.length === 1 ? '' : 'ron'}.`) + '</span></div>'
          : '<div class="rt-alldone rx-in">' + check(64) + '<b>Terminaste tus rutas de hoy</b><span>' + esc(`Las ${list.length} ${list.length === 1 ? 'vuelta quedó entregada' : 'vueltas quedaron entregadas'}.`) + '</span></div>')
      + (later.length ? '<div class="rx-lbl">Más tarde</div>' + later.map((v, i) => vcardHTML(v, i)).join('') : '')
      + libresHTML()
      + pasadasHTML(pasadas)
      + completadasHTML(done)
      + '</div>' + nowbarHTML() + '</div>';
  }
  // 0137: nadie la inició y ya pasó su fin esperado + los minutos de Calibración.
  // Si el conductor la arrancó en este teléfono, sigue siendo suya (no se esconde).
  const pasada = (v) => !!v.vencida && !S(v).started && !S(v).done;
  // Las que pasaron sin marcar (pendientes de los jefes, 26-oct): un renglón propio,
  // cerrado, para que no estorben; abrir una deja marcarla como siempre.
  function pasadasHTML(list) {
    if (!list.length) return '';
    const open = !!RT.showPast;
    return '<button type="button" class="rt-donetg" data-rt="toggle-past" aria-expanded="' + open + '">'
      + '<span>' + esc(`Pasaron sin marcar · ${list.length}`) + '</span>'
      + '<em>' + (open ? 'Ocultar' : 'Ver') + ic('ChevronDown', 16, open ? 'transform:rotate(180deg)' : '') + '</em></button>'
      + (open ? list.map((v, i) => vcardHTML(v, i)).join('') : '');
  }
  // Las vueltas hechas quedan guardadas (26-oct-2026, pedido de la profa): no
  // estorban para ver lo que falta y están a un toque si el conductor las quiere ver.
  function completadasHTML(done) {
    if (!done.length) return '';
    const open = !!RT.showDone;
    return '<button type="button" class="rt-donetg" data-rt="toggle-done" aria-expanded="' + open + '">'
      + '<span>' + esc(`Completadas · ${done.length}`) + '</span>'
      + '<em>' + (open ? 'Ocultar' : 'Ver') + ic('ChevronDown', 16, open ? 'transform:rotate(180deg)' : '') + '</em></button>'
      + (open ? done.map((v, i) => vcardHTML(v, i)).join('') : '');
  }
  function doing(v) {
    const s = S(v), st = v.legs[s.idx]; if (!st) return '';
    const f = st.k === 'apt' ? '' : first(st.name);
    if (s.phase === 'at') return st.k === 'pick' ? `Esperando a ${f}` : st.k === 'drop' ? `En la casa de ${f}` : 'En el aeropuerto';
    return st.k === 'pick' ? `Vas por ${f}` : st.k === 'drop' ? `Llevas a ${f} a su casa` : 'Vas al aeropuerto';
  }

  // ── Detalle de la vuelta (RtDetail) ───────────────────────────────────────────
  function pinState(v, i) {
    const s = S(v), r = s.res[v.legs[i].rid];
    if (s.done || (s.started && i < s.idx)) return RT_NO.includes(r) ? 'no' : 'done';
    if (s.started && i === s.idx) return 'cur';
    if (RT_NO.includes(r)) return 'no';
    return 'next';
  }
  function stopRowHTML(v, i) {
    const s = S(v), st = v.legs[i], ps = pinState(v, i), r = s.res[st.rid], apt = st.k === 'apt';
    const lt = st.k === 'pick' ? ['recoge', st.pickup || st.eta] : st.k === 'drop' ? ['llega aprox.', st.eta] : v.type === 'salida' ? ['presentación', present(v)] : (llegadaDe(v) ? (llegadaDe(v).varias ? ['aterrizan', lleQuienes(llegadaDe(v))] : [llegadaDe(v).rot.toLowerCase(), llegadaDe(v).hm]) : ['recoges', v.start]);
    const u = RT.unread[st.rid] || 0;
    const f = apt && v.type === 'llegada' ? flightOf(v) : null;
    const pinIn = apt ? ic('Plane', 16) : ps === 'done' ? ic('Check', 16) : ps === 'no' ? ic('X', 15) : legNum(v, i);
    const aptName = 'Aeropuerto JMC';
    const aptAddr = v.type === 'salida' ? 'José María Córdova · Salidas' : 'José María Córdova · Llegadas';
    // 27-oct-2026 (la profa): en una llegada cada entrega dice de dónde sale y a
    // dónde va, como lo escribe el jefe: «JMC (AV9374) → casa» o «Hotel Río Verde
    // → casa». El hotel ya va ahí, así que no se repite en el chip.
    const P = !apt && st.reserva && window.Api && Api.reservePlace ? Api.reservePlace(st.reserva) : null;
    const desde = !apt && v.type === 'llegada' ? (P ? (P.hotel ? P.name : 'JMC (reserva)') : flCode(st.flight) ? `JMC (${flCode(st.flight)})` : 'JMC') : '';
    const dir = desde ? desde + (st.addr ? ' → ' + st.addr : '') : st.addr;
    return '<div class="rt-stop ' + ps + '">'
      + '<span class="rt-pin ' + (apt ? 'apt' : '') + ' ' + ps + '">' + pinIn + '</span>'
      + '<div class="rt-stop-tx">'
      + '<div class="rt-stop-h"><b>' + esc(apt ? aptName : st.name) + '</b>' + (lt[1] ? '<span><em>' + lt[0] + '</em>' + esc(lt[1]) + '</span>' : '') + '</div>'
      + '<span class="rt-stop-a">' + esc(apt ? aptAddr : dir) + (!apt && unitTxt(st) ? ' · ' + esc(unitTxt(st)) : '') + '</span>'
      + '<div class="rt-chips">'
      + (r ? chip('', RT_RES[r][1], v.type === 'llegada' && r === 'onboard' && s.done ? 'Entregado' : RT_RES[r][0]) : '')
      + (f ? chip('Plane', f.tone || 'ok', `${f.code}${f.st ? ' ' + f.st : ''}`) : '')
      // 9-dic: en una salida, la presentación de ESTA persona.
      + (!apt && v.type === 'salida' && st.dl ? chip('Clock', '', `Presentación ${st.dl}`) : '')
      + (!apt && st.bags > 0 ? chip('Bag', '', String(st.bags)) : '')
      + (!apt && quiet(st) ? chip('Quiet', 'plus', 'Silencio') : '')
      + (!apt && st.meetingPoint ? chip('Door', '', st.meetingPoint) : '')
      + (P && !desde ? chip('Door', 'plus', P.hotel ? P.name : 'Reserva JMC') : '')
      // 0151: «Soltar» va con las etiquetas (debajo del nombre): el chat sigue a la derecha.
      + (!apt && armaLlegada(v) && st.reservationId && st.stopId && !yaSubio(v, st) ? '<button type="button" class="rt-soltar" data-rt="droppax" data-v="' + esc(v.id) + '" data-stop="' + esc(st.stopId) + '" aria-label="' + esc('Soltar a ' + st.name) + '">Soltar</button>' : '')
      + '</div></div>'
      + (!apt && st.rid && !st.guest ? '<button type="button" class="rt-act sm" data-rt="chat" data-v="' + esc(v.id) + '" data-rid="' + esc(st.rid) + '" aria-label="' + esc('Escribir a ' + st.name) + '">' + ic('MessageCircle', 18) + (u > 0 ? '<span class="rt-badge">' + u + '</span>' : '') + '</button>' : '')
      + '</div>';
  }
  function detailHTML(v) {
    const s = S(v), t = tone(v), c = crew(v), f = flightOf(v), end = endOf(v);
    return '<div class="rt-scr" style="--tone:' + t.c + ';--tone-s:' + t.s + '">'
      + '<div class="rt-head"><button type="button" class="rx-ib" data-rt="pop" aria-label="Volver">' + ic('ChevronLeft', 22) + '</button>'
      + '<div class="rt-head-c"><span style="color:' + t.fg + '">' + esc(`${v.n} · ${t.l}`) + '</span><b>' + (v.type === 'salida' ? 'Recoges en casa · destino JMC' : 'Recoges en el aeropuerto') + '</b></div>'
      + '<button type="button" class="rx-ib" data-rt="bigmap" data-v="' + esc(v.id) + '" aria-label="Mapa grande">' + ic('Expand', 18) + '</button></div>'
      + '<div class="rt-body">'
      + '<div class="rt-sum"><div class="rt-sum-t"><b>' + esc(horaV(v)) + '</b>' + (end ? '<i></i><b class="lt">' + esc(end) + '</b>' : '') + '</div>'
      + '<div class="rt-chips">' + chip('Users', '', `${c.length} ${v.type === 'salida' ? 'auxiliares' : 'entregas'}`) + chip('MapPin', '', `${v.legs.length} paradas`) + chip('Clock', '', `~${minsOf(v)} min`)
      + (f && !flSeguible(v, f) ? chip('Plane', f.tone, `${f.code}${f.st ? ' · ' + f.st : ''}`) : '') + '</div></div>'
      + '<div class="rt-flset">' + (f ? flightCardHTML(v, f) : flightsOf(v).map((x) => flightCardHTML(v, x)).join('')) + '</div>'
      + '<button type="button" class="rt-mapcard" data-rt="bigmap" data-v="' + esc(v.id) + '" aria-label="Abrir mapa grande"><div class="rx-map rt-map rt-lf"></div><span class="rt-mapcard-x">' + ic('Expand', 15) + '</span></button>'
      + '<div class="rx-lbl">Paradas en orden</div>'
      + '<div class="rt-stops">' + v.legs.map((_, i) => stopRowHTML(v, i)).join('') + '</div>'
      + (v.type === 'llegada' ? '<div class="rx-note">' + ic('Info', 15) + esc('La hora de cada casa es un estimado de entrega.' + (f && /aterrizó/.test(f.st) ? ` El vuelo ${f.st}.` : '')) + '</div>' : '')
      + '</div>'
      + '<div class="rx-foot">' + (s.done ? btn('Vuelta completada · ver resumen', { kind: 'sec', icon: 'Check', attrs: { 'data-rt': 'done', 'data-v': v.id } })
        // 0163: la llegada que repartió el sistema no se suelta desde aquí (la cambia Coordinación).
        : (v.pool && !s.started && !(v.type === 'llegada' && despachoOn()) ? btn('Soltar esta vuelta', { kind: 'ghost', attrs: { 'data-rt': 'release', 'data-v': v.id } }) : '')
          // 0151: en una llegada que no ha salido de JMC, el conductor arma su carro.
          + (armaLlegada(v) ? btn('Agregar a alguien', { kind: 'ghost', icon: 'Users', attrs: { 'data-rt': 'addpax', 'data-v': v.id } }) : '')
          + btn(s.started ? `Seguir ruta · parada ${s.idx + 1} de ${v.legs.length}` : (v.type === 'llegada' && llegadaDe(v) ? 'Iniciar ruta' : `Iniciar ruta · sale ${v.start}`), { cls: 'tone', icon: s.started ? 'Nav' : 'Play', attrs: { 'data-rt': 'start', 'data-v': v.id } })) + '</div>'
      + nowbarHTML(v.id)
      + '</div>';
  }
  // El vuelo en el Detalle: de dónde viene, cómo va y «Ver avión».
  function flightCardHTML(v, f) {
    if (!flSeguible(v, f)) return '';
    const x = flSituacion(f, Date.now());
    const e = f.e, RV = window.RendioVuelos;
    const origen = e && RV.aeropuerto ? RV.aeropuerto(e.originIcao) : null;
    const top = [f.code, origen ? `desde ${origen.city}` : (RV.aerolinea ? RV.aerolinea(f.code) : '')].filter(Boolean).join(' · ');
    return '<button type="button" class="rt-flcard" data-rt="flight" data-v="' + esc(v.id) + '" data-code="' + esc(f.code) + '">'
      + '<span class="rt-flcard-ic ' + x.tone + '">' + ic('Plane', 20) + '</span>'
      + '<span class="rt-flcard-tx"><em>' + esc(top) + '</em><b>' + esc(x.t) + '</b>' + (x.s ? '<span>' + esc(x.s) + '</span>' : '') + '</span>'
      + '<span class="rt-flcard-go">Ver avión' + ic('ChevronRight', 16) + '</span></button>';
  }
  // Repinta el Detalle sin tocar su mapa (Leaflet vive en .rt-mapcard).
  function paintDetail(el, v) {
    const scr = el.querySelector('.rt-scr'); if (!scr) return;
    const tmp = document.createElement('div'); tmp.innerHTML = detailHTML(v);
    const fresh = tmp.firstChild;
    ['.rt-sum', '.rt-stops', '.rx-foot'].forEach((sel) => {
      const a = scr.querySelector(sel), b = fresh.querySelector(sel);
      if (a && b) a.replaceWith(b);
    });
    // La tarjeta del vuelo aparece cuando llega el dato de que el seguimiento está encendido.
    const fa = scr.querySelector('.rt-flset'), fb = fresh.querySelector('.rt-flset');
    if (fa && fb) fa.replaceWith(fb);
    else if (fa && !fb) fa.remove();
    else if (!fa && fb) { const sum = scr.querySelector('.rt-sum'); if (sum) sum.after(fb); }
    const oldNb = scr.querySelector('.rt-nowbar'), newNb = fresh.querySelector('.rt-nowbar');
    if (oldNb && !newNb) oldNb.remove();
    else if (!oldNb && newNb) scr.appendChild(newNb);
    else if (oldNb && newNb) oldNb.replaceWith(newNb);
    const h = RT.maps[el.dataset.key]; if (h) mapPaint(h);
  }

  // ── Vuelta completa (RtDone) ──────────────────────────────────────────────────
  function doneHTML(v) {
    const s = S(v), t = tone(v), c = crew(v);
    const ok = c.filter((l) => RT_ON.includes(s.res[l.rid])), no = c.filter((l) => RT_NO.includes(s.res[l.rid]));
    const next = RT.vueltas.find((x) => x.id !== v.id && !S(x).done), nt = next && tone(next);
    const mins = s.startedAt && s.finishedAt ? Math.max(1, Math.round((s.finishedAt - s.startedAt) / 60000)) : minsOf(v);
    return '<div class="rt-scr" style="--tone:' + t.c + '">'
      + (!next ? confetti() : '')
      + '<div class="rt-head"><button type="button" class="rx-ib" data-rt="popall" aria-label="Cerrar">' + ic('X', 20) + '</button></div>'
      + '<div class="rt-body rt-done">' + check(92)
      + '<h1 class="rx-c-h">¡Vuelta completa!</h1>'
      + '<p class="rx-c-p">' + esc(`${v.n} · ${t.l} · ${v.type === 'salida' ? `${ok.length} auxiliares entregados en JMC` : `${ok.length} auxiliares en su casa`}`) + '</p>'
      + '<div class="rt-stats"><div><b>' + ok.length + '</b><span>' + (v.type === 'salida' ? 'entregados' : 'en casa') + '</span></div><div><b>' + no.length + '</b><span>' + (v.type === 'salida' ? 'no se presentaron' : 'no llegaron') + '</span></div><div><b>' + mins + '</b><span>' + (mins === 1 ? 'minuto' : 'minutos') + '</span></div></div>'
      + '<div class="rx-group rt-done-list">' + c.map((l) => { const r = s.res[l.rid] || 'delivered'; return '<div class="rt-dl">' + av(l.ini, 'sm') + '<b>' + esc(l.name) + '</b>' + chip('', RT_RES[r][1], RT_NO.includes(r) ? RT_RES[r][0] : r === 'nocode' ? 'Sin código' : 'Entregado') + '</div>'; }).join('') + '</div>'
      + (next ? '<button type="button" class="rt-vc" style="--tone:' + nt.c + '" data-rt="nextv" data-v="' + esc(next.id) + '">'
        + '<span class="rt-vc-t"><em>' + esc(`${next.n} · ${nt.l}`) + '</em><b>' + esc(horaV(next)) + '</b></span>'
        + '<span class="rt-vc-m"><b>' + esc(llegadaDe(next) ? (llegadaDe(next).varias ? `Aterrizan ${lleQuienes(llegadaDe(next))}` : `${llegadaDe(next).rot} ${llegadaDe(next).hm}`) : `Sale a las ${next.start}`) + '</b><span>' + esc(`${next.from} → ${next.to} · ${crew(next).length} auxiliares`) + '</span></span>'
        + ic('ChevronRight', 18) + '</button>' : '')
      + '</div>'
      + '<div class="rx-foot">' + (next
        ? btn(`Ver la vuelta ${next.n}`, { cls: 'tone', style: '--tone:' + nt.c, attrs: { 'data-rt': 'nextv', 'data-v': next.id } }) + btn('Volver a Mi día', { kind: 'ghost', attrs: { 'data-rt': 'popall' } })
        : '<p class="rt-last">Terminaste tus rutas de hoy.</p>' + btn('Volver a Mi día', { attrs: { 'data-rt': 'popall' } }))
      + '</div></div>';
  }

  // ── Ejecución (RtExec) ────────────────────────────────────────────────────────
  function stepsHTML(v) {
    const s = S(v);
    return '<div class="rt-steps">' + v.legs.map((st, i) => {
      const ps = pinState(v, i);
      return '<i class="' + ps + ' ' + (st.k === 'apt' ? 'apt' : '') + '">' + (st.k === 'apt' ? '✈' : ps === 'done' ? ic('Check', 12) : ps === 'no' ? ic('X', 12) : legNum(v, i)) + '</i>';
    }).join('') + '<span>' + esc(`Parada ${s.idx + 1} de ${v.legs.length}`) + '</span></div>';
  }
  // Distancia y minutos en vivo hasta la parada actual (GPS). '' si no hay GPS.
  function liveDist(v) {
    const st = v.legs[S(v).idx];
    const pt = st && (st.k === 'apt' ? [MDE.lat, MDE.lng] : (st.lat != null ? [st.lat, st.lng] : null));
    if (!RT.lastPos || !pt) return '';
    const km = Math.max(0.05, hav(RT.lastPos, pt) * 1.35);
    return `${kmTxt(km)} · ${Math.max(1, Math.round(km / 0.55))} min`;
  }
  // «25 min» · «2 h 05 min» (como el resto de la app, horas en h y min).
  function minTxt(m) { m = Math.round(m); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; }
  function aptLine(v, eta) {
    const pres = present(v);
    const late = eta && pres ? Math.round((eta.getTime() - new Date(v.day + 'T' + pres + ':00-05:00').getTime()) / 60000) : null;
    return { ok: late != null && late <= 0, txt: `Llegas aprox. ${bogHM(eta)}${late == null ? '' : late <= 0 ? ' · vas a tiempo' : ` · ${minTxt(late)} después de la presentación`}` };
  }
  function etaApt(v) {
    if (!RT.lastPos) return null;
    const km = hav(RT.lastPos, [MDE.lat, MDE.lng]) * 1.35;
    return new Date(Date.now() + Math.max(1, Math.round(km / 0.55)) * 60000);
  }
  function personHTML(v, st, compact) {
    const u = RT.unread[st.rid] || 0;
    return '<div class="rt-person ' + (compact ? 'cp' : '') + '">' + av(st.ini)
      + '<div class="rt-person-tx"><b>' + esc(st.name) + '</b>' + (!compact ? '<span>' + esc(hasUnit(st) ? String(st.addr).replace(new RegExp('\\s*·?\\s*' + st.unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i'), '') : st.addr) + '</span>' : '') + (st.unit ? '<em>' + esc(st.unit) + '</em>' : '') + '</div>'
      + (st.rid && !st.guest ? '<button type="button" class="rt-act" data-rt="chat" data-v="' + esc(v.id) + '" data-rid="' + esc(st.rid) + '" aria-label="' + esc('Escribir a ' + st.name) + '">' + ic('MessageCircle', 20) + (u > 0 ? '<span class="rt-badge">' + u + '</span>' : '') + '</button>' : '')
      + (st.phone ? '<a class="rt-act" href="tel:' + esc(String(st.phone).replace(/\s/g, '')) + '" aria-label="Llamar">' + ic('Phone', 19) + '</a>' : '')
      + '</div>';
  }
  // De reserva (0121): en una salida se deja en ese hotel (o en JMC) y en una
  // llegada se recoge ahí, no en el terminal. El optimizador todavía rutea
  // como si fuera el aeropuerto (están a 1–2 km): el conductor lo lee aquí.
  function reservaTxt(st) {
    const P = st && st.reserva && window.Api && typeof Api.reservePlace === 'function' ? Api.reservePlace(st.reserva) : null;
    if (!P) return '';
    const f = first(st.name);
    if (!P.hotel) return st.kind === 'dropoff' ? `Recoges a ${f} en el aeropuerto, sin vuelo` : `Dejas a ${f} en el aeropuerto, sin vuelo`;
    return st.kind === 'dropoff' ? `Recoges a ${f} en el ${P.name}, no en el aeropuerto` : `Dejas a ${f} en el ${P.name}, no en el aeropuerto`;
  }
  function infoHTML(st) {
    const res = reservaTxt(st);
    if (!st.meetingPoint && !st.notes && !res) return '';
    return '<div class="rt-info">'
      + (res ? '<div>' + ic('Door', 17) + '<span><em>De reserva</em>' + esc(res) + '</span></div>' : '')
      + (st.meetingPoint ? '<div>' + ic('Door', 17) + '<span><em>Punto de encuentro</em>' + esc(st.meetingPoint) + '</span></div>' : '')
      + (st.notes ? '<div>' + ic('Note', 17) + '<span><em>' + esc(`Nota de ${first(st.name)}`) + '</em>' + esc(st.notes) + '</span></div>' : '')
      + '</div>';
  }
  function tagsHTML(st) {
    const b = st.bags != null && Number(st.bags) > 0 ? Number(st.bags) : 0;
    if (!b && !quiet(st)) return '';
    return '<div class="rt-chips">' + (b ? chip('Bag', '', `${b} ${b === 1 ? 'maleta' : 'maletas'}`) : '') + (quiet(st) ? chip('Quiet', 'plus', 'Prefiere silencio') : '') + '</div>';
  }
  function footHTML(v, leg, noShow) {
    const f = flightOf(v, leg && leg.k !== 'apt' ? leg : null);
    const fIn = f ? ic('Plane', 15) + esc(f.code) + (f.st ? '<em class="' + f.tone + '">' + esc(f.st) + '</em>' : '') : '';
    return '<div class="rt-foot">'
      + (f && flSeguible(v, f) ? '<button type="button" class="rt-foot-f rt-foot-fb" data-rt="flight" data-v="' + esc(v.id) + '" aria-label="' + esc(`Ver avión ${f.code}`) + '">' + fIn + '</button>'
        : '<span class="rt-foot-f">' + fIn + '</span>')
      + '<span class="rt-foot-r">'
      + (noShow ? '<button type="button" class="rt-link err" data-rt="noshow" data-v="' + esc(v.id) + '"' + (noShow.left > 0 ? ' disabled' : '') + '>' + (noShow.left > 0 ? ic('Lock', 13) + esc(`No se presentó · ${fmtSec(noShow.left)}`) : 'No se presentó') + '</button>' : '')
      + '<button type="button" class="rt-link" data-rt="report" data-v="' + esc(v.id) + '">Reportar novedad</button>'
      + '</span></div>';
  }
  function ringHTML(pct, inner) {
    const C = 2 * Math.PI * 31;
    return '<div class="rt-ring"><svg viewBox="0 0 72 72"><circle cx="36" cy="36" r="31" class="tr"></circle><circle cx="36" cy="36" r="31" class="pr" style="stroke-dasharray:' + C + ';stroke-dashoffset:' + (C * (1 - pct)) + '"></circle></svg><b>' + inner + '</b></div>';
  }
  // Casillas del código (RtCode). El código nuevo es de 2 dígitos (0097); los de 4
  // que ya existían siguen valiendo, así que hay tantas casillas como dígitos tenga.
  const codeLen = (l) => Math.max(2, String((l && l.meetCode) || '').trim().length || 2);
  function codeBoxesHTML(rid, size, cs, n) {
    n = n || 2;
    const val = (cs && cs.val) || '', st = (cs && cs.st) || '';
    const cols = n === 2 ? '' : ' style="grid-template-columns:repeat(' + n + ',' + (size === 'sm' ? '34px' : '1fr') + ')"';
    return '<label class="rt-boxes ' + size + ' ' + st + '"' + cols + '>'
      + Array.from({ length: n }, (_, i) => '<span class="' + (!st && val.length === i ? 'cur' : '') + '">' + esc(val[i] || '') + '</span>').join('')
      + '<input inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="' + n + '" value="' + esc(val) + '" data-code="' + esc(rid) + '" aria-label="Código de encuentro"' + (st === 'ok' ? ' disabled' : '') + '>'
      + '</label>';
  }
  const waitLeft = (v) => { const s = S(v); return s.at ? waitSec() - (Date.now() - s.at) / 1000 : waitSec(); };

  function pickHTML(v, st) {
    const s = S(v), at = s.phase === 'at', f = first(st.name);
    const code = String(st.meetCode || '').trim();
    const cs = RT.code[st.rid] || {}, nc = !!RT.nc[st.rid];
    const left = at ? waitLeft(v) : waitSec();
    const pres = present(v);
    // 0133: el sin cuenta no tiene la app: no sabe que llegaste ni ve el reloj.
    let h = '<div class="rt-eb">' + (at ? '<i class="ok"></i><span>' + esc(st.guest ? `En el punto · ${f} no tiene la app: llámala si no sale` : `En el punto · ${f} ya sabe que llegaste`) + '</span>'
      : '<i></i><span>' + esc(`Vas por ${f}`) + '</span><span class="dist">' + esc(liveDist(v)) + '</span>') + '</div>';
    if (!at) h += '<div class="rt-big"><b>' + esc((st.pickup || st.eta) ? `Recoges ${st.pickup || st.eta}` : `Recoges a ${f}`) + '</b><span>' + esc(pres ? `Presentación en JMC ${pres}` : 'Destino JMC') + '</span></div>';
    h += personHTML(v, st, at);
    if (!at) h += tagsHTML(st) + infoHTML(st);
    if (at) {
      h += '<div class="rt-wait ' + (left <= 0 ? 'ok' : '') + '">' + ringHTML(Math.max(0, left) / waitSec(), left <= 0 ? ic('Check', 24) : fmtSec(left))
        + '<div><b>' + (left <= 0 ? 'Espera cumplida' : 'Espera acordada') + '</b><span>' + esc(left <= 0 ? `Si ${f} no aparece, ya puedes seguir.` : st.guest ? `${f} va sin cuenta en la app.${pres ? ` Presentación ${pres}.` : ''}` : `${f} ve este mismo reloj en su app.${pres ? ` Presentación ${pres}.` : ''}`) + '</span></div></div>';
    }
    if (at && code && !nc) {
      h += '<div class="rt-code"><div class="rt-code-h"><b>' + esc(`Pídele a ${f} su código`) + '</b><span>' + codeLen(st) + ' dígitos</span></div>'
        + codeBoxesHTML(st.rid, 'lg', cs, codeLen(st))
        + '<div class="rt-code-m ' + (cs.st || '') + '">' + (cs.st === 'ok' ? esc(`✓ Código correcto · ${f} a bordo`) : cs.st === 'err' ? esc(cs.msg || `Ese no es el código de ${f}. Pídele que lo mire en su app.`)
          : esc(`Está en la app de ${f}, en su viaje. `) + '<button type="button" class="rt-link lt" data-rt="nc" data-rid="' + esc(st.rid) + '">No tiene el código</button>') + '</div></div>';
    }
    if (at && code && nc) h += '<div class="rt-hint">' + ic('Info', 16) + '<span>' + esc(`Va a quedar registrado que ${f} subió sin código. `) + '<button type="button" class="rt-link" data-rt="nc-off" data-rid="' + esc(st.rid) + '">Mejor se lo pido</button></span></div>';
    h += '<div class="rt-cta">'
      + (!at ? btn('Navegar', { kind: 'sec', cls: 'rt-nav', icon: 'Nav', attrs: { 'data-rt': 'nav', 'data-v': v.id, 'aria-label': 'Navegar con Waze' } }) : '')
      + (!at ? btn('Llegué', { cls: 'dark', icon: 'MapPin', attrs: { 'data-rt': 'arrive', 'data-v': v.id } })
        : !code ? btn(`${f} a bordo · siguiente`, { cls: 'tone', icon: 'Check', attrs: { 'data-rt': 'board', 'data-v': v.id, 'data-how': 'onboard' } })
          : nc ? btn(`Subir a ${f} sin código`, { cls: 'warn', icon: 'Check', attrs: { 'data-rt': 'board', 'data-v': v.id, 'data-how': 'nocode' } })
            : btn(cs.st === 'ok' ? `${f} a bordo` : 'Escribe el código para seguir', { cls: cs.st === 'ok' ? 'ok' : '', icon: cs.st === 'ok' ? 'Check' : 'Lock', disabled: cs.st !== 'ok', attrs: { 'data-rt': 'focus-code' } }))
      + '</div>';
    h += footHTML(v, st, at ? { left } : null);
    return h;
  }
  function dropHTML(v, st) {
    const s = S(v), at = s.phase === 'at', f = first(st.name);
    const barrio = (String(st.addr || '').split(',')[1] || st.addr || '').trim();
    const b = st.bags != null ? Number(st.bags) : null;
    let h = '<div class="rt-eb">' + (at ? '<i class="ok"></i><span>' + esc(`En la casa de ${f}`) + '</span>'
      : '<i></i><span>' + esc(`Llevas a ${f} a su casa`) + '</span><span class="dist">' + esc(liveDist(v)) + '</span>') + '</div>';
    h += '<div class="rt-big">' + (at
      ? '<b>' + esc(`Entrega a ${f}`) + '</b>' + (b > 0 ? '<span>' + esc(`Que baje con ${b === 1 ? 'su maleta' : `sus ${b} maletas`}.`) + '</span>' : '')
      : '<b>' + esc(st.eta ? `Llega aprox. ${st.eta}` : `Llevas a ${f}`) + '</b><span>' + esc([st.unit, barrio].filter(Boolean).join(' · ')) + '</span>') + '</div>';
    h += personHTML(v, st, at);
    if (!at) h += infoHTML(st);
    h += '<div class="rt-cta">'
      + (!at ? btn('Navegar', { kind: 'sec', cls: 'rt-nav', icon: 'Nav', attrs: { 'data-rt': 'nav', 'data-v': v.id, 'aria-label': 'Navegar con Waze' } }) : '')
      + (!at ? btn('Llegué a la casa', { cls: 'dark', icon: 'Home', attrs: { 'data-rt': 'arrive', 'data-v': v.id } })
        : btn(`Entregué a ${f} · siguiente`, { cls: 'tone', icon: 'Check', attrs: { 'data-rt': 'drop', 'data-v': v.id } }))
      + '</div>';
    h += footHTML(v, st, null);
    return h;
  }
  function crewListHTML(v, withChat) {
    const s = S(v);
    return '<div class="rx-group">' + crew(v).map((c) => {
      const r = s.res[c.rid], u = RT.unread[c.rid] || 0, b = c.bags != null ? Number(c.bags) : null;
      return '<div class="rt-cl ' + (r || '') + '">' + av(c.ini, 'sm')
        + '<span class="rt-cl-tx"><b>' + esc(c.name) + '</b><span>' + esc(r ? RT_RES[r][0] : (b != null ? `${b} ${b === 1 ? 'maleta' : 'maletas'}` : (c.unit || ''))) + '</span></span>'
        + (r && RT_ON.includes(r) ? '<span class="rt-cl-ok">' + ic('Check', 15) + '</span>' : '')
        + (withChat && !RT_NO.includes(r) && c.rid && !c.guest ? '<button type="button" class="rt-act sm" data-rt="chat" data-v="' + esc(v.id) + '" data-rid="' + esc(c.rid) + '" aria-label="' + esc('Escribir a ' + c.name) + '">' + ic('MessageCircle', 17) + (u > 0 ? '<span class="rt-badge">' + u + '</span>' : '') + '</button>' : '')
        + '</div>';
    }).join('') + '</div>';
  }
  function aptOutHTML(v, st) {
    const s = S(v), at = s.phase === 'at', c = crew(v);
    const onb = c.filter((l) => RT_ON.includes(s.res[l.rid]));
    const pres = present(v), eta = etaApt(v), line = eta ? aptLine(v, eta) : null;
    const PV = presDe(v), cada = PV && PV.varias ? presQuienes(PV) : '';   // 9-dic: cada quien con su presentación
    let h = '<div class="rt-eb">' + (at ? '<i class="ok"></i><span>En JMC · Salidas</span>'
      : '<i></i><span>Vas al aeropuerto</span><span class="dist">' + esc(liveDist(v)) + '</span>') + '</div>';
    h += '<div class="rt-big">' + (at
      ? '<b>' + esc(`Entrega ${onb.length} auxiliares`) + '</b><span>' + esc([cada ? `Presentación ${cada}` : pres ? `Presentación ${pres}` : '', s.aptAt ? `llegaste ${bogHM(s.aptAt)}` : ''].filter(Boolean).join(' · ')) + '</span>'
      : '<b>' + esc(pres ? `Presentación ${pres}` : 'Aeropuerto JMC') + '</b>' + (cada ? '<span>' + esc(cada) + '</span>' : '') + (line ? '<span class="' + (line.ok ? 'ok' : '') + '">' + esc(line.txt) + '</span>' : '')) + '</div>';
    h += crewListHTML(v, !at);
    h += '<div class="rt-cta">'
      + (!at ? btn('Navegar', { kind: 'sec', cls: 'rt-nav', icon: 'Nav', attrs: { 'data-rt': 'nav', 'data-v': v.id, 'aria-label': 'Navegar con Waze' } }) : '')
      + (!at ? btn('Llegué al aeropuerto', { cls: 'dark', icon: 'Plane', attrs: { 'data-rt': 'arrive', 'data-v': v.id } })
        : btn(onb.length ? `Entregué a los ${onb.length}` : 'Terminar vuelta', { cls: 'tone', icon: 'Check', attrs: { 'data-rt': 'finish', 'data-v': v.id } }))
      + '</div>';
    h += footHTML(v, st, null);
    return h;
  }
  function crewRowHTML(v, c) {
    const s = S(v), r = s.res[c.rid], u = RT.unread[c.rid] || 0, f = first(c.name);
    const code = String(c.meetCode || '').trim(), cs = RT.code[c.rid] || {}, ask = RT.ask[c.rid] || null;
    const b = c.bags != null ? Number(c.bags) : null;
    if (!r && RT.suelta && RT.suelta.rid === c.rid && RT.suelta.aid === v.assignmentId) return sueltaFilaHTML(c);   // «Se demora»
    if (r) {
      return '<div class="rt-cr done ' + RT_RES[r][1] + '" data-row="' + esc(c.rid) + '">' + av(c.ini, 'sm')
        + '<span class="rt-cl-tx"><b>' + esc(c.name) + '</b><span>' + esc(r === 'onboard' ? '✓ A bordo' : RT_RES[r][0]) + '</span></span>'
        + '<button type="button" class="rt-link" data-rt="undo" data-v="' + esc(v.id) + '" data-rid="' + esc(c.rid) + '">Deshacer</button></div>';
    }
    const sub = cs.st === 'err' ? 'Ese no es su código' : cs.st === 'ok' ? '✓ Código correcto' : (b != null ? `${b} ${b === 1 ? 'maleta' : 'maletas'}` : (code ? 'Pídele su código' : 'Sin código en su reserva'));
    const inner = '<div class="rt-cr-top">' + av(c.ini, 'sm')
      + '<span class="rt-cl-tx"><b>' + esc(c.name) + '</b><span class="' + (cs.st === 'err' ? 'err' : '') + '">' + esc(sub) + '</span></span>'
      + (code ? codeBoxesHTML(c.rid, 'sm', cs, codeLen(c)) : '') + '</div>'
      + (!ask ? '<div class="rt-cr-acts">'
        + (c.guest ? '' : '<button type="button" data-rt="chat" data-v="' + esc(v.id) + '" data-rid="' + esc(c.rid) + '">' + ic('MessageCircle', 15) + '<span>Escribir</span>' + (u > 0 ? '<span class="rt-badge in">' + u + '</span>' : '') + '</button>')
        + '<button type="button" data-rt="ask" data-rid="' + esc(c.rid) + '" data-ask="nocode">' + (code ? 'Sin código' : 'A bordo') + '</button>'
        + '<button type="button" class="err" data-rt="ask" data-rid="' + esc(c.rid) + '" data-ask="notarrived">No llegó</button></div>'
        : '<div class="rt-cr-ask"><span>' + esc(ask === 'nocode' ? (code ? `¿Subir a ${f} sin código?` : `¿${f} ya está a bordo?`) : `¿Marcar que ${f} no llegó? Le avisamos.`) + '</span>'
        + '<button type="button" data-rt="ask-no" data-rid="' + esc(c.rid) + '">No</button>'
        + '<button type="button" class="' + (ask === 'notarrived' ? 'err' : 'pri') + '" data-rt="ask-yes" data-v="' + esc(v.id) + '" data-rid="' + esc(c.rid) + '">Sí</button></div>');
    // 17-nov-2026 · Deslizar a la izquierda = soltar (0151/0172). Harold: «que sea
    // deslizar y ya, como archivar un chat». La fila sigue igual a la vista; detrás
    // está «Soltar». Solo mientras el carro no sale de JMC y sin una pregunta abierta.
    if (!ask && sueltaPuede(v, c)) {
      return '<div class="rt-cr sw' + (RT.sueltaVuelve === c.rid ? ' vuelve' : '') + '" data-row="' + esc(c.rid) + '" data-aid="' + esc(v.assignmentId) + '" data-stop="' + esc(c.stopId) + '">'
        + '<div class="rt-cr-bg" aria-hidden="true"><span>' + ic('LogOut', 18) + 'Soltar</span></div>'
        + '<div class="rt-cr-in">' + inner
        // Quien usa lector de pantalla no puede deslizar: el mismo «Soltar» como botón oculto.
        + '<button type="button" class="rt-sr" data-rt="suelta-sr" data-rid="' + esc(c.rid) + '">' + esc(`Soltar a ${c.name}`) + '</button>'
        + '</div></div>';
    }
    return '<div class="rt-cr" data-row="' + esc(c.rid) + '">' + inner + '</div>';
  }
  // Punto de encuentro común en MDE (si todos dijeron el mismo); si no, el general.
  function aptMeet(v) {
    const m = [...new Set(crew(v).map((l) => String(l.meetingPoint || '').trim()))];
    return m.length === 1 && m[0] ? m[0] : 'Salida de pasajeros';
  }
  function aptInHTML(v, st) {
    const s = S(v), at = s.phase === 'at';
    // La que está en «Se demora» (deslizada, 6 s para deshacer) ya no cuenta como «por resolver».
    const pend = RT.suelta && RT.suelta.aid === v.assignmentId ? RT.suelta.rid : null;
    const c = crew(v);
    const open = c.filter((l) => !s.res[l.rid] && l.rid !== pend).length, onb = c.filter((l) => RT_ON.includes(s.res[l.rid])).length;
    const f = flightOf(v), meet = aptMeet(v);
    let h = '<div class="rt-eb">' + (at ? '<i class="ok"></i><span>' + esc(`En JMC · les avisamos a los ${c.length}`) + '</span>'
      : '<i></i><span>Vas a JMC</span><span class="dist">' + esc(liveDist(v)) + '</span>') + '</div>';
    const LB = llegadaDe(v);   // 17-nov: con varias horas, cada una con su persona
    if (!at) h += '<div class="rt-big"><b>' + esc(LB ? (LB.varias ? `Aterrizan ${lleRango(LB)}` : `${LB.rot} ${LB.hm}`) : `Recoges ${v.start}`) + '</b>'
      + (LB && LB.varias ? '<span>' + esc(lleQuienes(LB)) + '</span>' : '')
      + (LB && v.start ? '<span class="reco">Recogida recomendada <b>' + esc(v.start) + '</b></span>' : '')
      + '<span class="ok">' + esc([f ? `${f.code}${f.st ? ' ' + f.st : ''}` : '', meet].filter(Boolean).join(' · ')) + '</span></div>';
    if (at) h += '<div class="rt-big sm"><b>Pídele el código a cada uno</b><span>' + esc(`${meet} · cuando lo encuentres, escribe sus 2 dígitos.`) + '</span></div>';
    h += at ? '<div class="rx-group">' + c.map((l) => crewRowHTML(v, l)).join('') + '</div>' : crewListHTML(v, true);
    const nobody = at && open === 0 && onb === 0;
    h += '<div class="rt-cta">'
      + (!at ? btn('Navegar', { kind: 'sec', cls: 'rt-nav', icon: 'Nav', attrs: { 'data-rt': 'nav', 'data-v': v.id, 'aria-label': 'Navegar con Waze' } }) : '')
      + (!at ? btn('Llegué al aeropuerto', { cls: 'dark', icon: 'Plane', attrs: { 'data-rt': 'arrive', 'data-v': v.id } })
        : btn(open ? `Faltan ${open} por resolver` : nobody ? 'Terminar vuelta · nadie llegó' : `Salir del aeropuerto · ${onb} a bordo`, { cls: 'tone', disabled: open > 0, icon: open ? 'Lock' : 'Nav', attrs: { 'data-rt': 'leave', 'data-v': v.id } }))
      + '</div>';
    h += footHTML(v, st, null);
    return h;
  }
  function xsHTML(v) {
    const s = S(v), st = v.legs[s.idx];
    const body = st.k === 'pick' ? pickHTML(v, st) : st.k === 'drop' ? dropHTML(v, st) : v.type === 'salida' ? aptOutHTML(v, st) : aptInHTML(v, st);
    return '<div class="rx-grab"></div>' + stepsHTML(v) + body;
  }
  function pillHTML(v) {
    const s = S(v), t = tone(v), c = crew(v);
    const onb = c.filter((l) => RT_ON.includes(s.res[l.rid])).length;
    const count = v.type === 'llegada' && s.idx > 0
      ? `${c.filter((l) => v.legs.indexOf(l) < s.idx && s.res[l.rid] === 'delivered').length}/${onb} en casa`
      : `${onb}/${c.length} a bordo`;
    return '<b style="color:' + t.fg + '">' + esc(`${v.n} · ${t.l}`) + '</b><span class="sep"></span>' + ic('Users', 15) + '<span>' + esc(count) + '</span>'
      + '<span class="rt-x-live ' + (RT.sharing ? '' : 'off') + '"><i></i>' + (RT.sharing ? 'En vivo' : 'Sin GPS') + '</span>';
  }
  function execHTML(v) {
    const s = S(v), t = tone(v);
    if (!s.started || s.done) return '<div class="rt-scr"></div>';
    return '<div class="rt-scr rt-exec" style="--tone:' + t.c + ';--tone-s:' + t.s + '">'
      + '<div class="rt-map-full"><div class="rx-map rt-map rt-lf"></div></div>'
      + '<div class="rt-x-top"><button type="button" class="rx-ib glass" data-rt="pop" aria-label="Volver">' + ic('ChevronLeft', 22) + '</button>'
      + '<div class="rt-x-pill">' + pillHTML(v) + '</div>'
      + '<button type="button" class="rt-sos" data-rt="sos" data-v="' + esc(v.id) + '">SOS</button></div>'
      + '<div class="rt-x-tools"><button type="button" class="rx-ib glass" data-rt="bigmap" data-v="' + esc(v.id) + '" aria-label="Mapa grande">' + ic('Expand', 18) + '</button>'
      + '<button type="button" class="rx-ib glass rt-recenter" data-rt="recenter" aria-label="Centrarme" hidden>' + ic('Nav', 18) + '</button></div>'
      + '<div class="rt-xs" data-xs="' + s.idx + '-' + s.phase + '">' + xsHTML(v) + '</div>'
      + '</div>';
  }
  // Repinta la Ejecución sin tocar el mapa. Si cambió la parada o la fase, la hoja
  // vuelve a entrar con su animación (key={`${s.idx}-${s.phase}`} en el diseño).
  function paintExec(el, v, force) {
    const s = S(v);
    if (!s.started || s.done) return;
    const pill = el.querySelector('.rt-x-pill'); if (pill) pill.innerHTML = pillHTML(v);
    const xs = el.querySelector('.rt-xs'); if (!xs) return;
    const k = s.idx + '-' + s.phase;
    const changed = xs.dataset.xs !== k;
    // No se repinta mientras escribe un código (se le borraría lo escrito).
    const ae = document.activeElement;
    const typing = !!(ae && ae.matches && ae.matches('input[data-code]') && el.contains(ae));
    if (!changed && !force && typing) return;
    // Ni mientras arrastra una fila para soltar (se le iría la fila de debajo del dedo).
    if (!changed && RT.drag) return;
    const n = document.createElement('div');
    n.className = 'rt-xs' + (changed ? ' rx-anim' : '');
    n.dataset.xs = k;
    n.innerHTML = xsHTML(v);
    xs.replaceWith(n);
    bindCodes(el);
    if (changed) { focusCode(el); sueltaPista(el, v); }
    const h = RT.maps[el.dataset.key]; if (h) { mapPaint(h); if (changed) { h.follow = true; mapFit(h); } }
  }
  function focusCode(el) {
    const i = el.querySelector('.rt-code .rt-boxes input:not([disabled])');
    if (i) setTimeout(() => { try { i.focus({ preventScroll: true }); } catch (e) { /* sin foco */ } }, 420);
  }

  // ── Código de 2 dígitos (RtCode + useRtCode) ──────────────────────────────────
  function bindCodes(el) {
    (el || ui() || document).querySelectorAll('input[data-code]').forEach((inp) => {
      if (inp._rt) return; inp._rt = true;
      inp.addEventListener('input', () => codeInput(inp));
    });
  }
  function codeBoxPaint(label, val, st) {
    if (!label) return;
    label.className = 'rt-boxes ' + (label.classList.contains('sm') ? 'sm' : 'lg') + (st ? ' ' + st : '');   // el estilo de columnas (4 dígitos) no se toca
    const sp = label.querySelectorAll('span');
    sp.forEach((x, i) => { x.textContent = val[i] || ''; x.className = !st && val.length === i ? 'cur' : ''; });
  }
  function codeInput(inp) {
    const rid = inp.dataset.code;
    const v = RT.vueltas.find((x) => x.legs.some((l) => l.rid === rid)); if (!v) return;
    const leg = v.legs.find((l) => l.rid === rid);
    const n = codeLen(leg);
    const x = inp.value.replace(/\D/g, '').slice(0, n);
    inp.value = x;
    const cs = RT.code[rid] = RT.code[rid] || { val: '', st: '' };
    cs.val = x;
    const label = inp.closest('.rt-boxes');
    const row = inp.closest('.rt-cr');
    if (x.length < n) { cs.st = ''; codeBoxPaint(label, x, ''); return; }
    const expected = String(leg.meetCode || '').trim();
    if (expected && x !== expected) { codeFail(v, leg, label, row, null); return; }
    cs.st = 'ok';
    codeBoxPaint(label, x, 'ok');
    inp.disabled = true;
    const f = first(leg.name);
    if (row) { const sub = row.querySelector('.rt-cl-tx > span'); if (sub) { sub.textContent = '✓ Código correcto'; sub.className = ''; } }
    else {
      const m = uiq('.rt-code-m'); if (m) { m.className = 'rt-code-m ok'; m.textContent = `✓ Código correcto · ${f} a bordo`; }
      const cta = uiq('.rt-cta .rx-btn[data-rt="focus-code"]');
      if (cta) { cta.className = 'rx-btn pri ok'; cta.disabled = false; cta.innerHTML = ic('Check', 19) + esc(`${f} a bordo`); }
    }
    setTimeout(async () => {
      const ok = await board(v, leg, x, false, true);
      if (!ok) codeFail(v, leg, label, row, RT.lastBoardErr);
    }, row ? 500 : 900);
  }
  function codeFail(v, leg, label, row, msg) {
    const rid = leg.rid, f = first(leg.name);
    const cs = RT.code[rid] = RT.code[rid] || {};
    cs.st = 'err'; cs.msg = msg || '';
    codeBoxPaint(label, cs.val || '', 'err');
    if (row) { const sub = row.querySelector('.rt-cl-tx > span'); if (sub) { sub.textContent = msg || 'Ese no es su código'; sub.className = 'err'; } }
    else {
      const m = uiq('.rt-code-m'); if (m) { m.className = 'rt-code-m err'; m.textContent = msg || `Ese no es el código de ${f}. Pídele que lo mire en su app.`; }
      const cta = uiq('.rt-cta .rx-btn[data-rt="focus-code"]');
      if (cta) { cta.className = 'rx-btn pri'; cta.disabled = true; cta.innerHTML = ic('Lock', 19) + 'Escribe el código para seguir'; }
    }
    setTimeout(() => {
      RT.code[rid] = { val: '', st: '' };
      const el = label && label.isConnected ? label : null;
      if (el) { const i = el.querySelector('input'); if (i) { i.value = ''; i.disabled = false; try { i.focus({ preventScroll: true }); } catch (e) { /* */ } } codeBoxPaint(el, '', ''); }
      if (row && row.isConnected) { const sub = row.querySelector('.rt-cl-tx > span'); if (sub) { sub.className = ''; sub.textContent = leg.bags != null ? `${leg.bags} ${Number(leg.bags) === 1 ? 'maleta' : 'maletas'}` : 'Pídele su código'; } }
      else if (!row) {
        const m = uiq('.rt-code-m');
        if (m) { m.className = 'rt-code-m'; m.innerHTML = esc(`Está en la app de ${f}, en su viaje. `) + '<button type="button" class="rt-link lt" data-rt="nc" data-rid="' + esc(rid) + '">No tiene el código</button>'; }
      }
    }, 1300);
  }

  // ── Acciones (rt-app.jsx: start, arrive, board, drop, finish, leaveApt, noShow, setRes) ──
  // 26-nov-2026: el «entregado» es OBLIGATORIO. Antes «Iniciar ruta» arrancaba otra
  // vuelta aunque la anterior siguiera con gente a bordo (caso del 25-nov: dos a bordo
  // a las 10:35 y 10:45, nunca entregadas, y a las 11:25 arrancó la siguiente). Al otro
  // día esa vuelta ya no sale en su lista y esa gente quedaba «en curso» para siempre
  // en la app del tripulante. Ahora no se inicia una vuelta con otra abierta.
  const aBordo = (o) => crew(o).filter((l) => ['onboard', 'nocode'].includes(S(o).res[l.rid]) && l.stopStatus !== 'delivered');
  const sinMarcar = (o) => crew(o).filter((l) => !S(o).res[l.rid]);
  // Abierta = la arrancó, no la terminó y todavía tiene a alguien a bordo o sin marcar.
  const abiertaOtra = (vid) => RT.vueltas.find((o) => o.id !== vid && S(o).started && !S(o).done && (aBordo(o).length > 0 || sinMarcar(o).length > 0)) || null;
  const yNombres = (ls) => { const f = ls.map((l) => first(l.name)); return f.length > 1 ? `${f.slice(0, -1).join(', ')} y ${f[f.length - 1]}` : (f[0] || ''); };
  function openCerrar(o, v) {
    const ab = aBordo(o), sm = sinMarcar(o), hora = horaV(o), uno = ab.length === 1;
    if (ab.length && !sm.length) {
      const si = o.type === 'salida' ? (uno ? 'Sí, ya está en JMC' : 'Sí, ya están en JMC') : (uno ? 'Sí, ya llegó a su casa' : 'Sí, ya llegaron a sus casas');
      openSheet('cerrar', '<div class="rx-sh"><div class="rx-sh-ic rt-ic warn">' + ic('AlertTriangle', 26) + '</div>'
        + '<h3>' + esc(`¿Ya entregaste la vuelta de las ${hora}?`) + '</h3>'
        + '<p>' + esc(`Todavía tienes a bordo a ${yNombres(ab)}. Antes de iniciar otra vuelta, confirma que ${uno ? 'ya llegó' : 'ya llegaron'}.`) + '</p>'
        + btn(si, { attrs: { 'data-rt': 'cerrar-yes', 'data-v': o.id, 'data-next': v.id } })
        + btn('Ir a esa vuelta', { kind: 'ghost', attrs: { 'data-rt': 'cerrar-ir', 'data-v': o.id } }) + '</div>');
      return;
    }
    openSheet('cerrar', '<div class="rx-sh"><div class="rx-sh-ic rt-ic warn">' + ic('AlertTriangle', 26) + '</div>'
      + '<h3>' + esc(`Primero termina la vuelta de las ${hora}`) + '</h3>'
      + '<p>' + esc(`Te falta marcar a ${yNombres(sm)}${ab.length ? ` y todavía tienes a bordo a ${yNombres(ab)}` : ''}. Ábrela, marca cómo salió y después inicias esta.`) + '</p>'
      + btn('Ir a esa vuelta', { attrs: { 'data-rt': 'cerrar-ir', 'data-v': o.id } })
      + btn('Cerrar', { kind: 'ghost', attrs: { 'data-rt': 'sheet-close' } }) + '</div>');
  }
  // «Sí, ya llegaron»: se entregan los de a bordo (como finish()), la vuelta queda
  // hecha y se inicia la que el conductor había tocado.
  function cerrarYes(oid, nextId) {
    const o = vById(oid); if (!o) return;
    closeSheet();
    if (sinMarcar(o).length) { const v = vById(nextId); if (v) openCerrar(o, v); return; }
    aBordo(o).forEach((l) => {
      l.stopStatus = 'delivered';
      if (l.rid) write({ f: 'status', rid: l.rid, st: 'delivered' }).catch(writeErr);
    });
    const s = S(o);
    s.done = true; s.phase = 'road'; s.finishedAt = Date.now(); o.done = true;
    save();
    // Con la siguiente por arrancar, su «Ruta iniciada» taparía este aviso al instante.
    if (nextId && vById(nextId)) { start(nextId); return; }
    wakeSync();   // 29-nov: esta era la que estaba en curso → la pantalla ya puede apagarse
    toast(`Vuelta de las ${horaV(o)} entregada`, 'Check');
    repaintBase();
  }
  function start(vid) {
    const v = vById(vid); if (!v) return;
    const s = S(v);
    if (s.done) { swapExec('done', vid); return; }
    if (!s.started) {
      const o = abiertaOtra(vid);
      if (o) { openCerrar(o, v); return; }
      s.started = true; s.idx = 0; s.phase = 'road'; s.at = null; s.startedAt = Date.now();
      save();
      // 0136: el aviso «X inició una vuelta» a los jefes. Es un aviso, no una marca:
      // si la base lo rechaza no se le dice nada al conductor (sin señal, va a la cola).
      if (v.assignmentId) write({ f: 'ini', ra: v.assignmentId }).catch((e) => console.warn('[ruta] aviso de inicio', e));
      markEnRoute(v);
      toast('Ruta iniciada · compartiendo ubicación', 'Nav');
    }
    gpsStart();
    swapExec('exec', vid);
    repaintBase();
  }
  // El aviso «en camino» de la parada que sigue (la base no lo repite: dedupe de 0097).
  function markEnRoute(v) {
    const st = v.legs[S(v).idx]; if (!st || !st.rid) return;
    if (st.k === 'pick') write({ f: 'status', rid: st.rid, st: 'en_route' }).catch(writeErr);
    else if (st.k === 'drop') write({ f: 'status', rid: st.rid, st: 'en_route_home' }).catch(writeErr);
  }
  function writeErr(e) { console.error('[ruta]', e); toast('No se pudo guardar: ' + ((e && e.message) || 'revisa la señal'), 'AlertTriangle'); }

  // Cambio 2 de la entrega: si el GPS dice que está lejos, se confirma antes de avisar.
  function arrive(vid, force) {
    const v = vById(vid); if (!v) return;
    const s = S(v), st = v.legs[s.idx]; if (!st || s.phase === 'at') return;
    const notifies = st.k === 'pick' || (st.k === 'apt' && v.type === 'llegada');
    if (notifies && !force) {
      const pt = st.k === 'apt' ? [MDE.lat, MDE.lng] : (st.lat != null ? [st.lat, st.lng] : null);
      const lim = st.k === 'apt' ? FAR_APT_KM : FAR_HOME_KM;
      const km = RT.lastPos && pt ? hav(RT.lastPos, pt) : null;
      if (pt && (km == null || km > lim)) { openGpsConfirm(v, st, km); return; }
    }
    s.phase = 'at'; s.at = Date.now();
    if (st.k === 'apt') s.aptAt = Date.now();
    if (st.k === 'pick' && st.rid) { st.stopStatus = 'arrived'; write({ f: 'status', rid: st.rid, st: 'at_pickup' }).catch(writeErr); }
    if (st.k === 'apt' && v.type === 'llegada') {
      crew(v).forEach((l) => { if (!l.stopStatus || l.stopStatus === 'pending') l.stopStatus = 'arrived'; });
      if (v.assignmentId) write({ f: 'apt', ra: v.assignmentId }).catch(writeErr);
    }
    save();
    refreshVisible();
  }
  async function board(v, leg, code, sin, fromCode) {
    if (!leg || RT.busy) return false;
    RT.busy = true; RT.lastBoardErr = null;
    const f = first(leg.name);
    try {
      await write({ f: 'board', rid: leg.rid, code: code == null ? null : String(code), sin: !!sin });
    } catch (e) {
      RT.busy = false;
      const wrong = e && (e.hint === 'codigo_incorrecto' || /no coincide/i.test(e.message || ''));
      RT.lastBoardErr = wrong ? `Ese no es el código de ${f}. Pídele que lo mire en su app.` : ('No se pudo marcar: ' + ((e && e.message) || 'revisa la señal'));
      if (!fromCode) toast(RT.lastBoardErr, 'AlertTriangle');
      return false;
    }
    RT.busy = false;
    leg.stopStatus = 'picked_up';
    delete RT.code[leg.rid]; delete RT.nc[leg.rid]; delete RT.ask[leg.rid];
    const how = sin ? 'nocode' : 'onboard';
    if (v.type === 'llegada') { S(v).res[leg.rid] = how; save(); refreshVisible(); }
    else { toast(`${f} a bordo`, 'Check'); advance(v, { [leg.rid]: how }); }
    return true;
  }
  function advance(v, patch) {
    const s = S(v);
    Object.assign(s.res, patch || {});
    let i = s.idx + 1;
    while (i < v.legs.length && v.legs[i].k === 'drop' && RT_NO.includes(s.res[v.legs[i].rid])) i++;
    if (i >= v.legs.length) {
      s.done = true; s.phase = 'road'; s.finishedAt = Date.now(); v.done = true;
      save();
      if (!active()) gpsStop();
      swapExec('done', v.id);
      repaintBase();
      setTimeout(vivoTick, 0);   // 26-dic: «la siguiente» se confirma ya, no en la lectura de los 30 s
      return;
    }
    s.idx = i; s.phase = 'road'; s.at = null;
    save();
    markEnRoute(v);
    refreshVisible();
  }
  function drop(vid) {
    const v = vById(vid); if (!v) return;
    const st = v.legs[S(v).idx]; if (!st) return;
    st.stopStatus = 'delivered';
    if (st.rid) write({ f: 'status', rid: st.rid, st: 'delivered' }).catch(writeErr);
    toast(`${first(st.name)} entregado`, 'Check');
    advance(v, { [st.rid]: 'delivered' });
  }
  // Salida en MDE: se entregan los que van A BORDO (no el que no se presentó).
  function finish(vid) {
    const v = vById(vid); if (!v) return;
    const s = S(v);
    crew(v).forEach((l) => {
      if (RT_ON.includes(s.res[l.rid]) && l.rid) {
        l.stopStatus = 'delivered';
        write({ f: 'status', rid: l.rid, st: 'delivered' }).catch(writeErr);
      }
    });
    advance(v);
  }
  function leaveApt(vid) {
    const v = vById(vid); if (!v) return;
    const s = S(v);
    // Con alguien en «Se demora»: se manda ya (sin esperar los 6 s) y, si salió bien,
    // sigue saliendo del aeropuerto (la vuelta se recarga y cambia de número).
    if (RT.suelta && RT.suelta.aid === v.assignmentId) {
      const aid = v.assignmentId;
      sueltaEnviar().then((ok) => { const nv = ok && RT.vueltas.find((x) => x.assignmentId === aid); if (nv) leaveApt(nv.id); });
      return;
    }
    if (crew(v).some((l) => !s.res[l.rid])) return;
    advance(v);
  }
  function noShow(vid) {
    const v = vById(vid); if (!v) return;
    const s = S(v), st = v.legs[s.idx]; if (!st || st.k !== 'pick') return;
    if (waitLeft(v) > 0) return;
    openSheet('noshow', '<div class="rx-sh"><div class="rx-sh-ic rt-ic err">' + ic('Ban', 26) + '</div>'
      + '<h3>' + esc(`¿${first(st.name)} no se presentó?`) + '</h3>'
      + '<p>' + esc(`${waitMin() === 1 ? 'Esperaste el minuto acordado' : `Esperaste los ${waitMin()} minutos acordados`}. Le avisamos a ${first(st.name)} que no pudimos recogerle y sigues a la siguiente parada.`) + '</p>'
      + btn('Sí, no se presentó', { kind: 'danger', attrs: { 'data-rt': 'noshow-yes', 'data-v': v.id } })
      + btn('Seguir esperando', { kind: 'ghost', attrs: { 'data-rt': 'sheet-close' } }) + '</div>');
  }
  function noShowYes(vid) {
    const v = vById(vid); if (!v) return;
    const st = v.legs[S(v).idx]; if (!st) return;
    closeSheet();
    st.stopStatus = 'no_show';
    if (st.rid) write({ f: 'status', rid: st.rid, st: 'no_show' }).catch(writeErr);
    toast(`${first(st.name)}: no se presentó`, 'Check');
    advance(v, { [st.rid]: 'noshow' });
  }
  // Fila del aeropuerto (llegadas).
  async function setRes(vid, rid, val) {
    const v = vById(vid); if (!v) return;
    const leg = v.legs.find((l) => l.rid === rid); if (!leg) return;
    const s = S(v);
    delete RT.ask[rid];
    if (val === 'nocode') { await board(v, leg, null, true); return; }
    if (val === 'notarrived') {
      try { await write({ f: 'aptno', rid }); }
      catch (e) { writeErr(e); refreshVisible(); return; }
      leg.stopStatus = 'no_show'; s.res[rid] = 'notarrived';
      toast(`${first(leg.name)}: no llegó (le avisamos)`, 'Check');
      save(); refreshVisible();
      return;
    }
    if (val === undefined) {
      try { await write({ f: 'undo', rid }); }
      catch (e) {
        const msg = e && e.hint === 'ya_salio' ? 'El carro ya salió del aeropuerto: ya no se puede deshacer' : ('No se pudo deshacer: ' + ((e && e.message) || 'revisa la señal'));
        toast(msg, 'AlertTriangle'); return;
      }
      leg.stopStatus = 'arrived'; delete s.res[rid]; delete RT.code[rid];
      save(); refreshVisible();
    }
  }

  // ── Hojas (RxSheet): chat, novedad, mapa grande, confirmaciones ───────────────
  function openSheet(kind, html, o) {
    closeSheet(true);
    const box = document.getElementById('rt-sheet-host'); if (!box || !window.AuxRxUI) return null;
    if (OP()) OP().alAbrirHoja();
    const h = AuxRxUI.sheetOpen(box, html, { tall: o && o.tall, onClose: () => sheetGone(kind) });
    RT.sheet = { kind, close: h && h.close, el: h && h.el };
    return h;
  }
  function closeSheet(now) {
    const sh = RT.sheet; if (!sh) return;
    if (now) {
      const box = document.getElementById('rt-sheet-host'); if (box) box.innerHTML = '';
      sheetGone(sh.kind);
    } else if (sh.close) sh.close();
  }
  function sheetGone(kind) {
    if (RT.sheet && RT.sheet.kind === kind) RT.sheet = null;
    if (kind === 'chat') { RT.chat = null; RT.chatMsgs = []; if (RT.chatPoll) { clearInterval(RT.chatPoll); RT.chatPoll = null; } refreshVisible(); }
    if (kind === 'big') mapDrop('big');
    if (kind === 'flight') flightGone();
    if (kind === 'report') RT.report = null;
  }
  function openGpsConfirm(v, st, km) {
    const n = crew(v).length, apt = st.k === 'apt', f = first(st.name);
    const title = km == null ? (apt ? 'No vemos tu ubicación' : 'No vemos tu ubicación') : (apt ? 'Todavía no estás en JMC' : `Todavía no estás donde ${f}`);
    const body = km == null
      ? (apt ? `No pudimos confirmar que estés en el aeropuerto. Si avisas ahora, los ${n} auxiliares van a salir a buscarte.` : `No pudimos confirmar que estés en la casa de ${f}. Si avisas ahora, va a salir a buscarte.`)
      : (apt ? `Tu ubicación dice que estás a ${kmTxt(km)} del aeropuerto. Si avisas ahora, los ${n} auxiliares van a salir a buscarte.` : `Tu ubicación dice que estás a ${kmTxt(km)} de la casa de ${f}. Si avisas ahora, va a salir a buscarte.`);
    openSheet('gps', '<div class="rx-sh"><div class="rx-sh-ic rt-ic warn">' + ic('MapPin', 26) + '</div>'
      + '<h3>' + esc(title) + '</h3><p>' + esc(body).replace(esc(km == null ? '§' : kmTxt(km)), '<b>' + esc(km == null ? '' : kmTxt(km)) + '</b>') + '</p>'
      + btn('Avisar cuando llegue', { cls: 'dark', attrs: { 'data-rt': 'sheet-close' } })
      + btn(apt ? 'Ya estoy aquí, avisar igual' : 'Ya llegué, avisar igual', { kind: 'ghost', attrs: { 'data-rt': 'arrive-force', 'data-v': v.id } }) + '</div>');
  }

  // Chat (RtChat). Mismo hilo que ve el tripulante; si Rendio escribe, sale marcado.
  function chatOpen(vid, rid) {
    const v = vById(vid); if (!v) return;
    const st = v.legs.find((l) => l.rid === rid); if (!st) return;
    if (OP()) { OP().irChat(rid); return; }
    const f = first(st.name);
    RT.chat = { rid, vid, name: st.name, phone: st.phone };
    RT.chatMsgs = [];
    openSheet('chat', '<div class="rt-chat">'
      + '<div class="rt-chat-h">' + av(st.ini) + '<span class="rt-cl-tx"><b>' + esc(st.name) + '</b><span>' + esc(`Mensajes de este traslado · ${v.n}`) + '</span></span>'
      + (st.phone ? '<a class="rt-act" href="tel:' + esc(String(st.phone).replace(/\s/g, '')) + '" aria-label="Llamar">' + ic('Phone', 19) + '</a>' : '') + '</div>'
      + '<div class="rt-thread" id="rt-thread"><div class="rt-chat-empty">' + ic('MessageCircle', 22) + 'Escríbele si no lo encuentras o si vas retrasado.</div></div>'
      + '<div class="rt-qr">' + RT_QR.map((q) => '<button type="button" data-rt="qr" data-q="' + esc(q) + '">' + esc(q) + '</button>').join('') + '</div>'
      + '<div class="rt-compose"><div class="rx-input"><input id="rt-chat-in" maxlength="500" autocomplete="off" placeholder="' + esc(`Escribe a ${f}`) + '"></div>'
      + '<button type="button" class="rt-send" data-rt="send" disabled aria-label="Enviar">' + ic('Send', 19) + '</button></div>'
      + '</div>', { tall: true });
    const inp = document.getElementById('rt-chat-in');
    if (inp) {
      inp.addEventListener('input', () => { const b = uiq('.rt-send'); if (b) b.disabled = !inp.value.trim(); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); chatSend(inp.value); } });
    }
    chatSync();
    if (RT.chatPoll) clearInterval(RT.chatPoll);
    RT.chatPoll = setInterval(() => { if (!document.hidden) chatSync(); }, 5000);
  }
  function bubbleHTML(m, pop) {
    const mine = m.sender_role === 'driver';
    return '<div class="rx-bub ' + (mine ? 'out' : 'in') + (pop ? ' pop' : '') + '" data-mid="' + esc(m.id) + '">' + (m.sender_role === 'admin' ? '<b>Rendio</b>' : '') + esc(m.body)
      + (OP() && m.created_at ? '<time>' + esc(bogHM(m.created_at)) + '</time>' : '') + (mine ? ckHTML(m) : '') + '</div>';
  }
  // 17-nov-2026: el chulito de WhatsApp en mis mensajes. ✓ = enviado · ✓✓ = el
  // tripulante ya lo abrió (read_by, 0067). El jefe lee sin marcar: no cuenta.
  function ckEstado(m) {
    if (String(m.id).indexOf('tmp') === 0) return 'env';
    const yo = RT.profile && RT.profile.id;
    return (Array.isArray(m.read_by) ? m.read_by.some((x) => x && x !== yo) : !!m.read_at) ? 'leido' : '';
  }
  function ckHTML(m) {
    const k = ckEstado(m);
    return '<i class="rx-ck ' + k + '" aria-label="' + (k === 'leido' ? 'Leído' : k === 'env' ? 'Enviando' : 'Enviado') + '">' + (k === 'leido' ? '✓✓' : '✓') + '</i>';
  }
  function chatPaint(msgs) {
    const th = document.getElementById('rt-thread'); if (!th) return;
    if (!msgs.length) { th.innerHTML = '<div class="rt-chat-empty">' + ic('MessageCircle', 22) + 'Escríbele si no lo encuentras o si vas retrasado.</div>'; return; }
    const have = new Set([...th.querySelectorAll('.rx-bub')].map((b) => b.dataset.mid));
    const fresh = th.querySelector('.rx-bub') == null;
    if (fresh) th.innerHTML = '';
    // Los temporales («tmp…») se reemplazan por el mensaje real.
    th.querySelectorAll('.rx-bub[data-mid^="tmp"]').forEach((b) => { if (!msgs.some((m) => m.id === b.dataset.mid)) b.remove(); });
    msgs.forEach((m) => { if (!have.has(String(m.id))) th.insertAdjacentHTML('beforeend', bubbleHTML(m, !fresh || msgs.length < 8)); });
    // Los que ya estaban pintados: el chulito cambia cuando el otro lo lee.
    msgs.forEach((m) => { if (m.sender_role !== 'driver' || !have.has(String(m.id))) return;
      const ck = th.querySelector('.rx-bub[data-mid="' + String(m.id).replace(/"/g, '') + '"] .rx-ck'); if (!ck) return;
      const k = ckEstado(m); if (ck.classList.contains('leido') === (k === 'leido') && ck.classList.contains('env') === (k === 'env')) return;
      ck.outerHTML = ckHTML(m); });
    th.scrollTop = 99999;
  }
  async function chatSync() {
    const c = RT.chat; if (!c || !window.Api || !Api.listReservationMessages) return;
    let msgs = [];
    try { msgs = await Api.listReservationMessages(c.rid); } catch (e) { return; }
    if (!RT.chat || RT.chat.rid !== c.rid) return;
    RT.chatMsgs = msgs || [];
    chatPaint(RT.chatMsgs);
    // «Leído» solo si hay algo de otro sin leer PARA MÍ (27-nov-2026): antes se
    // marcaba en cada vuelta del sondeo (cada 5 s) aunque no hubiera llegado nada.
    // Si la marca falla, el mensaje sigue sin leer y se reintenta en la siguiente.
    const yo = RT.profile && RT.profile.id;
    const porLeer = !Api.chatUnreadFor || RT.chatMsgs.some((m) => m.sender_role !== 'driver' && Api.chatUnreadFor(m, yo));
    if (porLeer && Api.markReservationMessagesRead) { try { await Api.markReservationMessagesRead(c.rid); } catch (e) { /* */ } }
    RT.unread[c.rid] = 0;
  }
  async function chatSend(text) {
    const body = String(text || '').trim();
    const c = RT.chat;
    if (!body || !c || RT.chatSending) return;
    RT.chatSending = true;
    const inp = document.getElementById('rt-chat-in'); if (inp && inp.value.trim() === body) inp.value = '';
    const b = uiq('.rt-send'); if (b) b.disabled = true;
    const temp = { id: 'tmp' + Date.now(), sender_role: 'driver', body, created_at: new Date().toISOString() };
    RT.chatMsgs = RT.chatMsgs.concat([temp]);
    chatPaint(RT.chatMsgs);
    try {
      const r = await Api.sendReservationMessage(c.rid, body, { title: 'Mensaje de tu conductor', url: '/#/viaje?r=' + encodeURIComponent(c.rid) });
      if (r && r.notified === false && !RT.chatWarned) { RT.chatWarned = true; toast('Enviado. No tiene notificaciones: lo verá al abrir la app', 'Bell'); }
      await chatSync();
    } catch (e) {
      RT.chatMsgs = RT.chatMsgs.filter((m) => m.id !== temp.id);
      const th = document.querySelector('#rt-thread .rx-bub[data-mid="' + temp.id + '"]'); if (th) th.remove();
      if (inp) inp.value = body;
      toast((e && e.message) ? e.message : 'No se pudo enviar el mensaje', 'AlertTriangle');
    } finally { RT.chatSending = false; }
  }
  // Sin leer de todas las paradas del día + el aviso de arriba (RxPushBanner) cuando
  // llega un mensaje y el chat de esa parada no está abierto.
  async function syncUnread() {
    if (!window.Api || !Api.countUnreadMessages || RT.source !== 'live') return;
    // 0133: el sin cuenta no tiene chat (y su llave «g:…» no es una reserva: sola
    // tumbaría el conteo de todos).
    const ids = [...new Set(RT.vueltas.flatMap((v) => crew(v).filter((l) => !l.guest).map((l) => l.rid).filter(Boolean)))];
    if (!ids.length) return;
    let counts = {};
    try { counts = await Api.countUnreadMessages(ids, ['auxiliar', 'admin']) || {}; } catch (e) { return; }
    let changed = false, newer = null;
    ids.forEach((id) => {
      const a = RT.unread[id] || 0, b = counts[id] || 0;
      if (a !== b) changed = true;
      if (b > a && !(RT.chat && RT.chat.rid === id)) newer = id;
    });
    RT.unread = counts;
    if (newer && !(OP() && OP().tapaMensaje())) bannerFor(newer);
    if (changed && !(RT.sheet && RT.sheet.kind === 'chat')) refreshVisible();
  }
  async function bannerFor(rid) {
    const v = RT.vueltas.find((x) => x.legs.some((l) => l.rid === rid)); if (!v) return;
    const st = v.legs.find((l) => l.rid === rid);
    let body = 'Te escribió un mensaje.';
    try {
      const msgs = await Api.listReservationMessages(rid);
      const last = (msgs || []).filter((m) => m.sender_role !== 'driver').slice(-1)[0];
      if (last) body = (last.sender_role === 'admin' ? 'Rendio: ' : '') + last.body;
    } catch (e) { /* sin texto */ }
    pushBanner({ icon: 'MessageCircle', title: st.name, body, vid: v.id, rid });
  }
  function pushBanner(p) {
    const box = document.getElementById('rt-push-host'); if (!box) return;
    clearTimeout(RT.pushT);
    box.innerHTML = '<div class="rx-push" data-rt="push-tap" data-v="' + esc(p.vid || '') + '" data-rid="' + esc(p.rid || '') + '"><span class="rx-push-ic">' + ic(p.icon || 'Bell', 16) + '</span>'
      + '<div><div class="rx-push-h"><b>Rendio</b><span>ahora</span></div><b>' + esc(p.title) + '</b><div>' + esc(p.body) + '</div></div></div>';
    RT.pushT = setTimeout(() => { box.innerHTML = ''; porVerPintar(); }, 4200);
  }
  function toast(m, icon, ms) {
    if (OP() && RT.open) { OP().avisa(m, { icon, ms }); return; }
    const box = document.getElementById('rt-toast-host');
    if (!box) { if (typeof window.toast === 'function') window.toast(m); return; }
    clearTimeout(RT.toastT);
    // El globo se desvanece con su animación (1,8 s): uno largo estira la animación para durar lo que dice.
    box.innerHTML = '<div class="rx-toast"' + (ms ? ' style="animation-duration:' + Number(ms) + 'ms"' : '') + '>' + ic(icon || 'Check', 16) + esc(m) + '</div>';
    RT.toastT = setTimeout(() => { box.innerHTML = ''; }, ms || 1800);
  }

  // Reportar novedad / SOS (RtReport).
  function reportOpen(vid, sos) {
    RT.report = { vid, sos: !!sos, k: sos ? 'mec' : null, a: sos ? 'no' : null, b: null, txt: '', sent: false, sending: false, grave: false };
    openSheet('report', reportHTML(), { tall: true });
    bindReportInput();
  }
  const reportGrave = (r) => (r.k === 'mec' && r.a === 'no') || (r.k === 'tra' && r.a === 'det' && r.b === 'acc');
  const reportReady = (r) => r.k && r.txt.trim().length > 2 && (r.k !== 'mec' || r.a) && (r.k !== 'tra' || (r.a && r.b));
  function rq(q, val, opts, act) {
    return '<div class="rt-q"><span>' + esc(q) + '</span><div class="rx-chips">' + opts.map((o) => '<button type="button" class="' + (val === o[0] ? 'on' : '') + '" data-rt="' + act + '" data-x="' + o[0] + '">' + esc(o[1]) + '</button>').join('') + '</div></div>';
  }
  function reportHTML() {
    const r = RT.report; if (!r) return '';
    const v = vById(r.vid), s = v ? S(v) : null;
    const st = v && s.started && !s.done ? v.legs[s.idx] : null;
    const grave = reportGrave(r);
    if (r.sent) {
      return '<div class="rx-sh rt-sent">' + check(72, r.grave ? 'info' : 'ok')
        + '<h3>' + (r.grave ? 'Los jefes ya lo saben' : 'Aviso enviado') + '</h3>'
        + '<p>' + (r.grave ? 'Coordinación recibió tu aviso con tu ubicación. Si puedes, quédate con las luces de parqueo prendidas.' : 'Coordinación lo recibe con tu ubicación. Si hace falta, te escriben por aquí.') + '</p>'
        + btn('Volver a la ruta', { cls: 'dark', attrs: { 'data-rt': 'sheet-close' } }) + '</div>';
    }
    const where = RT.lastPos ? 'Sale con tu ubicación' : 'Sin señal de GPS: el aviso sale sin ubicación';
    return '<div class="rx-sh">'
      + (r.sos ? '<div class="rt-sos-b"><b>SOS</b>Elegimos «Falla mecánica · estoy varado». Cámbialo si es otra cosa.</div>' : '')
      + '<h3>¿Qué está pasando?</h3>'
      + '<p class="rt-meta">' + ic('MapPin', 14) + '<span>' + esc(`${where}${v ? ' · ' + v.n : ''}${st && st.k !== 'apt' ? ' · ' + st.name : ''}`) + '</span></p>'
      + '<div class="rt-opts">' + RT_KINDS.map((o) => '<button type="button" class="rt-opt ' + (r.k === o[0] ? 'on' : '') + '" data-rt="rep-k" data-x="' + o[0] + '">' + ic(o[2], 22) + '<b>' + esc(o[1]) + '</b></button>').join('') + '</div>'
      + (r.k === 'mec' ? rq('¿Puedes seguir manejando?', r.a, [['si', 'Sí, sigo'], ['no', 'No, estoy varado']], 'rep-a') : '')
      + (r.k === 'tra' ? rq('¿Estás detenido o lento?', r.a, [['det', 'Detenido'], ['len', 'Lento']], 'rep-a') + rq('¿Es accidente o tráfico habitual?', r.b, [['acc', 'Accidente'], ['hab', 'Tráfico habitual']], 'rep-b') : '')
      + (r.k ? '<div class="rx-input"><input id="rt-rep-in" maxlength="500" autocomplete="off" value="' + esc(r.txt) + '" placeholder="Cuéntalo en una línea"></div>' : '')
      + btn(r.sending ? 'Enviando…' : grave ? 'Avisar YA a los jefes' : 'Enviar aviso', { kind: grave ? 'danger' : 'pri', cls: grave ? '' : 'dark', disabled: !reportReady(r) || r.sending, attrs: { 'data-rt': 'rep-send' } })
      + btn('Cancelar', { kind: 'ghost', attrs: { 'data-rt': 'sheet-close' } })
      + '</div>';
  }
  function reportPaint() {
    const sh = document.querySelector('#rt-sheet-host .rx-sheet'); if (!sh || !RT.report) return;
    const had = document.activeElement && document.activeElement.id === 'rt-rep-in';
    sh.innerHTML = '<div class="rx-grab"></div>' + reportHTML();
    bindReportInput();
    if (had) { const i = document.getElementById('rt-rep-in'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  }
  function bindReportInput() {
    const i = document.getElementById('rt-rep-in'); if (!i) return;
    i.addEventListener('input', () => {
      if (!RT.report) return;
      RT.report.txt = i.value;
      const b = document.querySelector('#rt-sheet-host [data-rt="rep-send"]');
      if (b) b.disabled = !reportReady(RT.report) || RT.report.sending;
    });
  }
  async function reportSend() {
    const r = RT.report; if (!r || r.sending || !reportReady(r)) return;
    r.sending = true; r.grave = reportGrave(r); reportPaint();
    const v = vById(r.vid), s = v ? S(v) : null;
    const st = v && s.started && !s.done ? v.legs[s.idx] : null;
    const details = {};
    if (r.k === 'tra') { details.movimiento = r.a === 'det' ? 'detenido' : 'lento'; details.causa = r.b === 'acc' ? 'accidente' : 'habitual'; }
    if (r.k === 'mec') details.puede_seguir = r.a === 'si';
    if (r.sos) details.sos = true;
    try {
      // El push a los jefes lo encola la base al guardar el reporte (0117), con
      // el nombre del conductor y el carro. Antes salía de este celular y nunca
      // llegaba: la RLS no le deja ver quiénes son los jefes.
      await Api.reportIncident({
        category: RT_CAT[r.k], description: r.txt.trim(), severity: r.grave ? 'high' : 'medium',
        reservationId: (st && st.rid) || null, details,
        latitude: RT.lastPos ? RT.lastPos[0] : null, longitude: RT.lastPos ? RT.lastPos[1] : null,
      });
      r.sent = true; r.sending = false; reportPaint();
    } catch (e) {
      console.error(e);
      r.sending = false; reportPaint();
      toast('No se pudo enviar: ' + ((e && e.message) || 'revisa la señal'), 'AlertTriangle');
    }
  }

  // ── «Ver avión» (26-oct-2026) ───────────────────────────────────────────────
  // Lo mismo que ve el jefe en Rutas › Vuelos, para el vuelo de esta vuelta: cómo
  // va, a qué hora llega y dónde viene. La posición es ESTIMADA (RendioVuelos.
  // posicion, el mismo cálculo de la pantalla del jefe): no gasta créditos de
  // Flightradar24, sale de lo que la base ya guardó.
  const FL_PLANE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></svg>';
  function flTopHTML(v, f, now) {
    const x = flSituacion(f, now), e = f.e, RV = window.RendioVuelos;
    const origen = e && RV.aeropuerto ? RV.aeropuerto(e.originIcao) : null;
    const air = RV.aerolinea ? RV.aerolinea(f.code) : '';
    return '<div class="rt-bm-h"><b>' + esc(f.code + (air ? ' · ' + air : '')) + '</b><span>' + esc(origen ? `${origen.city} (${origen.iata}) → JMC` : 'Llega a JMC') + '</span></div>'
      + '<div class="rt-fl-st ' + x.tone + '"><span class="rt-fl-st-ic">' + ic('Plane', 22) + '</span><span><b>' + esc(x.t) + '</b>' + (x.s ? '<em>' + esc(x.s) + '</em>' : '') + '</span></div>';
  }
  function flInfoHTML(v, f, now, pos) {
    const e = f.e, rows = [];
    const row = (icn, k, val) => rows.push('<div>' + ic(icn, 17) + '<span><em>' + esc(k) + '</em>' + esc(val) + '</span></div>');
    if (e && e.departedAt) row('Plane', 'Despegó', bogHM(e.departedAt));
    if (e && e.status === 'landed' && e.actualAt) row('Check', 'Aterrizó', bogHM(e.actualAt));
    else if (e && e.estimatedAt) row('Clock', 'Llega (estimado)', bogHM(e.estimatedAt));
    if (e && e.schedAt) row('Clock', 'Hora prevista', bogHM(e.schedAt));
    row('Users', f.quienes.length === 1 ? 'Viene en este vuelo' : 'Vienen en este vuelo', f.quienes.join(', '));
    if (v) row('MapPin', 'Los recoges', aptMeet(v));
    else if (f.recoge) row('MapPin', f.quienes.length === 1 ? 'Lo recoge' : 'Los recoge', f.recoge);
    const lv = e && e.live, fresco = lv && lv.timestamp && now - Date.parse(lv.timestamp) < 40 * 60000;
    if (fresco && (lv.alt || lv.gspeed)) {
      const alt = lv.alt ? `${Math.round(lv.alt * 0.3048).toLocaleString('es-CO')} m` : '', vel = lv.gspeed ? `${Math.round(lv.gspeed * 1.852)} km/h` : '';
      row('Nav', `Flightradar24 a las ${bogHM(lv.timestamp)}`, [alt, vel, lv.type || ''].filter(Boolean).join(' · '));
    }
    let nota = '';
    if (pos && pos.en === 'aire') nota = pos.real
      ? `Última posición de Flightradar24 a las ${bogHM(lv.timestamp)}, avanzada sobre la línea recta hasta JMC. El avión real no va en línea recta.`
      : 'Posición estimada con la hora de despegue y la hora de llegada que da Flightradar24, sobre la línea recta hasta JMC. El avión real no va en línea recta.';
    const act = e && e.fetchedAt ? ` Actualizado ${bogHM(e.fetchedAt)}.` : '';
    return '<div class="rt-info">' + rows.join('') + '</div>'
      + (nota || act ? '<div class="rx-note">' + ic('Info', 15) + esc((nota + act).trim()) + '</div>' : '');
  }
  // El vuelo de la hoja abierta: el de una vuelta mía (por código si trae varios) o
  // uno «libre» de la lista de Vuelos / Todo el equipo (0169), que no tiene vuelta mía.
  function flDe(h) {
    if (h.libre) { const L0 = h.libre; return { v: null, f: Object.assign({}, L0, { e: (window.RendioVuelos && RendioVuelos.para(L0.code, L0.day, 'lle')) || null }) }; }
    const v = vById(h.vid); if (!v) return { v: null, f: null };
    const fs = flightsOf(v);
    return { v, f: (h.code && fs.find((x) => x.code === h.code)) || flightOf(v) || fs[0] || null };
  }
  function flightOpen(vid, code, libre) {
    const { v, f } = flDe({ vid, code, libre }); if (!f) return;
    const now = Date.now(), RV = window.RendioVuelos;
    const pos = RV && RV.posicion ? RV.posicion(f.e, now) : null;
    const origen = f.e && RV && RV.aeropuerto ? RV.aeropuerto(f.e.originIcao) : null;
    const conMapa = !!(pos || origen) && typeof L !== 'undefined';
    openSheet('flight', '<div class="rt-big-map rt-fl" style="--tone:' + (v ? tone(v).c : 'var(--r-a2h)') + '">'
      + '<div class="rt-fl-top">' + flTopHTML(v, f, now) + '</div>'
      + (conMapa ? '<div class="rt-bm-map rt-fl-map"><div class="rx-map rt-lf"></div></div>' : '')
      + '<div class="rt-fl-info">' + flInfoHTML(v, f, now, pos) + '</div>'
      + '</div>', { tall: true });
    RT.fl = { vid, code: code || null, libre: libre || null, map: null, plane: null, timer: null };
    if (conMapa) {
      const el = document.querySelector('#rt-sheet-host .rt-fl-map .rt-lf');
      if (el) flMapMount(el, f, pos, origen);
    }
    // El avión se mueve con la hora (estimado) y el dato se relee cada 2 min.
    RT.fl.timer = setInterval(flightTick, 30000);
  }
  function flMapMount(el, f, pos, origen) {
    const RV = window.RendioVuelos, J = RV.JMC;
    // preferCanvas como los otros mapas de la ruta: .rx-map svg (CSS del diseño) estira
    // a 100 % el svg de Leaflet y la línea quedaba con 0 px de alto.
    const map = L.map(el, { zoomControl: false, attributionControl: false, preferCanvas: true, tap: false, boxZoom: false, keyboard: false });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
    const pill = (txt, cls) => L.divIcon({ className: 'rt-fl-pill ' + (cls || ''), html: '<span>' + esc(txt) + '</span>', iconSize: [46, 22], iconAnchor: [23, 11] });
    L.marker([J.lat, J.lon], { icon: pill('JMC', 'jmc'), keyboard: false, interactive: false }).addTo(map);
    const pts = [[J.lat, J.lon]];
    if (origen) {
      L.marker([origen.lat, origen.lon], { icon: pill(origen.iata), keyboard: false, interactive: false }).addTo(map);
      const linea = []; for (let i = 0; i <= 32; i++) { const q = RV.enCamino(origen, J, i / 32); linea.push([q.lat, q.lon]); }
      L.polyline(linea, { color: cssVar(el.closest('.rt-fl') || el, '--tone', '#10B981'), weight: 3, opacity: 0.85, dashArray: '6 8', interactive: false }).addTo(map);
      pts.push([origen.lat, origen.lon]);
    }
    RT.fl.map = map;
    flPlane(pos);
    const encuadre = () => { try { map.invalidateSize(); if (pts.length > 1) map.fitBounds(pts, { padding: [36, 36], maxZoom: 10 }); else map.setView(pos ? [pos.lat, pos.lon] : [J.lat, J.lon], 9); } catch (e) { /* */ } };
    encuadre();
    // La hoja sube animada (rxUp .34 s): Leaflet midió a medio camino.
    setTimeout(() => { if (RT.fl && RT.fl.map === map) encuadre(); }, 380);
  }
  function flPlane(pos) {
    const h = RT.fl; if (!h || !h.map) return;
    if (!pos) { if (h.plane) { try { h.map.removeLayer(h.plane); } catch (e) { /* */ } h.plane = null; } return; }
    const icon = L.divIcon({ className: 'rt-fl-plane ' + pos.en, html: '<span style="transform:rotate(' + Math.round(pos.rumbo) + 'deg)">' + FL_PLANE + '</span>', iconSize: [34, 34], iconAnchor: [17, 17] });
    if (h.plane) { h.plane.setLatLng([pos.lat, pos.lon]); h.plane.setIcon(icon); }
    else h.plane = L.marker([pos.lat, pos.lon], { icon, keyboard: false, interactive: false, zIndexOffset: 800 }).addTo(h.map);
  }
  // Repinta lo que dice la hoja sin rehacer el mapa.
  function flightPaint() {
    const h = RT.fl; if (!h || !RT.sheet || RT.sheet.kind !== 'flight') return;
    const { v, f } = flDe(h); if (!f) return;
    const now = Date.now(), pos = window.RendioVuelos.posicion(f.e, now);
    const top = document.querySelector('#rt-sheet-host .rt-fl-top'), info = document.querySelector('#rt-sheet-host .rt-fl-info');
    if (top) top.innerHTML = flTopHTML(v, f, now);
    if (info) info.innerHTML = flInfoHTML(v, f, now, pos);
    flPlane(pos);
  }
  async function flightTick() {
    if (!RT.fl || !RT.sheet || RT.sheet.kind !== 'flight' || document.hidden) return;
    await loadFlights();
    flightPaint();
  }
  function flightGone() {
    const h = RT.fl; if (!h) return;
    if (h.timer) clearInterval(h.timer);
    if (h.map) { try { h.map.remove(); } catch (e) { /* ya no está */ } }
    RT.fl = null;
  }

  // Mapa grande (RtBigMap).
  function bigMapOpen(vid) {
    const v = vById(vid); if (!v) return;
    const s = S(v), t = tone(v);
    openSheet('big', '<div class="rt-big-map" style="--tone:' + t.c + ';--tone-s:' + t.s + '">'
      + '<div class="rt-bm-h"><b>' + esc(`${v.n} · ${t.l}`) + '</b><span>' + esc(s.started && !s.done ? doing(v) : `${v.legs.length} paradas · ~${minsOf(v)} min`) + '</span></div>'
      + '<div class="rt-bm-map"><div class="rx-map rt-map rt-lf"></div></div>'
      + '<div class="rt-legend"><span><i class="done"></i>Hechas</span><span><i class="cur"></i>Siguiente</span><span><i class="next"></i>Pendientes</span><span><i class="car"></i>Tú</span></div>'
      + '</div>', { tall: true });
    const el = document.querySelector('#rt-sheet-host .rt-bm-map .rt-lf');
    if (el) mapMount('big', el, v, 'big');
  }

  // ── Mapa real (Leaflet) con los pines y tramos del diseño ─────────────────────
  function legPt(l) { return l.k === 'apt' ? [MDE.lat, MDE.lng] : (l.lat != null && isFinite(l.lat) ? [l.lat, l.lng] : null); }
  const osrmCache = new Map();
  async function road(a, b) {
    const k = a.map((n) => n.toFixed(4)).join(',') + ';' + b.map((n) => n.toFixed(4)).join(',');
    if (osrmCache.has(k)) return osrmCache.get(k);
    const p = (async () => {
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson`;
        const j = await (await fetch(url)).json();
        if (j.code === 'Ok' && j.routes && j.routes[0]) return j.routes[0].geometry.coordinates.map((c) => [c[1], c[0]]);
      } catch (e) { /* sin OSRM: línea directa */ }
      return null;
    })();
    osrmCache.set(k, p);
    const r = await p;
    if (!r) osrmCache.delete(k);
    return r;
  }
  function cssVar(el, n, fb) { try { const x = getComputedStyle(el).getPropertyValue(n).trim(); return x || fb; } catch (e) { return fb; } }
  function pinIcon(txt, ps, apt, label, dx) {
    const R = ps === 'cur' ? 17 : 14;
    const S0 = Math.ceil(R * 1.9) * 2 + 4;
    const half = S0 / 2;
    dx = dx || 0;
    const shape = apt ? '<rect x="' + (-R) + '" y="' + (-R) + '" width="' + 2 * R + '" height="' + 2 * R + '" rx="' + (R * 0.38) + '" style="stroke-width:3px"></rect>'
      : '<circle r="' + R + '" style="stroke-width:3px"></circle>';
    const html = '<svg viewBox="' + (-half) + ' ' + (-half) + ' ' + S0 + ' ' + S0 + '" width="' + S0 + '" height="' + S0 + '" aria-hidden="true">'
      + '<g class="rt-pg ' + ps + (apt ? ' apt' : '') + '">' + (ps === 'cur' ? '<circle r="' + (R * 1.9) + '" class="rt-halo"></circle>' : '') + shape
      + '<text y="' + (R * 0.37) + '" text-anchor="middle" style="font-size:' + (R * 1.05) + 'px">' + esc(txt) + '</text>'
      + (label ? '<text x="' + (R + 7) + '" y="4" class="lbl" style="font-size:13px;stroke-width:4px">' + esc(label) + '</text>' : '')
      + '</g></svg>';
    return L.divIcon({ className: 'rt-lf-pin', html, iconSize: [S0, S0], iconAnchor: [half - dx, half] });
  }
  // En el punto, el diseño corre el carro (+22, +18) para que no tape el pin de la parada.
  function carIcon(label, off) {
    const o = off ? [-22, -18] : [0, 0];
    const html = '<svg viewBox="-24 -24 48 48" width="48" height="48" aria-hidden="true"><g class="car"><circle r="20" class="car-halo"></circle><circle r="11" class="car-dot" style="stroke-width:3px"></circle><circle r="4" class="car-in"></circle>'
      + (label ? '<text y="-18" text-anchor="middle" class="lbl" style="font-size:13px;stroke-width:4px">Estás aquí</text>' : '') + '</g></svg>';
    return L.divIcon({ className: 'rt-lf-car', html, iconSize: [48, 48], iconAnchor: [24 + o[0], 24 + o[1]] });
  }
  function mapMount(k, el, v, mode) {
    if (!el || typeof L === 'undefined' || !v) return;
    mapDrop(k);
    const still = mode === 'detail' || mode === 'op';   // 0205: dentro de la tarjeta no se arrastra (estorba al bajar)
    const map = L.map(el, {
      zoomControl: false, attributionControl: false, preferCanvas: true, tap: false,
      dragging: !still, scrollWheelZoom: !still, doubleClickZoom: !still, boxZoom: false, keyboard: false, touchZoom: !still,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
    if (mode === 'op') { map.scrollWheelZoom.disable(); L.control.attribution({ prefix: false }).addAttribution('© OpenStreetMap').addTo(map); }
    const h = { k, el, map, v, mode, layers: [], car: null, follow: true, lastFit: 0 };
    RT.maps[k] = h;
    if (mode === 'exec') {
      map.on('dragstart', () => { h.follow = false; const b = el.closest('.rt-exec') && el.closest('.rt-exec').querySelector('.rt-recenter'); if (b) b.hidden = false; });
    }
    mapPaint(h);
    // La capa entra deslizando (rxIn .34 s) y la hoja sube (rxUp .34 s): Leaflet midió
    // a medio camino. Se vuelve a medir al terminar y se encuadra.
    setTimeout(() => { if (RT.maps[k] === h) { map.invalidateSize(); mapFit(h); } }, 60);
    setTimeout(() => { if (RT.maps[k] === h) { map.invalidateSize(); mapFit(h); } }, 380);
    loadRoads(v).then(() => { if (RT.maps[k] === h) mapPaint(h); });
  }
  function mapDrop(k) {
    const h = RT.maps[k]; if (!h) return;
    try { h.map.remove(); } catch (e) { /* ya no está */ }
    delete RT.maps[k];
  }
  // Tramos por carretera entre paradas consecutivas (OSRM), una vez por vuelta.
  async function loadRoads(v) {
    if (v._roads) return v._roads;
    v._roads = (async () => {
      const out = [];
      for (let i = 1; i < v.legs.length; i++) {
        const a = legPt(v.legs[i - 1]), b = legPt(v.legs[i]);
        out[i] = a && b ? (await road(a, b)) || [a, b] : null;
      }
      v._roadPaths = out;
      return out;
    })();
    return v._roads;
  }
  function mapPaint(h) {
    const { map, v, mode } = h;
    const s = S(v);
    const scope = h.el.closest('.rt-scr, .rt-big-map, .rx-phone') || h.el;
    const toneC = cssVar(scope, '--tone', '#F26522');
    const text3 = cssVar(scope, '--r-text-3', '#A1A1AA');
    const roadC = cssVar(scope, '--rx-road', '#FFFFFF');
    h.layers.forEach((ly) => { try { map.removeLayer(ly); } catch (e) { /* */ } });
    h.layers = [];
    const op = mode === 'op', plan = mode !== 'exec' && !s.started;
    const live = s.started && !s.done && !plan;
    const cur = live ? s.idx : s.done ? 99 : -1;
    const paths = v._roadPaths || [];
    // Tramo i = de la parada i-1 a la i (en el diseño, el segmento que llega a la parada i).
    const segs = [];
    for (let i = 1; i < v.legs.length; i++) {
      const a = legPt(v.legs[i - 1]), b = legPt(v.legs[i]);
      if (!a || !b || (op && live && i < cur)) continue;
      segs.push({ i, pts: paths[i] || [a, b] });
    }
    // Primer tramo de una vuelta en curso: del carro (GPS real) a la parada 1.
    if (live && cur === 0 && RT.lastPos) {
      const b = legPt(v.legs[0]);
      if (b) segs.unshift({ i: 0, pts: h.carPath || [RT.lastPos, b] });
    }
    segs.forEach((sg) => h.layers.push(L.polyline(sg.pts, { color: roadC, weight: 12, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map)));
    segs.forEach((sg) => {
      const st = plan ? 'plan' : sg.i < cur ? 'done' : sg.i === cur ? 'now' : 'next';
      const o = st === 'done' ? { color: text3, weight: 5, opacity: 0.55 }
        : st === 'next' ? { color: toneC, weight: 5, opacity: 0.8, dashArray: '0.1 13' }
          : { color: toneC, weight: 7, opacity: 1 };
      h.layers.push(L.polyline(sg.pts, Object.assign({ lineCap: 'round', lineJoin: 'round', interactive: false }, o)).addTo(map));
    });
    // Varios tripulantes del mismo conjunto caen en el mismo punto: los pines se abren
    // en abanico (30 px entre uno y otro) para que se lea cada número.
    const grupos = {};
    v.legs.forEach((st, i) => { const pt = legPt(st); if (pt) (grupos[pt[0].toFixed(4) + ',' + pt[1].toFixed(4)] = grupos[pt[0].toFixed(4) + ',' + pt[1].toFixed(4)] || []).push(i); });
    // 0205: en la tarjeta los pines llevan el nombre (el número no le decía nada a nadie).
    if (op) {
      Object.values(grupos).forEach((g0) => {
        const g = live ? g0.filter((i) => i >= cur) : g0; if (!g.length) return;
        const st = v.legs[g[0]], apt = st.k === 'apt', n = apt ? 'JMC' : g.map((i) => first(v.legs[i].name)).join(', ');
        h.layers.push(L.marker(legPt(st), { icon: L.divIcon({ className: 'o-pinw', html: '<div class="o-pin' + (apt ? ' j' : '') + '">' + esc(n) + '</div>', iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, zIndexOffset: g.includes(cur) ? 500 : 0 }).addTo(map));
      });
    } else v.legs.forEach((st, i) => {
      const pt = legPt(st); if (!pt) return;
      const g = grupos[pt[0].toFixed(4) + ',' + pt[1].toFixed(4)];
      const dx = g.length > 1 ? (g.indexOf(i) - (g.length - 1) / 2) * 30 : 0;
      const ps = plan ? 'next' : pinState(v, i), apt = st.k === 'apt';
      const txt = apt ? '✈' : ps === 'done' ? '✓' : ps === 'no' ? '×' : String(legNum(v, i));
      // En un grupo, un solo letrero (en el último pin) con todos los nombres.
      const label = mode !== 'big' ? '' : apt ? 'JMC'
        : g.length > 1 ? (g.indexOf(i) === g.length - 1 ? g.map((k) => first(v.legs[k].name)).join(', ') : '') : first(st.name);
      h.layers.push(L.marker(pt, { icon: pinIcon(txt, ps, apt, label, dx), interactive: false, zIndexOffset: ps === 'cur' ? 500 : 0 }).addTo(map));
    });
    if (RT.lastPos && (live || mode === 'big')) {
      const enPunto = live && s.phase === 'at' && mode !== 'big';
      h.car = L.marker(RT.lastPos, { icon: op ? L.divIcon({ className: 'o-pinw', html: '<div class="o-yo">' + ic('Car', 18) + '</div>', iconSize: [0, 0], iconAnchor: [0, 0] }) : carIcon(mode === 'big', enPunto), interactive: false, zIndexOffset: 1000 }).addTo(map);
      h.layers.push(h.car);
    } else h.car = null;
    // Lo que el mapa dibuja, legible desde afuera (las líneas van en un canvas).
    h.el.dataset.trazos = String(segs.length);
    h.el.dataset.pines = String(v.legs.filter(legPt).length);
    h.el.dataset.carro = h.car ? '1' : '0';
  }
  // Encuadre. Ejecución: el tramo que viene, dentro de la franja visible sobre la hoja.
  function mapFit(h) {
    const { map, v, mode, el } = h;
    if (!map || !el.isConnected) return;
    const all = v.legs.map(legPt).filter(Boolean);
    if (RT.lastPos && mode === 'big') all.push(RT.lastPos);
    h.lastFit = Date.now();
    try {
      if (mode === 'op') {
        const s = S(v), here = s.started && !s.done ? legPt(v.legs[s.idx] || {}) : null, prev = here && s.idx > 0 ? legPt(v.legs[s.idx - 1]) : null;
        const f = here ? [RT.lastPos || prev, here].filter(Boolean) : all; if (!f.length) return;
        map.fitBounds(L.latLngBounds(f), { paddingTopLeft: [44, 44], paddingBottomRight: [44, 26], maxZoom: 15, animate: false }); return;
      }
      if (mode !== 'exec') { if (all.length) map.fitBounds(L.latLngBounds(all), { padding: [mode === 'big' ? 46 : 28, mode === 'big' ? 46 : 28], maxZoom: 15 }); return; }
      const s = S(v), st = v.legs[s.idx];
      const here = legPt(st || {});
      let focus = [];
      if (s.phase === 'at') focus = here ? [here] : [];
      else {
        const prev = s.idx > 0 ? legPt(v.legs[s.idx - 1]) : null;
        focus = [RT.lastPos || prev, here].filter(Boolean);
      }
      if (!focus.length) focus = all;
      if (!focus.length) return;
      const scr = el.closest('.rt-exec');
      const top = scr && scr.querySelector('.rt-x-top'), xs = scr && scr.querySelector('.rt-xs');
      const H = el.clientHeight || 600;
      const padTop = top ? Math.round(top.getBoundingClientRect().bottom - el.getBoundingClientRect().top) + 18 : 90;
      const padBot = xs ? Math.round(el.getBoundingClientRect().bottom - xs.getBoundingClientRect().top) + 18 : Math.round(H * 0.55);
      const safeBot = Math.min(padBot, H - padTop - 80);
      map.fitBounds(L.latLngBounds(focus), { paddingTopLeft: [40, padTop], paddingBottomRight: [40, Math.max(40, safeBot)], maxZoom: s.phase === 'at' ? 16 : 16 });
    } catch (e) { /* mapa sin tamaño todavía */ }
  }

  // ── 29-nov-2026 · Pantalla encendida con una vuelta en curso ──────────────────
  // El teléfono solo manda la ubicación con Rendio a la vista: cuando la pantalla se
  // apaga, el carro deja de moverse en el mapa del tripulante y en el de los jefes
  // (26-nov, una llegada en curso: huecos de 6 a 13 minutos sin un solo punto; no se
  // sabe cuáles fueron por la pantalla apagada y cuáles por tener otra app encima).
  // Mientras haya una vuelta en curso se le pide al teléfono que no apague la
  // pantalla (Screen Wake Lock). El teléfono lo suelta solo cuando la app pasa atrás:
  // se vuelve a pedir al regresar. Si el navegador no lo tiene, o el teléfono dice que
  // no (ahorro de batería), no pasa nada: queda como hasta hoy, sin avisos.
  // Lo que esto NO arregla: con otra app encima (Waze) Rendio sigue sin mandar puntos.
  let wake = null, wakeBusy = false;
  function wakeOff() {
    const w = wake; wake = null;
    if (!w) return;
    try { const p = w.release(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (e) { /* ya estaba suelto */ }
  }
  async function wakeOn() {
    try {
      if (wake || wakeBusy) return;
      if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
      if (typeof document !== 'undefined' && document.hidden) return;   // solo se concede con la app a la vista
      wakeBusy = true;
      let w = null;
      try { w = await navigator.wakeLock.request('screen'); } finally { wakeBusy = false; }
      if (!w) return;
      // La vuelta terminó mientras el teléfono contestaba: se devuelve.
      let sigue = false;
      try { sigue = !!active(); } catch (e) { sigue = false; }
      if (!sigue) { try { const p = w.release(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (e) { /* */ } return; }
      wake = w;
      try { w.addEventListener('release', () => { if (wake === w) wake = null; }); } catch (e) { /* sin evento: se vuelve a pedir igual */ }
    } catch (e) { /* no soportado o negado: como siempre */ }
  }
  // Pide o suelta según haya o no una vuelta en curso. No lanza nunca.
  function wakeSync() {
    let hay = false;
    try { hay = !!active(); } catch (e) { return; }   // a mitad de una recarga de «Mi día»: se deja como está
    if (hay) wakeOn(); else wakeOff();
  }
  // Al volver a la app (el teléfono lo soltó al pasar atrás). Va aparte de alVolver():
  // la vuelta puede seguir en curso con la pantalla de Rutas cerrada.
  try { document.addEventListener('visibilitychange', () => { if (!document.hidden) wakeSync(); }); } catch (e) { /* sin documento */ }

  // ── GPS ───────────────────────────────────────────────────────────────────────
  function gpsStart() {
    wakeSync();   // 29-nov: la ubicación solo sale con la pantalla encendida
    if (RT.watchId != null || !navigator.geolocation) { liveBadges(); return; }
    try {
      RT.watchId = navigator.geolocation.watchPosition(onPos, () => { RT.sharing = false; liveBadges(); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
    } catch (e) { RT.watchId = null; }
  }
  function gpsStop() {
    wakeOff();    // 29-nov: sin vuelta en curso, la pantalla vuelve a apagarse sola
    if (RT.watchId != null && navigator.geolocation) { try { navigator.geolocation.clearWatch(RT.watchId); } catch (e) { /* */ } }
    RT.watchId = null; RT.sharing = false;
    liveBadges();
  }
  function onPos(p) {
    const c = p && p.coords; if (!c || !isFinite(c.latitude)) return;
    const wasSharing = RT.sharing;
    RT.lastPos = [c.latitude, c.longitude];
    RT.sharing = true;
    if (!wasSharing) liveBadges();
    const v = active();
    // Mapas: el carro se mueve; la Ejecución lo sigue (si no lo arrastró).
    Object.values(RT.maps).forEach((h) => {
      if (h.car) h.car.setLatLng(RT.lastPos); else if (h.mode === 'exec' || h.mode === 'big' || (h.mode === 'op' && S(h.v).started)) mapPaint(h);
      if ((h.mode === 'exec' || (h.mode === 'op' && S(h.v).started)) && h.follow && Date.now() - h.lastFit > 5000) mapFit(h);
    });
    if (v) {
      // Primer tramo real (del carro a la primera parada), una vez.
      const s = S(v);
      if (s.idx === 0 && s.phase === 'road' && !v._carPathAsked) {
        v._carPathAsked = true;
        const b = legPt(v.legs[0]);
        if (b) road(RT.lastPos, b).then((pts) => { Object.values(RT.maps).forEach((h) => { if (h.v === v && pts) { h.carPath = pts; mapPaint(h); } }); });
      }
      liveText(v);
      near(v);
      ping(v, c);
    }
    flushQueue();
  }
  function ping(v, c) {
    if (RT.source !== 'live' || !RT.driverProfileId || !(window.Api && Api.sendDriverLocation)) return;
    const now = Date.now();
    if (now - RT.lastPingAt < PING_MS) return;
    RT.lastPingAt = now;
    const aid = v && v.assignmentId;
    Api.sendDriverLocation(RT.driverProfileId, c.latitude, c.longitude, {
      routeAssignmentId: aid,
      heading: c.heading,
      speedKmh: isFinite(c.speed) && c.speed != null ? c.speed * 3.6 : undefined,
    }).then((r) => {
      // 29-nov: la base recibió el punto, pero sin la vuelta: esa fila ya no existe
      // (Api.sendDriverLocation → { vueltaNoExiste: true }). Solo esa señal exacta;
      // un punto que no entró por falta de red cae al catch de abajo, como siempre.
      if (aid && r && r.vueltaNoExiste === true) reorgRevisar({ f: 'gps', ra: aid }, true);
    }).catch(() => { /* el ancla por evento (0045) es la red de seguridad */ });
  }
  // «Estoy cerca» (la base avisa al tripulante; 0097 también lo detecta sola).
  function near(v) {
    if (RT.source !== 'live') return;
    const st = v.legs[S(v).idx];
    if (!st || st.k !== 'pick' || !st.rid || st.guest || st._near || st.lat == null) return;   // 0133: el sin cuenta no tiene a quién avisar
    if (hav(RT.lastPos, [st.lat, st.lng]) < 0.3 && window.Api && Api.driverNearStop) {
      st._near = true;
      // 29-nov: si lo rechaza porque esa persona ya no va en una vuelta suya, se relee «Mi día»
      // (el 27-nov, de 5:40 a 5:47 p. m., un conductor mandó 96 de estos, todos rechazados así).
      Api.driverNearStop(st.rid).catch((e) => { st._near = false; reorgSiToca({ f: 'near', rid: st.rid }, undefined, e); });
    }
  }
  function liveBadges() {
    if (OP()) { OP().vivo(); return; }
    uiqa('.rt-live').forEach((b) => {
      const on = RT.sharing && !!active();
      b.classList.toggle('off', !on);
      b.innerHTML = '<i></i>' + (on ? 'Compartiendo ubicación' : 'Ubicación off');
    });
    uiqa('.rt-x-live').forEach((b) => {
      b.classList.toggle('off', !RT.sharing);
      b.innerHTML = '<i></i>' + (RT.sharing ? 'En vivo' : 'Sin GPS');
    });
    uiqa('.rt-nowbar .rt-nb-tx > em').forEach((e) => {
      const v = active(); if (v) e.innerHTML = '<i></i>' + esc(`${v.n} en curso · ${RT.sharing ? 'ubicación activa' : 'sin GPS'}`);
    });
  }
  // Distancia en vivo (y la llegada estimada a MDE) sin repintar la hoja.
  function liveText(v) {
    if (OP()) { OP().vivo(); return; }
    const d = liveDist(v);
    uiqa('.rt-exec .rt-eb .dist').forEach((e) => { e.textContent = d; });
    const s = S(v), st = v.legs[s.idx];
    if (st && st.k === 'apt' && v.type === 'salida' && s.phase === 'road') {
      const el = uiq('.rt-exec .rt-big > span');
      const eta = etaApt(v);
      if (el && eta) { const line = aptLine(v, eta); el.className = line.ok ? 'ok' : ''; el.textContent = line.txt; }
    }
  }

  // Reloj de espera y «No se presentó · 4:12» cada segundo, sin repintar.
  function tick() {
    if (!RT.open) return;
    if (RT.porVer.length && listaALaVista()) porVerPintar();                               // 26-dic: ya la ve en la lista
    if (RT.faltaEncajar && encajarSePuede()) { RT.faltaEncajar = false; vivoTick(); }       // 26-dic: ya soltó lo que hacía
    if (OP()) { OP().tick(); return; }
    const L0 = RT.stack[RT.stack.length - 1];
    if (!L0 || L0.id !== 'exec') return;
    const v = vById(L0.vid); if (!v) return;
    const s = S(v), st = v.legs[s.idx];
    if (!st || st.k !== 'pick' || s.phase !== 'at') return;
    const el = layerEl(L0.key); if (!el) return;
    const left = waitLeft(v), f = first(st.name), pres = present(v);
    const w = el.querySelector('.rt-wait');
    if (w) {
      const okNow = left <= 0;
      const wasOk = w.classList.contains('ok');
      w.classList.toggle('ok', okNow);
      const pr = w.querySelector('.pr');
      const C = 2 * Math.PI * 31;
      if (pr) pr.style.strokeDashoffset = String(C * (1 - Math.max(0, left) / waitSec()));
      const b = w.querySelector('.rt-ring > b');
      if (b && (!okNow || !wasOk)) b.innerHTML = okNow ? ic('Check', 24) : fmtSec(left);
      const t = w.querySelector(':scope > div:not(.rt-ring) > b'), sp = w.querySelector(':scope > div:not(.rt-ring) > span');
      if (t) t.textContent = okNow ? 'Espera cumplida' : 'Espera acordada';
      // 0133: el sin cuenta no ve el reloj (mismo texto que pickHTML).
      if (sp) sp.textContent = okNow ? `Si ${f} no aparece, ya puedes seguir.` : st.guest ? `${f} va sin cuenta en la app.${pres ? ` Presentación ${pres}.` : ''}` : `${f} ve este mismo reloj en su app.${pres ? ` Presentación ${pres}.` : ''}`;
    }
    const ns = el.querySelector('.rt-link.err[data-rt="noshow"]');
    if (ns) {
      if (left > 0) { ns.disabled = true; ns.innerHTML = ic('Lock', 13) + esc(`No se presentó · ${fmtSec(left)}`); }
      else if (ns.disabled) { ns.disabled = false; ns.textContent = 'No se presentó'; }
    }
  }

  // Estado de los vuelos (0099): el chip aparece cuando llega el dato.
  async function loadFlights() {
    RT.flAt = Date.now();   // para no repetirla al volver a la app si se acaba de traer
    try {
      if (!window.RendioVuelos || !RT.vueltas.length) return;
      const days = [...new Set(RT.vueltas.flatMap((v) => [v.day].concat(crew(v).map((l) => l.reqDay))).filter(Boolean))];
      await RendioVuelos.cargar(days);
      if (RT.open && RT.vueltas.some((v) => crew(v).some((l) => l.flight))) {
        refreshVisible();
        if (RT.fl) flightPaint();
      }
    } catch (e) { /* sin vuelos */ }
  }

  // ── 0151: el conductor arma su llegada (agregar / soltar a alguien) ───────────
  // Camilo (27-oct): «que el conductor diga, tal persona ya llegó, me la monto a mi
  // combo, y suelto a esta que no me da». Cambia al momento; la base avisa al
  // tripulante, al conductor que la llevaba y a Coordinación (0151).
  // Mientras no haya entregado a nadie (todavía en JMC); puede haber gente a bordo.
  const armaLlegada = (v) => !!(v && v.type === 'llegada' && v.assignmentId && !S(v).done
    && !v.legs.some((l) => l.stopStatus === 'delivered' || S(v).res[l.rid] === 'delivered') && (S(v).idx || 0) === 0
    && window.Api && Api.driverLlegadaAgregar);
  const yaSubio = (v, st) => ['picked_up', 'delivered', 'no_show'].includes(st.stopStatus) || ['onboard', 'nocode', 'noshow', 'notarrived', 'delivered'].includes(S(v).res[st.rid]);
  async function openAddPax(vid) {
    const v = vById(vid); if (!armaLlegada(v)) return;
    openSheet('addpax', '<div class="rx-sh"><h3>Agregar a tu llegada</h3><p>Buscando quién aterriza cerca de tu hora…</p></div>', { tall: true });
    let list = [];
    try { list = await Api.driverLlegadaCandidatos(v.assignmentId); }
    catch (e) { openSheet('addpax', '<div class="rx-sh"><h3>Agregar a tu llegada</h3><p>' + esc((e && e.message) || 'No se pudo buscar') + '</p>' + btn('Cerrar', { kind: 'ghost', attrs: { 'data-rt': 'sheet-close' } }) + '</div>'); return; }
    const fila = (c) => '<button type="button" class="rt-addpax" data-rt="addpax-pick" data-v="' + esc(v.id) + '" data-rid="' + esc(c.rid) + '" data-n="' + esc(first(c.name)) + '">'
      + '<b>' + esc(c.name) + '</b><span>' + esc(['llega ' + (c.hora || '—'), c.vuelo || '', c.destino ? '→ ' + c.destino : ''].filter(Boolean).join(' · ')) + '</span>'
      + '<em>' + esc(c.actual === 'Sin carro' ? 'Sin carro' : c.actual === 'Para tomar' ? 'Para tomar' : 'Va con ' + c.actual) + '</em></button>';
    openSheet('addpax', '<div class="rx-sh"><h3>Agregar a tu llegada</h3>'
      + '<p>' + esc(list.length ? 'Toca a quien vas a llevar. Le avisamos a la persona, a su conductor y a Coordinación.' : 'No hay más llegadas cerca de tu hora que se puedan mover.') + '</p>'
      + '<div class="rt-addpax-l">' + list.map(fila).join('') + '</div>'
      + btn('Cerrar', { kind: 'ghost', attrs: { 'data-rt': 'sheet-close' } }) + '</div>', { tall: true });
  }
  async function addPax(vid, rid, b) {
    const v = vById(vid); if (!armaLlegada(v) || !rid) return;
    if (b) b.disabled = true;
    try {
      const r = await Api.driverLlegadaAgregar(v.assignmentId, rid);
      closeSheet();
      toast(`${(b && b.dataset.n) || 'Listo'}: va en tu llegada${r && r.prev_driver ? ` (iba con ${r.prev_driver})` : ''}. Coordinación ya sabe.`, 'Check');
    } catch (e) { if (b) b.disabled = false; toast((e && e.message) || 'No se pudo agregar', 'AlertTriangle'); return; }
    await load(RT.profile);
    repaintBase();
  }
  async function dropPax(vid, stopId) {
    const v = vById(vid); if (!armaLlegada(v) || !stopId) return;
    const leg = v.legs.find((l) => l.stopId === stopId); const n = leg ? first(leg.name) : 'esta persona';
    if (typeof window.confirm === 'function' && !window.confirm(`¿Soltar a ${n}? Queda en «Vueltas para tomar» y le avisamos a Coordinación.`)) return;
    try {
      const res = await Api.driverLlegadaSoltar(v.assignmentId, stopId);
      // 0172: a la siguiente recogida (con quién y a qué hora) o a su vuelta; sin 0172, como antes.
      toast(res && res.kind === 'joined' ? `${n} va en la vuelta de las ${bogHM(res.start_at)}${res.driver_name ? ' con ' + res.driver_name : ''}.`
        : res && res.kind ? `A ${n} le buscamos otro carro. Coordinación ya sabe.` : `Soltaste a ${n}: quedó para tomar. Coordinación ya sabe.`, 'Check', 4000);
    }
    catch (e) { toast((e && e.message) || 'No se pudo soltar', 'AlertTriangle'); return; }
    await load(RT.profile);
    repaintBase();
  }
  // ── Deslizar para soltar (fila de JMC, 17-nov-2026) ──────────────────────────
  // Harold: «que sea deslizar y ya, como archivar un chat»; «que se demora, y ya, y
  // la cambie de estado, para no complicarnos». Deslizar a la izquierda deja la fila
  // en «Se demora» (como «A bordo» o «No llegó», con «Deshacer»). A la base no va
  // nada en 6 s: un deslizón sin querer se deshace sin avisarle a nadie. Después la
  // base la pasa a la siguiente recogida o le arma su vuelta (0172).
  const SUELTA_MS = 6000;
  const sueltaPuede = (v, c) => !!(v && c && armaLlegada(v) && c.reservationId && c.stopId && Api.driverLlegadaSoltar
    && S(v).phase === 'at' && !(RT.suelta && RT.suelta.rid === c.rid));
  // La fila mientras corre el tiempo: «Se demora · le buscamos otro carro» + Deshacer.
  function sueltaFilaHTML(c) {
    const p = RT.suelta;
    return '<div class="rt-cr done warn rt-cr-dem' + (p.nueva ? ' entra' : '') + '" data-row="' + esc(c.rid) + '">' + av(c.ini, 'sm')
      + '<span class="rt-cl-tx"><b>' + esc(c.name) + '</b><span>' + ic('Clock', 14) + (p.sending ? 'Se demora · buscándole carro…' : 'Se demora · le buscamos otro carro') + '</span></span>'
      + (p.sending ? '' : '<button type="button" class="rt-link" data-rt="suelta-undo">Deshacer</button>'
        // Si se repinta a mitad de camino, la rayita sigue donde iba (retraso negativo).
        + '<i class="rt-suelta-t" style="animation-duration:' + SUELTA_MS + 'ms;animation-delay:-' + Math.min(SUELTA_MS, Date.now() - p.at) + 'ms"></i>')
      + '</div>';
  }
  function sueltaIniciar(aid, rid) {
    const v = RT.vueltas.find((x) => x.assignmentId === aid); if (!v) return;
    const leg = v.legs.find((l) => l.rid === rid); if (!sueltaPuede(v, leg)) { refreshVisible(); return; }
    // Si ya había otra corriendo, esa se manda ya.
    if (RT.suelta) sueltaEnviar();
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* sin vibración */ }
    delete RT.ask[rid];
    const p = RT.suelta = { aid, rid, stopId: leg.stopId, name: first(leg.name), sending: false, at: Date.now(), nueva: true };
    p.t = setTimeout(() => sueltaEnviar(), SUELTA_MS);
    refreshVisible();
    p.nueva = false;   // la entrada se anima una sola vez
  }
  function sueltaDeshacer() {
    const p = RT.suelta; if (!p || p.sending) return;
    clearTimeout(p.t);
    RT.suelta = null; RT.sueltaVuelve = p.rid;   // la fila vuelve a entrar desde la izquierda
    refreshVisible();
    setTimeout(() => { if (RT.sueltaVuelve === p.rid) RT.sueltaVuelve = null; }, 600);
  }
  // Manda a la base la que está en «Se demora». Devuelve si se pudo.
  async function sueltaEnviar() {
    const p = RT.suelta; if (!p || p.sending) return false;
    clearTimeout(p.t);
    p.sending = true;
    refreshVisible();
    const ok = await soltarEnJMC(p.aid, p.stopId, p.rid, p.name);
    if (RT.suelta === p) RT.suelta = null;
    if (!ok) refreshVisible();
    return ok;
  }
  // El mismo «Soltar», desde la fila de JMC (con la vuelta en curso). No va a la cola
  // sin señal: la base tiene que contestar para que la persona quede con otro carro.
  // Las vueltas se numeran por orden (V1, V2…): se vuelve a buscar la mía por su id real.
  async function soltarEnJMC(aid, stopId, rid, n) {
    // Si está guardando otra cosa (un abordaje), espera su turno en vez de perderse.
    for (let i = 0; RT.busy && i < 60; i++) await new Promise((r) => setTimeout(r, 150));
    const v = RT.vueltas.find((x) => x.assignmentId === aid);
    if (!v || !armaLlegada(v) || RT.busy) { toast(`No se pudo soltar a ${n}: la vuelta ya cambió`, 'AlertTriangle'); return false; }
    const vid = v.id, a = S(v);
    let res = null;
    if (retenida) await soltarRetenidas();
    RT.busy = true;
    try { res = await Api.driverLlegadaSoltar(aid, stopId); }
    catch (e) { RT.busy = false; toast((e && e.message) || `No se pudo soltar a ${n}: revisa la señal`, 'AlertTriangle'); return false; }
    RT.busy = false;
    delete RT.code[rid]; delete RT.nc[rid]; delete RT.ask[rid];
    // 0172 dice a dónde fue: a la siguiente recogida (con quién y a qué hora) o a su vuelta.
    const hora = res && res.start_at ? bogHM(res.start_at) : '';
    const dijo = res && res.kind === 'joined'
      ? `${n} va en la vuelta de las ${hora}${res.driver_name ? ' con ' + res.driver_name : ''}.`
      : `A ${n} le buscamos otro carro${hora ? ' (sale de JMC hacia las ' + hora + ')' : ''}.`;
    await load(RT.profile);
    if (!RT.open) return true;
    const nv = RT.vueltas.find((x) => x.assignmentId === aid);
    // Era la única persona de la vuelta: la vuelta ya no existe.
    if (!nv) { popAll(); toast(`${dijo} Tu vuelta quedó sin nadie.`, 'Check', 6000); return true; }
    // Sigue parado en JMC: si era la última por resolver, al recargar la app lo daba
    // por salido (todos a bordo) y se saltaba «Salir del aeropuerto».
    const s = S(nv);
    if (a.phase === 'at' && (a.idx || 0) === 0 && !s.done) { s.started = true; s.idx = 0; s.phase = 'at'; s.at = a.at; s.aptAt = a.aptAt; s.startedAt = a.startedAt; save(); }
    RT.stack.forEach((L) => { if (L.vid === vid) L.vid = nv.id; });
    refreshVisible();
    toast(dijo, 'Check', 4000);
    return true;
  }

  // El dedo sobre la fila: horizontal = soltar; vertical = la hoja hace scroll normal
  // (touch-action: pan-y). Mismo tacto que «Deslizar para pedir» del diseño (RxSlide):
  // sin transición mientras arrastra, vuelve con .35 s cubic-bezier(.2,.8,.2,1).
  function sueltaBind(root) {
    let d = null;
    const fin = (e, cancel) => {
      if (!d) return;
      const x = d, row = x.row, bg = x.bg;
      d = null;
      if (x.cap) { try { row.releasePointerCapture(x.id); } catch (er) { /* ya suelto */ } }
      if (!x.h) { RT.drag = false; return; }
      RT.swClick = Date.now();   // el «click» que sigue al arrastre no toca botones
      row.classList.remove('drag');
      const W = row.offsetWidth || 320;
      const vel = x.v;   // px/ms (negativo = hacia la izquierda)
      const sale = !cancel && (x.tx < -W * 0.38 || (x.tx < -56 && vel < -0.55));
      if (!sale) {
        row.style.transform = '';
        bg.classList.remove('arm');
        setTimeout(() => { RT.drag = false; }, 360);
        return;
      }
      const cr = row.parentElement;
      row.style.transform = 'translateX(-104%)';
      bg.classList.add('arm');
      // Se va la fila y en su lugar entra «Se demora».
      setTimeout(() => { RT.drag = false; sueltaIniciar(cr.dataset.aid, cr.dataset.row); }, 260);
    };
    root.addEventListener('pointerdown', (e) => {
      if (d || RT.drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const row = e.target.closest && e.target.closest('.rt-cr.sw > .rt-cr-in');
      if (!row || e.target.closest('.rt-boxes, input')) return;
      d = { row, bg: row.parentElement.querySelector('.rt-cr-bg'), id: e.pointerId, x0: e.clientX, y0: e.clientY, h: false, cap: false, tx: 0, v: 0, lx: e.clientX, lt: e.timeStamp };
    }, { passive: true });
    root.addEventListener('pointermove', (e) => {
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      if (!d.h) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { d = null; return; }   // scroll de la hoja
        if (dx > -10 || Math.abs(dx) < Math.abs(dy) * 1.3) return;
        d.h = true; RT.drag = true;
        try { d.row.setPointerCapture(d.id); d.cap = true; } catch (er) { /* sin captura */ }
        d.row.classList.add('drag');
        const ae = document.activeElement; if (ae && ae.matches && ae.matches('input[data-code]')) ae.blur();
      }
      const W = d.row.offsetWidth || 320;
      // Hacia la derecha casi no se mueve (resorte); hacia la izquierda sigue el dedo.
      d.tx = dx > 0 ? Math.min(dx * 0.15, 14) : Math.max(dx, -W);
      const dt = Math.max(1, e.timeStamp - d.lt);
      d.v = d.v * 0.4 + ((e.clientX - d.lx) / dt) * 0.6; d.lx = e.clientX; d.lt = e.timeStamp;
      d.row.style.transform = 'translateX(' + d.tx + 'px)';
      if (d.bg) d.bg.classList.toggle('arm', d.tx < -W * 0.38);
    }, { passive: true });
    root.addEventListener('pointerup', (e) => { if (d && e.pointerId === d.id) fin(e, false); });
    root.addEventListener('pointercancel', (e) => { if (d && e.pointerId === d.id) fin(e, true); });
    // Tras arrastrar, el navegador manda un click al botón de debajo del dedo: se ignora.
    root.addEventListener('click', (e) => {
      if (RT.swClick && Date.now() - RT.swClick < 400 && e.target.closest && e.target.closest('.rt-cr.sw')) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    // Si se va de la app con la ventanita abierta, se manda ya (con lo que haya elegido).
    document.addEventListener('visibilitychange', () => { if (document.hidden && RT.suelta) sueltaEnviar(); });
  }
  // Pista: las primeras 3 veces que llega a JMC con alguien por soltar, la primera
  // fila se corre sola un poco y deja ver «Soltar» (como Gmail con archivar).
  function sueltaPista(el, v) {
    if (!v || v.type !== 'llegada' || S(v).phase !== 'at') return;
    let n = 0;
    try { n = Number(localStorage.getItem('rt-pista-soltar') || 0); } catch (e) { return; }
    if (n >= 3 || RT.pistaHecha === v.assignmentId) return;
    RT.pistaHecha = v.assignmentId;
    setTimeout(() => {
      const row = el.isConnected && el.querySelector('.rt-cr.sw > .rt-cr-in');
      if (!row || RT.drag || RT.suelta) return;
      try { localStorage.setItem('rt-pista-soltar', String(n + 1)); } catch (e) { /* sin memoria */ }
      const bg = row.parentElement.querySelector('.rt-cr-bg');
      row.classList.add('pista'); if (bg) bg.classList.add('pista');
      setTimeout(() => { row.classList.remove('pista'); if (bg) bg.classList.remove('pista'); }, 1500);
    }, 1100);
  }

  // ── 0125: tomar y soltar una vuelta de la ruta de Julián ──────────────────────
  async function takeRoute(id, b) {
    if (!id || !window.Api || !Api.driverTakeRoute) return;
    if (b && b.dataset.cruza === '1' && typeof window.confirm === 'function'
        && !window.confirm('Se te cruza con otra vuelta tuya. ¿La tomas igual? Le avisamos a Coordinación para que decida.')) return;
    if (b) b.disabled = true;
    try {
      const r = await Api.driverTakeRoute(id);
      toast('La vuelta es tuya' + (r && r.plate ? ' · carro ' + r.plate : '')
        + (r && r.cruza ? `. Se te cruza con la de las ${r.cruza}: Coordinación ya sabe.` : '. Los tripulantes ya saben que los recoges.'), r && r.cruza ? 'AlertTriangle' : 'Check');
    } catch (e) {
      toast((e && e.message) || 'No se pudo tomar la vuelta', 'AlertTriangle');
    }
    await load(RT.profile);
    repaintBase();
  }
  async function releaseRoute(vid) {
    const v = vById(vid); if (!v || !v.assignmentId || !window.Api || !Api.driverReleaseRoute) return;
    if (typeof window.confirm === 'function' && !window.confirm('¿Soltar esta vuelta? Queda disponible para otro conductor y les avisamos a los jefes.')) return;
    try {
      await Api.driverReleaseRoute(v.assignmentId);
      toast('Soltaste la vuelta: quedó disponible para otro conductor.', 'Check');
    } catch (e) {
      toast((e && e.message) || 'No se pudo soltar la vuelta', 'AlertTriangle');
      return;
    }
    popAll();
    await load(RT.profile);
    repaintBase();
  }

  // Al volver a la app: lo que con la app atrás dejó de consultarse se trae de una
  // (las vueltas, los sin leer, el chat de la parada si está abierto y, si ya les
  // tocaba, los vuelos).
  function alVolver() {
    if (document.hidden || !RT.open) return;
    if (RT.porVer.length && !listaALaVista()) sonar();   // 26-dic: sigue sin verla
    vivoTick();
    syncUnread();
    if (RT.chat) chatSync();
    if (Date.now() - (RT.flAt || 0) >= FL_POLL_MS) loadFlights();
  }

  // 26-dic-2026 (Harold: «a veces no se le actualiza súper rápido cuando el jefe le coloca las
  // vueltas»): el aviso le llega en 2–5 s, pero la pantalla preguntaba cada 30 s («Mi día») o cada
  // 60 s (Inicio). sw.js ya le cuenta a la app abierta que entró un aviso: con eso se trae ya.
  let pushT = null;
  function alLlegarAviso(ev) {
    const d = ev && ev.data;
    if (!d || d.type !== 'rendio-push' || document.hidden) return;
    clearTimeout(pushT);   // varios avisos juntos = una sola lectura
    pushT = setTimeout(() => {
      if (RT.open) vivoTick();
      else if (typeof driverHomeRutaALaVista === 'function' && driverHomeRutaALaVista()) Promise.resolve(renderDriverHomeRuta(true)).catch(() => {});
    }, 400);
  }
  try { if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) navigator.serviceWorker.addEventListener('message', alLlegarAviso); } catch (e) { /* sin avisos: siguen los 30 s */ }

  // ── Eventos (un solo listener delegado) ───────────────────────────────────────
  function bindOnce() {
    if (RT.bound) return;
    const root = host(); if (!root) return;
    RT.bound = true;
    document.addEventListener('visibilitychange', alVolver);   // al volver a la app, se trae ya
    sueltaBind(root);   // deslizar para soltar (fila de JMC)
    root.addEventListener('click', (e) => {
      const el = e.target.closest('[data-rt]'); if (!el || !root.contains(el)) return;
      const a = el.dataset.rt, vid = el.dataset.v, rid = el.dataset.rid;
      desbloquearSonido();
      if (el.disabled) return;
      if (a === 'close') { rtClose(); return; }
      if (a === 'pop') { pop(); return; }
      if (a === 'popall') { popAll(); return; }
      if (a === 'detail') { push('detail', vid); return; }
      // 26-dic: el aviso que se queda. La X lo quita; tocarlo abre esa vuelta encima.
      if (a === 'nueva-x') { porVerQuitar(); return; }
      if (a === 'nueva-ver') { const v = vById(vid); porVerQuitar(v && v.assignmentId); if (v) { if (RT.sheet) closeSheet(true); push('detail', vid); } return; }
      if (a === 'done') { push('done', vid); return; }
      if (a === 'exec') { const v = vById(vid); if (v && S(v).started && !S(v).done) swapExec('exec', vid); return; }
      if (a === 'nextv') { reset([{ id: 'detail', vid }]); return; }
      if (a === 'start') { start(vid); return; }
      if (a === 'cerrar-yes') { cerrarYes(vid, el.dataset.next); return; }
      if (a === 'cerrar-ir') { closeSheet(); start(vid); return; }
      if (a === 'arrive') { arrive(vid, false); return; }
      if (a === 'arrive-force') { closeSheet(); arrive(vid, true); return; }
      if (a === 'board') {
        const v = vById(vid); if (!v) return;
        const leg = v.legs[S(v).idx];
        board(v, leg, null, true);
        return;
      }
      if (a === 'focus-code') { const i = root.querySelector('.rt-code .rt-boxes input'); if (i) i.focus(); return; }
      if (a === 'nc') { RT.nc[rid] = true; refreshVisible(); return; }
      if (a === 'nc-off') { delete RT.nc[rid]; refreshVisible(); const L0 = RT.stack[RT.stack.length - 1]; const el2 = L0 && layerEl(L0.key); if (el2) focusCode(el2); return; }
      if (a === 'drop') { drop(vid); return; }
      if (a === 'finish') { finish(vid); return; }
      if (a === 'leave') { leaveApt(vid); return; }
      if (a === 'noshow') { noShow(vid); return; }
      if (a === 'noshow-yes') { noShowYes(vid); return; }
      if (a === 'ask') { RT.ask[rid] = el.dataset.ask; refreshVisible(); return; }
      if (a === 'ask-no') { delete RT.ask[rid]; refreshVisible(); return; }
      if (a === 'ask-yes') { const val = RT.ask[rid]; setRes(vid, rid, val); return; }
      if (a === 'undo') { setRes(vid, rid, undefined); return; }
      if (a === 'nav') {
        const v = vById(vid); const st = v && v.legs[S(v).idx]; const pt = st && legPt(st);
        if (pt) window.open(`https://waze.com/ul?ll=${pt[0]},${pt[1]}&navigate=yes`, '_blank');
        toast('Abriendo Waze…', 'Nav');
        return;
      }
      if (a === 'chat') { chatOpen(vid, rid); return; }
      if (a === 'flight') { flightOpen(vid, el.dataset.code || null); return; }
      if (a === 'vista') { setVista(el.dataset.k); return; }
      if (a === 'bfl') { boardFlightOpen(el.dataset.code, el.dataset.day); return; }
      if (a === 'toggle-team-done') { RT.showTeamDone = !RT.showTeamDone; repaintBase(); return; }
      if (a === 'toggle-fl-past') { RT.showFlPast = !RT.showFlPast; repaintBase(); return; }
      if (a === 'toggle-done') { RT.showDone = !RT.showDone; repaintBase(); return; }
      if (a === 'toggle-past') { RT.showPast = !RT.showPast; repaintBase(); return; }
      if (a === 'qr') { chatSend(el.dataset.q); return; }
      if (a === 'send') { const i = document.getElementById('rt-chat-in'); if (i) chatSend(i.value); return; }
      if (a === 'push-tap') { document.getElementById('rt-push-host').innerHTML = ''; if (vid && rid) chatOpen(vid, rid); return; }
      if (a === 'report') { reportOpen(vid, false); return; }
      if (a === 'sos') { reportOpen(vid, true); return; }
      if (a === 'rep-k') { const r = RT.report; if (!r) return; r.k = el.dataset.x; r.a = null; r.b = null; reportPaint(); return; }
      if (a === 'rep-a') { if (RT.report) { RT.report.a = el.dataset.x; reportPaint(); } return; }
      if (a === 'rep-b') { if (RT.report) { RT.report.b = el.dataset.x; reportPaint(); } return; }
      if (a === 'rep-send') { reportSend(); return; }
      if (a === 'bigmap') { bigMapOpen(vid); return; }
      if (a === 'recenter') { const L0 = RT.stack[RT.stack.length - 1]; const h = L0 && RT.maps[L0.key]; if (h) { h.follow = true; mapFit(h); } el.hidden = true; return; }
      if (a === 'sheet-close') { closeSheet(); return; }
      if (a === 'take') { takeRoute(el.dataset.id, el); return; }
      if (a === 'addpax') { openAddPax(vid); return; }                       // 0151
      if (a === 'addpax-pick') { addPax(vid, el.dataset.rid, el); return; }  // 0151
      if (a === 'droppax') { dropPax(vid, el.dataset.stop); return; }       // 0151
      if (a === 'suelta-undo') { sueltaDeshacer(); return; }                 // deslizar para soltar
      if (a === 'suelta-sr') { const cr = el.closest('.rt-cr.sw'); if (cr) sueltaIniciar(cr.dataset.aid, cr.dataset.row); return; }
      if (a === 'release') { releaseRoute(vid); return; }
    });
  }

  // ── Lo que usa la operación nueva (driver-op.js, 0205) ─────────────────────────
  // Un solo motor para las dos pantallas: ninguna regla de la vuelta vive en dos sitios.
  window.DriverRutas._m = {
    RT, S, MDE, FAR_APT_KM, FAR_HOME_KM, RT_ON, RT_NO, RT_KINDS, RT_CAT,
    esc, ic, btn, first, crew, vById, active, names, quiet, hasUnit, unitTxt, present, flCode, flightOf, flightsOf, flSeguible, llegadaDe, horaV,
    madrugadaDe, reservaTxt, bogHM, kmTxt, fmtSec, hav, legPt, road, cssVar, waitLeft, waitMin, waitSec, codeLen, esNueva, night, host, bDia, despachoOn, abiertaOtra,
    load, save, write, writeErr, retener, soltarRetenidas, quitarRetenida, vivoTick, repaintBase, encajarSePuede,
    start, arrive, drop, finish, leaveApt, advance, board, setRes, noShow, markEnRoute, gpsStart, gpsStop, wakeSync,
    openSheet, closeSheet, reportOpen, flightOpen, chatSync, chatSend, chatPaint, syncUnread, porVerPintar, porVerQuitar,
    armaLlegada, openAddPax, sueltaPuede, sueltaIniciar, sueltaDeshacer, sueltaEnviar, takeRoute, mapDrop, mapMount, mapPaint, mapFit, loadFlights, horasLle, firmaV, sonar, desbloquearSonido, loadSaved, initProgress,
    // Marcas guardadas en el teléfono sin enviar (sin contar la que todavía se puede deshacer).
    enCola: () => qLoad().filter((o) => !(retenida && o.h === retenida.id)).length,
  };
})();
