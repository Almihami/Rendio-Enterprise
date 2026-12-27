// 0201 · Reparto en vivo — verificación en la base LOCAL (PGlite) + el motor de verdad.
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0201-pglite.mjs
//
// Arma la base en memoria con las migraciones 0001–0200, aplica 0201 y comprueba:
//   · la FOTO que arma la base (reparto_foto_de) con el contrato que lee el motor
//     (rendio-turnos/reparto-motor.js), y que el motor, alimentado por esa foto,
//     le da la llegada al conductor que llega primero y propone el cruce (el caso
//     del 22-dic, con gente FICTICIA);
//   · que una vuelta en curso dice a qué hora acaba, con marcas y con GPS;
//   · aplicar una propuesta (jefe), tomar y ofrecer vueltas (conductor), el
//     historial de quién cambió cada conductor y los permisos;
//   · el down.
// Sin red: nunca toca dev ni producción.
// Qué NO cubre: PostgREST y el JWT real, la Edge Function, la app, el push de
// verdad (aquí los avisos se cuentan en notification_outbox).
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const Reparto = require(path.join(AQUI, '..', '..', 'rendio-turnos', 'reparto-motor.js'));
const MIGRACION = path.join(AQUI, '..', 'supabase', 'migrations', '0201_reparto_en_vivo.sql');
const DOWN = path.join(AQUI, '..', 'down_migrations', '0201_reparto_en_vivo.down.sql');

const { db } = await abrirBase({ hasta: 200 });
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
const falla = async (fn) => {
  await db.exec('SAVEPOINT zz_e');
  try { await fn(); await db.exec('RELEASE SAVEPOINT zz_e'); return null; }
  catch (e) { await db.exec('ROLLBACK TO SAVEPOINT zz_e'); await sistema(); return e; }
};
const hm = (x) => new Date(new Date(x).getTime() - 5 * 3600000).toISOString().slice(11, 16);
const min = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 60000);

// ── El mundo ────────────────────────────────────────────────────────────────
// `base` es el «ahora» del caso (ISO). Las horas se dan en minutos desde `base`.
async function mundo(base) {
  await sistema();
  await q(`SELECT set_config('rendio.no_acomodar', 'on', true)`);
  const fx = await fixtures(db);
  const en = (m) => new Date(Date.parse(base) + m * 60000).toISOString();
  const jefe = await user(db, fx.org, 'admin', 'Julia Jefa');
  await q(`UPDATE public.app_settings SET route_service_min = 2, route_traffic_factor = 1.05, route_airport_factor = 0.8,
             despacho_activo = true, despacho_horizonte_min = 20, despacho_espera_max_min = 15 WHERE id = 'singleton'`);
  const res = { olivar: fx.olivar, llano: fx.llano };
  res.marinilla = (await one(`INSERT INTO public.residences (organization_id, name, latitude, longitude, sector) VALUES ($1, 'Torres de Marinilla', 6.1740, -75.3340, 'Marinilla') RETURNING id`, [fx.org])).id;
  res.carmen = (await one(`INSERT INTO public.residences (organization_id, name, latitude, longitude, sector) VALUES ($1, 'Portal del Carmen', 6.0850, -75.3350, 'El Carmen') RETURNING id`, [fx.org])).id;
  const coord = { olivar: [6.1523, -75.3781], llano: [6.1175, -75.4152], marinilla: [6.1740, -75.3340], carmen: [6.0850, -75.3350] };
  // Lo medido (3 viajes por conjunto y sentido, a las 12: franja sin peso propio).
  const medido = { olivar: [22, 20], llano: [18, 18], marinilla: [28, 30], carmen: [35, 33] };   // [casa→JMC, JMC→casa]
  for (const [k, [ca, ac]] of Object.entries(medido)) for (let i = 0; i < 3; i++) {
    await q(`INSERT INTO public.route_trip_legs (organization_id, direction, kind, from_residence_id, started_at, ended_at, minutes, service_day, hour_local, ref_hour, day_type)
             VALUES ($1, 'home_to_airport', 'casa_aeropuerto', $2, now() - interval '2 days', now() - interval '2 days', $3, current_date - 2, 12, 12, 'normal')`, [fx.org, res[k], ca]);
    await q(`INSERT INTO public.route_trip_legs (organization_id, direction, kind, to_residence_id, started_at, ended_at, minutes, service_day, hour_local, ref_hour, day_type)
             VALUES ($1, 'airport_to_home', 'aeropuerto_casa', $2, now() - interval '2 days', now() - interval '2 days', $3, current_date - 2, 12, 12, 'normal')`, [fx.org, res[k], ac]);
  }
  let n = 0;
  const conductor = async (nombre, { turno = true, placa } = {}) => {
    const u = await user(db, fx.org, 'driver', nombre);
    const dp = (await one(`INSERT INTO public.driver_profiles (profile_id) VALUES ($1) RETURNING id`, [u])).id;
    let veh = null;
    if (turno) {
      veh = (await one(`INSERT INTO public.vehicles (organization_id, internal_code, license_plate) VALUES ($1, $2, $3) RETURNING id`, [fx.org, 'C-' + placa, placa])).id;
      await q(`INSERT INTO public.shifts (organization_id, driver_id, vehicle_id, status, start_at) VALUES ($1, $2, $3, 'active', $4::timestamptz)`, [fx.org, dp, veh, en(-120)]);
    }
    return { u, dp, veh, nombre };
  };
  const persona = async (nombre, conj, dir, listoEn, extra = {}) => {
    const u = await user(db, fx.org, 'auxiliar', nombre + ' Prueba' + (++n));
    const a = (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, res[conj]])).id;
    const r = (await one(`INSERT INTO public.reservations (auxiliar_profile_id, direction, status_h2a, status_a2h, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level, flight_code, ground_ops)
      VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7, $8, $9, 'shared', $10, $11) RETURNING id`,
      [a, dir, dir === 'home_to_airport' ? 'requested' : null, dir === 'airport_to_home' ? 'scheduled' : null, en(listoEn), conj, coord[conj][0], coord[conj][1], res[conj], extra.vuelo || null, !!extra.tierra])).id;
    return { nombre, r, u, conj };
  };
  // Una vuelta. paradas: [{ p, eta (min desde base) }]
  const ruta = async (dir, iniEn, o, paradas) => {
    const ra = (await one(`INSERT INTO public.route_assignments (direction, status, planned_start_at, deadline_at, organization_id, pool, auto_created, driver_profile_id, manual_day)
      VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5, $6, $7, $8, ($3::timestamptz AT TIME ZONE 'America/Bogota')::date) RETURNING id`,
      [dir, o.status || 'planned', en(iniEn), o.limite != null ? en(o.limite) : null, 'org' in o ? o.org : fx.org, !!o.pool, !!o.auto, o.dp || null])).id;
    const ids = {};
    let i = 0;
    for (const p of paradas) ids[p.p.nombre] = (await one(`INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at)
      VALUES ($1, $2, $3, $4::timestamptz) RETURNING id`, [ra, p.p.r, ++i, p.eta != null ? en(p.eta) : null])).id;
    return { ra, ids };
  };
  const gps = (c, lat, lng, haceSeg = 20) => q(`INSERT INTO public.driver_locations (driver_profile_id, latitude, longitude, recorded_at) VALUES ($1, $2, $3, $4::timestamptz)`,
    [c.dp, lat, lng, new Date(Date.parse(base) - haceSeg * 1000).toISOString()]);
  const foto = async () => (await one(`SELECT public.reparto_foto_de($1, $2::timestamptz) f`, [fx.org, base])).f;
  const avisos = async (perfil, like) => (await one(`SELECT count(*)::int n FROM public.notification_outbox WHERE profile_id = $1 AND title ILIKE $2`, [perfil, like])).n;
  return { ...fx, base, en, jefe, res, coord, conductor, persona, ruta, gps, foto, avisos };
}
const vde = (f, ra) => f.vueltas.find((v) => v.ra === ra);
const cde = (f, dp) => f.conductores.find((c) => c.dp === dp);

