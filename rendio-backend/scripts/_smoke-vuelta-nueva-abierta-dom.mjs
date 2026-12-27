// App del conductor (driver-rutas.js DE VERDAD): la vuelta que le ponen mientras tiene
// otra abierta aparece, y lo que va haciendo no se le mueve (caso del 24-dic). jsdom.
//
// NO cubre: el sonido, la push de verdad ni un teléfono.
//   cd rendio-backend && node scripts/_smoke-vuelta-nueva-abierta-dom.mjs
process.env.TZ = 'America/Bogota';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
const APP = process.env.APP_DIR || new URL('../../rendio-turnos/', import.meta.url).pathname, read = (f) => readFileSync(APP + f, 'utf8');
let ok = 0, bad = 0;
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d ? ' → ' + d : '')); } };
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms)), tx = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : '');
const NOW = Date.now(), iso = (m) => new Date(NOW + m * 60000).toISOString();
const hm = (m) => new Date(NOW + m * 60000).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false });
const dia = (m) => new Date(NOW + m * 60000).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const leg = (o) => Object.assign({ kind: 'pickup', lat: 6.15, lng: -75.37, addr: 'Casa', unit: '', flight: '', dl: '', phone: '', notes: '', bags: null, quiet: false, meetCode: '', meetingPoint: '', level: 'shared', privateStatus: null, stopStatus: 'pending', pickup: '', eta: '' }, o);
const APT = { kind: 'airport', name: 'Aeropuerto JMC', addr: 'Terminal', lat: 6.1715, lng: -75.427 };
const vuelta = (ra, m, g) => ({ type: 'sal', start: hm(m), startAt: iso(m), done: false, assignmentId: ra, day: dia(m), opDay: dia(0), legs: g.map((n) => leg({ name: n, reservationId: 'R-' + n, dl: hm(m + 60) })).concat([{ ...APT }]) });
const lle = (ra, m, g) => ({ type: 'lle', start: hm(m), startAt: iso(m), done: false, assignmentId: ra, day: dia(m), opDay: dia(0), legs: [{ ...APT }].concat(g.map((n) => leg({ kind: 'dropoff', name: n, reservationId: 'R-' + n }))) });

async function boot(lista) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' }), w = dom.window;
  const k = { w, LISTA: lista, errores: [], guardado: [], falla: false };
  w.console.error = (...x) => k.errores.push(x.map((y) => (y && y.stack) || String(y)).join(' ')); w.console.warn = () => {};
  w.addEventListener('error', (e) => k.errores.push(e.message));
  w.RENDIO_CONFIG = {}; w.toast = () => {}; w.L = undefined; w.fetch = async () => { throw new Error('sin red'); };
  w.escapeHtml = (s) => String(s == null ? '' : s); w.$ = (s) => w.document.querySelector(s); w.$$ = (s) => w.document.querySelectorAll(s);
  w.Element.prototype.scrollIntoView = function () {};
  const sw = new w.EventTarget(); Object.defineProperty(w.navigator, 'serviceWorker', { configurable: true, value: sw });
  k.llega = (d) => { const e = new w.Event('message'); e.data = d; sw.dispatchEvent(e); };
  w.state = { settings: { aux_wait_minutes: 5 }, profile: { id: 'pD', full_name: 'Conductor Prueba', role: 'driver' } };
  const g = (n) => async (...a) => { k.guardado.push([n, ...a]); return {}; };
  w.Api = { listMyVueltasForDriver: async () => { k.lecturas = (k.lecturas || 0) + 1; if (k.falla) throw new Error('sin señal'); return JSON.parse(JSON.stringify(k.LISTA.map((v, i) => ({ id: 'V' + (i + 1), ...v })))); },
    driverOpenRoutes: async () => [], getMyDriverProfileId: async () => 'DP1', countUnreadMessages: async (ids) => { k.ids = ids; return {}; }, sendDriverLocation: async () => {},
    listReservationMessages: async () => [], markReservationMessagesRead: async () => 0, sendReservationMessage: async () => ({}),
    driverSetStopStatus: g('estado'), driverBoardWithCode: g('abordo'), driverRouteStarted: async (ra) => { k.guardado.push(['ini', ra]); return true; }, driverMarkAirportArrival: g('apt'), driverNearStop: g('cerca'), driverAirportNoShow: g('no'), driverAirportUndo: g('deshacer') };
  for (const f of ['driver-disponibilidad.js', 'driver-tabs.js', 'aux-rx-ui.js', 'driver-rutas.js']) w.eval(read(f));
  k.root = () => w.document.getElementById('driver-ruta-root');
  k.capas = () => [...k.root().querySelectorAll('.rx-layer')].filter((x) => !x.classList.contains('out'));
  k.pantalla = () => { const l = k.capas(); return l.length ? tx(l[l.length - 1]) : 'MI DÍA: ' + tx(w.document.getElementById('rt-base')); };
  k.click = async (sel, ms = 60) => { const el = [...k.root().querySelectorAll(sel)].filter((x) => !x.closest('.out')).pop(); if (!el) return false; el.click(); await wait(ms); return true; };
  k.lee = async (ms = 70) => { w.document.dispatchEvent(new w.Event('visibilitychange')); await wait(ms); };
  k.fijo = () => w.document.querySelector('#rt-push-host .rx-push.fijo');
  k.globo = () => tx(w.document.getElementById('rt-toast-host'));
  k.termina = async () => { for (let i = 0; i < 12 && !/Vuelta completa/.test(k.pantalla()); i++) for (const s of ['arrive-force', 'board', 'nocode-ok', 'finish', 'arrive']) if (await k.click('[data-rt="' + s + '"]')) break; };
  await w.DriverRutas.open(w.state.profile); await wait(80);
  return k;
}
const laura = () => vuelta('ra-540', -6, ['Laura', 'Nora']), nueva = () => vuelta('ra-615', 29, ['Karoll', 'Wilson', 'Juliana']), tarde = () => vuelta('ra-845', 179, ['Carlos']);
const dice = (k, s) => new RegExp(s).test(k.pantalla());

