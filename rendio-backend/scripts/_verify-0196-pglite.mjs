// 0196 · Primera mensualidad: la cuenta nueva paga antes de pedir traslado —
// verificación en la base LOCAL (PGlite). Sin red: nunca toca dev ni producción.
// Gente FICTICIA.
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0196-pglite.mjs [--fixture]
//
// Con --fixture guarda en scripts/fixtures/primera-mensualidad.json lo que la base
// le responde a la app (cuenta nueva sin pagar, en revisión, pagada, sin valor):
// las pruebas de pantalla pintan con ESO, no con una forma inventada.
//
// Arma la base en memoria con las migraciones 0001–0195, mira cómo está todo ANTES,
// aplica 0196 (dos veces: es idempotente) y comprueba:
//   · nace APAGADO y con él apagado no cambia nada (lo que ve el jefe, lo que ve
//     el tripulante de siempre, quién puede pedir);
//   · encendido: solo las cuentas que NACEN quedan debiendo su primera mensualidad;
//     las de siempre y los externos sin app, no;
//   · la cuenta nueva no puede pedir (ella); el jefe y el sistema sí le crean vueltas;
//   · antes de pagar no existe nada en cobros; al enviar el comprobante se abre su
//     cuenta (corte = hoy) y SIGUE sin poder pedir; al aprobar el jefe queda libre;
//   · marcar pagado a mano y «dejar pedir sin pagar» también liberan;
//   · sin valor de mensualidad no se abre nada y se le dice por qué;
//   · la pausa por mora de 0090 sigue igual;
//   · el down deja todo como estaba.
// Qué NO cubre: PostgREST, el JWT real y el Storage de verdad (aquí `storage` es un
// doble; el archivo «sube» a mano).
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const UP = '0196_primera_mensualidad.sql';
const DOWN = path.join(AQUI, '..', 'down_migrations', '0196_primera_mensualidad.down.sql');
const HOY = '2026-12-09', DIC = '2026-12-01';

const { db } = await abrirBase({ hasta: 195 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const val = async (s, p) => { const r = await one(s, p); return r ? Object.values(r)[0] : undefined; };

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };
const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).sort().join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
  : JSON.stringify(v));
const igual = (a, b) => canon(a) === canon(b);
const difer = (a, b, pre = '') => {
  if (canon(a) === canon(b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => difer(a[k], b[k], pre + '.' + k));
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return a.flatMap((x, i) => difer(x, b[i], pre + '[' + i + ']'));
  return [pre + ': ' + JSON.stringify(a).slice(0, 80) + ' → ' + JSON.stringify(b).slice(0, 80)];
};

// Quién llama: el token de la app (o nadie = el sistema).
const como = async (perfil) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [perfil ? JSON.stringify({ sub: perfil, role: 'authenticated' }) : '']);
const sistema = () => como(null);
// Con la sesión del dueño de la base pero el token de la app: corren los candados (disparadores).
const rpc = async (perfil, s, p) => { await como(perfil); try { return await q(s, p); } finally { await sistema(); } };
const intenta = async (perfil, s, p) => { try { return { rows: await rpc(perfil, s, p) }; } catch (e) { return { error: e }; } };
// Lo que hace la sesión de la app: rol authenticated, con RLS y con sus GRANT.
async function sesion(perfil, s, p) {
  await como(perfil);
  await db.exec('SET ROLE authenticated');
  try { return { rows: await q(s, p) }; }
  catch (e) { return { error: e }; }
  finally { await db.exec('RESET ROLE'); await sistema(); }
}
const huella = async (fn) => val(`SELECT md5(p.prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = $1`, [fn]);
const hoy = (d) => q(`SELECT set_config('rendio.billing_today', $1, false)`, [d]);

await db.exec(`GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated`);
await hoy(HOY);

// ── El mundo ────────────────────────────────────────────────────────────────
console.log('\nEl mundo de la prueba (hoy = ' + HOY + ')');
const A = await fixtures(db, { auxName: 'Laura De Siempre' });
const jefe = await user(db, A.org, 'admin', 'Julián Jefe');
let n = 0;
const trip = async (name, res = A.olivar) => {
  const u = await user(db, A.org, 'auxiliar', name + ' ' + (++n));
  return { u, a: (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, res])).id, name };
};
const LAURA = { u: A.auxUser, a: A.aux, name: 'Laura De Siempre' };          // con cuenta de cobro, al día
const VECINA = { u: A.vecinoUser, a: A.vecino, name: 'Vecina Sin Cuenta' };  // de siempre, sin cuenta de cobro
const BRUNO = await trip('Bruno Pausado');                                   // de siempre, en mora → pausado

