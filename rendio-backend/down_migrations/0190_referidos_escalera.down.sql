-- =============================================================================
-- 0190 (down) · Quita los referidos por escalera
-- =============================================================================
-- OJO: borra en qué va cada referido (disponible / en uso / gastado) y cuántos
-- traía cada cuenta de cobro. Los descuentos YA puestos en las cuentas se quedan
-- como están (discount_cop y su motivo), solo dejan de recalcularse. Los códigos
-- y los referidos de 0091 no se tocan.
-- Las cuatro funciones que 0190 amplió vuelven a su versión anterior (0103, 0091).
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS tr_billing_statements_referral_discount ON public.billing_statements;
DROP TRIGGER IF EXISTS tr_billing_statements_referral_paid ON public.billing_statements;
DROP TRIGGER IF EXISTS tr_billing_extra_charges_referral_touch ON public.billing_extra_charges;

-- Las funciones de antes.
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
  -- El aviso del corte sale al abrir la cuenta; la push, solo si se abre el día del corte.
  PERFORM public.billing_emit(s, 'generado', p_period_start, '{}'::jsonb, NULL, p_period_start = p_today);
  RETURN s.id;
END;
$$;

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
  s := public.billing_vacation_reprice(s.id, s.amount_cop + x.amount_cop, s.vacation_id, p_today, s.vacation_trips);
  UPDATE public.billing_extra_charges SET applied_statement_id = s.id, applied_at = now() WHERE id = x.id;
  IF s.paid_at IS NULL THEN PERFORM public.billing_block_if_due(s.id, p_today); END IF;
  PERFORM public.billing_refresh_pause(s.auxiliar_profile_id, p_today);
END;
$$;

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
  IF v IS NOT NULL OR NOT public.aux_points_on() THEN RETURN v; END IF;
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
  IF NOT public.aux_points_on() THEN
    RAISE EXCEPTION 'Rendio Points todavía no está activo';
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

DROP FUNCTION IF EXISTS public.admin_referrals_release(uuid);
DROP FUNCTION IF EXISTS public.admin_referrals_unlink(uuid);
DROP FUNCTION IF EXISTS public.admin_referrals_link(uuid, uuid);
DROP FUNCTION IF EXISTS public.admin_referrals_list();
DROP FUNCTION IF EXISTS public.aux_referrals_use(integer);
DROP FUNCTION IF EXISTS public.aux_referrals_my_state();
DROP FUNCTION IF EXISTS public.aux_referrals_state_of(uuid);
DROP FUNCTION IF EXISTS public.aux_referrals_target(uuid, date);
DROP FUNCTION IF EXISTS public.billing_referrals_attach(uuid, date);
DROP FUNCTION IF EXISTS public.billing_referrals_sync(uuid, date);
DROP FUNCTION IF EXISTS public.billing_referral_settle_zero(uuid, date);
DROP FUNCTION IF EXISTS public.tg_billing_statements_referral_paid();
DROP FUNCTION IF EXISTS public.aux_referrals_notify_qualified(uuid, uuid);
DROP FUNCTION IF EXISTS public.tg_billing_extra_charges_referral_touch();
DROP FUNCTION IF EXISTS public.tg_billing_statements_referral_discount();
DROP FUNCTION IF EXISTS public.aux_referrals_label(integer, integer);
DROP FUNCTION IF EXISTS public.aux_referrals_steps_text();
DROP FUNCTION IF EXISTS public.aux_referrals_fit(integer);
DROP FUNCTION IF EXISTS public.aux_referrals_pct(integer);
DROP FUNCTION IF EXISTS public.aux_referrals_max();
DROP FUNCTION IF EXISTS public.aux_referrals_ladder();
DROP FUNCTION IF EXISTS public.aux_referrals_on();

ALTER TABLE public.billing_statements DROP CONSTRAINT IF EXISTS billing_statements_referrals;
ALTER TABLE public.billing_statements
  DROP COLUMN IF EXISTS referral_count,
  DROP COLUMN IF EXISTS referral_pct;

DROP INDEX IF EXISTS public.idx_aux_referrals_statement;
ALTER TABLE public.aux_referrals DROP CONSTRAINT IF EXISTS aux_referrals_cycle;
ALTER TABLE public.aux_referrals
  DROP COLUMN IF EXISTS qualified_at,
  DROP COLUMN IF EXISTS reserved_at,
  DROP COLUMN IF EXISTS statement_id,
  DROP COLUMN IF EXISTS consumed_at,
  DROP COLUMN IF EXISTS linked_by;

ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_aux_referrals_ladder_ok;
ALTER TABLE public.app_settings
  DROP COLUMN IF EXISTS aux_referrals_enabled,
  DROP COLUMN IF EXISTS aux_referrals_ladder;
DROP FUNCTION IF EXISTS public.aux_referrals_ladder_ok(smallint[]);

COMMIT;
