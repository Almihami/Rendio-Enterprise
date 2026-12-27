// 0202 · Se respeta al administrador y solo suena lo que necesita a alguien — base LOCAL (PGlite).
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0202-pglite.mjs
// Corre los MISMOS casos dos veces: con la base como está en producción (0001–0200) y con 0202 encima.
// Gente FICTICIA; sin red. NO cubre: PostgREST, el JWT real, pg_cron corriendo, la push de verdad.
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path'; import fs from 'node:fs'; import { fileURLToPath } from 'node:url';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { db } = await abrirBase({ hasta: 200 });
const q = async (s, p) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0];
let ok = 0; const fallas = [];
const t = (n, f, d = '') => { let c = f; if (typeof f === 'function') { try { c = f(); } catch (e) { c = false; d = e.message; } if (d && d.error) c = false; } if (c) ok++; else fallas.push(n); console.log(`  ${c ? '✓' : '✗'} ${n}${!c && d !== '' ? ' → ' + JSON.stringify(d) : ''}`); };
const como = (u) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [u ? JSON.stringify({ sub: u, role: 'authenticated' }) : '']);
const man = (await one(`SELECT ((now() AT TIME ZONE 'America/Bogota')::date + 1)::text d`)).d;
const at = (h, d = man) => `${d}T${h}:00-05:00`;
const hm = (x) => x ? new Date(new Date(x).getTime() - 5 * 36e5).toISOString().slice(11, 16) : null;

async function mundo() {
  await como(null); await q(`SELECT set_config('rendio.no_acomodar','on',true)`);
  const fx = await fixtures(db);
  await q(`UPDATE app_settings SET route_deplane_min=30, route_deplane_av_nac_min=30, route_deplane_av_int_min=40, route_deplane_js_nac_min=30, route_deplane_js_int_min=40, route_deplane_wingo_min=35, flight_api_enabled=true WHERE id='singleton'`);
  const jefe = await user(db, fx.org, 'admin', 'Jorge Jefe');
  const drv = async (n) => { const u = await user(db, fx.org, 'driver', n); return { u, dp: (await one(`INSERT INTO driver_profiles (profile_id) VALUES ($1) RETURNING id`, [u])).id }; };
  const LUIS = await drv('Luis Conductor'), CARLOS = await drv('Carlos Conductor');
  let n = 0;
  const pide = async (nombre, h, dir, vuelo, casa = fx.olivar) => {
    const u = await user(db, fx.org, 'auxiliar', nombre + ' Prueba ' + (++n)); const a = (await one(`INSERT INTO auxiliar_profiles (profile_id, residence_id) VALUES ($1,$2) RETURNING id`, [u, casa])).id;
    const { latitude: la, longitude: ln } = await one(`SELECT latitude, longitude FROM residences WHERE id=$1`, [casa]);
    const r = await one(`INSERT INTO reservations (auxiliar_profile_id, direction, status_a2h, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, notes, service_level)
      VALUES ($1,$2,$3,$9,$4::timestamptz,'Rionegro',$5,$6,$7,$8,'shared') RETURNING id`, [a, dir === 'lle' ? 'airport_to_home' : 'home_to_airport', dir === 'lle' ? 'scheduled' : null, at(h), la, ln, casa, vuelo ? `Vuelo ${vuelo}.` : null, dir === 'lle' ? null : 'requested']);
    return { u, a, rid: r.id };
  };
  const vuelo = (c, prog, real, est) => q(`INSERT INTO flight_statuses (organization_id, flight_code, flight_date, direction, sched_at, estimated_at, status, delay_min, source, fetched_at)
      VALUES ($1,$2,$3::date,'airport_to_home',$4::timestamptz,$5::timestamptz,$6, round(extract(epoch FROM ($5::timestamptz-$4::timestamptz))/60)::int,'mock',now())`, [fx.org, c, man, at(prog), at(real), est]);
  // paradas: [[persona, 'HH:MM' o null], …]
  const vuelta = async (quien, dp, dir, h, paradas, x = {}) => {
    await como(quien);
    const id = (await one(`INSERT INTO route_assignments (driver_profile_id, direction, status, planned_start_at, plan_car, organization_id, pool, auto_created, deadline_at) VALUES ($1,$2,'planned',$3::timestamptz,'Carro 1',$4,$5,$6,$7::timestamptz) RETURNING id`,
      [dp, dir === 'lle' ? 'airport_to_home' : 'home_to_airport', at(h), fx.org, !dp || !!x.pool, !!x.auto, x.dl ? at(x.dl) : null])).id;
    let i = 0; for (const [p, e] of paradas) await q(`INSERT INTO route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at) VALUES ($1,$2,$3,$4::timestamptz)`, [id, p.rid, ++i, e ? at(e) : null]);
    await como(null); return id;
  };
  const publica = (d = man) => q(`INSERT INTO route_published_days (organization_id, day, published_by, source) VALUES ($1,$2::date,$3,'tablero') ON CONFLICT DO NOTHING`, [fx.org, d, jefe]);
  const barrer = async (h) => (await one(`SELECT acomodar_eventualidades($1::timestamptz) r`, [at(h)])).r;
  const suena = async (u, like = '%') => q(`SELECT title, body, url, dedupe_key k FROM notification_outbox WHERE profile_id=$1 AND (title ILIKE $2 OR body ILIKE $2) ORDER BY created_at, title`, [u, like]);
  const ra = (id) => one(`SELECT * FROM route_assignments WHERE id=$1`, [id]);
  const donde = async (p) => one(`SELECT ra.id, ra.planned_start_at, ra.auto_created, ra.driver_profile_id, rs.stop_order, rs.estimated_arrival_at eta FROM route_stops rs JOIN route_assignments ra ON ra.id=rs.route_assignment_id WHERE rs.reservation_id=$1`, [p.rid]);
  const turno = (D) => q(`INSERT INTO shifts (organization_id, driver_id, vehicle_id, status, start_at) VALUES ($1,$2,$3,'active',now()-interval '1 hour')`, [fx.org, D.dp, fx.vehicle]);
  return { ...fx, jefe, LUIS, CARLOS, pide, vuelo, vuelta, publica, barrer, suena, ra, donde, turno };
}
async function caso(fn) { await db.exec('BEGIN'); try { return await fn(await mundo()); } catch (e) { return { error: e.message + ' · ' + String(e.where || '').split('\n')[0] }; } finally { await db.exec('ROLLBACK'); await como(null); } }

