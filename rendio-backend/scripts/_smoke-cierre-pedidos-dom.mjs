// 0197 + 0198 + 0199 · Cierre de pedidos (9:00 p. m., solo salidas, la madrugada el día anterior) — prueba jsdom de la app del tripulante y de Ajustes.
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
//   · 0199: con la columna crew_request_close_night_min una presentación antes de las 2:00 a. m. cierra
//     el día de calendario anterior a esa hora (2:00 p. m.); de las 2:00 en adelante sin cambio; la llegada
//     nunca; el texto del aviso; la fecha por omisión. SIN la columna (ausente o nula) rige la regla de antes,
//     y una base con la 0197 pero sin la 0199 NO queda como «sin cierre»; Ajustes pinta, apaga y guarda el
//     campo nuevo.
//
// LO QUE NO CUBRE: jsdom no hace layout (cómo se ve se mira en el navegador); la base
// real (el freno al insertar y al cambiar la hora es _verify-0197-pglite.mjs); el
// aviso previo de «Cambiar vuelo» (aux-rx-vuelo.js: ahí manda la base); las notificaciones.
//
//   cd rendio-backend && node scripts/_smoke-cierre-pedidos-dom.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// fileURLToPath y no .pathname: en Windows .pathname da «/C:/…» y readFileSync lo parte.
const APP = fileURLToPath(new URL('../../rendio-turnos/', import.meta.url));
const read = (f) => readFileSync(APP + f, 'utf8');
const FIX = readFileSync(new URL('./fixtures/aux-escenarios.js', import.meta.url), 'utf8');
let ok = 0, bad = 0;
const rechazos = [];
process.on('unhandledRejection', (e) => { rechazos.push((e && e.stack ? e.stack.split('\n').slice(0, 2).join(' · ') : String(e))); });
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); } };
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
const B = (dia, hm) => Date.parse(`${dia}T${hm}:00-05:00`);

// ENC y APA no traen `madrugada`: es una base SIN la 0199 (la regla de antes). ENC99 es la base con la 0199.
const ENC = { activo: true, cierre: 1260, noche: 120, enBase: true };
const APA = { activo: false, cierre: 1260, noche: 120, enBase: true };
const ENC99 = { ...ENC, madrugada: 840, madrugadaEnBase: true };
const TXT_MAD = 'Las presentaciones antes de las 2:00 a. m. del miércoles 16 se pedían hasta el martes 15 a las 2:00 p. m. Si es urgente, escríbele a Coordinación.';
const TXT_MAD_VIEJO = 'La madrugada del miércoles 16 (antes de las 2:00 a. m.) hace parte de la noche del martes 15, y esos traslados al aeropuerto cerraron ayer a las 9:00 p. m. Si es urgente, escríbele a Coordinación.';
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