console.log('\nAplicando 0201 sobre la base (estricto, como en dev)…');
const sts = await aplicar(db, MIGRACION);
t(`0201 se aplica entera (${sts} sentencias)`, sts > 0);
t('se puede aplicar dos veces (idempotente)', (await aplicar(db, MIGRACION)) === sts);

const priv = async (rol, firma) => (await one(`SELECT has_function_privilege($1, $2, 'EXECUTE') ok`, [rol, firma])).ok;
console.log('\nPermisos');
for (const f of ['public.admin_reparto_foto()', 'public.driver_reparto_foto()', 'public.admin_reparto_aplicar(jsonb)', 'public.driver_tomar_vuelta(uuid)', 'public.driver_ceder_vuelta(uuid,boolean)']) {
  t(`${f}: la app sí, anónimo no`, (await priv('authenticated', f)) === true && (await priv('anon', f)) === false);
}
for (const f of ['public.reparto_foto_de(uuid,timestamptz)', 'public.reparto_foto_servicio()', 'public.reparto_mover(uuid,uuid,text)', 'public.reparto_proponer(uuid,text,text,text)',
  'public.reparto_avisar(uuid,text,timestamptz,integer,text,text)', 'public.reparto_tiempos(uuid)', 'public.reparto_vuelta(uuid,uuid,timestamptz,double precision,double precision,integer,jsonb,numeric,numeric,boolean)', 'public.ra_log_conductor()']) {
  t(`${f}: cerrada a la app`, (await priv('authenticated', f)) === false && (await priv('anon', f)) === false);
}
t('los ajustes nacen apagados (y «tomar de un compañero», encendido)', await (async () => {
  const s = await one(`SELECT reparto_vivo v, reparto_auto_cambios a, reparto_conductor_toma c FROM public.app_settings WHERE id = 'singleton'`);
  return s.v === false && s.a === false && s.c === true;
})());
t('route_driver_log tiene RLS', (await one(`SELECT relrowsecurity r FROM pg_class WHERE oid = 'public.route_driver_log'::regclass`)).r === true);

// Un martes a las 5:40 a. m. de Bogotá, lejos de un cambio de turno (para que la foto no dependa de la hora en que corre la prueba).
const T = '2026-12-22T05:40:00-05:00';

