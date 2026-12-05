// 0194 · El sistema no deshace lo que arma el jefe — verificación en la base LOCAL (PGlite).
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0194-pglite.mjs
//
// Arma la base en memoria con las migraciones 0001–0183 (las funciones del acomodo
// quedan como en producción: 0184–0186 nunca se aplicaron), REPRODUCE lo del 5-dic
// (el acomodo saca a Leslie del combo que el jefe acaba de publicar), aplica 0194 y
// comprueba que ya no pasa. Gente FICTICIA con los nombres del caso; sin red: nunca
// toca dev ni producción.
// Qué NO cubre: PostgREST, el JWT real, pg_cron corriendo, la push de verdad, la app.
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DOWN = path.join(AQUI, '..', 'down_migrations', '0194_el_sistema_no_deshace_al_jefe.down.sql');
const { db } = await abrirBase({ hasta: 183 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

// Quién guarda: un jefe, un conductor, un tripulante… o nadie (el sistema: cron).
const como = async (perfil) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [perfil ? JSON.stringify({ sub: perfil, role: 'authenticated' }) : '']);
const sistema = () => como(null);
async function caso(titulo, fn) {
  console.log('\n' + titulo);
  await db.exec('BEGIN');
  try { await fn(); }
  catch (e) { t('el caso corre sin romperse', false, e.message + (e.where ? ' · ' + String(e.where).split('\n')[0] : '')); }
  finally { await db.exec('ROLLBACK'); await sistema(); }
}

const man = (await one(`SELECT ((now() AT TIME ZONE 'America/Bogota')::date + 1)::text d`)).d;   // el día de la ruta: mañana
const at = (h) => `${man}T${h.length === 5 ? h + ':00' : h}-05:00`;
const hm = (x) => new Date(new Date(x).getTime() - 5 * 3600000).toISOString().slice(11, 16).replace(/^0/, '');
const ms = (x) => (x ? new Date(x).getTime() : null);
const huella = async () => (await one(`SELECT md5(p.prosrc) h FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'acomodar_eventualidades'`)).h;

// El mundo: una organización con un jefe, dos conductores y los desembarques de producción.
async function mundo() {
  await sistema();
  await q(`SELECT set_config('rendio.no_acomodar', 'on', true)`);   // armar el plan no dispara el acomodo al pedir
  const fx = await fixtures(db);
  await q(`UPDATE public.app_settings SET route_deplane_min = 30, route_deplane_av_nac_min = 30, route_deplane_av_int_min = 40,
             route_deplane_js_nac_min = 30, route_deplane_js_int_min = 40, route_deplane_wingo_min = 35 WHERE id = 'singleton'`);
  const jefe = await user(db, fx.org, 'admin', 'Julián Jefe');
  const drv = async (name) => { const u = await user(db, fx.org, 'driver', name); return { u, dp: (await one(`INSERT INTO public.driver_profiles (profile_id) VALUES ($1) RETURNING id`, [u])).id }; };
  const JD = await drv('Julián David Conductor'), JE = await drv('Juan Esteban Conductor');
  let n = 0;
  const trip = async (name) => { const u = await user(db, fx.org, 'auxiliar', name + ' ' + (++n)); return { u, a: (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, fx.olivar])).id, name }; };
  const pide = async (X, h, vuelo, lugar = null) => (await one(`INSERT INTO public.reservations (auxiliar_profile_id, direction, status_a2h, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, notes, service_level, reserve_place)
      VALUES ($1, 'airport_to_home', 'scheduled', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, $4, 'shared', $5) RETURNING id, flight_code`,
      [X.a, at(h), fx.olivar, vuelo ? `Vuelo ${vuelo}.` : null, lugar])).id;
  const vuelo = async (code, prog, real, estado, aterrizo = null) => q(`INSERT INTO public.flight_statuses (organization_id, flight_code, flight_date, direction, sched_at, estimated_at, actual_at, status, delay_min, source, fetched_at)
      VALUES ($1, $2, $3::date, 'airport_to_home', $4::timestamptz, $5::timestamptz, $6::timestamptz, $7, round(extract(epoch FROM ($5::timestamptz - $4::timestamptz)) / 60)::int, 'mock', now())`,
      [fx.org, code, man, at(prog), at(real), aterrizo ? at(aterrizo) : null, estado]);
  // Una vuelta de llegada. `quien` = perfil que la guarda (el jefe) o null (el sistema).
  const vuelta = async (quien, dp, h, rids, extra = {}) => {
    await como(quien);
    const ra = (await one(`INSERT INTO public.route_assignments (driver_profile_id, direction, status, planned_start_at, plan_car, organization_id, pool, auto_created)
      VALUES ($1, 'airport_to_home', 'planned', $2::timestamptz, 'Carro 2', $3, true, $4) RETURNING id`, [dp, at(h), fx.org, !!extra.auto])).id;
    let i = 0;
    for (const rid of rids) await q(`INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order) VALUES ($1, $2, $3)`, [ra, rid, ++i]);
    await sistema();
    return ra;
  };
  const barrer = async (h) => { await sistema(); return (await one(`SELECT public.acomodar_eventualidades($1::timestamptz) r`, [at(h)])).r; };
  // to_jsonb: sirve antes y después de 0194 (jefe_at todavía no existe en el caso 1).
  const vueltaDe = async (rid) => { const x = await one(`SELECT to_jsonb(ra) j FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id WHERE rs.reservation_id = $1`, [rid]); return x ? x.j : null; };
  const gente = async (ra) => (await q(`SELECT reservation_id rid FROM public.route_stops WHERE route_assignment_id = $1 ORDER BY stop_order`, [ra])).map((x) => x.rid);
  const avisos = async (prof, like = '%') => q(`SELECT title, body, dedupe_key FROM public.notification_outbox WHERE profile_id = $1 AND (title ILIKE $2 OR body ILIKE $2) ORDER BY created_at`, [prof, like]);
  const ra = async (id) => one(`SELECT * FROM public.route_assignments WHERE id = $1`, [id]);
  return { ...fx, jefe, JD, JE, trip, pide, vuelo, vuelta, barrer, vueltaDe, gente, avisos, ra };
}