console.log('\n── 0199 · La madrugada cierra el día anterior de calendario (base CON la columna) ──');
{
  const b = await boot(B('2026-12-15', '07:45'), ENC99);
  const C = b.w.AuxCierre;
  const cierre = (dia, hm) => new Date(C.cierreDe(B(dia, hm))).toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 16);
  const est = (date, time, ahora, type) => C.estado({ date, time, type }, ahora);
  t('la app leyó la columna: 840 (2:00 p. m.)', C.cfg().madrugada === 840 && C.cfg().activo === true, C.cfg());
  t('miércoles 0:30 cierra el martes 15 a las 2:00 p. m. (antes: lunes 14, 9:00 p. m.)', cierre('2026-12-16', '00:30') === '2026-12-15 14:00', cierre('2026-12-16', '00:30'));
  t('miércoles 0:00 cierra el martes 15 a las 2:00 p. m.', cierre('2026-12-16', '00:00') === '2026-12-15 14:00', cierre('2026-12-16', '00:00'));
  t('miércoles 1:59 cierra el martes 15 a las 2:00 p. m.', cierre('2026-12-16', '01:59') === '2026-12-15 14:00', cierre('2026-12-16', '01:59'));
  t('miércoles 2:00 SIN CAMBIO: el martes 15 a las 9:00 p. m.', cierre('2026-12-16', '02:00') === '2026-12-15 21:00', cierre('2026-12-16', '02:00'));
  t('miércoles 5:00 y 23:30 sin cambio (martes 9:00 p. m. / martes 9:00 p. m. del día anterior)', cierre('2026-12-16', '05:00') === '2026-12-15 21:00' && cierre('2026-12-16', '23:30') === '2026-12-15 21:00');
  t('el caso del 15-dic: martes 7:45 a. m. la presentación del miércoles 0:30 YA se puede pedir', est('2026-12-16', '00:30', B('2026-12-15', '07:45')) === null);
  t('martes 1:59 p. m.: la del miércoles 0:30 y la de 1:59 siguen abiertas', est('2026-12-16', '00:30', B('2026-12-15', '13:59')) === null && est('2026-12-16', '01:59', B('2026-12-15', '13:59')) === null);
  t('martes 2:00 p. m. en punto: las dos cerradas', !!est('2026-12-16', '00:30', B('2026-12-15', '14:00')) && !!est('2026-12-16', '01:59', B('2026-12-15', '14:00')));
  t('texto (0:30): el del ejemplo, con el día y la hora', (est('2026-12-16', '00:30', B('2026-12-15', '14:30')) || {}).texto === TXT_MAD, (est('2026-12-16', '00:30', B('2026-12-15', '14:30')) || {}).texto);
  t('texto (1:59): el mismo', (est('2026-12-16', '01:59', B('2026-12-15', '20:00')) || {}).texto === TXT_MAD);
  t('texto: sigue diciendo «el martes 15» aunque se lea el miércoles (no «ayer»)', (est('2026-12-16', '00:30', B('2026-12-16', '03:00')) || {}).texto === TXT_MAD);
  t('el estado trae el cierre en ms (martes 2:00 p. m.)', (est('2026-12-16', '00:30', B('2026-12-15', '14:30')) || {}).cierre === B('2026-12-15', '14:00'));
  t('martes 2:30 p. m.: miércoles 2:00 a. m. y 5:00 a. m. siguen ABIERTOS (cierran a las 9:00 p. m.)', est('2026-12-16', '02:00', B('2026-12-15', '14:30')) === null && est('2026-12-16', '05:00', B('2026-12-15', '14:30')) === null);
  t('martes 9:00 p. m.: el miércoles 2:00 a. m. cierra con el texto de siempre (no el de la madrugada)', (est('2026-12-16', '02:00', B('2026-12-15', '21:00')) || {}).texto === 'Los traslados al aeropuerto para mañana cerraron hoy a las 9:00 p. m. Si es urgente, escríbele a Coordinación.');
  t('LLEGADA: la madrugada nunca está cerrada', est('2026-12-16', '00:30', B('2026-12-15', '20:00'), 'lle') === null && est('2026-12-16', '00:30', B('2026-12-16', '03:00'), 'lle') === null);
  t('día entero sin hora: martes 2:30 p. m. aún no está cerrado (la mañana cierra a las 9:00 p. m.); a las 9:00 p. m. sí', C.estado({ date: '2026-12-16' }, B('2026-12-15', '14:30')) === null && !!C.estado({ date: '2026-12-16' }, B('2026-12-15', '21:00')));
  t('primer día abierto (fecha por omisión): martes 2:30 p. m. → mañana; 9:30 p. m. → jueves 17', C.primerDia(B('2026-12-15', '14:30')) === '2026-12-16' && C.primerDia(B('2026-12-15', '21:30')) === '2026-12-17');
  t('el error de la base con la hora nueva se reconoce', C.esError({ code: 'RB403', hint: 'request_closed', message: 'Los traslados al aeropuerto para ese día cerraron el martes 15 a las 2:00 p. m. Si es urgente, escríbele a Coordinación.' })
    && C.esError({ message: 'Los traslados al aeropuerto para ese día cerraron el martes 15 a las 2:00 p. m. Si es urgente, escríbele a Coordinación.' }));
  // La hora de la madrugada más tarde que el cierre (el jefe la puede mover).
  C.set({ ...ENC99, madrugada: 1320 });
  t('madrugada a las 10:00 p. m. y cierre a las 9:00: el día entero cierra cuando cierran las dos (10:00 p. m.)', C.estado({ date: '2026-12-16' }, B('2026-12-15', '21:30')) === null && !!C.estado({ date: '2026-12-16' }, B('2026-12-15', '22:00')));
  t('…y a las 9:30 p. m. «mañana» sigue siendo el primer día abierto', C.primerDia(B('2026-12-15', '21:30')) === '2026-12-16');
  t('…a las 9:30 p. m. la de 0:30 sigue abierta y la de 2:00 a. m. ya cerró', est('2026-12-16', '00:30', B('2026-12-15', '21:30')) === null && !!est('2026-12-16', '02:00', B('2026-12-15', '21:30')));
  C.set({ ...ENC99, madrugada: 0 });
  t('madrugada a las 12:00 a. m. (0 es válido): cierra el martes 15 a las 0:00', cierre('2026-12-16', '00:30') === '2026-12-15 00:00', cierre('2026-12-16', '00:30'));
  C.set({ ...ENC99, noche: 180 });
  t('corte de la madrugada a las 3:00 a. m.: 2:30 a. m. entra en la franja y el texto dice 3:00 a. m.', cierre('2026-12-16', '02:30') === '2026-12-15 14:00' && (est('2026-12-16', '02:30', B('2026-12-15', '15:00')) || {}).texto === 'Las presentaciones antes de las 3:00 a. m. del miércoles 16 se pedían hasta el martes 15 a las 2:00 p. m. Si es urgente, escríbele a Coordinación.');
  C.set({ ...ENC99, noche: 0 });
  t('corte de la madrugada en 0: no hay franja, rige la cuenta de siempre', cierre('2026-12-16', '00:30') === '2026-12-15 21:00', cierre('2026-12-16', '00:30'));
  C.set({ ...APA, madrugada: 840, madrugadaEnBase: true });
  t('cierre apagado: nada cierra, ni la madrugada', C.estado({ date: '2026-12-16', time: '00:30' }, B('2026-12-15', '20:00')) === null && C.primerDia(B('2026-12-15', '20:00')) === null);
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── 0199 · Base SIN la columna (ausente o nula): la regla de hoy ──');
{
  const b = await boot(B('2026-12-15', '07:45'), ENC);
  const C = b.w.AuxCierre;
  const cierre = (dia, hm) => new Date(C.cierreDe(B(dia, hm))).toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 16);
  const est = (date, time, ahora, type) => C.estado({ date, time, type }, ahora);
  t('la configuración queda con madrugada null', C.cfg().madrugada === null, C.cfg());
  t('miércoles 0:30 cierra el LUNES 14 a las 9:00 p. m. (lo que esa base va a aplicar)', cierre('2026-12-16', '00:30') === '2026-12-14 21:00', cierre('2026-12-16', '00:30'));
  t('miércoles 1:59 igual; 2:00 el martes 9:00 p. m.', cierre('2026-12-16', '01:59') === '2026-12-14 21:00' && cierre('2026-12-16', '02:00') === '2026-12-15 21:00');
  t('martes 7:45 a. m.: la del miércoles 0:30 sale CERRADA con el texto de hoy (no se deja llenar lo que la base rechaza)', (est('2026-12-16', '00:30', B('2026-12-15', '07:45')) || {}).texto === TXT_MAD_VIEJO, (est('2026-12-16', '00:30', B('2026-12-15', '07:45')) || {}).texto);
  t('LLEGADA: abierta', est('2026-12-16', '00:30', B('2026-12-15', '07:45'), 'lle') === null);
  t('primer día abierto: como siempre (martes 2:30 p. m. → mañana; 9:30 p. m. → jueves 17)', C.primerDia(B('2026-12-15', '14:30')) === '2026-12-16' && C.primerDia(B('2026-12-15', '21:30')) === '2026-12-17');
  t('día entero sin hora: como siempre (cierra a las 9:00 p. m.)', C.estado({ date: '2026-12-16' }, B('2026-12-15', '20:59')) === null && !!C.estado({ date: '2026-12-16' }, B('2026-12-15', '21:00')));
  for (const [nombre, v] of [['nula', null], ['ausente', undefined], ['vacía', ''], ['rara', 'x'], ['NaN', NaN]]) {
    C.set({ ...ENC, madrugada: v });
    t('madrugada ' + nombre + ' → regla de hoy', C.cfg().madrugada === null && cierre('2026-12-16', '00:30') === '2026-12-14 21:00', C.cfg());
  }
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3));
}

