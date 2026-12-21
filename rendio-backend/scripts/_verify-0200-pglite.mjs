// 0200 · «Cambiar hora» de una salida: el orden es el de las horas y avisa quién llega tarde
// — verificación en la base LOCAL (PGlite).
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0200-pglite.mjs
//   (si no hay `pg` instalado, _local-fixtures.mjs lo necesita para importar: usa un cargador que lo vacíe,
//    como con los otros _verify-NNNN-pglite)
//
// Arma la base en memoria con las migraciones 0001–0199 (set_times es la de 0171, la de
// producción), REPRODUCE el caso del 21-dic (Alejandra, Javier y Lina), aplica 0200 y
// comprueba el orden, el aviso `tarde`, que una llegada no cambia y que una parada arrancada
// sigue bloqueando. Gente FICTICIA con los nombres del caso; sin red: nunca toca dev ni producción.
// Qué NO cubre: PostgREST, el JWT real, la app, las horas de reub_leg medidas en producción
// (aquí se fijan con 3 mediciones de 22 min por conjunto).
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const MIGRACION = path.join(AQUI, '..', 'supabase', 'migrations', '0200_orden_por_hora.sql');
const DOWN = path.join(AQUI, '..', 'down_migrations', '0200_orden_por_hora.down.sql');
const MD5_0171 = 'c30655c80e93908dbbc0af5c3e913c74';   // md5(prosrc) de set_times en producción, 21-dic-2026
const { db } = await abrirBase({ hasta: 199 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

const como = async (perfil) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [perfil ? JSON.stringify({ sub: perfil, role: 'authenticated' }) : '']);
const sistema = () => como(null);
async function caso(titulo, fn) {
  console.log('\n' + titulo);
  await db.exec('BEGIN');
  try { await fn(); }
  catch (e) { t('el caso corre sin romperse', false, e.message + (e.where ? ' · ' + String(e.where).split('\n')[0] : '')); }
  finally { await db.exec('ROLLBACK'); await sistema(); }
}

// Un error esperado dentro de la transacción del caso la deja abortada: se protege con un SAVEPOINT.
const falla = async (fn) => {
  await db.exec('SAVEPOINT zz_e');
  try { await fn(); await db.exec('RELEASE SAVEPOINT zz_e'); return null; }
  catch (e) { await db.exec('ROLLBACK TO SAVEPOINT zz_e'); await sistema(); return e; }
};

const DIA = '2026-12-21';
const at = (h) => `${DIA}T${h}:00-05:00`;
const hm = (x) => new Date(new Date(x).getTime() - 5 * 3600000).toISOString().slice(11, 16);
const huellaSetTimes = async () => (await one(`SELECT md5(replace(p.prosrc, E'\\r', '')) h FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'admin_manual_route_set_times'`)).h;

// El mundo: una organización con un jefe, servicio 2 y colchón 10 (como producción), y
// trayectos medidos de 22 min de cada conjunto al aeropuerto.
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
  // Una persona con su pedido de SALIDA (presentación `pres`, hora de Bogotá).
  const salida = async (nombre, conjunto, pres) => {
    const u = await user(db, fx.org, 'auxiliar', nombre + ' ' + (++n));
    const a = (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, conjunto])).id;
    const r = (await one(`INSERT INTO public.reservations (auxiliar_profile_id, direction, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
      VALUES ($1, 'home_to_airport', 'requested', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`, [a, at(pres), conjunto])).id;
    return { nombre, r };
  };
  // Una vuelta del sistema (pool + auto_created, sin conductor) con sus paradas en el orden dado.
  const ruta = async (dir, ini, dl, paradas) => {
    const ra = (await one(`INSERT INTO public.route_assignments (direction, status, planned_start_at, deadline_at, organization_id, pool, auto_created, manual_day)
      VALUES ($1, 'planned', $2::timestamptz, $3::timestamptz, $4, true, true, $5::date) RETURNING id`, [dir, at(ini), dl ? at(dl) : null, fx.org, DIA])).id;
    const ids = {};
    let i = 0;
    for (const p of paradas) ids[p.p.nombre] = (await one(`INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at)
      VALUES ($1, $2, $3, $4::timestamptz) RETURNING id`, [ra, p.p.r, ++i, p.eta ? at(p.eta) : null])).id;
    return { ra, ids };
  };
  const llamar = async (ra, stops, { deadline = null, start = null } = {}) => {
    await como(jefe);
    try { return (await one(`SELECT public.admin_manual_route_set_times($1::uuid, $2::jsonb, $3::timestamptz, $4::timestamptz) r`,
      [ra, JSON.stringify(stops), start ? at(start) : null, deadline ? at(deadline) : null])).r; }
    finally { try { await sistema(); } catch (_) { /* la transacción quedó abortada por el error esperado */ } }
  };
  const orden = async (ra) => (await q(`SELECT rs.id, rs.stop_order, rs.estimated_arrival_at eta, split_part(pr.full_name, ' ', 1) nombre
      FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
      JOIN public.auxiliar_profiles ax ON ax.id = r.auxiliar_profile_id JOIN public.profiles pr ON pr.id = ax.profile_id
     WHERE rs.route_assignment_id = $1 ORDER BY rs.stop_order`, [ra]));
  const nombres = async (ra) => (await orden(ra)).map((x) => x.nombre).join(' > ');
  // Cuenta cuántas veces se escribió stop_order (para probar que «no renumera»).
  const contarOrden = async () => {
    await db.exec(`CREATE TABLE zz_cuenta_orden (n int);
      CREATE FUNCTION zz_cuenta() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO zz_cuenta_orden VALUES (1); RETURN NULL; END $$;
      CREATE TRIGGER zz_cuenta_t AFTER UPDATE OF stop_order ON public.route_stops FOR EACH ROW EXECUTE FUNCTION zz_cuenta()`);
    return async () => (await one(`SELECT count(*)::int n FROM zz_cuenta_orden`)).n;
  };
  // Las tres del 21-dic: presentaciones Lina 16:50, Alejandra 17:00, Javier 17:02 (ver 01-produccion.md).
  const tres = async () => {
    const AL = await salida('Alejandra', fx.olivar, '17:00'), JA = await salida('Javier', fx.olivar, '17:02'), LI = await salida('Lina', fx.llano, '16:50');
    return { AL, JA, LI };
  };
  return { ...fx, jefe, salida, ruta, llamar, orden, nombres, contarOrden, tres };
}
const CLAVES_VIEJAS = ['deadline', 'driver_notified', 'id', 'notified', 'start'];

