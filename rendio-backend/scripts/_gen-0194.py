#!/usr/bin/env python3
# Genera supabase/migrations/0194_el_sistema_no_deshace_al_jefe.sql
#
#   cd rendio-backend && python3 scripts/_gen-0194.py
#
# acomodar_eventualidades() se COPIA de 0175 (es la de producción al 5-dic-2026:
# pg_get_functiondef md5 4265410e5a1a90745d3eb497afe2e432, leído ese día) y se le
# hacen los cambios marcados «0194». Cada cambio exige encontrar su texto UNA vez:
# si 0175 cambia, esto falla en vez de generar algo torcido.
import re, pathlib, sys

AQUI = pathlib.Path(__file__).resolve().parent
MIG = AQUI.parent / 'supabase' / 'migrations'
src = (MIG / '0175_lo_urgente_no_se_frena.sql').read_text()

m = re.search(r"CREATE OR REPLACE FUNCTION public\.acomodar_eventualidades\(.*?\n\$function\$;?\n", src, re.S)
if not m:
    sys.exit('no encontré acomodar_eventualidades en 0175')
fn = m.group(0).rstrip().rstrip(';')

def cambia(viejo, nuevo):
    global fn
    if fn.count(viejo) != 1:
        sys.exit(f'se esperaba 1 vez y hay {fn.count(viejo)}: {viejo[:70]!r}')
    fn = fn.replace(viejo, nuevo)

# 1 · declaraciones
cambia("  v_urg_h int; v_urg_hasta timestamptz; v_rep jsonb := '{}'::jsonb; ro record;   -- 0175\n",
       "  v_urg_h int; v_urg_hasta timestamptz; v_rep jsonb := '{}'::jsonb; ro record;   -- 0175\n"
       "  v_jefe boolean; v_sale timestamptz; v_tarde int; v_nom text; v_con text;   -- 0194\n")

# 2 · el cursor trae si la vuelta es del jefe
cambia("    SELECT ra.id, ra.planned_start_at, ra.driver_profile_id, ra.pool, ra.manual_day,\n",
       "    SELECT ra.id, ra.planned_start_at, ra.driver_profile_id, ra.pool, ra.manual_day,\n"
       "           (ra.jefe_at IS NOT NULL OR NOT coalesce(ra.auto_created, false)) AS del_jefe,   -- 0194\n")

# 2b · en una vuelta del jefe, «viene tarde» es que el VUELO se atrasó de verdad (10+ min
#      sobre la hora del pedido), no que la cuenta de desembarque no cuadre con su hora
cambia("""        IF m.baja IS NOT NULL AND m.baja + make_interval(mins => m.desemb) > v.planned_start_at + interval '5 minutes' THEN
          v_late := v_late + 1;
        END IF;
""", """        IF m.baja IS NOT NULL AND m.baja + make_interval(mins => m.desemb) > v.planned_start_at + interval '5 minutes'
           AND NOT (coalesce(v.del_jefe, false) AND m.baja < m.required_arrival_at + interval '10 minutes') THEN   -- 0194
          v_late := v_late + 1;
        END IF;
""")

