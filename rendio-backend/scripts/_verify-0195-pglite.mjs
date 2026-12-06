// 0195 · Finanzas ve las cuentas de cobro y los comprobantes — verificación en la
// base LOCAL (PGlite). Sin red: nunca toca dev ni producción. Gente FICTICIA.
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0195-pglite.mjs [--fixture]
//
// Con --fixture guarda en scripts/fixtures/finanzas-cobros.json lo que la base le
// responde a finanzas (el balance de tres meses y los archivos): las pruebas de
// pantalla (_smoke-finanzas-cobros-dom.mjs y _capturas-finanzas-cobros.mjs) pintan
// con ESO, no con una forma inventada.
//
// Arma la base en memoria con las migraciones 0001–0194, crea dos organizaciones
// con sus cuentas de cobro, comprobantes y archivos, mira qué ve cada perfil ANTES,
// aplica 0195 (dos veces: es idempotente) y comprueba:
//   · el jefe recibe EXACTAMENTE el mismo balance que antes;
//   · finanzas recibe ese mismo balance, solo de su organización, y puede leer los
//     comprobantes y abrir los archivos de su organización;
//   · finanzas NO puede aprobar, rechazar, marcar pagado ni escribir nada;
//   · conductor y tripulante siguen sin ver cuentas ajenas;
//   · el down deja todo como estaba.
// Qué NO cubre: PostgREST, el JWT real y el Storage de verdad (aquí `storage` es un
// doble con la misma tabla y las mismas políticas; el enlace firmado no existe).
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const UP = '0195_finanzas_ve_cobros.sql';
const DOWN = path.join(AQUI, '..', 'down_migrations', '0195_finanzas_ve_cobros.down.sql');
const MD5_0103 = 'c699be203c9441a693542378183ee7f7';   // el cuerpo de admin_billing_balance en 0103 (_gen-0195.py)
const HOY = '2026-12-06', DIC = '2026-12-01', NOV = '2026-11-01';

const { db } = await abrirBase({ hasta: 194 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const val = async (s, p) => { const r = await one(s, p); return r ? Object.values(r)[0] : undefined; };

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };
const igual = (a, b) => JSON.stringify(orden(a)) === JSON.stringify(orden(b));
function orden(x) {
  if (Array.isArray(x)) return x.map(orden);
  if (x && typeof x === 'object') return Object.keys(x).sort().reduce((o, k) => { o[k] = orden(x[k]); return o; }, {});
  return x;
}

// Quién llama: el token de la app (o nadie = el sistema).
const como = async (perfil) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [perfil ? JSON.stringify({ sub: perfil, role: 'authenticated' }) : '']);
const sistema = () => como(null);
// Lo que hace la sesión de la app: rol authenticated, con RLS y con sus GRANT.
async function sesion(perfil, s, p) {
  await como(perfil);
  await db.exec('SET ROLE authenticated');
  try { return { rows: await q(s, p) }; }
  catch (e) { return { error: e }; }
  finally { await db.exec('RESET ROLE'); await sistema(); }
}
const ve = async (perfil, s, p) => { const r = await sesion(perfil, s, p); if (r.error) throw r.error; return r.rows; };
const niega = async (perfil, s, p) => { const r = await sesion(perfil, s, p); return r.error ? (r.error.code || r.error.message) : null; };
const huella = async (fn) => val(`SELECT md5(p.prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = $1`, [fn]);

// El doble de Storage no trae permisos de tabla: en Supabase `authenticated` sí lee
// y sube en storage.objects, y la RLS decide qué filas.
await db.exec(`GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated`);
await q(`SELECT set_config('rendio.billing_today', $1, false)`, [HOY]);

