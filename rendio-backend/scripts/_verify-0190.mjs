// 0190 · Referidos con tres premios (1, 3 y 5) — verificación en la base LOCAL de PGlite.
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0190.mjs
//
// Arma una base Postgres en memoria con las migraciones 0001–0189 del repo
// (_pglite-local.mjs), LUEGO las que ya están en dev y producción después del
// número 190 (0191, 0192…) y AL FINAL la 0190, que es el orden en que va a caer
// en las bases de verdad. Corre los casos con tripulantes FICTICIOS. No abre ninguna conexión de red: nunca toca dev ni producción.
// Cada caso va en una transacción que se deshace; el día de hoy se fija con
// rendio.billing_today (lo permite billing_today() en una sesión postgres).
//
// Qué NO cubre: Supabase de verdad (PostgREST, el JWT real, pg_cron corriendo
// el reloj, las push). La lógica de la base sí es la real.
import { abrirBase, aplicar, MIGRACIONES } from './_pglite-local.mjs';
import fs from 'node:fs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { db, informe } = await abrirBase({ hasta: 189 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };
const eq = (n, a, b) => t(n, JSON.stringify(a) === JSON.stringify(b), `salió ${JSON.stringify(a)}, se esperaba ${JSON.stringify(b)}`);

// ── 0. Aplicar ───────────────────────────────────────────────────────────────
console.log('\n0 · Aplicar 0190');
// Lo que ya corrió en dev antes de la 0190 (ella llega de última a las bases de verdad).
{ const despues = fs.readdirSync(MIGRACIONES).filter((f) => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) > 190).sort();
  const malas = [];
  for (const f of despues) { try { await aplicar(db, f); } catch (e) { malas.push(f + ': ' + e.message); } }
  t(`antes de la 0190 corren las ${despues.length} migraciones que ya están en dev después de ella (${despues.map((f) => f.slice(0, 4)).join(', ')})`, despues.length >= 5 && malas.length === 0, malas); }
let aplicada = false;
try {
  const n = await aplicar(db, '0190_referidos_escalera.sql');
  aplicada = true;
  t(`0190 corre entera (${n} sentencias)`, true);
} catch (e) { t('0190 corre entera', false, e.message); }
if (!aplicada) { console.log('\nNo se pudo aplicar: no hay nada más que probar.'); process.exit(1); }
try { await aplicar(db, '0190_referidos_escalera.sql'); t('se puede aplicar dos veces (idempotente)', true); }
catch (e) { t('se puede aplicar dos veces (idempotente)', false, e.message); }
t('las migraciones de antes cargaron (las únicas que aquí no corren son de auth/pgcrypto)',
  informe.fallas.every((f) => /pgcrypto|auth\.(refresh_tokens|sessions)/.test(f.error + f.sql)), informe.fallas);

// ── utilidades de los casos ──────────────────────────────────────────────────
const hoy = (d) => q(`SELECT set_config('rendio.billing_today', $1, false)`, [d]);
const como = async (perfil) => {
  await q(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: perfil, role: 'authenticated' })]);
  await db.exec('SET ROLE authenticated');
};
const yo = async () => { await db.exec('RESET ROLE'); await q(`SELECT set_config('request.jwt.claims', '', false)`); };
// Un error esperado no puede tumbar la transacción del caso.
let sp = 0;
async function falla(fn) {
  const name = 'sp' + (++sp);
  await db.exec('SAVEPOINT ' + name);
  try { await fn(); await db.exec('RELEASE SAVEPOINT ' + name); return null; }
  catch (e) { await db.exec('ROLLBACK TO SAVEPOINT ' + name); return String(e.message || e); }
}
async function caso(titulo, fn) {
  console.log('\n' + titulo);
  await db.exec('BEGIN');
  try { await fn(); }
  catch (e) { t('el caso corre sin romperse', false, e.message); }
  finally { await db.exec('ROLLBACK'); await db.exec('RESET ROLE'); await q(`SELECT set_config('request.jwt.claims', '', false)`); await hoy(''); }
}

const MENS = 500000;
// Un mundo: organización, jefa, Laura (la que invita) y N invitados, todos con
// cuenta de cobro de corte 1 y mensualidad de $500.000 desde el 1-nov.
async function mundo({ invitados = 0, encendido = true } = {}) {
  const fx = await fixtures(db);
  await q(`INSERT INTO public.app_settings (id) VALUES ('singleton') ON CONFLICT (id) DO NOTHING`);
  await q(`UPDATE public.app_settings SET aux_referrals_enabled = $1, aux_referrals_ladder = DEFAULT WHERE id = 'singleton'`, [encendido]);   // los premios con que nace: 10 · 0 · 50 · 0 · 100
  await q(`INSERT INTO public.billing_settings (organization_id, due_days, notice_days, grace_days, holder_name) VALUES ($1, 3, 1, 2, 'Rendio (prueba)')
           ON CONFLICT (organization_id) DO UPDATE SET due_days = 3, notice_days = 1, grace_days = 2`, [fx.org]);
  const jefa = await user(db, fx.org, 'admin', 'Jefa de prueba');
  const cuenta = (aux, monto = MENS) => q(`INSERT INTO public.auxiliar_billing (auxiliar_profile_id, organization_id, cut_day, amount_cop, starts_on)
                                           VALUES ($1, $2, 1, $3, '2026-11-01')`, [aux, fx.org, monto]);
  await cuenta(fx.aux);
  const inv = [];
  for (let k = 0; k < invitados; k++) {
    const u = await user(db, fx.org, 'auxiliar', ['Diana Restrepo', 'Juan Pablo Ríos', 'Sara Mejía', 'Andrés Cano', 'Camila Ruiz', 'Mateo López', 'Sofía Gil'][k]);
    const a = (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, fx.llano])).id;
    await cuenta(a);
    inv.push({ aux: a, prof: u });
  }
  return { ...fx, jefa, inv, cuenta };
}
const abrir = async (aux, corte, dia) => (await one(`SELECT public.billing_open_statement($1, $2::date, $3::date) id`, [aux, corte, dia])).id;
const abrirAdelantada = async (aux, corte, dia) => (await one(`SELECT public.billing_open_early($1, $2::date, $3::date) id`, [aux, corte, dia])).id;
const pagar = (st, dia) => q(`SELECT public.billing_settle($1, 'manual', NULL, NULL, 'Transferencia', $2::date, NULL)`, [st, dia]);
const cuentaDe = (st) => one(`SELECT amount_cop a, discount_cop d, discount_note nota, referral_count n, referral_pct pct,
                                    paid_at IS NOT NULL pagada, status, proof_state FROM public.billing_statements WHERE id = $1`, [st]);
