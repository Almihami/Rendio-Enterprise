-- =============================================================================
-- 0197 · Cierre de pedidos: después de las 9:00 p. m. el tripulante ya no pide
--        para el día siguiente (13-dic-2026)
-- =============================================================================
-- Pedido de Julián (11-dic-2026, chat con la profa): «limitando la petición de la
-- ruta, que se están acostumbrando a pedirlo tarde… ya me pillé que Juliana pide
-- después de que yo digo que ya está subido el iti para que el sistema le asigne
-- un carro solo». «¿A qué hora los limitamos?» — «Hasta las 9. Y que el sistema
-- les envíe una notificación». La profa: «¿A las 8 que les diga que tienen hasta
-- las 9 y 5 min antes?» — «Epa». La profa (13-dic): «Sí, ármalo así».
--
-- HOY nada frena: el corte de las 7:40 p. m. (0130) solo marca el pedido como
-- «Late», y la anticipación mínima (aux_min_lead_hours) solo avisa.
--
-- QUÉ HACE
--   · Interruptor app_settings.crew_request_close_enabled. Nace APAGADO: con él
--     apagado esta migración no cambia nada de lo que pasa hoy.
--   · app_settings.crew_request_close_min = hora del cierre en minutos desde
--     medianoche (1260 = 9:00 p. m.), editable en Ajustes. Es OTRA hora, aparte del
--     corte del Excel (crew_request_cutoff_min, 0130), que sigue igual: entre las
--     7:40 y las 9:00 el pedido entra y sale como «Late»; después de las 9:00 no entra.
--   · Vale para el día operativo SIGUIENTE, con la misma cuenta de 0130: el día
--     operativo va de las 02:00 (route_night_cutoff_min, 0107) a las 02:00 del día
--     siguiente. A las 9:00 p. m. del domingo se cierra el lunes (lunes 02:00 →
--     martes 01:59). El martes 0:30 es del lunes: cerró el domingo a las 9:00 p. m.
--     Por lo mismo, «hoy» siempre está cerrado: cerró anoche.
--   · Con el interruptor encendido, el TRIPULANTE que pide por su cuenta para un
--     día ya cerrado recibe el error RB403 / HINT 'request_closed'. Tampoco puede
--     MOVER un pedido de un día abierto a uno cerrado (auxiliar_change_flight).
--     Sí puede cambiar la hora o el vuelo dentro de lo ya cerrado (un vuelo que se
--     atrasa) y cancelar: eso no se toca.
--   · La salida es el jefe: lo que crea o cambia un jefe (Nuevo pedido, pegar la
--     ruta, cambiar el pedido) NO pasa por este freno, igual que con la primera
--     mensualidad (0196).
--   · Dos avisos al tripulante que todavía NO tiene pedido para mañana, tiene la
--     app con notificaciones y puede pedir (activo, sin candado de cobro):
--       1 h antes del cierre  · «¿Viajas mañana? Pide antes de las 9 ⏰»
--       5 min antes del cierre · «Quedan 5 minutos ⏳»
--     Una vez por persona y día (dedupe_key). Corre cada 5 min (pg_cron).
--
-- QUÉ NO CAMBIA: ninguna fila; el corte del Excel y el «Late» (0130); la
-- anticipación mínima; el candado de cobro (0090/0196); nada del jefe.
--
-- NO SE TOCA ninguna función existente. Depende de 0097 (trip_notify, trip_kick),
-- 0107 (route_night_cutoff_min), 0130 (hm12_bog), 0090/0196 (candados de cobro).
-- Reversa: down_migrations/0197_cierre_de_pedidos.down.sql
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Interruptor y hora
-- -----------------------------------------------------------------------------
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS crew_request_close_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS crew_request_close_min int NOT NULL DEFAULT 1260;
ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_crew_request_close_range;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_crew_request_close_range
  CHECK (crew_request_close_min BETWEEN 60 AND 1439);
COMMENT ON COLUMN public.app_settings.crew_request_close_enabled IS
  '0197: con esto encendido, el tripulante no puede pedir (ni pasar un pedido) para un día operativo que ya cerró. Los jefes sí. Nace apagado.';
COMMENT ON COLUMN public.app_settings.crew_request_close_min IS
  '0197: hora a la que se CIERRAN los pedidos del día operativo siguiente, en minutos desde medianoche (1260 = 9:00 p. m.). Es aparte del corte del Excel (crew_request_cutoff_min, 0130). Mínimo 60 para que el aviso de una hora antes caiga el mismo día.';

-- -----------------------------------------------------------------------------
-- 2. Internas
-- -----------------------------------------------------------------------------
-- La hora de ahora. Solo una sesión postgres (pruebas y ensayos) puede fijarla
-- con rendio.request_now; la app (PostgREST) y el reloj usan siempre now().
CREATE OR REPLACE FUNCTION public.crew_request_now()
RETURNS timestamptz
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN session_user = 'postgres'
     AND nullif(current_setting('rendio.request_now', true), '') IS NOT NULL
      THEN current_setting('rendio.request_now', true)::timestamptz
    ELSE now()
  END;
