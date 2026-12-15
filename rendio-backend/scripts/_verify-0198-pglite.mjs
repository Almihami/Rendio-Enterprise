// 0198 · El cierre de pedidos es solo para las SALIDAS — verificación en la base LOCAL (PGlite).
// Sin red: nunca toca dev ni producción. Gente FICTICIA.
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0198-pglite.mjs
//
// Arma la base en memoria con las migraciones 0001–0197, ENCIENDE el cierre (como está
// producción), mira cómo está todo ANTES, aplica 0198 (dos veces) y comprueba, con la
// hora SIMULADA (rendio.request_now, solo sesión postgres):
//   · antes de 0198 la llegada también estaba cerrada (lo que pasó el 14-dic);
//   · 0198 no toca el interruptor, la hora, ninguna fila ni las demás funciones;
//   · la SALIDA sigue cerrada igual que en 0197 (mañana tras las 9, hoy, la madrugada);
//   · la LLEGADA se pide a cualquier hora: mañana, hoy mismo, la madrugada;
//   · cambiar el vuelo: la llegada va para donde sea; la salida no se trae de un día
//     abierto a uno cerrado, pero sí se mueve dentro de lo cerrado;
//   · nadie vuelve salida una llegada de un día cerrado;
//   · el jefe y el sistema siguen sin freno; apagado, nada frena;
//   · los dos avisos: mismos destinatarios y títulos, texto nuevo;
//   · el down de 0198 deja el cierre como lo dejó 0197 y se puede volver a subir.
// Qué NO cubre: PostgREST, el JWT real, pg_cron corriendo ni que la notificación
// llegue al teléfono (aquí solo se mira la bandeja notification_outbox).
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const UP = '0198_cierre_solo_salidas.sql';
const DOWN = path.join(AQUI, '..', 'down_migrations', '0198_cierre_solo_salidas.down.sql');
// Las fechas salen del reloj de verdad: auxiliar_change_flight compara con el now() real
// («Esa hora ya pasó», «hasta 14 días adelante»). El «domingo» de la prueba es el próximo
// domingo que quede a 2 días o más; lunes, martes y miércoles son los que le siguen.
const masDias = (iso, k) => new Date(Date.parse(iso + 'T12:00:00Z') + k * 86400000).toISOString().slice(0, 10);
const REAL = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
let HOY = masDias(REAL, 2);
while (new Date(HOY + 'T12:00:00Z').getUTCDay() !== 0) HOY = masDias(HOY, 1);
const D1 = masDias(HOY, 1), D2 = masDias(HOY, 2), D3 = masDias(HOY, 3), D10 = masDias(HOY, 10);   // lunes, martes, miércoles, +10
const NUM = Number(HOY.slice(8));   // el número del domingo, para el texto del cierre

const { db } = await abrirBase({ hasta: 197 });
const q = async (s, p) => (await db.query(s, p)).rows;
const one = async (s, p) => (await q(s, p))[0];
const val = async (s, p) => { const r = await one(s, p); return r ? Object.values(r)[0] : undefined; };