// Laura invitó a estos: se registran con su código y (si `pagan`) pagan su primera mensualidad.
async function invitar(w, cuantos, { pagan = true } = {}) {
  const code = (await one(`SELECT public.aux_points_ensure_code($1) c`, [w.aux])).c;
  for (const i of w.inv.slice(0, cuantos)) {
    await como(i.prof);
    await q(`SELECT public.aux_points_claim_referral($1)`, [code]);
    await yo();
    if (pagan) {
      const st = await abrir(i.aux, '2026-11-01', '2026-11-01');
      await pagar(st, '2026-11-02');
    }
  }
  return code;
}
const estado = async (w) => { await como(w.auxUser); const r = await one(`SELECT public.aux_referrals_my_state() s`); await yo(); return r.s; };
const usar = async (w, n) => { await como(w.auxUser); try { return (await one(`SELECT public.aux_referrals_use($1) s`, [n])).s; } finally { await yo(); } };
// Lo mismo cuando se espera que la base diga que no: devuelve el mensaje.
const usarNo = async (w, n) => { await como(w.auxUser); const e = await falla(() => q(`SELECT public.aux_referrals_use($1)`, [n])); await yo(); return e; };

// ── 1. Lo que quedó ──────────────────────────────────────────────────────────
console.log('\n1 · Lo que quedó');
{
  const o = await one(`SELECT
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'aux_referrals'
          AND column_name IN ('qualified_at','reserved_at','statement_id','consumed_at','linked_by')) c1,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_statements'
          AND column_name IN ('referral_count','referral_pct')) c2,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings'
          AND column_name IN ('aux_referrals_enabled','aux_referrals_ladder')) c3,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
          ('tr_billing_statements_referral_discount','tr_billing_statements_referral_paid','tr_billing_extra_charges_referral_touch')) tg,
      (SELECT column_default FROM information_schema.columns WHERE table_name = 'app_settings' AND column_name = 'aux_referrals_enabled') def`);
  eq('aux_referrals tiene las 5 columnas del ciclo', o.c1, 5);
  eq('billing_statements tiene referral_count y referral_pct', o.c2, 2);
  eq('app_settings tiene el interruptor y los premios', o.c3, 2);
  eq('los 3 disparadores están', o.tg, 3);
  eq('el programa nace APAGADO', o.def, 'false');
  const priv = async (fn, rol) => (await one(`SELECT has_function_privilege($1, $2, 'EXECUTE') p`, [rol, fn])).p;
  t('la app puede llamar my_state y use', await priv('public.aux_referrals_my_state()', 'authenticated') && await priv('public.aux_referrals_use(integer)', 'authenticated'));
  t('anon no puede llamar nada', !(await priv('public.aux_referrals_my_state()', 'anon')) && !(await priv('public.aux_referrals_use(integer)', 'anon'))
    && !(await priv('public.admin_referrals_list()', 'anon')));
  const internas = ['public.billing_referrals_sync(uuid, date)', 'public.billing_referrals_attach(uuid, date)', 'public.billing_referral_settle_zero(uuid, date)',
    'public.aux_referrals_state_of(uuid)', 'public.aux_referrals_target(uuid, date)', 'public.aux_referrals_notify_qualified(uuid, uuid)',
    'public.aux_referrals_fit(integer)', 'public.aux_referrals_steps_text()'];
  let cerradas = true;
  for (const f of internas) if (await priv(f, 'authenticated')) cerradas = false;
  t('las funciones internas no se pueden llamar desde la app', cerradas);
}

// ── 2. Los premios ───────────────────────────────────────────────────────────
await caso('2 · Los tres premios: con 1, con 3 y con 5', async () => {
  await mundo();
  eq('los premios nacen en 10 · 0 · 50 · 0 · 100', (await one(`SELECT aux_referrals_ladder l FROM public.app_settings WHERE id = 'singleton'`)).l, [10, 0, 50, 0, 100]);
  const r = await one(`SELECT array_agg(public.aux_referrals_pct(n) ORDER BY n) p, array_agg(public.aux_referrals_fit(n) ORDER BY n) f FROM generate_series(0, 7) n`);
  eq('1→10 · 3→50 · 5→100 · con 2 y con 4 no hay premio · más de 5 se queda en 100', r.p, [0, 10, 0, 50, 0, 100, 100, 100]);
  eq('cuántos se pueden usar juntos: con 2 → 1, con 4 → 3, con 6 o 7 → 5', r.f, [0, 1, 1, 3, 3, 5, 5, 5]);
  eq('el máximo por cuenta son 5', (await one(`SELECT public.aux_referrals_max() m`)).m, 5);
  eq('para los mensajes: «1, 3 o 5»', (await one(`SELECT public.aux_referrals_steps_text() x`)).x, '1, 3 o 5');
  for (const [nombre, arr] of [['vacía', '{}'], ['que termina en 0', '{10,0}'], ['que baja', '{30,10}'], ['que baja saltando un 0', '{30,0,10}'], ['con 101', '{50,101}'], ['con un negativo', '{-1,10}'], ['solo ceros', '{0,0}']]) {
    const e = await falla(() => q(`UPDATE public.app_settings SET aux_referrals_ladder = $1::smallint[] WHERE id = 'singleton'`, [arr]));
    t(`una lista de premios ${nombre} no se deja guardar`, e && /app_settings_aux_referrals_ladder_ok/.test(e), e);
  }
  await q(`UPDATE public.app_settings SET aux_referrals_ladder = '{15,0,40}'::smallint[] WHERE id = 'singleton'`);
  eq('los premios son editables (15 · 0 · 40 → con 1 y con 3, máximo 3)',
    (await one(`SELECT public.aux_referrals_pct(1) a, public.aux_referrals_pct(2) b, public.aux_referrals_pct(3) c, public.aux_referrals_pct(4) d, public.aux_referrals_fit(2) f, public.aux_referrals_max() m, public.aux_referrals_steps_text() x`)),
    { a: 15, b: 0, c: 40, d: 40, f: 1, m: 3, x: '1 o 3' });
  await q(`UPDATE public.app_settings SET aux_referrals_ladder = '{0,20}'::smallint[] WHERE id = 'singleton'`);
  eq('si el primer premio es con 2, con 1 no alcanza para nada', (await one(`SELECT public.aux_referrals_fit(1) f, public.aux_referrals_fit(2) g, public.aux_referrals_steps_text() x`)), { f: 0, g: 2, x: '2' });
});

