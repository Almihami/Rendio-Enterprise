// 0197 · Cierre de pedidos: después de las 9:00 p. m. el tripulante ya no pide para el día siguiente.
//
//   DEV (en seco / de verdad / encender o apagar el cierre):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0197.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0197.mjs --aplicar
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0197.mjs --encender   (o --apagar)
//   PRODUCCIÓN (solo con su OK):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0197.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0197.mjs --produccion --aplicar
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0197.mjs --produccion --ensayo
//
// 0197 NO cambia ni una fila ni reemplaza ninguna función que ya exista: agrega dos
// columnas a app_settings (el interruptor, que nace APAGADO, y la hora), cinco
// funciones nuevas, dos disparadores sobre reservations y un reloj cada 5 min.
//
// Todo va en UNA transacción. Compara ANTES y DESPUÉS: los ajustes, las reservas, los
// avisos y las funciones vecinas tienen que salir IDÉNTICOS, y un tripulante de siempre
// tiene que poder pedir igual que antes (apagado no cambia nada).
//
// EL ENSAYO (con el cierre encendido y la hora simulada; SIEMPRE se deshace):
//   · a las 9:30 p. m. el tripulante no pide para mañana, ni para hoy, ni para la
//     madrugada siguiente; sí para pasado mañana; a las 8:30 p. m. sí pide para mañana;
//   · en dev además: el jefe sí le crea el pedido, y los dos avisos salen (a la bandeja)
//     una sola vez. En PRODUCCIÓN el ensayo NO llama los avisos de verdad ni crea nada
//     a nombre del jefe: solo cuenta a cuántos les llegaría.
//   En dev va junto con la migración. En producción va aparte (--ensayo), para que la
//   transacción que agrega las columnas dure lo mínimo (mientras está abierta, quien
//   lea los ajustes de la app espera).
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
const aplicar = arg('--aplicar'), soloEnsayo = arg('--ensayo'), encender = arg('--encender'), apagar = arg('--apagar');
if ([aplicar, soloEnsayo, encender, apagar].filter(Boolean).length > 1) { console.error('ABORT: --aplicar, --ensayo, --encender y --apagar van de a uno.'); process.exit(2); }
const conEnsayo = soloEnsayo || !prod;

const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com',
  port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres',
  ssl: { rejectUnauthorized: false }, statement_timeout: 120000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