// ── El mundo ────────────────────────────────────────────────────────────────
console.log('\nEl mundo de la prueba (hoy = ' + HOY + ')');
const A = await fixtures(db, { auxName: 'Laura Pagada' });
const jefe = await user(db, A.org, 'admin', 'Julián Jefe');
const astrid = await user(db, A.org, 'finanzas', 'Astrid Finanzas');
const suspendida = await user(db, A.org, 'finanzas', 'Finanzas Suspendida');
await q(`UPDATE public.profiles SET is_active = false WHERE id = $1`, [suspendida]);
const trip = async (org, res, name) => {
  const u = await user(db, org, 'auxiliar', name);
  return { u, a: (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, res])).id, name };
};
const LAURA = { u: A.auxUser, a: A.aux, name: 'Laura Pagada' };
const VECINA = { u: A.vecinoUser, a: A.vecino, name: 'Vecina de El Olivar' };
const RECHAZADA = await trip(A.org, A.olivar, 'Rita Rechazada');
const EFECTIVO = await trip(A.org, A.olivar, 'Elena Efectivo');
const PENDIENTE = await trip(A.org, A.olivar, 'Pedro Pendiente');
const PAUSADO = await trip(A.org, A.olivar, 'Bruno Pausado');
const SINCUENTA = await trip(A.org, A.olivar, 'Nora Sin Cuenta');

// La otra organización, con su jefe, su finanzas y una tripulante con comprobante.
const orgB = (await one(`INSERT INTO public.organizations (name, slug) VALUES ('Otra empresa', 'otra-' || substr(md5(random()::text), 1, 6)) RETURNING id`)).id;
const resB = (await one(`INSERT INTO public.residences (organization_id, name, latitude, longitude, sector) VALUES ($1, 'Conjunto de Otra', 6.15, -75.38, 'Rionegro') RETURNING id`, [orgB])).id;
const jefeB = await user(db, orgB, 'admin', 'Jefe de Otra');
const finB = await user(db, orgB, 'finanzas', 'Finanzas de Otra');
const AJENA = await trip(orgB, resB, 'Ana Ajena');

// Cuentas, cuentas de cobro, comprobantes y pagos: por las funciones de la app.
const rpc = async (perfil, s, p) => { await como(perfil); try { return await q(s, p); } finally { await sistema(); } };
const cuenta = (j, X, desde, due = null, grace = null) => rpc(j, `SELECT public.admin_billing_save_account($1, NULL, 1::smallint, $3::smallint, NULL, $4::smallint, true, NULL, $2::date)`, [X.a, desde, due, grace]);
const abrir = async (j, X, corte) => (await rpc(j, `SELECT public.admin_billing_open_statement($1, $2::date) j`, [X.a, corte]))[0].j;
const stDe = async (X, corte) => val(`SELECT id FROM public.billing_statements WHERE auxiliar_profile_id = $1 AND period_start = $2::date`, [X.a, corte]);
// El archivo «sube» al bucket (lo hace Storage, aquí a mano) y el tripulante lo registra.
async function comprobante(org, X, st, archivo, declarado) {
  const ruta = [org, X.u, st, archivo].join('/');
  await q(`INSERT INTO storage.objects (bucket_id, name) VALUES ('payment-proofs', $1)`, [ruta]);
  const r = (await rpc(X.u, `SELECT public.aux_billing_submit_proof($1, $2, 'Bancolombia', NULL, 'image/jpeg', 12345, $3) j`, [st, ruta, declarado]))[0].j;
  return { id: r.proofId, ruta };
}

