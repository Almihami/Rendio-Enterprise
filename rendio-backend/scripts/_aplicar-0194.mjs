// 0194 · El sistema no deshace lo que arma el jefe.
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0194.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0194.mjs --aplicar
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0194.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0194.mjs --produccion --aplicar
//
// 0194 agrega dos columnas (jefe_at, jefe_by) y un disparador a route_assignments y
// reemplaza acomodar_eventualidades(). No cambia filas. Todo va en UNA transacción:
// se guarda la función que había (respaldo-acomodar-<ambiente>-<fecha>.sql, junto a
// este script), se ENSAYA el acomodo de antes y el nuevo sobre las vueltas de verdad
// (cada ensayo dentro de un SAVEPOINT que SIEMPRE se deshace: no mueve a nadie ni
// manda avisos), se comprueba, y solo con --aplicar se confirma. En seco se deshace.
// Si la función que hay no es la esperada (la de 0175) ni ya la de 0194, NO se aplica.
import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';

const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
const MD5_0175 = '4265410e5a1a90745d3eb497afe2e432';   // producción, 5-dic-2026
const ref = process.env.SUPABASE_PROJECT_REF || '';
const prod = process.argv.includes('--produccion');
const esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) {
  console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} (${esperado}) y se cargó ${ref || '(nada)'}.`);
  process.exit(2);
}
const aplicar = process.argv.includes('--aplicar');
const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com',
  port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres',
  ssl: { rejectUnauthorized: false }, statement_timeout: 120000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
const amb = prod ? 'PRODUCCIÓN' : 'dev';
console.log(aplicar ? `\n== APLICANDO 0194 en ${amb} ==` : `\n== 0194 EN SECO contra ${amb} (se deshace) ==`);
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); };
const hm = (x) => (x ? new Date(x).toLocaleString('en-GB', { timeZone: 'America/Bogota', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '--');

// Corre el acomodo dentro de un SAVEPOINT que se deshace y cuenta lo que HABRÍA hecho.
async function ensayo(nombre) {
  await c.query(`SAVEPOINT ${nombre}`);
  try {
    const t0 = (await q(`SELECT clock_timestamp() t`))[0].t;
    const r = (await q(`SELECT public.acomodar_eventualidades() r`))[0].r;
    const movidas = await q(`SELECT i.description, i.details->'reubicada'->>'kind' kind FROM public.incidents i
      WHERE i.created_at >= $1 AND i.category = 'flight_delay' AND i.details->>'kind' = 'flight_api' ORDER BY i.created_at`, [t0]);
    const avisos = await q(`SELECT title, count(*)::int n FROM public.notification_outbox WHERE created_at >= $1 GROUP BY title ORDER BY 2 DESC`, [t0]);
    return { r, movidas, avisos };
  } finally { await c.query(`ROLLBACK TO SAVEPOINT ${nombre}`); }
}

try {
  const [{ def, m }] = await q(`SELECT pg_get_functiondef('public.acomodar_eventualidades(timestamptz)'::regprocedure) def,
    md5(pg_get_functiondef('public.acomodar_eventualidades(timestamptz)'::regprocedure)) m`);
  const resp = new URL(`./respaldo-acomodar-${prod ? 'produccion' : 'dev'}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.sql`, import.meta.url);
  writeFileSync(resp, def);
  console.log('  · respaldo de acomodar_eventualidades():', resp.pathname);
  const ya = /-- 0194/.test(def);
  t(`la función que hay es la de 0175 (md5 ${MD5_0175.slice(0, 8)}…) o ya la de 0194`, m === MD5_0175 || ya, `md5 ${m}: es otra versión; no la piso sin mirarla`);
  if (fallas.length) throw new Error('la función del acomodo no es la esperada');

  await c.query('BEGIN');
  await c.query(`SET LOCAL lock_timeout = '8s'`);

  console.log('\n1 · Ensayo ANTES (lo que haría ahora mismo el acomodo que hay; se deshace)');
  const antes = await ensayo('antes');
  console.log('  ·', JSON.stringify(antes.r));
  antes.movidas.forEach((x) => console.log(`    - [${x.kind}] ${x.description}`));
  antes.avisos.forEach((x) => console.log(`    · aviso ×${x.n}: ${x.title}`));

  await c.query(readFileSync(new URL('../supabase/migrations/0194_el_sistema_no_deshace_al_jefe.sql', import.meta.url), 'utf8')
    .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, ''));

  console.log('\n2 · Lo que quedó');
  const o = (await q(`SELECT
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'route_assignments' AND column_name IN ('jefe_at', 'jefe_by')) cols,
      (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'trg_ra_marca_jefe' AND NOT tgisinternal) trg,
      has_function_privilege('authenticated', 'public.acomodar_eventualidades(timestamptz)', 'EXECUTE') auth_a,
      has_function_privilege('service_role', 'public.acomodar_eventualidades(timestamptz)', 'EXECUTE') srv_a,
      has_function_privilege('authenticated', 'public.ra_marca_jefe()', 'EXECUTE') auth_m,
      pg_get_functiondef('public.acomodar_eventualidades(timestamptz)'::regprocedure) def`))[0];
  t('route_assignments tiene jefe_at y jefe_by, y el disparador está', o.cols === 2 && o.trg === 1, JSON.stringify({ cols: o.cols, trg: o.trg }));
  t('el acomodo nuevo trae los cambios de 0194', (o.def.match(/-- 0194/g) || []).length >= 5 && /del_jefe/.test(o.def) && /no moví a nadie/.test(o.def));
  t('los permisos del acomodo no cambiaron (los usuarios no lo pueden llamar)', o.auth_a === false && o.auth_m === false, JSON.stringify({ auth_a: o.auth_a, srv_a: o.srv_a }));
  const cron = await q(`SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'acomodar-eventualidades'`).catch(() => []);
  t('el cron del acomodo sigue programado cada 5 min', cron.length === 1 && cron[0].active && cron[0].schedule === '*/5 * * * *', JSON.stringify(cron));

  console.log('\n3 · La marca del jefe (se deshace)');
  const [vuelta] = await q(`SELECT ra.id FROM public.route_assignments ra WHERE ra.status = 'planned' AND ra.planned_start_at > now() ORDER BY ra.planned_start_at LIMIT 1`);
  const [jefe] = await q(`SELECT p.id FROM public.profiles p WHERE p.role = 'admin' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.created_at LIMIT 1`);
  if (vuelta && jefe) {
    await c.query('SAVEPOINT marca');
    await q(`UPDATE public.route_assignments SET updated_at = updated_at WHERE id = $1`, [vuelta.id]);
    const sinSesion = (await q(`SELECT jefe_at FROM public.route_assignments WHERE id = $1`, [vuelta.id]))[0].jefe_at;
    await q(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: jefe.id, role: 'authenticated' })]);
    await q(`UPDATE public.route_assignments SET updated_at = updated_at WHERE id = $1`, [vuelta.id]);
    const conJefe = (await q(`SELECT jefe_at, jefe_by FROM public.route_assignments WHERE id = $1`, [vuelta.id]))[0];
    await q(`SELECT set_config('request.jwt.claims', '', true)`);
    await c.query('ROLLBACK TO SAVEPOINT marca');
    t('un guardado sin sesión (el sistema) no marca la vuelta', sinSesion === null, String(sinSesion));
    t('un guardado de un jefe sí la marca (jefe_at, jefe_by)', !!conJefe.jefe_at && conJefe.jefe_by === jefe.id, JSON.stringify(conJefe));
  } else console.log('  · no hay una vuelta futura o un jefe para probar la marca aquí (se probó en local)');

  console.log('\n4 · Ensayo DESPUÉS (lo que haría ahora mismo el acomodo nuevo; se deshace)');
  const despues = await ensayo('despues');
  console.log('  ·', JSON.stringify(despues.r));
  despues.movidas.forEach((x) => console.log(`    - [${x.kind}] ${x.description}`));
  despues.avisos.forEach((x) => console.log(`    · aviso ×${x.n}: ${x.title}`));
  t('el acomodo nuevo corre sin errores', despues.r && despues.r.errores === 0, JSON.stringify(despues.r));
  t('y no mueve a más gente que el de antes', despues.movidas.length <= antes.movidas.length, `${antes.movidas.length} → ${despues.movidas.length}`);
  const prot = (await q(`SELECT count(*) FILTER (WHERE NOT coalesce(ra.auto_created, false))::int del_jefe, count(*)::int todas
      FROM public.route_assignments ra WHERE ra.direction = 'airport_to_home' AND ra.status = 'planned' AND ra.planned_start_at > now() - interval '1 hour'`))[0];
  console.log(`  · llegadas sin arrancar: ${prot.todas}; quedan protegidas desde ya (las armó un jefe): ${prot.del_jefe}`);

  if (fallas.length || !aplicar) {
    await c.query('ROLLBACK');
    console.log(fallas.length ? `\nNO se aplicó: ${fallas.length} comprobación(es) fallaron.` : '\nEN SECO: todo bien, no se guardó (use --aplicar).');
  } else {
    await c.query('COMMIT');
    await c.query(`NOTIFY pgrst, 'reload schema'`).catch(() => {});
    console.log(`\nGUARDADO en ${amb} · ${hm(new Date())}.`);
  }
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  console.error('\nERROR, no se aplicó nada:', e.message);
  process.exitCode = 1;
} finally {
  await c.end();
}
if (fallas.length) process.exitCode = 1;
