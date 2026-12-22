// El conductor y el REPARTO EN VIVO (0201, 22-dic-2026) — prueba jsdom con los
// archivos de verdad: driver-rutas.js, driver-reparto.js, driver-tabs.js y el motor
// REAL (reparto-motor.js). Lo único de mentira es la base: window.Api y
// window.ApiReparto son dobles que anotan (nada sale a la red) y la foto es una foto
// inventada con la forma de driver_reparto_foto (nombres ficticios).
//
//   A) «Para tomar» con el reparto: qué entra y qué no (sin conductor, ofrecida,
//      recomendada; ni la de un compañero sin recomendar, ni un borrador, ni la mía),
//      los textos («Tú llegas primero», «llega antes», el choque con mi salida), el
//      botón apagado por tomable_desde, la hoja de confirmar, tomar() con el ra
//      correcto, «ofrecer mi salida» al tomar, el error del servidor en el globo, el
//      refresco solo, y que SIN foto ({ falta } / { error } / sin motor) queda
//      «Vueltas para tomar» tal cual, con su flujo `take` de siempre.
//   B) «¡Vuelta completa!»: «Iniciar la siguiente» de un toque y la sección ahí.
//   C) «Todo el equipo»: ofrecer / dejar de ofrecer la mía, «Tomarla», «La ofrece».
//   D) Ejecución: chat del turno, equipo y vuelos a un toque; cerrar vuelve a la ruta.
//   E) #/ruta abre «Mi día» en «Para tomar»; una sola píldora «En vivo»; «Ver la
//      vuelta» del Inicio abre ESA vuelta; ningún alert/confirm/prompt del navegador.
//   F) Inicio: «Para tomar · N».
//
// LO QUE NO CUBRE: ver la línea final («NO cubierto»).
//
//   cd rendio-backend && node scripts/_smoke-conductor-reparto-dom.mjs
process.env.TZ = 'America/Bogota';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const read = (f) => readFileSync(APP + f, 'utf8');
const MOTOR = createRequire(import.meta.url)(APP + 'reparto-motor.js');   // el mismo archivo, para las premisas
let ok = 0, fallas = 0;
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { fallas++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + d : '')); } };
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const tx = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : '');
const clon = (x) => JSON.parse(JSON.stringify(x));
const rechazos = [];
process.on('unhandledRejection', (e) => { rechazos.push(e && e.stack ? e.stack.split('\n').slice(0, 2).join(' · ') : String(e)); });

// ── La foto de mentira ───────────────────────────────────────────────────────
// Son las 5:30. Jorge (yo) está libre en JMC y tiene la salida de las 7:00 (Fabi,
// El Carmen). Bruno lleva una salida y llega a JMC ~6:22; tiene la llegada de las
// 6:00 (Ana, Luis): es el caso del 22-dic. Andrés está en Rionegro.
const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const AHORA = Date.parse(HOY + 'T05:30:00-05:00');
const en = (m) => new Date(AHORA + m * 60000).toISOString();
const AP = { lat: 6.1715, lng: -75.427 }, RIO = { lat: 6.153, lng: -75.374 }, CAR = { lat: 6.085, lng: -75.335 }, MAR = { lat: 6.174, lng: -75.336 };
const BASE = { dp: null, delegada: false, pool: false, jefe: true, cedida: false, borrador: false, estado: 'pendiente', limite: null, dur: 30,
  jmc_ini: null, fin_jmc: null, fin_est: null, pax: 1, quien: '', zona: '', vuelo: null, tomable_desde: null };
const lle = (ra, m, o) => Object.assign({}, BASE, { ra, tipo: 'lle', inicio: en(m), t0: en(m), ini: { ...AP, air: true }, fin: { ...RIO, air: false } }, o);
const sal = (ra, m, o) => Object.assign({}, BASE, { ra, tipo: 'sal', inicio: en(m), t0: en(m), limite: en(m + 70), ini: { ...RIO, air: false }, fin: { ...AP, air: true } }, o);
const VUELTAS = () => [
  sal('S0', -20, { dp: 'dp-bruno', estado: 'curso', dur: 70, fin_est: en(52), quien: 'Olga', zona: 'La Ceja' }),                       // Bruno, en curso
  lle('L3', -5, { pool: true, jefe: false, quien: 'Rosa', zona: 'Rionegro', vuelo: 'AV9311', dur: 14, fin: { lat: 6.165, lng: -75.41, air: false }, fin_jmc: 4 }),   // sin conductor, ya esperando
  lle('L1', 30, { dp: 'dp-bruno', quien: 'Ana, Luis', zona: 'Rionegro → Marinilla', vuelo: 'AV8520', pax: 2, dur: 40, fin: { ...MAR, air: false } }),              // de Bruno: me la recomiendan
  sal('S10', 10, { quien: 'Gloria', zona: 'Rionegro', dur: 40 }),                                                                     // sin conductor: Andrés llega antes
  sal('S6', 70, { dp: 'dp-andres', cedida: true, quien: 'Dora', zona: 'Rionegro', dur: 25 }),                                         // Andrés la ofrece
  sal('S7', 105, { dp: 'dp-andres', quien: 'Elsa', zona: 'Rionegro', dur: 25 }),                                                      // de Andrés, sin ofrecer ni recomendar
  sal('S2', 90, { dp: 'dp-yo', quien: 'Fabi', zona: 'El Carmen', dur: 50, ini: { ...CAR, air: false } }),                             // la mía
  lle('L5', 130, { pool: true, jefe: false, quien: 'Marta', zona: 'Rionegro', vuelo: 'LA4040', tomable_desde: en(90) }),              // todavía no se puede tomar
  lle('B8', 60, { borrador: true, quien: 'Zoe', zona: 'Rionegro' }),                                                                  // borrador: no se muestra
];
// o = { modo, pon: { ra: {cambios} }, quita: [ra], mas: [vueltas] }
const FOTO = (o = {}) => ({
  org: 'org-1', yo: 'dp-yo', ahora: new Date(AHORA).toISOString(), aeropuerto: AP,
  cfg: { horizonte: 30, esperaMax: 15, trafico: 1.05, factorJmc: 1 },
  modo: Object.assign({ despacho: true, vivo: true, auto: false, toma: true }, o.modo),
  conductores: [
    { dp: 'dp-yo', nombre: 'Jorge A.', corto: 'Jorge', turno: true, apoyo: false, cupo: 4, placa: 'HYU376', gps: { ...AP, seg: 20, air: true }, hasta: null, desde: null },
    { dp: 'dp-bruno', nombre: 'Bruno M.', corto: 'Bruno', turno: true, apoyo: false, cupo: 4, placa: 'JKL222', gps: null, hasta: null, desde: null },
    { dp: 'dp-andres', nombre: 'Andrés P.', corto: 'Andrés', turno: true, apoyo: false, cupo: 4, placa: 'MNO333', gps: { ...RIO, seg: 40, air: false }, hasta: null, desde: null },
  ],
  vueltas: VUELTAS().filter((v) => !(o.quita || []).includes(v.ra)).map((v) => Object.assign(v, (o.pon || {})[v.ra] || {})).concat(o.mas || []),
});
const NOMBRE = { 'dp-yo': 'Jorge', 'dp-bruno': 'Bruno', 'dp-andres': 'Andrés' };

// ── Mis vueltas (lo que devuelve Api.listMyVueltasForDriver) ─────────────────
const hmDe = (iso) => new Date(iso).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false });
const APT = { kind: 'airport', name: 'Aeropuerto JMC', addr: 'Terminal', lat: 6.1715, lng: -75.427 };
const parada = (o) => Object.assign({ kind: 'pickup', lat: 6.15, lng: -75.37, addr: 'Cra 1 #2-3', unit: '', flight: '', dl: '', phone: '', notes: '', bags: null, quiet: false,
  meetCode: '', meetingPoint: '', level: 'shared', privateStatus: null, stopStatus: 'pending', pickup: '', eta: '' }, o);
