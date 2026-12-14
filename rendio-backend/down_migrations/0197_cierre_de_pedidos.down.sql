-- =============================================================================
-- 0197 (down) · Quita el cierre de pedidos
-- =============================================================================
-- No borra ni cambia ningún pedido. Vuelve a lo de antes: el tripulante pide a
-- cualquier hora (el corte del Excel y el «Late» de 0130 siguen igual).
-- =============================================================================

BEGIN;

DO $do$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'crew-request-close-reminders';
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): no había reloj que quitar.', SQLERRM;
END
$do$;

DROP TRIGGER IF EXISTS tr_reservations_request_close_upd ON public.reservations;
DROP TRIGGER IF EXISTS tr_reservations_request_close_ins ON public.reservations;
DROP FUNCTION IF EXISTS public.crew_request_close_reminders(timestamptz);
DROP FUNCTION IF EXISTS public.guard_request_close();
DROP FUNCTION IF EXISTS public.crew_request_close_label(timestamptz);
DROP FUNCTION IF EXISTS public.crew_request_close_at(timestamptz);
DROP FUNCTION IF EXISTS public.crew_request_now();

ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_crew_request_close_range;
ALTER TABLE public.app_settings DROP COLUMN IF EXISTS crew_request_close_min;
ALTER TABLE public.app_settings DROP COLUMN IF EXISTS crew_request_close_enabled;

COMMIT;
