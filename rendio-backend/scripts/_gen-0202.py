#!/usr/bin/env python3
# Genera supabase/migrations/0202_se_respeta_al_administrador.sql y su down.
#   cd rendio-backend && python3 scripts/_gen-0202.py
# Las funciones se COPIAN de scripts/_base-0202/ (pg_get_functiondef de producción, leído el
# 26-dic-2026) y se les hacen los cambios «0202». Cada cambio
# exige encontrar su texto UNA vez: si la base cambia, esto falla en vez de generar algo torcido.
import pathlib, sys
AQUI = pathlib.Path(__file__).resolve().parent
RAIZ = AQUI.parent
fn = {p.stem: p.read_text().rstrip().rstrip(';') for p in (AQUI / '_base-0202').glob('*.sql')}
base = dict(fn)

def cambia(n, viejo, nuevo):
    if fn[n].count(viejo) != 1: sys.exit(f'{n}: se esperaba 1 vez y hay {fn[n].count(viejo)}: {viejo[:80]!r}')
    fn[n] = fn[n].replace(viejo, nuevo)

# 1 · «Quedaron por fuera» solo si el jefe PUBLICÓ ese día (la marca de 0178), no si hay una vuelta suelta.
s = fn['detect_late_bookings']
i = s.index("      AND EXISTS (\n        SELECT 1 FROM public.route_assignments ra\n        WHERE ra.status IN ('planned', 'in_progress')")
j = s.index("  -- (b) LA ANOTACIÓN")
fn['detect_late_bookings'] = s[:i] + """      -- 0202: el día está publicado si el jefe lo PUBLICÓ (route_published_days, 0178). Antes bastaba
      -- una vuelta suelta: el 26-dic una sola vuelta del 27 hizo sonar 25 avisos falsos en la tarde.
      AND public.dia_publicado((SELECT pp.organization_id FROM public.auxiliar_profiles aa JOIN public.profiles pp ON pp.id = aa.profile_id
                                 WHERE aa.id = res.auxiliar_profile_id), res.required_arrival_at));

""" + s[j:]

# 2 · «Frené el acomodo»: UNA vez al día por motivo (sonaba cada media hora: 112 veces en 10 días).
s = fn['acomodo_aviso_freno']
i = s.index("  v_media text :="); j = s.index("BEGIN\n")
fn['acomodo_aviso_freno'] = s[:i] + """  -- 0202: una vez al día por motivo (el texto sin sus números), no cada media hora.
  v_media text := to_char(now() AT TIME ZONE 'America/Bogota', 'YYYYMMDD') || ':' || left(md5(left(regexp_replace(coalesce(p_body, ''), '[0-9]+', '', 'g'), 24)), 8);
""" + s[j:]

# 3 · Vuelo tarde o adelantado: al conductor que lo recoge. A los jefes, solo cancelado o desviado (y,
#     aparte, cuando hay que decidir algo: acomodar_eventualidades). Vuelve a sonarles como antes en los dos
#     casos en que nadie más lo está mirando: el despacho apagado, o una vuelta que ya pasó su hora hace más
#     de una hora sin arrancar (acomodar_eventualidades deja de mirarla ahí).
cambia('flight_delay_alerts', "         WHERE adm.organization_id = f.organization_id\n           AND adm.role = 'admin'",
       """         WHERE adm.organization_id = f.organization_id
           AND (v_kind IN ('cancelled', 'diverted')   -- 0202: los minutos los ve en Vuelos, sin que le suene
                OR NOT coalesce(public.despacho_encendido(), false)
                OR EXISTS (SELECT 1 FROM public.reservations r2
                             JOIN public.route_stops rs2 ON rs2.reservation_id = r2.id AND rs2.status = 'pending'
                             JOIN public.route_assignments ra2 ON ra2.id = rs2.route_assignment_id AND ra2.status = 'planned'
                            WHERE r2.flight_code = f.flight_code AND r2.direction = 'airport_to_home' AND r2.cancelled_at IS NULL
                              AND (r2.required_arrival_at AT TIME ZONE 'America/Bogota')::date = f.flight_date
                              AND ra2.organization_id = f.organization_id AND ra2.planned_start_at < p_now - interval '1 hour'))
           AND adm.role = 'admin'""")