// El combo del 5-dic: Laura (P57449, ya aterrizó 10:19:50), Sindi (de reserva en JMC, 10:40)
// y Leslie (AV9270, programado 10:50, viene a las 10:36). El jefe lo publica a las 10:55.
async function comboDelJefe(w) {
  const LAURA = await w.trip('Laura Nathaly'), SINDI = await w.trip('Sindi Lorena'), LESLIE = await w.trip('Leslie Acosta');
  const rLaura = await w.pide(LAURA, '10:43', 'P57449'), rSindi = await w.pide(SINDI, '10:40', null, 'aero'), rLeslie = await w.pide(LESLIE, '10:50', 'AV9270');
  await w.vuelo('P57449', '10:43', '10:20:32', 'landed', '10:19:50');
  await w.vuelo('AV9270', '10:50', '10:36:27', 'in_air');
  const V = await w.vuelta(w.jefe, w.JD.dp, '10:55', [rLaura, rSindi, rLeslie]);
  return { LAURA, SINDI, LESLIE, rLaura, rSindi, rLeslie, V };
}

console.log(`Día de la ruta: ${man}`);
const h0175 = await huella();

await caso('1 · ANTES de 0194 (como hoy en producción): el sistema saca a Leslie del combo del jefe', async () => {
  const w = await mundo(); const c = await comboDelJefe(w);
  const fc = await one(`SELECT flight_code FROM public.reservations WHERE id = $1`, [c.rLeslie]);
  t('el pedido de Leslie quedó con su vuelo AV9270', fc.flight_code === 'AV9270', fc);
  const r = await w.barrer('10:35');
  const v = await w.vueltaDe(c.rLeslie);
  t('a las 10:35 el acomodo la saca: queda en OTRA vuelta, armada por el sistema', v && v.id !== c.V && v.auto_created === true, { r, v });
  t('…que sale a las 11:10 (10:36 + 30 min de desembarque)', v && hm(v.planned_start_at) === '11:10', v && hm(v.planned_start_at));
  t('en el combo del jefe quedan solo Laura y Sindi', (await w.gente(c.V)).join() === [c.rLaura, c.rSindi].join());
  const av = await w.avisos(w.jefe, '%su vuelo cambió de hora%');
  t('y al jefe le suena un aviso por la vuelta nueva de Leslie («su vuelo cambió de hora»; el avión venía ADELANTADO)', av.length >= 1 && /Leslie/.test(av[0].body), await w.avisos(w.jefe));
  t('a Leslie: «Te armamos una vuelta»', (await w.avisos(c.LESLIE.u, 'Te armamos una vuelta%')).length === 1, await w.avisos(c.LESLIE.u));
});

