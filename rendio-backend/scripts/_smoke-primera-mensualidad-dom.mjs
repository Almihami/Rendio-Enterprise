// 0196 · Primera mensualidad: la cuenta nueva paga antes de pedir traslado — prueba jsdom.
//
// Carga la app real del tripulante (index.html + api-cobro.js REAL + el shell + Pagos
// + auxiliar.js) sobre un Supabase de mentira que responde con lo que la base LOCAL
// le contestó a la app (fixtures/primera-mensualidad.json, que escribe
// _verify-0196-pglite.mjs --fixture): la forma no es inventada.
//
// Comprueba:
//   · cuenta nueva sin pagar: franja «Paga tu primera mensualidad» en Inicio, «Pedir
//     traslado» NO abre el pedido (hoja del candado con el monto de la base), Pagos
//     «Primera mensualidad · Por activar» con cómo pagar y la referencia reservada;
//   · al enviar el comprobante: primero se abre la cuenta de cobro
//     (aux_billing_first_open), el archivo sube a ESA cuenta y luego se registra;
//   · en revisión: sigue sin poder pedir y lo explica; rechazado: sube otro a la misma;
//   · aprobado: ya pide, sin franja, y no se le vuelve a preguntar a la base;
//   · sin valor de mensualidad: «Tu cuenta está por activar», sin monto inventado;
//   · cuenta de siempre y base SIN 0196: todo igual que hoy;
//   · el jefe: etiqueta «Por activar», «Dejar pedir sin pagar» y el interruptor.
//
// LO QUE NO CUBRE: jsdom no hace layout ni animaciones (cómo se ve en 390 px se mira
// en Chrome con las capturas); la base real (RLS, el candado al insertar la reserva:
// eso es _verify-0196-pglite.mjs); la subida real al bucket; las push.
//
//   cd rendio-backend && node scripts/_smoke-primera-mensualidad-dom.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const APP = new URL('../../rendio-turnos/', import.meta.url).pathname;
const read = (f) => readFileSync(APP + f, 'utf8');
const FIX = readFileSync(new URL('./fixtures/aux-escenarios.js', import.meta.url), 'utf8');
const FX = JSON.parse(readFileSync(new URL('./fixtures/primera-mensualidad.json', import.meta.url), 'utf8'));
let ok = 0, bad = 0;
const rechazos = [];
process.on('unhandledRejection', (e) => { rechazos.push((e && e.stack ? e.stack.split('\n').slice(0, 2).join(' · ') : String(e))); });
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d != null && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : '')); } };
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
const cl = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

const METODOS = [
  { id: 'mt-1', kind: 'bank', label: 'Bancolombia', account_type: 'Ahorros', account_number: '111-222333-44', holder_name: null, holder_nit: null, position: 0 },
  { id: 'mt-2', kind: 'nequi', label: 'Nequi', account_type: null, account_number: '310 000 0000', holder_name: null, holder_nit: null, position: 1 },
];
const REF = FX.nueva.reference;
const ST = 'st-primera';
// La cuenta que abre aux_billing_first_open: la misma que la base anunciaba, ya con id.
const ABIERTA = { ...cl(FX.nueva.account.current), id: ST };

