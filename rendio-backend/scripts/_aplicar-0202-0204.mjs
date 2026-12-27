// 0202 + 0203 + 0204 · Subirlas a la base, o devolverlas, sin tocar una sola vuelta.
//
//   Solo mirar (sesión de SOLO LECTURA, sin candados): … --produccion --mirar
//   En seco (comprueba y deshace):   set -a && source .env.main && set +a && node scripts/_aplicar-0202-0204.mjs --produccion
//   De verdad (solo con su OK):      … --produccion --aplicar
//   Devolver (de verdad):            … --produccion --devolver --aplicar
//   Aquí, contra una foto:           PGLITE_PATH=… node scripts/_aplicar-0202-0204.mjs --local=<foto.json>  (hace los cuatro pasos)
//
// 1. Las funciones que hay deben ser las que se copiaron (o ya las nuevas): si no, NO sigue. Se guardan en un archivo.
// 2. 0203 va SOLA y espera máximo 2 s: driver_locations recibe el GPS de los que van manejando.
// 3. 0202 y 0204 van juntas; antes de confirmar se ENSAYA el reloj sobre las vueltas de verdad y se deshace:
//    si daría un error, o le quitaría el conductor a una vuelta del jefe, no se aplica nada.
// 4. Las vueltas, paradas y reservas deben quedar idénticas: ninguna de las tres cambia datos.
// Orden: primero la app (v315), después esto. La app nueva funciona con la base de hoy.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const AQUI = new URL('./', import.meta.url), RAIZ = new URL('../', import.meta.url);
const PROD = 'wvuurnfdrrdondrbbkhd', DEV = 'lxlphbafhtphulanhzlp';
const arg = process.argv.slice(2), foto = (arg.find((a) => a.startsWith('--local=')) || '').slice(8), prod = arg.includes('--produccion');
const lee = (p) => readFileSync(new URL(p, RAIZ), 'utf8');
const M = { 202: '0202_se_respeta_al_administrador', 203: '0203_gps_rapido', 204: '0204_no_alcanza_de_verdad' };
const NOMBRES = [...readdirSync(new URL('_base-0202/', AQUI)).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)), 'cadena_evaluar'].sort();
const limpia = (s) => s.replace(/\r/g, '').replace(/;\s*$/, '').trim();