await rpc(jefe, `SELECT public.admin_billing_save_sector_rate('Rionegro', 470000, 20000)`);
await rpc(jefeB, `SELECT public.admin_billing_save_sector_rate('Rionegro', 600000, 25000)`);
await cuenta(jefe, LAURA, NOV); await cuenta(jefe, VECINA, DIC); await cuenta(jefe, EFECTIVO, DIC); await cuenta(jefe, PENDIENTE, DIC);
await cuenta(jefe, RECHAZADA, DIC, 2, 5);                                  // vence el 3-dic → hoy está en mora
await cuenta(jefe, PAUSADO, DIC, 0, 0);                                    // venció el 1-dic y sin gracia → hoy está pausado
await cuenta(jefe, SINCUENTA, DIC);                                        // cuenta activa, pero nadie le abrió la de diciembre
await cuenta(jefeB, AJENA, DIC);
await abrir(jefe, LAURA, NOV);
for (const X of [LAURA, VECINA, RECHAZADA, EFECTIVO, PENDIENTE, PAUSADO]) await abrir(jefe, X, DIC);
await abrir(jefeB, AJENA, DIC);

const stLauraNov = await stDe(LAURA, NOV), stLaura = await stDe(LAURA, DIC), stVecina = await stDe(VECINA, DIC);
const stRechazada = await stDe(RECHAZADA, DIC), stEfectivo = await stDe(EFECTIVO, DIC), stAjena = await stDe(AJENA, DIC);
await rpc(jefe, `SELECT public.admin_billing_adjust_statement($1, NULL, 30000, 'Canje de puntos')`, [await stDe(PENDIENTE, DIC)]);   // un descuento
await rpc(jefe, `SELECT public.admin_billing_mark_paid($1, 'Transferencia', NULL, '2026-11-04'::date, NULL)`, [stLauraNov]);
const pLaura = await comprobante(A.org, LAURA, stLaura, 'laura.jpg', 470000);
await rpc(jefe, `SELECT public.admin_billing_review_proof($1, true, NULL)`, [pLaura.id]);          // aprobado → pagada
const pVecina = await comprobante(A.org, VECINA, stVecina, 'vecina.jpg', 470000);                  // queda en revisión
const pRech = await comprobante(A.org, RECHAZADA, stRechazada, 'rita.jpg', 400000);
await rpc(jefe, `SELECT public.admin_billing_review_proof($1, false, 'El monto no coincide')`, [pRech.id]);
await rpc(jefe, `SELECT public.admin_billing_mark_paid($1, 'Efectivo', NULL, '2026-12-05'::date, 'Pagó en efectivo')`, [stEfectivo]);
const pAjena = await comprobante(orgB, AJENA, stAjena, 'ajena.jpg', 600000);
// Un archivo de la Caja (otro bucket) de cada organización: no se debe mezclar.
await q(`INSERT INTO storage.objects (bucket_id, name) VALUES ('payout-proofs', $1), ('payout-proofs', $2)`, [A.org + '/pagos/a.jpg', orgB + '/pagos/b.jpg']);

t('hay 7 cuentas de cobro en la organización de Astrid y 1 en la otra',
  (await val(`SELECT count(*)::int FROM public.billing_statements WHERE organization_id = $1`, [A.org])) === 7
  && (await val(`SELECT count(*)::int FROM public.billing_statements WHERE organization_id = $1`, [orgB])) === 1);
t('hay 3 comprobantes con su archivo en la de Astrid y 1 en la otra',
  (await val(`SELECT count(*)::int FROM public.billing_proofs WHERE organization_id = $1`, [A.org])) === 3
  && (await val(`SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'payment-proofs'`)) === 4);

const balance = async (perfil, fn, mes) => (await ve(perfil, `SELECT public.${fn}($1::date) j`, [mes]))[0].j;
const PROOFS = `SELECT id, organization_id, storage_path FROM public.billing_proofs ORDER BY storage_path`;
const ARCHIVOS = `SELECT bucket_id, name FROM storage.objects WHERE bucket_id = 'payment-proofs' ORDER BY name`;