console.log(`Día de la ruta: ${DIA}`);
t('en la base está la set_times de producción (md5 de 0171)', (await huellaSetTimes()) === MD5_0171, await huellaSetTimes());

await caso('0 · ANTES de 0200 (como hoy en producción): cambiar las horas no cambia el orden ni avisa', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '15:45', '16:50', [{ p: AL, eta: '15:45' }, { p: JA, eta: '16:00' }, { p: LI, eta: '16:15' }]);
  // El guardado de las 13:00:48: Alejandra 16:00, Javier 16:15, Lina 16:30, «Deben estar» 17:05.
  const r = await w.llamar(R.ra, [{ stop_id: R.ids.Alejandra, at: at('16:00') }, { stop_id: R.ids.Javier, at: at('16:15') }, { stop_id: R.ids.Lina, at: at('16:30') }], { deadline: '17:05' });
  t('guarda las horas y avisa a los tres tripulantes', r.notified === 3 && hm(r.start) === '16:00', r);
  t('la respuesta NO trae orden, llegada ni tarde', !('orden' in r) && !('llegada' in r) && !('tarde' in r), Object.keys(r));
  // Invertir las horas (Lina primera) tampoco reordena: el defecto que se corrige.
  await w.llamar(R.ra, [{ stop_id: R.ids.Lina, at: at('15:50') }, { stop_id: R.ids.Javier, at: at('16:05') }, { stop_id: R.ids.Alejandra, at: at('16:20') }]);
  t('con las horas invertidas el orden sigue siendo Alejandra > Javier > Lina', (await w.nombres(R.ra)) === 'Alejandra > Javier > Lina', await w.nombres(R.ra));
});

