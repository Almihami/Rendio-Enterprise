-- =============================================================================
-- 0188 · Caja: pedir un pago, pagarlo y dejar el comprobante
-- =============================================================================
-- 29-nov-2026. Harold: «ellos desde un WhatsApp suben todos los movimientos que
-- hace la empresa; normalmente Julián dice: "delegada X persona, pagar a Félix",
-- y adjunta la cuenta o el número y el valor, y ya la persona de finanzas, que es quien
-- maneja la cuenta, le paga y comparte el comprobante en el grupo» … «la persona
-- que revisaba todos los movimientos ya no está, por eso mismo es nuestra
-- responsabilidad que todo quede bien centralizado aquí» … «cuando seleccione
-- "otro" debería especificar qué otro».
--
-- LA APP NO MUEVE PLATA. El jefe pide el pago, la persona de finanzas paga desde
-- el banco como siempre y aquí deja el comprobante. Lo que cambia es que el
-- pedido, la cuenta a la que se paga y el comprobante quedan guardados juntos.
--
-- Necesita la 0187 (el perfil `finanzas`) ya aplicada.
--
-- Esto agrega:
--   1. payout_payees — a quién se le paga (un delegado, un taller, un conductor)
--      y a dónde: medio, banco, número, titular y cédula o NIT. Se llena la
--      primera vez y después sale solo.
--   2. payout_requests — cada pago pedido: qué es, a quién, cuánto, quién lo
--      pidió y cuándo; y cuando se paga, quién pagó, cuándo, de qué cuenta y el
--      comprobante. Guarda una FOTO de los datos de pago del momento (`pay_to`):
--      si después cambian la cuenta del taller, el pago viejo sigue diciendo a
--      dónde se consignó.
--      «Otro» no se guarda sin decir qué es (lo cuida un CHECK, no solo la
--      pantalla).
--   3. Funciones del jefe: admin_payout_form, admin_payout_save_payee,
--      admin_payout_request, admin_payout_cancel, admin_payout_delegations_check
--      y admin_set_finanzas.
--   4. Funciones de finanzas y del jefe: payout_overview y payout_mark_paid.
--   5. El bucket privado `payout-proofs` para comprobantes, cotizaciones y la
--      foto de la cuenta.
--
-- LA DELEGADA Y SU VALOR. El valor NO se guarda en `route_assignments`: al
-- volver a Publicar una vuelta que cambió, esa fila se borra y se crea otra
-- (api.js, saveRoutePlanCore), y el valor se iría con ella. Va como un pedido de
-- pago con `source = 'delegation'`, que no depende de la fila de la vuelta.
-- Para que no se quede ninguna delegada sin pedir ni un pedido sin delegada,
-- `admin_payout_delegations_check` compara, por día y por persona, cuántas
-- delegadas hay contra cuántos pagos se pidieron.
--
-- Quién puede qué:
--   · Jefe (admin activo): pide, anula, guarda beneficiarios, ve todo y también
--     puede marcar pagado (por si finanzas no está).
--   · Finanzas (activo): ve los pedidos y los datos de pago, y marca pagado con
--     su comprobante. No pide, no anula y no cambia cuentas.
--   · Conductores y tripulantes: nada.
-- Todo lo que escribe pasa por funciones SECURITY DEFINER que revisan quién
-- llama; las tablas quedan de solo lectura para la sesión.
--
-- Down: down_migrations/0188_caja.down.sql
-- =============================================================================

BEGIN;

-- ── 1. A quién se le paga ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.payout_payees (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name               text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  phone              text,
  pay_method         text CHECK (pay_method IN ('nequi', 'daviplata', 'savings', 'checking', 'cash', 'other')),
  bank               text,
  account_number     text,
  holder_name        text,
  holder_doc         text,
  account_photo_path text,
  created_by         uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz
);

CREATE INDEX IF NOT EXISTS idx_payout_payees_org
  ON public.payout_payees (organization_id, lower(name)) WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS tr_payout_payees_set_updated_at ON public.payout_payees;