await rpc(jefe, `SELECT public.admin_billing_save_sector_rate('Rionegro', 470000, 20000)`);
const cuenta = (X, desde, due = null, grace = null, monto = null, corte = 1) => rpc(jefe,
  `SELECT public.admin_billing_save_account($1, $5::integer, $6::smallint, $3::smallint, NULL, $4::smallint, true, NULL, $2::date)`, [X.a, desde, due, grace, monto, corte]);
const abrir = async (X, corte) => (await rpc(jefe, `SELECT public.admin_billing_open_statement($1, $2::date) j`, [X.a, corte]))[0].j;
const stDe = async (X) => one(`SELECT * FROM public.billing_statements WHERE auxiliar_profile_id = $1 ORDER BY period_start DESC LIMIT 1`, [X.a]);
await cuenta(LAURA, DIC); await abrir(LAURA, DIC);
await rpc(jefe, `SELECT public.admin_billing_mark_paid($1, 'Transferencia', NULL, '2026-12-03'::date, NULL)`, [(await stDe(LAURA)).id]);
await cuenta(BRUNO, DIC, 0, 0); await abrir(BRUNO, DIC);                      // venció el 1-dic y sin gracia
await q(`SELECT public.billing_run_daily($1::date)`, [HOY]);

// Pedir un traslado, como lo hace la app (la reserva la inserta el propio tripulante).
let hora = 0;
const pide = (quien, X) => intenta(quien, `INSERT INTO public.reservations (auxiliar_profile_id, direction, status_a2h, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
  VALUES ($1, 'airport_to_home', 'scheduled', ('2026-12-20T10:00:00-05:00'::timestamptz + ($2 || ' minutes')::interval), 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`, [X.a, String(10 * (++hora)), A.olivar]);
const puede = async (X) => { const r = await pide(X.u, X); return r.error ? (r.error.hint || r.error.code || r.error.message) : true; };
const estado = async (X) => (await rpc(X.u, `SELECT public.aux_first_payment_state() j`))[0].j;
const miCuenta = async (X) => (await rpc(X.u, `SELECT public.aux_billing_my_account() j`))[0].j;
const lista = async () => (await rpc(jefe, `SELECT public.admin_billing_list() j`))[0].j;
const fp = async (X) => one(`SELECT * FROM public.billing_first_payments WHERE auxiliar_profile_id = $1`, [X.a]);
async function comprobante(X, st, archivo) {
  const ruta = [A.org, X.u, st, archivo].join('/');
  await q(`INSERT INTO storage.objects (bucket_id, name) VALUES ('payment-proofs', $1)`, [ruta]);
  return (await rpc(X.u, `SELECT public.aux_billing_submit_proof($1, $2, 'Bancolombia', NULL, 'image/jpeg', 12345, NULL) j`, [st, ruta]))[0].j.proofId;
}

// ── ANTES ───────────────────────────────────────────────────────────────────
console.log('\nAntes de 0196');
t('la de siempre con cuenta al día pide', (await puede(LAURA)) === true);
t('la de siempre sin cuenta de cobro pide (el hueco que encontró la profa)', (await puede(VECINA)) === true);
t('el que está en mora NO pide (pausa de 0090)', (await puede(BRUNO)) === 'billing_paused');
const antes = { guard: await huella('guard_billing_pause'), lista: await lista(), laura: await miCuenta(LAURA), vecina: await miCuenta(VECINA) };

// ── 0196 ────────────────────────────────────────────────────────────────────
console.log('\nAplicar 0196 (dos veces)');
let err = null;
try { await aplicar(db, UP); await aplicar(db, UP); } catch (e) { err = e; }
t('la migración corre, y dos veces', !err, err && err.message);
if (err) { console.log('\n✗ no se puede seguir'); process.exit(1); }

