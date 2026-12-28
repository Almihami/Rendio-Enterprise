#!/usr/bin/env python3
# Genera supabase/migrations/0209_sin_estimado_al_tripulante.sql y su down.
#   cd rendio-backend && python3 scripts/_gen-0209.py
# Las funciones se COPIAN de scripts/_base-0209/ (pg_get_functiondef de producción, leído el 28-dic-2026).
# Cada cambio exige encontrar su texto las veces que se espera: si la base cambia, esto falla.
import pathlib, sys
AQUI = pathlib.Path(__file__).resolve().parent
RAIZ = AQUI.parent
fn = {p.stem: p.read_text().rstrip().rstrip(';') for p in (AQUI / '_base-0209').glob('*.sql')}
base = dict(fn)

def cambia(n, viejo, nuevo, veces=1):
    if fn[n].count(viejo) != veces: sys.exit(f'{n}: se esperaba {veces} y hay {fn[n].count(viejo)}: {viejo[:80]!r}')
    fn[n] = fn[n].replace(viejo, nuevo)

# 1 · Ruta pegada: «(sale hacia las …)» ya no va.
cambia('admin_manual_route_publish', """
          -- 0171: la hora de salida solo a quien no viene en un vuelo (tierra, reserva).
          || CASE WHEN public.lugar_del_regreso(v_res.id) IS NOT NULL THEN ' (sale hacia las ' || public.hm_bog(v_start) || ')' ELSE '' END
""", """   -- 0209: sin la hora de salida del carro
""")

# 2 · «Cambiar hora» de una llegada suelta: al tripulante no se le avisa (su conductor sí).
s = fn['admin_manual_route_set_times']
i = s.index("      CONTINUE WHEN v_start IS NOT DISTINCT FROM v_antes;\n"); j = s.index("    END IF;\n  END LOOP;", i)
fn['admin_manual_route_set_times'] = s[:i] + """      -- 0209: en una llegada la hora de salida del carro es del jefe y del conductor. Al tripulante (vuelo,
      -- tierra o reserva) no se le dice, así que correrla no es noticia para él.
      CONTINUE;
""" + s[j:]

# 3 · Juntar en una llegada: los que ya iban no reciben «Cambió la hora de tu regreso», y a quien entra se
#     le dice dónde lo esperan, sin hora.
s = fn['admin_pasar_reserva']
i = s.index("  -- 0171: si el combo se corrió, los demás quedan con su hora nueva;"); j = s.index("  SELECT dp.profile_id, pp.full_name INTO v_drv, v_drv_name", i)
fn['admin_pasar_reserva'] = s[:i] + """  -- 0171: si el combo se corrió, los demás quedan con su hora nueva por dentro.
  -- 0209: ya no se les avisa: la vuelta toma la hora de la ÚLTIMA persona y a quien terminaba a las 14:00
  -- le llegaba «te recogemos hacia las 14:40».
  IF v_corrio THEN
    PERFORM public.sync_calculated_pickup(y.id)
       FROM public.route_stops rs JOIN public.reservations y ON y.id = rs.reservation_id
      WHERE rs.route_assignment_id = ra.id AND y.id <> p_reservation AND y.cancelled_at IS NULL;
  END IF;

""" + s[j:]
cambia('admin_pasar_reserva', "|| coalesce(public.lugar_del_regreso(p_reservation), 'en JMC') || ' a las ' || public.hm_bog(ra.planned_start_at)",
       "|| coalesce(public.lugar_del_regreso(p_reservation), 'en JMC')   -- 0209: sin hora")

# 4 · La llegada se adelanta porque alguien salió: solo al conductor.
s = fn['llegada_adelantar']
i = s.index("  -- A quien no viene en un vuelo (tierra, reserva) sí se le dijo una hora"); j = s.index("  RETURN jsonb_build_object('id', p_ra", i)
fn['llegada_adelantar'] = s[:i] + "  -- 0209: a los tripulantes no se les dijo ninguna hora de salida: no hay qué avisarles.\n" + s[j:]

# 5 · reubicar_reserva (3 avisos): el lugar de verdad (antes decía JMC aunque fuera en el hotel) y sin hora.
for v in ('t_start', 'v_start'):
    cambia('reubicar_reserva', "(CASE WHEN (coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL) THEN 'te esperamos en JMC a las ' || public.hm_bog(" + v + ") ELSE 'te esperamos en JMC cuando aterrices' END) /* 0171: sin la hora de salida de JMC a quien llega en un vuelo */",
           "'te esperamos ' || coalesce(public.lugar_del_regreso(p_res), 'en JMC cuando aterrices') /* 0171 y 0209: sin la hora de salida del carro */", 1 if v == 't_start' else 2)

# 6 · El recordatorio 10 min antes: tierra y reserva, sin hora, con su lugar y sin «al salir del avión».
cambia('detect_trip_reminders', "(coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL) AS sin_vuelo   -- 0171",
       "(coalesce(r.ground_ops, false) OR r.reserve_place IS NOT NULL) AS sin_vuelo,   -- 0171\n           coalesce(r.ground_ops, false) AS tierra   -- 0209")
