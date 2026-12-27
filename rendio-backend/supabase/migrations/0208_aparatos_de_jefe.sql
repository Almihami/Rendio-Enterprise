-- 0208 · UNA CUENTA DE JEFE O DE FINANZAS SOLO FUNCIONA EN LOS APARATOS APROBADOS (27-dic-2026)
--
-- Harold: «cuando ingrese desde el cel de él o del pc, que no pueda». La clave de un jefe la conocía más gente y
-- la conexión (IP) no sirve para reconocer un aparato: cambia al apagar el wifi y la comparten muchos.
--
--   · Cada navegador guarda una llave propia (al azar). Al entrar con una cuenta de jefe o de finanzas se anota aquí (solo su huella).
--   · Con el candado encendido, una de esas sesiones en un aparato sin aprobar NO es nadie para la base: current_user_role()
--     y current_user_org() contestan nada, y con eso se cierran todas las reglas y funciones. Tampoco lee su propio perfil,
--     que es lo que miran create-driver y create-auxiliary.
--   · Aprueba UNA persona (jefe_aparatos_ajuste.aprueba), desde un aparato suyo ya aprobado. Le suena un aviso.
--   · El número de sesión va firmado por Supabase: no se puede inventar.
--
-- Nace APAGADO: sin fila en jefe_aparatos_ajuste, o con encendido = false, todo sigue exactamente igual.
-- No toca conductores ni tripulantes.
BEGIN;