$$;
COMMENT ON FUNCTION public.crew_request_now()
  IS '0197: ahora. Solo una sesión postgres (pruebas y ensayos) puede fijarlo con rendio.request_now.';

-- El cierre que le toca a un traslado a esa hora (la misma cuenta de
-- crew_request_deadline, 0130, con la hora del cierre).
CREATE OR REPLACE FUNCTION public.crew_request_close_at(p_when timestamptz)
RETURNS timestamptz
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN p_when IS NULL THEN NULL ELSE
    (((((p_when AT TIME ZONE 'America/Bogota') - make_interval(mins => s.noche))::date - 1)::timestamp
      + make_interval(mins => s.cierre)) AT TIME ZONE 'America/Bogota') END
  FROM (SELECT coalesce((SELECT route_night_cutoff_min FROM public.app_settings WHERE id = 'singleton'), 120) AS noche,
               coalesce((SELECT crew_request_close_min FROM public.app_settings WHERE id = 'singleton'), 1260) AS cierre) s;
$$;
GRANT EXECUTE ON FUNCTION public.crew_request_close_at(timestamptz) TO authenticated;
COMMENT ON FUNCTION public.crew_request_close_at(timestamptz)
  IS '0197: cuándo se cierran los pedidos de un traslado a esa hora: el día operativo (desde route_night_cutoff_min) menos uno, a crew_request_close_min, en hora de Bogotá.';

-- «el domingo 13 a las 9:00 p. m.»
CREATE OR REPLACE FUNCTION public.crew_request_close_label(p_at timestamptz)
RETURNS text
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT 'el ' || (ARRAY['domingo','lunes','martes','miércoles','jueves','viernes','sábado'])[extract(dow FROM l)::int + 1]
      || ' ' || extract(day FROM l)::int
      || ' a las ' || public.hm12_bog(extract(hour FROM l)::int * 60 + extract(minute FROM l)::int)
    FROM (SELECT p_at AT TIME ZONE 'America/Bogota' AS l) x;
$$;

-- -----------------------------------------------------------------------------
-- 3. El freno
-- -----------------------------------------------------------------------------
-- Solo frena al tripulante que pide por su cuenta (auth.uid() es el dueño del
-- pedido). El jefe, el reloj y los guiones no pasan por aquí.
CREATE OR REPLACE FUNCTION public.guard_request_close()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now   timestamptz;
  v_new   timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NEW.required_arrival_at IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.required_arrival_at IS NOT DISTINCT FROM OLD.required_arrival_at THEN RETURN NEW; END IF;
  IF NOT coalesce((SELECT crew_request_close_enabled FROM public.app_settings WHERE id = 'singleton'), false) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auxiliar_profiles ap
                  WHERE ap.id = NEW.auxiliar_profile_id AND ap.profile_id = auth.uid()) THEN
    RETURN NEW;
  END IF;

  v_now := public.crew_request_now();
  v_new := public.crew_request_close_at(NEW.required_arrival_at);
  IF v_now < v_new THEN RETURN NEW; END IF;          -- ese día sigue abierto

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Los pedidos para ese día cerraron % Si es urgente, escríbele a Coordinación.',   -- «p. m.» ya cierra con punto
      public.crew_request_close_label(v_new)
      USING ERRCODE = 'RB403', HINT = 'request_closed';
  END IF;

  -- Cambio de hora o de vuelo. Dentro de lo ya cerrado se deja (un vuelo que se
  -- atrasa o se adelanta la misma noche). Lo que no se deja es traer a un día
  -- cerrado un pedido que estaba en un día todavía abierto: eso es pedir tarde.
  IF OLD.required_arrival_at IS NOT NULL
     AND v_now < public.crew_request_close_at(OLD.required_arrival_at) THEN
    RAISE EXCEPTION 'Ese día ya cerró pedidos (%): no puedes pasar tu traslado para allá. Si es urgente, escríbele a Coordinación.',
      public.crew_request_close_label(v_new)
      USING ERRCODE = 'RB403', HINT = 'request_closed';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_request_close() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_reservations_request_close_ins ON public.reservations;
CREATE TRIGGER tr_reservations_request_close_ins
  BEFORE INSERT ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.guard_request_close();

DROP TRIGGER IF EXISTS tr_reservations_request_close_upd ON public.reservations;
CREATE TRIGGER tr_reservations_request_close_upd
  BEFORE UPDATE OF required_arrival_at ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.guard_request_close();