// ── ANTES de 0195 ───────────────────────────────────────────────────────────
console.log('\nAntes de 0195 (como está hoy en producción)');
t('la función del balance es la de 0103 (la huella que espera el script de aplicar)', (await huella('admin_billing_balance')) === MD5_0103, await huella('admin_billing_balance'));
const antesDic = await balance(jefe, 'admin_billing_balance', DIC);
const antesNov = await balance(jefe, 'admin_billing_balance', NOV);
const antesVacio = await balance(jefe, 'admin_billing_balance', '2026-09-01');
const antesB = await balance(jefeB, 'admin_billing_balance', DIC);
t('el jefe ve el balance de diciembre: 6 cuentas, $2.820.000 facturados, $30.000 de descuento, 2 pagadas ($940.000), 4 sin pagar ($1.850.000)',
  antesDic.totals.statements === 6 && antesDic.totals.billedGrossCOP === 2820000 && antesDic.totals.discountsCOP === 30000 && antesDic.totals.netCOP === 2790000
  && antesDic.totals.collectedCOP === 940000 && antesDic.totals.paidCount === 2 && antesDic.totals.pendingCount === 4 && antesDic.totals.pendingCOP === 1850000, antesDic.totals);
t('…con 1 en revisión, 2 en mora (una de ellas pausada) y 1 persona sin cuenta de cobro este mes',
  antesDic.totals.reviewCount === 1 && antesDic.totals.overdueCount === 2 && antesDic.totals.pausedCount === 1 && antesDic.withoutStatement.length === 1, antesDic.totals);
t('finanzas NO puede pedir el balance del jefe', (await niega(astrid, `SELECT public.admin_billing_balance($1::date)`, [DIC])) === '42501');
t('finanzas no lee ningún comprobante', (await ve(astrid, PROOFS)).length === 0);
t('finanzas no ve ningún archivo de comprobantes', (await ve(astrid, ARCHIVOS)).length === 0);
t('el jefe lee los 3 comprobantes y ve los 3 archivos de su organización', (await ve(jefe, PROOFS)).length === 3 && (await ve(jefe, ARCHIVOS)).length === 3);

// ── Se aplica ───────────────────────────────────────────────────────────────
console.log('\n0195 se aplica (dos veces: no falla ni duplica)');
let err = null;
try { await aplicar(db, UP); await aplicar(db, UP); } catch (e) { err = e; }
t('la migración corre entera, dos veces', !err, err && err.message);
t('quedan las dos políticas nuevas, una sola vez cada una',
  (await val(`SELECT count(*)::int FROM pg_policies WHERE policyname IN ('p_billing_proofs_select_finanzas', 'p_payment_proofs_select_finanzas')`)) === 2);
t('las dos son solo de lectura (SELECT)',
  (await val(`SELECT count(*)::int FROM pg_policies WHERE policyname IN ('p_billing_proofs_select_finanzas', 'p_payment_proofs_select_finanzas') AND cmd = 'SELECT'`)) === 2);
t('el bucket de comprobantes sigue privado', (await val(`SELECT public FROM storage.buckets WHERE id = 'payment-proofs'`)) === false);

// ── El jefe: nada cambia ────────────────────────────────────────────────────
console.log('\nEl jefe después de 0195');
t('su balance de diciembre es EXACTAMENTE el de antes', igual(await balance(jefe, 'admin_billing_balance', DIC), antesDic));
t('el de noviembre también', igual(await balance(jefe, 'admin_billing_balance', NOV), antesNov));
t('y el de un mes sin cuentas', igual(await balance(jefe, 'admin_billing_balance', '2026-09-01'), antesVacio));
t('el jefe de la otra organización sigue viendo solo lo suyo, igual que antes', igual(await balance(jefeB, 'admin_billing_balance', DIC), antesB));
t('sigue leyendo sus 3 comprobantes y sus 3 archivos (ni más ni menos)', (await ve(jefe, PROOFS)).length === 3 && (await ve(jefe, ARCHIVOS)).length === 3);
t('y puede seguir aprobando: aprueba el de la vecina dentro de una prueba que se deshace', await (async () => {
  await db.exec('BEGIN');
  try { await rpc(jefe, `SELECT public.admin_billing_review_proof($1, true, NULL)`, [pVecina.id]); return (await val(`SELECT status FROM public.billing_proofs WHERE id = $1`, [pVecina.id])) === 'approved'; }
  catch (e) { return false; } finally { await db.exec('ROLLBACK'); await sistema(); }
})());

