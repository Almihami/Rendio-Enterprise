// 0197 · Cierre de pedidos (9:00 p. m.) — verificación en la base LOCAL (PGlite).
// Sin red: nunca toca dev ni producción. Gente FICTICIA.
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0197-pglite.mjs
//
// Arma la base en memoria con las migraciones 0001–0196, mira cómo está todo ANTES,
// aplica 0197 (dos veces: es idempotente) y comprueba, con la hora SIMULADA
// (rendio.request_now, solo sesión postgres):
//   · nace APAGADO y con él apagado nada cambia;
//   · encendido: el tripulante no pide para un día cerrado (hoy, mañana después de
//     las 9:00 p. m., la madrugada que cuenta con el día anterior) y sí para los
//     días abiertos; a las 9:00 en punto ya está cerrado;
//   · el jefe y el sistema sí crean y cambian pedidos en días cerrados;
//   · el tripulante no puede PASAR un pedido de un día abierto a uno cerrado, pero
//     sí cambiar la hora dentro de lo cerrado, sacarlo a un día abierto y cancelar;
//   · los dos avisos: a quién, a qué hora, con qué texto, una sola vez;
//   · cambiar la hora del cierre en Ajustes mueve todo; el rango se respeta;
//   · el down deja todo como estaba.
// Qué NO cubre: PostgREST, el JWT real, pg_cron corriendo ni que la notificación
// llegue al teléfono (aquí solo se mira la bandeja notification_outbox).
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const UP = '0197_cierre_de_pedidos.sql';
const DOWN = path.join(AQUI, '..', 'down_migrations', '0197_cierre_de_pedidos.down.sql');
// Las fechas salen del reloj de verdad: auxiliar_change_flight y admin_create_reservation
// comparan con el now() real («Esa hora ya pasó»). El «domingo» de la prueba es el próximo
// domingo que quede a 2 días o más y que no caiga en los 2 primeros días del mes (la mora
// de Bruno necesita un estado de cuenta ya vencido).
const masDias = (iso, k) => new Date(Date.parse(iso + 'T12:00:00Z') + k * 86400000).toISOString().slice(0, 10);
const REAL = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
let HOY = masDias(REAL, 2);
while (new Date(HOY + 'T12:00:00Z').getUTCDay() !== 0 || Number(HOY.slice(8)) <= 2) HOY = masDias(HOY, 1);
const D1 = masDias(HOY, 1), D2 = masDias(HOY, 2), D3 = masDias(HOY, 3), D4 = masDias(HOY, 4), D7 = masDias(HOY, 7), D8 = masDias(HOY, 8), D10 = masDias(HOY, 10);
const MES1 = HOY.slice(0, 8) + '01';                       // el 1 del mes del domingo
const NUM = Number(HOY.slice(8)), NUM3 = Number(D3.slice(8));   // números del domingo y del miércoles, para los textos