// ── 3. El código y «¿te invitó alguien?» con SOLO los referidos encendidos ───
await caso('3 · Invitar con solo los referidos encendidos (Rendio Points apagado)', async () => {
  const w = await mundo({ invitados: 2 });
  eq('Rendio Points está apagado', (await one(`SELECT public.aux_points_on() p`)).p, false);
  const s0 = await estado(w);
  t('la pantalla trae el código de Laura', s0.enabled === true && /^[A-Z]{2,10}-[A-Z]{3}[0-9]{0,3}$/.test(s0.code || ''), s0);
  await como(w.inv[0].prof);
  await q(`SELECT public.aux_points_claim_referral($1)`, [s0.code]);
  await yo();
  const s1 = await estado(w);
  eq('Diana se registró con el código: falta su primer pago', [s1.waiting, s1.available, s1.referrals.map((x) => x.state)], [1, 0, ['wait']]);
  t('en la lista sale como «Nombre I.»', s1.referrals[0].name === 'Diana R.', s1.referrals[0].name);
  await como(w.inv[0].prof);
  const e2 = await falla(() => q(`SELECT public.aux_points_claim_referral($1)`, [s0.code]));
  await yo();
  t('no puede registrar dos veces quién la invitó', e2 && /Ya registraste/.test(e2), e2);
  await como(w.auxUser);
  const e3 = await falla(() => q(`SELECT public.aux_points_claim_referral($1)`, [s0.code]));
  await yo();
  t('nadie se invita con su propio código', e3 && /propio código/.test(e3), e3);
  await q(`UPDATE public.app_settings SET aux_referrals_enabled = false WHERE id = 'singleton'`);
  await como(w.inv[1].prof);
  const e4 = await falla(() => q(`SELECT public.aux_points_claim_referral($1)`, [s0.code]));
  await yo();
  t('con los dos programas apagados no se registra el código', e4 && /todavía no están activas/.test(e4), e4);
  eq('apagado, la pantalla solo dice que está apagado', await estado(w), { enabled: false });
  await como(w.auxUser);
  const e5 = await falla(() => q(`SELECT public.aux_referrals_use(1)`));
  await yo();
  t('apagado no se pueden usar referidos', e5 && /todavía no están activos/.test(e5), e5);
});

// ── 4. Cuándo cuenta un referido ─────────────────────────────────────────────
await caso('4 · Un referido cuenta cuando el invitado paga su primera mensualidad', async () => {
  const w = await mundo({ invitados: 2 });
  await hoy('2026-11-01');
  await invitar(w, 2, { pagan: false });
  eq('registrados sin pagar: 0 disponibles, 2 esperando', [(await estado(w)).available, (await estado(w)).waiting], [0, 2]);
  const st = await abrir(w.inv[0].aux, '2026-11-01', '2026-11-01');
  eq('abrirle la cuenta al invitado no lo cuenta todavía', (await estado(w)).available, 0);
  await pagar(st, '2026-11-02');
  const s = await estado(w);
  eq('pagó: 1 disponible, 1 esperando', [s.available, s.waiting], [1, 1]);
  const av = await q(`SELECT title, body, url FROM public.notification_outbox WHERE profile_id = $1 AND dedupe_key = $2`, [w.auxUser, 'ref:ok:' + w.inv[0].aux]);
  t('a Laura le llega «Tu referido ya cuenta»', av.length === 1 && av[0].title === 'Tu referido ya cuenta' && /Diana R\. pagó su primera mensualidad\. Tienes 1 referido para usar/.test(av[0].body), av);
  // El segundo invitado: su cuenta queda en $0 con un descuento del jefe → NO es un primer pago.
  const st2 = await abrir(w.inv[1].aux, '2026-11-01', '2026-11-01');
  await q(`UPDATE public.billing_statements SET discount_cop = amount_cop WHERE id = $1`, [st2]);
  await pagar(st2, '2026-11-02');
  eq('una cuenta saldada en $0 no cuenta como primer pago', (await estado(w)).available, 1);
  await hoy('2026-12-01');
  const st3 = await abrir(w.inv[1].aux, '2026-12-01', '2026-12-01');
  await pagar(st3, '2026-12-02');
  eq('cuando sí paga plata, cuenta', (await estado(w)).available, 2);
  const st4 = await abrir(w.inv[0].aux, '2026-12-01', '2026-12-01');
  await pagar(st4, '2026-12-02');
  eq('el segundo pago del mismo invitado no suma otro', (await estado(w)).available, 2);
  eq('ni avisa otra vez', (await one(`SELECT count(*)::int n FROM public.notification_outbox WHERE profile_id = $1 AND dedupe_key LIKE 'ref:ok:%'`, [w.auxUser])).n, 2);
});

