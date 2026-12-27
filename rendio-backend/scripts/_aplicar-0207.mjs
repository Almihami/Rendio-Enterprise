// 0207 · Subirla o devolverla: el cambio de hora mueve también la vuelta publicada sin conductor, y la marca de quién cambió.
//
//   En seco (comprueba y deshace):  set -a && source .env.dev && set +a && node scripts/_aplicar-0207.mjs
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
const CONEXION = { host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com', port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false } };
const c = new pg.Client(CONEXION), testigo = new pg.Client(CONEXION);
await c.connect(); await testigo.connect();
const q = async (s, v) => (await c.query(s, v)).rows, uno = async (s, v) => (await q(s, v))[0];
const uno1 = async (con, s) => (await con.query(s)).rows[0];
// La operación sigue viva mientras esto corre: la segunda conexión solo ve lo que hacen los demás. Si las dos ven lo mismo, yo no cambié nada.
const igual = async () => { for (let i = 0; i < 4; i++) { const [x, y] = await Promise.all([huella(), huella(testigo)]); if (x === y) return true; await new Promise((r) => setTimeout(r, 1500)); } return false; };
let mal = 0; const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) mal++; };
const huella = async (con = c) => (await uno1(con, `SELECT md5(coalesce(string_agg(x, '|' ORDER BY x), '')) m FROM (SELECT ra.id::text||ra.planned_start_at::text||coalesce(ra.driver_profile_id::text,'-')||coalesce(ra.vehicle_id::text,'-')||ra.status::text
  ||coalesce((SELECT string_agg(rs.id::text||rs.stop_order||rs.status::text||coalesce(rs.estimated_arrival_at::text,'-'), ',' ORDER BY rs.stop_order, rs.id) FROM public.route_stops rs WHERE rs.route_assignment_id=ra.id),'') x
  FROM public.route_assignments ra WHERE ra.planned_start_at > now() - interval '2 days') z`)).m;
