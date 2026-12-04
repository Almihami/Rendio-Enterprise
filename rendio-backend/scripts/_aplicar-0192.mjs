// 0192 · PreRuta (el borrador de la ruta de mañana, hecho solo).
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0192.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0192.mjs --aplicar
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0192.mjs --produccion [--aplicar]
//
//   Después de desplegar la función `preruta`:
//     … node scripts/_aplicar-0192.mjs [--produccion] --encender [--aplicar]
//       (crea el secreto `preruta_url` en el Vault si falta y pone preruta_activa = true)
//     … node scripts/_aplicar-0192.mjs [--produccion] --apagar --aplicar
//
// Todo va en UNA transacción: se aplica 0192, se comprueba y, solo si todo está bien
// y se pidió --aplicar, se confirma. En seco se deshace. La prueba de guardar una
// corrida va en un SAVEPOINT que SIEMPRE se deshace (no deja fila ni avisos).
import pg from 'pg';
import { readFileSync } from 'node:fs';

const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
const ref = process.env.SUPABASE_PROJECT_REF || '';
const prod = process.argv.includes('--produccion');
const esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) {
  console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} (${esperado}) y se cargó ${ref || '(nada)'}.` + (prod ? '' : ' Para producción: --produccion con .env.main.'));
  process.exit(2);
}
const aplicar = process.argv.includes('--aplicar'), encender = process.argv.includes('--encender'), apagar = process.argv.includes('--apagar');
const amb = prod ? 'PRODUCCIÓN' : 'dev';
const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com',
  port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false }, statement_timeout: 120000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
const fallas = [];
const t = (n, cond, d = '') => { if (!cond) fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

try {
  await c.query('BEGIN');
  console.log(`\n${amb} · 0192 ${aplicar ? '(DE VERDAD)' : '(en seco)'}`);
  await c.query(readFileSync(new URL('../supabase/migrations/0192_preruta.sql', import.meta.url), 'utf8').replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, ''));
  t('la migración corre entera', true);

  t('tabla route_prerutas con RLS', ((await q(`select relrowsecurity r from pg_class where oid = 'public.route_prerutas'::regclass`))[0] || {}).r === true);
  const fn = await q(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('preruta_guardar', 'preruta_disparar') order by 1`);
  t('funciones preruta_disparar y preruta_guardar', fn.map((x) => x.proname).join() === 'preruta_disparar,preruta_guardar', fn);
  const jobs = await q(`select jobname, schedule, active from cron.job where jobname like 'preruta-%' order by jobname`);
  t('cuatro horas en el cron: 7:45, 8:15, 9:00 y 11:00 p. m. de Bogotá', jobs.map((j) => j.schedule).join(' | ') === '45 0 * * * | 15 1 * * * | 0 2 * * * | 0 4 * * *' && jobs.every((j) => j.active), jobs);
  const jefes = await q(`select p.full_name from profiles o, lateral public.ops_alert_recipients_of(o.organization_id) j join profiles p on p.id = j.profile_id where o.role = 'admin' and o.deleted_at is null group by p.full_name order by 1`);
  console.log('    reciben el aviso:', jefes.map((x) => x.full_name).join(', ') || '(nadie)');
  t('hay al menos un jefe que recibe el aviso', jefes.length > 0);

  // Guardar una corrida de mentira (a mano: no avisa) y deshacerla.
  await c.query('SAVEPOINT prueba');
  const antes = (await q(`select count(*)::int n from notification_outbox`))[0].n;
  const g = (await q(`select public.preruta_guardar((now() at time zone 'America/Bogota')::date + 1, 'manual', 'ok', 'prueba', '{}'::jsonb, '{"pedidos":1,"vueltas":1}'::jsonb, null) x`))[0].x;
  const fila = (await q(`select estado, slot, organization_id from route_prerutas where id = $1`, [g.id]))[0];
  t('preruta_guardar guarda la corrida con su organización', !!fila && fila.estado === 'ok' && !!fila.organization_id, { g, fila });
  t('una corrida a mano no avisa a nadie', g.avisados === 0 && (await q(`select count(*)::int n from notification_outbox`))[0].n === antes, g);
  const g2 = (await q(`select public.preruta_guardar((now() at time zone 'America/Bogota')::date + 1, '19:45', 'ok', 'prueba', '{}'::jsonb, '{"pedidos":71,"vueltas":41,"sinCarro":6}'::jsonb, null) x`))[0].x;
  const av = await q(`select title, body, url from notification_outbox where dedupe_key like 'preruta:%' order by id limit 1`);
  t(`una corrida programada avisa a los jefes (${g2.avisados})`, g2.avisados === jefes.length && av.length === 1, { g2, av });
  if (av[0]) console.log('    aviso:', av[0].title, '|', av[0].body, '|', av[0].url);
  await c.query('ROLLBACK TO SAVEPOINT prueba');
  t('la prueba no dejó nada', (await q(`select count(*)::int n from route_prerutas where texto = 'prueba'`))[0].n === 0 && (await q(`select count(*)::int n from notification_outbox`))[0].n === antes);

  // El interruptor y los secretos.
  const sec = await q(`select name from vault.decrypted_secrets where name in ('preruta_url', 'service_role_key') order by 1`).catch((e) => [{ name: 'error: ' + e.message }]);
  console.log('    secretos en el Vault:', sec.map((x) => x.name).join(', ') || '(ninguno)');
  if (encender) {
    if (!sec.some((x) => x.name === 'preruta_url')) {
      await q(`select vault.create_secret($1, 'preruta_url')`, [`https://${ref}.supabase.co/functions/v1/preruta`]);
      console.log('    + secreto preruta_url creado');
    }
    t('está la llave de servicio en el Vault (la misma del reparto de llegadas)', sec.some((x) => x.name === 'service_role_key'), sec);
    await q(`update app_settings set preruta_activa = true where id = 'singleton'`);
  }
  if (apagar) await q(`update app_settings set preruta_activa = false where id = 'singleton'`);
  const act = (await q(`select preruta_activa a from app_settings where id = 'singleton'`))[0].a;
  console.log('    preruta_activa =', act);
  if (encender) t('quedó encendida', act === true);

  const fin = aplicar && !fallas.length ? 'COMMIT' : 'ROLLBACK';
  await c.query(fin);
  console.log(fallas.length ? `\n✗ ${fallas.length} comprobación(es) fallaron: no se guardó nada.\n  - ${fallas.join('\n  - ')}`
    : `\n✓ Todo bien. ${fin === 'COMMIT' ? 'APLICADA en ' + amb + '.' : 'En seco: se deshizo (usa --aplicar).'}`);
  if (fallas.length) process.exitCode = 1;
} catch (e) {
  try { await c.query('ROLLBACK'); } catch (_) { /* */ }
  console.error('\n✗ FALLÓ, no se guardó nada:', e.message);
  process.exitCode = 1;
} finally { await c.end(); }
