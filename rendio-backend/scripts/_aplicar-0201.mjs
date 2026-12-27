// 0201 · Reparto en vivo: la foto, tomar/ofrecer vueltas, el rastro y las propuestas.
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0201.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0201.mjs --aplicar
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0201.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0201.mjs --produccion --aplicar
//
// 0201 es ADITIVA: tres ajustes nuevos en app_settings (el reparto en vivo y los cambios
// automáticos nacen APAGADOS), una columna (route_assignments.cedida_at), una tabla
// (route_driver_log) con su disparador, y funciones nuevas. No reemplaza ninguna función
// que ya exista ni cambia filas. Todo va en UNA transacción: se revisa que esté lo que
// necesita, se aplica, se comprueba, se ENSAYA la foto con los datos de ese ambiente y el
// motor de verdad (solo lectura: no asigna, no mueve, no avisa) y solo con --aplicar se
// confirma. En seco se deshace.
// Para devolverlo: down_migrations/0201_reparto_en_vivo.down.sql.
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const Reparto = createRequire(import.meta.url)(new URL('../supabase/functions/despacho-llegadas/reparto.js', import.meta.url).pathname);
const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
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
console.log(aplicar ? `\n== APLICANDO 0201 en ${amb} ==` : `\n== 0201 EN SECO contra ${amb} (se deshace) ==`);
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); };
const hm = (x) => (x ? new Date(x).toLocaleString('en-GB', { timeZone: 'America/Bogota', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '--');

// Lo que 0201 usa y debe estar ya en la base (si falta algo, no se aplica).
const NECESITA = ['current_user_role', 'current_user_org', 'my_driver_profile_id', 'short_name', 'hm_bog', 'admin_route_set_driver',
  'driver_take_route', 'trip_notify', 'trip_kick', 'ops_alert_recipients_of', 'conductores_del_turno', 'turno_de', 'flight_deplane_min',
  'tramo_km', 'set_updated_at', 'despacho_asignar', 'despacho_avisar', 'route_sync_assigned'];
const TABLAS = ['app_settings', 'route_assignments', 'route_stops', 'route_trip_legs', 'driver_locations', 'shifts', 'support_duty',
  'notification_outbox', 'route_published_days', 'arrival_dispatch_log'];
// función → quién la puede ejecutar desde la app (authenticated). Ninguna es de anon.
const NUEVAS = {
  'public.admin_reparto_foto()': true,
  'public.driver_reparto_foto()': true,
  'public.admin_reparto_aplicar(jsonb)': true,
  'public.driver_tomar_vuelta(uuid)': true,
  'public.driver_ceder_vuelta(uuid,boolean)': true,
  'public.reparto_foto_de(uuid,timestamptz)': false,
  'public.reparto_foto_servicio()': false,
  'public.reparto_mover(uuid,uuid,text)': false,
  'public.reparto_proponer(uuid,text,text,text)': false,
  'public.reparto_avisar(uuid,text,timestamptz,integer,text,text)': false,
  'public.reparto_tiempos(uuid)': false,
  'public.ra_log_conductor()': false,
};
const SOLO_SERVIDOR = ['public.reparto_foto_de(uuid,timestamptz)', 'public.reparto_foto_servicio()', 'public.reparto_mover(uuid,uuid,text)', 'public.reparto_proponer(uuid,text,text,text)', 'public.reparto_avisar(uuid,text,timestamptz,integer,text,text)'];

try {
  console.log('\n0 · Lo que necesita');
  const hay = (await q(`SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = ANY($1)`, [NECESITA])).map((r) => r.proname);
  const faltanF = NECESITA.filter((f) => !hay.includes(f));
  t('están las funciones que usa (0010–0200)', faltanF.length === 0, 'faltan: ' + faltanF.join(', '));
  const hayT = (await q(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1)`, [TABLAS])).map((r) => r.tablename);
  const faltanT = TABLAS.filter((x) => !hayT.includes(x));
  t('están las tablas que lee', faltanT.length === 0, 'faltan: ' + faltanT.join(', '));
  const antes = (await q(`SELECT count(*)::int n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = ANY($1)`,
    [Object.keys(NUEVAS).map((f) => f.replace(/^public\./, '').replace(/\(.*$/, ''))]))[0].n;
  console.log(`  · de las funciones de 0201 ya había ${antes} (0 = primera vez; más = se vuelve a aplicar, es idempotente)`);
  const ajustesAntes = (await q(`SELECT to_jsonb(s) j FROM public.app_settings s LIMIT 1`))[0];
  if (fallas.length) throw new Error('a la base le falta algo que 0201 necesita');

  await c.query('BEGIN');
  await c.query(`SET LOCAL lock_timeout = '8s'`);
  await c.query(readFileSync(new URL('../supabase/migrations/0201_reparto_en_vivo.sql', import.meta.url), 'utf8')
    .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, ''));

  console.log('\n1 · Lo que quedó');
  const s = (await q(`SELECT reparto_vivo, reparto_auto_cambios, reparto_conductor_toma, despacho_activo FROM public.app_settings LIMIT 1`))[0] || {};
  const eraNuevo = !(ajustesAntes && 'reparto_vivo' in ajustesAntes.j);
  t('los ajustes existen', 'reparto_vivo' in s && 'reparto_auto_cambios' in s && 'reparto_conductor_toma' in s, JSON.stringify(s));
  if (eraNuevo) t('nacen así: reparto en vivo APAGADO, cambios automáticos APAGADOS, tomar del compañero encendido',
    s.reparto_vivo === false && s.reparto_auto_cambios === false && s.reparto_conductor_toma === true, JSON.stringify(s));
  else t('los ajustes que ya había no cambiaron', s.reparto_vivo === ajustesAntes.j.reparto_vivo && s.reparto_auto_cambios === ajustesAntes.j.reparto_auto_cambios
    && s.reparto_conductor_toma === ajustesAntes.j.reparto_conductor_toma, JSON.stringify(s));
  const col = await q(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'route_assignments' AND column_name = 'cedida_at'`);
  t('route_assignments.cedida_at existe', col.length === 1);
  const tb = (await q(`SELECT c.relrowsecurity rls, (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'route_driver_log') pol,
      has_table_privilege('anon', 'public.route_driver_log', 'SELECT') anon_s,
      has_table_privilege('authenticated', 'public.route_driver_log', 'INSERT') auth_i
    FROM pg_class c WHERE c.oid = 'public.route_driver_log'::regclass`))[0];
  t('route_driver_log existe con RLS encendida y su política de lectura', tb && tb.rls === true && tb.pol >= 1, JSON.stringify(tb));
  const pols = await q(`SELECT cmd FROM pg_policies WHERE schemaname = 'public' AND tablename = 'route_driver_log'`);
  t('…y nadie escribe en ella desde la app (solo hay política de SELECT)', pols.every((p) => p.cmd === 'SELECT'), JSON.stringify(pols));
  const tg = await q(`SELECT tgenabled FROM pg_trigger WHERE tgrelid = 'public.route_assignments'::regclass AND tgname = 'trg_ra_log_conductor' AND NOT tgisinternal`);
  t('el disparador del rastro está puesto', tg.length === 1 && tg[0].tgenabled !== 'D');
  for (const [f, deApp] of Object.entries(NUEVAS)) {
    const p = (await q(`SELECT has_function_privilege('authenticated', $1, 'EXECUTE') auth, has_function_privilege('anon', $1, 'EXECUTE') anon,
        has_function_privilege('service_role', $1, 'EXECUTE') srv`, [f]))[0];
    const bien = p.anon === false && p.auth === deApp && (!SOLO_SERVIDOR.includes(f) || p.srv === true);
    t(`${f.replace('public.', '')}: ${deApp ? 'la app sí' : 'la app no'}, anon no${SOLO_SERVIDOR.includes(f) ? ', servidor sí' : ''}`, bien, JSON.stringify(p));
  }
  const viejas = (await q(`SELECT count(*)::int n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('despacho_estado', 'despacho_asignar', 'despacho_avisar', 'admin_route_set_driver', 'driver_take_route')`))[0].n;
  t('el reparto de antes sigue entero (no se reemplazó nada)', viejas >= 5, String(viejas));

  console.log('\n2 · Ensayo con los datos de aquí (solo lectura: no asigna ni avisa)');
  const orgs = await q(`SELECT o.id, (SELECT count(*)::int FROM public.route_assignments ra WHERE ra.organization_id = o.id AND ra.planned_start_at > now() - interval '4 hours' AND ra.planned_start_at < now() + interval '4 hours') n
                          FROM public.organizations o ORDER BY 2 DESC LIMIT 3`);
  for (const o of orgs) {
    const t0 = Date.now();
    const foto = (await q(`SELECT public.reparto_foto_de($1::uuid, now()) f`, [o.id]))[0].f;
    const msFoto = Date.now() - t0;
    let plan = null, error = null;
    try { plan = Reparto.planear(foto); } catch (e) { error = e.message; }
    t(`la foto se arma (${msFoto} ms) y el motor la lee: ${(foto.conductores || []).length} conductores, ${(foto.vueltas || []).length} vueltas de −4 h a +4 h`,
      !!foto && Array.isArray(foto.conductores) && Array.isArray(foto.vueltas) && !!plan, error || '');
    t('…en menos de 3 s (se pide cada minuto)', msFoto < 3000, msFoto + ' ms');
    if (plan) {
      console.log(`  · medido: ${foto.medido ? foto.medido.viajes : 0} viajes en ${foto.medido ? foto.medido.conjuntos : 0} conjuntos · modo ${JSON.stringify(foto.modo)}`);
      plan.conductores.slice(0, 8).forEach((x, i) => console.log(`    ${i + 1}. ${x.corto} — ${x.texto} — JMC ${x.jmcHora}`));
      console.log(`  · en las próximas 3 h: ${plan.vueltas.length} vueltas por hacer, ${plan.sinConductor.length} sin conductor, ${plan.riesgos.length} en riesgo, ${plan.propuestas.length} propuesta(s)`);
      plan.propuestas.slice(0, 5).forEach((p) => console.log(`    → ${p.titulo} (${p.resumen}): ${p.cambios.map((k) => k.porque).join(' ')}`));
      const d = Reparto.despachar(foto);
      console.log(`  · el servidor, si estuviera encendido: asignaría ${d.asignar.length}, avisaría ${d.avisos.length}, propondría ${d.propuestas.length}`);
    }
  }
  const srv = (await q(`SELECT public.reparto_foto_servicio() r`))[0].r;
  t('reparto_foto_servicio responde y, apagado, no manda fotos', srv && typeof srv.vivo === 'boolean' && (srv.vivo || (srv.fotos || []).length === 0), JSON.stringify({ vivo: srv && srv.vivo, fotos: srv && (srv.fotos || []).length }));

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