// Una vuelta mía a partir de la vuelta de la foto.
function miaDe(v, hecha) {
  const nombres = String(v.quien || 'Tripulante').split(',').map((s) => s.trim());
  const gente = nombres.map((n, i) => parada({ name: n + ' Prueba', reservationId: 'R-' + v.ra + '-' + i, auxProfileId: 'P-' + v.ra + '-' + i, kind: v.tipo === 'lle' ? 'dropoff' : 'pickup',
    stopStatus: hecha ? 'delivered' : 'pending', reqAt: v.t0 }));
  return { type: v.tipo === 'lle' ? 'lle' : 'sal', start: hmDe(v.t0), startAt: v.t0, done: !!hecha, assignmentId: v.ra, day: HOY, opDay: HOY,
    legs: v.tipo === 'lle' ? [APT].concat(gente) : gente.concat([APT]) };
}
const HECHA = () => miaDe(sal('H1', -90, { dp: 'dp-yo', quien: 'Nora', zona: 'Rionegro' }), true);
const POOL = (id, m, nombre) => ({ id, direction: 'airport_to_home', planned_start_at: en(m), deadline_at: null, note: null, day: HOY, stops: [{ order: 1, at: null, name: nombre, place: 'Rionegro', flight: '' }] });
const MANANA = (id) => ({ id, direction: 'home_to_airport', planned_start_at: en(26 * 60), deadline_at: en(27 * 60), note: null,
  day: new Date(AHORA + 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }), stops: [{ order: 1, at: en(26 * 60 + 10), name: 'Hugo P.', place: 'Marinilla' }] });

