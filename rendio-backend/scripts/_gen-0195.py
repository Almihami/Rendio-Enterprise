#!/usr/bin/env python3
# Genera supabase/migrations/0195_finanzas_ve_cobros.sql y su down.
#
#   cd rendio-backend && python3 scripts/_gen-0195.py
#
# El balance del mes (admin_billing_balance) se COPIA de 0103, que es su última
# definición, y se mueve a una función interna, billing_balance_json(org, mes),
# para que el jefe y finanzas lean LO MISMO. Cada cambio exige encontrar su texto
# UNA vez: si 0103 cambia, esto falla en vez de generar algo torcido. El down
# devuelve admin_billing_balance tal como está en 0103.
import re, pathlib, sys, hashlib

AQUI = pathlib.Path(__file__).resolve().parent
MIG = AQUI.parent / 'supabase' / 'migrations'
DOWN = AQUI.parent / 'down_migrations'
src = (MIG / '0103_privado_tarifa_y_cobro.sql').read_text()

# Ninguna migración posterior la redefine (si aparece una, hay que copiar de esa).
for f in sorted(MIG.glob('*.sql')):
    if f.name[:4] > '0103' and f.name[:4] < '0195' and re.search(r'FUNCTION\s+public\.admin_billing_balance\s*\(', f.read_text()):
        sys.exit(f'{f.name} redefine admin_billing_balance: copiar de ahí, no de 0103')

m = re.search(r"CREATE OR REPLACE FUNCTION public\.admin_billing_balance\(p_month date DEFAULT NULL\)\n.*?\nEND;\n\$\$;\n", src, re.S)
if not m:
    sys.exit('no encontré admin_billing_balance en 0103')
original = m.group(0)
fn = original

def cambia(viejo, nuevo):
    global fn
    if fn.count(viejo) != 1:
        sys.exit(f'se esperaba 1 vez y hay {fn.count(viejo)}: {viejo[:70]!r}')
    fn = fn.replace(viejo, nuevo)

# 1 · el nombre y de quién es la organización: ya no la de quien llama, la que le pasan
cambia("CREATE OR REPLACE FUNCTION public.admin_billing_balance(p_month date DEFAULT NULL)\n",
       "CREATE OR REPLACE FUNCTION public.billing_balance_json(p_org uuid, p_month date DEFAULT NULL)\n")
# 2 · interna: corre con los permisos de la función que la llama
cambia("LANGUAGE plpgsql STABLE SECURITY DEFINER\n", "LANGUAGE plpgsql STABLE\n")
cambia("  v_org     uuid := public.current_user_org();\n", "  v_org     uuid := p_org;   -- 0195\n")
# 3 · quién puede leer lo decide la función que la llama
cambia("  PERFORM public.billing_assert_admin_of(v_org);\n",
       "  -- 0195: quién puede leer lo decide la función que llama (admin_billing_balance\n"
       "  -- o finanzas_billing_balance). Sin organización no hay nada que mostrar.\n"
       "  IF v_org IS NULL THEN\n"
       "    RAISE EXCEPTION 'No tienes permiso para esto' USING ERRCODE = '42501';\n"
       "  END IF;\n")

# La huella del cuerpo de 0103 (lo que hay entre los $$): el script de aplicar la
# compara con la función que encuentre en dev o en producción antes de tocarla.
cuerpo = re.search(r"AS \$\$(.*)\$\$;\n$", original, re.S).group(1)
md5 = hashlib.md5(cuerpo.encode()).hexdigest()