// Un Supabase de mentira: rpc() y from() contestan con el «mundo» de la prueba.
function fakeSb(mundo, calls) {
  const tabla = (tb) => {
    const res = () => ({ data: tb === 'billing_payment_methods' ? cl(METODOS) : [], error: null });
    const ch = new Proxy({}, { get: (_, k) => {
      if (k === 'then') return (a, b) => Promise.resolve(res()).then(a, b);
      if (k === 'single' || k === 'maybeSingle') return () => Promise.resolve({ data: null, error: null });
      return () => ch;
    } });
    return ch;
  };
  return {
    rpc: async (fn, args) => {
      calls.push([fn, cl(args)]);
      const r = mundo.rpc(fn, args);
      return r && r.__error ? { data: null, error: r.__error } : { data: cl(r), error: null };
    },
    from: (tb) => tabla(tb),
    auth: { getSession: async () => ({ data: { session: { user: { id: 'uid-nina' } } } }) },
    storage: { from: () => ({ upload: async (path) => { calls.push(['upload', path]); return { data: { path }, error: null }; } }) },
  };
}
// Cada mundo: qué dice la base de «mi cuenta» y de «¿debo la primera mensualidad?».
const MUNDOS = {
  nueva: () => ({ cuenta: null, estado: cl(FX.nueva) }),
  revision: () => ({ cuenta: cl(FX.revision.cuenta), estado: cl(FX.revision.estado) }),
  rechazada: () => ({ cuenta: cl(FX.rechazada.cuenta), estado: cl(FX.rechazada.estado) }),
  pagada: () => ({ cuenta: cl(FX.pagada.cuenta), estado: cl(FX.pagada.estado) }),
  sinValor: () => ({ cuenta: null, estado: cl(FX.sinValor) }),
  // Una cuenta de siempre (la de la tripulante ya pagada sirve): no debe nada.
  deSiempre: () => ({ cuenta: cl(FX.pagada.cuenta), estado: { enabled: true, pending: false } }),
  sinCuentaDeSiempre: () => ({ cuenta: null, estado: { enabled: true, pending: false } }),
  // Una base sin 0196: la función no existe (lo que contesta PostgREST).
  sin0196: () => ({ cuenta: cl(FX.pagada.cuenta), estado: { __error: { code: 'PGRST202', message: 'Could not find the function public.aux_first_payment_state without parameters in the schema cache' } } }),
};

