-- Down de 0201 (reparto en vivo). Quita lo que agregó; no toca despacho_estado,
-- despacho_asignar, driver_take_route ni las vueltas. El historial de cambios de
-- conductor (route_driver_log) se BORRA: sácalo antes si lo quieres conservar.
-- Antes de correrlo: la Edge Function despacho-llegadas debe estar en una versión
-- que no llame reparto_foto_servicio (o con reparto_vivo = false, que es lo mismo).
BEGIN;

DROP FUNCTION IF EXISTS public.reparto_avisar(uuid, text, timestamptz, int, text, text);
DROP FUNCTION IF EXISTS public.reparto_proponer(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.reparto_mover(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.driver_ceder_vuelta(uuid, boolean);
DROP FUNCTION IF EXISTS public.driver_tomar_vuelta(uuid);
DROP FUNCTION IF EXISTS public.admin_reparto_aplicar(jsonb);
DROP FUNCTION IF EXISTS public.reparto_foto_servicio();
DROP FUNCTION IF EXISTS public.driver_reparto_foto();
DROP FUNCTION IF EXISTS public.admin_reparto_foto();
DROP FUNCTION IF EXISTS public.reparto_foto_de(uuid, timestamptz);
DROP FUNCTION IF EXISTS public.reparto_vuelta(uuid, uuid, timestamptz, double precision, double precision, int, jsonb, numeric, numeric, boolean);
DROP FUNCTION IF EXISTS public.reparto_leg(jsonb, int, uuid, double precision, double precision, boolean, uuid, double precision, double precision, boolean, numeric, numeric);
DROP FUNCTION IF EXISTS public.reparto_tiempos(uuid);

DROP TRIGGER IF EXISTS trg_ra_log_conductor ON public.route_assignments;
DROP FUNCTION IF EXISTS public.ra_log_conductor();
DROP TABLE IF EXISTS public.route_driver_log;

ALTER TABLE public.route_assignments DROP COLUMN IF EXISTS cedida_at;
ALTER TABLE public.app_settings
  DROP COLUMN IF EXISTS reparto_vivo,
  DROP COLUMN IF EXISTS reparto_auto_cambios,
  DROP COLUMN IF EXISTS reparto_conductor_toma;

NOTIFY pgrst, 'reload schema';
COMMIT;