let ok = 0;
const fallas = [];
const t = (n, cond, d = '') => { if (cond) ok++; else fallas.push(n); console.log(`  ${cond ? '✓' : '✗'} ${n}${!cond && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); };

const como = async (perfil) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [perfil ? JSON.stringify({ sub: perfil, role: 'authenticated' }) : '']);
const sistema = () => como(null);
const rpc = async (perfil, s, p) => { await como(perfil); try { return await q(s, p); } finally { await sistema(); } };
const intenta = async (perfil, s, p) => { try { return { rows: await rpc(perfil, s, p) }; } catch (e) { return { error: e }; } };
const huella = async (fn) => val(`SELECT md5(p.prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = $1`, [fn]);
const hoy = (d) => q(`SELECT set_config('rendio.billing_today', $1, false)`, [d]);
const ahora = (iso) => q(`SELECT set_config('rendio.request_now', $1, false)`, [iso || '']);
const B = (dia, hm) => `${dia}T${hm}:00-05:00`;
const motivo = (r) => (r.error ? (r.error.hint || r.error.code || r.error.message) : true);

await hoy(HOY);

console.log('\nEl mundo de la prueba (hoy = domingo ' + HOY + ', cierre 9:00 p. m., ENCENDIDO como en producción)');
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
const STEFA = await trip('Stefa Vuelo Reasignado');
for (const X of [LAURA, VECINA, JULI, STEFA]) await q(`INSERT INTO public.push_subscriptions (profile_id, endpoint, p256dh, auth) VALUES ($1, $2, 'k', 'a')`, [X.u, 'https://push.prueba/' + X.u]);

// Pedir como lo hace la app: la reserva la inserta el propio tripulante.
const SQL_LLE = `INSERT INTO public.reservations (auxiliar_profile_id, direction, status_a2h, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
  VALUES ($1, 'airport_to_home', 'scheduled', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`;
const SQL_SAL = `INSERT INTO public.reservations (auxiliar_profile_id, direction, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
  VALUES ($1, 'home_to_airport', 'requested', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`;
const llegada = (quien, X, cuando) => intenta(quien, SQL_LLE, [X.a, cuando, A.olivar]);
const salida = (quien, X, cuando) => intenta(quien, SQL_SAL, [X.a, cuando, A.olivar]);
const pideLle = async (X, cuando) => motivo(await llegada(X.u, X, cuando));
const pideSal = async (X, cuando) => motivo(await salida(X.u, X, cuando));
const cambia = async (quien, id, cuando) => motivo(await intenta(quien, `SELECT public.auxiliar_change_flight($1, 'AV9300', $2::timestamptz) j`, [id, cuando]));
const horaDe = async (id) => val(`SELECT to_char(required_arrival_at AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') FROM public.reservations WHERE id = $1`, [id]);
const enciende = (on) => q(`UPDATE public.app_settings SET crew_request_close_enabled = $1 WHERE id = 'singleton'`, [on]);
const avisa = async (hm, dia = D1) => Number(await val(`SELECT public.crew_request_close_reminders($1::timestamptz)`, [B(dia, hm)]));
const bandeja = async (kind, dia = D2) => q(`SELECT o.profile_id, o.title, o.body FROM public.notification_outbox o WHERE o.dedupe_key LIKE $1 ORDER BY o.profile_id`, ['cierre:' + kind + ':' + dia + ':%']);

await enciende(true);

// ── ANTES (como está producción hoy) ────────────────────────────────────────
console.log('\nAntes de 0198 · domingo 8:30 p. m.: cada una deja pedidos hechos a tiempo');
await ahora(B(HOY, '20:30'));
{ const r = await salida(VECINA.u, VECINA, B(D1, '05:00')); t('(la vecina pide su salida de mañana lunes 5:00 a. m.)', !r.error, r.error && r.error.message); VECINA.salManana = r.rows && r.rows[0].id; }
{ const r = await salida(JULI.u, JULI, B(D2, '10:00')); t('(Juliana pide una salida para el martes)', !r.error, r.error && r.error.message); JULI.salMartes = r.rows && r.rows[0].id; }
{ const r = await llegada(JULI.u, JULI, B(D2, '18:00')); t('(…y una llegada para el martes)', !r.error, r.error && r.error.message); JULI.lleMartes = r.rows && r.rows[0].id; }
{ const r = await llegada(STEFA.u, STEFA, B(D1, '12:30')); t('(Stefa pide su llegada de mañana 12:30)', !r.error, r.error && r.error.message); STEFA.lleManana = r.rows && r.rows[0].id; }

console.log('\nAntes de 0198 · domingo 9:30 p. m.: cerrado para todo (lo que pasó el 14-dic)');
await ahora(B(HOY, '21:30'));
t('la SALIDA de mañana está cerrada', (await pideSal(LAURA, B(D1, '06:00'))) === 'request_closed');
t('la LLEGADA de mañana TAMBIÉN está cerrada', (await pideLle(LAURA, B(D1, '16:15'))) === 'request_closed');
t('la LLEGADA de hoy mismo también', (await pideLle(LAURA, B(HOY, '23:00'))) === 'request_closed');
const antes = {
  pausa: await huella('guard_billing_pause'), corte: await huella('crew_request_deadline'), excel: await huella('excel_cutoff_alerts'),
  cambiar: await huella('auxiliar_change_flight'), cierreAt: await huella('crew_request_close_at'), now: await huella('crew_request_now'),
  label: await huella('crew_request_close_label'), guard: await huella('guard_request_close'), avisos: await huella('crew_request_close_reminders'),
  reservas: Number(await val(`SELECT count(*) FROM public.reservations`)),
  filas: await val(`SELECT md5(string_agg(id::text || required_arrival_at::text || direction::text, ',' ORDER BY id)) FROM public.reservations`),
};

// ── 0198 ────────────────────────────────────────────────────────────────────
console.log('\nAplicar 0198 (dos veces)');
let err = null;
try { await aplicar(db, UP); await aplicar(db, UP); } catch (e) { err = e; }
t('la migración corre, y dos veces', !err, err && err.message);
if (err) { console.log('\n✗ no se puede seguir'); process.exit(1); }

console.log('\nRecién aplicada: lo que NO se toca');
t('el interruptor sigue ENCENDIDO (no lo apaga ni lo prende)', (await val(`SELECT crew_request_close_enabled FROM public.app_settings WHERE id = 'singleton'`)) === true);
t('la hora sigue en 9:00 p. m. (1260)', Number(await val(`SELECT crew_request_close_min FROM public.app_settings WHERE id = 'singleton'`)) === 1260);
t('ninguna reserva cambió', Number(await val(`SELECT count(*) FROM public.reservations`)) === antes.reservas
  && (await val(`SELECT md5(string_agg(id::text || required_arrival_at::text || direction::text, ',' ORDER BY id)) FROM public.reservations`)) === antes.filas);
t('no se tocó ninguna otra función', (await huella('guard_billing_pause')) === antes.pausa && (await huella('crew_request_deadline')) === antes.corte
  && (await huella('excel_cutoff_alerts')) === antes.excel && (await huella('auxiliar_change_flight')) === antes.cambiar
  && (await huella('crew_request_close_at')) === antes.cierreAt && (await huella('crew_request_now')) === antes.now && (await huella('crew_request_close_label')) === antes.label);
t('sí cambiaron el candado y los avisos', (await huella('guard_request_close')) !== antes.guard && (await huella('crew_request_close_reminders')) !== antes.avisos);
t('siguen los dos disparadores, una vez cada uno', Number(await val(`SELECT count(*) FROM pg_trigger WHERE tgname IN ('tr_reservations_request_close_ins','tr_reservations_request_close_upd') AND NOT tgisinternal`)) === 2);
t('el de cambios ahora mira la hora y el sentido', Number(await val(`SELECT array_length(tgattr::int2[], 1) FROM pg_trigger WHERE tgname = 'tr_reservations_request_close_upd'`)) === 2);
t('el reloj sigue programado una sola vez, cada 5 min', Number(await val(`SELECT count(*) FROM cron.job WHERE jobname = 'crew-request-close-reminders'`)) === 1
  && (await val(`SELECT schedule FROM cron.job WHERE jobname = 'crew-request-close-reminders'`)) === '*/5 * * * *');
t('el candado sigue sin poderse llamar desde la app', (await val(`SELECT has_function_privilege('authenticated', 'public.guard_request_close()', 'EXECUTE')`)) === false);

// ── SALIDAS: igual que en 0197 ──────────────────────────────────────────────
console.log('\nSALIDAS · domingo 9:30 p. m. (igual que ayer)');
{
  const r = await salida(LAURA.u, LAURA, B(D1, '05:00'));
  t('NO pide la salida de mañana lunes 5:00 a. m.', !!r.error && r.error.hint === 'request_closed', r.error ? r.error.message : 'pasó');
  t('…con el código RB403', !!r.error && r.error.code === 'RB403', r.error && r.error.code);
  t('…y el texto dice que lo que cerró es el traslado al aeropuerto', !!r.error && r.error.message === `Los traslados al aeropuerto para ese día cerraron el domingo ${NUM} a las 9:00 p. m. Si es urgente, escríbele a Coordinación.`, r.error && r.error.message);
}
t('NO pide salida para mañana 11:59 p. m.', (await pideSal(LAURA, B(D1, '23:59'))) === 'request_closed');
t('NO pide salida para hoy', (await pideSal(LAURA, B(HOY, '23:30'))) === 'request_closed');
t('NO pide salida para la madrugada del martes 1:30 a. m. (es del lunes)', (await pideSal(LAURA, B(D2, '01:30'))) === 'request_closed');
t('SÍ pide salida para el martes 2:00 a. m. (ya es del martes)', (await pideSal(LAURA, B(D2, '02:00'))) === true);
t('SÍ pide salida para dentro de 10 días', (await pideSal(LAURA, B(D10, '06:00'))) === true);

// ── LLEGADAS: a cualquier hora ──────────────────────────────────────────────
console.log('\nLLEGADAS · domingo 9:30 p. m. (lo nuevo)');
t('SÍ pide la llegada de mañana lunes 4:15 p. m.', (await pideLle(LAURA, B(D1, '16:15'))) === true);
t('SÍ pide una llegada para hoy mismo 11:00 p. m.', (await pideLle(LAURA, B(HOY, '23:00'))) === true);
t('SÍ pide una llegada para la madrugada 1:00 a. m.', (await pideLle(LAURA, B(D1, '01:00'))) === true);
t('SÍ pide una llegada para dentro de 10 días', (await pideLle(LAURA, B(D10, '18:00'))) === true);

console.log('\nLLEGADAS · lunes 3:10 p. m. (el caso de Stefa: le reasignaron vuelos)');
await ahora(B(D1, '15:10'));
await hoy(D1);
t('cambia su llegada de las 12:30 a las 4:15 p. m. del mismo día', (await cambia(STEFA.u, STEFA.lleManana, B(D1, '16:15'))) === true);
t('…y queda con la hora nueva', (await horaDe(STEFA.lleManana)) === `${D1} 16:15`);
{ const r = await intenta(STEFA.u, `SELECT public.auxiliar_cancel_reservation($1, 'me cambiaron el vuelo') j`, [STEFA.lleManana]); t('(se la cancelan)', !r.error, r.error && r.error.message); }
t('SÍ pide ella misma una llegada nueva para HOY 4:15 p. m.', (await pideLle(STEFA, B(D1, '16:15'))) === true);
t('…pero una SALIDA para hoy sigue cerrada', (await pideSal(STEFA, B(D1, '19:00'))) === 'request_closed');

// ── CAMBIAR EL VUELO ────────────────────────────────────────────────────────
console.log('\nCambiar la hora o el vuelo · lunes 3:10 p. m. (hoy cerrado, el martes abierto)');
t('LLEGADA: la del martes (abierto) la trae a hoy (cerrado): pasa', (await cambia(JULI.u, JULI.lleMartes, B(D1, '22:00'))) === true);
t('…y queda hoy a las 10:00 p. m.', (await horaDe(JULI.lleMartes)) === `${D1} 22:00`);
t('LLEGADA: la devuelve al martes: pasa', (await cambia(JULI.u, JULI.lleMartes, B(D2, '18:00'))) === true);
t('SALIDA: la del martes (abierto) NO la trae a hoy (cerrado)', (await cambia(JULI.u, JULI.salMartes, B(D1, '20:00'))) === 'request_closed');
{ const r = await intenta(JULI.u, `SELECT public.auxiliar_change_flight($1, 'AV9300', $2::timestamptz) j`, [JULI.salMartes, B(D1, '20:00')]);
  t('…con el texto del cambio', !!r.error && r.error.code === 'RB403' && /^Ese día ya cerró los traslados al aeropuerto \(.+\): no puedes pasar el tuyo para allá\. Si es urgente, escríbele a Coordinación\.$/.test(r.error.message), r.error && r.error.message); }
t('…quedó donde estaba', (await horaDe(JULI.salMartes)) === `${D2} 10:00`);
t('SALIDA: tampoco a la madrugada del martes 1:00 a. m. (es de hoy)', (await cambia(JULI.u, JULI.salMartes, B(D2, '01:00'))) === 'request_closed');
t('SALIDA: sí le cambia la hora dentro del martes', (await cambia(JULI.u, JULI.salMartes, B(D2, '12:00'))) === true);
t('SALIDA: sí la pasa al miércoles', (await cambia(JULI.u, JULI.salMartes, B(D3, '09:00'))) === true);
await q(`UPDATE public.reservations SET required_arrival_at = $2::timestamptz WHERE id = $1`, [VECINA.salManana, B(D1, '19:00')]);   // (el sistema la deja a las 7 p. m. para probar)
t('SALIDA de hoy (ya cerrado): sí la mueve dentro de hoy (vuelo atrasado)', (await cambia(VECINA.u, VECINA.salManana, B(D1, '21:30'))) === true);
t('…y hasta la madrugada 0:40 (sigue siendo lo ya cerrado)', (await cambia(VECINA.u, VECINA.salManana, B(D2, '00:40'))) === true);
t('…y la saca al martes 9:00 a. m. (abierto)', (await cambia(VECINA.u, VECINA.salManana, B(D2, '09:00'))) === true);

console.log('\nNadie vuelve salida una llegada pedida tarde');
{
  const lle = await llegada(JULI.u, JULI, B(D1, '23:00'));
  t('(Juliana pide una llegada para hoy 11:00 p. m.: pasa)', !lle.error, lle.error && lle.error.message);
  const id = lle.rows && lle.rows[0].id;
  const r = await intenta(JULI.u, `UPDATE public.reservations SET direction = 'home_to_airport', status_h2a = 'requested', status_a2h = NULL WHERE id = $1`, [id]);
  t('con su sesión no puede volverla salida (día cerrado)', !!r.error && r.error.hint === 'request_closed', r.error ? r.error.message : 'pasó');
  t('…sigue siendo llegada', (await val(`SELECT direction::text FROM public.reservations WHERE id = $1`, [id])) === 'airport_to_home');
  const r2 = await intenta(JULI.u, `UPDATE public.reservations SET direction = 'home_to_airport', status_h2a = 'requested', status_a2h = NULL WHERE id = $1`, [JULI.lleMartes]);
  t('en un día abierto el candado no estorba', !r2.error || r2.error.hint !== 'request_closed', r2.error && r2.error.message);
}

console.log('\nEl jefe y el sistema NO pasan por el freno');
{ const r = await intenta(jefe, `SELECT public.admin_create_reservation($1, 'sal', $2::timestamptz, 'AV9300', NULL) id`, [LAURA.a, B(D1, '20:00')]);
  t('«Nuevo pedido» del jefe: una SALIDA para hoy', !r.error && !!r.rows[0].id, r.error && r.error.message); }
{ const r = await salida(jefe, LAURA, B(D1, '21:00')); t('el jefe inserta una salida de ella para hoy', !r.error, r.error && r.error.message); }
{ const r = await salida(null, LAURA, B(D1, '22:00')); t('el sistema (sin sesión) inserta una salida para hoy', !r.error, r.error && r.error.message); }

console.log('\nApagado: nada frena');
await enciende(false);
t('apagado: pide una SALIDA para hoy', (await pideSal(STEFA, B(D1, '19:30'))) === true);
await enciende(true);

// ── AVISOS ──────────────────────────────────────────────────────────────────
console.log('\nLos dos avisos (lunes 14, para el martes)');
await q(`DELETE FROM public.reservations WHERE auxiliar_profile_id IN ($1, $2)`, [LAURA.a, STEFA.a]);   // Laura y Stefa quedan sin pedidos
{ const r = await llegada(STEFA.u, STEFA, B(D2, '17:00')); t('(Stefa pide SOLO una llegada para el martes)', !r.error, r.error && r.error.message); }
t('7:59 p. m.: todavía no', (await avisa('19:59')) === 0);
{
  const nn = await avisa('20:00');
  const b = await bandeja('hora');
  const quien = b.map((x) => x.profile_id);
  t('8:00 p. m.: sale a Laura (sin nada para el martes)', quien.includes(LAURA.u), { nn, n: b.length });
  t('…no a las que ya tienen algo para el martes (Juliana, la vecina, Stefa con su llegada)', ![JULI.u, VECINA.u, STEFA.u].some((u) => quien.includes(u)), quien.length);
  const m = b.find((x) => x.profile_id === LAURA.u) || {};
  t('…el título no cambia', m.title === '¿Viajas mañana? Pide antes de las 9 ⏰', m.title);
  t('…el texto dice que es el traslado al aeropuerto y que las llegadas van a cualquier hora', m.body === 'Los traslados al aeropuerto de mañana se piden hasta las 9:00 p. m. Las llegadas las puedes pedir a cualquier hora.', m.body);
}
t('8:05 p. m.: no se repite', (await avisa('20:05')) === 0);
{
  const nn = await avisa('20:55');
  const b = await bandeja('cinco');
  const m = b.find((x) => x.profile_id === LAURA.u) || {};
  t('8:55 p. m.: «Quedan 5 minutos ⏳» a Laura', nn >= 1 && m.title === 'Quedan 5 minutos ⏳', { nn, t: m.title });
  t('…con el texto nuevo', m.body === 'A las 9:00 p. m. cerramos los traslados al aeropuerto de mañana. Si viajas y aún no has pedido, hazlo ya.', m.body);
}
t('9:00 p. m.: ya cerró, nada', (await avisa('21:00')) === 0);

// ── DOWN ────────────────────────────────────────────────────────────────────
console.log('\nLa reversa de 0198 (vuelve a lo de 0197)');
err = null;
try { await db.exec(fs.readFileSync(DOWN, 'utf8')); } catch (e) { err = e; }
t('el down corre', !err, err && err.message);
t('el candado y los avisos quedan idénticos a los de 0197', (await huella('guard_request_close')) === antes.guard && (await huella('crew_request_close_reminders')) === antes.avisos);
t('el disparador de cambios vuelve a mirar solo la hora', Number(await val(`SELECT array_length(tgattr::int2[], 1) FROM pg_trigger WHERE tgname = 'tr_reservations_request_close_upd'`)) === 1);
t('el interruptor y la hora no se movieron', (await val(`SELECT crew_request_close_enabled FROM public.app_settings WHERE id = 'singleton'`)) === true
  && Number(await val(`SELECT crew_request_close_min FROM public.app_settings WHERE id = 'singleton'`)) === 1260);
await ahora(B(D1, '21:30'));
t('con el down, la llegada de mañana vuelve a estar cerrada', (await pideLle(LAURA, B(D2, '16:00'))) === 'request_closed');
err = null;
try { await aplicar(db, UP); } catch (e) { err = e; }
t('y se puede volver a subir 0198', !err, err && err.message);
t('…con la llegada otra vez abierta', (await pideLle(LAURA, B(D2, '16:00'))) === true);
t('…y la salida cerrada', (await pideSal(LAURA, B(D2, '06:00'))) === 'request_closed');
t('lo demás sigue igual', (await huella('guard_billing_pause')) === antes.pausa && (await huella('excel_cutoff_alerts')) === antes.excel && (await huella('auxiliar_change_flight')) === antes.cambiar);

console.log(`\n${fallas.length ? '✗' : '✓'} ${ok} bien, ${fallas.length} mal`);
if (fallas.length) { fallas.forEach((f) => console.log('   ✗ ' + f)); process.exit(1); }