await caso('1 · La foto: contrato, tiempos medidos y el caso del 22-dic con el motor', async () => {
  const w = await mundo(T);
  const A = await w.conductor('Andrés Primero', { placa: 'AAA111' }), B = await w.conductor('Bruno Segundo', { placa: 'BBB222' });
  const p1 = await w.persona('Uno', 'llano', 'home_to_airport', 50), p2 = await w.persona('Dos', 'olivar', 'home_to_airport', 70);
  const ana = await w.persona('Ana', 'marinilla', 'airport_to_home', 20, { tierra: true }), bea = await w.persona('Bea', 'marinilla', 'airport_to_home', 20, { tierra: true });
  const fabi = await w.persona('Fabi', 'carmen', 'home_to_airport', 140);
  const SA = await w.ruta('home_to_airport', 5, { dp: A.dp, limite: 50 }, [{ p: p1, eta: 5 }]);          // 5:45 desde Llanogrande
  const SB = await w.ruta('home_to_airport', 20, { dp: B.dp, limite: 70 }, [{ p: p2, eta: 20 }]);         // 6:00 desde El Olivar
  const L = await w.ruta('airport_to_home', 20, { pool: true, auto: true }, [{ p: ana }, { p: bea }]);    // 6:00 en JMC, en tierra
  const SC = await w.ruta('home_to_airport', 80, { dp: A.dp, limite: 140 }, [{ p: fabi, eta: 80 }]);      // 7:00 en El Carmen, de Andrés
  const vieja = await w.ruta('home_to_airport', -400, { dp: A.dp }, [{ p: await w.persona('Viejo', 'olivar', 'home_to_airport', -350), eta: -400 }]);
  const f = await w.foto();

  t('trae ahora, aeropuerto, cfg, modo, conductores y vueltas', !!f && f.ahora && f.aeropuerto.lat === 6.1645 && f.cfg.horizonte === 20 && f.cfg.esperaMax === 15 && Array.isArray(f.conductores) && Array.isArray(f.vueltas), Object.keys(f || {}));
  t('modo: despacho encendido, reparto en vivo y cambios automáticos apagados, tomar encendido', f.modo.despacho === true && f.modo.vivo === false && f.modo.auto === false && f.modo.toma === true, f.modo);
  t('cuenta lo medido (24 viajes, 4 conjuntos)', f.medido.viajes === 24 && f.medido.conjuntos === 4, f.medido);
  t('los dos conductores en turno, con su placa y cupo 4', f.conductores.length === 2 && cde(f, A.dp).turno && cde(f, A.dp).placa === 'AAA111' && cde(f, B.dp).cupo === 4 && cde(f, A.dp).corto === 'Andrés Primero', f.conductores);
  t('sin GPS reciente: gps nulo; sin cambio de turno cerca: sin «hasta» ni «desde»', f.conductores.every((c) => c.gps === null && c.hasta == null && c.desde == null), f.conductores);
  t('entran las 4 vueltas de la ventana y no la de hace casi 7 horas', f.vueltas.length === 4 && !vde(f, vieja.ra), f.vueltas.map((v) => v.ra));
  const sa = vde(f, SA.ra), sb = vde(f, SB.ra), l = vde(f, L.ra), sc = vde(f, SC.ra);
  t('salida de Llanogrande: dura lo medido (2 de servicio + 18 a JMC)', sa.tipo === 'sal' && sa.estado === 'pendiente' && Number(sa.dur) === 20 && sa.fin.air === true && sa.ini.air === false, sa);
  t('…sale a las 5:45, tiene límite (la presentación) y su conductor', hm(sa.t0) === '05:45' && hm(sa.limite) === '06:30' && sa.dp === A.dp && sa.jefe === true && sa.pool === false, sa);
  t('salida de El Carmen: de JMC a la casa son los 33 medidos', Number(sc.jmc_ini) === 33 && Number(sc.dur) === 37, sc);
  t('llegada en tierra: sale a la hora en que están listas (6:00), sin conductor y en espera', l.tipo === 'lle' && hm(l.t0) === '06:00' && l.dp === null && l.pool === true && l.jefe === false, l);
  t('…dura lo medido de JMC a Marinilla (30) + 2 de la primera entrega; de vuelta a JMC, 28', Number(l.dur) === 32 && Number(l.fin_jmc) === 28 && l.pax === 2 && l.quien === 'Ana, Bea' && l.zona === 'Torres de Marinilla', l);
  t('…se puede tomar desde 40 min antes', hm(l.tomable_desde) === '05:20', l.tomable_desde);

  // El motor de verdad, con esta foto.
  const plan = Reparto.planear(f);
  const cL = plan.cambios.find((c) => c.ra === L.ra), cC = plan.cambios.find((c) => c.ra === SC.ra);
  t('motor: la llegada va a Andrés, que llega primero a JMC (no a Bruno)', !!cL && cL.a === A.dp, plan.cambios);
  t('…esperan ~11 min, no 30', cL && cL.espera >= 9 && cL.espera <= 13, cL);
  t('motor: y propone pasarle a Bruno la salida de El Carmen (el cruce)', !!cC && cC.de === A.dp && cC.a === B.dp && cC.tarde === 0, cC);
  t('…en UNA propuesta con los dos cambios y su porqué', plan.propuestas.length === 1 && plan.propuestas[0].cambios.length === 2 && plan.propuestas[0].cambios.every((c) => c.porque.length > 10), plan.propuestas);
  t('el orden de conductores es «quién llega primero a JMC»: Andrés, Bruno', plan.conductores.map((c) => c.dp).join() === [A.dp, B.dp].join(), plan.conductores.map((c) => c.corto + ' ' + c.jmcHora));
  const d = Reparto.despachar(f);
  t('servidor: reparte la llegada a Andrés (sale en 20 min = horizonte)', d.asignar.length === 1 && d.asignar[0].ra === L.ra && d.asignar[0].dp === A.dp, d.asignar);
  t('servidor: y propone a los jefes el cambio de la salida (no lo aplica solo)', d.propuestas.length === 1 && d.propuestas[0].cambios.some((c) => c.ra === SC.ra && c.a === B.dp), d.propuestas);
  const mio = Reparto.paraMi(f, A.dp);
  const mL = mio.lista.find((x) => x.ra === L.ra);
  t('conductor: a Andrés le dice que él llega primero a esa llegada', !!mL && mL.primero === true && mL.espera <= 13, mL);
  const suyo = Reparto.paraMi(f, B.dp).lista.find((x) => x.ra === L.ra);
  t('conductor: a Bruno le dice que no es el primero (Andrés llega antes)', !!suyo && suyo.primero === false && suyo.otro && suyo.otro.nombre === 'Andrés Primero', suyo);
});

