-- =============================================================================
-- 0183 · Encuesta de opinión: una vez por tripulante
-- =============================================================================
-- 28-nov-2026. Harold: «para preguntarles a todos sobre el sistema, debe ser
-- corto: opiniones y problemas, cómo les ha gustado, qué opinan y una cajita de
-- comentarios si ha tenido problemas. Que les salga una vez, y que sea
-- obligatorio contestar, pero opcional la cajita de comentarios» … «y un qué
-- quisiera que implementáramos y por qué».
--
-- Al tripulante le sale una hoja al abrir la app, una sola vez por cuenta:
--   · ¿Cómo te ha parecido el servicio?  → 1 a 5 estrellas (obligatoria)
--   · ¿Has tenido problemas con la app?  → ninguno / algunos / muchos (obligatoria)
--   · ¿Qué te gustaría que implementáramos y por qué?   (opcional)
--   · Si tuviste problemas, cuéntanos                   (opcional)
--
-- Esto agrega:
--   1. opinion_survey_settings — una fila por organización: encendida/apagada y
--      la clave de la encuesta. NACE APAGADA: el jefe la enciende desde su
--      pantalla, y con el mismo interruptor la apaga si hiciera falta.
--   2. opinion_survey_answers — una respuesta por persona y por clave (el
--      UNIQUE es lo que hace «una sola vez»: quien ya respondió no vuelve a verla,
--      ni en otro teléfono).
--   3. Tripulante: aux_survey_status (¿le falta responder?) y aux_survey_submit.
--   4. Jefe: admin_survey_overview (resumen y respuestas, con nombre) y
--      admin_survey_set_enabled.
--
-- Solo responde el tripulante (rol auxiliar): al conductor no se le pone una
-- hoja obligatoria encima mientras trabaja.
--
-- Las tablas quedan de solo lectura para la sesión; todo se escribe con
-- funciones SECURITY DEFINER que revisan quién llama.
--
-- Down: down_migrations/0183_encuesta_de_opinion.down.sql
-- =============================================================================

BEGIN;

-- ── 1. Ajustes ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.opinion_survey_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  enabled         boolean NOT NULL DEFAULT false,
  survey_key      text    NOT NULL DEFAULT 'opinion-2026-11',
  updated_by      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opinion_survey_settings_key_ok CHECK (survey_key ~ '^[a-z0-9][a-z0-9-]{2,39}$')
);
COMMENT ON TABLE public.opinion_survey_settings IS
  '0183: encuesta de opinión del tripulante, una fila por organización. Nace apagada.';

INSERT INTO public.opinion_survey_settings (organization_id)
SELECT o.id FROM public.organizations o
ON CONFLICT (organization_id) DO NOTHING;

DROP TRIGGER IF EXISTS tr_opinion_survey_settings_set_updated_at ON public.opinion_survey_settings;
CREATE TRIGGER tr_opinion_survey_settings_set_updated_at BEFORE UPDATE ON public.opinion_survey_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── 2. Respuestas ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.opinion_survey_answers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  profile_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  survey_key      text NOT NULL,
  rating          smallint NOT NULL,
  problems        text NOT NULL,
  wish            text,
  problem_note    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opinion_survey_answers_once     UNIQUE (survey_key, profile_id),
  CONSTRAINT opinion_survey_answers_rating   CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT opinion_survey_answers_problems CHECK (problems IN ('none', 'some', 'many')),
  CONSTRAINT opinion_survey_answers_texts    CHECK (
    (wish IS NULL OR length(wish) <= 600) AND (problem_note IS NULL OR length(problem_note) <= 600))
);
COMMENT ON TABLE public.opinion_survey_answers IS
  '0183: respuestas de la encuesta de opinión. Una por persona y por clave de encuesta.';
CREATE INDEX IF NOT EXISTS idx_opinion_survey_answers_org ON public.opinion_survey_answers (organization_id, survey_key, created_at DESC);

-- ── RLS: la sesión solo lee lo suyo (o el jefe lo de su organización) ────────
ALTER TABLE public.opinion_survey_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opinion_survey_answers  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.opinion_survey_settings, public.opinion_survey_answers FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.opinion_survey_settings, public.opinion_survey_answers FROM authenticated;
GRANT SELECT ON public.opinion_survey_settings, public.opinion_survey_answers TO authenticated;

