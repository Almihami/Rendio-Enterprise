// 0206 · Subirla o devolverla: el carro del apoyo y las salidas sin conductor en «Todas».
//
//   En seco (comprueba y deshace):  set -a && source .env.dev && set +a && node scripts/_aplicar-0206.mjs
//   De verdad:                      … --aplicar
//   Devolver:                       … --devolver --aplicar
//   Producción (solo con su OK):    con .env.main y --produccion
//
// No toca una sola vuelta: la huella de vueltas, paradas, conductores y carros debe quedar idéntica.
import { readFileSync } from 'node:fs';
const RAIZ = new URL('../', import.meta.url), PROD = 'wvuurnfdrrdondrbbkhd', DEV = 'lxlphbafhtphulanhzlp';
const arg = process.argv.slice(2), prod = arg.includes('--produccion'), aplicar = arg.includes('--aplicar'), devolver = arg.includes('--devolver');
const ref = process.env.SUPABASE_PROJECT_REF || '', esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) { console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} y se cargó otra base.`); process.exit(2); }
const { default: pg } = await import('pg');
const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com', port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows, uno = async (s, v) => (await q(s, v))[0];
let mal = 0; const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) mal++; };
const huella = async () => (await uno(`SELECT md5(coalesce(string_agg(x, '|' ORDER BY x), '')) m FROM (SELECT ra.id::text||ra.planned_start_at::text||coalesce(ra.driver_profile_id::text,'-')||coalesce(ra.vehicle_id::text,'-')||ra.status::text
  ||coalesce((SELECT string_agg(rs.id::text||rs.stop_order||rs.status::text||coalesce(rs.estimated_arrival_at::text,'-'), ',' ORDER BY rs.stop_order, rs.id) FROM public.route_stops rs WHERE rs.route_assignment_id=ra.id),'') x
  FROM public.route_assignments ra WHERE ra.planned_start_at > now() - interval '2 days') z`)).m;
const NUEVAS = ['driver_apoyo_carro', 'driver_apoyo_carro_poner'], CAMBIAN = ['route_vehicle_from_shift', 'trip_ctx', 'driver_op_board'];
const hay = async () => (await q(`SELECT proname n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND proname = ANY($1)`, [NUEVAS])).length;
const lee = (f) => readFileSync(new URL(f, RAIZ), 'utf8').replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');
const UP = lee('supabase/migrations/0206_apoyo_y_sin_conductor.sql'), DOWN = lee('down_migrations/0206_apoyo_y_sin_conductor.down.sql');
// El cuerpo de una función tal como está escrito en el archivo, para saber si la base tiene esa versión.
const cuerpo = (sql, f) => { const a = sql.indexOf(`FUNCTION public.${f}(`), b = sql.indexOf('AS $$', a) + 5; return sql.slice(b, sql.indexOf('$$;', b)); };
const limpio = (x) => String(x).replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();
const enBase = async (f) => (await uno(`SELECT prosrc s FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND proname=$1`, [f]))?.s;
try {
  console.log(`\n== ${devolver ? 'DEVOLVER' : 'APLICAR'} 0206 en ${prod ? 'PRODUCCIÓN' : 'dev'} ${aplicar ? '(DE VERDAD)' : '(en seco: se deshace)'} ==`);
  const ya = await hay() === 2;
  // Lo que se va a reemplazar tiene que ser lo que conocemos: si alguien lo cambió, no se pisa.
  for (const f of CAMBIAN) t(`${f}: en la base está la versión que se esperaba`, limpio(await enBase(f)) === limpio(cuerpo(ya ? UP : DOWN, f)));
  if (mal) throw new Error('la base no está como se esperaba: no se toca');
  await c.query('BEGIN'); await c.query(`SET LOCAL lock_timeout = '5s'`);
  const a = await huella(); await c.query(devolver ? DOWN : UP); const n = await hay(), b = await huella();
  t(devolver ? 'no quedan las funciones nuevas' : 'quedan las 2 funciones nuevas', n === (devolver ? 0 : 2), String(n));
  t('las vueltas, paradas, conductores y carros quedan idénticos', a === b);
  if (!devolver) {
    t('sin sesión nadie las puede llamar', (await uno(`SELECT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) x FROM pg_proc p WHERE proname = ANY($1)`, [[...NUEVAS, 'driver_op_board']])).x === false);
    t('la tabla no se lee por la API', (await uno(`SELECT has_table_privilege('authenticated','public.apoyo_carros','SELECT') x`)).x === false);
    // Ensayo: los conductores de verdad abren su día y la pregunta del carro; se deshace.
    const d = await q(`SELECT p.id FROM public.driver_profiles d JOIN public.profiles p ON p.id=d.profile_id WHERE p.deleted_at IS NULL AND p.organization_id IS NOT NULL LIMIT 12`);
    let bien = 0, borr = 0; const err = [];
    for (const x of d) { await c.query('SAVEPOINT e'); try {
      await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: x.id, role: 'authenticated' }), x.id]); await c.query('SET LOCAL ROLE authenticated');
      const r = (await uno('SELECT public.driver_op_board() r')).r, k = (await uno('SELECT public.driver_apoyo_carro() r')).r;
      if (r && Array.isArray(r.vueltas) && k && Array.isArray(k.flota)) bien++; borr = Math.max(borr, r.vueltas.filter((v) => v.status === 'draft').length); } catch (e) { err.push(e.message); }
      await c.query('ROLLBACK TO SAVEPOINT e'); }
    t(`ensayo: ${bien} de ${d.length} conductores abren su día sin error`, bien === d.length, err[0]); console.log(`  · salidas sin conductor que ahora ven en «Todas»: ${borr}`);
  }
  const ok = aplicar && !mal; await c.query(ok ? 'COMMIT' : 'ROLLBACK'); console.log(ok ? '  → CONFIRMADO' : '  → deshecho');
  if (ok) await c.query(`NOTIFY pgrst, 'reload schema'`);
} catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error('✗', e.message); mal++; } finally { await c.end(); }
process.exit(mal ? 1 : 0);
