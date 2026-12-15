// 0199 · El cierre de la madrugada — verificación en la base LOCAL (PGlite).
// Sin red: nunca toca dev ni producción. Gente FICTICIA.
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0199-pglite.mjs
//
// Arma la base en memoria con las migraciones 0001–0198, ENCIENDE el cierre (como está
// producción), reproduce el caso del 15-dic, aplica 0199 (dos veces) y comprueba, con la
// hora SIMULADA (rendio.request_now, solo sesión postgres):
//   · antes de 0199 la presentación de las 0:30 había que pedirla dos noches antes;
//   · 0199 no toca el interruptor, la hora de las 9:00 p. m., ninguna fila ni las demás funciones;
//   · presentación 0:00, 0:30 y 1:59: cierra el día anterior a las 2:00 p. m. (antes pasa; a las
//     2:00 p. m. en punto frena con RB403 / request_closed) y el texto trae el día y la hora nuevos;
//   · presentación 2:00 y 3:40 (y el resto del día): igual que hoy, 9:00 p. m. del día anterior;
//   · cambiar el ajuste mueve el cierre de la madrugada y no el de las 9:00 p. m.; el rango se respeta;
//     el jefe lo guarda con su sesión (UPDATE directo con RLS) y el tripulante no;
//   · la LLEGADA pasa siempre; el jefe y el sistema pasan siempre; apagado, nada frena;
//   · cambiar una salida hacia la franja, dentro de ella y fuera de ella (UPDATE y «Cambió mi vuelo»);
//   · los dos avisos siguen igual; la migración dos veces no pisa el ajuste;
//   · el down de 0199 deja la cuenta como la dejó 0197/0198 y se puede volver a subir.
// Qué NO cubre: PostgREST, el JWT real, pg_cron corriendo ni que la notificación
// llegue al teléfono (aquí solo se mira la bandeja notification_outbox).
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const UP = '0199_cierre_madrugada.sql';
const DOWN = path.join(AQUI, '..', 'down_migrations', '0199_cierre_madrugada.down.sql');
// Las fechas salen del reloj de verdad: auxiliar_change_flight compara con el now() real
// («Esa hora ya pasó», «hasta 14 días adelante»). El «domingo» de la prueba es el próximo
// domingo que quede a 2 días o más; lunes (D1), martes (D2) y miércoles (D3) le siguen.
const masDias = (iso, k) => new Date(Date.parse(iso + 'T12:00:00Z') + k * 86400000).toISOString().slice(0, 10);
const REAL = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
let HOY = masDias(REAL, 2);
while (new Date(HOY + 'T12:00:00Z').getUTCDay() !== 0) HOY = masDias(HOY, 1);
const D1 = masDias(HOY, 1), D2 = masDias(HOY, 2), D3 = masDias(HOY, 3), D4 = masDias(HOY, 4), D10 = masDias(HOY, 10);
const NUM = Number(HOY.slice(8)), NUM1 = Number(D1.slice(8));   // el número del domingo y del lunes, para los textos

const { db } = await abrirBase({ hasta: 198 });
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
// (los .sql del repo pueden estar con CRLF en Windows: la huella no cuenta los retornos de carro)
const huella = async (fn) => val(`SELECT md5(replace(p.prosrc, chr(13), '')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = $1`, [fn]);
const hoy = (d) => q(`SELECT set_config('rendio.billing_today', $1, false)`, [d]);
const ahora = (iso) => q(`SELECT set_config('rendio.request_now', $1, false)`, [iso || '']);
const B = (dia, hm) => `${dia}T${hm}:00-05:00`;
const motivo = (r) => (r.error ? (r.error.hint || r.error.code || r.error.message) : true);
const cierra = async (cuando) => val(`SELECT to_char(public.crew_request_close_at($1::timestamptz) AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI')`, [cuando]);

await hoy(HOY);

