CREATE OR REPLACE FUNCTION public.driver_llegada_pasar(p_route uuid, p_stop uuid, p_destino uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_dp uuid := public.my_driver_profile_id(); v_org uuid := public.current_user_org();
  ra public.route_assignments; de public.route_assignments; s public.route_stops; v_cap int; v_n int; v_listo timestamptz;
  v_yo text; v_quien text; v_crew uuid; v_dprof uuid; v_dnom text; v_pl text;
  v_sello text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS');
BEGIN
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  IF p_destino = p_route THEN RAISE EXCEPTION 'Ya va en esa vuelta' USING ERRCODE = 'P0001'; END IF;
  ra := public.llegada_editable(p_route, v_dp);
  SELECT * INTO s FROM public.route_stops WHERE id = p_stop AND route_assignment_id = ra.id AND status IN ('pending', 'arrived') FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Esa persona no es de tu vuelta o ya se subió' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO de FROM public.route_assignments WHERE id = p_destino AND organization_id = v_org FOR UPDATE;
  IF de.id IS NULL OR de.direction <> 'airport_to_home' OR de.status <> 'planned' OR de.delegated_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = de.id AND (x.status <> 'pending' OR x.actual_arrival_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'Esa llegada ya arrancó o ya no está' USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(route_default_capacity, 4) INTO v_cap FROM public.app_settings WHERE id = 'singleton';
  SELECT count(*) INTO v_n FROM public.route_stops x LEFT JOIN public.reservations y ON y.id = x.reservation_id
   WHERE x.route_assignment_id = de.id AND (x.reservation_id IS NULL OR y.cancelled_at IS NULL);
  IF v_n >= least(v_cap, 4) THEN RAISE EXCEPTION 'En esa llegada ya no cabe nadie más' USING ERRCODE = 'P0001'; END IF;
  SELECT coalesce(public.reub_baja(v_org, r.flight_code, r.required_arrival_at), r.required_arrival_at), ap.profile_id, coalesce(pr.full_name, s.guest_name)
    INTO v_listo, v_crew, v_quien
    FROM (SELECT 1) u LEFT JOIN public.reservations r ON r.id = s.reservation_id
    LEFT JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id LEFT JOIN public.profiles pr ON pr.id = ap.profile_id;
  IF v_listo IS NOT NULL AND de.planned_start_at + interval '20 minutes' < v_listo THEN
    RAISE EXCEPTION 'Esa llegada sale antes de que aterrice' USING ERRCODE = 'P0001';
  END IF;
  PERFORM set_config('rendio.origen', 'conductor', true);
  DELETE FROM public.route_stops WHERE id = s.id;
  INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at, guest_name, guest_place, guest_phone, guest_residence_id, guest_lat, guest_lng)
  VALUES (de.id, s.reservation_id, coalesce((SELECT max(stop_order) FROM public.route_stops WHERE route_assignment_id = de.id), 0) + 1, NULL,
          s.guest_name, s.guest_place, s.guest_phone, s.guest_residence_id, s.guest_lat, s.guest_lng);
  DELETE FROM public.route_assignments x WHERE x.id = ra.id AND NOT EXISTS (SELECT 1 FROM public.route_stops z WHERE z.route_assignment_id = x.id);
  PERFORM set_config('rendio.origen', '', true);
  PERFORM public.route_sync_assigned(de.id);
  IF s.reservation_id IS NOT NULL THEN PERFORM public.sync_calculated_pickup(s.reservation_id); END IF;
  SELECT initcap(split_part(btrim(full_name), ' ', 1)) INTO v_yo FROM public.profiles WHERE id = auth.uid();
  v_quien := public.short_name(v_quien);
  SELECT d.profile_id, initcap(split_part(btrim(pr.full_name), ' ', 1)) INTO v_dprof, v_dnom
    FROM public.driver_profiles d JOIN public.profiles pr ON pr.id = d.profile_id WHERE d.id = de.driver_profile_id;
  SELECT coalesce(v.license_plate, v.internal_code) INTO v_pl FROM public.vehicles v WHERE v.id = de.vehicle_id;
  IF v_crew IS NOT NULL THEN
    PERFORM public.trip_notify(v_crew, 'Cambió tu recogida 🔄',
      'Sales de JMC en el carro de las ' || public.hm_bog(de.planned_start_at) || coalesce(' con ' || v_dnom, '') || coalesce(' (carro ' || v_pl || ')', '') || '.',
      '/#/viaje?r=' || s.reservation_id::text, 'llepasa:' || de.id::text || ':' || s.reservation_id::text || ':' || v_sello);
  END IF;
  IF v_dprof IS NOT NULL AND v_dprof <> auth.uid() THEN
    PERFORM public.trip_notify(v_dprof, 'Entró ' || v_quien || ' a tu vuelta', 'Va en tu llegada de las ' || public.hm_bog(de.planned_start_at) || '. Venía con ' || v_yo || '.',
      '/#/ruta', 'llepasa:' || de.id::text || ':' || p_stop::text || ':drv');
  END IF;
  PERFORM public.trip_notify(j.profile_id, '🔁 ' || v_yo || ' pasó a ' || v_quien || ' de llegada',
    'De la de las ' || public.hm_bog(ra.planned_start_at) || ' a la de las ' || public.hm_bog(de.planned_start_at) || coalesce(', con ' || v_dnom, ' (sin conductor)') || '.',
    '/#/rutas', 'llepasa:' || de.id::text || ':' || p_stop::text || ':' || j.profile_id::text)
    FROM public.ops_alert_recipients_of(v_org) j;
  PERFORM public.trip_kick();
  RETURN jsonb_build_object('id', de.id, 'start_at', de.planned_start_at, 'driver', v_dnom, 'mine', coalesce(de.driver_profile_id = v_dp, false));
END;
$function$