// ── 5. El camino completo ────────────────────────────────────────────────────
await caso('5 · Usar referidos: reservar, que entren al abrir la cuenta, cambiar, pagar', async () => {
  const w = await mundo({ invitados: 4 });
  await hoy('2026-11-01');
  await invitar(w, 4);
  await hoy('2026-12-02');
  const dic = await abrir(w.aux, '2026-12-01', '2026-12-01');           // diciembre ya está corriendo
  let s = await estado(w);
  eq('4 disponibles; van a la cuenta de enero, que todavía no existe', [s.available, s.inUse, s.target.periodStart, s.target.open, s.baseCOP, s.ladder], [4, 0, '2027-01-01', false, MENS, [10, 0, 50, 0, 100]]);
  s = await usar(w, 1);
  eq('usa 1: queda 1 en uso (10 %) y 3 guardados', [s.inUse, s.inUsePct, s.available, s.target.applied], [1, 10, 3, false]);
  eq('la cuenta de diciembre (este mes) no se toca', await cuentaDe(dic).then((c) => [c.d, c.n]), [0, 0]);
  const e2 = await usarNo(w, 2);
  t('con 2 no hay premio: la base no deja usar 2 juntos', e2 && /se usan de a 1, 3 o 5 en una misma cuenta/.test(e2), e2);
  s = await estado(w);
  eq('y todo sigue como estaba: 1 en uso, 3 guardados', [s.inUse, s.available], [1, 3]);
  s = await usar(w, 3);
  eq('suma dos más: 3 en uso (50 %, no 10 + 10 + 10) y 1 guardado', [s.inUse, s.inUsePct, s.available], [3, 50, 1]);
  const e4 = await usarNo(w, 4);
  t('con 4 tampoco: usa 3 y guarda 1', e4 && /se usan de a 1, 3 o 5 en una misma cuenta/.test(e4), e4);
  const e6 = await usarNo(w, 6);
  t('no se pueden pedir más de 5 en una cuenta', e6 && /entre 0 y 5/.test(e6), e6);
  // El 21 el reloj abre enero por adelantado.
  await hoy('2026-12-21');
  const tg = await one(`SELECT cut::text, early FROM public.billing_open_target($1, '2026-12-21')`, [w.aux]);
  eq('el 21 toca abrir enero por adelantado', tg, { cut: '2027-01-01', early: true });
  const ene = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  let c = await cuentaDe(ene);
  eq('enero nace con 3 referidos · 50 %: $500.000 − $250.000', [c.a, c.d, c.n, c.pct, c.nota, c.pagada], [MENS, 250000, 3, 50, 'Referidos (3) · 50 %', false]);
  const j = (await one(`SELECT public.billing_statement_json(s, '2026-12-21') j FROM public.billing_statements s WHERE id = $1`, [ene])).j;
  eq('lo que lee la app de Pagos: a pagar $250.000', [j.amountDueCOP, j.discountCOP, j.discountNote], [250000, 250000, 'Referidos (3) · 50 %']);
  s = await estado(w);
  eq('la pantalla ya muestra el descuento aplicado', [s.target.open, s.target.applied, s.discountCOP, s.target.statementId], [true, true, 250000, ene]);
  // Cambiar antes de pagar.
  s = await usar(w, 1);
  c = await cuentaDe(ene);
  eq('baja a 1: la cuenta queda en 10 % y dos referidos vuelven a estar disponibles', [c.d, c.n, c.pct, s.available, s.inUse], [50000, 1, 10, 3, 1]);
  s = await usar(w, 0);
  c = await cuentaDe(ene);
  eq('deja de usarlos: la cuenta vuelve a su valor completo', [c.d, c.n, c.pct, c.nota, s.available], [0, 0, 0, null, 4]);
  s = await usar(w, 3);
  c = await cuentaDe(ene);
  eq('vuelve a usar 3 (entran de una vez: la cuenta ya está abierta)', [c.d, c.n, s.target.applied, s.available], [250000, 3, true, 1]);
  // No se suma con otro descuento.
  await como(w.jefa);
  const ej = await falla(() => q(`SELECT public.admin_billing_adjust_statement($1, NULL, 200000, 'Premio del sorteo')`, [ene]));
  await yo();
  t('el jefe no puede poner otro descuento encima', ej && /ya tiene el descuento por referidos \(3 · 50 %\)/.test(ej), ej);
  eq('y la cuenta sigue igual', (await cuentaDe(ene)).d, 250000);
  // Cambia la mensualidad de esa cuenta: el porcentaje la sigue.
  await q(`SELECT public.billing_vacation_reprice($1, 400000, NULL, '2026-12-21', NULL)`, [ene]);
  eq('si el monto de la cuenta cambia a $400.000, el 50 % son $200.000', (await cuentaDe(ene)).d, 200000);
  await q(`SELECT public.billing_vacation_reprice($1, $2, NULL, '2026-12-21', NULL)`, [ene, MENS]);
  eq('y si vuelve a $500.000, otra vez $250.000', (await cuentaDe(ene)).d, 250000);
  // Con comprobante en revisión no se cambia.
  await q(`UPDATE public.billing_statements SET proof_state = 'review' WHERE id = $1`, [ene]);
  const er = await usarNo(w, 1);
  t('con el comprobante en revisión no se pueden cambiar', er && /en revisión/.test(er), er);
  eq('y la pantalla lo sabe', (await estado(w)).target.locked, true);
  await q(`UPDATE public.billing_statements SET proof_state = 'none' WHERE id = $1`, [ene]);
  // Paga.
  await pagar(ene, '2026-12-28');
  const pay = await one(`SELECT amount_cop, automatic FROM public.billing_payments WHERE statement_id = $1`, [ene]);
  eq('paga enero: entran $250.000', pay, { amount_cop: 250000, automatic: false });
  s = await estado(w);
  eq('los 3 referidos quedan gastados y el cuarto sigue guardado', [s.used, s.inUse, s.available, s.referrals.map((x) => x.state)], [3, 0, 1, ['ok', 'used', 'used', 'used']]);
  const eg = await usarNo(w, 3);
  t('gastados no se pueden volver a usar', eg && /Tienes 1 referido para usar/.test(eg), eg);
  eq('la próxima redención ya apunta a febrero', s.target.periodStart, '2027-02-01');
});

