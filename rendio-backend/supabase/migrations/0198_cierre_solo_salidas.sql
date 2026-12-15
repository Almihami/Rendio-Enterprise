-- =============================================================================
-- 0198 · El cierre de pedidos es solo para las SALIDAS (14-dic-2026)
-- =============================================================================
-- Primer día con el cierre (0197) encendido en producción. El jefe, por audio
-- (14-dic, 5:58 p. m.): «fue lo que yo te dije… [ciérrales] solo pedir el traslado
-- de la casa al aeropuerto, pero las llegadas a nosotros no nos afectan tanto.
-- Si puedes vetar eso después de las nueve, perfecto, pero las llegadas del
-- aeropuerto a la casa las puedes dejar habilitadas, así que las pidan cuando
-- ellas lo requieran». Ese mismo día una tripulante a la que le reasignaron
-- vuelos por el cierre del aeropuerto no pudo pedir su llegada: Coordinación le
-- dijo «pídelo tú» y la app no la dejó.
--
-- QUÉ CAMBIA
--   · guard_request_close(): solo frena la SALIDA (direction = home_to_airport).
--     Una LLEGADA (airport_to_home) se pide y se cambia a cualquier hora, también
--     para el mismo día, como antes de 0197.
--   · Para la salida todo sigue igual que en 0197: no se pide para un día que ya
--     cerró ni se trae a un día cerrado una salida de un día abierto; dentro de lo
--     ya cerrado sí se cambia la hora o el vuelo.
--   · El candado de UPDATE ahora también mira `direction` (hoy ninguna función del
--     tripulante lo cambia; es para que nadie vuelva salida una llegada pedida tarde).
--   · Los dos avisos (8:00 y 8:55 p. m.) dicen que lo que cierra es el traslado al
--     aeropuerto y que las llegadas se piden a cualquier hora. A quién le llegan
--     no cambia.
--   · El texto del error ya no dice «los pedidos» sino «los traslados al
--     aeropuerto» (así los ve el tripulante en su app: «Casa → Aeropuerto»). El
--     código (RB403) y el HINT (request_closed) son los mismos: la app que todavía
--     no se haya actualizado lo sigue reconociendo.
--
-- QUÉ NO CAMBIA: ninguna fila; el interruptor y la hora (siguen como estén); el
-- reloj (pg_cron); nada del jefe; 0130 y 0196.
-- No se modifica 0197: se reemplazan dos funciones suyas y un trigger.
-- Reversa: down_migrations/0198_cierre_solo_salidas.down.sql
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. El freno: solo salidas
-- -----------------------------------------------------------------------------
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
  -- 0198: el cierre es solo para las SALIDAS (casa → aeropuerto). Una llegada
  -- (aeropuerto → casa) se pide y se cambia a cualquier hora.
  IF NEW.direction IS DISTINCT FROM 'home_to_airport' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.required_arrival_at IS NOT DISTINCT FROM OLD.required_arrival_at
     AND NEW.direction IS NOT DISTINCT FROM OLD.direction THEN RETURN NEW; END IF;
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
    RAISE EXCEPTION 'Los traslados al aeropuerto para ese día cerraron % Si es urgente, escríbele a Coordinación.',   -- «p. m.» ya cierra con punto
      public.crew_request_close_label(v_new)
      USING ERRCODE = 'RB403', HINT = 'request_closed';
  END IF;

  -- Cambio de hora o de vuelo de una SALIDA. Dentro de lo ya cerrado se deja (un
  -- vuelo que se atrasa o se adelanta la misma noche). Lo que no se deja es traer
  -- a un día cerrado una salida que estaba en un día todavía abierto (eso es pedir
  -- tarde), ni volver salida de un día cerrado lo que era una llegada.
  IF OLD.direction IS DISTINCT FROM 'home_to_airport'
     OR (OLD.required_arrival_at IS NOT NULL
         AND v_now < public.crew_request_close_at(OLD.required_arrival_at)) THEN
    RAISE EXCEPTION 'Ese día ya cerró los traslados al aeropuerto (%): no puedes pasar el tuyo para allá. Si es urgente, escríbele a Coordinación.',
      public.crew_request_close_label(v_new)
      USING ERRCODE = 'RB403', HINT = 'request_closed';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_reservations_request_close_upd ON public.reservations;
CREATE TRIGGER tr_reservations_request_close_upd
  BEFORE UPDATE OF required_arrival_at, direction ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.guard_request_close();

-- -----------------------------------------------------------------------------
-- 2. Los dos avisos: lo que cierra es el traslado al aeropuerto
-- -----------------------------------------------------------------------------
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
    v_body  := 'Los traslados al aeropuerto de mañana se piden hasta las ' || v_hora || ' Las llegadas las puedes pedir a cualquier hora.';   -- «p. m.» ya cierra con punto
  ELSE
    v_falta := greatest(1, v_cierre - v_min);
    v_title := CASE WHEN v_falta = 1 THEN 'Queda 1 minuto ⏳' ELSE 'Quedan ' || v_falta || ' minutos ⏳' END;
    v_body  := 'A las ' || v_hora || ' cerramos los traslados al aeropuerto de mañana. Si viajas y aún no has pedido, hazlo ya.';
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

COMMENT ON FUNCTION public.crew_request_close_reminders(timestamptz)
  IS '0197/0198: con el cierre de pedidos encendido, avisa una hora antes y cinco minutos antes del cierre a los tripulantes que todavía no tienen pedido para el día operativo de mañana (con dispositivo, activos y sin candado de cobro). El cierre es solo para las salidas (casa → aeropuerto); el aviso lo dice. Una vez por persona, día y aviso.';

COMMENT ON COLUMN public.app_settings.crew_request_close_enabled IS
  '0197/0198: con esto encendido, el tripulante no puede pedir una SALIDA (casa → aeropuerto), ni pasarla, para un día operativo que ya cerró. Las llegadas se piden a cualquier hora. Los jefes sí pueden todo. Nace apagado.';
COMMENT ON COLUMN public.app_settings.crew_request_close_min IS
  '0197/0198: hora a la que se CIERRAN las salidas del día operativo siguiente, en minutos desde medianoche (1260 = 9:00 p. m.). Es aparte del corte del Excel (crew_request_cutoff_min, 0130). Mínimo 60 para que el aviso de una hora antes caiga el mismo día.';

COMMIT;
