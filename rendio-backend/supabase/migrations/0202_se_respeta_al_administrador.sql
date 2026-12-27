-- 0202 · SE RESPETA AL ADMINISTRADOR, Y SOLO SUENA LO QUE NECESITA A ALGUIEN (26-dic-2026)
--
-- Harold: «la persona que está administrando cambia algo, el sistema no debe por qué quitárselo» y
-- «está avisando por muchas cosas (…) una persona no puede estar pendiente 24 horas».
-- Medido en producción, 12 al 26-dic: 72 personas con la hora corrida por el sistema y 23 de ellas sin
-- el conductor que ya tenían; ~150 avisos al día por jefe; «Frené el acomodo» 112 veces.
--
--   1. acomodar_eventualidades: a la vuelta del jefe CON conductor nunca se le quita su conductor (la hora sigue al avión).
--   2. reubicar_reserva: nadie entra de primero en una vuelta del jefe; quien todavía cabe en su misma
--      vuelta se queda en ella ('same').
--   3. detect_late_bookings: «quedaron por fuera» solo con el día publicado de verdad (0178).
--   4. acomodo_aviso_freno: una vez al día por motivo.
--   5. flight_delay_alerts: a los jefes, cancelado, desviado o si nadie más lo está mirando.
--   6. handover_alerts: primero al conductor; al jefe una hora después.
--   7. sugerir_llegada (nueva): el aviso de un vuelo tarde trae la solución y se acepta tocándolo.
--   8. tg_reservations_acomodar: quien pide TARDE les suena a los jefes, con lo que ya se resolvió.
--   9. flight_status_targets: Flightradar cada 5 min antes de despegar y al aterrizar (1 crédito cada una).
--
-- NO toca los avisos «inició / terminó una vuelta» (Harold, 27-oct: son obligatorios).
-- Generada por scripts/_gen-0202.py. No cambia tablas ni datos.

-- A qué llegada YA armada podría pasar esta persona si sale del avión a esa hora. Solo mira.
CREATE OR REPLACE FUNCTION public.sugerir_llegada(p_res uuid, p_sale timestamptz)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE r record; c record; e record; v_cap int; v_srv int; v_det numeric; b jsonb; b_score numeric; v_score numeric;
BEGIN
  SELECT res.id, res.residence_id, res.pickup_latitude AS lat, res.pickup_longitude AS lng INTO r FROM public.reservations res
   WHERE res.id = p_res AND res.cancelled_at IS NULL AND res.direction = 'airport_to_home';
  IF r.id IS NULL OR p_sale IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(route_default_capacity, 4), coalesce(route_service_min, 3) INTO v_cap, v_srv FROM public.app_settings WHERE id = 'singleton';
  FOR c IN SELECT * FROM public.reub_candidatas(p_res, v_cap) LOOP
    -- Sale cuando ya bajó y la espera es corta.
    CONTINUE WHEN c.start_at < p_sale - interval '5 minutes' OR c.start_at > p_sale + interval '30 minutes';
    SELECT * INTO e FROM public.reub_extremos(c.ra_id);
    v_det := v_srv + public.reub_leg(e.fin_res, e.fin_lat, e.fin_lng, e.fin_air, r.residence_id, r.lat, r.lng, false);
    CONTINUE WHEN c.drv IS NOT NULL AND NOT public.reub_conductor_libre(c.drv, c.ra_id, NULL, e.ini_at, e.ini_res, e.ini_lat, e.ini_lng, e.ini_air,
                                                 e.fin_at + make_interval(mins => ceil(v_det)::int), r.residence_id, r.lat, r.lng, false);
    v_score := extract(epoch FROM (c.start_at - p_sale)) / 60 + v_det - CASE WHEN c.sector_igual THEN 10 ELSE 0 END + CASE WHEN c.drv IS NULL THEN 5 ELSE 0 END;
    IF b_score IS NULL OR v_score < b_score THEN
      b_score := v_score; b := jsonb_build_object('ra_id', c.ra_id, 'start_at', c.start_at, 'driver_name', public.short_name(c.drv_name));
    END IF;
  END LOOP;
  RETURN b;
