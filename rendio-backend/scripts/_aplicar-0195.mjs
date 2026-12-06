// 0195 · Finanzas ve las cuentas de cobro y los comprobantes (solo lectura).
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0195.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0195.mjs --aplicar
//   PRODUCCIÓN (solo con su OK, y con un respaldo en carpeta nueva antes):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0195.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0195.mjs --produccion --aplicar
//
// 0195 NO cambia filas ni tablas: mueve el cuerpo de admin_billing_balance a una
// función interna (billing_balance_json), crea finanzas_billing_balance y agrega dos
// políticas de LECTURA (billing_proofs y el bucket payment-proofs) para finanzas.
//
// Todo va en UNA transacción. Antes de tocar nada:
//   · guarda la función del balance que haya (respaldo-balance-<ambiente>-<fecha>.sql,
//     junto a este script);
//   · comprueba que esa función es la de 0103 (por su huella) o ya la de 0195. Si es
//     OTRA versión, NO se aplica: alguien la cambió y hay que mirarla primero.
// Después compara: el balance que recibe un jefe de cada organización tiene que
// salir IDÉNTICO antes y después, y el de finanzas igual al del jefe. Solo con
// --aplicar se confirma; en seco se deshace.
// La migración se corre en DOS tandas dentro de la misma transacción: primero las
// funciones y las comparaciones de balances (lo que demora), y de últimas las dos
// políticas con sus lecturas (rápidas). Crear una política pide un candado sobre
// billing_proofs y storage.objects: así ese candado dura un instante y no frena a
// quien esté subiendo una foto o un comprobante mientras tanto.
// No imprime nombres ni valores de nadie: solo conteos y si coincide o no.
import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';

