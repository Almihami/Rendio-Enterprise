// 0194 · Ensayo del caso de Leslie contra la base de DEV, dentro de una transacción que SIEMPRE se deshace.
//   cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_ensayo-0194-dev.mjs
// Usa un jefe, un conductor y dos tripulantes que ya existen en dev; no deja nada guardado ni manda avisos.
import pg from 'pg';
const DEV = 'lxlphbafhtphulanhzlp';
if ((process.env.SUPABASE_PROJECT_REF || '') !== DEV || !(process.env.SUPABASE_URL || '').includes(DEV)) { console.error('ABORT: solo dev'); process.exit(2); }
const c = new pg.Client({ host: 'aws-1-us-east-1.pooler.supabase.com', port: 5432, user: 'postgres.' + DEV, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false }, statement_timeout: 60000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
let mal = 0; const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); if (!ok) mal++; };
await c.query('BEGIN');
try {
  await q(`SELECT set_config('rendio.no_acomodar', 'on', true)`);
  const [jefe] = await q(`SELECT p.id, p.organization_id org FROM public.profiles p WHERE p.role = 'admin' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.created_at LIMIT 1`);
  const [drv] = await q(`SELECT dp.id FROM public.driver_profiles dp JOIN public.profiles p ON p.id = dp.profile_id WHERE p.organization_id = $1 AND p.deleted_at IS NULL LIMIT 1`, [jefe.org]);
  const aux = await q(`SELECT ap.id, ap.residence_id, p.id prof FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id
    WHERE p.organization_id = $1 AND p.deleted_at IS NULL AND ap.residence_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.reservations r WHERE r.auxiliar_profile_id = ap.id AND r.required_arrival_at > now() - interval '1 day') ORDER BY p.created_at LIMIT 2`, [jefe.org]);
  if (!jefe || !drv || aux.length < 2) throw new Error('dev no tiene jefe/conductor/dos tripulantes libres para el ensayo');
  const man = (await q(`SELECT ((now() AT TIME ZONE 'America/Bogota')::date + 1)::text d`))[0].d;
  const at = (h) => `${man}T${h.length === 5 ? h + ':00' : h}-05:00`;
  const pide = async (a, h, vuelo, lugar) => (await q(`INSERT INTO public.reservations (auxiliar_profile_id, direction, status_a2h, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, notes, service_level, reserve_place)
    VALUES ($1, 'airport_to_home', 'scheduled', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, $4, 'shared', $5) RETURNING id, flight_code`, [a.id, at(h), a.residence_id, vuelo ? `Vuelo ${vuelo}.` : null, lugar]))[0];
  const leslie = await pide(aux[0], '10:50', 'AV9270', null), sindi = await pide(aux[1], '10:40', null, 'aero');
  await q(`DELETE FROM public.flight_statuses WHERE organization_id = $1 AND flight_code = 'AV9270' AND flight_date = $2::date`, [jefe.org, man]);
  await q(`INSERT INTO public.flight_statuses (organization_id, flight_code, flight_date, direction, sched_at, estimated_at, status, delay_min, source, fetched_at)
    VALUES ($1, 'AV9270', $2::date, 'airport_to_home', $3::timestamptz, $4::timestamptz, 'in_air', -14, 'mock', now())`, [jefe.org, man, at('10:50'), at('10:36:27')]);
  // El jefe publica el combo a las 10:55 (con su sesión).
  await q(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: jefe.id, role: 'authenticated' })]);
  const [ra] = await q(`INSERT INTO public.route_assignments (driver_profile_id, direction, status, planned_start_at, plan_car, organization_id, pool, auto_created)
    VALUES ($1, 'airport_to_home', 'planned', $2::timestamptz, 'Carro 2', $3, true, false) RETURNING id, jefe_at, jefe_by`, [drv.id, at('10:55'), jefe.org]);
  await q(`INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order) VALUES ($1, $2, 1), ($1, $3, 2)`, [ra.id, sindi.id, leslie.id]);
  await q(`SELECT set_config('request.jwt.claims', '', true)`);
  t('el pedido quedó con el vuelo AV9270', leslie.flight_code === 'AV9270', leslie);
  t('la vuelta que guardó el jefe quedó marcada (jefe_at, jefe_by)', !!ra.jefe_at && ra.jefe_by === jefe.id, ra);
  const n0 = (await q(`SELECT count(*)::int n FROM public.notification_outbox`))[0].n;
  const r = (await q(`SELECT public.acomodar_eventualidades($1::timestamptz) r`, [at('10:35')]))[0].r;
  const gente = (await q(`SELECT reservation_id FROM public.route_stops WHERE route_assignment_id = $1 ORDER BY stop_order`, [ra.id])).map((x) => x.reservation_id);
  const v = (await q(`SELECT planned_start_at, driver_profile_id FROM public.route_assignments WHERE id = $1`, [ra.id]))[0];
  t('el acomodo de las 10:35 corre sin errores', r && r.errores === 0, r);
  t('«Leslie» (vuelo 14 min adelantado) sigue en el combo del jefe', gente.join() === [sindi.id, leslie.id].join(), gente);
  t('la vuelta sigue a las 10:55 con su conductor', new Date(v.planned_start_at).getTime() === new Date(at('10:55')).getTime() && v.driver_profile_id === drv.id, v);
  t('no se creó ningún aviso', (await q(`SELECT count(*)::int n FROM public.notification_outbox`))[0].n === n0);
  t('no se abrió ninguna eventualidad para ese pedido', (await q(`SELECT count(*)::int n FROM public.incidents WHERE reservation_id = $1`, [leslie.id]))[0].n === 0);
} catch (e) { console.error('  ✗ el ensayo se rompió:', e.message); mal++; }
finally { await c.query('ROLLBACK'); await c.end(); }
console.log(mal ? `\n${mal} mal (no quedó nada guardado)` : '\nTodo bien. No quedó nada guardado (ROLLBACK).');
process.exit(mal ? 1 : 0);