// ── Finanzas: ve ────────────────────────────────────────────────────────────
console.log('\nFinanzas (Astrid) después de 0195: lo que VE');
const fDic = await balance(astrid, 'finanzas_billing_balance', DIC);
t('recibe el mismo balance de diciembre que el jefe, dato por dato', igual(fDic, antesDic));
t('y el mismo de noviembre', igual(await balance(astrid, 'finanzas_billing_balance', NOV), antesNov));
t('sin mes pide el de hoy (diciembre)', igual((await ve(astrid, `SELECT public.finanzas_billing_balance() j`))[0].j, antesDic));
const fila = (b, n) => b.rows.find((x) => x.name === n) || {};
t('cada cuenta trae tripulante, periodo, valor y estado',
  fDic.rows.length === 6 && fDic.rows.every((x) => x.name && x.periodStart === DIC && x.periodEnd === '2026-12-31' && x.netCOP === (x.name === 'Pedro Pendiente' ? 440000 : 470000) && x.status));
t('Laura: pagada con comprobante · Elena: pagada a mano',
  fila(fDic, 'Laura Pagada').paid === true && fila(fDic, 'Laura Pagada').paidVia === 'proof' && fila(fDic, 'Elena Efectivo').paidVia === 'manual', [fila(fDic, 'Laura Pagada'), fila(fDic, 'Elena Efectivo')]);
t('la vecina: comprobante en revisión · Rita: rechazado y en mora · Pedro: pendiente con descuento · Bruno: pausado',
  fila(fDic, 'Vecina de El Olivar').comp === 'review' && fila(fDic, 'Rita Rechazada').comp === 'rejected' && fila(fDic, 'Rita Rechazada').base === 'vencido'
  && fila(fDic, 'Pedro Pendiente').paid === false && fila(fDic, 'Bruno Pausado').blocked === true, [fila(fDic, 'Rita Rechazada').base, fila(fDic, 'Pedro Pendiente').base, fila(fDic, 'Bruno Pausado').base]);
t('no trae a nadie de la otra organización', !JSON.stringify(fDic).includes('Ana Ajena') && !JSON.stringify(fDic).includes(orgB));
const fProofs = await ve(astrid, PROOFS);
t('lee los 3 comprobantes de su organización y ninguno de la otra', fProofs.length === 3 && fProofs.every((x) => x.organization_id === A.org), fProofs);
t('encuentra el archivo de un comprobante por tripulante y hora, como lo busca la app',
  (await ve(astrid, `SELECT bp.storage_path FROM public.billing_proofs bp WHERE bp.auxiliar_profile_id = $1 AND bp.submitted_at = (SELECT submitted_at FROM public.billing_proofs WHERE id = $2)`, [VECINA.a, pVecina.id]))[0]?.storage_path === pVecina.ruta);
const fArch = await ve(astrid, ARCHIVOS);
t('puede abrir los 3 archivos de su organización y ninguno de la otra', fArch.length === 3 && fArch.every((x) => x.name.startsWith(A.org + '/')) && !fArch.some((x) => x.name === pAjena.ruta), fArch);
t('la finanzas de la otra organización ve solo lo suyo (1 cuenta, 1 comprobante, 1 archivo)', await (async () => {
  const b = await balance(finB, 'finanzas_billing_balance', DIC);
  return igual(b, antesB) && b.rows.length === 1 && (await ve(finB, PROOFS)).length === 1 && (await ve(finB, ARCHIVOS))[0].name === pAjena.ruta;
})());
t('la Caja no cambió: de `payout-proofs` sigue viendo solo lo de su organización',
  (await ve(astrid, `SELECT name FROM storage.objects WHERE bucket_id = 'payout-proofs'`)).map((x) => x.name).join() === A.org + '/pagos/a.jpg');