await caso('2 · Vuelta en curso: a qué hora acaba, con marcas y con GPS', async () => {
  const w = await mundo(T);
  const A = await w.conductor('Andrés Primero', { placa: 'AAA111' }), B = await w.conductor('Bruno Segundo', { placa: 'BBB222' }), C = await w.conductor('Carla Tercera', { placa: 'CCC333' });
  // Andrés recogió hace 8 min en Llanogrande: le faltan 10 de los 18 hasta JMC.
  const SA = await w.ruta('home_to_airport', -10, { dp: A.dp, limite: 40 }, [{ p: await w.persona('Uno', 'llano', 'home_to_airport', 40), eta: -10 }]);
  await q(`UPDATE public.route_stops SET status = 'picked_up', actual_arrival_at = $2::timestamptz, actual_pickup_at = $3::timestamptz WHERE route_assignment_id = $1`, [SA.ra, w.en(-10), w.en(-8)]);
  // Bruno va con dos: ya recogió a la primera (hace 3 min) y le falta la segunda (mismo conjunto) y JMC.
  const x1 = await w.persona('Xime', 'olivar', 'home_to_airport', 60), x2 = await w.persona('Yoli', 'olivar', 'home_to_airport', 60);
  const SB = await w.ruta('home_to_airport', -5, { dp: B.dp, limite: 60 }, [{ p: x1, eta: -5 }, { p: x2, eta: 0 }]);
  await q(`UPDATE public.route_stops SET status = 'picked_up', actual_pickup_at = $2::timestamptz WHERE id = $1`, [SB.ids.Xime, w.en(-3)]);
  // Carla está en JMC esperando una llegada que sale en 12 min (marcó «llegué»).
  const LC = await w.ruta('airport_to_home', 12, { dp: C.dp }, [{ p: await w.persona('Zoe', 'olivar', 'airport_to_home', 12, { tierra: true }) }]);
  await q(`UPDATE public.route_stops SET status = 'arrived', actual_arrival_at = $2::timestamptz WHERE route_assignment_id = $1`, [LC.ra, w.en(-2)]);
  // Y una terminada hace 20 min.
  const H = await w.ruta('airport_to_home', -60, { dp: C.dp }, [{ p: await w.persona('Hecha', 'llano', 'airport_to_home', -60, { tierra: true }) }]);
  await q(`UPDATE public.route_stops SET status = 'delivered', actual_pickup_at = $2::timestamptz, actual_dropoff_at = $3::timestamptz WHERE route_assignment_id = $1`, [H.ra, w.en(-58), w.en(-20)]);

  let f = await w.foto();
  const sa = vde(f, SA.ra), sb = vde(f, SB.ra), lc = vde(f, LC.ra), h = vde(f, H.ra);
  t('con todos a bordo es «curso» (aunque la vuelta siga en planned) y acaba a los 18 de la recogida: 5:50', sa.estado === 'curso' && hm(sa.fin_est) === '05:50', sa);
  t('a medias: le falta la segunda (misma portería, 2 min) y los 22 a JMC: no antes de 24 min desde ya', sb.estado === 'curso' && min(sb.fin_est, T) >= 22 && min(sb.fin_est, T) <= 25, [sb.fin_est, min(sb.fin_est, T)]);
  t('esperando en JMC: arranca cuando salgan (5:52) y dura lo medido (20): 6:12', lc.estado === 'curso' && hm(lc.fin_est) === '06:12', lc);
  t('la terminada es «hecha» con la hora de la última entrega', h.estado === 'hecha' && hm(h.fin_est) === '05:20', h);

  // Con GPS de hace 20 s a 2 km de JMC, Andrés llega mucho antes que lo que dicen las marcas.
  await w.gps(A, 6.1600, -75.4100);
  f = await w.foto();
  const saG = vde(f, SA.ra);
  t('con GPS fresco manda el GPS: a ~2 km de JMC le faltan pocos minutos', saG.estado === 'curso' && min(saG.fin_est, T) >= 2 && min(saG.fin_est, T) <= 6, [saG.fin_est, min(saG.fin_est, T)]);
  t('el conductor sale con su GPS (segundos y si está en JMC)', cde(f, A.dp).gps && cde(f, A.dp).gps.seg === 20 && cde(f, A.dp).gps.air === false, cde(f, A.dp).gps);
  await w.gps(C, 6.1646, -75.4233, 30);
  f = await w.foto();
  t('GPS dentro de JMC: air = true', cde(f, C.dp).gps.air === true, cde(f, C.dp).gps);
  const plan = Reparto.planear(f);
  t('el motor arma el plan con vueltas en curso sin romperse y ordena a los 3', plan.conductores.length === 3 && plan.conductores.every((c) => c.texto && c.jmcHora), plan.conductores.map((c) => c.corto + ': ' + c.texto));
});

await caso('3 · Quién entra a la foto: apoyo, vuelta del tablero sin organización, otra organización', async () => {
  const w = await mundo(T);
  const A = await w.conductor('Andrés Primero', { placa: 'AAA111' });
  const S = await w.conductor('Sara Apoyo', { turno: false });
  const N = await w.conductor('Nadie Sinturno', { turno: false });
  await q(`INSERT INTO public.support_duty (organization_id, day, band, driver_profile_id) VALUES ($1, '2026-12-22', 'am', $2)`, [w.org, S.dp]);
  // Una vuelta del tablero sin organization_id (pasa en producción) y con conductor sin turno abierto.
  const sinOrg = await w.ruta('home_to_airport', 60, { dp: N.dp, org: null, limite: 110 }, [{ p: await w.persona('Tab', 'olivar', 'home_to_airport', 110), eta: 60 }]);
  // Otra organización: su vuelta y su conductor no se ven.
  const otra = (await one(`INSERT INTO public.organizations (name, slug) VALUES ('Otra', 'otra-' || substr(md5(random()::text), 1, 6)) RETURNING id`)).id;
  const uo = await user(db, otra, 'driver', 'Otro Ajeno');
  const dpo = (await one(`INSERT INTO public.driver_profiles (profile_id) VALUES ($1) RETURNING id`, [uo])).id;
  const rao = (await one(`INSERT INTO public.route_assignments (direction, status, planned_start_at, organization_id, driver_profile_id) VALUES ('home_to_airport', 'planned', $1::timestamptz, $2, $3) RETURNING id`, [w.en(30), otra, dpo])).id;
  const f = await w.foto();
  t('el de apoyo entra marcado aunque no haya abierto turno', cde(f, S.dp) && cde(f, S.dp).apoyo === true && cde(f, S.dp).turno === false, f.conductores);
  t('la vuelta sin organization_id entra por la organización de su gente', !!vde(f, sinOrg.ra), f.vueltas.map((v) => v.ra));
  t('…y su conductor entra a la foto aunque no tenga turno abierto', cde(f, N.dp) && cde(f, N.dp).turno === false, f.conductores);
  t('lo de otra organización no se ve', !vde(f, rao) && !cde(f, dpo));
  await como(w.jefe);
  const fj = (await one(`SELECT public.admin_reparto_foto() f`)).f;
  t('el jefe la lee con admin_reparto_foto() (con el perfil de cada conductor, para reflejar el cambio en el tablero)', fj && fj.org === w.org && Array.isArray(fj.vueltas) && fj.conductores.find((c) => c.dp === A.dp).perfil === A.u, fj && fj.conductores);
  await como(A.u);
  const e1 = await falla(() => one(`SELECT public.admin_reparto_foto() f`));
  t('un conductor NO lee la del jefe', e1 && /Solo un jefe/.test(e1.message), e1 && e1.message);
  await como(A.u);
  const fd = (await one(`SELECT public.driver_reparto_foto() f`)).f;
  t('el conductor lee la suya, con «yo» y sin teléfonos', fd && fd.yo === A.dp && !('medido' in fd) && fd.conductores.every((c) => !('tel' in c) && !('perfil' in c)), fd && Object.keys(fd));
  await sistema();
  const fs0 = (await one(`SELECT public.reparto_foto_servicio() f`)).f;
  t('servidor: con reparto_vivo apagado no entrega fotos', fs0.vivo === false && fs0.fotos.length === 0, fs0);
  await q(`UPDATE public.app_settings SET reparto_vivo = true WHERE id = 'singleton'`);
  const fs1 = (await one(`SELECT public.reparto_foto_servicio() f`)).f;
  t('…encendido y sin llegadas en espera: ninguna foto', fs1.vivo === true && fs1.fotos.length === 0, fs1);
});

