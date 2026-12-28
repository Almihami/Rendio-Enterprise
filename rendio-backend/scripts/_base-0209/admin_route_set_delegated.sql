CREATE OR REPLACE FUNCTION public.admin_route_set_delegated(p_route uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_org   uuid := public.current_user_org();
  ra      public.route_assignments;
  v_prev  uuid;   -- perfil del conductor que la tenía (si alguno)
  v_n     int := 0;
  c       record;
BEGIN
  IF v_org IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un jefe delega una vuelta' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route FOR UPDATE;
  -- De esta organización: la pegada lo dice; la del tablero, por sus paradas.
  -- 0131: coalesce (una vuelta del tablero no trae organization_id; ver arriba).
  IF ra.id IS NULL OR NOT (coalesce(ra.organization_id = v_org, false) OR EXISTS (
       SELECT 1 FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
       JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id JOIN public.profiles pr ON pr.id = ap.profile_id
        WHERE rs.route_assignment_id = ra.id AND pr.organization_id = v_org)) THEN
    RAISE EXCEPTION 'Esa vuelta no existe' USING ERRCODE = 'P0002';
  END IF;
  IF ra.status <> 'planned' OR EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND x.status <> 'pending') THEN
    RAISE EXCEPTION 'Esa vuelta ya arrancó: no se puede delegar ni devolver' USING ERRCODE = 'P0001';
  END IF;
  IF p_on AND ra.delegated_at IS NOT NULL THEN RETURN jsonb_build_object('id', ra.id, 'delegated', true, 'unchanged', true); END IF;
  IF NOT p_on AND ra.delegated_at IS NULL THEN RETURN jsonb_build_object('id', ra.id, 'delegated', false, 'unchanged', true); END IF;

  SELECT dp.profile_id INTO v_prev FROM public.driver_profiles dp WHERE dp.id = ra.driver_profile_id;
  IF p_on THEN
    UPDATE public.route_assignments
       SET delegated_at = now(), delegated_by = auth.uid(), driver_profile_id = NULL, vehicle_id = NULL, updated_at = now()
     WHERE id = ra.id RETURNING * INTO ra;
  ELSE
    UPDATE public.route_assignments
       SET delegated_at = NULL, delegated_by = NULL, updated_at = now()
     WHERE id = ra.id RETURNING * INTO ra;
  END IF;
  -- Sin conductor de Rendio: sus reservas vuelven a «pedido» si estaban asignadas,
  -- y la hora de recogida se queda (la delegada cuenta como publicada).
  PERFORM public.route_sync_assigned(ra.id);
  PERFORM public.sync_calculated_pickup(rs.reservation_id) FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id;

  FOR c IN
    SELECT r.id, r.direction, ap.profile_id AS crew, r.calculated_pickup_at AS at
      FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
      JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
     WHERE rs.route_assignment_id = ra.id AND r.cancelled_at IS NULL
  LOOP
    IF p_on THEN
      IF public.trip_notify(c.crew, 'Tu servicio fue delegado 🤝',
           CASE WHEN c.direction = 'home_to_airport'
                THEN 'Te contactaremos por WhatsApp para coordinar tu recogida' || coalesce(' de las ' || public.hm_bog(c.at), '') || '.'
                ELSE 'Te contactaremos por WhatsApp para coordinar tu regreso desde JMC.' END,
           '/#/viaje?r=' || c.id::text, 'deleg:' || ra.id::text || ':' || c.id::text || ':' || to_char(ra.delegated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS')) THEN
        v_n := v_n + 1;
      END IF;
    ELSE
      IF public.trip_notify(c.crew, 'Tu traslado vuelve con Rendio 🚗',
           'Ya no es delegado. Te avisamos quién te recoge' || coalesce(' a las ' || public.hm_bog(c.at), '') || '.',
           '/#/viaje?r=' || c.id::text, 'undeleg:' || ra.id::text || ':' || c.id::text || ':' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS')) THEN
        v_n := v_n + 1;
      END IF;
    END IF;
  END LOOP;
  -- El conductor que la había tomado ya no la hace.
  IF p_on AND v_prev IS NOT NULL THEN
    PERFORM public.trip_notify(v_prev, 'Ya no haces una vuelta',
      'Coordinación delegó la vuelta de las ' || public.hm_bog(ra.planned_start_at) || ': la hace alguien de afuera.',
      '/#/ruta', 'delegdrv:' || ra.id::text || ':' || v_prev::text);
  END IF;
  PERFORM public.trip_kick();
  RETURN jsonb_build_object('id', ra.id, 'delegated', ra.delegated_at IS NOT NULL, 'notified', v_n, 'driver_removed', v_prev IS NOT NULL AND p_on);
END;
$function$
