// 0203 · Las reglas de acceso del GPS: mismo resultado, sin preguntar el rol por cada fila. Base LOCAL (PGlite), gente ficticia.
//   PGLITE_PATH=<…/@electric-sql/pglite> node scripts/_verify-0203-pglite.mjs     (NO cubre: PostgREST ni el servidor real)
import { abrirBase, aplicar } from './_pglite-local.mjs'; import { fixtures, user } from './_local-fixtures.mjs'; import fs from 'node:fs';
const { db } = await abrirBase({ hasta: 200 }); const q = async (s, p) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0];
let ok = 0, mal = 0; const t = (n, c, d) => { c ? ok++ : mal++; console.log(`  ${c ? '✓' : '✗'} ${n}${c ? '' : ' → ' + JSON.stringify(d)}`); };
const fx = await fixtures(db); const jefe = await user(db, fx.org, 'admin', 'Jorge Jefe'), u2 = await user(db, fx.org, 'driver', 'Otra Persona'); const d2 = (await one(`INSERT INTO driver_profiles (profile_id) VALUES ($1) RETURNING id`, [u2])).id;
const ra = (await one(`INSERT INTO route_assignments (driver_profile_id, direction, status, planned_start_at, organization_id) VALUES ($1,'home_to_airport','in_progress',now(),$2) RETURNING id`, [fx.driver, fx.org])).id;
await q(`SELECT set_config('rendio.no_acomodar','on',false)`);
const r = (await one(`INSERT INTO reservations (auxiliar_profile_id, direction, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level) VALUES ($1,'home_to_airport','requested',now()+interval '2 hours','Rionegro',6.1523,-75.3781,$2,'shared') RETURNING id`, [fx.aux, fx.olivar])).id;
await q(`INSERT INTO route_stops (route_assignment_id, reservation_id, stop_order) VALUES ($1,$2,1)`, [ra, r]); await q(`UPDATE reservations SET status_h2a='on_board' WHERE id=$1`, [r]);
await q(`INSERT INTO driver_locations (driver_profile_id, latitude, longitude, recorded_at, route_assignment_id) SELECT CASE WHEN g%2=0 THEN $1::uuid ELSE $2::uuid END, 6.15, -75.4, now()-(g||' seconds')::interval, CASE WHEN g%4=0 THEN $3::uuid END FROM generate_series(1,24000) g`, [fx.driver, d2, ra]);
const ve = async (u) => { await db.exec('BEGIN'); await q(`SELECT set_config('request.jwt.claims',$1,true)`, [JSON.stringify(u ? { sub: u, role: 'authenticated' } : {})]); await db.exec('SET LOCAL ROLE authenticated'); const t0 = performance.now(); const x = await one(`SELECT count(*)::int n, coalesce(md5(string_agg(id::text, ',' ORDER BY id)),'') h FROM driver_locations`); const ms = performance.now() - t0; await db.exec('ROLLBACK'); return { ...x, ms: Math.round(ms) }; };
const Q = { jefe, conductor: fx.drvUser, 'el otro conductor': u2, 'tripulante a bordo': fx.auxUser, 'otra tripulante': fx.vecinoUser, 'sin sesión': null }; const todos = async () => { const o = {}; for (const [k, u] of Object.entries(Q)) o[k] = await ve(u); return o; };
const A = await todos(); await aplicar(db, '0203_gps_rapido.sql'); await aplicar(db, '0203_gps_rapido.sql'); const B = await todos();
for (const k in Q) t(`${k}: ve lo mismo que antes (${B[k].n})`, A[k].n === B[k].n && A[k].h === B[k].h, [A[k], B[k]]);
t('el jefe todo, cada conductor lo suyo, la de a bordo solo su carro y los demás nada', B.jefe.n === 24000 && B.conductor.n === 12000 && B['el otro conductor'].n === 12000 && B['tripulante a bordo'].n === 6000 && !B['otra tripulante'].n && !B['sin sesión'].n, B);
t(`más rápido: ${A.jefe.ms} ms → ${B.jefe.ms} ms`, B.jefe.ms < A.jefe.ms / 2, [A.jefe.ms, B.jefe.ms]);
await db.exec(fs.readFileSync(new URL('../down_migrations/0203_gps_rapido.down.sql', import.meta.url), 'utf8')); const C = await todos(); t('la vuelta atrás deja el mismo acceso', Object.keys(Q).every((k) => C[k].h === A[k].h));
console.log(`\n${ok} bien, ${mal} mal`); process.exit(mal ? 1 : 0);