await caso('4 · El jefe aplica una propuesta entera; queda el historial', async () => {
  const w = await mundo(new Date().toISOString());
  const A = await w.conductor('Andrés Primero', { placa: 'AAA111' }), B = await w.conductor('Bruno Segundo', { placa: 'BBB222' });
  const fabi = await w.persona('Fabi', 'carmen', 'home_to_airport', 140);
  const SC = await w.ruta('home_to_airport', 80, { dp: A.dp, limite: 140 }, [{ p: fabi, eta: 80 }]);
  const ana = await w.persona('Ana', 'marinilla', 'airport_to_home', 20, { tierra: true });
  const L = await w.ruta('airport_to_home', 20, { pool: true, auto: true }, [{ p: ana }]);
  const ida = await w.persona('Ida', 'olivar', 'home_to_airport', 30);
  const EC = await w.ruta('home_to_airport', -10, { dp: A.dp, limite: 30 }, [{ p: ida, eta: -10 }]);
  await q(`UPDATE public.route_stops SET status = 'picked_up', actual_pickup_at = now() - interval '5 minutes' WHERE route_assignment_id = $1`, [EC.ra]);
  await como(A.u);
  const e0 = await falla(() => one(`SELECT public.admin_reparto_aplicar($1::jsonb) r`, [JSON.stringify([{ ra: SC.ra, a: B.dp }])]));
  t('un conductor no aplica propuestas', e0 && /Solo un jefe/.test(e0.message), e0 && e0.message);
  await como(w.jefe);
  const r = (await one(`SELECT public.admin_reparto_aplicar($1::jsonb) r`, [JSON.stringify([{ ra: L.ra, a: A.dp }, { ra: SC.ra, a: B.dp }, { ra: EC.ra, a: B.dp }])])).r;
  await sistema();
  t('aplica los 2 que se pueden y devuelve el que no (ya arrancó) con su motivo', r.aplicados === 2 && r.total === 3 && r.detalle.find((x) => x.ra === EC.ra).ok === false && /arrancó/.test(r.detalle.find((x) => x.ra === EC.ra).error), r);
  const dL = await one(`SELECT driver_profile_id dp, status FROM public.route_assignments WHERE id = $1`, [L.ra]);
  const dC = await one(`SELECT driver_profile_id dp, vehicle_id veh FROM public.route_assignments WHERE id = $1`, [SC.ra]);
  t('la llegada quedó con Andrés y la salida con Bruno (con el carro de su turno)', dL.dp === A.dp && dC.dp === B.dp && dC.veh === B.veh, [dL, dC]);
  t('la que ya arrancó no se tocó', (await one(`SELECT driver_profile_id dp FROM public.route_assignments WHERE id = $1`, [EC.ra])).dp === A.dp);
  const log = await q(`SELECT route_assignment_id ra, from_driver de, to_driver a, origen, actor FROM public.route_driver_log ORDER BY created_at`);
  t('historial: 2 filas, origen «propuesta», con quién la aplicó', log.length === 2 && log.every((x) => x.origen === 'propuesta' && x.actor === w.jefe)
    && log.some((x) => x.ra === L.ra && x.de === null && x.a === A.dp) && log.some((x) => x.ra === SC.ra && x.de === A.dp && x.a === B.dp), log);
  t('avisos: a Bruno «Te asignaron», a Andrés «Ya no haces» y a Fabi «Te cambiamos el conductor»',
    (await w.avisos(B.u, 'Te asignaron%')) === 1 && (await w.avisos(A.u, 'Ya no haces%')) === 1 && (await w.avisos(fabi.u, 'Te cambiamos el conductor%')) === 1);
  // Un cambio a mano del jefe queda como «jefe».
  await como(w.jefe);
  await one(`SELECT public.admin_route_set_driver($1, $2) r`, [SC.ra, A.dp]);
  await sistema();
  t('un cambio a mano del jefe queda en el historial como «jefe»', (await one(`SELECT origen FROM public.route_driver_log WHERE route_assignment_id = $1 AND to_driver = $2`, [SC.ra, A.dp])).origen === 'jefe');
  const e1 = await falla(async () => { await como(w.jefe); return one(`SELECT public.admin_reparto_aplicar('[]'::jsonb) r`); });
  t('una propuesta vacía se rechaza', e1 && /No hay cambios/.test(e1.message), e1 && e1.message);
});