// Una vuelta sola del jefe con la hora que él puso (pedido 16:10 → vuelta 16:25) y el vuelo A TIEMPO.
async function solaDelJefe(w) {
  const NORA = await w.trip('Nora Puntual');
  const rNora = await w.pide(NORA, '16:10', 'AV9468');
  await w.vuelo('AV9468', '16:10', '16:12', 'in_air');
  const V = await w.vuelta(w.jefe, w.JD.dp, '16:25', [rNora]);
  return { NORA, rNora, V };
}
await caso('1b · ANTES de 0194: vuelo A TIEMPO y aun así le corre la hora a la vuelta del jefe', async () => {
  const w = await mundo(); const c = await solaDelJefe(w);
  await w.barrer('15:45');
  const d = await w.ra(c.V);
  t('la vuelta del jefe pasa sola de 16:25 a 16:45 (16:12 + 30 de desembarque)', hm(d.planned_start_at) === '16:45', hm(d.planned_start_at));
  t('al conductor: «Tu vuelta cambió de hora · El vuelo viene tarde» (no venía tarde)', (await w.avisos(w.JD.u, '%El vuelo viene tarde%')).length === 1, await w.avisos(w.JD.u));
  t('a la tripulante: «Tu vuelo viene tarde»', (await w.avisos(c.NORA.u, '%Tu vuelo viene tarde%')).length === 1, await w.avisos(c.NORA.u));
});

