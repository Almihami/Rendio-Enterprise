-- =============================================================================
-- 0196 · Primera mensualidad: la cuenta nueva paga antes de pedir traslado
-- =============================================================================
-- Pedido de la profa (9-dic-2026), probando los referidos en dev: «si creo una
-- cuenta, me deja crear traslado… ahí debería empezar a mandarle que debe pagar
-- para pedir traslado». Y: «se les habilita cuenta de cobro una vez pague y ahí
-- inicia». Y a «¿se libera al enviar el comprobante o cuando el jefe lo
-- apruebe?»: «Al aprobar el jefe».
--
-- Hasta hoy guard_billing_pause (0090) solo frena a quien YA tiene cuenta de
-- cobro activa y una cuenta vencida. A una cuenta recién creada nadie le ha
-- puesto cuenta de cobro: nada la frena y nadie le dice que debe pagar.
--
-- QUÉ HACE
--   · Interruptor app_settings.billing_first_payment_enabled. Nace APAGADO: con
--     él apagado esta migración no cambia nada de lo que pasa hoy.
--   · Con el interruptor encendido, toda cuenta de tripulante que NAZCA queda
--     anotada en billing_first_payments («debe su primera mensualidad»), con su
--     referencia AUX-#### ya reservada. Los externos sin app (0139) no.
--     Las cuentas que ya existen NO se anotan: para ellas nada cambia.
--   · Mientras esté anotada y sin liberar, el tripulante no puede pedir
--     traslados (mismo candado de 0090, con su propio texto y HINT
--     'billing_first_payment'). El jefe sí puede seguir creándole vueltas.
--   · El tripulante ve en Pagos su valor (la tarifa de su sector, 0109, o el que
--     le haya puesto el jefe), a dónde transferir y su referencia. Al enviar el
--     comprobante, aux_billing_first_open() le crea la cuenta de cobro: corte =
--     el día de hoy, y abre la del mes desde hoy («ahí inicia»). Antes de eso no
--     existe nada en cobros: quien se registra y no paga no ensucia la cartera.
--   · Se libera SOLA cuando una cuenta de cobro suya queda pagada: el jefe
--     aprueba el comprobante, o la marca pagada a mano. Es el mismo instante en
--     que 0190 hace contar el referido.
--   · El jefe puede dejar pedir a alguien sin pagar (cortesía, cuenta doble):
--     admin_billing_first_payment_waive.
--
-- QUÉ NO CAMBIA: ninguna fila existente; el candado por mora de 0090 queda
-- igual, palabra por palabra; cuentas de cobro, pagos, avisos y lo que lee la
-- app de Pagos de las cuentas de siempre.
--
-- Reemplaza UNA función que ya existe: guard_billing_pause (0090).
-- Reversa: down_migrations/0196_primera_mensualidad.down.sql
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Interruptor
-- -----------------------------------------------------------------------------
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS billing_first_payment_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.app_settings.billing_first_payment_enabled IS
  '0196: con esto encendido, una cuenta de tripulante NUEVA no puede pedir traslados hasta que el jefe apruebe su primera mensualidad. Nace apagado.';