console.log('\nAplicando 0200 sobre la base (estricto, como en dev)…');
const sts = await aplicar(db, MIGRACION);
t(`0200 se aplica entera (${sts} sentencias)`, sts > 0);
t('la función quedó con 0200', (await one(`SELECT position('0200' in p.prosrc) > 0 ok FROM pg_proc p WHERE p.proname = 'admin_manual_route_set_times' AND p.pronamespace = 'public'::regnamespace`)).ok);
t('misma firma y un solo set_times (sin sobrecarga)', (await one(`SELECT count(*)::int n FROM pg_proc WHERE proname = 'admin_manual_route_set_times' AND pronamespace = 'public'::regnamespace`)).n === 1);
t('los permisos siguen: authenticated sí, anon no', (await one(`SELECT has_function_privilege('authenticated', 'public.admin_manual_route_set_times(uuid,jsonb,timestamptz,timestamptz)', 'EXECUTE') a,
  has_function_privilege('anon', 'public.admin_manual_route_set_times(uuid,jsonb,timestamptz,timestamptz)', 'EXECUTE') b`)).a === true
  && (await one(`SELECT has_function_privilege('anon', 'public.admin_manual_route_set_times(uuid,jsonb,timestamptz,timestamptz)', 'EXECUTE') b`)).b === false);
t('reub_leg sigue cerrada a la app (no se le cambiaron los permisos)', (await one(`SELECT has_function_privilege('authenticated', 'public.reub_leg(uuid,double precision,double precision,boolean,uuid,double precision,double precision,boolean)', 'EXECUTE') a`)).a === false);

await caso('1 · Invertir el orden cambiando las horas: stop_order único y en orden de hora', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '16:00', '17:05', [{ p: AL, eta: '16:00' }, { p: JA, eta: '16:15' }, { p: LI, eta: '16:30' }]);
  const r = await w.llamar(R.ra, [{ stop_id: R.ids.Lina, at: at('15:50') }, { stop_id: R.ids.Javier, at: at('16:05') }, { stop_id: R.ids.Alejandra, at: at('16:20') }]);
  const o = await w.orden(R.ra);
  t('el orden quedó Lina > Javier > Alejandra', o.map((x) => x.nombre).join(' > ') === 'Lina > Javier > Alejandra', o.map((x) => x.nombre));
  t('stop_order es 1, 2, 3 (único, sin huecos)', o.map((x) => x.stop_order).join() === '1,2,3', o.map((x) => x.stop_order));
  t('las horas van de menor a mayor en ese orden', o.every((x, i) => i === 0 || Date.parse(o[i - 1].eta) <= Date.parse(x.eta)));
  t('la respuesta trae `orden` igual al de la base', Array.isArray(r.orden) && r.orden.length === 3 && r.orden.every((x, i) => x.stop_id === o[i].id && x.stop_order === o[i].stop_order), r.orden);
  t('la hora de la vuelta es la de la primera recogida (15:50)', hm(r.start) === '15:50', r.start);
  t('lo que ya devolvía sigue en la respuesta', CLAVES_VIEJAS.every((k) => k in r), Object.keys(r));
  const rg = await one(`SELECT count(*)::int n FROM public.route_stops WHERE route_assignment_id = $1`, [R.ra]);
  t('no se perdió ni se duplicó ninguna parada', rg.n === 3);
});

await caso('1b · Empate de horas: queda el orden que tenían; sin hora, al final', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '16:00', '17:05', [{ p: AL, eta: '16:00' }, { p: JA, eta: '16:15' }, { p: LI, eta: '16:30' }]);
  await w.llamar(R.ra, [{ stop_id: R.ids.Lina, at: at('15:50') }, { stop_id: R.ids.Alejandra, at: at('16:10') }, { stop_id: R.ids.Javier, at: at('16:10') }]);
  t('Lina primero; Alejandra y Javier empatados conservan Alejandra > Javier', (await w.nombres(R.ra)) === 'Lina > Alejandra > Javier', await w.nombres(R.ra));
});

