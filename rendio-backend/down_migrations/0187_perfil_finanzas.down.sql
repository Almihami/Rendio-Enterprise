-- Deshace 0187 (perfil «finanzas»).
--
-- Postgres no tiene «quitar un valor de un enum»: habría que recrear el tipo
-- `user_role` y todo lo que cuelga de él (la columna `profiles.role` y cada
-- política que la lee). No vale la pena y es más riesgo que dejarlo: un valor
-- que nadie usa no cambia nada.
--
-- Lo que sí hay que hacer ANTES de bajar la 0188 es no dejar cuentas con ese
-- perfil. Este archivo las suspende; no las convierte en otra cosa, porque
-- pasarlas a conductor o a jefe les daría permisos que nunca tuvieron.

BEGIN;

UPDATE public.profiles
   SET is_active = false,
       suspended_reason = coalesce(suspended_reason, 'Se retiró el perfil de finanzas'),
       suspended_at = coalesce(suspended_at, now())
 WHERE role::text = 'finanzas'
   AND is_active IS NOT FALSE;

COMMIT;
