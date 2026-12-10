// 0196 · Primera mensualidad: la cuenta nueva paga antes de pedir traslado.
//
//   DEV (en seco / de verdad / de verdad y encendiendo el candado):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0196.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0196.mjs --aplicar
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0196.mjs --aplicar --encender
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0196.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0196.mjs --produccion --aplicar
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0196.mjs --produccion --ensayo
//
// 0196 NO cambia ni una fila: agrega el interruptor (una columna en app_settings, que
// nace APAGADA), la tabla billing_first_payments, dos disparadores, nueve funciones
// nuevas, y REEMPLAZA una que ya existe: guard_billing_pause (el candado al pedir, 0090).
//
// Todo va en UNA transacción. Antes de tocar nada:
//   · comprueba que guard_billing_pause es la de 0090 (por su huella) o ya la de 0196.
//     Si es OTRA versión, NO se aplica: hay que mirarla primero;
//   · guarda cómo estaba en una carpeta NUEVA fuera del repositorio.
// Después compara: las cuentas de cobro, lo que lee la app de Pagos y lo que ve el jefe
// tienen que salir IDÉNTICOS antes y después, y un tripulante de siempre tiene que poder
// pedir igual que antes.
// Y hace un ENSAYO con el candado encendido (una cuenta que debe su primera mensualidad:
// no pide, el jefe la ve, paga, el jefe aprueba, ya pide) que SIEMPRE se deshace.
//   · En dev la cuenta del ensayo NACE dentro del ensayo (así corre el disparador de
//     verdad). En producción se usa un tripulante que ya existe y se le anota la deuda
//     a mano, dentro del ensayo.
//   · En producción la migración y el ensayo van en DOS pasos. Mientras la transacción
//     de la migración está abierta, quien lea los ajustes de la app espera (agregar la
//     columna pide un candado sobre app_settings): por eso ahí solo se comprueba lo
//     corto (que apagado todo sigue igual) y dura un par de segundos. El ensayo con el
//     candado encendido corre DESPUÉS, con --ensayo: no cambia la estructura, no frena
//     a nadie y se deshace entero. (En dev va todo junto; --ensayo también sirve allá.)
// Solo con --aplicar se confirma la migración; en seco se deshace.
// --encender (solo dev) deja el candado encendido al final.
// No imprime nombres ni valores de nadie: solo conteos y si coincide o no.
import pg from 'pg';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
// md5(prosrc) de guard_billing_pause: como la deja 0090 y como queda con 0196 (sacadas de los archivos).
const HUELLA = { antes: 'c7a8fa67ab4104281393ce5e6b84e194', despues: 'ff54339ff5897ec3f65f728e40e0a72b' };