export async function correr(c, { aplicar, devolver, amb, resp, mirar }) {
  const q = async (s, v) => (await c.query(s, v)).rows, uno = async (s, v) => (await q(s, v))[0];
  const fallas = []; const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); return ok; };
  const alto = () => { if (fallas.length) throw new Error('se detuvo: ' + fallas.join(' · ')); };
  console.log(`\n== ${devolver ? 'DEVOLVER' : 'APLICAR'} 0202–0204 en ${amb} ${aplicar ? '(DE VERDAD)' : '(en seco: se deshace)'} ==`);
  const defs = async () => Object.fromEntries((await q(`SELECT p.proname n, pg_get_functiondef(p.oid) d FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND p.proname = ANY($1)`, [NOMBRES])).map((r) => [r.n, r.d]));
  // La huella de la operación: si cambia una hora, un conductor, una parada o una reserva, cambia.
  const datos = async () => (await uno(`SELECT md5(coalesce(string_agg(x, '|' ORDER BY x), '')) m FROM (SELECT ra.id::text||ra.planned_start_at::text||coalesce(ra.driver_profile_id::text,'-')||ra.status::text||coalesce(ra.deadline_at::text,'-')
      ||coalesce((SELECT string_agg(rs.id::text||rs.stop_order||rs.status::text||coalesce(rs.estimated_arrival_at::text,'-'), ',' ORDER BY rs.stop_order, rs.id) FROM public.route_stops rs WHERE rs.route_assignment_id=ra.id),'') x
      FROM public.route_assignments ra WHERE ra.planned_start_at > now() - interval '12 hours') z`)).m;
  const hoy = await defs();
  t(`están las ${NOMBRES.length} funciones`, Object.keys(hoy).length === NOMBRES.length, NOMBRES.filter((n) => !hoy[n]).join()); alto();
  const nueva = (n) => /-- 0202|0202:|0202 |-- 0204|0204/.test(hoy[n]);
  if (!devolver) {
    const base = Object.fromEntries(NOMBRES.filter((n) => n !== 'cadena_evaluar').map((n) => [n, readFileSync(new URL(`_base-0202/${n}.sql`, AQUI), 'utf8')]));
    for (const n of NOMBRES) { if (n === 'cadena_evaluar') { const s = lee('supabase/migrations/0152_detector_cadena.sql'), i = s.indexOf('FUNCTION public.cadena_evaluar('), a = s.indexOf('$$', i) + 2; base[n] = s.slice(a, s.indexOf('$$', a)); }
      const igual = n === 'cadena_evaluar' ? hoy[n].includes(base[n].trim()) : limpia(hoy[n]) === limpia(base[n]); if (!igual && !nueva(n)) t(`${n} es la que se copió`, false, 'alguien la cambió después: mirarla antes'); }
    if (!fallas.length) t('todas son las que se copiaron (o ya las nuevas)', true); alto();
  }
  if (mirar) {
    const f = await datos(), g = (await q(`SELECT policyname p, qual FROM pg_policies WHERE tablename='driver_locations' AND cmd='SELECT' ORDER BY 1`)).map((x) => x.p + ': ' + x.qual.replace(/\s+/g, ' ').slice(0, 140));
    const cr = await uno(`SELECT schedule s FROM cron.job WHERE jobname='poll-flight-status'`), o = await uno(`SELECT current_setting('transaction_read_only') ro, (SELECT count(*) FROM public.route_assignments WHERE driver_profile_id IS NOT NULL AND (jefe_at IS NOT NULL OR NOT coalesce(auto_created,false)) AND planned_start_at > now() - interval '12 hours')::int n`);
    t('la sesión es de solo lectura', o.ro === 'on'); t('la huella de las vueltas se puede calcular', /^[0-9a-f]{32}$/.test(f)); t('Flightradar está cada 15 min, como se esperaba', cr && cr.s === '*/15 * * * *', cr && cr.s);
    const esp = /CREATE POLICY|ALTER POLICY/.test(lee(`supabase/migrations/${M[203]}.sql`)) && [...lee(`supabase/migrations/${M[203]}.sql`).matchAll(/ALTER POLICY\s+"?([\w ]+?)"?\s+ON/g)].map((x) => x[1]);
    if (esp) t('están los permisos del GPS que cambia 0203', esp.every((n) => g.some((x) => x.startsWith(n + ':'))), esp.join() + ' | ' + g.join(' || '));
    console.log(`  · ${o.n} vueltas del jefe con conductor en la ventana\n  → solo miró`); return { fallas, defs: hoy };
  }
  if (resp) { writeFileSync(resp, NOMBRES.map((n) => hoy[n].trimEnd() + ';').join('\n\n') + '\n'); console.log('  · respaldo:', resp); }

  // — 0203, sola y corta —
  const gps = async () => (await q(`SELECT policyname p, qual FROM pg_policies WHERE tablename='driver_locations' AND cmd='SELECT' ORDER BY 1`)).map((r) => /SELECT current_user_role\(\)|SELECT public\.current_user_role\(\)/i.test(r.qual)).join();
  const sql3 = lee(devolver ? `down_migrations/${M[203]}.down.sql` : `supabase/migrations/${M[203]}.sql`);
  let puesta = false;
  for (let i = 1; i <= 6 && !puesta; i++) {
    await c.query('BEGIN');
    try { await c.varias(sql3); const g = await gps(); t(`el permiso del GPS queda ${devolver ? 'como estaba' : 'nuevo'}`, devolver ? !/true/.test(g) : /^true(,true)+$/.test(g), g); await c.query(aplicar && !fallas.length ? 'COMMIT' : 'ROLLBACK'); puesta = true; }
    catch (e) { await c.query('ROLLBACK'); if (e.code !== '55P03') throw e; console.log(`  · alguien estaba leyendo el GPS, se suelta y se intenta otra vez (${i})`); await new Promise((r) => setTimeout(r, 3000)); }
  }
  t('0203 entró sin dejar GPS en fila', puesta); alto();

  // — 0202 y 0204, juntas —
  await c.query('BEGIN');
  try {
    await c.query(`SET LOCAL lock_timeout = '5s'`); const antes = await datos();
    for (const n of devolver ? [204, 202] : [202, 204]) await c.varias(lee(devolver ? `down_migrations/${M[n]}.down.sql` : `supabase/migrations/${M[n]}.sql`));
    t('las vueltas, paradas y conductores quedan idénticos', (await datos()) === antes);
    const hayReloj = await uno(`SELECT 1 x FROM pg_extension WHERE extname='pg_cron'`); if (!hayReloj) console.log('  · aquí no hay pg_cron: el paso de Flightradar solo se comprueba en la base de verdad');
    const cron = hayReloj ? await uno(`SELECT schedule s FROM cron.job WHERE jobname='poll-flight-status'`) : null; if (cron) t(`Flightradar pasa ${devolver ? 'cada 15' : 'cada 5'} min`, cron.s === (devolver ? '*/15 * * * *' : '*/5 * * * *'), cron.s);
    if (!devolver) {
      await c.query('SAVEPOINT ensayo');
      const con = () => q(`SELECT id::text||':'||driver_profile_id::text k FROM public.route_assignments WHERE driver_profile_id IS NOT NULL AND (jefe_at IS NOT NULL OR NOT coalesce(auto_created,false)) AND planned_start_at > now() - interval '12 hours'`).then((r) => r.map((x) => x.k));
      const a = await con(); const e = (await uno(`SELECT public.acomodar_eventualidades(now()) r`)).r; await c.query(`SELECT public.detect_late_bookings()`); await c.query(`SELECT public.flight_delay_alerts(now())`); await c.query(`SELECT public.handover_alerts(now())`); await c.query(`SELECT public.detect_route_chains()`);
      const b = new Set(await con()); t(`ensayo sobre las ${a.length} vueltas del jefe con conductor: ninguna lo pierde`, a.every((k) => b.has(k)), a.filter((k) => !b.has(k)).join()); t('ensayo sin errores', !(e && e.errores), JSON.stringify(e));
      await c.query('ROLLBACK TO SAVEPOINT ensayo'); t('el ensayo no dejó nada', (await datos()) === antes);
    }
    const ok = aplicar && !fallas.length; await c.query(ok ? 'COMMIT' : 'ROLLBACK'); console.log(ok ? '  → CONFIRMADO' : '  → deshecho');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); t('corre entera', false, e.message); }
  return { fallas, defs: await defs() };
}