const CASOS = {
  // Vuelo de TODA la vuelta tarde y su conductor tiene otra vuelta encima.
  noAlcanza: async (w) => { const ana = await w.pide('Ana', '09:00', 'lle', 'AV8520'), bea = await w.pide('Bea', '10:20', 'sal', null, w.llano); await w.vuelo('AV8520', '09:00', '09:45', 'in_air'); await w.publica();
    const V = await w.vuelta(w.jefe, w.LUIS.dp, 'lle', '09:30', [[ana, null]]); await w.vuelta(w.jefe, w.LUIS.dp, 'sal', '10:20', [[bea, '10:20']], { dl: '11:00' });
    await w.barrer('08:50'); await w.barrer('08:55'); const r = await w.ra(V); return { hora: hm(r.planned_start_at), con: r.driver_profile_id === w.LUIS.dp, jefe: await w.suena(w.jefe), luis: await w.suena(w.LUIS.u), ana: await w.suena(ana.u) }; },
  // Lo mismo, pero sí alcanza.
  alcanza: async (w) => { const ana = await w.pide('Ana', '09:00', 'lle', 'AV8520'); await w.vuelo('AV8520', '09:00', '09:45', 'in_air'); await w.publica(); const V = await w.vuelta(w.jefe, w.LUIS.dp, 'lle', '09:30', [[ana, null]]);
    await w.barrer('08:50'); const r = await w.ra(V); return { hora: hm(r.planned_start_at), con: r.driver_profile_id === w.LUIS.dp, jefe: await w.suena(w.jefe), luis: await w.suena(w.LUIS.u), ana: await w.suena(ana.u) }; },
  // Una llegada publicada SIN conductor: ahí el sistema sigue decidiendo.
  sinConductor: async (w) => { const ana = await w.pide('Ana', '09:00', 'lle', 'AV8520'); await w.vuelo('AV8520', '09:00', '09:45', 'in_air'); await w.publica(); const V = await w.vuelta(w.jefe, null, 'lle', '09:30', [[ana, null]]); await w.barrer('08:50'); return { hora: hm((await w.ra(V)).planned_start_at) }; },
  // Solo Ana viene tarde y hay otra llegada donde cabe.
  sugiere: async (w) => { const ana = await w.pide('Ana', '09:00', 'lle', 'AV8520'), leo = await w.pide('Leo', '09:05', 'lle', 'AV9314'), sol = await w.pide('Sol', '10:00', 'lle', 'JA5563'); await w.vuelo('AV8520', '09:00', '09:50', 'in_air'); await w.vuelo('AV9314', '09:05', '09:05', 'in_air'); await w.vuelo('JA5563', '10:00', '10:00', 'in_air'); await w.publica();
    const V = await w.vuelta(w.jefe, w.LUIS.dp, 'lle', '09:35', [[ana, null], [leo, null]]), O = await w.vuelta(w.jefe, w.CARLOS.dp, 'lle', '10:30', [[sol, null]]); await w.barrer('08:50'); await w.barrer('08:55');
    return { sigue: (await w.donde(ana)).id === V, otra: O, rid: ana.rid, jefe: await w.suena(w.jefe) }; },
  // Una tripulante corre 10 min su salida y sigue cabiendo donde estaba.
  diezMin: async (w) => { const ana = await w.pide('Ana', '08:00', 'sal'), bea = await w.pide('Bea', '08:00', 'sal', null, w.llano); await w.publica(); const V = await w.vuelta(w.jefe, w.LUIS.dp, 'sal', '07:00', [[ana, '07:00'], [bea, '07:15']], { dl: '08:00' });
    await q(`UPDATE reservations SET required_arrival_at=$2::timestamptz WHERE id=$1`, [ana.rid, at('08:10')]); const r = (await one(`SELECT reubicar_reserva($1,NULL,'cambio') r`, [ana.rid])).r; const d = await w.donde(ana);
    return { kind: r.kind, misma: !!d && d.id === V, vueltas: (await one(`SELECT count(*)::int n FROM route_assignments`)).n, nota: (await one(`SELECT reub_nota($1::jsonb) n`, [JSON.stringify(r)])).n, ana: await w.suena(ana.u), luis: await w.suena(w.LUIS.u) }; },
  // …y si el cambio es grande, sí se mueve.
  dosHoras: async (w) => { const ana = await w.pide('Ana', '08:00', 'sal'), bea = await w.pide('Bea', '08:00', 'sal', null, w.llano); await w.publica(); const V = await w.vuelta(w.jefe, w.LUIS.dp, 'sal', '07:00', [[ana, '07:00'], [bea, '07:15']], { dl: '08:00' });
    await q(`UPDATE reservations SET required_arrival_at=$2::timestamptz WHERE id=$1`, [ana.rid, at('10:00')]); const r = (await one(`SELECT reubicar_reserva($1,NULL,'cambio') r`, [ana.rid])).r; return { kind: r.kind, misma: (await w.donde(ana))?.id === V }; },
  // Pide tarde y solo cabría de PRIMERA en la vuelta del jefe (la haría arrancar antes).
  dePrimera: async (w) => { const cerca = (await one(`INSERT INTO residences (organization_id, name, latitude, longitude, sector) VALUES ($1,'Camino al aeropuerto',6.1560,-75.3900,'Rionegro') RETURNING id`, [w.org])).id; const bea = await w.pide('Bea', '08:00', 'sal', null, cerca); await w.publica(); const V = await w.vuelta(w.jefe, w.LUIS.dp, 'sal', '07:20', [[bea, '07:20']], { dl: '08:00' });
    await q(`SELECT set_config('rendio.no_acomodar','off',true)`); const ana = await w.pide('Ana', '08:00', 'sal'); const d = await w.donde(ana); return { misma: d?.id === V, arranca: hm((await w.ra(V)).planned_start_at), jefe: await w.suena(w.jefe, '%Pidió tarde%') }; },
  // Pide tarde y no cabe con nadie: vuelta nueva sin conductor.
  noCabe: async (w) => { const bea = await w.pide('Bea', '08:00', 'sal', null, w.llano); await w.publica(); const V = await w.vuelta(w.jefe, w.LUIS.dp, 'sal', '07:20', [[bea, '07:20']], { dl: '08:00' });
    await q(`SELECT set_config('rendio.no_acomodar','off',true)`); const ana = await w.pide('Ana', '08:00', 'sal'); return { misma: (await w.donde(ana))?.id === V, jefe: await w.suena(w.jefe, '%Pidió tarde%') }; },
  // Pide tarde una llegada y cabe con otra: queda resuelto y se les cuenta a los jefes.
  pideTarde: async (w) => { const leo = await w.pide('Leo', '09:00', 'lle', 'AV9314'); await w.publica(); await w.vuelta(w.jefe, w.LUIS.dp, 'lle', '09:35', [[leo, null]]); await q(`SELECT set_config('rendio.no_acomodar','off',true)`);
    await w.pide('Ana', '09:00', 'lle', 'AV8520'); const a = await w.suena(w.jefe, '%Pidió tarde%'); await como(w.jefe); await w.pide('Eva', '09:00', 'lle', 'AV8520'); await como(null); return { a, tras: (await w.suena(w.jefe, '%Pidió tarde%')).length }; },
  // Una vuelta suelta de mañana con el día SIN publicar (lo del 26-dic) y luego publicado.
  suelta: async (w) => { const eva = await w.pide('Eva', '22:30', 'lle', 'AV8520'); for (const n of ['Ana', 'Bea', 'Sol']) await w.pide(n, '08:00', 'sal'); await w.vuelta(w.jefe, w.LUIS.dp, 'lle', '22:55', [[eva, null]]); await q(`DELETE FROM route_published_days`); await q(`UPDATE route_assignments SET created_at=now()-interval '1 hour'`);
    const pasa = async () => { await q(`SELECT detect_late_bookings()`); await q(`UPDATE late_booking_candidates SET created_at=created_at-interval '5 minutes'`); await q(`UPDATE incidents SET created_at=created_at-interval '5 minutes' WHERE category='late_booking'`); };
    await pasa(); await pasa(); await pasa(); const sin = (await w.suena(w.jefe, '%carro%')).length; await w.publica(); await pasa(); await pasa(); const uno = (await w.suena(w.jefe, '%carro%')).length; await pasa(); await pasa(); const dos = await w.suena(w.jefe, '%carro%'); return { sin, uno, dos }; },
  // Se presenta ANTES y todavía cabe: el límite de la vuelta baja y su conductor lo sabe.
  antes20: async (w) => { const ana = await w.pide('Ana', '08:20', 'sal'), bea = await w.pide('Bea', '08:20', 'sal', null, w.llano); await w.publica(); const V = await w.vuelta(w.jefe, w.LUIS.dp, 'sal', '06:30', [[ana, '06:30'], [bea, '06:45']], { dl: '08:20' });
    await q(`UPDATE reservations SET required_arrival_at=$2::timestamptz WHERE id=$1`, [ana.rid, at('08:00')]); const r = (await one(`SELECT reubicar_reserva($1,NULL,'cambio') r`, [ana.rid])).r; const v = await w.ra(V);
    return { kind: r.kind, lim: hm(v.deadline_at), sale: hm(v.planned_start_at), luis: await w.suena(w.LUIS.u) }; },
  // La vuelta sale en 15 min pero el avión de su gente aterriza en 60: nada puede sonar como si ya fuera la hora.
  recordatorios: async (w) => { const ya = async (m) => (await one(`SELECT to_char((now()+make_interval(mins=>$1)) AT TIME ZONE 'America/Bogota','YYYY-MM-DD"T"HH24:MI:SS') t`, [m])).t + '-05:00';
    const ana = await w.pide('Ana', '09:00', 'lle', 'AV8520'); const [prog, real, sale] = [await ya(-15), await ya(60), await ya(15)];
    await q(`UPDATE reservations SET required_arrival_at=$2::timestamptz WHERE id=$1`, [ana.rid, prog]);
    await q(`INSERT INTO flight_statuses (organization_id, flight_code, flight_date, direction, sched_at, estimated_at, status, delay_min, source, fetched_at) VALUES ($1,'AV8520',($2::timestamptz AT TIME ZONE 'America/Bogota')::date,'airport_to_home',$2::timestamptz,$3::timestamptz,'in_air',75,'mock',now())`, [w.org, prog, real]);
    const V = await w.vuelta(w.jefe, w.LUIS.dp, 'lle', '09:30', [[ana, null]]); await q(`UPDATE route_assignments SET planned_start_at=$2::timestamptz, manual_day=($2::timestamptz AT TIME ZONE 'America/Bogota')::date WHERE id=$1`, [V, sale]); await q(`INSERT INTO route_published_days (organization_id, day, published_by, source) VALUES ($1,($2::timestamptz AT TIME ZONE 'America/Bogota')::date,$3,'tablero') ON CONFLICT DO NOTHING`, [w.org, sale, w.jefe]);
    await q(`SELECT acomodar_eventualidades(now())`); await q(`SELECT flight_delay_alerts(now())`); await q(`SELECT detect_trip_reminders()`); await q(`SELECT route_unmarked_reminders(now())`);
    const primera = Math.round((new Date((await w.ra(V)).planned_start_at) - Date.now()) / 60000);
    // El atraso crece otra vez: se sigue enterando.
    await q(`UPDATE flight_statuses SET estimated_at=estimated_at+interval '45 minutes', delay_min=120`); await q(`SELECT acomodar_eventualidades(now())`); const v = await w.ra(V);
    return { primera, segunda: Math.round((new Date(v.planned_start_at) - Date.now()) / 60000), con: v.driver_profile_id === w.LUIS.dp, luis: (await w.suena(w.LUIS.u)).map((x) => x.title), ana: (await w.suena(ana.u)).map((x) => x.title) }; },
  // Se adelanta el vuelo de una llegada sin conductor y el despacho está APAGADO: a los jefes sí les suena.
  apagado: async (w) => { const ana = await w.pide('Ana', '09:00', 'lle', 'AV8520'); await w.publica(); await w.vuelta(w.jefe, null, 'lle', '09:30', [[ana, null]]); await w.vuelo('AV8520', '09:00', '08:25', 'in_air'); const s = async () => (await w.suena(w.jefe, 'Vuelo%')).length;
    await q(`UPDATE app_settings SET despacho_activo=true`); await q(`SELECT flight_delay_alerts($1::timestamptz)`, [at('07:30')]); const encendido = await s(); await q(`UPDATE flight_statuses SET alerted_delay_min=NULL`); await q(`UPDATE app_settings SET despacho_activo=false`); await q(`SELECT flight_delay_alerts($1::timestamptz)`, [at('07:30')]); return { encendido, apagado: await s() }; },
  // Si el aviso de «pidió tarde» se rompe, la vuelta que se le armó se queda.
  avisoRoto: async (w) => { await w.publica(); await q(`SELECT set_config('rendio.no_acomodar','off',true)`); await db.exec(`CREATE FUNCTION public.rompe() RETURNS trigger LANGUAGE plpgsql AS $x$ BEGIN IF NEW.title LIKE 'Pidió tarde%' THEN RAISE EXCEPTION 'roto a propósito'; END IF; RETURN NEW; END $x$; CREATE TRIGGER rompe BEFORE INSERT ON public.notification_outbox FOR EACH ROW EXECUTE FUNCTION public.rompe()`); const ana = await w.pide('Ana', '08:00', 'sal'); return { vuelta: !!(await w.donde(ana)) }; },
  freno: async (w) => { for (const n of [16, 17, 21]) await q(`SELECT acomodo_aviso_freno($1,$2)`, [w.org, `Hay ${n} tripulantes «sin carro» para más adelante (el primero, el 27/12 a las 3:00). Eso parece un día sin ruta.`]); await q(`SELECT acomodo_aviso_freno($1,'Ya armé 5 vueltas para tomar en la última media hora y no armo más sola.')`, [w.org]); return (await w.suena(w.jefe, 'Frené%')).map((x) => x.k); },
  vuelos: async (w) => { await q(`UPDATE app_settings SET despacho_activo=true`); const ana = await w.pide('Ana', '09:00', 'lle', 'AV8520'), leo = await w.pide('Leo', '11:00', 'lle', 'AV9314'); await w.vuelta(w.jefe, w.LUIS.dp, 'lle', '09:30', [[ana, null]]); await w.vuelta(w.jefe, w.LUIS.dp, 'lle', '11:30', [[leo, null]]); await w.vuelo('AV8520', '09:00', '09:45', 'in_air'); await w.vuelo('AV9314', '11:00', '11:00', 'cancelled'); await q(`SELECT flight_delay_alerts($1::timestamptz)`, [at('08:30')]);
    return { jefe: (await w.suena(w.jefe, 'Vuelo%')).map((x) => x.title).sort(), luis: (await w.suena(w.LUIS.u, 'Vuelo%')).map((x) => x.title).sort() }; },
  entrega: async (w) => { const cols = await q(`SELECT a.attname n, format_type(a.atttypid,a.atttypmod) ty FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid WHERE c.relname='handover_row' AND a.attnum>0 AND NOT a.attisdropped ORDER BY attnum`);
    const v = { op_day: `$2$${man}$2$::date`, band: `'pm'`, from_profile: `'${w.LUIS.u}'`, to_profile: `'${w.CARLOS.u}'`, due_at: `'${at('14:00')}'::timestamptz`, sigue: 'false' };
    await db.exec(`CREATE OR REPLACE FUNCTION public.handover_effective(p_org uuid, p_day date) RETURNS SETOF public.handover_row LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $h$ SELECT ${cols.map((c) => `(${v[c.n] || 'NULL'})::${c.ty}`).join(',').replaceAll('$2$', "'")} WHERE p_org='${w.org}' AND p_day='${man}'::date $h$`);
    const p = async (h) => { await q(`SELECT handover_alerts($1::timestamptz)`, [at(h)]); return [(await w.suena(w.LUIS.u, '%entreg%carro%')).length, (await w.suena(w.jefe, '%entrega%')).length]; }; return { a20: await p('14:20'), a25: await p('14:25'), a80: await p('15:20') }; },
  reloj: async (w) => { await w.pide('Ana', '09:00', 'lle', 'AV8520'); await q(`INSERT INTO flight_statuses (organization_id, flight_code, flight_date, direction, sched_at, status, source, fetched_at) VALUES ($1,'AV8520',$2::date,'airport_to_home',$3::timestamptz,'scheduled','mock',$4::timestamptz)`, [w.org, man, at('09:00'), at('08:00')]);
    const toca = async (h) => (await q(`SELECT mode FROM flight_status_targets($1::timestamptz)`, [at(h)])).length; const antes = await toca('08:05'); await q(`UPDATE flight_statuses SET departed_at=$1::timestamptz, estimated_at=$2::timestamptz, status='in_air', provider_ref='x'`, [at('08:00'), at('09:00')]); return { antes, vuelo5: await toca('08:05'), vuelo15: await toca('08:15'), llega5: await toca('08:57') }; },
};
const corre = async () => { const o = {}; for (const [k, f] of Object.entries(CASOS)) { o[k] = await caso(f); if (o[k] && o[k].error) t(k + ' corre', false, o[k].error); } return o; };

