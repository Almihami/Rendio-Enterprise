-- =============================================================================
-- 0189 · Sorteo de Navidad: tres códigos de encuentro premiados (14 · 77 · 00)
-- =============================================================================
-- 30-nov-2026. Harold: «mañana vamos a implementar el sorteo de la publicidad que
-- hicimos». El video y el anuncio dicen: «tu código de encuentro puede hacerte
-- ganar: 14, 77 y 00; si te sale uno de ellos y eres la primera persona a la que le
-- sale, ganas tu mensualidad de enero».
--
-- EL PROBLEMA DE DEJARLO AL AZAR. El código es de 2 dígitos al azar por reserva
-- (0097) y hay ~80 reservas al día: cada número le sale a alguien casi todos los
-- días. Los tres premios se irían en la primera semana.
--
-- LO QUE DECIDIÓ HAROLD (30-nov):
--   · Los tres números NO salen por azar en todo el mes. Cada uno sale en SU día
--     (10, 20 y 31 de diciembre). Las fechas no se anuncian.
--   · Ese día la base le pone el número a UN traslado del día escogido al azar.
--   · «Es solo si le sale el código, ya ganó»: gana en el momento en que el código
--     le APARECE (cuando el conductor va por él; en una llegada, cuando ya tiene
--     conductor ese día). No depende de subirse ni de que el conductor lo escriba.
--   · Si esa persona cancela antes de que le aparezca, el número pasa a otro
--     traslado del mismo día (y si el día se acaba, al siguiente).
--   · Rionegro gana enero completo y los alrededores el 50 %: eso va en los
--     términos y condiciones de la app. La base NO calcula el premio: guarda el
--     sector del ganador y les avisa a los jefes, que lo aplican a mano.
--
-- QUÉ HACE:
--   1. raffles / raffle_prizes: el sorteo y sus tres premios (número, día en que
--      sale, quién lo lleva hoy, quién lo ganó). Solo las funciones escriben; el
--      jefe puede leer.
--   2. reservation_trip_extras(): el código al azar nunca es un número reservado
--      (ni aunque lo traiga escrito un script).
--   3. Los traslados que ya tenían uno de los tres números y todavía no lo han
--      visto reciben otro.
--   4. raffle_tick() (cron cada 5 min): el día que toca le pone el número a un
--      traslado, lo pasa a otro si el primero se cayó, y marca al ganador si el
--      código ya le está saliendo.
--   5. Disparador en reservations: al cambiar el estado del traslado mira si a esa
--      persona le acaba de aparecer un número premiado.
--   6. raffle_state() y raffle_claim(): lo que lee la app del tripulante (qué
--      números siguen vivos, si yo gané) y el aviso «mi app me está mostrando el
--      código». Nunca dicen las fechas ni quién ganó.
--   7. Avisos por la bandeja de siempre (notification_outbox): al ganador, a todos
--      los tripulantes (sin nombre) y a los jefes (con nombre y sector).
--
-- PARTICIPA: quien tiene cuenta de tripulante activa y, con require_billing (así
-- nace), mensualidad activa y sin pausar. Una persona no gana dos veces.
--
-- APAGAR: UPDATE public.raffles SET active = false WHERE key = 'navidad-2026';
-- (los números vuelven a salir al azar y la app deja de mostrar la franja).
-- Solo, sin tocar nada: pasado el 31-dic con los tres premios entregados.
--
-- Deshacer: down_migrations/0189_sorteo_de_navidad.down.sql.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Tablas
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.raffles (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  key             text NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  title           text NOT NULL,
  starts_on       date NOT NULL,                 -- días de Bogotá, inclusive
  ends_on         date NOT NULL,
  active          boolean NOT NULL DEFAULT true,
  require_billing boolean NOT NULL DEFAULT true, -- solo quien tiene mensualidad activa
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT raffles_org_key UNIQUE (organization_id, key),
  CONSTRAINT raffles_fechas CHECK (ends_on >= starts_on)
);
DROP TRIGGER IF EXISTS tr_raffles_set_updated_at ON public.raffles;
CREATE TRIGGER tr_raffles_set_updated_at
  BEFORE UPDATE ON public.raffles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.raffle_prizes (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  raffle_id             uuid NOT NULL REFERENCES public.raffles(id) ON DELETE CASCADE,
  code                  text NOT NULL CHECK (code ~ '^[0-9]{2}$'),
  position              smallint NOT NULL DEFAULT 1,     -- orden en pantalla (no es el orden en que salen)
  release_day           date NOT NULL,                   -- el día en que sale (no se le dice a nadie)
  reservation_id        uuid NULL REFERENCES public.reservations(id) ON DELETE SET NULL,  -- quién lo lleva hoy
  assigned_at           timestamptz NULL,
  winner_profile_id     uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  winner_reservation_id uuid NULL REFERENCES public.reservations(id) ON DELETE SET NULL,
  winner_sector         text NULL,                       -- el sector de cobro del ganador, para los jefes
  won_at                timestamptz NULL,
  won_via               text NULL,                       -- 'estado' · 'app' · 'reloj' · 'simulado'
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT raffle_prizes_raffle_code UNIQUE (raffle_id, code)
);
CREATE INDEX IF NOT EXISTS idx_raffle_prizes_reservation
  ON public.raffle_prizes(reservation_id) WHERE reservation_id IS NOT NULL;
