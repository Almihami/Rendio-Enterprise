// FIX-rendio-orden-ruta-21dic · QA · CONTRATO base ↔ pantalla, con las dos piezas REALES.
//
// Carga en PGlite la función real `admin_manual_route_set_times` (la de 0171 y, después de
// aplicar 0200, la nueva) y conecta con ella la pantalla real (admin-rutas-v2.js +
// admin-ruta-julian.js en jsdom): `Api.adminManualRouteSetTimes` llama a la base de verdad
// y `getPublishedPlan` relee las paradas de la base (stop_order y hora). No hay respuestas
// inventadas: lo que la pantalla pinta es lo que la base devolvió.
//
//   cd rendio-backend
//   PGLITE_PATH=<carpeta @electric-sql/pglite> node --import <cargador: pg vacío + jsdom> scripts/orden-ruta-contrato-pglite.test.mjs
//   FRONT_DIR=<carpeta rendio-turnos de 8fb3013> FIX_DIR=<fixtures> ...  → «pantalla vieja contra función nueva»
//
// Sin red: nunca toca dev ni producción. Gente FICTICIA con los nombres del caso del 21-dic.
// El día de la ruta es el del fixture de la pantalla (12-oct-2026); la fecha no cambia la cuenta.
process.env.TZ = 'America/Bogota';
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const MIGRACION = path.join(AQUI, '..', 'supabase', 'migrations', '0200_orden_por_hora.sql');
const APP = (process.env.FRONT_DIR || path.join(AQUI, '..', '..', 'rendio-turnos')).replace(/\\/g, '/').replace(/\/?$/, '/');
const FIX = (process.env.FIX_DIR || path.join(AQUI, 'fixtures')).replace(/\\/g, '/').replace(/\/?$/, '/');
const read = (f) => fs.readFileSync(APP + f, 'utf8');
const DIA = '2026-10-12';
const at = (hm) => `${DIA}T${hm}:00-05:00`;
const hm = (x) => new Date(new Date(x).getTime() - 5 * 3600000).toISOString().slice(11, 16);
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d(:?\d\d)?)$/;

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

const { db } = await abrirBase({ hasta: 199 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const como = async (perfil) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [perfil ? JSON.stringify({ sub: perfil, role: 'authenticated' }) : '']);
const sistema = () => como(null);
async function caso(titulo, fn) {
  console.log('\n' + titulo);
  await db.exec('BEGIN');
  try { await fn(); }
  catch (e) { t('el caso corre sin romperse', false, e.message + (e.stack ? ' · ' + e.stack.split('\n')[1] : '')); }
  finally { try { await db.exec('ROLLBACK'); } catch (_) { /* ya cerrada */ } await sistema(); }
}

// ── El mundo en la base ─────────────────────────────────────────────────────────────
async function mundo() {
  await sistema();
  await q(`SELECT set_config('rendio.no_acomodar', 'on', true)`);
  const fx = await fixtures(db);
  const jefe = await user(db, fx.org, 'admin', 'Julián Jefe');
  await q(`UPDATE public.app_settings SET route_service_min = 2, route_airport_buffer_min = 10 WHERE id = 'singleton'`);
  for (const conjunto of [fx.olivar, fx.llano]) for (let i = 0; i < 3; i++) {
    await q(`INSERT INTO public.route_trip_legs (direction, kind, from_residence_id, started_at, ended_at, minutes, service_day, hour_local, ref_hour, day_type)
             VALUES ('home_to_airport', 'casa_aeropuerto', $1, now(), now(), 22, current_date, 12, 12, 'normal')`, [conjunto]);
  }
  let n = 0;
  const salida = async (nombre, conjunto, pres) => {
    const u = await user(db, fx.org, 'auxiliar', nombre + ' ' + (++n));
    const a = (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, conjunto])).id;
    const r = (await one(`INSERT INTO public.reservations (auxiliar_profile_id, direction, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
      VALUES ($1, 'home_to_airport', 'requested', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`, [a, at(pres), conjunto])).id;
    return { nombre, r };
  };
  const AL = await salida('Alejandra', fx.olivar, '17:00'), JA = await salida('Javier', fx.olivar, '17:02'), LI = await salida('Lina', fx.llano, '16:50');
  const ruta = async (ini, dl, paradas) => {
    const ra = (await one(`INSERT INTO public.route_assignments (direction, status, planned_start_at, deadline_at, organization_id, pool, auto_created, manual_day)
      VALUES ('home_to_airport', 'planned', $1::timestamptz, $2::timestamptz, $3, true, true, $4::date) RETURNING id`, [at(ini), dl ? at(dl) : null, fx.org, DIA])).id;
    const ids = {}; let i = 0;
    for (const p of paradas) ids[p.p.nombre] = (await one(`INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at)
      VALUES ($1, $2, $3, $4::timestamptz) RETURNING id`, [ra, p.p.r, ++i, at(p.eta)])).id;
    return { ra, ids };
  };
  // La que dejó el sistema el 21-dic: Alejandra 15:45, Javier 16:00, Lina 16:15, «Deben estar» 16:50.
  const sistemaRuta = () => ruta('15:45', '16:50', [{ p: AL, eta: '15:45' }, { p: JA, eta: '16:00' }, { p: LI, eta: '16:15' }]);
  const llamarSql = async (ra, args) => {
    await como(jefe);
    try {
      const r = (await one(`SELECT public.admin_manual_route_set_times($1::uuid, $2::jsonb, $3::timestamptz, $4::timestamptz) r`,
        [ra, JSON.stringify(args.stops || []), args.start || null, args.deadline || null])).r;
      return JSON.parse(JSON.stringify(r));   // como lo recibe el cliente: pasó por JSON
    } finally { try { await sistema(); } catch (_) { /* transacción abortada por un error esperado */ } }
  };
  const filas = (ra) => q(`SELECT rs.id, rs.stop_order, rs.status, rs.estimated_arrival_at eta, split_part(pr.full_name, ' ', 1) nombre
      FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
      JOIN public.auxiliar_profiles ax ON ax.id = r.auxiliar_profile_id JOIN public.profiles pr ON pr.id = ax.profile_id
     WHERE rs.route_assignment_id = $1 ORDER BY rs.stop_order`, [ra]);
  const nombres = async (ra) => (await filas(ra)).map((x) => x.nombre).join(' > ');
  return { ...fx, jefe, ruta, sistemaRuta, llamarSql, filas, nombres, AL, JA, LI };
}

