// 0204 · «No alcanza» deja de sonar por quien ya va en camino — base LOCAL (PGlite), gente FICTICIA, sin red.
//   PGLITE_PATH=<…/@electric-sql/pglite> node scripts/_verify-0204-pglite.mjs     (NO cubre: pg_cron ni la push de verdad)
// Los mismos casos con la base como está en producción y con 0204 encima.
import { abrirBase, aplicar } from './_pglite-local.mjs'; import { fixtures, user } from './_local-fixtures.mjs'; import fs from 'node:fs';
const { db } = await abrirBase({ hasta: 200 }); const q = async (s, p) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0];
let ok = 0, mal = 0; const t = (n, c, d) => { c ? ok++ : mal++; console.log(`  ${c ? '✓' : '✗'} ${n}${c ? '' : ' → ' + JSON.stringify(d)}`); };
// ant = la vuelta de antes: hace cuántos min terminó (null = va en curso y le faltan 25); falta = min para la que sigue; gps = hace cuántos min hay ubicación
async function caso({ ant, falta, gps = null, iniciada = false }) {
  await db.exec('BEGIN'); try {
    await q(`SELECT set_config('rendio.no_acomodar','on',true)`); const fx = await fixtures(db), jefe = await user(db, fx.org, 'admin', 'Jorge Jefe');
    const P = async (n, dir) => { const u = await user(db, fx.org, 'auxiliar', n), a = (await one(`INSERT INTO auxiliar_profiles (profile_id, residence_id) VALUES ($1,$2) RETURNING id`, [u, fx.olivar])).id;
      return (await one(`INSERT INTO reservations (auxiliar_profile_id, direction, status_a2h, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level) SELECT $1,$2,$3,$4,now()+make_interval(mins=>$5),'Rionegro',latitude,longitude,id,'shared' FROM residences WHERE id=$6 RETURNING id`, [a, dir, dir === 'airport_to_home' ? 'scheduled' : null, dir === 'airport_to_home' ? null : 'requested', falta, fx.olivar])).id; };
    const V = async (r, dir, ini, fin, st) => { const id = (await one(`INSERT INTO route_assignments (driver_profile_id, direction, status, planned_start_at, organization_id, deadline_at) VALUES ($1,$2,'planned',now()+make_interval(mins=>$3),$4,now()+make_interval(mins=>$5)) RETURNING id`, [fx.driver, dir, ini, fx.org, fin])).id;
      await q(`INSERT INTO route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at) VALUES ($1,$2,1,now()+make_interval(mins=>$3))`, [id, r, dir === 'airport_to_home' ? fin : ini]); if (st) await q(`UPDATE route_assignments SET status=$2, actual_start_at=now()+make_interval(mins=>$3) WHERE id=$1`, [id, st, ini]); return id; };
    const a = await V(await P('Ana Uno', 'airport_to_home'), 'airport_to_home', ant == null ? -15 : -ant - 40, ant == null ? 25 : -ant, 'in_progress');
    if (ant != null) { await q(`UPDATE route_stops SET status='delivered', actual_dropoff_at=now()-make_interval(mins=>$2) WHERE route_assignment_id=$1`, [a, ant]); await q(`UPDATE route_assignments SET status='completed', actual_end_at=now()-make_interval(mins=>$2) WHERE id=$1`, [a, ant]); }
    const b = await V(await P('Bea Dos', 'airport_to_home'), 'airport_to_home', falta, falta + 40, iniciada ? 'in_progress' : null);
    await q(`DELETE FROM driver_locations`); if (gps != null) await q(`INSERT INTO driver_locations (driver_profile_id, latitude, longitude, recorded_at) SELECT $1, latitude, longitude, now()-make_interval(mins=>$2) FROM residences WHERE id=$3`, [fx.driver, gps, fx.olivar]);
    await q(`DELETE FROM notification_outbox`); await q(`SELECT detect_route_chains()`); const ev = (await one(`SELECT cadena_evaluar($1,false) j`, [b])).j;
    const av = await q(`SELECT title, body FROM notification_outbox WHERE dedupe_key LIKE 'cadena:%' AND profile_id=$1`, [jefe]); return { n: av.length, body: av[0] && av[0].body, tarde: ev && ev.late_min, why: ev && ev.why };
  } finally { await db.exec('ROLLBACK'); } }
const C = { 'terminó hace 60 min y falta 1: ya viene en camino': { ant: 60, falta: 1 }, 'terminó hace 40 min y faltan 2': { ant: 40, falta: 2 }, 'acaba de terminar y falta 1: no llega': { ant: 1, falta: 1 },
  'pasó la hora hace 4 min y no la ha iniciado': { ant: 60, falta: -4 }, 'pasó la hora y ya la inició': { ant: 60, falta: -4, iniciada: true }, 'sigue en la vuelta de antes y faltan 5': { ant: null, falta: 5 }, 'el GPS lo muestra lejos y falta 1': { ant: 60, falta: 1, gps: 2 }, 'terminó hace 60 min y falta 1 hora': { ant: 60, falta: 60 } };
const todos = async () => { const o = {}; for (const k in C) o[k] = await caso(C[k]); return o; };
const A = await todos(); await aplicar(db, '0204_no_alcanza_de_verdad.sql'); await aplicar(db, '0204_no_alcanza_de_verdad.sql'); const B = await todos();
for (const k in C) console.log(`  · ${k}: antes ${A[k].n} (${A[k].tarde} min) → ahora ${B[k].n} (${B[k].tarde} min)`);
const e = (k, a, b, n) => t(`${k}: ${n}`, A[k].n === a && B[k].n === b, [A[k], B[k]]);
const K = Object.keys(C); e(K[0], 1, 0, 'antes sonaba, ya no'); e(K[1], 1, 0, 'antes sonaba, ya no'); e(K[2], 1, 1, 'sigue sonando'); e(K[3], 1, 1, 'sigue sonando'); e(K[4], 0, 0, 'no suena'); e(K[5], 1, 1, 'sigue sonando'); e(K[6], 1, 1, 'sigue sonando'); e(K[7], 0, 0, 'no suena');
t('dice por qué: «no ha iniciado esta»', /no ha iniciado esta/.test(B[K[3]].body || ''), B[K[3]].body); t('los que no cambian dicen lo mismo', [K[2], K[5], K[6]].every((k) => A[k].tarde === B[k].tarde && A[k].why.replace(/[\d:]+/g, '') === B[k].why.replace(/[\d:]+/g, '')));
t('nadie de la app la puede llamar directo', !(await one(`SELECT has_function_privilege('authenticated','public.cadena_evaluar(uuid,boolean)','execute') p`)).p);
await db.exec(fs.readFileSync(new URL('../down_migrations/0204_no_alcanza_de_verdad.down.sql', import.meta.url), 'utf8')); const D = await todos(); t('la vuelta atrás deja todo como estaba', K.every((k) => D[k].n === A[k].n && D[k].tarde === A[k].tarde));
console.log(`\n${ok} bien, ${mal} mal`); process.exit(mal ? 1 : 0);
