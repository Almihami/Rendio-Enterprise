-- Deshace 0203: las mismas reglas, preguntando el rol por cada fila (como estaban).
-- Sola y entre BEGIN y COMMIT, para que el límite de espera valga (los GPS no hacen fila).
SET LOCAL lock_timeout = '2s';

ALTER POLICY p_driver_locations_select_admin ON public.driver_locations
  USING (public.current_user_role() = 'admin');

ALTER POLICY p_driver_locations_select_own ON public.driver_locations
  USING (public.current_user_role() = 'driver' AND driver_profile_id = public.current_driver_id());

ALTER POLICY p_driver_locations_select_aux ON public.driver_locations
  USING (public.current_user_role() = 'auxiliar' AND route_assignment_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
                 WHERE rs.route_assignment_id = driver_locations.route_assignment_id
                   AND r.auxiliar_profile_id = public.current_auxiliar_id()
                   AND r.cancelled_at IS NULL
                   AND coalesce(r.status_h2a::text, r.status_a2h::text) = ANY (ARRAY['en_route','at_pickup','on_board','picked_up','en_route_home'])));