// ── La pantalla real, conectada a la base ───────────────────────────────────────────
const NOMBRES = { Alejandra: 'Alejandra Romero Mejía', Javier: 'Javier Gomez Neira', Lina: 'Lina Correa Arroyave' };
const CLAVE = { Alejandra: 'H', Javier: 'M', Lina: 'N' };
const PRES = { rH: '17:00', rM: '17:02', rN: '16:50' };
const iso = (d) => new Date(d).toISOString().replace('Z', '+00:00');   // como lo manda PostgREST
async function pantalla(w0, ra) {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  const errors = [];
  w.console.error = (...a) => { errors.push(a.map((x) => (x && x.message) || String(x)).join(' ')); };
  w.addEventListener('error', (e) => errors.push(e.message));
  w.RENDIO_CONFIG = {};
  w.state = { settings: { route_traffic_factor: 1 }, profile: { id: 'jefe', role: 'admin' } };
  w.toast = () => {};
  w.confirm = () => true;
  w.escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  w.$ = (s) => w.document.querySelector(s); w.$$ = (s) => w.document.querySelectorAll(s);
  w.fetch = async () => { throw new Error('sin red'); };
  w.eval(fs.readFileSync(FIX + 'fake-leaflet.js', 'utf8'));
  w.eval(fs.readFileSync(FIX + 'rutas-v2-dia.js', 'utf8'));
  w.RV2Fixture.instalarFetch(w);
  w.Api = {};
  w.RV2Fixture.instalar(w.Api, { publicado: true });
  const plan0 = w.Api.listRoutePlanning;
  w.Api.listRoutePlanning = async (tipo, day) => {
    const r = await plan0(tipo, day);
    if (r) Object.keys(CLAVE).forEach((nm) => { const k = 'r' + CLAVE[nm]; if (r.aux[k]) { r.aux[k].n = NOMBRES[nm]; r.aux[k].dl = PRES[k]; r.aux[k].type = 'sal'; } });
    return r;
  };
  const otras = w.RV2Fixture.vueltas().filter((v) => !v.pendientes.some((x) => ['res-H', 'res-M', 'res-N'].includes(x.rid)));
  // La vuelta del caso se lee de la BASE cada vez que la pantalla relee el día.
  const solaDeBase = async () => {
    const r = await one(`SELECT planned_start_at, deadline_at FROM public.route_assignments WHERE id = $1`, [ra]);
    const fs_ = await w0.filas(ra);
    return { id: ra, type: 'sal', status: 'planned', startAt: iso(r.planned_start_at), deadlineAt: r.deadline_at ? iso(r.deadline_at) : null, pool: true, autoCreated: true, paraTomar: false, manualDay: DIA,
      vehicleId: null, planCar: null, carro: 'Carro', placa: null, cap: 4, driverProfileId: null, conductor: 'Sin conductor', delegated: false, atendidas: [],
      pendientes: fs_.map((s) => ({ stopId: s.id, rid: 'res-' + CLAVE[s.nombre], order: s.stop_order, status: s.status || 'pending', etaAt: iso(s.eta), name: NOMBRES[s.nombre] })) };
  };
  w.Api.getPublishedPlan = async () => ({ vueltas: [...otras, await solaDeBase()], publicado: true });
  w.__respuestas = [];
  w.Api.adminManualRouteSetTimes = async (id, args) => {
    const r = await w0.llamarSql(id, args);
    w.__respuestas.push(r);
    return r;
  };
  w.Api.setVueltaDriver = async () => ({});
  w.eval(read('admin-consola.js') + '\n' + read('admin-rutas.js') + '\n' + read('admin-rutas-v2.js') + '\n' + read('admin-ruta-julian.js') +
    '\n;window.__T = { rt, renderRoutes, rtLoad };');
  w.document.querySelector('section[data-panel="routes"]').classList.remove('hidden');
  const qq = (s) => w.document.querySelector(s);
  const qa = (s) => [...w.document.querySelectorAll(s)];
  const click = (el) => { if (!el) throw new Error('no existe el elemento'); el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); };
  const poner = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  await w.__T.renderRoutes();
  await wait(60);
  return {
    w, errors, q: qq, qa, click, poner,
    fila: () => qq('#rv2-list .rv2-row--sola'),
    ins: () => qa('#rv2-sheet .rj-h-in'),
    orden: () => qa('#rv2-sheet .rj-h-row .rj-h-p span').map((s) => (txt(s) || '').split(' ')[0]),
    chips: () => qa('#rv2-list .rv2-row--sola .rv2-p .nm').map((n) => txt(n).split(' ')[0]),
    toast: () => txt(qq('#rv2-toast')),
    // 22-dic-2026 (Asignación limpia): «Cambiar hora» va en la hoja «⋯» de la fila; es el mismo botón data-rj-hora.
    abrir: async (p) => { p.click(p.fila().querySelector('[data-act="masfila"]')); await wait(20); p.click(p.q('#rv2-sheet [data-rj-hora]')); await wait(30); },
    recargar: async () => { await w.RendioRutasV2.cargarDia(DIA); await wait(80); },
  };
}

