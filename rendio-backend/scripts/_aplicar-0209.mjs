// 0209 · Subirla o devolverla: en las llegadas, al tripulante no se le dice la hora en que sale el carro.
//
//   En seco (comprueba y deshace):  set -a && source .env.dev && set +a && node scripts/_aplicar-0209.mjs
//   De verdad:                      … --aplicar
//   Solo mirar:                     … --ver  (transacción de solo lectura)
//   Devolver:                       … --devolver --aplicar
//   Producción (solo con su OK):    con .env.main y --produccion
//
// No toca una sola vuelta: la huella de vueltas, paradas, conductores y carros debe quedar idéntica.
import { readFileSync } from 'node:fs';
const RAIZ = new URL('../', import.meta.url), PROD = 'wvuurnfdrrdondrbbkhd', DEV = 'lxlphbafhtphulanhzlp';
const arg = process.argv.slice(2), prod = arg.includes('--produccion'), aplicar = arg.includes('--aplicar'), devolver = arg.includes('--devolver'), ver = arg.includes('--ver');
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
const CAMBIAN = ['admin_manual_route_publish', 'admin_manual_route_set_times', 'admin_pasar_reserva', 'llegada_adelantar', 'reubicar_reserva', 'detect_trip_reminders', 'admin_route_set_delegated', 'driver_llegada_pasar'];
// En dev falta la 0200: esta función está en su versión anterior y la 0209 la deja como en producción.
const DEV_ATRAS = ['admin_manual_route_set_times'];
const lee = (f) => readFileSync(new URL(f, RAIZ), 'utf8').replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');
const UP = lee('supabase/migrations/0209_sin_estimado_al_tripulante.sql'), DOWN = lee('down_migrations/0209_sin_estimado_al_tripulante.down.sql');
// El cuerpo de una función tal como está escrito en el archivo, para saber si la base tiene esa versión.
const cuerpo = (sql, f) => { const a = sql.indexOf(`FUNCTION public.${f}(`), m = /AS (\$\w*\$)/.exec(sql.slice(a)), b = a + m.index + m[0].length; return sql.slice(b, sql.indexOf(m[1], b)); };
const limpio = (x) => String(x).replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();
const enBase = async (f) => (await uno(`SELECT prosrc s FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND proname=$1`, [f]))?.s;
try {
  console.log(`\n== ${devolver ? 'DEVOLVER' : 'APLICAR'} 0209 en ${prod ? 'PRODUCCIÓN' : 'dev'} ${ver ? '(solo mirar)' : aplicar ? '(DE VERDAD)' : '(en seco: se deshace)'} ==`);
  if (ver) await c.query('BEGIN READ ONLY');
  // Lo que se va a reemplazar tiene que ser lo que conocemos: si alguien lo cambió, no se pisa.
  const nueva = {}; for (const f of CAMBIAN) { const b = limpio(await enBase(f)); nueva[f] = b === limpio(cuerpo(UP, f)); const vieja = b === limpio(cuerpo(DOWN, f)), atras = !prod && DEV_ATRAS.includes(f) && !nueva[f] && !vieja;
    t(`${f}: ${nueva[f] ? 'ya tiene la 0209' : vieja ? 'la versión que se esperaba' : 'en dev está atrasada (falta la 0200)'}`, nueva[f] || vieja || atras, 'otra versión'); }
  if (mal) throw new Error('la base no está como se esperaba: no se toca');
  if (ver) { await c.query('ROLLBACK'); await c.end(); await testigo.end(); process.exit(0); }
  const permisos = async () => (await uno(`SELECT md5(string_agg(proname||coalesce(proacl::text,'-')||prosecdef::text||proowner::text||coalesce(proconfig::text,'-'), '|' ORDER BY proname)) m FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND proname=ANY($1)`, [CAMBIAN])).m;
  await c.query('BEGIN'); await c.query(`SET LOCAL lock_timeout = '5s'`); const p0 = await permisos();
  await c.query(devolver ? DOWN : UP);
  const quedo = []; for (const f of CAMBIAN) if (limpio(await enBase(f)) !== limpio(cuerpo(devolver ? DOWN : UP, f))) quedo.push(f);
  t('las 8 funciones quedaron en la versión pedida', !quedo.length, quedo.join(', '));
  t('mismos permisos y dueño que antes', p0 === await permisos());
  t('las vueltas, paradas, conductores y carros quedan como estaban', await igual());
  if (!devolver) {
    // Ensayo con una llegada de verdad: el recordatorio corre sin error y nada queda guardado.
    await c.query('SAVEPOINT e'); let e = ''; try { await c.query('SELECT public.detect_trip_reminders()'); } catch (x) { e = x.message; } await c.query('ROLLBACK TO SAVEPOINT e');
    t('ensayo (deshecho): los recordatorios corren sin error', !e, e);
    t('después del ensayo todo sigue como estaba', await igual());
  }
  const ok = aplicar && !mal; await c.query(ok ? 'COMMIT' : 'ROLLBACK'); console.log(ok ? '  → CONFIRMADO' : '  → deshecho');
  if (ok) await c.query(`NOTIFY pgrst, 'reload schema'`);
} catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error('✗', e.message); mal++; } finally { await c.end().catch(() => {}); await testigo.end().catch(() => {}); }
process.exit(mal ? 1 : 0);
