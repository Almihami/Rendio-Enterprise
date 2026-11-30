-- Deshace 0188 (Caja).
-- Ojo: se pierden los pagos pedidos, quién los pagó y la lista de a quién se le
-- paga con sus cuentas. Antes de correrlo, descargar el libro del mes o sacar una
-- copia de `payout_requests` y `payout_payees`.
-- La app aguanta sin esto: al jefe la pantalla de Caja le dice que falta la
-- migración, y delegar una vuelta sigue funcionando (solo deja de pedir el pago).
-- El bucket `payout-proofs` NO se borra aquí: si tiene comprobantes, se vacía y
-- se quita desde el panel de Storage.
-- Las cuentas con perfil `finanzas` se quedan sin nada que ver; para
-- suspenderlas está el down de la 0187.

BEGIN;

DROP POLICY IF EXISTS p_payout_proofs_insert ON storage.objects;
DROP POLICY IF EXISTS p_payout_proofs_select ON storage.objects;

DROP FUNCTION IF EXISTS public.admin_set_finanzas(uuid);
DROP FUNCTION IF EXISTS public.admin_payout_delegations_check(date, date);
DROP FUNCTION IF EXISTS public.payout_mark_paid(uuid[], text, text, date, boolean);
DROP FUNCTION IF EXISTS public.payout_overview();
DROP FUNCTION IF EXISTS public.admin_payout_cancel(uuid, text);
DROP FUNCTION IF EXISTS public.admin_payout_request(jsonb);
DROP FUNCTION IF EXISTS public.admin_payout_form();
DROP FUNCTION IF EXISTS public.admin_payout_save_payee(jsonb);
DROP FUNCTION IF EXISTS public.payout_request_json(uuid);
DROP FUNCTION IF EXISTS public.payout_payee_json(uuid);
DROP FUNCTION IF EXISTS public.payout_actor(text[]);

DROP TABLE IF EXISTS public.payout_requests;
DROP TABLE IF EXISTS public.payout_payees;

-- Después de las tablas: sus políticas usan estas dos.
DROP FUNCTION IF EXISTS public.payout_reader_org();
DROP FUNCTION IF EXISTS public.payout_digits(text);

NOTIFY pgrst, 'reload schema';

COMMIT;