const NUEVA = (() => { try { return /auxPedido/.test(read('admin-rutas-v2.js')); } catch (_) { return false; } })();
console.log(`Pantalla: ${APP}  (${NUEVA ? 'NUEVA, la de la rama' : 'VIEJA, sin los cambios del 21-dic'})`);

// ═════════ FASE 1 · base con la función de 0171 (la de producción hoy) ═════════
if (NUEVA) await caso('P1 · Pantalla NUEVA contra la función VIEJA (0171): guarda, no falla, y avisa que falta la 0200 si reordenó', async () => {
  const w0 = await mundo(); const R = await w0.sistemaRuta();
  const p = await pantalla(w0, R.ra);
  t('la fila muestra la llegada: «15:45 → 16:50» (el «Deben estar» de la ruta)', /15:45 → 16:50/.test(txt(p.fila().querySelector('.when'))), txt(p.fila().querySelector('.when')));
  await p.abrir(p);
  // Lina primera subiéndola dos veces y con «Deben estar» 16:50.
  p.click(p.q('#rv2-sheet .rj-h-row:nth-child(3) [data-rj="sube"]')); p.click(p.q('#rv2-sheet .rj-h-row:nth-child(2) [data-rj="sube"]')); await wait(10);
  t('la hoja deja a Lina de primera con 15:45', p.orden().join() === 'Lina,Alejandra,Javier' && p.ins()[0].value === '15:45', p.orden().join() + ' ' + p.ins().map((x) => x.value));
  p.click(p.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(150);
  const r = p.w.__respuestas[0];
  t('la función vieja contestó sin orden, llegada ni tarde', r && !('orden' in r) && !('llegada' in r) && !('tarde' in r), r && Object.keys(r));
  t('la pantalla no se rompió (sin errores de script)', p.errors.length === 0, p.errors);
  t('avisa «falta la actualización 0200» porque reordenó y la base no renumera', /falta la actualización 0200/.test(p.toast()), p.toast());
  t('las horas sí quedaron guardadas en la base (Lina 15:45, Alejandra 16:00, Javier 16:15)', (await w0.filas(R.ra)).map((x) => x.nombre + hm(x.eta)).join() === 'Alejandra16:00,Javier16:15,Lina15:45', (await w0.filas(R.ra)).map((x) => x.nombre + hm(x.eta)));
  t('la base vieja NO renumeró: stop_order sigue Alejandra > Javier > Lina', (await w0.nombres(R.ra)) === 'Alejandra > Javier > Lina', await w0.nombres(R.ra));
  await wait(100);
  t('la lista, releída de la base, sigue en el orden viejo (nada se simula)', p.chips().join() === 'Alejandra,Javier,Lina', p.chips().join());
  // Ronda 2: con stop_order desordenado respecto de las horas, la hoja saca las filas por hora de recogida.
  await p.abrir(p);
  t('la hoja ordena las filas por hora de recogida aunque la base tenga otro stop_order: Lina 15:45, Alejandra 16:00, Javier 16:15', p.orden().join() === 'Lina,Alejandra,Javier' && p.ins().slice(0, 3).map((x) => x.value).join() === '15:45,16:00,16:15', p.orden().join() + ' ' + p.ins().map((x) => x.value));
});

if (NUEVA) await caso('P1b · Pantalla NUEVA contra la función VIEJA: guardar sin reordenar da el aviso normal, sin «falta 0200»', async () => {
  const w0 = await mundo(); const R = await w0.sistemaRuta();
  const p = await pantalla(w0, R.ra);
  await p.abrir(p);
  p.poner(p.ins()[3], '16:45');
  p.click(p.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(150);
  t('guarda y el aviso es el normal, sin «falta 0200»', p.w.__respuestas.length === 1 && !/0200/.test(p.toast()) && /horas cambiadas|ahora a las/.test(p.toast()), p.toast());
  t('sin errores de script', p.errors.length === 0, p.errors);
});

// ═════════ Se aplica 0200 ═════════
console.log('\nAplicando 0200 (estricta)…');
const sts = await aplicar(db, MIGRACION);
t(`0200 se aplica entera (${sts} sentencias)`, sts > 0);

if (NUEVA) {
// ═════════ FASE 2 · el contrato, mirando la respuesta cruda ═════════
for (const zona of ['UTC', 'America/Bogota']) await caso('C · CONTRATO (sesión en ' + zona + '): la respuesta REAL de la 0200 tiene los nombres, tipos, formato de hora y signo que lee la pantalla', async () => {
  {
    const w0 = await mundo(); const R = await w0.sistemaRuta();
    await db.exec(`SET LOCAL TIME ZONE '${zona}'`);
    const r = await w0.llamarSql(R.ra, { stops: [{ stop_id: R.ids.Alejandra, at: at('16:00') }, { stop_id: R.ids.Javier, at: at('16:15') }, { stop_id: R.ids.Lina, at: at('16:30') }], deadline: at('17:05') });
    console.log(`  — zona de la sesión: ${zona}`);
    t(`[${zona}] claves de la respuesta: las 5 de antes + orden, llegada, tarde`, Object.keys(r).sort().join() === 'deadline,driver_notified,id,llegada,notified,orden,start,tarde', Object.keys(r).sort());
    t(`[${zona}] orden[]: solo stop_id (uuid) y stop_order (entero), uno por parada y de la misma ruta`, Array.isArray(r.orden) && r.orden.length === 3
      && r.orden.every((o) => Object.keys(o).sort().join() === 'stop_id,stop_order' && UUID.test(o.stop_id) && Number.isInteger(o.stop_order))
      && r.orden.every((o) => Object.values(R.ids).includes(o.stop_id)), r.orden);
    t(`[${zona}] llegada: ISO con zona, y la hora de Bogotá es 16:54`, typeof r.llegada === 'string' && ISO.test(r.llegada) && hm(r.llegada) === '16:54', r.llegada);
    t(`[${zona}] tarde[]: exactamente stop_id, nombre, presentacion, llegada, holgura_min`, Array.isArray(r.tarde) && r.tarde.length === 3
      && r.tarde.every((x) => Object.keys(x).sort().join() === 'holgura_min,llegada,nombre,presentacion,stop_id'), r.tarde.map((x) => Object.keys(x)));
    t(`[${zona}] stop_id es uuid y es el de la parada; nombre es SOLO el primer nombre`, r.tarde.every((x) => UUID.test(x.stop_id) && Object.values(R.ids).includes(x.stop_id) && /^[A-Za-zÁ-ú]+$/.test(x.nombre)), r.tarde.map((x) => x.nombre));
    t(`[${zona}] presentacion y llegada: ISO con zona (la pantalla las convierte a hora de Bogotá)`, r.tarde.every((x) => ISO.test(x.presentacion) && ISO.test(x.llegada)), r.tarde);
    t(`[${zona}] holgura_min es número entero; signo: negativo = llega DESPUÉS de presentarse`, r.tarde.every((x) => Number.isInteger(x.holgura_min)) && r.tarde.find((x) => x.nombre === 'Lina').holgura_min === -4 && r.tarde.find((x) => x.nombre === 'Alejandra').holgura_min === 6, r.tarde.map((x) => x.nombre + ':' + x.holgura_min));
    const lina = r.tarde.find((x) => x.nombre === 'Lina');
    t(`[${zona}] la holgura es presentación − llegada, en minutos, y coincide con las horas que trae la misma fila`, r.tarde.every((x) => Math.round((Date.parse(x.presentacion) - Date.parse(x.llegada)) / 60000) === x.holgura_min), r.tarde);
    t(`[${zona}] misma instancia de tiempo en las dos zonas: Lina presenta 16:50 hora de Bogotá`, hm(lina.presentacion) === '16:50', lina.presentacion);
  }
  // Lo que lee la pantalla de verdad: el guardarHora toma nombre, presentacion y holgura_min.
  const src = read('admin-ruta-julian.js');
  const lee = ['t.nombre', 't.presentacion', 't.holgura_min', 'r.tarde', 'r.orden'].every((k) => src.includes(k));
  t('el código de la pantalla lee `nombre`, `presentacion`, `holgura_min`, `tarde` y `orden` (los nombres que devuelve la base)', lee);
  t('la pantalla NO lee `llegada` ni `stop_id` de la respuesta (no los necesita; no hay desajuste posible)', !/r\.llegada|t\.llegada|\.stop_id\s*===\s*t\.stop_id/.test(src));
});

// ═════════ FASE 3 · el caso real de punta a punta ═════════
await caso('E · El caso real del 21-dic de punta a punta (pantalla real + base real)', async () => {
  const w0 = await mundo(); const R = await w0.sistemaRuta();
  const p = await pantalla(w0, R.ra);
  const f0 = txt(p.fila().querySelector('.when'));
  t('1) la fila de la ruta del sistema muestra la llegada: «15:45 → 16:50»', /15:45 → 16:50/.test(f0), f0);
  t('1b) con lo que armó el sistema nadie se marca tarde en la fila (Deben estar 16:50 = presentación de Lina)', !/se presenta/.test(f0), f0);
  await p.abrir(p);
  // El guardado de las 13:00:48: la primera recogida a las 16:00 corre las demás (16:15, 16:30) y el «Deben estar» (17:05).
  p.poner(p.ins()[0], '16:00');
  t('2) la hoja queda 16:00, 16:15, 16:30 y «Deben estar» 17:05 (como el guardado de las 13:00:48)', p.ins().map((x) => x.value).join() === '16:00,16:15,16:30,17:05', p.ins().map((x) => x.value));
  p.click(p.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(30);
  const av = txt(p.q('#rj-h-aviso'));
  t('3) ANTES de guardar avisa y no llama a la base', !p.q('#rj-h-aviso').hidden && p.w.__respuestas.length === 0, av);
  t('3b) dice quién: Lina (16:50), Alejandra (17:00), Javier (17:02)', /Lina se presenta 16:50/.test(av) && /Alejandra se presenta 17:00/.test(av) && /Javier se presenta 17:02/.test(av), av);
  p.click(p.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(200);
  const r = p.w.__respuestas[0];
  t('4) «Guardar de todos modos» llamó a la base REAL una vez', p.w.__respuestas.length === 1 && r && hm(r.llegada) === '16:54', r && r.llegada);
  const tx = p.toast();
  console.log('     aviso de después de guardar: «' + tx + '»');
  t('5) DESPUÉS de guardar dice quién llega tarde: Lina, con sus minutos y su presentación', /Lina llega 4 min después de su presentación \(16:50\)/.test(tx), tx);
  t('5b) [H-1] NO dice «llega … después de su presentación» de quien llega ANTES de presentarse (Alejandra y Javier llegan 6 y 8 min antes)',
    !/Alejandra llega \d+ min después/.test(tx) && !/Javier llega \d+ min después/.test(tx), tx);
  t('5d) [H-1] Alejandra y Javier salen «a tiempo, con solo N min de margen»; Lina primero', /Alejandra llega a tiempo, con solo 6 min de margen \(17:00\)/.test(tx) && /Javier llega a tiempo, con solo 8 min de margen \(17:02\)/.test(tx) && tx.indexOf('Lina') < tx.indexOf('Alejandra'), tx);
  t('5e) [H-2] antes de guardar habla de «deben estar 17:05», no de «la ruta llega»', /deben estar 17:05/.test(av) && !/la ruta llega/.test(av) && /Con «Deben estar» a las 17:05/.test(av), av);
  t('5f) [H-2] la fila habla de «deben estar 17:05» y «Recoge → deben estar en JMC»', /deben estar 17:05/.test(txt(p.fila().querySelector('.when'))) && /Recoge → deben estar en JMC/.test(txt(p.fila().querySelector('.when'))) && !/la ruta llega/.test(txt(p.fila().querySelector('.when'))), txt(p.fila().querySelector('.when')));
  t('5c) el aviso de la pantalla y el de la base se pueden contrastar: «Deben estar» 17:05 (pantalla, 15 min) y llegada calculada 16:54 (base, 4 min)', /15 min después/.test(txt(p.q('#rj-h-aviso')) || av) && /4 min/.test(tx), av + ' | ' + tx);
  t('6) las horas quedaron guardadas aunque se avisó (no bloquea)', (await w0.filas(R.ra)).map((x) => hm(x.eta)).join() === '16:00,16:15,16:30');
  // El arreglo que quería el jefe: subir a Lina de primera.
  await wait(60);
  t('7) la lista, releída de la base, sigue Alejandra, Javier, Lina (el orden no cambió porque no se movió a nadie)', p.chips().join() === 'Alejandra,Javier,Lina', p.chips().join());
  await p.abrir(p);
  p.click(p.q('#rv2-sheet .rj-h-row:nth-child(3) [data-rj="sube"]')); p.click(p.q('#rv2-sheet .rj-h-row:nth-child(2) [data-rj="sube"]')); await wait(10);
  t('8) subir a Lina dos veces: Lina 16:00, Alejandra 16:15, Javier 16:30', p.orden().join() === 'Lina,Alejandra,Javier' && p.ins().slice(0, 3).map((x) => x.value).join() === '16:00,16:15,16:30', p.orden().join() + ' ' + p.ins().map((x) => x.value));
  p.poner(p.ins()[3], '16:50');
  p.click(p.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(30);
  t('8b) con «Deben estar» 16:50 (no pasa de la presentación de Lina) NO hay aviso previo: guarda de una vez', p.w.__respuestas.length === 2, txt(p.q('#rj-h-aviso')));
  await wait(200);
  t('9) la base renumeró: stop_order es Lina, Alejandra, Javier (1, 2, 3)', (await w0.nombres(R.ra)) === 'Lina > Alejandra > Javier' && (await w0.filas(R.ra)).map((x) => x.stop_order).join() === '1,2,3', await w0.nombres(R.ra));
  t('9b) las fichas de la pantalla, releídas de la base, quedan Lina, Alejandra, Javier', p.chips().join() === 'Lina,Alejandra,Javier', p.chips().join());
  console.log('     aviso: «' + p.toast() + '»');
  const r2 = p.w.__respuestas[1];
  t('9c) la respuesta trae `orden` y la pantalla NO dice «falta la 0200»', Array.isArray(r2.orden) && !/0200/.test(p.toast()), p.toast());
  t('9d) la hora grande de la fila es la de Lina (16:00) y la llegada 16:50', /16:00 → 16:50/.test(txt(p.fila().querySelector('.when'))), txt(p.fila().querySelector('.when')));
  // La app del conductor lee por stop_order.
  const conductor = (await q(`SELECT split_part(pr.full_name, ' ', 1) nombre FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
     JOIN public.auxiliar_profiles ax ON ax.id = r.auxiliar_profile_id JOIN public.profiles pr ON pr.id = ax.profile_id WHERE rs.route_assignment_id = $1 ORDER BY rs.stop_order`, [R.ra])).map((x) => x.nombre).join();
  t('10) la lectura del conductor (order por stop_order, api.js 4235/5021) ve Lina, Alejandra, Javier', conductor === 'Lina,Alejandra,Javier', conductor);
  t('11) sin errores de script en toda la sesión', p.errors.length === 0, p.errors);
});

await caso('E2 · El arreglo con horas que sí llegan: Lina 15:45, Alejandra 15:55, Javier 16:10 y «Deben estar» 16:50 → nadie tarde', async () => {
  const w0 = await mundo(); const R = await w0.sistemaRuta();
  // Se parte de lo que quedó tras las 13:00:48 (16:00, 16:15, 16:30 · 17:05).
  await w0.llamarSql(R.ra, { stops: [{ stop_id: R.ids.Alejandra, at: at('16:00') }, { stop_id: R.ids.Javier, at: at('16:15') }, { stop_id: R.ids.Lina, at: at('16:30') }], deadline: at('17:05') });
  const p = await pantalla(w0, R.ra);
  t('la fila (ruta de las 16:00 con «Deben estar» 17:05) marca a los tres en rojo', p.fila().dataset.s === 'risk' && /Lina se presenta 16:50/.test(txt(p.fila().querySelector('.when'))), txt(p.fila().querySelector('.when')));
  await p.abrir(p);
  p.click(p.q('#rv2-sheet .rj-h-row:nth-child(3) [data-rj="sube"]')); p.click(p.q('#rv2-sheet .rj-h-row:nth-child(2) [data-rj="sube"]')); await wait(10);
  p.poner(p.ins()[0], '15:45'); p.poner(p.ins()[1], '15:55'); p.poner(p.ins()[2], '16:10'); p.poner(p.ins()[3], '16:50');
  p.click(p.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(200);
  const r = p.w.__respuestas[0];
  t('la base responde llegada 16:34 y `tarde` vacío', r && hm(r.llegada) === '16:34' && Array.isArray(r.tarde) && r.tarde.length === 0, r);
  t('el orden de las fichas queda Lina, Alejandra, Javier', p.chips().join() === 'Lina,Alejandra,Javier', p.chips().join());
  t('el aviso es el normal, sin «después de su presentación»', !/después de su presentación/.test(p.toast()) && /ahora a las 15:45/.test(p.toast()), p.toast());
  t('la fila ya no está en riesgo', p.fila().dataset.s !== 'risk', p.fila().dataset.s);
});

// ═════════ FASE 4 · lo de antes sigue igual ═════════
await caso('R · Lo de antes: ruta sin «Deben estar», parada arrancada, tripulante, llegada', async () => {
  const w0 = await mundo();
  // Ruta sin «Deben estar» (deadline null): guardar horas no rompe y la pantalla no pinta llegada.
  const R = await w0.ruta('16:00', null, [{ p: w0.AL, eta: '16:00' }, { p: w0.JA, eta: '16:15' }, { p: w0.LI, eta: '16:30' }]);
  const p = await pantalla(w0, R.ra);
  t('sin «Deben estar» la fila queda como antes: solo la hora, sin flecha de llegada ni avisos', /^16:00/.test(txt(p.fila().querySelector('.when'))) && !/16:00 → /.test(txt(p.fila().querySelector('.when'))) && !/se presenta/.test(txt(p.fila().querySelector('.when'))), txt(p.fila().querySelector('.when')));
  await p.abrir(p);
  p.click(p.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(200);
  t('guardar sin «Deben estar» no pide confirmación y la base contesta', p.w.__respuestas.length === 1 && !txt(p.q('#rj-h-aviso')), p.w.__respuestas.length);
  t('…y no hay errores de script', p.errors.length === 0, p.errors);
  // Parada ya arrancada: la función sigue rechazando.
  const w1 = await mundo(); const R1 = await w1.sistemaRuta();
  await q(`UPDATE public.route_stops SET status = 'arrived' WHERE id = $1`, [R1.ids.Alejandra]);
  await db.exec('SAVEPOINT zz'); let err = null;
  try { await w1.llamarSql(R1.ra, { stops: [{ stop_id: R1.ids.Lina, at: at('15:50') }] }); } catch (e) { err = e; await db.exec('ROLLBACK TO SAVEPOINT zz'); }
  t('parada ya arrancada: la función rechaza con «ya arrancó» y no cambia nada', err && /ya arrancó/.test(err.message) && (await w1.nombres(R1.ra)) === 'Alejandra > Javier > Lina', err && err.message);
  // Tripulante
  await sistema();
  const w2 = await mundo(); const R2 = await w2.sistemaRuta();
  const aux = await user(db, w2.org, 'auxiliar', 'Intruso');
  await como(aux);
  await db.exec('SAVEPOINT zz2'); let e2 = null;
  try { await q(`SELECT public.admin_manual_route_set_times($1::uuid, '[]'::jsonb, NULL, $2::timestamptz)`, [R2.ra, at('17:10')]); } catch (e) { e2 = e; await db.exec('ROLLBACK TO SAVEPOINT zz2'); }
  await sistema();
  t('un tripulante no puede llamar la función: «Solo un jefe»', e2 && /Solo un jefe/.test(e2.message), e2 && e2.message);
});
}

// ═════════ FASE 5 · pantalla VIEJA (8fb3013) contra la función NUEVA ═════════
if (!NUEVA) await caso('V · Pantalla VIEJA (8fb3013) contra la función NUEVA (0200): sigue funcionando y ya reordena', async () => {
  const w0 = await mundo(); const R = await w0.sistemaRuta();
  const p = await pantalla(w0, R.ra);
  t('la pantalla vieja pinta la ruta del sistema (3 fichas, orden de la base)', p.chips().join() === 'Alejandra,Javier,Lina', p.chips().join());
  await p.abrir(p);
  t('la hoja vieja trae sus campos de hora (3 recogidas + «Deben estar») y no tiene ↑ ↓', p.ins().length === 4 && !p.q('#rv2-sheet [data-rj="sube"]'), p.ins().length);
  // El jefe pone a Lina primera a mano, cambiando las horas: Lina 15:45, Alejandra 15:55, Javier 16:10.
  p.poner(p.ins()[0], '15:55'); p.poner(p.ins()[1], '16:10'); p.poner(p.ins()[2], '15:45'); p.poner(p.ins()[3], '16:50');
  p.click(p.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(200);
  const r = p.w.__respuestas[0];
  t('la función nueva contestó con orden, llegada y tarde', r && Array.isArray(r.orden) && 'llegada' in r && Array.isArray(r.tarde), r && Object.keys(r));
  t('la pantalla vieja ignora lo nuevo sin fallar: aviso normal y sin errores de script', p.errors.length === 0 && /horas cambiadas|ahora a las/.test(p.toast()) && !/después de su presentación/.test(p.toast()), p.toast() + ' ' + p.errors);
  t('la base renumeró por hora: Lina > Alejandra > Javier', (await w0.nombres(R.ra)) === 'Lina > Alejandra > Javier', await w0.nombres(R.ra));
  t('la pantalla vieja, al releer, muestra las fichas en el orden nuevo', p.chips().join() === 'Lina,Alejandra,Javier', p.chips().join());
  // El caso de las 13:00:48 con la pantalla vieja: sin aviso previo, guarda igual (la base lo aguanta y devuelve tarde).
  const w1 = await mundo(); const R1 = await w1.sistemaRuta();
  const p1 = await pantalla(w1, R1.ra);
  await p1.abrir(p1);
  p1.poner(p1.ins()[0], '16:00');
  p1.click(p1.q('#rv2-sheet [data-rj="hora-ok"]')); await wait(200);
  const rr = p1.w.__respuestas[0];
  t('pantalla vieja + guardado de las 13:00: guarda sin avisar (la pantalla vieja no sabe) y la base trae a los tres en `tarde`', rr && rr.tarde.length === 3 && (await w1.filas(R1.ra)).map((x) => hm(x.eta)).join() === '16:00,16:15,16:30' && p1.errors.length === 0, rr && rr.tarde);
});

console.log(`\n${ok} bien, ${fallas.length} mal`);
if (fallas.length) fallas.forEach((f) => console.log('  ✗ ' + f));
await db.close();
process.exit(fallas.length ? 1 : 0);