if (foto) {
  // Los cuatro pasos aquí, sobre una foto de la operación (sin red).
  const { abrirBase, partir } = await import('./_pglite-local.mjs'); const { db } = await abrirBase({ hasta: 200, callado: true });
  const { out } = JSON.parse(readFileSync(foto)); await db.query(`SET session_replication_role = replica`); out.profiles.forEach((p, i) => { p.email = `p${i}@prueba.test`; });
  for (const [tb, rows] of Object.entries(out)) { if (!rows.length) continue; const cols = (await db.query(`select column_name c from information_schema.columns where table_schema='public' and table_name=$1 and is_generated='NEVER'`, [tb])).rows.map((r) => r.c).filter((x) => x in rows[0]); const L = cols.map((x) => `"${x}"`).join(','); await db.query(`delete from public.${tb}`); await db.query(`insert into public.${tb} (${L}) overriding system value select ${L} from json_populate_recordset(null::public.${tb}, $1::json)`, [JSON.stringify(rows)]); }
  await db.query(`SET session_replication_role = origin`);
  const sin = (s) => s.replace(/^\s*--.*$/gm, '').trim(); const c = { query: (s, v) => db.query(s, v), varias: async (s) => { for (const x of partir(s)) if (sin(x)) await db.query(x); } };
  const o = (d) => NOMBRES.map((n) => limpia(d[n])).join('\n'); let mal = 0; const paso = async (x) => { const r = await correr(c, { amb: 'la foto local', ...x }); mal += r.fallas.length; return o(r.defs); };
  const seco = await paso({}), si = await paso({ aplicar: true }), otra = await paso({ aplicar: true }), atras = await paso({ devolver: true, aplicar: true });
  const dice = (n, v) => { console.log(`${v ? '✓' : '✗'} ${n}`); if (!v) mal++; }; console.log(''); dice('en seco no deja nada', seco === atras); dice('aplicada, sí cambia', si !== seco); dice('aplicarla dos veces da lo mismo', si === otra); dice('devolver deja las funciones como estaban', atras === seco);
  process.exit(mal ? 1 : 0);
} else {
  const ref = process.env.SUPABASE_PROJECT_REF || '', esperado = prod ? PROD : DEV;
  if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) { console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} y se cargó otra base.`); process.exit(2); }
  const { default: pg } = await import('pg');
  const cl = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com', port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false }, statement_timeout: 60000 });
  await cl.connect(); const mirar = arg.includes('--mirar'); if (mirar) await cl.query('SET default_transaction_read_only = on');
  const c = { query: (s, v) => cl.query(s, v), varias: (s) => cl.query(s) };
  const resp = new URL(`./respaldo-0202-0204-${prod ? 'produccion' : 'dev'}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.sql`, AQUI).pathname;
  let r; try { r = await correr(c, { mirar, aplicar: !mirar && arg.includes('--aplicar'), devolver: arg.includes('--devolver'), amb: prod ? 'PRODUCCIÓN' : 'dev', resp }); } catch (e) { console.error('✗', e.message); r = { fallas: [e.message] }; } finally { await cl.end(); }
  process.exit(r.fallas.length ? 1 : 0);
}
