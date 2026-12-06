-- =============================================================================
-- 0195 · Finanzas ve las cuentas de cobro y los comprobantes (solo lectura)
-- =============================================================================
-- 6-dic-2026. Harold: «En el módulo de doña Astrid, donde están las finanzas, me
-- preguntó si ella podía ver las cuentas de cobro y comprobantes, y me parece que
-- es una buena idea, para que tenga un balance y revise todo esto».
--
-- CÓMO ESTABA. El perfil finanzas (0187) ve la Caja (0188) y el Resumen (0191),
-- que trae las mensualidades como valores sueltos, sin de quién son. Las cuentas
-- de cobro, los comprobantes (tabla billing_proofs) y sus archivos (bucket
-- privado `payment-proofs`, 0090) solo los leen el jefe y el tripulante dueño.
--
-- QUÉ AGREGA. Solo LECTURA, y solo de su organización:
--   1. billing_balance_json(org, mes): el balance del mes del jefe
--      (admin_billing_balance, 0103) movido TAL CUAL a una función interna. Así el
--      jefe y finanzas leen lo mismo y no hay dos cuentas distintas del mismo mes.
--      admin_billing_balance queda como una envoltura: mismo permiso (solo el jefe
--      de la organización) y la misma respuesta.
--   2. finanzas_billing_balance(mes): la misma respuesta para finanzas (y el jefe).
--   3. billing_proofs: finanzas puede leer los comprobantes de su organización
--      (para saber cuál archivo es de cuál cuenta).
--   4. Bucket `payment-proofs`: finanzas puede ABRIR los archivos de su
--      organización, con enlace firmado. El bucket sigue privado.
--
-- QUÉ NO CAMBIA. Aprobar o rechazar un comprobante, marcar pagado, abrir, corregir
-- o descontar una cuenta siguen siendo SOLO del jefe (billing_assert_admin_of no
-- se toca). Finanzas no sube ni borra nada en `payment-proofs`. Conductores y
-- tripulantes siguen como estaban: el tripulante solo lo suyo, el conductor nada.
--
-- OJO, para la próxima vez que se cambie el balance: el cuerpo ya no está en
-- admin_billing_balance sino en billing_balance_json. Se cambia AHÍ.
--
-- Generada con scripts/_gen-0195.py (copia el cuerpo de 0103; huella del cuerpo
-- original: md5 c699be203c9441a693542378183ee7f7).
-- Down: down_migrations/0195_finanzas_ve_cobros.down.sql
-- =============================================================================

BEGIN;

