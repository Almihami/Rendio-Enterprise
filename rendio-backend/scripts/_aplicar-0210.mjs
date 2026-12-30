// 0210 · Subirla o devolverla: la huella del día, para que Asignación se ponga al día sola.
//
//   En seco (comprueba y deshace):  set -a && source .env.dev && set +a && node scripts/_aplicar-0210.mjs
//   De verdad:                      … --aplicar          Solo mirar: … --ver (solo lectura)
//   Devolver:                       … --devolver --aplicar
//   Producción (solo con su OK):    con .env.main y --produccion
//
// Agrega UNA función que solo lee. No toca tablas, ni vueltas, ni las funciones que ya existen.
import { readFileSync } from 'node:fs';
const RAIZ = new URL('../', import.meta.url), PROD = 'wvuurnfdrrdondrbbkhd', DEV = 'lxlphbafhtphulanhzlp';
const arg = process.argv.slice(2), prod = arg.includes('--produccion'), aplicar = arg.includes('--aplicar'), devolver = arg.includes('--devolver'), ver = arg.includes('--ver');
const ref = process.env.SUPABASE_PROJECT_REF || '', esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) { console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} y se cargó otra base.`); process.exit(2); }
const { default: pg } = await import('pg');
const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com', port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false }, statement_timeout: 30000 });
await c.connect();
const uno = async (s, v) => (await c.query(s, v)).rows[0];
let mal = 0; const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) mal++; };
const lee = (f) => readFileSync(new URL(f, RAIZ), 'utf8').replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');
const UP = lee('supabase/migrations/0210_huella_del_dia.sql'), DOWN = lee('down_migrations/0210_huella_del_dia.down.sql');
const esta = async () => (await uno(`SELECT to_regprocedure('public.admin_dia_huella(date)') IS NOT NULL x`)).x;
// Todas las demás funciones, con su dueño y permisos: tienen que quedar idénticas.
const demas = async () => (await uno(`SELECT md5(string_agg(p.oid::text||md5(coalesce(p.prosrc,''))||coalesce(p.proacl::text,'-'), '|' ORDER BY p.oid)) m FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname <> 'admin_dia_huella'`)).m;
try {
  console.log(`\n== ${devolver ? 'DEVOLVER' : 'APLICAR'} 0210 en ${prod ? 'PRODUCCIÓN' : 'dev'} ${ver ? '(solo mirar)' : aplicar ? '(DE VERDAD)' : '(en seco: se deshace)'} ==`);
  await c.query(ver ? 'BEGIN READ ONLY' : 'BEGIN');
  console.log('  hoy la función', await esta() ? 'YA está' : 'no está');
  const cols = { route_assignments: 'direction planned_start_at driver_profile_id vehicle_id plan_car plan_vehicle_id pool para_tomar auto_created manual_day manual_note deadline_at delegated_at delegate_name delegate_phone organization_id', route_stops: 'reservation_id stop_order estimated_arrival_at guest_name guest_place guest_phone actual_arrival_at actual_dropoff_at', reservations: 'residence_id ground_ops reserve_place flight_code service_level', support_duty: 'band driver_profile_id day', route_published_days: 'organization_id day' };
  for (const [tb, l] of Object.entries(cols)) { const h = new Set((await c.query(`SELECT column_name x FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [tb])).rows.map((r) => r.x)), f = l.split(' ').filter((x) => !h.has(x)); t(`${tb}: tiene todo lo que lee`, !f.length, f.join(', ')); }
  if (mal) throw new Error('a la base le falta algo: no se toca');
  if (!ver) {
    const d0 = await demas(); await c.query(`SET LOCAL lock_timeout = '5s'`); await c.query(devolver ? DOWN : UP);
    t(devolver ? 'la función se fue' : 'la función quedó', await esta() === !devolver); t('las demás funciones quedan idénticas', d0 === await demas());
    if (!devolver) {
      const j = await uno(`SELECT id FROM public.profiles WHERE role='admin' AND organization_id IS NOT NULL ORDER BY created_at LIMIT 1`);
      const p = await uno(`SELECT has_function_privilege('anon','public.admin_dia_huella(date)','EXECUTE') a, has_function_privilege('authenticated','public.admin_dia_huella(date)','EXECUTE') b`);
      t('sin sesión nadie la puede llamar', !p.a && p.b); t('hay a quién contestarle', !!j);
    }
  }
  const ok = !ver && aplicar && !mal; await c.query(ok ? 'COMMIT' : 'ROLLBACK'); console.log(ok ? '  → CONFIRMADO' : ver ? '' : '  → deshecho');
  if (ok) await c.query(`NOTIFY pgrst, 'reload schema'`);
} catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error('✗', e.message); mal++; } finally { await c.end().catch(() => {}); }
process.exit(mal ? 1 : 0);