if (process.argv.includes('--fixture')) {
  const salida = path.join(AQUI, 'fixtures', 'finanzas-cobros.json');
  const meses = {};
  for (const m of ['2026-09', '2026-11', '2026-12', '2027-01']) meses[m] = await balance(astrid, 'finanzas_billing_balance', m + '-01');
  // Los archivos, como los lee la app (RLS de finanzas): quién, cuándo (el mismo texto que trae el balance) y la ruta.
  const archivos = await ve(astrid, `SELECT bp.auxiliar_profile_id, to_jsonb(bp.submitted_at) #>> '{}' AS submitted_at, bp.storage_path, bp.content_type FROM public.billing_proofs bp ORDER BY bp.storage_path`);
  fs.mkdirSync(path.dirname(salida), { recursive: true });
  fs.writeFileSync(salida, JSON.stringify({ nota: 'Gente FICTICIA. Generado por _verify-0195-pglite.mjs --fixture: es lo que finanzas_billing_balance (0195) responde en la base local.',
    hoy: HOY, meses, archivos }, null, 1) + '\n');
  console.log('  · fixture guardado en ' + salida);
}

// ── Finanzas: no cambia nada ────────────────────────────────────────────────
console.log('\nFinanzas (Astrid): lo que NO puede hacer');
t('aprobar un comprobante', (await niega(astrid, `SELECT public.admin_billing_review_proof($1, true, NULL)`, [pVecina.id])) === '42501');
t('rechazar un comprobante', (await niega(astrid, `SELECT public.admin_billing_review_proof($1, false, 'El monto no coincide')`, [pVecina.id])) === '42501');
t('marcar pagada una cuenta', (await niega(astrid, `SELECT public.admin_billing_mark_paid($1, 'Efectivo', NULL, NULL, NULL)`, [stVecina])) === '42501');
t('corregir o descontar una cuenta', (await niega(astrid, `SELECT public.admin_billing_adjust_statement($1, 100000, NULL, NULL)`, [stVecina])) === '42501');
t('abrir una cuenta de cobro', (await niega(astrid, `SELECT public.admin_billing_open_statement($1, '2027-01-01'::date)`, [PENDIENTE.a])) === '42501');
t('cambiar la cuenta de un tripulante', (await niega(astrid, `SELECT public.admin_billing_save_account($1, 1, 1::smallint)`, [PENDIENTE.a])) === '42501');
t('usar la lista ni la cola de comprobantes del jefe',
  (await niega(astrid, `SELECT public.admin_billing_list()`)) === '42501' && (await niega(astrid, `SELECT public.admin_billing_proofs('review')`)) === '42501');
t('llamar la función interna del balance con otra organización', (await niega(astrid, `SELECT public.billing_balance_json($1, $2::date)`, [orgB, DIC])) === '42501');
t('escribir en los comprobantes (insertar, cambiar, borrar)',
  !!(await niega(astrid, `UPDATE public.billing_proofs SET status = 'approved' WHERE id = $1`, [pVecina.id]))
  && !!(await niega(astrid, `DELETE FROM public.billing_proofs WHERE id = $1`, [pVecina.id]))
  && !!(await niega(astrid, `INSERT INTO public.billing_proofs (statement_id, organization_id, auxiliar_profile_id, storage_path, via_label, submitted_on) VALUES ($1, $2, $3, 'x', 'x', current_date)`, [stVecina, A.org, VECINA.a])));