-- ── 1. El balance del mes, para quien la función que llama deje pasar ────────
CREATE OR REPLACE FUNCTION public.billing_balance_json(p_org uuid, p_month date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org     uuid := p_org;   -- 0195
  v_today   date := public.billing_today();
  v_from    date;
  v_to      date;
  v_rows    jsonb;
  v_tot     jsonb;
  v_sec     jsonb;
  v_pay     jsonb;
  v_missing jsonb;
  v_noacc   integer;
  v_noval   integer;
  v_orgname text;
BEGIN
  -- 0195: quién puede leer lo decide la función que llama (admin_billing_balance
  -- o finanzas_billing_balance). Sin organización no hay nada que mostrar.
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'No tienes permiso para esto' USING ERRCODE = '42501';
  END IF;
  v_from := date_trunc('month', coalesce(p_month, v_today))::date;
  v_to   := (v_from + interval '1 month' - interval '1 day')::date;
  SELECT o.name INTO v_orgname FROM public.organizations o WHERE o.id = v_org;

  -- Una fila por cuenta de cobro abierta en el mes.
  SELECT coalesce(jsonb_agg(z.j ORDER BY z.nm, z.ps), '[]'::jsonb) INTO v_rows FROM (
    SELECT pr.full_name AS nm, s.period_start AS ps,
      jsonb_build_object(
        'statementId',       s.id,
        'auxiliarProfileId', s.auxiliar_profile_id,
        'name',              pr.full_name,
        'reference',         ab.reference,
        'sector',            rt.sector_name,
        'sectorSource',      rt.sector_origin,
        'modality',          CASE WHEN s.vacation_id IS NULL THEN 'mensual' ELSE 'vacaciones' END,
        'tripsDeclared',     vac.trips,
        'perTripCOP',        vac.per_trip_cop,
        'vacationStartsOn',  vac.starts_on,
        'vacationEndsOn',    vac.ends_on,
        'vacationStatus',    vac.status,          -- 'cancelled' = se cancelaron con la cuenta ya pagada
        'tripsBooked',       tb.booked,
        -- 30-sep, se cobra la diferencia. Cobrados = los de esta cuenta + los
        -- extra de este período ya aplicados en una cuenta siguiente.
        'tripsBilled',       CASE WHEN vac.id IS NULL THEN NULL ELSE coalesce(s.vacation_trips, vac.trips) + ex.applied_trips END,
        'extraBilledTrips',  CASE WHEN vac.id IS NULL THEN 0 ELSE greatest(0, coalesce(s.vacation_trips, vac.trips) - vac.trips) + ex.applied_trips END,
        'extraBilledCOP',    CASE WHEN vac.id IS NULL THEN 0
                                  ELSE greatest(0, coalesce(s.vacation_trips, vac.trips) - vac.trips) * vac.per_trip_cop + ex.applied_cop END,
        'extraPendingTrips', ex.pending_trips,
        'extraPendingCOP',   ex.pending_cop,
        'extraTrips',        CASE WHEN vac.id IS NULL THEN 0
                                  ELSE greatest(0, coalesce(s.vacation_trips, vac.trips) - vac.trips) + ex.applied_trips + ex.pending_trips END,
        'extraCOP',          CASE WHEN vac.id IS NULL THEN 0
                                  ELSE greatest(0, coalesce(s.vacation_trips, vac.trips) - vac.trips) * vac.per_trip_cop
                                       + ex.applied_cop + ex.pending_cop END,
        -- «Tiene extra» (la marca roja): reservó más de lo declarado y se le cobra (o se le va a cobrar).
        'overBooked',        vac.id IS NOT NULL AND greatest(0, coalesce(s.vacation_trips, vac.trips) - vac.trips) + ex.applied_trips + ex.pending_trips > 0,
        -- Lo que esta cuenta trae de cobros anteriores (ya va dentro de amountCOP).
        -- 0103: solo los viajes extra de vacaciones (los privados van aparte, abajo).
        'extrasIncludedCOP', public.billing_statement_kind_cop(s.id, 'vacation'),
        'extrasIncluded',    public.billing_statement_kind_json(s.id, 'vacation'),
        'periodStart',       s.period_start,
        'periodEnd',         s.period_end,
        'dueDate',           s.due_date,
        'blockDate',         s.block_date,
        'amountCOP',         s.amount_cop,
        'discountCOP',       s.discount_cop,
        'discountNote',      s.discount_note,
        'netCOP',            s.amount_cop - s.discount_cop,
        'status',            sj.j ->> 'adminStatus',
        'base',              sj.j ->> 'base',
        'comp',              sj.j ->> 'comp',
        'blocked',           (sj.j ->> 'blocked')::boolean,
        'paid',              s.paid_at IS NOT NULL,
        'paidOn',            s.paid_on,
        'paidVia',           s.paid_via,
        'paidViaLabel',      py.via_label,
        'paidAmountCOP',     py.amount_cop,
        'paidAutomatic',     coalesce(py.automatic, false),
        'approvedBy',        apv.full_name,          -- NULL en el saldo automático («Automático»)
        'daysLate',          CASE WHEN coalesce(py.automatic, false) THEN 0
                                  WHEN s.paid_on IS NOT NULL THEN greatest(0, s.paid_on - s.due_date)
                                  ELSE greatest(0, v_today - s.due_date) END,
        'proofsCount',       (SELECT count(*) FROM public.billing_proofs bp WHERE bp.statement_id = s.id)
      ) || jsonb_build_object(
        -- 0103: los traslados privados aprobados que esta cuenta cobra (ya van dentro de amountCOP).
        'privateCOP',        public.billing_statement_kind_cop(s.id, 'private'),
        'privateCount',      jsonb_array_length(public.billing_statement_kind_json(s.id, 'private')),
        'privateIncluded',   public.billing_statement_kind_json(s.id, 'private')
      ) AS j
      FROM public.billing_statements s
      JOIN public.auxiliar_profiles ap ON ap.id = s.auxiliar_profile_id
      JOIN public.profiles pr ON pr.id = ap.profile_id
      LEFT JOIN public.auxiliar_billing ab ON ab.auxiliar_profile_id = s.auxiliar_profile_id
      LEFT JOIN LATERAL public.billing_rate_of(s.auxiliar_profile_id) rt ON true
      -- La foto de la cuenta (no las vacaciones activas de hoy).
      LEFT JOIN public.auxiliar_billing_vacations vac ON vac.id = s.vacation_id
      LEFT JOIN public.billing_payments py ON py.statement_id = s.id
      LEFT JOIN public.profiles apv ON apv.id = coalesce(s.paid_by, py.recorded_by)
      CROSS JOIN LATERAL (SELECT public.billing_trips_booked(s.auxiliar_profile_id, s.period_start, s.period_end) AS booked) tb
      CROSS JOIN LATERAL public.billing_period_extras(s.auxiliar_profile_id, s.period_start) ex
      CROSS JOIN LATERAL (SELECT public.billing_statement_json(s, v_today) AS j) sj
     WHERE s.organization_id = v_org AND s.period_start BETWEEN v_from AND v_to
  ) z;

  -- Totales (sobre las mismas filas).
  SELECT jsonb_build_object(
      'statements',       count(*),
      'billedGrossCOP',   coalesce(sum((e.j ->> 'amountCOP')::int), 0),
      'discountsCOP',     coalesce(sum((e.j ->> 'discountCOP')::int), 0),
      'netCOP',           coalesce(sum((e.j ->> 'netCOP')::int), 0),
      'collectedCOP',     coalesce(sum((e.j ->> 'paidAmountCOP')::int) FILTER (WHERE (e.j ->> 'paid')::boolean), 0),
      'paidCount',        count(*) FILTER (WHERE (e.j ->> 'paid')::boolean),
      'pendingCOP',       coalesce(sum((e.j ->> 'netCOP')::int) FILTER (WHERE NOT (e.j ->> 'paid')::boolean), 0),
      'pendingCount',     count(*) FILTER (WHERE NOT (e.j ->> 'paid')::boolean),
      'reviewCOP',        coalesce(sum((e.j ->> 'netCOP')::int) FILTER (WHERE e.j ->> 'status' = 'review'), 0),
      'reviewCount',      count(*) FILTER (WHERE e.j ->> 'status' = 'review'),
      'overdueCOP',       coalesce(sum((e.j ->> 'netCOP')::int) FILTER (WHERE NOT (e.j ->> 'paid')::boolean
                                                                      AND e.j ->> 'base' IN ('vencido', 'bloqueado')), 0),
      'overdueCount',     count(*) FILTER (WHERE NOT (e.j ->> 'paid')::boolean AND e.j ->> 'base' IN ('vencido', 'bloqueado')),
      'pausedCOP',        coalesce(sum((e.j ->> 'netCOP')::int) FILTER (WHERE NOT (e.j ->> 'paid')::boolean
                                                                      AND (e.j ->> 'blocked')::boolean), 0),
      'pausedCount',      count(*) FILTER (WHERE NOT (e.j ->> 'paid')::boolean AND (e.j ->> 'blocked')::boolean),
      'monthlyCount',     count(*) FILTER (WHERE e.j ->> 'modality' = 'mensual'),
      'monthlyNetCOP',    coalesce(sum((e.j ->> 'netCOP')::int) FILTER (WHERE e.j ->> 'modality' = 'mensual'), 0),
      'vacationsCount',   count(*) FILTER (WHERE e.j ->> 'modality' = 'vacaciones'),
      'vacationsNetCOP',  coalesce(sum((e.j ->> 'netCOP')::int) FILTER (WHERE e.j ->> 'modality' = 'vacaciones'), 0),
      'vacationsTripsDeclared', coalesce(sum((e.j ->> 'tripsDeclared')::int) FILTER (WHERE e.j ->> 'modality' = 'vacaciones'), 0),
      'vacationsTripsBooked',   coalesce(sum((e.j ->> 'tripsBooked')::int) FILTER (WHERE e.j ->> 'modality' = 'vacaciones'), 0),
      'overBookedCount',  count(*) FILTER (WHERE (e.j ->> 'overBooked')::boolean),
      -- 30-sep: los viajes extra de vacaciones.
      'extraBilledCOP',    coalesce(sum((e.j ->> 'extraBilledCOP')::int), 0),
      'extraPendingCOP',   coalesce(sum((e.j ->> 'extraPendingCOP')::int), 0),
      'extraCOP',          coalesce(sum((e.j ->> 'extraCOP')::int), 0),
      'extraTrips',        coalesce(sum((e.j ->> 'extraTrips')::int), 0),
      'extrasIncludedCOP', coalesce(sum((e.j ->> 'extrasIncludedCOP')::int), 0),
      'extrasIncludedCount', count(*) FILTER (WHERE (e.j ->> 'extrasIncludedCOP')::int > 0))
    || jsonb_build_object(
      -- 0103: traslados privados cobrados en las cuentas del mes.
      'privateCOP',        coalesce(sum((e.j ->> 'privateCOP')::int), 0),
      'privateCount',      coalesce(sum((e.j ->> 'privateCount')::int), 0),
      'privateStatements', count(*) FILTER (WHERE (e.j ->> 'privateCOP')::int > 0))
    INTO v_tot
    FROM jsonb_array_elements(v_rows) e(j);

  -- Por sector (NULL = «Sin sector»), con la tarifa vigente de referencia.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'sector', g.sec, 'crew', g.crew, 'statements', g.n,
           'netCOP', g.net, 'collectedCOP', g.col, 'pendingCOP', g.pend,
           'vacationsCount', g.vacn, 'monthlyCOP', sr.monthly_cop, 'perTripCOP', sr.per_trip_cop)
           ORDER BY g.sec IS NULL, lower(g.sec)), '[]'::jsonb)
    INTO v_sec
    FROM (
      SELECT e.j ->> 'sector' AS sec,
             count(DISTINCT e.j ->> 'auxiliarProfileId') AS crew,
             count(*) AS n,
             coalesce(sum((e.j ->> 'netCOP')::int), 0) AS net,
             coalesce(sum((e.j ->> 'paidAmountCOP')::int) FILTER (WHERE (e.j ->> 'paid')::boolean), 0) AS col,
             coalesce(sum((e.j ->> 'netCOP')::int) FILTER (WHERE NOT (e.j ->> 'paid')::boolean), 0) AS pend,
             count(*) FILTER (WHERE e.j ->> 'modality' = 'vacaciones') AS vacn
        FROM jsonb_array_elements(v_rows) e(j)
       GROUP BY e.j ->> 'sector'
    ) g
    LEFT JOIN public.billing_sector_rates sr ON sr.organization_id = v_org AND lower(btrim(sr.sector)) = lower(g.sec);

  -- Comprobantes y pagos de esas cuentas de cobro, en orden.
  SELECT coalesce(jsonb_agg(p.j ORDER BY p.at), '[]'::jsonb) INTO v_pay FROM (
    SELECT bp.submitted_at AS at, jsonb_build_object(
             'kind', 'proof', 'at', bp.submitted_at, 'date', bp.submitted_on,
             'auxiliarProfileId', bp.auxiliar_profile_id, 'name', pr.full_name, 'reference', ab.reference,
             'periodStart', s.period_start, 'viaLabel', bp.via_label, 'amountCOP', bp.declared_amount_cop,
             'status', bp.status, 'rejectReason', bp.reject_reason,
             'reviewedAt', bp.reviewed_at, 'by', rvw.full_name, 'note', NULL::text) AS j
      FROM public.billing_proofs bp
      JOIN public.billing_statements s ON s.id = bp.statement_id
      JOIN public.auxiliar_profiles ap ON ap.id = bp.auxiliar_profile_id
      JOIN public.profiles pr ON pr.id = ap.profile_id
      LEFT JOIN public.auxiliar_billing ab ON ab.auxiliar_profile_id = bp.auxiliar_profile_id
      LEFT JOIN public.profiles rvw ON rvw.id = bp.reviewed_by
     WHERE s.organization_id = v_org AND s.period_start BETWEEN v_from AND v_to
    UNION ALL
    SELECT py.created_at, jsonb_build_object(
             'kind', 'payment', 'at', py.created_at, 'date', py.paid_on,
             'auxiliarProfileId', py.auxiliar_profile_id, 'name', pr.full_name, 'reference', ab.reference,
             'periodStart', s.period_start, 'viaLabel', py.via_label, 'amountCOP', py.amount_cop,
             'status', py.source, 'rejectReason', NULL::text,
             'reviewedAt', py.created_at, 'by', rec.full_name, 'note', py.note, 'automatic', py.automatic)
      FROM public.billing_payments py
      JOIN public.billing_statements s ON s.id = py.statement_id
      JOIN public.auxiliar_profiles ap ON ap.id = py.auxiliar_profile_id
      JOIN public.profiles pr ON pr.id = ap.profile_id
      LEFT JOIN public.auxiliar_billing ab ON ab.auxiliar_profile_id = py.auxiliar_profile_id
      LEFT JOIN public.profiles rec ON rec.id = py.recorded_by
     WHERE s.organization_id = v_org AND s.period_start BETWEEN v_from AND v_to
  ) p;

  -- Cuentas activas que no tienen cobro ese mes (y por qué puede ser).
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'auxiliarProfileId', ap.id, 'name', pr.full_name, 'reference', ab.reference,
           'sector', rt.sector_name, 'effectiveAmountCOP', rt.monthly, 'cutDay', ab.cut_day,
           'noValue', rt.monthly IS NULL AND ab.amount_next_cop IS NULL,
           'startsOn', ab.starts_on,
           'cutThisMonth', public.billing_cut_date(extract(year FROM v_from)::int, extract(month FROM v_from)::int, ab.cut_day),
           'cutPending', public.billing_cut_date(extract(year FROM v_from)::int, extract(month FROM v_from)::int, ab.cut_day) > v_today)
           ORDER BY pr.full_name), '[]'::jsonb)
    INTO v_missing
    FROM public.auxiliar_billing ab
    JOIN public.auxiliar_profiles ap ON ap.id = ab.auxiliar_profile_id
    JOIN public.profiles pr ON pr.id = ap.profile_id
    LEFT JOIN LATERAL public.billing_rate_of(ap.id) rt ON true
   WHERE ab.organization_id = v_org AND ab.active AND pr.deleted_at IS NULL
     AND ab.starts_on <= v_to
     AND NOT EXISTS (SELECT 1 FROM public.billing_statements x
                      WHERE x.auxiliar_profile_id = ab.auxiliar_profile_id AND x.period_start BETWEEN v_from AND v_to);

  SELECT count(*) INTO v_noacc
    FROM public.auxiliar_profiles ap
    JOIN public.profiles pr ON pr.id = ap.profile_id
   WHERE pr.organization_id = v_org AND pr.deleted_at IS NULL AND pr.role = 'auxiliar'
     AND NOT EXISTS (SELECT 1 FROM public.auxiliar_billing b WHERE b.auxiliar_profile_id = ap.id);

  -- Cuentas activas SIN VALOR (ni propio ni del sector): no se les abre cobro.
  SELECT count(*) INTO v_noval
    FROM public.auxiliar_billing ab
    JOIN public.auxiliar_profiles ap ON ap.id = ab.auxiliar_profile_id
    JOIN public.profiles pr ON pr.id = ap.profile_id
    LEFT JOIN LATERAL public.billing_rate_of(ap.id) rt ON true
   WHERE ab.organization_id = v_org AND ab.active AND pr.deleted_at IS NULL
     AND rt.monthly IS NULL AND ab.amount_next_cop IS NULL;

  RETURN jsonb_build_object(
    'month',            v_from,
    'monthEnd',         v_to,
    'today',            v_today,
    'organizationName', v_orgname,
    'totals',           v_tot,
    'bySector',         v_sec,
    'rows',             v_rows,
    'payments',         v_pay,
    'withoutStatement', v_missing,
    'withoutAccount',   v_noacc,
    'withoutValue',     v_noval);
