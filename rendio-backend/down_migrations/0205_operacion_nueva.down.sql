-- Deshace 0205. Las pantallas nuevas quedan apagadas (la app cae a las de siempre).
BEGIN;
DROP FUNCTION IF EXISTS public.driver_tomar_libre(uuid);
DROP FUNCTION IF EXISTS public.driver_avisar_libre(uuid, uuid);
DROP FUNCTION IF EXISTS public.driver_vuelta_deshacer_inicio(uuid);
DROP FUNCTION IF EXISTS public.driver_llegada_ordenar(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.driver_llegada_pasar(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.driver_pase_responder(uuid, boolean);
DROP FUNCTION IF EXISTS public.driver_pase_cancelar(uuid);
DROP FUNCTION IF EXISTS public.driver_pase_crear(uuid, uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.driver_pase_opciones(uuid, uuid);
DROP FUNCTION IF EXISTS public.driver_op_board();
DROP FUNCTION IF EXISTS public.pase_dar_vuelta(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.pase_alcanza(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.pase_texto(uuid, uuid);
DROP FUNCTION IF EXISTS public.pase_vigente(public.vuelta_pases);
DROP TABLE IF EXISTS public.vuelta_pases;
ALTER TABLE public.app_settings DROP COLUMN IF EXISTS asignacion_lista, DROP COLUMN IF EXISTS operacion_nueva;
COMMIT;
