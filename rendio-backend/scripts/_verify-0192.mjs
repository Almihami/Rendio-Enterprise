// 0192 · PreRuta — verificación en la base LOCAL de PGlite (sin red: nunca toca dev ni producción).
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0192.mjs
//
// Necesita scripts/_pglite-local.mjs (llega con la rama de referidos, 0190). Arma la base con
// 0001–0191, aplica 0192 entera y prueba: la tabla y sus permisos, guardar una corrida, a quién y
// qué se avisa (y cuándo NO), «igual al borrador anterior», y el disparo apagado / sin secretos.
// Qué NO cubre: pg_cron corriendo de verdad, pg_net, el Vault real, la Edge Function ni las push.
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';

const { db } = await abrirBase({ hasta: 191, callado: true });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
let ok = 0; const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };
async function caso(titulo, fn) {
  console.log('\n' + titulo);
  await db.exec('BEGIN');
  try { await fn(); } catch (e) { t('el caso corre sin romperse', false, e.message); }
  finally { await db.exec('ROLLBACK'); await db.exec('RESET ROLE'); await q(`SELECT set_config('request.jwt.claims', '', false)`); }
}
const DIA = '2026-12-04';
const guardar = async (slot, estado, texto, resumen = { pedidos: 71, vueltas: 41, sinCarro: 6 }) =>
  (await one(`SELECT public.preruta_guardar($1::date, $2, $3, $4, $5::jsonb, $6::jsonb, NULL) x`, [DIA, slot, estado, texto, JSON.stringify({ vueltas: [] }), JSON.stringify(resumen)])).x;
const avisos = () => q(`SELECT title, body, url, dedupe_key, profile_id FROM public.notification_outbox WHERE dedupe_key LIKE 'preruta:%' ORDER BY created_at, id`);
// Los avisos de una misma transacción comparten created_at: se buscan por la hora de su llave.
const de = (av, slot) => av.filter((x) => x.dedupe_key.includes(':' + slot + ':'));

console.log('\n0 · Aplicar 0192');
try { const n = await aplicar(db, '0192_preruta.sql'); t(`0192 corre entera (${n} sentencias)`, true); }
catch (e) { t('0192 corre entera', false, e.message); console.log('\nNo se pudo aplicar.'); process.exit(1); }
try { await aplicar(db, '0192_preruta.sql'); t('se puede aplicar dos veces (idempotente)', true); } catch (e) { t('se puede aplicar dos veces (idempotente)', false, e.message); }

await caso('1 · La tabla y sus permisos', async () => {
  t('route_prerutas existe con RLS encendido', (await one(`SELECT relrowsecurity r FROM pg_class WHERE oid = 'public.route_prerutas'::regclass`)).r === true);
  t('solo hay política de lectura para jefes', JSON.stringify(await q(`SELECT policyname, cmd FROM pg_policies WHERE tablename = 'route_prerutas'`)) === JSON.stringify([{ policyname: 'route_prerutas_admin_read', cmd: 'SELECT' }]));
  await q(`INSERT INTO public.app_settings (id) VALUES ('singleton') ON CONFLICT (id) DO NOTHING`);
  t('preruta_activa nace apagada', (await one(`SELECT preruta_activa a FROM public.app_settings WHERE id = 'singleton'`)).a === false);
  const priv = await q(`SELECT grantee FROM information_schema.routine_privileges WHERE routine_schema = 'public' AND routine_name IN ('preruta_guardar', 'preruta_disparar') AND grantee IN ('anon', 'authenticated', 'PUBLIC')`);
  t('las dos funciones no las puede llamar un usuario de la app', priv.length === 0, priv);
  const jobs = await q(`SELECT jobname, schedule FROM cron.job WHERE jobname LIKE 'preruta-%' ORDER BY jobname`).catch(() => null);
  if (jobs) t('cuatro horas programadas: 00:45, 01:15, 02:00 y 04:00 UTC (7:45, 8:15, 9:00 y 11:00 p. m. de Bogotá)', JSON.stringify(jobs.map((j) => j.schedule)) === JSON.stringify(['45 0 * * *', '15 1 * * *', '0 2 * * *', '0 4 * * *']), jobs);
  else console.log('  · (el doble de cron de esta base no guarda los trabajos: se revisa en dev)');
});

