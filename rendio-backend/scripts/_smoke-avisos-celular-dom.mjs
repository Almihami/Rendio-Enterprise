// Avisos (push) que se perdieron en silencio: ui-push.js, api.js y
// admin-rutas-v2.js DE VERDAD, con un navegador y una base de mentira. jsdom.
//   · la base ya no tiene este celular (la borró un 404/410) → se renueva sola;
//   · la tiene → no se toca; sin señal → no se toca; permiso sin dar o bloqueado → barra;
//   · iPhone sin instalar → se le dice; «probar» se recupera si estaba muerta.
// NO cubre: el servicio de avisos de verdad ni un teléfono.
//   cd rendio-backend && node scripts/_smoke-avisos-celular-dom.mjs
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
const APP = new URL('../../rendio-turnos/', import.meta.url).pathname, read = (f) => readFileSync(APP + f, 'utf8');
let ok = 0, bad = 0;
const t = (n, c, d) => { if (c) { ok++; console.log('  ✓ ' + n); } else { bad++; console.log('  ✗ ' + n + (d ? ' → ' + d : '')); } };
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function boot({ permiso = 'granted', tiene = null, base = [], role = 'driver', senal = true, iphone = false, muertas = [], niega = false } = {}) {
  const dom = new JSDOM('<body><div id="toast"></div><div id="driver-tabs-root"><div data-dtab="home"><div><div id="driver-shift-container"></div></div></div></div><div id="app-main"></div></body>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' }), w = dom.window;
  const k = { w, base: new Set(base), sub: tiene, n: 0, sueltas: 0, enviados: 0 };
  const mk = (e) => ({ endpoint: e, toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { k.sueltas++; k.sub = null; return true; } });
  const pm = { getSubscription: async () => (k.sub ? mk(k.sub) : null), subscribe: async () => { if (niega) throw new Error('gesto'); k.sub = k.sub || 'nuevo-' + (++k.n); return mk(k.sub); } };
  if (!iphone) { Object.defineProperty(w.navigator, 'serviceWorker', { value: { ready: Promise.resolve({ pushManager: pm }) } }); w.PushManager = function () {}; }
  else Object.defineProperty(w.navigator, 'userAgent', { value: 'iPhone' });
  w.Notification = { permission: permiso, requestPermission: async () => (w.Notification.permission = 'granted') };
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.RENDIO_CONFIG = { VAPID_PUBLIC_KEY: 'AAAA' }; w.$ = (s) => w.document.querySelector(s); w.boot = () => {}; w.adminOnPhone = () => true; w.console.warn = () => {}; w.console.error = () => {};
  w.state = { profile: { id: 'pD', role } };
  w.Api = { hasPushSubscription: async (e) => (senal ? k.base.has(e) : null), savePushSubscription: async (s) => { if (!senal) throw new Error('red'); k.base.add(s.endpoint); },
    sendPush: async () => { const vivas = [...k.base].filter((e) => !muertas.includes(e)); muertas.forEach((e) => k.base.delete(e)); k.enviados += vivas.length; return { sent: vivas.length }; } };
  w.eval(read('ui-push.js') + '\n;window._p={setupPushUI,pushStatus,pushRowTap,enablePush,pushAlDia};');
  k.barra = () => w.document.getElementById('enable-push-bar'); k.dice = () => w.$('#toast').textContent;
  return k;
}
console.log('\nEl celular');
{ const k = await boot({ tiene: 'viejo', base: [] }); await k.w._p.setupPushUI(); t('la base ya no lo tenía: se renueva solo, sin tocar nada', k.sueltas === 1 && k.base.has('nuevo-1') && !k.base.has('viejo'), [...k.base].join()); t('y no molesta con la barra', !k.barra()); }
{ const k = await boot({ tiene: 'bueno', base: ['bueno'] }); await k.w._p.setupPushUI(); t('si está bien, no se toca', !k.sueltas && k.base.size === 1 && !k.barra()); }
{ const k = await boot({ tiene: null, base: [] }); await k.w._p.setupPushUI(); t('con permiso y sin suscripción: la saca', k.base.has('nuevo-1') && !k.barra()); }
{ const k = await boot({ tiene: 'x', base: [], senal: false }); await k.w._p.setupPushUI(); t('sin señal no bota la que tiene', !k.sueltas && k.sub === 'x' && !k.barra()); }
{ const k = await boot({ tiene: 'viejo', base: [], niega: true }); await k.w._p.setupPushUI(); t('si el teléfono no deja renovarla sola: sale «Activar»', /Activa las notificaciones/.test(k.barra()?.textContent || '')); }
{ const k = await boot({ permiso: 'default' }); await k.w._p.setupPushUI(); t('sin permiso todavía: la barra, y no lo pide solo', !!k.barra() && !k.base.size); k.barra().querySelector('button').click(); await wait(); t('al tocar «Activar» queda guardado', k.base.has('nuevo-1') && /activadas/.test(k.dice()) && !k.barra(), k.dice()); }
{ const k = await boot({ permiso: 'denied', tiene: 'x', base: ['x'] }); await k.w._p.setupPushUI(); t('bloqueadas: se le dice cómo', /bloqueadas/.test(k.barra()?.textContent || '')); }
{ const k = await boot({ iphone: true }); await k.w._p.setupPushUI(); t('iPhone sin instalar: se le dice', /pantalla de inicio/.test(k.barra()?.textContent || '')); await k.w._p.setupPushUI(); t('una sola vez', k.w.document.querySelectorAll('#enable-push-bar').length === 1); }
{ const k = await boot({ iphone: true, role: 'admin' }); await k.w._p.setupPushUI(); t('al jefe no se le cambia nada', !k.barra()); }
{ const k = await boot({ tiene: 'muerta', base: ['muerta'], muertas: ['muerta'] }); await k.w._p.pushRowTap(); t('«probar» con una muerta: se renueva y sale', k.enviados === 1 && k.base.has('nuevo-1') && /Te enviamos/.test(k.dice()), k.dice()); }
{ const k = await boot({ tiene: 'viejo', base: ['viejo'] }); await k.w._p.setupPushUI(); k.base.clear(); const v = async () => { k.w.document.dispatchEvent(new k.w.Event('visibilitychange')); await wait(60); };
  await v(); t('al volver a la app, no pregunta a cada rato', k.sub === 'viejo'); const D = k.w.Date.now; k.w.Date.now = () => D() + 11 * 60000; await v(); t('a los 10 min sí, y se arregla', k.base.has('nuevo-1'), [...k.base].join()); }

