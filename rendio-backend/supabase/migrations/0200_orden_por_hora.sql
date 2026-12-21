-- =============================================================================
-- 0200 · «Cambiar hora» de una salida: el orden es el de las horas, y avisa si alguien llega tarde
-- =============================================================================
-- 21-dic-2026. Una ruta que armó el sistema (Alejandra, Javier y Lina; presentaciones
-- 17:00, 17:02 y 16:50) quedó a las 13:00:48 con las horas que un jefe guardó en «Cambiar
-- hora»: 16:00, 16:15 y 16:30, «Deben estar» 17:05. El sistema la había dejado bien
-- (15:45, 16:00 y 16:15; llegada a JMC 16:39 para presentarse a las 16:50). Con las horas del
-- jefe la última casa llegaba hacia las 16:54: Lina, 4 minutos después de presentarse.
-- La pantalla lo aceptó sin decir nada, y no hay cómo cambiar el ORDEN de recogida: «Cambiar
-- hora» cambiaba la hora de cada quien y dejaba stop_order igual, y el tablero y la app del
-- conductor leen por stop_order.
--
-- QUÉ CAMBIA (solo admin_manual_route_set_times, misma firma, mismos permisos)
--   1. En una SALIDA (home_to_airport), si el jefe cambió alguna hora de parada y el orden
--      por hora ya no es el guardado, las paradas se renumeran por hora de recogida
--      (empate: el orden que tenían; sin hora, al final). Es la regla que admin_pasar_reserva
--      ya aplica (0171). Así cambiar el orden = cambiar las horas. Si el orden ya coincide,
--      o solo cambió el «Deben estar», no se toca ninguna parada.
--   2. La respuesta conserva todo lo que ya devolvía y, en una salida, agrega:
--        orden  : [{stop_id, stop_order}] en el orden resultante
--        llegada: última recogida + servicio + trayecto de esa casa a JMC (reub_leg)
--        tarde  : [{stop_id, nombre, presentacion, llegada, holgura_min}] de quien se presente
--                 antes de llegada + colchón (route_airport_buffer_min). holgura_min =
--                 presentación − llegada en minutos (negativa = llega después de presentarse).
--   3. Nada bloquea el guardado: el aviso es para que el jefe decida. Si la cuenta falla,
--      se guarda igual y llegada/tarde salen vacíos.
--   Una llegada (airport_to_home) se comporta exactamente como antes (misma respuesta).
--
-- NO TOCA reubicar_reserva ni acomodar_eventualidades: el plan del sistema era correcto.
-- reub_leg sigue cerrada a la app (REVOKE de 0135): la llama esta función, que es SECURITY
-- DEFINER y corre con el dueño; no se cambian permisos.
--
-- Parte de la definición VIVA de producción del 21-dic-2026 (md5 de prosrc
-- c30655c80e93908dbbc0af5c3e913c74 = el cuerpo de 0171) con los cambios marcados «0200»;
-- la genera scripts/_gen-0200.py. Lo próximo que la toque copia DESDE AQUÍ.
-- Para devolverlo: down_migrations/0200_orden_por_hora.down.sql.

BEGIN;

-- Guardia: solo se reemplaza la función que se espera (la de 0171) o ya la de 0200.
-- (md5 sin los \r, por si la migración 0171 se aplicó con saltos de línea de Windows.)
DO $guard$
DECLARE
  v_n int;
  v_src text;