await caso('2 · Guardado que no cambia el orden: no se renumera ninguna parada', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '16:00', '17:05', [{ p: AL, eta: '16:00' }, { p: JA, eta: '16:15' }, { p: LI, eta: '16:30' }]);
  const veces = await w.contarOrden();
  const r = await w.llamar(R.ra, [{ stop_id: R.ids.Alejandra, at: at('15:50') }, { stop_id: R.ids.Javier, at: at('16:05') }, { stop_id: R.ids.Lina, at: at('16:20') }]);
  t('las horas cambiaron y el orden sigue Alejandra > Javier > Lina', (await w.nombres(R.ra)) === 'Alejandra > Javier > Lina');
  t('stop_order no se escribió ni una vez', (await veces()) === 0, await veces());
  t('la respuesta trae el mismo orden 1, 2, 3', r.orden.map((x) => x.stop_order).join() === '1,2,3', r.orden);
});

await caso('2b · Solo cambia el «Deben estar»: no se toca el orden aunque el guardado ya estuviera fuera de hora', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  // stop_order guardado Alejandra > Javier > Lina pero con horas que ya no van en ese orden.
  const R = await w.ruta('home_to_airport', '16:05', '17:05', [{ p: AL, eta: '16:20' }, { p: JA, eta: '16:05' }, { p: LI, eta: '16:30' }]);
  const veces = await w.contarOrden();
  const r = await w.llamar(R.ra, [], { deadline: '17:10' });
  t('el «Deben estar» cambió', hm(r.deadline) === '17:10', r.deadline);
  t('no se renumeró nada', (await veces()) === 0 && (await w.nombres(R.ra)) === 'Alejandra > Javier > Lina', await w.nombres(R.ra));
});

await caso('3 · El caso real del 21-dic: 16:00, 16:15, 16:30 con presentaciones 17:00, 17:02 y 16:50', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  // Como la dejó el sistema: Alejandra 15:45, Javier 16:00, Lina 16:15 (llegada 16:39, nadie tarde).
  const R = await w.ruta('home_to_airport', '15:45', '16:50', [{ p: AL, eta: '15:45' }, { p: JA, eta: '16:00' }, { p: LI, eta: '16:15' }]);
  const bien = await w.llamar(R.ra, [{ stop_id: R.ids.Alejandra, at: at('15:40') }]);
  t('con lo que armó el sistema (última 16:15 + 2 + 22) llega 16:39', hm(bien.llegada) === '16:39', bien.llegada);
  t('…y nadie queda en `tarde` (Lina tiene 11 min de holgura, el colchón es 10)', Array.isArray(bien.tarde) && bien.tarde.length === 0, bien.tarde);
  // El guardado de las 13:00:48.
  const r = await w.llamar(R.ra, [{ stop_id: R.ids.Alejandra, at: at('16:00') }, { stop_id: R.ids.Javier, at: at('16:15') }, { stop_id: R.ids.Lina, at: at('16:30') }], { deadline: '17:05' });
  t('la llegada estimada a JMC es 16:54 (16:30 + 2 + 22)', hm(r.llegada) === '16:54', r.llegada);
  t('las tres personas salen en `tarde`', r.tarde.length === 3, r.tarde);
  const por = Object.fromEntries(r.tarde.map((x) => [x.nombre, x]));
  t('Lina: presenta 16:50, holgura −4', por.Lina && hm(por.Lina.presentacion) === '16:50' && por.Lina.holgura_min === -4, por.Lina);
  t('Alejandra: presenta 17:00, holgura 6', por.Alejandra && hm(por.Alejandra.presentacion) === '17:00' && por.Alejandra.holgura_min === 6, por.Alejandra);
  t('Javier: presenta 17:02, holgura 8', por.Javier && hm(por.Javier.presentacion) === '17:02' && por.Javier.holgura_min === 8, por.Javier);
  t('cada fila trae stop_id, llegada y primer nombre', r.tarde.every((x) => x.stop_id && hm(x.llegada) === '16:54' && !/\s/.test(x.nombre)), r.tarde);
  t('van de la peor holgura a la mejor: Lina, Alejandra, Javier', r.tarde.map((x) => x.nombre).join() === 'Lina,Alejandra,Javier', r.tarde.map((x) => x.nombre));
  t('NO bloquea: las horas quedaron guardadas', (await w.orden(R.ra)).map((x) => hm(x.eta)).join() === '16:00,16:15,16:30');
  t('…y el «Deben estar» quedó en 17:05', hm(r.deadline) === '17:05', r.deadline);
  // El jefe lo corrige con la respuesta a la vista: Lina primera.
  const r2 = await w.llamar(R.ra, [{ stop_id: R.ids.Lina, at: at('15:45') }, { stop_id: R.ids.Alejandra, at: at('15:55') }, { stop_id: R.ids.Javier, at: at('16:10') }], { deadline: '16:50' });
  t('con Lina primera el orden queda Lina > Alejandra > Javier', (await w.nombres(R.ra)) === 'Lina > Alejandra > Javier', await w.nombres(R.ra));
  t('la llegada pasa a 16:34 (16:10 + 2 + 22) y `tarde` queda vacío', hm(r2.llegada) === '16:34' && r2.tarde.length === 0, { llegada: r2.llegada, tarde: r2.tarde });
});