CREATE TABLE IF NOT EXISTS public.jefe_aparatos_ajuste (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  encendido       boolean NOT NULL DEFAULT false,
  aprueba         uuid NOT NULL REFERENCES public.profiles(id),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.jefe_aparatos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  profile_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  llave_hash      text NOT NULL,
  nombre          text NOT NULL,
  codigo          text NOT NULL,
  estado          text NOT NULL DEFAULT 'espera' CHECK (estado IN ('espera', 'aprobado', 'negado')),
  avisado_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  visto_at        timestamptz NOT NULL DEFAULT now(),
  decidido_at     timestamptz,
  decidido_by     uuid REFERENCES public.profiles(id),
  UNIQUE (profile_id, llave_hash)
);
-- Qué sesión está abierta en qué aparato.
CREATE TABLE IF NOT EXISTS public.jefe_aparato_sesiones (
  session_id text PRIMARY KEY,
  aparato_id uuid NOT NULL REFERENCES public.jefe_aparatos(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jefe_aparato_sesiones_aparato ON public.jefe_aparato_sesiones (aparato_id);
ALTER TABLE public.jefe_aparatos_ajuste  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jefe_aparatos         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jefe_aparato_sesiones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jefe_aparatos_ajuste, public.jefe_aparatos, public.jefe_aparato_sesiones FROM PUBLIC, anon, authenticated;

-- Los avisos de jefe solo suenan en aparatos aprobados: cada suscripción queda amarrada al aparato que la hizo.
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS aparato_id uuid REFERENCES public.jefe_aparatos(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS push_subscriptions_aparato ON public.push_subscriptions (aparato_id) WHERE aparato_id IS NOT NULL;
CREATE OR REPLACE FUNCTION public.tg_push_aparato()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.aparato_id := (SELECT s.aparato_id FROM public.jefe_aparato_sesiones s WHERE s.session_id = auth.jwt() ->> 'session_id');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.tg_push_aparato() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tr_push_subscriptions_aparato ON public.push_subscriptions;
CREATE TRIGGER tr_push_subscriptions_aparato BEFORE INSERT OR UPDATE ON public.push_subscriptions FOR EACH ROW EXECUTE FUNCTION public.tg_push_aparato();

-- ¿Esta sesión puede actuar? Solo se le pregunta a las cuentas de jefe y de finanzas. Sin usuario (tareas del servidor), con otro
-- rol o con el candado apagado: sí, como siempre.
CREATE OR REPLACE FUNCTION public.jefe_aparato_ok()
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_uid uuid; v_ok boolean; v_yo text := nullif(current_setting('request.jwt.claims', true), ''); v_ya text;
BEGIN
  -- Las reglas de acceso preguntan esto por cada fila: dentro de un mismo pedido se averigua una sola vez.
  IF v_yo IS NOT NULL THEN
    v_ya := current_setting('rendio.aparato', true);
    IF v_ya = '1' || v_yo THEN RETURN true; ELSIF v_ya = '0' || v_yo THEN RETURN false; END IF;
  END IF;
  v_uid := auth.uid();
  v_ok := v_uid IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.jefe_aparatos_ajuste g JOIN public.profiles p ON p.organization_id = g.organization_id
        WHERE p.id = v_uid AND p.role::text IN ('admin', 'finanzas') AND g.encendido)
    OR EXISTS (
       SELECT 1 FROM public.jefe_aparato_sesiones s JOIN public.jefe_aparatos a ON a.id = s.aparato_id
        WHERE s.session_id = auth.jwt() ->> 'session_id' AND a.profile_id = v_uid AND a.estado = 'aprobado');
  IF v_yo IS NOT NULL THEN PERFORM set_config('rendio.aparato', CASE WHEN v_ok THEN '1' ELSE '0' END || v_yo, true); END IF;
  RETURN v_ok;
END;
$$;
-- La usan las reglas de acceso: tiene que poder llamarla quien pregunta. Solo dice sí o no de uno mismo.
REVOKE ALL ON FUNCTION public.jefe_aparato_ok() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.jefe_aparato_ok() TO authenticated;

-- La app la llama al entrar (y mientras espera). Anota el aparato, le pega la sesión y contesta cómo va.
CREATE OR REPLACE FUNCTION public.jefe_aparato_entrar(p_llave text, p_nombre text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me    public.profiles;
  a     public.jefe_aparatos;
  g     public.jefe_aparatos_ajuste;
  v_ses text := nullif(auth.jwt() ->> 'session_id', '');
  v_nom text := left(coalesce(nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '[^[:alnum:] .·()-]', '', 'g'), ''), 'Aparato'), 60);
  v_h   text;
BEGIN
  SELECT * INTO me FROM public.profiles WHERE id = auth.uid();
  IF me.id IS NULL OR me.role::text NOT IN ('admin', 'finanzas') OR me.deleted_at IS NOT NULL OR me.is_active IS FALSE THEN
    RETURN jsonb_build_object('aplica', false);
  END IF;
  IF v_ses IS NULL OR length(coalesce(p_llave, '')) NOT BETWEEN 32 AND 200 THEN
    RAISE EXCEPTION 'No pudimos reconocer este aparato' USING ERRCODE = '22023';
  END IF;
  v_h := encode(sha256(convert_to(p_llave, 'UTF8')), 'hex');
  SELECT * INTO g FROM public.jefe_aparatos_ajuste WHERE organization_id = me.organization_id;

  SELECT * INTO a FROM public.jefe_aparatos WHERE profile_id = me.id AND llave_hash = v_h;
  IF a.id IS NULL THEN
    -- Una sesión que ya está en un aparato aprobado no pierde el paso porque el navegador haya olvidado la llave.
    SELECT x.* INTO a FROM public.jefe_aparato_sesiones s JOIN public.jefe_aparatos x ON x.id = s.aparato_id
     WHERE s.session_id = v_ses AND x.profile_id = me.id AND x.estado = 'aprobado';
  END IF;
  IF a.id IS NULL THEN
    -- Nadie abre cien aparatos en un día: así tampoco se llena la lista ni el celular de quien aprueba.
    IF (SELECT count(*) FROM public.jefe_aparatos WHERE profile_id = me.id AND estado <> 'aprobado' AND created_at > now() - interval '1 day') >= 15 THEN
      RAISE EXCEPTION 'Demasiados aparatos nuevos hoy con esta cuenta' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.jefe_aparatos (organization_id, profile_id, llave_hash, nombre, codigo)
    VALUES (me.organization_id, me.id, v_h, v_nom, lpad((floor(random() * 10000))::int::text, 4, '0'))
    ON CONFLICT (profile_id, llave_hash) DO UPDATE SET visto_at = now() RETURNING * INTO a;
  ELSIF a.visto_at < now() - interval '1 minute' OR a.nombre <> v_nom THEN
    UPDATE public.jefe_aparatos SET visto_at = now(), nombre = CASE WHEN estado = 'aprobado' THEN v_nom ELSE nombre END WHERE id = a.id RETURNING * INTO a;
  END IF;
  INSERT INTO public.jefe_aparato_sesiones (session_id, aparato_id) VALUES (v_ses, a.id)
  ON CONFLICT (session_id) DO UPDATE SET aparato_id = EXCLUDED.aparato_id WHERE jefe_aparato_sesiones.aparato_id <> EXCLUDED.aparato_id;

  IF coalesce(g.encendido, false) AND a.estado = 'espera' AND a.avisado_at IS NULL THEN
    UPDATE public.jefe_aparatos SET avisado_at = now() WHERE id = a.id;
    INSERT INTO public.notification_outbox (profile_id, title, body, url, dedupe_key)
    VALUES (g.aprueba, '🔐 Un aparato nuevo quiere entrar',
            'Cuenta de ' || split_part(btrim(me.full_name), ' ', 1) || ' · ' || a.nombre || ' · código ' || a.codigo || '. Apruébalo solo si sabes quién es.',
            '/#/workers', 'aparato:' || a.id)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN jsonb_build_object('aplica', true, 'exige', coalesce(g.encendido, false), 'estado', a.estado, 'codigo', a.codigo, 'nombre', a.nombre, 'mia', coalesce(g.aprueba = me.id, false),
    'aprueba', (SELECT split_part(btrim(full_name), ' ', 1) FROM public.profiles WHERE id = g.aprueba));
END;
$$;
REVOKE ALL ON FUNCTION public.jefe_aparato_entrar(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.jefe_aparato_entrar(text, text) TO authenticated;

-- ¿Soy yo quien aprueba, y estoy en un aparato que cuenta?
CREATE OR REPLACE FUNCTION public.jefe_aparatos_soy_quien()
RETURNS public.jefe_aparatos_ajuste
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT g.* FROM public.jefe_aparatos_ajuste g JOIN public.profiles p ON p.id = g.aprueba AND p.organization_id = g.organization_id
   WHERE g.aprueba = auth.uid() AND p.role = 'admin' AND p.deleted_at IS NULL AND p.is_active IS NOT FALSE AND public.jefe_aparato_ok();
$$;
REVOKE ALL ON FUNCTION public.jefe_aparatos_soy_quien() FROM PUBLIC, anon, authenticated;

-- La lista de Personal. A quien no aprueba le contesta nada (y la app no la pinta).
CREATE OR REPLACE FUNCTION public.jefe_aparatos_lista()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE g public.jefe_aparatos_ajuste;
BEGIN
  SELECT * INTO g FROM public.jefe_aparatos_soy_quien();
  IF g.organization_id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('encendido', g.encendido, 'yo', auth.uid(), 'aparatos', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', a.id, 'perfil', p.id, 'rol', p.role, 'cuenta', p.full_name, 'nombre', a.nombre, 'codigo', a.codigo, 'estado', a.estado, 'desde', a.created_at, 'visto', a.visto_at,
             'este', EXISTS (SELECT 1 FROM public.jefe_aparato_sesiones s WHERE s.aparato_id = a.id AND s.session_id = auth.jwt() ->> 'session_id'))
           ORDER BY (a.estado <> 'espera'), p.full_name, a.visto_at DESC)
      FROM public.jefe_aparatos a JOIN public.profiles p ON p.id = a.profile_id
     WHERE a.organization_id = g.organization_id AND p.role::text IN ('admin', 'finanzas') AND p.deleted_at IS NULL
       AND (a.estado <> 'negado' OR a.decidido_at > now() - interval '30 days')), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.jefe_aparatos_lista() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.jefe_aparatos_lista() TO authenticated;