console.log('\n── 0199 · El pedido en pantalla: con la columna y sin ella ──');
{
  // Con la columna, martes 1:30 p. m.: la presentación del miércoles 0:30 se puede pedir.
  const b1 = await boot(B('2026-12-15', '13:30'), ENC99);
  const A1 = b1.A;
  t('abre el pedido', A1.newTrip() === true);
  await wait(40);
  t('arranca en mañana (miércoles 16)', A1.state.form.date === '2026-12-16', A1.state.form.date);
  Object.assign(A1.state.form, { type: 'sal', date: '2026-12-16', time: '00:30' });
  t('miércoles 0:30: sin bloqueo', (A1.timeHint() || {}).level !== 'bad', A1.timeHint());
  Object.assign(A1.state.form, { time: '01:59' });
  t('miércoles 1:59: sin bloqueo', (A1.timeHint() || {}).level !== 'bad', A1.timeHint());
  t('sin errores de consola', b1.errors.length === 0, b1.errors.slice(0, 3));
  // Con la columna, martes 2:30 p. m.: ya cerró.
  const b2 = await boot(B('2026-12-15', '14:30'), ENC99);
  const A2 = b2.A;
  A2.newTrip(); await wait(40);
  t('martes 2:30 p. m.: sigue arrancando en mañana (la mañana del miércoles sigue abierta)', A2.state.form.date === '2026-12-16', A2.state.form.date);
  Object.assign(A2.state.form, { type: 'sal', date: '2026-12-16', time: '00:30' });
  const h = A2.timeHint();
  t('miércoles 0:30: rojo, con el texto del ejemplo', !!h && h.level === 'bad' && h.text === TXT_MAD, h);
  Object.assign(A2.state.form, { time: '01:59' });
  t('miércoles 1:59: rojo, mismo texto', (A2.timeHint() || {}).text === TXT_MAD, A2.timeHint());
  Object.assign(A2.state.form, { time: '02:00' });
  t('miércoles 2:00 a. m.: sin cambio, abierto', (A2.timeHint() || {}).level !== 'bad', A2.timeHint());
  Object.assign(A2.state.form, { time: '00:30', type: 'lle' });
  t('LLEGADA a la misma hora: nunca cerrada', (A2.leadCheck({ ...A2.state.form }) || {}).level !== 'bad', A2.leadCheck({ ...A2.state.form }));
  Object.assign(A2.state.form, { time: '00:30', type: 'sal' });
  A2.goStep('vuelo'); await wait(60);
  t('en el paso de la fecha no puede continuar', A2.ctaState().disabled === true, A2.ctaState());
  t('sin errores de consola', b2.errors.length === 0, b2.errors.slice(0, 3));
  // Con la columna, martes 9:30 p. m.: la fecha por omisión pasa a jueves.
  const b3 = await boot(B('2026-12-15', '21:30'), ENC99);
  b3.A.newTrip(); await wait(40);
  t('martes 9:30 p. m.: arranca en el primer día abierto (jueves 17)', b3.A.state.form.date === '2026-12-17', b3.A.state.form.date);
  t('sin errores de consola', b3.errors.length === 0, b3.errors.slice(0, 3));
  // Sin la columna, martes 7:45 a. m.: el texto de hoy, no se deja llenar lo que la base rechaza.
  const b4 = await boot(B('2026-12-15', '07:45'), ENC);
  b4.A.newTrip(); await wait(40);
  Object.assign(b4.A.state.form, { type: 'sal', date: '2026-12-16', time: '00:30' });
  const h4 = b4.A.timeHint();
  t('sin la columna: miércoles 0:30 sale cerrado con el texto de hoy', !!h4 && h4.level === 'bad' && h4.text === TXT_MAD_VIEJO, h4);
  t('sin errores de consola', b4.errors.length === 0, b4.errors.slice(0, 3));
}