-- -----------------------------------------------------------------------------
-- 2. Quién debe su primera mensualidad
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.billing_first_payments (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  auxiliar_profile_id uuid        NOT NULL REFERENCES public.auxiliar_profiles(id) ON DELETE CASCADE,
  organization_id     uuid        NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  reference           text        NOT NULL DEFAULT ('AUX-' || lpad(nextval('public.billing_reference_seq')::text, 4, '0')),
  required_at         timestamptz NOT NULL DEFAULT now(),
  cleared_at          timestamptz,
  cleared_via         text,
  cleared_by          uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  statement_id        uuid        REFERENCES public.billing_statements(id) ON DELETE SET NULL,
  opened_statement_id uuid        REFERENCES public.billing_statements(id) ON DELETE SET NULL,
  opened_at           timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.billing_first_payments DROP CONSTRAINT IF EXISTS billing_first_payments_aux_key;
ALTER TABLE public.billing_first_payments ADD CONSTRAINT billing_first_payments_aux_key UNIQUE (auxiliar_profile_id);
ALTER TABLE public.billing_first_payments DROP CONSTRAINT IF EXISTS billing_first_payments_cleared;
ALTER TABLE public.billing_first_payments ADD CONSTRAINT billing_first_payments_cleared
  CHECK ((cleared_at IS NULL AND cleared_via IS NULL) OR (cleared_at IS NOT NULL AND cleared_via IN ('paid', 'waived')));
CREATE INDEX IF NOT EXISTS idx_billing_first_payments_pending
  ON public.billing_first_payments(organization_id) WHERE cleared_at IS NULL;

-- Sin políticas a propósito: nadie la lee ni la escribe directo; solo las
-- funciones de abajo (SECURITY DEFINER). Así un tripulante no puede liberarse solo.
ALTER TABLE public.billing_first_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.billing_first_payments FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_billing_first_payments_set_updated_at ON public.billing_first_payments;
CREATE TRIGGER tr_billing_first_payments_set_updated_at
  BEFORE UPDATE ON public.billing_first_payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.billing_first_payments IS
  '0196: cuentas de tripulante que nacieron con el interruptor encendido y deben su primera mensualidad. cleared_at NULL = todavía no puede pedir traslados. Se libera sola al quedar pagada una cuenta de cobro suya (paid) o porque el jefe la liberó (waived). reference: la AUX-#### reservada para su cuenta de cobro. opened_statement_id: la cuenta de cobro que se le abrió al enviar el comprobante (aux_billing_first_open); statement_id: la que quedó pagada.';

-- -----------------------------------------------------------------------------
-- 3. Internas
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.billing_first_payment_on()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT billing_first_payment_enabled FROM public.app_settings WHERE id = 'singleton'), false);
$$;

CREATE OR REPLACE FUNCTION public.billing_first_payment_pending(p_aux uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.billing_first_payment_on()
     AND EXISTS (SELECT 1 FROM public.billing_first_payments f
                  WHERE f.auxiliar_profile_id = p_aux AND f.cleared_at IS NULL);
$$;

REVOKE ALL ON FUNCTION public.billing_first_payment_on() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.billing_first_payment_pending(uuid) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. La cuenta que nace con el interruptor encendido queda anotada
-- -----------------------------------------------------------------------------
-- Nunca tumba un registro: si algo falla aquí, la cuenta nace igual (sin candado).
CREATE OR REPLACE FUNCTION public.tg_auxiliar_profiles_first_payment()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
BEGIN
  BEGIN
    IF public.billing_first_payment_on() AND NOT coalesce(NEW.external, false) THEN
      SELECT organization_id INTO v_org FROM public.profiles WHERE id = NEW.profile_id;
      IF v_org IS NOT NULL THEN
        INSERT INTO public.billing_first_payments (auxiliar_profile_id, organization_id)
        VALUES (NEW.id, v_org)
        ON CONFLICT (auxiliar_profile_id) DO NOTHING;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'primera mensualidad: no se pudo anotar la cuenta nueva %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_auxiliar_profiles_first_payment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_auxiliar_profiles_first_payment ON public.auxiliar_profiles;
CREATE TRIGGER tr_auxiliar_profiles_first_payment
  AFTER INSERT ON public.auxiliar_profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_auxiliar_profiles_first_payment();

-- -----------------------------------------------------------------------------
-- 5. Se libera sola cuando una cuenta de cobro suya queda pagada
-- -----------------------------------------------------------------------------
-- Aprobó el jefe el comprobante, o la marcó pagada a mano. Tampoco tumba nunca
-- un pago: si esto fallara, el pago queda y la liberación se hace a mano.
CREATE OR REPLACE FUNCTION public.tg_billing_statements_first_paid()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.paid_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.paid_at IS NULL) THEN
    BEGIN
      UPDATE public.billing_first_payments
         SET cleared_at = now(), cleared_via = 'paid', cleared_by = NEW.paid_by, statement_id = NEW.id
       WHERE auxiliar_profile_id = NEW.auxiliar_profile_id AND cleared_at IS NULL;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'primera mensualidad: no se pudo liberar % al quedar pagada %: %', NEW.auxiliar_profile_id, NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_billing_statements_first_paid() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tr_billing_statements_first_paid ON public.billing_statements;
CREATE TRIGGER tr_billing_statements_first_paid
  AFTER INSERT OR UPDATE OF paid_at ON public.billing_statements
  FOR EACH ROW EXECUTE FUNCTION public.tg_billing_statements_first_paid();

