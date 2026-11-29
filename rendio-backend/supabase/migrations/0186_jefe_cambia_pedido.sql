-- =============================================================================
-- 0186 · El jefe cambia la hora y el vuelo de un pedido que ya existe
-- =============================================================================
-- 29-nov-2026. Cris (Coordinación), nota de voz del 28-nov, 10:29 a. m.: «cuando los
-- tripulantes me dicen… llego más tarde, pásame para el vuelo tal. Entonces uno le
-- da a actualizar la hora, no se está actualizando la hora… uno le actualiza manual,
-- no actualiza».
--
-- No había cómo. La hora y el vuelo de un pedido (reservations.required_arrival_at y
-- el «Vuelo AV9563. » de las notas) solo los podía cambiar su dueño
-- (auxiliar_change_flight). Lo que el jefe tenía a mano —«Cambiar hora» de una
-- vuelta, volver a pegar la ruta— cambia la hora de la VUELTA, y la fila de una
-- llegada se lee por la hora del vuelo o del pedido: por eso «no actualizaba».
-- El rodeo era cancelar el traslado y volver a crearlo. Lo que quedó en la base:
--   · 28-nov, Gloria: 10:24 se cancela su llegada de las 11:30 («Demorado») y 10:26
--     se le crea otra a las 12:25, mismo vuelo. A las 12:25 el jefe vuelve a pegar
--     la línea con «13:15»: cambió la vuelta y el vuelo que se sigue, y el pedido
--     siguió en 12:25 hasta que FlightRadar dio la hora (13:00).
--   · Del 20 al 28-nov: unos 40 pares «cancelar y volver a crear» hechos por un
--     jefe para la misma persona, con motivos «Cambia hora», «demora de vuelo»,
--     «Cambio de hora», «Demorado»… Cada par son dos avisos al tripulante, un código
--     de encuentro nuevo y un pedido cancelado de más en sus cuentas.
--
-- QUÉ HACE. admin_change_reservation(pedido, hora, vuelo) es la rama «updated» de
-- auxiliar_change_flight (0135), para un jefe:
--   · Solo un jefe (rol admin), y solo pedidos de SU organización.
--   · Cambia la hora (salida: presentación en JMC · llegada: aterrizaje) y, si viene,
--     el vuelo: lo deja en las notas como lo escribe la app («Vuelo AV9563. …»,
--     conservando lo que escribió la persona y «· Regreso del mismo día»). El código
--     del vuelo lo recalcula el disparador de 0099, como siempre.
--   · p_flight NULL o vacío = el vuelo queda como estaba. De reserva (hotel / JMC) o
--     de trabajo en tierra no hay vuelo: lo que venga se ignora.
--   · No cambia un traslado cancelado, en curso o terminado, ni un privado pedido o
--     aprobado (ese tiene precio y camioneta: se cambia en Privados).
--   · La hora: desde hace 2 horas hasta 30 días (lo mismo que admin_create_reservation):
--     el jefe corrige también un vuelo que ya debía haber llegado.
--   · NO mueve la vuelta ni avisa al tripulante. La persona se queda donde estaba; el
--     jefe ve la hora nueva en Asignación y le corre la hora a la vuelta o lo pasa si
--     hace falta. (El acomodo por vuelo sigue mirando solo a FlightRadar.)
--
-- RASTRO.
--   · reservation_changes: lo anota el disparador de 0153 (tg_reservations_cambios)
--     al cambiar la hora o las notas, con actor_role 'admin' y by_owner false. Aquí
--     no se inserta otra fila (saldría doble).
--   · audit_events: 'reservation_changed_by_admin', con la hora y el vuelo de antes y
--     de ahora (igual que 'reservation_by_admin' de 0139 al crear).
--
-- No toca tablas ni otras funciones. Se puede aplicar sola: sin el botón de la app
-- nadie la llama. Para devolverlo: DROP FUNCTION public.admin_change_reservation(uuid, timestamptz, text);
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_change_reservation(
  p_reservation_id uuid,
  p_when           timestamptz,          -- salida: presentación en JMC · llegada: aterrizaje
  p_flight         text DEFAULT NULL     -- NULL o '' = el vuelo queda como estaba
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org        uuid := public.current_user_org();
  r            public.reservations%ROWTYPE;
  v_resorg     uuid;
  v_raw        text;
  v_old_flight text;
  v_flight     text;
  v_regreso    boolean;
  v_user       text;
  v_notes      text;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un jefe cambia el pedido de un tripulante' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO r FROM public.reservations
   WHERE id = p_reservation_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ese pedido no existe' USING ERRCODE = 'P0002';
  END IF;
  -- De otra organización: lo mismo que si no existiera.
  SELECT pr.organization_id INTO v_resorg
    FROM public.auxiliar_profiles ap JOIN public.profiles pr ON pr.id = ap.profile_id
   WHERE ap.id = r.auxiliar_profile_id;
  IF v_resorg IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'Ese pedido no existe' USING ERRCODE = 'P0002';
  END IF;
  IF r.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ese traslado está cancelado' USING ERRCODE = '22023';
  END IF;

  -- Los mismos estados que frenan al tripulante en auxiliar_change_flight.
  v_raw := COALESCE(r.status_h2a::text, r.status_a2h::text);
  IF v_raw IN ('en_route', 'at_pickup', 'on_board', 'picked_up', 'en_route_home', 'delivered', 'no_show', 'cancelled') THEN
    RAISE EXCEPTION 'Ese traslado ya está en curso o terminó: no se le cambia la hora' USING ERRCODE = '22023';
  END IF;
  -- El privado pedido o aprobado tiene precio y camioneta: no se cambia desde aquí.
  IF r.service_level::text = 'private' AND r.private_status::text IN ('requested', 'approved') THEN
    RAISE EXCEPTION 'Es un traslado privado: se cambia desde Privados' USING ERRCODE = '22023';
  END IF;

  IF p_when IS NULL THEN
    RAISE EXCEPTION 'Falta la hora nueva' USING ERRCODE = '22023';
  END IF;
  -- La misma ventana de admin_create_reservation (0139).
  IF p_when < now() - interval '2 hours' OR p_when > now() + interval '30 days' THEN
    RAISE EXCEPTION 'La hora tiene que ser de hoy en adelante (hasta 30 días)' USING ERRCODE = '22023';
  END IF;

  -- El vuelo: sin espacios ni guion, en mayúscula (el formato que escribe el pedido,
  -- «Vuelo AV9412. », y que notes_without_flight sabe quitar). De reserva o de
  -- trabajo en tierra no hay vuelo: lo que venga se ignora.
  v_flight := CASE WHEN r.reserve_place IS NOT NULL OR coalesce(r.ground_ops, false) THEN NULL
    ELSE nullif(upper(regexp_replace(coalesce(p_flight, ''), '[[:space:]-]', '', 'g')), '') END;
  IF v_flight IS NOT NULL AND v_flight !~ '^[A-Z]{0,3}[0-9]{2,5}$' THEN
    RAISE EXCEPTION 'Ese número de vuelo no se entiende (ej.: AV9412)' USING ERRCODE = '22023';
  END IF;

  SELECT f.flight_number INTO v_old_flight FROM public.flights f WHERE f.id = r.flight_id;
  IF v_old_flight IS NULL THEN
    v_old_flight := nullif(upper(regexp_replace(
      coalesce(substring(r.notes FROM '(?i)vuelo\s*:?\s*([A-Za-z]{0,3}\s*-?\s*[0-9]{2,5})'), ''),
      '[[:space:]-]', '', 'g')), '');
  END IF;

  IF p_when = r.required_arrival_at AND (v_flight IS NULL OR v_flight IS NOT DISTINCT FROM v_old_flight) THEN
    RETURN jsonb_build_object('mode', 'updated', 'unchanged', true,
                              'required_arrival_at', r.required_arrival_at, 'flight', v_old_flight);
  END IF;

  -- Las notas, como las deja auxiliar_change_flight: sin vuelo nuevo quedan como estaban.
  IF v_flight IS NULL THEN
    v_notes := r.notes;
  ELSE
    v_regreso := coalesce(r.notes, '') ~* '\s*·\s*Regreso del mismo día\s*$';
    v_user := public.notes_without_flight(r.notes);
    v_notes := btrim('Vuelo ' || v_flight || '. ' || coalesce(v_user, '')
                     || CASE WHEN v_regreso THEN ' · Regreso del mismo día' ELSE '' END);
  END IF;

  UPDATE public.reservations
     SET required_arrival_at = p_when,
         notes = nullif(v_notes, ''),
         flight_id = CASE WHEN v_flight IS NOT NULL AND v_flight IS DISTINCT FROM v_old_flight THEN NULL ELSE flight_id END
   WHERE id = r.id;

  INSERT INTO public.audit_events (actor_profile_id, event_type, entity_type, entity_id, payload)
  VALUES (auth.uid(), 'reservation_changed_by_admin', 'reservation', r.id,
          jsonb_build_object('auxiliar_profile_id', r.auxiliar_profile_id, 'direction', r.direction,
                             'old_when', r.required_arrival_at, 'new_when', p_when,
                             'old_flight', v_old_flight, 'new_flight', coalesce(v_flight, v_old_flight)));

  RETURN jsonb_build_object('mode', 'updated', 'required_arrival_at', p_when,
                            'flight', coalesce(v_flight, v_old_flight),
                            'old_when', r.required_arrival_at, 'old_flight', v_old_flight);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_change_reservation(uuid, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_change_reservation(uuid, timestamptz, text) TO authenticated;

COMMENT ON FUNCTION public.admin_change_reservation(uuid, timestamptz, text)
  IS '0186: un jefe cambia la hora (y el vuelo, si viene) de un pedido de su organización. Es la rama «updated» de auxiliar_change_flight: no mueve la vuelta ni avisa. No cambia cancelados, en curso, terminados ni privados pedidos/aprobados. Rastro: reservation_changes (disparador de 0153, actor_role admin) y audit_events reservation_changed_by_admin.';

NOTIFY pgrst, 'reload schema';

COMMIT;