t('subir un archivo al bucket de comprobantes', !!(await niega(astrid, `INSERT INTO storage.objects (bucket_id, name) VALUES ('payment-proofs', $1)`, [A.org + '/' + VECINA.u + '/' + stVecina + '/falso.jpg'])));
t('borrar o cambiar un archivo: no toca ninguna fila', await (async () => {
  const r1 = await sesion(astrid, `DELETE FROM storage.objects WHERE name = $1 RETURNING name`, [pVecina.ruta]);
  const r2 = await sesion(astrid, `UPDATE storage.objects SET name = name || '.x' WHERE name = $1 RETURNING name`, [pVecina.ruta]);
  return (r1.error || r1.rows.length === 0) && (r2.error || r2.rows.length === 0) && (await val(`SELECT count(*)::int FROM storage.objects WHERE name = $1`, [pVecina.ruta])) === 1;
})());
t('las cuentas siguen sin leerse directo de las tablas (solo por el balance)',
  (await ve(astrid, `SELECT id FROM public.billing_statements`)).length === 0 && (await ve(astrid, `SELECT id FROM public.billing_payments`)).length === 0
  && (await ve(astrid, `SELECT auxiliar_profile_id FROM public.auxiliar_billing`)).length === 0);
t('después de todos esos intentos, nada cambió: el balance sigue igual', igual(await balance(jefe, 'admin_billing_balance', DIC), antesDic));
t('una cuenta de finanzas SUSPENDIDA no ve nada',
  (await niega(suspendida, `SELECT public.finanzas_billing_balance($1::date)`, [DIC])) === '42501' && (await ve(suspendida, PROOFS)).length === 0 && (await ve(suspendida, ARCHIVOS)).length === 0);

// ── Los demás perfiles ──────────────────────────────────────────────────────
console.log('\nConductor y tripulante: siguen sin ver cuentas ajenas');
t('el conductor no puede pedir el balance (ni el del jefe ni el de finanzas)',
  (await niega(A.drvUser, `SELECT public.finanzas_billing_balance($1::date)`, [DIC])) === '42501' && (await niega(A.drvUser, `SELECT public.admin_billing_balance($1::date)`, [DIC])) === '42501');
t('el conductor no lee comprobantes ni ve archivos', (await ve(A.drvUser, PROOFS)).length === 0 && (await ve(A.drvUser, ARCHIVOS)).length === 0);
t('el tripulante no puede pedir el balance', (await niega(VECINA.u, `SELECT public.finanzas_billing_balance($1::date)`, [DIC])) === '42501' && (await niega(VECINA.u, `SELECT public.admin_billing_balance($1::date)`, [DIC])) === '42501');
const pv = await ve(VECINA.u, PROOFS), av = await ve(VECINA.u, ARCHIVOS);
t('el tripulante lee SOLO su comprobante y ve SOLO su archivo', pv.length === 1 && pv[0].id === pVecina.id && av.length === 1 && av[0].name === pVecina.ruta, { pv, av });
t('…y de las cuentas de cobro solo la suya', (await ve(VECINA.u, `SELECT id FROM public.billing_statements`)).map((x) => x.id).join() === stVecina);
t('sin sesión (anon) no se puede llamar', await (async () => {
  await sistema(); await db.exec('SET ROLE anon');
  try { await q(`SELECT public.finanzas_billing_balance($1::date)`, [DIC]); return false; } catch (e) { return e.code === '42501'; } finally { await db.exec('RESET ROLE'); }
})());

// ── El down ─────────────────────────────────────────────────────────────────
console.log('\nEl down deja todo como estaba');
err = null;
try { await aplicar(db, DOWN); } catch (e) { err = e; }
t('el down corre entero', !err, err && err.message);
t('admin_billing_balance vuelve a ser la de 0103 (misma huella)', (await huella('admin_billing_balance')) === MD5_0103);
t('el jefe recibe el mismo balance', igual(await balance(jefe, 'admin_billing_balance', DIC), antesDic));
t('ya no existen finanzas_billing_balance ni billing_balance_json',
  (await val(`SELECT count(*)::int FROM pg_proc WHERE proname IN ('finanzas_billing_balance', 'billing_balance_json')`)) === 0);
