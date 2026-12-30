-- Deshace 0210. La pantalla sigue sirviendo sin ella: vuelve a mirar una vez por minuto.
BEGIN;
DROP FUNCTION IF EXISTS public.admin_dia_huella(date);
COMMIT;