-- -----------------------------------------------------------------------------
-- 6. El candado al pedir (reemplaza el de 0090; la parte de la mora queda igual)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_billing_pause()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.auxiliar_profiles ap
                  WHERE ap.id = NEW.auxiliar_profile_id AND ap.profile_id = auth.uid()) THEN
    -- 0196: cuenta nueva que todavía no paga su primera mensualidad.
    IF public.billing_first_payment_pending(NEW.auxiliar_profile_id) THEN
      RAISE EXCEPTION 'Para pedir tu primer traslado, paga tu primera mensualidad. Apenas la aprobemos se activa tu cuenta.'
        USING ERRCODE = 'RB402', HINT = 'billing_first_payment';
    END IF;
    IF public.billing_is_paused(NEW.auxiliar_profile_id, public.billing_today()) THEN
      RAISE EXCEPTION 'Tus reservas están pausadas por un cobro pendiente. Tus viajes ya confirmados siguen en pie.'
        USING ERRCODE = 'RB402', HINT = 'billing_paused';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Lo que lee la app del tripulante
-- -----------------------------------------------------------------------------
-- Si no debe su primera mensualidad (o el interruptor está apagado): {pending:false}
-- y nada más. Si la debe y todavía no tiene cuenta de cobro, `account` trae lo
-- mismo que aux_billing_my_account (misma forma, mismas funciones) con la cuenta
-- que se le abriría HOY: valor de su sector (0109), referencia reservada, titular
-- y plazos de la organización. No se guarda nada: es solo lo que va a pagar.
-- blockedBy: por qué no puede pagar todavía ('no_rate' = Coordinación no le ha
-- cargado valor; 'inactive' = el jefe le desactivó la cuenta de cobro).
CREATE OR REPLACE FUNCTION public.aux_first_payment_state()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_aux   uuid := public.current_auxiliar_id();
  v_today date := public.billing_today();
  v_on    boolean := public.billing_first_payment_on();
  fp      public.billing_first_payments;
  ab      public.auxiliar_billing;
  cfg     public.billing_settings;
  st      public.billing_statements;
  rt      record;
  v_org   text;
  v_day   smallint;
  v_open  boolean;
  v_why   text;
  v_acc   jsonb;
BEGIN
  IF v_aux IS NULL OR NOT v_on THEN
    RETURN jsonb_build_object('enabled', v_on, 'pending', false);
  END IF;
  SELECT * INTO fp FROM public.billing_first_payments WHERE auxiliar_profile_id = v_aux;
  IF fp.id IS NULL OR fp.cleared_at IS NOT NULL THEN
    RETURN jsonb_build_object('enabled', true, 'pending', false);
  END IF;
  SELECT * INTO ab FROM public.auxiliar_billing WHERE auxiliar_profile_id = v_aux;
  SELECT * INTO rt FROM public.billing_rate_of(v_aux);
  v_open := EXISTS (SELECT 1 FROM public.billing_statements
                     WHERE auxiliar_profile_id = v_aux AND paid_at IS NULL);
  v_why := CASE WHEN ab.auxiliar_profile_id IS NOT NULL AND NOT ab.active THEN 'inactive'
                WHEN NOT v_open AND rt.monthly IS NULL THEN 'no_rate' END;

  IF NOT v_open AND v_why IS NULL THEN
    SELECT * INTO cfg FROM public.billing_settings WHERE organization_id = fp.organization_id;
    SELECT name INTO v_org FROM public.organizations WHERE id = fp.organization_id;
    v_day := extract(day FROM v_today)::smallint;       -- su corte: el día que pague
    st.organization_id     := fp.organization_id;
    st.auxiliar_profile_id := v_aux;
    st.period_start := v_today;
    st.period_end   := public.billing_next_cut(v_today, v_day) - 1;
    st.amount_cop   := rt.monthly;
    st.discount_cop := 0;
    st.due_days     := coalesce(ab.due_days, cfg.due_days, 5);
    st.notice_days  := coalesce(ab.notice_days, cfg.notice_days, 2);
    st.grace_days   := coalesce(ab.grace_days, cfg.grace_days, 3);
    st.due_date     := v_today + st.due_days::int;
    st.block_date   := v_today + st.due_days::int + st.grace_days::int + 1;
    st.status       := 'pendiente';
    st.proof_state  := 'none';
    st.opened_early := false;
    v_acc := jsonb_build_object(
      'auxiliarProfileId', v_aux,
      'organizationId',    fp.organization_id,
      'organizationName',  v_org,
      'reference',         coalesce(ab.reference, fp.reference),
      'amountCOP',         rt.monthly,
      'amountNextCOP',     NULL,
      'cutDay',            v_day,
      'dueDays',           st.due_days,
      'noticeDays',        st.notice_days,
      'graceDays',         st.grace_days,
      'holderName',        cfg.holder_name,
      'holderNit',         cfg.holder_nit,
      'nextCut',           st.period_end + 1,
      'startsOn',          v_today,
      'paused',            false,
      'openCount',         0,
      'unread',            0,
      'prefs',             jsonb_build_object('push', true, 'reminder', true),
      'today',             v_today,
      'current',           public.billing_statement_json(st, v_today)
    ) || jsonb_build_object(
      'amountSource',      rt.monthly_origin,
      'sector',            rt.sector_name,
      'sectorSource',      rt.sector_origin,
      'perTripCOP',        rt.sector_per_trip,
      'currentCut',        v_today,
      'vacations',         NULL,
      'extrasPending',     NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'enabled',      true,
    'pending',      true,
    'since',        fp.required_at,
    'hasStatement', v_open,
    'blockedBy',    v_why,
    'amountCOP',    rt.monthly,
    'reference',    coalesce(ab.reference, fp.reference),
    'account',      v_acc
  );
