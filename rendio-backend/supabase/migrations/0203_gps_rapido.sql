-- 0203 · Leer la ubicación de los conductores sin revisar toda la semana (26-dic-2026).
--
-- Harold: «el módulo de las asignaciones es súper lento». Medido en producción: abrir Asignación tarda
-- ~6,5 s y 3,5–6,5 s son UNA consulta a driver_locations. La regla de acceso preguntaba «¿qué rol
-- tiene?» una vez POR CADA ubicación (24.000 filas = 5,5 s). Es el 24 % de todo el trabajo de la base.
--
-- Mismas reglas, mismo resultado: con (SELECT …) la pregunta se hace una sola vez por consulta.
-- Se puede correr dos veces. No cambia datos.
--
-- La tabla recibe ubicaciones todo el día: si alguien la está leyendo, el cambio espera máximo 2 s y se
-- cancela solo (se corre otra vez) en vez de dejar en fila los GPS de los que van manejando.
SET LOCAL lock_timeout = '2s';

ALTER POLICY p_driver_locations_select_admin ON public.driver_locations
  USING ((SELECT public.current_user_role()) = 'admin');

ALTER POLICY p_driver_locations_select_own ON public.driver_locations
  USING ((SELECT public.current_user_role()) = 'driver' AND driver_profile_id = (SELECT public.current_driver_id()));

ALTER POLICY p_driver_locations_select_aux ON public.driver_locations
  USING ((SELECT public.current_user_role()) = 'auxiliar' AND route_assignment_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
                 WHERE rs.route_assignment_id = driver_locations.route_assignment_id
                   AND r.auxiliar_profile_id = (SELECT public.current_auxiliar_id())
                   AND r.cancelled_at IS NULL
                   AND coalesce(r.status_h2a::text, r.status_a2h::text) = ANY (ARRAY['en_route','at_pickup','on_board','picked_up','en_route_home'])));
