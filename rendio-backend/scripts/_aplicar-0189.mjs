// 0189 · Sorteo de Navidad (14 · 77 · 00).
//
//   DEV (en seco / de verdad):
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0189.mjs
//     cd rendio-backend && set -a && source .env.dev && set +a && node scripts/_aplicar-0189.mjs --aplicar
//   PRODUCCIÓN (solo con su OK, después del respaldo):
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0189.mjs --produccion
//     cd rendio-backend && set -a && source .env.main && set +a && node scripts/_aplicar-0189.mjs --produccion --aplicar
//
// Todo va en UNA transacción: se aplica 0189, se comprueba y, solo si todo está
// bien y se pidió --aplicar, se confirma. En seco se deshace.
//
// La prueba del sorteo completo (poner el número, pasarlo si cancelan, ganar al
// aparecer el código, los tres avisos, lo que lee la app) corre con traslados de
// mentira dentro de un SAVEPOINT que SIEMPRE se deshace: no deja ganador, ni
// avisos, ni reservas.
//
// EN PRODUCCIÓN ese sorteo de mentira NO se corre (ya pasó en dev): para probarlo
// hay que sacar del juego los traslados reales de hoy dentro de la transacción, y
// con la operación andando eso los deja bloqueados unos segundos. En producción
// solo van las comprobaciones rápidas. (--sin-simulacro hace lo mismo en dev.)
import pg from 'pg';
import { readFileSync } from 'node:fs';