await caso('5 · El conductor toma: en espera, sin conductor del tablero, y la de un compañero', async () => {
  const w = await mundo(new Date().toISOString());
  const A = await w.conductor('Andrés Primero', { placa: 'AAA111' }), B = await w.conductor('Bruno Segundo', { placa: 'BBB222' });
  // a) Llegada en espera (pool sin conductor) que sale en 20 min: el camino de siempre.
  const ana = await w.persona('Ana', 'marinilla', 'airport_to_home', 20, { tierra: true });
  const L = await w.ruta('airport_to_home', 20, { pool: true, auto: true }, [{ p: ana }]);
  await como(A.u);
  const r1 = (await one(`SELECT public.driver_tomar_vuelta($1) r`, [L.ra])).r;
  await sistema();
  t('toma la llegada en espera', r1.tomada === true && (await one(`SELECT driver_profile_id dp FROM public.route_assignments WHERE id = $1`, [L.ra])).dp === A.dp, r1);
  t('…queda el rastro «tomada» y el historial dice «conductor»', (await one(`SELECT count(*)::int n FROM public.arrival_dispatch_log WHERE route_assignment_id = $1 AND kind = 'tomada'`, [L.ra])).n === 1
    && (await one(`SELECT origen FROM public.route_driver_log WHERE route_assignment_id = $1`, [L.ra])).origen === 'conductor');
  await como(A.u);
  const r1b = (await one(`SELECT public.driver_tomar_vuelta($1) r`, [L.ra])).r;
  await sistema();
  t('tomarla otra vez no hace nada (ya es suya)', r1b.ya === true, r1b);

  // b) Vuelta del tablero que quedó en borrador sin conductor: solo con el día publicado.
  const cam = await w.persona('Cami', 'olivar', 'home_to_airport', 110);
  const D = await w.ruta('home_to_airport', 60, { status: 'draft', limite: 110 }, [{ p: cam, eta: 60 }]);
  await como(B.u);
  const e2 = await falla(() => one(`SELECT public.driver_tomar_vuelta($1) r`, [D.ra]));
  t('sin el día publicado NO se toma un borrador', e2 && /todavía no está publicada/.test(e2.message), e2 && e2.message);
  await q(`INSERT INTO public.route_published_days (organization_id, day) SELECT $1, (planned_start_at AT TIME ZONE 'America/Bogota')::date FROM public.route_assignments WHERE id = $2 ON CONFLICT DO NOTHING`, [w.org, D.ra]);
  await como(B.u);
  const r2 = (await one(`SELECT public.driver_tomar_vuelta($1) r`, [D.ra])).r;
  await sistema();
  const dD = await one(`SELECT driver_profile_id dp, status, vehicle_id veh FROM public.route_assignments WHERE id = $1`, [D.ra]);
  t('con el día publicado la toma: queda suya, publicada y con su carro', r2.tomada === true && r2.de === null && dD.dp === B.dp && dD.status === 'planned' && dD.veh === B.veh, [r2, dD]);
  t('…avisa a la tripulante («te recoge») y a la jefa («tomó una vuelta sin conductor»)', (await w.avisos(cam.u, '%te recoge%')) === 1 && (await w.avisos(w.jefe, '%tomó una vuelta sin conductor%')) === 1);

  // c) La de un compañero que no ha arrancado.
  const fabi = await w.persona('Fabi', 'carmen', 'home_to_airport', 140);
  const SC = await w.ruta('home_to_airport', 80, { dp: A.dp, limite: 140 }, [{ p: fabi, eta: 80 }]);
  await q(`UPDATE public.route_assignments SET cedida_at = now() WHERE id = $1`, [SC.ra]);
  await como(B.u);
  const r3 = (await one(`SELECT public.driver_tomar_vuelta($1) r`, [SC.ra])).r;
  await sistema();
  const dS = await one(`SELECT driver_profile_id dp, cedida_at c FROM public.route_assignments WHERE id = $1`, [SC.ra]);
  t('Bruno toma la salida de Andrés: queda suya y deja de estar ofrecida', r3.tomada === true && r3.de === 'Andrés' && dS.dp === B.dp && dS.c === null, [r3, dS]);
  t('…avisa a Andrés («tomó tu vuelta»), a Fabi («Te cambiamos el conductor») y a la jefa', (await w.avisos(A.u, '%tomó tu vuelta%')) === 1 && (await w.avisos(fabi.u, 'Te cambiamos el conductor%')) === 1 && (await w.avisos(w.jefe, '%tomó una vuelta de Andrés%')) === 1);
  t('…y el historial lo dice: de Andrés a Bruno, «conductor»', await (async () => { const x = await one(`SELECT from_driver de, to_driver a, origen, actor FROM public.route_driver_log WHERE route_assignment_id = $1`, [SC.ra]); return x.de === A.dp && x.a === B.dp && x.origen === 'conductor' && x.actor === B.u; })());

  // d) Lo que NO se puede.
  const lej = await w.ruta('home_to_airport', 300, { dp: A.dp }, [{ p: await w.persona('Lejos', 'olivar', 'home_to_airport', 350), eta: 300 }]);
  await como(B.u);
  const e4 = await falla(() => one(`SELECT public.driver_tomar_vuelta($1) r`, [lej.ra]));
  t('la de un compañero a más de 3 horas: todavía no', e4 && /3 horas/.test(e4.message), e4 && e4.message);
  const cur = await w.ruta('home_to_airport', -5, { dp: A.dp }, [{ p: await w.persona('Curso', 'olivar', 'home_to_airport', 40), eta: -5 }]);
  await q(`UPDATE public.route_stops SET status = 'arrived', actual_arrival_at = now() WHERE route_assignment_id = $1`, [cur.ra]);
  await como(B.u);
  const e5 = await falla(() => one(`SELECT public.driver_tomar_vuelta($1) r`, [cur.ra]));
  t('una que ya arrancó no se toma', e5 && /ya arrancó/.test(e5.message), e5 && e5.message);
  const del = await w.ruta('home_to_airport', 50, { dp: null }, [{ p: await w.persona('Deleg', 'olivar', 'home_to_airport', 100), eta: 50 }]);
  await q(`UPDATE public.route_assignments SET delegated_at = now() WHERE id = $1`, [del.ra]);
  await como(B.u);
  const e6 = await falla(() => one(`SELECT public.driver_tomar_vuelta($1) r`, [del.ra]));
  t('una delegada no se toma', e6 && /delegó/.test(e6.message), e6 && e6.message);
  const bor = await w.ruta('home_to_airport', 65, { dp: A.dp, status: 'draft' }, [{ p: await w.persona('Borra', 'olivar', 'home_to_airport', 115), eta: 65 }]);
  await como(B.u);
  const e6b = await falla(() => one(`SELECT public.driver_tomar_vuelta($1) r`, [bor.ra]));
  t('la de un compañero en borrador (un jefe la está armando) no se toma, aunque el día esté publicado', e6b && /todavía no está publicada/.test(e6b.message), e6b && e6b.message);
  const off = await w.ruta('home_to_airport', 70, { dp: A.dp }, [{ p: await w.persona('Off', 'olivar', 'home_to_airport', 120), eta: 70 }]);
  await q(`UPDATE public.app_settings SET reparto_conductor_toma = false WHERE id = 'singleton'`);
  await como(B.u);
  const e7 = await falla(() => one(`SELECT public.driver_tomar_vuelta($1) r`, [off.ra]));
  t('con «tomar de un compañero» apagado: se lo pide a Coordinación', e7 && /Coordinación/.test(e7.message), e7 && e7.message);
  await como(ana.u);
  const e8 = await falla(() => one(`SELECT public.driver_tomar_vuelta($1) r`, [off.ra]));
  t('un tripulante no toma vueltas', e8 && /Solo un conductor/.test(e8.message), e8 && e8.message);
});