const { db } = await abrirBase({ hasta: 196 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const val = async (s, p) => { const r = await one(s, p); return r ? Object.values(r)[0] : undefined; };

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

// Quién llama: el token de la app (o nadie = el sistema).
const como = async (perfil) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [perfil ? JSON.stringify({ sub: perfil, role: 'authenticated' }) : '']);
const sistema = () => como(null);
const rpc = async (perfil, s, p) => { await como(perfil); try { return await q(s, p); } finally { await sistema(); } };
const intenta = async (perfil, s, p) => { try { return { rows: await rpc(perfil, s, p) }; } catch (e) { return { error: e }; } };
const huella = async (fn) => val(`SELECT md5(p.prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = $1`, [fn]);
const hoy = (d) => q(`SELECT set_config('rendio.billing_today', $1, false)`, [d]);
// La hora simulada. '' = la de verdad.
const ahora = (iso) => q(`SELECT set_config('rendio.request_now', $1, false)`, [iso || '']);
const B = (dia, hm) => `${dia}T${hm}:00-05:00`;

await hoy(HOY);

// ── El mundo ────────────────────────────────────────────────────────────────
console.log('\nEl mundo de la prueba (hoy = domingo ' + HOY + ', cierre 9:00 p. m.)');
const A = await fixtures(db, { auxName: 'Laura Sin Pedido' });
const jefe = await user(db, A.org, 'admin', 'Julián Jefe');
let n = 0;
const trip = async (name, res = A.olivar) => {
  const u = await user(db, A.org, 'auxiliar', name + ' ' + (++n));
  return { u, a: (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, res])).id, name };
};
const LAURA = { u: A.auxUser, a: A.aux, name: 'Laura Sin Pedido' };
const VECINA = { u: A.vecinoUser, a: A.vecino, name: 'Vecina Con Pedido' };
const JULI = await trip('Juliana Pide Tarde');
const SINAPP = await trip('Sin Notificaciones');
const SUSP = await trip('Suspendida');
const BRUNO = await trip('Bruno Pausado');
await q(`UPDATE public.profiles SET is_active = false WHERE id = $1`, [SUSP.u]);
const conDispositivo = (X) => q(`INSERT INTO public.push_subscriptions (profile_id, endpoint, p256dh, auth) VALUES ($1, $2, 'k', 'a')`, [X.u, 'https://push.prueba/' + X.u]);
for (const X of [LAURA, VECINA, JULI, SUSP, BRUNO]) await conDispositivo(X);

// Bruno en mora (pausa de 0090): a él no se le dice «pide ya».
await rpc(jefe, `SELECT public.admin_billing_save_sector_rate('Rionegro', 470000, 20000)`);
await rpc(jefe, `SELECT public.admin_billing_save_account($1, NULL::integer, 1::smallint, 0::smallint, NULL, 0::smallint, true, NULL, '${MES1}'::date)`, [BRUNO.a]);
await rpc(jefe, `SELECT public.admin_billing_open_statement($1, '${MES1}'::date)`, [BRUNO.a]);
await q(`SELECT public.billing_run_daily($1::date)`, [HOY]);

// Pedir un traslado, como lo hace la app (la reserva la inserta el propio tripulante).
const SQL_PIDE = `INSERT INTO public.reservations (auxiliar_profile_id, direction, status_a2h, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
  VALUES ($1, 'airport_to_home', 'scheduled', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`;
const pide = (quien, X, cuando) => intenta(quien, SQL_PIDE, [X.a, cuando, A.olivar]);
const puede = async (X, cuando) => { const r = await pide(X.u, X, cuando); return r.error ? (r.error.hint || r.error.code || r.error.message) : true; };
const cambia = async (quien, id, cuando) => {
  const r = await intenta(quien, `SELECT public.auxiliar_change_flight($1, 'AV9300', $2::timestamptz) j`, [id, cuando]);
  return r.error ? (r.error.hint || r.error.code || r.error.message) : true;
};
const horaDe = async (id) => val(`SELECT to_char(required_arrival_at AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') FROM public.reservations WHERE id = $1`, [id]);
const enciende = (on) => q(`UPDATE public.app_settings SET crew_request_close_enabled = $1 WHERE id = 'singleton'`, [on]);

// ── ANTES ───────────────────────────────────────────────────────────────────
console.log('\nAntes de 0197');
await ahora(B(HOY, '21:30'));
t('a las 9:30 p. m. la tripulante pide para mañana (nada la frena)', (await puede(JULI, B(D1, '04:00'))) === true);
t('el que está en mora no pide (pausa de 0090)', (await puede(BRUNO, B(D7, '10:00'))) === 'billing_paused');
const antes = {
  pausa: await huella('guard_billing_pause'), corte: await huella('crew_request_deadline'),
  excel: await huella('excel_cutoff_alerts'), cambiar: await huella('auxiliar_change_flight'),
  reservas: Number(await val(`SELECT count(*) FROM public.reservations`)),
};

// ── 0197 ────────────────────────────────────────────────────────────────────
console.log('\nAplicar 0197 (dos veces)');
let err = null;
try { await aplicar(db, UP); await aplicar(db, UP); } catch (e) { err = e; }
t('la migración corre, y dos veces', !err, err && err.message);
if (err) { console.log('\n✗ no se puede seguir'); process.exit(1); }