END;
$$;
REVOKE ALL ON FUNCTION public.aux_first_payment_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aux_first_payment_state() TO authenticated;

-- Al enviar el comprobante: la cuenta de cobro a la que va.
--   · Ya hay una sin pagar (la abrió el jefe, o un comprobante rechazado): esa.
--   · No hay ninguna: se crea su cuenta con la referencia reservada, corte = el
--     día de hoy, y se abre la del mes desde hoy («ahí inicia»). Si el jefe ya le
--     había creado la cuenta y nunca tuvo cobro, su corte pasa a ser hoy igual.
--   · Quedó abierta de un intento que no terminó (se abrió aquí otro día y nunca
--     llegó comprobante): se trae a hoy, para que el mes empiece cuando paga.
-- Sin valor de mensualidad no se abre nada.
CREATE OR REPLACE FUNCTION public.aux_billing_first_open()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_aux   uuid := public.current_auxiliar_id();
  v_today date := public.billing_today();
  v_day   smallint;
  fp      public.billing_first_payments;
  ab      public.auxiliar_billing;
  s       public.billing_statements;
  rt      record;
  v_id    uuid;
BEGIN
  IF v_aux IS NULL THEN
    RAISE EXCEPTION 'Solo el tripulante paga su primera mensualidad' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO fp FROM public.billing_first_payments WHERE auxiliar_profile_id = v_aux FOR UPDATE;
  IF fp.id IS NULL OR fp.cleared_at IS NOT NULL OR NOT public.billing_first_payment_on() THEN
    RAISE EXCEPTION 'Tu cuenta ya está activa: no hay una primera mensualidad por pagar' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO ab FROM public.auxiliar_billing WHERE auxiliar_profile_id = v_aux FOR UPDATE;
  IF ab.auxiliar_profile_id IS NOT NULL AND NOT ab.active THEN
    RAISE EXCEPTION 'Tu cuenta de cobro está desactivada. Escríbele a Coordinación para activarla.'
      USING ERRCODE = 'P0001', HINT = 'billing_first_inactive';
  END IF;
  v_day := extract(day FROM v_today)::smallint;

  SELECT * INTO s FROM public.billing_statements
   WHERE auxiliar_profile_id = v_aux AND paid_at IS NULL
   ORDER BY period_start LIMIT 1 FOR UPDATE;

  IF s.id IS NOT NULL THEN
    IF s.id = fp.opened_statement_id AND s.period_start < v_today
       AND s.proof_state = 'none' AND s.vacation_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.billing_proofs p WHERE p.statement_id = s.id)
       AND (SELECT count(*) FROM public.billing_statements WHERE auxiliar_profile_id = v_aux) = 1 THEN
      UPDATE public.auxiliar_billing SET cut_day = v_day, starts_on = v_today
       WHERE auxiliar_profile_id = v_aux;
      UPDATE public.billing_statements
         SET period_start = v_today, period_end = public.billing_next_cut(v_today, v_day) - 1
       WHERE id = s.id;
      s := public.billing_restart_terms(s.id, v_today, false);
    END IF;
  ELSE
    SELECT * INTO rt FROM public.billing_rate_of(v_aux);
    IF rt.monthly IS NULL THEN
      RAISE EXCEPTION 'Coordinación todavía no cargó el valor de tu mensualidad. Escríbele para activar tu cuenta.'
        USING ERRCODE = 'P0001', HINT = 'billing_first_no_rate';
    END IF;
    IF ab.auxiliar_profile_id IS NULL THEN
      INSERT INTO public.auxiliar_billing (auxiliar_profile_id, organization_id, reference, active, cut_day, starts_on)
      VALUES (v_aux, fp.organization_id, fp.reference, true, v_day, v_today);
    ELSIF NOT EXISTS (SELECT 1 FROM public.billing_statements WHERE auxiliar_profile_id = v_aux) THEN
      UPDATE public.auxiliar_billing SET cut_day = v_day, starts_on = v_today
       WHERE auxiliar_profile_id = v_aux;
    END IF;
    v_id := public.billing_open_statement(v_aux, v_today, v_today);
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'No pudimos abrir tu cuenta de cobro. Escríbele a Coordinación.' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO s FROM public.billing_statements WHERE id = v_id;
    UPDATE public.billing_first_payments SET opened_statement_id = v_id, opened_at = now() WHERE id = fp.id;
    -- «Ya está tu cuenta de cobro» no suena: la está pagando en este momento
    -- (el aviso queda en su lista, sin push).
    DELETE FROM public.notification_outbox o
     USING public.billing_alerts a
     WHERE a.statement_id = v_id AND a.key = 'generado' AND o.sent_at IS NULL
       AND o.dedupe_key = 'bill:' || a.id::text || ':' || auth.uid()::text;
    UPDATE public.billing_alerts SET pushed = false WHERE statement_id = v_id AND key = 'generado';
  END IF;
  RETURN jsonb_build_object('statement', public.billing_statement_json(s, v_today));
