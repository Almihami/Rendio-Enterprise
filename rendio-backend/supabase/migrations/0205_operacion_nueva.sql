-- =============================================================================
-- 0205 · Operación nueva: los conductores se organizan entre ellos (26-dic-2026)
-- =============================================================================
-- Pedido de Harold (22–26 dic): la app del conductor cambia al entrar a turno, y
-- «que los conductores puedan tomar y asignarse» sin esperar a que un jefe lo haga.
-- La regla que aprobó en la maqueta: la vuelta (o la persona) sigue siendo de quien
-- la tiene HASTA que el otro acepta con un toque. Nadie queda sin carro en el medio.
--
--   1. app_settings: asignacion_lista (pantalla nueva del jefe) y operacion_nueva
--      (app nueva del conductor). Apagadas = las pantallas de hoy, iguales.
--   2. vuelta_pases: las peticiones entre compañeros. «Te la paso» (la vuelta entera
--      o una persona) y «¿me la das?» / «¿cambiamos?».
--   3. driver_op_board(): el día del equipo con lo que la pantalla nueva necesita
--      (barrio, de quién es, quién alcanza, qué está pedido). driver_day_board
--      (0169) no se toca: la app de hoy la sigue leyendo igual.
--   4. driver_pase_crear / _responder / _cancelar / _opciones.
--   5. driver_llegada_pasar: una persona a OTRA llegada donde cabe.
--   6. driver_llegada_ordenar: el orden de las casas, SOLO en llegadas y solo de
--      quien falta por llevar (decisión del 18-nov).
--   7. driver_vuelta_deshacer_inicio: «la inicié por error» (3 y 5 de diciembre).
--
-- No cambia horas de nadie: al pasar una vuelta se conservan las que puso el jefe.
-- Down: rendio-backend/down_migrations/0205_operacion_nueva.down.sql
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Interruptores
-- -----------------------------------------------------------------------------
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS asignacion_lista boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS operacion_nueva  boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.app_settings.asignacion_lista IS '0205: Asignación abre en la lista nueva. false = la pantalla de siempre.';
COMMENT ON COLUMN public.app_settings.operacion_nueva  IS '0205: la app del conductor usa la operación nueva. false = la de siempre.';