console.log('\nRecién aplicada: APAGADO, nada cambia');
t('el interruptor nace apagado', (await val(`SELECT billing_first_payment_enabled FROM public.app_settings WHERE id = 'singleton'`)) === false);
t('nadie quedó anotado', Number(await val(`SELECT count(*) FROM public.billing_first_payments`)) === 0);
{ const l = await lista(); t('lo que ve el jefe en Cuentas de cobro es IDÉNTICO', igual(l, antes.lista), difer(antes.lista, l).slice(0, 6)); }
{ const l = await miCuenta(LAURA), v = await miCuenta(VECINA); t('lo que lee Pagos de la de siempre es IDÉNTICO', igual(l, antes.laura) && igual(v, antes.vecina), difer(antes.laura, l).concat(difer(antes.vecina, v)).slice(0, 6)); }
const APAGADA = await trip('Nueva Con Apagado');
t('una cuenta que nace con el interruptor apagado NO queda anotada', !(await fp(APAGADA)));
t('…y pide normal', (await puede(APAGADA)) === true);
t('la pausa por mora sigue igual', (await puede(BRUNO)) === 'billing_paused');
t('la app le pregunta a la base: «no debes primera mensualidad»', igual(await estado(VECINA), { enabled: false, pending: false }));

console.log('\nPermisos');
const directa = await sesion(LAURA.u, `SELECT count(*) FROM public.billing_first_payments`);
t('el tripulante no puede leer la tabla directo', !!directa.error, directa.rows);
const escribe = await sesion(LAURA.u, `UPDATE public.billing_first_payments SET cleared_at = now(), cleared_via = 'waived'`);
t('…ni escribirla (no se puede liberar solo)', !!escribe.error);
t('el tripulante no puede encender/apagar', !!(await sesion(LAURA.u, `SELECT public.admin_billing_first_payment_set(true)`)).error);
t('el tripulante no puede liberar a nadie', !!(await sesion(LAURA.u, `SELECT public.admin_billing_first_payment_waive($1)`, [VECINA.a])).error);
t('el tripulante no puede ver la lista del jefe', !!(await sesion(LAURA.u, `SELECT public.admin_billing_first_payments()`)).error);
const anon = await q(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname ~ 'first_pay|first_open|first_paid' AND has_function_privilege('anon', p.oid, 'EXECUTE')`);
t('sin sesión (anon) no se puede ejecutar ninguna función nueva', anon.length === 0, anon.map((r) => r.proname));
const internas = await q(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname IN ('billing_first_payment_on', 'billing_first_payment_pending', 'tg_auxiliar_profiles_first_payment', 'tg_billing_statements_first_paid')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')`);
t('las funciones internas no se pueden llamar desde la app', internas.length === 0, internas.map((r) => r.proname));

// ── ENCENDIDO ───────────────────────────────────────────────────────────────
console.log('\nEl jefe lo enciende');
const on = await sesion(jefe, `SELECT public.admin_billing_first_payment_set(true) j`);
t('el jefe lo enciende desde su sesión', !on.error && on.rows[0].j.enabled === true, on.error && on.error.message);
t('las cuentas de siempre NO quedan debiendo nada', Number(await val(`SELECT count(*) FROM public.billing_first_payments`)) === 0);
// (antes de que esta prueba pida más traslados: la lista cuenta los viajes reservados)
{ const l = await lista(); const sin = (x) => JSON.parse(JSON.stringify(x, (k, v) => (Array.isArray(v) ? v.filter((r) => !(r && r.auxiliarProfileId === APAGADA.a)) : v)));
  t('lo que ve el jefe de las cuentas de siempre sigue IDÉNTICO', igual(sin(l), sin(antes.lista)), difer(sin(antes.lista), sin(l)).slice(0, 6)); }
t('…y siguen pidiendo (con cuenta, sin cuenta y la que nació apagada)', (await puede(LAURA)) === true && (await puede(VECINA)) === true && (await puede(APAGADA)) === true);
t('la app de la de siempre: «no debes primera mensualidad»', igual(await estado(VECINA), { enabled: true, pending: false }));