DROP POLICY IF EXISTS p_opinion_survey_settings_select ON public.opinion_survey_settings;
CREATE POLICY p_opinion_survey_settings_select ON public.opinion_survey_settings
  FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org());

DROP POLICY IF EXISTS p_opinion_survey_answers_select_own ON public.opinion_survey_answers;
CREATE POLICY p_opinion_survey_answers_select_own ON public.opinion_survey_answers
  FOR SELECT TO authenticated
  USING (profile_id = auth.uid());

DROP POLICY IF EXISTS p_opinion_survey_answers_select_admin ON public.opinion_survey_answers;
CREATE POLICY p_opinion_survey_answers_select_admin ON public.opinion_survey_answers
  FOR SELECT TO authenticated
  USING (public.current_user_role() = 'admin' AND organization_id = public.current_user_org());

-- ── Piezas internas ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.opinion_survey_admin_org()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.current_user_org();
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'admin' OR v_org IS NULL THEN
    RAISE EXCEPTION 'Solo el jefe maneja la encuesta' USING ERRCODE = '42501';
  END IF;
  RETURN v_org;
END;
$$;

CREATE OR REPLACE FUNCTION public.opinion_survey_settings_json(p_org uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object('enabled', s.enabled, 'survey_key', s.survey_key, 'updated_at', s.updated_at)
  FROM public.opinion_survey_settings s
  WHERE s.organization_id = p_org;
$$;

-- ── 3. Tripulante ────────────────────────────────────────────────────────────
-- ¿Le falta responder? Solo un tripulante activo, con la encuesta encendida y
-- sin respuesta para la clave vigente. Cualquier otro caso: pending = false.
CREATE OR REPLACE FUNCTION public.aux_survey_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_org  uuid;
  v_role text;
  s      public.opinion_survey_settings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('pending', false);
  END IF;
  SELECT p.organization_id, p.role::text INTO v_org, v_role
  FROM public.profiles p
  WHERE p.id = v_uid AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false;
  IF NOT FOUND OR v_role IS DISTINCT FROM 'auxiliar' THEN
    RETURN jsonb_build_object('pending', false);
  END IF;
  SELECT * INTO s FROM public.opinion_survey_settings WHERE organization_id = v_org;
  IF NOT FOUND OR NOT s.enabled THEN
    RETURN jsonb_build_object('pending', false);
  END IF;
  RETURN jsonb_build_object(
    'pending', NOT EXISTS (SELECT 1 FROM public.opinion_survey_answers a
                           WHERE a.survey_key = s.survey_key AND a.profile_id = v_uid),
    'key', s.survey_key);
END;
$$;
COMMENT ON FUNCTION public.aux_survey_status() IS
  '0183: ¿al tripulante que llama le falta responder la encuesta de opinión?';

-- Responder. Si ya había respondido (dos toques seguidos, otro teléfono) no se
-- duplica ni falla: queda la primera.
CREATE OR REPLACE FUNCTION public.aux_survey_submit(p_rating integer, p_problems text,
                                                    p_wish text DEFAULT NULL, p_problem text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_org  uuid;
  v_role text;
  s      public.opinion_survey_settings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Tu sesión se cerró. Vuelve a entrar.' USING ERRCODE = '42501';
  END IF;
  SELECT p.organization_id, p.role::text INTO v_org, v_role
  FROM public.profiles p
  WHERE p.id = v_uid AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false;
  IF NOT FOUND OR v_role IS DISTINCT FROM 'auxiliar' THEN
    RAISE EXCEPTION 'Esta encuesta es para los tripulantes' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.opinion_survey_settings WHERE organization_id = v_org;
  IF NOT FOUND OR NOT s.enabled THEN
    RAISE EXCEPTION 'La encuesta ya no está abierta';
  END IF;
  IF p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'Elige de 1 a 5 estrellas' USING ERRCODE = '22023';
  END IF;
  IF p_problems IS NULL OR p_problems NOT IN ('none', 'some', 'many') THEN
    RAISE EXCEPTION 'Dinos si has tenido problemas con la app' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.opinion_survey_answers (organization_id, profile_id, survey_key, rating, problems, wish, problem_note)
  VALUES (v_org, v_uid, s.survey_key, p_rating, p_problems,
          nullif(btrim(left(coalesce(p_wish, ''), 600)), ''),
          nullif(btrim(left(coalesce(p_problem, ''), 600)), ''))
  ON CONFLICT (survey_key, profile_id) DO NOTHING;

  RETURN jsonb_build_object('ok', true);
END;
$$;
COMMENT ON FUNCTION public.aux_survey_submit(integer, text, text, text) IS
  '0183: el tripulante responde la encuesta de opinión (una vez por persona y clave).';

-- ── 4. Jefe ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_survey_overview()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.opinion_survey_admin_org();
  v_key text;
BEGIN
  INSERT INTO public.opinion_survey_settings (organization_id) VALUES (v_org)
  ON CONFLICT (organization_id) DO NOTHING;
  SELECT s.survey_key INTO v_key FROM public.opinion_survey_settings s WHERE s.organization_id = v_org;
  RETURN jsonb_build_object(
    'settings', public.opinion_survey_settings_json(v_org),
    -- A cuántos les puede salir: tripulantes activos de la organización.
    'eligible', (SELECT count(*) FROM public.profiles p
                 WHERE p.organization_id = v_org AND p.role::text = 'auxiliar'
                   AND p.deleted_at IS NULL AND p.is_active IS DISTINCT FROM false),
    'summary', (
      SELECT jsonb_build_object(
        'answered', count(*),
        'avg', round(avg(a.rating)::numeric, 1),
        'stars', jsonb_build_object(
          '1', count(*) FILTER (WHERE a.rating = 1), '2', count(*) FILTER (WHERE a.rating = 2),
          '3', count(*) FILTER (WHERE a.rating = 3), '4', count(*) FILTER (WHERE a.rating = 4),
          '5', count(*) FILTER (WHERE a.rating = 5)),
        'problems', jsonb_build_object(
          'none', count(*) FILTER (WHERE a.problems = 'none'),
          'some', count(*) FILTER (WHERE a.problems = 'some'),
          'many', count(*) FILTER (WHERE a.problems = 'many')))
      FROM public.opinion_survey_answers a
      WHERE a.organization_id = v_org AND a.survey_key = v_key),
    'answers', coalesce((
      SELECT jsonb_agg(t.j ORDER BY t.peso, t.created_at DESC)
      FROM (
        SELECT jsonb_build_object(
                 'id', a.id, 'name', p.full_name, 'phone', p.phone,
                 'rating', a.rating, 'problems', a.problems,
                 'wish', a.wish, 'problem_note', a.problem_note, 'created_at', a.created_at) AS j,
               CASE a.problems WHEN 'many' THEN 0 WHEN 'some' THEN 1 ELSE 2 END AS peso,
               a.created_at
        FROM public.opinion_survey_answers a
        JOIN public.profiles p ON p.id = a.profile_id
        WHERE a.organization_id = v_org AND a.survey_key = v_key
        ORDER BY 2, a.created_at DESC
        LIMIT 1000) t), '[]'::jsonb));
END;
$$;
COMMENT ON FUNCTION public.admin_survey_overview() IS
  '0183: resumen y respuestas (con nombre) de la encuesta de opinión, para la pantalla del jefe.';

CREATE OR REPLACE FUNCTION public.admin_survey_set_enabled(p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.opinion_survey_admin_org();
BEGIN
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'Falta decir si la encuesta queda encendida o apagada' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.opinion_survey_settings (organization_id, enabled, updated_by)
  VALUES (v_org, p_enabled, auth.uid())
  ON CONFLICT (organization_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by;
  RETURN public.opinion_survey_settings_json(v_org);
END;
$$;
COMMENT ON FUNCTION public.admin_survey_set_enabled(boolean) IS
  '0183: el jefe enciende o apaga la encuesta de opinión.';

-- ── Permisos de las funciones ────────────────────────────────────────────────
DO $do$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.aux_survey_status()',
    'public.aux_survey_submit(integer, text, text, text)',
    'public.admin_survey_overview()',
    'public.admin_survey_set_enabled(boolean)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.opinion_survey_admin_org()',
    'public.opinion_survey_settings_json(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END
$do$;

NOTIFY pgrst, 'reload schema';

COMMIT;
