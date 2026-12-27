-- =============================================================================
-- 0201 · Reparto en vivo: quién llega primero, con tiempos medidos
-- =============================================================================
-- 22-dic-2026. Audios del jefe: «me da trabajo tener que asignar, cambiar, asignar,
-- cambiar de vuelta a cada conductor, porque el sistema eso lo lee mal» y «las
-- pusimos a esperar media hora… el sistema se la asignó a Juan David sabiendo que
-- Juan Esteban llegaba al aeropuerto más temprano».
--
-- Medido en producción (1 al 22-dic): ~48 vueltas al día y ~33 avisos diarios de
-- «Ya no haces una vuelta» (un conductor pierde una vuelta porque un jefe la
-- reasignó). El reparto de llegadas solo tocó el 13 % de las llegadas y de esas el
-- 36 % las terminó otro conductor o delegadas; su hora de recogida estimada cayó
-- en ±10 min de la real solo el 31 % de las veces.
--
-- Por qué falla el reparto de 0158–0166:
--   · mira cada llegada sola y trata la siguiente SALIDA de un conductor como un
--     muro: nunca propone que otro haga esa salida para que él recoja;
--   · con una vuelta en curso no mira el GPS: usa la hora planeada;
--   · no usa lo medido (route_trip_legs) para saber cuánto dura una vuelta.
--
-- QUÉ TRAE (todo aditivo; nada de lo que existe cambia de comportamiento)
--   1. app_settings: reparto_vivo, reparto_auto_cambios, reparto_conductor_toma.
--   2. route_assignments.cedida_at: «la ofrezco a un compañero».
--   3. route_driver_log + disparador: queda escrito quién cambió el conductor de
--      cada vuelta y desde dónde (jefe, propuesta, conductor, sistema).
--   4. reparto_tiempos(): lo medido por conjunto (casa↔JMC) y por franja.
--   5. reparto_vuelta() / reparto_foto_de(): la foto que lee el motor
--      (rendio-turnos/reparto-motor.js): conductores con su ubicación y vueltas
--      de −4 h a +4 h con duración medida y, si van en curso, a qué hora acaban.
--   6. admin_reparto_foto() / driver_reparto_foto() / reparto_foto_servicio().
--   7. admin_reparto_aplicar(): una propuesta entera con un toque.
--   8. driver_tomar_vuelta(): un conductor toma una vuelta sin conductor (en espera
--      o del tablero) o la de un compañero que no ha arrancado; driver_ceder_vuelta().
--   9. reparto_mover() / reparto_proponer(): lo que usa el servidor.
--
-- NO TOCA: despacho_estado, despacho_asignar, driver_take_route, driver_open_routes,
-- acomodar_eventualidades ni las horas de ninguna vuelta del jefe. Con
-- reparto_vivo = false (como nace) el servidor reparte igual que antes.
-- Para devolverlo: down_migrations/0201_reparto_en_vivo.down.sql.
-- =============================================================================
BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Ajustes
-- -----------------------------------------------------------------------------
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS reparto_vivo           boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reparto_auto_cambios   boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reparto_conductor_toma boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.app_settings.reparto_vivo IS
  '0201: el servidor reparte las llegadas en espera con el motor nuevo (cadena completa de cada conductor, tiempos medidos). false = el de 0158.';
COMMENT ON COLUMN public.app_settings.reparto_auto_cambios IS
  '0201: además de repartir, el servidor aplica solo los cambios entre conductores que ahorran espera. false = se los propone a los jefes.';
COMMENT ON COLUMN public.app_settings.reparto_conductor_toma IS
  '0201: un conductor puede tomar la vuelta sin arrancar de un compañero (queda avisado él y los jefes).';

-- -----------------------------------------------------------------------------
-- 2. «La ofrezco»
-- -----------------------------------------------------------------------------
ALTER TABLE public.route_assignments ADD COLUMN IF NOT EXISTS cedida_at timestamptz;
COMMENT ON COLUMN public.route_assignments.cedida_at IS
  '0201: su conductor la ofreció a los compañeros (sigue siendo suya hasta que otro la tome).';

