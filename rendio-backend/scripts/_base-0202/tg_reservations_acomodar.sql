CREATE OR REPLACE FUNCTION public.tg_reservations_acomodar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v jsonb;
BEGIN
  IF coalesce(current_setting('rendio.no_acomodar', true), '') = 'on' THEN RETURN NULL; END IF;
  IF NEW.cancelled_at IS NOT NULL OR coalesce(NEW.service_level::text, 'shared') = 'private'
     OR NEW.required_arrival_at <= now() + interval '30 minutes' THEN RETURN NULL; END IF;
  -- Ya va en una vuelta publicada (la metió quien la creó): nada que hacer.
  IF EXISTS (SELECT 1 FROM public.route_stops rs JOIN public.route_assignments ra ON ra.id = rs.route_assignment_id
              WHERE rs.reservation_id = NEW.id AND ra.status IN ('planned', 'in_progress')) THEN RETURN NULL; END IF;
  BEGIN
    v := public.reubicar_reserva(NEW.id, NULL, 'pedido');
    IF v->>'kind' IN ('joined', 'new', 'retimed') THEN
      PERFORM public.reub_rastro(NEW.id, 'late_booking',
        'Pidió su traslado (' || CASE WHEN NEW.direction = 'airport_to_home' THEN 'llegada' ELSE 'salida' END || ' '
        || to_char(NEW.required_arrival_at AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI') || ') con el día ya publicado.',
        v, 'lateauto:' || NEW.id::text, jsonb_build_object('kind', 'late_booking_auto'));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'acomodar al pedir (%): %', NEW.id, SQLERRM;   -- el pedido se guarda igual
  END;
  RETURN NULL;
END;
$function$