console.log('\nLa pregunta a la base (api.js de verdad)');
{ const src = read('api.js'), i = src.indexOf('  async function hasPushSubscription('), f = src.slice(i, src.indexOf('\n  }\n', i) + 4);
  const base = (resp, sesion = { user: { id: 'pD' } }) => new Function('sb', 'getSession', f + '; return hasPushSubscription;')(
    { from: (tb) => ({ select: () => ({ eq: () => ({ limit: async () => (typeof resp[tb] === 'function' ? resp[tb]() : resp[tb]) }) }) }) }, async () => sesion)('ep');
  t('la tiene → sí', (await base({ push_subscriptions: { data: [{ id: 1 }] } })) === true);
  t('no la tiene y sí nos ve → no', (await base({ push_subscriptions: { data: [] }, profiles: { data: [{ id: 'pD' }] } })) === false);
  t('sesión caída (la base contesta vacío a todo) → no se sabe, no se bota nada', (await base({ push_subscriptions: { data: [] }, profiles: { data: [] } })) === null);
  t('sin sesión en el teléfono → no se sabe', (await base({ push_subscriptions: { data: [] }, profiles: { data: [{ id: 'pD' }] } }, null)) === null);
  t('se corta la señal en la segunda pregunta → no se sabe', (await base({ push_subscriptions: { data: [] }, profiles: { data: null, error: { message: 'x' } } })) === null);
  t('se cae la red del todo → no se sabe', (await base({ push_subscriptions: () => { throw new Error('red'); } })) === null); }

console.log('\nEl jefe');
{ const s = read('admin-rutas-v2.js'), i = s.indexOf('  async function avisarSiNoLeSuena('), f = s.slice(i, s.indexOf('\n  }\n', i) + 4);
  const prueba = async (mapa, quien, falla) => { const d = []; const fn = new Function('window', 'Api', 'conductor', 'toast', f + '; return avisarSiNoLeSuena;')({ Api: 1 }, { pushDevicesByProfile: async () => { if (falla) throw new Error(); return mapa; } }, () => ({ name: 'Luis' }), (m) => d.push(m)); await fn(quien); return d.join(); };
  const w0 = { pushDevicesByProfile: () => {} }; void w0;
  const s2 = f.replace("typeof Api.pushDevicesByProfile !== 'function'", 'false'); void s2;
  t('le pasa una vuelta a quien no tiene avisos: se lo dice', /a Luis no le suenan/.test(await prueba(new Map(), 'p1')));
  t('si sí tiene, nada', (await prueba(new Map([['p1', { n: 1 }]]), 'p1')) === '');
  t('sin conductor, delegada o sin poder leer: nada', (await prueba(new Map(), '__none')) + (await prueba(new Map(), null)) + (await prueba(null, 'p1', true)) === ''); }
console.log(`\n${ok} bien, ${bad} mal`); process.exit(bad ? 1 : 0);
