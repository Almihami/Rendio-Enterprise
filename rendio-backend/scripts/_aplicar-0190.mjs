// 0190 · Referidos con tres premios (con 1, con 3 y con 5).
//
//   DEV (en seco / de verdad / de verdad y encendiendo el programa):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0190.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0190.mjs --aplicar
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0190.mjs --aplicar --encender
//   PRODUCCIÓN (solo con su OK, y con un respaldo en carpeta nueva antes):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0190.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0190.mjs --produccion --aplicar
//
// 0190 NO cambia ni una fila: agrega columnas (interruptor y premios en app_settings,
// el ciclo del referido en aux_referrals, referral_count/pct en billing_statements),
// tres disparadores, las funciones nuevas, y REEMPLAZA cuatro que ya existen:
// billing_open_statement, billing_private_apply, aux_points_my_code y
// aux_points_claim_referral. El programa nace APAGADO.
//
// Todo va en UNA transacción. Antes de tocar nada:
//   · comprueba que esas cuatro funciones son las del repositorio (por su huella) o ya
//     las de 0190. Si alguna es OTRA versión, NO se aplica: hay que mirarla primero;
//   · guarda cómo estaban en una carpeta NUEVA fuera del repositorio.
// Después compara: lo que ve el jefe en Cuentas de cobro (lista y balance) y lo que lee
// la app de Pagos de cada tripulante tiene que salir IDÉNTICO antes y después.
// Y hace un ENSAYO con el programa encendido y tripulantes de esa base (registrar
// referidos a mano, usar 1, pedir 2, usar 3, dejar de usar) que SIEMPRE se deshace,
// también con --aplicar. Solo con --aplicar se confirma la migración; en seco se deshace.
// --encender (solo dev) deja el programa encendido al final.
// No imprime nombres ni valores de nadie: solo conteos, porcentajes y si coincide o no.
import pg from 'pg';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
// md5(prosrc) de las cuatro funciones que 0190 reemplaza: como las deja el repositorio
// SIN 0190 (0001–0189 + 0191–0195) y como quedan CON ella. Sacadas de la base local.
const HUELLAS = {
  billing_open_statement:    { antes: 'd57cd83bd56e91ccace9062511fe7f8d', despues: '502a1467e0d548eb84575d498a7189f8' },
  billing_private_apply:     { antes: '4a1f03158f2b4d1888df7228394364b6', despues: '289c6f09d477e8a97863d70937cb9b22' },
  aux_points_my_code:        { antes: '2e2edf5ce1cfc38786d47094cb7fa9f1', despues: '3951ee47980f16cfe6bd11dfa3eaf2e3' },
  aux_points_claim_referral: { antes: '4900b0065b95fc91b7aaf2a6998bda70', despues: '45a2d5645e2e48d5d4e36eaf23151393' },
};
const PREMIOS = [10, 0, 50, 0, 100];

