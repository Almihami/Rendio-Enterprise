// 0197 + 0198 · Cierre de pedidos (9:00 p. m., solo salidas) — prueba jsdom de la app del tripulante y de Ajustes.
//
// Carga la app real (index.html + api.js + el shell + aux-cierre.js + auxiliar.js +
// aux-rx-pedir.js + aux-rx-vuelo.js) con el RELOJ SIMULADO y un Supabase de mentira.
//
// Comprueba:
//   · la cuenta de aux-cierre.js es la misma de la base (crew_request_close_at):
//     mismos casos que _verify-0197-pglite.mjs;
//   · apagado: el pedido es el de siempre (mañana por defecto, sin avisos nuevos);
//   · encendido antes del cierre: pide para mañana; «hoy» sale cerrado desde que
//     elige el día (sin hora todavía) y el botón queda apagado;
//   · encendido después del cierre: el pedido arranca en pasado mañana; mañana y la
//     madrugada siguiente salen cerrados con su texto; el aviso se PINTA en el paso;
//   · si la base frena (RB403 / request_closed) aunque la pantalla no supiera: sale la
//     hoja «Los traslados al aeropuerto de ese día ya cerraron» con el texto de la base,
//     sin «Intentar otra vez»;
//   · 0198: el cierre es SOLO para la salida (Casa → Aeropuerto). La llegada
//     (Aeropuerto → Casa) no se bloquea nunca; al elegir el tipo, la fecha que la app
//     pone sola se acomoda (llegada = mañana; salida = primer día abierto) y la que
//     eligió la persona no se le mueve;
//   · Api.getRequestClose contra una base CON y SIN la 0197; Api.saveSettings manda
//     el interruptor y la hora; Ajustes pinta y recoge los dos campos.
//
// LO QUE NO CUBRE: jsdom no hace layout (cómo se ve se mira en el navegador); la base
// real (el freno al insertar y al cambiar la hora es _verify-0197-pglite.mjs); el
// aviso previo de «Cambiar vuelo» (aux-rx-vuelo.js: ahí manda la base); las notificaciones.
//
//   cd rendio-backend && node scripts/_smoke-cierre-pedidos-dom.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const read = (f) => readFileSync(APP + f, 'utf8');
const FIX = readFileSync(new URL('./fixtures/aux-escenarios.js', import.meta.url), 'utf8');
let ok = 0, bad = 0;
const rechazos = [];
process.on('unhandledRejection', (e) => { rechazos.push((e && e.stack ? e.stack.split('\n').slice(0, 2).join(' · ') : String(e))); });
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); } };
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
const B = (dia, hm) => Date.parse(`${dia}T${hm}:00-05:00`);

const ENC = { activo: true, cierre: 1260, noche: 120, enBase: true };
const APA = { activo: false, cierre: 1260, noche: 120, enBase: true };
const MSG_BASE = 'Los traslados al aeropuerto para ese día cerraron el domingo 13 a las 9:00 p. m. Si es urgente, escríbele a Coordinación.';
const MSG_BASE_0197 = 'Los pedidos para ese día cerraron el domingo 13 a las 9:00 p. m. Si es urgente, escríbele a Coordinación.';   // la base antes de 0198

// El reloj de la ventana: new Date() y Date.now() dan la hora simulada.
function reloj(w, ms) {
  w.__ahora = ms;
  w.eval(`(() => { const R = Date; class D extends R { constructor(...a) { if (a.length === 0) super(window.__ahora); else super(...a); } static now() { return window.__ahora; } } window.Date = D; })()`);
}

