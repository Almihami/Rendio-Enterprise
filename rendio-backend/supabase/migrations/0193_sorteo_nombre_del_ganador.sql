-- 0193 · Sorteo de Navidad: el nombre del ganador a la vista de todos (4-dic-2026).
--
-- Pedido del jefe (nota de voz, 4-dic 8:23 p. m.): «lo del letrero infinito… "Harold Peña ganó
-- con el 14"… y que apenas abran la aplicación les salga a cada uno de los tripulantes que ya hay
-- un ganador… con el nombre completo de la persona que ganó». Harold: «sí, en local».
--
-- Hasta aquí (0189) raffle_state() NO decía quién ganó: solo qué números seguían vivos y si YO
-- gané. Ahora cada número ganado trae también el nombre completo del ganador y cuándo ganó, para
-- que la app pinte el letrero que corre en la franja y el mensaje «Ya hay ganador».
--
-- Lo demás de 0189 sigue igual: el día en que sale cada número NO se manda (sigue sin anunciarse),
-- el traslado que lleva el número tampoco, y el sector de cobro del ganador sigue siendo solo para
-- los jefes. Los avisos al teléfono (raffle_award) no cambian.
--
-- Deshacer: down_migrations/0193_sorteo_nombre_del_ganador.down.sql (vuelve el raffle_state de 0189).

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
    -- 0193: con ganador, su nombre completo y cuándo ganó. Sin ganador, nada más que el número.
    'codes', (SELECT jsonb_agg(
                       jsonb_build_object('code', p.code, 'won', p.winner_profile_id IS NOT NULL)
                       || CASE WHEN p.winner_profile_id IS NULL THEN '{}'::jsonb
                               ELSE jsonb_build_object(
                                      'name', nullif(btrim(coalesce(w.full_name, '')), ''),
                                      'won_at', p.won_at) END
                       ORDER BY p.position, p.code)
              FROM public.raffle_prizes p
              LEFT JOIN public.profiles w ON w.id = p.winner_profile_id
              WHERE p.raffle_id = rf.id),
    'mine', (SELECT jsonb_build_object('code', p.code, 'won_at', p.won_at)
             FROM public.raffle_prizes p
             WHERE p.raffle_id = rf.id AND p.winner_profile_id = v_uid
             ORDER BY p.won_at LIMIT 1)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.raffle_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.raffle_state() TO authenticated;

COMMENT ON FUNCTION public.raffle_state() IS
  '0189/0193: lo que lee el tripulante del sorteo: qué números siguen vivos, si YO gané y, de los ya ganados, el nombre completo del ganador y cuándo (0193). Nunca las fechas de salida ni el traslado que lleva el número.';

COMMIT;
