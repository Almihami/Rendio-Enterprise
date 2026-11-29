// Prueba LOCAL de 0183 (encuesta de opinión) en un Postgres en memoria (PGlite):
// no toca dev ni prod. Usa el mismo esquema mínimo de la prueba de 0181, corre
// la migración dos veces (es idempotente), recorre lo que hace el tripulante y
// lo que ve el jefe, y al final corre el down.
// Uso: node _verify-0183-pglite.mjs <carpeta con node_modules/@electric-sql/pglite>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const mods = process.argv[2];
if (!mods) { console.error('Falta la carpeta que tiene node_modules/@electric-sql/pglite'); process.exit(2); }
const { PGlite } = await import(pathToFileURL(join(mods, 'node_modules/@electric-sql/pglite/dist/index.js')).href);
const here = fileURLToPath(new URL('../', import.meta.url));
const UP = readFileSync(join(here, 'supabase/migrations/0183_encuesta_de_opinion.sql'), 'utf8');
const DOWN = readFileSync(join(here, 'down_migrations/0183_encuesta_de_opinion.down.sql'), 'utf8');
const ESQUEMA = readFileSync(join(here, 'scripts/_verify-0181-pglite.mjs'), 'utf8').match(/const ESQUEMA = `([\s\S]*?)`;/)[1];

const db = new PGlite();
let ok = 0, mal = 0;
const check = (c, t, d) => { c ? ok++ : mal++; console.log((c ? '  ✓ ' : '  ✗ ') + t + (!c && d !== undefined ? ' → ' + JSON.stringify(d) : '')); };
const q = async (s, v) => (await db.query(s, v)).rows;
const one = async (s, v) => { const r = await q(s, v); return r[0] ? Object.values(r[0])[0] : undefined; };
const soy = async (uid, role, org) => { await db.query(`SELECT set_config('t.uid', $1, false), set_config('t.role', $2, false), set_config('t.org', $3, false)`, [uid || '', role || '', org || '']); };
const falla = async (s, v) => { try { await db.query(s, v); return null; } catch (e) { return e; } };

const ORG = '00000000-0000-0000-0000-0000000000a1', ORG2 = '00000000-0000-0000-0000-0000000000a2';
const JEFE = '00000000-0000-0000-0000-00000000000a', JEFE2 = '00000000-0000-0000-0000-00000000000b';
const LAURA = '00000000-0000-0000-0000-0000000000c1', ANDRES = '00000000-0000-0000-0000-0000000000c2', CAMILA = '00000000-0000-0000-0000-0000000000c3';
const INACT = '00000000-0000-0000-0000-0000000000c4', OTRA = '00000000-0000-0000-0000-0000000000c5', CHOFER = '00000000-0000-0000-0000-0000000000d1';

await db.exec(ESQUEMA);
await db.exec(`
  INSERT INTO public.organizations VALUES ('${ORG}', 'Rendio'), ('${ORG2}', 'Otra');
  INSERT INTO public.profiles (id, organization_id, role, full_name, phone, is_active) VALUES
    ('${JEFE}', '${ORG}', 'admin', 'Julián Jefe', NULL, true), ('${JEFE2}', '${ORG2}', 'admin', 'Jefe de Otra', NULL, true),
    ('${LAURA}', '${ORG}', 'auxiliar', 'Laura Gómez', '3000000002', true), ('${ANDRES}', '${ORG}', 'auxiliar', 'Andrés Ruiz', NULL, true),
    ('${CAMILA}', '${ORG}', 'auxiliar', 'Camila Torres', NULL, true), ('${INACT}', '${ORG}', 'auxiliar', 'Suspendida', NULL, false),
    ('${OTRA}', '${ORG2}', 'auxiliar', 'De Otra Org', NULL, true), ('${CHOFER}', '${ORG}', 'driver', 'Carlos Conductor', NULL, true);
`);

console.log('\n== 0183 en PGlite ==');
await db.exec(UP);
await db.exec(UP);
check(true, 'la migración corre dos veces sin error (idempotente)');

check(await one(`SELECT count(*)::int FROM opinion_survey_settings`) === 2 && await one(`SELECT bool_and(NOT enabled) FROM opinion_survey_settings`) === true, 'una fila de ajustes por organización, y la encuesta nace apagada');
const priv = (await q(`SELECT
    has_function_privilege('anon', 'public.aux_survey_status()', 'EXECUTE') a1,
    has_function_privilege('anon', 'public.aux_survey_submit(integer, text, text, text)', 'EXECUTE') a2,
    has_function_privilege('authenticated', 'public.aux_survey_submit(integer, text, text, text)', 'EXECUTE') a3,
    has_function_privilege('authenticated', 'public.admin_survey_overview()', 'EXECUTE') a4,
    has_function_privilege('authenticated', 'public.opinion_survey_admin_org()', 'EXECUTE') a5,
    has_table_privilege('authenticated', 'public.opinion_survey_answers', 'INSERT') t1,
    has_table_privilege('authenticated', 'public.opinion_survey_settings', 'UPDATE') t2,
    has_table_privilege('anon', 'public.opinion_survey_answers', 'SELECT') t3`))[0];