# 3 · «solo algunos vienen tarde»: la consulta trae si ya aterrizó
cambia("""        -- Solo algunos vienen tarde: esos se reubican; los demás siguen igual.
        FOR m IN
          SELECT r.id AS rid, r.flight_code, public.reub_baja(v.org, r.flight_code, r.required_arrival_at) AS baja,
                 CASE WHEN coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL THEN 0
                      ELSE coalesce(public.flight_deplane_min(r.flight_code), 15) END AS desemb
            FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
           WHERE rs.route_assignment_id = v.id AND r.cancelled_at IS NULL
        LOOP
          CONTINUE WHEN m.baja IS NULL OR m.baja + make_interval(mins => m.desemb) <= v.planned_start_at + interval '5 minutes';
""", """        -- Solo algunos vienen tarde: esos se reubican; los demás siguen igual.
        v_jefe := coalesce(v.del_jefe, false);   -- 0194
        FOR m IN
          SELECT r.id AS rid, r.flight_code, r.required_arrival_at, public.reub_baja(v.org, r.flight_code, r.required_arrival_at) AS baja,
                 CASE WHEN coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL THEN 0
                      ELSE coalesce(public.flight_deplane_min(r.flight_code), 15) END AS desemb,
                 -- 0194: ¿su vuelo ya aterrizó? (la misma fila de flight_statuses que mira reub_baja)
                 coalesce((SELECT fs.actual_at IS NOT NULL OR fs.status = 'landed' FROM public.flight_statuses fs
                            WHERE fs.organization_id = v.org AND fs.flight_code = r.flight_code AND fs.direction = 'airport_to_home'
                              AND fs.flight_date = (r.required_arrival_at AT TIME ZONE 'America/Bogota')::date
                            ORDER BY fs.fetched_at DESC LIMIT 1), false) AS aterrizo
            FROM public.route_stops rs JOIN public.reservations r ON r.id = rs.reservation_id
           WHERE rs.route_assignment_id = v.id AND r.cancelled_at IS NULL
        LOOP
          CONTINUE WHEN m.baja IS NULL OR m.baja + make_interval(mins => m.desemb) <= v.planned_start_at + interval '5 minutes';
          -- 0194: vuelta del jefe y vuelo a tiempo o adelantado → no hay nada que acomodar.
          CONTINUE WHEN v_jefe AND m.baja < m.required_arrival_at + interval '10 minutes';
          -- 0194 · EL SISTEMA NO DESHACE AL JEFE. De una vuelta que armó o tocó un jefe
          -- no se saca a nadie por la cuenta del vuelo; tampoco a quien ya aterrizó (está
          -- en tierra: lo que falta es que salga). Se queda donde está. Solo si de verdad
          -- pesa (sigue en el aire y saldría del avión 15+ min después de la hora de la
          -- vuelta) se les avisa a los jefes, con la hora a la que saldría, y ellos deciden.
          -- Un aviso por persona, hora de la vuelta y cada media hora más de atraso.
          IF v_jefe OR m.aterrizo THEN
            v_sale := m.baja + make_interval(mins => m.desemb);
            v_tarde := floor(extract(epoch FROM (v_sale - v.planned_start_at)) / 60)::int;
            IF v_jefe AND NOT m.aterrizo AND v_tarde >= 15 THEN
              BEGIN
                SELECT public.short_name(pr.full_name) INTO v_nom
                  FROM public.reservations y JOIN public.auxiliar_profiles ya ON ya.id = y.auxiliar_profile_id
                  JOIN public.profiles pr ON pr.id = ya.profile_id WHERE y.id = m.rid;
                SELECT public.short_name(pp.full_name) INTO v_con
                  FROM public.driver_profiles dp JOIN public.profiles pp ON pp.id = dp.profile_id WHERE dp.id = v.driver_profile_id;
                PERFORM public.trip_notify(j.profile_id, 'Un vuelo viene tarde: no moví a nadie ✈️',
                  coalesce(v_nom, 'Alguien') || coalesce(' (' || nullif(m.flight_code, '') || ')', '') || ' baja a las ' || public.hm_bog(m.baja)
                  || ' y saldría hacia las ' || public.hm_bog(public.reub_arriba5(v_sale)) || '; su llegada sale de JMC a las '
                  || public.hm_bog(v.planned_start_at) || coalesce(' con ' || v_con, '') || '. Sigue en su vuelta: si el carro no va a esperar, cambia la hora de la vuelta o pasa a esa persona a otra.',
                  '/#/rutas', 'flt-quieta:' || j.profile_id::text || ':' || m.rid::text || ':'
                  || to_char(v.planned_start_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI') || ':' || (v_tarde / 30)::text)
                  FROM public.ops_alert_recipients_of(v.org) j;
                PERFORM public.trip_kick();
              EXCEPTION WHEN OTHERS THEN
                RAISE WARNING 'acomodar vuelo: no se pudo avisar (reserva %): %', m.rid, SQLERRM;
              END;
            END IF;
            CONTINUE;   -- se queda en su vuelta
          END IF;
""")