-- -----------------------------------------------------------------------------
-- 3. Historial: quién cambió el conductor de una vuelta
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.route_driver_log (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      uuid        REFERENCES public.organizations(id) ON DELETE CASCADE,
  route_assignment_id  uuid,                    -- sin llave: el historial queda aunque se re-publique el día
  direction            public.trip_direction,
  planned_start_at     timestamptz,
  from_driver          uuid        REFERENCES public.driver_profiles(id) ON DELETE SET NULL,
  to_driver            uuid        REFERENCES public.driver_profiles(id) ON DELETE SET NULL,
  origen               text        NOT NULL DEFAULT 'sistema',
  actor                uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_route_driver_log_org_created ON public.route_driver_log(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_route_driver_log_route ON public.route_driver_log(route_assignment_id);
DROP TRIGGER IF EXISTS tr_route_driver_log_set_updated_at ON public.route_driver_log;
CREATE TRIGGER tr_route_driver_log_set_updated_at BEFORE UPDATE ON public.route_driver_log
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.route_driver_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_route_driver_log_select_admin ON public.route_driver_log;
CREATE POLICY p_route_driver_log_select_admin ON public.route_driver_log
  FOR SELECT USING (public.current_user_role() = 'admin' AND organization_id = public.current_user_org());
COMMENT ON TABLE public.route_driver_log IS
  '0201: cada cambio de conductor de una vuelta: de quién a quién, cuándo y desde dónde (jefe, propuesta, conductor, sistema, reparto). Solo la escribe el disparador.';

CREATE OR REPLACE FUNCTION public.ra_log_conductor()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $log$
DECLARE v_origen text; v_actor uuid; v_org uuid;
BEGIN
  IF NEW.driver_profile_id IS NOT DISTINCT FROM OLD.driver_profile_id THEN RETURN NEW; END IF;
  BEGIN
    v_origen := nullif(current_setting('rendio.origen', true), '');
    BEGIN v_actor := auth.uid(); EXCEPTION WHEN OTHERS THEN v_actor := NULL; END;
    IF v_origen IS NULL THEN
      BEGIN
        v_origen := CASE WHEN v_actor IS NULL THEN 'sistema'
                         WHEN public.current_user_role() = 'admin' THEN 'jefe'
                         WHEN public.current_user_role() = 'driver' THEN 'conductor' ELSE 'sistema' END;
      EXCEPTION WHEN OTHERS THEN v_origen := 'sistema';
      END;
    END IF;
    v_org := NEW.organization_id;
    IF v_org IS NULL THEN
      SELECT pr.organization_id INTO v_org FROM public.driver_profiles dp JOIN public.profiles pr ON pr.id = dp.profile_id
       WHERE dp.id = coalesce(NEW.driver_profile_id, OLD.driver_profile_id);
    END IF;
    INSERT INTO public.route_driver_log (organization_id, route_assignment_id, direction, planned_start_at, from_driver, to_driver, origen, actor)
    VALUES (v_org, NEW.id, NEW.direction, NEW.planned_start_at, OLD.driver_profile_id, NEW.driver_profile_id, v_origen, v_actor);
  EXCEPTION WHEN OTHERS THEN
    NULL;   -- el historial nunca frena un cambio de conductor
  END;
  RETURN NEW;
END;
$log$;
REVOKE ALL ON FUNCTION public.ra_log_conductor() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_ra_log_conductor ON public.route_assignments;
CREATE TRIGGER trg_ra_log_conductor
  AFTER UPDATE OF driver_profile_id ON public.route_assignments
  FOR EACH ROW EXECUTE FUNCTION public.ra_log_conductor();

-- -----------------------------------------------------------------------------
-- 4. Lo medido: minutos casa↔JMC por conjunto y qué tanto pesa cada franja
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reparto_tiempos(p_org uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH l AS (
    SELECT kind, minutes, from_residence_id, to_residence_id,
           CASE WHEN ref_hour < 6 THEN 0 WHEN ref_hour < 9 THEN 1 WHEN ref_hour < 12 THEN 2 WHEN ref_hour < 15 THEN 3 WHEN ref_hour < 19 THEN 4 ELSE 5 END AS b
      FROM public.route_trip_legs
     WHERE organization_id = p_org AND kind IN ('casa_aeropuerto', 'aeropuerto_casa') AND quality = 'ok'
       AND started_at > now() - interval '60 days'
  ), res AS (
    SELECT CASE WHEN kind = 'casa_aeropuerto' THEN from_residence_id ELSE to_residence_id END AS r, kind,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes) AS m, count(*) AS n
      FROM l GROUP BY 1, 2
  ), tot AS (
    SELECT kind, percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes) AS m, count(*) AS n FROM l GROUP BY 1
  ), ban AS (
    SELECT l.kind, l.b, percentile_cont(0.5) WITHIN GROUP (ORDER BY l.minutes) AS m, count(*) AS n FROM l GROUP BY 1, 2
  )
  SELECT jsonb_build_object(
    'res', coalesce((SELECT jsonb_object_agg(q.r::text, q.j) FROM (
              SELECT r, jsonb_object_agg(CASE WHEN kind = 'casa_aeropuerto' THEN 'ca' ELSE 'ac' END, round(m::numeric, 1)) AS j
                FROM res WHERE r IS NOT NULL AND n >= 3 GROUP BY r) q), '{}'::jsonb),
    -- Peso de cada franja contra la mediana de todo el día (solo con 15 viajes o más).
    'banda', coalesce((SELECT jsonb_object_agg(CASE WHEN t.kind = 'casa_aeropuerto' THEN 'ca' ELSE 'ac' END,
                (SELECT jsonb_agg(coalesce((SELECT round((b2.m / nullif(t.m, 0))::numeric, 2) FROM ban b2
                                             WHERE b2.kind = t.kind AND b2.b = g.i AND b2.n >= 15), 1) ORDER BY g.i)
                   FROM generate_series(0, 5) g(i)))
              FROM tot t WHERE t.n >= 30), '{}'::jsonb),
    'n', (SELECT count(*) FROM l));
$$;
REVOKE ALL ON FUNCTION public.reparto_tiempos(uuid) FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.reparto_tiempos(uuid) IS
  '0201: de route_trip_legs (60 días, «ok»): mediana casa→JMC (ca) y JMC→casa (ac) por conjunto con 3+ viajes, y el peso de cada franja (0–6, 6–9, 9–12, 12–15, 15–19, 19–24) contra la mediana del día.';

-- Minutos de un tramo con lo medido; si no hay, la cuenta del tablero (km × 1,4 a 30 km/h).
CREATE OR REPLACE FUNCTION public.reparto_leg(p_t jsonb, p_hora int,
  a_res uuid, a_lat double precision, a_lng double precision, a_air boolean,
  b_res uuid, b_lat double precision, b_lng double precision, b_air boolean,
  p_tf numeric, p_af numeric)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE v numeric; km double precision; v_b int; v_k text; v_w numeric := 1;
BEGIN
  IF a_air AND b_air THEN RETURN 0; END IF;
  IF NOT a_air AND NOT b_air AND a_res IS NOT NULL AND a_res = b_res THEN RETURN 0; END IF;
  IF a_air OR b_air THEN
    v_k := CASE WHEN b_air THEN 'ca' ELSE 'ac' END;
    v_b := CASE WHEN p_hora < 6 THEN 0 WHEN p_hora < 9 THEN 1 WHEN p_hora < 12 THEN 2 WHEN p_hora < 15 THEN 3 WHEN p_hora < 19 THEN 4 ELSE 5 END;
    v_w := coalesce((p_t #>> ARRAY['banda', v_k, v_b::text])::numeric, 1);
    v := (p_t #>> ARRAY['res', coalesce(CASE WHEN b_air THEN a_res ELSE b_res END::text, '-'), v_k])::numeric;
    IF v IS NOT NULL THEN RETURN greatest(2, v * v_w); END IF;
  END IF;
  km := public.tramo_km(a_lat, a_lng, b_lat, b_lng);
  IF km IS NULL THEN RETURN 15; END IF;
  RETURN greatest(2, km * 1.4 / 30 * 60) * coalesce(p_tf, 1.05) * CASE WHEN a_air OR b_air THEN coalesce(p_af, 1) * v_w ELSE 1 END;
END;
$$;
REVOKE ALL ON FUNCTION public.reparto_leg(jsonb, int, uuid, double precision, double precision, boolean, uuid, double precision, double precision, boolean, numeric, numeric) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5a. Una vuelta, como la lee el motor
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reparto_vuelta(p_ra uuid, p_org uuid, p_now timestamptz,
  p_ap_lat double precision, p_ap_lng double precision, p_srv int, p_t jsonb, p_tf numeric, p_af numeric, p_despacho boolean)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ra public.route_assignments%ROWTYPE;
  s record; g record;
  v_sal boolean; v_hora int;
  v_n int := 0; v_hechas int := 0; v_tocadas int := 0; v_abordo int := 0;
  v_t0 timestamptz; v_lim timestamptz; v_sale timestamptz;
  v_eta1 timestamptz; v_etaN timestamptz; v_etas boolean := true;
  -- la cadena planeada
  pr uuid; pla double precision; plo double precision; pair boolean;
  v_dur numeric := 0; v_leg numeric;
  i_res uuid; i_lat double precision; i_lng double precision;
  f_res uuid; f_lat double precision; f_lng double precision;
  -- lo que falta, si va en curso: desde la última marca
  k_at timestamptz; k_res uuid; k_lat double precision; k_lng double precision; k_air boolean := false;
  -- el punto al que va ahora mismo (la primera parada sin resolver, o JMC)
  n_res uuid; n_lat double precision; n_lng double precision; n_air boolean := false;
  v_rest numeric := 0; v_primer numeric; v_ultima timestamptz; v_legf numeric;
  v_quien text := ''; v_lugar1 text; v_lugarN text; v_vuelo text;
  v_estado text := 'pendiente'; v_fin_est timestamptz;
  v_jmc_ini numeric := 0; v_fin_jmc numeric := 0; v_tom timestamptz;
BEGIN
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_ra;
  IF ra.id IS NULL THEN RETURN NULL; END IF;
  v_sal := ra.direction = 'home_to_airport';
  v_hora := extract(hour FROM ra.planned_start_at AT TIME ZONE 'America/Bogota')::int;
  IF v_sal THEN pair := false; ELSE pr := NULL; pla := p_ap_lat; plo := p_ap_lng; pair := true; END IF;
  -- En una llegada el punto de partida de «lo que falta» es JMC hasta que entregue a alguien.
  IF NOT v_sal THEN k_res := NULL; k_lat := p_ap_lat; k_lng := p_ap_lng; k_air := true; END IF;

  FOR s IN
    SELECT x.stop_order, x.status, x.estimated_arrival_at AS eta, x.actual_arrival_at AS arr, x.actual_pickup_at AS pick, x.actual_dropoff_at AS dropo,
           coalesce(y.residence_id, x.guest_residence_id) AS res,
           coalesce(y.pickup_latitude, x.guest_lat) AS lat, coalesce(y.pickup_longitude, x.guest_lng) AS lng,
           split_part(coalesce(pf.full_name, x.guest_name, 'Tripulante'), ' ', 1) AS nom,
           coalesce(rz.name, nullif(btrim(split_part(y.pickup_address, ',', 1)), ''), nullif(btrim(x.guest_place), ''), '') AS lugar,
           y.id AS rid, y.required_arrival_at AS req, y.flight_code, coalesce(y.ground_ops, false) AS tierra, y.reserve_place
      FROM public.route_stops x
      LEFT JOIN public.reservations y        ON y.id = x.reservation_id
      LEFT JOIN public.auxiliar_profiles ap  ON ap.id = y.auxiliar_profile_id
      LEFT JOIN public.profiles pf           ON pf.id = ap.profile_id
      LEFT JOIN public.residences rz         ON rz.id = coalesce(y.residence_id, x.guest_residence_id)
     WHERE x.route_assignment_id = p_ra AND (x.reservation_id IS NULL OR y.cancelled_at IS NULL)
     ORDER BY x.stop_order
  LOOP
    v_n := v_n + 1;
    v_quien := v_quien || CASE WHEN v_n > 1 THEN ', ' ELSE '' END || s.nom;
    IF v_n = 1 THEN v_lugar1 := s.lugar; i_res := s.res; i_lat := s.lat; i_lng := s.lng; v_eta1 := s.eta; END IF;
    v_lugarN := s.lugar; f_res := s.res; f_lat := s.lat; f_lng := s.lng; v_etaN := s.eta;
    IF s.eta IS NULL THEN v_etas := false; END IF;
    IF s.status IN ('delivered', 'no_show') THEN v_hechas := v_hechas + 1; END IF;
    IF s.status <> 'pending' OR s.arr IS NOT NULL OR s.pick IS NOT NULL THEN v_tocadas := v_tocadas + 1; END IF;
    v_ultima := greatest(coalesce(v_ultima, '-infinity'), coalesce(s.dropo, s.pick, s.arr, '-infinity'));
    IF v_vuelo IS NULL AND nullif(btrim(s.flight_code), '') IS NOT NULL THEN v_vuelo := upper(btrim(s.flight_code)); END IF;

    -- La cadena planeada: de casa en casa (salida) o de JMC a las casas (llegada).
    IF v_sal THEN
      IF v_n > 1 THEN v_dur := v_dur + p_srv + public.reparto_leg(p_t, v_hora, pr, pla, plo, false, s.res, s.lat, s.lng, false, p_tf, p_af); END IF;
      v_lim := least(coalesce(v_lim, 'infinity'), coalesce(s.req, 'infinity'));
    ELSE
      v_dur := v_dur + public.reparto_leg(p_t, v_hora, pr, pla, plo, pair, s.res, s.lat, s.lng, false, p_tf, p_af) + p_srv;
      v_sale := greatest(coalesce(v_sale, '-infinity'), CASE
        WHEN s.rid IS NULL THEN ra.planned_start_at
        WHEN nullif(btrim(s.flight_code), '') IS NULL OR s.tierra OR s.reserve_place IS NOT NULL THEN s.req
        ELSE coalesce(public.reub_baja(p_org, s.flight_code, s.req), s.req) + make_interval(mins => coalesce(public.flight_deplane_min(s.flight_code), 20)) END);
    END IF;

    -- Lo que falta: las paradas sin resolver, desde la última resuelta.
    IF v_sal THEN
      IF s.status IN ('picked_up', 'delivered', 'no_show') OR s.pick IS NOT NULL THEN
        k_at := coalesce(s.pick, s.arr, k_at); k_res := s.res; k_lat := s.lat; k_lng := s.lng; k_air := false; v_rest := 0; v_primer := NULL;
        IF s.status IN ('picked_up', 'delivered') THEN v_abordo := v_abordo + 1; END IF;
      ELSE
        v_leg := CASE WHEN k_lat IS NULL THEN 0 ELSE public.reparto_leg(p_t, v_hora, k_res, k_lat, k_lng, k_air, s.res, s.lat, s.lng, false, p_tf, p_af) END;
        IF s.arr IS NOT NULL THEN v_leg := 0; k_at := s.arr; END IF;     -- ya está en la puerta
        IF v_primer IS NULL THEN v_primer := v_leg; n_res := s.res; n_lat := s.lat; n_lng := s.lng; n_air := false; END IF;
        v_rest := v_rest + v_leg + p_srv;
        k_res := s.res; k_lat := s.lat; k_lng := s.lng; k_air := false;
      END IF;
    ELSE
      IF s.status = 'delivered' THEN
        k_at := coalesce(s.dropo, k_at); k_res := s.res; k_lat := s.lat; k_lng := s.lng; k_air := false; v_rest := 0; v_primer := NULL;
      ELSIF s.status <> 'no_show' THEN
        IF s.status = 'picked_up' OR s.pick IS NOT NULL THEN v_abordo := v_abordo + 1; k_at := greatest(coalesce(k_at, s.pick), s.pick); END IF;
        v_leg := public.reparto_leg(p_t, v_hora, k_res, k_lat, k_lng, k_air, s.res, s.lat, s.lng, false, p_tf, p_af);
        IF v_primer IS NULL THEN v_primer := v_leg; n_res := s.res; n_lat := s.lat; n_lng := s.lng; n_air := false; END IF;
        v_rest := v_rest + v_leg + p_srv;
        k_res := s.res; k_lat := s.lat; k_lng := s.lng; k_air := false;
      END IF;
    END IF;
    pr := s.res; pla := s.lat; plo := s.lng; pair := false;
  END LOOP;
  IF v_n = 0 THEN RETURN NULL; END IF;

  IF v_sal THEN
    v_leg := public.reparto_leg(p_t, v_hora, f_res, f_lat, f_lng, false, NULL, p_ap_lat, p_ap_lng, true, p_tf, p_af);
    -- Las horas que puso el jefe mandan sobre el modelo: de la primera recogida a la última.
    IF v_etas AND v_etaN >= v_eta1 THEN v_dur := greatest(v_dur, extract(epoch FROM v_etaN - v_eta1) / 60.0); END IF;
    v_dur := v_dur + p_srv + v_leg;
    v_legf := CASE WHEN k_lat IS NULL THEN v_leg ELSE public.reparto_leg(p_t, v_hora, k_res, k_lat, k_lng, false, NULL, p_ap_lat, p_ap_lng, true, p_tf, p_af) END;
    -- Con todos a bordo, a donde va ahora es JMC.
    IF v_primer IS NULL THEN v_primer := v_legf; n_res := NULL; n_lat := p_ap_lat; n_lng := p_ap_lng; n_air := true; END IF;
    v_rest := v_rest + v_legf;
    v_t0 := coalesce(v_eta1, ra.planned_start_at);
    v_lim := CASE WHEN v_lim = 'infinity' THEN ra.deadline_at ELSE v_lim END;
    v_jmc_ini := public.reparto_leg(p_t, v_hora, NULL, p_ap_lat, p_ap_lng, true, i_res, i_lat, i_lng, false, p_tf, p_af);
  ELSE
    v_dur := greatest(1, v_dur - p_srv);
    v_t0 := coalesce(nullif(v_sale, '-infinity'), ra.planned_start_at);
    v_fin_jmc := public.reparto_leg(p_t, v_hora, f_res, f_lat, f_lng, false, NULL, p_ap_lat, p_ap_lng, true, p_tf, p_af);
  END IF;

  -- Estado. route_assignments.status se queda en 'planned': lo real está en las paradas.
  IF ra.status = 'completed' OR v_hechas = v_n THEN
    v_estado := 'hecha';
    v_fin_est := coalesce(ra.actual_end_at, nullif(v_ultima, '-infinity'), least(v_t0 + make_interval(secs => (v_dur * 60)::int), p_now));
  ELSIF ra.status = 'in_progress' OR v_tocadas > 0 THEN
    v_estado := 'curso';
    IF NOT v_sal AND v_abordo = 0 AND v_hechas = 0 THEN
      -- Está en JMC esperando a que salgan: arranca cuando salgan.
      v_fin_est := greatest(p_now + interval '2 minutes', v_t0) + make_interval(secs => (v_dur * 60)::int);
    ELSE
      -- Desde la última marca, lo que falta; y nunca menos que lo que falta después del tramo que va haciendo.
      v_fin_est := greatest(coalesce(k_at, greatest(p_now, v_t0)) + make_interval(secs => (v_rest * 60)::int),
                            p_now + make_interval(secs => (greatest(1, v_rest - coalesce(v_primer, 0)) * 60)::int));
      -- Con GPS de los últimos 2 min se sabe mejor: de donde va al punto siguiente, y de ahí lo que falta.
      IF ra.driver_profile_id IS NOT NULL AND n_lat IS NOT NULL THEN
        SELECT dl.latitude, dl.longitude INTO g FROM public.driver_locations dl
         WHERE dl.driver_profile_id = ra.driver_profile_id AND dl.recorded_at > p_now - interval '2 minutes' AND dl.recorded_at <= p_now + interval '1 minute'
         ORDER BY dl.recorded_at DESC LIMIT 1;
        IF g.latitude IS NOT NULL THEN
          v_fin_est := p_now + make_interval(secs => ((
            CASE WHEN abs(g.latitude - n_lat) < 0.0015 AND abs(g.longitude - n_lng) < 0.0015 THEN 0     -- ya está ahí
                 ELSE public.reparto_leg(p_t, v_hora, NULL, g.latitude, g.longitude, false, n_res, n_lat, n_lng, n_air, p_tf, p_af) END
            + greatest(0, v_rest - coalesce(v_primer, 0))) * 60)::int);
        END IF;
      END IF;
    END IF;
  END IF;

  -- Una llegada en espera se puede tomar cuando ya está por salir (regla de 0165).
  v_tom := CASE WHEN NOT v_sal AND ra.pool AND ra.driver_profile_id IS NULL AND p_despacho THEN ra.planned_start_at - interval '40 minutes' END;

  RETURN jsonb_build_object(
    'ra', ra.id, 'tipo', CASE WHEN v_sal THEN 'sal' ELSE 'lle' END, 'dp', ra.driver_profile_id,
    'delegada', ra.delegated_at IS NOT NULL, 'pool', coalesce(ra.pool, false), 'jefe', ra.jefe_at IS NOT NULL OR NOT coalesce(ra.auto_created, false),
    'cedida', ra.cedida_at IS NOT NULL, 'borrador', ra.status = 'draft',
    'estado', v_estado, 'inicio', ra.planned_start_at, 't0', v_t0, 'limite', v_lim,
    'dur', round(v_dur, 1), 'jmc_ini', round(v_jmc_ini, 1), 'fin_jmc', round(v_fin_jmc, 1),
    'ini', CASE WHEN v_sal THEN jsonb_build_object('lat', i_lat, 'lng', i_lng, 'air', false) ELSE jsonb_build_object('lat', p_ap_lat, 'lng', p_ap_lng, 'air', true) END,
    'fin', CASE WHEN v_sal THEN jsonb_build_object('lat', p_ap_lat, 'lng', p_ap_lng, 'air', true) ELSE jsonb_build_object('lat', f_lat, 'lng', f_lng, 'air', false) END,
    'fin_est', v_fin_est, 'pax', v_n, 'quien', v_quien,
    'zona', CASE WHEN v_n > 1 AND v_lugar1 IS DISTINCT FROM v_lugarN AND coalesce(v_lugar1, '') <> '' THEN v_lugar1 || ' → ' || coalesce(v_lugarN, '') ELSE coalesce(v_lugarN, '') END,
    'vuelo', v_vuelo, 'tomable_desde', v_tom);
END;
$$;
REVOKE ALL ON FUNCTION public.reparto_vuelta(uuid, uuid, timestamptz, double precision, double precision, int, jsonb, numeric, numeric, boolean) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5b. La foto de una organización
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reparto_foto_de(p_org uuid, p_now timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s record; v_ap_lat double precision; v_ap_lng double precision;
  v_t jsonb; v_vueltas jsonb; v_cond jsonb := '[]'::jsonb;
  v_apoyo uuid; v_loc timestamp; v_borde timestamptz; v_mins int;
  v_sig uuid[] := ARRAY[]::uuid[]; v_hay_sig boolean := false;
  d record; g record;
BEGIN
  IF p_org IS NULL THEN RETURN NULL; END IF;
  -- (LEFT JOIN: siempre hay una fila, aunque app_settings estuviera vacía)
  SELECT coalesce(a.despacho_activo, false) AS desp, coalesce(a.despacho_horizonte_min, 20) AS hor, coalesce(a.despacho_espera_max_min, 15) AS esp,
         coalesce(a.route_default_capacity, 4) AS cap, coalesce(a.route_service_min, 2) AS srv,
         coalesce(a.route_traffic_factor, 1.05) AS tf, coalesce(a.route_airport_factor, 1) AS af,
         coalesce(a.route_night_cutoff_min, 120) AS corte,
         coalesce(a.reparto_vivo, false) AS vivo, coalesce(a.reparto_auto_cambios, false) AS auto, coalesce(a.reparto_conductor_toma, true) AS toma
    INTO s FROM (SELECT 1) uno LEFT JOIN public.app_settings a ON a.id = 'singleton';
  SELECT a.latitude, a.longitude INTO v_ap_lat, v_ap_lng FROM public.airports a WHERE a.organization_id = p_org ORDER BY a.created_at LIMIT 1;
  v_ap_lat := coalesce(v_ap_lat, 6.1715); v_ap_lng := coalesce(v_ap_lng, -75.4270);
  v_t := public.reparto_tiempos(p_org);

  SELECT coalesce(jsonb_agg(z.j ORDER BY z.ini), '[]'::jsonb) INTO v_vueltas
    FROM (
      SELECT ra.planned_start_at AS ini,
             public.reparto_vuelta(ra.id, p_org, p_now, v_ap_lat, v_ap_lng, s.srv, v_t, s.tf, s.af, s.desp) AS j
        FROM public.route_assignments ra
       WHERE ra.planned_start_at BETWEEN p_now - interval '4 hours' AND p_now + interval '4 hours'
         AND ra.status IN ('draft', 'planned', 'in_progress', 'completed')
         AND (ra.organization_id = p_org OR (ra.organization_id IS NULL AND EXISTS (
               SELECT 1 FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
                 JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id JOIN public.profiles pr ON pr.id = ap.profile_id
                WHERE rs.route_assignment_id = ra.id AND pr.organization_id = p_org)))
    ) z WHERE z.j IS NOT NULL;

  -- El cambio de turno que viene (14:00 o el corte de madrugada, hora de Bogotá).
  v_loc := p_now AT TIME ZONE 'America/Bogota';
  v_mins := (extract(hour FROM v_loc) * 60 + extract(minute FROM v_loc))::int;
  v_borde := (CASE WHEN v_mins < s.corte THEN v_loc::date + make_interval(mins => s.corte)
                   WHEN v_mins < 14 * 60 THEN v_loc::date + interval '14 hours'
                   ELSE v_loc::date + interval '1 day' + make_interval(mins => s.corte) END) AT TIME ZONE 'America/Bogota';
  IF v_borde - p_now <= interval '3 hours' THEN
    SELECT coalesce(array_agg(dp.id), ARRAY[]::uuid[]) INTO v_sig
      FROM public.conductores_del_turno(p_org, v_borde + interval '1 minute') c JOIN public.driver_profiles dp ON dp.profile_id = c.profile_id;
    -- Sin horario publicado del turno que sigue no se sabe quién sale ni quién entra: nadie queda limitado.
    v_hay_sig := cardinality(v_sig) > 0;
  END IF;

  v_apoyo := public.apoyo_de_turno(p_org, p_now);
  FOR d IN
    SELECT z.dp, bool_or(z.turno) AS turno, max(z.cupo)::int AS cupo, max(z.veh::text)::uuid AS veh
      FROM (
        SELECT sh.driver_id AS dp, true AS turno, least(coalesce(v.capacity, s.cap), 4)::int AS cupo, sh.vehicle_id AS veh
          FROM public.shifts sh LEFT JOIN public.vehicles v ON v.id = sh.vehicle_id
         WHERE sh.organization_id = p_org AND sh.status::text IN ('active', 'closing') AND sh.start_at > p_now - interval '16 hours'
        UNION ALL
        SELECT v_apoyo, false, least(s.cap, 4)::int, NULL::uuid WHERE v_apoyo IS NOT NULL
        UNION ALL
        SELECT (x.j ->> 'dp')::uuid, false, least(s.cap, 4)::int, NULL::uuid
          FROM jsonb_array_elements(v_vueltas) x(j)
         WHERE x.j ->> 'dp' IS NOT NULL AND NOT (x.j ->> 'delegada')::boolean AND x.j ->> 'estado' <> 'hecha'
        UNION ALL
        SELECT u, false, least(s.cap, 4)::int, NULL::uuid FROM unnest(v_sig) u WHERE v_borde - p_now <= interval '90 minutes'
      ) z
      JOIN public.driver_profiles dpp ON dpp.id = z.dp
      JOIN public.profiles pp ON pp.id = dpp.profile_id AND pp.organization_id = p_org AND pp.deleted_at IS NULL
     GROUP BY z.dp
  LOOP
    SELECT dl.latitude, dl.longitude, dl.recorded_at INTO g FROM public.driver_locations dl
     WHERE dl.driver_profile_id = d.dp AND dl.recorded_at > p_now - interval '20 minutes' AND dl.recorded_at <= p_now + interval '1 minute'
     ORDER BY dl.recorded_at DESC LIMIT 1;
    v_cond := v_cond || (
      SELECT jsonb_build_object(
        'dp', d.dp, 'perfil', pr.id, 'nombre', public.short_name(pr.full_name), 'corto', initcap(split_part(btrim(pr.full_name), ' ', 1)) ||
          coalesce(' ' || nullif(initcap(split_part(btrim(pr.full_name), ' ', 2)), ''), ''),
        'turno', d.turno, 'apoyo', d.dp IS NOT DISTINCT FROM v_apoyo, 'cupo', d.cupo,
        'placa', (SELECT coalesce(v.license_plate, v.internal_code) FROM public.vehicles v WHERE v.id = d.veh),
        'tel', pr.phone,
        'gps', CASE WHEN g.recorded_at IS NULL THEN NULL ELSE jsonb_build_object('lat', g.latitude, 'lng', g.longitude,
                 'seg', greatest(0, extract(epoch FROM p_now - g.recorded_at))::int,
                 'air', abs(g.latitude - v_ap_lat) < 0.012 AND abs(g.longitude - v_ap_lng) < 0.012) END,
        -- se le acaba el turno: no está en el horario del que sigue
        'hasta', CASE WHEN v_hay_sig AND NOT (d.dp = ANY (v_sig)) AND d.dp IS DISTINCT FROM v_apoyo THEN v_borde + interval '30 minutes' END,
        -- todavía no entra: está en el horario del que sigue y no ha abierto turno
        'desde', CASE WHEN v_hay_sig AND d.dp = ANY (v_sig) AND NOT d.turno
                       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_vueltas) x(j) WHERE (x.j ->> 'dp')::uuid = d.dp AND (x.j ->> 't0')::timestamptz < v_borde - interval '15 minutes' AND x.j ->> 'estado' <> 'hecha')
                      THEN v_borde END)
        FROM public.driver_profiles dp JOIN public.profiles pr ON pr.id = dp.profile_id WHERE dp.id = d.dp);
  END LOOP;

  RETURN jsonb_build_object(
    'org', p_org, 'ahora', p_now,
    'aeropuerto', jsonb_build_object('lat', v_ap_lat, 'lng', v_ap_lng),
    'cfg', jsonb_build_object('horizonte', s.hor, 'esperaMax', s.esp, 'trafico', s.tf, 'factorJmc', s.af),
    'modo', jsonb_build_object('despacho', s.desp, 'vivo', s.vivo, 'auto', s.auto, 'toma', s.toma),
    'medido', jsonb_build_object('viajes', v_t -> 'n', 'conjuntos', (SELECT count(*) FROM jsonb_object_keys(v_t -> 'res'))),
    'conductores', v_cond, 'vueltas', v_vueltas);
END;
$$;
REVOKE ALL ON FUNCTION public.reparto_foto_de(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reparto_foto_de(uuid, timestamptz) TO service_role;
COMMENT ON FUNCTION public.reparto_foto_de(uuid, timestamptz) IS
  '0201: la foto del reparto en vivo de una organización: conductores (turno, apoyo, GPS de los últimos 20 min, cuándo entran o salen) y vueltas de −4 h a +4 h con su duración medida, su estado leído de las paradas y, si van en curso, a qué hora acaban.';

-- -----------------------------------------------------------------------------
-- 6. Quién la puede leer
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_reparto_foto()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.current_user_org() IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un jefe ve el reparto' USING ERRCODE = '42501';
  END IF;
  RETURN public.reparto_foto_de(public.current_user_org(), now());
END;
$$;
REVOKE ALL ON FUNCTION public.admin_reparto_foto() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reparto_foto() TO authenticated;

CREATE OR REPLACE FUNCTION public.driver_reparto_foto()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_dp uuid := public.my_driver_profile_id(); v_f jsonb;
BEGIN
  IF v_dp IS NULL OR public.current_user_org() IS NULL THEN RETURN NULL; END IF;
  v_f := public.reparto_foto_de(public.current_user_org(), now());
  IF v_f IS NULL THEN RETURN NULL; END IF;
  -- El conductor no ve el teléfono de los compañeros por aquí (para eso está la entrega de turno).
  v_f := jsonb_set(v_f, '{conductores}', coalesce((SELECT jsonb_agg(c.j - 'tel' - 'perfil') FROM jsonb_array_elements(v_f -> 'conductores') c(j)), '[]'::jsonb));
  RETURN jsonb_set(v_f, '{yo}', to_jsonb(v_dp)) #- '{medido}';
END;
$$;
REVOKE ALL ON FUNCTION public.driver_reparto_foto() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_reparto_foto() TO authenticated;

-- Para la Edge Function: una foto por organización con llegadas en espera.
CREATE OR REPLACE FUNCTION public.reparto_foto_servicio()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE s record; o record; v_out jsonb := '[]'::jsonb;
BEGIN
  SELECT coalesce(despacho_activo, false) AS desp, coalesce(reparto_vivo, false) AS vivo, coalesce(reparto_auto_cambios, false) AS auto
    INTO s FROM public.app_settings WHERE id = 'singleton';
  IF NOT coalesce(s.desp, false) OR NOT coalesce(s.vivo, false) THEN
    RETURN jsonb_build_object('vivo', false, 'auto', false, 'fotos', v_out);
  END IF;
  FOR o IN
    SELECT DISTINCT ra.organization_id AS org FROM public.route_assignments ra
     WHERE ra.direction = 'airport_to_home' AND ra.pool AND ra.driver_profile_id IS NULL
       AND ra.status = 'planned' AND ra.delegated_at IS NULL AND ra.organization_id IS NOT NULL
       AND ra.planned_start_at BETWEEN now() - interval '3 hours' AND now() + interval '4 hours'
  LOOP
    v_out := v_out || public.reparto_foto_de(o.org, now());
  END LOOP;
  RETURN jsonb_build_object('vivo', true, 'auto', s.auto, 'fotos', v_out);
END;
$$;
REVOKE ALL ON FUNCTION public.reparto_foto_servicio() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reparto_foto_servicio() TO service_role;

-- -----------------------------------------------------------------------------
-- 7. El jefe aplica una propuesta entera con un toque
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_reparto_aplicar(p_movidas jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE m jsonb; v_out jsonb := '[]'::jsonb; v_ok int := 0; v_r jsonb;
BEGIN
  IF public.current_user_org() IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un jefe aplica el reparto' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_movidas) IS DISTINCT FROM 'array' OR jsonb_array_length(p_movidas) = 0 THEN
    RAISE EXCEPTION 'No hay cambios para aplicar' USING ERRCODE = 'P0001';
  END IF;
  IF jsonb_array_length(p_movidas) > 30 THEN RAISE EXCEPTION 'Demasiados cambios de una vez' USING ERRCODE = 'P0001'; END IF;
  PERFORM set_config('rendio.origen', 'propuesta', true);
  FOR m IN SELECT * FROM jsonb_array_elements(p_movidas) LOOP
    BEGIN
      v_r := public.admin_route_set_driver((m ->> 'ra')::uuid, (m ->> 'a')::uuid);
      UPDATE public.route_assignments SET cedida_at = NULL WHERE id = (m ->> 'ra')::uuid AND cedida_at IS NOT NULL;
      v_ok := v_ok + 1;
      v_out := v_out || jsonb_build_object('ra', m ->> 'ra', 'ok', true);
    EXCEPTION WHEN OTHERS THEN
      v_out := v_out || jsonb_build_object('ra', m ->> 'ra', 'ok', false, 'error', SQLERRM);
    END;
  END LOOP;
  PERFORM set_config('rendio.origen', '', true);
  RETURN jsonb_build_object('aplicados', v_ok, 'total', jsonb_array_length(p_movidas), 'detalle', v_out);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_reparto_aplicar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reparto_aplicar(jsonb) TO authenticated;
COMMENT ON FUNCTION public.admin_reparto_aplicar(jsonb) IS
  '0201: aplica los cambios de una propuesta del reparto ([{ra, a}]) con admin_route_set_driver, uno por uno: el que no se pueda (la vuelta ya arrancó) se devuelve con su error y los demás quedan. Avisa como siempre a conductores y tripulantes.';

-- -----------------------------------------------------------------------------
-- 8. El conductor toma y ofrece
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_tomar_vuelta(p_route uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dp   uuid := public.my_driver_profile_id();
  v_org  uuid := public.current_user_org();
  ra     public.route_assignments;
  v_prev_dp uuid; v_prev uuid; v_prev_nom text;
  v_me   text; v_full text; v_pl text; v_hora text; v_quien text; v_tipo text;
  v_sello text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS');
  c record;
BEGIN
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor toma vueltas' USING ERRCODE = '42501'; END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route FOR UPDATE;
  IF ra.id IS NULL OR NOT (coalesce(ra.organization_id = v_org, false) OR EXISTS (
       SELECT 1 FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
       JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id JOIN public.profiles pr ON pr.id = ap.profile_id
        WHERE rs.route_assignment_id = ra.id AND pr.organization_id = v_org)) THEN
    RAISE EXCEPTION 'Esta vuelta ya no está disponible' USING ERRCODE = 'P0001';
  END IF;
  IF ra.driver_profile_id = v_dp THEN RETURN jsonb_build_object('id', ra.id, 'ya', true); END IF;
  -- Sin conductor y en espera: el camino de siempre (0166), con sus reglas y avisos.
  IF ra.driver_profile_id IS NULL AND ra.pool AND ra.status = 'planned' AND ra.delegated_at IS NULL THEN
    PERFORM set_config('rendio.origen', 'conductor', true);
    PERFORM public.driver_take_route(p_route);
    PERFORM set_config('rendio.origen', '', true);
    RETURN jsonb_build_object('id', ra.id, 'tomada', true, 'de', NULL);
  END IF;
  IF ra.delegated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esta vuelta la hace alguien de afuera: Coordinación la delegó' USING ERRCODE = 'P0001';
  END IF;
  IF ra.status NOT IN ('draft', 'planned')
     OR EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND (x.status <> 'pending' OR x.actual_arrival_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'Esa vuelta ya arrancó' USING ERRCODE = 'P0001';
  END IF;
  IF ra.planned_start_at < now() - interval '2 hours' THEN
    RAISE EXCEPTION 'Esta vuelta ya pasó' USING ERRCODE = 'P0001';
  END IF;
  v_prev_dp := ra.driver_profile_id;
  IF v_prev_dp IS NULL THEN
    -- Una vuelta del tablero que quedó sin conductor: solo si el día ya está publicado.
    IF ra.status = 'draft' AND NOT EXISTS (
         SELECT 1 FROM public.route_published_days d WHERE d.organization_id = v_org
            AND d.day IN ((ra.planned_start_at AT TIME ZONE 'America/Bogota')::date, (ra.planned_start_at AT TIME ZONE 'America/Bogota')::date - 1)) THEN
      RAISE EXCEPTION 'Esa vuelta todavía no está publicada' USING ERRCODE = 'P0001';
    END IF;
    IF ra.planned_start_at > now() + interval '12 hours' THEN
      RAISE EXCEPTION 'Todavía no: se puede tomar cuando falten 12 horas o menos' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    -- La de un compañero en borrador todavía la está armando un jefe: no se toca.
    IF ra.status = 'draft' THEN
      RAISE EXCEPTION 'Esa vuelta todavía no está publicada' USING ERRCODE = 'P0001';
    END IF;
    IF NOT coalesce((SELECT reparto_conductor_toma FROM public.app_settings WHERE id = 'singleton'), true) THEN
      RAISE EXCEPTION 'Esta vuelta ya la tiene otro conductor: pídele el cambio a Coordinación' USING ERRCODE = 'P0001';
    END IF;
    IF ra.planned_start_at > now() + interval '3 hours' THEN
      RAISE EXCEPTION 'Todavía no: la vuelta de un compañero se puede tomar cuando falten 3 horas o menos' USING ERRCODE = 'P0001';
    END IF;
    SELECT dp.profile_id, split_part(pr.full_name, ' ', 1) INTO v_prev, v_prev_nom
      FROM public.driver_profiles dp JOIN public.profiles pr ON pr.id = dp.profile_id WHERE dp.id = v_prev_dp;
  END IF;

  PERFORM set_config('rendio.origen', 'conductor', true);
  UPDATE public.route_assignments
     SET driver_profile_id = v_dp, status = 'planned', vehicle_id = NULL, cedida_at = NULL, updated_at = now()
   WHERE id = ra.id;
  PERFORM set_config('rendio.origen', '', true);
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route;      -- con el carro de su turno (0124)
  PERFORM public.route_sync_assigned(ra.id);
  PERFORM public.sync_calculated_pickup(rs.reservation_id) FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id AND rs.reservation_id IS NOT NULL;

  SELECT pr.full_name INTO v_full FROM public.profiles pr WHERE pr.id = auth.uid();
  v_me := split_part(coalesce(v_full, 'Tu conductor'), ' ', 1);
  SELECT coalesce(v.license_plate, v.internal_code) INTO v_pl FROM public.vehicles v WHERE v.id = ra.vehicle_id;
  v_tipo := CASE WHEN ra.direction = 'home_to_airport' THEN 'salida' ELSE 'llegada' END;
  SELECT public.hm_bog(CASE WHEN ra.direction = 'airport_to_home' THEN ra.planned_start_at ELSE coalesce(min(rs.estimated_arrival_at), ra.planned_start_at) END),
         string_agg(split_part(coalesce(pr.full_name, rs.guest_name, 'Tripulante'), ' ', 1), ', ' ORDER BY rs.stop_order)
    INTO v_hora, v_quien
    FROM public.route_stops rs
    LEFT JOIN public.reservations r ON r.id = rs.reservation_id
    LEFT JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
    LEFT JOIN public.profiles pr ON pr.id = ap.profile_id
   WHERE rs.route_assignment_id = ra.id AND (rs.reservation_id IS NULL OR r.cancelled_at IS NULL);

  -- Una llegada: queda escrito que la tomó un conductor (el sistema no se la quita, 0165).
  IF ra.direction = 'airport_to_home' THEN
    INSERT INTO public.arrival_dispatch_log (organization_id, route_assignment_id, driver_profile_id, kind, pickup_at, wait_min, who, detail)
    VALUES (coalesce(ra.organization_id, v_org), ra.id, v_dp, 'tomada', ra.planned_start_at, 0, v_quien,
            jsonb_build_object('por', 'conductor', 'de', v_prev_dp));
  END IF;

  FOR c IN
    SELECT r.id, ap.profile_id AS crew, rs.estimated_arrival_at AS at
      FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
      JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
     WHERE rs.route_assignment_id = ra.id AND r.cancelled_at IS NULL
  LOOP
    PERFORM public.trip_notify(c.crew,
      CASE WHEN v_prev IS NOT NULL THEN 'Te cambiamos el conductor 🔄' ELSE v_me || ' te recoge 🚗' END,
      CASE WHEN ra.direction = 'home_to_airport'
           THEN CASE WHEN v_prev IS NOT NULL THEN 'Ahora te recoge ' || v_me ELSE 'Te recoge' END || coalesce(' a las ' || public.hm_bog(c.at), '') || coalesce(' en el carro ' || v_pl, '') || '.'
           ELSE CASE WHEN v_prev IS NOT NULL THEN 'Ahora te espera ' || v_me ELSE 'Te espera' END || ' ' || coalesce(public.lugar_del_regreso(c.id), 'en JMC cuando aterrices') || coalesce(' (carro ' || v_pl || ')', '') || '.' END,
      '/#/viaje?r=' || c.id::text, 'tomar:' || ra.id::text || ':' || c.id::text || ':' || v_sello);
  END LOOP;
  IF v_prev IS NOT NULL THEN
    PERFORM public.trip_notify(v_prev, v_me || ' tomó tu vuelta de las ' || coalesce(v_hora, '?') || ' 🔄',
      'Ya no haces la ' || v_tipo || ' de ' || coalesce(v_quien, 'esa hora') || ': ' || v_me || ' la tomó porque llega antes.',
      '/#/ruta', 'tomar:' || ra.id::text || ':old:' || v_prev::text || ':' || v_sello);
  END IF;
  PERFORM public.trip_notify(j.profile_id,
    CASE WHEN v_prev IS NOT NULL THEN '🔄 ' || coalesce(public.short_name(v_full), 'Un conductor') || ' tomó una vuelta de ' || coalesce(v_prev_nom, 'un compañero')
         ELSE '✋ ' || coalesce(public.short_name(v_full), 'Un conductor') || ' tomó una vuelta sin conductor' END,
    initcap(v_tipo) || ' de las ' || coalesce(v_hora, '?') || coalesce(' · ' || v_quien, '') || '.',
    '/#/rutas', 'tomar:' || ra.id::text || ':jefe:' || j.profile_id::text || ':' || v_sello)
    FROM public.ops_alert_recipients_of(v_org) j;
  PERFORM public.trip_kick();
  RETURN jsonb_build_object('id', ra.id, 'tomada', true, 'de', v_prev_nom, 'plate', v_pl);
END;
$$;
REVOKE ALL ON FUNCTION public.driver_tomar_vuelta(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_tomar_vuelta(uuid) TO authenticated;
COMMENT ON FUNCTION public.driver_tomar_vuelta(uuid) IS
  '0201: un conductor toma una vuelta. En espera (pool sin conductor): driver_take_route, como siempre. Sin conductor del tablero: si el día está publicado. De un compañero: si no ha arrancado, faltan 3 h o menos y reparto_conductor_toma está encendido; se avisa al compañero, a los tripulantes y a los jefes, y queda en route_driver_log.';

CREATE OR REPLACE FUNCTION public.driver_ceder_vuelta(p_route uuid, p_on boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_dp uuid := public.my_driver_profile_id(); v_org uuid := public.current_user_org();
  ra public.route_assignments; v_full text; v_hora text; v_quien text; v_n int := 0;
  v_sello text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI');
  v_toma boolean := coalesce((SELECT reparto_conductor_toma FROM public.app_settings WHERE id = 'singleton'), true);
  c record;
BEGIN
  IF v_dp IS NULL OR v_org IS NULL THEN RAISE EXCEPTION 'Solo un conductor ofrece su vuelta' USING ERRCODE = '42501'; END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_route AND driver_profile_id = v_dp FOR UPDATE;
  IF ra.id IS NULL THEN RAISE EXCEPTION 'Esa vuelta no es tuya' USING ERRCODE = 'P0001'; END IF;
  IF ra.status NOT IN ('draft', 'planned')
     OR EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND (x.status <> 'pending' OR x.actual_arrival_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'Esa vuelta ya arrancó' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.route_assignments SET cedida_at = CASE WHEN coalesce(p_on, true) THEN now() END, updated_at = now() WHERE id = ra.id;
  IF NOT coalesce(p_on, true) THEN RETURN jsonb_build_object('id', ra.id, 'cedida', false); END IF;

  SELECT pr.full_name INTO v_full FROM public.profiles pr WHERE pr.id = auth.uid();
  SELECT public.hm_bog(CASE WHEN ra.direction = 'airport_to_home' THEN ra.planned_start_at ELSE coalesce(min(rs.estimated_arrival_at), ra.planned_start_at) END),
         string_agg(split_part(coalesce(pr.full_name, rs.guest_name, 'Tripulante'), ' ', 1), ', ' ORDER BY rs.stop_order)
    INTO v_hora, v_quien
    FROM public.route_stops rs
    LEFT JOIN public.reservations r ON r.id = rs.reservation_id
    LEFT JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
    LEFT JOIN public.profiles pr ON pr.id = ap.profile_id
   WHERE rs.route_assignment_id = ra.id AND (rs.reservation_id IS NULL OR r.cancelled_at IS NULL);
  -- A los jefes siempre; a los compañeros del turno de esa hora solo si pueden tomarla
  -- (con «tomar la de un compañero» apagado no se les avisa de algo que no pueden hacer).
  FOR c IN
    SELECT x.profile_id, bool_or(x.companero) AS companero FROM (
      SELECT t.profile_id, true AS companero FROM public.conductores_del_turno(v_org, ra.planned_start_at) t
       WHERE v_toma AND t.profile_id <> auth.uid()
      UNION ALL
      SELECT j.profile_id, false FROM public.ops_alert_recipients_of(v_org) j WHERE j.profile_id <> auth.uid()
    ) x GROUP BY x.profile_id
  LOOP
    IF public.trip_notify(c.profile_id, '🔁 ' || coalesce(public.short_name(v_full), 'Un conductor') || ' ofrece una vuelta',
         CASE WHEN ra.direction = 'home_to_airport' THEN 'Salida' ELSE 'Llegada' END || ' de las ' || coalesce(v_hora, '?') || coalesce(' · ' || v_quien, '')
           || CASE WHEN c.companero THEN '. No alcanza a hacerla: tómala en Mi día si tú sí.'
                   WHEN v_toma THEN '. No alcanza a hacerla: un compañero puede tomarla, o pásala tú en Asignación.'
                   ELSE '. No alcanza a hacerla: pásasela a otro conductor en Asignación.' END,
         CASE WHEN c.companero THEN '/#/ruta?tomar=1' ELSE '/#/rutas?reparto=1' END,
         'ceder:' || ra.id::text || ':' || c.profile_id::text || ':' || v_sello) THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;
  PERFORM public.trip_kick();
  RETURN jsonb_build_object('id', ra.id, 'cedida', true, 'avisados', v_n);
END;
$$;
REVOKE ALL ON FUNCTION public.driver_ceder_vuelta(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_ceder_vuelta(uuid, boolean) TO authenticated;
COMMENT ON FUNCTION public.driver_ceder_vuelta(uuid, boolean) IS
  '0201: el conductor ofrece una vuelta suya que no ha arrancado. Sigue siendo suya hasta que otro la tome (driver_tomar_vuelta) o un jefe la cambie; avisa a los compañeros de ese turno y a los jefes.';

-- -----------------------------------------------------------------------------
-- 9. Lo que usa el servidor
-- -----------------------------------------------------------------------------
-- Cambia el conductor de una vuelta que no ha arrancado, por decisión del reparto.
CREATE OR REPLACE FUNCTION public.reparto_mover(p_ra uuid, p_dp uuid, p_porque text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ra public.route_assignments; v_prev_dp uuid; v_prev uuid; v_new uuid; v_nom text; v_pl text; v_hora text; v_pax int;
  v_sello text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSMS'); c record;
BEGIN
  IF p_ra IS NULL OR p_dp IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_settings WHERE id = 'singleton' AND despacho_activo AND reparto_vivo AND reparto_auto_cambios) THEN RETURN false; END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_ra FOR UPDATE;
  IF ra.id IS NULL OR ra.delegated_at IS NOT NULL OR ra.status NOT IN ('draft', 'planned') OR ra.driver_profile_id IS NULL
     OR ra.driver_profile_id = p_dp
     OR EXISTS (SELECT 1 FROM public.route_stops x WHERE x.route_assignment_id = ra.id AND (x.status <> 'pending' OR x.actual_arrival_at IS NOT NULL)) THEN
    RETURN false;
  END IF;
  SELECT dp.profile_id, split_part(pr.full_name, ' ', 1) INTO v_new, v_nom
    FROM public.driver_profiles dp JOIN public.profiles pr ON pr.id = dp.profile_id WHERE dp.id = p_dp AND pr.deleted_at IS NULL;
  IF v_new IS NULL THEN RETURN false; END IF;
  v_prev_dp := ra.driver_profile_id;
  SELECT dp.profile_id INTO v_prev FROM public.driver_profiles dp WHERE dp.id = v_prev_dp;

  PERFORM set_config('rendio.origen', 'reparto', true);
  UPDATE public.route_assignments SET driver_profile_id = p_dp, status = 'planned', vehicle_id = NULL, cedida_at = NULL, updated_at = now() WHERE id = ra.id;
  PERFORM set_config('rendio.origen', '', true);
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_ra;
  PERFORM public.route_sync_assigned(ra.id);
  PERFORM public.sync_calculated_pickup(rs.reservation_id) FROM public.route_stops rs WHERE rs.route_assignment_id = ra.id AND rs.reservation_id IS NOT NULL;
  SELECT coalesce(v.license_plate, v.internal_code) INTO v_pl FROM public.vehicles v WHERE v.id = ra.vehicle_id;
  SELECT public.hm_bog(CASE WHEN ra.direction = 'airport_to_home' THEN ra.planned_start_at ELSE coalesce(min(rs.estimated_arrival_at), ra.planned_start_at) END), count(*)
    INTO v_hora, v_pax FROM public.route_stops rs LEFT JOIN public.reservations r ON r.id = rs.reservation_id
   WHERE rs.route_assignment_id = ra.id AND (rs.reservation_id IS NULL OR r.cancelled_at IS NULL);
  FOR c IN
    SELECT r.id, ap.profile_id AS crew, r.calculated_pickup_at AS at
      FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
      JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
     WHERE rs.route_assignment_id = ra.id AND r.cancelled_at IS NULL
  LOOP
    PERFORM public.trip_notify(c.crew, 'Te cambiamos el conductor 🔄',
      CASE WHEN ra.direction = 'home_to_airport' THEN 'Ahora te recoge ' || v_nom || coalesce(' a las ' || public.hm_bog(c.at), '') || coalesce(' en el carro ' || v_pl, '') || '.'
           ELSE 'Ahora te espera ' || v_nom || ' ' || coalesce(public.lugar_del_regreso(c.id), 'en JMC cuando aterrices') || coalesce(' (carro ' || v_pl || ')', '') || '.' END,
      '/#/viaje?r=' || c.id::text, 'rmov:' || ra.id::text || ':' || c.id::text || ':' || v_sello);
  END LOOP;
  PERFORM public.trip_notify(v_new, 'Te asignaron una vuelta 🗺️',
    CASE WHEN ra.direction = 'home_to_airport' THEN 'Salida' ELSE 'Llegada' END || coalesce(' de las ' || v_hora, '') || ' · ' || v_pax
      || CASE WHEN v_pax = 1 THEN ' tripulante' ELSE ' tripulantes' END || '. ' || coalesce(nullif(btrim(p_porque), ''), 'El sistema te la pasó porque llegas antes.'),
    '/#/ruta', 'rmov:' || ra.id::text || ':new:' || v_new::text || ':' || v_sello);
  IF v_prev IS NOT NULL THEN
    PERFORM public.trip_notify(v_prev, 'Ya no haces una vuelta',
      'El sistema le pasó la vuelta de las ' || coalesce(v_hora, '?') || ' a ' || v_nom || ' para que nadie espere.',
      '/#/ruta', 'rmov:' || ra.id::text || ':old:' || v_prev::text || ':' || v_sello);
  END IF;
  PERFORM public.trip_kick();
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.reparto_mover(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reparto_mover(uuid, uuid, text) TO service_role;

-- Le cuenta a los jefes una propuesta del reparto (una vez por propuesta, y con freno).
CREATE OR REPLACE FUNCTION public.reparto_proponer(p_org uuid, p_id text, p_titulo text, p_cuerpo text)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_n int := 0; j record;
BEGIN
  IF p_org IS NULL OR coalesce(btrim(p_id), '') = '' THEN RETURN 0; END IF;
  FOR j IN SELECT profile_id FROM public.ops_alert_recipients_of(p_org) LOOP
    -- Freno: a un jefe no le llegan más de 3 propuestas en 30 min (las demás las ve en el tablero).
    CONTINUE WHEN (SELECT count(*) FROM public.notification_outbox o
                    WHERE o.profile_id = j.profile_id AND o.dedupe_key LIKE 'reparto-prop:%' AND o.created_at > now() - interval '30 minutes') >= 3;
    IF public.trip_notify(j.profile_id, '💡 ' || left(coalesce(p_titulo, 'Propuesta de reparto'), 80), coalesce(p_cuerpo, 'Ábrela en Asignación.'),
         '/#/rutas?reparto=1', 'reparto-prop:' || md5(p_id) || ':' || j.profile_id::text) THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;
  IF v_n > 0 THEN PERFORM public.trip_kick(); END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.reparto_proponer(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reparto_proponer(uuid, text, text, text) TO service_role;

-- El disparo del cron (0163) cuenta también cuando el reparto nuevo está encendido:
-- la Edge Function decide con cuál motor según app_settings.reparto_vivo.

-- «Una llegada necesita apoyo»: el mismo aviso de 0159 (misma llave: nunca suena dos
-- veces por la misma vuelta), pero diciendo quién llega primero y las opciones con su costo.
CREATE OR REPLACE FUNCTION public.reparto_avisar(p_ra uuid, p_tipo text, p_sale timestamptz, p_espera int DEFAULT NULL,
  p_quien_llega text DEFAULT NULL, p_detalle text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ra public.route_assignments%ROWTYPE;
  r record; v_n int := 0; v_quien text; v_cuerpo text;
BEGIN
  IF p_tipo NOT IN ('sin_carro', 'espera_larga') THEN RETURN 0; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_settings WHERE id = 'singleton' AND despacho_activo AND reparto_vivo) THEN RETURN 0; END IF;
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_ra;
  IF ra.id IS NULL OR ra.organization_id IS NULL OR ra.driver_profile_id IS NOT NULL THEN RETURN 0; END IF;
  SELECT string_agg(split_part(coalesce(pr.full_name, rs.guest_name, 'Tripulante'), ' ', 1), ', ' ORDER BY rs.stop_order) INTO v_quien
    FROM public.route_stops rs
    LEFT JOIN public.reservations y ON y.id = rs.reservation_id
    LEFT JOIN public.auxiliar_profiles ap ON ap.id = y.auxiliar_profile_id
    LEFT JOIN public.profiles pr ON pr.id = ap.profile_id
   WHERE rs.route_assignment_id = ra.id;
  v_cuerpo := coalesce(v_quien, 'Una llegada') || ' sale de JMC a las ' || public.hm_bog(coalesce(p_sale, ra.planned_start_at))
    || CASE WHEN p_tipo = 'sin_carro' THEN ' y ningún conductor en turno alcanza a recogerla.'
            ELSE ': el que llega primero' || coalesce(' (' || nullif(btrim(p_quien_llega), '') || ')', '') || ' se demoraría ' || coalesce(p_espera, 0)::text || ' min.' END
    || coalesce(' ' || nullif(btrim(left(p_detalle, 420)), ''), '') || ' Decide en Asignación.';
  FOR r IN SELECT profile_id FROM public.ops_alert_recipients_of(ra.organization_id) LOOP
    IF public.trip_notify(r.profile_id, 'Una llegada necesita apoyo ⚠️', v_cuerpo, '/#/rutas?reparto=1',
         'desp-apoyo:' || ra.id::text || ':' || r.profile_id::text) THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;
  IF v_n > 0 THEN
    INSERT INTO public.arrival_dispatch_log (organization_id, route_assignment_id, kind, exit_at, wait_min, who, detail)
    VALUES (ra.organization_id, ra.id, p_tipo, p_sale, p_espera, v_quien, jsonb_build_object('reparto', true, 'llega', p_quien_llega, 'detalle', left(p_detalle, 600)));
    PERFORM public.trip_kick();
  END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.reparto_avisar(uuid, text, timestamptz, int, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reparto_avisar(uuid, text, timestamptz, int, text, text) TO service_role;
COMMENT ON FUNCTION public.reparto_avisar(uuid, text, timestamptz, int, text, text) IS
  '0201: «Una llegada necesita apoyo» con quién llega primero y las opciones con su costo. Misma llave que despacho_avisar (0159): una vez por vuelta y jefe. Solo servidor.';

COMMIT;