-- -----------------------------------------------------------------------------
-- 2. Las peticiones entre compañeros
-- -----------------------------------------------------------------------------
-- Sin llaves foráneas a route_assignments / route_stops A PROPÓSITO: una tabla con
-- llaves a las dos podría verse como puente entre ellas y dañar las consultas que
-- las traen juntas (lo que pasó con la FK de 0132, PGRST201). Cada lectura exige
-- que la vuelta siga siendo del mismo dueño; lo que ya no aplica, no se muestra.
CREATE TABLE IF NOT EXISTS public.vuelta_pases (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid        NOT NULL,
  route_id        uuid        NOT NULL,
  stop_id         uuid,                      -- NULL = la vuelta entera
  cambio_route_id uuid,                      -- «¿cambiamos?»: la que recibiría el dueño
  dueno_dp        uuid        NOT NULL,      -- de quién es ahora
  para_dp         uuid,                      -- quién la haría; NULL = el que pueda
  creado_dp       uuid        NOT NULL,      -- quién lo pidió (el dueño, o el que la quiere)
  created_at      timestamptz NOT NULL DEFAULT now(),
  cerrado_at      timestamptz,
  cerrado_dp      uuid,
  resultado       text,
  CONSTRAINT vuelta_pases_resultado CHECK (resultado IS NULL OR resultado IN ('acepto', 'no', 'cancelo', 'reemplazo'))
);
CREATE INDEX IF NOT EXISTS idx_vuelta_pases_abiertos ON public.vuelta_pases (organization_id, route_id) WHERE cerrado_at IS NULL;
-- Una sola petición abierta por vuelta (o por persona) a la vez.
CREATE UNIQUE INDEX IF NOT EXISTS uq_vuelta_pases_abierto ON public.vuelta_pases
  (route_id, coalesce(stop_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE cerrado_at IS NULL;
ALTER TABLE public.vuelta_pases ENABLE ROW LEVEL SECURITY;   -- sin políticas: solo por las funciones de abajo
REVOKE ALL ON public.vuelta_pases FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.vuelta_pases IS '0205: peticiones de vueltas entre conductores. Solo por las funciones driver_pase_*.';

-- ¿Sigue vigente? La vuelta sigue siendo del mismo dueño y no ha terminado.
CREATE OR REPLACE FUNCTION public.pase_vigente(p public.vuelta_pases)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.cerrado_at IS NULL AND p.created_at > now() - interval '18 hours' AND EXISTS (
    SELECT 1 FROM public.route_assignments ra
     WHERE ra.id = p.route_id AND ra.driver_profile_id = p.dueno_dp AND ra.delegated_at IS NULL
       AND ra.status IN ('planned', 'in_progress')
       AND EXISTS (SELECT 1 FROM public.route_stops s WHERE s.route_assignment_id = ra.id AND s.status IN ('pending', 'arrived', 'picked_up')
                     AND (p.stop_id IS NULL OR (s.id = p.stop_id AND s.status IN ('pending', 'arrived')))))
    AND (p.cambio_route_id IS NULL OR EXISTS (
      SELECT 1 FROM public.route_assignments rb WHERE rb.id = p.cambio_route_id AND rb.driver_profile_id = p.para_dp
         AND rb.delegated_at IS NULL AND rb.status = 'planned'));
$$;

-- «7:00 · Alicia, Luz, Juan»: cómo se nombra una vuelta en los avisos.
CREATE OR REPLACE FUNCTION public.pase_texto(p_route uuid, p_stop uuid DEFAULT NULL)
RETURNS TABLE (hora text, quien text, tipo text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.hm_bog(CASE WHEN ra.direction = 'airport_to_home' THEN ra.planned_start_at ELSE coalesce(min(rs.estimated_arrival_at), ra.planned_start_at) END),
         string_agg(initcap(split_part(coalesce(pr.full_name, rs.guest_name, 'Tripulante'), ' ', 1)), ', ' ORDER BY rs.stop_order),
         CASE WHEN ra.direction = 'home_to_airport' THEN 'salida' ELSE 'llegada' END
    FROM public.route_assignments ra
    JOIN public.route_stops rs ON rs.route_assignment_id = ra.id
    LEFT JOIN public.reservations r ON r.id = rs.reservation_id
    LEFT JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
    LEFT JOIN public.profiles pr ON pr.id = ap.profile_id
   WHERE ra.id = p_route AND (p_stop IS NULL OR rs.id = p_stop)
     AND (rs.reservation_id IS NULL OR r.cancelled_at IS NULL)
   GROUP BY ra.id;
$$;

-- ¿Este conductor alcanza a hacer esta vuelta además de las suyas? (la cuenta de 0135)
-- p_menos: una vuelta suya que entregaría a cambio (no cuenta como choque).
CREATE OR REPLACE FUNCTION public.pase_alcanza(p_dp uuid, p_route uuid, p_menos uuid DEFAULT NULL)
RETURNS TABLE (libre boolean, choca timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE e record; v_ini timestamptz;
BEGIN
  libre := true; choca := NULL;
  SELECT * INTO e FROM public.reub_extremos(p_route);
  IF e.ini_at IS NULL OR e.fin_at IS NULL THEN RETURN NEXT; RETURN; END IF;
  v_ini := e.ini_at;
  libre := public.reub_conductor_libre(p_dp, p_route, p_menos, v_ini, e.ini_res, e.ini_lat, e.ini_lng, e.ini_air,
                                       e.fin_at, e.fin_res, e.fin_lat, e.fin_lng, e.fin_air);
  IF NOT libre THEN
    SELECT CASE WHEN o.direction = 'airport_to_home' THEN o.planned_start_at
                ELSE coalesce((SELECT min(s.estimated_arrival_at) FROM public.route_stops s WHERE s.route_assignment_id = o.id), o.planned_start_at) END
      INTO choca FROM public.route_assignments o
     WHERE o.driver_profile_id = p_dp AND o.id <> p_route AND o.id IS DISTINCT FROM p_menos AND o.status IN ('planned', 'in_progress')
       AND o.planned_start_at BETWEEN v_ini - interval '12 hours' AND e.fin_at + interval '12 hours'
     ORDER BY abs(extract(epoch FROM o.planned_start_at - v_ini)) LIMIT 1;
  END IF;
  RETURN NEXT;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. El día del equipo, para la pantalla nueva
-- -----------------------------------------------------------------------------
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
REVOKE ALL ON FUNCTION public.driver_op_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_op_board() TO authenticated;
COMMENT ON FUNCTION public.driver_op_board() IS '0205: el día del equipo + las peticiones abiertas, para la operación nueva del conductor. Solo lectura.';

-- -----------------------------------------------------------------------------
-- 4. Pasar y pedir
-- -----------------------------------------------------------------------------
-- A quién se la puedo pasar: cada compañero del turno con «libre» o «va en la de las X»,
-- y, si es una persona de una llegada, a qué otra llegada cabe.
CREATE OR REPLACE FUNCTION public.driver_pase_opciones(p_route uuid, p_stop uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dp uuid := public.my_driver_profile_id(); v_org uuid := public.current_user_org();
  ra public.route_assignments; v_mates jsonb; v_combos jsonb := '[]'::jsonb; v_listo timestamptz; v_cap int;
BEGIN
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route AND driver_profile_id = v_dp;
  IF ra.id IS NULL THEN RAISE EXCEPTION 'Esa vuelta no es tuya' USING ERRCODE = 'P0001'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('dp', z.dp, 'nombre', z.nombre, 'libre', a.libre, 'choca', a.choca) ORDER BY a.libre DESC, z.nombre), '[]'::jsonb)
    INTO v_mates
    FROM (SELECT DISTINCT dp.id AS dp, initcap(split_part(btrim(pr.full_name), ' ', 1)) AS nombre
            FROM (SELECT profile_id FROM public.conductores_del_turno(v_org, greatest(ra.planned_start_at, now()))
                  UNION SELECT profile_id FROM public.conductores_del_turno(v_org, now())) c
            JOIN public.driver_profiles dp ON dp.profile_id = c.profile_id JOIN public.profiles pr ON pr.id = c.profile_id
           WHERE dp.id <> v_dp) z
    CROSS JOIN LATERAL public.pase_alcanza(z.dp, ra.id) a;
  IF p_stop IS NOT NULL AND ra.direction = 'airport_to_home' THEN
    SELECT coalesce(route_default_capacity, 4) INTO v_cap FROM public.app_settings WHERE id = 'singleton';
    SELECT coalesce(public.reub_baja(v_org, r.flight_code, r.required_arrival_at), r.required_arrival_at, ra.planned_start_at) INTO v_listo
      FROM public.route_stops s LEFT JOIN public.reservations r ON r.id = s.reservation_id WHERE s.id = p_stop AND s.route_assignment_id = ra.id;
    SELECT coalesce(jsonb_agg(x.j ORDER BY x.d), '[]'::jsonb) INTO v_combos FROM (
      SELECT abs(extract(epoch FROM o.planned_start_at - v_listo)) AS d, jsonb_build_object('id', o.id, 'start_at', o.planned_start_at,
               'quien', (SELECT z.quien FROM public.pase_texto(o.id) z), 'mine', coalesce(o.driver_profile_id = v_dp, false),
               'driver', (SELECT initcap(split_part(btrim(pp.full_name), ' ', 1)) FROM public.driver_profiles dd JOIN public.profiles pp ON pp.id = dd.profile_id WHERE dd.id = o.driver_profile_id)) AS j
        FROM public.route_assignments o
       WHERE o.id <> ra.id AND o.organization_id = v_org AND o.direction = 'airport_to_home' AND o.status = 'planned' AND o.delegated_at IS NULL
         AND o.planned_start_at + interval '20 minutes' >= v_listo AND o.planned_start_at BETWEEN now() - interval '15 minutes' AND v_listo + interval '2 hours'
         AND NOT EXISTS (SELECT 1 FROM public.route_stops s WHERE s.route_assignment_id = o.id AND (s.status <> 'pending' OR s.actual_arrival_at IS NOT NULL))
         AND (SELECT count(*) FROM public.route_stops s LEFT JOIN public.reservations y ON y.id = s.reservation_id
               WHERE s.route_assignment_id = o.id AND (s.reservation_id IS NULL OR y.cancelled_at IS NULL)) BETWEEN 1 AND least(v_cap, 4) - 1
       ORDER BY 1 LIMIT 2) x;
  END IF;
  RETURN jsonb_build_object('companeros', v_mates, 'llegadas', v_combos);
END;
$$;

-- La vuelta cambia de manos (uso interno). Conserva las horas y el orden.
CREATE OR REPLACE FUNCTION public.pase_dar_vuelta(p_route uuid, p_dp uuid, p_sello text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE ra public.route_assignments; v_nom text; v_pl text; c record;
BEGIN
  PERFORM set_config('rendio.origen', 'conductor', true);
  UPDATE public.route_assignments SET driver_profile_id = p_dp, vehicle_id = NULL, cedida_at = NULL, updated_at = now() WHERE id = p_route;
  PERFORM set_config('rendio.origen', '', true);
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route;       -- con el carro de su turno (0124)
  PERFORM public.route_sync_assigned(ra.id);
  PERFORM public.sync_calculated_pickup(rs.reservation_id) FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id AND rs.reservation_id IS NOT NULL;
  SELECT split_part(pr.full_name, ' ', 1) INTO v_nom FROM public.driver_profiles d JOIN public.profiles pr ON pr.id = d.profile_id WHERE d.id = p_dp;
  SELECT coalesce(v.license_plate, v.internal_code) INTO v_pl FROM public.vehicles v WHERE v.id = ra.vehicle_id;
  IF ra.direction = 'airport_to_home' THEN
    INSERT INTO public.arrival_dispatch_log (organization_id, route_assignment_id, driver_profile_id, kind, pickup_at, wait_min, who, detail)
    VALUES (ra.organization_id, ra.id, p_dp, 'tomada', ra.planned_start_at, 0, (SELECT z.quien FROM public.pase_texto(ra.id) z),
            jsonb_build_object('por', 'conductor', 'pase', true));
  END IF;
  FOR c IN
    SELECT r.id, ap.profile_id AS crew, rs.estimated_arrival_at AS at, rs.status AS st
      FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
     WHERE rs.route_assignment_id = ra.id AND r.cancelled_at IS NULL AND rs.status IN ('pending', 'arrived', 'picked_up')
  LOOP
    PERFORM public.trip_notify(c.crew, 'Te cambiamos el conductor 🔄',
      CASE WHEN c.st = 'picked_up' THEN 'Tu viaje lo termina ' || coalesce(v_nom, 'otro conductor') || coalesce(' en el carro ' || v_pl, '') || '.'
           WHEN ra.direction = 'home_to_airport' THEN 'Ahora te recoge ' || coalesce(v_nom, 'otro conductor') || coalesce(' a las ' || public.hm_bog(c.at), '') || coalesce(' en el carro ' || v_pl, '') || '.'
           ELSE 'Ahora te espera ' || coalesce(v_nom, 'otro conductor') || ' ' || coalesce(public.lugar_del_regreso(c.id), 'en JMC cuando aterrices') || coalesce(' (carro ' || v_pl || ')', '') || '.' END,
      '/#/viaje?r=' || c.id::text, 'pase:' || ra.id::text || ':' || c.id::text || ':' || p_sello);
  END LOOP;
END;
$$;

-- Pedir. Si la vuelta es mía: «te la paso» (entera, o a una persona) a uno o al que
-- pueda (p_para NULL). Si es de otro: «¿me la das?», con p_cambio = la mía a cambio.
CREATE OR REPLACE FUNCTION public.driver_pase_crear(p_route uuid, p_stop uuid DEFAULT NULL, p_para uuid DEFAULT NULL, p_cambio uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dp uuid := public.my_driver_profile_id(); v_org uuid := public.current_user_org();
  ra public.route_assignments; v_id uuid; t record; tc record; v_yo text; v_para text; v_n int := 0; v_mio boolean; c record; v_arranco boolean;
BEGIN
  SELECT NULL::text AS hora, NULL::text AS quien INTO tc;
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  IF NOT coalesce((SELECT reparto_conductor_toma FROM public.app_settings WHERE id = 'singleton'), true) THEN
    RAISE EXCEPTION 'Pídele el cambio a Coordinación' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route FOR UPDATE;
  IF ra.id IS NULL OR ra.status NOT IN ('planned', 'in_progress') OR ra.driver_profile_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.driver_profiles d JOIN public.profiles p ON p.id = d.profile_id WHERE d.id = ra.driver_profile_id AND p.organization_id = v_org) THEN
    RAISE EXCEPTION 'Esa vuelta ya no está disponible' USING ERRCODE = 'P0001';
  END IF;
  IF ra.delegated_at IS NOT NULL THEN RAISE EXCEPTION 'Esa vuelta la hace alguien de afuera' USING ERRCODE = 'P0001'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.route_stops s WHERE s.route_assignment_id = ra.id AND s.status IN ('pending', 'arrived', 'picked_up')) THEN
    RAISE EXCEPTION 'Esa vuelta ya terminó' USING ERRCODE = 'P0001';
  END IF;
  v_mio := ra.driver_profile_id = v_dp;
  v_arranco := EXISTS (SELECT 1 FROM public.route_stops s WHERE s.route_assignment_id = ra.id AND (s.status <> 'pending' OR s.actual_arrival_at IS NOT NULL));
  IF p_para IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.driver_profiles d JOIN public.profiles p ON p.id = d.profile_id
       WHERE d.id = p_para AND p.organization_id = v_org AND p.role = 'driver' AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'Ese conductor no está disponible' USING ERRCODE = 'P0001';
  END IF;
  IF v_mio THEN
    IF p_para = v_dp THEN RAISE EXCEPTION 'Esa vuelta ya es tuya' USING ERRCODE = 'P0001'; END IF;
    IF p_stop IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.route_stops s WHERE s.id = p_stop AND s.route_assignment_id = ra.id AND s.status IN ('pending', 'arrived')) THEN
        RAISE EXCEPTION 'Esa persona ya va en el carro o ya no es de tu vuelta' USING ERRCODE = 'P0001';
      END IF;
      IF (SELECT count(*) FROM public.route_stops s WHERE s.route_assignment_id = ra.id) < 2 THEN p_stop := NULL; END IF;  -- va sola: es la vuelta
    END IF;
    p_cambio := NULL;
  ELSE
    IF p_stop IS NOT NULL THEN RAISE EXCEPTION 'Pide la vuelta entera' USING ERRCODE = 'P0001'; END IF;
    IF v_arranco THEN RAISE EXCEPTION 'Esa vuelta ya arrancó' USING ERRCODE = 'P0001'; END IF;
    IF p_cambio IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.route_assignments x WHERE x.id = p_cambio AND x.driver_profile_id = v_dp AND x.status = 'planned' AND x.delegated_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.route_stops s WHERE s.route_assignment_id = x.id AND (s.status <> 'pending' OR s.actual_arrival_at IS NOT NULL))) THEN
      RAISE EXCEPTION 'La vuelta que ofreces a cambio ya no está disponible' USING ERRCODE = 'P0001';
    END IF;
    p_para := v_dp;
  END IF;

  UPDATE public.vuelta_pases SET cerrado_at = now(), cerrado_dp = v_dp, resultado = 'reemplazo'
   WHERE route_id = ra.id AND cerrado_at IS NULL AND (p_stop IS NULL OR stop_id IS NULL OR stop_id = p_stop);
  INSERT INTO public.vuelta_pases (organization_id, route_id, stop_id, cambio_route_id, dueno_dp, para_dp, creado_dp)
  VALUES (v_org, ra.id, p_stop, p_cambio, ra.driver_profile_id, p_para, v_dp) RETURNING id INTO v_id;
  -- El tablero del jefe la muestra como «ofrecida» (0201).
  IF v_mio AND p_stop IS NULL THEN UPDATE public.route_assignments SET cedida_at = now(), updated_at = now() WHERE id = ra.id; END IF;

  SELECT initcap(split_part(btrim(full_name), ' ', 1)) INTO v_yo FROM public.profiles WHERE id = auth.uid();
  SELECT * INTO t FROM public.pase_texto(ra.id, p_stop);
  SELECT initcap(split_part(btrim(pr.full_name), ' ', 1)) INTO v_para FROM public.driver_profiles d JOIN public.profiles pr ON pr.id = d.profile_id
   WHERE d.id = CASE WHEN v_mio THEN p_para ELSE ra.driver_profile_id END;
  IF v_mio THEN
    FOR c IN SELECT dp.profile_id FROM public.driver_profiles dp WHERE dp.id = p_para
             UNION SELECT k.profile_id FROM public.conductores_del_turno(v_org, greatest(ra.planned_start_at, now())) k WHERE p_para IS NULL AND k.profile_id <> auth.uid()
             UNION SELECT k.profile_id FROM public.conductores_del_turno(v_org, now()) k WHERE p_para IS NULL AND k.profile_id <> auth.uid()
    LOOP
      IF public.trip_notify(c.profile_id,
           CASE WHEN p_stop IS NULL THEN v_yo || ' te pasa una vuelta 🔁' ELSE v_yo || ' necesita que recojan a ' || t.quien || ' 🔁' END,
           initcap(t.tipo) || ' de las ' || t.hora || CASE WHEN p_stop IS NULL THEN ' · ' || t.quien ELSE '' END
             || CASE WHEN v_arranco THEN '. Ya arrancó: iría hasta donde está.' ELSE '.' END || ' Ábrela y dile si puedes.',
           '/#/ruta?pase=' || v_id::text, 'pase-pide:' || v_id::text || ':' || c.profile_id::text) THEN v_n := v_n + 1; END IF;
    END LOOP;
    IF p_para IS NULL AND v_n = 0 THEN      -- no hay nadie en turno: que lo resuelva un jefe
      PERFORM public.trip_notify(j.profile_id, '🔁 ' || v_yo || ' no alcanza una vuelta', initcap(t.tipo) || ' de las ' || t.hora || ' · ' || t.quien || '. No hay más conductores en turno: decide en Asignación.',
        '/#/rutas', 'pase-solo:' || v_id::text || ':' || j.profile_id::text) FROM public.ops_alert_recipients_of(v_org) j;
    END IF;
  ELSE
    IF p_cambio IS NOT NULL THEN SELECT * INTO tc FROM public.pase_texto(p_cambio); END IF;
    PERFORM public.trip_notify(dp.profile_id,
      CASE WHEN p_cambio IS NULL THEN v_yo || ' quiere hacer una vuelta tuya 🔁' ELSE v_yo || ' te propone un cambio 🔁' END,
      'Haría tu ' || t.tipo || ' de las ' || t.hora || ' (' || t.quien || ')' || CASE WHEN p_cambio IS NULL THEN '.' ELSE ' y tú la de las ' || tc.hora || ' (' || tc.quien || ').' END,
      '/#/ruta?pase=' || v_id::text, 'pase-pide:' || v_id::text || ':' || dp.profile_id::text)
      FROM public.driver_profiles dp WHERE dp.id = ra.driver_profile_id;
  END IF;
  PERFORM public.trip_kick();
  RETURN jsonb_build_object('id', v_id, 'para', v_para, 'avisados', v_n);