await caso('4 · Una llegada (airport_to_home) se comporta igual que antes', async () => {
  const w = await mundo();
  const u = await user(db, w.org, 'auxiliar', 'Marta Llegada');
  const a = (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, w.olivar])).id;
  const rv = (await one(`INSERT INTO public.reservations (auxiliar_profile_id, direction, status_a2h, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
    VALUES ($1, 'airport_to_home', 'scheduled', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`, [a, at('16:40'), w.olivar])).id;
  const R = await w.ruta('airport_to_home', '17:00', null, [{ p: { nombre: 'Marta', r: rv }, eta: '17:00' }]);
  const veces = await w.contarOrden();
  const r = await w.llamar(R.ra, [], { start: '17:20' });
  t('la respuesta es la de siempre: solo id, start, deadline, notified, driver_notified', Object.keys(r).sort().join() === CLAVES_VIEJAS.join(), Object.keys(r));
  t('la hora de salida se movió a las 17:20', hm(r.start) === '17:20', r.start);
  t('no se escribió stop_order', (await veces()) === 0);
  const sin = await w.llamar(R.ra, [], { start: '17:20' });
  t('sin cambio: responde unchanged como antes', sin.unchanged === true && !('orden' in sin) && !('tarde' in sin), sin);
});

await caso('5 · Una parada ya arrancada sigue bloqueando', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '16:00', '17:05', [{ p: AL, eta: '16:00' }, { p: JA, eta: '16:15' }, { p: LI, eta: '16:30' }]);
  await q(`UPDATE public.route_stops SET status = 'arrived' WHERE id = $1`, [R.ids.Alejandra]);
  const err = await falla(() => w.llamar(R.ra, [{ stop_id: R.ids.Lina, at: at('15:50') }]));
  t('falla con «ya arrancó» (P0001) como antes', err && /ya arrancó/.test(err.message), err && err.message);
  t('no cambió ni el orden ni las horas', (await w.nombres(R.ra)) === 'Alejandra > Javier > Lina' && hm((await w.orden(R.ra))[2].eta) === '16:30');
});

await caso('5b · Solo un jefe: un tripulante sigue sin poder', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '16:00', '17:05', [{ p: AL, eta: '16:00' }, { p: JA, eta: '16:15' }, { p: LI, eta: '16:30' }]);
  const aux = await user(db, w.org, 'auxiliar', 'Intruso');
  await como(aux);
  const err = await falla(() => q(`SELECT public.admin_manual_route_set_times($1::uuid, '[]'::jsonb, NULL, $2::timestamptz)`, [R.ra, at('17:10')]));
  t('rechaza con «Solo un jefe»', err && /Solo un jefe/.test(err.message), err && err.message);
});

await caso('6 · Como authenticated (el rol de la app): la función llama a reub_leg aunque la app no pueda', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '16:00', '17:05', [{ p: AL, eta: '16:00' }, { p: JA, eta: '16:15' }, { p: LI, eta: '16:30' }]);
  await como(w.jefe);
  await db.exec('SET LOCAL ROLE authenticated');
  const directa = await falla(() => q(`SELECT public.reub_leg(NULL::uuid, NULL::double precision, NULL::double precision, true, NULL::uuid, NULL::double precision, NULL::double precision, true)`));
  await como(w.jefe);
  t('la app NO puede llamar reub_leg directo', directa && /permission denied/i.test(directa.message), directa && directa.message);
  const r = (await one(`SELECT public.admin_manual_route_set_times($1::uuid, $2::jsonb, NULL, NULL) r`,
    [R.ra, JSON.stringify([{ stop_id: R.ids.Lina, at: at('16:35') }])])).r;
  await db.exec('RESET ROLE');
  t('pero set_times, llamada como authenticated, sí calcula la llegada (16:59)', r && hm(r.llegada) === '16:59', r);
});

