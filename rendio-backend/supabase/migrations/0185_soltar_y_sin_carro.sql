-- =============================================================================
-- 0185 · Soltar no devuelve a la misma vuelta · «sin carro» no se cierra sola ·
--        el rechazo del pasajero sin cuenta sale como rechazo (29-nov-2026)
-- =============================================================================
-- De la queja de una tripulante por la espera del 28-nov (aterrizó 15:34, salió de
-- JMC a las 17:08). Tres cosas de la base que ese día fallaron o estorbaron. Lo de
-- la app del conductor (la vuelta que ya no existe, pantalla encendida) va en
-- driver-rutas.js; esta migración se puede aplicar sola y la app vieja sigue igual.
--
-- 1. SOLTAR NO DEVUELVE A LA MISMA VUELTA (driver_llegada_soltar + reub_candidatas)
--    28-nov 15:48:26 y 15:48:33: un conductor soltó dos veces a la misma persona de
--    su llegada de las 16:15. Las dos veces el aviso a los jefes fue «De su llegada
--    de las 16:15. Pasó a la vuelta de las 16:15 con <el mismo conductor>»: la base
--    borra la parada y le pide a reubicar_reserva(…, 'soltada') la siguiente
--    recogida, y reub_candidatas no descartaba la vuelta de la que venía (seguía
--    viva, con otra gente, y era la más cercana). Soltar no hacía nada.
--    Ahora driver_llegada_soltar anota esa vuelta en rendio.reub_excluir (solo en su
--    transacción, como rendio.acomodo_urgente) y reub_candidatas la salta. Si no hay
--    otra vuelta, pasa lo que ya estaba previsto: su propia vuelta a su hora o «en
--    espera». reubicar_reserva NO se toca (25 mil caracteres que no cambian).
--    Nadie más usa esa anotación: para el acomodo y los cambios de vuelo todo sigue igual.
--
-- 2. «N TRIPULANTES NO TIENEN CARRO» NO SE CIERRA SOLA EN UNA LLEGADA (detect_late_bookings)
--    28-nov 16:03: un Publicar que quedó a medias dejó a dos tripulantes sin parada.
--    16:10: «🚨 2 tripulantes no tienen carro». 16:35: la eventualidad de una de ellas
--    se cerró sola («pasó una hora desde su llegada (15:34)») mientras seguía en JMC;
--    a las 16:50, la otra. El pedido quedó «programado», sin parada y sin nada que lo
--    mostrara: «el vuelo desapareció». En 30 días solo esas dos se habían cerrado así.
--    Ahora una llegada sin cancelar, sin recoger ni entregar y sin parada sigue
--    abierta hasta que la ubican (entra a una ruta), la marcan o la cancelan.
--    Lo que NO cambia: cuándo se abre y a quién le suena (una sola vez, al abrirse);
--    las salidas se siguen cerrando a su hora; el acomodo solo mira las que faltan
--    más de 30 min, así que una abierta de un vuelo que ya aterrizó no arma vueltas.
--    Ojo (decisión de operación): una llegada que nadie ubica ni cancela queda abierta
--    para siempre. Es el pendiente que antes se perdía; si estorba, se le pone un tope.
--
-- 3. EL RECHAZO DEL PASAJERO SIN CUENTA ES UN RECHAZO (driver_set_guest_stop_status)
--    28-nov 16:23:31–16:25:17: 14 marcas de un pasajero sin cuenta sobre una vuelta
--    que ya no existía. La base contestó «esa parada no está en una vuelta activa
--    tuya» con P0002, y la API lo devuelve como 500: en los registros parece una
--    caída del servidor. Ahora P0001 (400), como el resto de los rechazos del
--    conductor. El texto es el mismo (la app del conductor lo reconoce por el texto).
--
-- Las cuatro funciones se copiaron de PRODUCCIÓN (pg_get_functiondef; dev tiene las
-- mismas, md5 igual) el 29-nov-2026 y se les cambió solo lo que dice arriba. El
-- bloque de abajo no deja aplicar si alguna ya no es esa copia (otra migración la
-- tocó después): en ese caso hay que rehacer el cambio sobre la versión nueva.
-- Los permisos quedan como estaban (se repiten por costumbre); a los comentarios de
-- las funciones se les suma lo de 0185.
--
-- Deshacer: volver a crear las cuatro funciones como están hoy en el repo (cuerpos
-- comprobados iguales a producción) — driver_llegada_soltar (0172), reub_candidatas
-- (0135), detect_late_bookings (0178) y driver_set_guest_stop_status (0133).
-- Falta escribir down_migrations/0185_soltar_y_sin_carro.down.sql con eso.
-- =============================================================================

