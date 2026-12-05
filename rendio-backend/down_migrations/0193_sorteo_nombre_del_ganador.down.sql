-- Down de 0193: vuelve el raffle_state() de 0189 (sin el nombre del ganador).
BEGIN;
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
COMMENT ON FUNCTION public.raffle_state() IS NULL;
COMMIT;