cambia('detect_trip_reminders', "CASE WHEN rec.sin_vuelo THEN 'Tu conductor sale de JMC a las ' || public.trip_hora(rec.calculated_pickup_at) || ' ✈️'",
       "CASE WHEN rec.sin_vuelo THEN c.driver_first || ' te recoge ' || coalesce(public.lugar_del_regreso(rec.id), 'en JMC') || ' 🚗'   -- 0209")
cambia('detect_trip_reminders', """           'Al salir del avión busca a ' || c.driver_first || coalesce(' (' || c.vehicle_txt || ')', '') ||
           coalesce(' en ' || c.meeting_point, '') || '.' ||
""", """           CASE WHEN NOT rec.sin_vuelo THEN 'Al salir del avión' WHEN rec.tierra THEN 'Cuando salgas' ELSE 'Cuando termines' END ||   -- 0209
           ' busca a ' || c.driver_first || coalesce(' (' || c.vehicle_txt || ')', '') ||
           CASE WHEN rec.sin_vuelo THEN '' ELSE coalesce(' en ' || c.meeting_point, '') END || '.' ||
""")

# 7 · «Tu traslado vuelve con Rendio»: la hora solo en una salida.
cambia('admin_route_set_delegated', "'Ya no es delegado. Te avisamos quién te recoge' || coalesce(' a las ' || public.hm_bog(c.at), '') || '.'",
       "'Ya no es delegado. Te avisamos quién te recoge' || CASE WHEN c.direction = 'home_to_airport' THEN coalesce(' a las ' || public.hm_bog(c.at), '') ELSE '' END || '.'   /* 0209 */")

# 8 · Un conductor pasa a alguien a otra llegada: con quién, no a qué hora sale.
cambia('driver_llegada_pasar', "'Sales de JMC en el carro de las ' || public.hm_bog(de.planned_start_at) || coalesce(' con ' || v_dnom, '')",
       "coalesce('Ahora te recoge ' || v_dnom, 'Sales en otro carro') || ' ' || coalesce(public.lugar_del_regreso(s.reservation_id), 'en JMC')   /* 0209: sin hora */")

CAB = """-- 0209 · AL TRIPULANTE NO SE LE DICE A QUÉ HORA SALE EL CARRO EN UNA LLEGADA (28-dic-2026)
--
-- Julián: «recuerda quitarles el estimado a los tripulantes, a los conductores dejárselo».
-- 28-dic, 12:12: juntó a dos personas que terminaban a las 14:00 con otra que terminaba a las 14:40. La vuelta
-- tomó la hora de la última y a las otras dos les llegó «Cambió la hora de tu regreso: te recogemos en JMC hacia
-- las 14:40». El carro las recogió a las 14:06. Medido (30 días): 62 de 207 llegadas de tierra o de reserva
-- vieron una hora 10 o más minutos después de la que habían dado.
-- 0171 (17-nov) ya se lo había quitado a quien llega en un vuelo. Faltaban tierra y reserva.
--
--   · admin_manual_route_publish, reubicar_reserva, admin_pasar_reserva, driver_llegada_pasar: dicen DÓNDE lo
--     esperan (JMC o su hotel), sin hora.
--   · admin_pasar_reserva, admin_manual_route_set_times, llegada_adelantar: se va «Cambió la hora de tu regreso».
--   · detect_trip_reminders: el recordatorio, sin hora y con su lugar (al de reserva le decía «al salir del avión»).
--   · admin_route_set_delegated: «vuelve con Rendio», la hora solo en una salida.
--
-- Todo sigue igual para el jefe y el conductor, y en las salidas. planned_start_at y calculated_pickup_at no
-- cambian: la vuelta sigue saliendo a la hora de la última persona.
-- Generada por scripts/_gen-0209.py. No cambia tablas, permisos ni datos.
"""
ORD = ['admin_manual_route_publish', 'admin_manual_route_set_times', 'admin_pasar_reserva', 'llegada_adelantar', 'reubicar_reserva', 'detect_trip_reminders', 'admin_route_set_delegated', 'driver_llegada_pasar']
assert sorted(ORD) == sorted(fn)
(RAIZ / 'supabase/migrations/0209_sin_estimado_al_tripulante.sql').write_text(CAB + 'BEGIN;\n\n' + '\n\n'.join(fn[n] + ';' for n in ORD) + '\n\nCOMMIT;\n')
(RAIZ / 'down_migrations/0209_sin_estimado_al_tripulante.down.sql').write_text('-- Devuelve las funciones a como estaban en producción el 28-dic-2026.\nBEGIN;\n\n' + '\n\n'.join(base[n] + ';' for n in ORD) + '\n\nCOMMIT;\n')
print('listo', sum(len(fn[n]) for n in ORD))