console.log('\nNace una cuenta nueva (registro de verdad)');
const correo = 'nina.nueva@prueba.local';
const uNina = (await one(`INSERT INTO auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1, now(), '{}', '{}', now(), now()) RETURNING id`, [correo])).id;
const reg = await sesion(uNina, `SELECT public.register_auxiliar('Nina Nueva Prueba', '3001234567', NULL, $1) j`, [A.olivar]);
t('se registra por el camino de la app (register_auxiliar)', !reg.error, reg.error && reg.error.message);
const NINA = { u: uNina, a: await val(`SELECT id FROM public.auxiliar_profiles WHERE profile_id = $1`, [uNina]), name: 'Nina Nueva' };
const fpNina = await fp(NINA);
t('queda anotada: debe su primera mensualidad', !!fpNina && fpNina.cleared_at === null, fpNina);
t('con su referencia AUX-#### reservada', !!fpNina && /^AUX-\d{4,}$/.test(fpNina.reference), fpNina && fpNina.reference);
const ext = await sesion(jefe, `SELECT public.admin_create_external('Externo Sin App', '3009998877', $1, '101') j`, [A.olivar]);
const extAux = !ext.error && (await val(`SELECT id FROM public.auxiliar_profiles WHERE external ORDER BY created_at DESC LIMIT 1`));
t('un externo sin app (lo crea el jefe) NO queda anotado', !ext.error && !!extAux && !(await fp({ a: extAux })), ext.error && ext.error.message);

console.log('\nLa cuenta nueva, antes de pagar');
const e1 = await estado(NINA);
t('la base le dice que debe su primera mensualidad', e1.pending === true && e1.blockedBy === null && e1.hasStatement === false, e1);
t('con el valor de SU sector (Rionegro $470.000)', e1.amountCOP === 470000 && e1.account && e1.account.amountCOP === 470000 && e1.account.sector === 'Rionegro', e1.account && [e1.account.amountCOP, e1.account.sector]);
t('la referencia que ve es la reservada', e1.account && e1.account.reference === fpNina.reference);
const c1 = e1.account && e1.account.current;
t('la cuenta que pagaría empieza HOY y aún no existe', c1 && c1.id === null && c1.periodStart === HOY && c1.amountDueCOP === 470000 && c1.base === 'pendiente' && c1.comp === 'none', c1);
t('…con mes completo: hasta el 8 de enero', c1 && c1.periodEnd === '2027-01-08' && c1.nextCut === '2027-01-09', c1 && [c1.periodEnd, c1.nextCut]);
t('aux_billing_my_account sigue diciendo «sin cuenta»', (await miCuenta(NINA)) === null);
const p1 = await pide(NINA.u, NINA);
t('NO puede pedir traslado', !!p1.error && p1.error.code === 'RB402' && p1.error.hint === 'billing_first_payment', p1.error ? [p1.error.code, p1.error.hint] : 'pidió');
t('…y el texto lo dice claro', !!p1.error && /primera mensualidad/.test(p1.error.message), p1.error && p1.error.message);
t('el jefe SÍ le puede crear una vuelta', !(await pide(jefe, NINA)).error);
t('el sistema SÍ le puede crear una vuelta', !(await pide(null, NINA)).error);
t('en cobros todavía no existe nada suyo', Number(await val(`SELECT count(*) FROM public.auxiliar_billing WHERE auxiliar_profile_id = $1`, [NINA.a])) === 0
  && Number(await val(`SELECT count(*) FROM public.billing_statements WHERE auxiliar_profile_id = $1`, [NINA.a])) === 0);
const lj = (await rpc(jefe, `SELECT public.admin_billing_first_payments() j`))[0].j;
t('el jefe la ve «por activar»', lj.enabled === true && lj.pending.some((x) => x.auxiliarProfileId === NINA.a), lj);
const fixture = { hoy: HOY, nueva: e1 };