BEGIN
  SELECT count(*), max(p.prosrc) INTO v_n, v_src
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'admin_manual_route_set_times';
  IF v_n <> 1 THEN
    RAISE EXCEPTION '0200: se esperaba una sola public.admin_manual_route_set_times y hay %', v_n;
  END IF;
  IF position('0200' in v_src) > 0 THEN RETURN; END IF;   -- ya trae el cambio (segunda vez)
  IF md5(replace(v_src, E'\r', '')) <> 'c30655c80e93908dbbc0af5c3e913c74' THEN
    RAISE EXCEPTION '0200: public.admin_manual_route_set_times cambió desde el 21-dic-2026 (md5 %, se esperaba c30655c80e93908dbbc0af5c3e913c74). Rehacer el cambio sobre la versión de ahora.',
      md5(replace(v_src, E'\r', ''));
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.admin_manual_route_set_times(p_route uuid, p_stops jsonb DEFAULT '[]'::jsonb, p_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_deadline timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org      uuid := public.current_user_org();
  ra         public.route_assignments;
  s          jsonb;
  v_sid      uuid;
  v_at       timestamptz;
  v_ok       int;
  v_antes    timestamptz;     -- la hora de la vuelta antes del cambio
  v_previas  jsonb;           -- { stop_id: hora } antes del cambio
  v_dead0    timestamptz;
  v_dead     timestamptz;
  v_start    timestamptz;
  v_ultima   timestamptz;
  v_cambio   boolean := false;
  v_sello    text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS');
  v_n        int := 0;
  v_drv      uuid;
  v_donde    text;
  c          record;
  -- 0200
  v_reordenada boolean := false;
  v_orden      jsonb := '[]'::jsonb;   -- las paradas en el orden que quedaron
  v_llegada    timestamptz;            -- llegada estimada a JMC
  v_tarde      jsonb := '[]'::jsonb;   -- quien se presenta antes de llegada + colchon
  v_srv        int;
  v_buf        int;
  v_ap_lat     double precision;
  v_ap_lng     double precision;
  v_ult        record;
BEGIN
  IF v_org IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un jefe cambia la hora de una vuelta' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route FOR UPDATE;
  IF ra.id IS NULL OR NOT ra.pool OR ra.organization_id IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'Esa vuelta no es de la ruta de Julián' USING ERRCODE = 'P0002';
  END IF;
  IF ra.status NOT IN ('draft', 'planned')
     OR EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.status <> 'pending') THEN
    RAISE EXCEPTION 'Esa vuelta ya arrancó: ya no se le cambia la hora' USING ERRCODE = 'P0001';
  END IF;
  IF p_stops IS NULL OR jsonb_typeof(p_stops) <> 'array' THEN p_stops := '[]'::jsonb; END IF;

  -- Lo de antes, para avisar solo a quien le cambió algo.
  SELECT coalesce(jsonb_object_agg(rs.id::text, rs.estimated_arrival_at), '{}'::jsonb) INTO v_previas
    FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id;
  v_antes := ra.planned_start_at;
  v_dead0 := ra.deadline_at;

  IF ra.direction = 'home_to_airport' THEN
    FOR s IN SELECT * FROM jsonb_array_elements(p_stops) LOOP
      v_sid := nullif(s->>'stop_id', '')::uuid;
      v_at := nullif(s->>'at', '')::timestamptz;
      IF v_sid IS NULL OR v_at IS NULL THEN
        RAISE EXCEPTION 'Falta la hora de una parada' USING ERRCODE = '22023';
      END IF;
      UPDATE public.route_stops SET estimated_arrival_at = v_at WHERE id = v_sid AND route_assignment_id = ra.id;
      GET DIAGNOSTICS v_ok = ROW_COUNT;
      IF v_ok = 0 THEN RAISE EXCEPTION 'Esa parada no es de esta vuelta' USING ERRCODE = 'P0002'; END IF;
    END LOOP;
    SELECT min(rs.estimated_arrival_at), max(rs.estimated_arrival_at) INTO v_start, v_ultima
      FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id;
    v_start := coalesce(v_start, ra.planned_start_at);
    v_dead := coalesce(p_deadline, ra.deadline_at);
    IF v_dead IS NOT NULL AND v_ultima IS NOT NULL AND v_dead < v_ultima THEN
      RAISE EXCEPTION '«Deben estar» (%) queda antes de la última recogida (%)', public.hm_bog(v_dead), public.hm_bog(v_ultima)
        USING ERRCODE = '22023';
    END IF;
  ELSE
    IF p_start IS NULL THEN RAISE EXCEPTION 'Falta la hora de salida' USING ERRCODE = '22023'; END IF;
    v_start := p_start;
    v_dead := ra.deadline_at;
  END IF;

  v_cambio := v_start IS DISTINCT FROM v_antes OR v_dead IS DISTINCT FROM v_dead0
    OR EXISTS (SELECT 1 FROM public.route_stops rs
                WHERE rs.route_assignment_id = ra.id AND rs.estimated_arrival_at IS DISTINCT FROM (v_previas->>rs.id::text)::timestamptz);
  IF NOT v_cambio THEN
    RETURN jsonb_build_object('id', ra.id, 'unchanged', true, 'start', ra.planned_start_at, 'notified', 0);
  END IF;

  -- 0200: en una salida el orden de recogida ES el de las horas (la misma regla de
  -- admin_pasar_reserva, 0171: «el orden es el de las horas de recogida»). Si el jefe
  -- cambio alguna hora y el orden por hora ya no coincide con el guardado, se renumera
  -- (empate: el orden que tenian; sin hora, al final). Si el orden coincide, o solo
  -- cambio el «Deben estar», no se toca ninguna parada. UNIQUE (vuelta, stop_order) no
  -- es diferible: primero se corren 1000 y luego se numera 1..n.
  IF ra.direction = 'home_to_airport'
     AND EXISTS (SELECT 1 FROM public.route_stops rs
                  WHERE rs.route_assignment_id = ra.id
                    AND rs.estimated_arrival_at IS DISTINCT FROM (v_previas->>rs.id::text)::timestamptz)
     AND EXISTS (SELECT 1 FROM (
                   SELECT row_number() OVER (ORDER BY rs.stop_order) AS k0,
                          row_number() OVER (ORDER BY rs.estimated_arrival_at NULLS LAST, rs.stop_order) AS k1
                     FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id) o
                  WHERE o.k0 <> o.k1) THEN
    UPDATE public.route_stops SET stop_order = stop_order + 1000 WHERE route_assignment_id = ra.id;
    UPDATE public.route_stops t SET stop_order = n.k
      FROM (SELECT id, row_number() OVER (ORDER BY estimated_arrival_at NULLS LAST, stop_order) AS k
              FROM public.route_stops WHERE route_assignment_id = ra.id) n
     WHERE t.id = n.id;
    v_reordenada := true;
  END IF;

  UPDATE public.route_assignments SET planned_start_at = v_start, deadline_at = v_dead, updated_at = now() WHERE id = ra.id;
  PERFORM public.sync_calculated_pickup(rs.reservation_id) FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id;

  -- 0200: lo que el jefe necesita ver al guardar. Solo informa: nada de esto frena el guardado.
  IF ra.direction = 'home_to_airport' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('stop_id', rs.id, 'stop_order', rs.stop_order) ORDER BY rs.stop_order), '[]'::jsonb)
      INTO v_orden FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id;
    BEGIN
      -- llegada = ultima recogida + servicio + trayecto de esa casa a JMC (reub_leg, la
      -- misma cuenta del acomodo; es interna: la llama esta funcion, que es del dueño).
      SELECT coalesce(a.route_service_min, 3), coalesce(a.route_airport_buffer_min, 10)
        INTO v_srv, v_buf FROM public.app_settings a WHERE a.id = 'singleton';
      v_srv := coalesce(v_srv, 3); v_buf := coalesce(v_buf, 10);
      SELECT ap.latitude, ap.longitude INTO v_ap_lat, v_ap_lng
        FROM public.airports ap WHERE ap.organization_id = v_org ORDER BY ap.created_at LIMIT 1;
      v_ap_lat := coalesce(v_ap_lat, 6.1715); v_ap_lng := coalesce(v_ap_lng, -75.4270);
      SELECT rs.estimated_arrival_at AS eta, coalesce(res.residence_id, rs.guest_residence_id) AS rid,
             coalesce(res.pickup_latitude, rs.guest_lat) AS lat, coalesce(res.pickup_longitude, rs.guest_lng) AS lng
        INTO v_ult
        FROM public.route_stops rs LEFT JOIN public.reservations res ON res.id = rs.reservation_id
       WHERE rs.route_assignment_id = ra.id AND rs.estimated_arrival_at IS NOT NULL
         AND (res.id IS NULL OR res.cancelled_at IS NULL)
       ORDER BY rs.estimated_arrival_at DESC, rs.stop_order DESC LIMIT 1;
      IF FOUND THEN
        v_llegada := v_ult.eta + make_interval(mins => ceil(v_srv + public.reub_leg(v_ult.rid, v_ult.lat, v_ult.lng, false,
                                                                                   NULL::uuid, v_ap_lat, v_ap_lng, true))::int);
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'stop_id', rs.id,
                 'nombre', split_part(btrim(pr.full_name), ' ', 1),
                 'presentacion', res.required_arrival_at,
                 'llegada', v_llegada,
                 'holgura_min', round(extract(epoch FROM (res.required_arrival_at - v_llegada)) / 60)::int)
               ORDER BY res.required_arrival_at - v_llegada, rs.stop_order), '[]'::jsonb)
          INTO v_tarde
          FROM public.route_stops rs
          JOIN public.reservations res ON res.id = rs.reservation_id AND res.cancelled_at IS NULL
          JOIN public.auxiliar_profiles ax ON ax.id = res.auxiliar_profile_id
          JOIN public.profiles pr ON pr.id = ax.profile_id
         WHERE rs.route_assignment_id = ra.id
           AND res.required_arrival_at < v_llegada + make_interval(mins => v_buf);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_llegada := NULL; v_tarde := '[]'::jsonb;
      RAISE WARNING 'cambiar hora (vuelta %): no se pudo calcular la llegada: %', ra.id, SQLERRM;
    END;
  END IF;

  -- Los tripulantes a los que les cambió la hora (o el «Deben estar», que va en el aviso).
  FOR c IN
    SELECT r.id, ap.profile_id AS crew, rs.estimated_arrival_at AS at, r.reserve_place,
           (v_previas->>rs.id::text)::timestamptz IS DISTINCT FROM rs.estimated_arrival_at AS movida
      FROM public.route_stops rs
      JOIN public.reservations r ON r.id = rs.reservation_id
      JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
     WHERE rs.route_assignment_id = ra.id AND r.cancelled_at IS NULL
  LOOP
    IF ra.direction = 'home_to_airport' THEN
      CONTINUE WHEN NOT c.movida AND v_dead IS NOT DISTINCT FROM v_dead0;
      IF public.trip_notify(c.crew, 'Cambió tu hora de recogida 🕒',
           'Ahora te recogemos a las ' || public.hm_bog(c.at)
             || CASE WHEN v_dead IS NOT NULL THEN ' para estar en JMC a las ' || public.hm_bog(v_dead) ELSE '' END || '.',
           '/#/viaje?r=' || c.id::text, 'manualhora:' || ra.id::text || ':' || c.id::text || ':' || v_sello) THEN
        v_n := v_n + 1;
      END IF;
    ELSE
      CONTINUE WHEN v_start IS NOT DISTINCT FROM v_antes;
      -- 0121: de reserva en un hotel o en el aeropuerto; si no, viene en un vuelo.
      v_donde := public.lugar_del_regreso(c.id);   -- 0147: también el personal de tierra
      -- 0171: a quien llega en un vuelo ya no se le dice la hora de salida de JMC:
      -- correrla no es noticia para él.
      CONTINUE WHEN v_donde IS NULL;
      IF public.trip_notify(c.crew, 'Cambió la hora de tu regreso 🕒',
           CASE WHEN v_donde IS NOT NULL THEN 'Te recogemos ' || v_donde || ' hacia las ' || public.hm_bog(v_start) || '.'
                ELSE 'Cuando aterrices te esperamos en JMC (sale hacia las ' || public.hm_bog(v_start) || ').' END,
           '/#/viaje?r=' || c.id::text, 'manualhora:' || ra.id::text || ':' || c.id::text || ':' || v_sello) THEN
        v_n := v_n + 1;
      END IF;
    END IF;
  END LOOP;

  -- El conductor que la tomó (la delegada no tiene: la hace alguien de afuera).
  SELECT dp.profile_id INTO v_drv FROM public.driver_profiles dp WHERE dp.id = ra.driver_profile_id;
  IF v_drv IS NOT NULL AND v_start IS DISTINCT FROM v_antes THEN
    PERFORM public.trip_notify(v_drv, 'Cambió la hora de una vuelta que tomaste 🕒',
      CASE WHEN ra.direction = 'home_to_airport' THEN 'La salida' ELSE 'La llegada' END
        || ' de las ' || public.hm_bog(v_antes) || ' ahora es a las ' || public.hm_bog(v_start) || '. Revísala en Ruta.',
      '/#/ruta', 'manualhora:' || ra.id::text || ':drv:' || v_drv::text || ':' || v_sello);
  ELSIF v_drv IS NOT NULL THEN
    PERFORM public.trip_notify(v_drv, 'Cambió una vuelta que tomaste 🕒',
      'Julián cambió las horas de la ' || CASE WHEN ra.direction = 'home_to_airport' THEN 'salida' ELSE 'llegada' END
        || ' de las ' || public.hm_bog(v_start) || '. Revísala en Ruta.',
      '/#/ruta', 'manualhora:' || ra.id::text || ':drv:' || v_drv::text || ':' || v_sello);
  END IF;

  PERFORM public.trip_kick();
  RETURN jsonb_build_object('id', ra.id, 'start', v_start, 'deadline', v_dead, 'notified', v_n,
    'driver_notified', v_drv IS NOT NULL)
    || CASE WHEN ra.direction = 'home_to_airport'
            THEN jsonb_build_object('orden', v_orden, 'llegada', v_llegada, 'tarde', v_tarde)   -- 0200
            ELSE '{}'::jsonb END;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_manual_route_set_times(uuid, jsonb, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manual_route_set_times(uuid, jsonb, timestamptz, timestamptz) TO authenticated;

COMMIT;