-- -----------------------------------------------------------------------------
-- 4. Los dos avisos antes del cierre
-- -----------------------------------------------------------------------------
-- p_now es para las pruebas (simular la hora); el reloj la llama sin argumentos.
-- Ventanas: [cierre − 60, cierre − 50) y [cierre − 5, cierre). El reloj pasa cada
-- 5 min; el dedupe deja un solo aviso de cada uno por persona y día.
CREATE OR REPLACE FUNCTION public.crew_request_close_reminders(p_now timestamptz DEFAULT now())
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_on     boolean := coalesce((SELECT crew_request_close_enabled FROM public.app_settings WHERE id = 'singleton'), false);
  v_cierre int := coalesce((SELECT crew_request_close_min FROM public.app_settings WHERE id = 'singleton'), 1260);
  v_noche  int := coalesce((SELECT route_night_cutoff_min FROM public.app_settings WHERE id = 'singleton'), 120);
  v_local  timestamp := p_now AT TIME ZONE 'America/Bogota';
  v_min    int := extract(hour FROM v_local)::int * 60 + extract(minute FROM v_local)::int;
  v_hoy    date := v_local::date;
  v_dia    date := v_local::date + 1;   -- el día operativo que se cierra hoy
  v_kind   text;
  v_hora   text := public.hm12_bog(v_cierre);                       -- «9:00 p. m.»
  v_corta  text;                                                    -- «las 9» / «las 8:30»
  v_title  text;
  v_body   text;
  v_falta  int;
  v_n      int := 0;
  rec      record;
BEGIN
  IF NOT v_on THEN RETURN 0; END IF;
  IF v_min >= v_cierre - 60 AND v_min < v_cierre - 50 THEN v_kind := 'hora';
  ELSIF v_min >= v_cierre - 5 AND v_min < v_cierre THEN v_kind := 'cinco';
  ELSE RETURN 0;
  END IF;

  v_corta := CASE WHEN (v_cierre / 60) % 12 = 1 THEN 'la ' ELSE 'las ' END
          || (CASE WHEN (v_cierre / 60) % 12 = 0 THEN 12 ELSE (v_cierre / 60) % 12 END)::text
          || CASE WHEN v_cierre % 60 = 0 THEN '' ELSE ':' || lpad((v_cierre % 60)::text, 2, '0') END;
  IF v_kind = 'hora' THEN
    v_title := '¿Viajas mañana? Pide antes de ' || v_corta || ' ⏰';
    v_body  := 'Los traslados de mañana se piden hasta las ' || v_hora || ' Después ya no entran en la ruta.';   -- «p. m.» ya cierra con punto
  ELSE
    v_falta := greatest(1, v_cierre - v_min);
    v_title := CASE WHEN v_falta = 1 THEN 'Queda 1 minuto ⏳' ELSE 'Quedan ' || v_falta || ' minutos ⏳' END;
    v_body  := 'A las ' || v_hora || ' cerramos los pedidos de mañana. Si viajas y aún no has pedido, hazlo ya.';
  END IF;

  FOR rec IN
    SELECT p.id
      FROM public.profiles p
     WHERE p.role = 'auxiliar'
       AND coalesce(p.is_active, true)
       AND p.deleted_at IS NULL
       -- con la app y con notificaciones: sin dispositivo no hay a dónde avisar
       AND EXISTS (SELECT 1 FROM public.push_subscriptions ps WHERE ps.profile_id = p.id)
       AND EXISTS (SELECT 1 FROM public.auxiliar_profiles ap
                    WHERE ap.profile_id = p.id AND NOT coalesce(ap.external, false))
       -- todavía sin pedido para mañana (día operativo)
       AND NOT EXISTS (SELECT 1 FROM public.reservations r
                         JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
                        WHERE ap.profile_id = p.id
                          AND r.cancelled_at IS NULL
                          AND ((r.required_arrival_at AT TIME ZONE 'America/Bogota') - make_interval(mins => v_noche))::date = v_dia)
       -- a quien igual no puede pedir (primera mensualidad o mora) no se le dice «pide ya»
       AND NOT EXISTS (SELECT 1 FROM public.auxiliar_profiles ap
                        WHERE ap.profile_id = p.id
                          AND (public.billing_first_payment_pending(ap.id) OR public.billing_is_paused(ap.id, v_hoy)))
  LOOP
    IF public.trip_notify(rec.id, v_title, v_body, '/',
         'cierre:' || v_kind || ':' || to_char(v_dia, 'YYYY-MM-DD') || ':' || rec.id::text) THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;

  IF v_n > 0 THEN PERFORM public.trip_kick(); END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.crew_request_close_reminders(timestamptz) FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION public.crew_request_close_reminders(timestamptz)
  IS '0197: con el cierre de pedidos encendido, avisa una hora antes y cinco minutos antes del cierre a los tripulantes que todavía no tienen pedido para el día operativo de mañana (con dispositivo, activos y sin candado de cobro). Una vez por persona, día y aviso.';

DO $do$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'crew-request-close-reminders';
  PERFORM cron.schedule('crew-request-close-reminders', '*/5 * * * *', $job$SELECT public.crew_request_close_reminders();$job$);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): crew_request_close_reminders queda creada pero nadie la llama.', SQLERRM;
END
$do$;

COMMIT;