# 4 · Entrega del carro sin marcar: primero al conductor; a los jefes, solo si pasa una hora más.
cambia('handover_alerts', "        SELECT public.short_name(full_name) INTO v_from FROM public.profiles WHERE id = e.from_profile;\n",
       """        -- 0202: casi siempre es que se le olvidó marcar. Se le recuerda a él; al jefe, una hora después.
        IF public.trip_notify(e.from_profile, '🔑 ¿Ya entregaste el carro?',
             'La entrega de las ' || v_hm || ' a ' || v_to || ' sigue sin marcar. Si ya lo entregaste, toca «Entregado» en Inicio.',
             '/#/', 'entrega-recuerda:' || g.id::text || ':' || e.op_day::text || ':' || e.band || ':' || e.from_profile::text) THEN
          v_n := v_n + 1;
        END IF;
        CONTINUE WHEN p_now < e.due_at + make_interval(mins => v_late + 60);
        SELECT public.short_name(full_name) INTO v_from FROM public.profiles WHERE id = e.from_profile;
""")

# 5 · Vuelta con conductor puesto por un jefe y TODOS vienen tarde: la hora sigue al avión, como desde
#     0194 (los recordatorios, el fin esperado, la app y el detector leen esa hora: dejarla vieja le decía al
#     conductor «Iniciar ruta» y a la tripulante «te espera en JMC» con el avión en el aire). Lo que ya
#     no pasa es que el sistema le QUITE la vuelta a su conductor: si no alcanza, el jefe recibe a quién pasarla.
cambia('acomodar_eventualidades', """          IF NOT v.pool AND public.acomodo_reasignar_permitido(v.org) THEN
            v_otro := public.acomodo_otro_conductor(v.id, v.driver_profile_id);
          END IF;
""", """          IF coalesce(v.del_jefe, false) AND v.driver_profile_id IS NOT NULL THEN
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
""")
cambia('acomodar_eventualidades', "        ELSIF NOT v_ok THEN\n          -- Nadie más alcanza: queda para tomar",
       "        ELSIF NOT v_ok AND NOT (coalesce(v.del_jefe, false) AND v.driver_profile_id IS NOT NULL) THEN   -- 0202\n          -- Nadie más alcanza: queda para tomar")

# 6 · reubicar_reserva
cambia('reubicar_reserva', "  v_ra uuid; v_start timestamptz; v_from timestamptz; v_drv_prof uuid; v_drv_name text; v_dia date;\nBEGIN\n",
       "  v_ra uuid; v_start timestamptz; v_from timestamptz; v_drv_prof uuid; v_drv_name text; v_dia date;\n"
       "  v_c_jefe boolean; v_queda boolean := false; v_lim timestamptz; u record;   -- 0202\nBEGIN\n")
# 6a · si con su hora nueva todavía cabe en la vuelta que ya tenía, se queda ahí
cambia('reubicar_reserva', "  -- ── ¿Se puede correr su misma vuelta? (iba sola, sin delegar, su conductor\n", """  -- 0202 · ¿Cabe todavía en la MISMA vuelta donde la puso el jefe? Entonces no se mueve: nadie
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
""")
# 6b · en una vuelta del jefe nadie entra de PRIMERO: eso la hace arrancar antes de la hora que él puso
cambia('reubicar_reserva', "      CONTINUE WHEN EXISTS (SELECT 1 FROM unnest(a_eta) t WHERE t IS NULL);\n",
       "      CONTINUE WHEN EXISTS (SELECT 1 FROM unnest(a_eta) t WHERE t IS NULL);\n"
       "      SELECT ra.jefe_at IS NOT NULL OR NOT coalesce(ra.auto_created, false) INTO v_c_jefe FROM public.route_assignments ra WHERE ra.id = c.ra_id;   -- 0202\n")
cambia('reubicar_reserva', "      FOR k IN 0..n LOOP\n",
       "      FOR k IN 0..n LOOP\n        CONTINUE WHEN k = 0 AND coalesce(v_c_jefe, true);   -- 0202: la vuelta del jefe arranca a la hora del jefe\n")
# 7 · la nota de «se quedó igual»
cambia('reub_nota', "    WHEN 'held'    THEN", "    WHEN 'same'    THEN 'Se resolvió sola: con la hora nueva sigue cabiendo en su misma vuelta y nadie se movió.'   -- 0202\n    WHEN 'held'    THEN")

# 5b · Solo ALGUNOS vienen tarde en una vuelta del jefe: el aviso trae a qué vuelta pasarla.
cambia('acomodar_eventualidades', "  v_jefe boolean; v_sale timestamptz; v_tarde int; v_nom text; v_con text;   -- 0194\n",
       "  v_jefe boolean; v_sale timestamptz; v_tarde int; v_nom text; v_con text;   -- 0194\n  v_sug jsonb;   -- 0202\n")
s = fn['acomodar_eventualidades']
i = s.index("                PERFORM public.trip_notify(j.profile_id, 'Un vuelo viene tarde: no moví a nadie ✈️',"); j = s.index("                PERFORM public.trip_kick();\n              EXCEPTION WHEN OTHERS THEN\n                RAISE WARNING 'acomodar vuelo: no se pudo avisar", i)
fn['acomodar_eventualidades'] = s[:i] + """                v_sug := public.sugerir_llegada(m.rid, v_sale);   -- 0202: a qué vuelta pasarla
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
""" + s[j:]

