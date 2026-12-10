-- =============================================================================
-- 0190 · Referidos: tres premios — con 1 → 10 %, con 3 → 50 %, con 5 → 100 %
-- =============================================================================
-- 9-dic-2026, ANTES DE APLICARLA EN NINGUNA BASE: los jefes pidieron «solo 3: con
-- uno, con 3 o con 5 referidos». La lista de premios sigue yendo por posición
-- (1, 2, 3… referidos usados juntos) y un 0 dice «con esa cantidad no hay premio»:
-- 10 · 0 · 50 · 0 · 100. Los referidos se usan de a 1, 3 o 5 en una misma cuenta;
-- quien tiene 2 usa 1 y guarda el otro (o espera al tercero), y con 4 usa 3 y
-- guarda 1. Un referido nunca se gasta sin descontar: si una cuenta queda con una
-- cantidad sin premio, se queda con el premio que le alcanza y los demás vuelven
-- a disponibles. Los porcentajes (10, 50 y 100) son propuesta, editables por el
-- jefe. Lo de abajo es la historia del 1-dic, cuando eran cinco escalones.
--
-- 1-dic-2026. Harold: «1 referido un 10 %, 2 referidos un 30 %, 3 referidos 50 %,
-- 4 referidos un 80 % y 5 referidos un 100 % del mes siguiente. Son referidos
-- acumulables; el tripulante es el encargado de determinar cuándo redimirlos: si
-- tiene 2, puede redimir 1 o 2. El módulo debe pensarse con mucho cuidado, para
-- redimir y aplicar en la cuenta de cobro».
--
-- LO QUE DECIDIÓ HAROLD:
--   · El 1-dic: una escalera (10 · 30 · 50 · 80 · 100) según cuántos referidos se usen
--     JUNTOS. El 9-dic los jefes la dejaron en TRES premios (ver arriba): 10 · 0 · 50 · 0 · 100.
--   · Los referidos se acumulan y el tripulante escoge cuándo y cuántos usar.
--   · El descuento cae en la cuenta de cobro del mes siguiente.
--
-- LAS REGLAS QUE CIERRAN LOS HUECOS (propuestas el 1-dic y aceptadas: «sí, arma
-- todo el desarrollo»):
--   · UN SOLO DESCUENTO POR CUENTA: el porcentaje sale de cuántos referidos tiene
--     aplicados ESA cuenta (máximo: los escalones de la escalera). Usar 1 y después
--     sumar otro a la misma cuenta la sube a 30 %, no a 10 + 10.
--   · CADA REFERIDO SE GASTA UNA VEZ: falta su primer pago → disponible → en uso →
--     gastado (cuando esa cuenta queda pagada).
--   · SE PUEDE CAMBIAR hasta que la cuenta esté pagada (o con comprobante en
--     revisión: ahí ya se pagó con ese valor).
--   · SOLO SOBRE LA MENSUALIDAD: los cargos extra de la cuenta (traslados privados,
--     viajes extra de vacaciones) no entran en el porcentaje.
--   · CON 100 % LA CUENTA QUEDA PAGADA SOLA (una cuenta en $0 sin pagar pausaría al
--     tripulante por nada). Mismo mecanismo de las vacaciones sin viajes (0094):
--     pago automático, sin persona que lo apruebe; el jefe lo puede deshacer.
--   · UN REFERIDO CUENTA cuando el invitado PAGA su primera mensualidad (no con su
--     primer viaje: alguien que viaja una vez y se va no deja nada).
--   · NO SE VENCEN.
--   · NO SE SUMA con otro descuento de la misma cuenta (sorteo, ajuste del jefe):
--     una cuenta con descuento a mano no recibe referidos (quedan guardados para la
--     siguiente) y a una cuenta con referidos el jefe no le puede poner otro
--     descuento sin quitarlos antes.
--
-- QUÉ HACE:
--   1. app_settings: interruptor (nace APAGADO) y la escalera, editable.
--   2. aux_referrals (0091) gana el ciclo del referido: qualified_at, reserved_at,
--      statement_id, consumed_at. Las tablas de códigos y referidos son las de 0091.
--   3. billing_statements gana referral_count / referral_pct. Un disparador
--      recalcula el descuento cada vez que la cuenta cambia de monto (vacaciones,
--      privados) mientras tenga referidos y no esté pagada.
--   4. Al pagarse una cuenta: sus referidos quedan gastados, y si quien pagó venía
--      invitado, su referido pasa a disponible (aviso a quien lo invitó).
--   5. billing_open_statement (0103 tal cual + 3 líneas): al abrir una cuenta entran
--      los referidos que el tripulante dejó «para mi próxima cuenta».
--   6. billing_private_apply (0103 con dos líneas en otro orden): primero marca el
--      cargo como aplicado y después sube el monto, para que el porcentaje se
--      calcule sin el privado.
--   7. El código y el «¿te invitó alguien?» (0091) funcionan también con SOLO los
--      referidos encendidos (antes exigían Rendio Points).
--   8. Lo que usa la app del tripulante: aux_referrals_my_state() y
--      aux_referrals_use(n).
--   9. Lo que usa el jefe: lista, registrar un referido a mano (quien llega por
--      WhatsApp), quitarlo, y sacar los referidos de una cuenta.
--
-- LO QUE NO TOCA: Rendio Points (0091) sigue igual y apagado. Si algún día se
-- encienden los dos, un referido daría puntos (al primer viaje) Y escalón (al
-- primer pago): antes de encender Points, poner sus puntos por invitar en 0.
--
-- Idempotente: IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS.
-- Down: down_migrations/0190_referidos_escalera.down.sql
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Interruptor y escalera
-- -----------------------------------------------------------------------------
-- ¿La lista de premios es válida? Va por posición (1, 2, 3… referidos usados
-- JUNTOS): de 1 a 10 posiciones, cada una entre 0 y 100. Un 0 dice «con esa
-- cantidad no hay premio». La última posición tiene que ser un premio (es el
-- máximo por cuenta) y un premio nunca da menos que uno más pequeño.
CREATE OR REPLACE FUNCTION public.aux_referrals_ladder_ok(p smallint[])
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(
         p IS NOT NULL
     AND array_ndims(p) = 1
     AND array_lower(p, 1) = 1
     AND coalesce(array_length(p, 1), 0) BETWEEN 1 AND 10
     AND p[array_length(p, 1)] > 0
     AND NOT EXISTS (
       SELECT 1 FROM generate_subscripts(p, 1) i
        WHERE p[i] IS NULL OR p[i] < 0 OR p[i] > 100
           OR (p[i] > 0 AND EXISTS (SELECT 1 FROM generate_subscripts(p, 1) j WHERE j < i AND p[j] > p[i]))),
         false);
$$;

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS aux_referrals_enabled boolean    NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS aux_referrals_ladder  smallint[] NOT NULL DEFAULT ARRAY[10, 0, 50, 0, 100]::smallint[];

ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_aux_referrals_ladder_ok;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_aux_referrals_ladder_ok
  CHECK (public.aux_referrals_ladder_ok(aux_referrals_ladder));

COMMENT ON COLUMN public.app_settings.aux_referrals_enabled IS
  'Referidos por escalera (0190). Apagado por defecto: no se crean códigos, no se registran invitados y nadie puede usar referidos. Lo ya aplicado a una cuenta no se toca.';