console.log('\nEnvía el comprobante');
const pushAntes = Number(await val(`SELECT count(*) FROM public.notification_outbox WHERE profile_id = $1`, [NINA.u]));
const o1 = await sesion(NINA.u, `SELECT public.aux_billing_first_open() j`);
t('se abre su cuenta de cobro desde su sesión', !o1.error && !!o1.rows[0].j.statement.id, o1.error && o1.error.message);
const stNina = o1.error ? null : o1.rows[0].j.statement.id;
const abN = await one(`SELECT * FROM public.auxiliar_billing WHERE auxiliar_profile_id = $1`, [NINA.a]);
t('su cuenta nace con la referencia reservada, corte = hoy (día 9) y desde hoy', abN && abN.reference === fpNina.reference && Number(abN.cut_day) === 9 && abN.active === true && String(abN.starts_on).includes('2026') , abN && [abN.reference, abN.cut_day, abN.starts_on]);
const sN = await stDe(NINA);
t('la cuenta de cobro: 9 de dic → 8 de ene, $470.000', sN && sN.id === stNina && sN.amount_cop === 470000 && (await val(`SELECT $1::date = period_start AND period_end = '2027-01-08' FROM public.billing_statements WHERE id = $2`, [HOY, stNina])) === true);
t('«ya está tu cuenta» queda en su lista pero NO suena (la está pagando)', Number(await val(`SELECT count(*) FROM public.billing_alerts WHERE statement_id = $1 AND key = 'generado' AND NOT pushed`, [stNina])) === 1
  && Number(await val(`SELECT count(*) FROM public.notification_outbox WHERE profile_id = $1`, [NINA.u])) === pushAntes);
const o2 = await sesion(NINA.u, `SELECT public.aux_billing_first_open() j`);
t('volver a intentarlo da la MISMA cuenta (no duplica)', !o2.error && o2.rows[0].j.statement.id === stNina && Number(await val(`SELECT count(*) FROM public.billing_statements WHERE auxiliar_profile_id = $1`, [NINA.a])) === 1);
const prNina = await comprobante(NINA, stNina, 'pago-1.jpg');
t('el comprobante entra y queda en revisión', !!prNina && (await stDe(NINA)).proof_state === 'review');
t('en revisión SIGUE sin poder pedir (decisión: al aprobar el jefe)', (await puede(NINA)) === 'billing_first_payment');
const e2 = await estado(NINA), m2 = await miCuenta(NINA);
t('la app: sigue pendiente y ya lee su cuenta real, «en revisión»', e2.pending === true && e2.hasStatement === true && e2.account === null && m2 && m2.current && m2.current.comp === 'review' && m2.current.id === stNina, [e2, m2 && m2.current && m2.current.comp]);
fixture.revision = { estado: e2, cuenta: m2 };
t('al jefe le llega «por revisar»', Number(await val(`SELECT count(*) FROM public.billing_alerts WHERE statement_id = $1 AND key = 'admRevisar'`, [stNina])) === 1);

console.log('\nEl jefe rechaza y luego aprueba');
await rpc(jefe, `SELECT public.admin_billing_review_proof($1, false, 'El monto no coincide')`, [prNina]);
t('rechazado: sigue sin poder pedir', (await puede(NINA)) === 'billing_first_payment' && (await fp(NINA)).cleared_at === null);
const o3 = await sesion(NINA.u, `SELECT public.aux_billing_first_open() j`);
t('para subir otro comprobante es la MISMA cuenta', !o3.error && o3.rows[0].j.statement.id === stNina);
fixture.rechazada = { estado: await estado(NINA), cuenta: await miCuenta(NINA) };
const prNina2 = await comprobante(NINA, stNina, 'pago-2.jpg');
await rpc(jefe, `SELECT public.admin_billing_review_proof($1, true, NULL)`, [prNina2]);
const fpN2 = await fp(NINA);
t('aprobado: queda libre sola, por «pagó»', fpN2.cleared_at !== null && fpN2.cleared_via === 'paid' && fpN2.statement_id === stNina && fpN2.cleared_by === jefe, fpN2);
t('YA puede pedir traslado', (await puede(NINA)) === true);
const e3 = await estado(NINA), m3 = await miCuenta(NINA);
t('la app: ya no debe primera mensualidad y su mes va del 9 al 8', igual(e3, { enabled: true, pending: false }) && m3.current.paid === true && m3.current.periodStart === HOY && m3.nextCut === '2027-01-09', [e3, m3 && m3.nextCut]);
fixture.pagada = { estado: e3, cuenta: m3 };
t('el jefe ya no la ve «por activar»', !(await rpc(jefe, `SELECT public.admin_billing_first_payments() j`))[0].j.pending.some((x) => x.auxiliarProfileId === NINA.a));