console.log('\nEl mundo de la prueba (domingo ' + HOY + ', lunes ' + D1 + ', martes ' + D2 + '; cierre ENCENDIDO como en producción)');
const A = await fixtures(db, { auxName: 'Laura Sin Pedido' });
const jefe = await user(db, A.org, 'admin', 'Julián Jefe');
let n = 0;
const trip = async (name, res = A.olivar) => {
  const u = await user(db, A.org, 'auxiliar', name + ' ' + (++n));
  return { u, a: (await one(`INSERT INTO public.auxiliar_profiles (profile_id, residence_id) VALUES ($1, $2) RETURNING id`, [u, res])).id, name };
};
const LAURA = { u: A.auxUser, a: A.aux, name: 'Laura Sin Pedido' };
const JULI = await trip('Juliana Pide Tarde');
const STEFA = await trip('Stefa Con Llegada');
for (const X of [LAURA, JULI, STEFA]) await q(`INSERT INTO public.push_subscriptions (profile_id, endpoint, p256dh, auth) VALUES ($1, $2, 'k', 'a')`, [X.u, 'https://push.prueba/' + X.u]);

const SQL_LLE = `INSERT INTO public.reservations (auxiliar_profile_id, direction, status_a2h, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
  VALUES ($1, 'airport_to_home', 'scheduled', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`;
const SQL_SAL = `INSERT INTO public.reservations (auxiliar_profile_id, direction, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
  VALUES ($1, 'home_to_airport', 'requested', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`;
const llegada = (quien, X, cuando) => intenta(quien, SQL_LLE, [X.a, cuando, A.olivar]);
const salida = (quien, X, cuando) => intenta(quien, SQL_SAL, [X.a, cuando, A.olivar]);
const pideLle = async (X, cuando) => motivo(await llegada(X.u, X, cuando));
const pideSal = async (X, cuando) => motivo(await salida(X.u, X, cuando));
const cambia = async (quien, id, cuando) => motivo(await intenta(quien, `SELECT public.auxiliar_change_flight($1, 'AV9300', $2::timestamptz) j`, [id, cuando]));
const mueve = async (quien, id, cuando) => intenta(quien, `UPDATE public.reservations SET required_arrival_at = $2::timestamptz WHERE id = $1`, [id, cuando]);
const horaDe = async (id) => val(`SELECT to_char(required_arrival_at AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') FROM public.reservations WHERE id = $1`, [id]);
const enciende = (on) => q(`UPDATE public.app_settings SET crew_request_close_enabled = $1 WHERE id = 'singleton'`, [on]);
const ajusta = (min) => q(`UPDATE public.app_settings SET crew_request_close_night_min = $1 WHERE id = 'singleton'`, [min]);
const avisa = async (hm, dia = D1) => Number(await val(`SELECT public.crew_request_close_reminders($1::timestamptz)`, [B(dia, hm)]));
const bandeja = async (kind, dia = D2) => q(`SELECT o.profile_id, o.title, o.body FROM public.notification_outbox o WHERE o.dedupe_key LIKE $1 ORDER BY o.profile_id`, ['cierre:' + kind + ':' + dia + ':%']);
const texto = (hm) => `Los traslados al aeropuerto para ese día cerraron el lunes ${NUM1} a las ${hm} Si es urgente, escríbele a Coordinación.`;

await enciende(true);