console.log('\nRecién aplicada: APAGADO, nada cambia');
t('el interruptor nace apagado', (await val(`SELECT crew_request_close_enabled FROM public.app_settings WHERE id = 'singleton'`)) === false);
t('la hora nace en 9:00 p. m. (1260)', Number(await val(`SELECT crew_request_close_min FROM public.app_settings WHERE id = 'singleton'`)) === 1260);
t('ninguna reserva cambió', Number(await val(`SELECT count(*) FROM public.reservations`)) === antes.reservas);
t('no se tocó ninguna función que ya existía', (await huella('guard_billing_pause')) === antes.pausa && (await huella('crew_request_deadline')) === antes.corte
  && (await huella('excel_cutoff_alerts')) === antes.excel && (await huella('auxiliar_change_flight')) === antes.cambiar);
t('apagado: a las 9:30 p. m. sigue pidiendo para mañana', (await puede(JULI, B(D1, '04:10'))) === true);
t('apagado: pide para hoy mismo', (await puede(JULI, B(HOY, '23:00'))) === true);
t('apagado: no sale ningún aviso', Number(await val(`SELECT public.crew_request_close_reminders($1::timestamptz)`, [B(HOY, '20:00')])) === 0);
t('el reloj quedó programado cada 5 min', (await val(`SELECT schedule FROM cron.job WHERE jobname = 'crew-request-close-reminders'`)) === '*/5 * * * *');
t('la cuenta del cierre: lunes 5:00 a. m. cierra el domingo 9:00 p. m.',
  (await val(`SELECT to_char(public.crew_request_close_at($1::timestamptz) AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI')`, [B(D1, '05:00')])) === `${HOY} 21:00`);
t('…la madrugada del martes (0:30) es del lunes: cierra el domingo 9:00 p. m.',
  (await val(`SELECT to_char(public.crew_request_close_at($1::timestamptz) AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI')`, [B(D2, '00:30')])) === `${HOY} 21:00`);
t('…el martes 2:00 a. m. ya es del martes: cierra el lunes 9:00 p. m.',
  (await val(`SELECT to_char(public.crew_request_close_at($1::timestamptz) AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI')`, [B(D2, '02:00')])) === `${D1} 21:00`);

// ── ENCENDIDO ───────────────────────────────────────────────────────────────
await enciende(true);
console.log('\nEncendido · domingo 8:30 p. m. (todavía abierto mañana)');
await ahora(B(HOY, '20:30'));
{ const r = await pide(VECINA.u, VECINA, B(D1, '05:00')); t('pide para mañana lunes 5:00 a. m.', !r.error, r.error && r.error.message); VECINA.manana = r.rows && r.rows[0].id; }
t('pide para mañana 11:59 p. m.', (await puede(JULI, B(D1, '23:59'))) === true);
t('NO pide para hoy (hoy cerró anoche)', (await puede(JULI, B(HOY, '23:00'))) === 'request_closed');
t('NO pide para la madrugada de mañana 1:00 a. m. (es de hoy)', (await puede(JULI, B(D1, '01:00'))) === 'request_closed');
{ const r = await pide(JULI.u, JULI, B(D2, '10:00')); t('pide para pasado mañana', !r.error, r.error && r.error.message); JULI.martes = r.rows && r.rows[0].id; }

console.log('\nEncendido · domingo 9:00 p. m. en punto');
await ahora(B(HOY, '21:00'));
{
  const r = await pide(JULI.u, JULI, B(D1, '05:00'));
  t('a las 9:00 en punto ya NO pide para mañana', !!r.error && r.error.hint === 'request_closed', r.error ? r.error.message : 'pasó');
  t('…con el código RB403 (no el de la pausa de cobro)', !!r.error && r.error.code === 'RB403', r.error && r.error.code);
  t('…y el texto dice cuándo cerró y a quién acudir', !!r.error && r.error.message === `Los pedidos para ese día cerraron el domingo ${NUM} a las 9:00 p. m. Si es urgente, escríbele a Coordinación.`, r.error && r.error.message);
}

