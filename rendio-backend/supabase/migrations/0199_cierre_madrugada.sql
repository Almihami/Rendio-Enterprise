-- =============================================================================
-- 0199 · El cierre de la madrugada: la franja de 12:00 a 2:00 a. m. cierra el día
--        de calendario ANTERIOR, a una hora propia (15-dic-2026)
-- =============================================================================
-- Arreglo acordado con el coordinador el 15-dic-2026 («sí, corrijámosla»). Una
-- tripulante con presentación el miércoles 16 a las 12:30 a. m. intentó pedir el
-- martes 15 a las 7:45 a. m. y la app no la dejó: «La madrugada del miércoles 16
-- (antes de las 2:00 a. m.) hace parte de la noche del martes 15, y esos traslados
-- al aeropuerto cerraron ayer a las 9:00 p. m.». Con 0197 el día operativo va de
-- las 2:00 a. m. a las 2:00 a. m. (route_night_cutoff_min), así que para la base esa
-- presentación es del MARTES operativo, que cerró el lunes 14 a las 9:00 p. m.: una
-- presentación entre las 12:00 y las 2:00 a. m. había que pedirla dos noches antes.
-- Nadie lo entiende así. A esa persona la recogen esa misma noche y el jefe necesita
-- la tarde para acomodarla.
--
-- QUÉ CAMBIA
--   · Ajuste nuevo app_settings.crew_request_close_night_min = hora (minutos desde
--     medianoche, 840 = 2:00 p. m.) a la que cierran, el día de calendario ANTERIOR,
--     las salidas con presentación antes de route_night_cutoff_min. Editable en
--     Ajustes: el jefe la mueve sin publicar nada.
--   · crew_request_close_at(timestamptz): la regla nueva. Con `local` = la hora de la
--     presentación en America/Bogota y `noche` = route_night_cutoff_min (120):
--       - la hora del día de `local` es menor que `noche` (la madrugada): cierra el
--         día de calendario anterior a la presentación, a crew_request_close_night_min.
--         Presentación miércoles 16 a las 0:30 → cierra el martes 15 a las 2:00 p. m.
--         (antes: el lunes 14 a las 9:00 p. m.).
--       - de `noche` en adelante: IGUAL QUE HOY. Cierra el día de calendario anterior
--         a crew_request_close_min (9:00 p. m.).
--   · Como el freno (guard_request_close, 0198) y el texto del error
--     (crew_request_close_label, 0197) ya llaman a esa función, no se tocan: el
--     mensaje sale solo con el día y la hora nuevos («cerraron el martes 15 a las
--     2:00 p. m.»).
--
-- QUÉ NO CAMBIA: ninguna fila; el interruptor (crew_request_close_enabled) ni la
-- hora de las 9:00 p. m.; solo salidas y solo el tripulante sobre su propia reserva
-- (0198); el jefe y el sistema pasan; mismo error RB403 / HINT 'request_closed'; el
-- corte del Excel y el «Late» (0130); los dos avisos de 0197/0198 (una hora y cinco
-- minutos antes de las 9:00 p. m.); el reloj (pg_cron); las llegadas.
--
-- GUARDAR EL AJUSTE: Ajustes escribe app_settings con un UPDATE directo, sin lista
-- de columnas ni permisos por columna (la política p_app_settings_update_admin de
-- 0008 deja actualizar la fila a un admin). La columna nueva se guarda igual que
-- crew_request_close_min: no hace falta ningún permiso ni RPC.
--
-- Una sola cuenta: ninguna otra función calcula el cierre por su lado (el freno y
-- el texto la llaman). Los avisos de 0197/0198 usan el «día operativo de mañana»
-- para decidir a quién avisar, no el cierre; no se tocan por pedido.
--
-- Se reemplaza una sola función de 0197 (crew_request_close_at). Depende de 0197 y 0198.
-- Reversa: down_migrations/0199_cierre_madrugada.down.sql
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. La hora del cierre de la madrugada
-- -----------------------------------------------------------------------------
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS crew_request_close_night_min int NOT NULL DEFAULT 840;
ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_crew_request_close_night_range;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_crew_request_close_night_range
  CHECK (crew_request_close_night_min BETWEEN 0 AND 1439);
COMMENT ON COLUMN public.app_settings.crew_request_close_night_min IS
  '0199: hora a la que se CIERRAN, el día de calendario ANTERIOR, las salidas con presentación antes de route_night_cutoff_min (la madrugada: 12:00 a 2:00 a. m.), en minutos desde medianoche (840 = 2:00 p. m.). Las demás cierran a crew_request_close_min.';

-- -----------------------------------------------------------------------------
-- 2. La cuenta del cierre (única)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crew_request_close_at(p_when timestamptz)
RETURNS timestamptz
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_when IS NULL THEN NULL
    -- La madrugada (antes de route_night_cutoff_min): cierra el día de calendario
    -- anterior, a su hora propia.
    WHEN (extract(hour FROM s.l)::int * 60 + extract(minute FROM s.l)::int) < s.noche
      THEN (((s.l::date - 1)::timestamp + make_interval(mins => s.madrugada)) AT TIME ZONE 'America/Bogota')
    -- De route_night_cutoff_min en adelante: igual que en 0197.
    ELSE (((s.l - make_interval(mins => s.noche))::date - 1)::timestamp
          + make_interval(mins => s.cierre)) AT TIME ZONE 'America/Bogota'
  END
  FROM (SELECT p_when AT TIME ZONE 'America/Bogota' AS l,
               coalesce((SELECT route_night_cutoff_min FROM public.app_settings WHERE id = 'singleton'), 120) AS noche,
               coalesce((SELECT crew_request_close_min FROM public.app_settings WHERE id = 'singleton'), 1260) AS cierre,
               coalesce((SELECT crew_request_close_night_min FROM public.app_settings WHERE id = 'singleton'), 840) AS madrugada) s;
$$;
GRANT EXECUTE ON FUNCTION public.crew_request_close_at(timestamptz) TO authenticated;
COMMENT ON FUNCTION public.crew_request_close_at(timestamptz)
  IS '0197/0199: cuándo se cierran los pedidos de un traslado a esa hora, en hora de Bogotá. Presentación antes de route_night_cutoff_min (la madrugada): el día de calendario anterior a crew_request_close_night_min. De ahí en adelante: el día de calendario anterior a crew_request_close_min.';

COMMIT;
