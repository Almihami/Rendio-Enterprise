CREATE OR REPLACE FUNCTION public.acomodo_aviso_freno(p_org uuid, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_media text := to_char(date_trunc('hour', now()) + (floor(extract(minute FROM now()) / 30) * 30) * interval '1 minute', 'YYYYMMDDHH24MI');
BEGIN
  PERFORM public.trip_notify(j.profile_id, 'Frené el acomodo automático ⚠️', p_body, '/#/rutas',
                             'acomodo-freno:' || p_org::text || ':' || v_media || ':' || j.profile_id::text)
    FROM public.ops_alert_recipients_of(p_org) j;
END;
$function$