console.log('\nOtras formas de liberar');
const OLGA = await trip('Olga Efectivo');
t('otra nueva: anotada y sin poder pedir', (await fp(OLGA)).cleared_at === null && (await puede(OLGA)) === 'billing_first_payment');
const stOlga = (await rpc(OLGA.u, `SELECT public.aux_billing_first_open() j`))[0].j.statement.id;
await rpc(jefe, `SELECT public.admin_billing_mark_paid($1, 'Efectivo', NULL, $2::date, 'Pagó en efectivo')`, [stOlga, HOY]);
t('el jefe la marca pagada a mano → libre', (await fp(OLGA)).cleared_via === 'paid' && (await puede(OLGA)) === true);
const PACO = await trip('Paco Cortesía');
const otraOrg = (await one(`INSERT INTO public.organizations (name, slug) VALUES ('Otra empresa', 'otra-' || substr(md5(random()::text), 1, 6)) RETURNING id`)).id;
const jefeB = await user(db, otraOrg, 'admin', 'Jefe de Otra');
t('el jefe de OTRA organización no puede liberarlo', !!(await sesion(jefeB, `SELECT public.admin_billing_first_payment_waive($1)`, [PACO.a])).error && (await fp(PACO)).cleared_at === null);
const w = await sesion(jefe, `SELECT public.admin_billing_first_payment_waive($1) j`, [PACO.a]);
const fpP = await fp(PACO);
t('su jefe lo deja pedir sin pagar → libre, por «liberado»', !w.error && w.rows[0].j.changed === true && fpP.cleared_via === 'waived' && fpP.cleared_by === jefe, w.error && w.error.message);
t('…pide, y en cobros no se le creó nada', (await puede(PACO)) === true && Number(await val(`SELECT count(*) FROM public.auxiliar_billing WHERE auxiliar_profile_id = $1`, [PACO.a])) === 0);

console.log('\nSin valor de mensualidad (su sector no tiene tarifa)');
const SARA = await trip('Sara Sin Tarifa', A.llano);
const eS = await estado(SARA);
t('la base dice por qué no puede pagar todavía', eS.pending === true && eS.blockedBy === 'no_rate' && eS.account === null && eS.amountCOP === null, eS);
fixture.sinValor = eS;
const oS = await sesion(SARA.u, `SELECT public.aux_billing_first_open() j`);
t('no se le abre nada, con mensaje claro', !!oS.error && oS.error.hint === 'billing_first_no_rate' && Number(await val(`SELECT count(*) FROM public.auxiliar_billing WHERE auxiliar_profile_id = $1`, [SARA.a])) === 0, oS.error ? oS.error.hint : 'abrió');
t('y no puede pedir', (await puede(SARA)) === 'billing_first_payment');
await cuenta(SARA, DIC, null, null, 300000, 1);                               // el jefe le pone valor propio, corte 1
const eS2 = await estado(SARA);
t('el jefe le carga su valor → ya ve cuánto pagar ($300.000)', eS2.blockedBy === null && eS2.account && eS2.account.current.amountDueCOP === 300000 && eS2.account.current.periodStart === HOY, eS2.account && eS2.account.current);
const stSara = (await rpc(SARA.u, `SELECT public.aux_billing_first_open() j`))[0].j.statement;
const abS = await one(`SELECT cut_day, starts_on::text s FROM public.auxiliar_billing WHERE auxiliar_profile_id = $1`, [SARA.a]);
t('al pagar, su mes empieza hoy aunque el jefe hubiera puesto corte 1', stSara.periodStart === HOY && stSara.periodEnd === '2027-01-08' && Number(abS.cut_day) === 9 && abS.s === HOY, [stSara.periodStart, stSara.periodEnd, abS]);

