// 0199 · El cierre de la madrugada: la franja de 12:00 a 2:00 a. m. cierra el día de
// calendario ANTERIOR, a una hora propia (app_settings.crew_request_close_night_min, 2:00 p. m.).
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0199.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0199.mjs --aplicar
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0199.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0199.mjs --produccion --aplicar
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0199.mjs --produccion --ensayo
//
// 0199 NO cambia ni una fila existente: agrega UNA columna a app_settings (con su valor por
// omisión, 840) y reemplaza UNA función de 0197 (crew_request_close_at). El freno, el texto del
// error, los avisos, el reloj, el interruptor y la hora de las 9:00 p. m. quedan como estén.
//
// Todo va en UNA transacción. Compara ANTES y DESPUÉS: reservas, avisos, ajustes (menos la
// columna nueva), funciones vecinas, disparadores, relojes y permisos tienen que salir
// IDÉNTICOS, y lo que queda instalado tiene que ser, letra por letra, lo que dice el archivo.
//
// EL ENSAYO (cierre encendido, hora simulada; SIEMPRE se deshace). Para no rozar la operación,
// «hoy» en el ensayo es dentro de 9 días: nada de lo que se crea cae en un día con ruta.
//   · presentación a las 0:30 y a la 1:59: cierra el día anterior a las 2:00 p. m. (antes pasa,
//     desde las 2:00 p. m. frena con RB403 / request_closed) y el texto dice el día y la hora;
//   · presentación a las 2:00 y a las 3:40: igual que hoy (cierra a las 9:00 p. m. del día anterior);
//   · cambiar la hora del ajuste mueve el cierre; el rango (0 a 1439) se respeta;
//   · la LLEGADA pasa siempre; en dev, además, el jefe pasa siempre;
//   · cambiar una salida hacia la franja (frena después de las 2:00 p. m.), dentro de la franja
//     y fuera de ella.
// Solo en dev el jefe se prueba con la sesión simulada de su perfil (crea la salida en la franja
// cerrada). En PRODUCCIÓN el ensayo NO crea nada a nombre del jefe: ni lo busca ni lo simula. TODO se deshace.
// En dev va junto con la migración. En producción va aparte (--ensayo): la migración toma la
// tabla app_settings un instante (la lee toda la app) y esa transacción tiene que durar lo mínimo.
// Solo con --aplicar se confirma la migración; en seco se deshace.
// No imprime nombres ni datos de nadie: solo conteos y si coincide o no.
import pg from 'pg';
import { readFileSync } from 'node:fs';