await caso('6 · El conductor ofrece una vuelta suya', async () => {
  const w = await mundo(new Date().toISOString());
  const A = await w.conductor('Andrés Primero', { placa: 'AAA111' }), B = await w.conductor('Bruno Segundo', { placa: 'BBB222' });
  const SC = await w.ruta('home_to_airport', 40, { dp: A.dp, limite: 100 }, [{ p: await w.persona('Fabi', 'carmen', 'home_to_airport', 100), eta: 40 }]);
  await como(B.u);
  const e0 = await falla(() => one(`SELECT public.driver_ceder_vuelta($1, true) r`, [SC.ra]));
  t('no se ofrece la vuelta de otro', e0 && /no es tuya/.test(e0.message), e0 && e0.message);
  await como(A.u);
  const r = (await one(`SELECT public.driver_ceder_vuelta($1, true) r`, [SC.ra])).r;
  await sistema();
  t('queda ofrecida y sigue siendo suya', r.cedida === true && (await one(`SELECT cedida_at IS NOT NULL AND driver_profile_id = $2 ok FROM public.route_assignments WHERE id = $1`, [SC.ra, A.dp])).ok, r);
  t('avisa a la jefa (y al compañero si está en ese turno)', (await w.avisos(w.jefe, '%ofrece una vuelta%')) === 1 && r.avisados >= 1, r);
  const avB = await one(`SELECT body, url FROM public.notification_outbox WHERE profile_id = $1 AND title LIKE '%ofrece una vuelta%'`, [B.u]);
  const avJ = await one(`SELECT body, url FROM public.notification_outbox WHERE profile_id = $1 AND title LIKE '%ofrece una vuelta%'`, [w.jefe]);
  // El compañero solo está «en ese turno» si la vuelta cae en el turno de ahora (cerca del cambio de turno no).
  const mismoTurno = (await one(`SELECT (a.dia = b.dia AND a.turno = b.turno) ok FROM public.turno_de(now()) a, public.turno_de((SELECT planned_start_at FROM public.route_assignments WHERE id = $1)) b`, [SC.ra])).ok;
  t('a la jefa le abre el reparto en Asignación', !!avJ && /pásala tú en Asignación/.test(avJ.body) && avJ.url === '/#/rutas?reparto=1', avJ);
  t(mismoTurno ? 'al compañero del turno le abre «Para tomar»' : 'al compañero que no está en ese turno no se le avisa',
    mismoTurno ? (!!avB && /tómala en Mi día/.test(avB.body) && avB.url === '/#/ruta?tomar=1') : !avB, [mismoTurno, avB]);
  const f = (await one(`SELECT public.reparto_foto_de($1, now()) f`, [w.org])).f;
  t('la foto la marca como cedida', vde(f, SC.ra).cedida === true, vde(f, SC.ra));
  await como(A.u);
  const r2 = (await one(`SELECT public.driver_ceder_vuelta($1, false) r`, [SC.ra])).r;
  await sistema();
  t('se puede retirar la oferta', r2.cedida === false && (await one(`SELECT cedida_at c FROM public.route_assignments WHERE id = $1`, [SC.ra])).c === null, r2);
  // Con «tomar la de un compañero» apagado no se avisa a quien no puede tomarla.
  await q(`UPDATE public.app_settings SET reparto_conductor_toma = false WHERE id = 'singleton'`);
  const S2 = await w.ruta('home_to_airport', 55, { dp: A.dp, limite: 110 }, [{ p: await w.persona('Gabi', 'olivar', 'home_to_airport', 110), eta: 55 }]);
  const antesB = await w.avisos(B.u, '%ofrece una vuelta%');
  await como(A.u);
  await one(`SELECT public.driver_ceder_vuelta($1, true) r`, [S2.ra]);
  await sistema();
  const avJ2 = await one(`SELECT body FROM public.notification_outbox WHERE profile_id = $1 AND title LIKE '%ofrece una vuelta%' AND body LIKE '%Gabi%'`, [w.jefe]);
  t('con «tomar de un compañero» apagado: solo se avisa a la jefa, para que ella la pase', (await w.avisos(B.u, '%ofrece una vuelta%')) === antesB && !!avJ2 && /pásasela a otro conductor en Asignación/.test(avJ2.body), [antesB, avJ2]);
});