console.log('\n1 · El caso del 24: se la ponen a mitad de otra');
{ const k = await boot([laura(), tarde()]);
  await k.click('[data-rt="start"]'); const antes = k.pantalla();
  k.LISTA = [laura(), nueva(), tarde()]; await k.lee();
  t('el aviso queda fijo arriba, con hora y gente', k.fijo() && /Vuelta nueva para ti/.test(tx(k.fijo())) && /Karoll, Wilson y Juliana/.test(tx(k.fijo())), tx(k.fijo()));
  t('la parada que va haciendo no se movió', k.pantalla() === antes, k.pantalla().slice(0, 160));
  await k.lee(); await k.lee(); await wait(200);
  t('sigue ahí en las lecturas siguientes (no se va solo)', !!k.fijo());
  await k.termina();
  t('«¡Vuelta completa!» anuncia la nueva, no la de más tarde', dice(k, hm(29)) && !dice(k, hm(179)), k.pantalla().slice(-220));
  const sel = k.capas().pop().querySelector('[data-rt="nextv"]'); t('y el botón lleva a la nueva', sel && k.w.document.querySelector('[data-rt="nextv"]').dataset.v === 'V2', sel && sel.dataset.v);
  await k.click('[data-rt="nextv"]'); t('al tocarlo abre la de Karoll', dice(k, 'Karoll'), k.pantalla().slice(0, 160));
  t('las 6 personas quedan cargadas para los sin leer', (k.ids || []).length === 6, (k.ids || []).length);
  t('sin errores', !k.errores.length, k.errores[0]); }

console.log('\n2 · La nueva va ANTES de la que está haciendo (cambian los números)');
{ const k = await boot([laura(), tarde()]);
  await k.click('[data-rt="start"]');
  k.LISTA = [vuelta('ra-antes', -40, ['Pía']), laura(), tarde()]; await k.lee();
  t('la que va haciendo pasa a V2 sin salirse', /V2/.test(k.pantalla()) && /Laura/.test(k.pantalla()), k.pantalla().slice(0, 120));
  t('todos sus botones apuntan a ella', [...k.capas().pop().querySelectorAll('[data-v]')].every((b) => b.dataset.v === 'V2'), [...k.capas().pop().querySelectorAll('[data-v]')].map((b) => b.dataset.v).join());
  k.guardado.length = 0; await k.click('[data-rt="arrive"]'); await k.click('[data-rt="arrive-force"]');
  t('«Llegué» se guarda para Laura y no para otra', k.guardado.some((g) => g[1] === 'R-Laura' && g[2] === 'at_pickup') && !k.guardado.some((g) => g[1] === 'R-Pía'), JSON.stringify(k.guardado));
  t('sin errores', !k.errores.length, k.errores[0]); }

