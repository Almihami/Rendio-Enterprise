-- 0210 · ASIGNACIÓN SE PONE AL DÍA APENAS ALGO CAMBIA (30-dic-2026)
--
-- Ese día un tripulante cambió su vuelo a las 9:12: la base lo pasó de la llegada de las 9:10 a la de las 12:40 en el
-- mismo segundo, pero Asignación, abierta desde antes, lo siguió mostrando en la de las 9:10. La pantalla releía sola
-- la hora, el conductor y el estado (una vez por minuto), nunca la GENTE de cada vuelta.
--
-- admin_dia_huella(día) contesta «cómo está ese día» en dos huellas cortas, para poder preguntarlo cada pocos segundos
-- sin traerse el día entero:
--   · plan   → vueltas (hora, conductor, carro, delegada…), quién va en cada una y en qué orden, y los pedidos del día.
--   · marcas → lo que van marcando los conductores (llegó, a bordo, entregado).
-- Si «plan» es otra, la pantalla relee el día; si solo cambió «marcas», relee cómo va cada vuelta.
--
-- Solo LEE. No cambia ninguna tabla ni ninguna función de las que ya existen. Solo contesta a un jefe.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_dia_huella(p_day date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.current_user_org();
  v_d0  timestamptz := (p_day::timestamp) AT TIME ZONE 'America/Bogota';
  v_d1  timestamptz := ((p_day + 1)::timestamp) AT TIME ZONE 'America/Bogota';
  v_out jsonb;
BEGIN
  IF v_org IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un jefe ve la asignación del día' USING ERRCODE = '42501';
  END IF;
  IF p_day IS NULL THEN RAISE EXCEPTION 'Falta el día' USING ERRCODE = '22023'; END IF;

  WITH v AS (   -- las mismas vueltas que lee la pantalla: las del día, las de pasada la medianoche y las pegadas con ese día
    SELECT ra.* FROM public.route_assignments ra
     WHERE ra.organization_id = v_org
       AND ((ra.planned_start_at >= v_d0 AND ra.planned_start_at < v_d1 + interval '6 hours')
            OR (ra.pool AND ra.manual_day = p_day))
  ), s AS (
    SELECT rs.* FROM public.route_stops rs JOIN v ON v.id = rs.route_assignment_id
  ), r AS (     -- los pedidos del día, tengan o no vuelta, y los de quien va en una de esas vueltas
    SELECT x.* FROM public.reservations x
      JOIN public.auxiliar_profiles a ON a.id = x.auxiliar_profile_id
      JOIN public.profiles p ON p.id = a.profile_id
     WHERE p.organization_id = v_org
       AND ((x.required_arrival_at >= v_d0 AND x.required_arrival_at < v_d1)
            OR x.id IN (SELECT s.reservation_id FROM s WHERE s.reservation_id IS NOT NULL))
  )
  SELECT jsonb_build_object(
    'plan', md5(
      coalesce((SELECT string_agg(jsonb_build_array(v.id, v.direction, v.planned_start_at, v.driver_profile_id, v.vehicle_id, v.plan_car,
                 v.plan_vehicle_id, v.pool, v.para_tomar, v.auto_created, v.manual_day, v.manual_note, v.deadline_at, v.delegated_at,
                 v.delegate_name, v.delegate_phone, v.status = 'draft', v.status = 'cancelled')::text, '|' ORDER BY v.id) FROM v), '')
      || '#' ||
      coalesce((SELECT string_agg(jsonb_build_array(s.id, s.route_assignment_id, s.reservation_id, s.stop_order, s.estimated_arrival_at,
                 s.guest_name, s.guest_place, s.guest_phone)::text, '|' ORDER BY s.id) FROM s), '')
      || '#' ||
      coalesce((SELECT string_agg(jsonb_build_array(r.id, r.direction, r.required_arrival_at, r.cancelled_at IS NULL, r.pickup_address,
                 r.pickup_latitude, r.pickup_longitude, r.residence_id, r.ground_ops, r.reserve_place, r.flight_code, r.flight_id,
                 r.notes, r.service_level)::text, '|' ORDER BY r.id) FROM r), '')
      || '#' ||
      coalesce((SELECT string_agg(jsonb_build_array(d.band, d.driver_profile_id)::text, '|' ORDER BY d.band, d.id)
                  FROM public.support_duty d WHERE d.organization_id = v_org AND d.day = p_day), '')
      || '#' ||
      (EXISTS (SELECT 1 FROM public.route_published_days b WHERE b.organization_id = v_org AND b.day = p_day))::text),
    'marcas', md5(
      coalesce((SELECT string_agg(jsonb_build_array(v.id, v.status)::text, '|' ORDER BY v.id) FROM v), '')
      || '#' ||
      coalesce((SELECT string_agg(jsonb_build_array(s.id, s.status, s.actual_arrival_at, s.actual_dropoff_at)::text, '|' ORDER BY s.id) FROM s), '')))
    INTO v_out;
  RETURN v_out;
END;
$$;
COMMENT ON FUNCTION public.admin_dia_huella(date) IS '0210 · Huella del día para que Asignación sepa, sin releerlo todo, si algo cambió. Solo lee.';
REVOKE ALL ON FUNCTION public.admin_dia_huella(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_dia_huella(date) TO authenticated;

COMMIT;