check(!priv.a1 && !priv.a2 && priv.a3 && priv.a4 && !priv.a5, 'anon no puede llamar nada; una sesión sí; las piezas internas no se exponen');
check(!priv.t1 && !priv.t2 && !priv.t3, 'las tablas son de solo lectura para la sesión y anon no las ve');

const estado = () => one(`SELECT public.aux_survey_status()`);
const responder = (r, p, w, n) => one(`SELECT public.aux_survey_submit($1, $2, $3, $4)`, [r, p, w ?? null, n ?? null]);
const noResponde = (r, p, w, n) => falla(`SELECT public.aux_survey_submit($1, $2, $3, $4)`, [r, p, w ?? null, n ?? null]);

// ── Apagada: a nadie le sale ───────────────────────────────────────────────
await soy(LAURA, 'auxiliar', ORG);
check((await estado()).pending === false, 'apagada: al tripulante no le sale');
let e = await noResponde(5, 'none');
check(e && /ya no está abierta/.test(e.message), 'apagada: tampoco se puede responder', e && e.message);
e = await falla(`SELECT public.admin_survey_set_enabled(true)`);
check(e && e.code === '42501', 'un tripulante no puede encenderla');
e = await falla(`SELECT public.admin_survey_overview()`);
check(e && e.code === '42501', 'ni ver las respuestas');

// ── El jefe la enciende ────────────────────────────────────────────────────
await soy(JEFE, 'admin', ORG);
let ov = await one(`SELECT public.admin_survey_overview()`);
check(ov.settings.enabled === false && ov.eligible === 3 && ov.summary.answered === 0 && ov.summary.avg === null && ov.answers.length === 0, 'el jefe la ve apagada, con 3 tripulantes activos y sin respuestas', ov);
e = await falla(`SELECT public.admin_survey_set_enabled(NULL)`);
check(!!e, 'encender sin decir sí o no se rechaza');
check((await one(`SELECT public.admin_survey_set_enabled(true)`)).enabled === true, 'el jefe la enciende');
check((await estado()).pending === false, 'al jefe no le sale');
e = await noResponde(5, 'none');
check(e && e.code === '42501', 'ni puede responderla');

// ── A quién le sale ────────────────────────────────────────────────────────
await soy(CHOFER, 'driver', ORG);
check((await estado()).pending === false, 'a un conductor no le sale');
e = await noResponde(5, 'none');
check(e && e.code === '42501', 'ni puede responderla');
await soy(INACT, 'auxiliar', ORG);
check((await estado()).pending === false, 'a una cuenta suspendida no le sale');
await soy(OTRA, 'auxiliar', ORG2);
check((await estado()).pending === false, 'a un tripulante de otra organización (con la suya apagada) no le sale');
await soy('', '', '');
check((await estado()).pending === false, 'sin sesión no le sale a nadie');

// ── Responder ──────────────────────────────────────────────────────────────
await soy(LAURA, 'auxiliar', ORG);
let st = await estado();
check(st.pending === true && st.key === 'opinion-2026-11', 'a la tripulante le falta responder', st);
for (const [r, p, m] of [[0, 'none', /estrellas/], [6, 'none', /estrellas/], [null, 'none', /estrellas/], [4, null, /problemas/], [4, 'pocos', /problemas/]]) {
  e = await noResponde(r, p);
  if (!e || !m.test(e.message)) check(false, 'una respuesta incompleta se rechaza', [r, p, e && e.message]);
}
check(await one(`SELECT count(*)::int FROM opinion_survey_answers`) === 0, 'las respuestas incompletas (sin estrellas, sin decir si hubo problemas) se rechazan y no dejan nada');
check((await responder(4, 'some', '  Poder cambiar la hora desde la app, porque me mueven el vuelo.  ', 'La hora de recogida llega tarde.')).ok === true, 'responde con las dos cajitas');
check((await estado()).pending === false, 'y ya no le vuelve a salir');
check((await responder(1, 'many', 'otra', 'otra')).ok === true, 'un segundo envío (dos toques, otro teléfono) no falla');
const fila = (await q(`SELECT rating, problems, wish, problem_note FROM opinion_survey_answers WHERE profile_id = $1`, [LAURA]));
check(fila.length === 1 && fila[0].rating === 4 && fila[0].problems === 'some' && fila[0].wish === 'Poder cambiar la hora desde la app, porque me mueven el vuelo.', 'pero queda una sola respuesta: la primera, sin espacios de más', fila);