COMMENT ON COLUMN public.app_settings.aux_referrals_ladder IS
  'Los premios (0190): el porcentaje de la mensualidad que se descuenta por usar 1, 2, 3… referidos JUNTOS en una misma cuenta de cobro. 0 = con esa cantidad no hay premio (10·0·50·0·100 = premios con 1, 3 y 5). El largo es el máximo por cuenta.';

-- -----------------------------------------------------------------------------
-- 2. El ciclo del referido (sobre aux_referrals de 0091)
-- -----------------------------------------------------------------------------
ALTER TABLE public.aux_referrals
  ADD COLUMN IF NOT EXISTS qualified_at timestamptz,
  ADD COLUMN IF NOT EXISTS reserved_at  timestamptz,
  ADD COLUMN IF NOT EXISTS statement_id uuid REFERENCES public.billing_statements(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS consumed_at  timestamptz,
  ADD COLUMN IF NOT EXISTS linked_by    uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.aux_referrals DROP CONSTRAINT IF EXISTS aux_referrals_cycle;
ALTER TABLE public.aux_referrals ADD CONSTRAINT aux_referrals_cycle CHECK (
  (reserved_at  IS NULL OR qualified_at IS NOT NULL) AND
  (statement_id IS NULL OR reserved_at  IS NOT NULL) AND
  (consumed_at  IS NULL OR reserved_at  IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_aux_referrals_statement ON public.aux_referrals (statement_id) WHERE statement_id IS NOT NULL;

COMMENT ON COLUMN public.aux_referrals.qualified_at IS
  '0190: el invitado pagó su primera mensualidad → el referido queda DISPONIBLE para quien lo invitó.';
COMMENT ON COLUMN public.aux_referrals.reserved_at IS
  '0190: quien invita decidió USARLO. Sin statement_id = espera a que abra su próxima cuenta de cobro.';
COMMENT ON COLUMN public.aux_referrals.statement_id IS
  '0190: la cuenta de cobro donde está aplicado. Si esa cuenta se borra vuelve a esperar la siguiente.';
COMMENT ON COLUMN public.aux_referrals.consumed_at IS
  '0190: esa cuenta quedó pagada → el referido está GASTADO (no vuelve).';
COMMENT ON COLUMN public.aux_referrals.linked_by IS
  '0190: lo registró a mano un jefe (el invitado llegó por WhatsApp, sin escribir el código).';

-- -----------------------------------------------------------------------------
-- 3. La cuenta de cobro sabe cuántos referidos trae
-- -----------------------------------------------------------------------------
ALTER TABLE public.billing_statements
  ADD COLUMN IF NOT EXISTS referral_count smallint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS referral_pct   smallint NOT NULL DEFAULT 0;

ALTER TABLE public.billing_statements DROP CONSTRAINT IF EXISTS billing_statements_referrals;
ALTER TABLE public.billing_statements ADD CONSTRAINT billing_statements_referrals CHECK (
  referral_count BETWEEN 0 AND 10 AND referral_pct BETWEEN 0 AND 100
  AND (referral_count > 0 OR referral_pct = 0));

COMMENT ON COLUMN public.billing_statements.referral_count IS
  '0190: referidos aplicados a esta cuenta. Con > 0, discount_cop lo pone la base (referral_pct % de la mensualidad, sin los cargos extra) y el jefe no puede poner otro descuento.';
COMMENT ON COLUMN public.billing_statements.referral_pct IS
  '0190: el escalón que le tocó a esta cuenta cuando se aplicaron (foto: cambiar la escalera no mueve cuentas ya armadas hasta que cambien sus referidos).';

-- -----------------------------------------------------------------------------
-- 4. Ayudantes
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.aux_referrals_on()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT aux_referrals_enabled FROM public.app_settings WHERE id = 'singleton'), false);
$$;

CREATE OR REPLACE FUNCTION public.aux_referrals_ladder()
RETURNS smallint[]
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT aux_referrals_ladder FROM public.app_settings WHERE id = 'singleton'),
                  ARRAY[10, 0, 50, 0, 100]::smallint[]);
$$;

-- Cuántos referidos caben en una cuenta (los escalones de la escalera).
CREATE OR REPLACE FUNCTION public.aux_referrals_max()
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(array_length(public.aux_referrals_ladder(), 1), 0);
$$;

-- El porcentaje por usar p_n referidos juntos (0 = ninguno; más que la escalera = el último escalón).
CREATE OR REPLACE FUNCTION public.aux_referrals_pct(p_n integer)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN coalesce(p_n, 0) <= 0 THEN 0
              ELSE coalesce((public.aux_referrals_ladder())[least(p_n, public.aux_referrals_max())]::integer, 0) END;
$$;

-- Con p_n referidos, cuántos se pueden usar juntos: la cantidad CON PREMIO más
-- grande que no pase de p_n (0 = ninguna). Con 10·0·50·0·100: 2 → 1, 4 → 3, 7 → 5.
CREATE OR REPLACE FUNCTION public.aux_referrals_fit(p_n integer)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT max(i) FROM generate_subscripts(public.aux_referrals_ladder(), 1) i
                    WHERE i <= coalesce(p_n, 0) AND (public.aux_referrals_ladder())[i] > 0), 0);
$$;

-- «1, 3 o 5»: las cantidades con premio, para los mensajes.
CREATE OR REPLACE FUNCTION public.aux_referrals_steps_text()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH t AS (SELECT array_agg(i::text ORDER BY i) AS a
               FROM generate_subscripts(public.aux_referrals_ladder(), 1) i
              WHERE (public.aux_referrals_ladder())[i] > 0)
  SELECT CASE WHEN coalesce(array_length(a, 1), 0) <= 1 THEN coalesce(a[1], '')
              ELSE array_to_string(a[1:array_length(a, 1) - 1], ', ') || ' o ' || a[array_length(a, 1)] END
    FROM t;
$$;

-- «Referidos (3) · 50 %»: lo que queda escrito como motivo del descuento.
CREATE OR REPLACE FUNCTION public.aux_referrals_label(p_n integer, p_pct integer)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT 'Referidos (' || p_n::text || ') · ' || p_pct::text || ' %';
$$;