console.log('\n3 · Mirando el detalle de otra vuelta');
{ const k = await boot([tarde()]);
  await k.click('[data-rt="detail"]'); k.LISTA = [nueva(), tarde()]; await k.lee();
  t('el detalle sigue siendo el de Carlos', dice(k, 'Carlos') && !dice(k, 'Karoll'), k.pantalla().slice(0, 140));
  t('y su botón apunta a la suya (V2)', [...k.capas().pop().querySelectorAll('[data-rt="start"]')].every((b) => b.dataset.v === 'V2'));
  await k.click('[data-rt="nueva-ver"]'); t('tocar el aviso abre la nueva', dice(k, 'Karoll'), k.pantalla().slice(0, 140)); t('y el aviso se quita', !k.fijo());
  t('sin errores', !k.errores.length, k.errores[0]); }

console.log('\n4 · Le quitan la que estaba mirando');
{ const k = await boot([nueva(), tarde()]);
  await k.click('.rt-crew[data-rt="detail"]'); t('mira la de Karoll', dice(k, 'Karoll') && k.capas().length === 1);
  k.LISTA = [tarde()]; await k.lee();
  t('vuelve a Mi día', !k.capas().length && !dice(k, 'Karoll'), k.pantalla().slice(0, 140)); t('y le dice por qué', /Ya no haces la vuelta/.test(k.globo()), k.globo());
  t('sin errores', !k.errores.length, k.errores[0]); }

console.log('\n5 · Madrugada: la que va haciendo sale de la lista sin haberse borrado');
{ const k = await boot([laura(), tarde()]);
  await k.click('[data-rt="start"]'); k.LISTA = [nueva(), tarde()]; await k.lee();
  t('no se le quita de las manos', dice(k, 'Laura') && k.capas().length === 1, k.pantalla().slice(0, 140));
  await k.termina(); t('la termina y sigue la nueva', dice(k, 'Vuelta completa') && dice(k, hm(29)), k.pantalla().slice(-160));
  t('se guardaron sus dos personas', ['R-Laura', 'R-Nora'].every((r) => k.guardado.some((g) => g[0] === 'abordo' && g[1] === r)));
  t('sin errores', !k.errores.length, k.errores[0]); }

console.log('\n6 · Esperando en una casa, con el código a medio escribir; y con el chat abierto');
{ const con = laura(); con.legs[0].meetCode = '12'; const k = await boot([con, tarde()]);
  await k.click('[data-rt="start"]'); await k.click('[data-rt="arrive"]'); await k.click('[data-rt="arrive-force"]'); await wait(450);
  const inp = k.root().querySelector('input[data-code]'); t('la casilla tiene el cursor sola', !!inp && k.w.document.activeElement === inp);
  inp.value = '1'; inp.dispatchEvent(new k.w.Event('input', { bubbles: true }));
  k.LISTA = [vuelta('ra-antes', -40, ['Pía']), con, nueva(), tarde()]; await k.lee();
  t('sigue siendo la misma casilla, con lo escrito', inp.isConnected && k.w.document.activeElement === inp && inp.value === '1');
  t('y la lista ya trae la nueva', !!k.fijo() && (await k.lee(), (k.ids || []).length === 7), (k.ids || []).length);
  k.guardado.length = 0; inp.value = '12'; inp.dispatchEvent(new k.w.Event('input', { bubbles: true })); await wait(900);
  t('el código se guarda para Laura', k.guardado.some((g) => g[0] === 'abordo' && g[1] === 'R-Laura' && g[2] === '12'), JSON.stringify(k.guardado));
  t('sin errores', !k.errores.length, k.errores[0]); }
{ const k = await boot([laura(), tarde()]);
  await k.click('[data-rt="start"]'); const abrio = await k.click('[data-rt="chat"]');
  k.LISTA = [laura(), nueva(), tarde()]; await k.lee(); await k.lee();
  t('con el chat abierto espera, pero avisa', abrio && !!k.fijo() === true || abrio && /Vuelta nueva/.test(k.globo()), k.globo());
  { const bg = k.w.document.querySelector('#rt-sheet-host .rx-sheet-bg'); bg.dispatchEvent(new k.w.MouseEvent('click', { bubbles: true })); } await wait(2000);
  t('al cerrarlo, la vuelta nueva entra sola', (await k.lee(), (k.ids || []).length === 6) && !!k.fijo(), (k.ids || []).length + ' ' + tx(k.fijo()));
  t('sin errores', !k.errores.length, k.errores[0]); }