// ── Una ventana con todo cargado ─────────────────────────────────────────────
//   o = { url, resp: 'ok'|'falta'|'error', foto, mias, libres, sinMotor, sinChat, sinTablero, conTabs }
const NATIVOS = [];   // todo alert/confirm/prompt del navegador que alguien llame, en cualquier ventana
function arranca(o = {}) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: o.url || 'http://localhost/' });
  const w = dom.window;
  const errores = [];
  w.addEventListener('error', (e) => errores.push(e.message));
  w.RENDIO_CONFIG = {}; w.toast = () => {}; w.L = undefined;
  w.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  w.$ = (s) => w.document.querySelector(s); w.$$ = (s) => w.document.querySelectorAll(s);
  // Los tres diálogos del navegador FALLAN la prueba si alguien los llama.
  ['alert', 'confirm', 'prompt'].forEach((k) => { w[k] = (m) => { NATIVOS.push(k + '(' + String(m).slice(0, 60) + ')'); return true; }; });
  const R = { tomar: [], ceder: [], fotos: 0, take: [], ini: [], scroll: [], montar: [], desmontar: 0, tablero: 0 };
  w.Element.prototype.scrollIntoView = function () { R.scroll.push(this); };
  const E = { resp: o.resp || 'ok', foto: clon(o.foto || {}), mias: o.mias || [miaDe(VUELTAS().find((v) => v.ra === 'S2'))],
    libres: o.libres || [POOL('L3', -5, 'Rosa T.'), POOL('L5', 130, 'Marta V.'), MANANA('P9')], tomarError: null, cederError: null };
  E.foto.pon = E.foto.pon || {};
  const fotoYa = () => FOTO(E.foto);
  let gpsCb = null;
  Object.defineProperty(w.navigator, 'geolocation', { configurable: true, value: { watchPosition(cb) { gpsCb = cb; return 1; }, clearWatch() {} } });
  w.Api = {
    listMyVueltasForDriver: async () => clon(E.mias).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt)).map((v, i) => Object.assign(v, { id: 'V' + (i + 1) })),
    driverOpenRoutes: async () => clon(E.libres),
    driverTakeRoute: async (id) => { R.take.push(id); const l = E.libres.find((x) => x.id === id); E.libres = E.libres.filter((x) => x.id !== id);
      if (l) E.mias.push(miaDe(sal(id, 26 * 60, { quien: 'Hugo' }))); return { id, plate: 'HYU376' }; },
    driverRouteStarted: async (ra) => { R.ini.push(ra); return true; },
    getMyDriverProfileId: async () => 'dp-yo', countUnreadMessages: async () => ({}), sendDriverLocation: async () => ({}), driverSetStopStatus: async () => {},
    listReservationMessages: async () => [], markReservationMessagesRead: async () => 0, driverNearStop: async () => true,
  };
  if (!o.sinTablero) {
    // El día del equipo (0169): solo lo publicado; el id es el de la vuelta (= ra de la foto).
    w.Api.driverDayBoard = async () => { R.tablero++; return { day: HOY, vueltas: fotoYa().vueltas.filter((v) => !v.borrador).map((v) => ({
      id: v.ra, mine: v.dp === 'dp-yo', driver: v.dp && v.dp !== 'dp-yo' ? NOMBRE[v.dp] : null, delegated: false, delegate: null,
      direction: v.tipo === 'lle' ? 'airport_to_home' : 'home_to_airport', start_at: v.t0, status: v.estado === 'curso' ? 'in_progress' : 'planned',
      stops: String(v.quien).split(',').map((n) => ({ name: n.trim() + ' Prueba', status: v.estado === 'curso' ? 'picked_up' : 'pending', at: v.t0, req_at: v.t0, reserve: null, flight: v.vuelo || '' })) })) }; };
  }
  w.ApiReparto = {
    fotoConductor: async () => { R.fotos++; return E.resp === 'ok' ? { data: clon(fotoYa()) } : E.resp === 'falta' ? { falta: true } : { error: new Error('Failed to fetch') }; },
    tomar: async (ra) => {
      R.tomar.push(ra);
      if (E.tomarError) throw new Error(E.tomarError);
      const v = fotoYa().vueltas.find((x) => x.ra === ra), de = v && v.dp ? NOMBRE[v.dp] : null;
      E.foto.pon[ra] = Object.assign({}, E.foto.pon[ra], { dp: 'dp-yo', cedida: false, pool: false });
      E.libres = E.libres.filter((x) => x.id !== ra);
      if (v) E.mias.push(miaDe(v));
      return { id: ra, tomada: true, de, plate: 'HYU376' };
    },
    ceder: async (ra, on) => {
      R.ceder.push([ra, on]);
      if (E.cederError) throw new Error(E.cederError);
      E.foto.pon[ra] = Object.assign({}, E.foto.pon[ra], { cedida: !!on });
      return on ? { id: ra, cedida: true, avisados: 4 } : { id: ra, cedida: false };
    },
  };
  if (!o.sinChat) {
    w.ChatTurno = { resumen: () => ({ falta: false, member: true, n: 3, last: null }), refrescarResumen: async () => {}, alCambiar: () => () => {},
      montar: (h, op) => { R.montar.push([h, op]); w.ChatTurno._m = true; }, desmontar: () => { if (w.ChatTurno._m) R.desmontar++; w.ChatTurno._m = false; }, montado: () => !!w.ChatTurno._m };
  }
  const PERFIL = { id: 'pD', full_name: 'Jorge Arango', role: 'driver' };
  w.state = { settings: { aux_wait_minutes: 5 }, profile: PERFIL };
  const archivos = (o.conTabs ? ['driver-disponibilidad.js', 'driver-entrega.js', 'driver-tabs.js'] : []).concat(['aux-rx-ui.js', 'driver-rutas.js'], o.sinMotor ? [] : ['reparto-motor.js'], ['driver-reparto.js']);
  for (const f of archivos) { try { w.eval(read(f)); } catch (e) { errores.push(f + ': ' + e.message); } }
  const root = () => w.document.getElementById('driver-ruta-root');
  const q = (s) => root().querySelector(s), qa = (s) => [...root().querySelectorAll(s)];
  const top = () => [...root().querySelectorAll('#rt-layers > .rx-layer:not(.out)')].pop() || null;
  const hoja = () => w.document.getElementById('rt-sheet-host');
  const toastTx = () => tx(w.document.getElementById('rt-toast-host'));
  const click = async (el, ms = 80) => { if (typeof el === 'string') el = q(el); if (el) el.click(); await wait(ms); return !!el; };
  const abrir = async (opts) => { await w.DriverRutas.open(PERFIL, opts); await wait(80); };
  const tarjetas = () => qa('#rt-base .rt-vc.rt-pt');
  const tarjeta = (ra, donde) => (donde || root()).querySelector('.rt-vc.rt-pt[data-ra="' + ra + '"]');
  const alVolver = async (ms = 150) => { w.document.dispatchEvent(new w.Event('visibilitychange')); await wait(ms); };
  const gps = async (lat, lng) => { if (gpsCb) gpsCb({ coords: { latitude: lat, longitude: lng, heading: null, speed: null, accuracy: 10 } }); await wait(40); };
  return { w, errores, R, E, PERFIL, root, q, qa, top, hoja, toastTx, click, abrir, tarjetas, tarjeta, alVolver, gps };
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── Premisas: lo que el motor REAL decide con esta foto (si esto cambia, cambia la prueba) ──');
const PM = MOTOR.paraMi(FOTO(), 'dp-yo');
const m = (ra) => PM.lista.find((x) => x.ra === ra) || {};
{
  t('L3 (llegada 5:25, sin conductor): el reparto me la da y ya llevan 5 min esperando', m('L3').recomendada === true && m('L3').de == null && m('L3').espera === 5 && m('L3').hora === '5:25', JSON.stringify(m('L3')));
  t('L1 (llegada 6:00, de Bruno): el reparto me la da, llego a tiempo y me choca con mi salida de las 7:00', m('L1').recomendada === true && m('L1').deNombre === 'Bruno' && m('L1').espera === 0 && m('L1').choca && m('L1').choca.ra === 'S2' && m('L1').choca.hora === '7:00', JSON.stringify(m('L1')));
  t('S10 (salida 5:40, sin conductor): NO me la da; se la da a Andrés, que llega antes que yo', m('S10').recomendada === false && m('S10').de == null && m('S10').otro && m('S10').otro.nombre === 'Andrés' && m('S10').otro.hora < m('S10').yoHora, JSON.stringify(m('S10')));
  t('S6 (salida 6:40): Andrés la ofrece y el reparto no me la da', m('S6').cedida === true && m('S6').deNombre === 'Andrés' && m('S6').recomendada === false, JSON.stringify(m('S6')));
  t('S7 (salida 7:15, de Andrés): ni ofrecida ni recomendada', m('S7').ra === 'S7' && m('S7').cedida === false && m('S7').recomendada === false, JSON.stringify(m('S7')));
  t('L5 (llegada 7:40, sin conductor): se puede tomar desde las 7:00', m('L5').de == null && m('L5').tomableDesde === AHORA + 90 * 60000, JSON.stringify(m('L5')));
  t('B8 (borrador) y S2 (la mía): el motor trae el borrador, la mía no', m('B8').ra === 'B8' && !m('S2').ra);
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── A · «Para tomar» con el reparto en vivo ──');
{
  const X = arranca();
  const { w, R, E, root, q, qa, top, hoja, toastTx, click, abrir, tarjetas, tarjeta, alVolver } = X;
  await abrir();
  const sec = () => q('#rt-base .rt-pt-sec[data-pt="dia"]');
  t('la sección sale en «Mi día» con el rótulo «Para tomar · 6» (5 del reparto + 1 de mañana), no «Vueltas para tomar»', !!sec() && /^Para tomar · 6$/.test(tx(sec().querySelector('.rx-lbl'))) && !/Vueltas para tomar/.test(tx(root())), sec() && tx(sec().querySelector('.rx-lbl')));
  t('entran, por hora: la sin conductor (L3), la sin conductor que otro alcanza antes (S10), la de Bruno que me recomiendan (L1), la que ofrece Andrés (S6) y la que aún no se puede (L5)',
    tarjetas().map((c) => c.dataset.ra).join() === 'L3,S10,L1,S6,L5', tarjetas().map((c) => c.dataset.ra).join());
  t('NO entran: la de Andrés sin ofrecer ni recomendar (S7), el borrador (B8), la mía (S2), la que va en curso (S0)', ['S7', 'B8', 'S2', 'S0'].every((ra) => !tarjeta(ra)) && !/Elsa|Zoe|Olga/.test(tx(sec())));
  t('tipo y hora, quién y zona: «Llegada 5:25 · Rosa · Rionegro · AV9311»', /^Llegada\s*5:25/.test(tx(tarjeta('L3').querySelector('.rt-vc-t'))) && /Rosa/.test(tx(tarjeta('L3'))) && /Rionegro · AV9311/.test(tx(tarjeta('L3'))), tx(tarjeta('L3')));
  t('con dos personas dice cuántas: «Ana, Luis · Rionegro → Marinilla · AV8520 · 2 personas»', /Ana, Luis/.test(tx(tarjeta('L1'))) && /Rionegro → Marinilla · AV8520 · 2 personas/.test(tx(tarjeta('L1'))), tx(tarjeta('L1')));
  // Los textos salen de lo que dijo el motor (no están escritos a mano aquí).
  t('recomendada y ya esperan: chip «Tú llegas primero» + «Llegas 5:30 · esperan 5 min» + «Sin conductor»',
    /Tú llegas primero/.test(tx(tarjeta('L3').querySelector('.rt-chip'))) && tx(tarjeta('L3')).includes(`Llegas ${m('L3').yoHora} · esperan ${m('L3').espera} min`) && /Sin conductor/.test(tx(tarjeta('L3').querySelector('.rt-pt-de'))), tx(tarjeta('L3')));
  t('recomendada y a tiempo: «Tú llegas primero» + «Llegas a tiempo (5:30)» + «La tiene Bruno»',
    !!tarjeta('L1').querySelector('.rt-chip') && tx(tarjeta('L1')).includes(`Llegas a tiempo (${m('L1').yoHora})`) && tx(tarjeta('L1').querySelector('.rt-pt-de')) === 'La tiene Bruno', tx(tarjeta('L1')));
  t('no recomendada: «Andrés llega antes (5:32)», SIN el chip «Tú llegas primero»', tx(tarjeta('S10')).includes(`Andrés llega antes (${m('S10').otro.hora})`) && !tarjeta('S10').querySelector('.rt-chip') && !/Tú llegas primero/.test(tx(tarjeta('S10'))), tx(tarjeta('S10')));
  t('ofrecida por un compañero: «Andrés la ofrece» y cómo me iría a mí, sin chip', tx(tarjeta('S6').querySelector('.rt-pt-de')) === 'Andrés la ofrece' && /Tú llegarías/.test(tx(tarjeta('S6'))) && !tarjeta('S6').querySelector('.rt-chip'), tx(tarjeta('S6')));
  t('si me choca con algo mío, lo avisa: «Llegarías 11 min tarde a tu salida de las 7:00 (Fabi)»',
    tx(tarjeta('L1').querySelector('.rt-pt-av')) === `Llegarías ${m('L1').choca.tarde} min tarde a tu salida de las 7:00 (Fabi)` && !tarjeta('L3').querySelector('.rt-pt-av'), tx(tarjeta('L1').querySelector('.rt-pt-av')));
  t('«Tú llegas primero» sale SOLO en las que el reparto me da (2 de 5)', qa('#rt-base .rt-pt .rt-chip').length === 2 && (tx(sec()).match(/Tú llegas primero/g) || []).length === 2);
  const bL5 = tarjeta('L5').querySelector('[data-rt="pt-tomar"]');
  t('tomable_desde en el futuro: «Se puede tomar desde las 7:00» y el botón apagado', /Se puede tomar desde las 7:00/.test(tx(tarjeta('L5'))) && bL5 && bL5.disabled === true, tx(tarjeta('L5')));
  await click(bL5, 60);
  t('…tocarlo no abre nada ni toma nada', !hoja().querySelector('.rx-sh') && R.tomar.length === 0);
  t('las demás tienen su «Tomar» encendido', ['L3', 'S10', 'L1', 'S6'].every((ra) => { const b = tarjeta(ra).querySelector('[data-rt="pt-tomar"]'); return b && !b.disabled && /Tomar/.test(tx(b)); }));
  const bTomar = (ra) => tarjeta(ra).querySelector('[data-rt="pt-tomar"]');
  t('«Tomar» va lleno (con el tono) solo en las que el reparto me da; en las demás, de borde', ['L3', 'L1'].every((ra) => bTomar(ra).classList.contains('tone')) && ['S10', 'S6', 'L5'].every((ra) => bTomar(ra).classList.contains('sec') && !bTomar(ra).classList.contains('tone')));
  const viejas = qa('#rt-base .rt-pt-sec .rt-vc.rt-libre');
  t('la de mañana (fuera de la foto) sigue con su tarjeta y su «Tomar» de siempre; las dos del pool que SÍ están en la foto no salen repetidas',
    viejas.length === 1 && !!viejas[0].querySelector('[data-rt="take"][data-id="P9"]') && /Hugo/.test(tx(viejas[0])), viejas.map((c) => tx(c)).join(' | '));
  t('dice de cuándo es la cuenta: «Calculado a las 5:30…»', /Calculado a las 5:30/.test(tx(sec().querySelector('.rt-pt-pie'))), tx(sec().querySelector('.rt-pt-pie')));

  // La hoja de confirmar (sin conductor).
  await click(tarjeta('L3').querySelector('[data-rt="pt-tomar"]'), 80);
  const hTx = () => tx(hoja().querySelector('.rx-sh'));
  t('«Tomar» NO toma: abre una hoja de la app que pregunta «¿Tomas la llegada de las 5:25?»', R.tomar.length === 0 && /¿Tomas la llegada de las 5:25\?/.test(hTx()), hTx());
  t('…y dice la consecuencia en una frase: a los tripulantes y a los jefes', /Rosa/.test(hTx()) && /Les avisamos a los tripulantes que tú los recoges y a los jefes\./.test(hTx()) && !/Le avisamos a Bruno/.test(hTx()), hTx());
  t('…sin el interruptor de «ofrecer mi salida» (no me choca con nada)', !hoja().querySelector('[data-rt="pt-ofrecer"]'));
  await click(hoja().querySelector('[data-rt="sheet-close"]'), 340);
  t('«Ahora no» cierra y no toma', R.tomar.length === 0 && !hoja().querySelector('.rx-sh'));
  await click(tarjeta('L3').querySelector('[data-rt="pt-tomar"]'), 80);
  await click(hoja().querySelector('[data-rt="pt-si"]'), 400);
  t('«Sí, tomarla» llama a ApiReparto.tomar con el ra de ESA vuelta, una sola vez', JSON.stringify(R.tomar) === '["L3"]', JSON.stringify(R.tomar));
  t('…dice «La vuelta es tuya · carro HYU376» y que los tripulantes ya saben', /La vuelta es tuya · carro HYU376\. Los tripulantes ya saben que los recoges\./.test(toastTx()), toastTx());
  t('…y recarga el día: la llegada de Rosa pasa a «Mis vueltas» y sale de «Para tomar»', !tarjeta('L3') && /Rosa/.test(tx(q('#rt-base .rt-hero') || q('#rt-base'))) && qa('#rt-base [data-rt="detail"]').length >= 2, tarjetas().map((c) => c.dataset.ra).join());
  t('…sin pasar por el flujo viejo (driverTakeRoute no se llamó)', R.take.length === 0);

  // De un compañero y con choque: avisa a quién y ofrece mi salida.
  await click(tarjeta('L1').querySelector('[data-rt="pt-tomar"]'), 80);
  t('la de Bruno: «Le avisamos a Bruno que ya no la hace, a los tripulantes… y a los jefes»', /¿Tomas la llegada de las 6:00\?/.test(hTx()) && /Le avisamos a Bruno que ya no la hace, a los tripulantes que tú los recoges y a los jefes\./.test(hTx()), hTx());
  const sw = () => hoja().querySelector('[data-rt="pt-ofrecer"]');
  t('…avisa el choque y ofrece marcar «Ofrecer mi salida de las 7:00 a un compañero» (apagado al abrir)', /min tarde a tu salida de las 7:00 \(Fabi\)/.test(hTx()) && sw() && sw().getAttribute('role') === 'switch' && sw().getAttribute('aria-checked') === 'false' && /Ofrecer mi salida de las 7:00 a un compañero/.test(tx(sw())), sw() && tx(sw()));
  await click(sw(), 30);
  t('…al tocarlo queda marcado', sw().getAttribute('aria-checked') === 'true');
  await click(hoja().querySelector('[data-rt="pt-si"]'), 400);
  t('al confirmar: toma la llegada (L1) y DESPUÉS ofrece mi salida (S2)', JSON.stringify(R.tomar) === '["L3","L1"]' && JSON.stringify(R.ceder) === '[["S2",true]]', JSON.stringify([R.tomar, R.ceder]));
  t('…y lo dice: «Bruno y los tripulantes ya saben. Tu salida de las 7:00 quedó ofrecida.»', /La vuelta es tuya · carro HYU376\. Bruno y los tripulantes ya saben\. Tu salida de las 7:00 quedó ofrecida\./.test(toastTx()), toastTx());
  t('…la llegada de las 6:00 ya está en «Mis vueltas» y no en «Para tomar»', !tarjeta('L1') && /Ana/.test(tx(q('#rt-base'))));

  // El servidor dice que no.
  E.tomarError = 'Esa vuelta ya arrancó';
  const fotosAntes = R.fotos;
  await click(tarjeta('S6').querySelector('[data-rt="pt-tomar"]'), 80);
  E.foto.quita = ['S6'];   // para la base ya no está
  await click(hoja().querySelector('[data-rt="pt-si"]'), 400);
  t('si el servidor la rechaza: el globo dice SU mensaje («Esa vuelta ya arrancó»)', R.tomar.at(-1) === 'S6' && /Esa vuelta ya arrancó/.test(toastTx()) && !/La vuelta es tuya/.test(toastTx()), toastTx());
  t('…cierra la hoja, vuelve a pedir la foto y la lista queda al día (S6 ya no está)', R.fotos > fotosAntes && !tarjeta('S6') && !!tarjeta('S10'), tarjetas().map((c) => c.dataset.ra).join());
  E.tomarError = null;

  // Se actualiza sola.
  E.foto.mas = [lle('L20', 45, { pool: true, jefe: false, quien: 'Irene', zona: 'Rionegro', vuelo: 'AV1234' })];
  const f1 = R.fotos;
  await alVolver(200);
  t('al volver a la app (y cada 30 s, por el mismo latido de «Mi día») trae la foto y aparece la nueva sin reabrir', R.fotos === f1 + 1 && !!tarjeta('L20') && /Irene/.test(tx(tarjeta('L20'))), `fotos ${f1}→${R.fotos} · ${tarjetas().map((c) => c.dataset.ra).join()}`);
  await click('#rt-base .rt-hero [data-rt="detail"], #rt-base [data-rt="detail"]', 120);
  const f2 = R.fotos;
  await alVolver(200);
  t('con el detalle de una vuelta encima (la sección no se ve) NO pide la foto', !!top() && R.fotos === f2, `fotos ${f2}→${R.fotos}`);
  await click(top().querySelector('[data-rt="pop"]'), 320);
  t('sin errores de script', X.errores.length === 0, X.errores.join(' | '));
  w.DriverRutas.close();
}
{
  // Los jefes apagaron «los conductores se toman vueltas entre ellos».
  const X = arranca({ foto: { modo: { toma: false } } });
  await X.abrir();
  t('con «toma» apagado: la de Bruno que me recomendarían (L1) NO sale', !X.tarjeta('L1') && X.tarjetas().map((c) => c.dataset.ra).join() === 'L3,S10,S6,L5', X.tarjetas().map((c) => c.dataset.ra).join());
  t('…la que Andrés ofrece sí, pero sin «Tomar»: «El cambio lo hace Coordinación»', !!X.tarjeta('S6') && !X.tarjeta('S6').querySelector('[data-rt="pt-tomar"]') && /El cambio lo hace Coordinación/.test(tx(X.tarjeta('S6'))), X.tarjeta('S6') && tx(X.tarjeta('S6')));
  t('…y las sin conductor se siguen pudiendo tomar', !!X.tarjeta('L3').querySelector('[data-rt="pt-tomar"]:not([disabled])'));
  X.w.DriverRutas.close();
}
for (const [caso, o] of [['la base no tiene 0201 ({ falta })', { resp: 'falta' }], ['no hubo red ({ error })', { resp: 'error' }], ['no cargó el motor', { sinMotor: true }]]) {
  // SIN foto: exactamente lo de siempre.
  const X = arranca(o);
  const { root, q, qa, R, click } = X;
  await X.abrir();
  const libres = () => qa('#rt-base .rt-vc.rt-libre');
  t(`${caso}: queda «Vueltas para tomar» con las 3 de siempre y su botón «take»`, /Vueltas para tomar/.test(tx(root())) && libres().length === 3 && libres().every((c) => c.querySelector('[data-rt="take"]')), String(libres().length));
  t('…y NADA del reparto: ni tarjetas nuevas, ni «Tú llegas primero», ni «llega antes», ni caja de la sección',
    !q('.rt-pt') && !q('.rt-pt-sec') && !/Tú llegas primero|llega antes|Para tomar ·|Calculado a las/.test(tx(root())) && X.w.DriverReparto.hay() === false && X.w.DriverReparto.cuenta() === null);
  await click('[data-rt="take"][data-id="P9"]', 150);
  t('…«Tomar» va por el flujo viejo (Api.driverTakeRoute) y dice «La vuelta es tuya»', JSON.stringify(R.take) === '["P9"]' && R.tomar.length === 0 && /La vuelta es tuya · carro HYU376/.test(X.toastTx()), JSON.stringify([R.take, R.tomar]) + ' ' + X.toastTx());
  t('…sin errores de script', X.errores.length === 0, X.errores.join(' | '));
  X.w.DriverRutas.close();
}
{
  // Quien no está en el reparto (no está de turno ni tiene vueltas): nada del reparto, lo de siempre sí.
  const X = arranca({ foto: {}, mias: [] });
  X.E.foto.pon = { S2: { dp: 'dp-andres' } };
  const f = FOTO(X.E.foto); f.conductores = f.conductores.filter((c) => c.dp !== 'dp-yo');
  X.w.ApiReparto.fotoConductor = async () => ({ data: clon(f) });
  await X.abrir();
  t('si no estoy entre los conductores de la foto: ninguna tarjeta del reparto; las «para tomar» de siempre siguen ahí', X.tarjetas().length === 0 && X.qa('#rt-base .rt-vc.rt-libre').length === 3 && !/Tú llegas primero/.test(tx(X.root())), `${X.tarjetas().length} · ${X.qa('#rt-base .rt-vc.rt-libre').length}`);
  // La frase honesta cuando el reparto se la deja a otro que NO llega antes que yo.
  const L = X.w.DriverReparto._linea({ tipo: 'lle', recomendada: false, de: null, otro: { nombre: 'Bruno', hora: '6:28' }, yoHora: '5:30', espera: 0, tarde: 0 });
  t('si el reparto se la deja a otro que llega DESPUÉS que yo, no dice «llega antes»: «El reparto se la deja a Bruno (llega 6:28)»', L.primero === false && L.texto === 'El reparto se la deja a Bruno (llega 6:28)', JSON.stringify(L));
  X.w.DriverRutas.close();
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── B · «¡Vuelta completa!»: iniciar la siguiente de un toque y «Para tomar» ahí mismo ──');
{
  const X = arranca({ mias: [HECHA(), miaDe(VUELTAS().find((v) => v.ra === 'S2'))] });
  const { w, R, root, q, top, hoja, click, abrir, tarjeta } = X;
  await abrir({ verAssignment: 'H1' });
  t('«¡Vuelta completa!» de la vuelta hecha', !!top() && /¡Vuelta completa!/.test(tx(top())), top() && tx(top()).slice(0, 80));
  const ir = () => top().querySelector('.rx-foot [data-rt="nextgo"]');
  t('el botón principal es «Iniciar la siguiente · 07:00» (un toque)', !!ir() && /^Iniciar la siguiente · 07:00$/.test(tx(ir())) && ir().dataset.v === 'V2', ir() && tx(ir()));
  t('se conservan la tarjeta de la siguiente y «Ver la vuelta V2» (data-rt="nextv") y «Volver a Mi día»', top().querySelectorAll('[data-rt="nextv"]').length === 2 && /Ver la vuelta V2/.test(tx(top())) && /Volver a Mi día/.test(tx(top().querySelector('.rx-foot'))));
  const sec = () => top().querySelector('.rt-pt-sec.compacta[data-pt="hecha"]');
  t('debajo, la misma «Para tomar» (compacta) con las tarjetas del reparto', !!sec() && /Para tomar · 6/.test(tx(sec())) && [...sec().querySelectorAll('.rt-vc.rt-pt')].map((c) => c.dataset.ra).join() === 'L3,S10,L1,S6,L5' && /Tú llegas primero/.test(tx(sec())), sec() && tx(sec()).slice(0, 120));
  // Tomar desde aquí no lo saca de la pantalla (y la numeración cambia: la mía de las 7:00 pasa de V2 a V3).
  await click(tarjeta('L3', top()).querySelector('[data-rt="pt-tomar"]'), 80);
  await click(hoja().querySelector('[data-rt="pt-si"]'), 450);
  t('tomar desde «¡Vuelta completa!»: la toma y SIGUE en «¡Vuelta completa!»', JSON.stringify(R.tomar) === '["L3"]' && !!top() && /¡Vuelta completa!/.test(tx(top())), JSON.stringify(R.tomar) + ' · ' + (top() ? tx(top()).slice(0, 40) : 'sin capa'));
  t('…y la siguiente ahora es la recién tomada (la llegada de Rosa), con su número nuevo', !!ir() && ir().dataset.v === 'V2' && /Rosa|JMC → Casas/.test(tx(top().querySelector('.rt-vc[data-rt="nextv"]'))) && !tarjeta('L3', top()), ir() && tx(ir()));
  await click(ir(), 250);
  t('UN toque en «Iniciar la siguiente»: queda en la Ejecución de esa vuelta y la base recibe el inicio', !!top() && !!top().querySelector('.rt-exec') && JSON.stringify(R.ini) === '["L3"]' && root().querySelectorAll('#rt-layers > .rx-layer:not(.out)').length === 1, JSON.stringify(R.ini));
  t('sin errores de script', X.errores.length === 0, X.errores.join(' | '));
  w.DriverRutas.close();
}
{
  // La última del día: no hay siguiente, pero sí qué tomar.
  const X = arranca({ mias: [HECHA()] });
  await X.abrir({ verAssignment: 'H1' });
  const T = X.top();
  t('sin siguiente: «Terminaste tus rutas de hoy», sin «Iniciar la siguiente», y «Para tomar» igual sale', /Terminaste tus rutas de hoy/.test(tx(T)) && !T.querySelector('[data-rt="nextgo"]') && !!T.querySelector('.rt-pt-sec .rt-vc.rt-pt'), tx(T).slice(0, 100));
  X.w.DriverRutas.close();
  const Y = arranca({ mias: [HECHA()], foto: { quita: ['L3', 'S10', 'L1', 'S6', 'L5'] }, libres: [] });
  await Y.abrir({ verAssignment: 'H1' });
  t('con foto y nada que tomar: lo dice («Por ahora no hay vueltas para tomar.»)', /Por ahora no hay vueltas para tomar\./.test(tx(Y.top())) && !Y.top().querySelector('.rt-vc.rt-pt'));
  Y.w.DriverRutas.close();
  const Z = arranca({ mias: [HECHA()], resp: 'falta' });
  await Z.abrir({ verAssignment: 'H1' });
  t('sin foto: en «¡Vuelta completa!» sale la lista de siempre («Vueltas para tomar»), sin nada del reparto', /Vueltas para tomar/.test(tx(Z.top())) && Z.top().querySelectorAll('.rt-libre [data-rt="take"]').length === 3 && !Z.top().querySelector('.rt-pt') && !/Por ahora no hay/.test(tx(Z.top())), tx(Z.top()).slice(-160));
  Z.w.DriverRutas.close();
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── C · «Todo el equipo»: ofrecer la mía, tomar la de un compañero ──');
{
  const X = arranca();
  const { w, R, root, q, qa, hoja, toastTx, click, abrir } = X;
  await abrir();
  await click('#rt-base [data-rt="vista"][data-k="equipo"]', 200);
  const fila = (nombre) => qa('#rt-base .rt-vc.rt-eq').find((f) => new RegExp(nombre).test(tx(f)));
  const bot = (f, a) => f && f.querySelector('.rt-eq-acc [data-rt="' + a + '"]');
  t('el tablero del equipo trae las vueltas publicadas (el borrador no)', qa('#rt-base .rt-vc.rt-eq').length === 8 && !fila('Zoe'), String(qa('#rt-base .rt-vc.rt-eq').length));
  t('en MI vuelta sin arrancar: «Ofrecer a un compañero»', !!bot(fila('Fabi'), 'pt-ceder') && tx(bot(fila('Fabi'), 'pt-ceder')) === 'Ofrecer a un compañero' && bot(fila('Fabi'), 'pt-ceder').dataset.ra === 'S2', tx(fila('Fabi')));
  t('en la de un compañero sin arrancar (≤ 3 h): «Tomarla»', !!bot(fila('Ana'), 'pt-tomar') && tx(bot(fila('Ana'), 'pt-tomar')) === 'Tomarla' && bot(fila('Ana'), 'pt-tomar').dataset.ra === 'L1' && !!bot(fila('Elsa'), 'pt-tomar'), tx(fila('Ana')));
  t('la que un compañero ofrece: chip «La ofrece» (y «Tomarla»)', /La ofrece/.test(tx(fila('Dora').querySelector('.rt-est.warn'))) && !!bot(fila('Dora'), 'pt-tomar') && !/La ofrece/.test(tx(fila('Elsa'))), tx(fila('Dora')));
  t('la que ya va en curso no tiene acciones', !!fila('Olga') && !fila('Olga').querySelector('.rt-eq-acc'), tx(fila('Olga')));
  t('la que aún no se puede tomar: «Tomarla» apagado y el porqué AL LADO del botón (entre los chips se cortaba)', bot(fila('Marta'), 'pt-tomar') && bot(fila('Marta'), 'pt-tomar').disabled && tx(fila('Marta').querySelector('.rt-eq-acc .rt-eq-n')) === 'Se puede tomar desde las 7:00' && !/Se puede tomar/.test(tx(fila('Marta').querySelector('.rt-eq-x'))), tx(fila('Marta')));
  t('«Tomarla» va lleno solo si está sin conductor (Rosa), la ofrecen (Dora) o el reparto me la da (Ana); en la de Elsa, de borde', ['Rosa', 'Dora', 'Ana'].every((n) => bot(fila(n), 'pt-tomar').classList.contains('pri')) && !bot(fila('Elsa'), 'pt-tomar').classList.contains('pri'));
  t('con el reparto, el pie ya no dice «Solo lectura»', /se actualiza solo\./.test(tx(q('#rt-base .rt-board-pie'))) && !/Solo lectura/.test(tx(q('#rt-base .rt-board-pie'))), tx(q('#rt-base .rt-board-pie')));
  // Ofrecer la mía.
  await click(bot(fila('Fabi'), 'pt-ceder'), 80);
  const hTx = () => tx(hoja().querySelector('.rx-sh'));
  t('«Ofrecer» pregunta en una hoja y dice a quién se le avisa y que sigue siendo mía', R.ceder.length === 0 && /¿Ofreces tu salida de las 7:00\?/.test(hTx()) && /Les avisamos a tus compañeros de turno y a los jefes\. Sigue siendo tuya hasta que alguien la tome\./.test(hTx()), hTx());
  await click(hoja().querySelector('[data-rt="pt-ceder-si"]'), 400);
  t('«Sí, ofrecerla» llama a ApiReparto.ceder(S2, true) y lo confirma', JSON.stringify(R.ceder) === '[["S2",true]]' && /La ofreciste: tus compañeros y los jefes ya saben/.test(toastTx()), JSON.stringify(R.ceder) + ' ' + toastTx());
  t('…la fila queda marcada «La ofreciste» y cambia a «Dejar de ofrecer»', /La ofreciste/.test(tx(fila('Fabi').querySelector('.rt-est.warn'))) && !!bot(fila('Fabi'), 'pt-noceder') && !bot(fila('Fabi'), 'pt-ceder'), tx(fila('Fabi')));
  await click(bot(fila('Fabi'), 'pt-noceder'), 300);
  t('«Dejar de ofrecer» (un toque) llama a ceder(S2, false) y la fila vuelve a «Ofrecer a un compañero»', JSON.stringify(R.ceder) === '[["S2",true],["S2",false]]' && !!bot(fila('Fabi'), 'pt-ceder') && !/La ofreciste/.test(tx(fila('Fabi'))) && /Ya no la ofreces/.test(toastTx()), JSON.stringify(R.ceder));
  // Tomar la de un compañero desde aquí: la misma hoja.
  const tab0 = R.tablero;
  await click(bot(fila('Ana'), 'pt-tomar'), 80);
  t('«Tomarla» abre la MISMA hoja de confirmar (a quién se le avisa)', /¿Tomas la llegada de las 6:00\?/.test(hTx()) && /Le avisamos a Bruno/.test(hTx()) && R.tomar.length === 0, hTx());
  await click(hoja().querySelector('[data-rt="pt-si"]'), 450);
  t('…y al confirmar toma ESA (L1), recarga el día y vuelve a pedir el tablero', JSON.stringify(R.tomar) === '["L1"]' && R.tablero > tab0 && /Tú/.test(tx(fila('Ana').querySelector('.rt-who'))), JSON.stringify(R.tomar) + ' · tablero ' + tab0 + '→' + R.tablero + ' · ' + tx(fila('Ana')));
  t('…ahora esa es MÍA: ofrece «Ofrecer a un compañero», ya no «Tomarla»', !!bot(fila('Ana'), 'pt-ceder') && !bot(fila('Ana'), 'pt-tomar'), tx(fila('Ana')));
  t('sin errores de script', X.errores.length === 0, X.errores.join(' | '));
  w.DriverRutas.close();
}
{
  const X = arranca({ foto: { modo: { toma: false } } });
  await X.abrir(); await X.click('#rt-base [data-rt="vista"][data-k="equipo"]', 200);
  const fila = (n) => X.qa('#rt-base .rt-vc.rt-eq').find((f) => new RegExp(n).test(tx(f)));
  t('con «toma» apagado: en las de los compañeros NO hay «Tomarla» (sigue el chip «La ofrece»); la mía sí se puede ofrecer y la sin conductor tomar',
    !fila('Ana').querySelector('[data-rt="pt-tomar"]') && !fila('Dora').querySelector('[data-rt="pt-tomar"]') && /La ofrece/.test(tx(fila('Dora'))) && !!fila('Fabi').querySelector('[data-rt="pt-ceder"]') && !!fila('Rosa').querySelector('[data-rt="pt-tomar"]'));
  X.w.DriverRutas.close();
  const Y = arranca({ resp: 'falta' });
  await Y.abrir(); await Y.click('#rt-base [data-rt="vista"][data-k="equipo"]', 200);
  t('sin foto: «Todo el equipo» queda como hoy, de solo lectura (sin botones ni marcas, y el pie lo dice)', Y.qa('#rt-base .rt-vc.rt-eq').length === 8 && !Y.q('#rt-base .rt-eq-acc') && !Y.q('#rt-base [data-rt^="pt-"]') && /Solo lectura\./.test(tx(Y.q('#rt-base .rt-board-pie'))) && !/La ofrece/.test(tx(Y.q('#rt-base'))), tx(Y.q('#rt-base .rt-board-pie')));
  Y.w.DriverRutas.close();
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── D · Ejecución: chat del turno, equipo y vuelos a un toque ──');
{
  const X = arranca();
  const { w, R, root, q, qa, top, click, abrir } = X;
  await abrir({ startAssignment: 'S2' });
  const capas = () => root().querySelectorAll('#rt-layers > .rx-layer:not(.out)').length;
  t('la vuelta arranca y queda en la Ejecución', !!top() && !!top().querySelector('.rt-exec') && capas() === 1);
  const acc = (k) => top().querySelector('.rt-x-acc [data-rt="xvista"][data-k="' + k + '"]');
  t('hay tres accesos de un toque: «Chat» (con 3 sin leer), «Equipo» y «Vuelos»', !!acc('chat') && !!acc('equipo') && !!acc('vuelos') && /Chat/.test(tx(acc('chat'))) && tx(acc('chat').querySelector('.ct-n')) === '3' && /Equipo/.test(tx(acc('equipo'))) && /Vuelos/.test(tx(acc('vuelos'))), tx(top().querySelector('.rt-x-acc')));
  await click(acc('equipo'), 200);
  t('UN toque en «Equipo»: el día del equipo se abre ENCIMA de la ruta', capas() === 2 && !!top().querySelector('.rt-vcapa[data-vista="equipo"]') && /Todo el equipo/.test(tx(top().querySelector('.rt-head'))) && top().querySelectorAll('.rt-vc.rt-eq').length === 8, `${capas()} · ${tx(top()).slice(0, 80)}`);
  t('…con las acciones del reparto también ahí («Tomarla» en la de Bruno)', !!top().querySelector('.rt-eq-acc [data-rt="pt-tomar"][data-ra="L1"]'));
  await click(top().querySelector('.rt-head [data-rt="pop"]'), 350);
  t('cerrarlo vuelve a la Ejecución, no a «Mi día»', capas() === 1 && !!top().querySelector('.rt-exec'), String(capas()));
  await click(acc('chat'), 150);
  t('UN toque en «Chat»: el chat del turno se monta encima de la ruta', capas() === 2 && !!top().querySelector('.rt-vcapa[data-vista="chat"] #rt-chatturno') && R.montar.length === 1 && R.montar[0][0] === top().querySelector('#rt-chatturno') && R.montar[0][1].rol === 'driver', `${capas()} · montar ${R.montar.length}`);
  t('…y hay un solo #rt-chatturno en toda la pantalla', w.document.querySelectorAll('#rt-chatturno').length === 1);
  await click(top().querySelector('.rt-head [data-rt="pop"]'), 350);
  t('cerrarlo desmonta el chat y vuelve a la Ejecución', capas() === 1 && !!top().querySelector('.rt-exec') && R.desmontar === 1 && !w.document.querySelector('#rt-chatturno'), `${capas()} · desmontar ${R.desmontar}`);
  await click(acc('vuelos'), 200);
  t('UN toque en «Vuelos»: la lista de vuelos encima de la ruta', capas() === 2 && !!top().querySelector('.rt-vcapa[data-vista="vuelos"]') && /Vuelos/.test(tx(top().querySelector('.rt-head'))), tx(top()).slice(0, 80));
  const barra = top().querySelector('.rt-nowbar[data-rt="exec"]');
  t('…con la barra «en curso» a la vista', !!barra && /en curso/.test(tx(barra)));
  await click(barra, 350);
  t('tocar la barra «en curso» vuelve a ESA Ejecución (no abre otra)', capas() === 1 && !!top().querySelector('.rt-exec'), String(capas()));
  // Tomar desde el equipo abierto encima de la ruta: entra una vuelta ANTES que la que va
  // andando (cambia la numeración) y la ruta no se pierde.
  await click(acc('equipo'), 200);
  await click(top().querySelector('.rt-eq-acc [data-rt="pt-tomar"][data-ra="L1"]'), 80);
  await click(X.hoja().querySelector('[data-rt="pt-si"]'), 500);
  const exec = () => [...root().querySelectorAll('#rt-layers > .rx-layer:not(.out) .rt-exec')].pop();
  t('tomar desde ahí: la toma y la ruta en curso sigue debajo, con su número nuevo (V1 → V2)', JSON.stringify(R.tomar) === '["L1"]' && capas() === 2 && !!exec() && /V2/.test(tx(exec().querySelector('.rt-x-pill'))) && !!top().querySelector('.rt-vcapa[data-vista="equipo"]'), `${JSON.stringify(R.tomar)} · capas ${capas()} · ${exec() ? tx(exec().querySelector('.rt-x-pill')) : 'sin exec'}`);
  await click(top().querySelector('.rt-head [data-rt="pop"]'), 350);
  t('…y al cerrar sigue en la Ejecución de la misma vuelta (Fabi)', capas() === 1 && !!top().querySelector('.rt-exec') && /Fabi/.test(tx(top())), tx(top()).slice(0, 120));
  t('sin errores de script', X.errores.length === 0, X.errores.join(' | '));
  w.DriverRutas.close();
}
{
  const X = arranca({ sinChat: true, sinTablero: true });
  await X.abrir({ startAssignment: 'S2' });
  t('sin chat y sin tablero en la base: la fila de accesos no sale (no se ofrece lo que no hay)', !!X.top().querySelector('.rt-exec') && !X.top().querySelector('.rt-x-acc [data-rt="xvista"]'));
  X.w.DriverRutas.close();
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── E · Arreglos: #/ruta, una sola píldora «En vivo», «Ver la vuelta», sin diálogos del navegador ──');
{
  // En frío: el aviso trae /#/ruta.
  const X = arranca({ url: 'http://localhost/#/ruta' });
  const { w, R, root, q } = X;
  const r = await w.DriverRutas.deepLink(X.PERFIL); await wait(80);
  t('#/ruta a secas abre «Mi día» (antes no abría nada)', r === true && !root().classList.contains('hidden') && /Mi día/.test(tx(q('#rt-base'))) && !root().querySelector('#rt-layers > .rx-layer'), String(r));
  t('…baja a «Para tomar»', R.scroll.length === 1 && R.scroll[0] === q('#rt-base .rt-pt-sec'), String(R.scroll.length));
  t('…y limpia el enlace', w.location.hash === '');
  // Con la app abierta y una pantalla encima.
  await X.click('#rt-base [data-rt="detail"]', 150);
  w.location.hash = '#/ruta?tomar=1'; await wait(150);
  t('#/ruta?tomar=1 con la app abierta: vuelve a «Mi día» y baja a «Para tomar»', !root().querySelector('#rt-layers > .rx-layer:not(.out)') && R.scroll.length === 2 && w.location.hash === '', `${R.scroll.length} · «${w.location.hash}»`);
  w.DriverRutas.close();
  const Y = arranca({ url: 'http://localhost/#/ruta', foto: { quita: ['L3', 'S10', 'L1', 'S6', 'L5'] }, libres: [] });
  await Y.w.DriverRutas.deepLink(Y.PERFIL); await wait(80);
  t('#/ruta sin nada para tomar: abre «Mi día» y no baja a ninguna parte', !Y.root().classList.contains('hidden') && Y.R.scroll.length === 0);
  Y.w.DriverRutas.close();
  const Z = arranca({ url: 'http://localhost/#/ruta', resp: 'falta' });
  await Z.w.DriverRutas.deepLink(Z.PERFIL); await wait(80);
  t('#/ruta sin foto: baja a «Vueltas para tomar» (el rótulo de la lista de siempre)', Z.R.scroll.length === 1 && /Vueltas para tomar/.test(tx(Z.R.scroll[0])), Z.R.scroll.length ? tx(Z.R.scroll[0]) : 'sin scroll');
  Z.w.DriverRutas.close();
  const W = arranca({ url: 'http://localhost/#/ruta' });
  const noEs = await W.w.DriverRutas.deepLink({ id: 'a1', full_name: 'Ana Admin', role: 'admin' });
  t('#/ruta no es para quien no es conductor', noEs === false && W.root().classList.contains('hidden'));
}
{
  // Una sola píldora «En vivo».
  const X = arranca();
  const { w, q, qa } = X;
  await X.abrir();
  const pildoras = () => qa('#rt-base .rt-head .rt-live');
  t('«Mi día» sin vuelta en curso: UNA píldora, «En vivo» (antes dos: «En vivo» + «Ubicación off»)', pildoras().length === 1 && tx(pildoras()[0]) === 'En vivo' && !/Ubicación off/.test(tx(q('#rt-base .rt-head'))), pildoras().map(tx).join(' | '));
  w.DriverRutas.close();
  await X.abrir({ startAssignment: 'S2' });
  await X.click(X.top().querySelector('[data-rt="pop"]'), 350);
  t('con una vuelta en curso y sin GPS: sigue siendo UNA y lo dice («En vivo · sin GPS»)', pildoras().length === 1 && tx(pildoras()[0]) === 'En vivo · sin GPS', pildoras().map(tx).join(' | '));
  await X.gps(6.1715, -75.427);
  t('al llegar el GPS: UNA sola, «En vivo · compartiendo ubicación» (antes las dos decían lo mismo)', pildoras().length === 1 && tx(pildoras()[0]) === 'En vivo · compartiendo ubicación' && (tx(q('#rt-base .rt-head')).match(/En vivo/g) || []).length === 1, pildoras().map(tx).join(' | '));
  w.DriverRutas.close();
}
{
  // Inicio del conductor (driver-tabs.js): «Ver la vuelta» abre ESA vuelta.
  const X = arranca({ conTabs: true, mias: [HECHA(), miaDe(VUELTAS().find((v) => v.ra === 'S2')), miaDe(lle('L30', 200, { dp: 'dp-yo', quien: 'Kelly', zona: 'Rionegro' }))] });
  const { w, root, top } = X;
  w.DriverRutas.background = () => {};
  const box = () => w.document.getElementById('driver-home-ruta');
  await w.eval('renderDriverHomeRuta()'); await wait(60);
  const cartas = [...box().querySelectorAll('[data-vuelta]')];
  t('Inicio: cada tarjeta de «Tu día» lleva su vuelta (data-ra), conservando data-vuelta', cartas.length === 2 && cartas.map((c) => c.dataset.ra).join() === 'S2,L30' && cartas.every((c) => c.dataset.vuelta), cartas.map((c) => c.dataset.ra).join());
  cartas[1].click(); await wait(200);
  t('«Ver la vuelta» de la SEGUNDA abre el detalle de ESA (Kelly), no «Mi día» a secas', !root().classList.contains('hidden') && !!top() && /Kelly/.test(tx(top())) && !/Fabi/.test(tx(top())) && !!top().querySelector('.rx-foot [data-rt="start"]'), top() ? tx(top()).slice(0, 100) : 'sin capa');
  t('…y «volver» deja en «Mi día» (la pantalla sigue debajo)', /Mi día/.test(tx(root().querySelector('#rt-base'))));
  w.DriverRutas.close(); await wait(40);
  // En frío y SIN vueltas hoy: el aviso con #/ruta también abre «Mi día».
  const Y = arranca({ conTabs: true, mias: [], url: 'http://localhost/#/ruta' });
  // Lo que renderDriverInicio pinta además y aquí no se prueba (saludo, «Próxima semana»).
  Y.w.getGreetingPrefix = () => 'Hola'; Y.w.firstNameOf = () => 'Jorge'; Y.w.renderDriverHomeNudge = () => {};
  let fallo = '';
  try { await Y.w.eval('renderDriverInicio()'); } catch (e) { fallo = e.message; }
  await wait(150);
  t('Inicio en frío con #/ruta y sin vueltas hoy: abre «Mi día» en «Para tomar» (antes el enlace se perdía)', !fallo && !Y.root().classList.contains('hidden') && /No tienes ruta asignada/.test(tx(Y.root())) && Y.R.scroll.length === 1 && Y.w.location.hash === '', fallo || `${Y.R.scroll.length} · «${Y.w.location.hash}»`);
  t('…y el texto invita a tomar («Toma una de las vueltas de abajo»), porque el reparto trae qué tomar', /Toma una de las vueltas de abajo/.test(tx(Y.root())));
  t('sin errores de script', X.errores.length === 0 && Y.errores.length === 0, X.errores.concat(Y.errores).join(' | '));
  Y.w.DriverRutas.close();
}
{
  // Las tres preguntas que antes eran window.confirm ahora son hojas (se prueban a fondo
  // en _smoke-rx-admin-coord-dom, _smoke-pendientes-1026-dom y _smoke-vuelos-conductor-dom).
  // Aquí: la que se cruza, de punta a punta, con confirm() vigilado.
  const X = arranca({ resp: 'falta', libres: [Object.assign(MANANA('P9'), { cruza: true })] });
  await X.abrir();
  await X.click('#rt-base [data-rt="take"][data-cruza="1"]', 80);
  const h = tx(X.hoja().querySelector('.rx-sh'));
  t('tomar una que se cruza: pregunta en una hoja de la app («Se te cruza con otra vuelta tuya») y aún no toma', /Se te cruza con otra vuelta tuya/.test(h) && /Le avisamos a Coordinación para que decida/.test(h) && X.R.take.length === 0, h);
  await X.click(X.hoja().querySelector('[data-rt="take-si"]'), 200);
  t('…«Sí, tomarla» la toma', JSON.stringify(X.R.take) === '["P9"]');
  X.w.DriverRutas.close();
  const fuente = read('driver-rutas.js') + read('driver-reparto.js') + read('driver-tabs.js');
  const usos = (fuente.match(/(?:window\.)?\b(?:confirm|alert|prompt)\s*\(/g) || []).filter((s) => !/^\w*\.?openGpsConfirm/.test(s));
  t('en el código del conductor no queda ninguna llamada a confirm()/alert()/prompt()', !/window\.(confirm|alert|prompt)\b/.test(fuente) && !/[^.\w](confirm|alert|prompt)\(/.test(fuente.replace(/openGpsConfirm\(/g, '')), usos.join(' '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── F · Inicio del conductor: «Para tomar · N» ──');
{
  const X = arranca({ conTabs: true });
  const { w, R, root } = X;
  w.DriverRutas.background = () => {};
  const caja = () => w.document.getElementById('driver-home-ptomar');
  await w.eval('renderDriverHomeRuta(true)'); await wait(120);
  const fila = () => caja() && caja().querySelector('[data-pt-ir]');
  t('la fila se crea ANTES de «Tu día», sin tocar index.html', !!caja() && caja().nextElementSibling === w.document.getElementById('driver-home-ruta'));
  t('dice «Para tomar · 6» (las mismas de «Mi día»: 5 del reparto + 1 de mañana)', !!fila() && /^Para tomar · 6$/.test(tx(fila().querySelector('.t b'))), fila() && tx(fila()));
  t('…y la primera que el reparto me da: «Tú llegas primero a la llegada de las 5:25 · Rosa»', /Tú llegas primero a la llegada de las 5:25 · Rosa/.test(tx(fila().querySelector('.t span'))), tx(fila()));
  t('…con las piezas de Inicio (rc-link-row), sin estilos en línea', fila().classList.contains('rc-link-row') && !fila().getAttribute('style') && !caja().querySelector('[style]'));
  fila().click(); await wait(200);
  t('un toque abre «Mi día» y baja a «Para tomar»', !root().classList.contains('hidden') && /Mi día/.test(tx(root().querySelector('#rt-base'))) && R.scroll.length === 1 && R.scroll[0] === root().querySelector('#rt-base .rt-pt-sec'), String(R.scroll.length));
  w.DriverRutas.close();
  t('sin errores de script', X.errores.length === 0, X.errores.join(' | '));
  const Y = arranca({ conTabs: true, resp: 'falta' });
  Y.w.DriverRutas.background = () => {};
  await Y.w.eval('renderDriverHomeRuta(true)'); await wait(120);
  t('sin foto: la fila NO sale (aunque haya vueltas para tomar de las de siempre)', !!Y.w.document.getElementById('driver-home-ptomar') && Y.w.document.getElementById('driver-home-ptomar').innerHTML === '');
  const Z = arranca({ conTabs: true, foto: { quita: ['L3', 'S10', 'L1', 'S6', 'L5'] }, libres: [] });
  Z.w.DriverRutas.background = () => {};
  await Z.w.eval('renderDriverHomeRuta(true)'); await wait(120);
  t('con foto y 0 para tomar: la fila NO sale', Z.w.document.getElementById('driver-home-ptomar').innerHTML === '');
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── Y en todo lo anterior… ──');
t('nadie llamó a alert/confirm/prompt del navegador (los tres están vigilados en todas las ventanas)', NATIVOS.length === 0, NATIVOS.join(' | '));
t('sin promesas rechazadas sin atender', rechazos.length === 0, rechazos.join(' | '));

console.log(`\n${ok}/${ok + fallas} pasaron` + (fallas ? ` · ${fallas} FALLARON` : ''));
console.log('NO cubierto: el layout (jsdom no lo hace: que la tarjeta, la fila de accesos de la Ejecución y la hoja se vean bien en 320/360/390 px, día y noche, hay que mirarlo en un navegador de verdad y en el teléfono); '
  + 'la base real (driver_reparto_foto, driver_tomar_vuelta y driver_ceder_vuelta de la 0201 son dobles aquí: sus reglas y sus avisos se prueban en _verify-0201-pglite); '
  + 'los 30 s del latido de verdad (se dispara con visibilitychange, que llama al mismo vivoTick); el push que trae #/ruta (se prueba el enlace, no el aviso); '
  + 'el chat del turno de verdad dentro de la capa (ChatTurno es un doble: no se prueba su medida con el teclado); Leaflet (el mapa no se pinta).');
process.exit(fallas ? 1 : 0);