DROP TRIGGER IF EXISTS tr_raffle_prizes_set_updated_at ON public.raffle_prizes;
CREATE TRIGGER tr_raffle_prizes_set_updated_at
  BEFORE UPDATE ON public.raffle_prizes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.raffles       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.raffle_prizes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.raffles, public.raffle_prizes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.raffles, public.raffle_prizes TO authenticated;

-- El jefe lee (las fechas y quién ganó). El tripulante no ve estas tablas: lo suyo
-- sale por raffle_state(), que no dice ni fechas ni nombres.
DROP POLICY IF EXISTS raffles_admin_read ON public.raffles;
CREATE POLICY raffles_admin_read ON public.raffles
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org() AND public.current_user_role() = 'admin');
DROP POLICY IF EXISTS raffle_prizes_admin_read ON public.raffle_prizes;
CREATE POLICY raffle_prizes_admin_read ON public.raffle_prizes
  FOR SELECT TO authenticated
  USING (public.current_user_role() = 'admin' AND EXISTS (
    SELECT 1 FROM public.raffles r
    WHERE r.id = raffle_prizes.raffle_id AND r.organization_id = public.current_user_org()));

COMMENT ON TABLE public.raffles IS
  '0189: sorteos por código de encuentro. active = false lo apaga (los números vuelven al azar).';
COMMENT ON TABLE public.raffle_prizes IS
  '0189: los premios de un sorteo: el número, el día en que sale, el traslado que lo lleva hoy y quién lo ganó.';

-- -----------------------------------------------------------------------------
-- 2. Los números reservados no salen por azar
-- -----------------------------------------------------------------------------
-- Reservado = de un sorteo encendido, mientras no tenga ganador o el sorteo no
-- haya terminado. Pasado el último día con los premios entregados, vuelven solos.
CREATE OR REPLACE FUNCTION public.raffle_reserved_codes()
RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(array_agg(DISTINCT p.code), '{}'::text[])
  FROM public.raffle_prizes p
  JOIN public.raffles r ON r.id = p.raffle_id
  WHERE r.active
    AND (p.winner_profile_id IS NULL OR (now() AT TIME ZONE 'America/Bogota')::date <= r.ends_on);
$$;
REVOKE ALL ON FUNCTION public.raffle_reserved_codes() FROM PUBLIC, anon, authenticated;

