-- 0207 · EL CAMBIO DE HORA TAMBIÉN MUEVE LA VUELTA QUE SE PUBLICÓ SIN CONDUCTOR (27-dic-2026)
--
-- Harold: «cuando cambiaron la hora de recogida, ¿no se está actualizando en el sistema?».
-- 26-dic: la ruta del 27 se publicó a las 21:03 con las salidas SIN conductor ('draft'). A las 21:21 y a las
-- 22:09 dos tripulantes cambiaron su presentación (12:45→21:00 y 10:55→14:20): el pedido quedó con la hora
-- nueva, la vuelta con la recogida vieja, y a nadie le sonó nada. A las 10:00 el conductor llegó a la casa
-- de una persona que se presentaba a las 14:20.
-- Causa: auxiliar_change_flight solo daba por publicada la vuelta que ya tenía conductor, estaba para tomar o delegada.
-- Medido (30 días): 73 cambios de hora en salidas ya publicadas, 71 se acomodaron, estos 2 no.
--
--   1. auxiliar_change_flight: con el día publicado, la vuelta sin conductor también cuenta como publicada; y si
--      la salida queda sin conductor, a los jefes les suena una vez, con la recogida nueva.
--   2. reubicar_reserva: esa vuelta se trata como la suya: si iba sola se le corre la hora; si va con otros y
--      todavía cabe, sigue ahí.
--
-- Y para que todos sepan qué pasó (Harold, 27-dic: «que esa persona salga en amarillo, con un pequeño mensaje que
-- indique que cambió su hora, tanto para el admin como para el conductor»):
--   3. cambio_de_hora (nueva), y con ella «marca» en admin_cambios_tripulantes y «cambio» en driver_op_board.
--
-- No cambia tablas ni datos. No toca vueltas con conductor, para tomar ni delegadas (siguen igual).
BEGIN;

