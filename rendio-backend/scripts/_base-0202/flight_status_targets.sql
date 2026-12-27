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
           WHEN st.departed_at IS NULL AND st.ref_at >= p_now - interval '60 minutes' THEN interval '12 minutes'
           WHEN st.departed_at IS NULL THEN interval '27 minutes'
           WHEN st.mode = 'summary' THEN interval '12 minutes'
           WHEN st.estimated_at IS NULL THEN interval '12 minutes'
           WHEN st.estimated_at <= p_now + interval '60 minutes' THEN interval '12 minutes'
           ELSE interval '57 minutes' END)
   ORDER BY coalesce(st.estimated_at, st.ref_at), st.flight_code
   LIMIT greatest(coalesce(p_limit, 45), 0);
$function$