console.log('\n── Api: leer y guardar (la Api real contra una base de mentira que contesta como PostgREST) ──');
{
  async function api(respuesta) {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
    const w = dom.window;
    const cambios = [], selects = [];
    w.RENDIO_CONFIG = {};
    w.sb = { from: () => {
      let upd = null, sel = '';
      const resp = () => (typeof respuesta === 'function' ? respuesta(sel) : respuesta);
      const ch = new Proxy({}, { get: (_, k) => {
        if (k === 'update') return (o) => { upd = o; cambios.push(o); return ch; };
        if (k === 'select') return (cols) => { sel = String(cols); selects.push(sel); return ch; };
        if (k === 'maybeSingle' || k === 'single') return () => Promise.resolve(upd ? { data: {}, error: null } : resp());
        if (k === 'then') return (a, b2) => Promise.resolve(upd ? { data: {}, error: null } : resp()).then(a, b2);
        return () => ch;
      } });
      return ch;
    }, rpc: async () => ({ data: null, error: null }), auth: { getSession: async () => ({ data: { session: null } }) } };
    w.eval(read('api.js'));
    return { w, cambios, selects };
  }
  const SIN_COL = { code: '42703', message: 'column app_settings.crew_request_close_night_min does not exist' };
  {
    const { w, selects } = await api({ data: { crew_request_close_enabled: true, crew_request_close_min: 1230, route_night_cutoff_min: 120, crew_request_close_night_min: 840 }, error: null });
    const r = await w.Api.getRequestClose();
    t('getRequestClose con la 0199: encendido, 8:30 p. m., madrugada 2:00 p. m., en una sola ida', JSON.stringify(r) === JSON.stringify({ activo: true, cierre: 1230, noche: 120, madrugada: 840, enBase: true, madrugadaEnBase: true }) && selects.length === 1 && /crew_request_close_night_min/.test(selects[0]), { r, selects });
  }
  {
    // Base con la 0197 y SIN la 0199: pedir la columna nueva falla entera (42703); se repite sin ella y el cierre NO queda apagado.
    const { w, selects } = await api((cols) => (/night_min/.test(cols) ? { data: null, error: SIN_COL } : { data: { crew_request_close_enabled: true, crew_request_close_min: 1230, route_night_cutoff_min: 120 }, error: null }));
    const r = await w.Api.getRequestClose();
    t('getRequestClose con la 0197 y SIN la 0199: el cierre sigue ENCENDIDO, madrugada null, el campo nuevo apagado', JSON.stringify(r) === JSON.stringify({ activo: true, cierre: 1230, noche: 120, madrugada: null, enBase: true, madrugadaEnBase: false }), r);
    t('…repitiendo la lectura sin la columna nueva (2 idas, la segunda sin ella)', selects.length === 2 && /night_min/.test(selects[0]) && !/night_min/.test(selects[1]), selects);
  }
  {
    // Revisión r1, hallazgo 3: un 42703 que NO nombra la columna nueva también repite la lectura sin ella.
    const { w, selects } = await api((cols) => (/night_min/.test(cols) ? { data: null, error: { code: '42703', message: 'undefined column' } } : { data: { crew_request_close_enabled: true, crew_request_close_min: 1230, route_night_cutoff_min: 120 }, error: null }));
    const r = await w.Api.getRequestClose();
    t('42703 que NO nombra la columna: repite sin ella, el cierre sigue ENCENDIDO y rige la regla de hoy', !!r && r.activo === true && r.cierre === 1230 && r.madrugada === null && r.madrugadaEnBase === false && r.enBase === true && selects.length === 2 && !/night_min/.test(selects[1]), { r, selects });
  }
  {
    // Y si la segunda lectura también da 42703 (falta la 0197), sigue como antes: apagado.
    const { w, selects } = await api({ data: null, error: { code: '42703', message: 'column app_settings.crew_request_close_enabled does not exist' } });
    const r = await w.Api.getRequestClose();
    t('42703 en las dos lecturas (falta la 0197): apagado y campos apagados', !!r && r.activo === false && r.enBase === false && r.madrugadaEnBase === false && selects.length === 2, { r, selects });
  }
  {
    const { w } = await api({ data: { crew_request_close_enabled: true, crew_request_close_min: 1230, route_night_cutoff_min: 120, crew_request_close_night_min: null }, error: null });
    const r = await w.Api.getRequestClose();
    t('…con la columna pero nula: madrugada null (la regla de antes) y el campo apagado', !!r && r.activo === true && r.madrugada === null && r.madrugadaEnBase === false, r);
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
    t('…y si Ajustes no los manda (campos apagados), no los toca', !cambios.some((c) => 'crew_request_close_enabled' in c || 'crew_request_close_min' in c || 'crew_request_close_night_min' in c));
    cambios.length = 0;
    await w.Api.saveSettings({ crew_request_close_enabled: true, crew_request_close_min: 1260, crew_request_close_night_min: 840 });
    const todo = cambios.find((c) => Object.prototype.hasOwnProperty.call(c, 'crew_request_close_enabled'));
    t('0199: saveSettings manda la hora de la madrugada EN EL MISMO update que el interruptor y la hora', !!todo && JSON.stringify(todo) === JSON.stringify({ crew_request_close_enabled: true, crew_request_close_min: 1260, crew_request_close_night_min: 840 }), todo);
    cambios.length = 0;
    await w.Api.saveSettings({ crew_request_close_night_min: 900 });
    t('…y si solo viene la de la madrugada, viaja sola', cambios.some((c) => JSON.stringify(c) === JSON.stringify({ crew_request_close_night_min: 900 })), cambios);
    cambios.length = 0;
    await w.Api.saveSettings({ crew_request_close_enabled: true, crew_request_close_min: 1260 });
    t('…y sin la 0199 (campo apagado, no viene) el update no lleva la columna nueva', !cambios.some((c) => 'crew_request_close_night_min' in c));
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
  // 0199
  const noct = d.getElementById('setting-aux-close-night');
  t('0199: existe «Cierre de la madrugada (hora)», es una hora y está en la misma sección', !!noct && noct.type === 'time' && !!sec && sec.contains(noct) && /Cierre de la madrugada \(hora\)/.test(noct.parentElement.textContent));
  t('…y entra al botón de guardar', !!sec && /setting-aux-close,setting-aux-close-night,/.test(sec.getAttribute('data-secval') || ''));
  t('…con su nota de «falta la 0199» escondida', !!d.getElementById('setting-aux-close-night-off') && d.getElementById('setting-aux-close-night-off').hidden === true && /0199/.test(d.getElementById('setting-aux-close-night-off').textContent));
  t('…y su ayuda explica el día anterior y la hora, en lenguaje del jefe', /día anterior/.test(noct.parentElement.textContent) && /2:00 p\. m\./.test(noct.parentElement.textContent));
  t('la ayuda del cierre de pedidos ya no dice que la madrugada cuenta con el día anterior', !/cuenta con el día anterior/.test(hora.parentElement.textContent) && /propia hora de cierre/.test(hora.parentElement.textContent));
  t('…y la del corte del Excel sigue diciéndolo (esa cuenta no cambió)', /cuenta con el día anterior/.test(d.getElementById('setting-aux-cutoff').parentElement.textContent));
}

console.log('\n── Ajustes: pintar, apagar y guardar el campo nuevo (admin-calibracion.js real) ──');
{
  async function pantalla(cfgBase) {
    const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', url: 'http://localhost/' });
    const w = dom.window;
    w.RENDIO_CONFIG = {};
    const guardados = [];
    w.$ = (s) => w.document.querySelector(s);
    w.state = { settings: {} };
    w.toast = () => {};
    w.Api = { getRequestClose: async () => cfgBase };
    w.zonasRecargar = () => {}; w.setPrepararBloque = () => {}; w.setRepintarValores = () => {};
    w.setGuardarBloque = async (clave, cambios) => { guardados.push(cambios); };
    w.eval(read('admin-calibracion.js'));
    try { w.renderCalibracion(); } catch (_) { /* lo de más abajo (zonas, vehículos) no es de esta prueba */ }
    await wait(40);
    return { w, d: w.document, guardados };
  }
  {
    const { d, w, guardados } = await pantalla({ activo: true, cierre: 1260, noche: 120, madrugada: 900, enBase: true, madrugadaEnBase: true });
    const el = d.getElementById('setting-aux-close-night'), nota = d.getElementById('setting-aux-close-night-off');
    t('CON la 0199: el campo sale habilitado, con la hora de la base (3:00 p. m.) y sin nota', !el.disabled && el.value === '15:00' && nota.hidden === true, { dis: el.disabled, v: el.value, nota: nota.hidden });
    el.value = '14:30';
    await w.onSaveCalibracion();
    const g = guardados[0] || {};
    t('guardar manda crew_request_close_night_min (14:30 → 870) junto al interruptor y la hora', g.crew_request_close_night_min === 870 && g.crew_request_close_enabled === true && g.crew_request_close_min === 1260, g);
    guardados.length = 0;
    el.value = '23:59'; await w.onSaveCalibracion();
    t('tope: 23:59 → 1439', (guardados[0] || {}).crew_request_close_night_min === 1439, guardados[0]);
    guardados.length = 0;
    el.value = '00:00'; await w.onSaveCalibracion();
    t('0:00 es válido (0), no se pisa con un valor por omisión', (guardados[0] || {}).crew_request_close_night_min === 0, guardados[0]);
  }
  {
    const { d, w, guardados } = await pantalla({ activo: true, cierre: 1260, noche: 120, madrugada: null, enBase: true, madrugadaEnBase: false });
    const el = d.getElementById('setting-aux-close-night'), nota = d.getElementById('setting-aux-close-night-off');
    t('SIN la 0199: el campo sale DESHABILITADO con la nota', el.disabled === true && nota.hidden === false && el.value === '14:00', { dis: el.disabled, nota: nota.hidden, v: el.value });
    t('…y el cierre de pedidos sigue habilitado (esa base sí tiene la 0197)', d.getElementById('setting-aux-close').disabled === false && d.getElementById('setting-aux-close-on').checked === true);
    await w.onSaveCalibracion();
    const g = guardados[0] || {};
    t('…y guardar NO manda la columna nueva (pero sí lo del cierre)', !('crew_request_close_night_min' in g) && g.crew_request_close_min === 1260, g);
  }
  {
    const { d } = await pantalla(null);
    t('si la lectura falla (null): el campo queda deshabilitado, con su nota', d.getElementById('setting-aux-close-night').disabled === true && d.getElementById('setting-aux-close-night-off').hidden === false);
  }
}

console.log(`\n${bad ? '✗' : '✓'} ${ok} bien, ${bad} mal${rechazos.length ? ' · rechazos sin atender: ' + rechazos.length : ''}`);
if (rechazos.length) rechazos.slice(0, 5).forEach((r) => console.log('   · ' + r));
process.exit(bad || rechazos.length ? 1 : 0);
