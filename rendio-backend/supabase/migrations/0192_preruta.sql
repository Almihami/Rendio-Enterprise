-- =============================================================================
-- Migration 0192 — PreRuta: el borrador de la ruta de mañana, hecho solo
-- Harold (3-dic-2026): «a las 7:45 que el optimizador ejecute un primer borrador
-- notificando al admin que es el borrador de la ruta con la data que hay hasta el
-- momento; a las 8:15 otro, a las 9 otro y el último sobre las 11. Es importante
-- que si Julián ya publicó no se modifique. Y en el botón de WhatsApp, el borrador
-- en ese formato para que Julián pueda editarlo si quiere; se llama PreRuta».
-- Decisión suya el mismo día: los borradores quedan SOLO en PreRuta. El tablero no
-- se toca: nunca pisa lo que un jefe esté armando a mano.
--
-- QUÉ HACE
--   1. route_prerutas: una fila por corrida (día, hora de la corrida, el texto en
--      formato de WhatsApp, el plan completo y el resumen). No se borran: es la
--      «foto de cada corrida» que faltaba para medir al optimizador contra lo
--      publicado y contra lo que pasó.
--   2. preruta_disparar(slot): la llama pg_cron a las 7:45, 8:15, 9:00 y 11:00 p. m.
--      (hora de Bogotá) y dispara la Edge Function `preruta`, que corre el MISMO
--      optimizador de la app (supabase/functions/preruta/fuentes.gen.js se genera
--      de rendio-turnos/admin-rutas.js) con los pedidos de mañana.
--   3. preruta_guardar(...): la llama la función con lo que salió. Guarda la fila y,
--      si es una corrida programada con borrador nuevo, avisa a los jefes
--      (ops_alert_recipients_of, los mismos del «Excel de mañana»). El aviso abre
--      Asignación › PreRuta (`#/rutas?preruta=AAAA-MM-DD`).
--   4. Si el día YA está publicado (route_published_days) la función no arma nada:
--      queda una fila `publicado` de rastro y no se avisa. A quien pide tarde con
--      el día publicado lo sigue acomodando el sistema (0135), como hasta hoy.
--
-- PARA ENCENDER (después de desplegar la función y crear el secreto):
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/preruta', 'preruta_url');
--   update app_settings set preruta_activa = true where id = 'singleton';
-- Necesita 0097 (trip_notify, trip_kick), 0117 (ops_alert_recipients_of), 0130
-- (hm12_bog) y 0178 (route_published_days). Idempotente.
-- Down: rendio-backend/down_migrations/0192_preruta.down.sql.
-- =============================================================================
BEGIN;

ALTER TABLE public.app_settings ADD COLUMN IF NOT EXISTS preruta_activa boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.app_settings.preruta_activa IS
  '0192: true = el cron arma la PreRuta de mañana a las 7:45, 8:15, 9:00 y 11:00 p. m. y avisa a los jefes.';

-- -----------------------------------------------------------------------------
-- 1. Las corridas
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.route_prerutas (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  uuid        REFERENCES public.organizations(id) ON DELETE CASCADE,
  day              date        NOT NULL,                 -- el día de la ruta (Bogotá)
  slot             text        NOT NULL DEFAULT 'manual', -- '19:45' | '20:15' | '21:00' | '23:00' | 'manual'
  estado           text        NOT NULL DEFAULT 'ok',
  texto            text,                                  -- la PreRuta en formato de WhatsApp
  plan             jsonb,                                 -- el plan completo de esa corrida
  resumen          jsonb       NOT NULL DEFAULT '{}'::jsonb, -- pedidos, salidas, llegadas, vueltas, sinCarro, avisos
  detalle          text,                                  -- por qué no hay texto, o el error
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT route_prerutas_estado_valid CHECK (estado IN ('ok', 'publicado', 'sin_pedidos', 'error'))
);
CREATE INDEX IF NOT EXISTS route_prerutas_day_idx ON public.route_prerutas (day, created_at DESC);
DROP TRIGGER IF EXISTS tr_route_prerutas_set_updated_at ON public.route_prerutas;
CREATE TRIGGER tr_route_prerutas_set_updated_at BEFORE UPDATE ON public.route_prerutas
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
COMMENT ON TABLE public.route_prerutas IS
  '0192: cada corrida automática del optimizador para el día siguiente (PreRuta). Solo lectura para los jefes; la escribe preruta_guardar.';

