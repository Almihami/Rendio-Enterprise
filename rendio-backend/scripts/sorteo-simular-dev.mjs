// Sorteo de Navidad (0189): simular un ganador en DEV, para mirarlo en la app.
// SOLO DEV. En producción el ganador lo pone la base el día que toca; aquí se le
// dice a mano «esta cuenta ganó» para ver la celebración, la franja y los avisos.
//
//   cd rendio-backend && set -a && source .env.dev && set +a
//   node scripts/sorteo-simular-dev.mjs                      → cómo está el sorteo en dev
//   node scripts/sorteo-simular-dev.mjs correo@x.com         → esa cuenta gana el siguiente número (14, luego 77, luego 00)
//   node scripts/sorteo-simular-dev.mjs correo@x.com --codigo 77
//   node scripts/sorteo-simular-dev.mjs --reiniciar          → sin ganadores, y la celebración vuelve a salir
//   node scripts/sorteo-simular-dev.mjs --reiniciar --anuncio → además, el anuncio le vuelve a salir a todos
//
// Qué hace al simular: toma un traslado de esa cuenta (el más reciente sin
// cancelar; si no tiene, crea uno de mentira ya cancelado), le pone el número un
// instante, llama a la MISMA función que usa la base (raffle_award: marca al
// ganador y encola los tres avisos) y le devuelve su código. No toca rutas.
import pg from 'pg';

const DEV = 'lxlphbafhtphulanhzlp';
const ref = process.env.SUPABASE_PROJECT_REF || '';
if (ref !== DEV || !(process.env.SUPABASE_URL || '').includes(DEV)) {
  console.error(`ABORT: esto es SOLO para dev (${DEV}) y se cargó ${ref || '(nada)'}.`);
  process.exit(2);
}
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const correo = args.find(a => a.includes('@')) || null;
const KEY = 'navidad-2026';

