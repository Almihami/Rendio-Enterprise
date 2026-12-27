-- Devuelve 0208: las cuentas de jefe vuelven a funcionar en cualquier aparato. Borra la lista de aparatos.
BEGIN;
ALTER POLICY p_profiles_select_self ON public.profiles USING (id = auth.uid());
ALTER POLICY p_profiles_update_self ON public.profiles USING (id = auth.uid()) WITH CHECK (id = auth.uid());
ALTER POLICY p_push_subscriptions_insert_self ON public.push_subscriptions WITH CHECK (profile_id = auth.uid());
ALTER POLICY p_push_subscriptions_select ON public.push_subscriptions USING (profile_id = auth.uid() OR public.current_user_role() = 'admin');
ALTER POLICY p_push_subscriptions_delete_self ON public.push_subscriptions USING (profile_id = auth.uid());
ALTER POLICY p_weekly_schedules_select_all ON public.weekly_schedules USING (true);
ALTER POLICY p_push_subscriptions_update_self ON public.push_subscriptions USING (profile_id = auth.uid()) WITH CHECK (profile_id = auth.uid());
DROP TRIGGER IF EXISTS tr_push_subscriptions_aparato ON public.push_subscriptions;
DROP FUNCTION IF EXISTS public.tg_push_aparato();
ALTER TABLE public.push_subscriptions DROP COLUMN IF EXISTS aparato_id;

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

  SELECT organization_id INTO fallback_org
  FROM public.profiles
  WHERE id = auth.uid();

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
  if me.id is null or me.role <> 'admin' or me.is_active is false or me.deleted_at is not null then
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
     AND p.role::text IN ('admin', 'finanzas');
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
     OR NOT (me.role::text = ANY (p_roles)) THEN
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

DROP FUNCTION IF EXISTS public.jefe_aparatos_encender(uuid, boolean);
DROP FUNCTION IF EXISTS public.jefe_aparato_decidir(uuid, boolean);
DROP FUNCTION IF EXISTS public.jefe_aparatos_lista();
DROP FUNCTION IF EXISTS public.jefe_aparatos_soy_quien();
DROP FUNCTION IF EXISTS public.jefe_aparato_entrar(text, text);
DROP FUNCTION IF EXISTS public.jefe_aparato_ok();
DROP TABLE IF EXISTS public.jefe_aparato_sesiones, public.jefe_aparatos, public.jefe_aparatos_ajuste;
NOTIFY pgrst, 'reload schema';
COMMIT;
