// Montaje compartido para probar Asignación «en lista» en la app REAL (Chrome), sin
// sesión y sin red: el día inventado de fixtures/rutas-v2-dia.js más una vuelta de cada
// clase (la que armó el sistema, para tomar, delegada, pegada). Nada sale de localhost.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '../..');
const TALLER = path.resolve(RAIZ, '..');   // .e2e-tools (Playwright) y .claude/serve.mjs, compartidos entre copias
export const FIX = path.join(AQUI, 'fixtures/rutas-v2-dia.js');
export async function servidor(port) {
  const srv = spawn(process.execPath, [path.join(TALLER, '.claude/serve.mjs'), path.join(RAIZ, 'rendio-turnos') + '/', String(port), 'nosw'], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((r, no) => { srv.stdout.on('data', (d) => /localhost/.test(String(d)) && r()); srv.on('exit', () => no(new Error('el servidor no arrancó'))); });
  return srv;
}
export async function navegador() {
  const { chromium } = await import(path.join(TALLER, '.e2e-tools/node_modules/playwright/index.mjs'));
  return chromium.launch({ channel: 'chrome', headless: true });
}
// Se evalúa DENTRO de la página. o: { publicado, sinPlan, prerutas, columna }
const dobles = (o) => {
  let real; const F = window.RV2Fixture; window.__c = []; window.__o = o;
  F.instalarFetch(window);
  const anota = (n, r) => async (...a) => { window.__c.push([n, ...JSON.parse(JSON.stringify(a))]); return typeof r === 'function' ? r(...a) : (r || {}); };
  // Personas de más, para las vueltas sueltas.
  const EXTRA = [
    ['Q', 'Elena Mejía', 22, 'lle', '18:10', 'Guayacanes', 'Rionegro', '3001110021', 'AV9430'],
    ['R', 'Iván Soto', 26, 'sal', '13:00', 'Solare', 'Marinilla', '3001110022', ''],
    ['S', 'Marta Lara', 18, 'sal', '13:00', 'Cerezos', 'Rionegro', '3001110023', ''],
    ['T', 'Pedro Isaza', 21, 'lle', '18:20', 'Mirador', 'Rionegro', '', 'AV9432'],
    ['U', 'Clara Botero', 16, 'sal', '14:30', 'Aurora', 'El Porvenir', '3001110025', ''],
  ];
  const D = F.DAY, at = (h) => `${D}T${h}:00-05:00`;
  const suelta = (id, type, start, ks, x) => Object.assign({ id, type, status: 'planned', startAt: at(start), vehicleId: null, carro: null, cap: 4, driverProfileId: null, conductor: 'Sin conductor',
    pendientes: ks.map(([k, h], j) => ({ stopId: `st-${id}-${j}`, rid: 'res-' + k, order: j + 1, status: 'pending', etaAt: at(h), name: (EXTRA.find((e) => e[0] === k) || [])[1] })), atendidas: [] }, x);
  const SUELTAS = () => [
    suelta('ra-sis', 'lle', '18:45', [['Q', '19:10'], ['T', '19:25']], { pool: true, autoCreated: true, driverProfileId: 'd5', conductor: 'Rubén Díaz' }),
    suelta('ra-tom', 'sal', '11:55', [['R', '11:55'], ['S', '12:05']], { pool: true, autoCreated: true, paraTomar: true, deadlineAt: at('12:50') }),
    suelta('ra-peg', 'sal', '13:40', [['U', '13:40']], { pool: true, autoCreated: false, deadlineAt: at('14:20') }),
  ];
  Object.defineProperty(window, 'Api', { configurable: true, get() { return real; }, set(v) {
    Object.keys(v).forEach((k) => { const f = v[k]; if (typeof f === 'function' && f.constructor && f.constructor.name === 'AsyncFunction') v[k] = async (...a) => { try { return await f(...a); } catch (_) { return null; } }; });
    v.getSettings = async () => Object.assign({ route_traffic_factor: 1 }, o.columna === undefined ? {} : { asignacion_lista: o.columna });
    v.listDrivers = async () => []; v.listAdmins = async () => []; v.listDriverRules = async () => [];
    window.__log = F.instalar(v, { publicado: !o.sinPlan });
    const plan0 = v.getPublishedPlan, lee0 = v.listRoutePlanning;
    v.listRoutePlanning = async (t, d) => {
      const r = await lee0(t, d); if (!r) return r;
      EXTRA.forEach(([k, n, x, type, dl, zona, sector, tel, vuelo], i) => { r.aux[F.key(k)] = { n, zona, sector, resId: null, zonaJefe: null, dir: zona, lat: 6 + x / 1000, lng: -75.41 - i * 0.0001, dl, pax: 1, type, reservationId: 'res-' + k, tel, vuelo, tierra: false, notas: '', hotel: false, profileId: 'p-' + k }; r.colors[F.key(k)] = '#16936A'; });
      return r;
    };
    v.getPublishedPlan = async (d, q) => {
      const r = await plan0(d, q); if (o.sinPlan || !r.vueltas.length) return r;
      r.vueltas.forEach((x) => { if (x.id === 'ra-6') Object.assign(x, { delegated: true, delegateName: 'Óscar Peña', delegatePhone: '3009990001', driverProfileId: null, conductor: 'Sin conductor' }); });
      if (o.soloPegado) r.vueltas = SUELTAS().filter((x) => x.id === 'ra-peg'); else r.vueltas.push(...SUELTAS());
      return r;
    };
    v.dayPublished = async () => (o.sinPlan ? false : true);
    v.pasarReserva = anota('pasar', { pax: 2 }); v.setVueltaDriver = anota('conductor', { notified: 2 });
    v.delegateRoute = anota('delegar', { notified: 1 }); v.setRouteDelegated = anota('devolver');
    v.adminManualRouteSetTimes = anota('horas', { notified: 2, driver_notified: true }); v.adminCancelReservation = anota('cancelar');
    v.listDelegateContacts = async () => [{ id: 'k1', name: 'Óscar Peña', phone: '3009990001' }, { id: 'k2', name: 'Wilson Gil', phone: '3009990002' }];
    v.listAuxiliares = async () => []; v.listCrewAliases = async () => []; v.listResidencesAdmin = async () => []; v.saveCrewAliases = async () => null;
    v.listPrerutas = async (d) => (d === D && o.prerutas ? [{ id: 'pre-1', day: D, slot: '21:00', created_at: '2026-10-12T02:00:00Z', estado: 'ok', resumen: { pedidos: 16, vueltas: 9 }, texto: o.prerutas }] : []);
    const guarda0 = v.saveRoutePlan; v.saveRoutePlan = async (...a) => { window.__c.push(['publicar', a[0], a[1].length]); return guarda0(...a); };
    real = v;
  } });
};
export async function abrir(b, port, { ancho = 1440, alto = 900, dedo = false, lista = true, listo, hora = '2026-10-11T21:10:00-05:00', ...o } = {}) {
  const c = await b.newContext({ viewport: { width: ancho, height: alto }, locale: 'es-CO', timezoneId: 'America/Bogota', hasTouch: dedo, isMobile: dedo, deviceScaleFactor: dedo ? 2 : 1 });
  await c.route('**/*', (r) => (r.request().url().startsWith(`http://localhost:${port}`) ? r.continue() : r.abort()));
  if (hora) await c.clock.install({ time: new Date(hora) });   // la víspera, 9:10 p. m.: cuando Julián arma el día
  await c.addInitScript({ path: FIX }); await c.addInitScript(dobles, o);
  const p = await c.newPage(); p.errores = [];
  p.on('pageerror', (e) => p.errores.push(e.message));
  p.preguntas = []; p.on('dialog', (d) => { p.preguntas.push(d.message()); d.accept(); });
  await p.goto(`http://localhost:${port}/${lista ? '?lista=1' : ''}#preview-admin`);
  await p.waitForFunction(() => document.querySelector('#app-shell.admin-shell') && typeof window.setTab === 'function');
  await p.evaluate(() => { state.profile = Object.assign({}, state.profile, { role: 'admin' }); window.setTab('routes'); });
  await p.waitForSelector(listo || (lista ? '.al-v, .al-va > .al-i' : '#rv2-list .rv2-row'), { timeout: 20000 });
  await p.waitForTimeout(350);
  return p;
}
export async function terminar(b, srv, codigo) { await Promise.race([b.close(), new Promise((r) => setTimeout(r, 4000))]); srv.kill(); process.exit(codigo); }