// ── 6. Cuenta ya abierta: entran de inmediato ────────────────────────────────
await caso('6 · Con la cuenta del próximo mes ya abierta, entran de una vez', async () => {
  const w = await mundo({ invitados: 4 });
  await hoy('2026-11-01');
  await invitar(w, 4);
  await hoy('2026-12-22');
  await abrir(w.aux, '2026-12-01', '2026-12-01');
  const ene = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  eq('enero abre sin referidos (nadie había reservado)', await cuentaDe(ene).then((c) => [c.d, c.n]), [0, 0]);
  let s = await estado(w);
  eq('la pantalla apunta a enero, ya abierta', [s.target.periodStart, s.target.open, s.target.applied], ['2027-01-01', true, false]);
  s = await usar(w, 3);
  eq('usa 3: 50 % = $250.000 en enero, 1 guardado', [(await cuentaDe(ene)).d, s.inUse, s.inUsePct, s.available, s.discountCOP], [250000, 3, 50, 1, 250000]);
  const e4 = await usarNo(w, 4);
  s = await estado(w);
  t('los 4 juntos no: no hay premio con 4', e4 && /se usan de a 1, 3 o 5/.test(e4), e4);
  eq('la cuenta sigue con 3 · 50 % y el cuarto guardado', [(await cuentaDe(ene)).d, (await cuentaDe(ene)).n, s.inUse, s.available], [250000, 3, 3, 1]);
});

// ── 7. 100 % ─────────────────────────────────────────────────────────────────
await caso('7 · Con 5 referidos la cuenta queda pagada sola', async () => {
  const w = await mundo({ invitados: 5 });
  await hoy('2026-11-01');
  await invitar(w, 5);
  await hoy('2026-12-22');
  await abrir(w.aux, '2026-12-01', '2026-12-01');
  await pagar((await one(`SELECT id FROM public.billing_statements WHERE auxiliar_profile_id = $1 AND period_start = '2026-12-01'`, [w.aux])).id, '2026-12-02');
  const ene = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  const s = await usar(w, 5);
  const c = await cuentaDe(ene);
  eq('enero: 100 %, pagada, estado «pagado»', [c.d, c.n, c.pct, c.pagada, c.status, c.proof_state], [MENS, 5, 100, true, 'pagado', 'approved']);
  const pay = await one(`SELECT amount_cop, via_label, automatic, recorded_by, note FROM public.billing_payments WHERE statement_id = $1`, [ene]);
  eq('el pago es automático, de $0, por «Referidos», sin persona que lo apruebe', pay, { amount_cop: 0, via_label: 'Referidos', automatic: true, recorded_by: null, note: 'Saldada sola: Referidos (5) · 100 %' });
  eq('los 5 quedan gastados', [s.used, s.inUse, s.available], [5, 0, 0]);
  eq('no queda pausado', (await one(`SELECT public.billing_is_paused($1, '2027-01-10') p`, [w.aux])).p, false);
  const av = await q(`SELECT title, body FROM public.notification_outbox WHERE dedupe_key = $1`, ['ref:zero:' + ene]);
  t('le llega «Tu cuenta de enero quedó en $0»', av.length === 1 && av[0].title === 'Tu cuenta de enero quedó en $0' && /Usaste 5 referidos/.test(av[0].body), av);
  // El jefe los saca (p. ej. se equivocó): la cuenta se reabre y vuelven a estar disponibles.
  await como(w.jefa);
  const j = (await one(`SELECT public.admin_referrals_release($1) j`, [ene])).j;
  await yo();
  const c2 = await cuentaDe(ene);
  eq('el jefe saca los referidos: la cuenta se reabre a $500.000', [c2.d, c2.n, c2.pagada, j.amountDueCOP, j.paid], [0, 0, false, MENS, false]);
  eq('el pago automático desaparece', (await one(`SELECT count(*)::int n FROM public.billing_payments WHERE statement_id = $1`, [ene])).n, 0);
  eq('y los 5 vuelven a estar disponibles', await estado(w).then((x) => [x.available, x.used, x.inUse]), [5, 0, 0]);
});

await caso('7b · 100 % reservado antes de que abra la cuenta: nace pagada y sin aviso de «está lista»', async () => {
  const w = await mundo({ invitados: 5 });
  await hoy('2026-11-01');
  await invitar(w, 5);
  await hoy('2026-12-02');
  await abrir(w.aux, '2026-12-01', '2026-12-01');
  await usar(w, 5);
  await hoy('2026-12-21');
  const ene = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  const c = await cuentaDe(ene);
  eq('enero nace pagada con 5 referidos', [c.d, c.n, c.pagada, c.status], [MENS, 5, true, 'pagado']);
  eq('sin el aviso «tu cuenta está lista»', (await one(`SELECT count(*)::int n FROM public.billing_alerts WHERE statement_id = $1 AND key = 'generado'`, [ene])).n, 0);
  eq('gastados', await estado(w).then((x) => [x.used, x.inUse]), [5, 0]);
});