CREATE TRIGGER tr_payout_payees_set_updated_at BEFORE UPDATE ON public.payout_payees
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── 2. Los pagos pedidos ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.payout_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('delegation', 'repair', 'part', 'advance', 'refund', 'other')),
  kind_note       text,
  payee_id        uuid NOT NULL REFERENCES public.payout_payees(id),
  pay_to          jsonb NOT NULL,
  amount_cop      integer NOT NULL CHECK (amount_cop > 0 AND amount_cop <= 200000000),
  vehicle_id      uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  note            text,
  service_date    date,
  due_on          date,
  source          text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'delegation')),
  source_ref      text,
  source_label    text,
  attachment_path text,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled')),
  requested_by    uuid NOT NULL REFERENCES public.profiles(id),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  paid_by         uuid REFERENCES public.profiles(id),
  paid_at         timestamptz,
  paid_on         date,
  paid_from       text,
  proof_path      text,
  payment_batch   uuid,
  cancelled_by    uuid REFERENCES public.profiles(id),
  cancelled_at    timestamptz,
  cancel_reason   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- «Otro» sin decir qué es no se guarda.
  CONSTRAINT payout_requests_otro_dice_que
    CHECK (kind <> 'other' OR length(btrim(coalesce(kind_note, ''))) >= 3),
  -- Un pago marcado como hecho siempre dice quién y cuándo.
  CONSTRAINT payout_requests_pagado_dice_quien
    CHECK (status <> 'paid' OR (paid_by IS NOT NULL AND paid_at IS NOT NULL AND paid_on IS NOT NULL)),
  CONSTRAINT payout_requests_anulado_dice_quien
    CHECK (status <> 'cancelled' OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL)),
  CONSTRAINT payout_requests_delegada_es_delegada
    CHECK (source <> 'delegation' OR kind = 'delegation')
);