const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
const ref = process.env.SUPABASE_PROJECT_REF || '';
const arg = (a) => process.argv.includes(a);
const prod = arg('--produccion');
const esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) {
  console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} (${esperado}) y se cargó ${ref || '(nada)'}.`);
  process.exit(2);
}
const aplicar = arg('--aplicar'), soloEnsayo = arg('--ensayo');
if (aplicar && soloEnsayo) { console.error('ABORT: --aplicar y --ensayo van de a uno.'); process.exit(2); }
const conEnsayo = soloEnsayo || !prod;

const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com',
  port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres',
  ssl: { rejectUnauthorized: false }, statement_timeout: 120000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
const amb = prod ? 'PRODUCCIÓN' : 'dev';
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); if (!ok) fallas.push(n); };

console.log(soloEnsayo ? `\n== ENSAYO de 0199 con el cierre encendido, en ${amb} (se deshace entero) ==`
  : aplicar ? `\n== APLICANDO 0199 en ${amb} ==` : `\n== 0199 EN SECO contra ${amb} (se deshace) ==`);

// ── La migración y lo que tiene que quedar instalado (letra por letra) ───────
const ARCHIVO = readFileSync(new URL('../supabase/migrations/0199_cierre_madrugada.sql', import.meta.url), 'utf8');
const SQL = ARCHIVO.replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, '');
const cuerpo = (nombre) => {
  const i = ARCHIVO.indexOf('CREATE OR REPLACE FUNCTION public.' + nombre + '(');
  if (i < 0) throw new Error('no encuentro ' + nombre + ' en el archivo');
  const a = ARCHIVO.indexOf('AS $$', i) + 5, b = ARCHIVO.indexOf('$$;', a);
  return ARCHIVO.slice(a, b);
};
const CUERPO_CIERRE = cuerpo('crew_request_close_at').replace(/\r/g, '');   // el archivo puede estar con CRLF en Windows

const ESTADO = `SELECT crew_request_close_enabled AS on, crew_request_close_min AS min, route_night_cutoff_min AS noche FROM public.app_settings WHERE id = 'singleton'`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00-05:00$/;
const literal = (v) => { if (v === null || v === undefined) return 'NULL'; const x = String(v); if (!UUID.test(x) && !TS.test(x)) throw new Error('parámetro que no es uuid ni fecha-hora'); return `'${x}'`; };
const armar = (sql, params = []) => sql.replace(/\$(\d+)/g, (_, n) => literal(params[n - 1]));
const claims = (perfil) => { if (!UUID.test(String(perfil))) throw new Error('perfil que no es uuid'); return `SELECT set_config('request.jwt.claims', '{"sub":"${perfil}","role":"authenticated"}', true)`; };
// Un paso «como lo haría la app con la sesión de ese perfil». SIEMPRE se deshace.
async function como(perfil, sql, params = []) {
  try {
    const r = await c.query(`SAVEPOINT quien; ${claims(perfil)}; SET LOCAL ROLE authenticated; ${armar(sql, params)}; ROLLBACK TO SAVEPOINT quien;`);
    return { rows: r[3].rows };
  } catch (e) { await c.query('ROLLBACK TO SAVEPOINT quien'); return { error: { code: e.code, hint: e.hint, message: e.message } }; }
}
// Un cambio sobre una reserva «a nombre de su dueño» sin pasar por la función de la app:
// el freno ve a ese perfil (auth.uid()) y decide. SIEMPRE se deshace.
async function comoDueno(perfil, sql, params = []) {
  try {
    const r = await c.query(`SAVEPOINT quien; ${claims(perfil)}; ${armar(sql, params)}; ROLLBACK TO SAVEPOINT quien;`);
    return { rows: r[2].rows };
  } catch (e) { await c.query('ROLLBACK TO SAVEPOINT quien'); return { error: { code: e.code, hint: e.hint, message: e.message } }; }
}
// Pedir un traslado como lo pide la app: la reserva la inserta el propio tripulante.
const COLS = `(auxiliar_profile_id, flight_id, direction, status_h2a, status_a2h, pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, notes, is_overnight, is_firm)`;
const SAL = `INSERT INTO public.reservations ${COLS} VALUES ($1, NULL, 'home_to_airport', 'requested', NULL, 'Ensayo 0199 (se deshace)', 6.1523, -75.3781, $2::timestamptz, NULL, false, true) RETURNING id`;
const LLE = `INSERT INTO public.reservations ${COLS} VALUES ($1, NULL, 'airport_to_home', NULL, 'scheduled', 'Ensayo 0199 (se deshace)', 6.1523, -75.3781, $2::timestamptz, NULL, false, true) RETURNING id`;
const motivo = (r) => (r.error ? (r.error.hint || r.error.code || 'error') : 'sí');

// Hoy en Bogotá y los días que siguen. «Hoy» del ENSAYO = dentro de 9 días.
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const dia = (n) => new Date(Date.parse(hoy + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const B = (d, hm) => `${d}T${hm}:00-05:00`;
const E = (n, hm) => B(dia(9 + n), hm);
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
// «el martes 15»: el día de calendario del ensayo n, como lo escribe el mensaje.
const el = (n) => { const d = dia(9 + n); return `el ${DIAS[new Date(d + 'T12:00:00Z').getUTCDay()]} ${Number(d.slice(8))}`; };

let t0 = 0;
const ventana = () => { if (prod && !soloEnsayo && t0 && Date.now() - t0 > 7000) throw new Error('la transacción lleva más de 7 s abierta con candados: se deshace para no frenar la operación'); };

// Lo que NO puede cambiar. 0199 no toca filas, ni el reloj, ni ninguna otra función. Los
// ajustes se comparan sin la columna nueva (y sin updated_at).
const FOTO = `SELECT
    (SELECT count(*)::int FROM public.reservations) reservas,
    (SELECT count(*)::int FROM public.reservations WHERE cancelled_at IS NULL) reservas_vivas,
    (SELECT count(*)::int FROM public.notification_outbox) avisos,
    (SELECT count(*)::int FROM public.auxiliar_profiles) tripulantes,
    (SELECT md5((to_jsonb(s) - 'updated_at' - 'crew_request_close_night_min')::text) FROM public.app_settings s WHERE s.id = 'singleton') ajustes,
    (SELECT md5(string_agg(p.proname || ':' || md5(p.prosrc), ',' ORDER BY p.proname, md5(p.prosrc))) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname = 'public' AND p.proname IN ('guard_billing_pause', 'crew_request_deadline', 'excel_cutoff_alerts', 'auxiliar_change_flight', 'admin_create_reservation', 'admin_change_reservation', 'trip_notify', 'trip_kick', 'hm12_bog', 'crew_request_now', 'crew_request_close_label', 'guard_request_close', 'crew_request_close_reminders')) vecinas,
    (SELECT md5(string_agg(pg_get_triggerdef(tg.oid), ',' ORDER BY tg.tgname)) FROM pg_trigger tg WHERE tg.tgrelid = 'public.reservations'::regclass AND NOT tg.tgisinternal) disparadores,
    (SELECT md5(string_agg(jobname || ':' || schedule || ':' || command, ',' ORDER BY jobname)) FROM cron.job) relojes,
    (SELECT md5(string_agg(p.proname || ':' || p.prosecdef::text || ':' || coalesce(p.proacl::text, '-') || ':' || p.proowner::text, ',' ORDER BY p.proname)) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname = 'public' AND p.proname IN ('guard_request_close', 'crew_request_close_reminders', 'crew_request_close_at', 'crew_request_close_label', 'crew_request_now')) permisos`;
const distinto = (a, b) => Object.keys(a).filter((k) => String(a[k]) !== String(b[k]));
const INSTALADO = `SELECT
    (SELECT md5(replace(p.prosrc, chr(13), '')) = md5($1) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = 'crew_request_close_at') cierre,
    (SELECT column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name = 'crew_request_close_night_min') por_omision,
    (SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name = 'crew_request_close_night_min') nulable,
    (SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name = 'crew_request_close_night_min') tipo,
    (SELECT count(*)::int FROM pg_constraint WHERE conrelid = 'public.app_settings'::regclass AND conname = 'app_settings_crew_request_close_night_range') rango,
    (SELECT crew_request_close_night_min FROM public.app_settings WHERE id = 'singleton') valor,
    (SELECT col_description('public.app_settings'::regclass, a.attnum) FROM pg_attribute a WHERE a.attrelid = 'public.app_settings'::regclass AND a.attname = 'crew_request_close_night_min') comentario,
    has_function_privilege('authenticated', 'public.crew_request_close_at(timestamptz)', 'EXECUTE') cierre_abierto,
    has_function_privilege('anon', 'public.guard_request_close()', 'EXECUTE') freno_abierto`;
// El cierre que la base calcula para una presentación, en hora de Bogotá, como texto.
const CIERRA = `SELECT to_char(public.crew_request_close_at($1::timestamptz) AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS x`;

try {
  // ── 0. Lo que hay ──────────────────────────────────────────────────────────
  const [dep] = await q(`SELECT
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name IN ('crew_request_close_enabled', 'crew_request_close_min', 'route_night_cutoff_min')) cols,
      (SELECT count(DISTINCT p.proname)::int FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public'
        AND p.proname IN ('crew_request_now', 'crew_request_close_at', 'crew_request_close_label', 'guard_request_close', 'crew_request_close_reminders', 'trip_notify', 'trip_kick', 'hm12_bog', 'auxiliar_change_flight')) fns,
      (SELECT count(*)::int FROM pg_trigger WHERE tgrelid = 'public.reservations'::regclass AND tgname IN ('tr_reservations_request_close_ins', 'tr_reservations_request_close_upd')) disparadores,
      (SELECT p.prosrc LIKE '%home_to_airport%' FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = 'guard_request_close') en_0198,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name = 'crew_request_close_night_min') ya`);
  t('aquí están la 0197 y la 0198 completas (columnas, funciones, disparadores y el freno solo de salidas)', dep.cols === 3 && dep.fns === 9 && dep.disparadores === 2 && dep.en_0198 === true, dep);
  if (fallas.length) throw new Error('falta la 0197 o la 0198');
  const yaEstaba = dep.ya === 1;
  if (yaEstaba) console.log('  · la 0199 ya estaba aplicada aquí (volver a correrla no cambia nada)');
  if (soloEnsayo && !yaEstaba) throw new Error('el ensayo va después de aplicar la migración');

  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await c.query(`SET LOCAL lock_timeout = '${prod ? '2s' : '4s'}'`);   // si alguien tiene ocupada la tabla, no se hace fila: se reintenta luego

  // ── 1. ANTES ───────────────────────────────────────────────────────────────
  console.log('\n1 · ANTES');
  const [antes] = await q(FOTO);
  const [est0] = await q(ESTADO);
  const [noche0] = yaEstaba ? await q(`SELECT crew_request_close_night_min AS v FROM public.app_settings WHERE id = 'singleton'`) : [{ v: null }];
  console.log(`  · tripulantes: ${antes.tripulantes} · reservas: ${antes.reservas} (${antes.reservas_vivas} vivas) · avisos en la bandeja: ${antes.avisos}`);
  console.log(`  · el cierre está ${est0.on ? 'ENCENDIDO' : 'apagado'} · hora ${Math.floor(est0.min / 60)}:${String(est0.min % 60).padStart(2, '0')} · la madrugada es antes de las ${Math.floor(est0.noche / 60)}:${String(est0.noche % 60).padStart(2, '0')}`);
  // A: un tripulante de siempre que HOY puede pedir (para dentro de 20 días), salida y llegada.
  const candidatos = await q(`SELECT ap.id aux, p.id perfil, p.organization_id org
      FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id
     WHERE p.role::text = 'auxiliar' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false AND NOT coalesce(ap.external, false)
       AND EXISTS (SELECT 1 FROM public.profiles j WHERE j.organization_id = p.organization_id AND j.role::text = 'admin' AND j.deleted_at IS NULL AND j.is_active IS DISTINCT FROM false)
     ORDER BY ap.created_at DESC LIMIT 200`);
  let A = null; const porque = {};
  for (const x of candidatos.slice(0, 12)) {
    const r = await como(x.perfil, SAL, [x.aux, B(dia(20), '15:00')]);
    const r2 = r.error ? r : await como(x.perfil, LLE, [x.aux, B(dia(20), '15:00')]);
    if (!r2.error) { A = x; break; }
    porque[motivo(r2)] = (porque[motivo(r2)] || 0) + 1;
  }
  t('hay un tripulante de siempre que hoy puede pedir salida y llegada (para comparar después)', !!A, 'ninguno pudo: ' + JSON.stringify(porque));
  if (!A) throw new Error('sin tripulante para comparar');
  const [J] = prod ? [{}] : await q(`SELECT p.id jefe FROM public.profiles p WHERE p.organization_id = $1 AND p.role::text = 'admin' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.created_at LIMIT 1`, [A.org]);

  // ── 2. La migración ────────────────────────────────────────────────────────
  if (!soloEnsayo) {
    console.log('\n2 · La migración');
    t0 = Date.now();
    await c.query(SQL);
    console.log(`  · corrió en ${Date.now() - t0} ms`);
    ventana();
  } else console.log('\n2 · Lo que dejó la migración');

  const [hay] = await q(INSTALADO, [CUERPO_CIERRE]);
  t('la cuenta del cierre instalada es, letra por letra, la del archivo', hay.cierre === true);
  t('la columna nueva es un entero, no nulo, con 840 por omisión (2:00 p. m.)', hay.tipo === 'integer' && hay.nulable === 'NO' && /^840$/.test(String(hay.por_omision)), { tipo: hay.tipo, nulable: hay.nulable, por_omision: hay.por_omision });
  t('…con su rango y su comentario', hay.rango === 1 && /^0199:/.test(hay.comentario || ''), { rango: hay.rango, comentario: hay.comentario });
  t('…y vale ' + (yaEstaba ? 'lo que tenía' : '840'), yaEstaba ? Number(hay.valor) === Number(noche0.v) : Number(hay.valor) === 840, hay.valor);
  t('la app puede llamar la cuenta (como hasta ahora) y no el freno', hay.cierre_abierto === true && hay.freno_abierto === false);

  // ── 3. DESPUÉS: nada más cambió ────────────────────────────────────────────
  console.log('\n3 · DESPUÉS (con el cierre como está)');
  const [desp] = await q(FOTO);
  const [est] = await q(ESTADO);
  t('reservas, avisos, ajustes, funciones vecinas, disparadores, relojes y permisos: IDÉNTICOS', distinto(antes, desp).length === 0, distinto(antes, desp).join(', '));
  t('el interruptor y la hora de las 9:00 p. m. quedaron como estaban', est.on === est0.on && est.min === est0.min && est.noche === est0.noche, est);
  ventana();
  if (!prod || soloEnsayo) {
    const r = await como(A.perfil, SAL, [A.aux, B(dia(20), '15:00')]);
    t('el tripulante de siempre pide una salida igual que antes (día abierto)', !r.error, r.error && r.error.message);
    const r2 = await como(A.perfil, LLE, [A.aux, B(dia(20), '15:00')]);
    t('…y una llegada', !r2.error, r2.error && r2.error.message);
  }

  // ── 4. EL ENSAYO (encendido, hora simulada; se deshace) ────────────────────
  if (conEnsayo) {
    console.log(`\n4 · ENSAYO con el cierre ENCENDIDO («hoy» = ${dia(9)}, hora simulada; se deshace)`);
    await c.query('SAVEPOINT ensayo');
    try {
      const [su] = await q(`SELECT session_user AS u`);
      t('la sesión puede simular la hora (postgres)', su.u === 'postgres', su.u);
      await q(`UPDATE public.app_settings SET crew_request_close_enabled = true, crew_request_close_min = 1260, route_night_cutoff_min = 120, crew_request_close_night_min = 840 WHERE id = 'singleton'`);
      const ahora = (iso) => q(`SELECT set_config('rendio.request_now', $1, true)`, [iso]);
      const sal = async (cuando) => motivo(await como(A.perfil, SAL, [A.aux, cuando]));
      const lle = async (cuando) => motivo(await como(A.perfil, LLE, [A.aux, cuando]));

      console.log('  — la cuenta del cierre —');
      t('presentación 0:30 → cierra el día anterior a las 2:00 p. m.', (await q(CIERRA, [E(2, '00:30')]))[0].x === `${dia(10)} 14:00`);
      t('presentación 1:59 → igual', (await q(CIERRA, [E(2, '01:59')]))[0].x === `${dia(10)} 14:00`);
      t('presentación 0:00 en punto → igual', (await q(CIERRA, [E(2, '00:00')]))[0].x === `${dia(10)} 14:00`);
      t('presentación 2:00 → igual que hoy: el día anterior a las 9:00 p. m.', (await q(CIERRA, [E(2, '02:00')]))[0].x === `${dia(10)} 21:00`);
      t('presentación 3:40 → igual que hoy', (await q(CIERRA, [E(2, '03:40')]))[0].x === `${dia(10)} 21:00`);
      t('presentación 5:00 p. m. → igual que hoy', (await q(CIERRA, [E(2, '17:00')]))[0].x === `${dia(10)} 21:00`);
      t('presentación 11:59 p. m. → igual que hoy', (await q(CIERRA, [E(2, '23:59')]))[0].x === `${dia(10)} 21:00`);

      console.log('  — pedir salidas en la madrugada —');
      await ahora(E(0, '07:45'));
      t('el caso de la tripulante: hoy 7:45 a. m., presentación mañana 0:30 → sí', (await sal(E(1, '00:30'))) === 'sí');
      await ahora(E(0, '13:59'));
      t('2:00 p. m. menos un minuto · presentación mañana 0:30 → sí', (await sal(E(1, '00:30'))) === 'sí');
      t('…y 1:59 → sí', (await sal(E(1, '01:59'))) === 'sí');
      await ahora(E(0, '14:00'));
      {
        const r = await como(A.perfil, SAL, [A.aux, E(1, '00:30')]);
        t('2:00 p. m. en punto · presentación mañana 0:30 → ya no (RB403)', !!r.error && r.error.code === 'RB403' && r.error.hint === 'request_closed', r.error ? r.error.code + ' ' + r.error.hint : 'pasó');
        t('…el texto dice el día y la hora nuevos', !!r.error && r.error.message === `Los traslados al aeropuerto para ese día cerraron ${el(0)} a las 2:00 p. m. Si es urgente, escríbele a Coordinación.`, r.error && r.error.message);
      }
      t('2:00 p. m. · presentación mañana 1:59 → ya no', (await sal(E(1, '01:59'))) === 'request_closed');
      await ahora(E(0, '20:59'));
      t('8:59 p. m. · presentación mañana 0:30 → ya no (cerró a las 2:00 p. m.)', (await sal(E(1, '00:30'))) === 'request_closed');

      console.log('  — pedir salidas de las 2:00 a. m. en adelante (igual que hoy) —');
      await ahora(E(0, '14:00'));
      t('2:00 p. m. · presentación mañana 2:00 a. m. → sí (cierra a las 9:00 p. m.)', (await sal(E(1, '02:00'))) === 'sí');
      t('…y 3:40 a. m. → sí', (await sal(E(1, '03:40'))) === 'sí');
      await ahora(E(0, '20:59'));
      t('8:59 p. m. · presentación mañana 2:00 a. m. → sí', (await sal(E(1, '02:00'))) === 'sí');
      t('…y 3:40 a. m. → sí', (await sal(E(1, '03:40'))) === 'sí');
      await ahora(E(0, '21:00'));
      {
        const r = await como(A.perfil, SAL, [A.aux, E(1, '03:40')]);
        t('9:00 p. m. en punto · presentación mañana 3:40 a. m. → ya no', !!r.error && r.error.code === 'RB403' && r.error.hint === 'request_closed', r.error ? r.error.code + ' ' + r.error.hint : 'pasó');
        t('…el texto dice las 9:00 p. m. de hoy', !!r.error && r.error.message === `Los traslados al aeropuerto para ese día cerraron ${el(0)} a las 9:00 p. m. Si es urgente, escríbele a Coordinación.`, r.error && r.error.message);
      }
      t('9:00 p. m. · presentación mañana 2:00 a. m. → ya no', (await sal(E(1, '02:00'))) === 'request_closed');
      t('9:00 p. m. · presentación pasado mañana 2:00 a. m. → sí', (await sal(E(2, '02:00'))) === 'sí');

      console.log(prod ? '  — la llegada pasa siempre —' : '  — la llegada pasa siempre, el jefe también —');
      await ahora(E(1, '16:00'));
      t('la LLEGADA con presentación 0:30 de esa misma noche → sí', (await lle(E(2, '00:30'))) === 'sí');
      t('la LLEGADA con presentación 1:59 de hoy mismo → sí', (await lle(E(1, '01:59'))) === 'sí');
      t('la SALIDA con presentación 0:30 de esa noche → ya no (control)', (await sal(E(2, '00:30'))) === 'request_closed');
      if (!prod) t('el jefe SÍ crea la salida de 0:30 de esa noche (solo en dev)', motivo(await comoDueno(J.jefe, SAL, [A.aux, E(2, '00:30')])) === 'sí');
      else console.log('  · en producción el ensayo no crea nada a nombre del jefe (se prueba en dev)');

      console.log('  — cambiar el ajuste —');
      await q(`UPDATE public.app_settings SET crew_request_close_night_min = 1020 WHERE id = 'singleton'`);
      t('con 5:00 p. m.: la cuenta cierra a las 5:00 p. m. del día anterior', (await q(CIERRA, [E(2, '00:30')]))[0].x === `${dia(10)} 17:00`);
      await ahora(E(1, '16:59'));
      t('4:59 p. m. · presentación 0:30 de esa noche → sí', (await sal(E(2, '00:30'))) === 'sí');
      await ahora(E(1, '17:00'));
      t('5:00 p. m. en punto → ya no', (await sal(E(2, '00:30'))) === 'request_closed');
      t('…y el texto dice las 5:00 p. m.', /a las 5:00 p\. m\. Si es urgente/.test((await como(A.perfil, SAL, [A.aux, E(2, '00:30')])).error?.message || ''));
      t('la hora de las 9:00 p. m. no se movió: presentación 2:00 a. m. sigue cerrando a las 9:00 p. m.', (await q(CIERRA, [E(2, '02:00')]))[0].x === `${dia(10)} 21:00`);
      await c.query('SAVEPOINT rango');
      for (const [v, bien] of [[0, true], [1439, true], [1440, false], [-1, false]]) {
        let cod = null;
        try { await c.query(`UPDATE public.app_settings SET crew_request_close_night_min = ${v} WHERE id = 'singleton'`); } catch (e) { cod = e.code; await c.query('ROLLBACK TO SAVEPOINT rango'); }
        t(`el rango: ${v} ${bien ? 'se acepta' : 'se rechaza (23514)'}`, bien ? cod === null : cod === '23514', cod);
      }
      await c.query('ROLLBACK TO SAVEPOINT rango');
      await q(`UPDATE public.app_settings SET crew_request_close_night_min = 840 WHERE id = 'singleton'`);

      console.log('  — cambiar una salida (vuelo que se mueve) —');
      // Reservas del tripulante puestas por el sistema (sin sesión, el freno no las mira).
      const pon = async (sql, cuando) => (await q(armar(sql, [A.aux, cuando])))[0].id;
      const salAbierta = await pon(SAL, E(3, '10:00'));      // salida en un día todavía abierto
      const salFranja = await pon(SAL, E(2, '01:00'));       // salida ya dentro de la franja (cerrada a las 2:00 p. m. del día 1)
      const MOVER = `UPDATE public.reservations SET required_arrival_at = $2::timestamptz WHERE id = $1 RETURNING id`;
      const mueve = async (id, cuando) => comoDueno(A.perfil, MOVER, [id, cuando]);
      await ahora(E(1, '13:00'));
      t('1:00 p. m. · una salida pasa de un día abierto a la franja (todavía abierta)', motivo(await mueve(salAbierta, E(2, '01:00'))) === 'sí');
      await ahora(E(1, '15:00'));
      {
        const r = await mueve(salAbierta, E(2, '00:40'));
        t('3:00 p. m. · una salida NO pasa de un día abierto a la franja ya cerrada (RB403)', !!r.error && r.error.code === 'RB403' && r.error.hint === 'request_closed', r.error ? r.error.code + ' ' + r.error.hint : 'pasó');
        t('…con su texto y la hora nueva', !!r.error && r.error.message === `Ese día ya cerró los traslados al aeropuerto (${el(1)} a las 2:00 p. m.): no puedes pasar el tuyo para allá. Si es urgente, escríbele a Coordinación.`, r.error && r.error.message);
      }
      t('3:00 p. m. · una salida que ya está en la franja cambia de hora dentro de la franja', motivo(await mueve(salFranja, E(2, '01:30'))) === 'sí');
      t('…y sale de la franja hacia un día abierto', motivo(await mueve(salFranja, E(3, '10:00'))) === 'sí');
      t('3:00 p. m. · una salida de un día abierto pasa a otro día abierto', motivo(await mueve(salAbierta, E(4, '09:00'))) === 'sí');
      await ahora(E(1, '21:30'));
      t('9:30 p. m. · una salida de un día abierto NO pasa a las 3:00 a. m. de esa noche (cerró a las 9:00 p. m.)', motivo(await mueve(salAbierta, E(2, '03:00'))) === 'request_closed');
    } finally {
      await c.query('ROLLBACK TO SAVEPOINT ensayo').catch(async () => { /* la transacción quedó abortada: el ROLLBACK general la limpia */ });
    }
    const [fin] = await q(FOTO);
    t('el ensayo no dejó nada: todo IDÉNTICO a como estaba', distinto(desp, fin).length === 0, distinto(desp, fin).join(', '));
    const [e2] = await q(ESTADO);
    t('y el cierre quedó como estaba', e2.on === est.on && e2.min === est.min && e2.noche === est.noche, e2);
    const [n2] = await q(`SELECT crew_request_close_night_min AS v FROM public.app_settings WHERE id = 'singleton'`);
    t('y la hora de la madrugada quedó como estaba', Number(n2.v) === Number(hay.valor), n2);
  }

  if (fallas.length) throw new Error(fallas.length + ' comprobaciones fallaron');
  if (aplicar) {
    ventana();
    await c.query('COMMIT');
    console.log(`\n✓ 0199 APLICADA en ${amb}${t0 ? ' (' + (Date.now() - t0) + ' ms con la transacción abierta)' : ''}. El cierre sigue ${est.on ? 'ENCENDIDO' : 'APAGADO'}.`);
  } else {
    await c.query('ROLLBACK');
    console.log(`\n✓ ${soloEnsayo ? 'Ensayo' : 'En seco'}: todo bien, nada guardado.`);
  }
} catch (e) {
  await c.query('ROLLBACK').catch(() => {});
  console.error(`\n✗ NO se aplicó nada: ${e.message}`);
  if (fallas.length) fallas.forEach((f) => console.error('   ✗ ' + f));
  process.exitCode = 1;
} finally {
  await c.end();
}