console.log('\n7 · Llegada en curso con gente a bordo');
{ const L = lle('ra-lle', -10, ['Ana', 'Bea']); const k = await boot([L, tarde()]);
  await k.click('[data-rt="start"]'); await k.click('[data-rt="arrive"]'); await k.click('[data-rt="arrive-force"]'); await k.click('[data-rt="board"]');
  const a = (k.pantalla().match(/\d\/\d a bordo/) || [])[0]; k.LISTA = [L, nueva(), tarde()]; await k.lee();
  t('no pierde a quien ya subió', (k.pantalla().match(/\d\/\d a bordo/) || [])[0] === a && !!a, a);
  t('sin errores', !k.errores.length, k.errores[0]); }

console.log('\n8 · En Mi día y sin señal: como siempre');
{ const k = await boot([tarde()]); k.LISTA = [nueva(), tarde()]; await k.lee(120);
  t('en Mi día sale en la lista, con «Nueva», y sin aviso fijo', dice(k, 'Karoll|' + hm(29)) && dice(k, 'Nueva') && !k.fijo()); t('con el globo de siempre', /Vuelta nueva para ti/.test(k.globo()), k.globo());
  k.falla = true; await k.click('[data-rt="start"]'); const p = k.pantalla(); await k.lee(); t('sin señal no cambia nada', k.pantalla() === p);
  t('sin errores', !k.errores.length, k.errores[0]); }
console.log('\n9 · Entra el aviso con la app abierta: se actualiza ya, sin esperar los 30 s');
{ const k = await boot([tarde()]); const n0 = k.lecturas; k.LISTA = [nueva(), tarde()];
  k.llega({ type: 'rendio-push', title: 'Te asignaron una vuelta 🗺️', url: '/' }); k.llega({ type: 'rendio-push', title: 'Se sumó alguien a tu vuelta', url: '/' }); await wait(700);
  t('la vuelta nueva ya está en «Mi día» en menos de 1 s', /Karoll/.test(k.pantalla()), k.pantalla().slice(0, 200));
  t('dos avisos juntos no leen el doble (una lectura y la recarga de «Mi día»)', k.lecturas - n0 === 2, String(k.lecturas - n0)); const n1 = k.lecturas;
  k.llega({ type: 'otra-cosa' }); k.llega(null); await wait(600); t('otro mensaje no hace nada', k.lecturas === n1);
  k.llega({ type: 'rendio-push' }); await wait(600); t('sin cambios: una sola lectura y la pantalla no se mueve', k.lecturas === n1 + 1 && /Karoll/.test(k.pantalla()), String(k.lecturas - n1));
  t('sin errores', !k.errores.length, k.errores[0]); }

console.log('\n10 · Va haciendo una, mira el detalle de la nueva y se la quitan');
{ const k = await boot([laura(), tarde()]); await k.click('[data-rt="start"]'); const antes = k.pantalla();
  k.LISTA = [laura(), nueva(), tarde()]; await k.lee(); await k.click('[data-rt="nueva-ver"]'); t('mira la nueva encima de su ruta', dice(k, 'Karoll') && k.capas().length === 2, k.pantalla().slice(0, 120));
  k.LISTA = [laura(), tarde()]; await k.lee(400); t('se cierra solo el detalle: su ruta sigue en pantalla, igual', k.capas().length === 1 && k.pantalla() === antes, k.pantalla().slice(0, 160));
  await k.termina(); t('y la puede terminar', /Vuelta completa/.test(k.pantalla()), k.pantalla().slice(0, 120)); t('sin errores', !k.errores.length, k.errores[0]); }

console.log(`\n${ok} bien, ${bad} mal`); process.exit(bad ? 1 : 0);