const c = new pg.Client({ host: 'aws-1-us-east-1.pooler.supabase.com', port: 5432, user: 'postgres.' + ref,
  password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false }, statement_timeout: 60000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;

const estado = async () => {
  const filas = await q(`SELECT p.code, p.release_day::text dia, p.reservation_id IS NOT NULL lo_lleva_alguien,
      w.full_name ganador, w.email, p.winner_sector sector, to_char(p.won_at AT TIME ZONE 'America/Bogota', 'DD-Mon HH24:MI') cuando, p.won_via via
    FROM public.raffle_prizes p JOIN public.raffles r ON r.id = p.raffle_id
    LEFT JOIN public.profiles w ON w.id = p.winner_profile_id
    WHERE r.key = $1 ORDER BY p.position`, [KEY]);
  console.log('\nSorteo en dev:');
  for (const f of filas) {
    console.log(`  ${f.code} · sale el ${f.dia} · ` + (f.ganador
      ? `GANÓ ${f.ganador} <${f.email}> · ${f.sector || 'sin sector'} · ${f.cuando} (${f.via})`
      : (f.lo_lleva_alguien ? 'ya lo lleva un traslado, nadie lo ha visto' : 'sin salir')));
  }
};

try {
  if (flag('--reiniciar')) {
    await c.query('BEGIN');
    await q(`UPDATE public.raffle_prizes p SET reservation_id = NULL, assigned_at = NULL, winner_profile_id = NULL,
        winner_reservation_id = NULL, winner_sector = NULL, won_at = NULL, won_via = NULL
      FROM public.raffles r WHERE r.id = p.raffle_id AND r.key = $1`, [KEY]);
    const b = await c.query(`DELETE FROM public.notification_outbox WHERE dedupe_key LIKE 'raffle:' || $1 || ':%'`, [KEY]);
    const g = await c.query(`UPDATE public.profiles SET announcements_seen = announcements_seen - 'navidad-2026-gano'
      WHERE announcements_seen ? 'navidad-2026-gano'`);
    let a = { rowCount: 0 };
    if (flag('--anuncio')) {
      a = await c.query(`UPDATE public.profiles SET announcements_seen = announcements_seen - 'navidad-2026-sorteo'
        WHERE announcements_seen ? 'navidad-2026-sorteo'`);
    }
    await c.query('COMMIT');
    console.log(`Reiniciado: sin ganadores; ${b.rowCount} avisos viejos borrados; la celebración vuelve a salirle a ${g.rowCount} cuenta(s)`
      + (flag('--anuncio') ? `; el anuncio vuelve a salirle a ${a.rowCount} cuenta(s).` : '.'));
    console.log('Ojo: el teléfono también guarda «ya lo vi». Si no vuelve a salir, cierra sesión y entra de nuevo, o prueba con otra cuenta.');
  } else if (correo) {
    await c.query('BEGIN');
    const [p] = await q(`SELECT p.id perfil, p.full_name nombre, ap.id aux
      FROM public.profiles p JOIN public.auxiliar_profiles ap ON ap.profile_id = p.id
      WHERE lower(p.email) = lower($1) AND p.role = 'auxiliar' AND p.deleted_at IS NULL`, [correo]);
    if (!p) throw new Error(`No hay un tripulante activo con el correo ${correo} en dev.`);
    const pedido = val('--codigo');
    const [pz] = await q(`SELECT p.id, p.code FROM public.raffle_prizes p JOIN public.raffles r ON r.id = p.raffle_id
      WHERE r.key = $1 AND r.active AND p.winner_profile_id IS NULL AND ($2::text IS NULL OR p.code = $2)
      ORDER BY p.position LIMIT 1`, [KEY, pedido]);
    if (!pz) throw new Error(pedido ? `El ${pedido} ya tiene ganador (o no existe). Usa --reiniciar.` : 'Los tres números ya tienen ganador. Usa --reiniciar.');
    const ya = await q(`SELECT 1 FROM public.raffle_prizes p JOIN public.raffles r ON r.id = p.raffle_id
      WHERE r.key = $1 AND p.winner_profile_id = $2`, [KEY, p.perfil]);
    if (ya.length) throw new Error(`${p.nombre} ya ganó un número. Usa --reiniciar o prueba con otra cuenta.`);

    // Un traslado suyo para llevar el número un instante.
    let [res] = await q(`SELECT id, meet_code FROM public.reservations
      WHERE auxiliar_profile_id = $1 AND cancelled_at IS NULL ORDER BY required_arrival_at DESC LIMIT 1`, [p.aux]);
    let deMentira = false;
    if (!res) {
      const [molde] = await q(`SELECT id FROM public.reservations WHERE direction = 'home_to_airport' ORDER BY created_at DESC LIMIT 1`);
      if (!molde) throw new Error('Dev no tiene ninguna reserva para usar de molde.');
      [res] = await q(`INSERT INTO public.reservations
        SELECT (jsonb_populate_record(NULL::public.reservations, to_jsonb(r) || jsonb_build_object(
          'id', gen_random_uuid(), 'auxiliar_profile_id', $2::uuid, 'direction', 'home_to_airport',
          'status_h2a', 'requested', 'status_a2h', NULL, 'cancelled_at', NULL, 'cancelled_by', NULL, 'cancellation_reason', NULL,
          'required_arrival_at', now() - interval '1 day', 'service_level', 'shared', 'private_status', NULL, 'price_cop', NULL,
          'private_vehicle_id', NULL, 'private_decided_at', NULL, 'private_decided_by', NULL, 'rating', NULL, 'rating_tags', NULL,
          'rated_at', NULL, 'boarding_check', NULL, 'boarding_checked_at', NULL, 'flight_id', NULL, 'flight_code', NULL,
          'reserve_place', NULL, 'notes', 'SIMULACRO DEL SORTEO (0189)', 'meet_code', NULL, 'created_at', now(), 'updated_at', now()))).*
        FROM public.reservations r WHERE r.id = $1 RETURNING id, meet_code`, [molde.id, p.aux]);
      deMentira = true;
    }
    await q(`UPDATE public.raffle_prizes SET reservation_id = NULL, assigned_at = NULL WHERE id = $1`, [pz.id]);
    await q(`UPDATE public.reservations SET meet_code = $2 WHERE id = $1`, [res.id, pz.code]);
    await q(`UPDATE public.raffle_prizes SET reservation_id = $2, assigned_at = now() WHERE id = $1`, [pz.id, res.id]);
    const gano = (await q(`SELECT public.raffle_award($1, 'simulado') ok`, [pz.id]))[0].ok;
    await q(`UPDATE public.reservations SET meet_code = $2 WHERE id = $1`, [res.id, res.meet_code]);
    if (deMentira) await q(`UPDATE public.reservations SET cancelled_at = now(), cancellation_reason = 'Simulacro del sorteo' WHERE id = $1`, [res.id]);
    if (!gano) throw new Error('La base no lo marcó como ganador (raffle_award devolvió false).');
    const av = (await q(`SELECT
        count(*) FILTER (WHERE dedupe_key LIKE '%:gano')::int gano,
        count(*) FILTER (WHERE dedupe_key LIKE '%:todos:%')::int todos,
        count(*) FILTER (WHERE dedupe_key LIKE '%:jefes:%')::int jefes
      FROM public.notification_outbox WHERE dedupe_key LIKE 'raffle:' || $1 || ':' || $2 || ':%'`, [KEY, pz.code]))[0];
    await c.query('COMMIT');
    console.log(`✓ ${p.nombre} <${correo}> ganó con el ${pz.code} (simulado).`);
    console.log(`  Avisos encolados: ${av.gano} al ganador, ${av.todos} a los demás tripulantes, ${av.jefes} a los jefes.`);
    console.log('  En su app: la celebración sale al abrir (o en unos segundos si ya la tiene abierta); en las demás, la franja cambia en máximo 2 minutos.');
  }
  await estado();
} catch (e) {
  try { await c.query('ROLLBACK'); } catch (_) { /* */ }
  console.error('✗ ' + e.message);
  process.exitCode = 1;
} finally {
  await c.end();
}
