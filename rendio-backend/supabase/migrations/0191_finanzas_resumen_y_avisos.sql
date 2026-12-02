-- =============================================================================
-- 0191 · Finanzas: el resumen de la Caja y el aviso de cada pago nuevo
-- =============================================================================
-- 1-dic-2026. Harold, sobre la app de doña Astrid (perfil finanzas): «debe
-- tener la posibilidad de activar notificaciones, porque es necesario» … «y por
-- supuesto el módulo donde está todo el resumen financiero».
--
-- (0190 la tiene apartada la rama de referidos, sin subir: por eso es la 0191.)
--
-- Esto agrega:
--   1. finanzas_dashboard_rows(desde, hasta): lo MISMO que el Tablero del jefe
--      lee tabla por tabla (api-caja.js › dashboardRows), pero en una sola
--      función, para el perfil finanzas: por la RLS ese perfil no ve
--      mensualidades, tanqueos, turnos ni carros. Entrega solo valores, fechas,
--      estados, kilómetros y el carro: ningún nombre de tripulante ni de
--      conductor. De los pagos de la Caja, solo el nombre de a quién se pagó (eso
--      ya lo ve en su lista).
--   2. payout_avisar_finanzas: cada pago NUEVO que se pide en la Caja le llega
--      como notificación a las cuentas de finanzas activas («Pago por hacer»).
--      Va por la cola de siempre (notification_outbox + trip_kick, 0097/0117).
--      Si el aviso falla, el pedido se guarda igual.
--
-- No cambia nada de lo que ya existe: el jefe sigue leyendo como antes.
-- Down: down_migrations/0191_finanzas_resumen_y_avisos.down.sql
-- =============================================================================

BEGIN;

-- ── 1. El resumen para finanzas ──────────────────────────────────────────────
-- p_desde = primer día del primer mes que se mira; p_hasta = último día del
-- último mes. Los mismos cortes que dashboardRows: por día del pago, por la hora
-- de Bogotá en tanqueos y turnos, y el último mes para delegadas, turnos y
-- cuentas de cobro.
CREATE OR REPLACE FUNCTION public.finanzas_dashboard_rows(p_desde date, p_hasta date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me    public.profiles := public.payout_actor(ARRAY['admin', 'finanzas']);
  v_org uuid := me.organization_id;
  v_tz  text;
  m1    date;          -- primer día del último mes
  sig   date;          -- primer día del mes siguiente
  t1    timestamptz;
  tm1   timestamptz;
  t2    timestamptz;
BEGIN
  IF p_desde IS NULL OR p_hasta IS NULL OR p_hasta < p_desde OR p_hasta - p_desde > 800 THEN
    RAISE EXCEPTION 'El rango de fechas no es válido' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(o.timezone, 'America/Bogota') INTO v_tz FROM public.organizations o WHERE o.id = v_org;
  v_tz := coalesce(v_tz, 'America/Bogota');
  m1  := date_trunc('month', p_hasta)::date;
  sig := (m1 + interval '1 month')::date;
  t1  := p_desde::timestamp AT TIME ZONE v_tz;
  tm1 := m1::timestamp AT TIME ZONE v_tz;
  t2  := sig::timestamp AT TIME ZONE v_tz;

  RETURN jsonb_build_object(
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object('amount_cop', b.amount_cop, 'paid_on', b.paid_on) ORDER BY b.id)
        FROM public.billing_payments b
       WHERE b.organization_id = v_org AND b.paid_on BETWEEN p_desde AND p_hasta), '[]'::jsonb),
    'fuel', coalesce((
      SELECT jsonb_agg(jsonb_build_object('amount_cop', f.amount_cop, 'created_at', f.created_at, 'vehicle_id', f.vehicle_id) ORDER BY f.id)
        FROM public.fuel_receipts f
       WHERE f.organization_id = v_org AND f.created_at >= t1 AND f.created_at < t2), '[]'::jsonb),
    'paid', coalesce((
      SELECT jsonb_agg(public.finanzas_dashboard_pago(r) ORDER BY r.id)
        FROM public.payout_requests r
       WHERE r.organization_id = v_org AND r.status = 'paid' AND r.paid_on BETWEEN p_desde AND p_hasta), '[]'::jsonb),
    'pending', coalesce((
      SELECT jsonb_agg(public.finanzas_dashboard_pago(r) ORDER BY r.id)
        FROM public.payout_requests r
       WHERE r.organization_id = v_org AND r.status = 'pending'), '[]'::jsonb),
    'deleg', coalesce((
      SELECT jsonb_agg(public.finanzas_dashboard_pago(r) ORDER BY r.id)
        FROM public.payout_requests r
       WHERE r.organization_id = v_org AND r.kind = 'delegation' AND r.status <> 'cancelled'
         AND r.service_date BETWEEN m1 AND p_hasta), '[]'::jsonb),
    'shifts', coalesce((
      SELECT jsonb_agg(jsonb_build_object('vehicle_id', s.vehicle_id, 'opening_km', s.opening_km, 'closing_km', s.closing_km) ORDER BY s.id)
        FROM public.shifts s
       WHERE s.organization_id = v_org AND s.status::text = 'closed' AND s.end_at >= tm1 AND s.end_at < t2), '[]'::jsonb),
    'statements', coalesce((
      SELECT jsonb_agg(jsonb_build_object('status', c.status, 'amount_cop', c.amount_cop, 'discount_cop', c.discount_cop) ORDER BY c.id)
        FROM public.billing_statements c
       WHERE c.organization_id = v_org AND c.period_start BETWEEN m1 AND p_hasta), '[]'::jsonb),
    -- Con los retirados: un carro que ya no está también gastó en meses pasados.
    'vehicles', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'internal_code', v.internal_code, 'license_plate', v.license_plate, 'deleted_at', v.deleted_at) ORDER BY v.id)
        FROM public.vehicles v
       WHERE v.organization_id = v_org), '[]'::jsonb)
  );
