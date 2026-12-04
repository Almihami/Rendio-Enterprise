-- Down de 0192 (PreRuta). Quita el cron, las funciones, la tabla y el interruptor.
BEGIN;
DO $do$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('preruta-1945', 'preruta-2015', 'preruta-2100', 'preruta-2300');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%)', SQLERRM;
END
$do$;
DROP FUNCTION IF EXISTS public.preruta_disparar(text);
DROP FUNCTION IF EXISTS public.preruta_guardar(date, text, text, text, jsonb, jsonb, text);
DROP TABLE IF EXISTS public.route_prerutas;
ALTER TABLE public.app_settings DROP COLUMN IF EXISTS preruta_activa;
COMMIT;
