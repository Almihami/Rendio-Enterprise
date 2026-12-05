// 0193 · Sorteo: el nombre del ganador a la vista de todos.
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0193.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0193.mjs --aplicar
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0193.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0193.mjs --produccion --aplicar
//
// 0193 solo reemplaza raffle_state(): no toca filas. Antes de aplicarla se guarda la
// definición que había (respaldo-raffle_state-<ambiente>-<fecha>.sql, junto a este
// script; el down de down_migrations/ hace lo mismo). Todo va en UNA transacción: se
// aplica, se comprueba y solo con --aplicar se confirma. En seco se deshace.
// En dev además se simula un ganador del 14 dentro de un SAVEPOINT que SIEMPRE se
// deshace (en producción no: el 14 ya está en juego).
import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';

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
  ssl: { rejectUnauthorized: false }, statement_timeout: 60000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
const amb = prod ? 'PRODUCCIÓN' : 'dev';
console.log(aplicar ? `\n== APLICANDO 0193 en ${amb} ==` : `\n== 0193 EN SECO contra ${amb} (se deshace) ==`);
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); };
const como = async (perfil) => {
  await q(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: perfil, role: 'authenticated' })]);
  await c.query('SET LOCAL ROLE authenticated');
};
const yo = async () => { await c.query('RESET ROLE'); await q(`SELECT set_config('request.jwt.claims', '', true)`); };

try {
  // Respaldo de lo que había.
  const [{ def }] = await q(`SELECT pg_get_functiondef('public.raffle_state()'::regprocedure) def`);
  const resp = new URL(`./respaldo-raffle_state-${prod ? 'produccion' : 'dev'}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.sql`, import.meta.url);
  writeFileSync(resp, def);
  console.log('  · respaldo de raffle_state():', resp.pathname);
  t('lo que había es la de 0189 (sin nombre) o ya la de 0193', /won_at/.test(def) ? true : !/'name'/.test(def));

  await c.query('BEGIN');
  await c.query(readFileSync(new URL('../supabase/migrations/0193_sorteo_nombre_del_ganador.sql', import.meta.url), 'utf8')
    .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, ''));

  console.log('\n1 · Lo que quedó');
  const o = (await q(`SELECT
      has_function_privilege('anon', 'public.raffle_state()', 'EXECUTE') anon_s,
      has_function_privilege('authenticated', 'public.raffle_state()', 'EXECUTE') auth_s,
      has_function_privilege('authenticated', 'public.raffle_claim(uuid)', 'EXECUTE') auth_c,
      pg_get_functiondef('public.raffle_state()'::regprocedure) def`))[0];
  t('la app la puede leer; un anónimo no', o.auth_s && o.auth_c && !o.anon_s);
  t('la función nueva trae el nombre y la hora', /'name'/.test(o.def) && /'won_at', p\.won_at/.test(o.def));
  t('no manda el día de salida ni el traslado', !/release_day|reservation_id/.test(o.def));

  console.log('\n2 · Lo que le contesta a un tripulante de verdad (solo lee)');
  const [uno] = await q(`SELECT p.id FROM public.profiles p JOIN public.auxiliar_profiles ap ON ap.profile_id = p.id
    WHERE p.role = 'auxiliar' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.created_at LIMIT 1`);
  await c.query('SAVEPOINT lee');
  await como(uno.id);
  const s = (await q(`SELECT public.raffle_state() s`))[0].s;
  await yo();
  await c.query('ROLLBACK TO SAVEPOINT lee');
  t('responde con los tres números', s && Array.isArray(s.codes) && s.codes.length === 3, JSON.stringify(s));
  const ganados = (s && s.codes || []).filter(x => x.won);
  t('los ganados (si hay) traen nombre; los vivos, solo el número',
    ganados.every(x => 'name' in x) && (s.codes || []).filter(x => !x.won).every(x => !('name' in x)));
  console.log(`  · números ganados hoy: ${ganados.length ? ganados.map(x => x.code).join(', ') : 'ninguno'}`);

  if (!prod) {
    console.log('\n3 · Simulacro en dev: Laura… gana el 14 (se deshace)');
    await c.query('SAVEPOINT simulacro');
    const [g] = await q(`SELECT p.id, p.full_name FROM public.profiles p JOIN public.auxiliar_profiles ap ON ap.profile_id = p.id
      WHERE p.role = 'auxiliar' AND p.deleted_at IS NULL AND p.id <> $1 AND nullif(btrim(p.full_name), '') IS NOT NULL
      ORDER BY p.created_at LIMIT 1`, [uno.id]);
    await q(`UPDATE public.raffle_prizes p SET winner_profile_id = $1, won_at = now(), won_via = 'simulacro'
      FROM public.raffles r WHERE r.id = p.raffle_id AND r.key = 'navidad-2026' AND p.code = '14' AND p.winner_profile_id IS NULL`, [g.id]);
    await como(uno.id);
    const s2 = (await q(`SELECT public.raffle_state() s`))[0].s;
    await yo();
    const c14 = s2.codes.find(x => x.code === '14');
    t(`a otro tripulante le llega «${g.full_name.trim()}» en el 14`, c14 && c14.won && c14.name === g.full_name.trim() && !!c14.won_at, JSON.stringify(c14));
    await c.query('ROLLBACK TO SAVEPOINT simulacro');
    const sigue = (await q(`SELECT p.winner_profile_id FROM public.raffle_prizes p JOIN public.raffles r ON r.id = p.raffle_id
      WHERE r.key = 'navidad-2026' AND p.code = '14' LIMIT 1`))[0];
    t('el simulacro se deshizo (el 14 sigue sin ganador)', !sigue || !sigue.winner_profile_id);
  }

  if (fallas.length || !aplicar) {
    await c.query('ROLLBACK');
    console.log(fallas.length ? `\nNO se aplicó: ${fallas.length} comprobación(es) fallaron.` : '\nEN SECO: todo bien, no se guardó (use --aplicar).');
  } else {
    await c.query('COMMIT');
    console.log(`\nGUARDADO en ${amb}.`);
  }
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  console.error('\nERROR, no se aplicó nada:', e.message);
  process.exitCode = 1;
} finally {
  await c.end();
}
if (fallas.length) process.exitCode = 1;