-- La misma vuelta delegada no se pide dos veces (las anuladas no cuentan).
CREATE UNIQUE INDEX IF NOT EXISTS uq_payout_requests_source
  ON public.payout_requests (organization_id, source, source_ref)
  WHERE source_ref IS NOT NULL AND status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_payout_requests_org
  ON public.payout_requests (organization_id, status, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_payout_requests_payee
  ON public.payout_requests (payee_id, status);

DROP TRIGGER IF EXISTS tr_payout_requests_set_updated_at ON public.payout_requests;
CREATE TRIGGER tr_payout_requests_set_updated_at BEFORE UPDATE ON public.payout_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── 3. Quién lee ─────────────────────────────────────────────────────────────
-- La organización de quien llama, SOLO si es un jefe o alguien de finanzas con
-- la cuenta activa. NULL para cualquier otro (conductor, tripulante, cuenta
-- suspendida o eliminada), y con NULL ninguna política de abajo deja pasar.
-- Se compara como texto para no depender de en qué orden se crearon los valores
-- del enum.
CREATE OR REPLACE FUNCTION public.payout_reader_org()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.organization_id
    FROM public.profiles p
   WHERE p.id = auth.uid()
     AND p.deleted_at IS NULL
     AND p.is_active IS NOT FALSE
     AND p.role::text IN ('admin', 'finanzas');
$$;
REVOKE ALL ON FUNCTION public.payout_reader_org() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.payout_reader_org() TO authenticated;

ALTER TABLE public.payout_payees   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.payout_payees, public.payout_requests FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.payout_payees, public.payout_requests FROM authenticated;
GRANT SELECT ON public.payout_payees, public.payout_requests TO authenticated;

DROP POLICY IF EXISTS p_payout_payees_select ON public.payout_payees;
CREATE POLICY p_payout_payees_select ON public.payout_payees
  FOR SELECT TO authenticated
  USING (organization_id = public.payout_reader_org());

DROP POLICY IF EXISTS p_payout_requests_select ON public.payout_requests;
CREATE POLICY p_payout_requests_select ON public.payout_requests
  FOR SELECT TO authenticated
  USING (organization_id = public.payout_reader_org());

-- ── 4. Piezas internas ───────────────────────────────────────────────────────
-- Quien llama, si tiene uno de los perfiles pedidos y la cuenta activa.
CREATE OR REPLACE FUNCTION public.payout_actor(p_roles text[])
RETURNS public.profiles
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me public.profiles;
BEGIN
  SELECT * INTO me FROM public.profiles WHERE id = auth.uid();
  IF me.id IS NULL OR me.deleted_at IS NOT NULL OR me.is_active IS FALSE
     OR NOT (me.role::text = ANY (p_roles)) THEN
    RAISE EXCEPTION 'No tienes permiso para esto' USING ERRCODE = '42501';
  END IF;
  RETURN me;
END;
$$;
REVOKE ALL ON FUNCTION public.payout_actor(text[]) FROM public, anon, authenticated;

-- Solo los dígitos de un teléfono (para reconocer a la misma persona aunque lo
-- escriban con espacios o con +57).
CREATE OR REPLACE FUNCTION public.payout_digits(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10);
$$;

CREATE OR REPLACE FUNCTION public.payout_payee_json(p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', y.id, 'name', y.name, 'phone', y.phone, 'pay_method', y.pay_method, 'bank', y.bank,
    'account_number', y.account_number, 'holder_name', y.holder_name, 'holder_doc', y.holder_doc,
    'account_photo_path', y.account_photo_path, 'updated_at', y.updated_at)
  FROM public.payout_payees y
  WHERE y.id = p_id;
$$;
REVOKE ALL ON FUNCTION public.payout_payee_json(uuid) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.payout_request_json(p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'kind', r.kind, 'kind_note', r.kind_note, 'payee_id', r.payee_id, 'pay_to', r.pay_to,
    'amount_cop', r.amount_cop, 'vehicle_id', r.vehicle_id,
    'vehicle', (SELECT jsonb_build_object('plate', v.license_plate, 'code', v.internal_code)
                  FROM public.vehicles v WHERE v.id = r.vehicle_id),
    'note', r.note, 'service_date', r.service_date, 'due_on', r.due_on,
    'source', r.source, 'source_ref', r.source_ref, 'source_label', r.source_label,
    'attachment_path', r.attachment_path, 'status', r.status,
    'requested_by', r.requested_by,
    'requested_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = r.requested_by),
    'requested_at', r.requested_at,
    'paid_by', r.paid_by,
    'paid_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = r.paid_by),
    'paid_at', r.paid_at, 'paid_on', r.paid_on, 'paid_from', r.paid_from, 'proof_path', r.proof_path,
    'payment_batch', r.payment_batch,
    'cancelled_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = r.cancelled_by),
    'cancelled_at', r.cancelled_at, 'cancel_reason', r.cancel_reason)
  FROM public.payout_requests r
  WHERE r.id = p_id;
$$;
REVOKE ALL ON FUNCTION public.payout_request_json(uuid) FROM public, anon, authenticated;

-- ── 5. El jefe: beneficiarios ────────────────────────────────────────────────
-- Guarda (o corrige) a quién se le paga. Reconoce a la misma persona por el id,
-- si no por el teléfono y si no por el nombre, para no llenar la lista de
-- repetidos. Un dato que NO viene en el pedido se deja como estaba: delegar otra
-- vez sin escribir la cuenta no la borra.
CREATE OR REPLACE FUNCTION public.admin_payout_save_payee(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me       public.profiles := public.payout_actor(ARRAY['admin']);
  v_id     uuid;
  v_name   text := btrim(coalesce(p->>'name', ''));
  v_method text := nullif(btrim(coalesce(p->>'pay_method', '')), '');
  v_digits text := public.payout_digits(p->>'phone');
  campo    text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'Faltan los datos de a quién se le paga' USING ERRCODE = '22023';
  END IF;
  IF length(v_name) < 2 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'Escribe el nombre de a quién se le paga' USING ERRCODE = '22023';
  END IF;
  IF v_method IS NOT NULL AND v_method NOT IN ('nequi', 'daviplata', 'savings', 'checking', 'cash', 'other') THEN
    RAISE EXCEPTION 'No conozco esa forma de pago' USING ERRCODE = '22023';
  END IF;
  FOREACH campo IN ARRAY ARRAY['phone', 'bank', 'account_number', 'holder_name', 'holder_doc', 'account_photo_path'] LOOP
    IF length(coalesce(p->>campo, '')) > 200 THEN
      RAISE EXCEPTION 'Uno de los datos es demasiado largo' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF nullif(p->>'id', '') IS NOT NULL THEN
    SELECT y.id INTO v_id FROM public.payout_payees y
     WHERE y.id = (p->>'id')::uuid AND y.organization_id = me.organization_id AND y.deleted_at IS NULL;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Ese beneficiario no existe' USING ERRCODE = 'P0002';
    END IF;
  ELSIF length(v_digits) >= 7 THEN
    SELECT y.id INTO v_id FROM public.payout_payees y
     WHERE y.organization_id = me.organization_id AND y.deleted_at IS NULL
       AND public.payout_digits(y.phone) = v_digits
     ORDER BY y.updated_at DESC LIMIT 1;
  END IF;
  IF v_id IS NULL AND nullif(p->>'id', '') IS NULL THEN
    SELECT y.id INTO v_id FROM public.payout_payees y
     WHERE y.organization_id = me.organization_id AND y.deleted_at IS NULL
       AND lower(btrim(y.name)) = lower(v_name)
       AND (length(v_digits) < 7 OR length(public.payout_digits(y.phone)) < 7)
     ORDER BY y.updated_at DESC LIMIT 1;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.payout_payees (organization_id, name, phone, pay_method, bank, account_number,
                                      holder_name, holder_doc, account_photo_path, created_by)
    VALUES (me.organization_id, v_name, nullif(btrim(coalesce(p->>'phone', '')), ''), v_method,
            nullif(btrim(coalesce(p->>'bank', '')), ''), nullif(btrim(coalesce(p->>'account_number', '')), ''),
            nullif(btrim(coalesce(p->>'holder_name', '')), ''), nullif(btrim(coalesce(p->>'holder_doc', '')), ''),
            nullif(btrim(coalesce(p->>'account_photo_path', '')), ''), me.id)
    RETURNING id INTO v_id;
  ELSE
    -- El nombre solo se cambia cuando se corrige al beneficiario por su id. Si se
    -- le reconoció por el teléfono o por el nombre, se queda como ya estaba
    -- escrito («Félix R.» no pasa a «felix r» porque hoy lo escribieron así).
    UPDATE public.payout_payees y SET
      name               = CASE WHEN nullif(p->>'id', '') IS NOT NULL THEN v_name ELSE y.name END,
      phone              = CASE WHEN p ? 'phone' THEN nullif(btrim(coalesce(p->>'phone', '')), '') ELSE y.phone END,
      pay_method         = CASE WHEN p ? 'pay_method' THEN v_method ELSE y.pay_method END,
      bank               = CASE WHEN p ? 'bank' THEN nullif(btrim(coalesce(p->>'bank', '')), '') ELSE y.bank END,
      account_number     = CASE WHEN p ? 'account_number' THEN nullif(btrim(coalesce(p->>'account_number', '')), '') ELSE y.account_number END,
      holder_name        = CASE WHEN p ? 'holder_name' THEN nullif(btrim(coalesce(p->>'holder_name', '')), '') ELSE y.holder_name END,
      holder_doc         = CASE WHEN p ? 'holder_doc' THEN nullif(btrim(coalesce(p->>'holder_doc', '')), '') ELSE y.holder_doc END,
      account_photo_path = CASE WHEN p ? 'account_photo_path' THEN nullif(btrim(coalesce(p->>'account_photo_path', '')), '') ELSE y.account_photo_path END
    WHERE y.id = v_id;
  END IF;

  RETURN public.payout_payee_json(v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_payout_save_payee(jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_payout_save_payee(jsonb) TO authenticated;

-- Lo que necesita el formulario «Pedir un pago»: la lista de a quién ya se le
-- ha pagado (con su cuenta) y los carros.
CREATE OR REPLACE FUNCTION public.admin_payout_form()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me public.profiles := public.payout_actor(ARRAY['admin']);
BEGIN
  RETURN jsonb_build_object(
    'payees', coalesce((
      SELECT jsonb_agg(public.payout_payee_json(y.id) ORDER BY lower(y.name))
        FROM public.payout_payees y
       WHERE y.organization_id = me.organization_id AND y.deleted_at IS NULL), '[]'::jsonb),
    'vehicles', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'plate', v.license_plate, 'code', v.internal_code)
                       ORDER BY v.internal_code)
        FROM public.vehicles v
       WHERE v.organization_id = me.organization_id AND v.deleted_at IS NULL), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_payout_form() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_payout_form() TO authenticated;

-- ── 6. El jefe: pedir y anular ───────────────────────────────────────────────
-- Pide un pago. Si viene `payee` (un objeto), primero guarda al beneficiario con
-- la función de arriba; si no, usa `payee_id`.
-- Con `source_ref` (la vuelta delegada) es REPETIBLE: si ya hay un pedido
-- pendiente de esa misma vuelta lo actualiza en vez de crear otro, y si ya se
-- pagó no deja pedirlo de nuevo.
CREATE OR REPLACE FUNCTION public.admin_payout_request(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me        public.profiles := public.payout_actor(ARRAY['admin']);
  v_kind    text := coalesce(p->>'kind', '');
  v_note    text := nullif(btrim(coalesce(p->>'kind_note', '')), '');
  v_amount  integer;
  v_payee   uuid;
  v_pay_to  jsonb;
  v_vehicle uuid;
  v_source  text := coalesce(nullif(p->>'source', ''), 'manual');
  v_ref     text := nullif(btrim(coalesce(p->>'source_ref', '')), '');
  v_id      uuid;
  v_status  text;
  v_nuevo   boolean := true;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'Faltan los datos del pago' USING ERRCODE = '22023';
  END IF;
  IF v_kind NOT IN ('delegation', 'repair', 'part', 'advance', 'refund', 'other') THEN
    RAISE EXCEPTION 'Elige qué es el pago' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'other' AND length(coalesce(v_note, '')) < 3 THEN
    RAISE EXCEPTION 'Escribe qué es el pago: «Otro» no se puede dejar solo' USING ERRCODE = '22023';
  END IF;
  IF v_source NOT IN ('manual', 'delegation') OR (v_source = 'delegation' AND v_kind <> 'delegation') THEN
    RAISE EXCEPTION 'El origen del pago no es válido' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p->>'amount_cop', '') !~ '^[0-9]{1,9}$' THEN
    RAISE EXCEPTION 'Escribe el valor del pago' USING ERRCODE = '22023';
  END IF;
  v_amount := (p->>'amount_cop')::integer;
  IF v_amount <= 0 OR v_amount > 200000000 THEN
    RAISE EXCEPTION 'El valor del pago no es válido' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(p->>'note', '')) > 500 OR length(coalesce(v_note, '')) > 200
     OR length(coalesce(p->>'source_label', '')) > 200 OR length(coalesce(v_ref, '')) > 200
     OR length(coalesce(p->>'attachment_path', '')) > 300 THEN
    RAISE EXCEPTION 'Uno de los textos es demasiado largo' USING ERRCODE = '22023';
  END IF;

  IF p ? 'payee' AND jsonb_typeof(p->'payee') = 'object' THEN
    v_payee := (public.admin_payout_save_payee(p->'payee')->>'id')::uuid;
  ELSIF nullif(p->>'payee_id', '') IS NOT NULL THEN
    SELECT y.id INTO v_payee FROM public.payout_payees y
     WHERE y.id = (p->>'payee_id')::uuid AND y.organization_id = me.organization_id AND y.deleted_at IS NULL;
  END IF;
  IF v_payee IS NULL THEN
    RAISE EXCEPTION 'Di a quién se le paga' USING ERRCODE = '22023';
  END IF;
  v_pay_to := public.payout_payee_json(v_payee) - 'id' - 'updated_at';

  IF nullif(p->>'vehicle_id', '') IS NOT NULL THEN
    SELECT v.id INTO v_vehicle FROM public.vehicles v
     WHERE v.id = (p->>'vehicle_id')::uuid AND v.organization_id = me.organization_id;
    IF v_vehicle IS NULL THEN
      RAISE EXCEPTION 'Ese carro no existe' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF v_ref IS NOT NULL THEN
    SELECT r.id, r.status INTO v_id, v_status FROM public.payout_requests r
     WHERE r.organization_id = me.organization_id AND r.source = v_source AND r.source_ref = v_ref
       AND r.status <> 'cancelled'
     FOR UPDATE;
    IF v_id IS NOT NULL AND v_status = 'paid' THEN
      RAISE EXCEPTION 'Ese pago ya se hizo: no se puede pedir otra vez' USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_id IS NOT NULL THEN
    v_nuevo := false;
    UPDATE public.payout_requests r SET
      kind_note = v_note, payee_id = v_payee, pay_to = v_pay_to, amount_cop = v_amount, vehicle_id = v_vehicle,
      note = nullif(btrim(coalesce(p->>'note', '')), ''),
      service_date = nullif(p->>'service_date', '')::date,
      due_on = nullif(p->>'due_on', '')::date,
      source_label = nullif(btrim(coalesce(p->>'source_label', '')), ''),
      attachment_path = coalesce(nullif(btrim(coalesce(p->>'attachment_path', '')), ''), r.attachment_path)
    WHERE r.id = v_id;
  ELSE
    INSERT INTO public.payout_requests (organization_id, kind, kind_note, payee_id, pay_to, amount_cop, vehicle_id,
                                        note, service_date, due_on, source, source_ref, source_label,
                                        attachment_path, requested_by)
    VALUES (me.organization_id, v_kind, v_note, v_payee, v_pay_to, v_amount, v_vehicle,
            nullif(btrim(coalesce(p->>'note', '')), ''), nullif(p->>'service_date', '')::date,
            nullif(p->>'due_on', '')::date, v_source, v_ref,
            nullif(btrim(coalesce(p->>'source_label', '')), ''),
            nullif(btrim(coalesce(p->>'attachment_path', '')), ''), me.id)
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.audit_events (actor_profile_id, event_type, entity_type, entity_id, payload)
  VALUES (me.id, CASE WHEN v_nuevo THEN 'payout_requested' ELSE 'payout_request_changed' END,
          'payout_request', v_id, jsonb_build_object('kind', v_kind, 'amount_cop', v_amount, 'payee_id', v_payee));

  RETURN public.payout_request_json(v_id) || jsonb_build_object('created', v_nuevo);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_payout_request(jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_payout_request(jsonb) TO authenticated;

-- Anula un pago pedido que todavía no se ha hecho. No borra nada: queda en la
-- lista de anulados con quién lo anuló y por qué.
CREATE OR REPLACE FUNCTION public.admin_payout_cancel(p_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me       public.profiles := public.payout_actor(ARRAY['admin']);
  v_status text;
BEGIN
  SELECT r.status INTO v_status FROM public.payout_requests r
   WHERE r.id = p_id AND r.organization_id = me.organization_id
   FOR UPDATE;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Ese pago no existe' USING ERRCODE = 'P0002';
  END IF;
  IF v_status = 'paid' THEN
    RAISE EXCEPTION 'Ese pago ya se hizo: no se puede anular' USING ERRCODE = '22023';
  END IF;
  IF v_status = 'pending' THEN
    UPDATE public.payout_requests SET
      status = 'cancelled', cancelled_by = me.id, cancelled_at = now(),
      cancel_reason = nullif(left(btrim(coalesce(p_reason, '')), 300), '')
    WHERE id = p_id;
    INSERT INTO public.audit_events (actor_profile_id, event_type, entity_type, entity_id, payload)
    VALUES (me.id, 'payout_cancelled', 'payout_request', p_id,
            jsonb_build_object('reason', nullif(left(btrim(coalesce(p_reason, '')), 300), '')));
  END IF;
  RETURN public.payout_request_json(p_id);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_payout_cancel(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_payout_cancel(uuid, text) TO authenticated;

-- ── 7. Finanzas (y el jefe): ver y marcar pagado ─────────────────────────────
-- Lo pendiente completo, lo pagado de los últimos 60 días y, solo para el jefe,
-- lo anulado de los últimos 30.
CREATE OR REPLACE FUNCTION public.payout_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me public.profiles := public.payout_actor(ARRAY['admin', 'finanzas']);
BEGIN
  RETURN jsonb_build_object(
    'role', me.role::text,
    'pending', coalesce((
      SELECT jsonb_agg(public.payout_request_json(r.id) ORDER BY r.due_on NULLS LAST, r.requested_at)
        FROM public.payout_requests r
       WHERE r.organization_id = me.organization_id AND r.status = 'pending'), '[]'::jsonb),
    'paid', coalesce((
      SELECT jsonb_agg(public.payout_request_json(r.id) ORDER BY r.paid_at DESC)
        FROM public.payout_requests r
       WHERE r.organization_id = me.organization_id AND r.status = 'paid'
         AND r.paid_at >= now() - interval '60 days'), '[]'::jsonb),
    'cancelled', CASE WHEN me.role::text = 'admin' THEN coalesce((
      SELECT jsonb_agg(public.payout_request_json(r.id) ORDER BY r.cancelled_at DESC)
        FROM public.payout_requests r
       WHERE r.organization_id = me.organization_id AND r.status = 'cancelled'
         AND r.cancelled_at >= now() - interval '30 days'), '[]'::jsonb) ELSE '[]'::jsonb END);
END;
$$;
REVOKE ALL ON FUNCTION public.payout_overview() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.payout_overview() TO authenticated;

-- Marca uno o varios pagos como hechos con UN comprobante (las seis delegadas
-- de la semana de la misma persona se pagan en una sola transferencia).
-- El comprobante es obligatorio y tiene que existir ya en el bucket; la única
-- excepción es `p_cash` (se pagó en efectivo y no hay comprobante).
CREATE OR REPLACE FUNCTION public.payout_mark_paid(
  p_ids uuid[], p_proof_path text, p_paid_from text, p_paid_on date, p_cash boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me      public.profiles := public.payout_actor(ARRAY['admin', 'finanzas']);
  v_ids   uuid[];
  v_n     integer;
  v_path  text := nullif(btrim(coalesce(p_proof_path, '')), '');
  v_tz    text;
  v_hoy   date;
  v_dia   date;
  v_batch uuid := gen_random_uuid();
BEGIN
  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(coalesce(p_ids, ARRAY[]::uuid[])) AS x WHERE x IS NOT NULL;
  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Elige qué pago vas a marcar' USING ERRCODE = '22023';
  END IF;
  IF array_length(v_ids, 1) > 100 THEN
    RAISE EXCEPTION 'Son demasiados pagos a la vez' USING ERRCODE = '22023';
  END IF;

  IF coalesce(p_cash, false) IS NOT TRUE THEN
    IF v_path IS NULL THEN
      RAISE EXCEPTION 'Adjunta el comprobante del pago' USING ERRCODE = '22023';
    END IF;
    IF split_part(v_path, '/', 1) <> me.organization_id::text
       OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'payout-proofs' AND o.name = v_path) THEN
      RAISE EXCEPTION 'No encontré el comprobante: vuelve a adjuntarlo' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT coalesce(o.timezone, 'America/Bogota') INTO v_tz FROM public.organizations o WHERE o.id = me.organization_id;
  v_hoy := (now() AT TIME ZONE coalesce(v_tz, 'America/Bogota'))::date;
  v_dia := coalesce(p_paid_on, v_hoy);
  IF v_dia > v_hoy OR v_dia < v_hoy - 45 THEN
    RAISE EXCEPTION 'La fecha del pago no es válida' USING ERRCODE = '22023';
  END IF;

  -- Candado sobre los pedidos: si dos personas marcan el mismo pago a la vez,
  -- la segunda espera y ya no lo encuentra pendiente.
  PERFORM 1 FROM public.payout_requests r
   WHERE r.id = ANY (v_ids) AND r.organization_id = me.organization_id
   FOR UPDATE;
  SELECT count(*) INTO v_n FROM public.payout_requests r
   WHERE r.id = ANY (v_ids) AND r.organization_id = me.organization_id AND r.status = 'pending';
  IF v_n <> array_length(v_ids, 1) THEN
    RAISE EXCEPTION 'Alguno de esos pagos ya no está pendiente: actualiza la lista' USING ERRCODE = '22023';
  END IF;

  UPDATE public.payout_requests SET
    status = 'paid', paid_by = me.id, paid_at = now(), paid_on = v_dia,
    paid_from = nullif(left(btrim(coalesce(p_paid_from, '')), 120), ''),
    proof_path = v_path, payment_batch = v_batch
  WHERE id = ANY (v_ids);

  INSERT INTO public.audit_events (actor_profile_id, event_type, entity_type, entity_id, payload)
  SELECT me.id, 'payout_paid', 'payout_request', x,
         jsonb_build_object('batch', v_batch, 'cash', coalesce(p_cash, false), 'paid_on', v_dia)
    FROM unnest(v_ids) AS x;

  RETURN jsonb_build_object('paid', v_n, 'batch', v_batch, 'paid_on', v_dia);
END;
$$;
REVOKE ALL ON FUNCTION public.payout_mark_paid(uuid[], text, text, date, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.payout_mark_paid(uuid[], text, text, date, boolean) TO authenticated;

-- ── 8. El control de las delegadas ───────────────────────────────────────────
-- Por día y por persona: cuántas vueltas se delegaron y cuántos pagos de
-- delegada se pidieron. Devuelve SOLO lo que no cuadra:
--   delegadas > pedidos → falta ponerle valor a alguna;
--   pedidos > delegadas → se pidió un pago de una delegada que ya no está.
-- A la persona se le reconoce por el teléfono y, si no hay, por el nombre.
CREATE OR REPLACE FUNCTION public.admin_payout_delegations_check(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me   public.profiles := public.payout_actor(ARRAY['admin']);
  v_tz text;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 92 THEN
    RAISE EXCEPTION 'El rango de fechas no es válido' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(o.timezone, 'America/Bogota') INTO v_tz FROM public.organizations o WHERE o.id = me.organization_id;
  v_tz := coalesce(v_tz, 'America/Bogota');

  RETURN coalesce((
    WITH d AS (
      SELECT x.day,
             CASE WHEN length(x.digits) >= 7 THEN 't:' || x.digits ELSE 'n:' || x.nm END AS who,
             max(x.name) AS name, max(x.phone) AS phone, count(*)::int AS n
        FROM (
          SELECT coalesce(ra.manual_day, (ra.planned_start_at AT TIME ZONE v_tz)::date,
                          (ra.delegated_at AT TIME ZONE v_tz)::date) AS day,
                 public.payout_digits(ra.delegate_phone) AS digits,
                 lower(btrim(coalesce(ra.delegate_name, ''))) AS nm,
                 ra.delegate_name AS name, ra.delegate_phone AS phone
            FROM public.route_assignments ra
           WHERE ra.organization_id = me.organization_id AND ra.delegated_at IS NOT NULL
        ) x
       WHERE x.day BETWEEN p_from AND p_to
       GROUP BY 1, 2
    ), q AS (
      SELECT r.service_date AS day,
             CASE WHEN length(public.payout_digits(r.pay_to->>'phone')) >= 7
                  THEN 't:' || public.payout_digits(r.pay_to->>'phone')
                  ELSE 'n:' || lower(btrim(coalesce(r.pay_to->>'name', ''))) END AS who,
             max(r.pay_to->>'name') AS name, max(r.pay_to->>'phone') AS phone, count(*)::int AS n
        FROM public.payout_requests r
       WHERE r.organization_id = me.organization_id AND r.source = 'delegation' AND r.status <> 'cancelled'
         AND r.service_date BETWEEN p_from AND p_to
       GROUP BY 1, 2
    )
    SELECT jsonb_agg(jsonb_build_object(
             'day', coalesce(d.day, q.day), 'name', coalesce(d.name, q.name), 'phone', coalesce(d.phone, q.phone),
             'delegated', coalesce(d.n, 0), 'requested', coalesce(q.n, 0))
           ORDER BY coalesce(d.day, q.day) DESC, coalesce(d.name, q.name))
      FROM d FULL JOIN q ON q.day = d.day AND q.who = d.who
     WHERE coalesce(d.n, 0) <> coalesce(q.n, 0)), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_payout_delegations_check(date, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_payout_delegations_check(date, date) TO authenticated;

-- ── 9. La cuenta de finanzas ─────────────────────────────────────────────────
-- Las cuentas las crea la función Edge `create-driver`, que siempre las deja
-- como conductor. Para no tocar esa función, la cuenta de finanzas nace como
-- conductor y aquí se convierte: deja de ser conductor (se le quita su ficha) y
-- pasa a `finanzas`. Solo sirve para una cuenta de conductor SIN historia (sin
-- turnos ni rutas): si ya trabajó como conductor, se crea una cuenta nueva.
-- `admin_set_role` (0081) queda como está: sigue cambiando solo entre conductor
-- y administrador.
CREATE OR REPLACE FUNCTION public.admin_set_finanzas(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  t     public.profiles;
  r     record;
  v_hay boolean;
BEGIN
  t := public._admin_target(p_id);
  IF p_id = auth.uid() THEN
    RAISE EXCEPTION 'No puedes cambiar tu propio rol';
  END IF;
  IF t.role::text = 'finanzas' THEN
    RETURN;
  END IF;
  IF t.role::text <> 'driver' THEN
    RAISE EXCEPTION 'Solo una cuenta de conductor recién creada se puede pasar a Finanzas';
  END IF;
  IF t.is_active IS FALSE OR t.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Reactívalo antes de cambiarle el rol';
  END IF;

  -- NADA de historia se puede perder. Las llaves RESTRICT (turnos, rutas,
  -- tanqueos, inspecciones) frenan solas el borrado de la ficha, pero otras
  -- tablas apuntan a la ficha con CASCADE o SET NULL (ubicaciones, canjes de
  -- recompensas, turnos de apoyo, tramos de ruta…) y ahí el borrado pasaría
  -- callado, llevándose o desligando sus filas. Por eso se revisan TODAS las
  -- tablas que apuntan a la ficha, las de hoy y las que se creen después: con
  -- una sola fila, la cuenta no se convierte.
  FOR r IN
    SELECT c.conrelid::regclass AS tabla, a.attname AS columna, fa.attname AS destino
      FROM pg_constraint c
      JOIN pg_attribute a  ON a.attrelid  = c.conrelid  AND a.attnum  = c.conkey[1]
      JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[1]
     WHERE c.contype = 'f' AND c.confrelid = 'public.driver_profiles'::regclass
       AND array_length(c.conkey, 1) = 1
  LOOP
    EXECUTE format(
      'SELECT EXISTS (SELECT 1 FROM %s x JOIN public.driver_profiles d ON d.%I = x.%I WHERE d.profile_id = $1)',
      r.tabla, r.destino, r.columna) INTO v_hay USING p_id;
    IF v_hay THEN
      RAISE EXCEPTION 'Esa cuenta ya trabajó como conductor: crea una cuenta nueva para Finanzas';
    END IF;
  END LOOP;

  BEGIN
    DELETE FROM public.driver_profiles WHERE profile_id = p_id;
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'Esa cuenta ya trabajó como conductor: crea una cuenta nueva para Finanzas';
  END;

  UPDATE public.profiles SET
    role = 'finanzas'::public.user_role,
    is_coordinator = false, can_coordinate = false, receives_ops_alerts = false
  WHERE id = p_id;
  PERFORM public._revoke_sessions(p_id);

  INSERT INTO public.audit_events (actor_profile_id, event_type, entity_type, entity_id, payload)
  VALUES (auth.uid(), 'role_changed', 'profile', p_id, jsonb_build_object('from', t.role, 'to', 'finanzas'));
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_finanzas(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_finanzas(uuid) TO authenticated;

-- ── 10. Comprobantes: bucket privado ─────────────────────────────────────────
-- Tres carpetas bajo la de la organización: pagos/ (el comprobante), pedidos/
-- (la cotización o factura que adjunta el jefe) y cuentas/ (la foto de la
-- cuenta o del QR). Sube y ve quien puede leer la Caja; nadie reemplaza ni
-- borra desde la app (igual que `payment-proofs`, 0090).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('payout-proofs', 'payout-proofs', false, 10 * 1024 * 1024,
        ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']::text[])
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS p_payout_proofs_insert ON storage.objects;
CREATE POLICY p_payout_proofs_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'payout-proofs'
    AND (storage.foldername(name))[1] = public.payout_reader_org()::text);

DROP POLICY IF EXISTS p_payout_proofs_select ON storage.objects;
CREATE POLICY p_payout_proofs_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'payout-proofs'
    AND (storage.foldername(name))[1] = public.payout_reader_org()::text);

NOTIFY pgrst, 'reload schema';

COMMIT;