ALTER TABLE public.route_prerutas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS route_prerutas_admin_read ON public.route_prerutas;
CREATE POLICY route_prerutas_admin_read ON public.route_prerutas FOR SELECT TO authenticated
  USING (organization_id = public.current_user_org() AND public.current_user_role() = 'admin');
REVOKE ALL ON public.route_prerutas FROM anon;
GRANT SELECT ON public.route_prerutas TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Guardar una corrida y avisar
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.preruta_guardar(
  p_day date, p_slot text, p_estado text, p_texto text, p_plan jsonb, p_resumen jsonb, p_detalle text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_noche  int := coalesce((SELECT route_night_cutoff_min FROM public.app_settings WHERE id = 'singleton'), 120);
  v_slot   text := coalesce(nullif(btrim(p_slot), ''), 'manual');
  v_org    uuid;
  v_id     uuid;
  v_prev   record;
  v_dia    text;
  v_hora   text;
  v_body   text;
  v_n      int := 0;
  v_ped    int := coalesce((p_resumen->>'pedidos')::int, 0);
  v_vue    int := coalesce((p_resumen->>'vueltas')::int, 0);
  v_sin    int := coalesce((p_resumen->>'sinCarro')::int, 0);
BEGIN
  IF p_day IS NULL OR p_estado IS NULL THEN RAISE EXCEPTION 'falta el día o el estado' USING ERRCODE = '22023'; END IF;
  -- La organización: la de los pedidos de ese día (misma cuenta del día que 0130); si
  -- todavía no hay ninguno, la del primer jefe.
  SELECT pr.organization_id INTO v_org
    FROM public.reservations r
    JOIN public.auxiliar_profiles ap ON ap.id = r.auxiliar_profile_id
    JOIN public.profiles pr          ON pr.id = ap.profile_id
   WHERE r.cancelled_at IS NULL
     AND ((r.required_arrival_at AT TIME ZONE 'America/Bogota') - make_interval(mins => v_noche))::date = p_day
   GROUP BY pr.organization_id ORDER BY count(*) DESC LIMIT 1;
  IF v_org IS NULL THEN
    SELECT organization_id INTO v_org FROM public.profiles WHERE role = 'admin' AND deleted_at IS NULL ORDER BY created_at LIMIT 1;
  END IF;

  -- El borrador anterior de ese día, para decir si este trae algo distinto.
  SELECT slot, texto, created_at INTO v_prev FROM public.route_prerutas
   WHERE day = p_day AND estado = 'ok' AND organization_id IS NOT DISTINCT FROM v_org ORDER BY created_at DESC LIMIT 1;

  -- clock_timestamp: dos corridas en la misma transacción quedan en su orden.
  INSERT INTO public.route_prerutas (organization_id, day, slot, estado, texto, plan, resumen, detalle, created_at)
  VALUES (v_org, p_day, v_slot, p_estado, p_texto, p_plan, coalesce(p_resumen, '{}'::jsonb), p_detalle, clock_timestamp())
  RETURNING id INTO v_id;

  -- Solo avisa una corrida PROGRAMADA que dejó borrador. A mano, o sin borrador, no.
  IF p_estado = 'ok' AND p_texto IS NOT NULL AND v_slot ~ '^\d{1,2}:\d{2}$' AND v_org IS NOT NULL THEN
    v_dia := (ARRAY['dom','lun','mar','mié','jue','vie','sáb'])[extract(dow FROM p_day)::int + 1] || ' '
          || extract(day FROM p_day)::int || ' '
          || (ARRAY['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'])[extract(month FROM p_day)::int];
    v_hora := public.hm12_bog(split_part(v_slot, ':', 1)::int * 60 + split_part(v_slot, ':', 2)::int);   -- «7:45 p. m.»
    v_body := v_dia || ' · ' || v_ped || CASE WHEN v_ped = 1 THEN ' pedido' ELSE ' pedidos' END
           || ' en ' || v_vue || CASE WHEN v_vue = 1 THEN ' vuelta' ELSE ' vueltas' END
           || CASE WHEN v_sin > 0 THEN ', ' || v_sin || ' sin carro libre' ELSE '' END || '. '
           || CASE WHEN v_prev.texto IS NOT NULL AND v_prev.texto = p_texto
                   THEN 'Igual al borrador anterior: no entró ni cambió ningún pedido.'
                   ELSE 'Es un borrador con lo que hay hasta ahora: ábrelo para revisarlo o editarlo.' END;
    v_n := (SELECT count(*) FROM (
      SELECT public.trip_notify(j.profile_id, '🗺️ PreRuta de mañana · borrador de las ' || v_hora, v_body,
               '/#/rutas?preruta=' || to_char(p_day, 'YYYY-MM-DD'),
               'preruta:' || v_org::text || ':' || to_char(p_day, 'YYYY-MM-DD') || ':' || v_slot || ':' || j.profile_id::text) AS ok
        FROM public.ops_alert_recipients_of(v_org) j) z WHERE z.ok);
    IF v_n > 0 THEN PERFORM public.trip_kick(); END IF;
  END IF;
  RETURN jsonb_build_object('id', v_id, 'avisados', v_n, 'org', v_org);
END;
$$;
COMMENT ON FUNCTION public.preruta_guardar(date, text, text, text, jsonb, jsonb, text) IS
  '0192: la llama la Edge Function preruta. Guarda la corrida y, si es programada y dejó borrador, avisa a los jefes.';

-- -----------------------------------------------------------------------------
-- 3. El disparo (igual que despachar_llegadas, 0158)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.preruta_disparar(p_slot text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_url text; v_key text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_settings WHERE id = 'singleton' AND preruta_activa) THEN
    RETURN 'apagado (app_settings.preruta_activa)';
  END IF;
  BEGIN
    SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'preruta_url';
    SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'service_role_key';
  EXCEPTION WHEN OTHERS THEN
    RETURN 'vault no disponible: ' || SQLERRM;
  END;
  IF v_url IS NULL OR v_key IS NULL THEN
    RETURN 'faltan secretos en Vault: ' || concat_ws(', ', CASE WHEN v_url IS NULL THEN 'preruta_url' END, CASE WHEN v_key IS NULL THEN 'service_role_key' END);
  END IF;
  BEGIN
    PERFORM net.http_post(
      url     := v_url,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
      body    := jsonb_build_object('trigger', 'cron', 'slot', coalesce(p_slot, 'manual')),
      timeout_milliseconds := 120000
    );
  EXCEPTION WHEN OTHERS THEN
    RETURN 'pg_net no disponible: ' || SQLERRM;
  END;
  RETURN 'disparado (' || coalesce(p_slot, 'manual') || ')';
END;
$$;
COMMENT ON FUNCTION public.preruta_disparar(text) IS
  '0192: la llama pg_cron a las 7:45, 8:15, 9:00 y 11:00 p. m. de Bogotá: dispara la Edge Function preruta (URL y llave del Vault).';

-- -----------------------------------------------------------------------------
-- 4. Permisos: las dos funciones son solo del servidor
-- -----------------------------------------------------------------------------
DO $do$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.preruta_guardar(date, text, text, text, jsonb, jsonb, text)',
    'public.preruta_disparar(text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END
$do$;

-- -----------------------------------------------------------------------------
-- 5. Las cuatro horas (pg_cron va en UTC; Bogotá = UTC−5 todo el año)
--    19:45 → 00:45 · 20:15 → 01:15 · 21:00 → 02:00 · 23:00 → 04:00
-- -----------------------------------------------------------------------------
DO $do$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('preruta-1945', 'preruta-2015', 'preruta-2100', 'preruta-2300');
  PERFORM cron.schedule('preruta-1945', '45 0 * * *', $job$SELECT public.preruta_disparar('19:45');$job$);
  PERFORM cron.schedule('preruta-2015', '15 1 * * *', $job$SELECT public.preruta_disparar('20:15');$job$);
  PERFORM cron.schedule('preruta-2100', '0 2 * * *',  $job$SELECT public.preruta_disparar('21:00');$job$);
  PERFORM cron.schedule('preruta-2300', '0 4 * * *',  $job$SELECT public.preruta_disparar('23:00');$job$);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): preruta_disparar queda creada pero nadie la llama.', SQLERRM;
END
$do$;

COMMIT;
