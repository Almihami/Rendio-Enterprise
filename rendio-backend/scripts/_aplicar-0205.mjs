// 0205 · Subirla, devolverla, y encender o apagar las pantallas nuevas.
//
//   En seco (comprueba y deshace):  set -a && source .env.dev && set +a && node scripts/_aplicar-0205.mjs
//   De verdad:                      … --aplicar
//   Pantallas:                      … --encender=conductor,lista   |   --apagar=conductor,lista
//   Devolver:                       … --devolver --aplicar
//   Producción (solo con su OK):    con .env.main y --produccion
//
// No toca una sola vuelta: la huella de vueltas, paradas y conductores debe quedar idéntica.
import { readFileSync } from 'node:fs';
const RAIZ = new URL('../', import.meta.url), PROD = 'wvuurnfdrrdondrbbkhd', DEV = 'lxlphbafhtphulanhzlp';
const arg = process.argv.slice(2), prod = arg.includes('--produccion'), aplicar = arg.includes('--aplicar'), devolver = arg.includes('--devolver');
const val = (k) => ((arg.find((a) => a.startsWith(k + '=')) || '').split('=')[1] || '').split(',').filter(Boolean);
const COL = { conductor: 'operacion_nueva', lista: 'asignacion_lista' }, ref = process.env.SUPABASE_PROJECT_REF || '', esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) { console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} y se cargó otra base.`); process.exit(2); }
const { default: pg } = await import('pg');
const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com', port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows, uno = async (s, v) => (await q(s, v))[0];
let mal = 0; const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) mal++; };
const FN = ['driver_op_board', 'driver_pase_opciones', 'driver_pase_crear', 'driver_pase_cancelar', 'driver_pase_responder', 'driver_llegada_pasar', 'driver_llegada_ordenar', 'driver_vuelta_deshacer_inicio', 'driver_avisar_libre', 'driver_tomar_libre'];
const huella = async () => (await uno(`SELECT md5(coalesce(string_agg(x, '|' ORDER BY x), '')) m FROM (SELECT ra.id::text||ra.planned_start_at::text||coalesce(ra.driver_profile_id::text,'-')||ra.status::text
  ||coalesce((SELECT string_agg(rs.id::text||rs.stop_order||rs.status::text||coalesce(rs.estimated_arrival_at::text,'-'), ',' ORDER BY rs.stop_order, rs.id) FROM public.route_stops rs WHERE rs.route_assignment_id=ra.id),'') x
  FROM public.route_assignments ra WHERE ra.planned_start_at > now() - interval '2 days') z`)).m;
const hay = async () => (await q(`SELECT proname n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND proname = ANY($1)`, [FN])).length;
const luces = async () => ((await uno(`SELECT count(*)::int n FROM information_schema.columns WHERE table_schema='public' AND table_name='app_settings' AND column_name IN ('operacion_nueva','asignacion_lista')`)).n === 2
  ? uno(`SELECT operacion_nueva, asignacion_lista FROM public.app_settings WHERE id='singleton'`) : null);
try {
  const enc = val('--encender'), apa = val('--apagar');
  if (enc.length || apa.length) {
    for (const [l, v] of [[enc, true], [apa, false]]) for (const k of l) { if (!COL[k]) throw new Error('no conozco la pantalla ' + k); await c.query(`UPDATE public.app_settings SET ${COL[k]} = $1 WHERE id='singleton'`, [v]); }
    console.log(prod ? 'PRODUCCIÓN' : 'dev', await luces());
  } else {
    console.log(`\n== ${devolver ? 'DEVOLVER' : 'APLICAR'} 0205 en ${prod ? 'PRODUCCIÓN' : 'dev'} ${aplicar ? '(DE VERDAD)' : '(en seco: se deshace)'} ==`);
    if (!devolver) t('están 0201 y 0204 (de ahí toma quién alcanza)', (await uno(`SELECT count(*)::int n FROM pg_proc WHERE proname IN ('driver_tomar_vuelta','route_sync_assigned')`)).n >= 2);
    if (mal) throw new Error('falta la base que necesita');
    const sql = readFileSync(new URL(devolver ? 'down_migrations/0205_operacion_nueva.down.sql' : 'supabase/migrations/0205_operacion_nueva.sql', RAIZ), 'utf8').replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');
    await c.query('BEGIN'); await c.query(`SET LOCAL lock_timeout = '5s'`);
    const a = await huella(); await c.query(sql); const n = await hay(), b = await huella();
    t(devolver ? 'no queda ninguna función' : `quedan las ${FN.length} funciones`, n === (devolver ? 0 : FN.length), String(n));
    t('las vueltas, paradas y conductores quedan idénticos', a === b);
    if (!devolver) {
      const l = await luces(); t('las dos pantallas existen', !!l); console.log('  · pantallas:', l);
      t('sin sesión nadie las puede llamar', (await uno(`SELECT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')) x FROM pg_proc p WHERE proname = ANY($1)`, [FN])).x === false);
      // Ensayo: un conductor de verdad abre la pantalla nueva; se deshace.
      const d = await q(`SELECT p.id, p.organization_id o FROM public.driver_profiles d JOIN public.profiles p ON p.id=d.profile_id WHERE p.deleted_at IS NULL AND p.organization_id IS NOT NULL LIMIT 12`);
      await c.query('SAVEPOINT e'); let bien = 0; const err = [];
      for (const x of d) { try { await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: x.id, role: 'authenticated' }), x.id]); await c.query('SET LOCAL ROLE authenticated'); const r = (await uno('SELECT public.driver_op_board() r')).r; if (r && Array.isArray(r.vueltas)) bien++; } catch (e) { err.push(e.message); } await c.query('ROLLBACK TO SAVEPOINT e'); }
      t(`ensayo: ${bien} de ${d.length} conductores abren su día sin error`, bien === d.length, err[0]);
    }
    const ok = aplicar && !mal; await c.query(ok ? 'COMMIT' : 'ROLLBACK'); console.log(ok ? '  → CONFIRMADO' : '  → deshecho');
    if (ok) await c.query(`NOTIFY pgrst, 'reload schema'`);
  }
} catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error('✗', e.message); mal++; } finally { await c.end(); }
process.exit(mal ? 1 : 0);