const ref = process.env.SUPABASE_PROJECT_REF || '';
const prod = process.argv.includes('--produccion');
const esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) {
  console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} (${esperado}) y se cargó ${ref || '(nada)'}.`);
  process.exit(2);
}
const aplicar = process.argv.includes('--aplicar');
const encender = process.argv.includes('--encender');
if (encender && prod) { console.error('ABORT: --encender es solo para dev. En producción el programa lo enciende el jefe desde Referidos › Programa.'); process.exit(2); }
if (encender && !aplicar) { console.error('ABORT: --encender va con --aplicar.'); process.exit(2); }

const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com',
  port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres',
  ssl: { rejectUnauthorized: false }, statement_timeout: 120000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
const amb = prod ? 'PRODUCCIÓN' : 'dev';
console.log(aplicar ? `\n== APLICANDO 0190 en ${amb} ==` : `\n== 0190 EN SECO contra ${amb} (se deshace) ==`);
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); };
const hm = (x) => new Date(x).toLocaleString('en-GB', { timeZone: 'America/Bogota', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const sello = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const literal = (v) => { if (v === null || v === undefined) return 'NULL'; const x = String(v); if (!UUID.test(x) && !/^\d{4}-\d{2}-\d{2}$/.test(x) && !/^\d{1,3}$/.test(x)) throw new Error('parámetro que no es uuid, fecha ni número corto'); return /^\d{1,3}$/.test(x) ? x : `'${x}'`; };
const armar = (sql, params) => sql.replace(/\$(\d+)/g, (_, n) => literal(params[n - 1]));
// Llamar algo como lo llamaría la app con la sesión de ese perfil, y DESHACERLO.
async function como(perfil, sql, params = []) {
  if (!UUID.test(String(perfil))) throw new Error('perfil que no es uuid');
  const lote = `SAVEPOINT quien; SELECT set_config('request.jwt.claims', '{"sub":"${perfil}","role":"authenticated"}', true); SET LOCAL ROLE authenticated; `
    + armar(sql, params) + `; ROLLBACK TO SAVEPOINT quien;`;
  try { const r = await c.query(lote); return { rows: r[3].rows }; }
  catch (e) { await c.query('ROLLBACK TO SAVEPOINT quien'); return { error: e }; }
}
// Lo mismo, pero lo que hace SE QUEDA (dentro del ensayo, que al final se deshace entero).
async function comoDeja(perfil, sql, params = []) {
  if (!UUID.test(String(perfil))) throw new Error('perfil que no es uuid');
  const lote = `SAVEPOINT paso; SELECT set_config('request.jwt.claims', '{"sub":"${perfil}","role":"authenticated"}', true); SET LOCAL ROLE authenticated; `
    + armar(sql, params) + `; RESET ROLE; SELECT set_config('request.jwt.claims', '', true); RELEASE SAVEPOINT paso;`;
  try { const r = await c.query(lote); return { rows: r[3].rows }; }
  catch (e) { await c.query('ROLLBACK TO SAVEPOINT paso'); await c.query(`RESET ROLE; SELECT set_config('request.jwt.claims', '', true);`); return { error: e }; }
}

try {
  // ── 0. Lo que hay ──────────────────────────────────────────────────────────
  const fns = await q(`SELECT p.proname n, md5(p.prosrc) m, pg_get_functiondef(p.oid) def
                         FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
                        WHERE ns.nspname = 'public' AND p.proname = ANY ($1) ORDER BY 1`, [Object.keys(HUELLAS)]);
  t('están las cuatro funciones que 0190 reemplaza (una versión de cada una)', fns.length === 4, fns.map((f) => f.n).join(', '));
  if (fallas.length) throw new Error('faltan funciones de las que 0190 depende');
  const ya = fns.every((f) => f.m === HUELLAS[f.n].despues);
  for (const f of fns) {
    const h = HUELLAS[f.n];
    t(`${f.n}: es la del repositorio (${h.antes.slice(0, 8)}…) o ya la de 0190`, f.m === h.antes || f.m === h.despues, `huella ${f.m}: es otra versión; no la piso sin mirarla`);
  }
  if (fallas.length) throw new Error('alguna función no es la esperada');
  const [dep] = await q(`SELECT to_regclass('public.aux_referrals') IS NOT NULL referidos,
      to_regclass('public.billing_extra_charges') IS NOT NULL extras,
      to_regprocedure('public.billing_balance_json(uuid, date)') IS NOT NULL balance0195,
      to_regprocedure('public.aux_points_ensure_code(uuid)') IS NOT NULL codigo,
      (SELECT count(*)::int FROM public.app_settings WHERE id = 'singleton') ajustes`);
  t('la base tiene lo que 0190 necesita (0091, 0115, 0195 y la fila de Ajustes)', dep.referidos && dep.extras && dep.balance0195 && dep.codigo && dep.ajustes === 1, JSON.stringify(dep));
  if (fallas.length) throw new Error('faltan migraciones anteriores');
  const carpeta = new URL(`../../../_respaldo-0190-funciones-${prod ? 'produccion' : 'dev'}-${sello}/`, import.meta.url);
  mkdirSync(carpeta, { recursive: true });
  writeFileSync(new URL('funciones-antes-de-0190.sql', carpeta), fns.map((f) => f.def.trim() + ';\n').join('\n'));
  console.log('  · cómo estaban las cuatro funciones:', decodeURIComponent(carpeta.pathname));
  if (ya) console.log('  · las cuatro ya son las de 0190: la migración ya estaba aplicada aquí (volver a correrla no cambia nada)');

  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await c.query(`SET LOCAL lock_timeout = '8s'`);

  // ── 1. ANTES ───────────────────────────────────────────────────────────────
  const jefes = await q(`SELECT DISTINCT ON (p.organization_id) p.organization_id org, p.id jefe
      FROM public.profiles p WHERE p.role::text = 'admin' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false
     ORDER BY p.organization_id, p.created_at`);
  const MESES = (await q(`SELECT to_char(d, 'YYYY-MM-DD') m FROM generate_series(date_trunc('month', public.billing_today()) - interval '2 months', date_trunc('month', public.billing_today()) + interval '1 month', interval '1 month') d`)).map((x) => x.m);
  const FOTO = `SELECT
      (SELECT count(*)::int FROM public.billing_statements) cuentas,
      (SELECT coalesce(sum(amount_cop), 0)::bigint FROM public.billing_statements) monto,
      (SELECT coalesce(sum(discount_cop), 0)::bigint FROM public.billing_statements) descuentos,
      (SELECT count(*)::int FROM public.billing_statements WHERE paid_at IS NOT NULL) pagadas,
      (SELECT count(*)::int FROM public.billing_payments) pagos,
      (SELECT count(*)::int FROM public.billing_extra_charges) extras,
      (SELECT count(*)::int FROM public.billing_alerts) alertas,
      (SELECT count(*)::int FROM public.notification_outbox) avisos,
      (SELECT count(*)::int FROM public.aux_referrals) referidos,
      (SELECT md5(coalesce(string_agg(md5(public.billing_statement_json(s, public.billing_today())::text), '' ORDER BY s.id), '')) FROM public.billing_statements s) pagos_app`;
  // La huella de una lectura del jefe NO depende del orden de sus listas: el balance trae movimientos
  // con exactamente la misma hora (comprobante y pago del mismo instante) y la base los devuelve a veces
  // en un orden y a veces en el otro, SIN tocar nada (visto en producción el 9-dic, en solo lectura).
  // El contenido sí tiene que ser idéntico pieza por pieza.
  const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).sort().join(',') + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
    : JSON.stringify(v));
  const huella = (texto) => createHash('md5').update(canon(JSON.parse(texto))).digest('hex');
  async function foto() {
    const [f] = await q(FOTO);
    const jefe = {};
    for (const j of jefes) {
      const l = await como(j.jefe, `SELECT public.admin_billing_list()::text m`);
      jefe[j.org + 'lista'] = l.error ? 'ERROR ' + l.error.message : huella(l.rows[0].m);
      for (const m of MESES) {
        const r = await como(j.jefe, `SELECT public.admin_billing_balance($1::date)::text m`, [m]);
        jefe[j.org + m] = r.error ? 'ERROR ' + r.error.message : huella(r.rows[0].m);
      }
    }
    return { f, jefe };
  }
  const distinto = (a, b) => Object.keys(a).filter((k) => String(a[k]) !== String(b[k]));
  console.log('\n1 · ANTES');
  const antes = await foto();
  const errAntes = Object.values(antes.jefe).filter((v) => /^ERROR/.test(v));
  if (errAntes.length) throw new Error('lo del jefe ya fallaba antes de aplicar: ' + errAntes[0]);
  console.log(`  · organizaciones: ${jefes.length} · cuentas de cobro: ${antes.f.cuentas} (${antes.f.pagadas} pagadas) · referidos que ya había: ${antes.f.referidos} · meses del balance: ${MESES.join(', ')}`);

  // ── 2. La migración ────────────────────────────────────────────────────────
  const SQL = readFileSync(new URL('../supabase/migrations/0190_referidos_escalera.sql', import.meta.url), 'utf8')
    .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, '');
  const t0 = Date.now();
  await c.query(SQL);
  console.log(`\n2 · La migración corrió entera (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  const [o] = await q(`SELECT
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND (
          (table_name = 'aux_referrals' AND column_name IN ('qualified_at','reserved_at','statement_id','consumed_at','linked_by'))
       OR (table_name = 'billing_statements' AND column_name IN ('referral_count','referral_pct'))
       OR (table_name = 'app_settings' AND column_name IN ('aux_referrals_enabled','aux_referrals_ladder')))) cols,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgname IN
          ('tr_billing_statements_referral_discount','tr_billing_statements_referral_paid','tr_billing_extra_charges_referral_touch')) tg,
      (SELECT aux_referrals_enabled FROM public.app_settings WHERE id = 'singleton') encendido,
      (SELECT aux_referrals_ladder::int[] FROM public.app_settings WHERE id = 'singleton') premios,
      (SELECT count(*)::int FROM public.billing_statements WHERE referral_count <> 0 OR referral_pct <> 0) con_referidos,
      (SELECT count(*)::int FROM public.aux_referrals WHERE qualified_at IS NOT NULL OR reserved_at IS NOT NULL OR consumed_at IS NOT NULL) en_ciclo`);
  t('quedaron las 9 columnas y los 3 disparadores', o.cols === 9 && o.tg === 3, JSON.stringify({ cols: o.cols, tg: o.tg }));
  if (!ya) {
    t('el programa nace APAGADO', o.encendido === false, String(o.encendido));
    t('los premios nacen en 10 · 0 · 50 · 0 · 100 (con 1, con 3 y con 5)', JSON.stringify(o.premios) === JSON.stringify(PREMIOS), JSON.stringify(o.premios));
    t('ninguna cuenta ni referido quedó marcado por la migración', o.con_referidos === 0 && o.en_ciclo === 0, JSON.stringify({ cuentas: o.con_referidos, referidos: o.en_ciclo }));
  } else console.log(`  · ya estaba aplicada: programa ${o.encendido ? 'ENCENDIDO' : 'apagado'}, premios ${JSON.stringify(o.premios)}`);
  const despuesFns = await q(`SELECT p.proname n, md5(p.prosrc) m FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = ANY ($1)`, [Object.keys(HUELLAS)]);
  t('las cuatro funciones reemplazadas son exactamente las probadas en la base local', despuesFns.length === 4 && despuesFns.every((f) => f.m === HUELLAS[f.n].despues), despuesFns.filter((f) => f.m !== HUELLAS[f.n].despues).map((f) => f.n).join(', '));
  const priv = async (fn, rol) => (await q(`SELECT has_function_privilege($1, $2, 'EXECUTE') p`, [rol, fn]))[0].p;
  const APP = ['public.aux_referrals_my_state()', 'public.aux_referrals_use(integer)', 'public.admin_referrals_list()', 'public.admin_referrals_link(uuid, uuid)', 'public.admin_referrals_unlink(uuid)', 'public.admin_referrals_release(uuid)'];
  const INTERNAS = ['public.billing_referrals_sync(uuid, date)', 'public.billing_referrals_attach(uuid, date)', 'public.billing_referral_settle_zero(uuid, date)',
    'public.aux_referrals_state_of(uuid)', 'public.aux_referrals_target(uuid, date)', 'public.aux_referrals_notify_qualified(uuid, uuid)',
    'public.aux_referrals_fit(integer)', 'public.aux_referrals_steps_text()', 'public.aux_referrals_pct(integer)', 'public.aux_referrals_on()'];
  let appOk = true, anonNo = true, internasNo = true;
  for (const f of APP) { if (!(await priv(f, 'authenticated'))) appOk = false; if (await priv(f, 'anon')) anonNo = false; }
  for (const f of INTERNAS) if ((await priv(f, 'authenticated')) || (await priv(f, 'anon'))) internasNo = false;
  t('la app (con sesión) puede llamar las 6 funciones de referidos; sin sesión, ninguna', appOk && anonNo, JSON.stringify({ appOk, anonNo }));
  t('las funciones internas no se pueden llamar desde la app', internasNo);

  // ── 3. Lo de siempre no cambió ─────────────────────────────────────────────
  console.log('\n3 · Lo de siempre sale igual');
  const despues = await foto();
  const d1 = distinto(antes.f, despues.f), d2 = distinto(antes.jefe, despues.jefe);
  t('cuentas de cobro, pagos, cargos, alertas y avisos: mismos conteos y mismos montos', d1.filter((k) => k !== 'pagos_app').length === 0, d1.join(', '));
  t(`lo que lee la app de Pagos de cada cuenta sale IDÉNTICO (${antes.f.cuentas} cuentas)`, !d1.includes('pagos_app'));
  t(`la lista y el balance del jefe traen lo MISMO, pieza por pieza (${Object.keys(antes.jefe).length} lecturas)`, d2.length === 0, d2.length + ' distintas');

  // ── 4. Apagado, nadie ve nada ──────────────────────────────────────────────
  console.log(`\n4 · Con el programa ${ya && o.encendido ? 'como está' : 'apagado'}`);
  const [drv] = await q(`SELECT id FROM public.profiles WHERE role::text = 'driver' AND deleted_at IS NULL AND is_active IS DISTINCT FROM false LIMIT 1`);
  // Quien invita en el ensayo: un tripulante con cuenta de cobro activa; e invitados de su
  // misma organización que no sean referidos de nadie (primero los que ya pagaron alguna vez).
  const [A] = await q(`SELECT ap.id aux, p.id perfil, p.organization_id org
      FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id
      JOIN public.auxiliar_billing ab ON ab.auxiliar_profile_id = ap.id AND ab.active
     WHERE p.role::text = 'auxiliar' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false
       AND NOT EXISTS (SELECT 1 FROM public.aux_referrals r WHERE r.referrer_aux_id = ap.id OR r.referred_aux_id = ap.id)
     ORDER BY (SELECT count(*) FROM public.billing_statements s WHERE s.auxiliar_profile_id = ap.id) DESC, ap.id LIMIT 1`);
  if (!ya || !o.encendido) {
    if (A) {
      const r = await como(A.perfil, `SELECT public.aux_referrals_my_state() s`);
      t('un tripulante recibe «apagado» y nada más', !r.error && r.rows[0].s && r.rows[0].s.enabled === false && Object.keys(r.rows[0].s).length === 1, r.error ? r.error.message : Object.keys(r.rows[0].s || {}).join(','));
      const u = await como(A.perfil, `SELECT public.aux_referrals_use(1)`);
      t('y no puede usar referidos', !!u.error, 'lo dejó');
    }
    for (const j of jefes.slice(0, 1)) {
      const r = await como(j.jefe, `SELECT public.admin_referrals_list() j`);
      t('el jefe abre Referidos: apagado, con los tres premios', !r.error && r.rows[0].j.enabled === false && JSON.stringify(r.rows[0].j.ladder) === JSON.stringify(PREMIOS) && Array.isArray(r.rows[0].j.rows), r.error ? r.error.message : JSON.stringify({ enabled: r.rows[0].j.enabled, ladder: r.rows[0].j.ladder }));
    }
  }
  if (drv) {
    const r1 = await como(drv.id, `SELECT public.admin_referrals_list()`);
    const r2 = await como(drv.id, `SELECT public.aux_referrals_use(1)`);
    t('un conductor no entra a lo del jefe ni usa referidos', !!r1.error && !!r2.error, 'alguna pasó');
  }
  if (A) {
    const r = await como(A.perfil, `SELECT public.admin_referrals_list()`);
    t('un tripulante no entra a lo del jefe', !!r.error, 'pasó');
  }

  // ── 5. ENSAYO con el programa encendido (se deshace SIEMPRE) ────────────────
  console.log('\n5 · Ensayo con el programa encendido y tripulantes de esta base (se deshace)');
  if (!A) console.log('  · aquí no hay un tripulante con cuenta de cobro activa y sin referidos: el ensayo se probó en la base local (_verify-0190.mjs)');
  else {
    const [jefeA] = jefes.filter((j) => j.org === A.org);
    const invitados = await q(`SELECT ap.id aux, EXISTS (SELECT 1 FROM public.billing_statements s WHERE s.auxiliar_profile_id = ap.id AND s.paid_at IS NOT NULL AND s.amount_cop - s.discount_cop > 0) pago
        FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id
       WHERE p.organization_id = $1 AND p.role::text = 'auxiliar' AND p.deleted_at IS NULL AND ap.id <> $2
         AND NOT EXISTS (SELECT 1 FROM public.aux_referrals r WHERE r.referred_aux_id = ap.id OR r.referrer_aux_id = ap.id)
       ORDER BY 2 DESC, ap.id LIMIT 5`, [A.org, A.aux]);
    await c.query('SAVEPOINT ensayo');
    try {
      await c.query(`UPDATE public.app_settings SET aux_referrals_enabled = true, aux_referrals_ladder = DEFAULT WHERE id = 'singleton'`);
      let s0 = await comoDeja(A.perfil, `SELECT public.aux_referrals_my_state() s`);
      if (s0.error) throw new Error('my_state falló: ' + s0.error.message);
      s0 = s0.rows[0].s;
      t('encendido: el tripulante recibe su código, los tres premios y a qué cuenta irían', s0.enabled === true && typeof s0.code === 'string' && s0.code.length >= 4 && JSON.stringify(s0.ladder) === JSON.stringify(PREMIOS) && s0.available === 0 && !!s0.target, JSON.stringify({ enabled: s0.enabled, code: !!s0.code, ladder: s0.ladder, available: s0.available, target: !!s0.target }));
      console.log(`  · su cuenta de destino: ${s0.target && s0.target.periodStart ? 'corte ' + s0.target.periodStart : 'sin cuenta'}${s0.target && s0.target.open ? ' (ya abierta)' : ''}${s0.target && s0.target.locked ? ' (bloqueada)' : ''} · mensualidad conocida: ${s0.baseCOP != null ? 'sí' : 'no'}`);
      let listos = 0;
      for (const i of invitados) {
        const r = await comoDeja(jefeA.jefe, `SELECT public.admin_referrals_link($1, $2) j`, [i.aux, A.aux]);
        if (r.error) { t('el jefe registra un referido a mano', false, r.error.message); break; }
        if (r.rows[0].j.qualified === true) listos++;
        if (r.rows[0].j.qualified !== i.pago) t('queda disponible solo si el invitado ya pagó alguna mensualidad', false, `pagó=${i.pago} disponible=${r.rows[0].j.qualified}`);
      }
      t(`el jefe registra ${invitados.length} referidos a mano; ${listos} ya cuentan (su invitado pagó)`, invitados.length > 0);
      let s = (await comoDeja(A.perfil, `SELECT public.aux_referrals_my_state() s`)).rows[0].s;
      t(`el tripulante los ve: ${listos} para usar, ${invitados.length - listos} esperando el primer pago`, s.available === listos && s.waiting === invitados.length - listos && s.referrals.length === invitados.length, JSON.stringify({ available: s.available, waiting: s.waiting }));
      // Para ensayar los tres premios aquí mismo, los que esperan se dan por pagados (dentro del ensayo, que se deshace).
      if (listos < invitados.length) {
        await c.query(`UPDATE public.aux_referrals SET qualified_at = now() WHERE referrer_aux_id = $1 AND qualified_at IS NULL`, [A.aux]);
        listos = invitados.length;
        s = (await comoDeja(A.perfil, `SELECT public.aux_referrals_my_state() s`)).rows[0].s;
        t(`(para el ensayo, los que esperaban se dan por pagados: ${listos} para usar)`, s.available === listos && s.waiting === 0, JSON.stringify({ available: s.available, waiting: s.waiting }));
      }
      const puede = s.target && !s.target.locked && !s.target.reason;
      if (!puede) console.log('  · su cuenta de destino no admite referidos ahora mismo: no se ensaya «usar» aquí (probado en la base local)');
      else {
        if (listos >= 2) {
          const r = await comoDeja(A.perfil, `SELECT public.aux_referrals_use(2) s`);
          t('pedir 2 juntos: la base dice «se usan de a 1, 3 o 5»', !!r.error && /se usan de a 1, 3 o 5 en una misma cuenta/.test(r.error.message), r.error ? r.error.message : 'lo dejó');
        }
        if (listos >= 1) {
          const r = await comoDeja(A.perfil, `SELECT public.aux_referrals_use(1) s`);
          const x = r.error ? null : r.rows[0].s;
          t(`usar 1: queda 1 en uso con el 10 % y ${listos - 1} guardados`, !!x && x.inUse === 1 && x.inUsePct === 10 && x.available === listos - 1, r.error ? r.error.message : JSON.stringify({ inUse: x.inUse, pct: x.inUsePct, available: x.available }));
          if (x && x.target && x.target.applied) {
            const [st] = await q(`SELECT amount_cop a, discount_cop d, referral_count n, referral_pct pct, discount_note nota FROM public.billing_statements WHERE id = $1`, [x.target.statementId]);
            t('su cuenta abierta quedó con «Referidos (1) · 10 %» y el descuento que da la cuenta', st.n === 1 && st.pct === 10 && st.nota === 'Referidos (1) · 10 %' && Number(st.d) === Number(x.discountCOP) && Number(st.d) > 0 && Number(st.d) <= Number(st.a), JSON.stringify({ n: st.n, pct: st.pct }));
          } else console.log('  · su cuenta del próximo corte todavía no está abierta: el referido queda reservado y entra cuando abra');
        }
        if (listos >= 3) {
          const r = await comoDeja(A.perfil, `SELECT public.aux_referrals_use(3) s`);
          const x = r.error ? null : r.rows[0].s;
          t('usar 3: quedan 3 en uso con el 50 % (no 10 + 10 + 10)', !!x && x.inUse === 3 && x.inUsePct === 50, r.error ? r.error.message : JSON.stringify({ inUse: x.inUse, pct: x.inUsePct }));
        }
        if (listos >= 4) {
          const r = await comoDeja(A.perfil, `SELECT public.aux_referrals_use(4) s`);
          t('pedir 4 juntos: tampoco', !!r.error && /se usan de a 1, 3 o 5/.test(r.error.message), r.error ? r.error.message : 'lo dejó');
        }
        if (listos >= 5 && !(s.target && s.target.open)) {
          const r = await comoDeja(A.perfil, `SELECT public.aux_referrals_use(5) s`);
          const x = r.error ? null : r.rows[0].s;
          t('usar 5: quedan 5 en uso con el 100 % (mes gratis), reservados para la cuenta que viene', !!x && x.inUse === 5 && x.inUsePct === 100 && x.available === 0, r.error ? r.error.message : JSON.stringify({ inUse: x.inUse, pct: x.inUsePct }));
          const r6 = await comoDeja(A.perfil, `SELECT public.aux_referrals_use(6) s`);
          t('pedir 6: no hay más de 5 por cuenta', !!r6.error, 'lo dejó');
        }
        if (listos >= 1) {
          const r = await comoDeja(A.perfil, `SELECT public.aux_referrals_use(0) s`);
          const x = r.error ? null : r.rows[0].s;
          t('dejar de usarlos: vuelven todos a disponibles', !!x && x.inUse === 0 && x.available === listos, r.error ? r.error.message : JSON.stringify({ inUse: x.inUse, available: x.available }));
        }
      }
      const l = await comoDeja(jefeA.jefe, `SELECT public.admin_referrals_list() j`);
      t('el jefe los ve en su lista', !l.error && l.rows[0].j.enabled === true && l.rows[0].j.rows.length >= invitados.length, l.error ? l.error.message : String(l.rows[0].j.rows.length));
    } catch (e) {
      t('el ensayo corre sin romperse', false, e.message);
    } finally {
      await c.query('ROLLBACK TO SAVEPOINT ensayo').catch(async () => { /* la transacción quedó abortada: el ROLLBACK general la limpia */ });
      await c.query(`RESET ROLE`).catch(() => {});
    }
    const final = await foto();
    const d3 = distinto(antes.f, final.f), d4 = distinto(antes.jefe, final.jefe);
    t('el ensayo se deshizo entero: todo vuelve a salir idéntico a como estaba', d3.length === 0 && d4.length === 0, d3.concat(d4.length ? [d4.length + ' lecturas del jefe'] : []).join(', '));
    const [fin] = await q(`SELECT aux_referrals_enabled e FROM public.app_settings WHERE id = 'singleton'`);
    if (!ya) t('y el programa queda apagado', fin.e === false, String(fin.e));
  }

  if (fallas.length || !aplicar) {
    await c.query('ROLLBACK');
    console.log(fallas.length ? `\nNO se aplicó: ${fallas.length} comprobación(es) fallaron.` : '\nEN SECO: todo bien, no se guardó (use --aplicar).');
  } else {
    await c.query('COMMIT');
    await c.query(`NOTIFY pgrst, 'reload schema'`).catch(() => {});
    console.log(`\nGUARDADO en ${amb} · ${hm(new Date())}.`);
    if (encender) {
      const r = await q(`UPDATE public.app_settings SET aux_referrals_enabled = true WHERE id = 'singleton' RETURNING aux_referrals_enabled e, aux_referrals_ladder::int[] l`);
      console.log(`Programa ENCENDIDO en dev (premios ${JSON.stringify(r[0].l)}). Se apaga en Rutas › Equipo › Referidos › Programa.`);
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