-- Un código al azar de 2 dígitos que no sea ninguno de los reservados.
CREATE OR REPLACE FUNCTION public.raffle_free_code(p_reserved text[] DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql VOLATILE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res text[] := coalesce(p_reserved, '{}'::text[]);
  v     text;
  i     int := 0;
BEGIN
  LOOP
    v := lpad(floor(random() * 100)::int::text, 2, '0');
    i := i + 1;
    EXIT WHEN NOT (v = ANY (v_res)) OR i >= 200;
  END LOOP;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public.raffle_free_code(text[]) FROM PUBLIC, anon, authenticated;

-- La función de 0097, igual, más el filtro de los números del sorteo.
CREATE OR REPLACE FUNCTION public.reservation_trip_extras()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ap    public.auxiliar_profiles%ROWTYPE;
  v_res text[];
BEGIN
  -- El código lo pone la base (0086). Desde 0097 es de 2 dígitos. Un admin (o
  -- un script) que ya trae uno válido lo conserva; un tripulante no elige el suyo.
  IF NEW.meet_code IS NULL OR public.current_user_role() = 'auxiliar' THEN
    NEW.meet_code := lpad(floor(random() * 100)::int::text, 2, '0');
  END IF;
  -- 0189: los números del sorteo no nacen con la reserva, venga de donde venga.
  -- El día que toca los pone raffle_tick().
  v_res := public.raffle_reserved_codes();
  IF NEW.meet_code = ANY (v_res) THEN
    NEW.meet_code := public.raffle_free_code(v_res);
  END IF;

  NEW.meeting_point := nullif(btrim(coalesce(NEW.meeting_point, '')), '');
  IF NEW.meeting_point IS NULL AND NEW.residence_id IS NOT NULL THEN
    SELECT * INTO ap FROM public.auxiliar_profiles WHERE id = NEW.auxiliar_profile_id;
    IF FOUND AND ap.residence_id IS NOT NULL AND NEW.residence_id = ap.residence_id THEN
      NEW.meeting_point := nullif(btrim(coalesce(ap.meeting_point, '')), '');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reservation_trip_extras() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. ¿A esta persona ya le aparece su código?
-- -----------------------------------------------------------------------------
-- La misma regla de la app (auxMeetVisible, auxiliar.js), dicha con los datos de
-- la base:
--   · salida: el conductor va hacia él o ya llegó (en_route / at_pickup, o su
--     parada marcada «arrived»); de ahí en adelante ya lo vio.
--   · llegada: es su día y ya tiene conductor (driver_assigned en una vuelta
--     publicada con conductor); de ahí en adelante ya lo vio.
CREATE OR REPLACE FUNCTION public.raffle_code_visible(p_reservation_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.reservations r
    WHERE r.id = p_reservation_id
      AND r.cancelled_at IS NULL
      AND (
        r.status_h2a IN ('en_route', 'at_pickup', 'on_board', 'delivered')
        OR r.status_a2h IN ('picked_up', 'en_route_home', 'delivered')
        OR (r.direction = 'home_to_airport'
            AND coalesce(r.status_h2a::text, '') NOT IN ('no_show', 'cancelled')
            AND EXISTS (
              SELECT 1 FROM public.route_stops rs
              JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
              WHERE rs.reservation_id = r.id AND rs.status::text = 'arrived'
                AND ra.status IN ('planned', 'in_progress')))
        OR (r.status_a2h = 'driver_assigned'
            AND (r.required_arrival_at AT TIME ZONE 'America/Bogota')::date
                  <= (now() AT TIME ZONE 'America/Bogota')::date
            AND EXISTS (
              SELECT 1 FROM public.route_stops rs
              JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
              WHERE rs.reservation_id = r.id
                AND ra.driver_profile_id IS NOT NULL
                AND ra.status IN ('planned', 'in_progress')))
      ));
$$;
REVOKE ALL ON FUNCTION public.raffle_code_visible(uuid) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. El ganador y los avisos
-- -----------------------------------------------------------------------------
-- «Quedan el 77 y el 00.» / «Queda el 00.» / «Ya salieron los tres premios.»
CREATE OR REPLACE FUNCTION public.raffle_left_text(p_raffle uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH v AS (
    SELECT array_agg(p.code ORDER BY p.position, p.code) AS c
    FROM public.raffle_prizes p
    WHERE p.raffle_id = p_raffle AND p.winner_profile_id IS NULL
  )
  SELECT CASE coalesce(array_length(c, 1), 0)
    WHEN 0 THEN 'Ya salieron todos los premios. ¡Gracias por participar!'
    WHEN 1 THEN 'Queda el ' || c[1] || '. Revisa tu código en cada traslado.'
    ELSE 'Quedan el ' || array_to_string(c[1:array_length(c, 1) - 1], ', el ')
         || ' y el ' || c[array_length(c, 1)] || '. Revisa tu código en cada traslado.'
  END
  FROM v;
$$;
REVOKE ALL ON FUNCTION public.raffle_left_text(uuid) FROM PUBLIC, anon, authenticated;

-- Marca al ganador (una sola vez) y encola los tres avisos. true si lo marcó.
CREATE OR REPLACE FUNCTION public.raffle_award(p_prize_id uuid, p_via text DEFAULT 'estado')
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  pr      public.raffle_prizes%ROWTYPE;
  rf      public.raffles%ROWTYPE;
  v_prof  uuid;
  v_name  text;
  v_sect  text;
  v_left  text;
  v_tag   text;
  x       record;
BEGIN
  SELECT * INTO pr FROM public.raffle_prizes WHERE id = p_prize_id FOR UPDATE;
  IF NOT FOUND OR pr.winner_profile_id IS NOT NULL OR pr.reservation_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT * INTO rf FROM public.raffles WHERE id = pr.raffle_id;
  IF NOT FOUND OR NOT rf.active THEN RETURN false; END IF;

  SELECT ap.profile_id, nullif(btrim(coalesce(pf.full_name, '')), ''),
         (SELECT nullif(btrim(coalesce(b.sector, '')), '') FROM public.auxiliar_billing b
           WHERE b.auxiliar_profile_id = ap.id LIMIT 1)
    INTO v_prof, v_name, v_sect
  FROM public.reservations r
  JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
  JOIN public.profiles pf          ON pf.id = ap.profile_id
  WHERE r.id = pr.reservation_id AND r.cancelled_at IS NULL AND r.meet_code = pr.code;
  IF v_prof IS NULL THEN RETURN false; END IF;

  UPDATE public.raffle_prizes
     SET winner_profile_id = v_prof, winner_reservation_id = pr.reservation_id,
         winner_sector = v_sect, won_at = now(), won_via = coalesce(nullif(btrim(p_via), ''), 'estado')
   WHERE id = pr.id AND winner_profile_id IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;

  v_tag  := 'raffle:' || rf.key || ':' || pr.code;
  v_left := public.raffle_left_text(rf.id);

  -- Los avisos nunca tumban el premio: si la bandeja falla, el ganador igual queda.
  BEGIN
    PERFORM public.trip_notify(v_prof, '¡Ganaste el sorteo de Navidad! 🎁',
      'Tu código ' || pr.code || ' salió premiado. Abre la app para ver tu premio.',
      '/', v_tag || ':gano');

    FOR x IN
      SELECT p.id FROM public.profiles p
      WHERE p.organization_id = rf.organization_id AND p.role = 'auxiliar'
        AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false AND p.id <> v_prof
    LOOP
      PERFORM public.trip_notify(x.id, 'El ' || pr.code || ' ya tiene ganador', v_left,
        '/', v_tag || ':todos:' || x.id);
    END LOOP;

    FOR x IN SELECT o.profile_id AS id FROM public.ops_alert_recipients_of(rf.organization_id) o LOOP
      PERFORM public.trip_notify(x.id, 'Sorteo: ya ganó el ' || pr.code,
        coalesce(v_name, 'Un tripulante') || ' · ' || coalesce(v_sect, 'sin sector de cobro')
          || '. Falta aplicar su premio en la cuenta de cobro de enero.',
        '/', v_tag || ':jefes:' || x.id);
    END LOOP;

    PERFORM public.trip_kick();
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'raffle_award: los avisos no salieron (%)', SQLERRM;
  END;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.raffle_award(uuid, text) FROM PUBLIC, anon, authenticated;

-- ¿Este traslado lleva un número vivo y ya le aparece? Entonces ganó.
CREATE OR REPLACE FUNCTION public.raffle_check(p_reservation_id uuid, p_via text DEFAULT 'estado')
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prize uuid;
BEGIN
  SELECT p.id INTO v_prize
  FROM public.raffle_prizes p
  JOIN public.raffles r ON r.id = p.raffle_id
  WHERE p.reservation_id = p_reservation_id AND p.winner_profile_id IS NULL AND r.active
  LIMIT 1;
  IF v_prize IS NULL THEN RETURN false; END IF;
  IF NOT public.raffle_code_visible(p_reservation_id) THEN RETURN false; END IF;
  RETURN public.raffle_award(v_prize, p_via);
END;
$$;
REVOKE ALL ON FUNCTION public.raffle_check(uuid, text) FROM PUBLIC, anon, authenticated;

-- Al cambiar el estado del traslado. Nunca tumba el cambio de estado.
CREATE OR REPLACE FUNCTION public.tg_raffle_on_status()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  BEGIN
    IF EXISTS (SELECT 1 FROM public.raffle_prizes p
               WHERE p.reservation_id = NEW.id AND p.winner_profile_id IS NULL) THEN
      PERFORM public.raffle_check(NEW.id, 'estado');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'tg_raffle_on_status: % (%)', SQLERRM, NEW.id;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_raffle_on_status() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_reservations_raffle_status ON public.reservations;
CREATE TRIGGER tr_reservations_raffle_status
  AFTER UPDATE OF status_h2a, status_a2h ON public.reservations
  FOR EACH ROW
  WHEN (OLD.status_h2a IS DISTINCT FROM NEW.status_h2a OR OLD.status_a2h IS DISTINCT FROM NEW.status_a2h)
  EXECUTE FUNCTION public.tg_raffle_on_status();

-- -----------------------------------------------------------------------------
-- 5. El reloj: poner el número el día que toca, pasarlo si se cayó
-- -----------------------------------------------------------------------------
-- El número se pone desde las 9 p. m. de la víspera (la ruta del día siguiente ya
-- suele estar armada) sobre los traslados de ese día. Si ese día no hubo a quién
-- o no lo vio nadie, sigue intentando al día siguiente hasta que alguien gane.
CREATE OR REPLACE FUNCTION public.raffle_tick()
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now   timestamp := now() AT TIME ZONE 'America/Bogota';
  v_today date := v_now::date;
  v_day   date;
  v_res   text[];
  pr      record;
  v_pick  uuid;
  n_put   int := 0;
  n_drop  int := 0;
  n_won   int := 0;
BEGIN
  FOR pr IN
    SELECT p.id, p.code, p.release_day, p.reservation_id, p.raffle_id,
           r.organization_id, r.require_billing
    FROM public.raffle_prizes p
    JOIN public.raffles r ON r.id = p.raffle_id
    WHERE r.active AND p.winner_profile_id IS NULL
    ORDER BY p.release_day, p.position
    FOR UPDATE OF p
  LOOP
    -- (a) Ya lo lleva alguien.
    IF pr.reservation_id IS NOT NULL THEN
      IF public.raffle_code_visible(pr.reservation_id) THEN
        IF public.raffle_award(pr.id, 'reloj') THEN n_won := n_won + 1; END IF;
        CONTINUE;
      END IF;
      -- ¿Sigue en pie? Cancelado, no se presentó, o su traslado pasó hace horas
      -- sin que nadie fuera por él: el número queda libre para otro.
      IF EXISTS (
        SELECT 1 FROM public.reservations r
        WHERE r.id = pr.reservation_id AND r.cancelled_at IS NULL AND r.meet_code = pr.code
          AND coalesce(r.status_h2a::text, r.status_a2h::text, '') NOT IN ('no_show', 'cancelled')
          AND r.required_arrival_at > now() - interval '6 hours'
      ) THEN
        CONTINUE;
      END IF;
      v_res := public.raffle_reserved_codes();
      UPDATE public.reservations SET meet_code = public.raffle_free_code(v_res)
       WHERE id = pr.reservation_id AND meet_code = pr.code;
      UPDATE public.raffle_prizes SET reservation_id = NULL, assigned_at = NULL WHERE id = pr.id;
      n_drop := n_drop + 1;
    END IF;

    -- (b) No lo lleva nadie: ¿ya toca?
    v_day := greatest(pr.release_day, CASE WHEN v_now::time >= time '21:00' THEN v_today + 1 ELSE v_today END);
    IF v_now < (pr.release_day - 1)::timestamp + interval '21 hours' THEN
      CONTINUE;
    END IF;

    SELECT r.id INTO v_pick
    FROM public.reservations r
    JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
    JOIN public.profiles pf          ON pf.id = ap.profile_id
    WHERE pf.organization_id = pr.organization_id
      AND pf.role = 'auxiliar' AND pf.deleted_at IS NULL AND pf.is_active IS DISTINCT FROM false
      AND r.cancelled_at IS NULL
      AND (r.required_arrival_at AT TIME ZONE 'America/Bogota')::date = v_day
      AND r.required_arrival_at > now()
      AND coalesce(r.status_h2a::text, r.status_a2h::text, '')
            NOT IN ('en_route', 'at_pickup', 'on_board', 'picked_up', 'en_route_home', 'delivered', 'no_show', 'cancelled')
      AND NOT public.raffle_code_visible(r.id)
      AND (NOT pr.require_billing OR EXISTS (
            SELECT 1 FROM public.auxiliar_billing b
            WHERE b.auxiliar_profile_id = ap.id AND b.active AND b.paused_at IS NULL))
      -- quien ya ganó (o ya lleva otro número) en este sorteo no entra otra vez
      AND NOT EXISTS (
            SELECT 1 FROM public.raffle_prizes w
            LEFT JOIN public.reservations wr ON wr.id = w.reservation_id
            WHERE w.raffle_id = pr.raffle_id AND w.id <> pr.id
              AND (w.winner_profile_id = pf.id OR wr.auxiliar_profile_id = ap.id))
    ORDER BY random()
    LIMIT 1;

    IF v_pick IS NULL THEN CONTINUE; END IF;

    UPDATE public.reservations SET meet_code = pr.code WHERE id = v_pick;
    UPDATE public.raffle_prizes SET reservation_id = v_pick, assigned_at = now() WHERE id = pr.id;
    n_put := n_put + 1;
  END LOOP;

  RETURN jsonb_build_object('puestos', n_put, 'soltados', n_drop, 'ganados', n_won);
END;
$$;
REVOKE ALL ON FUNCTION public.raffle_tick() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. Lo que lee la app del tripulante
-- -----------------------------------------------------------------------------
-- Qué números siguen vivos y si yo gané. Sin fechas y sin nombres.
-- null = no hay sorteo que mostrar (apagado, o terminó hace más de 3 días).
CREATE OR REPLACE FUNCTION public.raffle_state()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  rf    public.raffles%ROWTYPE;
  v_all boolean;
  v_fin timestamptz;
BEGIN
  IF v_uid IS NULL THEN RETURN NULL; END IF;
  SELECT p.organization_id INTO v_org FROM public.profiles p WHERE p.id = v_uid;
  IF v_org IS NULL THEN RETURN NULL; END IF;

  SELECT * INTO rf FROM public.raffles r
  WHERE r.organization_id = v_org AND r.active
  ORDER BY r.starts_on DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT bool_and(p.winner_profile_id IS NOT NULL), max(p.won_at)
    INTO v_all, v_fin
  FROM public.raffle_prizes p WHERE p.raffle_id = rf.id;
  IF v_all IS NULL THEN RETURN NULL; END IF;                       -- sin premios cargados
  IF v_all AND v_fin < now() - interval '3 days' THEN RETURN NULL; END IF;

  RETURN jsonb_build_object(
    'key', rf.key,
    'title', rf.title,
    'starts_on', rf.starts_on,
    'ends_on', rf.ends_on,
    'finished', v_all,
    'codes', (SELECT jsonb_agg(jsonb_build_object('code', p.code, 'won', p.winner_profile_id IS NOT NULL)
                               ORDER BY p.position, p.code)
              FROM public.raffle_prizes p WHERE p.raffle_id = rf.id),
    'mine', (SELECT jsonb_build_object('code', p.code, 'won_at', p.won_at)
             FROM public.raffle_prizes p
             WHERE p.raffle_id = rf.id AND p.winner_profile_id = v_uid
             ORDER BY p.won_at LIMIT 1)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.raffle_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raffle_state() TO authenticated;

-- «Mi app me está mostrando el código de este traslado». Si ese traslado lleva un
-- número vivo y de verdad ya le aparece, gana ahí mismo. Devuelve el estado.
CREATE OR REPLACE FUNCTION public.raffle_claim(p_reservation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_aux uuid := public.current_auxiliar_id();
BEGIN
  IF v_aux IS NOT NULL AND p_reservation_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.reservations r
       WHERE r.id = p_reservation_id AND r.auxiliar_profile_id = v_aux) THEN
    PERFORM public.raffle_check(p_reservation_id, 'app');
  END IF;
  RETURN public.raffle_state();
END;
$$;
REVOKE ALL ON FUNCTION public.raffle_claim(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raffle_claim(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 7. El sorteo de Navidad 2026 y sus tres premios
-- -----------------------------------------------------------------------------
INSERT INTO public.raffles (organization_id, key, title, starts_on, ends_on)
SELECT o.id, 'navidad-2026', 'Sorteo de Navidad', DATE '2026-12-01', DATE '2026-12-31'
FROM public.organizations o
ON CONFLICT (organization_id, key) DO NOTHING;

INSERT INTO public.raffle_prizes (raffle_id, code, position, release_day)
SELECT r.id, v.code, v.pos, v.dia
FROM public.raffles r
CROSS JOIN (VALUES ('14', 1, DATE '2026-12-10'),
                   ('77', 2, DATE '2026-12-20'),
                   ('00', 3, DATE '2026-12-31')) AS v(code, pos, dia)
WHERE r.key = 'navidad-2026'
ON CONFLICT (raffle_id, code) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 8. Los traslados que ya tenían uno de los tres números y aún no lo han visto
-- -----------------------------------------------------------------------------
-- RELLENO:INICIO
UPDATE public.reservations r
   SET meet_code = public.raffle_free_code(public.raffle_reserved_codes())
 WHERE r.meet_code = ANY (public.raffle_reserved_codes())
   AND r.cancelled_at IS NULL
   AND r.required_arrival_at > now() - interval '12 hours'
   AND coalesce(r.status_h2a::text, r.status_a2h::text, '')
         IN ('requested', 'assigned', 'ready', 'scheduled', 'in_air', 'landed', 'disembarking', 'driver_assigned')
   AND NOT public.raffle_code_visible(r.id)
   AND NOT EXISTS (SELECT 1 FROM public.raffle_prizes p WHERE p.reservation_id = r.id);
-- RELLENO:FIN

-- -----------------------------------------------------------------------------
-- 9. El reloj, cada 5 minutos
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'raffle-tick';
    PERFORM cron.schedule('raffle-tick', '*/5 * * * *', $job$SELECT public.raffle_tick();$job$);
  ELSE
    RAISE NOTICE '0189: sin pg_cron; raffle_tick() no quedó agendado';
  END IF;
END $$;

COMMIT;