console.log('\nEncendido · domingo 9:30 p. m.');
await ahora(B(HOY, '21:30'));
t('NO pide para mañana lunes 4:00 a. m.', (await puede(JULI, B(D1, '04:00'))) === 'request_closed');
t('NO pide para mañana lunes 11:59 p. m.', (await puede(JULI, B(D1, '23:59'))) === 'request_closed');
t('NO pide para la madrugada del martes 1:30 a. m. (es del lunes)', (await puede(JULI, B(D2, '01:30'))) === 'request_closed');
t('SÍ pide para el martes 2:00 a. m. (ya es del martes)', (await puede(JULI, B(D2, '02:00'))) === true);
t('SÍ pide para el martes 6:00 p. m.', (await puede(JULI, B(D2, '18:00'))) === true);
t('SÍ pide para dentro de 10 días', (await puede(JULI, B(D10, '06:00'))) === true);
t('la pausa de cobro sigue saliendo con su propio motivo', (await puede(BRUNO, B(D7, '10:00'))) === 'billing_paused');

console.log('\nEl jefe y el sistema NO pasan por el freno');
{ const r = await pide(jefe, JULI, B(D1, '06:00')); t('el jefe inserta un pedido de ella para mañana', !r.error, r.error && r.error.message); }
{ const r = await intenta(jefe, `SELECT public.admin_create_reservation($1, 'sal', $2::timestamptz, 'AV9300', NULL) id`, [JULI.a, B(D1, '09:00')]);
  t('«Nuevo pedido» del jefe para mañana (admin_create_reservation)', !r.error && !!r.rows[0].id, r.error && r.error.message); }
{ const r = await pide(null, JULI, B(D1, '07:00')); t('el sistema (sin sesión) inserta para mañana', !r.error, r.error && r.error.message); }
{ const r = await pide(JULI.u, LAURA, B(D1, '07:30')); t('otra tripulante NO es «el jefe»: no es su pedido, el freno no aplica (lo frena la RLS de la app, no esto)', !r.error || r.error.hint !== 'request_closed', r.error && r.error.message); if (!r.error) await q(`DELETE FROM public.reservations WHERE id = $1`, [r.rows[0].id]); }

console.log('\nCambiar la hora o el vuelo (auxiliar_change_flight) · domingo 9:30 p. m.');
t('NO puede pasar su pedido del martes (abierto) a mañana lunes (cerrado)', (await cambia(JULI.u, JULI.martes, B(D1, '08:00'))) === 'request_closed');
t('…el pedido quedó donde estaba', (await horaDe(JULI.martes)) === `${D2} 10:00`);
t('NO puede pasarlo a la madrugada del martes 1:00 a. m. (es del lunes, cerrado)', (await cambia(JULI.u, JULI.martes, B(D2, '01:00'))) === 'request_closed');
t('SÍ puede cambiarle la hora dentro del martes', (await cambia(JULI.u, JULI.martes, B(D2, '12:00'))) === true);
t('SÍ puede pasarlo al miércoles', (await cambia(JULI.u, JULI.martes, B(D3, '09:00'))) === true);
t('la que ya pidió para mañana SÍ cambia la hora dentro de mañana (vuelo atrasado)', (await cambia(VECINA.u, VECINA.manana, B(D1, '07:00'))) === true);
t('…y queda con la hora nueva', (await horaDe(VECINA.manana)) === `${D1} 07:00`);
t('…y hasta cruzar a la madrugada del martes (sigue siendo lo ya cerrado)', (await cambia(VECINA.u, VECINA.manana, B(D2, '00:40'))) === true);
t('…y volver al lunes', (await cambia(VECINA.u, VECINA.manana, B(D1, '05:00'))) === true);
{ const r = await intenta(jefe, `SELECT public.admin_change_reservation($1, $2::timestamptz, NULL) j`, [JULI.martes, B(D1, '10:00')]);
  t('el jefe SÍ le pasa el pedido a mañana (admin_change_reservation)', !r.error, r.error && r.error.message); }
{ const r = await intenta(VECINA.u, `SELECT public.auxiliar_cancel_reservation($1, 'ya no viajo') j`, [VECINA.manana]);
  t('cancelar sigue igual después del cierre', !r.error, r.error && r.error.message); }