await caso('2 · Guardar y avisar', async () => {
  const fx = await fixtures(db);
  const julian = await user(db, fx.org, 'admin', 'Julián de prueba');
  const cris = await user(db, fx.org, 'admin', 'Cris de prueba');
  await user(db, fx.org, 'driver', 'Conductor de prueba');
  const r1 = await guardar('19:45', 'ok', 'PreRuta A');
  t('la corrida de las 7:45 queda guardada con su organización', !!r1.id && r1.org === fx.org, r1);
  let av = await avisos();
  t('avisa a los dos jefes y a nadie más', av.length === 2 && av.every((a) => [julian, cris].includes(a.profile_id)), av.map((a) => a.profile_id));
  t('título: «🗺️ PreRuta de mañana · borrador de las 7:45 p. m.»', av.every((x) => x.title === '🗺️ PreRuta de mañana · borrador de las 7:45 p. m.'), av[0] && av[0].title);
  t('cuerpo: día, pedidos, vueltas, sin carro y que es un borrador', av[0] && av[0].body === 'vie 4 dic · 71 pedidos en 41 vueltas, 6 sin carro libre. Es un borrador con lo que hay hasta ahora: ábrelo para revisarlo o editarlo.', av[0] && av[0].body);
  t('abre Asignación › PreRuta de ese día', av[0] && av[0].url === '/#/rutas?preruta=2026-12-04', av[0] && av[0].url);
  const r2 = await guardar('20:15', 'ok', 'PreRuta A');
  av = await avisos();
  t('la de las 8:15 con el mismo texto avisa «Igual al borrador anterior»', r2.avisados === 2 && av.length === 4 && de(av, '20:15').length === 2 && de(av, '20:15').every((x) => /Igual al borrador anterior: no entró ni cambió ningún pedido\.$/.test(x.body)), de(av, '20:15').map((x) => x.body));
  const r3 = await guardar('21:00', 'ok', 'PreRuta B', { pedidos: 1, vueltas: 1, sinCarro: 0 });
  av = await avisos();
  t('la de las 9 con texto nuevo vuelve a decir que es un borrador, en singular y sin «sin carro»', r3.avisados === 2 && de(av, '21:00').every((x) => x.body === 'vie 4 dic · 1 pedido en 1 vuelta. Es un borrador con lo que hay hasta ahora: ábrelo para revisarlo o editarlo.'), de(av, '21:00').map((x) => x.body));
  const r4 = await guardar('21:00', 'ok', 'PreRuta C');
  t('la misma hora dos veces no repite el aviso (pero sí guarda la corrida)', r4.avisados === 0 && !!r4.id, r4);
  const r5 = await guardar('manual', 'ok', 'PreRuta D');
  t('una corrida a mano guarda y no avisa', r5.avisados === 0 && !!r5.id, r5);
  const r6 = await guardar('23:00', 'publicado', null);
  t('con el día ya publicado queda el rastro y no se avisa', r6.avisados === 0 && (await avisos()).length === 6, r6);
  const filas = await q(`SELECT slot, estado, texto IS NOT NULL con_texto FROM public.route_prerutas WHERE day = $1 ORDER BY created_at, id`, [DIA]);
  t('las seis corridas quedan guardadas (no se pisan)', filas.length === 6 && filas[5].estado === 'publicado' && filas[5].con_texto === false, filas);
  await q(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: julian, role: 'authenticated', user_role: 'admin' })]);
  await db.exec('SET ROLE authenticated');
  const veo = await q(`SELECT count(*)::int n FROM public.route_prerutas`).catch((e) => [{ n: 'error ' + e.message }]);
  t('un jefe de esa organización las puede leer', veo[0].n === 6, veo);
  const esc = await q(`INSERT INTO public.route_prerutas (day) VALUES ('2026-12-05') RETURNING id`).then(() => 'escribió', (e) => e.message);
  t('y no puede escribir en la tabla', esc !== 'escribió', esc);
});

await caso('3 · El disparo', async () => {
  await q(`INSERT INTO public.app_settings (id) VALUES ('singleton') ON CONFLICT (id) DO NOTHING`);
  t('apagado: no dispara', (await one(`SELECT public.preruta_disparar('19:45') x`)).x === 'apagado (app_settings.preruta_activa)');
  await q(`UPDATE public.app_settings SET preruta_activa = true WHERE id = 'singleton'`);
  const x = (await one(`SELECT public.preruta_disparar('19:45') x`)).x;
  t('encendido y sin secretos en el Vault: lo dice y no rompe', /faltan secretos en Vault|vault no disponible/.test(x), x);
});

console.log(`\n${ok} bien · ${fallas.length} mal`);
if (fallas.length) { console.log('MAL:\n  - ' + fallas.join('\n  - ')); process.exit(1); }
