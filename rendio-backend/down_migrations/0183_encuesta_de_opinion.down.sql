-- Deshace 0183 (encuesta de opinión).
-- Ojo: se pierden las respuestas. La app aguanta sin esto: al tripulante no le
-- sale la encuesta y al jefe la pantalla le dice que falta la migración.
-- Para solo dejar de preguntar NO hace falta este down: basta apagarla desde la
-- pantalla del jefe.

BEGIN;

DROP FUNCTION IF EXISTS public.admin_survey_set_enabled(boolean);
DROP FUNCTION IF EXISTS public.admin_survey_overview();
DROP FUNCTION IF EXISTS public.aux_survey_submit(integer, text, text, text);
DROP FUNCTION IF EXISTS public.aux_survey_status();
DROP FUNCTION IF EXISTS public.opinion_survey_settings_json(uuid);
DROP FUNCTION IF EXISTS public.opinion_survey_admin_org();

DROP TABLE IF EXISTS public.opinion_survey_answers;
DROP TABLE IF EXISTS public.opinion_survey_settings;

NOTIFY pgrst, 'reload schema';

COMMIT;