async function boot(nombre) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  const errors = [];
  w.console.error = (...a) => { errors.push(a.map(x => (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.RENDIO_CONFIG = {}; w.toast = () => {}; w.L = undefined;
  w.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const calls = [], desconocidas = [];
  const mundo = { ...MUNDOS[nombre](), rpc(fn) {
    if (fn === 'aux_billing_my_account') return this.cuenta;
    if (fn === 'aux_first_payment_state') return this.estado;
    if (fn === 'aux_billing_history') return this.cuenta && this.cuenta.current ? [this.cuenta.current] : [];
    if (fn === 'aux_billing_first_open') return this.abrir ? this.abrir() : { __error: { code: 'P0001', message: 'no esperado' } };
    if (fn === 'aux_billing_submit_proof') return this.enviar ? this.enviar() : { __error: { code: 'P0001', message: 'no esperado' } };
    desconocidas.push(fn); return null;
  } };
  w.sb = fakeSb(mundo, calls);
  w.state = { settings: {} };
  w.localStorage.setItem('rendio.aux.rx', '1');
  w.localStorage.setItem('rendio.aux.onboarded', '1');
  w.URL.createObjectURL = () => 'blob:prueba';
  w.URL.revokeObjectURL = () => {};
  for (const f of ['api.js', 'api-aux.js', 'api-cobro.js', 'aux-rx-ui.js', 'aux-shell.js', 'aux-residencias.js', 'aux-privado.js', 'aux-presentacion.js',
    'aux-rx-inicio.js', 'aux-rx-viajes.js', 'aux-rx-avisos.js', 'aux-rx-perfil.js', 'aux-rx-pagos.js', 'auxiliar.js']) {
    try { w.eval(read(f)); } catch (e) { errors.push(f + ': ' + e.message); }
  }
  try { w.AuxPresentacion && w.AuxPresentacion.markOnboarded && w.AuxPresentacion.markOnboarded(); } catch (_) { /* */ }
  w.eval(FIX);
  const E = w.AuxEscenarios, A = w.Auxiliar, AS = w.AuxShell;
  // Los escenarios dejan Pagos «en blanco» (ApiCobro de mentira): aquí se prueba el
  // ApiCobro REAL contra la base de mentira, así que se le devuelve lo suyo.
  const REAL = { C: { ...w.ApiCobro }, summary: w.AuxPagos.summary, paused: w.AuxPagos.paused };
  const d = E.montar('historial');
  Object.assign(w.ApiCobro, REAL.C); w.AuxPagos.summary = REAL.summary; w.AuxPagos.paused = REAL.paused;
  await A.init(d.profile).catch((e) => errors.push('init: ' + e.message));
  await wait(40);
  await w.AuxPagos.refresh({ force: true });
  await wait(40);
  const ui = () => w.document.getElementById('auxiliar-ui');
  const q = (s) => ui().querySelector(s);
  const qa = (s) => [...ui().querySelectorAll(s)];
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const cambia = async (otro) => { Object.assign(mundo, MUNDOS[otro]()); await w.AuxPagos.refresh({ force: true }); await wait(40); };
  const n = (fn) => calls.filter(c => c[0] === fn).length;
  const hoja = () => { const h = w.document.querySelector('.rx-sh h3'); return h ? txt(h) : null; };
  const cierraHoja = async () => { const b = w.document.querySelector('.rx-sh [data-pl-lock="close"]'); if (b) { click(b); await wait(320); } };
  const franja = () => q('.rx-tabview[data-scr="home"] .rx-strip[data-tab="pagos"]');
  const pay = () => q('.rx-tabview[data-scr="pay"]');
  return { w, E, A, AS, errors, calls, desconocidas, mundo, ui, q, qa, click, cambia, n, hoja, cierraHoja, franja, pay };
}
const upEl = (b) => b.q('[data-scr="upload"]');

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── Cuenta nueva, sin pagar ──');
{
  const b = await boot('nueva');
  const { w, AS } = b;
  t('la app le preguntó a la base si debe su primera mensualidad', b.n('aux_first_payment_state') >= 1);
  t('AuxPagos.first() true y paused() false (no es la mora)', w.AuxPagos.first() === true && w.AuxPagos.paused() === false);
  AS.setTab('inicio'); await wait(40);
  const f = b.franja();
  t('Inicio: franja «Paga tu primera mensualidad» (tono candado) con el monto de la base', !!f && f.className === 'rx-strip t-block' && txt(f.querySelector('b')) === 'Paga tu primera mensualidad'
    && txt(f.querySelector('span > span')) === '$470.000 · toca para activar tu cuenta', f && f.outerHTML.slice(0, 300));
  const abrio = w.Auxiliar.newTrip(); await wait(40);
  t('«Pedir traslado» NO abre el pedido: sale el candado', abrio === false && b.hoja() === 'Paga tu primera mensualidad', [abrio, b.hoja()]);
  const sh = w.document.querySelector('.rx-sh');
  t('la hoja dice cuánto ($470.000, de la base) y lleva a Pagos', /\(\$\s?470\.000\)/.test(sh.textContent) && txt(sh.querySelector('.rx-btn.pri')) === 'Ir a pagos' && txt(sh.querySelector('.rx-btn.ghost')) === 'Ahora no', JSON.stringify(txt(sh)));
  b.click(sh.querySelector('[data-pl-lock="pay"]')); await wait(360);
  const p = b.pay();
  t('«Ir a pagos» abre la pestaña Pagos', !!p && AS.current().id === 'pay');
  const hero = p.querySelector('.cb2-hero');
  t('hero: «Primera mensualidad» + chip «Por activar», $470.000', hero && hero.querySelector('.cb2-hero-m').textContent.startsWith('Primera mensualidad') && txt(hero.querySelector('.cb-chip')) === 'Por activar'
    && hero.querySelector('.cb-chip').className === 'cb-chip t-block' && txt(hero.querySelector('.cb2-hero-a')) === '$470.000', hero && txt(hero));
  t('«Tu mes empieza el día que pagues» (no una fecha límite)', txt(hero.querySelector('.cb2-hero-d')) === 'Tu mes empieza el día que pagues');
  const ring = hero.querySelector('.cb2-ring');
  t('anillo con candado «Por activar»', ring.className === 'cb2-ring t-block' && txt(ring.querySelector('.cb2-ring-c span')) === 'Por activar');
  t('sin línea de tiempo de plazos; en su lugar, qué falta', !p.querySelector('.cb2-tl') && /Paga y sube el comprobante\. Apenas lo aprobemos se activa tu cuenta y ya puedes pedir traslados\. Tu mes empieza a contar el día que pagues\./.test(txt(p.querySelector('[data-pg="first"]'))));
  const how = p.querySelector('[data-pg="how"].cb2-card');
  t('«Cómo pagar» con los métodos de la base y SU referencia reservada', !!how && [...how.querySelectorAll('.cb2-seg.in button')].map(x => x.textContent).join('|') === 'Bancolombia|Nequi' && txt(how.querySelector('.cb2-ref b')) === REF, how && txt(how.querySelector('.cb2-ref b')));
  t('sin sección de vacaciones mientras está por activar', !p.querySelector('[data-pg="vac"]'));
  t('botón «Ya pagué · subir comprobante»', txt(p.querySelector('.cb2-fab .r-btn')) === 'Ya pagué · subir comprobante');
  t('hasta aquí no se abrió ninguna cuenta de cobro', b.n('aux_billing_first_open') === 0);

  console.log('   · envía el comprobante');
  b.mundo.abrir = () => ({ statement: cl(ABIERTA) });
  b.mundo.enviar = () => { Object.assign(b.mundo, MUNDOS.revision()); return { proofId: 'pf-1', statement: cl(FX.revision.cuenta.current) }; };
  b.click(p.querySelector('.cb2-fab .r-btn')); await wait(40);
  let u = upEl(b);
  t('abre «Subir comprobante»', !!u && AS.current().id === 'upload');
  b.click(u.querySelectorAll('.cb2-opt')[0]); await wait(10);
  b.click(u.querySelector('.r-bottom .r-btn')); await wait(20);
  const cam = u.querySelector('input[data-pg-file="cam"]');
  Object.defineProperty(cam, 'files', { configurable: true, value: [new w.File(['x'], 'pago.jpg', { type: 'image/jpeg' })] });
  cam.dispatchEvent(new w.Event('change', { bubbles: true }));
  await wait(300);
  b.click(u.querySelector('.r-bottom .r-btn')); await wait(30);
  u = upEl(b);
  const enviar = [...u.querySelectorAll('.r-bottom .r-btn')].pop();
  b.calls.length = 0;
  b.click(enviar); await wait(120);
  const orden = b.calls.map(c => c[0]).filter(x => ['aux_billing_first_open', 'upload', 'aux_billing_submit_proof'].includes(x));
  t('orden: abre la cuenta de cobro → sube el archivo → registra el comprobante', orden.join(' → ') === 'aux_billing_first_open → upload → aux_billing_submit_proof', orden.join(' → '));
  const subida = b.calls.find(c => c[0] === 'upload'), reg = b.calls.find(c => c[0] === 'aux_billing_submit_proof');
  t('el archivo sube a la carpeta de ESA cuenta (organización / sesión / cuenta)', !!subida && subida[1].startsWith(FX.nueva.account.organizationId + '/uid-nina/' + ST + '/'), subida && subida[1]);
  t('y se registra contra esa cuenta, por $470.000', !!reg && reg[1].p_statement_id === ST && reg[1].p_storage_path === subida[1] && reg[1].p_declared_amount_cop === 470000 && reg[1].p_via_label === 'Bancolombia', reg && reg[1]);
  await wait(80);
  t('«Comprobante enviado»', /Comprobante enviado/i.test(upEl(b) ? upEl(b).textContent : ''), upEl(b) && txt(upEl(b)).slice(0, 120));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
  t('la prueba no llamó funciones que no conoce', b.desconocidas.length === 0, b.desconocidas);
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── En revisión (ya envió el comprobante) ──');
{
  const b = await boot('revision');
  const { w, AS } = b;
  t('sigue debiendo su primera mensualidad: first() true', w.AuxPagos.first() === true);
  AS.setTab('inicio'); await wait(40);
  const f = b.franja();
  t('Inicio: «Estamos revisando tu comprobante» · te avisamos al aprobarlo', !!f && f.className === 'rx-strip t-info' && txt(f.querySelector('b')) === 'Estamos revisando tu comprobante'
    && txt(f.querySelector('span > span')) === '$470.000 · te avisamos al aprobarlo', f && txt(f));
  const abrio = w.Auxiliar.newTrip(); await wait(40);
  t('«Pedir traslado» sigue sin abrir el pedido y explica por qué', abrio === false && b.hoja() === 'Estamos revisando tu comprobante' && /Apenas lo aprobemos se activa tu cuenta/.test(w.document.querySelector('.rx-sh').textContent), [abrio, b.hoja()]);
  await b.cierraHoja();
  AS.setTab('pagos'); await wait(40);
  const p = b.pay(), hero = p.querySelector('.cb2-hero');
  t('Pagos: «Primera mensualidad» + «En revisión», comprobante enviado el 9 de dic', hero.querySelector('.cb2-hero-m').textContent.startsWith('Primera mensualidad') && txt(hero.querySelector('.cb-chip')) === 'En revisión'
    && txt(hero.querySelector('.cb2-hero-d')) === 'Comprobante enviado el 9 de dic', txt(hero));
  t('dice desde cuándo cuenta su mes (la fecha real de su cuenta)', /Tu mes cuenta desde el 9 de dic\./.test(txt(p.querySelector('[data-pg="first"]'))), txt(p.querySelector('[data-pg="first"]')));
  t('sin botón de subir mientras está en revisión; con el seguimiento del comprobante', !p.querySelector('.cb2-fab') && !!p.querySelector('.cb2-trk'));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));

  console.log('   · el jefe lo rechaza');
  await b.cambia('rechazada');
  AS.setTab('inicio'); await wait(40);
  t('Inicio: «Tu comprobante fue rechazado» (sigue sin poder pedir)', txt(b.franja().querySelector('b')) === 'Tu comprobante fue rechazado' && w.AuxPagos.first() === true && w.Auxiliar.newTrip() === false);
  await wait(40); await b.cierraHoja();
  AS.setTab('pagos'); await wait(40);
  t('Pagos: «Rechazado» y «Subir otro comprobante»', txt(b.pay().querySelector('.cb-chip')) === 'Rechazado' && txt(b.pay().querySelector('.cb2-fab .r-btn')) === 'Subir otro comprobante');
  // El segundo comprobante va a la MISMA cuenta: no se abre otra.
  b.mundo.enviar = () => ({ proofId: 'pf-2', statement: cl(FX.revision.cuenta.current) });
  b.calls.length = 0;
  const r = await w.ApiCobro.uploadProof(new w.File(['x'], 'otro.jpg', { type: 'image/jpeg' }), { statementId: FX.rechazada.cuenta.current.id, viaLabel: 'Nequi' });
  t('el segundo comprobante va a la misma cuenta (no abre otra)', !!r && b.n('aux_billing_first_open') === 0 && b.calls.find(c => c[0] === 'aux_billing_submit_proof')[1].p_statement_id === FX.rechazada.cuenta.current.id);

  console.log('   · el jefe lo aprueba');
  await b.cambia('pagada');
  t('ya no debe nada: first() false', w.AuxPagos.first() === false);
  AS.setTab('inicio'); await wait(40);
  t('Inicio sin franja de cobro', !b.franja());
  const abre = w.Auxiliar.newTrip(); await wait(40);
  t('«Pedir traslado» YA abre el pedido', abre === true && b.hoja() === null, [abre, b.hoja()]);
  const antes = b.n('aux_first_payment_state');
  await w.AuxPagos.refresh({ force: true }); await wait(30); await w.AuxPagos.refresh({ force: true }); await wait(30);
  t('y no se le vuelve a preguntar a la base (quien no debe, no vuelve a deber)', b.n('aux_first_payment_state') === antes, [antes, b.n('aux_first_payment_state')]);
  AS.setTab('pagos'); await wait(40);
  const hero2 = b.pay().querySelector('.cb2-hero');
  t('Pagos vuelve a ser el de siempre: el mes, «Pagado el…» y la línea de tiempo', !hero2.querySelector('.cb2-hero-m').textContent.startsWith('Primera mensualidad') && /^Pagado el /.test(txt(hero2.querySelector('.cb2-hero-d'))) && !!b.pay().querySelector('.cb2-tl') && !b.pay().querySelector('[data-pg="first"]'), txt(hero2));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── Cuenta nueva sin valor de mensualidad (su sector no tiene tarifa) ──');
{
  const b = await boot('sinValor');
  const { w, AS } = b;
  t('first() true: tampoco puede pedir', w.AuxPagos.first() === true && w.AuxPagos.summary() === null);
  AS.setTab('inicio'); await wait(40);
  const f = b.q('.rx-tabview[data-scr="home"] .rx-strip[data-pg="first-why"]');
  t('Inicio: «Tu cuenta está por activar», sin ningún monto', !!f && txt(f.querySelector('b')) === 'Tu cuenta está por activar' && !/\$\s?\d/.test(f.textContent), f && txt(f));
  const abrio = w.Auxiliar.newTrip(); await wait(40);
  t('«Pedir traslado»: la hoja dice que Coordinación debe cargar el valor', abrio === false && b.hoja() === 'Tu cuenta está por activar' && /Coordinación todavía no cargó el valor de tu mensualidad/.test(w.document.querySelector('.rx-sh').textContent)
    && !/\$\s?\d/.test(w.document.querySelector('.rx-sh').textContent), [abrio, b.hoja()]);
  await b.cierraHoja();
  AS.setTab('pagos'); await wait(40);
  const p = b.pay();
  t('Pagos: lo mismo, sin monto inventado ni botón de pagar', /Tu cuenta está por activar/.test(p.textContent) && /Coordinación todavía no cargó el valor/.test(p.textContent) && !/\$\s?\d/.test(p.textContent) && !p.querySelector('.cb2-fab'));
  let err = null;
  try { await w.ApiCobro.uploadProof(new w.File(['x'], 'p.jpg', { type: 'image/jpeg' }), { statementId: null, viaLabel: 'Nequi' }); } catch (e) { err = e; }
  t('y por la app tampoco se puede subir un comprobante sin cuenta', !!err && b.n('aux_billing_submit_proof') === 0);
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── Las cuentas de siempre y la base sin 0196: igual que hoy ──');
for (const [nombre, rot] of [['deSiempre', 'cuenta de siempre al día'], ['sin0196', 'base SIN 0196 (la función no existe)']]) {
  const b = await boot(nombre);
  const { w, AS } = b;
  t(rot + ': first() false y firstWhy() null', w.AuxPagos.first() === false && w.AuxPagos.firstWhy() === null);
  AS.setTab('inicio'); await wait(40);
  const abre = w.Auxiliar.newTrip(); await wait(40);
  t(rot + ': «Pedir traslado» abre el pedido', abre === true && b.hoja() === null);
  AS.setTab('pagos'); await wait(40);
  t(rot + ': Pagos es el de siempre (mes, línea de tiempo)', !!b.pay().querySelector('.cb2-tl') && !b.pay().querySelector('[data-pg="first"]') && !b.pay().querySelector('.cb2-hero-m').textContent.startsWith('Primera'));
  const antes = b.n('aux_first_payment_state');
  await w.AuxPagos.refresh({ force: true }); await wait(30);
  t(rot + ': se preguntó UNA vez y no más', antes === 1 && b.n('aux_first_payment_state') === 1, [antes, b.n('aux_first_payment_state')]);
  t(rot + ': sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}
{
  const b = await boot('sinCuentaDeSiempre');
  const { w, AS } = b;
  AS.setTab('pagos'); await wait(40);
  t('de siempre SIN cuenta de cobro: «Todavía no tienes mensualidad registrada» y pide normal', /Todavía no tienes mensualidad registrada/.test(b.pay().textContent) && w.AuxPagos.first() === false && w.Auxiliar.newTrip() === true);
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── El error de la base al pedir (la pantalla no se había enterado) ──');
{
  const b = await boot('deSiempre');
  const C = b.w.ApiCobro;
  const e1 = { code: 'RB402', hint: 'billing_first_payment', message: 'Para pedir tu primer traslado, paga tu primera mensualidad. Apenas la aprobemos se activa tu cuenta.' };
  const e2 = { code: 'RB402', hint: 'billing_paused', message: 'Tus reservas están pausadas por un cobro pendiente. Tus viajes ya confirmados siguen en pie.' };
  t('«primera mensualidad» se reconoce (por el hint o por el texto) y NO se confunde con la mora', C.isFirstPaymentError(e1) && !C.isPausedError(e1) && C.isFirstPaymentError({ message: e1.message }));
  t('la pausa por mora sigue reconociéndose como antes', C.isPausedError(e2) && !C.isFirstPaymentError(e2) && C.isPausedError({ code: 'RB402' }));
  const src = read('auxiliar.js');
  t('al guardar el traslado, auxiliar.js mira «primera mensualidad» ANTES que la pausa', src.indexOf('ApiCobro.isFirstPaymentError(e)') > 0 && src.indexOf('ApiCobro.isFirstPaymentError(e)') < src.indexOf('ApiCobro.isPausedError(e)'));
}

// ══════════════════════════════════════════════════════════════════════════
console.log('\n── El jefe: Cuentas de cobro ──');
async function bootJefe(first) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  const errors = [], toasts = [], calls = [], confirms = [];
  w.console.error = (...a) => { errors.push(a.map(x => (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.RENDIO_CONFIG = {};
  w.toast = (m) => toasts.push(m);
  w.confirm = (m) => { confirms.push(m); return true; };
  w.sb = new Proxy(function () {}, { get: (_, k) => (k === 'then' ? undefined : w.sb), apply: () => w.sb });
  w.eval('var state = { profile: { id: "jefe", role: "admin" }, activeTab: "consola" };');
  w.eval('function setTab(n) { state.activeTab = n; if (n === "cobro" && window.renderCobro) window.renderCobro(); }');
  w.eval(read('api-cobro.js'));
  const C = w.ApiCobro;
  const fila = (id, name) => ({ auxiliarProfileId: id, profileId: 'p-' + id, name, email: id + '@prueba.test', phone: null, isActive: true, account: null, current: null, proofInReview: null, sector: 'Rionegro' });
  const D = { first, list: [fila('a-nueva', 'Nina Nueva'), fila('a-vieja', 'Vera De Siempre')] };
  C.adminList = async () => cl(D.list);
  C.adminProofs = async () => [];
  C.adminLastRun = async () => null;
  C.adminMethods = async () => [];
  C.adminSettings = async () => ({ exists: true, dueDays: 5, noticeDays: 2, graceDays: 3, holderName: null, holderNit: null, hasEarly: false });
  C.adminFirstPayments = async () => { calls.push(['adminFirstPayments']); return cl(D.first); };
  C.adminFirstWaive = async (aux) => { calls.push(['adminFirstWaive', aux]); D.first.pending = D.first.pending.filter(x => x.auxiliarProfileId !== aux); return { changed: true }; };
  C.adminFirstSet = async (on) => { calls.push(['adminFirstSet', on]); D.first.enabled = on; return { enabled: on }; };
  w.eval(read('admin-cobro.js'));
  const sec = w.document.querySelector('section[data-panel="cobro"]');
  if (sec) sec.classList.remove('hidden');
  const R = () => w.document.getElementById('cobro-ui');
  const q = (s) => R().querySelector(s);
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const row = (aux) => q(`.cb-row[data-aux="${aux}"]`);
  w.renderCobro(); await wait(40);
  return { w, D, calls, toasts, confirms, errors, q, click, row };
}
{
  const b = await bootJefe({ enabled: true, pending: [{ auxiliarProfileId: 'a-nueva', since: '2026-12-09T10:00:00-05:00' }] });
  const chip = b.row('a-nueva').querySelector('[data-cb-chip="first"]');
  t('la cuenta nueva sale «Por activar» y «Cuenta nueva: aún no paga»', !!chip && txt(chip) === 'Por activar' && /Cuenta nueva: aún no paga/.test(txt(b.row('a-nueva').querySelector('.cb-amt'))), txt(b.row('a-nueva')));
  t('la de siempre sin cuenta sigue como «Sin mensualidad», sin etiqueta', !b.row('a-vieja').querySelector('[data-cb-chip="first"]') && /Sin mensualidad/.test(txt(b.row('a-vieja').querySelector('.cb-amt'))) && !b.row('a-vieja').querySelector('[data-cb="first-waive"]'));
  const btn = b.row('a-nueva').querySelector('[data-cb="first-waive"]');
  t('botón «Dejar pedir sin pagar» solo en la cuenta nueva', !!btn && txt(btn) === 'Dejar pedir sin pagar');
  b.click(btn); await wait(60);
  t('pregunta antes, llama a la base y la etiqueta se va', b.confirms.length === 1 && /Nina Nueva/.test(b.confirms[0]) && b.calls.some(c => c[0] === 'adminFirstWaive' && c[1] === 'a-nueva')
    && !b.row('a-nueva').querySelector('[data-cb-chip="first"]') && b.toasts.some(m => /ya puede pedir traslados/.test(m)), [b.confirms, b.toasts]);
  b.click(b.q('[data-cb="panel"][data-v="settings"]')); await wait(40);
  const pan = b.q('[data-cb-first]');
  t('en «Valores por defecto»: el programa, «Encendido», y el botón «Apagar»', !!pan && pan.getAttribute('data-cb-first') === 'on' && /Cuentas nuevas: primera mensualidad/.test(pan.textContent) && txt(pan.querySelector('.cb-tag')) === 'Encendido' && txt(b.q('[data-cb="first-toggle"]')) === 'Apagar');
  b.click(b.q('[data-cb="first-toggle"]')); await wait(60);
  t('apagar pregunta y llama a la base', b.confirms.length === 2 && /Apagar/.test(b.confirms[1]) && b.calls.some(c => c[0] === 'adminFirstSet' && c[1] === false));
  t('sin errores de consola', b.errors.length === 0, b.errors.slice(0, 3).join(' | '));
}
{
  const b = await bootJefe({ enabled: false, pending: [{ auxiliarProfileId: 'a-nueva', since: '2026-12-09T10:00:00-05:00' }] });
  t('con el programa APAGADO nadie sale «Por activar»', !b.row('a-nueva').querySelector('[data-cb-chip="first"]') && !b.row('a-nueva').querySelector('[data-cb="first-waive"]'));
  b.click(b.q('[data-cb="panel"][data-v="settings"]')); await wait(40);
  t('…y el panel lo muestra «Apagado» con «Encender»', b.q('[data-cb-first]').getAttribute('data-cb-first') === 'off' && txt(b.q('[data-cb="first-toggle"]')) === 'Encender');
}
{
  const b = await bootJefe(null);   // la base no trae 0196
  b.click(b.q('[data-cb="panel"][data-v="settings"]')); await wait(40);
  t('base sin 0196: ni etiqueta, ni botón, ni panel (la pantalla de siempre)', !b.q('[data-cb-chip="first"]') && !b.q('[data-cb="first-waive"]') && !b.q('[data-cb-first]') && b.errors.length === 0, b.errors.slice(0, 2));
}

t('sin promesas rechazadas sueltas', rechazos.length === 0, rechazos.slice(0, 3).join(' | '));
console.log(`\n${ok} ✓ · ${bad} ✗`);
console.log('NO cubre: cómo se ve (jsdom no hace layout: eso son las capturas en Chrome), el candado de la base al insertar la');
console.log('          reserva ni la apertura real de la cuenta (eso es _verify-0196-pglite.mjs), la subida real al bucket ni las push.');
process.exit(bad ? 1 : 0);