// ── 8. Solo sobre la mensualidad ─────────────────────────────────────────────
await caso('8 · El porcentaje va solo sobre la mensualidad (no sobre un traslado privado)', async () => {
  const w = await mundo({ invitados: 5 });
  await hoy('2026-11-01');
  await invitar(w, 5);
  await hoy('2026-12-02');
  await abrir(w.aux, '2026-12-01', '2026-12-01');
  // Un privado de $50.000 del 5 de enero espera cuenta.
  const x = (await one(`INSERT INTO public.billing_extra_charges (organization_id, auxiliar_profile_id, source_period_start, trips, per_trip_cop, kind, trip_on)
                         VALUES ($1, $2, '2027-01-01', 1, 50000, 'private', '2027-01-05') RETURNING id`, [w.org, w.aux])).id;
  await usar(w, 3);
  await hoy('2026-12-21');
  const ene = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  let c = await cuentaDe(ene);
  eq('enero abre en $550.000 (mensualidad + privado) y el 50 % es de $500.000', [c.a, c.d, c.n], [550000, 250000, 3]);
  await usar(w, 5);
  c = await cuentaDe(ene);
  eq('con los 5: se descuenta la mensualidad entera, el privado se paga', [c.a, c.d, c.pagada, c.a - c.d], [550000, MENS, false, 50000]);
  // El privado se cancela: la cuenta queda en $0 y se salda sola.
  await q(`SELECT public.billing_private_unplace($1, '2026-12-21')`, [x]);
  c = await cuentaDe(ene);
  eq('si el privado se cancela, la cuenta queda en $0 y se salda sola', [c.a, c.d, c.pagada], [MENS, MENS, true]);
  eq('y sus referidos quedan gastados', await estado(w).then((s) => [s.used, s.inUse]), [5, 0]);
  // Entra otro privado a la cuenta saldada sola: se reabre y solo se cobra el privado.
  const y = (await one(`INSERT INTO public.billing_extra_charges (organization_id, auxiliar_profile_id, source_period_start, trips, per_trip_cop, kind, trip_on)
                         VALUES ($1, $2, '2027-01-01', 1, 40000, 'private', '2027-01-08') RETURNING id`, [w.org, w.aux])).id;
  await q(`SELECT public.billing_private_apply($1, $2, '2026-12-22')`, [y, ene]);
  c = await cuentaDe(ene);
  eq('entra otro privado: la cuenta se reabre y solo debe los $40.000 del privado', [c.a, c.d, c.pagada, c.a - c.d], [540000, MENS, false, 40000]);
  eq('sus referidos vuelven a «en uso» (la cuenta no está pagada)', await estado(w).then((s) => [s.used, s.inUse]), [0, 5]);
});

// ── 9. No se suma con otro descuento ─────────────────────────────────────────
await caso('9 · Una cuenta con descuento del jefe no recibe referidos', async () => {
  const w = await mundo({ invitados: 3 });
  await hoy('2026-11-01');
  await invitar(w, 3);
  await hoy('2026-12-22');
  await abrir(w.aux, '2026-12-01', '2026-12-01');
  const ene = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  await como(w.jefa);
  await q(`SELECT public.admin_billing_adjust_statement($1, NULL, 250000, 'Premio del sorteo: 50 %')`, [ene]);
  await yo();
  let s = await estado(w);
  eq('enero ya tiene el premio: los referidos apuntan a febrero', [s.target.periodStart, s.target.open], ['2027-02-01', false]);
  s = await usar(w, 3);
  const c = await cuentaDe(ene);
  eq('usa 3: enero sigue con su premio y los referidos esperan a febrero', [c.d, c.n, c.nota, s.inUse, s.target.applied], [250000, 0, 'Premio del sorteo: 50 %', 3, false]);
  await pagar(ene, '2026-12-28');
  eq('pagar enero no los gasta', await estado(w).then((x) => [x.inUse, x.used]), [3, 0]);
  await hoy('2027-01-21');
  const feb = await abrirAdelantada(w.aux, '2027-02-01', '2027-01-21');
  eq('febrero nace con los 3 referidos', await cuentaDe(feb).then((x) => [x.d, x.n]), [250000, 3]);
});

// ── 10. Bordes ───────────────────────────────────────────────────────────────
await caso('10 · Bordes: apagado al abrir, cuenta vieja, cuenta borrada, sin cuenta de cobro', async () => {
  const w = await mundo({ invitados: 3 });
  await hoy('2026-11-01');
  await invitar(w, 3);
  await hoy('2026-12-02');
  await usar(w, 3);
  // Una cuenta de un período que ya terminó (abierta tarde) no se los lleva.
  const nov = await abrir(w.aux, '2026-11-01', '2026-12-02');
  eq('una cuenta vieja abierta tarde no recibe los referidos', await cuentaDe(nov).then((c) => [c.d, c.n]), [0, 0]);
  // Apagado el día que abre: siguen reservados.
  await q(`UPDATE public.app_settings SET aux_referrals_enabled = false WHERE id = 'singleton'`);
  const dic = await abrir(w.aux, '2026-12-01', '2026-12-02');
  eq('con el programa apagado la cuenta abre sin referidos', await cuentaDe(dic).then((c) => [c.d, c.n]), [0, 0]);
  await q(`UPDATE public.app_settings SET aux_referrals_enabled = true WHERE id = 'singleton'`);
  eq('y siguen reservados', await estado(w).then((s) => [s.inUse, s.target.applied]), [3, false]);
  await hoy('2026-12-21');
  const ene = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  eq('entran a la siguiente que abre', await cuentaDe(ene).then((c) => [c.d, c.n]), [250000, 3]);
  // La cuenta se borra (lo ha hecho el jefe por script): no se pierden.
  await q(`DELETE FROM public.billing_statements WHERE id = $1`, [ene]);
  let s = await estado(w);
  eq('si esa cuenta se borra, vuelven a esperar la siguiente', [s.inUse, s.used, s.target.applied], [3, 0, false]);
  const ene2 = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  eq('y entran cuando se vuelve a abrir', await cuentaDe(ene2).then((c) => [c.d, c.n]), [250000, 3]);
  // Sin cuenta de cobro activa no se pueden usar (quedan guardados).
  await usar(w, 0);
  await q(`UPDATE public.auxiliar_billing SET active = false WHERE auxiliar_profile_id = $1`, [w.aux]);
  s = await estado(w);
  t('sin cuenta de cobro activa la pantalla dice por qué', /no tienes cuenta de cobro/.test(s.target.reason || ''), s.target);
});

