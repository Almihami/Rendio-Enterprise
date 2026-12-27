-- 0204 · «NO ALCANZA» DEJA DE SONAR POR QUIEN YA VA EN CAMINO (26-dic-2026).
--
-- Es el aviso que más les suena a los jefes después de «inició / terminó»: ~26 al día por jefe. Medido en
-- producción (12 al 26-dic, 345 avisos): acertó 1 de cada 4. Cuando el conductor ya había terminado su
-- vuelta (89 avisos) acertó 17 %: el sistema lo suponía quieto en la última casa y, mientras más se acercaba
-- la hora, más «tarde» lo veía. Con esta regla, en esas mismas dos semanas quedan ~1 de cada 3 y no se
-- pierde ninguno de los retrasos de verdad (los 14 fueron vueltas que nadie había iniciado a la hora).
--
-- No cambia tablas, ajustes ni datos. Se puede correr dos veces.

CREATE OR REPLACE FUNCTION public.cadena_evaluar(p_ra uuid, p_candidatos boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ra public.route_assignments; v_org uuid; e record; l record; c record; k record;
  v_eta timestamptz; v_late int; v_leg int; v_quien text; v_n int; v_actual text;
  b_dp uuid; b_name text; b_eta timestamptz; b_free timestamptz; b_why text;
BEGIN
  SELECT * INTO ra FROM public.route_assignments WHERE id = p_ra;
  IF ra.id IS NULL OR ra.driver_profile_id IS NULL THEN RETURN NULL; END IF;
  SELECT pr.organization_id, pr.full_name INTO v_org, v_actual
    FROM public.driver_profiles dp JOIN public.profiles pr ON pr.id = dp.profile_id WHERE dp.id = ra.driver_profile_id;
  v_org := coalesce(ra.organization_id, v_org);
  SELECT * INTO e FROM public.reub_extremos(ra.id);
  IF e.ini_at IS NULL THEN RETURN NULL; END IF;

  SELECT count(*), string_agg(nm, ', ' ORDER BY o) INTO v_n, v_quien FROM (
    SELECT rs.stop_order o, public.short_name(coalesce(pr.full_name, rs.guest_name)) nm
      FROM public.route_stops rs LEFT JOIN public.reservations r ON r.id = rs.reservation_id
      LEFT JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id LEFT JOIN public.profiles pr ON pr.id = ap.profile_id
     WHERE rs.route_assignment_id = ra.id AND (rs.reservation_id IS NULL OR r.cancelled_at IS NULL)) z;

  SELECT * INTO l FROM public.cadena_libre(ra.driver_profile_id, ra.id, e.ini_at);
  IF NOT coalesce(l.known, false) THEN
    RETURN jsonb_build_object('known', false, 'need_at', e.ini_at, 'org', v_org);
  END IF;
  v_leg := ceil(public.reub_leg(l.res, l.lat, l.lng, l.air, e.ini_res, e.ini_lat, e.ini_lng, e.ini_air))::int;
  v_eta := greatest(l.free_at, now()) + make_interval(mins => v_leg);
  v_late := ceil(extract(epoch FROM (v_eta - e.ini_at)) / 60)::int;
  -- Libre y ya en el punto (p. ej. en JMC esperando un vuelo atrasado): que la
  -- vuelta no haya arrancado no es un problema de CADENA. No se marca.
  IF NOT coalesce(l.busy, false) AND v_leg < 10 THEN
    v_late := least(v_late, 0); v_eta := least(v_eta, e.ini_at);
  END IF;
  -- 0204: ya terminó la anterior y NO hay GPS. Que siga en la última casa es una suposición: lo normal es
  -- que ya venga en camino. Se cuenta desde que quedó libre, no desde ahora. Si llega la hora (3 min de
  -- espera) y no la ha iniciado, ahí sí: se avisa como antes, diciendo eso.
  IF NOT coalesce(l.busy, false) AND l.why LIKE 'terminó a las %' AND v_late > 0 THEN
    IF now() < e.ini_at + interval '3 minutes' THEN
      v_eta := l.free_at + make_interval(mins => v_leg);
      v_late := ceil(extract(epoch FROM (v_eta - e.ini_at)) / 60)::int;
    ELSE
      l.why := l.why || ', no ha iniciado esta';
    END IF;
  END IF;

  IF p_candidatos THEN
    FOR c IN
      SELECT dp.id AS dp, pr.full_name FROM public.conductores_del_turno(v_org, e.ini_at) t
        JOIN public.driver_profiles dp ON dp.profile_id = t.profile_id JOIN public.profiles pr ON pr.id = dp.profile_id
       WHERE dp.id <> ra.driver_profile_id
    LOOP
      SELECT * INTO k FROM public.cadena_candidato(ra.id, c.dp);
      CONTINUE WHEN NOT coalesce(k.ok, false);
      -- El que llega antes; si llegan casi igual, el que lleva más rato libre.
      IF b_dp IS NULL OR k.eta < b_eta - interval '2 minutes'
         OR (k.eta <= b_eta + interval '2 minutes' AND k.free_at < b_free) THEN
        b_dp := c.dp; b_name := c.full_name; b_eta := k.eta; b_free := k.free_at; b_why := k.why;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'known', true, 'org', v_org, 'route', ra.id,
    'tipo', CASE WHEN ra.direction = 'airport_to_home' THEN 'Llegada' ELSE 'Salida' END,
    'quien', v_quien, 'pax', v_n, 'dia', (public.turno_de(e.ini_at)).dia,
    'need_at', e.ini_at, 'eta_at', v_eta, 'late_min', v_late, 'why', l.why,
    'driver', ra.driver_profile_id, 'driver_name', v_actual,
    'best', CASE WHEN b_dp IS NULL THEN NULL ELSE jsonb_build_object('dp', b_dp, 'name', b_name, 'eta', b_eta, 'why', b_why) END);
END;
$$;
REVOKE ALL ON FUNCTION public.cadena_evaluar(uuid, boolean) FROM PUBLIC, anon, authenticated;