END;
$$;
REVOKE ALL ON FUNCTION public.sugerir_llegada(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reub_nota(p jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE p->>'kind'
    WHEN 'retimed' THEN 'Se resolvió sola: su vuelta pasó de las ' || coalesce(public.hm_bog((p->>'from_at')::timestamptz), '?')
                        || ' a las ' || public.hm_bog((p->>'start_at')::timestamptz)
                        || CASE WHEN p->>'reassigned_from' IS NOT NULL   -- 0154
                                THEN '; ' || (p->>'reassigned_from') || ' no alcanzaba y se la pasé a ' || coalesce(p->>'driver_name', 'otro conductor')
                                WHEN coalesce((p->>'pooled')::boolean, false) THEN '; su conductor no alcanzaba y quedó para que otro la tome'
                                WHEN p->>'driver_name' IS NOT NULL THEN ' (sigue con ' || (p->>'driver_name') || ')' ELSE '' END || '.'
    WHEN 'joined'  THEN 'Se resolvió sola: pasó a la vuelta de las ' || public.hm_bog((p->>'start_at')::timestamptz)
                        || coalesce(' de ' || (p->>'driver_name'), ' (para tomar)')
                        || CASE WHEN p->>'dir' = 'home_to_airport' AND p->>'pickup_at' IS NOT NULL
                                THEN ', recogida ' || public.hm_bog((p->>'pickup_at')::timestamptz) ELSE '' END || '.'
    WHEN 'new'     THEN 'Se resolvió sola: no cabía en ninguna vuelta y se creó una vuelta nueva para tomar a las '
                        || public.hm_bog((p->>'pickup_at')::timestamptz) || '.'
    WHEN 'same'    THEN 'Se resolvió sola: con la hora nueva sigue cabiendo en su misma vuelta y nadie se movió.'   -- 0202
    WHEN 'held'    THEN 'No se acomodó sola: el freno del acomodo estaba puesto (ya había armado varias vueltas en poco tiempo). Un jefe tiene que ubicarla.'
    ELSE 'Se actualizó la reserva: ese día todavía no tiene ruta publicada (entra al publicarla).' END
    || CASE WHEN coalesce((p->>'was_delegated')::boolean, false) THEN ' OJO: estaba en una vuelta DELEGADA: avísale a quien la iba a hacer.' ELSE '' END
    || CASE WHEN coalesce((p->>'tight')::boolean, false) AND p->>'kind' IS DISTINCT FROM 'held' THEN ' OJO: queda muy encima de la hora: revisa que alguien la tome.' ELSE '' END;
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
   WHERE rs.reservation_id = p_res AND rs.status = 'pending' AND ra.status = 'planned'
     AND NOT EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.status <> 'pending')
   ORDER BY ra.planned_start_at DESC LIMIT 1;
  -- Si iba sola, su vuelta se va a quitar: no le estorba a su conductor.
  v_skip2 := CASE WHEN cur.n = 1 THEN cur.id END;

  -- 0202 · ¿Cabe todavía en la MISMA vuelta donde la puso el jefe? Entonces no se mueve: nadie
  -- cambia de hora, de carro ni de conductor (antes, 10 minutos de cambio la sacaban a una vuelta nueva).
  IF cur.id IS NOT NULL AND cur.n > 1 AND p_motivo = 'cambio' AND cur.delegated_at IS NULL AND (cur.drv IS NOT NULL OR cur.pool) THEN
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
  IF cur.id IS NOT NULL AND cur.n = 1 AND cur.delegated_at IS NULL AND (cur.drv IS NOT NULL OR cur.pool) THEN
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

CREATE OR REPLACE FUNCTION public.acomodar_eventualidades(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v record; m record; cf record; lb record; e record;
  v_need timestamptz; v_late int; v_total int; v_start timestamptz; v_delta interval;
  v_ok boolean; v_reub jsonb; v_drv_prof uuid; v_drv_name text; v_org uuid; v_dia date; v_cut int;
  n_vuelos int := 0; n_cambios int := 0; n_sin int := 0; n_err int := 0;
  n_frenadas int := 0; v_max int; fo record; v_orgs_frenadas uuid[] := ARRAY[]::uuid[];   -- 0144
  v_notes text; v_user text; v_regreso boolean; v_new_flight text; v_new_when timestamptz;
  v_otro jsonb; v_de text; v_corridas boolean; v_quien text; v_rid1 uuid;   -- 0154
  v_urg_h int; v_urg_hasta timestamptz; v_rep jsonb := '{}'::jsonb; ro record;   -- 0175
  v_jefe boolean; v_sale timestamptz; v_tarde int; v_nom text; v_con text;   -- 0194
  v_sug jsonb;   -- 0202
BEGIN
  SELECT route_night_cutoff_min INTO v_cut FROM public.app_settings WHERE id = 'singleton';
  v_cut := coalesce(v_cut, 120);
  -- 0175: lo que viaja de aquí a acomodo_urgente_horas no se frena (ver el bloque c).
  SELECT acomodo_urgente_horas INTO v_urg_h FROM public.app_settings WHERE id = 'singleton';
  v_urg_hasta := p_now + make_interval(hours => coalesce(v_urg_h, 6));

  -- a) LLEGADAS: vuelta por vuelta (sin arrancar, sin delegar), quién baja después
  --    de que la vuelta sale de JMC según Flightradar24.
  FOR v IN
    SELECT ra.id, ra.planned_start_at, ra.driver_profile_id, ra.pool, ra.manual_day,
           (ra.jefe_at IS NOT NULL OR NOT coalesce(ra.auto_created, false)) AS del_jefe,   -- 0194
           coalesce(ra.organization_id, (SELECT yp.organization_id FROM public.route_stops x JOIN public.reservations y ON y.id = x.reservation_id
                     JOIN public.auxiliar_profiles ya ON ya.id = y.auxiliar_profile_id JOIN public.profiles yp ON yp.id = ya.profile_id
                    WHERE x.route_assignment_id = ra.id LIMIT 1)) AS org
      FROM public.route_assignments ra
     WHERE ra.direction = 'airport_to_home' AND ra.status = 'planned' AND ra.delegated_at IS NULL
       AND (ra.driver_profile_id IS NOT NULL OR ra.pool)
       AND ra.planned_start_at BETWEEN p_now - interval '1 hour' AND p_now + interval '30 hours'
       AND NOT EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.status <> 'pending')
       AND EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.reservation_id IS NOT NULL)
  LOOP
    BEGIN
      v_need := NULL; v_late := 0; v_total := 0;
      v_otro := NULL; v_de := NULL; v_corridas := false;   -- 0154
      FOR m IN
        SELECT r.id AS rid, r.required_arrival_at, r.flight_code, public.reub_baja(v.org, r.flight_code, r.required_arrival_at) AS baja,
               CASE WHEN coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL THEN 0
                    ELSE coalesce(public.flight_deplane_min(r.flight_code), 15) END AS desemb
          FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
         WHERE rs.route_assignment_id = v.id AND r.cancelled_at IS NULL
      LOOP
        v_total := v_total + 1;
        IF m.baja IS NOT NULL AND m.baja + make_interval(mins => m.desemb) > v.planned_start_at + interval '5 minutes'
           AND NOT (coalesce(v.del_jefe, false) AND m.baja < m.required_arrival_at + interval '10 minutes') THEN   -- 0194
          v_late := v_late + 1;
        END IF;
        v_need := greatest(v_need, coalesce(m.baja, m.required_arrival_at) + make_interval(mins => m.desemb));
      END LOOP;
      CONTINUE WHEN v_late = 0;

      IF v_late = v_total THEN
        -- Vienen tarde TODOS: la vuelta entera se corre (nadie queda atrás).
        v_start := public.reub_arriba5(v_need);
        v_delta := v_start - v.planned_start_at;
        SELECT * INTO e FROM public.reub_extremos(v.id);
        v_ok := public.reub_conductor_libre(v.driver_profile_id, v.id, NULL, e.ini_at + v_delta, e.ini_res, e.ini_lat, e.ini_lng, e.ini_air,
                                            e.fin_at + v_delta, e.fin_res, e.fin_lat, e.fin_lng, e.fin_air)
                AND public.reub_mismo_turno(v.driver_profile_id, v.id, e.ini_at, e.fin_at, e.ini_at + v_delta, e.fin_at + v_delta);
        SELECT dp.profile_id, pp.full_name INTO v_drv_prof, v_drv_name
          FROM public.driver_profiles dp JOIN public.profiles pp ON pp.id = dp.profile_id WHERE dp.id = v.driver_profile_id;
        -- 0154: la primera persona de la vuelta (para las llaves de los avisos y el texto).
        SELECT rs.reservation_id INTO v_rid1 FROM public.route_stops rs WHERE rs.route_assignment_id = v.id AND rs.reservation_id IS NOT NULL
         ORDER BY rs.stop_order LIMIT 1;
        SELECT string_agg(public.short_name(pr.full_name), ', ' ORDER BY rs.stop_order) INTO v_quien
          FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
          JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id JOIN public.profiles pr ON pr.id = ap.profile_id
         WHERE rs.route_assignment_id = v.id AND r.cancelled_at IS NULL;
        IF v_ok THEN
          UPDATE public.route_assignments SET planned_start_at = v_start, updated_at = now() WHERE id = v.id;
          IF v_drv_prof IS NOT NULL THEN
            -- 0154: la llave va por conductor y persona, no por id de vuelta (al re-publicar
            -- el id cambia: a Juan le llegó «Tu vuelta cambió de hora» 3 veces el 28-oct).
            PERFORM public.trip_notify(v_drv_prof, 'Tu vuelta cambió de hora',
              'El vuelo viene tarde: tu llegada de las ' || public.hm_bog(v.planned_start_at) || ' ahora sale de JMC a las ' || public.hm_bog(v_start) || '.',
              '/', 'flt-drvtime:' || v_drv_prof::text || ':' || coalesce(v_rid1::text, v.id::text) || ':' || to_char(v_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
          END IF;
        ELSE
          -- 0154 · Su conductor no alcanza la hora nueva. Antes quedaba «para tomar» sin
          -- nadie y nadie la tomaba (Henry, Jessica y Alejandra el 28-oct: un jefe tuvo
          -- que resolver a mano). Ahora primero se corre la hora y se busca a OTRO
          -- conductor del turno, con turno abierto, que llegue a tiempo y no se le cruce
          -- (cadena_candidato, el cálculo del detector de cadena 0152). Si hay, la hace
          -- él (sigue siendo una vuelta del tablero). Si no, o si el freno de
          -- reasignaciones está puesto, queda para tomar como antes.
          UPDATE public.route_assignments SET planned_start_at = v_start, updated_at = now() WHERE id = v.id;
          UPDATE public.route_stops SET estimated_arrival_at = estimated_arrival_at + v_delta
           WHERE route_assignment_id = v.id AND estimated_arrival_at IS NOT NULL;
          v_corridas := true;
          IF coalesce(v.del_jefe, false) AND v.driver_profile_id IS NOT NULL THEN
            -- 0202 (26-dic-2026, Harold: «si alguien ya hizo un cambio, ¿por qué lo quitas?»): el conductor
            -- que puso el jefe se queda. Al jefe le llega quién sí alcanza y lo acepta con un toque.
            v_sug := public.acomodo_otro_conductor(v.id, v.driver_profile_id);
            v_con := coalesce(public.short_name(v_drv_name), 'Su conductor');
            IF v_drv_prof IS NOT NULL THEN
              PERFORM public.trip_notify(v_drv_prof, 'Tu vuelta cambió de hora',
                'El vuelo viene tarde: tu llegada de las ' || public.hm_bog(v.planned_start_at) || ' ahora sale de JMC a las ' || public.hm_bog(v_start) || '. Se te cruza con otra: los jefes ya saben.',
                '/', 'flt-drvtime:' || v_drv_prof::text || ':' || coalesce(v_rid1::text, v.id::text) || ':' || to_char(v_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
            END IF;
            PERFORM public.trip_notify(j.profile_id,
              CASE WHEN v_sug IS NOT NULL THEN 'Vuelo tarde: pásale la vuelta a ' || split_part(v_sug->>'name', ' ', 1) || ' ✈️' ELSE 'Vuelo tarde: manda apoyo ✈️' END,
              'Llegada de las ' || public.hm_bog(v.planned_start_at) || coalesce(' (' || v_quien || ')', '') || ': ahora sale hacia las '
              || public.hm_bog(v_start) || ' y ' || v_con || ' no alcanza. '
              || CASE WHEN v_sug IS NOT NULL THEN public.short_name(v_sug->>'name') || ' sí: toca para aceptar.' ELSE 'Nadie más del turno alcanza.' END
              || ' No le quité la vuelta.',
              CASE WHEN v_sug IS NOT NULL THEN '/#/rutas?vuelta=' || v.id::text || '&cond=' || (v_sug->>'profile') ELSE '/#/rutas' END,
              'flt-decide:' || j.profile_id::text || ':' || coalesce(v_rid1::text, v.id::text) || ':' || v.driver_profile_id::text || ':'
              || (floor(extract(epoch FROM v_start) / 1800)::bigint)::text)
              FROM public.ops_alert_recipients_of(v.org) j;
          ELSIF NOT v.pool AND public.acomodo_reasignar_permitido(v.org) THEN
            v_otro := public.acomodo_otro_conductor(v.id, v.driver_profile_id);
          END IF;
        END IF;
        IF v_otro IS NOT NULL THEN
          UPDATE public.route_assignments SET driver_profile_id = (v_otro->>'dp')::uuid, updated_at = now() WHERE id = v.id;
          v_de := public.short_name(v_drv_name);
          IF v_drv_prof IS NOT NULL THEN
            PERFORM public.trip_notify(v_drv_prof, 'Ya no haces una vuelta',
              'El vuelo de tu llegada de las ' || public.hm_bog(v.planned_start_at) || ' viene tarde y a las ' || public.hm_bog(v_start)
              || ' no alcanzas: la hace ' || public.short_name(v_otro->>'name') || '.',
              '/', 'flt-reasig-de:' || v_drv_prof::text || ':' || coalesce(v_rid1::text, v.id::text) || ':' || to_char(v_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
          END IF;
          PERFORM public.trip_notify((v_otro->>'profile')::uuid, 'Te asignamos una llegada 🛬',
            'Sale de JMC a las ' || public.hm_bog(v_start) || coalesce(' con ' || v_quien, '') || '. El vuelo vino tarde y '
            || coalesce(v_de, 'su conductor') || ' no alcanzaba. Revísala en Ruta.',
            '/#/ruta', 'flt-reasig-a:' || (v_otro->>'profile') || ':' || coalesce(v_rid1::text, v.id::text) || ':' || to_char(v_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
          -- A los jefes, una línea (no es un problema: ya quedó resuelto).
          PERFORM public.trip_notify(j.profile_id, 'Pasé una llegada a otro conductor 🔁',
            'Llegada de las ' || public.hm_bog(v_start) || coalesce(' (' || v_quien || ')', '') || ': el vuelo vino tarde y '
            || coalesce(v_de, 'su conductor') || ' no alcanzaba. La hace ' || public.short_name(v_otro->>'name') || '.',
            '/#/rutas', 'flt-reasig-jefe:' || j.profile_id::text || ':' || coalesce(v_rid1::text, v.id::text) || ':' || to_char(v_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'))
            FROM public.ops_alert_recipients_of(v.org) j;
          v_drv_name := v_otro->>'name';
        ELSIF NOT v_ok AND NOT (coalesce(v.del_jefe, false) AND v.driver_profile_id IS NOT NULL) THEN   -- 0202
          -- Nadie más alcanza: queda para tomar, todos juntos, a la hora nueva.
          v_dia := (v_start AT TIME ZONE 'America/Bogota')::date;
          IF extract(hour FROM v_start AT TIME ZONE 'America/Bogota') * 60 + extract(minute FROM v_start AT TIME ZONE 'America/Bogota') < v_cut THEN
            v_dia := v_dia - 1;
          END IF;
          UPDATE public.route_assignments
             SET planned_start_at = v_start, driver_profile_id = NULL, vehicle_id = NULL, pool = true, auto_created = true,
                 organization_id = v.org, manual_day = coalesce(manual_day, v_dia),
                 manual_note = 'Quedó para tomar sola: el vuelo llegó tarde y su conductor no alcanzaba', updated_at = now()
           WHERE id = v.id;
          IF v_drv_prof IS NOT NULL THEN
            PERFORM public.trip_notify(v_drv_prof, 'Ya no haces una vuelta',
              'El vuelo de tu llegada de las ' || public.hm_bog(v.planned_start_at) || ' viene tarde y a las ' || public.hm_bog(v_start)
              || ' no alcanzas: quedó para que otro conductor la tome.', '/', 'flt-drop:' || v.id::text || ':' || to_char(v_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
          END IF;
          -- 0144: solo a los conductores del turno de esa vuelta.
          PERFORM public.avisar_vuelta_para_tomar(v.org, v_start, 'Hay una vuelta para tomar',
            'Llegada de las ' || public.hm_bog(v_start) || ': el vuelo viene tarde y su conductor no alcanza.',
            'flt-pool:' || v.id::text);
          v_drv_name := NULL;
        END IF;
        IF NOT v_corridas THEN   -- 0154: si no se corrieron ya arriba
          UPDATE public.route_stops SET estimated_arrival_at = estimated_arrival_at + v_delta
           WHERE route_assignment_id = v.id AND estimated_arrival_at IS NOT NULL;
        END IF;
        FOR m IN SELECT r.id AS rid, ap.profile_id AS crew, r.flight_code FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
                   JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id WHERE rs.route_assignment_id = v.id AND r.cancelled_at IS NULL
        LOOP
          PERFORM public.sync_calculated_pickup(m.rid);
          PERFORM public.trip_notify(m.crew, 'Tu vuelo viene a otra hora ✈️',
            'Tu vuelo viene tarde: te esperamos en JMC cuando aterrices'   /* 0171: sin la hora de salida de JMC */
            || CASE WHEN v_drv_name IS NOT NULL THEN ', te lleva ' || split_part(btrim(v_drv_name), ' ', 1) || '.' ELSE '. Te avisamos quién te recoge.' END,
            '/#/viaje?r=' || m.rid::text, 'flt-time:' || m.rid::text || ':' || to_char(v_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'));
          PERFORM public.reub_rastro(m.rid, 'flight_delay',
            'Vuelo ' || coalesce(m.flight_code, '') || ' baja más tarde: la vuelta salía de JMC a las ' || public.hm_bog(v.planned_start_at) || '.',
            jsonb_build_object('kind', 'retimed', 'dir', 'airport_to_home', 'from_at', v.planned_start_at, 'start_at', v_start, 'pickup_at', v_start,
                               'driver_name', v_drv_name, 'pooled', NOT v_ok AND v_otro IS NULL,
                               'tight', v_start < p_now + interval '45 minutes' AND NOT v_ok AND v_otro IS NULL,
                               'reassigned_from', CASE WHEN v_otro IS NOT NULL THEN coalesce(v_de, 'su conductor') END,   -- 0154
                               'was_delegated', false, 'removed', 0),
            'fltauto:' || m.rid::text || ':' || to_char(v_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'), jsonb_build_object('kind', 'flight_api'));
        END LOOP;
        PERFORM public.trip_kick();
        n_vuelos := n_vuelos + v_total;
      ELSE
        -- Solo algunos vienen tarde: esos se reubican; los demás siguen igual.
        v_jefe := coalesce(v.del_jefe, false);   -- 0194
        FOR m IN
          SELECT r.id AS rid, r.flight_code, r.required_arrival_at, public.reub_baja(v.org, r.flight_code, r.required_arrival_at) AS baja,
                 CASE WHEN coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL THEN 0
                      ELSE coalesce(public.flight_deplane_min(r.flight_code), 15) END AS desemb,
                 -- 0194: ¿su vuelo ya aterrizó? (la misma fila de flight_statuses que mira reub_baja)
                 coalesce((SELECT fs.actual_at IS NOT NULL OR fs.status = 'landed' FROM public.flight_statuses fs
                            WHERE fs.organization_id = v.org AND fs.flight_code = r.flight_code AND fs.direction = 'airport_to_home'
                              AND fs.flight_date = (r.required_arrival_at AT TIME ZONE 'America/Bogota')::date
                            ORDER BY fs.fetched_at DESC LIMIT 1), false) AS aterrizo
            FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
           WHERE rs.route_assignment_id = v.id AND r.cancelled_at IS NULL
        LOOP
          CONTINUE WHEN m.baja IS NULL OR m.baja + make_interval(mins => m.desemb) <= v.planned_start_at + interval '5 minutes';
          -- 0194: vuelta del jefe y vuelo a tiempo o adelantado → no hay nada que acomodar.
          CONTINUE WHEN v_jefe AND m.baja < m.required_arrival_at + interval '10 minutes';
          -- 0194 · EL SISTEMA NO DESHACE AL JEFE. De una vuelta que armó o tocó un jefe
          -- no se saca a nadie por la cuenta del vuelo; tampoco a quien ya aterrizó (está
          -- en tierra: lo que falta es que salga). Se queda donde está. Solo si de verdad
          -- pesa (sigue en el aire y saldría del avión 15+ min después de la hora de la
          -- vuelta) se les avisa a los jefes, con la hora a la que saldría, y ellos deciden.
          -- Un aviso por persona, hora de la vuelta y cada media hora más de atraso.
          IF v_jefe OR m.aterrizo THEN
            v_sale := m.baja + make_interval(mins => m.desemb);
            v_tarde := floor(extract(epoch FROM (v_sale - v.planned_start_at)) / 60)::int;
            IF v_jefe AND NOT m.aterrizo AND v_tarde >= 15 THEN
              BEGIN
                SELECT public.short_name(pr.full_name) INTO v_nom
                  FROM public.reservations y JOIN public.auxiliar_profiles ya ON ya.id = y.auxiliar_profile_id
                  JOIN public.profiles pr ON pr.id = ya.profile_id WHERE y.id = m.rid;
                SELECT public.short_name(pp.full_name) INTO v_con
                  FROM public.driver_profiles dp JOIN public.profiles pp ON pp.id = dp.profile_id WHERE dp.id = v.driver_profile_id;
                v_sug := public.sugerir_llegada(m.rid, v_sale);   -- 0202: a qué vuelta pasarla
                PERFORM public.trip_notify(j.profile_id,
                  coalesce(v_nom, 'Alguien') || CASE WHEN v_sug IS NOT NULL THEN ' viene tarde: pásala a las ' || public.hm_bog((v_sug->>'start_at')::timestamptz) ELSE ' viene ' || v_tarde || ' min tarde' END || ' ✈️',
                  coalesce(nullif(m.flight_code, '') || ' baja', 'Baja') || ' a las ' || public.hm_bog(m.baja) || ' y su llegada sale a las ' || public.hm_bog(v.planned_start_at)
                  || coalesce(' con ' || v_con, '') || '. '
                  || CASE WHEN v_sug IS NOT NULL THEN 'Cabe en la de las ' || public.hm_bog((v_sug->>'start_at')::timestamptz) || coalesce(' con ' || (v_sug->>'driver_name'), '') || ': toca para aceptar.'
                          ELSE 'No hay otra llegada donde quepa.' END || ' No cambié nada.',
                  CASE WHEN v_sug IS NOT NULL THEN '/#/rutas?pasa=' || m.rid::text || '&a=' || (v_sug->>'ra_id') ELSE '/#/rutas' END,
                  'flt-quieta:' || j.profile_id::text || ':' || m.rid::text || ':'
                  || to_char(v.planned_start_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI') || ':' || (v_tarde / 30)::text)
                  FROM public.ops_alert_recipients_of(v.org) j;
                PERFORM public.trip_kick();
              EXCEPTION WHEN OTHERS THEN
                RAISE WARNING 'acomodar vuelo: no se pudo avisar (reserva %): %', m.rid, SQLERRM;
              END;
            END IF;
            CONTINUE;   -- se queda en su vuelta
          END IF;
          PERFORM set_config('rendio.acomodo_urgente', CASE WHEN m.baja <= v_urg_hasta THEN 'on' ELSE 'off' END, true);   -- 0175
          v_reub := public.reubicar_reserva(m.rid, m.baja + make_interval(mins => m.desemb), 'vuelo');
          PERFORM set_config('rendio.acomodo_urgente', 'off', true);   -- 0175
          PERFORM public.reub_rastro(m.rid, 'flight_delay',
            'Vuelo ' || coalesce(m.flight_code, '') || ' baja a las ' || public.hm_bog(m.baja) || ' y su vuelta salía de JMC a las '
            || public.hm_bog(v.planned_start_at) || '.',
            v_reub, 'fltauto:' || m.rid::text || ':' || to_char(m.baja AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI'), jsonb_build_object('kind', 'flight_api'));
          n_vuelos := n_vuelos + 1;
          IF v_reub->>'kind' = 'held' THEN n_frenadas := n_frenadas + 1; END IF;   -- 0144
        END LOOP;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      n_err := n_err + 1;
      RAISE WARNING 'acomodar vuelo (vuelta %): %', v.id, SQLERRM;
    END;
  END LOOP;

  -- b) Cambios de vuelo que se quedaron esperando a Coordinación: el ÚLTIMO de
  --    cada reserva, si la reserva sigue como estaba y la hora nueva no ha pasado.
  FOR cf IN
    SELECT DISTINCT ON (inc.reservation_id) inc.id, inc.reservation_id, inc.details, r.required_arrival_at, r.notes
      FROM public.incidents inc JOIN public.reservations r ON r.id = inc.reservation_id
     WHERE inc.status IN ('open', 'in_progress') AND inc.details->>'kind' = 'aux_change_flight'
       AND NOT coalesce((inc.details->>'auto')::boolean, false)
       AND r.cancelled_at IS NULL AND coalesce(r.service_level::text, 'shared') <> 'private'
     ORDER BY inc.reservation_id, inc.created_at DESC
  LOOP
    BEGIN
      v_new_when := (cf.details->>'new_when')::timestamptz;
      CONTINUE WHEN v_new_when IS NULL OR v_new_when <= p_now + interval '30 minutes';
      CONTINUE WHEN cf.required_arrival_at IS DISTINCT FROM (cf.details->>'old_when')::timestamptz;   -- alguien ya lo aplicó a mano
      v_new_flight := nullif(cf.details->>'new_flight', '');
      v_regreso := coalesce(cf.notes, '') ~* '\s*·\s*Regreso del mismo día\s*$';
      v_user := public.notes_without_flight(cf.notes);
      v_notes := CASE WHEN nullif(cf.details->>'new_reserve_place', '') IS NOT NULL THEN v_user
                      WHEN v_new_flight IS NULL THEN cf.notes
                      ELSE btrim('Vuelo ' || v_new_flight || '. ' || coalesce(v_user, '') || CASE WHEN v_regreso THEN ' · Regreso del mismo día' ELSE '' END) END;
      UPDATE public.reservations
         SET required_arrival_at = v_new_when,
             reserve_place = CASE WHEN cf.details ? 'new_reserve_place' THEN nullif(cf.details->>'new_reserve_place', '') ELSE reserve_place END,
             notes = nullif(v_notes, ''),
             flight_id = CASE WHEN nullif(cf.details->>'new_reserve_place', '') IS NOT NULL THEN NULL
                              WHEN v_new_flight IS NOT NULL AND v_new_flight IS DISTINCT FROM nullif(cf.details->>'old_flight', '') THEN NULL
                              ELSE flight_id END
       WHERE id = cf.reservation_id;
      PERFORM set_config('rendio.acomodo_urgente', CASE WHEN v_new_when <= v_urg_hasta THEN 'on' ELSE 'off' END, true);   -- 0175
      v_reub := public.reubicar_reserva(cf.reservation_id, NULL, 'cambio');
      PERFORM set_config('rendio.acomodo_urgente', 'off', true);   -- 0175
      -- 0144: frenado. La reserva ya tiene su hora nueva (la pidió ella), su
      -- eventualidad sigue ABIERTA para un jefe y la próxima pasada no la repite
      -- (ya no está como old_when).
      IF v_reub->>'kind' = 'held' THEN n_frenadas := n_frenadas + 1; CONTINUE; END IF;
      UPDATE public.incidents SET status = 'resolved', resolved_at = now(),
             resolution_notes = 'El sistema aplicó el cambio que había pedido (' || to_char(v_new_when AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI')
                                || coalesce(' · vuelo ' || v_new_flight, '') || '). ' || public.reub_nota(v_reub)
       WHERE reservation_id = cf.reservation_id AND status IN ('open', 'in_progress') AND details->>'kind' = 'aux_change_flight'
         AND NOT coalesce((details->>'auto')::boolean, false);
      -- Si quedó encima o venía de una delegada, una abierta que les suene a los jefes.
      IF coalesce((v_reub->>'tight')::boolean, false) OR coalesce((v_reub->>'was_delegated')::boolean, false) THEN
        PERFORM public.reub_rastro(cf.reservation_id, CASE WHEN v_new_when > cf.required_arrival_at THEN 'flight_delay' ELSE 'flight_advanced' END,
          'Cambió su vuelo (' || to_char(cf.required_arrival_at AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI') || ' → '
          || to_char(v_new_when AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI') || coalesce(' · vuelo ' || v_new_flight, '') || ').',
          v_reub, 'cfauto:' || cf.id::text, jsonb_build_object('kind', 'aux_change_flight_auto'));
      END IF;
      n_cambios := n_cambios + 1;
    EXCEPTION WHEN OTHERS THEN
      n_err := n_err + 1;
      RAISE WARNING 'acomodar cambio de vuelo (reserva %): %', cf.reservation_id, SQLERRM;
    END;
  END LOOP;

  -- c) «X no tiene carro» abierta (0068/0127): se reubica.
  -- 0144 · FRENO por tanda: si a la vez hay más «sin carro» de los que el sistema
  -- puede armar en media hora, eso no son pedidos tarde: es un día sin ruta (el
  -- 26-oct fueron 34). No se acomoda ninguno de esa organización y a los jefes les
  -- llega UN aviso.
  -- 0175 (17-nov-2026, Harold: «¿y si yo hubiese estado dormido?»): esa noche un
  -- Publicar borró las vueltas de cinco llegadas de las 23:00 y el freno no dejó
  -- acomodar a NINGUNA, porque la tanda contaba también 16 pedidos de MAÑANA. Ahora
  -- lo que viaja en las próximas app_settings.acomodo_urgente_horas (6) no se frena
  -- nunca: ni lo cuenta la tanda ni lo detiene el tope de vueltas nuevas
  -- (acomodo_frenado). Se acomoda primero, por hora, y a los jefes les llega UN
  -- aviso con nombres y horas. La tanda solo cuenta lo de más adelante.
  SELECT acomodo_max_nuevas INTO v_max FROM public.app_settings WHERE id = 'singleton';
  v_max := coalesce(v_max, 4);
  FOR fo IN
    SELECT ii.organization_id AS org, count(DISTINCT ii.reservation_id)::int AS n, min(r.required_arrival_at) AS primero
      FROM public.incidents ii JOIN public.reservations r ON r.id = ii.reservation_id
     WHERE ii.status IN ('open', 'in_progress') AND ii.category = 'late_booking' AND NOT coalesce((ii.details->>'auto')::boolean, false)
       AND r.cancelled_at IS NULL AND coalesce(r.service_level::text, 'shared') <> 'private' AND r.required_arrival_at > p_now + interval '30 minutes'
       AND NOT EXISTS (SELECT 1 FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
                        WHERE rs.reservation_id = r.id AND ra.status IN ('planned', 'in_progress'))
       AND r.required_arrival_at > v_urg_hasta   -- 0175: lo de las próximas horas no cuenta
       AND ii.organization_id IS NOT NULL
     GROUP BY ii.organization_id
    HAVING count(DISTINCT ii.reservation_id) > v_max
  LOOP
    v_orgs_frenadas := array_append(v_orgs_frenadas, fo.org);
    n_frenadas := n_frenadas + fo.n;
    PERFORM public.acomodo_aviso_freno(fo.org,
      'Hay ' || fo.n || ' tripulantes «sin carro» para más adelante (el primero, el ' || to_char(fo.primero AT TIME ZONE 'America/Bogota', 'DD/MM')
      || ' a las ' || public.hm_bog(fo.primero) || '). Eso parece un día sin ruta, no pedidos tarde: a esos no los acomodé. A los que viajan en las próximas '
      || coalesce(v_urg_h, 6) || ' horas sí. Revisa Rutas del día.');
  END LOOP;
  FOR lb IN
    SELECT x.* FROM (
      SELECT DISTINCT ON (ii.reservation_id) ii.id, ii.reservation_id, ii.organization_id AS org, r.required_arrival_at AS req,
             r.required_arrival_at <= v_urg_hasta AS urg,   -- 0175
             (SELECT p.full_name FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id WHERE ap.id = r.auxiliar_profile_id) AS nombre
        FROM public.incidents ii JOIN public.reservations r ON r.id = ii.reservation_id
       WHERE ii.status IN ('open', 'in_progress') AND ii.category = 'late_booking' AND NOT coalesce((ii.details->>'auto')::boolean, false)
         AND r.cancelled_at IS NULL AND coalesce(r.service_level::text, 'shared') <> 'private' AND r.required_arrival_at > p_now + interval '30 minutes'
         AND NOT EXISTS (SELECT 1 FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
                          WHERE rs.reservation_id = r.id AND ra.status IN ('planned', 'in_progress'))
         AND (r.required_arrival_at <= v_urg_hasta OR ii.organization_id IS NULL OR NOT (ii.organization_id = ANY (v_orgs_frenadas)))   -- 0144 + 0175
       ORDER BY ii.reservation_id, ii.created_at DESC) x
     ORDER BY x.req   -- 0175: primero lo más próximo
  LOOP
    BEGIN
      PERFORM set_config('rendio.acomodo_urgente', CASE WHEN lb.urg THEN 'on' ELSE 'off' END, true);   -- 0175
      v_reub := public.reubicar_reserva(lb.reservation_id, NULL, 'pedido');
      PERFORM set_config('rendio.acomodo_urgente', 'off', true);   -- 0175
      CONTINUE WHEN v_reub->>'kind' NOT IN ('joined', 'new', 'retimed');
      UPDATE public.incidents SET status = 'resolved', resolved_at = now(), resolution_notes = public.reub_nota(v_reub)
       WHERE reservation_id = lb.reservation_id AND status IN ('open', 'in_progress') AND category = 'late_booking';
      n_sin := n_sin + 1;
      -- 0175: quién se repuso de lo de las próximas horas, para el aviso a los jefes.
      IF lb.urg AND lb.org IS NOT NULL THEN
        v_rep := jsonb_set(v_rep, ARRAY[lb.org::text], coalesce(v_rep->(lb.org::text), '[]'::jsonb)
          || to_jsonb(btrim(split_part(coalesce(lb.nombre, 'Tripulante'), ' ', 1) || ' ' || split_part(coalesce(lb.nombre, ''), ' ', 2))
                      || ' (' || public.hm_bog(lb.req) || ')'));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      n_err := n_err + 1;
      RAISE WARNING 'acomodar sin carro (reserva %): %', lb.reservation_id, SQLERRM;
    END;
  END LOOP;
  PERFORM set_config('rendio.acomodo_urgente', 'off', true);   -- 0175
  -- 0175: UN aviso a los jefes por organización: a quién se repuso y que lo revisen.
  FOR ro IN SELECT je.key AS org, je.value AS quienes FROM jsonb_each(v_rep) je LOOP   -- «e» ya es una variable de la función
    PERFORM public.trip_notify(j.profile_id,
      'Repuse ' || jsonb_array_length(ro.quienes) || CASE WHEN jsonb_array_length(ro.quienes) = 1 THEN ' traslado sin vuelta 🔁' ELSE ' traslados sin vuelta 🔁' END,
      'Se habían quedado sin vuelta y viajan pronto: ' || (SELECT string_agg(tq.q, ', ') FROM jsonb_array_elements_text(ro.quienes) AS tq(q))
      || '. Ya van en una vuelta: revísalo en Asignación.', '/#/rutas',
      'acomodo-repuso:' || ro.org || ':' || to_char(p_now AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI') || ':' || j.profile_id::text)
      FROM public.ops_alert_recipients_of(ro.org::uuid) j;
  END LOOP;

  RETURN jsonb_build_object('vuelos', n_vuelos, 'cambios', n_cambios, 'sin_carro', n_sin, 'errores', n_err, 'frenadas', n_frenadas);
END;
$function$;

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
      -- 0202: el día está publicado si el jefe lo PUBLICÓ (route_published_days, 0178). Antes bastaba
      -- una vuelta suelta: el 26-dic una sola vuelta del 27 hizo sonar 25 avisos falsos en la tarde.
      AND public.dia_publicado((SELECT pp.organization_id FROM public.auxiliar_profiles aa JOIN public.profiles pp ON pp.id = aa.profile_id
                                 WHERE aa.id = res.auxiliar_profile_id), res.required_arrival_at));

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
    IF r.horas < 2 THEN v_nuevos := v_nuevos || v_id; END IF;   -- 0202: lo que es ya, suena ya
    v_nuevas := v_nuevas + 1;
  END LOOP;
  -- 0150: una sola notificación por jefe con todos los de esta pasada (antes, una
  -- por persona: 6 seguidos × 3 jefes = 18 el 26-oct a las 10:25 p. m.).
  -- 0202: las demás, solo si en la pasada siguiente siguen sin carro.
  v_nuevos := v_nuevos || ARRAY(SELECT i.id FROM public.incidents i
     WHERE i.category = 'late_booking' AND i.source = 'system' AND i.resolved_at IS NULL AND i.notified_at IS NULL
       AND NOT coalesce((i.details->>'auto')::boolean, false) AND i.reservation_id = ANY (v_sin_carro)
       AND i.created_at BETWEEN now() - interval '3 hours' AND now() - c_espera AND NOT (i.id = ANY (v_nuevos)));
  IF array_length(v_nuevos, 1) > 0 THEN
    PERFORM public.late_bookings_alert(v_nuevos);
  END IF;

  -- (d) CIERRA sola: ya la acomodaron, la cancelaron, o el servicio ya pasó.
  -- 0146: en una llegada «ya pasó» = 60 min después de que bajó su vuelo, o ya
  -- está en un carro o entregada.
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
           AND (coalesce(res.status_a2h::text, '') IN ('picked_up', 'en_route_home', 'delivered', 'cancelled')
                OR public.hora_que_importa(res.id) + c_gracia <= now()))
       OR EXISTS (SELECT 1 FROM public.route_stops rs WHERE rs.reservation_id = res.id)
     );

  RETURN v_nuevas;
END;
$function$;

CREATE OR REPLACE FUNCTION public.acomodo_aviso_freno(p_org uuid, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- 0202: una vez al día por motivo (el texto sin sus números), no cada media hora.
  v_media text := to_char(now() AT TIME ZONE 'America/Bogota', 'YYYYMMDD') || ':' || left(md5(left(regexp_replace(coalesce(p_body, ''), '[0-9]+', '', 'g'), 24)), 8);
BEGIN
  PERFORM public.trip_notify(j.profile_id, 'Frené el acomodo automático ⚠️', p_body, '/#/rutas',
                             'acomodo-freno:' || p_org::text || ':' || v_media || ':' || j.profile_id::text)
    FROM public.ops_alert_recipients_of(p_org) j;
END;
$function$;

CREATE OR REPLACE FUNCTION public.flight_delay_alerts(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  f       record;
  v_hoy   date := (p_now AT TIME ZONE 'America/Bogota')::date;
  v_best  timestamptz;
  v_pick  timestamptz;
  v_kind  text;
  v_title text;
  v_body  text;
  v_cuan  text;
  v_n     integer;
  v_total integer := 0;
BEGIN
  IF NOT coalesce((SELECT a.flight_api_enabled FROM public.app_settings a WHERE a.id = 'singleton'), false) THEN
    RETURN 0;
  END IF;

  FOR f IN
    SELECT fs.*
      FROM public.flight_statuses fs
     WHERE fs.direction = 'airport_to_home'
       AND fs.flight_date BETWEEN v_hoy - 1 AND v_hoy + 1
       AND fs.status <> 'unknown'
       AND (
             (fs.status IN ('cancelled', 'diverted') AND fs.alerted_status IS DISTINCT FROM fs.status)
          OR (fs.status NOT IN ('cancelled', 'diverted') AND fs.delay_min IS NOT NULL
              AND abs(fs.delay_min - coalesce(fs.alerted_delay_min, 0)) >= 15)
           )
       AND coalesce(fs.actual_at, fs.estimated_at, fs.sched_at, p_now) >= p_now - interval '3 hours'
     FOR UPDATE
  LOOP
    -- ¿Alguien viene en ese vuelo todavía? Una reserva activa o un vuelo pegado
    -- del plan del jefe (0122). Sin ninguno de los dos no hay a quién avisar.
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM public.reservations r
        JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
        JOIN public.profiles pa ON pa.id = ap.profile_id
       WHERE pa.organization_id = f.organization_id
         AND r.flight_code = f.flight_code
         AND r.direction = 'airport_to_home'
         AND r.cancelled_at IS NULL
         AND coalesce(r.status_a2h::text, '') NOT IN ('delivered', 'cancelled')
         AND (r.required_arrival_at AT TIME ZONE 'America/Bogota')::date = f.flight_date)
      AND NOT EXISTS (
      SELECT 1 FROM public.flight_watches w
       WHERE w.organization_id = f.organization_id
         AND w.flight_code = f.flight_code
         AND w.flight_date = f.flight_date);

    v_best := coalesce(f.actual_at, f.estimated_at, f.sched_at);
    IF f.status = 'cancelled' THEN
      v_kind  := 'cancelled';
      v_title := 'Vuelo cancelado';
      v_body  := 'Vuelo ' || f.flight_code
                 || coalesce(' de las ' || to_char(f.sched_at AT TIME ZONE 'America/Bogota', 'HH24:MI'), '')
                 || ' aparece cancelado. Confirma con el tripulante antes de mover el carro.';
    ELSIF f.status = 'diverted' THEN
      v_kind  := 'diverted';
      v_title := 'Vuelo desviado';
      v_body  := 'Vuelo ' || f.flight_code
                 || ' fue desviado: no va a aterrizar en JMC a la hora prevista. Confirma con el tripulante.';
    ELSE
      v_kind := 'delay:' || f.delay_min;
      v_pick := v_best + make_interval(mins => public.flight_deplane_min(f.flight_code));
      v_cuan := CASE WHEN f.delay_min > 0 THEN f.delay_min || ' min tarde'
                     WHEN f.delay_min < 0 THEN (-f.delay_min) || ' min antes'
                     ELSE 'a tiempo' END;
      v_title := CASE WHEN f.delay_min > 0 THEN 'Vuelo retrasado'
                      WHEN f.delay_min < 0 THEN 'Vuelo adelantado'
                      ELSE 'Vuelo a tiempo' END;
      v_body := 'Vuelo ' || f.flight_code
                || CASE WHEN f.status = 'landed' THEN ' aterrizó ' ELSE ' aterriza ' END
                || to_char(v_best AT TIME ZONE 'America/Bogota', 'HH24:MI')
                || ' (' || v_cuan || '). Recogida sugerida '
                || to_char(v_pick AT TIME ZONE 'America/Bogota', 'HH24:MI');
    END IF;

    -- Jefes de ESA organización (regla de 0066 aplicada dentro de la organización)
    -- → la pantalla Vuelos; conductor de cada ruta publicada donde va alguien de
    -- ese vuelo → su ruta. Un vuelo solo pegado no tiene conductor.
    INSERT INTO public.notification_outbox (profile_id, title, body, url, dedupe_key)
    SELECT d.pid, v_title, v_body, d.url,
           'flt:' || f.id::text || ':' || v_kind || ':' || d.pid::text
      FROM (
        SELECT adm.id AS pid, '/#/vuelos' AS url
          FROM public.profiles adm
         WHERE adm.organization_id = f.organization_id
           AND (v_kind IN ('cancelled', 'diverted')   -- 0202: los minutos los ve en Vuelos, sin que le suene
                OR NOT coalesce(public.despacho_encendido(), false)
                OR EXISTS (SELECT 1 FROM public.reservations r2
                             JOIN public.route_stops rs2 ON rs2.reservation_id = r2.id AND rs2.status = 'pending'
                             JOIN public.route_assignments ra2 ON ra2.id = rs2.route_assignment_id AND ra2.status = 'planned'
                            WHERE r2.flight_code = f.flight_code AND r2.direction = 'airport_to_home' AND r2.cancelled_at IS NULL
                              AND (r2.required_arrival_at AT TIME ZONE 'America/Bogota')::date = f.flight_date
                              AND ra2.organization_id = f.organization_id AND ra2.planned_start_at < p_now - interval '1 hour'))
           AND adm.role = 'admin' AND adm.deleted_at IS NULL
           AND adm.is_active IS DISTINCT FROM false
           AND (adm.receives_ops_alerts OR NOT EXISTS (
                 SELECT 1 FROM public.profiles m
                  WHERE m.organization_id = f.organization_id
                    AND m.role = 'admin' AND m.deleted_at IS NULL
                    AND m.is_active IS DISTINCT FROM false AND m.receives_ops_alerts))
        UNION
        SELECT dp.profile_id, '/'
          FROM public.reservations r
          JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
          JOIN public.profiles pa          ON pa.id = ap.profile_id
          JOIN public.route_stops rs       ON rs.reservation_id = r.id
          JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
          JOIN public.driver_profiles dp   ON dp.id = ra.driver_profile_id
         WHERE pa.organization_id = f.organization_id
           AND r.flight_code = f.flight_code
           AND r.direction = 'airport_to_home'
           AND r.cancelled_at IS NULL
           AND coalesce(r.status_a2h::text, '') NOT IN ('delivered', 'cancelled')
           AND (r.required_arrival_at AT TIME ZONE 'America/Bogota')::date = f.flight_date
           AND ra.status IN ('planned', 'in_progress')
           AND rs.status <> 'no_show'
      ) d
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;

    UPDATE public.flight_statuses
       SET alerted_delay_min = CASE WHEN f.status IN ('cancelled', 'diverted') THEN alerted_delay_min ELSE f.delay_min END,
           alerted_status    = f.status,
           alerted_at        = p_now
     WHERE id = f.id;
  END LOOP;

  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handover_alerts(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead int := coalesce((SELECT handover_lead_min FROM public.app_settings WHERE id = 'singleton'), 120);
  v_late int := coalesce((SELECT handover_late_min FROM public.app_settings WHERE id = 'singleton'), 15);
  v_day  date := public.handover_op_day(p_now);
  v_n    int := 0;
  v_hm   text;
  v_to   text;
  v_from text;
  g      record;
  e      record;
  j      record;
BEGIN
  FOR g IN SELECT o.id FROM public.organizations o LOOP
    FOR e IN SELECT x.* FROM unnest(ARRAY[v_day - 1, v_day]) d(dia)
             CROSS JOIN LATERAL public.handover_effective(g.id, d.dia) x LOOP
      CONTINUE WHEN e.sigue OR e.delivered_at IS NOT NULL;
      v_hm := public.hm12_bog((extract(hour FROM e.due_at AT TIME ZONE 'America/Bogota') * 60 + extract(minute FROM e.due_at AT TIME ZONE 'America/Bogota'))::int);
      SELECT public.short_name(full_name) INTO v_to FROM public.profiles WHERE id = e.to_profile;
      v_to := coalesce(v_to, e.to_text);
      -- Al que entrega, cuando se abre la ventana (y ya se sabe a quién).
      IF v_to IS NOT NULL AND p_now >= e.due_at - make_interval(mins => v_lead) AND p_now < e.due_at THEN
        IF public.trip_notify(e.from_profile,
             CASE WHEN e.to_profile IS NOT NULL THEN '🔑 Hoy entregas el carro a ' || v_to ELSE '🔑 Hoy dejas el carro: ' || v_to END,
             'A las ' || v_hm || coalesce(' · ' || e.car_label, '') || '. Cuando se lo entregues, toca «Entregado» en Inicio.',
             '/#/', 'entrega:' || g.id::text || ':' || e.op_day::text || ':' || e.band || ':' || e.from_profile::text) THEN
          v_n := v_n + 1;
        END IF;
      END IF;
      -- A los jefes, si pasó la hora + v_late y nadie marcó. Solo si ya se sabía a
      -- quién: sin destinatario (el plan siguiente sin publicar) el conductor no tenía
      -- a quién entregar, y eso ya se ve en Asignación («Sin definir»).
      IF v_to IS NOT NULL AND p_now >= e.due_at + make_interval(mins => v_late) AND p_now <= e.due_at + interval '3 hours' THEN
        -- 0202: casi siempre es que se le olvidó marcar. Se le recuerda a él; al jefe, una hora después.
        IF public.trip_notify(e.from_profile, '🔑 ¿Ya entregaste el carro?',
             'La entrega de las ' || v_hm || ' a ' || v_to || ' sigue sin marcar. Si ya lo entregaste, toca «Entregado» en Inicio.',
             '/#/', 'entrega-recuerda:' || g.id::text || ':' || e.op_day::text || ':' || e.band || ':' || e.from_profile::text) THEN
          v_n := v_n + 1;
        END IF;
        CONTINUE WHEN p_now < e.due_at + make_interval(mins => v_late + 60);
        SELECT public.short_name(full_name) INTO v_from FROM public.profiles WHERE id = e.from_profile;
        FOR j IN SELECT * FROM public.ops_alert_recipients_of(g.id) LOOP
          IF public.trip_notify(j.profile_id, '⚠️ ' || coalesce(v_from, 'Un conductor') || ' no ha marcado la entrega del carro',
               'La entrega de las ' || v_hm || coalesce(' (' || e.car_label || ')', '') || ' a ' || coalesce(v_to, 'quien sigue') || ' sigue sin «Entregado».',
               '/#/operacion', 'entrega-tarde:' || g.id::text || ':' || e.op_day::text || ':' || e.band || ':' || e.from_profile::text || ':' || j.profile_id::text) THEN
            v_n := v_n + 1;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;
  IF v_n > 0 THEN PERFORM public.trip_kick(); END IF;
  RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION public.tg_reservations_acomodar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v jsonb;
BEGIN
  IF coalesce(current_setting('rendio.no_acomodar', true), '') = 'on' THEN RETURN NULL; END IF;
  IF NEW.cancelled_at IS NOT NULL OR coalesce(NEW.service_level::text, 'shared') = 'private'
     OR NEW.required_arrival_at <= now() + interval '30 minutes' THEN RETURN NULL; END IF;
  -- Ya va en una vuelta publicada (la metió quien la creó): nada que hacer.
  IF EXISTS (SELECT 1 FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
              WHERE rs.reservation_id = NEW.id AND ra.status IN ('planned', 'in_progress')) THEN RETURN NULL; END IF;
  BEGIN
    v := public.reubicar_reserva(NEW.id, NULL, 'pedido');
    IF v->>'kind' IN ('joined', 'new', 'retimed') THEN
      PERFORM public.reub_rastro(NEW.id, 'late_booking',
        'Pidió su traslado (' || CASE WHEN NEW.direction = 'airport_to_home' THEN 'llegada' ELSE 'salida' END || ' '
        || to_char(NEW.required_arrival_at AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI') || ') con el día ya publicado.',
        v, 'lateauto:' || NEW.id::text, jsonb_build_object('kind', 'late_booking_auto'));
      -- 0202 (Harold, 26-dic: «los avisos importantes son cuando la gente agenda tarde»). Si lo creó un
      -- jefe, él ya lo sabe: no le suena a nadie.
      -- En su propio bloque: si el aviso falla, la vuelta que se le armó se queda.
      BEGIN
       IF NOT EXISTS (SELECT 1 FROM public.profiles yo WHERE yo.id = auth.uid() AND yo.role = 'admin') THEN
        PERFORM public.trip_notify(j.profile_id,
          'Pidió tarde: ' || public.short_name(pr.full_name) || ' · ' || CASE WHEN NEW.direction = 'airport_to_home' THEN 'llegada ' ELSE 'salida ' END || public.hm_bog(NEW.required_arrival_at),
          CASE WHEN v->>'driver_name' IS NOT NULL
               THEN 'Ya quedó con ' || public.short_name(v->>'driver_name') || ', vuelta de las ' || public.hm_bog((v->>'start_at')::timestamptz) || '. No tienes que hacer nada.'
               WHEN NEW.direction = 'airport_to_home' THEN 'Ya tiene vuelta a las ' || public.hm_bog((v->>'start_at')::timestamptz) || '. El conductor se le pone cuando esté por llegar.'
               ELSE 'Le armé vuelta a las ' || public.hm_bog((v->>'pickup_at')::timestamptz) || ' y falta ponerle conductor.' END,
          '/#/rutas', 'pidiotarde:' || NEW.id::text || ':' || j.profile_id::text)
          FROM public.auxiliar_profiles ap JOIN public.profiles pr ON pr.id = ap.profile_id
          CROSS JOIN LATERAL public.ops_alert_recipients_of(pr.organization_id) j
         WHERE ap.id = NEW.auxiliar_profile_id;
       END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'aviso de pidió tarde (%): %', NEW.id, SQLERRM;
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'acomodar al pedir (%): %', NEW.id, SQLERRM;   -- el pedido se guarda igual
  END;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.flight_status_targets(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 45)
 RETURNS TABLE(organization_id uuid, flight_code text, flight_date date, direction trip_direction, ref_at timestamp with time zone, reservations integer, last_fetched_at timestamp with time zone, last_status text, mode text, provider_ref text, departed_at timestamp with time zone, estimated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH cfg AS (
    SELECT coalesce((SELECT a.flight_api_enabled FROM public.app_settings a WHERE a.id = 'singleton'), false) AS enabled,
           (p_now AT TIME ZONE 'America/Bogota')::date AS hoy
  ),
  src AS (
    SELECT pa.organization_id, r.flight_code,
           (r.required_arrival_at AT TIME ZONE 'America/Bogota')::date AS dia,
           r.required_arrival_at AS t, 1 AS es_reserva
      FROM public.reservations r
      JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
      JOIN public.profiles pa          ON pa.id = ap.profile_id
      CROSS JOIN cfg
     WHERE cfg.enabled
       AND r.direction = 'airport_to_home'
       AND r.cancelled_at IS NULL
       AND coalesce(r.ground_ops, false) = false
       AND coalesce(r.status_a2h::text, '') NOT IN
           ('landed', 'disembarking', 'picked_up', 'en_route_home', 'delivered', 'cancelled')
       AND r.flight_code ~ '^[A-Z]{1,3}[0-9]{2,5}$'
       AND (r.required_arrival_at AT TIME ZONE 'America/Bogota')::date BETWEEN cfg.hoy - 1 AND cfg.hoy + 1
       AND r.required_arrival_at <= p_now + interval '120 minutes'
       AND r.required_arrival_at >= p_now - interval '6 hours'
    UNION ALL
    -- Los pegados del plan del jefe (0122): misma ventana.
    SELECT w.organization_id, w.flight_code, w.flight_date, w.sched_at, 0
      FROM public.flight_watches w
      CROSS JOIN cfg
     WHERE cfg.enabled
       AND w.flight_code ~ '^[A-Z]{1,3}[0-9]{2,5}$'
       AND w.flight_date BETWEEN cfg.hoy - 1 AND cfg.hoy + 1
       AND w.sched_at <= p_now + interval '120 minutes'
       AND w.sched_at >= p_now - interval '6 hours'
  ),
  grp AS (
    SELECT src.organization_id, src.flight_code, src.dia,
           min(src.t) AS ref_at, sum(src.es_reserva)::integer AS n
      FROM src
     GROUP BY src.organization_id, src.flight_code, src.dia
  ),
  st AS (
    SELECT g.organization_id, g.flight_code, g.dia, g.ref_at, g.n,
           fs.fetched_at, fs.status, fs.provider_ref, fs.departed_at, fs.estimated_at,
           CASE WHEN fs.departed_at IS NULL THEN 'summary'
                WHEN fs.estimated_at IS NOT NULL AND fs.estimated_at <= p_now + interval '5 minutes' THEN 'summary'
                ELSE 'live' END AS mode
      FROM grp g
      LEFT JOIN public.flight_statuses fs
             ON fs.organization_id = g.organization_id AND fs.flight_code = g.flight_code
            AND fs.flight_date = g.dia AND fs.direction = 'airport_to_home'
  )
  SELECT st.organization_id, st.flight_code, st.dia, 'airport_to_home'::public.trip_direction,
         st.ref_at, st.n, st.fetched_at, st.status,
         st.mode, st.provider_ref, st.departed_at, st.estimated_at
    FROM st
   WHERE coalesce(st.status, '') NOT IN ('landed', 'cancelled', 'diverted')
     AND (
           (st.departed_at IS NULL AND st.ref_at >= p_now - interval '180 minutes')
        OR (st.departed_at IS NOT NULL AND coalesce(st.estimated_at, st.ref_at) >= p_now - interval '120 minutes')
         )
     AND (st.fetched_at IS NULL OR st.fetched_at <= p_now - CASE
           WHEN st.departed_at IS NULL AND st.ref_at BETWEEN p_now - interval '60 minutes' AND p_now + interval '75 minutes' THEN interval '4 minutes'   -- 0202
           WHEN st.departed_at IS NULL AND st.ref_at >= p_now - interval '60 minutes' THEN interval '12 minutes'
           WHEN st.departed_at IS NULL THEN interval '27 minutes'
           WHEN st.mode = 'summary' THEN interval '4 minutes'   -- 0202
           WHEN st.estimated_at IS NULL THEN interval '14 minutes'
           WHEN st.estimated_at <= p_now + interval '60 minutes' THEN interval '14 minutes'
           ELSE interval '57 minutes' END)
   ORDER BY coalesce(st.estimated_at, st.ref_at), st.flight_code
   LIMIT greatest(coalesce(p_limit, 45), 0);
$function$;

-- Flightradar: el reloj pasa cada 5 min; a quién le toca lo decide flight_status_targets.
DO $cron$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('poll-flight-status', '*/5 * * * *', $job$SELECT public.poll_flight_status();$job$);
  END IF;
END $cron$;
