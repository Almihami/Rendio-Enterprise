// 0193 · Sorteo: el nombre del ganador a la vista de todos — verificación en la base LOCAL (PGlite).
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0193-pglite.mjs
//
// Arma la base en memoria con las migraciones 0001–0192 del repo (_pglite-local.mjs), mira cómo
// responde raffle_state() ANTES, aplica 0193, lo vuelve a mirar y prueba el down. Tripulantes
// FICTICIOS; no abre ninguna conexión de red: nunca toca dev ni producción.
// Qué NO cubre: PostgREST, el JWT real de Supabase, pg_cron ni las push.
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DOWN = path.join(AQUI, '..', 'down_migrations', '0193_sorteo_nombre_del_ganador.down.sql');
const { db, informe } = await abrirBase({ hasta: 192 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };
// jsonb reordena las llaves: se compara con las llaves ordenadas.
const firme = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x);
const eq = (n, a, b) => t(n, firme(a) === firme(b), `salió ${JSON.stringify(a)}, se esperaba ${JSON.stringify(b)}`);

const como = async (perfil) => {
  await q(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: perfil, role: 'authenticated' })]);
  await db.exec('SET ROLE authenticated');
};
const yo = async () => { await db.exec('RESET ROLE'); await q(`SELECT set_config('request.jwt.claims', '', false)`); };
async function caso(titulo, fn) {
  console.log('\n' + titulo);
  await db.exec('BEGIN');
  try { await fn(); }
  catch (e) { t('el caso corre sin romperse', false, e.message); }
  finally { await db.exec('ROLLBACK'); await yo(); }
}

// Un mundo: organización con su sorteo (14/77/00), Laura Gómez (ganó el 14) y su vecina.
async function mundo({ nombreGanadora } = {}) {
  const fx = await fixtures(db, { auxName: nombreGanadora === undefined ? 'Laura Gómez' : nombreGanadora });
  const rf = (await one(`INSERT INTO public.raffles (organization_id, key, title, starts_on, ends_on)
    VALUES ($1, 'navidad-2026', 'Sorteo de Navidad', DATE '2026-12-01', DATE '2026-12-31') RETURNING id`, [fx.org])).id;
  await q(`INSERT INTO public.raffle_prizes (raffle_id, code, position, release_day) VALUES
    ($1, '14', 1, DATE '2026-12-05'), ($1, '77', 2, DATE '2026-12-20'), ($1, '00', 3, DATE '2026-12-31')`, [rf]);
  await q(`UPDATE public.raffle_prizes SET winner_profile_id = $2, winner_sector = 'Rionegro', won_at = '2026-12-05 07:12:00-05', won_via = 'estado'
           WHERE raffle_id = $1 AND code = '14'`, [rf, fx.auxUser]);
  return { ...fx, rf };
}
const estado = async (perfil) => { await como(perfil); const r = (await one(`SELECT public.raffle_state() AS s`)).s; await yo(); return r; };

// ── Antes de 0193 ────────────────────────────────────────────────────────────
await caso('1 · Antes de 0193: raffle_state no dice quién ganó', async () => {
  const fx = await mundo();
  const s = await estado(fx.vecinoUser);
  eq('el 14 sale ganado', s.codes[0], { code: '14', won: true });
  t('no trae nombre', !JSON.stringify(s).includes('Laura'));
});

// ── Aplicar ──────────────────────────────────────────────────────────────────
console.log('\n2 · Aplicar 0193');
try { const n = await aplicar(db, '0193_sorteo_nombre_del_ganador.sql'); t(`0193 corre entera (${n} sentencias)`, true); }
catch (e) { t('0193 corre entera', false, e.message); console.log('\nNo se pudo aplicar.'); process.exit(1); }
try { await aplicar(db, '0193_sorteo_nombre_del_ganador.sql'); t('se puede aplicar dos veces', true); }
catch (e) { t('se puede aplicar dos veces', false, e.message); }
t('las migraciones de antes cargaron (solo fallan las de auth/pgcrypto, como siempre)',
  informe.fallas.every((f) => /pgcrypto|auth\.(refresh_tokens|sessions)/.test(f.error + f.sql)), informe.fallas);

await caso('3 · Después: a la vecina le llega el nombre completo de quien ganó el 14', async () => {
  const fx = await mundo();
  const s = await estado(fx.vecinoUser);
  eq('el 14: ganado, con nombre y hora', { ...s.codes[0], won_at: !!s.codes[0].won_at }, { code: '14', won: true, name: 'Laura Gómez', won_at: true });
  eq('el 77 y el 00 siguen solo con su número', [s.codes[1], s.codes[2]], [{ code: '77', won: false }, { code: '00', won: false }]);
  eq('a ella no le dice que ganó', s.mine, null);
  t('no manda el día de salida, el traslado ni el sector', !/release_day|reservation|sector|Rionegro|2026-12-20/.test(JSON.stringify(s)), s);
});

await caso('4 · A la ganadora: su «mine» y su nombre en la lista', async () => {
  const fx = await mundo();
  const s = await estado(fx.auxUser);
  eq('mine = el 14', s.mine && s.mine.code, '14');
  eq('su nombre en el 14', s.codes[0].name, 'Laura Gómez');
});

await caso('5 · raffle_claim devuelve lo mismo (con el nombre)', async () => {
  const fx = await mundo();
  await como(fx.vecinoUser);
  const s = (await one(`SELECT public.raffle_claim(gen_random_uuid()) AS s`)).s;
  await yo();
  eq('nombre en el 14', s.codes[0].name, 'Laura Gómez');
});

await caso('6 · Nombre vacío o con espacios → name null (la app no inventa)', async () => {
  const fx = await mundo({ nombreGanadora: '   ' });
  const s = await estado(fx.vecinoUser);
  eq('name null', s.codes[0].name, null);
  eq('sigue ganado', s.codes[0].won, true);
});

await caso('7 · Sin sesión, nada (igual que antes)', async () => {
  await mundo();
  eq('sin sesión → null', (await one(`SELECT public.raffle_state() AS s`)).s, null);
});

await caso('8 · Otra organización no ve el nombre', async () => {
  const fx = await mundo();
  const otra = (await one(`INSERT INTO public.organizations (name, slug) VALUES ('Otra', 'otra-' || substr(md5(random()::text), 1, 6)) RETURNING id`)).id;
  const ajeno = await user(db, otra, 'auxiliar', 'Persona de otra empresa');
  const s = await estado(ajeno);
  t('sin sorteo en su organización → null', s === null, s);
  t('fx usado', !!fx.rf);
});

// ── Down ─────────────────────────────────────────────────────────────────────
console.log('\n9 · Down de 0193');
try { await aplicar(db, DOWN); t('el down corre', true); } catch (e) { t('el down corre', false, e.message); }
await caso('10 · Después del down: otra vez sin nombre', async () => {
  const fx = await mundo();
  const s = await estado(fx.vecinoUser);
  eq('el 14 como en 0189', s.codes[0], { code: '14', won: true });
});

console.log(`\n${ok} bien, ${fallas.length} mal${fallas.length ? ': ' + fallas.join(' · ') : ''}`);
process.exit(fallas.length ? 1 : 0);