const ref = process.env.SUPABASE_PROJECT_REF || '';
const prod = process.argv.includes('--produccion');
const esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) {
  console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} (${esperado}) y se cargó ${ref || '(nada)'}.`);
  process.exit(2);
}
const aplicar = process.argv.includes('--aplicar');
const encender = process.argv.includes('--encender');
if (encender && prod) { console.error('ABORT: --encender es solo para dev. En producción lo enciende el jefe en Cuentas de cobro › Valores por defecto.'); process.exit(2); }
if (encender && !aplicar) { console.error('ABORT: --encender va con --aplicar.'); process.exit(2); }
const soloEnsayo = process.argv.includes('--ensayo');
if (soloEnsayo && (aplicar || encender)) { console.error('ABORT: --ensayo no guarda nada; va solo.'); process.exit(2); }
const conEnsayo = soloEnsayo || !prod;

const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com',
  port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres',
  ssl: { rejectUnauthorized: false }, statement_timeout: 120000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
const amb = prod ? 'PRODUCCIÓN' : 'dev';
console.log(soloEnsayo ? `\n== ENSAYO de 0196 con el candado encendido, en ${amb} (se deshace entero) ==`
  : aplicar ? `\n== APLICANDO 0196 en ${amb} ==` : `\n== 0196 EN SECO contra ${amb} (se deshace) ==`);
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); };
const hm = (x) => new Date(x).toLocaleString('en-GB', { timeZone: 'America/Bogota', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const sello = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const literal = (v) => { if (v === null || v === undefined) return 'NULL'; const x = String(v); if (!UUID.test(x) && !/^\d{4}-\d{2}-\d{2}$/.test(x)) throw new Error('parámetro que no es uuid ni fecha'); return `'${x}'`; };
const armar = (sql, params = []) => sql.replace(/\$(\d+)/g, (_, n) => literal(params[n - 1]));
const claims = (perfil) => { if (!UUID.test(String(perfil))) throw new Error('perfil que no es uuid'); return `SELECT set_config('request.jwt.claims', '{"sub":"${perfil}","role":"authenticated"}', true)`; };
// Un paso «como lo haría la app con la sesión de ese perfil». deja = false: se deshace al terminar.
const grupo = (p) => (p.deja
  ? `SAVEPOINT paso; ${claims(p.perfil)}; SET LOCAL ROLE authenticated; ${armar(p.sql, p.params)}; RESET ROLE; SELECT set_config('request.jwt.claims', '', true); RELEASE SAVEPOINT paso;`
  : `SAVEPOINT quien; ${claims(p.perfil)}; SET LOCAL ROLE authenticated; ${armar(p.sql, p.params)}; ROLLBACK TO SAVEPOINT quien;`);
const err = (e) => ({ code: e.code, hint: e.hint, message: e.message });
async function como(perfil, sql, params = []) {
  try { const r = await c.query(grupo({ perfil, sql, params })); return { rows: r[3].rows }; }
  catch (e) { await c.query('ROLLBACK TO SAVEPOINT quien'); return { error: err(e) }; }
}
async function comoDeja(perfil, sql, params = []) {
  try { const r = await c.query(grupo({ perfil, sql, params, deja: true })); return { rows: r[3].rows }; }
  catch (e) { await c.query('ROLLBACK TO SAVEPOINT paso'); await c.query(`RESET ROLE; SELECT set_config('request.jwt.claims', '', true);`); return { error: err(e) }; }
}
// Varios pasos que se esperan BIEN, en una sola ida a la base (la transacción abierta dura menos).
// Si alguno falla se repiten uno por uno para saber cuál.
async function varios(pasos) {
  try {
    const r = await c.query('SAVEPOINT lote; ' + pasos.map(grupo).join(' ') + ' RELEASE SAVEPOINT lote;');
    let i = 1;
    return pasos.map((p) => { const rows = r[i + 3].rows; i += p.deja ? 7 : 5; return { rows }; });
  } catch (_) {
    await c.query('ROLLBACK TO SAVEPOINT lote');
    await c.query(`RESET ROLE; SELECT set_config('request.jwt.claims', '', true);`);
    const out = [];
    for (const p of pasos) out.push(await (p.deja ? comoDeja : como)(p.perfil, p.sql, p.params));
    return out;
  }
}
// Pedir un traslado como lo pide la app: la reserva la inserta el propio tripulante.
const PEDIR = `INSERT INTO public.reservations (auxiliar_profile_id, flight_id, direction, status_h2a, status_a2h, pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, notes, is_overnight, is_firm)
  VALUES ($1, NULL, 'airport_to_home', NULL, 'scheduled', 'Ensayo 0196 (se deshace)', 6.1523, -75.3781, date_trunc('day', now()) + interval '20 days 15 hours', NULL, false, true) RETURNING id`;
const pide = (X) => ({ perfil: X.perfil, sql: PEDIR, params: [X.aux] });
const como_pidio = (r) => (r.error ? (r.error.hint || r.error.code || 'error') : 'sí');
const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).sort().join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
  : JSON.stringify(v));
const huella = (texto) => createHash('md5').update(canon(JSON.parse(texto))).digest('hex');

let t0 = 0;
const ventana = () => { if (prod && t0 && Date.now() - t0 > 7000) throw new Error('la transacción lleva más de 7 s abierta con candados: se deshace para no frenar la operación'); };

try {
  // ── 0. Lo que hay ──────────────────────────────────────────────────────────
  const fns = await q(`SELECT md5(p.prosrc) m, pg_get_functiondef(p.oid) def
                         FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
                        WHERE ns.nspname = 'public' AND p.proname = 'guard_billing_pause'`);
  t('está el candado al pedir (guard_billing_pause, una sola versión)', fns.length === 1, String(fns.length));
  if (fallas.length) throw new Error('no existe guard_billing_pause');
  const ya = fns[0].m === HUELLA.despues;
  t(`el candado que hay es el de 0090 (${HUELLA.antes.slice(0, 8)}…) o ya el de 0196`, fns[0].m === HUELLA.antes || ya, `huella ${fns[0].m}: es otra versión; no la piso sin mirarla`);
  if (fallas.length) throw new Error('el candado no es el esperado');
  const NECESITA = ['billing_rate_of', 'billing_open_statement', 'billing_restart_terms', 'billing_statement_json', 'billing_assert_admin_of',
    'billing_next_cut', 'billing_is_paused', 'billing_today', 'current_auxiliar_id', 'current_user_org', 'set_updated_at', 'admin_billing_mark_paid', 'admin_billing_list'];
  const [dep] = await q(`SELECT
      (SELECT count(DISTINCT p.proname)::int FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = ANY ($1)) fns,
      to_regclass('public.billing_reference_seq') IS NOT NULL seq,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND (
          (table_name = 'notification_outbox' AND column_name IN ('dedupe_key', 'sent_at'))
       OR (table_name = 'billing_alerts' AND column_name IN ('key', 'pushed', 'statement_id'))
       OR (table_name = 'auxiliar_profiles' AND column_name = 'external')
       OR (table_name = 'billing_statements' AND column_name IN ('paid_by', 'vacation_id', 'proof_state')))) cols,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'tr_reservations_pause_by_billing' AND tgenabled <> 'D') candado,
      (SELECT count(*)::int FROM public.app_settings WHERE id = 'singleton') ajustes`, [NECESITA]);
  t('la base tiene lo que 0196 necesita (cobros 0090–0195, el candado puesto y la fila de Ajustes)',
    dep.fns === NECESITA.length && dep.seq && dep.cols === 9 && dep.candado === 1 && dep.ajustes === 1, JSON.stringify(dep));
  if (fallas.length) throw new Error('faltan migraciones anteriores');
  if (soloEnsayo) {
    t('la migración 0196 ya está aplicada aquí (el ensayo solo no la aplica)', ya);
    if (fallas.length) throw new Error('primero hay que aplicar 0196');
  } else {
    const carpeta = new URL(`../../../_respaldo-0196-${prod ? 'produccion' : 'dev'}-${sello}/`, import.meta.url);
    mkdirSync(carpeta);                                   // carpeta NUEVA: si ya existiera, falla en vez de pisarla
    writeFileSync(new URL('guard_billing_pause-antes-de-0196.sql', carpeta), fns[0].def.trim() + ';\n');
    copyFileSync(new URL('../down_migrations/0196_primera_mensualidad.down.sql', import.meta.url), new URL('0196_primera_mensualidad.down.sql', carpeta));
    console.log('  · cómo estaba el candado (y la reversa):', decodeURIComponent(carpeta.pathname));
    if (ya) console.log('  · el candado ya es el de 0196: la migración ya estaba aplicada aquí (volver a correrla no cambia nada)');
  }

  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await c.query(`SET LOCAL lock_timeout = '${prod ? '2s' : '4s'}'`);   // si alguien tiene ocupadas las tablas, no se hace fila: se reintenta luego

  // ── 1. ANTES ───────────────────────────────────────────────────────────────
  const jefes = await q(`SELECT DISTINCT ON (p.organization_id) p.organization_id org, p.id jefe
      FROM public.profiles p WHERE p.role::text = 'admin' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false
     ORDER BY p.organization_id, p.created_at`);
  const jefeDe = (org) => (jefes.find((j) => j.org === org) || {}).jefe;
  const FOTO = `SELECT
      (SELECT count(*)::int FROM public.billing_statements) cuentas,
      (SELECT coalesce(sum(amount_cop), 0)::bigint FROM public.billing_statements) monto,
      (SELECT count(*)::int FROM public.billing_statements WHERE paid_at IS NOT NULL) pagadas,
      (SELECT count(*)::int FROM public.auxiliar_billing) cuentas_de_cobro,
      (SELECT count(*)::int FROM public.billing_proofs) comprobantes,
      (SELECT count(*)::int FROM public.billing_alerts) alertas,
      (SELECT count(*)::int FROM public.notification_outbox) avisos,
      (SELECT count(*)::int FROM public.reservations) reservas,
      (SELECT count(*)::int FROM public.auxiliar_profiles) tripulantes,
      (SELECT count(*)::int FROM public.profiles) perfiles,
      (SELECT count(*)::int FROM auth.users) usuarios,
      (SELECT md5(coalesce(string_agg(md5(public.billing_statement_json(s, public.billing_today())::text), '' ORDER BY s.id), '')) FROM public.billing_statements s) pagos_app`;
  async function foto() {
    const [f] = await q(FOTO);
    const ls = await varios(jefes.map((j) => ({ perfil: j.jefe, sql: `SELECT public.admin_billing_list()::text m` })));
    const jefe = {};
    jefes.forEach((j, i) => { jefe[j.org] = ls[i].error ? 'ERROR ' + ls[i].error.message : huella(ls[i].rows[0].m); });
    return { f, jefe };
  }
  const distinto = (a, b) => Object.keys(a).filter((k) => String(a[k]) !== String(b[k]));
  console.log('\n1 · ANTES');
  const antes = await foto();
  const errAntes = Object.values(antes.jefe).filter((v) => /^ERROR/.test(v));
  if (errAntes.length) throw new Error('lo del jefe ya fallaba antes de aplicar: ' + errAntes[0]);
  console.log(`  · organizaciones: ${jefes.length} · tripulantes: ${antes.f.tripulantes} · cuentas de cobro abiertas alguna vez: ${antes.f.cuentas} (${antes.f.pagadas} pagadas) · reservas: ${antes.f.reservas}`);

  // A: un tripulante de siempre que HOY puede pedir. B: uno que nunca ha tenido cobro (para el ensayo en producción).
  const candidatos = await q(`SELECT ap.id aux, p.id perfil, p.organization_id org,
        NOT EXISTS (SELECT 1 FROM public.billing_statements s WHERE s.auxiliar_profile_id = ap.id) sin_cobros,
        NOT EXISTS (SELECT 1 FROM public.auxiliar_billing ab WHERE ab.auxiliar_profile_id = ap.id) sin_cuenta,
        NOT EXISTS (SELECT 1 FROM public.auxiliar_billing ab WHERE ab.auxiliar_profile_id = ap.id AND NOT ab.active) no_desactivada,
        (SELECT r.monthly FROM public.billing_rate_of(ap.id) r) IS NOT NULL con_valor
      FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id
     WHERE p.role::text = 'auxiliar' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false AND NOT coalesce(ap.external, false)
       AND EXISTS (SELECT 1 FROM public.profiles j WHERE j.organization_id = p.organization_id AND j.role::text = 'admin' AND j.deleted_at IS NULL AND j.is_active IS DISTINCT FROM false)
     ORDER BY ap.created_at DESC LIMIT 400`);
  let A = null, B = null; const porque = {};
  for (const x of candidatos.filter((k) => !k.sin_cobros).slice(0, 8)) {
    const r = await como(x.perfil, PEDIR, [x.aux]);
    if (!r.error) { A = x; break; }
    porque[como_pidio(r)] = (porque[como_pidio(r)] || 0) + 1;
  }
  if (!A) for (const x of candidatos.slice(0, 8)) { const r = await como(x.perfil, PEDIR, [x.aux]); if (!r.error) { A = x; break; } porque[como_pidio(r)] = (porque[como_pidio(r)] || 0) + 1; }
  const nuevos = candidatos.filter((k) => k.sin_cobros && (!A || k.aux !== A.aux)).sort((a, b) => (Number(b.con_valor && b.no_desactivada) - Number(a.con_valor && a.no_desactivada)) || (Number(b.sin_cuenta) - Number(a.sin_cuenta)));
  for (const x of nuevos.slice(0, 8)) { const r = await como(x.perfil, PEDIR, [x.aux]); if (!r.error) { B = x; break; } }
  t('hay un tripulante de siempre que hoy puede pedir un traslado (para comparar después)', !!A, 'ninguno pudo: ' + JSON.stringify(porque));
  console.log(`  · tripulantes activos: ${candidatos.length} · sin ningún cobro todavía: ${candidatos.filter((k) => k.sin_cobros).length} (${candidatos.filter((k) => k.sin_cobros && k.con_valor && k.no_desactivada).length} con valor de mensualidad)${B ? '' : ' (ninguno de ellos puede pedir hoy: el ensayo en producción usaría al de siempre)'}`);

  // ── 2. La migración ────────────────────────────────────────────────────────
  const SQL = readFileSync(new URL('../supabase/migrations/0196_primera_mensualidad.sql', import.meta.url), 'utf8')
    .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, '');
  if (soloEnsayo) console.log('\n2 · Lo que dejó la migración');
  else {
    t0 = Date.now();
    await c.query(SQL);
    console.log(`\n2 · La migración corrió entera (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
  const APP = ['public.aux_first_payment_state()', 'public.aux_billing_first_open()', 'public.admin_billing_first_payments()', 'public.admin_billing_first_payment_set(boolean)', 'public.admin_billing_first_payment_waive(uuid)'];
  const INTERNAS = ['public.billing_first_payment_on()', 'public.billing_first_payment_pending(uuid)', 'public.tg_auxiliar_profiles_first_payment()', 'public.tg_billing_statements_first_paid()'];
  const priv = (rol, fn) => `has_function_privilege('${rol}', '${fn}', 'EXECUTE')`;
  const [o] = await q(`SELECT
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name = 'billing_first_payment_enabled') col,
      to_regclass('public.billing_first_payments') IS NOT NULL tabla,
      (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.billing_first_payments'::regclass) rls,
      (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public' AND tablename = 'billing_first_payments') politicas,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D' AND tgname IN ('tr_auxiliar_profiles_first_payment', 'tr_billing_statements_first_paid', 'tr_billing_first_payments_set_updated_at', 'tr_reservations_pause_by_billing')) tg,
      (SELECT md5(p.prosrc) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = 'guard_billing_pause') guard,
      (SELECT billing_first_payment_enabled FROM public.app_settings WHERE id = 'singleton') encendido,
      (SELECT count(*)::int FROM public.billing_first_payments) anotadas,
      has_table_privilege('authenticated', 'public.billing_first_payments', 'SELECT,INSERT,UPDATE,DELETE') tabla_app,
      has_table_privilege('anon', 'public.billing_first_payments', 'SELECT,INSERT,UPDATE,DELETE') tabla_anon,
      (${APP.map((f) => priv('authenticated', f)).join(' AND ')}) app_ok,
      (${APP.map((f) => priv('anon', f)).join(' OR ')}) anon_si,
      (${INTERNAS.map((f) => priv('authenticated', f) + ' OR ' + priv('anon', f)).join(' OR ')}) internas_si`);
  t('quedaron el interruptor, la tabla (con RLS y sin políticas) y los disparadores; el candado al pedir sigue puesto', o.col === 1 && o.tabla && o.rls === true && o.politicas === 0 && o.tg === 4, JSON.stringify({ col: o.col, tabla: o.tabla, rls: o.rls, politicas: o.politicas, tg: o.tg }));
  t('el candado al pedir es exactamente el probado en la base local', o.guard === HUELLA.despues, o.guard);
  t('la app no puede leer ni escribir la tabla directo (ni con sesión ni sin ella)', o.tabla_app === false && o.tabla_anon === false, JSON.stringify({ app: o.tabla_app, anon: o.tabla_anon }));
  t('la app (con sesión) puede llamar las 5 funciones nuevas; sin sesión, ninguna; las internas, nadie', o.app_ok === true && o.anon_si === false && o.internas_si === false, JSON.stringify({ app: o.app_ok, anon: o.anon_si, internas: o.internas_si }));
  if (!ya) {
    t('el candado de cuenta nueva nace APAGADO', o.encendido === false, String(o.encendido));
    t('ninguna cuenta quedó anotada por la migración', o.anotadas === 0, String(o.anotadas));
  } else console.log(`  · ya estaba aplicada: candado ${o.encendido ? 'ENCENDIDO' : 'apagado'}, ${o.anotadas} cuenta(s) anotada(s)`);

  // ── 3. Lo de siempre no cambió ─────────────────────────────────────────────
  console.log(`\n3 · ${soloEnsayo ? 'Como está hoy' : 'Lo de siempre sale igual'}`);
  if (!soloEnsayo) {
    const despues = await foto();
    const d1 = distinto(antes.f, despues.f), d2 = distinto(antes.jefe, despues.jefe);
    t('cuentas de cobro, comprobantes, alertas, avisos, reservas y tripulantes: mismos conteos y montos', d1.filter((k) => k !== 'pagos_app').length === 0, d1.join(', '));
    t(`lo que lee la app de Pagos de cada cuenta sale IDÉNTICO (${antes.f.cuentas} cuentas)`, !d1.includes('pagos_app'));
    t(`lo que ve el jefe en Cuentas de cobro trae lo MISMO, pieza por pieza (${Object.keys(antes.jefe).length} organizaciones)`, d2.length === 0, d2.length + ' distintas');
  }
  const [drv] = await q(`SELECT id FROM public.profiles WHERE role::text = 'driver' AND deleted_at IS NULL AND is_active IS DISTINCT FROM false LIMIT 1`);
  if (A && !o.encendido) {
    const [st, pd, lj] = await varios([
      { perfil: A.perfil, sql: `SELECT public.aux_first_payment_state() j` }, pide(A),
      { perfil: jefeDe(A.org), sql: `SELECT public.admin_billing_first_payments() j` }]);
    t('apagado: el tripulante de siempre recibe «no debes nada» y nada más', !st.error && st.rows[0].j.enabled === false && st.rows[0].j.pending === false && Object.keys(st.rows[0].j).length === 2, st.error ? st.error.message : JSON.stringify(st.rows[0].j));
    t('apagado: sigue pudiendo pedir su traslado, como antes', !pd.error, como_pidio(pd));
    t('apagado: el jefe lo ve apagado y sin nadie por activar', !lj.error && lj.rows[0].j.enabled === false && Array.isArray(lj.rows[0].j.pending) && (ya || lj.rows[0].j.pending.length === 0), lj.error ? lj.error.message : JSON.stringify(lj.rows[0].j).slice(0, 80));
    // (En producción estas dos van con --ensayo: aquí la transacción de la migración se deja abierta lo mínimo.)
    if (!prod || soloEnsayo) {
      const no = await como(A.perfil, `SELECT public.admin_billing_first_payment_set(true)`);
      t('un tripulante no puede encender el candado', !!no.error, 'lo dejó');
      if (drv) { const nd = await como(drv.id, `SELECT public.admin_billing_first_payments()`); t('un conductor no entra a lo del jefe', !!nd.error, 'pasó'); }
    }
  }

  // ── 4. ENSAYO con el candado encendido (se deshace SIEMPRE) ─────────────────
  if (!conEnsayo) console.log('\n4 · El ensayo con el candado encendido va aparte en producción (--produccion --ensayo), para no dejar esta transacción abierta');
  else if (!A) console.log('\n4 · Sin un tripulante que pueda pedir no hay ensayo aquí (probado en la base local)');
  else {
    console.log('\n4 · Ensayo con el candado encendido (se deshace)');
    await c.query('SAVEPOINT ensayo');
    try {
      const jefeA = jefeDe(A.org);
      const on = await comoDeja(jefeA, `SELECT public.admin_billing_first_payment_set(true) j`);
      t('el jefe lo enciende', !on.error && on.rows[0].j.enabled === true, on.error ? on.error.message : JSON.stringify(on.rows[0].j));
      ventana();
      const [sA, pA] = await varios([{ perfil: A.perfil, sql: `SELECT public.aux_first_payment_state() j` }, pide(A)]);
      t('encendido: el tripulante de siempre NO debe nada y sigue pidiendo', !sA.error && sA.rows[0].j.enabled === true && sA.rows[0].j.pending === false && !pA.error, sA.error ? sA.error.message : JSON.stringify(sA.rows[0].j) + ' pide=' + como_pidio(pA));

      // La cuenta del ensayo. En dev NACE aquí (corre el disparador de verdad); en producción es B (o A) con la deuda anotada a mano.
      let N = null, nacio = false;
      if (!prod) {
        await c.query('SAVEPOINT nace');
        try {
          const correo = `ensayo-0196-${sello}@prueba.local`;
          const [u] = await q(`INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
            VALUES (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1, now(), '{}', '{}', now(), now()) RETURNING id`, [correo]);
          await q(`INSERT INTO public.profiles (id, organization_id, role, full_name, email) VALUES ($1, $2, 'auxiliar', 'Ensayo 0196', $3)
            ON CONFLICT (id) DO UPDATE SET organization_id = EXCLUDED.organization_id, role = EXCLUDED.role, full_name = EXCLUDED.full_name`, [u.id, A.org, correo]);
          const [res] = await q(`SELECT residence_id r FROM public.auxiliar_profiles WHERE id = $1`, [A.aux]);
          const [ap] = await q(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2)
            ON CONFLICT (profile_id) DO UPDATE SET residence_id = EXCLUDED.residence_id RETURNING id`, [u.id, res ? res.r : null]);
          N = { aux: ap.id, perfil: u.id, org: A.org, sin_cuenta: true, sin_cobros: true }; nacio = true;
          await c.query('RELEASE SAVEPOINT nace');
        } catch (e) {
          await c.query('ROLLBACK TO SAVEPOINT nace');
          console.log('  · aquí no se pudo crear una cuenta de ensayo (' + String(e.message).slice(0, 90) + '): se usa una que ya existe');
        }
      }
      if (!N) {
        N = B || A;
        await q(`INSERT INTO public.billing_first_payments (auxiliar_profile_id, organization_id) VALUES ($1, $2) ON CONFLICT (auxiliar_profile_id) DO UPDATE SET cleared_at = NULL, cleared_via = NULL`, [N.aux, N.org]);
      }
      ventana();
      const [fp0] = await q(`SELECT reference, cleared_at IS NULL debe FROM public.billing_first_payments WHERE auxiliar_profile_id = $1`, [N.aux]);
      t(nacio ? 'una cuenta que NACE con el candado encendido queda anotada sola, con su referencia AUX-#### reservada' : 'la cuenta del ensayo queda debiendo su primera mensualidad, con su referencia AUX-#### reservada',
        !!fp0 && fp0.debe === true && /^AUX-\d{4,}$/.test(fp0.reference), fp0 ? 'referencia con otra forma' : 'no quedó anotada');
      const [sN, lJ] = await varios([{ perfil: N.perfil, sql: `SELECT public.aux_first_payment_state() j` }, { perfil: jefeDe(N.org), sql: `SELECT public.admin_billing_first_payments() j` }]);
      const eN = sN.error ? null : sN.rows[0].j;
      t('ella ve que debe su primera mensualidad' + (eN && eN.blockedBy === 'inactive' ? ' (su cuenta de cobro está desactivada: «por activar»)' : eN && eN.blockedBy ? ' (todavía sin valor: «por activar»)' : ', con el valor de su sector y la cuenta que se le abriría hoy'),
        !!eN && eN.pending === true && eN.hasStatement === false && (eN.blockedBy ? eN.account == null : (Number(eN.amountCOP) > 0 && !!eN.account && !!eN.account.current && eN.account.current.id == null && eN.account.reference === fp0.reference)),
        sN.error ? sN.error.message : JSON.stringify({ pending: eN.pending, hasStatement: eN.hasStatement, blockedBy: eN.blockedBy, cuenta: !!eN.account }));
      t('el jefe la ve «por activar»', !lJ.error && lJ.rows[0].j.enabled === true && lJ.rows[0].j.pending.some((x) => x.auxiliarProfileId === N.aux), lJ.error ? lJ.error.message : 'no está en la lista');
      const p1 = await como(N.perfil, PEDIR, [N.aux]);
      t('NO puede pedir traslado: la base se lo dice con su propio texto', !!p1.error && p1.error.hint === 'billing_first_payment' && p1.error.code === 'RB402' && /primera mensualidad/.test(p1.error.message), como_pidio(p1));
      const pj = await como(jefeDe(N.org), PEDIR, [N.aux]);
      t('el jefe sí le puede crear una vuelta (el candado es solo para ella)', !(pj.error && pj.error.hint === 'billing_first_payment'), como_pidio(pj));
      // Sin valor de mensualidad (su sector no tiene tarifa): no se le abre nada; el jefe le carga uno y sigue.
      let e = eN;
      if (e && e.blockedBy === 'no_rate') {
        const ab = await como(N.perfil, `SELECT public.aux_billing_first_open() j`);
        t('sin valor no se le abre nada: se le dice que Coordinación debe cargarlo', !!ab.error && ab.error.hint === 'billing_first_no_rate', ab.error ? ab.error.hint || ab.error.message : 'abrió');
        const sv = await comoDeja(jefeDe(N.org), `SELECT public.admin_billing_save_account($1, 300000, 1::smallint, NULL, NULL, NULL, true, NULL, NULL) j`, [N.aux]);
        const s2 = await como(N.perfil, `SELECT public.aux_first_payment_state() j`);
        e = s2.error ? null : s2.rows[0].j;
        t('el jefe le carga un valor propio (con corte el 1) → ya ve cuánto pagar, y su mes sería desde hoy', !sv.error && !!e && e.blockedBy == null && !!e.account && Number(e.account.current.amountDueCOP) === 300000 && e.account.current.periodStart === e.account.today && e.account.current.id == null,
          sv.error ? sv.error.message : JSON.stringify(e && { blockedBy: e.blockedBy, cuenta: !!e.account }));
        N.sin_cuenta = false;
      }
      const [cob0] = await q(`SELECT (SELECT count(*)::int FROM public.billing_statements WHERE auxiliar_profile_id = $1) st, (SELECT count(*)::int FROM public.auxiliar_billing WHERE auxiliar_profile_id = $1) ab`, [N.aux]);
      ventana();

      if (e && !e.blockedBy && e.account && cob0.st === 0) {
        t('antes de pagar no tiene ninguna cuenta de cobro abierta', cob0.st === 0 && (cob0.ab === 0 || !N.sin_cuenta), JSON.stringify(cob0));
        const ab = await comoDeja(N.perfil, `SELECT public.aux_billing_first_open() j`);
        const st = ab.error ? null : ab.rows[0].j.statement;
        t('al enviar el comprobante se le abre su cuenta de cobro, desde HOY y por el valor que vio', !!st && UUID.test(String(st.id)) && st.periodStart === e.account.current.periodStart && Number(st.amountCOP) === Number(e.amountCOP) && st.paid === false,
          ab.error ? ab.error.message : JSON.stringify({ desde: st.periodStart, pagada: st.paid }));
        if (st) {
          const [k] = await q(`SELECT ab.reference = f.reference ref_ok, ab.cut_day = extract(day FROM public.billing_today())::int corte_ok, ab.starts_on = public.billing_today() desde_ok, ab.active activa,
              f.opened_statement_id = s.id abierta_ok,
              (SELECT count(*)::int FROM public.billing_alerts a WHERE a.statement_id = s.id AND a.key = 'generado') avisos,
              (SELECT count(*)::int FROM public.billing_alerts a WHERE a.statement_id = s.id AND a.key = 'generado' AND a.pushed) con_push,
              (SELECT count(*)::int FROM public.notification_outbox ob JOIN public.billing_alerts a ON ob.dedupe_key = 'bill:' || a.id::text || ':' || $2::text WHERE a.statement_id = s.id AND ob.sent_at IS NULL) en_cola
            FROM public.billing_first_payments f JOIN public.auxiliar_billing ab ON ab.auxiliar_profile_id = f.auxiliar_profile_id JOIN public.billing_statements s ON s.id = $3
           WHERE f.auxiliar_profile_id = $1`, [N.aux, N.perfil, st.id]);
          t('su cuenta de cobro queda activa, con la referencia reservada, corte el día de hoy y desde hoy', !!k && k.activa && k.corte_ok && k.desde_ok && k.abierta_ok && (k.ref_ok || !N.sin_cuenta), JSON.stringify(k));
          t('el aviso «ya está tu cuenta de cobro» queda en su lista pero NO suena (la está pagando en ese momento)', !!k && k.con_push === 0 && k.en_cola === 0, JSON.stringify({ avisos: k && k.avisos, push: k && k.con_push, cola: k && k.en_cola }));
          const s2 = await como(N.perfil, `SELECT public.aux_first_payment_state() j`);
          const p2b = await como(N.perfil, PEDIR, [N.aux]);
          t('con la cuenta abierta y sin aprobar SIGUE sin poder pedir', !s2.error && s2.rows[0].j.pending === true && s2.rows[0].j.hasStatement === true && !!p2b.error && p2b.error.hint === 'billing_first_payment', como_pidio(p2b));
          ventana();
          const mp = await comoDeja(jefeDe(N.org), `SELECT public.admin_billing_mark_paid($1, 'Transferencia', NULL, public.billing_today(), NULL) j`, [st.id]);
          t('el jefe la da por pagada', !mp.error, mp.error ? mp.error.message : '');
          const [f2] = await q(`SELECT cleared_via via, statement_id = $2 st_ok, cleared_by = $3 por_ok FROM public.billing_first_payments WHERE auxiliar_profile_id = $1`, [N.aux, st.id, jefeDe(N.org)]);
          const s3 = await como(N.perfil, `SELECT public.aux_first_payment_state() j`);
          const p3 = await como(N.perfil, PEDIR, [N.aux]);
          t('queda libre sola (por pago, con la cuenta y quién aprobó) y ya no debe nada', !!f2 && f2.via === 'paid' && f2.st_ok && f2.por_ok && !s3.error && s3.rows[0].j.pending === false, JSON.stringify(f2));
          t('y ya puede pedir su traslado', !(p3.error && p3.error.hint === 'billing_first_payment') && (!p3.error || nacio), como_pidio(p3));
          if (p3.error) console.log('  · (a la cuenta recién creada del ensayo la frenó otra regla que no es el candado: ' + como_pidio(p3) + ')');
        }
      } else console.log('  · la cuenta del ensayo ' + (cob0.st ? 'ya tenía cobros' : 'no quedó con valor') + ': abrir y pagar no se ensaya aquí (probado en la base local)');
      ventana();
      // «Dejar pedir sin pagar», con el de siempre.
      await q(`INSERT INTO public.billing_first_payments (auxiliar_profile_id, organization_id) VALUES ($1, $2) ON CONFLICT (auxiliar_profile_id) DO UPDATE SET cleared_at = NULL, cleared_via = NULL, cleared_by = NULL, statement_id = NULL`, [A.aux, A.org]);
      const pw0 = await como(A.perfil, PEDIR, [A.aux]);
      const wv = await comoDeja(jefeA, `SELECT public.admin_billing_first_payment_waive($1) j`, [A.aux]);
      const pw1 = await como(A.perfil, PEDIR, [A.aux]);
      const [f3] = await q(`SELECT cleared_via via FROM public.billing_first_payments WHERE auxiliar_profile_id = $1`, [A.aux]);
      t('«Dejar pedir sin pagar»: estaba frenada, el jefe la libera y ya pide', !!pw0.error && pw0.error.hint === 'billing_first_payment' && !wv.error && wv.rows[0].j.changed === true && f3.via === 'waived' && !pw1.error, JSON.stringify({ antes: como_pidio(pw0), libera: wv.error ? wv.error.message : wv.rows[0].j.changed, via: f3 && f3.via, despues: como_pidio(pw1) }));
    } catch (e) {
      t('el ensayo corre sin romperse', false, e.message);
    } finally {
      await c.query('ROLLBACK TO SAVEPOINT ensayo').catch(async () => { /* la transacción quedó abortada: el ROLLBACK general la limpia */ });
      await c.query(`RESET ROLE`).catch(() => {});
    }
    const final = await foto();
    const d3 = distinto(antes.f, final.f), d4 = distinto(antes.jefe, final.jefe);
    t('el ensayo se deshizo entero: todo vuelve a salir idéntico a como estaba', d3.length === 0 && d4.length === 0, d3.concat(d4.length ? [d4.length + ' lecturas del jefe'] : []).join(', '));
    const [fin] = await q(`SELECT (SELECT billing_first_payment_enabled FROM public.app_settings WHERE id = 'singleton') e, (SELECT count(*)::int FROM public.billing_first_payments) n`);
    t(`y el candado queda ${o.encendido ? 'encendido, como estaba' : 'apagado'}, con ${o.anotadas} cuenta(s) anotada(s)`, fin.e === o.encendido && fin.n === o.anotadas, JSON.stringify(fin));
  }
  if (t0) console.log(`  · la transacción estuvo abierta con candados ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  if (fallas.length || !aplicar) {
    await c.query('ROLLBACK');
    console.log(fallas.length ? `\n${soloEnsayo ? 'El ensayo FALLÓ' : 'NO se aplicó'}: ${fallas.length} comprobación(es) fallaron.${soloEnsayo ? ' (Se deshizo: no quedó nada.)' : ''}`
      : soloEnsayo ? '\nENSAYO: todo bien. Se deshizo entero, no quedó nada.' : '\nEN SECO: todo bien, no se guardó (use --aplicar).');
  } else {
    await c.query('COMMIT');
    await c.query(`NOTIFY pgrst, 'reload schema'`).catch(() => {});
    console.log(`\nGUARDADO en ${amb} · ${hm(new Date())}.`);
    if (encender) {
      const r = await q(`UPDATE public.app_settings SET billing_first_payment_enabled = true WHERE id = 'singleton' RETURNING billing_first_payment_enabled e`);
      console.log(`Candado de cuenta nueva ${r[0].e ? 'ENCENDIDO' : 'apagado'} en dev. Se apaga en Cuentas de cobro › Valores por defecto.`);
    }
  }
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  console.error('\nERROR, no se aplicó nada:', e.message);
  process.exitCode = 1;
} finally {
  await c.end();
}
if (fallas.length) process.exitCode = 1;