await soy(ANDRES, 'auxiliar', ORG);
check((await estado()).pending === true, 'a otro tripulante le sigue saliendo');
check((await responder(5, 'none')).ok === true, 'responde sin escribir nada: las cajitas son opcionales');
const sola = (await q(`SELECT wish, problem_note FROM opinion_survey_answers WHERE profile_id = $1`, [ANDRES]))[0];
check(sola.wish === null && sola.problem_note === null, 'y las cajitas quedan vacías, no con texto en blanco');
await soy(CAMILA, 'auxiliar', ORG);
await responder(2, 'many', '   ', 'x'.repeat(900));
const larga = (await q(`SELECT wish, length(problem_note) n FROM opinion_survey_answers WHERE profile_id = $1`, [CAMILA]))[0];
check(larga.wish === null && larga.n === 600, 'un texto solo de espacios queda vacío y uno larguísimo se recorta a 600');

// RLS: por la tabla cada quien ve solo lo suyo.
await db.exec(`SET ROLE authenticated`);
const mias = await q(`SELECT profile_id FROM public.opinion_survey_answers`);
e = await falla(`INSERT INTO public.opinion_survey_answers (organization_id, profile_id, survey_key, rating, problems) VALUES ('${ORG}', '${CAMILA}', 'x-1', 5, 'none')`);
const e2 = await falla(`UPDATE public.opinion_survey_settings SET enabled = false`);
await db.exec(`RESET ROLE`);
check(mias.length === 1 && mias[0].profile_id === CAMILA, 'RLS: por la tabla un tripulante solo ve su respuesta');
check(e && /permission denied/.test(e.message) && e2 && /permission denied/.test(e2.message), 'RLS: la sesión no puede escribir las tablas directo');

// ── Lo que ve el jefe ──────────────────────────────────────────────────────
await soy(JEFE, 'admin', ORG);
ov = await one(`SELECT public.admin_survey_overview()`);
check(ov.eligible === 3 && ov.summary.answered === 3 && Number(ov.summary.avg) === 3.7, 'el jefe ve 3 de 3 respuestas y el promedio (3,7)', ov.summary);
check(ov.summary.stars['5'] === 1 && ov.summary.stars['4'] === 1 && ov.summary.stars['2'] === 1 && ov.summary.stars['1'] === 0 && ov.summary.stars['3'] === 0, 'el reparto de estrellas');
check(ov.summary.problems.none === 1 && ov.summary.problems.some === 1 && ov.summary.problems.many === 1, 'y cuántos tuvieron problemas');
check(ov.answers.map(a => a.name).join('|') === 'Camila Torres|Laura Gómez|Andrés Ruiz', 'las respuestas salen con nombre, primero quienes tuvieron más problemas', ov.answers.map(a => a.name));
const al = ov.answers.find(a => a.name === 'Laura Gómez');
check(al.rating === 4 && al.problems === 'some' && /cambiar la hora/.test(al.wish) && /llega tarde/.test(al.problem_note) && al.phone === '3000000002', 'cada una trae sus estrellas, lo que pide, su problema y el teléfono');
await soy(JEFE2, 'admin', ORG2);
ov = await one(`SELECT public.admin_survey_overview()`);
check(ov.answers.length === 0 && ov.summary.answered === 0 && ov.eligible === 1 && ov.settings.enabled === false, 'el jefe de otra organización no ve nada de esta');

// ── El jefe la apaga ───────────────────────────────────────────────────────
await soy(JEFE, 'admin', ORG);
check((await one(`SELECT public.admin_survey_set_enabled(false)`)).enabled === false, 'el jefe la apaga');
ov = await one(`SELECT public.admin_survey_overview()`);
check(ov.summary.answered === 3, 'apagada, las respuestas siguen ahí');
await db.query(`DELETE FROM opinion_survey_answers WHERE profile_id = $1`, [ANDRES]);
await soy(ANDRES, 'auxiliar', ORG);
check((await estado()).pending === false, 'y a quien le faltaba ya no le sale');

// ── Down ───────────────────────────────────────────────────────────────────
await db.exec(DOWN);
const quedan = await one(`SELECT (SELECT count(*) FROM pg_class WHERE relname LIKE 'opinion\\_survey%' AND relkind = 'r')::int
  + (SELECT count(*) FROM pg_proc WHERE proname LIKE '%\\_survey\\_%')::int
  + (SELECT count(*) FROM pg_policies WHERE policyname LIKE 'p\\_opinion%')::int`);
check(quedan === 0, 'el down no deja tablas, funciones ni políticas de la encuesta', quedan);
await db.exec(DOWN);
await db.exec(UP);
check(await one(`SELECT count(*)::int FROM opinion_survey_settings`) === 2, 'el down corre dos veces y la migración se puede volver a aplicar');

console.log(`\n${mal ? '✗' : '✓'} ${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