const NUEVAS = ['cambio_de_hora'], CAMBIAN = ['auxiliar_change_flight', 'reubicar_reserva', 'admin_cambios_tripulantes', 'driver_op_board'];
const hay = async () => (await q(`SELECT proname n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND proname = ANY($1)`, [NUEVAS])).length;
const lee = (f) => readFileSync(new URL(f, RAIZ), 'utf8').replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');
const UP = lee('supabase/migrations/0207_cambio_de_hora_sin_conductor.sql'), DOWN = lee('down_migrations/0207_cambio_de_hora_sin_conductor.down.sql');
// El cuerpo de una función tal como está escrito en el archivo, para saber si la base tiene esa versión.
const cuerpo = (sql, f) => { const a = sql.indexOf(`FUNCTION public.${f}(`), m = /AS (\$\w*\$)/.exec(sql.slice(a)), b = a + m.index + m[0].length; return sql.slice(b, sql.indexOf(m[1], b)); };
const limpio = (x) => String(x).replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();
const enBase = async (f) => (await uno(`SELECT prosrc s FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND proname=$1`, [f]))?.s;
try {
  console.log(`\n== ${devolver ? 'DEVOLVER' : 'APLICAR'} 0207 en ${prod ? 'PRODUCCIÓN' : 'dev'} ${aplicar ? '(DE VERDAD)' : '(en seco: se deshace)'} ==`);
  const ya = await hay() === 1;
  // Lo que se va a reemplazar tiene que ser lo que conocemos: si alguien lo cambió, no se pisa.
  for (const f of CAMBIAN) t(`${f}: en la base está la versión que se esperaba`, limpio(await enBase(f)) === limpio(cuerpo(ya ? UP : DOWN, f)));
  if (mal) throw new Error('la base no está como se esperaba: no se toca');
  await c.query('BEGIN'); await c.query(`SET LOCAL lock_timeout = '5s'`);
  await c.query(devolver ? DOWN : UP); const n = await hay();
  t(devolver ? 'no queda la función nueva' : 'queda la función nueva', n === (devolver ? 0 : 1), String(n));
  t('las vueltas, paradas, conductores y carros quedan como estaban', await igual());
  if (!devolver) {
    const puede = async (r, f) => (await uno(`SELECT bool_or(has_function_privilege($1, p.oid, 'EXECUTE')) x FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND proname=$2`, [r, f])).x;
    t('permisos: iguales a los de antes, y la nueva no se llama por la API', !(await puede('anon', 'auxiliar_change_flight')) && await puede('authenticated', 'auxiliar_change_flight') && !(await puede('authenticated', 'reubicar_reserva'))
      && await puede('authenticated', 'admin_cambios_tripulantes') && !(await puede('anon', 'admin_cambios_tripulantes')) && await puede('authenticated', 'driver_op_board') && !(await puede('authenticated', 'cambio_de_hora')) && !(await puede('anon', 'cambio_de_hora')));
    // Ensayos con gente de verdad; todo se deshace.
    const como = async (u, sql, v) => { await c.query('SAVEPOINT e'); try {
      await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: u, role: 'authenticated' }), u]); await c.query('SET LOCAL ROLE authenticated');
      return (await uno(sql, v)).r; } finally { await c.query('ROLLBACK TO SAVEPOINT e'); } };
    const d = await q(`SELECT p.id FROM public.driver_profiles d JOIN public.profiles p ON p.id=d.profile_id WHERE p.deleted_at IS NULL AND p.organization_id IS NOT NULL LIMIT 12`);
    let bien = 0, marcas = 0, ms = 0; const err = [];
    for (const x of d) { try { const h = Date.now(), r = await como(x.id, 'SELECT public.driver_op_board() r'); ms = Math.max(ms, Date.now() - h); if (r && Array.isArray(r.vueltas)) bien++; marcas = Math.max(marcas, r.vueltas.flatMap((v) => v.stops).filter((z) => z.cambio).length); } catch (e) { err.push(e.message); } }
    t(`ensayo: ${bien} de ${d.length} conductores abren su día sin error (el más lento, ${ms} ms)`, bien === d.length && ms < 4000, err[0]); console.log(`  · personas en amarillo hoy para los conductores: ${marcas}`);
    const j = await uno(`SELECT p.id FROM public.profiles p WHERE p.role='admin' AND p.deleted_at IS NULL AND p.organization_id IS NOT NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.receives_ops_alerts DESC NULLS LAST LIMIT 1`);
    if (j) { const h = Date.now(), r = await como(j.id, `SELECT public.admin_cambios_tripulantes(date_trunc('day', now() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota', (date_trunc('day', now() AT TIME ZONE 'America/Bogota') + interval '28 hours') AT TIME ZONE 'America/Bogota') r`);
      t(`ensayo: el jefe lee los cambios de hoy (${r.length} filas, ${Date.now() - h} ms)`, Array.isArray(r) && r.every((x) => 'marca' in x)); console.log(`  · personas en amarillo hoy para el jefe: ${new Set(r.filter((x) => x.marca).map((x) => x.rid)).size}`); }
    // El caso del 27-dic con una vuelta real: publicada, sin conductor y con una sola persona, que se presenta una hora más tarde.
    const b1 = await uno(`SELECT r.id, p.id AS u, ra.id AS ra, ra.planned_start_at AS sale, r.required_arrival_at AS pres FROM public.route_assignments ra JOIN public.route_stops s ON s.route_assignment_id=ra.id JOIN public.reservations r ON r.id=s.reservation_id
      JOIN public.auxiliar_profiles a ON a.id=r.auxiliar_profile_id JOIN public.profiles p ON p.id=a.profile_id WHERE ra.status='draft' AND ra.driver_profile_id IS NULL AND ra.direction='home_to_airport' AND r.cancelled_at IS NULL AND r.service_level='shared' AND s.status='pending'
      AND ra.planned_start_at > now() + interval '1 hour' AND public.dia_publicado(p.organization_id, ra.planned_start_at) AND (SELECT count(*) FROM public.route_stops z WHERE z.route_assignment_id=ra.id)=1 ORDER BY ra.planned_start_at LIMIT 1`);
    if (!b1) console.log('  · hoy no hay una salida publicada sin conductor para ensayar el cambio de hora');
    else { await c.query('SAVEPOINT z'); await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: b1.u, role: 'authenticated' }), b1.u]); await c.query('SET LOCAL ROLE authenticated');
      let e = ''; try { await c.query(`SELECT public.auxiliar_change_flight($1, NULL, $2::timestamptz + interval '1 hour', NULL)`, [b1.id, b1.pres]); } catch (x) { e = x.message; await c.query('ROLLBACK TO SAVEPOINT z'); } if (!e) await c.query('RESET ROLE');
      const y = e ? null : await uno(`SELECT ra.planned_start_at AS sale, ra.id FROM public.route_stops s JOIN public.route_assignments ra ON ra.id=s.route_assignment_id WHERE s.reservation_id=$1`, [b1.id]);
      await c.query('ROLLBACK TO SAVEPOINT z'); t(`ensayo (deshecho): una salida real sin conductor se corre al cambiar la hora${y ? ` · ${new Date(b1.sale).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota' })} → ${new Date(y.sale).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota' })}` : ''}`, !!y && +new Date(y.sale) - +new Date(b1.sale) >= 40 * 60000, e || JSON.stringify(y)); }
    t('después de los ensayos todo sigue como estaba', await igual());
  }
  const ok = aplicar && !mal; await c.query(ok ? 'COMMIT' : 'ROLLBACK'); console.log(ok ? '  → CONFIRMADO' : '  → deshecho');
  if (ok) await c.query(`NOTIFY pgrst, 'reload schema'`);
} catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error('✗', e.message); mal++; } finally { await c.end(); await testigo.end(); }
process.exit(mal ? 1 : 0);