console.log('ANTES (como está hoy en producción)'); const A = await corre();
t('vuelo tarde: le corre la hora y le quita la vuelta a Luis', () => A.noAlcanza.hora !== '09:30' && !A.noAlcanza.con, A.noAlcanza);
t('aunque Luis alcance, le corre la hora que puso el jefe', () => A.alcanza.hora === '10:15', A.alcanza);
t('cambio de 10 min: la saca a una vuelta nueva', () => !A.diezMin.misma && A.diezMin.kind !== 'same', A.diezMin);
t('la mete de primera y adelanta la vuelta del jefe', () => A.dePrimera.misma && A.dePrimera.arranca < '07:20', A.dePrimera);
t('quien pide tarde no les suena a los jefes', () => A.pideTarde.a.length === 0, A.pideTarde);
t('una vuelta suelta y ya avisa «quedaron por fuera»', () => A.suelta.sin >= 1, A.suelta);
t('vuelo tarde le suena al jefe', () => A.vuelos.jefe.includes('Vuelo retrasado'), A.vuelos);
t('la entrega sin marcar le suena al jefe a los 20 min', () => A.entrega.a20[1] === 1, A.entrega);
t('vuelo tarde: el aviso no dice a qué vuelta pasarla', () => A.sugiere.jefe.length >= 1 && !/pasa=/.test(A.sugiere.jefe[0].url), A.sugiere.jefe);