cabecera = '''-- =============================================================================
-- 0194 · El sistema no deshace lo que arma el jefe
-- =============================================================================
-- 5-dic-2026. Julián (jefe), 10:35–10:37 a. m.: «Me volvió a quitar a Leslie».
-- En producción, ese día:
--   · 10:15:00 — acomodar_eventualidades saca a Laura (P57449) del combo del jefe:
--     «baja 10:22 + 35 min de desembarque» contra una vuelta de las 10:40. El avión
--     venía 23 min ADELANTADO.
--   · 10:33:30 — el jefe la devuelve. 10:33:58 — publica el combo con Leslie (AV9270).
--   · 10:35:00 — el sistema saca a Leslie: «Vuelo AV9270 baja a las 10:36 y su vuelta
--     salía de JMC a las 10:55» (10:36 + 30 = 11:06, seis minutos después de 10:55 + 5).
--     El avión venía 15 min adelantado y aterrizó a las 10:34:55. A los jefes les sonó
--     «🚨 Vuelo retrasado: hay que mover una recogida».
--   Lo mismo del 28-nov (Alejandra), del 1-dic (Juan Martínez) y del 3-dic.
-- Regla de Harold (3-dic): es «rotundamente prohibido» que el sistema modifique lo que
-- el jefe ya armó.
--
-- QUÉ CAMBIA
--   1. route_assignments.jefe_at / jefe_by: «un jefe armó o tocó esta vuelta». Lo pone
--      un disparador cuando quien guarda es un jefe (publicar el tablero, pegar la
--      ruta, pasar a alguien, cambiar hora o conductor). Lo que hace el sistema solo
--      (cron, reparto, lo que dispara un tripulante o un conductor) no marca.
--   2. acomodar_eventualidades, bloque (a) (llegadas, por el vuelo de Flightradar24).
--      «Vuelta del jefe» = jefe_at puesto, o que no es auto_created.
--      a. En una vuelta del jefe, alguien «viene tarde» solo si su VUELO se atrasó de
--         verdad: baja 10+ min después de la hora del pedido. Con el vuelo a tiempo o
--         adelantado la hora que puso el jefe es decisión del jefe: ni se saca a nadie
--         ni se corre la vuelta ni se avisa. (Del 3 al 5-dic, 11 de las 25 movidas
--         «por el vuelo» fueron con el vuelo a tiempo o adelantado: la cuenta de
--         aterrizaje + desembarque no cuadraba con la hora del jefe por 5–15 min y el
--         sistema decía «el vuelo viene tarde».)
--      b. «Solo algunos vienen tarde» (el único caso que saca a UNA persona de su
--         vuelta): NO se saca a nadie de una vuelta del jefe, ni a quien ya aterrizó.
--         La persona se queda. Si sigue en el aire y saldría del avión 15+ min después
--         de la hora de la vuelta, se avisa a los jefes UNA vez (por persona, hora de
--         la vuelta y cada media hora más de atraso) con la hora a la que saldría.
--
-- QUÉ NO CAMBIA: cuando el vuelo de TODOS los de la vuelta se atrasa de verdad, la
-- vuelta entera se corre como siempre (nadie sale de su vuelta); las vueltas que armó
-- el sistema y ningún jefe tocó se siguen acomodando igual; los bloques (b) y (c);
-- reubicar_reserva; el reparto de llegadas; admin_pasar_reserva (desde 0171 ya corre
-- la hora del combo cuando el jefe pasa a alguien).
--
-- acomodar_eventualidades es la de PRODUCCIÓN del 5-dic-2026 (md5
-- 4265410e5a1a90745d3eb497afe2e432 = el cuerpo de 0175) con los cambios marcados
-- «0194»; la genera scripts/_gen-0194.py. Lo próximo que la toque copia DESDE AQUÍ.
-- REEMPLAZA a 0184 (escrita el 29-nov y nunca aplicada): NO aplicar 0184 después.
-- Para devolverlo: down_migrations/0194_el_sistema_no_deshace_al_jefe.down.sql.

BEGIN;

ALTER TABLE public.route_assignments
  ADD COLUMN IF NOT EXISTS jefe_at timestamptz,
  ADD COLUMN IF NOT EXISTS jefe_by uuid;
COMMENT ON COLUMN public.route_assignments.jefe_at IS '0194: un jefe armó o tocó esta vuelta a mano (el sistema no le saca gente por el vuelo)';
COMMENT ON COLUMN public.route_assignments.jefe_by IS '0194: qué jefe la armó o la tocó primero';

-- Marca la vuelta la primera vez que un jefe la crea o la cambia. Nunca tumba un
-- guardado: si algo falla al mirar quién es, la fila se guarda sin marca.
CREATE OR REPLACE FUNCTION public.ra_marca_jefe()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $marca$
BEGIN
  IF NEW.jefe_at IS NULL THEN
    BEGIN
      IF public.current_user_role() = 'admin'
         AND NOT (TG_OP = 'INSERT' AND coalesce(NEW.auto_created, false)) THEN
        NEW.jefe_at := now();
        NEW.jefe_by := auth.uid();
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN NEW;
END;
$marca$;
REVOKE ALL ON FUNCTION public.ra_marca_jefe() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_ra_marca_jefe ON public.route_assignments;
CREATE TRIGGER trg_ra_marca_jefe
  BEFORE INSERT OR UPDATE ON public.route_assignments
  FOR EACH ROW EXECUTE FUNCTION public.ra_marca_jefe();

'''

salida = cabecera + fn + ';\n\nCOMMIT;\n'
(MIG / '0194_el_sistema_no_deshace_al_jefe.sql').write_text(salida)

# El down: la función de 0175 tal cual + quitar disparador y columnas.
down = ('-- Down de 0194: vuelve acomodar_eventualidades de 0175 y se quita la marca del jefe.\nBEGIN;\n\n'
        + m.group(0).rstrip().rstrip(';') + ';\n\n'
        'DROP TRIGGER IF EXISTS trg_ra_marca_jefe ON public.route_assignments;\n'
        'DROP FUNCTION IF EXISTS public.ra_marca_jefe();\n'
        'ALTER TABLE public.route_assignments DROP COLUMN IF EXISTS jefe_at, DROP COLUMN IF EXISTS jefe_by;\n\nCOMMIT;\n')
(AQUI.parent / 'down_migrations' / '0194_el_sistema_no_deshace_al_jefe.down.sql').write_text(down)
print('0194 generada:', len(salida.splitlines()), 'líneas · down', len(down.splitlines()), 'líneas')