BEGIN;

-- ── 0. Las funciones siguen siendo las que se copiaron ───────────────────────
DO $guard$
DECLARE
  x record;
  v_n   int;
  v_def text;
BEGIN
  FOR x IN
    SELECT * FROM (VALUES
      ('driver_llegada_soltar',        'e568b9335653f6522a90ff630031d91b'),
      ('reub_candidatas',              '40e84cf1f63f5a34414ebbfeecf7c1af'),
      ('detect_late_bookings',         '9f1b7bc75ac42dc132e8a78c356ae124'),
      ('driver_set_guest_stop_status', '1887c508d429384273ff828679f78828')
    ) AS t(fn, base)
  LOOP
    SELECT count(*), max(pg_get_functiondef(p.oid)) INTO v_n, v_def
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = x.fn;
    IF v_n <> 1 THEN
      RAISE EXCEPTION '0185: se esperaba una sola public.% y hay %', x.fn, v_n;
    END IF;
    -- Ya trae el cambio (se está aplicando por segunda vez): se deja pasar.
    CONTINUE WHEN position('0185' in v_def) > 0;
    IF md5(v_def) <> x.base THEN
      RAISE EXCEPTION '0185: public.% cambió desde el 29-nov-2026 (md5 %, se esperaba %). Rehacer el cambio sobre la versión de ahora.', x.fn, md5(v_def), x.base;
    END IF;
  END LOOP;
END
$guard$;

-- ── 1. Soltar no devuelve a la misma vuelta ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.reub_candidatas(p_res uuid, p_cap integer)
 RETURNS TABLE(ra_id uuid, start_at timestamp with time zone, pool boolean, drv uuid, drv_prof uuid, drv_name text, n integer, cap integer, dl timestamp with time zone, sector_igual boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH me AS (
    SELECT res.id, res.direction, res.required_arrival_at AS t, pr.organization_id AS org, rz.sector, res.reserve_place AS place
      FROM public.reservations res
      JOIN public.auxiliar_profiles ap ON ap.id = res.auxiliar_profile_id
      JOIN public.profiles pr ON pr.id = ap.profile_id
      LEFT JOIN public.residences rz ON rz.id = res.residence_id
     WHERE res.id = p_res)
  SELECT z.* FROM (
    SELECT ra.id, ra.planned_start_at, ra.pool, ra.driver_profile_id, dp.profile_id, pp.full_name,
           (SELECT count(*) FROM public.route_stops x LEFT JOIN public.reservations y ON y.id = x.reservation_id
             WHERE x.route_assignment_id = ra.id AND (x.reservation_id IS NULL OR y.cancelled_at IS NULL))::int AS n,
           coalesce(v.capacity, pv.capacity, p_cap)::int AS cap,
           coalesce(ra.deadline_at, (SELECT min(y.required_arrival_at) FROM public.route_stops x JOIN public.reservations y ON y.id = x.reservation_id
                                      WHERE x.route_assignment_id = ra.id AND y.cancelled_at IS NULL)) AS dl,
           EXISTS (SELECT 1 FROM public.route_stops x LEFT JOIN public.reservations y ON y.id = x.reservation_id
                     JOIN public.residences yz ON yz.id = coalesce(y.residence_id, x.guest_residence_id)
                    WHERE x.route_assignment_id = ra.id AND me.sector IS NOT NULL AND yz.sector = me.sector) AS sector_igual
      FROM me
      JOIN public.route_assignments ra ON ra.direction = me.direction
      LEFT JOIN public.driver_profiles dp ON dp.id = ra.driver_profile_id
      LEFT JOIN public.profiles pp        ON pp.id = dp.profile_id
      LEFT JOIN public.vehicles v         ON v.id = ra.vehicle_id
      LEFT JOIN public.vehicles pv        ON pv.id = ra.plan_vehicle_id
     WHERE ra.status = 'planned' AND ra.delegated_at IS NULL
       AND (ra.driver_profile_id IS NOT NULL OR ra.pool)
       AND ra.planned_start_at BETWEEN me.t - interval '6 hours' AND me.t + interval '6 hours'
       AND NOT EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.status <> 'pending')
       AND EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id)
       AND NOT EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.reservation_id = me.id)
       -- 0185: a quien su conductor acaba de soltar no se le ofrece la vuelta que dejó.
       -- driver_llegada_soltar la anota en rendio.reub_excluir (solo dentro de su
       -- transacción); sin esa anotación (NULL o '') no se salta ninguna.
       AND ra.id::text IS DISTINCT FROM nullif(current_setting('rendio.reub_excluir', true), '')
       AND NOT EXISTS (SELECT 1 FROM public.route_stops x JOIN public.reservations y ON y.id = x.reservation_id
                        WHERE x.route_assignment_id = ra.id AND y.service_level = 'private')
       -- De reserva en un hotel (0121) la recogen / la dejan en el hotel: solo con
       -- gente del MISMO hotel; y quien va de JMC, nunca con alguien de hotel.
       AND NOT EXISTS (SELECT 1 FROM public.route_stops x LEFT JOIN public.reservations y ON y.id = x.reservation_id
                        WHERE x.route_assignment_id = ra.id
                          AND coalesce(CASE WHEN y.reserve_place IN ('rio_verde', 'movich') THEN y.reserve_place END, '')
                              <> coalesce(CASE WHEN me.place IN ('rio_verde', 'movich') THEN me.place END, ''))
       AND (ra.organization_id = me.org OR EXISTS (
             SELECT 1 FROM public.route_stops x JOIN public.reservations y ON y.id = x.reservation_id
               JOIN public.auxiliar_profiles ya ON ya.id = y.auxiliar_profile_id JOIN public.profiles yp ON yp.id = ya.profile_id
              WHERE x.route_assignment_id = ra.id AND yp.organization_id = me.org))
  ) z
  WHERE z.n < z.cap;