-- Aprobar, o sacar un aparato. Al sacarlo se le cierran las sesiones que tenga abiertas y deja de recibir avisos.
CREATE OR REPLACE FUNCTION public.jefe_aparato_decidir(p_id uuid, p_aprobar boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE g public.jefe_aparatos_ajuste; a public.jefe_aparatos;
BEGIN
  SELECT * INTO g FROM public.jefe_aparatos_soy_quien();
  IF g.organization_id IS NULL THEN
    RAISE EXCEPTION 'Los aparatos los aprueba otra persona' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO a FROM public.jefe_aparatos WHERE id = p_id AND organization_id = g.organization_id FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'Ese aparato ya no está en la lista' USING ERRCODE = 'P0002'; END IF;
  IF NOT p_aprobar AND EXISTS (SELECT 1 FROM public.jefe_aparato_sesiones WHERE aparato_id = a.id AND session_id = auth.jwt() ->> 'session_id') THEN
    RAISE EXCEPTION 'Es el aparato que estás usando' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.jefe_aparatos SET estado = CASE WHEN p_aprobar THEN 'aprobado' ELSE 'negado' END, decidido_at = now(), decidido_by = auth.uid() WHERE id = a.id;
  IF NOT p_aprobar THEN
    DELETE FROM public.push_subscriptions WHERE aparato_id = a.id;
    DELETE FROM auth.sessions x USING public.jefe_aparato_sesiones s WHERE s.aparato_id = a.id AND x.id::text = s.session_id;
  END IF;
  INSERT INTO public.audit_events (actor_profile_id, event_type, entity_type, entity_id, payload)
  VALUES (auth.uid(), CASE WHEN p_aprobar THEN 'device_approved' ELSE 'device_denied' END, 'profile', a.profile_id, jsonb_build_object('aparato', a.nombre, 'codigo', a.codigo));
END;
$$;
REVOKE ALL ON FUNCTION public.jefe_aparato_decidir(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.jefe_aparato_decidir(uuid, boolean) TO authenticated;

-- ── Lo que ya existía, con el candado ──
CREATE OR REPLACE FUNCTION public.current_user_role()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  claim_role    text;
  fallback_role text;
begin
  claim_role := nullif((auth.jwt() ->> 'role'), '');
  if claim_role is not null and claim_role in ('admin', 'driver', 'auxiliar') then
    return claim_role;
  end if;

  if auth.uid() is null then
    return null;
  end if;

  select role::text into fallback_role
    from public.profiles
   where id = auth.uid()
     and deleted_at is null
     and not (role = 'admin' and is_active is false);

  -- 0208: las cuentas de jefe y de finanzas solo lo son en un aparato aprobado.
  if fallback_role in ('admin', 'finanzas') and not public.jefe_aparato_ok() then
    return null;
  end if;

  return fallback_role;
end;
$function$;

CREATE OR REPLACE FUNCTION public.current_user_org()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  claim_org text;
  fallback_org uuid;
BEGIN
  claim_org := nullif((auth.jwt() ->> 'organization_id'), '');
  IF claim_org IS NOT NULL THEN
    BEGIN
      RETURN claim_org::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      -- el claim no es un UUID válido; cae al fallback
      NULL;
    END;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  -- 0208: hay reglas que solo miran la organización; en un aparato sin aprobar, jefe y finanzas no tienen.
  SELECT organization_id INTO fallback_org
  FROM public.profiles
  WHERE id = auth.uid()
    AND (role::text NOT IN ('admin', 'finanzas') OR public.jefe_aparato_ok());

  RETURN fallback_org;
END;
$function$;

CREATE OR REPLACE FUNCTION public._admin_target(p_target uuid)
 RETURNS profiles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  me public.profiles;
  t  public.profiles;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or me.role <> 'admin' or me.is_active is false or me.deleted_at is not null or not public.jefe_aparato_ok() then
    raise exception 'Solo un administrador activo puede hacer esto' using errcode = '42501';
  end if;
  select * into t from public.profiles where id = p_target;
  if t.id is null or t.organization_id is distinct from me.organization_id then
    raise exception 'Usuario no encontrado' using errcode = 'P0002';
  end if;
  return t;
end;
$function$;

CREATE OR REPLACE FUNCTION public.payout_reader_org()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p.organization_id
    FROM public.profiles p
   WHERE p.id = auth.uid()
     AND p.deleted_at IS NULL
     AND p.is_active IS NOT FALSE
     AND p.role::text IN ('admin', 'finanzas')
     AND public.jefe_aparato_ok();
$function$;

CREATE OR REPLACE FUNCTION public.payout_actor(p_roles text[])
 RETURNS profiles
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  me public.profiles;
BEGIN
  SELECT * INTO me FROM public.profiles WHERE id = auth.uid();
  IF me.id IS NULL OR me.deleted_at IS NOT NULL OR me.is_active IS FALSE
     OR NOT (me.role::text = ANY (p_roles))
     OR (me.role::text IN ('admin', 'finanzas') AND NOT public.jefe_aparato_ok()) THEN
    RAISE EXCEPTION 'No tienes permiso para esto' USING ERRCODE = '42501';
  END IF;
  RETURN me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.push_allowed_recipients(p_profile_ids uuid[])
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_me   uuid := auth.uid();
  v_role text;
  v_org  uuid;
  v_aux  uuid;
  v_drv  uuid;
  v_out  uuid[];
BEGIN
  IF v_me IS NULL OR p_profile_ids IS NULL OR cardinality(p_profile_ids) = 0 THEN
    RETURN '{}';
  END IF;

  -- El rol sale del perfil, no del JWT: un jefe desactivado no manda nada.
  SELECT p.role::text, p.organization_id INTO v_role, v_org
  FROM public.profiles p
  WHERE p.id = v_me AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false;
  IF v_role IS NULL THEN RETURN '{}'; END IF;
  IF v_role IN ('admin', 'finanzas') AND NOT public.jefe_aparato_ok() THEN RETURN '{}'; END IF;  -- 0208

  v_aux := public.current_auxiliar_id();
  v_drv := public.current_driver_id();

  SELECT coalesce(array_agg(DISTINCT t.id), '{}') INTO v_out
  FROM public.profiles t
  WHERE t.id = ANY (p_profile_ids)
    AND t.deleted_at IS NULL
    AND t.organization_id = v_org
    AND (
      v_role = 'admin'
      -- La prueba de «Activar notificaciones».
      OR t.id = v_me
      -- Los jefes: chat sin conductor, Coordinación, desbloqueo de aceite.
      OR (t.role = 'admin' AND t.is_active IS DISTINCT FROM false)
      -- Tripulante → el conductor de su traslado vigente (regla del chat).
      OR (v_aux IS NOT NULL AND EXISTS (
            SELECT 1
            FROM public.reservations r
            JOIN public.route_stops rs       ON rs.reservation_id = r.id
            JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
            JOIN public.driver_profiles dp   ON dp.id = ra.driver_profile_id
            WHERE r.auxiliar_profile_id = v_aux
              AND r.cancelled_at IS NULL
              AND ra.status IN ('planned', 'in_progress')
              AND ra.planned_start_at > now() - interval '24 hours'
              AND dp.profile_id = t.id))
      -- Conductor → los tripulantes de su ruta vigente (regla del chat).
      OR (v_drv IS NOT NULL AND EXISTS (
            SELECT 1
            FROM public.route_assignments ra
            JOIN public.route_stops rs       ON rs.route_assignment_id = ra.id
            JOIN public.reservations r       ON r.id = rs.reservation_id
            JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
            WHERE ra.driver_profile_id = v_drv
              AND ra.status IN ('planned', 'in_progress')
              AND ra.planned_start_at > now() - interval '24 hours'
              AND r.cancelled_at IS NULL
              AND ap.profile_id = t.id))
      -- Conductor ↔ conductor: el cambio de turno que se acaba de proponer o decidir.
      OR (v_drv IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.shift_swaps s
            WHERE ((s.requester_id = v_me AND s.target_id = t.id)
                OR (s.requester_id = t.id AND s.target_id = v_me))
              AND s.updated_at > now() - interval '24 hours'))
    );

  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public.change_my_password(p_current text, p_new text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_hash text;
begin
  if auth.uid() is null then
    raise exception 'Sin sesión' using errcode = '42501';
  end if;
  -- 0208: con la clave robada no se le cambia la clave al jefe desde un aparato sin aprobar.
  if not public.jefe_aparato_ok() then
    raise exception 'Este aparato no está autorizado' using errcode = '42501';
  end if;
  select encrypted_password into v_hash from auth.users where id = auth.uid();
  if v_hash is null or crypt(coalesce(p_current, ''), v_hash) <> v_hash then
    raise exception 'La contraseña actual no coincide' using errcode = '28P01';
  end if;
  if not public._password_ok(p_new) then
    raise exception 'La contraseña nueva debe tener al menos 10 caracteres, con letras y números';
  end if;
  if p_new = p_current then
    raise exception 'La contraseña nueva tiene que ser distinta de la actual';
  end if;
  update auth.users
     set encrypted_password = crypt(p_new, gen_salt('bf', 10)), updated_at = now()
   where id = auth.uid();
  update public.profiles set must_change_password = false where id = auth.uid();
  insert into public.audit_events (actor_profile_id, event_type, entity_type, entity_id, payload)
  values (auth.uid(), 'password_changed', 'profile', auth.uid(), null);
end;
$function$;

-- El perfil propio: en un aparato sin aprobar tampoco se lee (create-driver y create-auxiliary preguntan aquí).
ALTER POLICY p_profiles_select_self ON public.profiles USING (id = auth.uid() AND (role::text NOT IN ('admin', 'finanzas') OR public.jefe_aparato_ok()));
ALTER POLICY p_profiles_update_self ON public.profiles USING (id = auth.uid() AND (role::text NOT IN ('admin', 'finanzas') OR public.jefe_aparato_ok())) WITH CHECK (id = auth.uid());

-- Y los avisos: un aparato sin aprobar no se puede apuntar a recibirlos, ni verlos, ni apagárselos al jefe.
ALTER POLICY p_push_subscriptions_select ON public.push_subscriptions USING ((profile_id = auth.uid() AND public.jefe_aparato_ok()) OR public.current_user_role() = 'admin');
ALTER POLICY p_push_subscriptions_delete_self ON public.push_subscriptions USING (profile_id = auth.uid() AND public.jefe_aparato_ok());
ALTER POLICY p_push_subscriptions_insert_self ON public.push_subscriptions WITH CHECK (profile_id = auth.uid() AND public.jefe_aparato_ok());
ALTER POLICY p_push_subscriptions_update_self ON public.push_subscriptions USING (profile_id = auth.uid()) WITH CHECK (profile_id = auth.uid() AND public.jefe_aparato_ok());

-- El horario de los conductores lo lee cualquier cuenta; un jefe en un aparato sin aprobar, no. (Una sola pregunta por lectura.)
ALTER POLICY p_weekly_schedules_select_all ON public.weekly_schedules USING ((SELECT public.jefe_aparato_ok()));

-- Encender o apagar. No se llama desde la app: solo desde el servidor. No deja encender si quien aprueba no tiene
-- ningún aparato aprobado (se quedaría por fuera). Al encender se quitan los avisos de esas cuentas en aparatos sin aprobar.
CREATE OR REPLACE FUNCTION public.jefe_aparatos_encender(p_org uuid, p_si boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE g public.jefe_aparatos_ajuste; n int := 0;
BEGIN
  SELECT * INTO g FROM public.jefe_aparatos_ajuste WHERE organization_id = p_org FOR UPDATE;
  IF g.organization_id IS NULL THEN RAISE EXCEPTION 'Falta decir quién aprueba'; END IF;
  IF p_si AND NOT EXISTS (SELECT 1 FROM public.jefe_aparatos WHERE profile_id = g.aprueba AND estado = 'aprobado') THEN
    RAISE EXCEPTION 'Quien aprueba no tiene ningún aparato aprobado: se quedaría por fuera';
  END IF;
  UPDATE public.jefe_aparatos_ajuste SET encendido = p_si, updated_at = now() WHERE organization_id = p_org;
  IF p_si THEN
    DELETE FROM public.push_subscriptions s USING public.profiles p
     WHERE p.id = s.profile_id AND p.organization_id = p_org AND p.role::text IN ('admin', 'finanzas')
       AND NOT EXISTS (SELECT 1 FROM public.jefe_aparatos a WHERE a.id = s.aparato_id AND a.profile_id = p.id AND a.estado = 'aprobado');
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  RETURN jsonb_build_object('encendido', p_si, 'avisos_quitados', n);
END;
$$;
REVOKE ALL ON FUNCTION public.jefe_aparatos_encender(uuid, boolean) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
