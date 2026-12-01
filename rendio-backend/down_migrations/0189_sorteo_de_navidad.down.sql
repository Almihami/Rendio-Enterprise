-- Deshace 0189 (sorteo de Navidad). Los códigos vuelven a salir al azar sin filtro.
-- No devuelve a ninguna reserva el código que tenía antes: no hace falta, cualquier
-- número de 2 dígitos sirve para encontrarse.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'raffle-tick';
  END IF;
END $$;

DROP TRIGGER IF EXISTS tr_reservations_raffle_status ON public.reservations;

-- La función de 0097, tal cual estaba.
CREATE OR REPLACE FUNCTION public.reservation_trip_extras()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ap public.auxiliar_profiles%ROWTYPE;
BEGIN
  -- El código lo pone la base (0086). Desde 0097 es de 2 dígitos. Un admin (o
  -- un script) que ya trae uno válido lo conserva; un tripulante no elige el suyo.
  IF NEW.meet_code IS NULL OR public.current_user_role() = 'auxiliar' THEN
    NEW.meet_code := lpad(floor(random() * 100)::int::text, 2, '0');
  END IF;

  NEW.meeting_point := nullif(btrim(coalesce(NEW.meeting_point, '')), '');
  IF NEW.meeting_point IS NULL AND NEW.residence_id IS NOT NULL THEN
    SELECT * INTO ap FROM public.auxiliar_profiles WHERE id = NEW.auxiliar_profile_id;
    IF FOUND AND ap.residence_id IS NOT NULL AND NEW.residence_id = ap.residence_id THEN
      NEW.meeting_point := nullif(btrim(coalesce(ap.meeting_point, '')), '');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reservation_trip_extras() FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.raffle_claim(uuid);
DROP FUNCTION IF EXISTS public.raffle_state();
DROP FUNCTION IF EXISTS public.raffle_tick();
DROP FUNCTION IF EXISTS public.tg_raffle_on_status();
DROP FUNCTION IF EXISTS public.raffle_check(uuid, text);
DROP FUNCTION IF EXISTS public.raffle_award(uuid, text);
DROP FUNCTION IF EXISTS public.raffle_left_text(uuid);
DROP FUNCTION IF EXISTS public.raffle_code_visible(uuid);
DROP FUNCTION IF EXISTS public.raffle_free_code(text[]);
DROP FUNCTION IF EXISTS public.raffle_reserved_codes();

DROP TABLE IF EXISTS public.raffle_prizes;
DROP TABLE IF EXISTS public.raffles;

COMMIT;