// ── 10b. Una cuenta nunca se queda con una cantidad sin premio ───────────────
await caso('10b · Una cuenta nunca gasta un referido que no descuenta', async () => {
  const w = await mundo({ invitados: 5 });
  await hoy('2026-11-01');
  await invitar(w, 5);
  await hoy('2026-12-02');
  await abrir(w.aux, '2026-12-01', '2026-12-01');
  await usar(w, 3);
  // Por fuera de la app queda en 2 reservados (p. ej. alguien corrige uno por script).
  await q(`UPDATE public.aux_referrals SET reserved_at = NULL WHERE id = (SELECT id FROM public.aux_referrals WHERE referrer_aux_id = $1 AND reserved_at IS NOT NULL LIMIT 1)`, [w.aux]);
  eq('quedan 2 esperando la cuenta de enero', await estado(w).then((s) => [s.inUse, s.available]), [2, 3]);
  await hoy('2026-12-21');
  const ene = await abrirAdelantada(w.aux, '2027-01-01', '2026-12-21');
  let c = await cuentaDe(ene);
  eq('enero abre con el premio que alcanza: 1 referido · 10 %, no con 2 sin premio', [c.d, c.n, c.pct, c.nota], [50000, 1, 10, 'Referidos (1) · 10 %']);
  let s = await estado(w);
  eq('y el otro vuelve a estar disponible (no se pierde)', [s.inUse, s.available, s.used], [1, 4, 0]);
  // El jefe cambia los premios: las cuentas ya armadas no se mueven solas.
  s = await usar(w, 3);
  await q(`UPDATE public.app_settings SET aux_referrals_ladder = '{10,0,0,0,100}'::smallint[] WHERE id = 'singleton'`);
  c = await cuentaDe(ene);
  eq('cambiar los premios no mueve una cuenta ya armada (sigue 3 · 50 %)', [c.d, c.n, c.pct], [250000, 3, 50]);
  const e3 = await usarNo(w, 3);
  t('pero con los premios nuevos ya no se piden 3', e3 && /se usan de a 1 o 5/.test(e3), e3);
  s = await usar(w, 5);
  c = await cuentaDe(ene);
  eq('con los 5 la cuenta queda pagada sola', [c.d, c.n, c.pct, c.pagada, s.used], [MENS, 5, 100, true, 5]);
});

// ── 11. El jefe ──────────────────────────────────────────────────────────────
await caso('11 · El jefe: lista, registrar a mano, quitar', async () => {
  const w = await mundo({ invitados: 3 });
  await hoy('2026-11-01');
  await invitar(w, 1);
  await como(w.jefa);
  let l = (await one(`SELECT public.admin_referrals_list() j`)).j;
  eq('la lista trae el referido con su estado', [l.enabled, l.ladder, l.rows.length, l.rows[0].state, l.rows[0].referrerName, l.rows[0].referredName, l.rows[0].byHand],
    [true, [10, 0, 50, 0, 100], 1, 'ok', 'Laura Gómez', 'Diana Restrepo', false]);
  // Juan Pablo llegó por WhatsApp de parte de Laura y todavía no ha pagado.
  let r = (await one(`SELECT public.admin_referrals_link($1, $2) j`, [w.inv[1].aux, w.aux])).j;
  eq('registrar a mano a quien no ha pagado: queda esperando', r.qualified, false);
  await yo();
  // Sara ya pagó: al registrarla queda disponible de una vez.
  const st = await abrir(w.inv[2].aux, '2026-11-01', '2026-11-01');
  await pagar(st, '2026-11-02');
  await como(w.jefa);
  r = (await one(`SELECT public.admin_referrals_link($1, $2) j`, [w.inv[2].aux, w.aux])).j;
  eq('registrar a mano a quien ya pagó: queda disponible', r.qualified, true);
  const e1 = await falla(() => q(`SELECT public.admin_referrals_link($1, $2)`, [w.inv[2].aux, w.aux]));
  t('no se registra dos veces a la misma persona', e1 && /ya tiene registrado/.test(e1), e1);
  const e2 = await falla(() => q(`SELECT public.admin_referrals_link($1, $2)`, [w.aux, w.inv[0].aux]));
  t('ni al revés (el invitado «invitando» a quien lo invitó)', e2 && /Es al revés/.test(e2), e2);
  const e3 = await falla(() => q(`SELECT public.admin_referrals_link($1, $1)`, [w.aux]));
  t('ni a sí misma', e3 && /sí misma/.test(e3), e3);
  l = (await one(`SELECT public.admin_referrals_list() j`)).j;
  eq('la lista: 3 referidos, 2 hechos a mano', [l.rows.length, l.rows.filter((x) => x.byHand).length], [3, 2]);
  await q(`SELECT public.admin_referrals_unlink($1)`, [w.inv[1].aux]);
  eq('quitar uno mal registrado', (await one(`SELECT public.admin_referrals_list() j`)).j.rows.length, 2);
  await yo();
  eq('Laura tiene 2 disponibles', (await estado(w)).available, 2);
  await hoy('2026-12-02');
  await usar(w, 1);
  const enUso = (await one(`SELECT referred_aux_id a FROM public.aux_referrals WHERE referrer_aux_id = $1 AND reserved_at IS NOT NULL`, [w.aux])).a;
  await como(w.jefa);
  const e4 = await falla(() => q(`SELECT public.admin_referrals_unlink($1)`, [enUso]));
  t('uno que ya se está usando no se puede quitar', e4 && /ya se está usando/.test(e4), e4);
  await yo();
  // Un tripulante no entra a lo del jefe.
  await como(w.auxUser);
  const e5 = await falla(() => q(`SELECT public.admin_referrals_list()`));
  const e6 = await falla(() => q(`SELECT public.admin_referrals_link($1, $2)`, [w.inv[1].aux, w.aux]));
  await yo();
  t('un tripulante no puede ver la lista ni registrar referidos', e5 && /Solo un jefe/.test(e5) && e6 && /Solo un jefe/.test(e6), [e5, e6]);
  // Otra organización no los ve.
  const otra = await fixtures(db);
  const jefa2 = await user(db, otra.org, 'admin', 'Jefa de otra empresa');
  await como(jefa2);
  const l2 = (await one(`SELECT public.admin_referrals_list() j`)).j;
  const e7 = await falla(() => q(`SELECT public.admin_referrals_link($1, $2)`, [w.inv[1].aux, w.aux]));
  await yo();
  t('la jefa de otra organización no ve ni toca estos referidos', l2.rows.length === 0 && e7 && /no encontrado/.test(e7), [l2.rows.length, e7]);
});