const DEV = 'lxlphbafhtphulanhzlp', PROD = 'wvuurnfdrrdondrbbkhd';
const ref = process.env.SUPABASE_PROJECT_REF || '';
const prod = process.argv.includes('--produccion');
const esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) {
  console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} (${esperado}) y se cargó ${ref || '(nada)'}.`
    + (prod ? '' : ' Para producción: --produccion con .env.main.'));
  process.exit(2);
}
const aplicar = process.argv.includes('--aplicar');
const sinSimulacro = prod || process.argv.includes('--sin-simulacro');
const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com',
  port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres',
  ssl: { rejectUnauthorized: false }, statement_timeout: 120000 });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows;
const amb = prod ? 'PRODUCCIÓN' : 'dev';
console.log(aplicar ? `\n== APLICANDO 0189 en ${amb} ==` : `\n== 0189 EN SECO contra ${amb} (se deshace) ==`);

const RES = ['14', '77', '00'];
const fallas = [];
const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) fallas.push(n); };
// Las reservas sin el código ni la fecha de cambio: lo único que 0189 puede mover.
const huella = async () => (await q(`SELECT count(*)::int n,
    md5(string_agg((to_jsonb(r) - 'meet_code' - 'updated_at')::text, ',' ORDER BY id)) firma
  FROM public.reservations r`))[0];
const como = async (perfil) => {
  await q(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: perfil, role: 'authenticated' })]);
  await c.query('SET LOCAL ROLE authenticated');
};
const yo = async () => { await c.query('RESET ROLE'); await q(`SELECT set_config('request.jwt.claims', '', true)`); };

try {
  const antes = await huella();
  const t0 = Date.now();
  const conNumero = (await q(`SELECT count(*)::int n FROM public.reservations
    WHERE meet_code = ANY($1) AND cancelled_at IS NULL AND required_arrival_at > now() - interval '12 hours'`, [RES]))[0].n;
  await c.query('BEGIN');
  await c.query(readFileSync(new URL('../supabase/migrations/0189_sorteo_de_navidad.sql', import.meta.url), 'utf8')
    .replace(/^\s*BEGIN;\s*$/gmi, '').replace(/^\s*COMMIT;\s*$/gmi, ''));

  console.log('\n1 · Lo que quedó');
  const o = (await q(`SELECT
      to_regclass('public.raffles') IS NOT NULL t1, to_regclass('public.raffle_prizes') IS NOT NULL t2,
      (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.raffles'::regclass) rls1,
      (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.raffle_prizes'::regclass) rls2,
      has_function_privilege('anon', 'public.raffle_state()', 'EXECUTE') anon_s,
      has_function_privilege('authenticated', 'public.raffle_state()', 'EXECUTE') auth_s,
      has_function_privilege('anon', 'public.raffle_claim(uuid)', 'EXECUTE') anon_c,
      has_function_privilege('authenticated', 'public.raffle_claim(uuid)', 'EXECUTE') auth_c,
      has_function_privilege('authenticated', 'public.raffle_tick()', 'EXECUTE') auth_t,
      has_function_privilege('authenticated', 'public.raffle_award(uuid, text)', 'EXECUTE') auth_a,
      (SELECT count(*) FROM cron.job WHERE jobname = 'raffle-tick')::int cron,
      (SELECT count(*) FROM public.raffles WHERE key = 'navidad-2026')::int sorteos,
      (SELECT count(*) FROM public.organizations)::int orgs`))[0];
  t('las dos tablas quedaron, con el candado de filas puesto', o.t1 && o.t2 && o.rls1 && o.rls2);
  t('la app puede preguntar el estado y avisar que ve el código; un anónimo no', o.auth_s && o.auth_c && !o.anon_s && !o.anon_c);
  t('nadie con sesión puede correr el reloj ni nombrar un ganador a mano', !o.auth_t && !o.auth_a);
  t('el reloj quedó agendado (cada 5 min)', o.cron === 1);
  t('un sorteo «navidad-2026» por organización', o.sorteos === o.orgs && o.orgs >= 1, `${o.sorteos} sorteos, ${o.orgs} organizaciones`);
  const pz = await q(`SELECT p.code, p.position, p.release_day::text dia, p.reservation_id, p.winner_profile_id
    FROM public.raffle_prizes p JOIN public.raffles r ON r.id = p.raffle_id WHERE r.key = 'navidad-2026' ORDER BY p.position`);
  t('tres premios: 14 el 10, 77 el 20 y 00 el 31 de diciembre',
    pz.map(p => p.code + '@' + p.dia).join(' ') === '14@2026-12-10 77@2026-12-20 00@2026-12-31', pz.map(p => p.code + '@' + p.dia).join(' '));
  t('nacen sin dueño y sin ganador', pz.every(p => !p.reservation_id && !p.winner_profile_id));

  console.log('\n2 · Los tres números ya no salen por azar');
  const reservados = (await q(`SELECT public.raffle_reserved_codes() r`))[0].r;
  t('los reservados son 14, 77 y 00', JSON.stringify([...reservados].sort()) === JSON.stringify([...RES].sort()), JSON.stringify(reservados));
  const azar = (await q(`SELECT count(*) FILTER (WHERE x = ANY($1))::int malos, count(DISTINCT x)::int distintos
    FROM (SELECT public.raffle_free_code($1) x FROM generate_series(1, 4000)) s`, [RES]))[0];
  t('4.000 códigos al azar: ninguno es 14, 77 ni 00, y salen los otros 97', azar.malos === 0 && azar.distintos === 97, JSON.stringify(azar));
  const quedan = (await q(`SELECT count(*)::int n FROM public.reservations r
    WHERE r.meet_code = ANY($1) AND r.cancelled_at IS NULL AND r.required_arrival_at > now() - interval '12 hours'
      AND NOT public.raffle_code_visible(r.id)`, [RES]))[0].n;
  console.log(`  · traslados vigentes que tenían uno de los tres números: ${conNumero}`);
  t('a ninguno que aún no lo ha visto le queda uno de los tres números', quedan === 0, quedan + ' quedan');
  // Los que ya lo tienen en pantalla se quedan con él (no se le cambia el código a
  // alguien a quien el conductor ya va a recoger). No ganan: para que los jefes sepan.
  const aLaVista = await q(`SELECT pf.full_name nombre, r.meet_code codigo, coalesce(r.status_h2a::text, r.status_a2h::text) estado,
      to_char(r.required_arrival_at AT TIME ZONE 'America/Bogota', 'DD-Mon HH24:MI') hora
    FROM public.reservations r
    JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
    JOIN public.profiles pf ON pf.id = ap.profile_id
    WHERE r.meet_code = ANY($1) AND r.cancelled_at IS NULL AND r.required_arrival_at > now() - interval '12 hours'
      AND coalesce(r.status_h2a::text, r.status_a2h::text, '') <> 'delivered'
      AND public.raffle_code_visible(r.id)
    ORDER BY r.required_arrival_at`, [RES]);
  console.log(`  · con uno de los tres números YA en pantalla (se quedan con él, no ganan): ${aLaVista.length}`);
  for (const x of aLaVista) console.log(`      ${x.nombre} · código ${x.codigo} · ${x.estado} · ${x.hora}`);
  // Lo que le contesta la base a la app de un tripulante de verdad (solo lee).
  const [uno] = await q(`SELECT p.id FROM public.profiles p JOIN public.auxiliar_profiles ap ON ap.profile_id = p.id
    WHERE p.role = 'auxiliar' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false ORDER BY p.created_at LIMIT 1`);
  if (uno) {
    await c.query('SAVEPOINT lee_app');
    await como(uno.id);
    const sA = (await q(`SELECT public.raffle_state() s`))[0].s;
    await yo();
    await c.query('ROLLBACK TO SAVEPOINT lee_app');
    t('la app de un tripulante lee: 14, 77 y 00 por salir, y él no ha ganado',
      !!sA && !sA.mine && (sA.codes || []).map(x => x.code + ':' + x.won).join(' ') === '14:false 77:false 00:false', JSON.stringify(sA));
  }

  // ── El sorteo completo, con traslados de mentira (se deshace siempre) ──────
  console.log(sinSimulacro ? '\n3 · El sorteo completo de mentira: NO se corre aquí (ya pasó en dev)' : '\n3 · El sorteo completo, de mentira (se deshace)');
  await c.query('SAVEPOINT prueba');
  if (!sinSimulacro) {
  const [sorteo] = await q(`SELECT r.id, r.organization_id org FROM public.raffles r WHERE r.key = 'navidad-2026' ORDER BY r.created_at LIMIT 1`);
  const gente = await q(`SELECT ap.id aux, p.id perfil, p.full_name nombre
    FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id
    WHERE p.organization_id = $1 AND p.role = 'auxiliar' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false
    ORDER BY p.created_at LIMIT 4`, [sorteo.org]);
  const [molde] = await q(`SELECT id FROM public.reservations WHERE direction = 'home_to_airport' ORDER BY created_at DESC LIMIT 1`);
  if (gente.length < 4 || !molde) {
    t('hay 4 tripulantes y una reserva de molde para la prueba', false, `${gente.length} tripulantes, molde: ${!!molde}`);
  } else {
    // Para la prueba: sin exigir mensualidad (dev casi no tiene) y el 14 sale HOY.
    await q(`UPDATE public.raffles SET require_billing = false WHERE id = $1`, [sorteo.id]);
    await q(`UPDATE public.raffle_prizes SET release_day = (now() AT TIME ZONE 'America/Bogota')::date WHERE raffle_id = $1 AND code = '14'`, [sorteo.id]);
    // Que la prueba no escoja un traslado real de hoy: se sacan del juego los que no son de mentira.
    await q(`UPDATE public.reservations SET cancelled_at = now()
      WHERE cancelled_at IS NULL AND (required_arrival_at AT TIME ZONE 'America/Bogota')::date
            BETWEEN (now() AT TIME ZONE 'America/Bogota')::date AND (now() AT TIME ZONE 'America/Bogota')::date + 1`);
    const clon = async (aux, forzado) => (await q(`
      INSERT INTO public.reservations
      SELECT (jsonb_populate_record(NULL::public.reservations, to_jsonb(r) || jsonb_build_object(
        'id', gen_random_uuid(), 'auxiliar_profile_id', $2::uuid, 'direction', 'home_to_airport',
        'status_h2a', 'assigned', 'status_a2h', NULL, 'cancelled_at', NULL, 'cancelled_by', NULL, 'cancellation_reason', NULL,
        'required_arrival_at', now() + interval '3 hours',   -- de noche (≥ 9 p. m.) cae en mañana, que es el día que mira el reloj
        'service_level', 'shared', 'private_status', NULL, 'price_cop', NULL, 'private_vehicle_id', NULL,
        'private_decided_at', NULL, 'private_decided_by', NULL, 'rating', NULL, 'rating_tags', NULL, 'rated_at', NULL,
        'boarding_check', NULL, 'boarding_checked_at', NULL, 'flight_id', NULL, 'flight_code', NULL, 'reserve_place', NULL,
        'notes', 'PRUEBA 0189', 'meet_code', $3::text, 'created_at', now(), 'updated_at', now()))).*
      FROM public.reservations r WHERE r.id = $1
      RETURNING id, meet_code`, [molde.id, aux, forzado]))[0];
    const tarde = false;

    const nuevas = [];
    for (let i = 0; i < 3; i++) nuevas.push(await clon(gente[i].aux, RES[i]));       // llegan con 14, 77 y 00 escritos
    t('una reserva nueva nunca nace con 14, 77 ni 00, aunque lo traiga escrito', nuevas.every(n => !RES.includes(n.meet_code)), nuevas.map(n => n.meet_code).join(' '));
    const ids = nuevas.map(n => n.id);
    const cods = async () => q(`SELECT id, meet_code FROM public.reservations WHERE id = ANY($1::uuid[])`, [ids]);
    const premio = async () => (await q(`SELECT * FROM public.raffle_prizes WHERE raffle_id = $1 AND code = '14'`, [sorteo.id]))[0];

    if (tarde) {
      console.log('  · falta muy poco para la medianoche de Bogotá: la prueba del reloj se salta (correrla de nuevo después de las 12).');
    } else {
      const r1 = (await q(`SELECT public.raffle_tick() r`))[0].r;
      let p = await premio();
      const con14 = (await cods()).filter(x => x.meet_code === '14');
      t('el día que toca, el reloj le pone el 14 a UN traslado de hoy', r1.puestos === 1 && con14.length === 1 && p.reservation_id === con14[0].id, JSON.stringify(r1));
      t('el 77 y el 00 siguen sin salir (no es su día)', (await cods()).every(x => !['77', '00'].includes(x.meet_code)));
      t('todavía no hay ganador: el código no le ha aparecido', !p.winner_profile_id);

      const r1b = (await q(`SELECT public.raffle_tick() r`))[0].r;
      t('correr el reloj otra vez no cambia nada', r1b.puestos === 0 && r1b.soltados === 0 && r1b.ganados === 0 && (await premio()).reservation_id === p.reservation_id, JSON.stringify(r1b));

      // Quien lo llevaba cancela antes de verlo.
      const primero = p.reservation_id;
      await q(`UPDATE public.reservations SET cancelled_at = now() WHERE id = $1`, [primero]);
      const r2 = (await q(`SELECT public.raffle_tick() r`))[0].r;
      p = await premio();
      t('si cancela antes de verlo, el 14 pasa a otro traslado del mismo día', r2.soltados === 1 && r2.puestos === 1 && p.reservation_id && p.reservation_id !== primero && ids.includes(p.reservation_id), JSON.stringify(r2));
      t('y sigue habiendo un solo traslado vivo con el 14',
        (await q(`SELECT count(*)::int n FROM public.reservations WHERE meet_code = '14' AND cancelled_at IS NULL AND id = ANY($1::uuid[])`, [ids]))[0].n === 1);

      // El conductor va por él: el código le aparece → gana.
      const duenio = (await q(`SELECT ap.profile_id perfil, ap.id aux FROM public.reservations r JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id WHERE r.id = $1`, [p.reservation_id]))[0];
      const bandeja0 = (await q(`SELECT count(*)::int n FROM public.notification_outbox WHERE dedupe_key LIKE 'raffle:navidad-2026:14:%'`))[0].n;
      await q(`UPDATE public.reservations SET status_h2a = 'en_route' WHERE id = $1`, [p.reservation_id]);
      p = await premio();
      t('gana en el momento en que el conductor va por él (le aparece el código)', p.winner_profile_id === duenio.perfil && !!p.won_at && p.won_via === 'estado', JSON.stringify({ g: p.winner_profile_id, v: p.won_via }));
      const av = (await q(`SELECT
          count(*) FILTER (WHERE dedupe_key = 'raffle:navidad-2026:14:gano')::int gano,
          count(*) FILTER (WHERE dedupe_key LIKE 'raffle:navidad-2026:14:todos:%')::int todos,
          count(*) FILTER (WHERE dedupe_key LIKE 'raffle:navidad-2026:14:jefes:%')::int jefes,
          bool_or(dedupe_key LIKE 'raffle:navidad-2026:14:todos:%' AND profile_id = $1) al_ganador,
          max(body) FILTER (WHERE dedupe_key LIKE 'raffle:navidad-2026:14:todos:%') txt_todos,
          max(title) FILTER (WHERE dedupe_key LIKE 'raffle:navidad-2026:14:todos:%') tit_todos,
          max(body) FILTER (WHERE dedupe_key LIKE 'raffle:navidad-2026:14:jefes:%') txt_jefes,
          max(body) FILTER (WHERE dedupe_key = 'raffle:navidad-2026:14:gano') txt_gano
        FROM public.notification_outbox WHERE dedupe_key LIKE 'raffle:navidad-2026:14:%'`, [duenio.perfil]))[0];
      const activos = (await q(`SELECT count(*)::int n FROM public.profiles WHERE organization_id = $1 AND role = 'auxiliar' AND deleted_at IS NULL AND is_active IS DISTINCT FROM false`, [sorteo.org]))[0].n;
      const jefes = (await q(`SELECT count(*)::int n FROM public.ops_alert_recipients_of($1)`, [sorteo.org]))[0].n;
      t('aviso al ganador: «¡Ganaste…! Tu código 14 salió premiado»', bandeja0 === 0 && av.gano === 1 && /código 14 salió premiado/.test(av.txt_gano || ''), av.txt_gano);
      t(`aviso a los demás tripulantes (${activos - 1}), sin el nombre del ganador`, av.todos === activos - 1 && !av.al_ganador
        && av.tit_todos === 'El 14 ya tiene ganador' && /^Quedan el 77 y el 00\./.test(av.txt_todos || ''), `${av.todos} avisos · «${av.tit_todos}» · «${av.txt_todos}»`);
      t(`aviso a los jefes (${jefes}), con nombre y sector`, av.jefes === jefes && jefes >= 1 && /Falta aplicar su premio/.test(av.txt_jefes || ''), av.txt_jefes);
      console.log('    · a los jefes: «' + av.txt_jefes + '»');

      // Lo que lee la app.
      await como(duenio.perfil);
      const sG = (await q(`SELECT public.raffle_state() s`))[0].s;
      await yo();
      const otro = gente.find(g => g.perfil !== duenio.perfil);
      await como(otro.perfil);
      const sO = (await q(`SELECT public.raffle_state() s`))[0].s;
      let leeTabla = null;
      await c.query('SAVEPOINT lee');
      try { leeTabla = (await q(`SELECT count(*)::int n FROM public.raffle_prizes`))[0].n; } catch (e) { leeTabla = e.message; }
      await c.query('ROLLBACK TO SAVEPOINT lee');
      await yo();
      t('la app del ganador lee «gané con el 14»', !!(sG && sG.mine && sG.mine.code === '14'), JSON.stringify(sG && sG.mine));
      t('la app de otro: el 14 ya salió, 77 y 00 siguen vivos, y él no ganó',
        !!sO && !sO.mine && (sO.codes || []).map(x => x.code + ':' + x.won).join(' ') === '14:true 77:false 00:false', JSON.stringify(sO));
      const dice = JSON.stringify(sO || {});
      t('lo que lee la app no trae fechas de salida ni nombres', !/release|2026-12-10|2026-12-20|winner|reservation/.test(dice), dice);
      t('un tripulante no puede leer la tabla de premios (0 filas)', leeTabla === 0, String(leeTabla));

      // No se gana dos veces ni se mueve el ganador.
      await q(`UPDATE public.raffle_prizes SET release_day = (now() AT TIME ZONE 'America/Bogota')::date WHERE raffle_id = $1 AND code = '77'`, [sorteo.id]);
      const r3 = (await q(`SELECT public.raffle_tick() r`))[0].r;
      const p77 = (await q(`SELECT p.reservation_id, r.auxiliar_profile_id aux FROM public.raffle_prizes p LEFT JOIN public.reservations r ON r.id = p.reservation_id WHERE p.raffle_id = $1 AND p.code = '77'`, [sorteo.id]))[0];
      t('el 77 le toca a OTRA persona: quien ya ganó no entra de nuevo', r3.puestos === 1 && !!p77.reservation_id && p77.aux !== duenio.aux, JSON.stringify(r3));
      const p14 = await premio();
      t('el ganador del 14 no se mueve', p14.winner_profile_id === duenio.perfil);

      // La app avisa «me está mostrando el código»: solo vale para el dueño y solo si de verdad ya le aparece.
      const d77 = (await q(`SELECT ap.profile_id perfil FROM public.auxiliar_profiles ap WHERE ap.id = $1`, [p77.aux]))[0];
      await como(otro.perfil === d77.perfil ? duenio.perfil : otro.perfil);
      await q(`SELECT public.raffle_claim($1)`, [p77.reservation_id]);
      await yo();
      const a1 = (await q(`SELECT winner_profile_id w FROM public.raffle_prizes WHERE raffle_id = $1 AND code = '77'`, [sorteo.id]))[0].w;
      await como(d77.perfil);
      await q(`SELECT public.raffle_claim($1)`, [p77.reservation_id]);
      await yo();
      const a2 = (await q(`SELECT winner_profile_id w FROM public.raffle_prizes WHERE raffle_id = $1 AND code = '77'`, [sorteo.id]))[0].w;
      t('otra persona no puede reclamar un número ajeno', !a1);
      t('ni el dueño lo gana antes de que le aparezca (el conductor aún no va por él)', !a2);
      await q(`UPDATE public.reservations SET status_h2a = 'at_pickup' WHERE id = $1`, [p77.reservation_id]);
      const a3 = (await q(`SELECT winner_profile_id w, won_via v FROM public.raffle_prizes WHERE raffle_id = $1 AND code = '77'`, [sorteo.id]))[0];
      t('cuando el conductor llega, lo gana', a3.w === d77.perfil);
      const txt2 = (await q(`SELECT max(body) b FROM public.notification_outbox WHERE dedupe_key LIKE 'raffle:navidad-2026:77:todos:%'`))[0].b;
      t('el segundo aviso dice «Queda el 00»', /^Queda el 00\./.test(txt2 || ''), txt2);
    }
  }
  }
  await c.query('ROLLBACK TO SAVEPOINT prueba');

  console.log('\n4 · Nada más se movió');
  const fin0 = await q(`SELECT p.code, p.release_day::text dia, p.reservation_id, p.winner_profile_id, r.require_billing
    FROM public.raffle_prizes p JOIN public.raffles r ON r.id = p.raffle_id WHERE r.key = 'navidad-2026' ORDER BY p.position`);
  t('tras la prueba el sorteo queda como nació (sin dueño, sin ganador, con sus fechas y exigiendo mensualidad)',
    fin0.every(p => !p.reservation_id && !p.winner_profile_id && p.require_billing) && fin0.map(p => p.dia).join(' ') === '2026-12-10 2026-12-20 2026-12-31');
  t('no quedó ningún aviso del sorteo en la bandeja', (await q(`SELECT count(*)::int n FROM public.notification_outbox WHERE dedupe_key LIKE 'raffle:%'`))[0].n === 0);
  const despues = await huella();
  t(`fuera del código, las ${antes.n} reservas quedaron idénticas`, JSON.stringify(antes) === JSON.stringify(despues));

  const fin = aplicar && !fallas.length ? 'COMMIT' : 'ROLLBACK';
  await c.query(fin);
  console.log(`  · la transacción duró ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(fallas.length
    ? `\n✗ ${fallas.length} comprobación(es) fallaron: ${fin}.`
    : `\n✓ Todo bien. ${fin === 'COMMIT' ? 'APLICADA en ' + amb + '.' : 'En seco: se deshizo (usa --aplicar).'}`);
} catch (e) {
  try { await c.query('ROLLBACK'); } catch (_) { /* */ }
  console.error('\n✗ Error, se deshizo todo:', e.message);
  if (e.where) console.error('   ', String(e.where).split('\n')[0]);
  fallas.push('error');
} finally {
  await c.end();
}
process.exit(fallas.length ? 1 : 0);