await caso('7 · Si la cuenta de llegada falla, el guardado sigue y avisa vacío', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '16:00', '17:05', [{ p: AL, eta: '16:00' }, { p: JA, eta: '16:15' }, { p: LI, eta: '16:30' }]);
  await db.exec(`CREATE OR REPLACE FUNCTION public.reub_leg(a_res uuid, a_lat double precision, a_lng double precision, a_air boolean,
      b_res uuid, b_lat double precision, b_lng double precision, b_air boolean) RETURNS numeric LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falla de prueba'; END $$`);
  const r = await w.llamar(R.ra, [{ stop_id: R.ids.Lina, at: at('15:50') }]);
  t('guardó (el orden cambió: Lina primera)', (await w.nombres(R.ra)) === 'Lina > Alejandra > Javier', await w.nombres(R.ra));
  t('llegada nula y tarde vacío, y la respuesta trae orden', r.llegada === null && Array.isArray(r.tarde) && r.tarde.length === 0 && r.orden.length === 3, r);
});

await caso('8 · La guardia de la migración: otra versión de la función NO se pisa', async () => {
  const w = await mundo(); void w;
  const guardia = fs.readFileSync(MIGRACION, 'utf8').split('DO $guard$')[1].split('$guard$;')[0];
  const bloque = `DO $guard$${guardia}$guard$`;
  // Con la de 0200 puesta: pasa (segunda vez).
  await db.exec(bloque);
  t('con la función de 0200 ya puesta, la guardia deja pasar', true);
  // Una función distinta (sin la marca 0200 ni la huella de 0171): aborta.
  await db.exec(`CREATE OR REPLACE FUNCTION public.admin_manual_route_set_times(p_route uuid, p_stops jsonb DEFAULT '[]'::jsonb, p_start timestamptz DEFAULT NULL, p_deadline timestamptz DEFAULT NULL)
    RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$`);
  const err = await falla(() => db.exec(bloque));
  t('con otra versión, aborta con el md5 que encontró', err && /0200: public\.admin_manual_route_set_times cambió/.test(err.message), err && err.message);
});

console.log('\nDevolviendo con el down y volviendo a aplicar…');
await aplicar(db, DOWN);
t('el down deja la función con el md5 de producción (0171)', (await huellaSetTimes()) === MD5_0171, await huellaSetTimes());
await caso('9 · Con el down puesto se comporta como antes', async () => {
  const w = await mundo(); const { AL, JA, LI } = await w.tres();
  const R = await w.ruta('home_to_airport', '16:00', '17:05', [{ p: AL, eta: '16:00' }, { p: JA, eta: '16:15' }, { p: LI, eta: '16:30' }]);
  const r = await w.llamar(R.ra, [{ stop_id: R.ids.Lina, at: at('15:50') }]);
  t('sin orden/llegada/tarde y sin renumerar', !('orden' in r) && !('tarde' in r) && (await w.nombres(R.ra)) === 'Alejandra > Javier > Lina', Object.keys(r));
});
await aplicar(db, MIGRACION);
t('se puede volver a aplicar 0200 después del down', (await one(`SELECT position('0200' in p.prosrc) > 0 ok FROM pg_proc p WHERE p.proname = 'admin_manual_route_set_times' AND p.pronamespace = 'public'::regnamespace`)).ok);
await aplicar(db, MIGRACION);
t('y aplicarla dos veces seguidas no rompe (idempotente)', true);

console.log(`\n${ok} bien, ${fallas.length} mal`);
if (fallas.length) { fallas.forEach((f) => console.log('  ✗ ' + f)); }
await db.close();
process.exit(fallas.length ? 1 : 0);