// ── ANTES (como está producción hoy: 0197 + 0198) ───────────────────────────
console.log('\nAntes de 0199 · lunes 7:45 a. m. (el caso del 15-dic: presentación el martes a las 0:30)');
await ahora(B(D1, '07:45'));
{
  const r = await salida(LAURA.u, LAURA, B(D2, '00:30'));
  t('la tripulante NO puede pedir su salida de presentación 0:30 (el error que vio)', !!r.error && r.error.hint === 'request_closed', r.error ? r.error.message : 'pasó');
  t('…porque cerró el domingo a las 9:00 p. m.', !!r.error && r.error.message === `Los traslados al aeropuerto para ese día cerraron el domingo ${NUM} a las 9:00 p. m. Si es urgente, escríbele a Coordinación.`, r.error && r.error.message);
}
t('la cuenta de hoy: presentación martes 0:30 cierra el domingo 9:00 p. m.', (await cierra(B(D2, '00:30'))) === `${HOY} 21:00`);
t('la columna nueva todavía no existe', Number(await val(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'app_settings' AND column_name = 'crew_request_close_night_min'`)) === 0);
const antes = {
  pausa: await huella('guard_billing_pause'), corte: await huella('crew_request_deadline'), excel: await huella('excel_cutoff_alerts'),
  cambiar: await huella('auxiliar_change_flight'), cierreAt: await huella('crew_request_close_at'), now: await huella('crew_request_now'),
  label: await huella('crew_request_close_label'), guard: await huella('guard_request_close'), avisos: await huella('crew_request_close_reminders'),
  admin: await huella('admin_create_reservation'),
  reservas: Number(await val(`SELECT count(*) FROM public.reservations`)),
  filas: await val(`SELECT md5(string_agg(id::text || required_arrival_at::text || direction::text, ',' ORDER BY id)) FROM public.reservations`),
  disparadores: await val(`SELECT md5(string_agg(pg_get_triggerdef(oid), ',' ORDER BY tgname)) FROM pg_trigger WHERE tgrelid = 'public.reservations'::regclass AND NOT tgisinternal`),
  ajustes: await val(`SELECT md5((to_jsonb(s) - 'updated_at')::text) FROM public.app_settings s WHERE id = 'singleton'`),
  reloj: await val(`SELECT md5(string_agg(jobname || schedule || command, ',' ORDER BY jobname)) FROM cron.job`),
};

// ── 0199 ────────────────────────────────────────────────────────────────────
console.log('\nAplicar 0199 (dos veces)');
let err = null;
try { await aplicar(db, UP); await aplicar(db, UP); } catch (e) { err = e; }
t('la migración corre, y dos veces', !err, err && err.message);
if (err) { console.log('\n✗ no se puede seguir'); process.exit(1); }

console.log('\nRecién aplicada: lo que NO se toca');
t('el interruptor sigue ENCENDIDO', (await val(`SELECT crew_request_close_enabled FROM public.app_settings WHERE id = 'singleton'`)) === true);
t('la hora de las 9:00 p. m. sigue en 1260 y la madrugada del día operativo en 120', Number(await val(`SELECT crew_request_close_min FROM public.app_settings WHERE id = 'singleton'`)) === 1260
  && Number(await val(`SELECT route_night_cutoff_min FROM public.app_settings WHERE id = 'singleton'`)) === 120);
t('ninguna reserva cambió', Number(await val(`SELECT count(*) FROM public.reservations`)) === antes.reservas
  && (await val(`SELECT md5(string_agg(id::text || required_arrival_at::text || direction::text, ',' ORDER BY id)) FROM public.reservations`)) === antes.filas);
t('no se tocó ninguna otra función (freno, texto, hora de ahora, avisos, corte del Excel, cambios del jefe)',
  (await huella('guard_billing_pause')) === antes.pausa && (await huella('crew_request_deadline')) === antes.corte
  && (await huella('excel_cutoff_alerts')) === antes.excel && (await huella('auxiliar_change_flight')) === antes.cambiar
  && (await huella('crew_request_now')) === antes.now && (await huella('crew_request_close_label')) === antes.label
  && (await huella('guard_request_close')) === antes.guard && (await huella('crew_request_close_reminders')) === antes.avisos
  && (await huella('admin_create_reservation')) === antes.admin);
t('sí cambió la cuenta del cierre', (await huella('crew_request_close_at')) !== antes.cierreAt);
t('los disparadores y el reloj quedan idénticos', (await val(`SELECT md5(string_agg(pg_get_triggerdef(oid), ',' ORDER BY tgname)) FROM pg_trigger WHERE tgrelid = 'public.reservations'::regclass AND NOT tgisinternal`)) === antes.disparadores
  && (await val(`SELECT md5(string_agg(jobname || schedule || command, ',' ORDER BY jobname)) FROM cron.job`)) === antes.reloj);
t('los ajustes: lo único que cambió es la columna nueva', (await val(`SELECT md5((to_jsonb(s) - 'updated_at' - 'crew_request_close_night_min')::text) FROM public.app_settings s WHERE id = 'singleton'`)) === antes.ajustes);
t('la columna nueva es entera, no nula y vale 840 (2:00 p. m.)', Number(await val(`SELECT crew_request_close_night_min FROM public.app_settings WHERE id = 'singleton'`)) === 840
  && (await val(`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'app_settings' AND column_name = 'crew_request_close_night_min'`)) === 'NO'
  && (await val(`SELECT data_type FROM information_schema.columns WHERE table_name = 'app_settings' AND column_name = 'crew_request_close_night_min'`)) === 'integer');
t('…con su comentario', /^0199:/.test(await val(`SELECT col_description('public.app_settings'::regclass, a.attnum) FROM pg_attribute a WHERE a.attrelid = 'public.app_settings'::regclass AND a.attname = 'crew_request_close_night_min'`)));
t('la cuenta sigue abierta a la app (la lee) y el freno no', (await val(`SELECT has_function_privilege('authenticated', 'public.crew_request_close_at(timestamptz)', 'EXECUTE')`)) === true
  && (await val(`SELECT has_function_privilege('authenticated', 'public.guard_request_close()', 'EXECUTE')`)) === false);

// ── LA CUENTA ───────────────────────────────────────────────────────────────
console.log('\nLa cuenta del cierre (martes = presentación)');
t('0:30 → cierra el lunes a las 2:00 p. m.', (await cierra(B(D2, '00:30'))) === `${D1} 14:00`);
t('0:00 en punto → igual', (await cierra(B(D2, '00:00'))) === `${D1} 14:00`);
t('1:59 → igual', (await cierra(B(D2, '01:59'))) === `${D1} 14:00`);
t('2:00 → igual que hoy: el lunes a las 9:00 p. m.', (await cierra(B(D2, '02:00'))) === `${D1} 21:00`);
t('3:40 → igual que hoy', (await cierra(B(D2, '03:40'))) === `${D1} 21:00`);
t('mediodía → igual que hoy', (await cierra(B(D2, '12:00'))) === `${D1} 21:00`);
t('11:59 p. m. → igual que hoy', (await cierra(B(D2, '23:59'))) === `${D1} 21:00`);
t('la madrugada del lunes (0:30) cierra el domingo a las 2:00 p. m.', (await cierra(B(D1, '00:30'))) === `${HOY} 14:00`);
t('sin presentación: nada', (await val(`SELECT public.crew_request_close_at(NULL)`)) === null);

// ── SALIDAS EN LA MADRUGADA ─────────────────────────────────────────────────
console.log('\nSALIDAS con presentación el martes en la madrugada');
await ahora(B(D1, '07:45'));
t('el caso del 15-dic: lunes 7:45 a. m. pide presentación 0:30 → pasa', (await pideSal(LAURA, B(D2, '00:30'))) === true);
await ahora(B(D1, '13:59'));
t('lunes 1:59 p. m. · presentación 0:30 → pasa', (await pideSal(LAURA, B(D2, '00:30'))) === true);
t('…presentación 1:59 → pasa', (await pideSal(LAURA, B(D2, '01:59'))) === true);
t('…presentación 0:00 → pasa', (await pideSal(LAURA, B(D2, '00:00'))) === true);
await ahora(B(D1, '14:00'));
{
  const r = await salida(LAURA.u, LAURA, B(D2, '00:30'));
  t('lunes 2:00 p. m. en punto · presentación 0:30 → ya no', !!r.error && r.error.hint === 'request_closed', r.error ? r.error.message : 'pasó');
  t('…con el código RB403', !!r.error && r.error.code === 'RB403', r.error && r.error.code);
  t('…y el texto trae el día y la hora nuevos', !!r.error && r.error.message === texto('2:00 p. m.'), r.error && r.error.message);
}
t('lunes 2:00 p. m. · presentación 1:59 → ya no', (await pideSal(LAURA, B(D2, '01:59'))) === 'request_closed');
t('lunes 2:00 p. m. · presentación 0:00 → ya no', (await pideSal(LAURA, B(D2, '00:00'))) === 'request_closed');
await ahora(B(D1, '20:59'));
t('lunes 8:59 p. m. · presentación 0:30 → sigue cerrada (no se reabre)', (await pideSal(LAURA, B(D2, '00:30'))) === 'request_closed');
await ahora(B(D1, '23:30'));
t('lunes 11:30 p. m. · presentación 1:00 de esa misma noche → cerrada', (await pideSal(LAURA, B(D2, '01:00'))) === 'request_closed');
await ahora(B(D2, '13:59'));
t('otra noche: martes 1:59 p. m. · presentación miércoles 0:30 → pasa', (await pideSal(LAURA, B(D3, '00:30'))) === true);
await ahora(B(D2, '14:00'));
t('…y a las 2:00 p. m. en punto → ya no', (await pideSal(LAURA, B(D3, '00:30'))) === 'request_closed');

console.log('\nSALIDAS de las 2:00 a. m. en adelante (igual que hoy)');
await ahora(B(D1, '14:00'));
t('lunes 2:00 p. m. · presentación martes 2:00 a. m. → pasa', (await pideSal(LAURA, B(D2, '02:00'))) === true);
t('…presentación 3:40 a. m. → pasa', (await pideSal(LAURA, B(D2, '03:40'))) === true);
await ahora(B(D1, '20:59'));
t('lunes 8:59 p. m. · presentación 2:00 a. m. → pasa', (await pideSal(LAURA, B(D2, '02:00'))) === true);
t('…presentación 3:40 a. m. → pasa', (await pideSal(LAURA, B(D2, '03:40'))) === true);
t('…presentación 5:00 a. m. → pasa', (await pideSal(LAURA, B(D2, '05:00'))) === true);
await ahora(B(D1, '21:00'));
{
  const r = await salida(LAURA.u, LAURA, B(D2, '03:40'));
  t('lunes 9:00 p. m. en punto · presentación 3:40 a. m. → ya no', !!r.error && r.error.code === 'RB403' && r.error.hint === 'request_closed', r.error ? r.error.code + ' ' + r.error.hint : 'pasó');
  t('…el texto dice las 9:00 p. m.', !!r.error && r.error.message === texto('9:00 p. m.'), r.error && r.error.message);
}
t('lunes 9:00 p. m. · presentación 2:00 a. m. → ya no', (await pideSal(LAURA, B(D2, '02:00'))) === 'request_closed');
t('lunes 9:00 p. m. · presentación 10:00 a. m. → ya no', (await pideSal(LAURA, B(D2, '10:00'))) === 'request_closed');
t('lunes 9:00 p. m. · presentación miércoles 3:00 a. m. → pasa', (await pideSal(LAURA, B(D3, '03:00'))) === true);
t('lunes 9:00 p. m. · presentación dentro de 10 días → pasa', (await pideSal(LAURA, B(D10, '06:00'))) === true);

// ── LLEGADAS, JEFE, SISTEMA, APAGADO ────────────────────────────────────────
console.log('\nLLEGADAS, jefe, sistema y apagado');
await ahora(B(D1, '15:00'));
t('LLEGADA con presentación martes 0:30 (cerrada para salidas) → pasa', (await pideLle(LAURA, B(D2, '00:30'))) === true);
t('LLEGADA con presentación 1:59 → pasa', (await pideLle(LAURA, B(D2, '01:59'))) === true);
t('LLEGADA para hoy mismo 11:00 p. m. → pasa', (await pideLle(LAURA, B(D1, '23:00'))) === true);
t('(control) la SALIDA de presentación 0:30 → ya no', (await pideSal(LAURA, B(D2, '00:30'))) === 'request_closed');
{ const r = await intenta(jefe, `SELECT public.admin_create_reservation($1, 'sal', $2::timestamptz, 'AV9300', NULL) id`, [STEFA.a, B(D2, '00:30')]);
  t('«Nuevo pedido» del jefe: una SALIDA con presentación 0:30 → pasa', !r.error && !!r.rows[0].id, r.error && r.error.message); }
{ const r = await salida(jefe, LAURA, B(D2, '00:45')); t('el jefe inserta una salida de ella en la franja cerrada', !r.error, r.error && r.error.message); }
{ const r = await salida(null, LAURA, B(D2, '01:15')); t('el sistema (sin sesión) inserta una salida en la franja cerrada', !r.error, r.error && r.error.message); }
t('(control) encendido: la SALIDA de hoy 7:30 p. m. ya está cerrada', (await pideSal(STEFA, B(D1, '19:30'))) === 'request_closed');
await enciende(false);
t('apagado: la misma SALIDA pasa', (await pideSal(STEFA, B(D1, '19:30'))) === true);
await enciende(true);

// ── EL AJUSTE ───────────────────────────────────────────────────────────────
console.log('\nEl ajuste crew_request_close_night_min');
await ajusta(1020);
t('con 5:00 p. m. (1020): presentación 0:30 cierra el lunes a las 5:00 p. m.', (await cierra(B(D2, '00:30'))) === `${D1} 17:00`);
t('…y la de las 9:00 p. m. no se movió (presentación 2:00 a. m. sigue a las 9:00 p. m.)', (await cierra(B(D2, '02:00'))) === `${D1} 21:00`);
await ahora(B(D1, '16:59'));
t('lunes 4:59 p. m. · presentación 0:30 → pasa', (await pideSal(JULI, B(D2, '00:30'))) === true);
await ahora(B(D1, '17:00'));
{ const r = await salida(JULI.u, JULI, B(D2, '00:30'));
  t('lunes 5:00 p. m. en punto → ya no, y el texto dice las 5:00 p. m.', !!r.error && r.error.hint === 'request_closed' && r.error.message === texto('5:00 p. m.'), r.error ? r.error.message : 'pasó'); }
await ajusta(0);
t('con 0 (medianoche): presentación 0:30 cierra el lunes a las 0:00', (await cierra(B(D2, '00:30'))) === `${D1} 00:00`);
await ajusta(1439);
t('con 1439 (11:59 p. m.): cierra el lunes a las 11:59 p. m.', (await cierra(B(D2, '00:30'))) === `${D1} 23:59`);
for (const v of [-1, 1440]) {
  const r = await intenta(null, `UPDATE public.app_settings SET crew_request_close_night_min = ${v} WHERE id = 'singleton'`);
  t(`el rango: ${v} se rechaza`, !!r.error && r.error.code === '23514', r.error && r.error.code);
}
t('…y el ajuste no se movió', Number(await val(`SELECT crew_request_close_night_min FROM public.app_settings WHERE id = 'singleton'`)) === 1439);
await ajusta(1020);
await aplicar(db, UP);
t('volver a correr la migración NO pisa el ajuste', Number(await val(`SELECT crew_request_close_night_min FROM public.app_settings WHERE id = 'singleton'`)) === 1020);
await ajusta(840);

// El jefe lo guarda desde Ajustes: UPDATE directo con su sesión (RLS de 0008), como crew_request_close_min.
async function comoRol(perfil, sql, p) {
  await como(perfil);
  await db.exec('SET ROLE authenticated');
  try { return { rows: await q(sql, p) }; } catch (e) { return { error: e }; } finally { await db.exec('RESET ROLE'); await sistema(); }
}
{
  const r = await comoRol(jefe, `UPDATE public.app_settings SET crew_request_close_night_min = 900 WHERE id = 'singleton' RETURNING crew_request_close_night_min AS v`);
  t('el jefe guarda el ajuste con su sesión (UPDATE directo, sin permiso ni RPC nuevos)', !r.error && r.rows.length === 1 && Number(r.rows[0].v) === 900, r.error && r.error.message);
  const r2 = await comoRol(LAURA.u, `UPDATE public.app_settings SET crew_request_close_night_min = 1 WHERE id = 'singleton' RETURNING 1`);
  t('un tripulante no puede (la política de 0008)', (!r2.error && r2.rows.length === 0) || !!r2.error, r2.error && r2.error.message);
  const r3 = await comoRol(LAURA.u, `SELECT crew_request_close_night_min AS v FROM public.app_settings WHERE id = 'singleton'`);
  t('…pero sí lo lee (la app lo necesita para la misma cuenta)', !r3.error && Number(r3.rows[0].v) === 900, r3.error && r3.error.message);
  await ajusta(840);
}

// ── CAMBIAR UNA SALIDA ──────────────────────────────────────────────────────
console.log('\nCambiar una salida hacia la franja, dentro de ella y fuera de ella');
const idSal = async (X, cuando) => { const r = await salida(null, X, cuando); return r.rows[0].id; };   // las pone el sistema
const abierta = await idSal(JULI, B(D4, '10:00'));
const enFranja = await idSal(JULI, B(D2, '01:00'));
const lleFranja = await idSal(STEFA, B(D2, '10:00'));   // se vuelve llegada de verdad más abajo
await q(`UPDATE public.reservations SET direction = 'airport_to_home', status_h2a = NULL, status_a2h = 'scheduled', required_arrival_at = $2::timestamptz WHERE id = $1`, [lleFranja, B(D2, '00:30')]);
await ahora(B(D1, '13:00'));
t('lunes 1:00 p. m. · una salida pasa de un día abierto a la franja (todavía abierta)', motivo(await mueve(JULI.u, abierta, B(D2, '01:00'))) === true);
await mueve(JULI.u, abierta, B(D4, '10:00'));
await ahora(B(D1, '15:00'));
{ const r = await mueve(JULI.u, abierta, B(D2, '00:40'));
  t('lunes 3:00 p. m. · NO pasa de un día abierto a la franja ya cerrada', !!r.error && r.error.code === 'RB403' && r.error.hint === 'request_closed', r.error ? r.error.code + ' ' + r.error.hint : 'pasó');
  t('…con su texto y la hora nueva', !!r.error && r.error.message === `Ese día ya cerró los traslados al aeropuerto (el lunes ${NUM1} a las 2:00 p. m.): no puedes pasar el tuyo para allá. Si es urgente, escríbele a Coordinación.`, r.error && r.error.message); }
t('…quedó donde estaba', (await horaDe(abierta)) === `${D4} 10:00`);
t('una salida que ya está en la franja cambia de hora dentro de la franja', motivo(await mueve(JULI.u, enFranja, B(D2, '01:30'))) === true);
t('…y sale de la franja hacia un día abierto', motivo(await mueve(JULI.u, enFranja, B(D4, '11:00'))) === true);
t('una salida de un día abierto pasa a otro día abierto', motivo(await mueve(JULI.u, abierta, B(D3, '09:00'))) === true);
t('una LLEGADA se mueve a la franja cerrada', motivo(await mueve(STEFA.u, lleFranja, B(D2, '01:45'))) === true);
t('una LLEGADA de la franja NO se vuelve salida', motivo(await intenta(STEFA.u, `UPDATE public.reservations SET direction = 'home_to_airport', status_h2a = 'requested', status_a2h = NULL WHERE id = $1`, [lleFranja])) === 'request_closed');
await ahora(B(D1, '21:30'));
t('lunes 9:30 p. m. · una salida de un día abierto NO pasa a las 3:00 a. m. de esa noche', motivo(await mueve(JULI.u, abierta, B(D2, '03:00'))) === 'request_closed');
await ahora(B(D1, '15:00'));
await hoy(D1);
{
  const sal2 = await idSal(LAURA, B(D4, '10:00'));
  t('«Cambió mi vuelo» · la salida NO entra a la franja cerrada', (await cambia(LAURA.u, sal2, B(D2, '00:40'))) === 'request_closed');
  await ahora(B(D1, '13:00'));
  t('«Cambió mi vuelo» · a la 1:00 p. m. sí entra', (await cambia(LAURA.u, sal2, B(D2, '00:40'))) === true);
  t('…y queda a la hora nueva', (await horaDe(sal2)) === `${D2} 00:40`);
}

// ── AVISOS: no cambian ──────────────────────────────────────────────────────
console.log('\nLos dos avisos no cambian (lunes, para el martes)');
await q(`DELETE FROM public.reservations WHERE auxiliar_profile_id IN ($1, $2, $3)`, [LAURA.a, JULI.a, STEFA.a]);
t('7:59 p. m.: todavía no', (await avisa('19:59')) === 0);
{
  await avisa('20:00');
  const m = (await bandeja('hora')).find((x) => x.profile_id === LAURA.u) || {};
  t('8:00 p. m.: sale a Laura con el título y el texto de 0198', m.title === '¿Viajas mañana? Pide antes de las 9 ⏰'
    && m.body === 'Los traslados al aeropuerto de mañana se piden hasta las 9:00 p. m. Las llegadas las puedes pedir a cualquier hora.', m);
}
{
  await avisa('20:55');
  const m = (await bandeja('cinco')).find((x) => x.profile_id === LAURA.u) || {};
  t('8:55 p. m.: «Quedan 5 minutos ⏳» con su texto', m.title === 'Quedan 5 minutos ⏳' && m.body === 'A las 9:00 p. m. cerramos los traslados al aeropuerto de mañana. Si viajas y aún no has pedido, hazlo ya.', m);
}
t('9:00 p. m.: nada', (await avisa('21:00')) === 0);

// ── DOWN ────────────────────────────────────────────────────────────────────
console.log('\nLa reversa de 0199 (vuelve a lo de 0198)');
await ajusta(1020);
err = null;
try { await db.exec(fs.readFileSync(DOWN, 'utf8')); } catch (e) { err = e; }
t('el down corre (incluso con el ajuste movido)', !err, err && err.message);
t('la cuenta queda idéntica a la de 0197', (await huella('crew_request_close_at')) === antes.cierreAt);
t('la columna ya no existe', Number(await val(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'app_settings' AND column_name = 'crew_request_close_night_min'`)) === 0);
t('…ni su regla de rango', Number(await val(`SELECT count(*) FROM pg_constraint WHERE conname = 'app_settings_crew_request_close_night_range'`)) === 0);
t('los ajustes quedan como antes de 0199', (await val(`SELECT md5((to_jsonb(s) - 'updated_at')::text) FROM public.app_settings s WHERE id = 'singleton'`)) === antes.ajustes);
t('lo demás sigue igual (freno, texto, avisos, cambios, disparadores, reloj)', (await huella('guard_request_close')) === antes.guard && (await huella('crew_request_close_label')) === antes.label
  && (await huella('crew_request_close_reminders')) === antes.avisos && (await huella('auxiliar_change_flight')) === antes.cambiar
  && (await val(`SELECT md5(string_agg(pg_get_triggerdef(oid), ',' ORDER BY tgname)) FROM pg_trigger WHERE tgrelid = 'public.reservations'::regclass AND NOT tgisinternal`)) === antes.disparadores
  && (await val(`SELECT md5(string_agg(jobname || schedule || command, ',' ORDER BY jobname)) FROM cron.job`)) === antes.reloj);
t('la cuenta de hoy vuelve: presentación 0:30 cierra el domingo a las 9:00 p. m.', (await cierra(B(D2, '00:30'))) === `${HOY} 21:00`);
await ahora(B(D1, '07:45'));
t('con el down, la salida de presentación 0:30 vuelve a estar cerrada el lunes 7:45 a. m.', (await pideSal(LAURA, B(D2, '00:30'))) === 'request_closed');
err = null;
try { await aplicar(db, UP); } catch (e) { err = e; }
t('y se puede volver a subir 0199', !err, err && err.message);
t('…con el ajuste en 840 otra vez', Number(await val(`SELECT crew_request_close_night_min FROM public.app_settings WHERE id = 'singleton'`)) === 840);
t('…y la salida de presentación 0:30 abierta otra vez', (await pideSal(LAURA, B(D2, '00:30'))) === true);

console.log(`\n${fallas.length ? '✗' : '✓'} ${ok} bien, ${fallas.length} mal`);
if (fallas.length) { fallas.forEach((f) => console.log('   ✗ ' + f)); process.exit(1); }