END;
$$;

-- Un pago de la Caja con SOLO lo que el Tablero usa (sin cuenta ni teléfono).
CREATE OR REPLACE FUNCTION public.finanzas_dashboard_pago(r public.payout_requests)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'kind', r.kind, 'kind_note', r.kind_note, 'amount_cop', r.amount_cop, 'status', r.status,
    'paid_on', r.paid_on, 'service_date', r.service_date, 'proof_path', CASE WHEN r.proof_path IS NULL THEN NULL ELSE 'si' END,
    'vehicle_id', r.vehicle_id, 'pay_to', jsonb_build_object('name', r.pay_to->>'name'), 'requested_at', r.requested_at);
$$;
REVOKE ALL ON FUNCTION public.finanzas_dashboard_pago(public.payout_requests) FROM public, anon, authenticated;

REVOKE ALL ON FUNCTION public.finanzas_dashboard_rows(date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.finanzas_dashboard_rows(date, date) TO authenticated;

-- ── 2. El aviso de cada pago nuevo ───────────────────────────────────────────
-- «Delegada · $ 40.000 a Juan Felipe». Una vez por pedido y por cuenta (la clave
-- no deja repetirlo). Solo los pedidos que nacen pendientes.
CREATE OR REPLACE FUNCTION public.payout_avisar_finanzas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  f     record;
  v_txt text;
  v_n   integer := 0;
BEGIN
  IF NEW.status IS DISTINCT FROM 'pending' THEN
    RETURN NEW;
  END IF;
  BEGIN
    v_txt := CASE NEW.kind
               WHEN 'delegation' THEN 'Delegada'
               WHEN 'repair'     THEN 'Arreglo'
               WHEN 'part'       THEN 'Repuesto'
               WHEN 'advance'    THEN 'Adelanto'
               WHEN 'refund'     THEN 'Reembolso'
               ELSE coalesce(nullif(btrim(NEW.kind_note), ''), 'Otro pago')
             END
             || ' · $ ' || replace(to_char(NEW.amount_cop, 'FM999,999,999'), ',', '.')
             || coalesce(' a ' || nullif(btrim(NEW.pay_to->>'name'), ''), '');
    FOR f IN
      SELECT p.id FROM public.profiles p
       WHERE p.organization_id = NEW.organization_id AND p.role::text = 'finanzas'
         AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false
    LOOP
      IF public.trip_notify(f.id, 'Pago por hacer', v_txt, '/', 'payout:' || NEW.id::text || ':' || f.id::text) THEN
        v_n := v_n + 1;
      END IF;
    END LOOP;
    IF v_n > 0 THEN
      PERFORM public.trip_kick();
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Un aviso que no sale nunca tumba el pedido.
    RAISE WARNING 'payout_avisar_finanzas: %', SQLERRM;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.payout_avisar_finanzas() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS tr_payout_avisar_finanzas ON public.payout_requests;
CREATE TRIGGER tr_payout_avisar_finanzas AFTER INSERT ON public.payout_requests
  FOR EACH ROW EXECUTE FUNCTION public.payout_avisar_finanzas();

NOTIFY pgrst, 'reload schema';

COMMIT;