END;
$$;
REVOKE ALL ON FUNCTION public.aux_billing_first_open() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aux_billing_first_open() TO authenticated;

-- -----------------------------------------------------------------------------
-- 8. Lo del jefe
-- -----------------------------------------------------------------------------
-- Si está encendido y quiénes están por activar.
CREATE OR REPLACE FUNCTION public.admin_billing_first_payments()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.current_user_org();
BEGIN
  PERFORM public.billing_assert_admin_of(v_org);
  RETURN jsonb_build_object(
    'enabled', public.billing_first_payment_on(),
    'pending', coalesce((
      SELECT jsonb_agg(jsonb_build_object('auxiliarProfileId', f.auxiliar_profile_id, 'since', f.required_at)
                       ORDER BY f.required_at, f.id)
        FROM public.billing_first_payments f
       WHERE f.organization_id = v_org AND f.cleared_at IS NULL), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_billing_first_payments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_billing_first_payments() TO authenticated;

-- Encender / apagar. Apagarlo libera a todos mientras esté apagado (no borra a
-- quién le falta: al volver a encender, siguen debiendo su primera mensualidad).
CREATE OR REPLACE FUNCTION public.admin_billing_first_payment_set(p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.billing_assert_admin_of(public.current_user_org());
  UPDATE public.app_settings
     SET billing_first_payment_enabled = coalesce(p_enabled, false)
   WHERE id = 'singleton';
  RETURN jsonb_build_object('enabled', public.billing_first_payment_on());
END;
$$;
REVOKE ALL ON FUNCTION public.admin_billing_first_payment_set(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_billing_first_payment_set(boolean) TO authenticated;

-- Dejar pedir a alguien sin pagar (cortesía, cuenta doble de alguien que ya paga).
CREATE OR REPLACE FUNCTION public.admin_billing_first_payment_waive(p_aux uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid;
  v_n   integer;
BEGIN
  SELECT pr.organization_id INTO v_org
    FROM public.auxiliar_profiles ap JOIN public.profiles pr ON pr.id = ap.profile_id
   WHERE ap.id = p_aux;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Tripulante no encontrado' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.billing_assert_admin_of(v_org);
  UPDATE public.billing_first_payments
     SET cleared_at = now(), cleared_via = 'waived', cleared_by = auth.uid()
   WHERE auxiliar_profile_id = p_aux AND cleared_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('auxiliarProfileId', p_aux, 'pending', false, 'changed', v_n > 0);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_billing_first_payment_waive(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_billing_first_payment_waive(uuid) TO authenticated;

COMMIT;