const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
const MD5_0103 = 'c699be203c9441a693542378183ee7f7';   // md5(prosrc) de admin_billing_balance en 0103 (_gen-0195.py; comprobado en la base local)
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
console.log(aplicar ? `\n== APLICANDO 0195 en ${amb} ==` : `\n== 0195 EN SECO contra ${amb} (se deshace) ==`);
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); };
const hm = (x) => new Date(x).toLocaleString('en-GB', { timeZone: 'America/Bogota', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const orden = (x) => (Array.isArray(x) ? x.map(orden) : x && typeof x === 'object' ? Object.keys(x).sort().reduce((o, k) => { o[k] = orden(x[k]); return o; }, {}) : x);
const igual = (a, b) => JSON.stringify(orden(a)) === JSON.stringify(orden(b));
// La función del balance (la de 0103, sin tocar) ordena «Comprobantes y pagos» por la
// hora, y cuando dos tienen EXACTAMENTE la misma hora (el jefe marcó pagado
// adjuntando el comprobante: los dos nacen en el mismo instante) no promete cuál va
// primero: puede cambiar de una llamada a otra. Se vio en producción el 6-dic. Por
// eso dos balances son «el mismo» si traen lo mismo y solo cambia el orden ENTRE
// renglones empatados (misma hora en payments; mismo nombre y corte en rows…).
const LLAVE = { payments: (x) => String(x.at), rows: (x) => x.name + '|' + x.periodStart, bySector: (x) => String(x.sector), withoutStatement: (x) => String(x.name) };
function mismo(a, b) {
  if (igual(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const A = { ...a }, B = { ...b };
  for (const [k, llave] of Object.entries(LLAVE)) {
    const x = a[k], y = b[k];
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
    if (x.some((e, i) => llave(e) !== llave(y[i]))) return false;        // el orden por su llave no cambió
    const canon = (l) => l.map((e) => JSON.stringify(orden(e))).sort();   // …y traen exactamente lo mismo
    if (canon(x).join('\n') !== canon(y).join('\n')) return false;
    delete A[k]; delete B[k];
  }
  return igual(A, B);
}
// EN QUÉ difieren dos balances: solo el camino del dato (sin nombres ni valores).
function difs(a, b, ruta = '', out = []) {
  if (out.length >= 10) return out;
  if (Array.isArray(a) && Array.isArray(b)) { if (a.length !== b.length) out.push(`${ruta}: ${a.length} y ${b.length} elementos`); else a.forEach((x, i) => difs(x, b[i], `${ruta}[${i}]`, out)); }
  else if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) difs(a[k], b[k], ruta ? ruta + '.' + k : k, out); }
  else if (JSON.stringify(a) !== JSON.stringify(b)) out.push(ruta);
  return out;
}
// Llamar una función como la llamaría la app con la sesión de ese perfil (y dejar todo como estaba).
// Va en UNA sola ida a la base (cinco sentencias juntas): así el candado de las
// políticas dura lo mínimo. Por eso los parámetros van escritos dentro de la
// consulta; solo se aceptan uuid y fechas (nada que venga de una persona).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const literal = (v) => { if (v === null || v === undefined) return 'NULL'; const x = String(v); if (!UUID.test(x) && !/^\d{4}-\d{2}-\d{2}$/.test(x)) throw new Error('parámetro que no es uuid ni fecha: ' + x.slice(0, 20)); return `'${x}'`; };
async function como(perfil, sql, params = []) {
  if (!UUID.test(String(perfil))) throw new Error('perfil que no es uuid');
  const lote = `SAVEPOINT quien; SELECT set_config('request.jwt.claims', '{"sub":"${perfil}","role":"authenticated"}', true); SET LOCAL ROLE authenticated; `
    + sql.replace(/\$(\d+)/g, (_, n) => literal(params[n - 1])) + `; ROLLBACK TO SAVEPOINT quien;`;
  try { const r = await c.query(lote); return { rows: r[3].rows }; }
  catch (e) { await c.query('ROLLBACK TO SAVEPOINT quien'); return { error: e }; }
}

try {
  const [f] = await q(`SELECT md5(p.prosrc) m, pg_get_functiondef(p.oid) def, p.prosrc ~ '-- 0195' ya
                         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                        WHERE n.nspname = 'public' AND p.proname = 'admin_billing_balance'`);
  if (!f) throw new Error('no existe admin_billing_balance en esta base');
  const resp = new URL(`./respaldo-balance-${prod ? 'produccion' : 'dev'}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.sql`, import.meta.url);
  writeFileSync(resp, f.def);
  console.log('  · respaldo de admin_billing_balance():', resp.pathname);
  t(`la función que hay es la de 0103 (huella ${MD5_0103.slice(0, 8)}…) o ya la de 0195`, f.m === MD5_0103 || f.ya, `huella ${f.m}: es otra versión; no la piso sin mirarla`);
  if (fallas.length) throw new Error('la función del balance no es la esperada');
  const [dep] = await q(`SELECT to_regprocedure('public.payout_actor(text[])') IS NOT NULL actor, to_regprocedure('public.payout_reader_org()') IS NOT NULL lector,
      EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type ty ON ty.oid = e.enumtypid WHERE ty.typname = 'user_role' AND e.enumlabel = 'finanzas') rol`);
  t('la base ya tiene el perfil finanzas y la Caja (0187 y 0188), de las que 0195 depende', dep.actor && dep.lector && dep.rol, JSON.stringify(dep));
  if (fallas.length) throw new Error('faltan 0187/0188');

  // REPEATABLE READ = todo se lee de UNA misma foto. Con la operación en vivo entran
  // reservas y comprobantes a cada rato, y el balance cuenta los viajes reservados:
  // sin esto, dos lecturas con un segundo de diferencia pueden no dar igual.
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await c.query(`SET LOCAL lock_timeout = '8s'`);

  // Un jefe activo por organización que tenga cuentas de cobro, y sus cuentas de finanzas.
  const jefes = await q(`SELECT DISTINCT ON (p.organization_id) p.organization_id org, p.id jefe
      FROM public.profiles p WHERE p.role::text = 'admin' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false
       AND EXISTS (SELECT 1 FROM public.billing_statements s WHERE s.organization_id = p.organization_id)
     ORDER BY p.organization_id, p.created_at`);
  const finanzas = await q(`SELECT p.id, p.organization_id org FROM public.profiles p
      WHERE p.role::text = 'finanzas' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false`);
  const MESES = (await q(`SELECT to_char(d, 'YYYY-MM-DD') m FROM generate_series(date_trunc('month', public.billing_today()) - interval '2 months', date_trunc('month', public.billing_today()) + interval '1 month', interval '1 month') d`)).map((x) => x.m);
  console.log(`  · organizaciones con cuentas de cobro: ${jefes.length} · cuentas de finanzas activas: ${finanzas.length} · meses que se comparan: ${MESES.join(', ')}`);

  console.log('\n1 · ANTES');
  const antes = {};
  for (const j of jefes) for (const m of MESES) {
    const r = await como(j.jefe, `SELECT public.admin_billing_balance($1::date) j`, [m]);
    if (r.error) throw new Error('el balance del jefe falló antes de aplicar: ' + r.error.message);
    antes[j.org + m] = r.rows[0].j;
  }
  const cuantas = Object.values(antes).reduce((a, b) => a + ((b.rows || []).length), 0);
  console.log(`  · balances leídos: ${Object.keys(antes).length} (${cuantas} cuentas de cobro en total)`);
  for (const fz of finanzas) {
    const r = await como(fz.id, `SELECT count(*)::int n FROM public.billing_proofs`);
    t('hoy finanzas no lee ningún comprobante (o 0195 ya estaba)', f.ya || (!r.error && r.rows[0].n === 0), r.error ? r.error.message : String(r.rows[0].n));
  }

  const SQL = readFileSync(new URL('../supabase/migrations/0195_finanzas_ve_cobros.sql', import.meta.url), 'utf8')
    .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, '');
  const corte = SQL.indexOf('\n-- ── 3. ');
  if (corte < 0 || !/CREATE POLICY p_billing_proofs_select_finanzas/.test(SQL.slice(corte)) || /CREATE POLICY/.test(SQL.slice(0, corte))) throw new Error('no encontré dónde empiezan las políticas en la migración');

  // ── Tanda 1: las funciones (sin candados de tablas) ──
  await c.query(SQL.slice(0, corte));

  console.log('\n2 · Las funciones: el jefe recibe lo mismo; finanzas, lo mismo que su jefe');
  const [o] = await q(`SELECT
      has_function_privilege('authenticated', 'public.admin_billing_balance(date)', 'EXECUTE') jefe_fn,
      has_function_privilege('authenticated', 'public.finanzas_billing_balance(date)', 'EXECUTE') fin_fn,
      has_function_privilege('anon', 'public.finanzas_billing_balance(date)', 'EXECUTE') fin_anon,
      has_function_privilege('authenticated', 'public.billing_balance_json(uuid, date)', 'EXECUTE') interna`);
  t('la app puede llamar el balance del jefe y el de finanzas; sin sesión, no', o.jefe_fn && o.fin_fn && !o.fin_anon, JSON.stringify(o));
  t('la función interna NO se puede llamar desde la app', o.interna === false);
  let iguales = 0, total = 0; const dj = [];
  for (const j of jefes) for (const m of MESES) {
    total++;
    const r = await como(j.jefe, `SELECT public.admin_billing_balance($1::date) j`, [m]);
    if (!r.error && mismo(r.rows[0].j, antes[j.org + m])) iguales++;
    else dj.push(m + ': ' + (r.error ? 'ERROR ' + r.error.message : difs(antes[j.org + m], r.rows[0].j).join(', ')));
  }
  t(`el balance del jefe sale IDÉNTICO antes y después (${iguales} de ${total})`, iguales === total, dj.join(' · '));
  for (const fz of finanzas) {
    let ok = 0, empates = 0; const df = [];
    for (const m of MESES) {
      const r = await como(fz.id, `SELECT public.finanzas_billing_balance($1::date) j`, [m]);
      if (!r.error && (antes[fz.org + m] === undefined || mismo(r.rows[0].j, antes[fz.org + m]))) { ok++; if (antes[fz.org + m] !== undefined && !igual(r.rows[0].j, antes[fz.org + m])) empates++; }
      else df.push(m + ': ' + (r.error ? 'ERROR ' + r.error.message : difs(antes[fz.org + m], r.rows[0].j).join(', ')));
    }
    t(`una cuenta de finanzas recibe el mismo balance que el jefe de su organización (${ok} de ${MESES.length} meses)`, ok === MESES.length, df.join(' · '));
    if (empates) console.log(`  · en ${empates} de esos meses hay comprobante y pago con la misma hora y vinieron en otro orden: mismo contenido`);
  }

  // Lo que no depende de las políticas se averigua antes de crearlas.
  for (const fz of finanzas) {
    fz.comprobantes = (await q(`SELECT count(*)::int n FROM public.billing_proofs WHERE organization_id = $1`, [fz.org]))[0].n;
    fz.archivos = (await q(`SELECT count(*)::int n FROM storage.objects WHERE bucket_id = 'payment-proofs' AND (storage.foldername(name))[1] = $1`, [fz.org]))[0].n;
  }
  const [drv] = await q(`SELECT id FROM public.profiles WHERE role::text = 'driver' AND deleted_at IS NULL AND is_active IS DISTINCT FROM false LIMIT 1`);
  const [aux] = await q(`SELECT p.id, ap.id aux FROM public.profiles p JOIN public.auxiliar_profiles ap ON ap.profile_id = p.id WHERE p.role::text = 'auxiliar' AND p.deleted_at IS NULL LIMIT 1`);

  // ── Tanda 2: las dos políticas (candado corto) y sus lecturas, que son rápidas ──
  const t0 = Date.now();
  await c.query(SQL.slice(corte));

  console.log('\n3 · Las políticas: finanzas lee lo de su organización y nada más');
  const [pz] = await q(`SELECT
      (SELECT count(*)::int FROM pg_policies WHERE policyname IN ('p_billing_proofs_select_finanzas', 'p_payment_proofs_select_finanzas') AND cmd = 'SELECT') pol,
      (SELECT public FROM storage.buckets WHERE id = 'payment-proofs') publico`);
  t('quedaron las dos políticas, solo de lectura', pz.pol === 2, String(pz.pol));
  t('el bucket de comprobantes sigue privado', pz.publico === false, String(pz.publico));
  for (const fz of finanzas) {
    const pr = await como(fz.id, `SELECT count(*)::int n, count(*) FILTER (WHERE organization_id <> $1)::int ajenos FROM public.billing_proofs`, [fz.org]);
    t(`lee los comprobantes de su organización (${fz.comprobantes}) y ninguno ajeno`, !pr.error && pr.rows[0].n === fz.comprobantes && pr.rows[0].ajenos === 0, pr.error ? pr.error.message : JSON.stringify(pr.rows[0]));
    const ar = await como(fz.id, `SELECT count(*)::int n, count(*) FILTER (WHERE (storage.foldername(name))[1] <> $1)::int ajenos FROM storage.objects WHERE bucket_id = 'payment-proofs'`, [fz.org]);
    t(`ve los archivos de comprobantes de su organización (${fz.archivos}) y ninguno ajeno`, !ar.error && ar.rows[0].n === fz.archivos && ar.rows[0].ajenos === 0, ar.error ? ar.error.message : JSON.stringify(ar.rows[0]));
    const no = await como(fz.id, `SELECT public.admin_billing_list()`);
    const no2 = await como(fz.id, `SELECT public.admin_billing_review_proof('00000000-0000-4000-8000-000000000000'::uuid, true, NULL)`);
    t('y sigue sin poder usar las funciones del jefe (lista, aprobar)', !!no.error && !!no2.error, 'alguna pasó');
  }
  if (!finanzas.length) console.log('  · aquí no hay cuentas de finanzas activas: esa parte se probó en la base local (_verify-0195-pglite.mjs)');
  // Un conductor y un tripulante cualquiera: nada.
  if (drv) {
    const r1 = await como(drv.id, `SELECT public.finanzas_billing_balance(NULL)`);
    const r2 = await como(drv.id, `SELECT count(*)::int n FROM public.billing_proofs`);
    t('un conductor no puede pedir el balance ni lee comprobantes', !!r1.error && !r2.error && r2.rows[0].n === 0, r1.error ? String(r2.rows && r2.rows[0].n) : 'el balance le respondió');
  }
  if (aux) {
    const r1 = await como(aux.id, `SELECT public.finanzas_billing_balance(NULL)`);
    const r2 = await como(aux.id, `SELECT count(*) FILTER (WHERE auxiliar_profile_id <> $1)::int ajenos FROM public.billing_proofs`, [aux.aux]);
    t('un tripulante no puede pedir el balance ni lee comprobantes ajenos', !!r1.error && !r2.error && r2.rows[0].ajenos === 0, r1.error ? String(r2.rows && r2.rows[0].ajenos) : 'el balance le respondió');
  }
  console.log(`  · el candado de las políticas duró ${((Date.now() - t0) / 1000).toFixed(1)} s`);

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