async function boot(ahoraMs, cierre) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  reloj(w, ahoraMs);
  const errors = [];
  w.console.error = (...a) => { errors.push(a.map(x => (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.RENDIO_CONFIG = {}; w.toast = (m) => { toasts.push(m); }; w.L = undefined;
  const toasts = [];
  w.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const mundo = { cierre: { ...cierre }, lecturas: 0, insertar: null };
  // Supabase de mentira: nada responde salvo lo que la prueba ponga.
  const tabla = () => {
    const ch = new Proxy({}, { get: (_, k) => {
      if (k === 'then') return (a, b) => Promise.resolve({ data: [], error: null }).then(a, b);
      if (k === 'single' || k === 'maybeSingle') return () => Promise.resolve({ data: null, error: null });
      return () => ch;
    } });
    return ch;
  };
  w.sb = { rpc: async () => ({ data: null, error: null }), from: () => tabla(), auth: { getSession: async () => ({ data: { session: { user: { id: 'uid-nina' } } } }) } };
  w.state = { settings: {} };
  w.localStorage.setItem('rendio.aux.rx', '1');
  w.localStorage.setItem('rendio.aux.onboarded', '1');
  for (const f of ['api.js', 'api-aux.js', 'api-cobro.js', 'aux-rx-ui.js', 'aux-shell.js', 'aux-residencias.js', 'aux-privado.js', 'aux-presentacion.js',
    'aux-rx-inicio.js', 'aux-rx-viajes.js', 'aux-rx-avisos.js', 'aux-rx-perfil.js', 'aux-rx-pagos.js', 'aux-cierre.js', 'aux-rx-pedir.js', 'aux-rx-vuelo.js', 'auxiliar.js']) {
    try { w.eval(read(f)); } catch (e) { errors.push(f + ': ' + e.message); }
  }
  try { w.AuxPresentacion && w.AuxPresentacion.markOnboarded && w.AuxPresentacion.markOnboarded(); } catch (_) { /* */ }
  w.eval(FIX);
  const E = w.AuxEscenarios, A = w.Auxiliar;
  // Los escenarios dejan un ApiCobro de mentira: aquí se usa el REAL para que los
  // errores de la base se reconozcan como en la app (igual que la prueba de 0196).
  const REAL = { C: { ...w.ApiCobro }, summary: w.AuxPagos.summary, paused: w.AuxPagos.paused };
  const d = E.montar('historial');
  Object.assign(w.ApiCobro, REAL.C); w.AuxPagos.summary = REAL.summary; w.AuxPagos.paused = REAL.paused;
  // La configuración del cierre la da la prueba (la lectura real se mira aparte, abajo).
  w.Api.getRequestClose = async () => { mundo.lecturas++; return mundo.cierre ? { ...mundo.cierre } : null; };
  await A.init(d.profile).catch((e) => errors.push('init: ' + e.message));
  await wait(60);
  const ui = () => w.document.getElementById('auxiliar-ui');
  const hoja = () => { const h = w.document.querySelector('.rx-sh h3'); return h ? txt(h) : null; };
  return { w, A, errors, toasts, mundo, ui, hoja, d };
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── La cuenta (la misma de la base) ──');
{
  const b = await boot(B('2026-12-13', '21:30'), ENC);
  const C = b.w.AuxCierre;
  const cierre = (dia, hm) => new Date(C.cierreDe(B(dia, hm))).toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 16);
  t('la app leyó la configuración al entrar', b.mundo.lecturas >= 1 && C.cfg().activo === true && C.cfg().cierre === 1260);
  t('lunes 5:00 a. m. cierra el domingo 9:00 p. m.', cierre('2026-12-14', '05:00') === '2026-12-13 21:00', cierre('2026-12-14', '05:00'));
  t('la madrugada del martes (0:30) es del lunes: cierra el domingo 9:00 p. m.', cierre('2026-12-15', '00:30') === '2026-12-13 21:00', cierre('2026-12-15', '00:30'));
  t('el martes 2:00 a. m. ya es del martes: cierra el lunes 9:00 p. m.', cierre('2026-12-15', '02:00') === '2026-12-14 21:00', cierre('2026-12-15', '02:00'));
  const est = (date, time, ahora) => C.estado({ date, time }, ahora);
  t('8:30 p. m.: mañana 5:00 abierto', est('2026-12-14', '05:00', B('2026-12-13', '20:30')) === null);
  t('9:00 p. m. en punto: mañana ya cerrado', !!est('2026-12-14', '05:00', B('2026-12-13', '21:00')));
  t('8:59 p. m.: todavía abierto', est('2026-12-14', '05:00', B('2026-12-13', '20:59')) === null);
  t('9:30 p. m.: martes 1:30 a. m. cerrado, 2:00 a. m. abierto', !!est('2026-12-15', '01:30', B('2026-12-13', '21:30')) && est('2026-12-15', '02:00', B('2026-12-13', '21:30')) === null);
  t('hoy siempre está cerrado (cerró anoche)', !!est('2026-12-13', '23:00', B('2026-12-13', '10:00')));
  t('texto de mañana', est('2026-12-14', '05:00', B('2026-12-13', '21:30')).texto === 'Los traslados al aeropuerto para mañana cerraron hoy a las 9:00 p. m. Si es urgente, escríbele a Coordinación.', est('2026-12-14', '05:00', B('2026-12-13', '21:30')).texto);
  t('texto de hoy', est('2026-12-13', '23:00', B('2026-12-13', '10:00')).texto === 'Los traslados al aeropuerto para hoy cerraron ayer a las 9:00 p. m. Si es urgente, escríbele a Coordinación.', est('2026-12-13', '23:00', B('2026-12-13', '10:00')).texto);
  t('texto de la madrugada', est('2026-12-15', '01:00', B('2026-12-13', '21:30')).texto === 'La madrugada del martes 15 (antes de las 2:00 a. m.) hace parte de la noche del lunes 14, y esos traslados al aeropuerto cerraron hoy a las 9:00 p. m. Si es urgente, escríbele a Coordinación.', est('2026-12-15', '01:00', B('2026-12-13', '21:30')).texto);
  t('día entero cerrado sin hora (mañana, después del cierre)', !!C.estado({ date: '2026-12-14' }, B('2026-12-13', '21:30')));
  t('día con horas abiertas sin hora: no se dice nada (martes)', C.estado({ date: '2026-12-15' }, B('2026-12-13', '21:30')) === null);
  t('primer día abierto: antes del cierre mañana, después pasado mañana', C.primerDia(B('2026-12-13', '20:30')) === '2026-12-14' && C.primerDia(B('2026-12-13', '21:30')) === '2026-12-15');
  t('reconoce el error de la base', C.esError({ code: 'RB403' }) && C.esError({ hint: 'request_closed' }) && C.esError({ message: MSG_BASE }) && C.esError({ message: MSG_BASE_0197 })
    && C.esError({ message: 'Ese día ya cerró los traslados al aeropuerto (el domingo 13 a las 9:00 p. m.): no puedes pasar el tuyo para allá. Si es urgente, escríbele a Coordinación.' })
    && C.esError({ message: 'Ese día ya cerró pedidos (el domingo 13 a las 9:00 p. m.): no puedes pasar tu traslado para allá. Si es urgente, escríbele a Coordinación.' })
    && !C.esError({ code: 'RB402', hint: 'billing_paused', message: 'Tus reservas están pausadas' }) && !C.esError(null));
  // 0198: el cierre es solo para las salidas.
  const estL = (date, time, ahora) => C.estado({ date, time, type: 'lle' }, ahora);
  t('LLEGADA: mañana 5:00 a. m. después del cierre: abierta', estL('2026-12-14', '05:00', B('2026-12-13', '21:30')) === null);
  t('LLEGADA: hoy 11:00 p. m.: abierta', estL('2026-12-13', '23:00', B('2026-12-13', '10:00')) === null);
  t('LLEGADA: la madrugada del martes 1:00 a. m.: abierta', estL('2026-12-15', '01:00', B('2026-12-13', '21:30')) === null);
  t('LLEGADA: el día entero sin hora: abierto', C.estado({ date: '2026-12-14', type: 'lle' }, B('2026-12-13', '21:30')) === null);
  t('LLEGADA: no hay «primer día abierto» que correr', C.primerDia(B('2026-12-13', '21:30'), { type: 'lle' }) === null);
  t('SALIDA dicha con su tipo: igual de cerrada que sin tipo', !!C.estado({ date: '2026-12-14', time: '05:00', type: 'sal' }, B('2026-12-13', '21:30'))
    && C.primerDia(B('2026-12-13', '21:30'), { type: 'sal' }) === '2026-12-15');
  C.set({ activo: true, cierre: 1230, noche: 120 });
  t('con el cierre a las 8:30, a las 8:40 mañana está cerrado y lo dice', (C.estado({ date: '2026-12-14', time: '05:00' }, B('2026-12-13', '20:40')) || {}).texto === 'Los traslados al aeropuerto para mañana cerraron hoy a las 8:30 p. m. Si es urgente, escríbele a Coordinación.');
  C.set(APA);
  t('apagado: nada está cerrado y no hay «primer día»', C.estado({ date: '2026-12-13', time: '23:00' }, B('2026-12-13', '22:00')) === null && C.primerDia(B('2026-12-13', '22:00')) === null);
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── Apagado: el pedido de siempre (domingo 9:30 p. m.) ──');
{
  const b = await boot(B('2026-12-13', '21:30'), APA);
  const { A } = b;
  t('abre el pedido', A.newTrip() === true);
  await wait(40);
  t('arranca en mañana, como siempre', A.state.form.date === '2026-12-14', A.state.form.date);
  Object.assign(A.state.form, { type: 'sal', time: '05:00' });
  const h = A.timeHint();
  t('sin aviso de cierre', !h || h.level !== 'bad', h);
  A.state.form.date = '2026-12-13'; A.state.form.time = '23:30';
  t('hoy 11:30 p. m.: solo el aviso de poca anticipación, no se bloquea', (A.timeHint() || {}).level === 'warn', A.timeHint());
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── Encendido · domingo 8:30 p. m. ──');
{
  const b = await boot(B('2026-12-13', '20:30'), ENC);
  const { A } = b;
  t('abre el pedido', A.newTrip() === true);
  await wait(40);
  t('arranca en mañana', A.state.form.date === '2026-12-14', A.state.form.date);
  Object.assign(A.state.form, { type: 'sal', time: '05:00' });
  t('mañana 5:00 a. m.: sin bloqueo', (A.timeHint() || {}).level !== 'bad', A.timeHint());
  A.state.form.time = '';
  A.state.form.date = '2026-12-13';
  const h = A.timeHint();
  t('elige «Hoy» y, sin hora todavía, ya le dice que cerró', !!h && h.level === 'bad' && h.text === 'Los traslados al aeropuerto para hoy cerraron ayer a las 9:00 p. m. Si es urgente, escríbele a Coordinación.', h);
  A.goStep('vuelo'); await wait(40);
  t('…y en el paso de la fecha no puede continuar', A.ctaState().disabled === true, A.ctaState());
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── Encendido · domingo 9:30 p. m. ──');
{
  const b = await boot(B('2026-12-13', '21:30'), ENC);
  const { A, w } = b;
  t('abre el pedido', A.newTrip() === true);
  await wait(40);
  t('arranca en PASADO mañana (mañana ya cerró)', A.state.form.date === '2026-12-15', A.state.form.date);
  A.state.form.type = 'sal';
  A.goStep('vuelo'); await wait(60);
  const chips = [...b.ui().querySelectorAll('[data-ax="date"]')];
  t('el paso pinta los días', chips.length >= 3, chips.length);
  const man = chips.find((c) => c.getAttribute('data-iso') === '2026-12-14');
  man.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  await wait(60);
  t('toca «Mañana»: queda elegido', A.state.form.date === '2026-12-14');
  const nota = b.ui().querySelector('#ax-time-hints .rx-note.bad');
  t('…y el aviso rojo se PINTA en el paso, con el texto', !!nota && txt(nota) === 'Los traslados al aeropuerto para mañana cerraron hoy a las 9:00 p. m. Si es urgente, escríbele a Coordinación.', txt(b.ui().querySelector('#ax-time-hints')));
  t('…y no puede continuar', A.ctaState().disabled === true);
  Object.assign(A.state.form, { date: '2026-12-15', time: '01:00' });
  t('martes 1:00 a. m.: cerrado, con el texto de la madrugada', (A.timeHint() || {}).level === 'bad' && /^La madrugada del martes 15 \(antes de las 2:00 a\. m\.\) hace parte de la noche del lunes 14/.test(A.timeHint().text), A.timeHint());
  Object.assign(A.state.form, { date: '2026-12-15', time: '06:00' });
  t('martes 6:00 a. m.: abierto', (A.timeHint() || {}).level !== 'bad', A.timeHint());
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── Encendido · domingo 9:30 p. m. · LLEGADA (0198: se pide a cualquier hora) ──');
{
  const b = await boot(B('2026-12-13', '21:30'), ENC);
  const { A, w } = b;
  const toca = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const tipo = (x) => b.ui().querySelector(`[data-ax="type"][data-type="${x}"]`);
  t('abre el pedido', A.newTrip() === true);
  await wait(40);
  t('sin tipo todavía arranca en pasado mañana (como salida)', A.state.form.date === '2026-12-15', A.state.form.date);
  t('el paso 1 pinta las dos opciones', !!tipo('sal') && !!tipo('lle'));
  toca(tipo('lle'));
  t('toca «Aeropuerto → Casa»: la fecha vuelve a MAÑANA', A.state.form.type === 'lle' && A.state.form.date === '2026-12-14', A.state.form.date);
  await wait(420);   // el paso 1 avanza solo
  t('pasa al paso del vuelo', !!b.ui().querySelector('[data-ax="date"]'));
  t('mañana, sin hora: sin aviso rojo', !b.ui().querySelector('#ax-time-hints .rx-note.bad'), txt(b.ui().querySelector('#ax-time-hints')));
  A.state.form.time = '16:15';
  t('mañana 4:15 p. m.: sin bloqueo', (A.timeHint() || {}).level !== 'bad', A.timeHint());
  const hoyChip = [...b.ui().querySelectorAll('[data-ax="date"]')].find((c) => c.getAttribute('data-iso') === '2026-12-13');
  t('«Hoy» está entre los días', !!hoyChip);
  A.state.form.time = '';
  toca(hoyChip); await wait(60);
  t('toca «Hoy»: queda elegido y sin aviso rojo', A.state.form.date === '2026-12-13' && !b.ui().querySelector('#ax-time-hints .rx-note.bad'), txt(b.ui().querySelector('#ax-time-hints')));
  A.state.form.time = '23:40';
  t('hoy 11:40 p. m.: no se bloquea (a lo sumo el aviso de poca anticipación)', (A.timeHint() || {}).level !== 'bad', A.timeHint());
  Object.assign(A.state.form, { date: '2026-12-14', time: '01:00' });
  t('la madrugada 1:00 a. m.: no se bloquea', (A.timeHint() || {}).level !== 'bad', A.timeHint());
  t('…y la misma hora como SALIDA sí', (A.leadCheck({ ...A.state.form, type: 'sal' }) || {}).level === 'bad');
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── Encendido · domingo 9:30 p. m. · cambiar de tipo en el paso 1 ──');
{
  const b = await boot(B('2026-12-13', '21:30'), ENC);
  const { A, w } = b;
  const toca = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const tipo = (x) => b.ui().querySelector(`[data-ax="type"][data-type="${x}"]`);
  A.newTrip(); await wait(40);
  toca(tipo('lle'));
  t('llegada: mañana', A.state.form.date === '2026-12-14', A.state.form.date);
  A.goStep('tipo'); await wait(60);
  toca(tipo('sal'));
  t('la cambia a «Casa → Aeropuerto» sin haber tocado la fecha: pasa a pasado mañana', A.state.form.type === 'sal' && A.state.form.date === '2026-12-15', A.state.form.date);
  await wait(420);
  const man = [...b.ui().querySelectorAll('[data-ax="date"]')].find((c) => c.getAttribute('data-iso') === '2026-12-14');
  toca(man); await wait(60);
  t('elige «Mañana» ella misma: aviso rojo del traslado al aeropuerto', txt(b.ui().querySelector('#ax-time-hints .rx-note.bad')) === 'Los traslados al aeropuerto para mañana cerraron hoy a las 9:00 p. m. Si es urgente, escríbele a Coordinación.', txt(b.ui().querySelector('#ax-time-hints')));
  t('…y no puede continuar', A.ctaState().disabled === true);
  A.goStep('tipo'); await wait(60);
  toca(tipo('lle'));
  t('vuelve a «Aeropuerto → Casa»: la fecha que ELLA eligió se respeta (mañana)', A.state.form.date === '2026-12-14', A.state.form.date);
  await wait(420);
  t('…y ya sin aviso rojo', !b.ui().querySelector('#ax-time-hints .rx-note.bad'), txt(b.ui().querySelector('#ax-time-hints')));
  A.goStep('tipo'); await wait(60);
  toca(tipo('sal'));
  t('y si vuelve a salida, su fecha tampoco se le corre sola', A.state.form.date === '2026-12-14', A.state.form.date);
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── Apagado · LLEGADA: igual que siempre ──');
{
  const b = await boot(B('2026-12-13', '21:30'), APA);
  const { A, w } = b;
  A.newTrip(); await wait(40);
  b.ui().querySelector('[data-ax="type"][data-type="lle"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  t('apagado: la llegada arranca en mañana', A.state.form.date === '2026-12-14', A.state.form.date);
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── La base frena aunque la pantalla no supiera (lo encendieron con la app abierta) ──');
{
  const b = await boot(B('2026-12-13', '21:30'), APA);
  const { A, w } = b;
  A.newTrip(); await wait(40);
  Object.assign(A.state.form, { type: 'sal', time: '05:00', address: 'El Olivar', lat: 6.15, lng: -75.37, locConfirmed: true });
  t('la pantalla no ve cierre (está apagado para ella)', (A.timeHint() || {}).level !== 'bad');
  const antes = b.mundo.lecturas;
  b.mundo.cierre = { ...ENC };
  w.Api.createReservation = async () => { throw { code: 'RB403', hint: 'request_closed', message: MSG_BASE }; };
  await A.submit({ primed: true }); await wait(80);
  t('sale la hoja «Los traslados al aeropuerto de ese día ya cerraron»', b.hoja() === 'Los traslados al aeropuerto de ese día ya cerraron', b.hoja());
  const sh = w.document.querySelector('.rx-sh');
  t('…con el texto de la base', !!sh && txt(sh.querySelector('p')) === MSG_BASE, sh && txt(sh));
  t('…y sin «Intentar otra vez» (no es un fallo de red)', !!sh && !sh.querySelector('[data-pl-save]') && txt(sh.querySelector('.rx-btn.pri')) === 'Entendido');
  t('vuelve a Inicio', A.state.view === 'home');
  t('y relee la configuración', b.mundo.lecturas > antes);
  await wait(40);
  t('…ahora la pantalla ya sabe que está encendido', w.AuxCierre.cfg().activo === true);
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── Api: leer y guardar (la Api real contra una base de mentira que contesta como PostgREST) ──');
{
  async function api(respuesta) {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
    const w = dom.window;
    const cambios = [];
    w.RENDIO_CONFIG = {};
    w.sb = { from: () => {
      let upd = null;
      const ch = new Proxy({}, { get: (_, k) => {
        if (k === 'update') return (o) => { upd = o; cambios.push(o); return ch; };
        if (k === 'maybeSingle' || k === 'single') return () => Promise.resolve(upd ? { data: {}, error: null } : respuesta);
        if (k === 'then') return (a, b2) => Promise.resolve(upd ? { data: {}, error: null } : respuesta).then(a, b2);
        return () => ch;
      } });
      return ch;
    }, rpc: async () => ({ data: null, error: null }), auth: { getSession: async () => ({ data: { session: null } }) } };
    w.eval(read('api.js'));
    return { w, cambios };
  }
  {
    const { w } = await api({ data: { crew_request_close_enabled: true, crew_request_close_min: 1230, route_night_cutoff_min: 120 }, error: null });
    const r = await w.Api.getRequestClose();
    t('getRequestClose con la 0197: encendido, 8:30 p. m.', JSON.stringify(r) === JSON.stringify({ activo: true, cierre: 1230, noche: 120, enBase: true }), r);
  }
  {
    const { w } = await api({ data: null, error: { code: '42703', message: 'column app_settings.crew_request_close_enabled does not exist' } });
    const r = await w.Api.getRequestClose();
    t('…con una base SIN la 0197: apagado y «no está en la base»', !!r && r.activo === false && r.enBase === false, r);
  }
  {
    const { w } = await api({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' } });
    const r = await w.Api.getRequestClose();
    t('…si falla la red: null (la app se queda con lo que tenía)', r === null, r);
  }
  {
    const { w, cambios } = await api({ data: {}, error: null });
    await w.Api.saveSettings({ crew_request_close_enabled: true, crew_request_close_min: 1230 });
    const mio = cambios.find((c) => Object.prototype.hasOwnProperty.call(c, 'crew_request_close_enabled'));
    t('saveSettings manda el interruptor y la hora, juntos y aparte de lo demás', !!mio && JSON.stringify(mio) === JSON.stringify({ crew_request_close_enabled: true, crew_request_close_min: 1230 }), mio);
    cambios.length = 0;
    await w.Api.saveSettings({ aux_wait_minutes: 5 });
    t('…y si Ajustes no los manda (campos apagados), no los toca', !cambios.some((c) => 'crew_request_close_enabled' in c || 'crew_request_close_min' in c));
  }
}

console.log('\n── Ajustes: los dos campos ──');
{
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', url: 'http://localhost/' });
  const d = dom.window.document;
  const on = d.getElementById('setting-aux-close-on'), hora = d.getElementById('setting-aux-close');
  t('existen el interruptor y la hora', !!on && on.type === 'checkbox' && !!hora && hora.type === 'time');
  const sec = on && on.closest('details.set-sec');
  t('están en la sección de traslados y entran al botón de guardar', !!sec && /setting-aux-close-on,setting-aux-close/.test(sec.getAttribute('data-secval') || ''));
  t('quedan junto al corte del Excel', !!sec && !!sec.querySelector('#setting-aux-cutoff'));
}

console.log(`\n${bad ? '✗' : '✓'} ${ok} bien, ${bad} mal${rechazos.length ? ' · rechazos sin atender: ' + rechazos.length : ''}`);
if (rechazos.length) rechazos.slice(0, 5).forEach((r) => console.log('   · ' + r));
process.exit(bad || rechazos.length ? 1 : 0);