t('…y si cancela y quiere volver a pedir para mañana, ya no puede (va por el jefe)', (await puede(VECINA, B(D1, '05:00'))) === 'request_closed');

// ── AVISOS ──────────────────────────────────────────────────────────────────
console.log('\nLos dos avisos (lunes 14: Laura sin pedido para el martes; Vecina sí pide)');
await ahora(B(D1, '12:00'));
await hoy(D1);
{ const r = await pide(VECINA.u, VECINA, B(D2, '05:00')); t('(la vecina pide para el martes)', !r.error, r.error && r.error.message); }
await q(`DELETE FROM public.reservations WHERE auxiliar_profile_id = $1`, [JULI.a]);   // Juliana queda sin pedidos
const avisa = async (hm, dia = D1) => Number(await val(`SELECT public.crew_request_close_reminders($1::timestamptz)`, [B(dia, hm)]));
const bandeja = async (kind, dia = D2) => q(`SELECT o.profile_id, o.title, o.body, o.url FROM public.notification_outbox o WHERE o.dedupe_key LIKE $1 ORDER BY o.profile_id`, ['cierre:' + kind + ':' + dia + ':%']);
t('7:59 p. m.: todavía no', (await avisa('19:59')) === 0);
{
  const nn = await avisa('20:00');
  const b = await bandeja('hora');
  const quien = b.map((x) => x.profile_id).sort();
  t('8:00 p. m.: sale a Laura y a Juliana (2), que no han pedido para el martes', nn === 2 && igualSet(quien, [LAURA.u, JULI.u]), { nn, quien: quien.length });
  t('…no a la que ya pidió, ni a la suspendida, ni al de mora, ni a quien no tiene notificaciones',
    ![VECINA.u, SUSP.u, BRUNO.u, SINAPP.u].some((u) => quien.includes(u)));
  t('…título «¿Viajas mañana? Pide antes de las 9 ⏰»', b[0] && b[0].title === '¿Viajas mañana? Pide antes de las 9 ⏰', b[0] && b[0].title);
  t('…texto con la hora y sin doble punto', b[0] && b[0].body === 'Los traslados de mañana se piden hasta las 9:00 p. m. Después ya no entran en la ruta.', b[0] && b[0].body);
}
t('8:05 p. m.: no se repite', (await avisa('20:05')) === 0);
t('8:30 p. m.: nada', (await avisa('20:30')) === 0);
{ const r = await pide(JULI.u, JULI, B(D2, '09:00')); t('(Juliana pide a las 8:40 para el martes)', !r.error, r.error && r.error.message); }
{
  const nn = await avisa('20:55');
  const b = await bandeja('cinco');
  t('8:55 p. m.: solo a Laura (Juliana ya pidió)', nn === 1 && b.length === 1 && b[0].profile_id === LAURA.u, { nn, n: b.length });
  t('…título «Quedan 5 minutos ⏳»', b[0] && b[0].title === 'Quedan 5 minutos ⏳', b[0] && b[0].title);
  t('…texto', b[0] && b[0].body === 'A las 9:00 p. m. cerramos los pedidos de mañana. Si viajas y aún no has pedido, hazlo ya.', b[0] && b[0].body);
}
t('8:57 p. m.: no se repite', (await avisa('20:57')) === 0);
t('9:00 p. m.: ya cerró, nada', (await avisa('21:00')) === 0);
t('al día siguiente vuelve a salir (es por día)', (await avisa('20:00', D2)) >= 1);
{
  await q(`DELETE FROM public.notification_outbox WHERE dedupe_key LIKE 'cierre:%'`);
  const nn = await avisa('20:57');
  const b = await bandeja('cinco');
  t('si el reloj pasa a las 8:57, dice «Quedan 3 minutos ⏳»', nn >= 1 && b[0] && b[0].title === 'Quedan 3 minutos ⏳', b[0] && b[0].title);
}
await enciende(false);
t('apagado: no avisa aunque sea la hora', (await avisa('20:00', D3)) === 0);
await enciende(true);