await caso('7 · El servidor mueve solo SOLO con los tres ajustes encendidos', async () => {
  const w = await mundo(new Date().toISOString());
  const A = await w.conductor('Andrés Primero', { placa: 'AAA111' }), B = await w.conductor('Bruno Segundo', { placa: 'BBB222' });
  const fabi = await w.persona('Fabi', 'carmen', 'home_to_airport', 140);
  const SC = await w.ruta('home_to_airport', 80, { dp: A.dp, limite: 140 }, [{ p: fabi, eta: 80 }]);
  t('con los ajustes de fábrica no mueve nada', (await one(`SELECT public.reparto_mover($1, $2, 'porque sí') r`, [SC.ra, B.dp])).r === false
    && (await one(`SELECT driver_profile_id dp FROM public.route_assignments WHERE id = $1`, [SC.ra])).dp === A.dp);
  await q(`UPDATE public.app_settings SET reparto_vivo = true, reparto_auto_cambios = true WHERE id = 'singleton'`);
  t('encendidos: mueve la vuelta', (await one(`SELECT public.reparto_mover($1, $2, 'Bruno llega a tiempo y Andrés recoge en JMC.') r`, [SC.ra, B.dp])).r === true
    && (await one(`SELECT driver_profile_id dp FROM public.route_assignments WHERE id = $1`, [SC.ra])).dp === B.dp);
  t('…avisa a los dos conductores y a la tripulante, y el historial dice «reparto»', (await w.avisos(B.u, 'Te asignaron%')) === 1 && (await w.avisos(A.u, 'Ya no haces%')) === 1 && (await w.avisos(fabi.u, 'Te cambiamos%')) === 1
    && (await one(`SELECT origen FROM public.route_driver_log WHERE route_assignment_id = $1`, [SC.ra])).origen === 'reparto');
  await q(`UPDATE public.route_stops SET status = 'arrived', actual_arrival_at = now() WHERE route_assignment_id = $1`, [SC.ra]);
  t('una que ya arrancó no la mueve', (await one(`SELECT public.reparto_mover($1, $2, NULL) r`, [SC.ra, A.dp])).r === false);
  const n1 = (await one(`SELECT public.reparto_proponer($1, 'x>y', 'Pasar a Bruno la salida de 7:00', 'Ahorra 14 min de espera.') r`, [w.org])).r;
  const n2 = (await one(`SELECT public.reparto_proponer($1, 'x>y', 'Pasar a Bruno la salida de 7:00', 'Ahorra 14 min de espera.') r`, [w.org])).r;
  t('la propuesta se le cuenta a la jefa UNA vez', n1 === 1 && n2 === 0 && (await w.avisos(w.jefe, '💡%')) === 1, [n1, n2]);
  const n3 = (await one(`SELECT public.reparto_proponer($1, 'a>b', 'Otra', 'x') + public.reparto_proponer($1, 'c>d', 'Otra más', 'x') r`, [w.org])).r;
  const n4 = (await one(`SELECT public.reparto_proponer($1, 'e>f', 'La cuarta en media hora', 'x') r`, [w.org])).r;
  t('freno: la cuarta propuesta en 30 min no le suena (la ve en el tablero)', n3 === 2 && n4 === 0, [n3, n4]);
  // «Una llegada necesita apoyo», con quién llega primero y las opciones.
  const zoe = await w.persona('Zoe', 'marinilla', 'airport_to_home', 40, { tierra: true });
  const LZ = await w.ruta('airport_to_home', 40, { pool: true, auto: true }, [{ p: zoe }]);
  const a1 = (await one(`SELECT public.reparto_avisar($1, 'espera_larga', now() + interval '40 minutes', 42, 'Bruno', 'Con Andrés esperan 9 min. A cambio: la salida de 7:00 (Fabi) llega a JMC 10 min después de la presentación.') r`, [LZ.ra])).r;
  const cuerpo = (await one(`SELECT body FROM public.notification_outbox WHERE profile_id = $1 AND title LIKE 'Una llegada necesita apoyo%' ORDER BY created_at DESC LIMIT 1`, [w.jefe])) || {};
  t('el aviso de apoyo dice quién llega primero, cuánto esperan y la opción con su costo', a1 === 1 && /Zoe sale de JMC/.test(cuerpo.body || '') && /\(Bruno\) se demoraría 42 min/.test(cuerpo.body) && /Con Andrés esperan 9 min/.test(cuerpo.body) && /Decide en Asignación/.test(cuerpo.body), cuerpo.body);
  t('…una sola vez por vuelta (misma llave que el aviso de antes)', (await one(`SELECT public.reparto_avisar($1, 'espera_larga', now(), 42, 'Bruno', 'x') + public.despacho_avisar($1, 'espera_larga', now(), 42) r`, [LZ.ra])).r === 0);
  t('…y queda en el rastro del reparto', (await one(`SELECT count(*)::int n FROM public.arrival_dispatch_log WHERE route_assignment_id = $1 AND kind = 'espera_larga' AND (detail ->> 'reparto')::boolean`, [LZ.ra])).n === 1);
  await q(`UPDATE public.app_settings SET reparto_vivo = false WHERE id = 'singleton'`);
  t('…con el reparto en vivo apagado no avisa (lo hace el de antes)', (await one(`SELECT public.reparto_avisar($1, 'sin_carro', now(), NULL, NULL, NULL) r`, [(await w.ruta('airport_to_home', 50, { pool: true, auto: true }, [{ p: await w.persona('Yoli', 'marinilla', 'airport_to_home', 50, { tierra: true }) }])).ra])).r === 0);
});

console.log('\nDown');
await aplicar(db, DOWN);
t('el down quita funciones, tabla y columnas', (await one(`SELECT count(*)::int n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN
  ('reparto_foto_de','reparto_vuelta','reparto_leg','reparto_tiempos','admin_reparto_foto','driver_reparto_foto','reparto_foto_servicio','admin_reparto_aplicar','driver_tomar_vuelta','driver_ceder_vuelta','reparto_mover','reparto_proponer','reparto_avisar','ra_log_conductor')`)).n === 0
  && (await one(`SELECT to_regclass('public.route_driver_log') IS NULL ok`)).ok
  && (await one(`SELECT count(*)::int n FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN ('cedida_at','reparto_vivo','reparto_auto_cambios','reparto_conductor_toma')`)).n === 0);
t('lo de antes sigue: driver_take_route, despacho_estado, admin_route_set_driver', (await one(`SELECT count(DISTINCT proname)::int n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('driver_take_route','despacho_estado','admin_route_set_driver')`)).n === 3);
t('y se puede volver a aplicar', (await aplicar(db, MIGRACION)) === sts);

console.log(`\n${fallas.length ? '✗' : '✓'} ${ok} comprobaciones${fallas.length ? `, ${fallas.length} fallas:\n   - ` + fallas.join('\n   - ') : ''}`);
await db.close();
process.exit(fallas.length ? 1 : 0);