console.log('\nIntento que no terminó (abrió, no llegó comprobante, vuelve días después)');
const RUTH = await trip('Ruth Reintenta');
const stRuth = (await rpc(RUTH.u, `SELECT public.aux_billing_first_open() j`))[0].j.statement.id;
await hoy('2026-12-15');
await q(`SELECT public.billing_run_daily('2026-12-15'::date)`);
const oR = (await rpc(RUTH.u, `SELECT public.aux_billing_first_open() j`))[0].j.statement;
const abR = await one(`SELECT cut_day, starts_on::text s FROM public.auxiliar_billing WHERE auxiliar_profile_id = $1`, [RUTH.a]);
t('es la misma cuenta, traída a hoy: 15 de dic → 14 de ene', oR.id === stRuth && oR.periodStart === '2026-12-15' && oR.periodEnd === '2027-01-14' && Number(abR.cut_day) === 15 && abR.s === '2026-12-15', [oR.periodStart, oR.periodEnd, abR]);
t('…con sus días para pagar contando desde hoy y sin mora', oR.dueDate === '2026-12-20' && oR.blocked === false && oR.base === 'pendiente', [oR.dueDate, oR.base]);
t('la de quien ya mandó comprobante NO se mueve', (await rpc(NINA.u, `SELECT public.aux_billing_my_account() j`))[0].j.current.periodStart === HOY);
const reabre = await sesion(NINA.u, `SELECT public.aux_billing_first_open() j`);
t('quien ya está activa no puede volver a abrir «primera mensualidad»', !!reabre.error);
await hoy(HOY);

console.log('\nApagar y volver a encender');
const TINA = await trip('Tina Pendiente');
t('pendiente: no pide', (await puede(TINA)) === 'billing_first_payment');
await rpc(jefe, `SELECT public.admin_billing_first_payment_set(false)`);
t('apagado: pide (el candado no aplica)', (await puede(TINA)) === true && igual(await estado(TINA), { enabled: false, pending: false }));
await rpc(jefe, `SELECT public.admin_billing_first_payment_set(true)`);
t('encendido otra vez: sigue debiendo su primera mensualidad', (await puede(TINA)) === 'billing_first_payment');
t('la pausa por mora sigue igual con todo encendido', (await puede(BRUNO)) === 'billing_paused');
t('las de siempre siguen pidiendo', (await puede(LAURA)) === true && (await puede(VECINA)) === true);

// ── Reversa ─────────────────────────────────────────────────────────────────
console.log('\nReversa (down)');
const cuentasAntesDown = Number(await val(`SELECT count(*) FROM public.billing_statements`));
err = null;
try { await aplicar(db, DOWN); } catch (e) { err = e; }
t('el down corre', !err, err && err.message);
t('el candado vuelve a ser el de 0090, palabra por palabra', (await huella('guard_billing_pause')) === antes.guard);
t('no queda tabla, columna ni función nueva', (await val(`SELECT to_regclass('public.billing_first_payments') IS NULL`)) === true
  && Number(await val(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'app_settings' AND column_name = 'billing_first_payment_enabled'`)) === 0
  && Number(await val(`SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname ~ 'first_pay|first_open|first_paid'`)) === 0
  && Number(await val(`SELECT count(*) FROM pg_trigger WHERE tgname IN ('tr_auxiliar_profiles_first_payment', 'tr_billing_statements_first_paid')`)) === 0);
t('las cuentas de cobro que se abrieron al pagar se quedan', Number(await val(`SELECT count(*) FROM public.billing_statements`)) === cuentasAntesDown);
t('todos piden otra vez (menos el de la mora)', (await puede(TINA)) === true && (await puede(SARA)) === true && (await puede(BRUNO)) === 'billing_paused');
err = null;
try { await aplicar(db, UP); } catch (e) { err = e; }
t('y se puede volver a aplicar', !err && (await val(`SELECT billing_first_payment_enabled FROM public.app_settings WHERE id = 'singleton'`)) === false, err && err.message);

if (process.argv.includes('--fixture')) {
  const dir = path.join(AQUI, 'fixtures');
  fs.mkdirSync(dir, { recursive: true });
  // Sin identificadores de la corrida: las pruebas de pantalla no dependen de ellos.
  const limpio = JSON.parse(JSON.stringify(fixture).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (u) => '00000000-0000-4000-8000-' + u.slice(-12)));
  fs.writeFileSync(path.join(dir, 'primera-mensualidad.json'), JSON.stringify(limpio, null, 2) + '\n');
  console.log('\nGuardado scripts/fixtures/primera-mensualidad.json');
}

console.log(`\n${fallas.length ? '✗' : '✓'} ${ok} bien · ${fallas.length} mal`);
if (fallas.length) { fallas.forEach((f) => console.log('   ✗ ' + f)); process.exit(1); }