END;
$$;

-- «Me la quedo» / «ya no la pido».
CREATE OR REPLACE FUNCTION public.driver_pase_cancelar(p_pase uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_dp uuid := public.my_driver_profile_id(); p public.vuelta_pases;
BEGIN
  IF v_dp IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  UPDATE public.vuelta_pases SET cerrado_at = now(), cerrado_dp = v_dp, resultado = 'cancelo'
   WHERE id = p_pase AND creado_dp = v_dp AND cerrado_at IS NULL RETURNING * INTO p;
  IF p.id IS NULL THEN
    SELECT * INTO p FROM public.vuelta_pases WHERE id = p_pase AND creado_dp = v_dp;
    IF p.resultado = 'acepto' THEN RAISE EXCEPTION 'Ya la aceptaron' USING ERRCODE = 'P0001'; END IF;
    RETURN jsonb_build_object('id', p_pase, 'ya', true);
  END IF;
  IF p.stop_id IS NULL AND p.dueno_dp = v_dp THEN UPDATE public.route_assignments SET cedida_at = NULL, updated_at = now() WHERE id = p.route_id AND driver_profile_id = v_dp; END IF;
  RETURN jsonb_build_object('id', p.id, 'cancelado', true);
END;
$$;

-- El otro responde con un toque. Aquí es donde cambia de manos.
CREATE OR REPLACE FUNCTION public.driver_pase_responder(p_pase uuid, p_si boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dp uuid := public.my_driver_profile_id(); v_org uuid := public.current_user_org();
  p public.vuelta_pases; ra public.route_assignments; v_nuevo uuid; v_yo text; v_otro uuid; t record; tc record; v_new uuid; s public.route_stops;
  v_sello text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS'); v_de text; v_a text; v_crew uuid; v_pl text; v_res uuid;
BEGIN
  SELECT NULL::text AS hora, NULL::text AS quien INTO tc;
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM public.vuelta_pases WHERE id = p_pase AND organization_id = v_org FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Esa petición ya no existe' USING ERRCODE = 'P0001'; END IF;
  IF p.cerrado_at IS NOT NULL THEN
    RAISE EXCEPTION '%', CASE p.resultado WHEN 'acepto' THEN 'Otro compañero ya la aceptó' ELSE 'Esa petición ya se cerró' END USING ERRCODE = 'P0001';
  END IF;
  IF p.creado_dp = v_dp OR NOT (CASE WHEN p.creado_dp = p.dueno_dp THEN p.para_dp IS NULL OR p.para_dp = v_dp ELSE p.dueno_dp = v_dp END) THEN
    RAISE EXCEPTION 'Esa petición no es para ti' USING ERRCODE = '42501';
  END IF;
  SELECT initcap(split_part(btrim(full_name), ' ', 1)) INTO v_yo FROM public.profiles WHERE id = auth.uid();
  SELECT profile_id INTO v_otro FROM public.driver_profiles WHERE id = p.creado_dp;
  SELECT * INTO t FROM public.pase_texto(p.route_id, p.stop_id);

  IF NOT coalesce(p_si, false) THEN
    -- «El que pueda»: que uno diga no, no la cierra para los demás.
    IF p.para_dp IS NULL THEN RETURN jsonb_build_object('id', p.id, 'acepto', false); END IF;
    UPDATE public.vuelta_pases SET cerrado_at = now(), cerrado_dp = v_dp, resultado = 'no' WHERE id = p.id;
    IF p.creado_dp = p.dueno_dp AND p.stop_id IS NULL THEN UPDATE public.route_assignments SET cedida_at = NULL WHERE id = p.route_id; END IF;
    PERFORM public.trip_notify(v_otro, v_yo || ' no puede', CASE WHEN p.creado_dp = p.dueno_dp
        THEN CASE WHEN p.stop_id IS NULL THEN 'La ' || t.tipo || ' de las ' || t.hora || ' sigue siendo tuya.' ELSE t.quien || ' sigue contigo.' END
        ELSE 'Se queda con su ' || t.tipo || ' de las ' || t.hora || '.' END, '/#/ruta', 'pase-no:' || p.id::text);
    PERFORM public.trip_kick();
    RETURN jsonb_build_object('id', p.id, 'acepto', false);
  END IF;

  SELECT * INTO ra FROM public.route_assignments WHERE id = p.route_id FOR UPDATE;
  IF p.cambio_route_id IS NOT NULL THEN PERFORM 1 FROM public.route_assignments WHERE id = p.cambio_route_id FOR UPDATE; END IF;
  IF NOT public.pase_vigente(p) THEN RAISE EXCEPTION 'Esa vuelta ya cambió: mira cómo quedó' USING ERRCODE = 'P0001'; END IF;
  IF p.creado_dp <> p.dueno_dp AND EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND (x.status <> 'pending' OR x.actual_arrival_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'Esa vuelta ya arrancó' USING ERRCODE = 'P0001';
  END IF;
  v_nuevo := CASE WHEN p.creado_dp = p.dueno_dp THEN v_dp ELSE p.para_dp END;
  UPDATE public.vuelta_pases SET cerrado_at = now(), cerrado_dp = v_dp, resultado = 'acepto', para_dp = v_nuevo WHERE id = p.id;
  SELECT initcap(split_part(btrim(pr.full_name), ' ', 1)) INTO v_de FROM public.driver_profiles d JOIN public.profiles pr ON pr.id = d.profile_id WHERE d.id = p.dueno_dp;
  SELECT initcap(split_part(btrim(pr.full_name), ' ', 1)) INTO v_a FROM public.driver_profiles d JOIN public.profiles pr ON pr.id = d.profile_id WHERE d.id = v_nuevo;

  IF p.stop_id IS NULL THEN
    PERFORM public.pase_dar_vuelta(ra.id, v_nuevo, v_sello);
    UPDATE public.vuelta_pases SET cerrado_at = now(), cerrado_dp = v_dp, resultado = 'reemplazo' WHERE route_id = ra.id AND cerrado_at IS NULL;
    IF p.cambio_route_id IS NOT NULL THEN
      SELECT * INTO tc FROM public.pase_texto(p.cambio_route_id);
      PERFORM public.pase_dar_vuelta(p.cambio_route_id, p.dueno_dp, v_sello);
      UPDATE public.vuelta_pases SET cerrado_at = now(), cerrado_dp = v_dp, resultado = 'reemplazo' WHERE route_id = p.cambio_route_id AND cerrado_at IS NULL;
    END IF;
    v_new := ra.id;
  ELSE
    -- Una sola persona: sale con su misma hora en una vuelta del que aceptó.
    SELECT * INTO s FROM public.route_stops WHERE id = p.stop_id AND route_assignment_id = ra.id AND status IN ('pending', 'arrived') FOR UPDATE;
    IF s.id IS NULL THEN RAISE EXCEPTION 'Esa persona ya no está en esa vuelta' USING ERRCODE = 'P0001'; END IF;
    v_res := s.reservation_id;
    PERFORM set_config('rendio.origen', 'conductor', true);
    INSERT INTO public.route_assignments (driver_profile_id, direction, status, planned_start_at, deadline_at, organization_id, manual_day, pool)
    VALUES (v_nuevo, ra.direction, 'planned', CASE WHEN ra.direction = 'home_to_airport' THEN coalesce(s.estimated_arrival_at, ra.planned_start_at) ELSE ra.planned_start_at END,
            ra.deadline_at, coalesce(ra.organization_id, v_org), ra.manual_day, false) RETURNING id INTO v_new;
    DELETE FROM public.route_stops WHERE id = s.id;
    INSERT INTO public.route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at, guest_name, guest_place, guest_phone, guest_residence_id, guest_lat, guest_lng)
    VALUES (v_new, s.reservation_id, 1, s.estimated_arrival_at, s.guest_name, s.guest_place, s.guest_phone, s.guest_residence_id, s.guest_lat, s.guest_lng);
    PERFORM set_config('rendio.origen', '', true);
    PERFORM public.route_sync_assigned(v_new);
    IF v_res IS NOT NULL THEN
      PERFORM public.sync_calculated_pickup(v_res);
      SELECT ap.profile_id INTO v_crew FROM public.reservations r JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id WHERE r.id = v_res;
      SELECT coalesce(v.license_plate, v.internal_code) INTO v_pl FROM public.route_assignments x JOIN public.vehicles v ON v.id = x.vehicle_id WHERE x.id = v_new;
      PERFORM public.trip_notify(v_crew, 'Te cambiamos el conductor 🔄',
        CASE WHEN ra.direction = 'home_to_airport' THEN 'Ahora te recoge ' || v_a || coalesce(' a las ' || public.hm_bog(s.estimated_arrival_at), '') || coalesce(' en el carro ' || v_pl, '') || '.'
             ELSE 'Ahora te espera ' || v_a || ' ' || coalesce(public.lugar_del_regreso(v_res), 'en JMC cuando aterrices') || coalesce(' (carro ' || v_pl || ')', '') || '.' END,
        '/#/viaje?r=' || v_res::text, 'pase:' || v_new::text || ':' || v_res::text || ':' || v_sello);
    END IF;
  END IF;

  PERFORM public.trip_notify(v_otro, v_yo || ' aceptó ✅',
    CASE WHEN p.creado_dp <> p.dueno_dp THEN 'La ' || t.tipo || ' de las ' || t.hora || ' (' || t.quien || ') ahora es tuya.' || CASE WHEN p.cambio_route_id IS NOT NULL THEN ' ' || v_yo || ' hace la de las ' || tc.hora || '.' ELSE '' END
         WHEN p.stop_id IS NOT NULL THEN v_yo || ' recoge a ' || t.quien || '.'
         ELSE v_yo || ' hace la ' || t.tipo || ' de las ' || t.hora || ' (' || t.quien || ').' END,
    '/#/ruta', 'pase-si:' || p.id::text);
  PERFORM public.trip_notify(j.profile_id, '🔄 ' || v_a || ' hace una vuelta de ' || v_de,
    CASE WHEN p.stop_id IS NOT NULL THEN 'Recoge a ' || t.quien || ' (' || t.tipo || ' de las ' || t.hora || ').'
         ELSE initcap(t.tipo) || ' de las ' || t.hora || ' · ' || t.quien || '.' END
    || CASE WHEN p.cambio_route_id IS NOT NULL THEN ' ' || v_de || ' queda con la de las ' || tc.hora || '.' ELSE '' END || ' Lo acordaron entre ellos.',
    '/#/rutas', 'pase-j:' || p.id::text || ':' || j.profile_id::text)
    FROM public.ops_alert_recipients_of(v_org) j;
  PERFORM public.trip_kick();
  RETURN jsonb_build_object('id', p.id, 'acepto', true, 'route', v_new, 'cambio', p.cambio_route_id);
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Una persona de una llegada a OTRA llegada (la que sigue, o la de un compañero)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_llegada_pasar(p_route uuid, p_stop uuid, p_destino uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
$$;

-- -----------------------------------------------------------------------------
-- 6. El orden de las casas: solo llegadas, solo lo que falta
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_llegada_ordenar(p_route uuid, p_stops uuid[])
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dp uuid := public.my_driver_profile_id(); ra public.route_assignments;
  v_faltan uuid[]; v_orden int[]; v_horas timestamptz[]; i int;
BEGIN
  IF v_dp IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route FOR UPDATE;
  IF ra.id IS NULL OR ra.driver_profile_id IS DISTINCT FROM v_dp THEN RAISE EXCEPTION 'Esa vuelta no es tuya' USING ERRCODE = 'P0002'; END IF;
  IF ra.direction <> 'airport_to_home' THEN RAISE EXCEPTION 'En las salidas el orden no se cambia: cada quien tiene su hora' USING ERRCODE = 'P0001'; END IF;
  IF ra.status NOT IN ('planned', 'in_progress') THEN RAISE EXCEPTION 'Esa vuelta ya terminó' USING ERRCODE = 'P0001'; END IF;
  SELECT array_agg(s.id ORDER BY s.stop_order), array_agg(s.stop_order ORDER BY s.stop_order), array_agg(s.estimated_arrival_at ORDER BY s.stop_order)
    INTO v_faltan, v_orden, v_horas
    FROM public.route_stops s LEFT JOIN public.reservations r ON r.id = s.reservation_id
   WHERE s.route_assignment_id = ra.id AND s.status IN ('pending', 'arrived', 'picked_up') AND (s.reservation_id IS NULL OR r.cancelled_at IS NULL);
  IF coalesce(cardinality(v_faltan), 0) < 2 THEN RETURN jsonb_build_object('id', ra.id, 'unchanged', true); END IF;
  IF cardinality(p_stops) IS DISTINCT FROM cardinality(v_faltan) OR NOT (p_stops @> v_faltan AND v_faltan @> p_stops) THEN
    RAISE EXCEPTION 'La vuelta cambió: mírala otra vez y vuelve a mover' USING ERRCODE = 'P0001';
  END IF;
  -- En dos pasos: (vuelta, orden) es única. Los puestos y sus horas se quedan; cambia quién va en cada uno.
  UPDATE public.route_stops SET stop_order = stop_order + 1000 WHERE id = ANY (v_faltan);
  FOR i IN 1 .. cardinality(p_stops) LOOP
    UPDATE public.route_stops SET stop_order = v_orden[i], estimated_arrival_at = v_horas[i] WHERE id = p_stops[i];
  END LOOP;
  UPDATE public.route_assignments SET updated_at = now() WHERE id = ra.id;
  RETURN jsonb_build_object('id', ra.id, 'orden', to_jsonb(p_stops));
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. «La inicié por error»
-- -----------------------------------------------------------------------------
-- Iniciar una vuelta marca al primero «en camino» y avisa; si nadie se ha marcado, se
-- puede devolver, y los avisos quedan libres para cuando la inicie de verdad.
CREATE OR REPLACE FUNCTION public.driver_vuelta_deshacer_inicio(p_route uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_dp uuid := public.my_driver_profile_id(); ra public.route_assignments; v_x text := ':deshecho-' || to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS');
BEGIN
  IF v_dp IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route AND driver_profile_id = v_dp FOR UPDATE;
  IF ra.id IS NULL THEN RAISE EXCEPTION 'Esa vuelta no es tuya' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM public.route_stops s WHERE s.route_assignment_id = ra.id AND (s.status <> 'pending' OR s.actual_arrival_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'Esa vuelta ya tiene gente marcada: termínala' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.notification_outbox SET dedupe_key = dedupe_key || v_x
   WHERE dedupe_key LIKE 'ini:' || ra.id::text || ':%' AND dedupe_key NOT LIKE '%:deshecho-%';
  UPDATE public.notification_outbox o SET dedupe_key = o.dedupe_key || v_x
    FROM public.route_stops s WHERE s.route_assignment_id = ra.id AND s.reservation_id IS NOT NULL AND o.dedupe_key = 'trip:' || s.reservation_id::text || ':en_route';
  UPDATE public.reservations r SET status_h2a = 'assigned', updated_at = now()
    FROM public.route_stops s WHERE s.route_assignment_id = ra.id AND r.id = s.reservation_id AND r.status_h2a = 'en_route';
  RETURN jsonb_build_object('id', ra.id, 'deshecho', true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 7b. «Carlos sí alcanza» → «Avisarle a Carlos»
-- -----------------------------------------------------------------------------
-- La vuelta no tiene conductor y a mí me choca: le digo al compañero que sí alcanza. Solo
-- es un aviso (uno por vuelta y persona cada 10 min); la toma él, con las reglas de siempre.
CREATE OR REPLACE FUNCTION public.driver_avisar_libre(p_route uuid, p_dp uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_dp uuid := public.my_driver_profile_id(); v_org uuid := public.current_user_org(); ra public.route_assignments; t record; v_yo text; v_el text; v_pid uuid; v_ok boolean;
BEGIN
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor' USING ERRCODE = '42501'; END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route AND organization_id = v_org;
  IF ra.id IS NULL OR ra.status <> 'planned' OR ra.driver_profile_id IS NOT NULL OR ra.delegated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esa vuelta ya tiene quien la haga' USING ERRCODE = 'P0001';
  END IF;
  SELECT d.profile_id, initcap(split_part(btrim(p.full_name), ' ', 1)) INTO v_pid, v_el
    FROM public.driver_profiles d JOIN public.profiles p ON p.id = d.profile_id
   WHERE d.id = p_dp AND d.id <> v_dp AND p.organization_id = v_org AND p.deleted_at IS NULL
     AND EXISTS (SELECT 1 FROM public.conductores_del_turno(v_org, now()) c WHERE c.profile_id = d.profile_id);
  IF v_pid IS NULL THEN RAISE EXCEPTION 'Ese compañero ya no está en turno' USING ERRCODE = 'P0001'; END IF;
  SELECT initcap(split_part(btrim(full_name), ' ', 1)) INTO v_yo FROM public.profiles WHERE id = auth.uid();
  SELECT * INTO t FROM public.pase_texto(ra.id);
  v_ok := public.trip_notify(v_pid, 'Falta conductor para una vuelta 🚐',
    v_yo || ' dice que tú alcanzas la ' || t.tipo || ' de las ' || t.hora || ' · ' || t.quien || '. Ábrela y tómala si puedes.',
    '/#/ruta?ver=' || ra.id::text, 'alcanzas:' || ra.id::text || ':' || p_dp::text || ':' || floor(extract(epoch FROM now()) / 600)::text);
  PERFORM public.trip_kick();
  RETURN jsonb_build_object('para', v_el, 'avisado', coalesce(v_ok, false));
END;
$$;

-- -----------------------------------------------------------------------------
-- 7c. «La hago yo», solo si nadie la tiene
-- -----------------------------------------------------------------------------
-- driver_tomar_vuelta (0201) también deja tomar la de un compañero. En la operación nueva esa
-- se PIDE y él acepta: si dos tocan «La hago yo» a la vez, el segundo se la quitaba al primero.
-- Aquí la vuelta se bloquea, y al segundo se le dice quién la tomó.
CREATE OR REPLACE FUNCTION public.driver_tomar_libre(p_route uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_dp uuid := public.my_driver_profile_id(); v_org uuid := public.current_user_org(); v_de uuid; v_el text;
BEGIN
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor toma vueltas' USING ERRCODE = '42501'; END IF;
  SELECT driver_profile_id INTO v_de FROM public.route_assignments WHERE id = p_route AND organization_id = v_org FOR UPDATE;
  IF v_de IS NOT NULL AND v_de <> v_dp THEN
    SELECT initcap(split_part(btrim(p.full_name), ' ', 1)) INTO v_el FROM public.driver_profiles d JOIN public.profiles p ON p.id = d.profile_id WHERE d.id = v_de;
    RAISE EXCEPTION '% la acaba de tomar', coalesce(v_el, 'Un compañero') USING ERRCODE = 'P0001';
  END IF;
  RETURN public.driver_tomar_vuelta(p_route);
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. Permisos
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.pase_vigente(public.vuelta_pases), public.pase_texto(uuid, uuid), public.pase_alcanza(uuid, uuid, uuid), public.pase_dar_vuelta(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.driver_pase_opciones(uuid, uuid), public.driver_pase_crear(uuid, uuid, uuid, uuid), public.driver_pase_cancelar(uuid),
  public.driver_pase_responder(uuid, boolean), public.driver_llegada_pasar(uuid, uuid, uuid), public.driver_llegada_ordenar(uuid, uuid[]), public.driver_vuelta_deshacer_inicio(uuid), public.driver_avisar_libre(uuid, uuid), public.driver_tomar_libre(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_pase_opciones(uuid, uuid), public.driver_pase_crear(uuid, uuid, uuid, uuid), public.driver_pase_cancelar(uuid),
  public.driver_pase_responder(uuid, boolean), public.driver_llegada_pasar(uuid, uuid, uuid), public.driver_llegada_ordenar(uuid, uuid[]), public.driver_vuelta_deshacer_inicio(uuid), public.driver_avisar_libre(uuid, uuid), public.driver_tomar_libre(uuid) TO authenticated;

COMMIT;
