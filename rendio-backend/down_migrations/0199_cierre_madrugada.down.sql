-- =============================================================================
-- 0199 (down) · El cierre vuelve a contar la madrugada como lo dejó 0198
-- =============================================================================
-- Deja crew_request_close_at() tal como la dejó 0197 (la madrugada de 12:00 a
-- 2:00 a. m. vuelve a ser del día operativo anterior y cierra a las 9:00 p. m. de
-- dos días antes) y quita el ajuste crew_request_close_night_min. No borra ni cambia
-- ningún pedido, ni toca el interruptor ni la hora de las 9:00 p. m.
-- La función se redefine ANTES de quitar la columna: así nunca queda una versión
-- que lea una columna que no existe.
-- =============================================================================

BEGIN;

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

ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_crew_request_close_night_range;
ALTER TABLE public.app_settings DROP COLUMN IF EXISTS crew_request_close_night_min;

COMMIT;