// ── LA HORA SE CAMBIA EN AJUSTES ────────────────────────────────────────────
console.log('\nCambiar la hora del cierre');
await q(`UPDATE public.app_settings SET crew_request_close_min = 1230 WHERE id = 'singleton'`);   // 8:30 p. m.
await ahora(B(D3, '20:40'));
t('con cierre a las 8:30, a las 8:40 ya no pide para mañana', (await puede(LAURA, B(D4, '05:00'))) === 'request_closed');
{ const r = await pide(LAURA.u, LAURA, B(D4, '05:00')); t('…y el texto dice 8:30 p. m.', !!r.error && r.error.message.includes(`cerraron el miércoles ${NUM3} a las 8:30 p. m.`), r.error && r.error.message); }
await q(`DELETE FROM public.notification_outbox WHERE dedupe_key LIKE 'cierre:%'`);
t('…el primer aviso sale a las 7:30', (await avisa('19:30', D3)) >= 1);
{ const b = await bandeja('hora', D4); t('…y dice «antes de las 8:30»', b[0] && b[0].title === '¿Viajas mañana? Pide antes de las 8:30 ⏰', b[0] && b[0].title); }
await q(`UPDATE public.app_settings SET crew_request_close_min = 1320 WHERE id = 'singleton'`);   // 10:00 p. m.
t('con cierre a las 10:00, a las 8:40 vuelve a pedir para mañana', (await puede(LAURA, B(D4, '05:00'))) === true);
{ const r = await intenta(null, `UPDATE public.app_settings SET crew_request_close_min = 30 WHERE id = 'singleton'`); t('no deja poner el cierre antes de la 1:00 a. m.', !!r.error); }
{ const r = await intenta(null, `UPDATE public.app_settings SET crew_request_close_min = 1440 WHERE id = 'singleton'`); t('ni después de las 11:59 p. m.', !!r.error); }
await q(`UPDATE public.app_settings SET crew_request_close_min = 1260 WHERE id = 'singleton'`);

console.log('\nLa hora de verdad');
await ahora('');
t('sin hora simulada usa el reloj: pedir para ayer está cerrado', (await puede(LAURA, new Date(Date.now() - 86400000).toISOString())) === 'request_closed');
t('…y para dentro de 5 días, abierto', (await puede(LAURA, new Date(Date.now() + 5 * 86400000).toISOString())) === true);

// ── DOWN ────────────────────────────────────────────────────────────────────
console.log('\nLa reversa');
err = null;
try { await db.exec(fs.readFileSync(DOWN, 'utf8')); } catch (e) { err = e; }
t('el down corre', !err, err && err.message);
t('sin columnas', Number(await val(`SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name LIKE 'crew_request_close%'`)) === 0);
t('sin disparadores', Number(await val(`SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'tr_reservations_request_close%'`)) === 0);
t('sin funciones', Number(await val(`SELECT count(*) FROM pg_proc WHERE proname IN ('crew_request_now','crew_request_close_at','crew_request_close_label','guard_request_close','crew_request_close_reminders')`)) === 0);
t('sin reloj', Number(await val(`SELECT count(*) FROM cron.job WHERE jobname = 'crew-request-close-reminders'`)) === 0);
await ahora(B(D7, '23:00'));
t('y la tripulante vuelve a pedir a cualquier hora', (await puede(LAURA, B(D8, '04:00'))) === true);
t('lo demás sigue igual', (await huella('guard_billing_pause')) === antes.pausa && (await huella('excel_cutoff_alerts')) === antes.excel);

function igualSet(a, b) { return a.length === b.length && [...a].sort().join() === [...b].sort().join(); }

console.log(`\n${fallas.length ? '✗' : '✓'} ${ok} bien, ${fallas.length} mal`);
if (fallas.length) { fallas.forEach((f) => console.log('   ✗ ' + f)); process.exit(1); }