-- ¿Esta persona cambió su hora DESPUÉS de publicada la ruta de su día? { antes, ahora, at } o nada.
-- Es lo que pinta de amarillo a la persona en Asignación y en la app del conductor: los dos leen lo mismo.
-- Solo lo que cambió ella misma (reservation_changes.by_owner). Si volvió a la hora que tenía, no hay marca.
CREATE OR REPLACE FUNCTION public.cambio_de_hora(p_res uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object('antes', x.antes, 'ahora', r.required_arrival_at, 'at', x.at)
    FROM public.reservations r
    JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
    JOIN public.profiles pr ON pr.id = ap.profile_id
    CROSS JOIN LATERAL (
      SELECT (array_agg((c.before->>'when')::timestamptz ORDER BY c.created_at, c.id))[1] AS antes, max(c.created_at) AS at
        FROM public.reservation_changes c
       WHERE c.reservation_id = r.id AND c.kind IN ('hora', 'vuelo') AND c.by_owner
         AND c.before->>'when' IS NOT NULL AND c.after->>'when' IS NOT NULL
         AND (c.before->>'when')::timestamptz <> (c.after->>'when')::timestamptz
         AND c.created_at > (SELECT min(d.created_at) FROM public.route_published_days d
                              WHERE d.organization_id = pr.organization_id
                                AND d.day IN ((r.required_arrival_at AT TIME ZONE 'America/Bogota')::date, public.dia_madrugada(r.required_arrival_at)))) x
   WHERE r.id = p_res AND r.cancelled_at IS NULL AND x.antes IS NOT NULL
     AND abs(extract(epoch FROM r.required_arrival_at - x.antes)) >= 60;
$$;
REVOKE ALL ON FUNCTION public.cambio_de_hora(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.auxiliar_change_flight(p_reservation_id uuid, p_flight text, p_when timestamp with time zone, p_reserve_place text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_aux        uuid := public.current_auxiliar_id();
  r            public.reservations%ROWTYPE;
  v_raw        text;
  v_old_flight text;
  v_flight     text;
  v_place      text;
  v_lead       int;
  v_pub        boolean;
  v_priv       boolean;
  v_ops        boolean;
  v_regreso    boolean;
  v_user       text;
  v_notes      text;
  v_inc        uuid;
  v_n          int;
  v_desc       text;
  v_reub       jsonb;     -- 0134: dónde quedó
  v_abierta    boolean;   -- 0134: hace falta un jefe
  v_nota       text;
  v_org        uuid;      -- 0207
BEGIN
  IF auth.uid() IS NULL OR v_aux IS NULL THEN
    RAISE EXCEPTION 'Solo el tripulante dueño del traslado puede cambiar su vuelo' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO r FROM public.reservations
   WHERE id = p_reservation_id AND auxiliar_profile_id = v_aux
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ese traslado no es tuyo' USING ERRCODE = '42501';
  END IF;
  IF r.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ese traslado está cancelado' USING ERRCODE = '22023';
  END IF;

  v_raw := COALESCE(r.status_h2a::text, r.status_a2h::text);
  IF v_raw IN ('en_route', 'at_pickup', 'on_board', 'picked_up', 'en_route_home', 'delivered', 'no_show', 'cancelled') THEN
    RAISE EXCEPTION 'Tu traslado ya está en curso: escríbele a Coordinación' USING ERRCODE = '22023';
  END IF;

  IF p_when IS NULL THEN
    RAISE EXCEPTION 'Falta la hora nueva' USING ERRCODE = '22023';
  END IF;
  IF p_when <= now() THEN
    RAISE EXCEPTION 'Esa hora ya pasó' USING ERRCODE = '22023';
  END IF;
  IF p_when > now() + interval '14 days' THEN
    RAISE EXCEPTION 'Solo puedes cambiarlo hasta 14 días adelante' USING ERRCODE = '22023';
  END IF;

  -- 0121: el lugar de la reserva. NULL = como estaba; 'vuelo' o '' = ahora va
  -- en un vuelo; o uno de los tres lugares.
  v_place := CASE
    WHEN p_reserve_place IS NULL THEN r.reserve_place
    WHEN btrim(p_reserve_place) IN ('', 'vuelo') THEN NULL
    ELSE btrim(p_reserve_place) END;
  IF v_place IS NOT NULL AND v_place NOT IN ('rio_verde', 'movich', 'aero') THEN
    RAISE EXCEPTION 'Ese lugar de reserva no existe' USING ERRCODE = '22023';
  END IF;
  IF v_place IS NOT NULL AND coalesce(r.ground_ops, false) THEN
    RAISE EXCEPTION 'Un traslado de trabajo en tierra no va de reserva' USING ERRCODE = '22023';
  END IF;

  -- El vuelo: sin espacios ni guion, en mayúscula. Mismo formato que escribe
  -- el pedido («Vuelo AV9412. »), y que notes_without_flight sabe quitar.
  -- De reserva no hay vuelo: lo que venga se ignora.
  v_flight := CASE WHEN v_place IS NOT NULL THEN NULL
    ELSE nullif(upper(regexp_replace(coalesce(p_flight, ''), '[[:space:]-]', '', 'g')), '') END;
  IF v_flight IS NOT NULL AND v_flight !~ '^[A-Z]{0,3}[0-9]{2,5}$' THEN
    RAISE EXCEPTION 'Ese número de vuelo no se entiende (ej.: AV9412)' USING ERRCODE = '22023';
  END IF;
  -- 0093: la llegada de tierra (ground_ops) no tiene vuelo; 0121: la de reserva tampoco.
  IF v_flight IS NULL AND v_place IS NULL AND r.direction = 'airport_to_home' AND NOT coalesce(r.ground_ops, false) THEN
    RAISE EXCEPTION 'Escribe el número de vuelo en el que llegas' USING ERRCODE = '22023';
  END IF;

  SELECT f.flight_number INTO v_old_flight FROM public.flights f WHERE f.id = r.flight_id;
  IF v_old_flight IS NULL THEN
    v_old_flight := nullif(upper(regexp_replace(
      coalesce(substring(r.notes FROM '(?i)vuelo\s*:?\s*([A-Za-z]{0,3}\s*-?\s*[0-9]{2,5})'), ''),
      '[[:space:]-]', '', 'g')), '');
  END IF;

  IF p_when = r.required_arrival_at
     AND v_place IS NOT DISTINCT FROM r.reserve_place
     AND (v_flight IS NULL OR v_flight IS NOT DISTINCT FROM v_old_flight) THEN
    RETURN jsonb_build_object('mode', 'updated', 'unchanged', true,
                              'required_arrival_at', r.required_arrival_at,
                              'reserve_place', r.reserve_place);
  END IF;

  SELECT aux_min_lead_hours INTO v_lead FROM public.app_settings WHERE id = 'singleton';
  v_lead := coalesce(v_lead, 6);

  SELECT pr.organization_id INTO v_org FROM public.auxiliar_profiles ap JOIN public.profiles pr ON pr.id = ap.profile_id WHERE ap.id = v_aux;   -- 0207
  v_pub := EXISTS (
    SELECT 1 FROM public.route_stops rs
    JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
    WHERE rs.reservation_id = r.id
      AND ((ra.status IN ('planned', 'in_progress')
            AND (ra.driver_profile_id IS NOT NULL OR ra.pool OR ra.delegated_at IS NOT NULL))   -- 0125 pegada · 0126 delegada
        -- 0207: con el día publicado, la vuelta que quedó SIN conductor ('draft') también es una vuelta publicada.
        OR (ra.status = 'draft' AND public.dia_publicado(v_org, ra.planned_start_at))));
  v_priv := r.service_level = 'private' AND r.private_status IN ('requested', 'approved');
  -- Cambiar de lugar (vuelo↔reserva, u otro hotel) mueve el carro igual que
  -- cambiar la hora: con la ruta publicada o dentro del plazo, decide Coordinación.
  v_ops := (p_when <> r.required_arrival_at OR v_place IS DISTINCT FROM r.reserve_place) AND (
             v_pub OR v_priv
             OR p_when < now() + make_interval(hours => v_lead)
             OR r.required_arrival_at < now() + make_interval(hours => v_lead));

  -- 0134: con la ruta publicada (o encima de la hora) YA NO se queda esperando a
  -- Coordinación: se cambia la reserva y el sistema la reubica solo. Solo el
  -- privado (camioneta, con precio aprobado) sigue pasando por Coordinación.
  IF NOT v_ops OR NOT v_priv THEN
    v_regreso := coalesce(r.notes, '') ~* '\s*·\s*Regreso del mismo día\s*$';
    v_user := public.notes_without_flight(r.notes);
    IF v_place IS NOT NULL THEN
      v_notes := v_user;   -- de reserva: el vuelo viejo sale de las notas
    ELSIF v_flight IS NULL THEN
      v_notes := r.notes;  -- sin vuelo nuevo (salida o tierra): las notas quedan como estaban
    ELSE
      v_notes := btrim('Vuelo ' || v_flight || '. ' || v_user
                       || CASE WHEN v_regreso THEN ' · Regreso del mismo día' ELSE '' END);
    END IF;

    UPDATE public.reservations
       SET required_arrival_at = p_when,
           reserve_place = v_place,
           notes = nullif(v_notes, ''),
           flight_id = CASE WHEN v_place IS NOT NULL THEN NULL
                            WHEN v_flight IS NOT NULL AND v_flight IS DISTINCT FROM v_old_flight
                            THEN NULL ELSE flight_id END
     WHERE id = r.id;

    IF NOT v_ops THEN
      RETURN jsonb_build_object('mode', 'updated', 'required_arrival_at', p_when,
                                'flight', CASE WHEN v_place IS NULL THEN coalesce(v_flight, v_old_flight) END,
                                'reserve_place', v_place);
    END IF;

    -- 0134: sale de su vuelta y queda donde le sirva (o en una vuelta nueva para
    -- tomar). La eventualidad queda como rastro: resuelta sola, o abierta si hace
    -- falta un jefe (muy encima de la hora, o estaba en una vuelta delegada).
    v_reub := public.reubicar_reserva(r.id);
    v_abierta := coalesce((v_reub->>'tight')::boolean, false) OR coalesce((v_reub->>'was_delegated')::boolean, false);
    v_nota := public.reub_nota(v_reub);   -- 0135: la misma frase en todas las decisiones
    v_desc := format('Cambió su %s (%s): %s → %s%s',
      CASE WHEN v_place IS NOT NULL OR r.reserve_place IS NOT NULL THEN 'traslado' ELSE 'vuelo' END,
      CASE WHEN r.direction = 'airport_to_home' THEN 'llegada' ELSE 'salida' END,
      to_char(r.required_arrival_at AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI'),
      to_char(p_when AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI'),
      coalesce(' · vuelo ' || CASE WHEN v_place IS NULL THEN coalesce(v_flight, v_old_flight) END, ''));
    INSERT INTO public.incidents (organization_id, reporter_id, reservation_id, category, severity, status,
                                  description, scope, source, details, occurred_at, resolved_at, resolution_notes)
    SELECT pr.organization_id, auth.uid(), r.id,
           (CASE WHEN p_when > r.required_arrival_at THEN 'flight_delay'
                 WHEN p_when < r.required_arrival_at THEN 'flight_advanced' ELSE 'other' END)::public.incident_category,
           (CASE WHEN v_abierta THEN 'high' ELSE 'low' END)::public.incident_severity,
           (CASE WHEN v_abierta THEN 'open' ELSE 'resolved' END)::public.incident_status,
           v_desc, 'operacion', 'system',
           jsonb_build_object('kind', 'aux_change_flight', 'auto', true, 'old_when', r.required_arrival_at, 'new_when', p_when,
                              'old_flight', v_old_flight, 'new_flight', CASE WHEN v_place IS NULL THEN coalesce(v_flight, v_old_flight) END,
                              'old_reserve_place', r.reserve_place, 'new_reserve_place', v_place, 'direction', r.direction,
                              'published', v_pub, 'reubicada', v_reub),
           now(), CASE WHEN v_abierta THEN NULL ELSE now() END, v_nota
      FROM public.auxiliar_profiles ap JOIN public.profiles pr ON pr.id = ap.profile_id
     WHERE ap.id = v_aux
    RETURNING id INTO v_inc;
    -- A los jefes solo les suena lo que necesita a una persona.
    IF v_abierta THEN v_n := public.enqueue_incident_alert(v_inc);
    -- 0207: una SALIDA que quedó sin conductor necesita a un jefe. Una vez por cambio; si el aviso falla, el cambio queda.
    ELSIF r.direction = 'home_to_airport' AND v_reub->>'kind' IN ('retimed', 'joined', 'new') AND v_reub->>'driver_name' IS NULL THEN
      BEGIN
        PERFORM public.trip_notify(j.profile_id,
          'Cambió su hora: ' || public.short_name(pr.full_name) || ' · salida ' || public.hm_bog(p_when),
          'Se presentaba a las ' || public.hm_bog(r.required_arrival_at) || '. '
          || coalesce('Su recogida quedó a las ' || public.hm_bog((v_reub->>'pickup_at')::timestamptz) || ' y falta ponerle conductor.', 'Falta ponerle conductor.'),
          '/#/rutas', 'cambiohora:' || r.id::text || ':' || to_char(p_when AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI') || ':' || j.profile_id::text)
          FROM public.auxiliar_profiles ap JOIN public.profiles pr ON pr.id = ap.profile_id
          CROSS JOIN LATERAL public.ops_alert_recipients_of(pr.organization_id) j
         WHERE ap.id = v_aux;
        PERFORM public.trip_kick();
      EXCEPTION WHEN OTHERS THEN RAISE WARNING 'aviso de cambio de hora (%): %', r.id, SQLERRM;
      END;
    END IF;

    RETURN jsonb_build_object('mode', 'reassigned', 'required_arrival_at', p_when,
                              'flight', CASE WHEN v_place IS NULL THEN coalesce(v_flight, v_old_flight) END,
                              'reserve_place', v_place, 'incident_id', v_inc, 'reassign', v_reub);
  END IF;

  v_desc := format('Cambió su %s (%s): %s → %s%s',
    CASE WHEN v_place IS NOT NULL OR r.reserve_place IS NOT NULL THEN 'traslado' ELSE 'vuelo' END,
    CASE WHEN r.direction = 'airport_to_home' THEN 'llegada' ELSE 'salida' END,
    to_char(r.required_arrival_at AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI'),
    to_char(p_when AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI'),
    CASE
      WHEN v_place IS NOT NULL THEN ' · de reserva en ' || CASE v_place
        WHEN 'rio_verde' THEN 'Hotel Río Verde' WHEN 'movich' THEN 'Hotel Movich' ELSE 'el aeropuerto' END
      ELSE coalesce(' · vuelo ' || coalesce(v_flight, v_old_flight), '')
    END
    || CASE WHEN r.reserve_place IS NOT NULL AND v_place IS NULL THEN ' (antes de reserva)' ELSE '' END);

  v_inc := public.report_incident(
    (CASE WHEN p_when > r.required_arrival_at THEN 'flight_delay'
          WHEN p_when < r.required_arrival_at THEN 'flight_advanced'
          ELSE 'other' END)::public.incident_category,
    v_desc,
    'medium'::public.incident_severity,
    r.id,
    jsonb_build_object(
      'kind', 'aux_change_flight',
      'old_when', r.required_arrival_at, 'new_when', p_when,
      'old_flight', v_old_flight, 'new_flight', CASE WHEN v_place IS NULL THEN coalesce(v_flight, v_old_flight) END,
      'old_reserve_place', r.reserve_place, 'new_reserve_place', v_place,
      'direction', r.direction, 'published', v_pub, 'private', v_priv)
  );
  v_n := public.enqueue_incident_alert(v_inc);

  RETURN jsonb_build_object('mode', 'needs_ops', 'incident_id', v_inc, 'notified', v_n);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reubicar_reserva(p_res uuid, p_ready timestamp with time zone DEFAULT NULL::timestamp with time zone, p_motivo text DEFAULT 'cambio'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r record; cur record; o record; c record; s record; e record;
  v_buf int; v_srv int; v_cap int; v_win int; v_cut int;
  v_ap_lat double precision; v_ap_lng double precision;
  v_lle boolean; v_P timestamptz; v_ready timestamptz; v_vuelo text; v_ref timestamptz;
  v_who text; v_lugar text; v_pub_dia boolean; v_pre text; v_tit text; v_skip2 uuid;
  a_ord int[]; a_eta timestamptz[]; a_res uuid[]; a_lat double precision[]; a_lng double precision[];
  n int; k int; v_leg numeric; v_leg2 numeric;
  v_A timestamptz; v_A2 timestamptz; v_eta timestamptz; v_score numeric; v_det numeric; v_madr numeric;
  b_ra uuid; b_after int; b_eta timestamptz; b_score numeric;
  t_ok boolean := false; t_start timestamptz; t_eta timestamptz; t_ini timestamptz; t_fin timestamptz;
  v_removed int := 0; v_deleg boolean := false; v_kind text := 'unplanned';
  v_ra uuid; v_start timestamptz; v_from timestamptz; v_drv_prof uuid; v_drv_name text; v_dia date;
  v_c_jefe boolean; v_queda boolean := false; v_lim timestamptz; u record;   -- 0202
BEGIN
  SELECT res.*, ap.profile_id AS crew, pr.organization_id AS org, pr.full_name AS nombre,
         rz.sector AS sector, rz.name AS conjunto, f.flight_number AS vuelo_tabla
    INTO r
    FROM public.reservations res
    JOIN public.auxiliar_profiles ap ON ap.id = res.auxiliar_profile_id
    JOIN public.profiles pr          ON pr.id = ap.profile_id
    LEFT JOIN public.residences rz   ON rz.id = res.residence_id
    LEFT JOIN public.flights f       ON f.id = res.flight_id
   WHERE res.id = p_res;
  IF r.id IS NULL OR r.cancelled_at IS NOT NULL THEN RETURN jsonb_build_object('kind', 'none'); END IF;
  v_who := public.short_name(r.nombre);
  v_lugar := coalesce(r.conjunto, nullif(btrim(split_part(r.pickup_address, ',', 1)), ''));
  v_vuelo := coalesce(r.vuelo_tabla, r.flight_code, nullif(upper(regexp_replace(
    coalesce(substring(r.notes FROM '(?i)vuelo\s*:?\s*([A-Za-z]{0,3}\s*-?\s*[0-9]{2,5})'), ''), '[[:space:]-]', '', 'g')), ''));

  SELECT route_airport_buffer_min, route_service_min, route_default_capacity, route_merge_window_min, route_night_cutoff_min
    INTO v_buf, v_srv, v_cap, v_win, v_cut FROM public.app_settings WHERE id = 'singleton';
  v_buf := coalesce(v_buf, 10); v_srv := coalesce(v_srv, 3); v_cap := coalesce(v_cap, 4); v_win := coalesce(v_win, 20); v_cut := coalesce(v_cut, 120);
  SELECT a.latitude, a.longitude INTO v_ap_lat, v_ap_lng FROM public.airports a WHERE a.organization_id = r.org ORDER BY a.created_at LIMIT 1;
  v_ap_lat := coalesce(v_ap_lat, 6.1715); v_ap_lng := coalesce(v_ap_lng, -75.4270);

  v_lle := r.direction = 'airport_to_home';
  IF v_lle THEN
    v_ready := coalesce(p_ready, r.required_arrival_at + make_interval(mins => CASE
      WHEN coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL THEN 0
      ELSE coalesce(public.flight_deplane_min(v_vuelo), 15) END));
  ELSE
    v_P := r.required_arrival_at;
  END IF;
  v_ref := coalesce(v_ready, v_P);
  -- 0172: 'soltada' = su conductor la soltó en JMC porque se demora (driver_llegada_soltar).
  v_pre := CASE p_motivo WHEN 'vuelo' THEN 'Tu vuelo cambió de hora: ' WHEN 'pedido' THEN 'Ya tienes carro: '
                         WHEN 'soltada' THEN 'Tu conductor tuvo que salir: ' ELSE 'Con tu hora nueva ' END;

  -- ¿El día ya tiene ruta publicada? (antes de tocar nada)
  -- 0178 (18-nov-2026, Harold: «no podemos decir una hora de recogida, nunca, sino hasta la
  -- noche, que ya tengamos la ruta armada»). Antes se DEDUCÍA: «hay alguna vuelta ese día».
  -- El 16-nov una llegada de las 00:40 del miércoles (de la ruta del martes) quedó sin su
  -- día del plan y el miércoles pasó por publicado: a 35 pedidos el sistema les armó vuelta
  -- y les dijo hora la víspera, antes de la lista; a 21 salidas la lista se la adelantó.
  -- Ahora manda la MARCA que queda cuando el jefe publica (route_published_days). A quien
  -- el jefe ya tiene en una vuelta suya se le sigue atendiendo el cambio: no se le saca.
  v_pub_dia := public.dia_publicado(r.org, r.required_arrival_at)
    OR EXISTS (
      SELECT 1 FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
       WHERE rs.reservation_id = p_res AND ra.status IN ('planned', 'in_progress')
         AND (ra.driver_profile_id IS NOT NULL OR ra.pool OR ra.delegated_at IS NOT NULL)
         AND NOT coalesce(ra.auto_created, false));

  IF NOT v_pub_dia THEN
    -- Sin ruta publicada ese día: sale del borrador (si estaba) y el tablero la rutea al publicar.
    FOR o IN SELECT rs.id AS stop_id, ra.id AS ra_id FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
              WHERE rs.reservation_id = p_res AND rs.status = 'pending' AND ra.status IN ('draft', 'planned', 'in_progress')
    LOOP
      DELETE FROM public.route_stops WHERE id = o.stop_id;
      DELETE FROM public.route_assignments x WHERE x.id = o.ra_id AND x.status IN ('draft', 'planned')
         AND NOT EXISTS (SELECT 1 FROM public.route_stops y WHERE y.route_assignment_id = x.id);
      v_removed := v_removed + 1;
    END LOOP;
    RETURN jsonb_build_object('kind', 'unplanned', 'dir', r.direction, 'removed', v_removed, 'was_delegated', false);
  END IF;

  -- Su vuelta de ahora (sin arrancar), cuántos van y dónde empieza/termina.
  SELECT ra.id, ra.status, ra.pool, ra.delegated_at, ra.driver_profile_id AS drv, ra.planned_start_at, ra.deadline_at, rs.id AS stop_id,
         (SELECT count(*) FROM public.route_stops x LEFT JOIN public.reservations y ON y.id = x.reservation_id
           WHERE x.route_assignment_id = ra.id AND (x.reservation_id IS NULL OR y.cancelled_at IS NULL))::int AS n
    INTO cur
    FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
   WHERE rs.reservation_id = p_res AND rs.status = 'pending'
     AND (ra.status = 'planned' OR (ra.status = 'draft' AND public.dia_publicado(r.org, ra.planned_start_at)))   -- 0207: publicada sin conductor
     AND NOT EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.status <> 'pending')
   ORDER BY ra.planned_start_at DESC LIMIT 1;
  -- Si iba sola, su vuelta se va a quitar: no le estorba a su conductor.
  v_skip2 := CASE WHEN cur.n = 1 THEN cur.id END;

  -- 0202 · ¿Cabe todavía en la MISMA vuelta donde la puso el jefe? Entonces no se mueve: nadie
  -- cambia de hora, de carro ni de conductor (antes, 10 minutos de cambio la sacaban a una vuelta nueva).
  IF cur.id IS NOT NULL AND cur.n > 1 AND p_motivo = 'cambio' AND cur.delegated_at IS NULL AND (cur.drv IS NOT NULL OR cur.pool OR cur.status = 'draft') THEN
    IF v_lle THEN
      v_queda := cur.planned_start_at >= v_ready - interval '5 minutes' AND cur.planned_start_at <= v_ready + interval '15 minutes';
    ELSE
      SELECT x.estimated_arrival_at AS eta, coalesce(y.residence_id, x.guest_residence_id) AS res, coalesce(y.pickup_latitude, x.guest_lat) AS lat,
             coalesce(y.pickup_longitude, x.guest_lng) AS lng INTO u
        FROM public.route_stops x LEFT JOIN public.reservations y ON y.id = x.reservation_id
       WHERE x.route_assignment_id = cur.id AND (x.reservation_id IS NULL OR y.cancelled_at IS NULL) ORDER BY x.stop_order DESC LIMIT 1;
      v_lim := coalesce(cur.deadline_at, (SELECT min(y.required_arrival_at) FROM public.route_stops x JOIN public.reservations y ON y.id = x.reservation_id
                                           WHERE x.route_assignment_id = cur.id AND y.cancelled_at IS NULL AND y.id <> p_res));
      v_queda := CASE WHEN v_P >= v_lim THEN v_P - v_lim <= make_interval(mins => v_win)
                      ELSE u.eta + make_interval(mins => ceil(v_srv + public.reub_leg(u.res, u.lat, u.lng, false, NULL, v_ap_lat, v_ap_lng, true) + v_buf)::int) <= v_P END;
    END IF;
    IF coalesce(v_queda, false) THEN
      SELECT x.estimated_arrival_at INTO v_eta FROM public.route_stops x WHERE x.id = cur.stop_id;
      SELECT pp.full_name INTO v_drv_name FROM public.driver_profiles dp JOIN public.profiles pp ON pp.id = dp.profile_id WHERE dp.id = cur.drv;
      PERFORM public.trip_notify(r.crew, 'Listo: sigues en tu misma vuelta ✅',
        CASE WHEN v_lle OR v_eta IS NULL THEN 'Con tu hora nueva todo sigue igual.' ELSE 'Con tu hora nueva te recogemos igual, a las ' || public.hm_bog(v_eta) || '.' END,
        '/#/viaje?r=' || p_res::text, 'reub-igual:' || p_res::text || ':' || to_char(v_ref AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
      -- Si se presenta ANTES, ese es el nuevo límite de la vuelta (con él se decide quién más cabe) y su
      -- conductor lo sabe. En una llegada también: es otro vuelo u otra hora.
      IF NOT v_lle AND cur.deadline_at IS NOT NULL AND v_P < cur.deadline_at THEN
        UPDATE public.route_assignments SET deadline_at = v_P, updated_at = now() WHERE id = cur.id;
      END IF;
      SELECT dp.profile_id INTO v_drv_prof FROM public.driver_profiles dp WHERE dp.id = cur.drv;
      IF v_drv_prof IS NOT NULL AND (v_lle OR v_P < v_lim) THEN
        PERFORM public.trip_notify(v_drv_prof, 'Cambió la hora de ' || v_who,
          CASE WHEN v_lle THEN 'Su vuelo llega ahora a las ' ELSE 'Ahora se presenta a las ' END || public.hm_bog(r.required_arrival_at)
          || '. Tu vuelta sigue igual, a las ' || public.hm_bog(cur.planned_start_at) || '.',
          '/', 'reub-igual-drv:' || p_res::text || ':' || cur.id::text || ':' || to_char(r.required_arrival_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
        v_drv_prof := NULL;
      END IF;
      PERFORM public.trip_kick();
      RETURN jsonb_build_object('kind', 'same', 'dir', r.direction, 'ra_id', cur.id, 'start_at', cur.planned_start_at, 'from_at', cur.planned_start_at,
                                'pickup_at', CASE WHEN v_lle THEN cur.planned_start_at ELSE v_eta END, 'driver_name', v_drv_name,
                                'removed', 0, 'was_delegated', false, 'tight', false);
    END IF;
    v_eta := NULL; v_drv_name := NULL;
  END IF;

  -- ── ¿Se puede correr su misma vuelta? (iba sola, sin delegar, su conductor
  --    alcanza y a esa hora está trabajando) ──
  IF cur.id IS NOT NULL AND cur.n = 1 AND cur.delegated_at IS NULL AND (cur.drv IS NOT NULL OR cur.pool OR cur.status = 'draft') THEN
    SELECT * INTO e FROM public.reub_extremos(cur.id);
    IF v_lle THEN
      t_start := public.reub_arriba5(v_ready); t_eta := NULL;
      v_leg := public.reub_leg(NULL, v_ap_lat, v_ap_lng, true, r.residence_id, r.pickup_latitude, r.pickup_longitude, false);
      t_ini := t_start; t_fin := t_start + make_interval(mins => ceil(v_leg + v_srv)::int);
      t_ok := t_start >= now() + interval '10 minutes'
              AND public.reub_conductor_libre(cur.drv, cur.id, NULL, t_ini, NULL, v_ap_lat, v_ap_lng, true,
                                              t_fin, r.residence_id, r.pickup_latitude, r.pickup_longitude, false)
              AND public.reub_mismo_turno(cur.drv, cur.id, e.ini_at, e.fin_at, t_ini, t_fin);
    ELSE
      v_leg := public.reub_leg(r.residence_id, r.pickup_latitude, r.pickup_longitude, false, NULL, v_ap_lat, v_ap_lng, true);
      t_eta := public.reub_abajo5(v_P - make_interval(mins => ceil(v_leg + v_buf + v_srv)::int)); t_start := t_eta;
      t_ini := t_eta; t_fin := t_eta + make_interval(mins => ceil(v_leg + v_srv)::int);
      t_ok := t_eta >= now() + interval '15 minutes'
              AND public.reub_conductor_libre(cur.drv, cur.id, NULL, t_ini, r.residence_id, r.pickup_latitude, r.pickup_longitude, false,
                                              t_fin, NULL, v_ap_lat, v_ap_lng, true)
              AND public.reub_mismo_turno(cur.drv, cur.id, e.ini_at, e.fin_at, t_ini, t_fin);
    END IF;
  END IF;

  -- ── La mejor otra vuelta donde entre SIN mover a nadie ──
  FOR c IN SELECT * FROM public.reub_candidatas(p_res, v_cap) LOOP
    a_ord := ARRAY[]::int[]; a_eta := ARRAY[]::timestamptz[]; a_res := ARRAY[]::uuid[];
    a_lat := ARRAY[]::double precision[]; a_lng := ARRAY[]::double precision[];
    FOR s IN SELECT x.stop_order, x.estimated_arrival_at AS eta, coalesce(y.residence_id, x.guest_residence_id) AS res,
                    coalesce(y.pickup_latitude, x.guest_lat) AS lat, coalesce(y.pickup_longitude, x.guest_lng) AS lng
               FROM public.route_stops x LEFT JOIN public.reservations y ON y.id = x.reservation_id
              WHERE x.route_assignment_id = c.ra_id AND (x.reservation_id IS NULL OR y.cancelled_at IS NULL)
              ORDER BY x.stop_order
    LOOP
      a_ord := a_ord || s.stop_order; a_eta := a_eta || s.eta; a_res := a_res || s.res; a_lat := a_lat || s.lat; a_lng := a_lng || s.lng;
    END LOOP;
    n := coalesce(array_length(a_ord, 1), 0);
    CONTINUE WHEN n = 0;

    IF NOT v_lle THEN
      -- SALIDA. La vuelta llega a tiempo a SU presentación sin madrugarla más que
      -- la ventana de juntar (lo mismo que el tablero); cada recogida tiene su hora.
      CONTINUE WHEN c.dl IS NULL OR c.dl > v_P OR v_P - c.dl > make_interval(mins => v_win);
      CONTINUE WHEN EXISTS (SELECT 1 FROM unnest(a_eta) t WHERE t IS NULL);
      SELECT ra.jefe_at IS NOT NULL OR NOT coalesce(ra.auto_created, false) INTO v_c_jefe FROM public.route_assignments ra WHERE ra.id = c.ra_id;   -- 0202
      v_madr := extract(epoch FROM (v_P - c.dl)) / 60;
      v_A := a_eta[n] + make_interval(mins => ceil(v_srv + public.reub_leg(a_res[n], a_lat[n], a_lng[n], false, NULL, v_ap_lat, v_ap_lng, true))::int);
      FOR k IN 0..n LOOP
        CONTINUE WHEN k = 0 AND coalesce(v_c_jefe, true);   -- 0202: la vuelta del jefe arranca a la hora del jefe
        -- k = entra después de la parada k (0 = de primera; n = de última).
        v_eta := NULL; v_A2 := v_A; v_det := NULL;
        IF k > 0 AND a_res[k] IS NOT NULL AND a_res[k] = r.residence_id THEN
          v_eta := a_eta[k]; v_det := 1;                                          -- con su vecina, a la misma hora
        ELSIF k = 0 THEN
          v_leg := public.reub_leg(r.residence_id, r.pickup_latitude, r.pickup_longitude, false, a_res[1], a_lat[1], a_lng[1], false);
          IF v_leg <= 15 THEN                                                     -- de primera solo si queda cerca
            v_eta := public.reub_abajo5(a_eta[1] - make_interval(mins => ceil(v_leg + v_srv)::int)); v_det := v_leg + v_srv;
          END IF;
        ELSIF k < n THEN
          v_leg := public.reub_leg(a_res[k], a_lat[k], a_lng[k], false, r.residence_id, r.pickup_latitude, r.pickup_longitude, false);
          v_leg2 := public.reub_leg(r.residence_id, r.pickup_latitude, r.pickup_longitude, false, a_res[k + 1], a_lat[k + 1], a_lng[k + 1], false);
          v_eta := a_eta[k] + make_interval(mins => ceil(v_srv + v_leg)::int);
          IF v_eta + make_interval(mins => ceil(v_srv + v_leg2)::int) > a_eta[k + 1] THEN v_eta := NULL;   -- no hay hueco
          ELSE v_det := v_leg + v_leg2 + v_srv - public.reub_leg(a_res[k], a_lat[k], a_lng[k], false, a_res[k + 1], a_lat[k + 1], a_lng[k + 1], false); END IF;
        ELSE
          v_leg := public.reub_leg(a_res[n], a_lat[n], a_lng[n], false, r.residence_id, r.pickup_latitude, r.pickup_longitude, false);
          v_leg2 := public.reub_leg(r.residence_id, r.pickup_latitude, r.pickup_longitude, false, NULL, v_ap_lat, v_ap_lng, true);
          v_eta := a_eta[n] + make_interval(mins => ceil(v_srv + v_leg)::int);
          v_A2 := v_eta + make_interval(mins => ceil(v_srv + v_leg2)::int);
          -- De última solo si TODOS siguen llegando a su presentación.
          IF v_A2 + make_interval(mins => v_buf) > c.dl THEN v_eta := NULL;
          ELSE v_det := v_leg + v_leg2 + v_srv - public.reub_leg(a_res[n], a_lat[n], a_lng[n], false, NULL, v_ap_lat, v_ap_lng, true); END IF;
        END IF;
        CONTINUE WHEN v_eta IS NULL;
        -- La recogida en múltiplo de 5 hacia abajo (como el tablero), nunca antes
        -- de la anterior; con la vecina, la misma de ella.
        IF k > 0 AND NOT (a_res[k] IS NOT NULL AND a_res[k] = r.residence_id) THEN
          v_eta := greatest(public.reub_abajo5(v_eta), a_eta[k]);
        END IF;
        CONTINUE WHEN v_eta < now() + interval '20 minutes';
        -- Si la vuelta arranca antes (de primera) o termina después (de última),
        -- su conductor tiene que alcanzar.
        IF c.drv IS NOT NULL AND (k = 0 OR k = n) THEN
          SELECT * INTO e FROM public.reub_extremos(c.ra_id);
          CONTINUE WHEN NOT public.reub_conductor_libre(c.drv, c.ra_id, v_skip2,
               least(e.ini_at, v_eta), CASE WHEN k = 0 THEN r.residence_id ELSE e.ini_res END,
               CASE WHEN k = 0 THEN r.pickup_latitude ELSE e.ini_lat END, CASE WHEN k = 0 THEN r.pickup_longitude ELSE e.ini_lng END, false,
               greatest(e.fin_at, v_A2), NULL, v_ap_lat, v_ap_lng, true);
        END IF;
        v_score := v_det + 0.5 * v_madr + CASE WHEN c.drv IS NULL THEN 5 ELSE 0 END - CASE WHEN c.sector_igual THEN 3 ELSE 0 END;
        IF b_score IS NULL OR v_score < b_score THEN
          b_score := v_score; b_ra := c.ra_id; b_after := CASE WHEN k = 0 THEN 0 ELSE a_ord[k] END; b_eta := v_eta;
        END IF;
      END LOOP;
    ELSE
      -- LLEGADA: sale de JMC cuando ya bajó y la espera es corta. Con alguien de
      -- su conjunto (justo después) o de última.
      CONTINUE WHEN c.start_at < v_ready OR c.start_at > v_ready + interval '15 minutes';
      k := NULL;
      FOR i IN 1..n LOOP
        IF a_res[i] IS NOT NULL AND a_res[i] = r.residence_id THEN k := i; END IF;
      END LOOP;
      SELECT * INTO e FROM public.reub_extremos(c.ra_id);
      IF k IS NOT NULL THEN
        v_det := v_srv;
        CONTINUE WHEN c.drv IS NOT NULL AND NOT public.reub_conductor_libre(c.drv, c.ra_id, v_skip2,
          e.ini_at, NULL, v_ap_lat, v_ap_lng, true, e.fin_at + make_interval(mins => v_srv), e.fin_res, e.fin_lat, e.fin_lng, e.fin_air);
      ELSE
        k := n;
        v_det := v_srv + public.reub_leg(a_res[n], a_lat[n], a_lng[n], false, r.residence_id, r.pickup_latitude, r.pickup_longitude, false);
        CONTINUE WHEN c.drv IS NOT NULL AND NOT public.reub_conductor_libre(c.drv, c.ra_id, v_skip2,
          e.ini_at, NULL, v_ap_lat, v_ap_lng, true, e.fin_at + make_interval(mins => ceil(v_det)::int), r.residence_id, r.pickup_latitude, r.pickup_longitude, false);
      END IF;
      v_score := 0.5 * extract(epoch FROM (c.start_at - v_ready)) / 60 + v_det
                 + CASE WHEN c.drv IS NULL THEN 5 ELSE 0 END - CASE WHEN c.sector_igual THEN 3 ELSE 0 END;
      IF b_score IS NULL OR v_score < b_score THEN
        b_score := v_score; b_ra := c.ra_id; b_after := a_ord[k]; b_eta := NULL;
      END IF;
    END IF;
  END LOOP;

  -- ── Decide ──
  --   juntarse casi sin desvío (un viaje menos) > correr su vuelta > juntarse > vuelta nueva.
  IF b_ra IS NOT NULL AND (b_score <= 15 OR NOT t_ok) THEN
    v_kind := 'joined';
  ELSIF t_ok THEN
    v_kind := 'retimed';
  ELSE
    v_kind := 'new';
  END IF;

  -- 0144 · EL FRENO. Una vuelta nueva más no se arma si el sistema ya armó
  -- app_settings.acomodo_max_nuevas en la última media hora: algo raro está
  -- pasando (el 26-oct armó 29 en un minuto). No se toca nada: la reserva se
  -- queda donde estaba, y a los jefes les llega UN aviso por media hora.
  IF v_kind = 'new' AND public.acomodo_frenado(r.org) THEN
    PERFORM public.acomodo_aviso_freno(r.org,
      'Ya armé ' || (SELECT count(*) FROM public.acomodo_creadas x WHERE x.organization_id = r.org AND x.created_at > now() - interval '30 minutes')
      || ' vueltas para tomar en la última media hora y no armo más sola. ' || v_who
      || ' (' || CASE WHEN v_lle THEN 'llegada' ELSE 'salida' END || ' ' || public.hm_bog(r.required_arrival_at)
      || ') y las que sigan quedan como están: ubícalas en Eventualidades.');
    RETURN jsonb_build_object('kind', 'held', 'dir', r.direction, 'removed', 0, 'was_delegated', false, 'tight', true);
  END IF;

  IF v_kind = 'retimed' THEN
    v_ra := cur.id; v_from := cur.planned_start_at; v_start := t_start;
    UPDATE public.route_assignments
       SET planned_start_at = t_start,
           deadline_at = CASE WHEN deadline_at IS NOT NULL THEN v_P END,
           updated_at = now()
     WHERE id = cur.id;
    UPDATE public.route_stops
       SET estimated_arrival_at = CASE WHEN v_lle THEN estimated_arrival_at + (t_start - cur.planned_start_at) ELSE t_eta END
     WHERE id = cur.stop_id;
    SELECT dp.profile_id, pp.full_name INTO v_drv_prof, v_drv_name
      FROM public.driver_profiles dp JOIN public.profiles pp ON pp.id = dp.profile_id WHERE dp.id = cur.drv;
    v_eta := t_eta;
    PERFORM public.trip_notify(r.crew, CASE p_motivo WHEN 'vuelo' THEN 'Tu vuelo viene a otra hora ✈️' ELSE 'Listo: ajustamos tu traslado 🔄' END,
      v_pre || CASE WHEN v_lle THEN (CASE WHEN (coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL) THEN 'te esperamos en JMC a las ' || public.hm_bog(t_start) ELSE 'te esperamos en JMC cuando aterrices' END) /* 0171: sin la hora de salida de JMC a quien llega en un vuelo */ ELSE 'te recogemos a las ' || public.hm_bog(t_eta) END
      || CASE WHEN v_drv_name IS NOT NULL THEN ', te lleva ' || split_part(btrim(v_drv_name), ' ', 1) || '.' ELSE '. Te avisamos quién te recoge.' END,
      '/#/viaje?r=' || p_res::text, 'reub-time:' || p_res::text || ':' || to_char(t_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
    IF v_drv_prof IS NOT NULL THEN
      PERFORM public.trip_notify(v_drv_prof, 'Tu vuelta cambió de hora',
        'La ' || CASE WHEN v_lle THEN 'llegada' ELSE 'salida' END || ' de ' || v_who || ' pasa de las ' || public.hm_bog(cur.planned_start_at)
        || ' a las ' || public.hm_bog(t_start) || CASE p_motivo WHEN 'vuelo' THEN ' (su vuelo cambió de hora).' ELSE ' (cambió su vuelo).' END,
        '/', 'reub-drvtime:' || cur.id::text || ':' || to_char(t_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
    END IF;
    PERFORM public.sync_calculated_pickup(p_res);
  ELSE
    -- Sale de su vuelta vieja (si queda vacía se quita; al conductor se le avisa).
    FOR o IN
      SELECT rs.id AS stop_id, ra.id AS ra_id, ra.planned_start_at, ra.delegated_at, dp.profile_id AS drv_prof
        FROM public.route_stops rs
        JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
        LEFT JOIN public.driver_profiles dp ON dp.id = ra.driver_profile_id
       WHERE rs.reservation_id = p_res AND rs.status = 'pending' AND ra.status IN ('draft', 'planned', 'in_progress')
    LOOP
      DELETE FROM public.route_stops WHERE id = o.stop_id;
      DELETE FROM public.route_assignments ra
       WHERE ra.id = o.ra_id AND ra.status IN ('draft', 'planned')
         AND NOT EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id);
      v_removed := v_removed + 1;
      IF o.delegated_at IS NOT NULL THEN v_deleg := true; END IF;
      IF o.drv_prof IS NOT NULL THEN
        PERFORM public.trip_notify(o.drv_prof, 'Cambió un traslado de tu ruta',
          v_who || CASE p_motivo WHEN 'vuelo' THEN ': su vuelo cambió de hora' ELSE ' cambió su vuelo' END
          || ', ya no va en tu vuelta de las ' || public.hm_bog(o.planned_start_at) || '.',
          '/', 'reub-out:' || p_res::text || ':' || o.ra_id::text || ':' || to_char(v_ref AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
      END IF;
    END LOOP;
  END IF;

  IF v_kind = 'joined' THEN
    -- Entra en esa vuelta; los demás conservan su orden y su hora.
    UPDATE public.route_stops SET stop_order = stop_order + 1000 WHERE route_assignment_id = b_ra AND stop_order > b_after;
    INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at)
    VALUES (b_ra, p_res, b_after + 1, b_eta);
    UPDATE public.route_stops SET stop_order = stop_order - 999 WHERE route_assignment_id = b_ra AND stop_order > 1000;
    IF NOT v_lle AND b_eta IS NOT NULL THEN
      UPDATE public.route_assignments SET planned_start_at = least(planned_start_at, b_eta), updated_at = now() WHERE id = b_ra;
    END IF;
    SELECT ra.planned_start_at, dp.profile_id, pp.full_name INTO v_start, v_drv_prof, v_drv_name
      FROM public.route_assignments ra LEFT JOIN public.driver_profiles dp ON dp.id = ra.driver_profile_id
      LEFT JOIN public.profiles pp ON pp.id = dp.profile_id WHERE ra.id = b_ra;
    v_ra := b_ra; v_eta := b_eta;
    v_tit := CASE p_motivo WHEN 'pedido' THEN 'Ya tienes carro 🚗' WHEN 'vuelo' THEN 'Tu vuelo viene a otra hora ✈️'
                           WHEN 'soltada' THEN 'Cambió quién te recoge 🔄' ELSE 'Listo: te movimos de vuelta 🔄' END;   -- 0172
    PERFORM public.trip_notify(r.crew, v_tit,
      v_pre || CASE WHEN v_lle THEN (CASE WHEN (coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL) THEN 'te esperamos en JMC a las ' || public.hm_bog(v_start) ELSE 'te esperamos en JMC cuando aterrices' END) /* 0171: sin la hora de salida de JMC a quien llega en un vuelo */ ELSE 'te recogemos a las ' || public.hm_bog(v_eta) END
      || CASE WHEN v_drv_name IS NOT NULL THEN ', te lleva ' || split_part(btrim(v_drv_name), ' ', 1) || '.' ELSE '. Te avisamos quién te recoge.' END,
      '/#/viaje?r=' || p_res::text, 'reub-in:' || p_res::text || ':' || v_ra::text || ':' || to_char(v_ref AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
    IF v_drv_prof IS NOT NULL THEN
      PERFORM public.trip_notify(v_drv_prof, 'Se sumó alguien a tu vuelta',
        v_who || ' va en tu vuelta de las ' || public.hm_bog(v_start)
        || CASE WHEN v_lle THEN coalesce(': lo dejas en ' || v_lugar, '') ELSE ': recogida ' || public.hm_bog(v_eta) || coalesce(' en ' || v_lugar, '') END || '.',
        '/', 'reub-drv:' || p_res::text || ':' || v_ra::text || ':' || to_char(v_ref AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
    END IF;
  ELSIF v_kind = 'new' THEN
    -- Vuelta NUEVA para tomar, solo para ella.
    IF NOT v_lle THEN
      v_leg := public.reub_leg(r.residence_id, r.pickup_latitude, r.pickup_longitude, false, NULL, v_ap_lat, v_ap_lng, true);
      v_eta := public.reub_abajo5(v_P - make_interval(mins => ceil(v_leg + v_buf + v_srv)::int));
      v_start := v_eta;
    ELSE
      v_start := public.reub_arriba5(v_ready); v_eta := NULL;
    END IF;
    -- El día del plan: lo de la madrugada (antes del corte) es del día anterior.
    v_dia := (v_start AT TIME ZONE 'America/Bogota')::date;
    IF extract(hour FROM v_start AT TIME ZONE 'America/Bogota') * 60 + extract(minute FROM v_start AT TIME ZONE 'America/Bogota') < v_cut THEN
      v_dia := v_dia - 1;
    END IF;
    INSERT INTO public.route_assignments (driver_profile_id, vehicle_id, direction, status, planned_start_at,
                                          pool, auto_created, organization_id, manual_day, deadline_at, manual_note)
    VALUES (NULL, NULL, r.direction, 'planned', v_start, true, true, r.org, v_dia,
            CASE WHEN NOT v_lle THEN v_P END,
            CASE p_motivo WHEN 'vuelo' THEN 'Creada sola: su vuelo cambió de hora' WHEN 'pedido' THEN 'Creada sola: pidió con el día publicado'
                          WHEN 'soltada' THEN 'Creada sola: se demora y su conductor la soltó en JMC'   -- 0172
                          ELSE 'Creada sola: cambio de vuelo' END)
    RETURNING id INTO v_ra;
    INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at)
    VALUES (v_ra, p_res, 1, v_eta);
    -- 0144: cuenta para el freno (aunque después alguien borre la vuelta).
    INSERT INTO public.acomodo_creadas (organization_id, reservation_id, route_assignment_id) VALUES (r.org, p_res, v_ra);
    PERFORM public.trip_notify(r.crew, 'Te armamos una vuelta 🚗',
      v_pre || CASE WHEN NOT v_lle
           THEN 'te recogemos a las ' || public.hm_bog(v_eta) || ' para estar en JMC a las ' || public.hm_bog(v_P)
           ELSE (CASE WHEN (coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL) THEN 'te esperamos en JMC a las ' || public.hm_bog(v_start) ELSE 'te esperamos en JMC cuando aterrices' END) /* 0171: sin la hora de salida de JMC a quien llega en un vuelo */ END
      || '. Te avisamos quién te recoge.',
      '/#/viaje?r=' || p_res::text, 'reub-new:' || p_res::text || ':' || v_ra::text);
    -- 0144: solo a los conductores del turno de esa vuelta (antes: a todos).
    PERFORM public.avisar_vuelta_para_tomar(r.org, v_start, 'Hay una vuelta para tomar',
      CASE WHEN NOT v_lle THEN 'Salida' ELSE 'Llegada' END || ' de las ' || public.hm_bog(v_start)
      || ' (' || v_who || coalesce(', ' || v_lugar, '') || '): '
      || CASE p_motivo WHEN 'vuelo' THEN 'su vuelo cambió de hora' WHEN 'pedido' THEN 'pidió con el día publicado'
                       WHEN 'soltada' THEN 'se demora y su conductor la soltó en JMC' ELSE 'cambió de vuelo' END   -- 0172
      || ' y no cabía en otra.',
      'reub-pool:' || v_ra::text);
  END IF;

  PERFORM public.trip_kick();
  RETURN jsonb_build_object('kind', v_kind, 'dir', r.direction, 'ra_id', v_ra, 'start_at', v_start, 'from_at', v_from,
                            'pickup_at', CASE WHEN NOT v_lle THEN v_eta ELSE v_start END,
                            'driver_name', v_drv_name, 'removed', v_removed, 'was_delegated', v_deleg,
                            -- Muy encima: menos de 45 min para la recogida.
                            'tight', coalesce(CASE WHEN NOT v_lle THEN v_eta ELSE v_start END < now() + interval '45 minutes', false));
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_cambios_tripulantes(p_desde timestamptz, p_hasta timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org   uuid := public.current_user_org();
  v_out   jsonb;
  v_corte int;
BEGIN
  IF v_org IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un jefe ve los cambios de los tripulantes' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce((to_jsonb(s) ->> 'crew_request_cutoff_min')::int, 1170) INTO v_corte FROM public.app_settings s WHERE s.id = 'singleton';
  v_corte := coalesce(v_corte, 1170);
  IF p_desde IS NULL OR p_hasta IS NULL OR p_hasta <= p_desde OR p_hasta - p_desde > interval '3 days' THEN
    RAISE EXCEPTION 'Ventana inválida (máximo 3 días)' USING ERRCODE = '22023';
  END IF;

  WITH res AS (   -- los pedidos de la organización que tocan la ventana
    SELECT r.id, r.direction, r.required_arrival_at, r.cancelled_at, r.cancelled_by, r.created_at, r.notes,
           ap.id AS aux_id, ap.profile_id AS owner, pr.full_name AS name
      FROM public.reservations r
      JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
      JOIN public.profiles pr ON pr.id = ap.profile_id
     WHERE pr.organization_id = v_org
       AND (r.required_arrival_at BETWEEN p_desde AND p_hasta
            OR EXISTS (SELECT 1 FROM public.reservation_changes c WHERE c.reservation_id = r.id
                         AND (c.before->>'when')::timestamptz BETWEEN p_desde AND p_hasta))
  ), todo AS (
    -- a) el registro (desde 0153)
    SELECT c.id::text AS id, c.created_at AS at, c.reservation_id AS rid, c.kind, c.before, c.after, c.by_owner, c.actor_role
      FROM public.reservation_changes c JOIN res ON res.id = c.reservation_id
    UNION ALL
    -- b) antes de 0153: el pedido (quién lo hizo, por la bitácora de 0005)
    SELECT 'n:' || res.id, res.created_at, res.id, 'nuevo', NULL,
           jsonb_strip_nulls(jsonb_build_object('when', res.required_arrival_at, 'vuelo', public.vuelo_de_notas(res.notes))),
           EXISTS (SELECT 1 FROM public.audit_events a WHERE a.entity_id = res.id AND a.event_type = 'reservation_created' AND a.actor_profile_id = res.owner),
           NULL
      FROM res
     WHERE NOT EXISTS (SELECT 1 FROM public.reservation_changes c WHERE c.reservation_id = res.id AND c.kind = 'nuevo')
    UNION ALL
    -- c) antes de 0153: la cancelación
    SELECT 'c:' || res.id, res.cancelled_at, res.id, 'cancelado',
           jsonb_strip_nulls(jsonb_build_object('when', res.required_arrival_at, 'vuelo', public.vuelo_de_notas(res.notes))), NULL,
           res.cancelled_by IS NOT DISTINCT FROM res.owner AND res.cancelled_by IS NOT NULL, NULL
      FROM res
     WHERE res.cancelled_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.reservation_changes c WHERE c.reservation_id = res.id AND c.kind = 'cancelado')
    UNION ALL
    -- d) antes de 0153: el cambio de vuelo con el día publicado (rastro de 0134/0135)
    SELECT 'i:' || i.id, i.occurred_at, res.id,
           CASE WHEN (i.details->>'old_flight') IS DISTINCT FROM (i.details->>'new_flight') THEN 'vuelo' ELSE 'hora' END,
           jsonb_strip_nulls(jsonb_build_object('when', i.details->'old_when', 'vuelo', i.details->'old_flight', 'lugar', i.details->'old_reserve_place')),
           jsonb_strip_nulls(jsonb_build_object('when', i.details->'new_when', 'vuelo', i.details->'new_flight', 'lugar', i.details->'new_reserve_place')),
           i.reporter_id IS NOT DISTINCT FROM res.owner, NULL
      FROM public.incidents i JOIN res ON res.id = i.reservation_id
     WHERE i.details->>'kind' = 'aux_change_flight'
       AND NOT EXISTS (SELECT 1 FROM public.reservation_changes c WHERE c.reservation_id = res.id
                         AND c.kind IN ('hora', 'vuelo', 'lugar') AND abs(extract(epoch FROM c.created_at - i.occurred_at)) < 120)
  )
  SELECT coalesce(jsonb_agg(x ORDER BY x.at DESC), '[]'::jsonb) INTO v_out
    FROM (
      SELECT t.id, t.at, t.rid, t.kind, t.before, t.after, t.by_owner, t.actor_role,
             res.name, res.aux_id, CASE WHEN res.direction = 'airport_to_home' THEN 'lle' ELSE 'sal' END AS dir,
             res.required_arrival_at AS "when", res.cancelled_at IS NOT NULL AS cancelled,
             t.at > ((date_trunc('day', res.required_arrival_at AT TIME ZONE 'America/Bogota') - interval '1 day'
                      + make_interval(mins => v_corte)) AT TIME ZONE 'America/Bogota') AS tarde,
             public.cambio_de_hora(res.id) AS marca,   -- 0207
             (SELECT jsonb_build_object('at', CASE WHEN ra.direction = 'airport_to_home' THEN ra.planned_start_at ELSE coalesce(rs.estimated_arrival_at, ra.planned_start_at) END,
                                        'conductor', pd.full_name, 'delegada', ra.delegated_at IS NOT NULL,
                                        'para_tomar', coalesce(ra.pool, false) AND ra.driver_profile_id IS NULL)
                FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
                LEFT JOIN public.driver_profiles dp ON dp.id = ra.driver_profile_id
                LEFT JOIN public.profiles pd ON pd.id = dp.profile_id
               WHERE rs.reservation_id = res.id AND ra.status IN ('draft', 'planned', 'in_progress')
               ORDER BY ra.planned_start_at LIMIT 1) AS vuelta
        FROM todo t JOIN res ON res.id = t.rid
       WHERE t.at IS NOT NULL
       ORDER BY t.at DESC
       LIMIT 400
    ) x;
  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION public.driver_op_board()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dp  uuid := public.my_driver_profile_id();
  v_org uuid := public.current_user_org();
  v_dia date; v_vueltas jsonb; v_pases jsonb; v_mates uuid[];
BEGIN
  IF v_dp IS NULL OR v_org IS NULL THEN
    RETURN jsonb_build_object('day', NULL, 'vueltas', '[]'::jsonb, 'pases', '[]'::jsonb);
  END IF;
  v_dia := public.dia_del_plan(NULL, now());
  -- Los que están en turno ahora (para «Carlos sí alcanza»).
  SELECT coalesce(array_agg(dp.id), ARRAY[]::uuid[]) INTO v_mates
    FROM public.conductores_del_turno(v_org, now()) c JOIN public.driver_profiles dp ON dp.profile_id = c.profile_id
   WHERE dp.id <> v_dp;

  SELECT coalesce(jsonb_agg(q.j ORDER BY q.ts, q.id), '[]'::jsonb) INTO v_vueltas FROM (
    SELECT ra.planned_start_at AS ts, ra.id, jsonb_build_object(
      'id', ra.id, 'direction', ra.direction, 'start_at', ra.planned_start_at, 'status', ra.status,
      'mine', coalesce(ra.driver_profile_id = v_dp, false),
      'dp', ra.driver_profile_id,
      'driver', (SELECT public.short_name(pp.full_name) FROM public.driver_profiles dp JOIN public.profiles pp ON pp.id = dp.profile_id WHERE dp.id = ra.driver_profile_id),
      'delegated', ra.delegated_at IS NOT NULL,
      'delegate', nullif(btrim(ra.delegate_name), ''),
      'deadline_at', ra.deadline_at,
      -- Sin conductor y sin arrancar: ¿la puedo hacer yo?, ¿y si no, quién?
      'tomar', CASE WHEN ra.driver_profile_id IS NULL AND ra.delegated_at IS NULL AND ra.status IN ('planned', 'draft')   -- 0206
                     AND ra.planned_start_at BETWEEN now() - interval '1 hour' AND now() + interval '12 hours' THEN (
        SELECT jsonb_build_object(
          'libre', a.libre, 'choca', a.choca,
          -- Las llegadas en espera se toman cuando ya están por salir (0165).
          'desde', CASE WHEN ra.direction = 'airport_to_home' AND ra.pool AND public.despacho_encendido() AND NOT public.despacho_tomable(ra.id)
                        THEN ra.planned_start_at - interval '40 minutes' END,
          'otro', CASE WHEN a.libre THEN NULL ELSE (
            SELECT jsonb_build_object('dp', m.dp, 'nombre', initcap(split_part(btrim(pm.full_name), ' ', 1)))
              FROM unnest(v_mates) m(dp) JOIN public.driver_profiles dm ON dm.id = m.dp JOIN public.profiles pm ON pm.id = dm.profile_id
             WHERE (SELECT b.libre FROM public.pase_alcanza(m.dp, ra.id) b) ORDER BY pm.full_name LIMIT 1) END)
          FROM public.pase_alcanza(v_dp, ra.id) a) END,
      'stops', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'id', rs.id, 'rid', rs.reservation_id,
                 'name', public.short_name(coalesce(p.full_name, rs.guest_name)),   -- short_name(NULL) da «Tripulante»: los sin cuenta perdían su nombre
                 'guest', rs.reservation_id IS NULL,
                 'place', coalesce(res.name, nullif(btrim(split_part(r.pickup_address, ',', 1)), ''), nullif(btrim(rs.guest_place), '')),
                 'sector', res.sector,
                 'lat', coalesce(r.pickup_latitude, res.latitude, rs.guest_lat), 'lng', coalesce(r.pickup_longitude, res.longitude, rs.guest_lng),
                 'status', rs.status, 'at', rs.estimated_arrival_at, 'req_at', r.required_arrival_at, 'reserve', r.reserve_place,
                 'cambio', CASE WHEN r.id IS NOT NULL THEN public.cambio_de_hora(r.id) END,   -- 0207
                 'flight', CASE WHEN r.reserve_place IS NOT NULL THEN NULL ELSE coalesce(
                   nullif(upper(regexp_replace(coalesce(f.flight_number, r.flight_code, ''), '[[:space:]-]', '', 'g')), ''),
                   nullif(upper(regexp_replace(coalesce(substring(r.notes FROM '(?i)vuelo\s*:?\s*([A-Za-z0-9]{0,3}\s*-?\s*[0-9]{2,5})'), ''), '[[:space:]-]', '', 'g')), '')) END
               ) ORDER BY rs.stop_order), '[]'::jsonb)
          FROM public.route_stops rs
          LEFT JOIN public.reservations r        ON r.id = rs.reservation_id
          LEFT JOIN public.auxiliar_profiles ap  ON ap.id = r.auxiliar_profile_id
          LEFT JOIN public.profiles p            ON p.id = ap.profile_id
          LEFT JOIN public.residences res        ON res.id = coalesce(r.residence_id, rs.guest_residence_id)
          LEFT JOIN public.flights f             ON f.id = r.flight_id
         WHERE rs.route_assignment_id = ra.id AND (rs.reservation_id IS NULL OR r.cancelled_at IS NULL))
    ) AS j
    FROM public.route_assignments ra
    -- 0206: una vuelta que se publicó sin conductor queda en borrador y no la veía nadie. Con el
    -- día publicado, los conductores la ven y la pueden tomar (driver_tomar_vuelta ya la recibe).
    WHERE (ra.status IN ('planned', 'in_progress', 'completed')
           OR (ra.status = 'draft' AND ra.driver_profile_id IS NULL AND ra.delegated_at IS NULL AND ra.planned_start_at > now() - interval '1 hour'
               AND EXISTS (SELECT 1 FROM public.route_published_days d WHERE d.organization_id = v_org
                            AND d.day IN ((ra.planned_start_at AT TIME ZONE 'America/Bogota')::date, public.dia_del_plan(ra.manual_day, ra.planned_start_at)))))
      AND public.dia_del_plan(ra.manual_day, ra.planned_start_at) = v_dia
      AND (coalesce(ra.organization_id = v_org, false) OR EXISTS (
            SELECT 1 FROM public.route_stops x JOIN public.reservations y ON y.id = x.reservation_id
              JOIN public.auxiliar_profiles ya ON ya.id = y.auxiliar_profile_id JOIN public.profiles yp ON yp.id = ya.profile_id
             WHERE x.route_assignment_id = ra.id AND yp.organization_id = v_org))
      AND EXISTS (SELECT 1 FROM public.route_stops x LEFT JOIN public.reservations y ON y.id = x.reservation_id
                   WHERE x.route_assignment_id = ra.id AND (x.reservation_id IS NULL OR y.cancelled_at IS NULL))
  ) q;

  -- Lo que yo pedí, lo que me piden, y lo que se ofrece «al que pueda».
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'route', p.route_id, 'stop', p.stop_id, 'cambio', p.cambio_route_id, 'at', p.created_at,
           'tipo', CASE WHEN p.creado_dp = p.dueno_dp THEN 'pasa' ELSE 'pide' END,
           'mio', p.creado_dp = v_dp,
           'responde', p.creado_dp <> v_dp AND (CASE WHEN p.creado_dp = p.dueno_dp THEN p.para_dp IS NULL OR p.para_dp = v_dp ELSE p.dueno_dp = v_dp END),
           'dirigido', CASE WHEN p.creado_dp = p.dueno_dp THEN p.para_dp = v_dp ELSE p.dueno_dp = v_dp END,
           'dueno', (SELECT initcap(split_part(btrim(x.full_name), ' ', 1)) FROM public.driver_profiles d JOIN public.profiles x ON x.id = d.profile_id WHERE d.id = p.dueno_dp),
           'para', (SELECT initcap(split_part(btrim(x.full_name), ' ', 1)) FROM public.driver_profiles d JOIN public.profiles x ON x.id = d.profile_id WHERE d.id = p.para_dp),
           'hora', (SELECT z.hora FROM public.pase_texto(p.route_id) z),
           'quien', (SELECT z.quien FROM public.pase_texto(p.route_id, p.stop_id) z),
           'sentido', (SELECT z.tipo FROM public.pase_texto(p.route_id) z)
         ) ORDER BY p.created_at), '[]'::jsonb) INTO v_pases
    FROM public.vuelta_pases p
   WHERE p.organization_id = v_org AND p.cerrado_at IS NULL AND public.pase_vigente(p)
     AND (p.creado_dp = v_dp OR p.dueno_dp = v_dp OR p.para_dp = v_dp OR (p.para_dp IS NULL AND p.creado_dp = p.dueno_dp));

  RETURN jsonb_build_object('day', v_dia, 'now', now(), 'yo', v_dp, 'vueltas', v_vueltas, 'pases', v_pases,
    'toma', coalesce((SELECT reparto_conductor_toma FROM public.app_settings WHERE id = 'singleton'), true));
END;
$$;

REVOKE ALL ON FUNCTION public.auxiliar_change_flight(uuid, text, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auxiliar_change_flight(uuid, text, timestamptz, text) TO authenticated;
REVOKE ALL ON FUNCTION public.reubicar_reserva(uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_cambios_tripulantes(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_cambios_tripulantes(timestamptz, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.driver_op_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_op_board() TO authenticated;

COMMIT;