$function$;
REVOKE ALL ON FUNCTION public.reub_candidatas(uuid, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.driver_llegada_soltar(p_route uuid, p_stop uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_dp  uuid := public.my_driver_profile_id();
  v_org uuid := public.current_user_org();
  ra    public.route_assignments;
  r     record;
  v_res uuid; v_me text; v_new uuid;
  v_sale timestamptz; v_rep boolean; v_reub jsonb; v_kind text; v_drv text;   -- 0172
  v_sello text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS');
BEGIN
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  ra := public.llegada_editable(p_route, v_dp);
  SELECT rs.reservation_id INTO v_res FROM public.route_stops rs
   WHERE rs.id = p_stop AND rs.route_assignment_id = ra.id AND rs.status IN ('pending', 'arrived') AND rs.reservation_id IS NOT NULL;
  IF v_res IS NULL THEN RAISE EXCEPTION 'Esa persona no es de tu vuelta o ya se subió' USING ERRCODE = 'P0002'; END IF;
  SELECT ap.profile_id AS crew, pr.full_name AS nombre, res.flight_code, res.required_arrival_at,
         (coalesce(res.ground_ops, false) OR res.reserve_place IS NOT NULL) AS sin_vuelo
    INTO r
    FROM public.reservations res
    JOIN public.auxiliar_profiles ap ON ap.id = res.auxiliar_profile_id JOIN public.profiles pr ON pr.id = ap.profile_id
   WHERE res.id = v_res;

  -- 0172: la hora en que ELLA sale de JMC, no la del combo que deja: aterrizaje
  -- (FlightRadar si lo hay; si no, su pedido) + desembarque, al múltiplo de 5 de
  -- arriba y nunca antes de ahora (la que ya aterrizó y se demora sale «ya»).
  v_sale := greatest(
    public.reub_arriba5(coalesce(public.reub_baja(v_org, r.flight_code, r.required_arrival_at), r.required_arrival_at)
      + make_interval(mins => CASE WHEN r.sin_vuelo THEN 0 ELSE coalesce(public.flight_deplane_min(r.flight_code), 15) END)),
    public.reub_arriba5(now()));
  v_sale := coalesce(v_sale, ra.planned_start_at);
  v_rep := public.despacho_encendido();

  -- Sale de la vuelta del conductor (si queda vacía, se borra).
  DELETE FROM public.route_stops WHERE id = p_stop;
  DELETE FROM public.route_assignments x WHERE x.id = ra.id
     AND NOT EXISTS (SELECT 1 FROM public.route_stops s WHERE s.route_assignment_id = x.id);

  -- 0172 (Harold, 17-nov: «que se demora, y ya; que se le asigne a la siguiente
  -- recogida»): el mismo criterio del acomodo cuando un vuelo cambia de hora. Entra
  -- en la vuelta que sale de JMC hasta 15 min después de que ella esté afuera, si
  -- cabe sin mover a nadie; si no hay, le arma su propia vuelta a su hora. Avisa al
  -- tripulante y al conductor de esa vuelta.
  -- Es urgente por definición (está en JMC o a punto): el freno del acomodo no aplica
  -- (como 0175 con lo de las próximas horas), así no les llega «no armo más sola».
  PERFORM set_config('rendio.acomodo_urgente', 'on', true);
  -- 0185: nunca de vuelta a la vuelta que la acaba de soltar. El 28-nov a las 3:48 p. m.
  -- un conductor soltó dos veces a la misma persona y las dos veces la base contestó
  -- «pasó a la vuelta de las 16:15» con él mismo: la que acababa de dejar seguía viva
  -- (con otra gente) y era la candidata más cercana. reub_candidatas la salta.
  PERFORM set_config('rendio.reub_excluir', ra.id::text, true);
  v_reub := public.reubicar_reserva(v_res, v_sale, 'soltada');
  PERFORM set_config('rendio.reub_excluir', '', true);
  PERFORM set_config('rendio.acomodo_urgente', 'off', true);
  v_kind := coalesce(v_reub->>'kind', 'none');
  IF v_kind IN ('joined', 'new') AND (v_reub->>'ra_id') IS NOT NULL THEN
    v_new := (v_reub->>'ra_id')::uuid;
    v_sale := coalesce((v_reub->>'start_at')::timestamptz, v_sale);
    -- short_name(NULL) da «Tripulante»: sin conductor, sin nombre.
    v_drv := CASE WHEN nullif(btrim(v_reub->>'driver_name'), '') IS NOT NULL THEN public.short_name(v_reub->>'driver_name') END;
  ELSE
    -- No se pudo (día sin ruta publicada): su vuelta en espera, como siempre.
    v_kind := 'espera';
    INSERT INTO public.route_assignments (driver_profile_id, vehicle_id, direction, status, planned_start_at, pool, para_tomar, organization_id, manual_day)
    VALUES (NULL, NULL, 'airport_to_home', 'planned', v_sale, true, true, v_org,
            -- El día del plan solo si la vuelta que deja lo llevaba (ruta pegada): con el corte de la madrugada.
            CASE WHEN ra.manual_day IS NOT NULL THEN coalesce(public.dia_madrugada(v_sale), (v_sale AT TIME ZONE 'America/Bogota')::date) END)
    RETURNING id INTO v_new;
    INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at) VALUES (v_new, v_res, 1, NULL);
    -- Con el reparto encendido esta no suena (0163): la vuelta se la da el sistema.
    PERFORM public.avisar_vuelta_para_tomar(v_org, v_sale, 'Hay una vuelta para tomar',
      'Llegada de las ' || public.hm_bog(v_sale) || ' (' || public.short_name(r.nombre) || ').',
      'llegadasuelta:' || v_new::text || ':' || v_sello, auth.uid(), false);
    IF r.crew IS NOT NULL THEN
      PERFORM public.trip_notify(r.crew, 'Cambió quién te recoge 🔄',
        'Tu conductor tuvo que salir de JMC. Te avisamos quién te recoge.',
        '/#/viaje?r=' || v_res::text, 'llegadasuelta-t:' || v_new::text || ':' || v_sello);
    END IF;
  END IF;
  PERFORM public.route_sync_assigned(v_new);   -- el pedido: «conductor asignado» solo si la vuelta tiene conductor
  PERFORM public.sync_calculated_pickup(v_res);

  SELECT pr.full_name INTO v_me FROM public.profiles pr WHERE pr.id = auth.uid();
  PERFORM public.trip_notify(j.profile_id, '⚠️ ' || coalesce(public.short_name(v_me), 'Un conductor') || ' soltó a ' || public.short_name(r.nombre) || ' · se demora',
    'De su llegada de las ' || public.hm_bog(ra.planned_start_at) || '. '
    || CASE WHEN v_kind = 'joined' THEN 'Pasó a la vuelta de las ' || public.hm_bog(v_sale) || coalesce(' con ' || v_drv, ' (todavía sin conductor)') || '.'
            WHEN v_rep THEN 'Quedó en espera (sale de JMC hacia las ' || public.hm_bog(v_sale) || '): el sistema le busca carro.'
            ELSE 'Quedó para tomar (sale de JMC hacia las ' || public.hm_bog(v_sale) || '): si nadie la toma, asígnala en Asignación.' END,
    '/#/rutas', 'llegadasuelta-j:' || v_new::text || ':' || v_sello || ':' || j.profile_id::text)
    FROM public.ops_alert_recipients_of(v_org) j;
  PERFORM public.trip_kick();
  RETURN jsonb_build_object('id', v_new, 'start_at', v_sale, 'kind', v_kind, 'driver_name', v_drv);
END;
$function$;
REVOKE ALL ON FUNCTION public.driver_llegada_soltar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_llegada_soltar(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.driver_llegada_soltar(uuid, uuid)
  IS '0172 · El conductor suelta a una persona de su llegada (pendiente o esperada en JMC) porque se demora: pasa a la siguiente recogida que salga de JMC hasta 15 min después de que ella esté afuera (reubicar_reserva, motivo soltada) o a su propia vuelta a su hora. Avisa a la persona, al conductor que la recibe y a los jefes. 0185: nunca de vuelta a la vuelta que la soltó (rendio.reub_excluir).';

-- ── 2. «Sin carro»: una llegada no se cierra sola por la hora ─────────────────
CREATE OR REPLACE FUNCTION public.detect_late_bookings()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- La pasada siguiente del reloj (cada 5 min); 4 para que unos segundos de
  -- atraso del reloj no la hagan esperar una pasada más.
  c_espera constant interval := interval '4 minutes';
  -- Una vuelta de ese día creada hace menos de esto = el jefe está publicando.
  c_calma  constant interval := interval '2 minutes';
  -- 0146: una llegada sigue «sin carro» hasta una hora después de que baja su
  -- vuelo (está en JMC esperando). reub_baja acepta hasta 8 h de atraso, así que
  -- una llegada programada hace más de 9 h ya no puede estar esperando.
  c_gracia constant interval := interval '60 minutes';
  c_atraso_max constant interval := interval '9 hours';
  v_sin_carro uuid[];
  v_nuevas integer := 0;
  r        record;
  v_id     uuid;
  v_nuevos uuid[] := '{}';   -- 0150: las que se abren en esta pasada (aviso agrupado)
BEGIN
  -- (a) QUIÉN ESTÁ SIN CARRO EN ESTA PASADA: reserva viva, de un día que YA
  -- tiene plan publicado, sin parada.
  --
  -- «Día con plan publicado» = existe al menos una route_assignment de ese día,
  -- planned o in_progress, con conductor, o pegada por el jefe (pool, 0125), o
  -- delegada (delegated_at, 0126), y que NO la haya armado el sistema solo
  -- (0141). Un borrador no cuenta: mientras el jefe está
  -- armando el día, que falte gente es lo normal y avisar ahí sería ruido puro.
  -- pool y delegated_at se leen con to_jsonb: en una base sin 0125/0126 dan NULL.
  v_sin_carro := ARRAY(
    SELECT res.id
    FROM public.reservations res
    WHERE res.cancelled_at IS NULL
      -- 0146: la salida, hasta su hora (como antes); la llegada, hasta 60 min
      -- después de que baja su vuelo, mientras no esté en un carro ni entregada.
      AND res.required_arrival_at > now() - c_atraso_max
      AND CASE WHEN res.direction = 'airport_to_home'
               THEN coalesce(res.status_a2h::text, '') NOT IN ('picked_up', 'en_route_home', 'delivered', 'cancelled')
                    AND public.hora_que_importa(res.id) + c_gracia > now()
               ELSE res.required_arrival_at > now() END
      -- todavía hay tiempo de hacer algo; después ya es historia, no alerta
      AND res.required_arrival_at < now() + interval '36 hours'
      AND NOT EXISTS (
        SELECT 1 FROM public.route_stops rs WHERE rs.reservation_id = res.id)
      AND EXISTS (
        SELECT 1 FROM public.route_assignments ra
        WHERE ra.status IN ('planned', 'in_progress')
          AND (ra.driver_profile_id IS NOT NULL
               OR (to_jsonb(ra) ->> 'pool')::boolean IS TRUE      -- 0125 pegada
               OR (to_jsonb(ra) ->> 'delegated_at') IS NOT NULL)  -- 0126 delegada
          -- 0141: una vuelta que armó el sistema solo NO publica el día.
          AND (to_jsonb(ra) ->> 'auto_created')::boolean IS NOT TRUE
          -- 0141: el día de SU plan (manual_day), no el del calendario: la
          -- madrugada pegada o armada sola es del día anterior.
          -- 0143: la madrugada (antes del corte) cuenta también para el día anterior.
          -- 0178: una vuelta de la madrugada (antes del corte) SIN día del plan es del día
          -- anterior: ya no hace pasar por publicado el día siguiente.
          AND coalesce((to_jsonb(ra) ->> 'manual_day')::date, public.dia_madrugada(ra.planned_start_at),
                       (ra.planned_start_at AT TIME ZONE 'America/Bogota')::date)
              IN ((res.required_arrival_at AT TIME ZONE 'America/Bogota')::date, public.dia_madrugada(res.required_arrival_at))));

  -- (b) LA ANOTACIÓN: se olvida a quien ya no está sin carro (lo acomodaron, lo
  -- cancelaron, pasó la hora o el día quedó sin plan) y se anota a quien
  -- aparece por primera vez. Quien ya estaba anotado conserva su hora (created_at).
  DELETE FROM public.late_booking_candidates
   WHERE NOT (reservation_id = ANY (v_sin_carro));
  INSERT INTO public.late_booking_candidates (reservation_id)
  SELECT unnest(v_sin_carro)
  ON CONFLICT (reservation_id) DO NOTHING;

  -- (c) ABRE solo lo confirmado: anotada desde la pasada anterior, sin
  -- eventualidad abierta, y sin una vuelta de ese día recién creada (el jefe
  -- está publicando: la pasada siguiente decide).
  FOR r IN
    SELECT z.*, EXTRACT(EPOCH FROM (z.hora - now())) / 3600 AS horas,
           -- 0146: el vuelo viene atrasado según Flightradar24
           (z.direction = 'airport_to_home' AND z.hora > z.required_arrival_at) AS atrasado
    FROM (
      SELECT res.id, res.required_arrival_at, res.pickup_address, res.direction, res.flight_code,
             pr.full_name AS pax, pr.organization_id,
             public.hora_que_importa(res.id) AS hora   -- 0146 (en una salida = required_arrival_at)
      FROM public.late_booking_candidates lb
      JOIN public.reservations res     ON res.id = lb.reservation_id
      JOIN public.auxiliar_profiles ap ON ap.id = res.auxiliar_profile_id
      JOIN public.profiles pr          ON pr.id = ap.profile_id
      WHERE lb.created_at <= now() - c_espera
        AND NOT EXISTS (
          SELECT 1 FROM public.route_assignments ra
          WHERE ra.created_at > now() - c_calma
            AND (ra.planned_start_at AT TIME ZONE 'America/Bogota')::date
                = (res.required_arrival_at AT TIME ZONE 'America/Bogota')::date)
        AND NOT EXISTS (
          SELECT 1 FROM public.incidents i
          WHERE i.dedupe_key = 'late:' || res.id::text AND i.resolved_at IS NULL)) z
  LOOP
    INSERT INTO public.incidents (
      organization_id, reporter_id, reservation_id,
      category, severity, status, description, scope, source, details,
      dedupe_key, occurred_at)
    VALUES (
      r.organization_id, NULL, r.id,
      'late_booking',
      -- Grave solo cuando ya no hay noche de por medio para resolverlo.
      -- El cast es obligatorio: un CASE devuelve text y la columna es un enum.
      (CASE WHEN r.horas < 6 THEN 'high' ELSE 'medium' END)::public.incident_severity,
      'open',
      COALESCE(split_part(r.pax, ' ', 1), 'Un tripulante') ||
        ' no tiene carro: el plan del día ya está publicado y su traslado quedó por fuera' ||
        CASE
          -- 0146: el vuelo viene atrasado (y, si su hora todavía no llega, cuánto falta)
          WHEN r.atrasado
            THEN ' (su vuelo ' || coalesce(r.flight_code || ' ', '') || 'viene atrasado: '
                 || public.hm_bog(r.hora) || ' en vez de ' || public.hm_bog(r.required_arrival_at)
                 || CASE WHEN r.horas > 0 AND r.horas < 6
                         THEN '; faltan ' || round(r.horas::numeric, 1) || ' h' ELSE '' END || ').'
          -- 0146: una llegada cuya hora ya pasó (antes decía «faltan -0.3 h»)
          WHEN r.horas <= 0
            THEN ' (su llegada era a las ' || public.hm_bog(r.required_arrival_at) || ' y sigue sin carro).'
          WHEN r.horas < 6
            THEN ' (faltan ' || round(r.horas::numeric, 1) || ' h).'
          ELSE '.' END,
      'operacion', 'system',
      jsonb_build_object(
        'horas_para_el_servicio', round(r.horas::numeric, 1),
        'direccion', r.pickup_address,
        'sentido', r.direction,
        -- 0146: la hora con la que se decidió (la del vuelo, si viene atrasado)
        'hora_que_importa', r.hora,
        'vuelo_atrasado', r.atrasado),
      'late:' || r.id::text, now())
    RETURNING id INTO v_id;

    -- 0150: el aviso sale al final, junto con las demás de esta pasada.
    v_nuevos := v_nuevos || v_id;
    v_nuevas := v_nuevas + 1;
  END LOOP;
  -- 0150: una sola notificación por jefe con todos los de esta pasada (antes, una
  -- por persona: 6 seguidos × 3 jefes = 18 el 26-oct a las 10:25 p. m.).
  IF array_length(v_nuevos, 1) > 0 THEN
    PERFORM public.late_bookings_alert(v_nuevos);
  END IF;

  -- (d) CIERRA sola: ya la acomodaron, la cancelaron, o el servicio ya pasó.
  -- 0146: en una llegada «ya pasó» = 60 min después de que bajó su vuelo, o ya
  -- está en un carro o entregada.
  -- 0185: una LLEGADA ya no se cierra por la hora. El 28-nov a las 4:35 p. m. se cerró
  -- sola («pasó una hora desde su llegada») la de una tripulante que seguía en JMC,
  -- sin parada y sin cancelar; salió a las 5:08 y su pedido quedó «programado» sin
  -- que nada lo mostrara. Mientras siga viva (sin cancelar, sin recoger ni entregar)
  -- y sin parada, la eventualidad sigue abierta: es un pendiente de los jefes hasta
  -- que la ubican o la cancelan. Las salidas se cierran a su hora, como antes.
  UPDATE public.incidents i
     SET status = 'resolved',
         resolved_at = now(),
         resolution_notes = COALESCE(i.resolution_notes,
           CASE
             WHEN res.cancelled_at IS NOT NULL THEN 'Se cerró sola: la reserva fue cancelada.'
             WHEN EXISTS (SELECT 1 FROM public.route_stops rs WHERE rs.reservation_id = res.id)
               THEN 'Se cerró sola: la reserva ya quedó en una ruta.'
             WHEN res.direction = 'airport_to_home'
                  AND coalesce(res.status_a2h::text, '') IN ('picked_up', 'en_route_home', 'delivered')
               THEN 'Se cerró sola: el traslado ya figura como recogido o entregado.'
             WHEN res.direction = 'airport_to_home'
               THEN 'Se cerró sola: pasó una hora desde su llegada ('
                    || public.hm_bog(public.hora_que_importa(res.id)) || ').'
             ELSE 'Se cerró sola: la hora del servicio ya pasó.'
           END)
    FROM public.reservations res
   WHERE res.id = i.reservation_id
     AND i.category = 'late_booking'
     AND i.resolved_at IS NULL
     AND (
       res.cancelled_at IS NOT NULL
       OR (res.direction <> 'airport_to_home' AND res.required_arrival_at <= now())
       OR (res.direction = 'airport_to_home'
           AND coalesce(res.status_a2h::text, '') IN ('picked_up', 'en_route_home', 'delivered', 'cancelled'))
       OR EXISTS (SELECT 1 FROM public.route_stops rs WHERE rs.reservation_id = res.id)
     );

  RETURN v_nuevas;
END;
$function$;
REVOKE ALL    ON FUNCTION public.detect_late_bookings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.detect_late_bookings() TO service_role;

COMMENT ON FUNCTION public.detect_late_bookings()
  IS 'Abre una eventualidad late_booking por cada reserva viva de un día CON PLAN PUBLICADO que lleva sin parada al menos una pasada del reloj seguida y sin que nadie esté publicando ese día (0127: anotada en late_booking_candidates; no suena mientras el jefe re-publica) (0141: una vuelta armada sola por el sistema no publica el día, y la pegada cuenta para el día de su plan; 0143: la madrugada cuenta también para el día anterior; 0146: una llegada cuenta hasta 60 min después de que baja su vuelo según Flightradar24, no hasta la hora programada), y las cierra solas cuando entran a una ruta, se cancelan o, en una salida, ya pasó la hora (0185: una llegada ya no se cierra por la hora: sigue abierta hasta que entra a una ruta, figura recogida o se cancela). No calcula si cabe: eso lo hace el tablero.';

-- ── 3. El rechazo del pasajero sin cuenta: P0001 ─────────────────────────────
CREATE OR REPLACE FUNCTION public.driver_set_guest_stop_status(p_stop uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_drv uuid := public.current_driver_id();
  v_st  text;
BEGIN
  IF v_drv IS NULL THEN
    RAISE EXCEPTION 'solo un conductor puede actualizar el estado de una parada' USING ERRCODE = '42501';
  END IF;
  v_st := CASE
    WHEN p_status = 'at_pickup'                THEN 'arrived'
    WHEN p_status IN ('on_board', 'picked_up') THEN 'picked_up'
    WHEN p_status = 'delivered'                THEN 'delivered'
    WHEN p_status = 'no_show'                  THEN 'no_show'
    WHEN p_status IN ('en_route', 'en_route_home') THEN NULL   -- va rodando: la parada sigue igual
    ELSE '?' END;
  IF v_st = '?' THEN RAISE EXCEPTION 'estado no válido: %', p_status USING ERRCODE = '22023'; END IF;
  IF v_st IS NULL THEN
    PERFORM 1 FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
     WHERE rs.id = p_stop AND rs.reservation_id IS NULL AND ra.driver_profile_id = v_drv AND ra.status IN ('planned', 'in_progress');
    -- 0185: P0001 (antes P0002, que la API devolvía como 500: parecía una caída del
    -- servidor y no un rechazo). El texto no cambia: la app del conductor lo reconoce.
    IF NOT FOUND THEN RAISE EXCEPTION 'esa parada no está en una vuelta activa tuya' USING ERRCODE = 'P0001'; END IF;
    RETURN;
  END IF;
  UPDATE public.route_stops rs
     SET status = v_st,
         actual_arrival_at = CASE WHEN v_st IN ('arrived', 'no_show') THEN coalesce(rs.actual_arrival_at, now()) ELSE rs.actual_arrival_at END,
         -- «Deshacer» (vuelve a «llegó»): se borra la hora de abordar, como en 0102.
         actual_pickup_at  = CASE WHEN v_st = 'picked_up' THEN coalesce(rs.actual_pickup_at, now())
                                  WHEN v_st = 'arrived' THEN NULL ELSE rs.actual_pickup_at END,
         actual_dropoff_at = CASE WHEN v_st = 'delivered' THEN coalesce(rs.actual_dropoff_at, now()) ELSE rs.actual_dropoff_at END
    FROM public.route_assignments ra
   WHERE rs.id = p_stop AND rs.reservation_id IS NULL
     AND ra.id = rs.route_assignment_id AND ra.driver_profile_id = v_drv AND ra.status IN ('planned', 'in_progress');
  IF NOT FOUND THEN RAISE EXCEPTION 'esa parada no está en una vuelta activa tuya' USING ERRCODE = 'P0001'; END IF;   -- 0185
END;
$function$;
REVOKE ALL ON FUNCTION public.driver_set_guest_stop_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_set_guest_stop_status(uuid, text) TO authenticated;

COMMENT ON FUNCTION public.driver_set_guest_stop_status(uuid, text)
  IS '0133: el conductor marca la parada de un pasajero sin cuenta (llegó / a bordo / entregado / no se presentó; at_pickup = Deshacer). Solo en su vuelta activa. 0185: si no es una parada de una vuelta activa suya, rechaza con P0001 (antes P0002 = 500 en la API).';

COMMIT;
