-- Deshace 0191 (finanzas: resumen y aviso de pago nuevo). No toca datos.
BEGIN;
DROP TRIGGER IF EXISTS tr_payout_avisar_finanzas ON public.payout_requests;
DROP FUNCTION IF EXISTS public.payout_avisar_finanzas();
DROP FUNCTION IF EXISTS public.finanzas_dashboard_rows(date, date);
DROP FUNCTION IF EXISTS public.finanzas_dashboard_pago(public.payout_requests);
NOTIFY pgrst, 'reload schema';
COMMIT;