// ── 12. Las cuentas sin referidos no cambian ─────────────────────────────────
await caso('12 · Quien no usa referidos queda exactamente como antes', async () => {
  const w = await mundo({ invitados: 1 });
  await hoy('2026-12-02');
  const dic = await abrir(w.aux, '2026-12-01', '2026-12-01');
  let c = await cuentaDe(dic);
  eq('la cuenta abre normal', [c.a, c.d, c.n, c.pct, c.nota, c.status], [MENS, 0, 0, 0, null, 'pendiente']);
  eq('con su aviso «está lista»', (await one(`SELECT count(*)::int n FROM public.billing_alerts WHERE statement_id = $1 AND key = 'generado'`, [dic])).n, 1);
  await como(w.jefa);
  await q(`SELECT public.admin_billing_adjust_statement($1, NULL, 80000, 'Ajuste')`, [dic]);
  await yo();
  c = await cuentaDe(dic);
  eq('el jefe le puede poner su descuento de siempre', [c.d, c.nota], [80000, 'Ajuste']);
  // Un privado entra a una cuenta sin referidos (la función que 0190 reordenó).
  const x = (await one(`INSERT INTO public.billing_extra_charges (organization_id, auxiliar_profile_id, source_period_start, trips, per_trip_cop, kind, trip_on)
                         VALUES ($1, $2, '2026-12-01', 1, 50000, 'private', '2026-12-05') RETURNING id`, [w.org, w.aux])).id;
  await q(`SELECT public.billing_private_apply($1, $2, '2026-12-02')`, [x, dic]);
  c = await cuentaDe(dic);
  const ap = await one(`SELECT applied_statement_id, applied_at IS NOT NULL ap FROM public.billing_extra_charges WHERE id = $1`, [x]);
  eq('un privado entra igual que antes: sube $50.000 y respeta el descuento del jefe', [c.a, c.d, ap.applied_statement_id, ap.ap], [550000, 80000, dic, true]);
  await pagar(dic, '2026-12-03');
  eq('y se paga normal', (await one(`SELECT amount_cop FROM public.billing_payments WHERE statement_id = $1`, [dic])).amount_cop, 470000);
});

// ── 13. La reversa ───────────────────────────────────────────────────────────
console.log('\n13 · La reversa (down) y volver a aplicar');
try {
  await aplicar(db, path.join(AQUI, '..', 'down_migrations', '0190_referidos_escalera.down.sql'));
  const o = await one(`SELECT
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND (
          (table_name = 'aux_referrals' AND column_name IN ('qualified_at','reserved_at','statement_id','consumed_at','linked_by'))
       OR (table_name = 'billing_statements' AND column_name IN ('referral_count','referral_pct'))
       OR (table_name = 'app_settings' AND column_name IN ('aux_referrals_enabled','aux_referrals_ladder')))) cols,
      (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
          AND p.proname = ANY (ARRAY['aux_referrals_ladder_ok','aux_referrals_on','aux_referrals_ladder','aux_referrals_max','aux_referrals_pct','aux_referrals_fit','aux_referrals_steps_text',
            'aux_referrals_label','tg_billing_statements_referral_discount','tg_billing_extra_charges_referral_touch','aux_referrals_notify_qualified',
            'tg_billing_statements_referral_paid','billing_referral_settle_zero','billing_referrals_sync','billing_referrals_attach',
            'aux_referrals_target','aux_referrals_state_of','aux_referrals_my_state','aux_referrals_use','admin_referrals_list',
            'admin_referrals_link','admin_referrals_unlink','admin_referrals_release'])) fns,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
          ('tr_billing_statements_referral_discount','tr_billing_statements_referral_paid','tr_billing_extra_charges_referral_touch')) tg,
      (SELECT prosrc LIKE '%billing_referrals_attach%' FROM pg_proc WHERE proname = 'billing_open_statement') abre,
      (SELECT prosrc LIKE '%aux_referrals_on%' FROM pg_proc WHERE proname = 'aux_points_claim_referral') reclama`);
  eq('la reversa no deja columnas, funciones ni disparadores de 0190', [o.cols, o.fns, o.tg], [0, 0, 0]);
  eq('y las funciones ampliadas vuelven a su versión anterior', [o.abre, o.reclama], [false, false]);
  await db.exec('BEGIN');
  const w = await mundo({ encendido: false }).catch(() => null);
  await db.exec('ROLLBACK');
  t('(sin 0190 el mundo de prueba no arma: no existe el interruptor)', w === null);
  await aplicar(db, '0190_referidos_escalera.sql');
  t('se vuelve a aplicar encima de la reversa', true);
} catch (e) { t('la reversa corre y se puede volver a aplicar', false, e.message); }

await db.close();
console.log(`\n${fallas.length ? '✗' : '✓'} ${ok} comprobaciones bien${fallas.length ? `, ${fallas.length} MAL:\n   - ` + fallas.join('\n   - ') : ''}`);
process.exit(fallas.length ? 1 : 0);
