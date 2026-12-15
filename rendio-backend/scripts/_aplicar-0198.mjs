// 0198 · El cierre de pedidos es solo para las SALIDAS (casa → aeropuerto).
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0198.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0198.mjs --aplicar
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0198.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0198.mjs --produccion --aplicar
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0198.mjs --produccion --ensayo
//
// 0198 NO cambia ni una fila: reemplaza dos funciones de 0197 (el freno y los avisos) y
// vuelve a crear el disparador de UPDATE para que también mire `direction`. El
// interruptor y la hora quedan como estén (para encender o apagar: _aplicar-0197.mjs).
//
// Todo va en UNA transacción. Compara ANTES y DESPUÉS: ajustes, reservas, avisos,
// funciones vecinas, disparadores y relojes tienen que salir IDÉNTICOS, y lo que queda
// instalado tiene que ser, letra por letra, lo que dice el archivo de la migración.
//
// EL ENSAYO (cierre encendido, hora simulada; SIEMPRE se deshace). Para no rozar la
// operación, «hoy» en el ensayo es dentro de 9 días: nada de lo que se crea cae en un
// día con ruta.
//   · la SALIDA se cierra igual que en 0197 (9:00 p. m. en punto, madrugada incluida);
//   · la LLEGADA se pide a cualquier hora: para mañana, para hoy y para la madrugada;
//   · cambio de vuelo: una llegada pasa a un día cerrado; una salida no; dentro de lo ya
//     cerrado la salida sí se mueve; una llegada no se vuelve salida en un día cerrado;
//   · en dev además: lo mismo por la función de la app (auxiliar_change_flight), el jefe
//     sí crea la salida, y los dos avisos salen con el texto nuevo. En PRODUCCIÓN el
//     ensayo NO llama los avisos de verdad ni crea nada a nombre del jefe.
//   En dev va junto con la migración. En producción va aparte (--ensayo): volver a crear
//   el disparador toma la tabla de reservas un instante y esa transacción tiene que durar
//   lo mínimo.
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

console.log(soloEnsayo ? `\n== ENSAYO de 0198 con el cierre encendido, en ${amb} (se deshace entero) ==`
  : aplicar ? `\n== APLICANDO 0198 en ${amb} ==` : `\n== 0198 EN SECO contra ${amb} (se deshace) ==`);

// ── La migración y lo que tiene que quedar instalado (letra por letra) ───────
const ARCHIVO = readFileSync(new URL('../supabase/migrations/0198_cierre_solo_salidas.sql', import.meta.url), 'utf8');
const SQL = ARCHIVO.replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, '');
const cuerpo = (nombre) => {
  const i = ARCHIVO.indexOf('CREATE OR REPLACE FUNCTION public.' + nombre + '(');
  if (i < 0) throw new Error('no encuentro ' + nombre + ' en el archivo');
  const a = ARCHIVO.indexOf('AS $$', i) + 5, b = ARCHIVO.indexOf('$$;', a);
  return ARCHIVO.slice(a, b);
};
const CUERPO_FRENO = cuerpo('guard_request_close'), CUERPO_AVISOS = cuerpo('crew_request_close_reminders');

const ESTADO = `SELECT crew_request_close_enabled AS on, crew_request_close_min AS min FROM public.app_settings WHERE id = 'singleton'`;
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
// el freno ve a ese tripulante (auth.uid()) y decide. SIEMPRE se deshace.
async function comoDueno(perfil, sql, params = []) {
  try {
    const r = await c.query(`SAVEPOINT quien; ${claims(perfil)}; ${armar(sql, params)}; ROLLBACK TO SAVEPOINT quien;`);
    return { rows: r[2].rows };
  } catch (e) { await c.query('ROLLBACK TO SAVEPOINT quien'); return { error: { code: e.code, hint: e.hint, message: e.message } }; }
}
// Pedir un traslado como lo pide la app: la reserva la inserta el propio tripulante.
const COLS = `(auxiliar_profile_id, flight_id, direction, status_h2a, status_a2h, pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, notes, is_overnight, is_firm)`;
const SAL = `INSERT INTO public.reservations ${COLS} VALUES ($1, NULL, 'home_to_airport', 'requested', NULL, 'Ensayo 0198 (se deshace)', 6.1523, -75.3781, $2::timestamptz, NULL, false, true) RETURNING id`;
const LLE = `INSERT INTO public.reservations ${COLS} VALUES ($1, NULL, 'airport_to_home', NULL, 'scheduled', 'Ensayo 0198 (se deshace)', 6.1523, -75.3781, $2::timestamptz, NULL, false, true) RETURNING id`;
const motivo = (r) => (r.error ? (r.error.hint || r.error.code || 'error') : 'sí');