UP = f"""-- =============================================================================
-- 0195 · Finanzas ve las cuentas de cobro y los comprobantes (solo lectura)
-- =============================================================================
-- 6-dic-2026. Harold: «En el módulo de doña Astrid, donde están las finanzas, me
-- preguntó si ella podía ver las cuentas de cobro y comprobantes, y me parece que
-- es una buena idea, para que tenga un balance y revise todo esto».
--
-- CÓMO ESTABA. El perfil finanzas (0187) ve la Caja (0188) y el Resumen (0191),
-- que trae las mensualidades como valores sueltos, sin de quién son. Las cuentas
-- de cobro, los comprobantes (tabla billing_proofs) y sus archivos (bucket
-- privado `payment-proofs`, 0090) solo los leen el jefe y el tripulante dueño.
--
-- QUÉ AGREGA. Solo LECTURA, y solo de su organización:
--   1. billing_balance_json(org, mes): el balance del mes del jefe
--      (admin_billing_balance, 0103) movido TAL CUAL a una función interna. Así el
--      jefe y finanzas leen lo mismo y no hay dos cuentas distintas del mismo mes.
--      admin_billing_balance queda como una envoltura: mismo permiso (solo el jefe
--      de la organización) y la misma respuesta.
--   2. finanzas_billing_balance(mes): la misma respuesta para finanzas (y el jefe).
--   3. billing_proofs: finanzas puede leer los comprobantes de su organización
--      (para saber cuál archivo es de cuál cuenta).
--   4. Bucket `payment-proofs`: finanzas puede ABRIR los archivos de su
--      organización, con enlace firmado. El bucket sigue privado.
--
-- QUÉ NO CAMBIA. Aprobar o rechazar un comprobante, marcar pagado, abrir, corregir
-- o descontar una cuenta siguen siendo SOLO del jefe (billing_assert_admin_of no
-- se toca). Finanzas no sube ni borra nada en `payment-proofs`. Conductores y
-- tripulantes siguen como estaban: el tripulante solo lo suyo, el conductor nada.
--
-- OJO, para la próxima vez que se cambie el balance: el cuerpo ya no está en
-- admin_billing_balance sino en billing_balance_json. Se cambia AHÍ.
--
-- Generada con scripts/_gen-0195.py (copia el cuerpo de 0103; huella del cuerpo
-- original: md5 {md5}).
-- Down: down_migrations/0195_finanzas_ve_cobros.down.sql
-- =============================================================================

BEGIN;

-- ── 1. El balance del mes, para quien la función que llama deje pasar ────────
{fn}
REVOKE ALL ON FUNCTION public.billing_balance_json(uuid, date) FROM PUBLIC, anon, authenticated;

-- El jefe: como siempre (0094/0103). -- 0195: el cuerpo vive en billing_balance_json.
CREATE OR REPLACE FUNCTION public.admin_billing_balance(p_month date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org uuid := public.current_user_org();
BEGIN
  PERFORM public.billing_assert_admin_of(v_org);
  RETURN public.billing_balance_json(v_org, p_month);   -- 0195
END;
$$;
REVOKE ALL ON FUNCTION public.admin_billing_balance(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_billing_balance(date) TO authenticated;

-- ── 2. Finanzas: el mismo balance, de su organización ────────────────────────
-- payout_actor (0188) exige la cuenta activa y uno de estos perfiles; a cualquier
-- otro (conductor, tripulante, cuenta suspendida) le responde «No tienes permiso».
CREATE OR REPLACE FUNCTION public.finanzas_billing_balance(p_month date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me public.profiles := public.payout_actor(ARRAY['admin', 'finanzas']);
BEGIN
  RETURN public.billing_balance_json(me.organization_id, p_month);
END;
$$;
REVOKE ALL ON FUNCTION public.finanzas_billing_balance(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finanzas_billing_balance(date) TO authenticated;

-- ── 3. Los comprobantes (la tabla): finanzas lee los de su organización ──────
-- payout_reader_org() (0188) = la organización de quien llama SOLO si es jefe o
-- finanzas con la cuenta activa; NULL para cualquier otro, y con NULL no pasa
-- ninguna fila. El jefe ya los leía (p_billing_proofs_select_admin): para él no
-- cambia nada. Sigue sin haber INSERT/UPDATE/DELETE directos para nadie (0090).
DROP POLICY IF EXISTS p_billing_proofs_select_finanzas ON public.billing_proofs;
CREATE POLICY p_billing_proofs_select_finanzas ON public.billing_proofs FOR SELECT TO authenticated
  USING (organization_id = (SELECT public.payout_reader_org()));

-- ── 4. Los archivos: finanzas abre los de su organización ────────────────────
-- Ruta: {{org}}/{{profile del tripulante}}/{{cuenta}}/{{archivo}} (0090). Solo SELECT:
-- es lo que pide el enlace firmado. Subir sigue siendo del tripulante (0090) y
-- del jefe (0115); nadie reemplaza ni borra desde la app.
DROP POLICY IF EXISTS p_payment_proofs_select_finanzas ON storage.objects;
CREATE POLICY p_payment_proofs_select_finanzas ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'payment-proofs'
    AND (storage.foldername(name))[1] = (SELECT public.payout_reader_org())::text);

NOTIFY pgrst, 'reload schema';

COMMIT;
"""

DOWN_SQL = f"""-- Deshace 0195 (finanzas ve las cuentas de cobro y los comprobantes). No toca datos.
-- admin_billing_balance vuelve a ser la de 0103, completa (generado por _gen-0195.py).
BEGIN;

DROP POLICY IF EXISTS p_payment_proofs_select_finanzas ON storage.objects;
DROP POLICY IF EXISTS p_billing_proofs_select_finanzas ON public.billing_proofs;
DROP FUNCTION IF EXISTS public.finanzas_billing_balance(date);

{original}
REVOKE ALL ON FUNCTION public.admin_billing_balance(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_billing_balance(date) TO authenticated;

DROP FUNCTION IF EXISTS public.billing_balance_json(uuid, date);

NOTIFY pgrst, 'reload schema';
COMMIT;
"""

(MIG / '0195_finanzas_ve_cobros.sql').write_text(UP)
(DOWN / '0195_finanzas_ve_cobros.down.sql').write_text(DOWN_SQL)
print(f'0195 generada · cuerpo de 0103: {len(cuerpo.splitlines())} líneas, md5 {md5}')