console.log('\n2 · Aplicar 0194');
try { const n = await aplicar(db, '0194_el_sistema_no_deshace_al_jefe.sql'); t(`0194 corre entera (${n} sentencias)`, true); }
catch (e) { t('0194 corre entera', false, e.message); console.log('\nNo se pudo aplicar.'); process.exit(1); }
try { await aplicar(db, '0194_el_sistema_no_deshace_al_jefe.sql'); t('se puede aplicar dos veces', true); }
catch (e) { t('se puede aplicar dos veces', false, e.message); }
{
  const cols = (await q(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'route_assignments' AND column_name IN ('jefe_at', 'jefe_by')`)).map((x) => x.column_name).sort().join();
  t('route_assignments tiene jefe_at y jefe_by', cols === 'jefe_at,jefe_by', cols);
  const p = await one(`SELECT has_function_privilege('authenticated', 'public.acomodar_eventualidades(timestamptz)', 'EXECUTE') a, has_function_privilege('authenticated', 'public.ra_marca_jefe()', 'EXECUTE') b`);
  t('ni el acomodo ni la marca quedan abiertos a los usuarios', p.a === false && p.b === false, p);
}

await caso('3 · DESPUÉS: el mismo combo del 5-dic — Leslie se queda donde el jefe la puso', async () => {
  const w = await mundo(); const c = await comboDelJefe(w);
  const antes = await w.ra(c.V);
  t('la vuelta que publicó el jefe quedó marcada (jefe_at, jefe_by = el jefe)', !!antes.jefe_at && antes.jefe_by === w.jefe, [antes.jefe_at, antes.jefe_by]);
  const r = await w.barrer('10:35');
  t('a las 10:35 el acomodo no mueve a nadie', r.vuelos === 0 && r.errores === 0, r);
  t('Laura, Sindi y Leslie siguen en el combo del jefe', (await w.gente(c.V)).join() === [c.rLaura, c.rSindi, c.rLeslie].join(), await w.gente(c.V));
  const d = await w.ra(c.V);
  t('con la misma hora (10:55) y el mismo conductor', ms(d.planned_start_at) === ms(antes.planned_start_at) && d.driver_profile_id === w.JD.dp, [hm(d.planned_start_at)]);
  t('sin aviso a los jefes (son 11 min: no pesa)', (await w.avisos(w.jefe)).length === 0, await w.avisos(w.jefe));
  t('sin aviso a Leslie ni al conductor', (await w.avisos(c.LESLIE.u)).length === 0 && (await w.avisos(w.JD.u)).length === 0);
  t('sin eventualidad de «vuelo retrasado»', (await one(`SELECT count(*)::int n FROM public.incidents WHERE reservation_id = $1`, [c.rLeslie])).n === 0);
  const r2 = await w.barrer('10:40'); const r3 = await w.barrer('10:45');
  t('las pasadas de las 10:40 y 10:45 tampoco la tocan', r2.vuelos === 0 && r3.vuelos === 0 && (await w.gente(c.V)).length === 3, [r2, r3]);
});

await caso('3b · DESPUÉS: vuelo a tiempo o adelantado → a la vuelta del jefe no se le toca la hora', async () => {
  const w = await mundo(); const c = await solaDelJefe(w);
  const r = await w.barrer('15:45');
  const d = await w.ra(c.V);
  t('la vuelta sigue a las 16:25, como la puso el jefe', hm(d.planned_start_at) === '16:25' && r.vuelos === 0, { r, h: hm(d.planned_start_at) });
  t('nadie recibe «el vuelo viene tarde»', (await one(`SELECT count(*)::int n FROM public.notification_outbox`)).n === 0, await q(`SELECT title FROM public.notification_outbox`));
  await q(`UPDATE public.flight_statuses SET estimated_at = $1::timestamptz, delay_min = 9 WHERE flight_code = 'AV9468'`, [at('16:19')]);
  await w.barrer('15:50');
  t('con 9 min de atraso tampoco (menos de 10 no es «tarde»)', hm((await w.ra(c.V)).planned_start_at) === '16:25');
  await q(`UPDATE public.flight_statuses SET estimated_at = $1::timestamptz, delay_min = 25, status = 'delayed' WHERE flight_code = 'AV9468'`, [at('16:35')]);
  await w.barrer('15:55');
  t('si el vuelo SÍ se atrasa (25 min), la vuelta se corre como siempre: 17:05', hm((await w.ra(c.V)).planned_start_at) === '17:05', hm((await w.ra(c.V)).planned_start_at));
  t('y ahí sí se le avisa al conductor', (await w.avisos(w.JD.u, 'Tu vuelta cambió de hora')).length === 1);
});

await caso('3c · DESPUÉS: en un combo del jefe, alguien con el vuelo un poco tarde → se queda y no suena nada', async () => {
  const w = await mundo();
  const PILI = await w.trip('Pili Poco'), QUIM = await w.trip('Quim Reserva');
  const rPili = await w.pide(PILI, '08:00', 'AV7777'), rQuim = await w.pide(QUIM, '08:35', null, 'aero');
  await w.vuelo('AV7777', '08:00', '08:12', 'delayed');           // +12: sale 8:42, la vuelta es a las 8:35
  const V = await w.vuelta(w.jefe, w.JD.dp, '08:35', [rPili, rQuim]);
  const r = await w.barrer('07:40');
  t('Pili sigue en el combo de las 8:35', (await w.gente(V)).join() === [rPili, rQuim].join() && hm((await w.ra(V)).planned_start_at) === '8:35' && r.vuelos === 0, r);
  t('sin avisos (7 min de espera no pesa)', (await one(`SELECT count(*)::int n FROM public.notification_outbox`)).n === 0);
});

await caso('4 · Vuelta del jefe y un vuelo que SÍ viene muy tarde: no se saca, se avisa una vez con la hora', async () => {
  const w = await mundo();
  const ANA = await w.trip('Ana Tarde'), BEA = await w.trip('Bea Reserva');
  const rAna = await w.pide(ANA, '12:20', 'AV1111'), rBea = await w.pide(BEA, '13:00', null, 'aero');
  await w.vuelo('AV1111', '12:20', '13:10', 'delayed');
  const V = await w.vuelta(w.jefe, w.JD.dp, '13:00', [rAna, rBea]);
  const r = await w.barrer('12:30');
  t('Ana sigue en la vuelta del jefe, a la misma hora', (await w.gente(V)).join() === [rAna, rBea].join() && hm((await w.ra(V)).planned_start_at) === '13:00', r);
  let av = await w.avisos(w.jefe);
  t('al jefe le llega UN aviso: «Un vuelo viene tarde: no moví a nadie»', av.length === 1 && /no moví a nadie/.test(av[0].title), av);
  t('…que dice cuándo baja (13:10), cuándo saldría (13:40) y la hora de la vuelta (13:00, con Julián)',
    av[0] && /baja a las 13:10/.test(av[0].body) && /saldría hacia las 13:40/.test(av[0].body) && /sale de JMC a las 13:00 con Julián/.test(av[0].body) && /AV1111/.test(av[0].body), av[0]);
  t('el aviso cabe entero (≤ 300 letras) y no asume si es él o ella', av[0] && av[0].body.length < 300 && /pasa a esa persona a otra\.$/.test(av[0].body), av[0] && av[0].body);
  await w.barrer('12:35'); await w.barrer('12:40');
  av = await w.avisos(w.jefe);
  t('las pasadas siguientes no repiten el aviso', av.length === 1, av.length);
  await q(`UPDATE public.flight_statuses SET estimated_at = $1::timestamptz, delay_min = 85 WHERE flight_code = 'AV1111'`, [at('13:45')]);
  await w.barrer('12:45');
  av = await w.avisos(w.jefe);
  t('si el vuelo se atrasa media hora más, avisa otra vez (saldría 14:15)', av.length === 2 && /saldría hacia las 14:15/.test(av[1].body), av.map((x) => x.body));
  t('Ana nunca salió de su vuelta', (await w.gente(V)).join() === [rAna, rBea].join());
  t('a Ana no se le dice nada', (await w.avisos(ANA.u)).length === 0);
});

await caso('5 · Vuelta que armó el SISTEMA y ningún jefe tocó: se sigue partiendo como antes', async () => {
  const w = await mundo();
  const CARO = await w.trip('Caro Tarde'), DANI = await w.trip('Dani Reserva');
  const rCaro = await w.pide(CARO, '14:25', 'AV2222'), rDani = await w.pide(DANI, '15:00', null, 'aero');
  await w.vuelo('AV2222', '14:25', '15:10', 'delayed');
  // El día está publicado: el jefe tiene otra vuelta ese día (si no, reubicar la deja «sin plan»).
  const OTRA = await w.trip('Otra Del Plan'); await w.vuelta(w.jefe, w.JE.dp, '12:00', [await w.pide(OTRA, '12:00', null, 'aero')]);
  const V = await w.vuelta(null, w.JD.dp, '15:00', [rCaro, rDani], { auto: true });
  t('la vuelta del sistema NO queda marcada', (await w.ra(V)).jefe_at === null);
  const r = await w.barrer('14:30');
  const v = await w.vueltaDe(rCaro);
  t('Caro sale de esa vuelta y queda en otra que sale 15:40 o después', v && v.id !== V && ms(v.planned_start_at) >= ms(at('15:40')), { r, v, inc: await q(`SELECT description, details FROM public.incidents WHERE reservation_id = $1`, [rCaro]) });
  t('Dani sigue en la de las 15:00', (await w.gente(V)).join() === rDani);
});

await caso('6 · Vuelta del sistema a la que el jefe le PASA a alguien: desde ahí es del jefe', async () => {
  const w = await mundo();
  const EVA = await w.trip('Eva Reserva'), FABI = await w.trip('Fabi Vuelo');
  const rEva = await w.pide(EVA, '17:00', null, 'aero'), rFabi = await w.pide(FABI, '16:20', 'AV3333');
  await w.vuelo('AV3333', '16:20', '16:20', 'scheduled');
  const V = await w.vuelta(null, w.JD.dp, '17:00', [rEva], { auto: true });
  await como(w.jefe);
  const p = (await one(`SELECT public.admin_pasar_reserva($1, $2) r`, [rFabi, V])).r;
  await sistema();
  const d = await w.ra(V);
  t('el jefe pasa a Fabi con «Pasar a…» y la vuelta queda marcada', p && p.id === V && !!d.jefe_at && d.jefe_by === w.jefe && d.auto_created === true, { p, jefe_at: d.jefe_at });
  await q(`UPDATE public.flight_statuses SET estimated_at = $1::timestamptz, delay_min = 60, status = 'delayed' WHERE flight_code = 'AV3333'`, [at('17:20')]);
  const r = await w.barrer('16:30');
  t('el vuelo de Fabi se atrasa una hora: sigue en la vuelta donde el jefe la puso', (await w.gente(V)).join() === [rEva, rFabi].join() && r.vuelos === 0, r);
  t('y el jefe recibe el aviso', (await w.avisos(w.jefe, '%no moví a nadie%')).length === 1, await w.avisos(w.jefe));
});

await caso('7 · Quien ya aterrizó no se saca «por el vuelo», tampoco de una vuelta del sistema', async () => {
  const w = await mundo();
  const GINA = await w.trip('Gina Tierra'), HUGO = await w.trip('Hugo Reserva');
  const rGina = await w.pide(GINA, '18:40', 'AV4444'), rHugo = await w.pide(HUGO, '19:00', null, 'aero');
  await w.vuelo('AV4444', '18:40', '18:42', 'landed', '18:42');
  const V = await w.vuelta(null, w.JD.dp, '19:00', [rGina, rHugo], { auto: true });
  const r = await w.barrer('18:45');
  t('Gina (en tierra desde las 18:42, «saldría» 19:12) se queda en la de las 19:00', (await w.gente(V)).join() === [rGina, rHugo].join() && r.vuelos === 0, r);
  t('sin avisos a nadie', (await one(`SELECT count(*)::int n FROM public.notification_outbox`)).n === 0);
});

await caso('8 · Lo que NO cambia: si vienen tarde TODOS, la vuelta entera se corre (nadie sale de ella)', async () => {
  const w = await mundo();
  const IRIS = await w.trip('Iris Sola');
  const rIris = await w.pide(IRIS, '19:25', 'AV5555');
  await w.vuelo('AV5555', '19:25', '20:10', 'delayed');
  const V = await w.vuelta(w.jefe, w.JD.dp, '20:00', [rIris]);
  const r = await w.barrer('19:30');
  const d = await w.ra(V);
  t('la vuelta de Iris pasa de 20:00 a 20:40, con el mismo conductor', hm(d.planned_start_at) === '20:40' && d.driver_profile_id === w.JD.dp && (await w.gente(V)).join() === rIris, { r, h: hm(d.planned_start_at) });
  t('al conductor: «Tu vuelta cambió de hora»', (await w.avisos(w.JD.u, 'Tu vuelta cambió de hora')).length === 1);
});

await caso('9 · La marca: solo cuando guarda un jefe', async () => {
  const w = await mundo();
  const X = await w.trip('Equis'); const rX = await w.pide(X, '21:00', null, 'aero');
  const a = await w.ra(await w.vuelta(w.jefe, w.JD.dp, '21:00', [rX]));
  t('un jefe crea la vuelta → marcada', !!a.jefe_at && a.jefe_by === w.jefe);
  const b = await w.vuelta(null, null, '21:10', []);
  t('el sistema (cron, sin sesión) crea una vuelta → sin marca', (await w.ra(b)).jefe_at === null);
  const c = await w.vuelta(w.jefe, null, '21:20', [], { auto: true });
  t('una vuelta automática que nace dentro de una acción del jefe → sin marca', (await w.ra(c)).jefe_at === null);
  await como(w.JD.u); await q(`UPDATE public.route_assignments SET updated_at = now() WHERE id = $1`, [b]); await sistema();
  t('un conductor la toca (tomar, iniciar) → sin marca', (await w.ra(b)).jefe_at === null);
  await como(X.u); await q(`UPDATE public.route_assignments SET updated_at = now() WHERE id = $1`, [b]); await sistema();
  t('un tripulante la mueve (cambió su vuelo) → sin marca', (await w.ra(b)).jefe_at === null);
  await como(w.jefe); await q(`UPDATE public.route_assignments SET driver_profile_id = $2 WHERE id = $1`, [b, w.JE.dp]); await sistema();
  const b2 = await w.ra(b);
  t('un jefe le pone conductor → marcada desde ese momento', !!b2.jefe_at && b2.jefe_by === w.jefe);
  await como(w.JD.u); await q(`UPDATE public.route_assignments SET updated_at = now() WHERE id = $1`, [b]); await sistema();
  t('la marca no se borra ni cambia después', ms((await w.ra(b)).jefe_at) === ms(b2.jefe_at) && (await w.ra(b)).jefe_by === w.jefe);
  // Como llega de verdad desde la app: rol «authenticated» (sin permiso de EXECUTE sobre la función de la marca).
  const d = await w.vuelta(null, w.JD.dp, '21:30', []);
  await como(w.jefe); await db.exec('SET ROLE authenticated');
  let err = null, n = 0;
  try { n = (await db.query(`UPDATE public.route_assignments SET plan_car = 'Carro 1' WHERE id = $1`, [d])).affectedRows; } catch (e) { err = e.message; }
  await db.exec('RESET ROLE'); await sistema();
  t('con el rol de la app (authenticated) el guardado del jefe pasa y marca la vuelta', !err && n === 1 && !!(await w.ra(d)).jefe_at, { err, n });
});

console.log('\n10 · El down devuelve todo');
try {
  await aplicar(db, DOWN);
  const cols = (await one(`SELECT count(*)::int n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'route_assignments' AND column_name IN ('jefe_at', 'jefe_by')`)).n;
  const trg = (await one(`SELECT count(*)::int n FROM pg_trigger WHERE tgname = 'trg_ra_marca_jefe'`)).n;
  t('sin columnas, sin disparador, y el acomodo vuelve a ser el de 0175 (letra por letra)', cols === 0 && trg === 0 && (await huella()) === h0175, { cols, trg });
  await caso('    …y con el down vuelve el comportamiento de antes', async () => {
    const w = await mundo(); const c = await comboDelJefe(w);
    await w.barrer('10:35');
    const v = await w.vueltaDe(c.rLeslie);
    t('el acomodo vuelve a sacar a Leslie', v && v.id !== c.V, v);
  });
} catch (e) { t('el down corre', false, e.message); }

console.log(`\n${ok} bien, ${fallas.length} mal`);
if (fallas.length) { console.log('MAL:\n  - ' + fallas.join('\n  - ')); process.exit(1); }