-- La usa el CHECK de app_settings: el jefe (authenticated) la necesita al guardar la escalera.
REVOKE ALL ON FUNCTION public.aux_referrals_ladder_ok(smallint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aux_referrals_ladder_ok(smallint[]) TO authenticated;
REVOKE ALL ON FUNCTION public.aux_referrals_on() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aux_referrals_ladder() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aux_referrals_max() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aux_referrals_pct(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aux_referrals_fit(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aux_referrals_steps_text() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aux_referrals_label(integer, integer) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. El descuento de una cuenta con referidos lo calcula la base
-- -----------------------------------------------------------------------------
-- Antes de cada cambio a una cuenta SIN pagar que tiene referidos: el descuento es
-- referral_pct % de la mensualidad (el monto menos los cargos extra que trae).
-- Así sigue bien cuando el monto cambia por vacaciones o por un privado
-- (billing_vacation_reprice de 0094 pone least(descuento, monto) y aquí se
-- corrige en la misma escritura: quien llama recibe ya el valor bueno).
-- Y si alguien intenta poner OTRO descuento sin cambiar nada más, se le dice que
-- no se suman (no se pisa en silencio).
CREATE OR REPLACE FUNCTION public.tg_billing_statements_referral_discount()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_base integer;
  v_disc integer;
BEGIN
  IF NEW.referral_count > 0 AND NEW.paid_at IS NULL THEN
    v_base := greatest(NEW.amount_cop - public.billing_statement_extras_cop(NEW.id), 0);
    v_disc := least(NEW.amount_cop, round(v_base::numeric * NEW.referral_pct / 100)::integer);
    IF NEW.discount_cop IS DISTINCT FROM OLD.discount_cop AND NEW.discount_cop IS DISTINCT FROM v_disc
       AND NEW.amount_cop = OLD.amount_cop
       AND NEW.referral_count = OLD.referral_count AND NEW.referral_pct = OLD.referral_pct THEN
      RAISE EXCEPTION 'Esta cuenta ya tiene el descuento por referidos (% · % %%). No se suma con otro: quita primero los referidos de la cuenta.',
        NEW.referral_count, NEW.referral_pct USING ERRCODE = 'P0001';
    END IF;
    NEW.discount_cop := v_disc;
    NEW.discount_requested_cop := v_disc;
    NEW.discount_note := public.aux_referrals_label(NEW.referral_count, NEW.referral_pct);
  ELSIF NEW.referral_count = 0 AND OLD.referral_count > 0 AND NEW.paid_at IS NULL THEN
    -- Se quitaron los referidos: la cuenta vuelve a su valor completo.
    NEW.discount_cop := 0;
    NEW.discount_requested_cop := NULL;
    NEW.discount_note := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_billing_statements_referral_discount ON public.billing_statements;
CREATE TRIGGER tr_billing_statements_referral_discount
  BEFORE UPDATE ON public.billing_statements
  FOR EACH ROW
  WHEN (NEW.referral_count > 0 OR OLD.referral_count > 0)
  EXECUTE FUNCTION public.tg_billing_statements_referral_discount();

-- Un cargo extra que entra, sale o se anula en una cuenta con referidos cambia
-- cuánto de su monto es mensualidad: se vuelve a escribir la cuenta para que el
-- disparador de arriba recalcule. (Red de seguridad: quien mueve el monto y el
-- cargo en dos pasos queda bien sin importar el orden.)
CREATE OR REPLACE FUNCTION public.tg_billing_extra_charges_referral_touch()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.applied_statement_id IS NOT NULL THEN
    UPDATE public.billing_statements SET updated_at = now()
     WHERE id = NEW.applied_statement_id AND referral_count > 0 AND paid_at IS NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.applied_statement_id IS NOT NULL
     AND OLD.applied_statement_id IS DISTINCT FROM NEW.applied_statement_id THEN
    UPDATE public.billing_statements SET updated_at = now()
     WHERE id = OLD.applied_statement_id AND referral_count > 0 AND paid_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS tr_billing_extra_charges_referral_touch ON public.billing_extra_charges;
CREATE TRIGGER tr_billing_extra_charges_referral_touch
  AFTER INSERT OR UPDATE ON public.billing_extra_charges
  FOR EACH ROW EXECUTE FUNCTION public.tg_billing_extra_charges_referral_touch();

-- -----------------------------------------------------------------------------
-- 6. Al pagarse una cuenta: se gastan sus referidos y cuenta el del invitado
-- -----------------------------------------------------------------------------
-- Aviso a quien invitó: «tu referido ya cuenta». Solo con el programa encendido.
CREATE OR REPLACE FUNCTION public.aux_referrals_notify_qualified(p_referrer uuid, p_referred uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prof uuid;
  v_name text;
  v_n    integer;
BEGIN
  IF NOT public.aux_referrals_on() THEN RETURN; END IF;
  SELECT ap.profile_id INTO v_prof FROM public.auxiliar_profiles ap WHERE ap.id = p_referrer;
  SELECT coalesce(public.aux_points_display_name(p.full_name), 'Tu colega') INTO v_name
    FROM public.auxiliar_profiles ap JOIN public.profiles p ON p.id = ap.profile_id
   WHERE ap.id = p_referred;
  SELECT count(*) INTO v_n FROM public.aux_referrals
   WHERE referrer_aux_id = p_referrer AND qualified_at IS NOT NULL AND reserved_at IS NULL AND consumed_at IS NULL;
  PERFORM public.trip_notify(v_prof, 'Tu referido ya cuenta',
    coalesce(v_name, 'Tu colega') || ' pagó su primera mensualidad. Tienes '
      || v_n::text || CASE WHEN v_n = 1 THEN ' referido' ELSE ' referidos' END || ' para usar cuando quieras.',
    '/#/referidos', 'ref:ok:' || p_referred::text);
END;
$$;
REVOKE ALL ON FUNCTION public.aux_referrals_notify_qualified(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tg_billing_statements_referral_paid()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE r record;
BEGIN
  IF NEW.paid_at IS NOT NULL AND OLD.paid_at IS NULL THEN
    -- Los referidos que traía ESTA cuenta quedan gastados.
    UPDATE public.aux_referrals SET consumed_at = now()
     WHERE statement_id = NEW.id AND consumed_at IS NULL;
    -- Quien pagó venía invitado y este es su primer pago con plata: su referido
    -- pasa a disponible. (Una cuenta que quedó en $0 no cuenta como primer pago.)
    IF NEW.amount_cop - NEW.discount_cop > 0 THEN
      FOR r IN
        UPDATE public.aux_referrals SET qualified_at = now()
         WHERE referred_aux_id = NEW.auxiliar_profile_id AND qualified_at IS NULL
        RETURNING referrer_aux_id, referred_aux_id
      LOOP
        PERFORM public.aux_referrals_notify_qualified(r.referrer_aux_id, r.referred_aux_id);
      END LOOP;
    END IF;
  ELSIF NEW.paid_at IS NULL AND OLD.paid_at IS NOT NULL THEN
    -- El jefe deshizo un pago automático: los referidos de la cuenta siguen
    -- aplicados, pero ya no gastados.
    UPDATE public.aux_referrals SET consumed_at = NULL
     WHERE statement_id = NEW.id AND consumed_at IS NOT NULL;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS tr_billing_statements_referral_paid ON public.billing_statements;
CREATE TRIGGER tr_billing_statements_referral_paid
  AFTER UPDATE OF paid_at ON public.billing_statements
  FOR EACH ROW
  WHEN (NEW.paid_at IS DISTINCT FROM OLD.paid_at)
  EXECUTE FUNCTION public.tg_billing_statements_referral_paid();

REVOKE ALL ON FUNCTION public.tg_billing_statements_referral_discount() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_billing_extra_charges_referral_touch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_billing_statements_referral_paid() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 7. Poner los referidos en una cuenta
-- -----------------------------------------------------------------------------
-- La cuenta quedó en $0 por sus referidos: se salda sola. Igual que
-- billing_vacation_settle_zero (0094): pago automático, sin persona que lo apruebe
-- (en el balance sale «Automático»), y el jefe lo puede deshacer.
CREATE OR REPLACE FUNCTION public.billing_referral_settle_zero(p_st_id uuid, p_today date)
RETURNS public.billing_statements
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s      public.billing_statements;
  v_was  boolean;
  v_prof uuid;
BEGIN
  SELECT * INTO s FROM public.billing_statements WHERE id = p_st_id FOR UPDATE;
  IF s.id IS NULL OR s.paid_at IS NOT NULL OR s.referral_count = 0 OR s.proof_state = 'review'
     OR s.amount_cop - s.discount_cop <> 0 THEN
    RETURN s;
  END IF;
  v_was := public.billing_statement_blocked(s, p_today);
  UPDATE public.billing_statements
     SET paid_at = now(), paid_on = p_today, paid_via = 'manual', paid_by = NULL,
         was_blocked = v_was, proof_state = 'approved', rejected_reason = NULL, status = 'pagado'
   WHERE id = s.id
  RETURNING * INTO s;
  INSERT INTO public.billing_payments (statement_id, organization_id, auxiliar_profile_id, source, proof_id,
                                       amount_cop, via_label, paid_on, recorded_by, note, automatic)
  VALUES (s.id, s.organization_id, s.auxiliar_profile_id, 'manual', NULL, 0, 'Referidos',
          s.paid_on, NULL, 'Saldada sola: ' || public.aux_referrals_label(s.referral_count, s.referral_pct), true);
  PERFORM public.billing_refresh_pause(s.auxiliar_profile_id, p_today);
  SELECT ap.profile_id INTO v_prof FROM public.auxiliar_profiles ap WHERE ap.id = s.auxiliar_profile_id;
  PERFORM public.trip_notify(v_prof,
    'Tu cuenta de ' || public.billing_month_name(s.period_start) || ' quedó en $0',
    'Usaste ' || s.referral_count::text || CASE WHEN s.referral_count = 1 THEN ' referido' ELSE ' referidos' END
      || ': este mes no tienes nada que pagar.',
    '/#/pagos', 'ref:zero:' || s.id::text);
  RETURN s;
END;
$$;

-- Deja la cuenta al día con los referidos que tiene aplicados AHORA: cuántos son,
-- qué premio les toca (el descuento lo pone el disparador) y, si quedó en $0,
-- se salda sola. Una cuenta pagada no se toca.
CREATE OR REPLACE FUNCTION public.billing_referrals_sync(p_st_id uuid, p_today date)
RETURNS public.billing_statements
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s      public.billing_statements;
  v_n    integer;
  v_keep integer;
BEGIN
  SELECT * INTO s FROM public.billing_statements WHERE id = p_st_id FOR UPDATE;
  IF s.id IS NULL OR s.paid_at IS NOT NULL THEN RETURN s; END IF;
  SELECT count(*) INTO v_n FROM public.aux_referrals WHERE statement_id = s.id AND consumed_at IS NULL;
  -- 9-dic-2026: solo hay premio con ciertas cantidades (1, 3 y 5). Si la cuenta
  -- quedó con una cantidad sin premio (al abrirse traía 2 reservados; el jefe
  -- cambió los premios), se queda con el premio que le alcanza y los últimos que
  -- se sumaron vuelven a DISPONIBLES: nunca se gasta un referido que no descuenta.
  v_keep := public.aux_referrals_fit(v_n);
  IF v_keep < v_n THEN
    UPDATE public.aux_referrals r SET reserved_at = NULL, statement_id = NULL
     WHERE r.id IN (SELECT x.id FROM public.aux_referrals x
                     WHERE x.statement_id = s.id AND x.consumed_at IS NULL
                     ORDER BY x.reserved_at DESC, x.qualified_at DESC, x.id DESC
                     LIMIT v_n - v_keep);
    v_n := v_keep;
  END IF;
  UPDATE public.billing_statements
     SET referral_count = v_n, referral_pct = public.aux_referrals_pct(v_n)
   WHERE id = s.id
  RETURNING * INTO s;
  IF v_n > 0 AND s.amount_cop - s.discount_cop = 0 THEN
    s := public.billing_referral_settle_zero(s.id, p_today);
  END IF;
  RETURN s;
END;
$$;

-- Al ABRIR una cuenta: entran los referidos que el tripulante dejó «para mi
-- próxima cuenta» (los más viejos primero, hasta el máximo). No entran si el
-- programa está apagado, si la cuenta es de un período que ya terminó (una
-- cuenta vieja abierta tarde) o si ya trae otro descuento: siguen esperando.
CREATE OR REPLACE FUNCTION public.billing_referrals_attach(p_st_id uuid, p_today date)
RETURNS public.billing_statements
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s   public.billing_statements;
  v_n integer;
BEGIN
  SELECT * INTO s FROM public.billing_statements WHERE id = p_st_id FOR UPDATE;
  IF s.id IS NULL OR s.paid_at IS NOT NULL OR s.discount_cop > 0 OR s.period_end < p_today
     OR NOT public.aux_referrals_on() THEN
    RETURN s;
  END IF;
  WITH pick AS (
    SELECT r.id FROM public.aux_referrals r
     WHERE r.referrer_aux_id = s.auxiliar_profile_id
       AND r.reserved_at IS NOT NULL AND r.statement_id IS NULL AND r.consumed_at IS NULL
     ORDER BY r.reserved_at, r.qualified_at, r.id
     LIMIT public.aux_referrals_max()
       FOR UPDATE)
  UPDATE public.aux_referrals r SET statement_id = s.id FROM pick WHERE r.id = pick.id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RETURN s; END IF;
  RETURN public.billing_referrals_sync(s.id, p_today);
END;
$$;

REVOKE ALL ON FUNCTION public.billing_referral_settle_zero(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.billing_referrals_sync(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.billing_referrals_attach(uuid, date) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 8. Abrir la cuenta de un corte (0103 tal cual + los referidos reservados)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.billing_open_statement(p_aux uuid, p_period_start date, p_today date)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ab  public.auxiliar_billing;
  cfg public.billing_settings;
  s   public.billing_statements;
  v_amount integer;
  v_vac    public.auxiliar_billing_vacations;
  v_rate   record;
  v_end    date;
  v_booked integer;
  v_want   integer;
  v_src    date;
  x        public.billing_extra_charges;
  v_extra  integer := 0;
  v_ids    uuid[] := ARRAY[]::uuid[];
  v_res    uuid;
BEGIN
  SELECT * INTO ab FROM public.auxiliar_billing WHERE auxiliar_profile_id = p_aux FOR UPDATE;
  IF ab.auxiliar_profile_id IS NULL THEN RETURN NULL; END IF;
  SELECT id INTO s.id FROM public.billing_statements WHERE auxiliar_profile_id = p_aux AND period_start = p_period_start;
  IF s.id IS NOT NULL THEN RETURN s.id; END IF;

  SELECT * INTO cfg FROM public.billing_settings WHERE organization_id = ab.organization_id;
  -- «Desde noviembre tu mensualidad será…»: el monto nuevo entra al abrir el período.
  IF ab.amount_next_cop IS NOT NULL THEN
    UPDATE public.auxiliar_billing SET amount_cop = amount_next_cop, amount_next_cop = NULL
     WHERE auxiliar_profile_id = p_aux RETURNING * INTO ab;
  END IF;
  v_end := public.billing_next_cut(p_period_start, ab.cut_day) - 1;
  -- Vacaciones en este período: valor por viaje (la foto de cuando las marcó) ×
  -- max(declarados, reservados): nunca baja de lo declarado y lo reservado se cobra.
  SELECT * INTO v_vac FROM public.auxiliar_billing_vacations
   WHERE auxiliar_profile_id = p_aux AND period_start = p_period_start AND status = 'active';
  IF v_vac.id IS NOT NULL THEN
    v_booked := public.billing_trips_booked(p_aux, p_period_start, v_end);
    v_want   := greatest(v_vac.trips, v_booked);
    v_amount := v_vac.per_trip_cop * v_want;
  ELSE
    -- La mensualidad efectiva: propia → la del sector (sin ninguna, sin cobro).
    SELECT * INTO v_rate FROM public.billing_rate_of(p_aux);
    v_amount := v_rate.monthly;
  END IF;
  IF v_amount IS NULL THEN RETURN NULL; END IF;   -- sin monto no hay cobro (nunca uno inventado)

  -- Los cargos pendientes de cobros anteriores, con el conteo FINAL de su
  -- período: primero se recalculan (el último período con cuenta y los que ya
  -- tienen cargo) y después se toman, bloqueados, para esta cuenta.
  FOR v_src IN
    SELECT DISTINCT y.ps FROM (
      SELECT x2.source_period_start AS ps FROM public.billing_extra_charges x2
       WHERE x2.auxiliar_profile_id = p_aux AND x2.kind = 'vacation' AND x2.applied_at IS NULL AND x2.cancelled_at IS NULL
         AND x2.source_period_start < p_period_start
      UNION ALL
      (SELECT st.period_start FROM public.billing_statements st
        WHERE st.auxiliar_profile_id = p_aux AND st.period_start < p_period_start
        ORDER BY st.period_start DESC LIMIT 1)
    ) y
  LOOP
    PERFORM public.billing_vacation_sync(p_aux, v_src, p_today, false);
  END LOOP;
  -- 0103: los traslados privados aprobados que esperan cuenta (viaje de este
  -- período, o de uno anterior cuya cuenta ya no se podía tocar). Antes se
  -- revisa cada uno contra su reserva (por si se canceló o se rechazó).
  FOR v_res IN
    SELECT x4.reservation_id FROM public.billing_extra_charges x4
     WHERE x4.auxiliar_profile_id = p_aux AND x4.kind = 'private' AND x4.reservation_id IS NOT NULL
       AND x4.applied_at IS NULL AND x4.cancelled_at IS NULL AND x4.trip_on <= v_end
  LOOP
    PERFORM public.billing_private_sync(v_res, p_today, false);
  END LOOP;
  FOR x IN
    SELECT * FROM public.billing_extra_charges x3
     WHERE x3.auxiliar_profile_id = p_aux AND x3.applied_at IS NULL AND x3.cancelled_at IS NULL
       AND ((x3.kind = 'vacation' AND x3.source_period_start < p_period_start)
         OR (x3.kind = 'private' AND x3.trip_on <= v_end))
     ORDER BY x3.source_period_start, x3.trip_on NULLS FIRST, x3.created_at
       FOR UPDATE
  LOOP
    v_extra := v_extra + x.amount_cop;
    v_ids := v_ids || x.id;
  END LOOP;

  INSERT INTO public.billing_statements (organization_id, auxiliar_profile_id, period_start, period_end, amount_cop,
                                         due_days, notice_days, grace_days, vacation_id, vacation_trips)
  VALUES (ab.organization_id, p_aux, p_period_start, v_end, v_amount + v_extra,
          coalesce(ab.due_days, cfg.due_days, 5),
          coalesce(ab.notice_days, cfg.notice_days, 2),
          coalesce(ab.grace_days, cfg.grace_days, 3),
          v_vac.id, v_want)
  RETURNING * INTO s;
  IF array_length(v_ids, 1) IS NOT NULL THEN
    UPDATE public.billing_extra_charges SET applied_statement_id = s.id, applied_at = now()
     WHERE id = ANY (v_ids);
  END IF;
  UPDATE public.billing_statements SET status = public.billing_statement_base(s, p_today) WHERE id = s.id;
  -- Reservó más de lo declarado antes de que abriera: se le dice cuánto se sumó.
  IF v_vac.id IS NOT NULL AND v_want > v_vac.trips THEN
    PERFORM public.billing_emit_vac_extra(v_vac, s, v_booked, v_want - v_vac.trips, true);
  END IF;
  -- Vacaciones sin viajes: no hay nada que pagar; el período queda saldado solo
  -- en $0 (pago automático, sin el aviso de «lista» ni el de «Pago confirmado»:
  -- el aviso fue el de las vacaciones). El jefe lo reabre si hace falta.
  IF v_amount + v_extra = 0 THEN
    PERFORM public.billing_vacation_settle_zero(s.id, p_today);
    RETURN s.id;
  END IF;
  -- 0190: los referidos que el tripulante dejó «para mi próxima cuenta» entran
  -- aquí, con los cargos extra ya marcados (el porcentaje va solo sobre la
  -- mensualidad). Si con ellos quedó en $0 se saldó sola: sin aviso de «lista».
  s := public.billing_referrals_attach(s.id, p_today);
  IF s.paid_at IS NOT NULL THEN RETURN s.id; END IF;
  -- El aviso del corte sale al abrir la cuenta; la push, solo si se abre el día del corte.
  PERFORM public.billing_emit(s, 'generado', p_period_start, '{}'::jsonb, NULL, p_period_start = p_today);
  RETURN s.id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. El privado entra a una cuenta (0103 con el cargo marcado ANTES de subir el monto)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.billing_private_apply(p_x_id uuid, p_st_id uuid, p_today date)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  x public.billing_extra_charges;
  s public.billing_statements;
BEGIN
  SELECT * INTO x FROM public.billing_extra_charges WHERE id = p_x_id FOR UPDATE;
  SELECT * INTO s FROM public.billing_statements WHERE id = p_st_id FOR UPDATE;
  IF x.id IS NULL OR s.id IS NULL OR x.cancelled_at IS NOT NULL OR x.applied_at IS NOT NULL THEN RETURN; END IF;
  IF s.paid_at IS NOT NULL THEN
    IF NOT public.billing_statement_auto_zero(s.id) THEN RETURN; END IF;   -- pagada por una persona: no se toca
    s := public.billing_vacation_unsettle(s.id, p_today);
  END IF;
  -- 0190: primero el cargo queda aplicado y después sube el monto, para que una
  -- cuenta con referidos calcule su porcentaje sin el privado.
  UPDATE public.billing_extra_charges SET applied_statement_id = s.id, applied_at = now() WHERE id = x.id;
  s := public.billing_vacation_reprice(s.id, s.amount_cop + x.amount_cop, s.vacation_id, p_today, s.vacation_trips);
  IF s.paid_at IS NULL THEN PERFORM public.billing_block_if_due(s.id, p_today); END IF;
  PERFORM public.billing_refresh_pause(s.auxiliar_profile_id, p_today);
END;
$$;

-- -----------------------------------------------------------------------------
-- 10. El código y «¿te invitó alguien?» (0091), también con SOLO los referidos
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.aux_points_my_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_aux uuid := public.current_auxiliar_id();
  v text;
BEGIN
  IF v_aux IS NULL THEN RETURN NULL; END IF;
  SELECT code INTO v FROM public.aux_referral_codes WHERE auxiliar_profile_id = v_aux;
  -- 0190: el código también se crea con solo los referidos encendidos.
  IF v IS NOT NULL OR NOT (public.aux_points_on() OR public.aux_referrals_on()) THEN RETURN v; END IF;
  RETURN public.aux_points_ensure_code(v_aux);
END;
$$;

CREATE OR REPLACE FUNCTION public.aux_points_claim_referral(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_aux  uuid := public.current_auxiliar_id();
  v_code text := upper(regexp_replace(translate(btrim(coalesce(p_code, '')), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunAEIOUUN'), '\s+', '', 'g'));
  v_ref  uuid;
BEGIN
  IF v_aux IS NULL THEN
    RAISE EXCEPTION 'Solo un tripulante puede usar un código de invitación' USING ERRCODE = '42501';
  END IF;
  -- 0190: basta con que esté encendido uno de los dos programas.
  IF NOT (public.aux_points_on() OR public.aux_referrals_on()) THEN
    RAISE EXCEPTION 'Las invitaciones todavía no están activas';
  END IF;
  IF v_code = '' THEN
    RAISE EXCEPTION 'Escribe el código de quien te invitó';
  END IF;
  IF EXISTS (SELECT 1 FROM public.aux_referrals WHERE referred_aux_id = v_aux) THEN
    RAISE EXCEPTION 'Ya registraste el código de quien te invitó';
  END IF;

  SELECT c.auxiliar_profile_id INTO v_ref
  FROM public.aux_referral_codes c
  WHERE c.code = v_code
    AND public.auxiliar_profile_org(c.auxiliar_profile_id) = public.auxiliar_profile_org(v_aux);
  IF v_ref IS NULL THEN
    RAISE EXCEPTION 'Ese código no existe. Revísalo con quien te invitó';
  END IF;
  IF v_ref = v_aux THEN
    RAISE EXCEPTION 'Ese es tu propio código';
  END IF;
  IF EXISTS (SELECT 1 FROM public.aux_referrals WHERE referred_aux_id = v_ref AND referrer_aux_id = v_aux) THEN
    RAISE EXCEPTION 'Tú invitaste a esa persona: su código no cuenta para ti';
  END IF;
  IF EXISTS (SELECT 1 FROM public.reservations
             WHERE auxiliar_profile_id = v_aux
               AND 'delivered' IN (status_h2a::text, status_a2h::text)) THEN
    RAISE EXCEPTION 'El código de invitación es para quien todavía no ha hecho su primer viaje';
  END IF;

  INSERT INTO public.aux_referrals (referred_aux_id, referrer_aux_id, code)
  VALUES (v_aux, v_ref, v_code);
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 11. La app del tripulante
-- -----------------------------------------------------------------------------
-- A QUÉ CUENTA van los referidos que el tripulante use hoy («el mes siguiente»):
--   1. la del próximo corte, si ya está abierta (por adelantado), sin pagar, sin
--      comprobante en revisión y sin otro descuento → entran YA;
--   2. si no, la que el reloj le abre ahora (billing_open_target, 0123);
--   3. si no, la que sigue a la última que tiene.
-- En 2 y 3 la cuenta todavía no existe: quedan reservados y entran al abrirse.
-- La cuenta del período que ya está corriendo NO recibe referidos (es «este mes»).
CREATE OR REPLACE FUNCTION public.aux_referrals_target(p_aux uuid, p_today date,
                                                       OUT statement_id uuid, OUT period_start date, OUT reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ab     public.auxiliar_billing;
  s      public.billing_statements;
  t      record;
  v_last date;
BEGIN
  SELECT * INTO ab FROM public.auxiliar_billing WHERE auxiliar_profile_id = p_aux;
  IF ab.auxiliar_profile_id IS NULL OR NOT ab.active THEN
    reason := 'Todavía no tienes cuenta de cobro. Tus referidos quedan guardados.';
    RETURN;
  END IF;
  SELECT * INTO s FROM public.billing_statements x
   WHERE x.auxiliar_profile_id = p_aux AND x.period_start > p_today
     AND x.paid_at IS NULL AND x.proof_state <> 'review'
     AND (x.discount_cop = 0 OR x.referral_count > 0)
   ORDER BY x.period_start LIMIT 1;
  IF s.id IS NOT NULL THEN
    statement_id := s.id; period_start := s.period_start;
    RETURN;
  END IF;
  SELECT * INTO t FROM public.billing_open_target(p_aux, p_today);
  IF t.cut IS NOT NULL THEN
    period_start := t.cut;
    RETURN;
  END IF;
  SELECT max(x.period_start) INTO v_last FROM public.billing_statements x WHERE x.auxiliar_profile_id = p_aux;
  period_start := public.billing_next_cut(greatest(coalesce(v_last, p_today), p_today, ab.starts_on - 1), ab.cut_day);
END;
$$;
REVOKE ALL ON FUNCTION public.aux_referrals_target(uuid, date) FROM PUBLIC, anon, authenticated;

-- Todo lo que pinta la pantalla de referidos, de un tripulante (interna: la usan
-- la app y las funciones que devuelven el estado después de un cambio).
CREATE OR REPLACE FUNCTION public.aux_referrals_state_of(p_aux uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  cfg      public.app_settings;
  ab       public.auxiliar_billing;
  s        public.billing_statements;
  t        record;
  v_today  date := public.billing_today();
  v_avail  integer;
  v_wait   integer;
  v_used   integer;
  v_use    integer;
  v_st     uuid;
  v_period date;
  v_reason text;
  v_base   integer;
  v_rate   record;
  v_refs   jsonb;
BEGIN
  IF p_aux IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO cfg FROM public.app_settings WHERE id = 'singleton';
  IF NOT coalesce(cfg.aux_referrals_enabled, false) THEN
    RETURN jsonb_build_object('enabled', false);
  END IF;

  SELECT count(*) FILTER (WHERE r.qualified_at IS NULL),
         count(*) FILTER (WHERE r.qualified_at IS NOT NULL AND r.reserved_at IS NULL AND r.consumed_at IS NULL),
         count(*) FILTER (WHERE r.reserved_at IS NOT NULL AND r.consumed_at IS NULL),
         count(*) FILTER (WHERE r.consumed_at IS NOT NULL)
    INTO v_wait, v_avail, v_use, v_used
    FROM public.aux_referrals r WHERE r.referrer_aux_id = p_aux;

  -- La cuenta de los que están en uso (todos van juntos en la misma).
  SELECT r.statement_id INTO v_st FROM public.aux_referrals r
   WHERE r.referrer_aux_id = p_aux AND r.reserved_at IS NOT NULL AND r.consumed_at IS NULL AND r.statement_id IS NOT NULL
   LIMIT 1;
  IF v_st IS NULL THEN
    SELECT * INTO t FROM public.aux_referrals_target(p_aux, v_today);
    v_st := t.statement_id; v_period := t.period_start; v_reason := t.reason;
  END IF;
  IF v_st IS NOT NULL THEN
    SELECT * INTO s FROM public.billing_statements WHERE id = v_st;
    v_period := s.period_start;
    v_base := greatest(s.amount_cop - public.billing_statement_extras_cop(s.id), 0);
  ELSE
    -- La cuenta todavía no existe: la mensualidad que le va a llegar.
    SELECT * INTO ab FROM public.auxiliar_billing WHERE auxiliar_profile_id = p_aux;
    SELECT * INTO v_rate FROM public.billing_rate_of(p_aux);
    v_base := coalesce(ab.amount_next_cop, v_rate.monthly);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'name',     coalesce(public.aux_points_display_name(p.full_name), 'Tu colega'),
           'state',    CASE WHEN r.consumed_at IS NOT NULL THEN 'used'
                            WHEN r.reserved_at IS NOT NULL THEN 'using'
                            WHEN r.qualified_at IS NOT NULL THEN 'ok'
                            ELSE 'wait' END,
           'claimedAt',   r.claimed_at,
           'qualifiedAt', r.qualified_at,
           'period',      st.period_start)
         ORDER BY (r.consumed_at IS NOT NULL), (r.qualified_at IS NULL),
                  coalesce(r.reserved_at, r.qualified_at, r.claimed_at) DESC), '[]'::jsonb)
    INTO v_refs
    FROM public.aux_referrals r
    JOIN public.auxiliar_profiles ap ON ap.id = r.referred_aux_id
    JOIN public.profiles p ON p.id = ap.profile_id
    LEFT JOIN public.billing_statements st ON st.id = r.statement_id
   WHERE r.referrer_aux_id = p_aux;

  RETURN jsonb_build_object(
    'enabled',   true,
    'ladder',    to_jsonb(cfg.aux_referrals_ladder),
    'code',      public.aux_points_ensure_code(p_aux),
    'available', v_avail,
    'waiting',   v_wait,
    'inUse',     v_use,
    'used',      v_used,
    'inUsePct',  public.aux_referrals_pct(v_use),
    'target', jsonb_build_object(
      'periodStart', v_period,
      'statementId', v_st,
      'open',        v_st IS NOT NULL,
      'applied',     v_st IS NOT NULL AND v_use > 0,
      'locked',      v_st IS NOT NULL AND s.proof_state = 'review' AND s.paid_at IS NULL,
      'reason',      v_reason),
    'baseCOP',     v_base,
    'discountCOP', CASE WHEN v_st IS NOT NULL AND s.referral_count > 0 THEN s.discount_cop END,
    'referrals',   v_refs);
END;
$$;
REVOKE ALL ON FUNCTION public.aux_referrals_state_of(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.aux_referrals_my_state()
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.aux_referrals_state_of(public.current_auxiliar_id());
$$;

-- «Quiero usar N referidos en mi próxima cuenta» (N = el total que queda en uso;
-- 0 = dejar de usarlos; N tiene que ser una cantidad con premio: 1, 3 o 5). Todos los que están en uso van JUNTOS en la misma
-- cuenta: subir N suma disponibles (los más viejos primero), bajar N devuelve los
-- últimos que se sumaron. Devuelve el estado nuevo.
CREATE OR REPLACE FUNCTION public.aux_referrals_use(p_count integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_aux   uuid := public.current_auxiliar_id();
  v_today date := public.billing_today();
  v_max   integer := public.aux_referrals_max();
  s       public.billing_statements;
  t       record;
  v_st    uuid;
  v_use   integer;
  v_avail integer;
BEGIN
  IF v_aux IS NULL THEN
    RAISE EXCEPTION 'Solo un tripulante puede usar referidos' USING ERRCODE = '42501';
  END IF;
  IF NOT public.aux_referrals_on() THEN
    RAISE EXCEPTION 'Los referidos todavía no están activos' USING ERRCODE = 'P0001';
  END IF;
  IF p_count IS NULL OR p_count < 0 OR p_count > v_max THEN
    RAISE EXCEPTION 'Puedes usar entre 0 y % referidos en una cuenta', v_max USING ERRCODE = '22023';
  END IF;
  -- 9-dic-2026: solo se usan las cantidades que tienen premio (1, 3 o 5). Con 2 se
  -- usa 1 y el otro queda guardado; la app no ofrece otra cosa y la base tampoco.
  IF p_count > 0 AND public.aux_referrals_pct(p_count) <= 0 THEN
    RAISE EXCEPTION 'Los referidos se usan de a % en una misma cuenta', public.aux_referrals_steps_text() USING ERRCODE = '22023';
  END IF;

  -- Uno a la vez por tripulante (dos toques seguidos no se pisan).
  PERFORM 1 FROM public.aux_referrals r WHERE r.referrer_aux_id = v_aux FOR UPDATE;

  SELECT count(*) FILTER (WHERE r.reserved_at IS NOT NULL AND r.consumed_at IS NULL),
         count(*) FILTER (WHERE r.qualified_at IS NOT NULL AND r.reserved_at IS NULL AND r.consumed_at IS NULL)
    INTO v_use, v_avail
    FROM public.aux_referrals r WHERE r.referrer_aux_id = v_aux;
  IF p_count > v_use + v_avail THEN
    RAISE EXCEPTION 'Tienes % para usar', (v_use + v_avail)::text
      || CASE WHEN v_use + v_avail = 1 THEN ' referido' ELSE ' referidos' END USING ERRCODE = 'P0001';
  END IF;

  -- La cuenta donde ya están los que tiene en uso; si no hay, la que le toca.
  SELECT r.statement_id INTO v_st FROM public.aux_referrals r
   WHERE r.referrer_aux_id = v_aux AND r.reserved_at IS NOT NULL AND r.consumed_at IS NULL AND r.statement_id IS NOT NULL
   LIMIT 1;
  IF v_st IS NULL AND p_count > 0 THEN
    SELECT * INTO t FROM public.aux_referrals_target(v_aux, v_today);
    IF t.period_start IS NULL THEN
      RAISE EXCEPTION '%', coalesce(t.reason, 'Todavía no tienes cuenta de cobro') USING ERRCODE = 'P0001';
    END IF;
    v_st := t.statement_id;
  END IF;
  IF v_st IS NOT NULL THEN
    SELECT * INTO s FROM public.billing_statements WHERE id = v_st FOR UPDATE;
    IF s.paid_at IS NULL AND s.proof_state = 'review' THEN
      RAISE EXCEPTION 'Tu comprobante de esa cuenta está en revisión: por ahora no se pueden cambiar sus referidos'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_count > v_use THEN
    UPDATE public.aux_referrals r SET reserved_at = now()
     WHERE r.id IN (SELECT x.id FROM public.aux_referrals x
                     WHERE x.referrer_aux_id = v_aux AND x.qualified_at IS NOT NULL
                       AND x.reserved_at IS NULL AND x.consumed_at IS NULL
                     ORDER BY x.qualified_at, x.id
                     LIMIT p_count - v_use);
  ELSIF p_count < v_use THEN
    UPDATE public.aux_referrals r SET reserved_at = NULL, statement_id = NULL
     WHERE r.id IN (SELECT x.id FROM public.aux_referrals x
                     WHERE x.referrer_aux_id = v_aux AND x.reserved_at IS NOT NULL AND x.consumed_at IS NULL
                     ORDER BY x.reserved_at DESC, x.qualified_at DESC, x.id DESC
                     LIMIT v_use - p_count);
  END IF;
  IF v_st IS NOT NULL THEN
    -- Todos los que quedaron en uso van en esa cuenta, y la cuenta se pone al día.
    UPDATE public.aux_referrals r SET statement_id = v_st
     WHERE r.referrer_aux_id = v_aux AND r.reserved_at IS NOT NULL AND r.consumed_at IS NULL
       AND r.statement_id IS DISTINCT FROM v_st;
    PERFORM public.billing_referrals_sync(v_st, v_today);
  END IF;
  RETURN public.aux_referrals_state_of(v_aux);
END;
$$;

REVOKE ALL ON FUNCTION public.aux_referrals_my_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aux_referrals_my_state() TO authenticated;
REVOKE ALL ON FUNCTION public.aux_referrals_use(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aux_referrals_use(integer) TO authenticated;

-- -----------------------------------------------------------------------------
-- 12. El jefe
-- -----------------------------------------------------------------------------
-- Todos los referidos de la organización, con en qué va cada uno.
CREATE OR REPLACE FUNCTION public.admin_referrals_list()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.current_user_org();
  cfg   public.app_settings;
  v     jsonb;
BEGIN
  IF public.current_user_role() <> 'admin' OR v_org IS NULL THEN
    RAISE EXCEPTION 'Solo un jefe puede ver los referidos' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO cfg FROM public.app_settings WHERE id = 'singleton';
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id',           r.id,
           'referrerAux',  r.referrer_aux_id,
           'referrerName', pr.full_name,
           'referredAux',  r.referred_aux_id,
           'referredName', pd.full_name,
           'code',         r.code,
           'byHand',       r.linked_by IS NOT NULL,
           'claimedAt',    r.claimed_at,
           'qualifiedAt',  r.qualified_at,
           'reservedAt',   r.reserved_at,
           'consumedAt',   r.consumed_at,
           'statementId',  r.statement_id,
           'period',       st.period_start,
           'pct',          st.referral_pct,
           'state',        CASE WHEN r.consumed_at IS NOT NULL THEN 'used'
                                WHEN r.reserved_at IS NOT NULL THEN 'using'
                                WHEN r.qualified_at IS NOT NULL THEN 'ok'
                                ELSE 'wait' END)
         ORDER BY r.claimed_at DESC), '[]'::jsonb)
    INTO v
    FROM public.aux_referrals r
    JOIN public.auxiliar_profiles ar ON ar.id = r.referrer_aux_id
    JOIN public.profiles pr ON pr.id = ar.profile_id
    JOIN public.auxiliar_profiles ad ON ad.id = r.referred_aux_id
    JOIN public.profiles pd ON pd.id = ad.profile_id
    LEFT JOIN public.billing_statements st ON st.id = r.statement_id
   WHERE pr.organization_id = v_org;
  RETURN jsonb_build_object(
    'enabled', coalesce(cfg.aux_referrals_enabled, false),
    'ladder',  to_jsonb(coalesce(cfg.aux_referrals_ladder, ARRAY[10, 0, 50, 0, 100]::smallint[])),
    'rows',    v);
END;
$$;

-- Registrar a mano que p_referred llegó invitado por p_referrer (el invitado
-- habló por WhatsApp y no escribió el código). Si el invitado ya pagó una
-- mensualidad, el referido queda disponible de una vez.
CREATE OR REPLACE FUNCTION public.admin_referrals_link(p_referred uuid, p_referrer uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org  uuid := public.current_user_org();
  v_code text;
  v_paid boolean;
  v_id   uuid;
BEGIN
  IF public.current_user_role() <> 'admin' OR v_org IS NULL THEN
    RAISE EXCEPTION 'Solo un jefe puede registrar un referido' USING ERRCODE = '42501';
  END IF;
  IF p_referred IS NULL OR p_referrer IS NULL THEN
    RAISE EXCEPTION 'Elige quién invitó y a quién' USING ERRCODE = '22023';
  END IF;
  IF p_referred = p_referrer THEN
    RAISE EXCEPTION 'Una persona no se puede invitar a sí misma' USING ERRCODE = '22023';
  END IF;
  IF public.auxiliar_profile_org(p_referred) IS DISTINCT FROM v_org
     OR public.auxiliar_profile_org(p_referrer) IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'Tripulante no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.aux_referrals WHERE referred_aux_id = p_referred) THEN
    RAISE EXCEPTION 'Esa persona ya tiene registrado quién la invitó' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.aux_referrals WHERE referred_aux_id = p_referrer AND referrer_aux_id = p_referred) THEN
    RAISE EXCEPTION 'Es al revés: esa persona fue quien invitó a la otra' USING ERRCODE = 'P0001';
  END IF;
  v_code := public.aux_points_ensure_code(p_referrer);
  v_paid := EXISTS (SELECT 1 FROM public.billing_statements x
                     WHERE x.auxiliar_profile_id = p_referred AND x.paid_at IS NOT NULL
                       AND x.amount_cop - x.discount_cop > 0);
  INSERT INTO public.aux_referrals (referred_aux_id, referrer_aux_id, code, linked_by, qualified_at)
  VALUES (p_referred, p_referrer, v_code, auth.uid(), CASE WHEN v_paid THEN now() END)
  RETURNING id INTO v_id;
  IF v_paid THEN
    PERFORM public.aux_referrals_notify_qualified(p_referrer, p_referred);
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'qualified', v_paid);
END;
$$;

-- Quitar un referido mal registrado. Solo si todavía no se ha usado.
CREATE OR REPLACE FUNCTION public.admin_referrals_unlink(p_referred uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.current_user_org();
  r     public.aux_referrals;
BEGIN
  IF public.current_user_role() <> 'admin' OR v_org IS NULL THEN
    RAISE EXCEPTION 'Solo un jefe puede quitar un referido' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.aux_referrals WHERE referred_aux_id = p_referred FOR UPDATE;
  IF r.id IS NULL OR public.auxiliar_profile_org(r.referrer_aux_id) IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'Referido no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF r.reserved_at IS NOT NULL OR r.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ese referido ya se está usando o ya se gastó: sácalo primero de la cuenta de cobro' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM public.aux_referrals WHERE id = r.id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Sacar los referidos de una cuenta de cobro: vuelven a quedar DISPONIBLES para
-- el tripulante y la cuenta vuelve a su valor completo (p. ej. para ponerle el
-- premio del sorteo, que no se suma). Si la cuenta se había saldado sola en $0
-- por los referidos, se reabre. Una cuenta pagada por una persona no se toca.
CREATE OR REPLACE FUNCTION public.admin_referrals_release(p_statement_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s       public.billing_statements;
  v_today date := public.billing_today();
BEGIN
  SELECT * INTO s FROM public.billing_statements WHERE id = p_statement_id FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Cuenta de cobro no encontrada' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.billing_assert_admin_of(s.organization_id);
  IF s.referral_count = 0 THEN
    RETURN public.billing_statement_json(s, v_today);
  END IF;
  IF s.paid_at IS NOT NULL THEN
    IF NOT public.billing_statement_auto_zero(s.id) THEN
      RAISE EXCEPTION 'Esta cuenta ya está pagada: sus referidos ya se gastaron' USING ERRCODE = 'P0001';
    END IF;
    s := public.billing_vacation_unsettle(s.id, v_today);
  ELSIF s.proof_state = 'review' THEN
    RAISE EXCEPTION 'Esta cuenta tiene un comprobante en revisión: revísalo primero' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.aux_referrals SET statement_id = NULL, reserved_at = NULL, consumed_at = NULL
   WHERE statement_id = s.id;
  s := public.billing_referrals_sync(s.id, v_today);
  PERFORM public.billing_block_if_due(s.id, v_today);
  UPDATE public.billing_statements SET status = public.billing_statement_base(billing_statements, v_today)
   WHERE id = s.id AND paid_at IS NULL;
  PERFORM public.billing_refresh_pause(s.auxiliar_profile_id, v_today);
  SELECT * INTO s FROM public.billing_statements WHERE id = s.id;
  RETURN public.billing_statement_json(s, v_today);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_referrals_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_referrals_list() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_referrals_link(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_referrals_link(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_referrals_unlink(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_referrals_unlink(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_referrals_release(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_referrals_release(uuid) TO authenticated;

COMMIT;