END;
$$;

REVOKE ALL ON FUNCTION public.billing_balance_json(uuid, date) FROM PUBLIC, anon, authenticated;

-- El jefe: como siempre (0094/0103). -- 0195: el cuerpo vive en billing_balance_json.
CREATE OR REPLACE FUNCTION public.admin_billing_balance(p_month date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.current_user_org();
BEGIN
  PERFORM public.billing_assert_admin_of(v_org);
  RETURN public.billing_balance_json(v_org, p_month);   -- 0195
END;
$$;
REVOKE ALL ON FUNCTION public.admin_billing_balance(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_billing_balance(date) TO authenticated;

-- ── 2. Finanzas: el mismo balance, de su organización ────────────────────────
-- payout_actor (0188) exige la cuenta activa y uno de estos perfiles; a cualquier
-- otro (conductor, tripulante, cuenta suspendida) le responde «No tienes permiso».
CREATE OR REPLACE FUNCTION public.finanzas_billing_balance(p_month date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me public.profiles := public.payout_actor(ARRAY['admin', 'finanzas']);
BEGIN
  RETURN public.billing_balance_json(me.organization_id, p_month);
END;
$$;
REVOKE ALL ON FUNCTION public.finanzas_billing_balance(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finanzas_billing_balance(date) TO authenticated;

-- ── 3. Los comprobantes (la tabla): finanzas lee los de su organización ──────
-- payout_reader_org() (0188) = la organización de quien llama SOLO si es jefe o
-- finanzas con la cuenta activa; NULL para cualquier otro, y con NULL no pasa
-- ninguna fila. El jefe ya los leía (p_billing_proofs_select_admin): para él no
-- cambia nada. Sigue sin haber INSERT/UPDATE/DELETE directos para nadie (0090).
DROP POLICY IF EXISTS p_billing_proofs_select_finanzas ON public.billing_proofs;
CREATE POLICY p_billing_proofs_select_finanzas ON public.billing_proofs FOR SELECT TO authenticated
  USING (organization_id = (SELECT public.payout_reader_org()));

-- ── 4. Los archivos: finanzas abre los de su organización ────────────────────
-- Ruta: {org}/{profile del tripulante}/{cuenta}/{archivo} (0090). Solo SELECT:
-- es lo que pide el enlace firmado. Subir sigue siendo del tripulante (0090) y
-- del jefe (0115); nadie reemplaza ni borra desde la app.
DROP POLICY IF EXISTS p_payment_proofs_select_finanzas ON storage.objects;
CREATE POLICY p_payment_proofs_select_finanzas ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'payment-proofs'
    AND (storage.foldername(name))[1] = (SELECT public.payout_reader_org())::text);

NOTIFY pgrst, 'reload schema';

COMMIT;
