-- Devuelve 0206. Las vueltas conservan el carro que ya tenían (la marca de los carros de afuera también).
BEGIN;
DROP FUNCTION IF EXISTS public.driver_apoyo_carro();
DROP FUNCTION IF EXISTS public.driver_apoyo_carro_poner(uuid, text, text, text);
CREATE OR REPLACE FUNCTION public.route_vehicle_from_shift(p_driver uuid, p_at timestamptz)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.vehicle_id
    FROM public.shifts s
   WHERE p_driver IS NOT NULL AND p_at IS NOT NULL
     AND s.driver_id = p_driver
     AND s.status IN ('active', 'closing')
     AND p_at >= s.start_at - interval '3 hours'
     AND p_at <  s.start_at + make_interval(hours => coalesce(
           (SELECT a.auto_close_hours FROM public.app_settings a ORDER BY a.id LIMIT 1), 14))
   ORDER BY s.start_at DESC
   LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.trip_ctx(p_reservation_id uuid)
RETURNS TABLE (
  crew_profile   uuid,
  crew_first     text,
  driver_profile uuid,
  driver_first   text,
  vehicle_txt    text,
  meet_code      text,
  meeting_point  text,
  wait_min       int,
  pickup_at      timestamptz,
  direction      public.trip_direction,
  ra_id          uuid,
  stop_status    text,
  url            text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT ap.profile_id,
         nullif(split_part(btrim(coalesce(cp.full_name, '')), ' ', 1), ''),
         dp.profile_id,
         coalesce(nullif(split_part(btrim(coalesce(dpp.full_name, '')), ' ', 1), ''), 'Tu conductor'),
         nullif(concat_ws(' · ', nullif(v.internal_code, ''), nullif(v.license_plate, '')), ''),
         r.meet_code,
         r.meeting_point,
         coalesce((SELECT s.aux_wait_minutes FROM public.app_settings s LIMIT 1), 5),
         r.calculated_pickup_at,
         r.direction,
         ra.id,
         rs.status,
         '/#/viaje?r=' || r.id::text
  FROM public.reservations r
  JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
  LEFT JOIN public.profiles cp      ON cp.id = ap.profile_id
  LEFT JOIN LATERAL (
    SELECT rs0.* FROM public.route_stops rs0
    JOIN public.route_assignments ra0 ON ra0.id = rs0.route_assignment_id
    WHERE rs0.reservation_id = r.id AND ra0.status IN ('planned', 'in_progress')
    ORDER BY ra0.planned_start_at DESC NULLS LAST
    LIMIT 1
  ) rs ON true
  LEFT JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
  LEFT JOIN public.driver_profiles dp   ON dp.id = ra.driver_profile_id
  LEFT JOIN public.profiles dpp         ON dpp.id = dp.profile_id
  LEFT JOIN public.vehicles v           ON v.id = ra.vehicle_id
  WHERE r.id = p_reservation_id;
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
      'tomar', CASE WHEN ra.driver_profile_id IS NULL AND ra.delegated_at IS NULL AND ra.status = 'planned'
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
    WHERE ra.status IN ('planned', 'in_progress', 'completed')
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
DROP TABLE IF EXISTS public.apoyo_carros;
COMMIT;