// Hoy en Bogotá y los días que siguen. «Hoy» del ENSAYO = dentro de 9 días.
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const dia = (n) => new Date(Date.parse(hoy + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const B = (d, hm) => `${d}T${hm}:00-05:00`;
const E = (n, hm) => B(dia(9 + n), hm);

// A quién le llegarían los avisos de un día (misma regla de la función): solo el conteo.
const DESTINATARIOS = `SELECT count(*)::int n FROM public.profiles p
         WHERE p.role = 'auxiliar' AND coalesce(p.is_active, true) AND p.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM public.push_subscriptions ps WHERE ps.profile_id = p.id)
           AND EXISTS (SELECT 1 FROM public.auxiliar_profiles ap WHERE ap.profile_id = p.id AND NOT coalesce(ap.external, false))
           AND NOT EXISTS (SELECT 1 FROM public.reservations r JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
                            WHERE ap.profile_id = p.id AND r.cancelled_at IS NULL
                              AND ((r.required_arrival_at AT TIME ZONE 'America/Bogota') - interval '120 minutes')::date = $1::date)
           AND NOT EXISTS (SELECT 1 FROM public.auxiliar_profiles ap WHERE ap.profile_id = p.id
                            AND (public.billing_first_payment_pending(ap.id) OR public.billing_is_paused(ap.id, $2::date)))`;

let t0 = 0;
const ventana = () => { if (prod && !soloEnsayo && t0 && Date.now() - t0 > 7000) throw new Error('la transacción lleva más de 7 s abierta con candados: se deshace para no frenar la operación'); };

// Lo que NO puede cambiar. 0198 no toca filas, ni el reloj, ni ninguna otra función.
const FOTO = `SELECT
    (SELECT count(*)::int FROM public.reservations) reservas,
    (SELECT count(*)::int FROM public.reservations WHERE cancelled_at IS NULL) reservas_vivas,
    (SELECT count(*)::int FROM public.notification_outbox) avisos,
    (SELECT count(*)::int FROM public.auxiliar_profiles) tripulantes,
    (SELECT md5((to_jsonb(s) - 'updated_at')::text) FROM public.app_settings s WHERE s.id = 'singleton') ajustes,
    (SELECT md5(string_agg(p.proname || ':' || md5(p.prosrc), ',' ORDER BY p.proname, md5(p.prosrc))) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname = 'public' AND p.proname IN ('guard_billing_pause', 'crew_request_deadline', 'excel_cutoff_alerts', 'auxiliar_change_flight', 'admin_create_reservation', 'admin_change_reservation', 'trip_notify', 'trip_kick', 'hm12_bog', 'crew_request_now', 'crew_request_close_at', 'crew_request_close_label')) vecinas,
    (SELECT md5(string_agg(tg.tgname || ':' || tg.tgenabled::text, ',' ORDER BY tg.tgname)) FROM pg_trigger tg WHERE tg.tgrelid = 'public.reservations'::regclass AND NOT tg.tgisinternal) disparadores,
    (SELECT md5(string_agg(pg_get_triggerdef(tg.oid), ',' ORDER BY tg.tgname)) FROM pg_trigger tg WHERE tg.tgrelid = 'public.reservations'::regclass AND NOT tg.tgisinternal AND tg.tgname <> 'tr_reservations_request_close_upd') disparadores_def,
    (SELECT md5(string_agg(jobname || ':' || schedule || ':' || command, ',' ORDER BY jobname)) FROM cron.job) relojes,
    (SELECT md5(string_agg(p.proname || ':' || p.prosecdef::text || ':' || coalesce(p.proacl::text, '-') || ':' || p.proowner::text, ',' ORDER BY p.proname)) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname = 'public' AND p.proname IN ('guard_request_close', 'crew_request_close_reminders')) permisos`;
const distinto = (a, b) => Object.keys(a).filter((k) => String(a[k]) !== String(b[k]));
const INSTALADO = `SELECT
    (SELECT md5(p.prosrc) = md5($1) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = 'guard_request_close') freno,
    (SELECT md5(p.prosrc) = md5($2) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = 'crew_request_close_reminders') avisos,
    (SELECT pg_get_triggerdef(tg.oid) FROM pg_trigger tg WHERE tg.tgrelid = 'public.reservations'::regclass AND tg.tgname = 'tr_reservations_request_close_upd') upd,
    (SELECT pg_get_triggerdef(tg.oid) FROM pg_trigger tg WHERE tg.tgrelid = 'public.reservations'::regclass AND tg.tgname = 'tr_reservations_request_close_ins') ins,
    has_function_privilege('authenticated', 'public.crew_request_close_reminders(timestamptz)', 'EXECUTE') aviso_abierto,
    has_function_privilege('anon', 'public.guard_request_close()', 'EXECUTE') freno_abierto,
    has_function_privilege('authenticated', 'public.guard_request_close()', 'EXECUTE') freno_abierto2`;

try {
  // ── 0. Lo que hay ──────────────────────────────────────────────────────────
  const [dep] = await q(`SELECT
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name IN ('crew_request_close_enabled', 'crew_request_close_min', 'route_night_cutoff_min')) cols,
      (SELECT count(DISTINCT p.proname)::int FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public'
        AND p.proname IN ('crew_request_now', 'crew_request_close_at', 'crew_request_close_label', 'guard_request_close', 'crew_request_close_reminders', 'trip_notify', 'trip_kick', 'hm12_bog', 'auxiliar_change_flight')) fns,
      (SELECT count(*)::int FROM pg_trigger WHERE tgrelid = 'public.reservations'::regclass AND tgname IN ('tr_reservations_request_close_ins', 'tr_reservations_request_close_upd')) disparadores,
      (SELECT schedule FROM cron.job WHERE jobname = 'crew-request-close-reminders') reloj,
      (SELECT p.prosrc LIKE '%home_to_airport%' FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = 'guard_request_close') ya`);
  t('aquí está la 0197 completa (columnas, funciones, los dos disparadores y el reloj)', dep.cols === 3 && dep.fns === 9 && dep.disparadores === 2 && dep.reloj === '*/5 * * * *', dep);
  if (fallas.length) throw new Error('falta la 0197');
  const yaEstaba = dep.ya === true;
  if (yaEstaba) console.log('  · la 0198 ya estaba aplicada aquí (volver a correrla no cambia nada)');
  if (soloEnsayo && !yaEstaba) throw new Error('el ensayo va después de aplicar la migración');

  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await c.query(`SET LOCAL lock_timeout = '${prod ? '2s' : '4s'}'`);   // si alguien tiene ocupadas las tablas, no se hace fila: se reintenta luego

  // ── 1. ANTES ───────────────────────────────────────────────────────────────
  console.log('\n1 · ANTES');
  const [antes] = await q(FOTO);
  const [est0] = await q(ESTADO);
  console.log(`  · tripulantes: ${antes.tripulantes} · reservas: ${antes.reservas} (${antes.reservas_vivas} vivas) · avisos en la bandeja: ${antes.avisos}`);
  console.log(`  · el cierre está ${est0.on ? 'ENCENDIDO' : 'apagado'} · hora ${Math.floor(est0.min / 60)}:${String(est0.min % 60).padStart(2, '0')}`);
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

  // ── 2. La migración ────────────────────────────────────────────────────────
  if (!soloEnsayo) {
    console.log('\n2 · La migración');
    t0 = Date.now();
    await c.query(SQL);
    console.log(`  · corrió en ${Date.now() - t0} ms`);
    ventana();
  } else console.log('\n2 · Lo que dejó la migración');

  const [hay] = await q(INSTALADO, [CUERPO_FRENO, CUERPO_AVISOS]);
  t('el freno instalado es, letra por letra, el del archivo (solo salidas)', hay.freno === true);
  t('los avisos instalados son, letra por letra, los del archivo (texto nuevo)', hay.avisos === true);
  t('el disparador de cambios ahora mira la hora y el sentido', /BEFORE UPDATE OF required_arrival_at, direction ON public\.reservations FOR EACH ROW EXECUTE FUNCTION (public\.)?guard_request_close\(\)/.test(hay.upd || ''), hay.upd);
  t('el disparador de pedidos nuevos sigue en su sitio', /BEFORE INSERT ON public\.reservations FOR EACH ROW EXECUTE FUNCTION (public\.)?guard_request_close\(\)/.test(hay.ins || ''), hay.ins);
  t('la app no puede llamar los avisos ni el freno a mano', hay.aviso_abierto === false && hay.freno_abierto === false && hay.freno_abierto2 === false);

  // ── 3. DESPUÉS: nada más cambió ────────────────────────────────────────────
  console.log('\n3 · DESPUÉS (con el cierre como está)');
  const [desp] = await q(FOTO);
  const [est] = await q(ESTADO);
  t('ajustes, reservas, avisos, funciones vecinas, disparadores, relojes y permisos: IDÉNTICOS', distinto(antes, desp).length === 0, distinto(antes, desp).join(', '));
  t('el interruptor y la hora quedaron como estaban', est.on === est0.on && est.min === est0.min, est);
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
      if (!(est.on === true && est.min === 1260)) await q(`UPDATE public.app_settings SET crew_request_close_enabled = true, crew_request_close_min = 1260 WHERE id = 'singleton'`);
      const ahora = (iso) => q(`SELECT set_config('rendio.request_now', $1, true)`, [iso]);
      const sal = async (cuando) => motivo(await como(A.perfil, SAL, [A.aux, cuando]));
      const lle = async (cuando) => motivo(await como(A.perfil, LLE, [A.aux, cuando]));

      console.log('  — pedir —');
      await ahora(E(0, '20:30'));
      t('8:30 p. m. · SALIDA para mañana 5:00 a. m.: sí', (await sal(E(1, '05:00'))) === 'sí');
      t('8:30 p. m. · SALIDA para hoy 11:00 p. m.: no (hoy cerró anoche)', (await sal(E(0, '23:00'))) === 'request_closed');
      t('8:30 p. m. · LLEGADA para hoy 11:00 p. m.: sí', (await lle(E(0, '23:00'))) === 'sí');
      await ahora(E(0, '21:00'));
      {
        const r = await como(A.perfil, SAL, [A.aux, E(1, '05:00')]);
        t('9:00 p. m. en punto · SALIDA para mañana: ya no (RB403)', !!r.error && r.error.code === 'RB403' && r.error.hint === 'request_closed', r.error ? r.error.code + ' ' + r.error.hint : 'pasó');
        t('…y el texto habla de «los traslados al aeropuerto» y de Coordinación', !!r.error && /^Los traslados al aeropuerto para ese día cerraron el \S+ \d+ a las 9:00 p\. m\. Si es urgente, escríbele a Coordinación\.$/.test(r.error.message), r.error && r.error.message);
      }
      t('9:00 p. m. en punto · LLEGADA para mañana 5:00 a. m.: sí', (await lle(E(1, '05:00'))) === 'sí');
      await ahora(E(0, '21:30'));
      t('9:30 p. m. · SALIDA para mañana 11:59 p. m.: no', (await sal(E(1, '23:59'))) === 'request_closed');
      t('9:30 p. m. · SALIDA para la madrugada de pasado mañana 1:30 a. m.: no (es de mañana)', (await sal(E(2, '01:30'))) === 'request_closed');
      t('9:30 p. m. · SALIDA para hoy 11:50 p. m.: no', (await sal(E(0, '23:50'))) === 'request_closed');
      t('9:30 p. m. · SALIDA para pasado mañana 2:00 a. m.: sí', (await sal(E(2, '02:00'))) === 'sí');
      t('9:30 p. m. · LLEGADA para mañana 4:00 p. m.: sí', (await lle(E(1, '16:00'))) === 'sí');
      t('9:30 p. m. · LLEGADA para mañana 11:59 p. m.: sí', (await lle(E(1, '23:59'))) === 'sí');
      t('9:30 p. m. · LLEGADA para la madrugada de pasado mañana 1:30 a. m.: sí', (await lle(E(2, '01:30'))) === 'sí');
      t('9:30 p. m. · LLEGADA para hoy mismo 11:50 p. m.: sí', (await lle(E(0, '23:50'))) === 'sí');

      const [cu] = await q(DESTINATARIOS, [dia(10), dia(9)]);
      console.log('  — cambiar (vuelo que se mueve) —');
      // Cuatro reservas del tripulante puestas por el sistema (sin sesión, el freno no las mira).
      const pon = async (sql, cuando) => (await q(armar(sql, [A.aux, cuando])))[0].id;
      const lleAbierta = await pon(LLE, E(2, '15:00'));    // llegada en un día todavía abierto
      const lleCerrada = await pon(LLE, E(1, '16:00'));    // llegada en un día ya cerrado
      const salAbierta = await pon(SAL, E(2, '06:00'));    // salida en un día todavía abierto
      const salCerrada = await pon(SAL, E(1, '08:00'));    // salida en un día ya cerrado
      const MOVER = `UPDATE public.reservations SET required_arrival_at = $2::timestamptz WHERE id = $1 RETURNING id`;
      const mueve = async (id, cuando) => comoDueno(A.perfil, MOVER, [id, cuando]);
      t('una LLEGADA pasa de un día abierto a uno cerrado', motivo(await mueve(lleAbierta, E(1, '16:30'))) === 'sí');
      t('una LLEGADA de un día cerrado cambia de hora', motivo(await mueve(lleCerrada, E(1, '18:00'))) === 'sí');
      {
        const r = await mueve(salAbierta, E(1, '06:00'));
        t('una SALIDA NO pasa de un día abierto a uno cerrado (RB403)', !!r.error && r.error.code === 'RB403' && r.error.hint === 'request_closed', r.error ? r.error.code + ' ' + r.error.hint : 'pasó');
        t('…con su texto', !!r.error && /^Ese día ya cerró los traslados al aeropuerto \(el \S+ \d+ a las 9:00 p\. m\.\): no puedes pasar el tuyo para allá\. Si es urgente, escríbele a Coordinación\.$/.test(r.error.message), r.error && r.error.message);
      }
      t('una SALIDA de un día cerrado sí cambia de hora dentro de ese día', motivo(await mueve(salCerrada, E(1, '09:30'))) === 'sí');
      t('una SALIDA de un día abierto pasa a otro día abierto', motivo(await mueve(salAbierta, E(3, '06:00'))) === 'sí');
      t('una LLEGADA de un día cerrado NO se vuelve salida', motivo(await comoDueno(A.perfil, `UPDATE public.reservations SET direction = 'home_to_airport', status_h2a = 'requested', status_a2h = NULL WHERE id = $1 RETURNING id`, [lleCerrada])) === 'request_closed');

      if (!prod) {
        // Solo en dev: por la función de la app, el jefe, y los avisos de verdad a la bandeja (se deshace).
        console.log('  — solo en dev: por la función de la app, el jefe y los avisos —');
        const cambia = async (id, cuando) => como(A.perfil, `SELECT public.auxiliar_change_flight($1, 'AV9300', $2::timestamptz) j`, [id, cuando]);
        { const r = await cambia(lleAbierta, E(1, '16:30')); t('«Cambió mi vuelo» · la LLEGADA pasa a un día cerrado', !r.error, r.error && r.error.message); }
        { const r = await cambia(salAbierta, E(1, '06:00')); t('«Cambió mi vuelo» · la SALIDA no entra a un día cerrado', !!r.error && r.error.hint === 'request_closed', r.error ? r.error.message : 'pasó'); }
        { const r = await cambia(salCerrada, E(1, '09:30')); t('«Cambió mi vuelo» · la SALIDA sí cambia dentro del día cerrado', !r.error, r.error && r.error.message); }
        const [j] = await q(`SELECT p.id jefe FROM public.profiles p WHERE p.organization_id = $1 AND p.role::text = 'admin' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.created_at LIMIT 1`, [A.org]);
        const r = await como(j.jefe, `SELECT public.admin_create_reservation($1, 'sal', $2::timestamptz, NULL, NULL, false) id`, [A.aux, E(1, '20:00')]);
        t('9:30 p. m. · el jefe SÍ le crea la salida para mañana', !r.error, r.error && r.error.message);

        await c.query('SAVEPOINT avisos');
        // Con las cuatro reservas del ensayo puestas (el tripulante de la prueba ya «tiene pedido» ese día).
        const [cu2] = await q(DESTINATARIOS, [dia(10), dia(9)]);
        const n1 = Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [E(0, '20:00')]))[0].n);
        const [b1] = await q(`SELECT count(*)::int n, min(title) t, min(body) b FROM public.notification_outbox WHERE dedupe_key LIKE $1`, ['cierre:hora:' + dia(10) + ':%']);
        t(`8:00 p. m. · sale el primer aviso (${n1}) a los mismos de siempre`, n1 === cu2.n && b1.n === n1, { n1, bandeja: b1.n, contados: cu2.n });
        if (n1 > 0) t('…con el texto nuevo', b1.t === '¿Viajas mañana? Pide antes de las 9 ⏰' && b1.b === 'Los traslados al aeropuerto de mañana se piden hasta las 9:00 p. m. Las llegadas las puedes pedir a cualquier hora.', b1);
        t('8:05 p. m. · no se repite', Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [E(0, '20:05')]))[0].n) === 0);
        const n2 = Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [E(0, '20:55')]))[0].n);
        const [b2] = await q(`SELECT count(*)::int n, min(title) t, min(body) b FROM public.notification_outbox WHERE dedupe_key LIKE $1`, ['cierre:cinco:' + dia(10) + ':%']);
        t(`8:55 p. m. · sale el segundo aviso (${n2})`, n2 === cu2.n && b2.n === n2 && (n2 === 0 || b2.t === 'Quedan 5 minutos ⏳'), { n2, b2 });
        if (n2 > 0) t('…con el texto nuevo', b2.b === 'A las 9:00 p. m. cerramos los traslados al aeropuerto de mañana. Si viajas y aún no has pedido, hazlo ya.', b2);
        t('9:00 p. m. · ya no sale nada', Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [E(0, '21:00')]))[0].n) === 0);
        await c.query('ROLLBACK TO SAVEPOINT avisos');
      } else {
        console.log(`  · con esa regla, el aviso de ese día le llegaría a ${cu.n} tripulantes (no se manda nada)`);
        // En producción los avisos de verdad NO se llaman en el ensayo. Solo el camino que no manda nada.
        t('fuera de las ventanas el reloj no manda nada (3:00 p. m.)', Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [E(0, '15:00')]))[0].n) === 0);
      }
    } finally {
      await c.query('ROLLBACK TO SAVEPOINT ensayo').catch(async () => { /* la transacción quedó abortada: el ROLLBACK general la limpia */ });
    }
    const [fin] = await q(FOTO);
    t('el ensayo no dejó nada: todo IDÉNTICO a como estaba', distinto(desp, fin).length === 0, distinto(desp, fin).join(', '));
    const [e2] = await q(ESTADO);
    t('y el cierre quedó como estaba', e2.on === est.on && e2.min === est.min, e2);
  }

  if (fallas.length) throw new Error(fallas.length + ' comprobaciones fallaron');
  if (aplicar) {
    ventana();
    await c.query('COMMIT');
    console.log(`\n✓ 0198 APLICADA en ${amb}${t0 ? ' (' + (Date.now() - t0) + ' ms con la transacción abierta)' : ''}. El cierre sigue ${est.on ? 'ENCENDIDO' : 'APAGADO'}.`);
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