# 8 · Quien pide TARDE (con el día publicado) sí les suena a los jefes, con lo que ya se resolvió.
cambia('tg_reservations_acomodar', "        v, 'lateauto:' || NEW.id::text, jsonb_build_object('kind', 'late_booking_auto'));\n",
       """        v, 'lateauto:' || NEW.id::text, jsonb_build_object('kind', 'late_booking_auto'));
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
""")

# 9 · «No tiene carro» espera una pasada: si el sistema lo resuelve en esos 5 min, no suena.
cambia('detect_late_bookings', "    v_nuevos := v_nuevos || v_id;\n", "    IF r.horas < 2 THEN v_nuevos := v_nuevos || v_id; END IF;   -- 0202: lo que es ya, suena ya\n")
cambia('detect_late_bookings', "  IF array_length(v_nuevos, 1) > 0 THEN\n", """  -- 0202: las demás, solo si en la pasada siguiente siguen sin carro.
  v_nuevos := v_nuevos || ARRAY(SELECT i.id FROM public.incidents i
     WHERE i.category = 'late_booking' AND i.source = 'system' AND i.resolved_at IS NULL AND i.notified_at IS NULL
       AND NOT coalesce((i.details->>'auto')::boolean, false) AND i.reservation_id = ANY (v_sin_carro)
       AND i.created_at BETWEEN now() - interval '3 hours' AND now() - c_espera AND NOT (i.id = ANY (v_nuevos)));
  IF array_length(v_nuevos, 1) > 0 THEN
""")

# 10 · Flightradar más seguido donde cuesta 1 crédito: antes de despegar (ahí se sabe el atraso) y al
#      aterrizar. En vuelo (8 créditos por lectura) sigue cada 15 y cada 60 min.
s = fn['flight_status_targets']
for a, b in [("WHEN st.departed_at IS NULL AND st.ref_at >= p_now - interval '60 minutes' THEN interval '12 minutes'", "WHEN st.departed_at IS NULL AND st.ref_at BETWEEN p_now - interval '60 minutes' AND p_now + interval '75 minutes' THEN interval '4 minutes'   -- 0202\n           WHEN st.departed_at IS NULL AND st.ref_at >= p_now - interval '60 minutes' THEN interval '12 minutes'"),
             ("WHEN st.mode = 'summary' THEN interval '12 minutes'", "WHEN st.mode = 'summary' THEN interval '4 minutes'   -- 0202"),
             ("WHEN st.estimated_at IS NULL THEN interval '12 minutes'", "WHEN st.estimated_at IS NULL THEN interval '14 minutes'"),
             ("WHEN st.estimated_at <= p_now + interval '60 minutes' THEN interval '12 minutes'", "WHEN st.estimated_at <= p_now + interval '60 minutes' THEN interval '14 minutes'")]:
    if s.count(a) != 1: sys.exit('targets: ' + a[:60])
    s = s.replace(a, b)
fn['flight_status_targets'] = s

SUGERIR = """-- A qué llegada YA armada podría pasar esta persona si sale del avión a esa hora. Solo mira.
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
"""
CRON = """-- Flightradar: el reloj pasa cada 5 min; a quién le toca lo decide flight_status_targets.
DO $cron$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('poll-flight-status', '%s * * * *', $job$SELECT public.poll_flight_status();$job$);
  END IF;
END $cron$;
"""

CAB = """-- 0202 · SE RESPETA AL ADMINISTRADOR, Y SOLO SUENA LO QUE NECESITA A ALGUIEN (26-dic-2026)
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
"""
ORD = ['reub_nota', 'reubicar_reserva', 'acomodar_eventualidades', 'detect_late_bookings', 'acomodo_aviso_freno', 'flight_delay_alerts', 'handover_alerts', 'tg_reservations_acomodar', 'flight_status_targets']
(RAIZ / 'supabase/migrations/0202_se_respeta_al_administrador.sql').write_text(CAB + '\n' + SUGERIR + '\n' + '\n\n'.join(fn[n] + ';' for n in ORD) + '\n\n' + CRON % '*/5')
(RAIZ / 'down_migrations/0202_se_respeta_al_administrador.down.sql').write_text('-- Devuelve las funciones a como estaban en producción el 26-dic-2026.\n\n' + '\n\n'.join(base[n] + ';' for n in ORD) + '\n\nDROP FUNCTION IF EXISTS public.sugerir_llegada(uuid, timestamptz);\n' + CRON % '*/15')
print('listo', sum(len(fn[n]) for n in ORD))
