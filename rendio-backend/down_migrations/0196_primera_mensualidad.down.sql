-- =============================================================================
-- 0196 (down) · Quita «la cuenta nueva paga antes de pedir traslado»
-- =============================================================================
-- OJO: borra a quién le faltaba su primera mensualidad (billing_first_payments).
-- Las cuentas de cobro que se abrieron al pagar, sus pagos y sus comprobantes se
-- quedan como están: son cuentas de cobro como cualquier otra.
-- guard_billing_pause vuelve a su versión de 0090 (solo la pausa por mora).
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS tr_auxiliar_profiles_first_payment ON public.auxiliar_profiles;
DROP TRIGGER IF EXISTS tr_billing_statements_first_paid ON public.billing_statements;

-- El candado de 0090, palabra por palabra.
CREATE OR REPLACE FUNCTION public.guard_billing_pause()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.auxiliar_profiles ap
                  WHERE ap.id = NEW.auxiliar_profile_id AND ap.profile_id = auth.uid())
     AND public.billing_is_paused(NEW.auxiliar_profile_id, public.billing_today()) THEN
    RAISE EXCEPTION 'Tus reservas están pausadas por un cobro pendiente. Tus viajes ya confirmados siguen en pie.'
      USING ERRCODE = 'RB402', HINT = 'billing_paused';
  END IF;
  RETURN NEW;
END;
$$;

DROP FUNCTION IF EXISTS public.admin_billing_first_payment_waive(uuid);
DROP FUNCTION IF EXISTS public.admin_billing_first_payment_set(boolean);
DROP FUNCTION IF EXISTS public.admin_billing_first_payments();
DROP FUNCTION IF EXISTS public.aux_billing_first_open();
DROP FUNCTION IF EXISTS public.aux_first_payment_state();
DROP FUNCTION IF EXISTS public.tg_billing_statements_first_paid();
DROP FUNCTION IF EXISTS public.tg_auxiliar_profiles_first_payment();
DROP FUNCTION IF EXISTS public.billing_first_payment_pending(uuid);
DROP FUNCTION IF EXISTS public.billing_first_payment_on();

DROP TABLE IF EXISTS public.billing_first_payments;
ALTER TABLE public.app_settings DROP COLUMN IF EXISTS billing_first_payment_enabled;

COMMIT;