const amb = prod ? 'PRODUCCIÓN' : 'dev';
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d !== '' ? ' → ' + (typeof d === 'string' ? d : JSON.stringify(d)) : ''}`); if (!ok) fallas.push(n); };

const ESTADO = `SELECT crew_request_close_enabled AS on, crew_request_close_min AS min FROM public.app_settings WHERE id = 'singleton'`;
const hayCols = async () => Number((await q(`SELECT count(*)::int n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name IN ('crew_request_close_enabled', 'crew_request_close_min')`))[0].n) === 2;

// ── Encender / apagar ───────────────────────────────────────────────────────
if (encender || apagar) {
  console.log(`\n== ${encender ? 'ENCENDER' : 'APAGAR'} el cierre de pedidos en ${amb} ==`);
  if (!(await hayCols())) { console.error('ABORT: aquí todavía no está la 0197.'); await c.end(); process.exit(2); }
  const [a] = await q(ESTADO);
  await q(`UPDATE public.app_settings SET crew_request_close_enabled = $1 WHERE id = 'singleton'`, [encender]);
  const [d] = await q(ESTADO);
  console.log(`  · estaba ${a.on ? 'ENCENDIDO' : 'apagado'} → quedó ${d.on ? 'ENCENDIDO' : 'apagado'} · hora del cierre: ${Math.floor(d.min / 60)}:${String(d.min % 60).padStart(2, '0')}`);
  await c.end();
  process.exit(d.on === encender ? 0 : 1);
}

console.log(soloEnsayo ? `\n== ENSAYO de 0197 con el cierre encendido, en ${amb} (se deshace entero) ==`
  : aplicar ? `\n== APLICANDO 0197 en ${amb} ==` : `\n== 0197 EN SECO contra ${amb} (se deshace) ==`);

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
// Pedir un traslado como lo pide la app: la reserva la inserta el propio tripulante.
const PEDIR = `INSERT INTO public.reservations (auxiliar_profile_id, flight_id, direction, status_h2a, status_a2h, pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, notes, is_overnight, is_firm)
  VALUES ($1, NULL, 'airport_to_home', NULL, 'scheduled', 'Ensayo 0197 (se deshace)', 6.1523, -75.3781, $2::timestamptz, NULL, false, true) RETURNING id`;
const pidio = (r) => (r.error ? (r.error.hint || r.error.code || 'error') : 'sí');

// Hoy en Bogotá y los días que siguen.
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const dia = (n) => new Date(Date.parse(hoy + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const B = (d, hm) => `${d}T${hm}:00-05:00`;

let t0 = 0;
const ventana = () => { if (prod && !soloEnsayo && t0 && Date.now() - t0 > 7000) throw new Error('la transacción lleva más de 7 s abierta con candados: se deshace para no frenar la operación'); };

const FOTO = `SELECT
    (SELECT count(*)::int FROM public.reservations) reservas,
    (SELECT count(*)::int FROM public.reservations WHERE cancelled_at IS NULL) reservas_vivas,
    (SELECT count(*)::int FROM public.notification_outbox) avisos,
    (SELECT count(*)::int FROM public.auxiliar_profiles) tripulantes,
    (SELECT md5((to_jsonb(s) - 'crew_request_close_enabled' - 'crew_request_close_min' - 'updated_at')::text) FROM public.app_settings s WHERE s.id = 'singleton') ajustes,
    (SELECT md5(string_agg(p.proname || ':' || md5(p.prosrc), ',' ORDER BY p.proname, md5(p.prosrc))) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname = 'public' AND p.proname IN ('guard_billing_pause', 'crew_request_deadline', 'excel_cutoff_alerts', 'auxiliar_change_flight', 'admin_create_reservation', 'admin_change_reservation', 'trip_notify', 'hm12_bog')) vecinas,
    (SELECT count(*)::int FROM pg_trigger tg WHERE tg.tgrelid = 'public.reservations'::regclass AND NOT tg.tgisinternal AND tg.tgname NOT LIKE 'tr_reservations_request_close%') disparadores,
    (SELECT count(*)::int FROM cron.job WHERE jobname <> 'crew-request-close-reminders') relojes`;
const distinto = (a, b) => Object.keys(a).filter((k) => String(a[k]) !== String(b[k]));

try {
  // ── 0. Lo que hay ──────────────────────────────────────────────────────────
  const [dep] = await q(`SELECT
      (SELECT count(DISTINCT p.proname)::int FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
        WHERE ns.nspname = 'public' AND p.proname IN ('trip_notify', 'trip_kick', 'hm12_bog', 'billing_first_payment_pending', 'billing_is_paused', 'crew_request_deadline')) fns,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'app_settings' AND column_name IN ('route_night_cutoff_min', 'crew_request_cutoff_min')) cols,
      to_regclass('public.push_subscriptions') IS NOT NULL push,
      to_regclass('cron.job') IS NOT NULL cron`);
  t('está todo de lo que depende (avisos 0097, madrugada 0107, corte 0130, candados de cobro 0090/0196, pg_cron)', dep.fns === 6 && dep.cols === 2 && dep.push && dep.cron, dep);
  if (fallas.length) throw new Error('falta algo de lo que depende');
  const yaEstaba = await hayCols();
  if (yaEstaba) console.log('  · la 0197 ya estaba aplicada aquí (volver a correrla no cambia nada)');
  if (soloEnsayo && !yaEstaba) throw new Error('el ensayo va después de aplicar la migración');

  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await c.query(`SET LOCAL lock_timeout = '${prod ? '2s' : '4s'}'`);   // si alguien tiene ocupadas las tablas, no se hace fila: se reintenta luego

  // ── 1. ANTES ───────────────────────────────────────────────────────────────
  console.log('\n1 · ANTES');
  const [antes] = await q(FOTO);
  console.log(`  · tripulantes: ${antes.tripulantes} · reservas: ${antes.reservas} (${antes.reservas_vivas} vivas) · avisos en la bandeja: ${antes.avisos}`);
  // A: un tripulante de siempre que HOY puede pedir (para dentro de 20 días).
  const candidatos = await q(`SELECT ap.id aux, p.id perfil, p.organization_id org
      FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id
     WHERE p.role::text = 'auxiliar' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false AND NOT coalesce(ap.external, false)
       AND EXISTS (SELECT 1 FROM public.profiles j WHERE j.organization_id = p.organization_id AND j.role::text = 'admin' AND j.deleted_at IS NULL AND j.is_active IS DISTINCT FROM false)
     ORDER BY ap.created_at DESC LIMIT 200`);
  let A = null; const porque = {};
  for (const x of candidatos.slice(0, 12)) {
    const r = await como(x.perfil, PEDIR, [x.aux, B(dia(20), '15:00')]);
    if (!r.error) { A = x; break; }
    porque[pidio(r)] = (porque[pidio(r)] || 0) + 1;
  }
  t('hay un tripulante de siempre que hoy puede pedir un traslado (para comparar después)', !!A, 'ninguno pudo: ' + JSON.stringify(porque));
  if (!A) throw new Error('sin tripulante para comparar');

  // ── 2. La migración ────────────────────────────────────────────────────────
  if (!soloEnsayo) {
    const SQL = readFileSync(new URL('../supabase/migrations/0197_cierre_de_pedidos.sql', import.meta.url), 'utf8')
      .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, '');
    console.log('\n2 · La migración');
    t0 = Date.now();
    await c.query(SQL);
    console.log(`  · corrió en ${Date.now() - t0} ms`);
    ventana();
  } else console.log('\n2 · Lo que dejó la migración');

  const [est] = await q(ESTADO);
  const [hay] = await q(`SELECT
      (SELECT count(*)::int FROM pg_trigger WHERE tgrelid = 'public.reservations'::regclass AND tgname IN ('tr_reservations_request_close_ins', 'tr_reservations_request_close_upd')) disparadores,
      (SELECT count(DISTINCT p.proname)::int FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public'
        AND p.proname IN ('crew_request_now', 'crew_request_close_at', 'crew_request_close_label', 'guard_request_close', 'crew_request_close_reminders')) funciones,
      (SELECT schedule FROM cron.job WHERE jobname = 'crew-request-close-reminders') reloj,
      to_char(public.crew_request_close_at('2026-12-14T05:00:00-05:00'::timestamptz) AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') cuenta,
      has_function_privilege('authenticated', 'public.crew_request_close_reminders(timestamptz)', 'EXECUTE') aviso_abierto,
      has_function_privilege('anon', 'public.guard_request_close()', 'EXECUTE') freno_abierto`);
  if (!soloEnsayo && !yaEstaba) t('el interruptor nace APAGADO y la hora en 9:00 p. m.', est.on === false && est.min === 1260, est);
  else console.log(`  · el cierre está ${est.on ? 'ENCENDIDO' : 'apagado'} · hora ${Math.floor(est.min / 60)}:${String(est.min % 60).padStart(2, '0')}`);
  t('los dos disparadores sobre las reservas', hay.disparadores === 2, hay.disparadores);
  t('las cinco funciones nuevas', hay.funciones === 5, hay.funciones);
  t('el reloj de los avisos, cada 5 min', hay.reloj === '*/5 * * * *', hay.reloj);
  t('la cuenta: lunes 5:00 a. m. cierra el domingo ' + (est.min === 1260 ? '9:00 p. m.' : 'a la hora puesta'), est.min !== 1260 || hay.cuenta === '2026-12-13 21:00', hay.cuenta);
  t('la app no puede llamar los avisos ni el freno a mano', hay.aviso_abierto === false && hay.freno_abierto === false);

  // ── 3. DESPUÉS: nada más cambió ────────────────────────────────────────────
  console.log('\n3 · DESPUÉS (con el cierre como está)');
  const [desp] = await q(FOTO);
  t('ajustes, reservas, avisos, funciones vecinas, disparadores y relojes de antes: IDÉNTICOS', distinto(antes, desp).length === 0, distinto(antes, desp).join(', '));
  if (!est.on) {
    const r = await como(A.perfil, PEDIR, [A.aux, B(dia(20), '15:00')]);
    t('apagado: el tripulante de siempre pide igual que antes', !r.error, r.error && r.error.message);
    const r2 = await como(A.perfil, PEDIR, [A.aux, B(dia(0), '23:50')]);
    t('apagado: y también para hoy mismo (nada lo frena)', !r2.error || r2.error.hint !== 'request_closed', r2.error && r2.error.message);
  }
  ventana();

  // ── 4. EL ENSAYO (encendido, hora simulada; se deshace) ────────────────────
  if (conEnsayo) {
    console.log('\n4 · ENSAYO con el cierre ENCENDIDO (hora simulada; se deshace)');
    await c.query('SAVEPOINT ensayo');
    try {
      const [su] = await q(`SELECT session_user AS u`);
      t('la sesión puede simular la hora (postgres)', su.u === 'postgres', su.u);
      await q(`UPDATE public.app_settings SET crew_request_close_enabled = true, crew_request_close_min = 1260 WHERE id = 'singleton'`);
      const ahora = (iso) => q(`SELECT set_config('rendio.request_now', $1, true)`, [iso]);
      const puede = async (cuando) => pidio(await como(A.perfil, PEDIR, [A.aux, cuando]));

      await ahora(B(dia(0), '20:30'));
      t('8:30 p. m. · pide para mañana 5:00 a. m.', (await puede(B(dia(1), '05:00'))) === 'sí');
      t('8:30 p. m. · NO pide para hoy 11:00 p. m. (hoy cerró anoche)', (await puede(B(dia(0), '23:00'))) === 'request_closed');
      await ahora(B(dia(0), '21:00'));
      {
        const r = await como(A.perfil, PEDIR, [A.aux, B(dia(1), '05:00')]);
        t('9:00 p. m. en punto · ya NO pide para mañana (RB403)', !!r.error && r.error.code === 'RB403' && r.error.hint === 'request_closed', r.error ? r.error.code + ' ' + r.error.hint : 'pasó');
        t('…y el texto dice que cerró a las 9:00 p. m. y que le escriba a Coordinación', !!r.error && /^Los pedidos para ese día cerraron el \S+ \d+ a las 9:00 p\. m\. Si es urgente, escríbele a Coordinación\.$/.test(r.error.message), r.error && r.error.message);
      }
      await ahora(B(dia(0), '21:30'));
      t('9:30 p. m. · NO pide para mañana 11:59 p. m.', (await puede(B(dia(1), '23:59'))) === 'request_closed');
      t('9:30 p. m. · NO pide para la madrugada de pasado mañana 1:30 a. m. (es de mañana)', (await puede(B(dia(2), '01:30'))) === 'request_closed');
      t('9:30 p. m. · SÍ pide para pasado mañana 2:00 a. m.', (await puede(B(dia(2), '02:00'))) === 'sí');
      t('9:30 p. m. · SÍ pide para dentro de 20 días', (await puede(B(dia(20), '15:00'))) === 'sí');

      // A quién le llegarían hoy los avisos (misma regla de la función), solo el conteo.
      const [cu] = await q(`SELECT count(*)::int n FROM public.profiles p
         WHERE p.role = 'auxiliar' AND coalesce(p.is_active, true) AND p.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM public.push_subscriptions ps WHERE ps.profile_id = p.id)
           AND EXISTS (SELECT 1 FROM public.auxiliar_profiles ap WHERE ap.profile_id = p.id AND NOT coalesce(ap.external, false))
           AND NOT EXISTS (SELECT 1 FROM public.reservations r JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
                            WHERE ap.profile_id = p.id AND r.cancelled_at IS NULL
                              AND ((r.required_arrival_at AT TIME ZONE 'America/Bogota') - interval '120 minutes')::date = $1::date)
           AND NOT EXISTS (SELECT 1 FROM public.auxiliar_profiles ap WHERE ap.profile_id = p.id
                            AND (public.billing_first_payment_pending(ap.id) OR public.billing_is_paused(ap.id, $2::date)))`, [dia(1), dia(0)]);
      console.log(`  · hoy el aviso le llegaría a ${cu.n} tripulantes (con notificaciones, sin pedido para mañana y sin candado de cobro)`);

      if (!prod) {
        // Solo en dev: el jefe crea el pedido en un día cerrado, y los avisos salen de verdad a la bandeja (se deshace).
        const [j] = await q(`SELECT p.id jefe FROM public.profiles p WHERE p.organization_id = $1 AND p.role::text = 'admin' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.created_at LIMIT 1`, [A.org]);
        const r = await como(j.jefe, `SELECT public.admin_create_reservation($1, 'sal', $2::timestamptz, NULL, NULL, false) id`, [A.aux, B(dia(1), '09:00')]);
        t('9:30 p. m. · el jefe SÍ le crea el pedido para mañana', !r.error, r.error && r.error.message);
        await c.query('SAVEPOINT avisos');
        const n1 = Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [B(dia(0), '20:00')]))[0].n);
        const [b1] = await q(`SELECT count(*)::int n, min(title) t, min(body) b FROM public.notification_outbox WHERE dedupe_key LIKE $1`, ['cierre:hora:' + dia(1) + ':%']);
        t(`8:00 p. m. · sale el primer aviso (${n1}) y es el número que se contó`, n1 === cu.n && b1.n === n1, { n1, bandeja: b1.n, contados: cu.n });
        if (n1 > 0) t('…con su texto', b1.t === '¿Viajas mañana? Pide antes de las 9 ⏰' && b1.b === 'Los traslados de mañana se piden hasta las 9:00 p. m. Después ya no entran en la ruta.', b1);
        t('8:05 p. m. · no se repite', Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [B(dia(0), '20:05')]))[0].n) === 0);
        const n2 = Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [B(dia(0), '20:55')]))[0].n);
        const [b2] = await q(`SELECT count(*)::int n, min(title) t FROM public.notification_outbox WHERE dedupe_key LIKE $1`, ['cierre:cinco:' + dia(1) + ':%']);
        t(`8:55 p. m. · sale el segundo aviso (${n2})`, n2 === cu.n && b2.n === n2 && (n2 === 0 || b2.t === 'Quedan 5 minutos ⏳'), { n2, b2 });
        t('9:00 p. m. · ya no sale nada', Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [B(dia(0), '21:00')]))[0].n) === 0);
        await c.query('ROLLBACK TO SAVEPOINT avisos');
      } else {
        // En producción los avisos de verdad NO se llaman en el ensayo. Solo los caminos que no mandan nada.
        t('fuera de las ventanas el reloj no manda nada (3:00 p. m.)', Number((await q(`SELECT public.crew_request_close_reminders($1::timestamptz) n`, [B(dia(0), '15:00')]))[0].n) === 0);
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
    console.log(`\n✓ 0197 APLICADA en ${amb}${t0 ? ' (' + (Date.now() - t0) + ' ms con la transacción abierta)' : ''}. El cierre quedó ${est.on ? 'ENCENDIDO' : 'APAGADO'}.`);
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