t('finanzas vuelve a no ver comprobantes ni archivos', (await ve(astrid, PROOFS)).length === 0 && (await ve(astrid, ARCHIVOS)).length === 0);
err = null;
try { await aplicar(db, UP); } catch (e) { err = e; }
t('y se puede volver a aplicar 0195 encima', !err && igual(await balance(astrid, 'finanzas_billing_balance', DIC), antesDic), err && err.message);

// ── El script de aplicar, ensayado aquí ─────────────────────────────────────
// _aplicar-0195.mjs es el que correrá contra dev y producción. Aquí se corre EN
// SECO contra esta base local (su conexión se cambia por esta), para que el día
// que se use ya se sepa que sus consultas y comparaciones funcionan.
console.log('\nEl script de aplicar (_aplicar-0195.mjs), ensayado EN SECO contra la base local');
await aplicar(db, DOWN);                                       // como están hoy dev y producción: sin 0195
await sistema();
{
  const origen = path.join(AQUI, '_aplicar-0195.mjs');
  let src = fs.readFileSync(origen, 'utf8');
  const quita = (re, por) => { const antes = src; src = src.replace(re, por); return src !== antes; };
  const listo = [
    quita("import pg from 'pg';\n", ''),
    quita(/if \(ref !== esperado[\s\S]*?process\.exit\(2\);\n\}\n/, ''),
    quita(/const c = new pg\.Client\([\s\S]*?\);\nawait c\.connect\(\);\n/, 'const c = globalThis.__ensayo0195;\n'),
    quita('writeFileSync(resp, f.def);', '/* ensayo local: sin respaldo en disco */'),
    quita(/import\.meta\.url/g, JSON.stringify(pathToFileURL(origen).href)),
  ];
  t('el script se pudo conectar a la base local para el ensayo', listo.every(Boolean), listo);
  globalThis.__ensayo0195 = {
    // Como `pg`: una sentencia → su resultado; varias en un mismo texto → la lista de resultados.
    query: async (sql, v) => { if (Array.isArray(v)) return db.query(sql, v); const r = await db.exec(sql); return r.length === 1 ? r[0] : r; },
    end: async () => {},
  };
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ensayo-0195-')), 'aplicar.mjs');
  fs.writeFileSync(tmp, src);
  const lineas = []; const log0 = console.log, err0 = console.error;
  console.log = (...a) => { lineas.push(a.join(' ')); }; console.error = console.log;
  const codigo0 = process.exitCode;
  try { await import(pathToFileURL(tmp).href); } catch (e) { lineas.push('REVENTÓ: ' + e.message); }
  console.log = log0; console.error = err0;
  lineas.filter((l) => /✓|✗|EN SECO|ERROR|REVENTÓ|NO se aplicó|· /.test(l)).forEach((l) => console.log('    │ ' + l.trim()));
  t('en seco: todas sus comprobaciones pasan y dice «todo bien, no se guardó»', lineas.some((l) => /EN SECO: todo bien/.test(l)) && !lineas.some((l) => /✗|ERROR|REVENTÓ/.test(l)), lineas.filter((l) => /✗|ERROR|REVENTÓ/.test(l)));
  t('…con al menos 12 comprobaciones propias', lineas.filter((l) => /✓/.test(l)).length >= 12, lineas.filter((l) => /✓/.test(l)).length);
  process.exitCode = codigo0;
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  await sistema();
  t('y como fue en seco, la base quedó sin 0195 (nada guardado)',
    (await val(`SELECT count(*)::int FROM pg_proc WHERE proname IN ('finanzas_billing_balance', 'billing_balance_json')`)) === 0 && (await huella('admin_billing_balance')) === MD5_0103);
}

console.log(`\n${ok} comprobaciones bien, ${fallas.length} mal.`);
if (fallas.length) { console.log('MAL:\n  - ' + fallas.join('\n  - ')); process.exitCode = 1; }
await db.close();
