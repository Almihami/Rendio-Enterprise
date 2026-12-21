// 0200 · «Cambiar hora» de una salida: el orden es el de las horas y avisa quién llega tarde.
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0200.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0200.mjs --aplicar
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0200.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0200.mjs --produccion --aplicar
//
// 0200 reemplaza UNA función, admin_manual_route_set_times(), con la misma firma. No cambia
// filas ni tablas. Todo va en UNA transacción: se guarda la función que había
// (respaldo-set-times-<ambiente>-<fecha>.sql, junto a este script), se aplica la migración
// (que trae su propia guardia de md5), se comprueba, se ENSAYA la función nueva sobre una vuelta
// de verdad dentro de un SAVEPOINT que SIEMPRE se deshace (no mueve a nadie ni manda avisos que
// queden), y solo con --aplicar se confirma. En seco se deshace.
// Si la función que hay no es la esperada (la de 0171, md5 de prosrc c30655c8…) ni ya la de 0200,
// NO se aplica. Para devolverlo: down_migrations/0200_orden_por_hora.down.sql.
import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';

const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
const MD5_0171 = 'c30655c80e93908dbbc0af5c3e913c74';   // producción, 21-dic-2026 (md5 de prosrc)
const FIRMA = 'public.admin_manual_route_set_times(uuid,jsonb,timestamptz,timestamptz)';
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
console.log(aplicar ? `\n== APLICANDO 0200 en ${amb} ==` : `\n== 0200 EN SECO contra ${amb} (se deshace) ==`);
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); };
const hm = (x) => (x ? new Date(x).toLocaleString('en-GB', { timeZone: 'America/Bogota', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '--');
const huella = (src) => q(`SELECT md5(replace($1::text, E'\\r', '')) m`, [src]).then((r) => r[0].m);

try {
  const filas = await q(`SELECT pg_get_functiondef(p.oid) def, p.prosrc src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                          WHERE n.nspname = 'public' AND p.proname = 'admin_manual_route_set_times'`);
  t('hay una sola admin_manual_route_set_times', filas.length === 1, `hay ${filas.length}`);
  if (fallas.length) throw new Error('no hay una sola función');
  const { def, src } = filas[0];
  const resp = new URL(`./respaldo-set-times-${prod ? 'produccion' : 'dev'}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.sql`, import.meta.url);
  writeFileSync(resp, def);
  console.log('  · respaldo de admin_manual_route_set_times():', resp.pathname);
  const m = await huella(src);
  const ya = /0200/.test(src);
  t(`la función que hay es la de 0171 (md5 ${MD5_0171.slice(0, 8)}…) o ya la de 0200`, m === MD5_0171 || ya, `md5 ${m}: es otra versión; no la piso sin mirarla`);
  if (fallas.length) throw new Error('la función no es la esperada');

  await c.query('BEGIN');
  await c.query(`SET LOCAL lock_timeout = '8s'`);

  await c.query(readFileSync(new URL('../supabase/migrations/0200_orden_por_hora.sql', import.meta.url), 'utf8')
    .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, ''));

  console.log('\n1 · Lo que quedó');
  const o = (await q(`SELECT
      (SELECT count(*)::int FROM pg_proc WHERE proname = 'admin_manual_route_set_times' AND pronamespace = 'public'::regnamespace) n,
      has_function_privilege('authenticated', '${FIRMA}', 'EXECUTE') auth_f,
      has_function_privilege('anon', '${FIRMA}', 'EXECUTE') anon_f,
      has_function_privilege('authenticated', 'public.reub_leg(uuid,double precision,double precision,boolean,uuid,double precision,double precision,boolean)', 'EXECUTE') auth_leg,
      pg_get_functiondef('${FIRMA}'::regprocedure) def`))[0];
  t('sigue habiendo una sola set_times (sin sobrecarga)', o.n === 1, String(o.n));
  t('trae los cambios de 0200', (o.def.match(/0200/g) || []).length >= 3 && /'tarde'/.test(o.def) && /v_reordenada/.test(o.def));
  t('los permisos no cambiaron: authenticated sí, anon no', o.auth_f === true && o.anon_f === false, JSON.stringify({ auth: o.auth_f, anon: o.anon_f }));
  t('reub_leg sigue cerrada a la app', o.auth_leg === false);

  console.log('\n2 · Ensayo sobre una vuelta de verdad (se deshace)');
  const [vuelta] = await q(`SELECT ra.id, ra.organization_id org FROM public.route_assignments ra
      WHERE ra.direction = 'home_to_airport' AND ra.pool AND ra.status IN ('draft', 'planned') AND ra.planned_start_at > now()
        AND NOT EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.status <> 'pending')
        AND EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.estimated_arrival_at IS NOT NULL)
      ORDER BY ra.planned_start_at LIMIT 1`);
  const [jefe] = vuelta ? await q(`SELECT p.id FROM public.profiles p WHERE p.role = 'admin' AND p.organization_id = $1 AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.created_at LIMIT 1`, [vuelta.org]) : [];
  if (vuelta && jefe) {
    const [ult] = await q(`SELECT rs.id, rs.estimated_arrival_at at FROM public.route_stops rs WHERE rs.route_assignment_id = $1 AND rs.estimated_arrival_at IS NOT NULL ORDER BY rs.estimated_arrival_at DESC, rs.stop_order DESC LIMIT 1`, [vuelta.id]);
    await c.query('SAVEPOINT ensayo');
    try {
      await q(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: jefe.id, role: 'authenticated' })]);
      // Un minuto más tarde la última recogida: no cambia el orden, solo prueba la respuesta nueva.
      const r = (await q(`SELECT public.admin_manual_route_set_times($1::uuid, $2::jsonb, NULL, NULL) r`,
        [vuelta.id, JSON.stringify([{ stop_id: ult.id, at: new Date(new Date(ult.at).getTime() + 60000).toISOString() }])]))[0].r;
      console.log('  · respuesta:', JSON.stringify({ llegada: hm(r.llegada), orden: (r.orden || []).length + ' paradas', tarde: (r.tarde || []).map((x) => `${x.nombre} ${x.holgura_min} min`) }));
      t('la respuesta trae orden, llegada y tarde', Array.isArray(r.orden) && r.orden.length >= 1 && 'llegada' in r && Array.isArray(r.tarde), JSON.stringify(Object.keys(r)));
      t('conserva lo de antes (id, start, deadline, notified, driver_notified)', ['id', 'start', 'deadline', 'notified', 'driver_notified'].every((k) => k in r));
    } finally {
      await c.query('ROLLBACK TO SAVEPOINT ensayo');
      await q(`SELECT set_config('request.jwt.claims', '', true)`);
    }
  } else console.log('  · no hay una salida futura sin arrancar con horas, o un jefe de su organización, para ensayar aquí (se probó en local con PGlite)');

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