console.log('\nAPLICAR 0202');
try { const n = await aplicar(db, '0202_se_respeta_al_administrador.sql'); t(`corre entera (${n} sentencias)`, true); await aplicar(db, '0202_se_respeta_al_administrador.sql'); t('se puede aplicar dos veces', true); } catch (e) { t('corre entera', false, e.message); process.exit(1); }
{ const p = await one(`SELECT has_function_privilege('authenticated','public.sugerir_llegada(uuid,timestamptz)','EXECUTE') a, has_function_privilege('authenticated','public.reubicar_reserva(uuid,timestamptz,text)','EXECUTE') b, has_function_privilege('authenticated','public.flight_status_targets(timestamptz,int)','EXECUTE') c`); t('nada queda abierto a los usuarios', !p.a && !p.b && !p.c, p); }

console.log('\nDESPUÉS'); const B = await corre();
t('la vuelta sigue al avión y NO se la quitan a Luis', () => B.noAlcanza.hora === A.noAlcanza.hora && B.noAlcanza.con, B.noAlcanza);
t('al jefe le suena UNA vez, aunque pase dos veces', () => B.noAlcanza.jefe.length === 1 && /no alcanza/.test(B.noAlcanza.jefe[0].body), B.noAlcanza.jefe);
t('a Luis le dicen la hora nueva, no que ya no la hace', () => B.noAlcanza.luis.length === 1 && /cambió de hora/.test(B.noAlcanza.luis[0].title), B.noAlcanza.luis);
t('a Ana le dicen que la esperan cuando aterrice, con Luis', () => B.noAlcanza.ana.some((x) => /cuando aterrices, te lleva Luis/.test(x.body)), B.noAlcanza.ana);
t('si Luis alcanza: igual que hoy, y al jefe no le suena nada', () => JSON.stringify(B.alcanza.luis.map((x) => x.body)) === JSON.stringify(A.alcanza.luis.map((x) => x.body)) && B.alcanza.hora === '10:15' && B.alcanza.con && !B.alcanza.jefe.length, [A.alcanza, B.alcanza]);
t('avión a 60 min y vuelta en 15: la vuelta se corre y a nadie le suena «arranca» ni «te espera»', () => B.recordatorios.primera >= 80 && B.recordatorios.con && ![...B.recordatorios.luis, ...B.recordatorios.ana].some((x) => /arranca|te espera|terminaste/i.test(x)), B.recordatorios);
t('si el atraso crece, la vuelta se vuelve a correr', () => B.recordatorios.segunda >= B.recordatorios.primera + 40, B.recordatorios);
t('se presenta 20 min antes y cabe: baja el límite, misma hora, y Luis lo sabe', () => B.antes20.kind === 'same' && B.antes20.lim === '08:00' && B.antes20.sale === '06:30' && B.antes20.luis.length === 1 && /8:00/.test(B.antes20.luis[0].body), B.antes20);
t('vuelo adelantado sin conductor: con el despacho apagado sí le suena al jefe', () => B.apagado.encendido === 0 && B.apagado.apagado >= 1, B.apagado);
t('si se rompe el aviso, la vuelta de quien pidió tarde se queda', () => B.avisoRoto.vuelta, B.avisoRoto);
t('sin conductor, el sistema sí corre la hora', () => B.sinConductor.hora === '10:15' && A.sinConductor.hora === '10:15', B.sinConductor);
t('Ana sigue donde el jefe la puso', () => B.sugiere.sigue, B.sugiere);
t('el aviso trae la vuelta de las 10:30 y se acepta tocándolo', () => B.sugiere.jefe.length === 1 && /10:30/.test(B.sugiere.jefe[0].title) && B.sugiere.jefe[0].url === `/#/rutas?pasa=${B.sugiere.rid}&a=${B.sugiere.otra}`, B.sugiere.jefe);
t('10 min de cambio: sigue en su misma vuelta, sin vuelta nueva', () => B.diezMin.kind === 'same' && B.diezMin.misma && B.diezMin.vueltas === 1, B.diezMin);
t('…a ella se le dice, al conductor no se le molesta', () => B.diezMin.ana.length === 1 && /sigues en tu misma vuelta/.test(B.diezMin.ana[0].title) && !B.diezMin.luis.length && /misma vuelta/.test(B.diezMin.nota), B.diezMin);
t('2 horas de cambio: sí se mueve', () => !B.dosHoras.misma && B.dosHoras.kind !== 'same', B.dosHoras);
t('entra después de Bea: la vuelta del jefe arranca a su hora', () => B.dePrimera.misma && B.dePrimera.arranca === '07:20', B.dePrimera);
t('«Pidió tarde» de una salida: dice que falta ponerle conductor', () => !B.noCabe.misma && B.noCabe.jefe.length === 1 && /falta ponerle conductor/.test(B.noCabe.jefe[0].body), B.noCabe.jefe);
t('«Pidió tarde» de una llegada: ya quedó con Luis', () => B.pideTarde.a.length === 1 && /Ya quedó con Luis/.test(B.pideTarde.a[0].body), B.pideTarde);
t('si la crea un jefe, no suena', () => B.pideTarde.tras === 1, B.pideTarde);
t('una vuelta suelta ya no publica el día: 0 avisos', () => B.suelta.sin === 0, B.suelta);
t('publicado de verdad: espera una pasada y avisa una sola vez', () => B.suelta.uno === 0 && B.suelta.dos.length === 1, B.suelta);
t('«Frené»: uno por motivo al día', () => B.freno.length === 2, B.freno);
t('vuelo tarde: a Luis sí, al jefe solo el cancelado', () => B.vuelos.jefe.join() === 'Vuelo cancelado' && B.vuelos.luis.join() === 'Vuelo cancelado,Vuelo retrasado', B.vuelos);
t('la entrega: primero a Luis, al jefe una hora después', () => B.entrega.a20.join() === '1,0' && B.entrega.a25.join() === '1,0' && B.entrega.a80[1] === 1, B.entrega);
t('Flightradar: antes de despegar cada 5 min; en vuelo sigue cada 15', () => A.reloj.antes === 0 && B.reloj.antes === 1 && B.reloj.vuelo5 === 0 && B.reloj.vuelo15 === 1, [A.reloj, B.reloj]);

console.log('\nDEVOLVER'); await db.exec(fs.readFileSync(path.join(AQUI, '..', 'down_migrations', '0202_se_respeta_al_administrador.down.sql'), 'utf8')); const C = await caso(CASOS.alcanza); t('el archivo de vuelta atrás deja todo como estaba', C.hora === '10:15', C);
console.log(`\n${ok} bien, ${fallas.length} mal`); process.exit(fallas.length ? 1 : 0);
