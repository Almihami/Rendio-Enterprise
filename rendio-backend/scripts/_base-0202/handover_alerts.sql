CREATE OR REPLACE FUNCTION public.handover_alerts(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lead int := coalesce((SELECT handover_lead_min FROM public.app_settings WHERE id = 'singleton'), 120);
  v_late int := coalesce((SELECT handover_late_min FROM public.app_settings WHERE id = 'singleton'), 15);
  v_day  date := public.handover_op_day(p_now);
  v_n    int := 0;
  v_hm   text;
  v_to   text;
  v_from text;
  g      record;
  e      record;
  j      record;
BEGIN
  FOR g IN SELECT o.id FROM public.organizations o LOOP
    FOR e IN SELECT x.* FROM unnest(ARRAY[v_day - 1, v_day]) d(dia)
             CROSS JOIN LATERAL public.handover_effective(g.id, d.dia) x LOOP
      CONTINUE WHEN e.sigue OR e.delivered_at IS NOT NULL;
      v_hm := public.hm12_bog((extract(hour FROM e.due_at AT TIME ZONE 'America/Bogota') * 60 + extract(minute FROM e.due_at AT TIME ZONE 'America/Bogota'))::int);
      SELECT public.short_name(full_name) INTO v_to FROM public.profiles WHERE id = e.to_profile;
      v_to := coalesce(v_to, e.to_text);
      -- Al que entrega, cuando se abre la ventana (y ya se sabe a quién).
      IF v_to IS NOT NULL AND p_now >= e.due_at - make_interval(mins => v_lead) AND p_now < e.due_at THEN
        IF public.trip_notify(e.from_profile,
             CASE WHEN e.to_profile IS NOT NULL THEN '🔑 Hoy entregas el carro a ' || v_to ELSE '🔑 Hoy dejas el carro: ' || v_to END,
             'A las ' || v_hm || coalesce(' · ' || e.car_label, '') || '. Cuando se lo entregues, toca «Entregado» en Inicio.',
             '/#/', 'entrega:' || g.id::text || ':' || e.op_day::text || ':' || e.band || ':' || e.from_profile::text) THEN
          v_n := v_n + 1;
        END IF;
      END IF;
      -- A los jefes, si pasó la hora + v_late y nadie marcó. Solo si ya se sabía a
      -- quién: sin destinatario (el plan siguiente sin publicar) el conductor no tenía
      -- a quién entregar, y eso ya se ve en Asignación («Sin definir»).
      IF v_to IS NOT NULL AND p_now >= e.due_at + make_interval(mins => v_late) AND p_now <= e.due_at + interval '3 hours' THEN
        SELECT public.short_name(full_name) INTO v_from FROM public.profiles WHERE id = e.from_profile;
        FOR j IN SELECT * FROM public.ops_alert_recipients_of(g.id) LOOP
          IF public.trip_notify(j.profile_id, '⚠️ ' || coalesce(v_from, 'Un conductor') || ' no ha marcado la entrega del carro',
               'La entrega de las ' || v_hm || coalesce(' (' || e.car_label || ')', '') || ' a ' || coalesce(v_to, 'quien sigue') || ' sigue sin «Entregado».',
               '/#/operacion', 'entrega-tarde:' || g.id::text || ':' || e.op_day::text || ':' || e.band || ':' || e.from_profile::text || ':' || j.profile_id::text) THEN
            v_n := v_n + 1;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;
  IF v_n > 0 THEN PERFORM public.trip_kick(); END IF;
  RETURN v_n;
END;
$function$
