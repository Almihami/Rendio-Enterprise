// Prueba LOCAL de 0187 + 0188 (perfil finanzas y Caja) en un Postgres en memoria
// (PGlite): no toca dev ni prod. Monta un esquema mínimo con el enum de verdad,
// corre las dos migraciones (la 0188 dos veces: es idempotente), recorre lo que
// hace el jefe y lo que hace finanzas, comprueba que conductores y tripulantes no
// ven nada, y al final corre los dos down.
// Uso: node _verify-0188-pglite.mjs <carpeta con node_modules/@electric-sql/pglite>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const mods = process.argv[2];
if (!mods) { console.error('Falta la carpeta que tiene node_modules/@electric-sql/pglite'); process.exit(2); }
const { PGlite } = await import(pathToFileURL(join(mods, 'node_modules/@electric-sql/pglite/dist/index.js')).href);
const here = fileURLToPath(new URL('../', import.meta.url));
const leer = (p) => readFileSync(join(here, p), 'utf8');
const UP87 = leer('supabase/migrations/0187_perfil_finanzas.sql');
const UP88 = leer('supabase/migrations/0188_caja.sql');
const DOWN88 = leer('down_migrations/0188_caja.down.sql');
const DOWN87 = leer('down_migrations/0187_perfil_finanzas.down.sql');

const ESQUEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE SCHEMA auth; CREATE SCHEMA storage;
  GRANT USAGE ON SCHEMA auth, storage TO anon, authenticated;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('t.uid', true), '')::uuid $$;
  CREATE TYPE public.user_role AS ENUM ('admin', 'driver', 'auxiliar');
  CREATE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
  CREATE TABLE public.organizations (id uuid PRIMARY KEY, name text, timezone text NOT NULL DEFAULT 'America/Bogota');
  CREATE TABLE public.profiles (id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES public.organizations(id),
    role public.user_role NOT NULL, full_name text NOT NULL, phone text, is_active boolean NOT NULL DEFAULT true, deleted_at timestamptz,
    is_coordinator boolean NOT NULL DEFAULT false, can_coordinate boolean NOT NULL DEFAULT false,
    receives_ops_alerts boolean NOT NULL DEFAULT false, suspended_reason text, suspended_at timestamptz);
  -- Igual que en producción: el rol sale de profiles cuando el token no lo trae.
  CREATE FUNCTION public.current_user_org() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT organization_id FROM public.profiles WHERE id = auth.uid() $$;
  CREATE FUNCTION public.current_user_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT role::text FROM public.profiles WHERE id = auth.uid() AND deleted_at IS NULL AND NOT (role = 'admin' AND is_active IS FALSE) $$;
  CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), profile_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id));
  CREATE TABLE public.shifts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id));
  -- Como en la base de verdad: hay tablas que cuelgan de la ficha con CASCADE o SET NULL.
  CREATE TABLE public.reward_redemptions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE);
  CREATE TABLE public.route_trip_legs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid REFERENCES public.driver_profiles(id) ON DELETE SET NULL);
  CREATE TABLE public.vehicles (id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES public.organizations(id),
    internal_code text NOT NULL, license_plate text NOT NULL, deleted_at timestamptz);
  CREATE TABLE public.route_assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid,
    planned_start_at timestamptz, manual_day date, delegated_at timestamptz, delegate_name text, delegate_phone text);
  CREATE TABLE public.audit_events (id bigserial PRIMARY KEY, actor_profile_id uuid, event_type text NOT NULL, entity_type text NOT NULL,
    entity_id uuid NOT NULL, payload jsonb, created_at timestamptz NOT NULL DEFAULT now());
  CREATE FUNCTION public._admin_target(p_target uuid) RETURNS public.profiles LANGUAGE plpgsql SECURITY DEFINER AS $$
    DECLARE me public.profiles; t public.profiles;
    BEGIN
      SELECT * INTO me FROM public.profiles WHERE id = auth.uid();
      IF me.id IS NULL OR me.role <> 'admin' OR me.is_active IS FALSE OR me.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Solo un administrador activo puede hacer esto' USING ERRCODE = '42501'; END IF;
      SELECT * INTO t FROM public.profiles WHERE id = p_target;
      IF t.id IS NULL OR t.organization_id IS DISTINCT FROM me.organization_id THEN
        RAISE EXCEPTION 'Usuario no encontrado' USING ERRCODE = 'P0002'; END IF;
      RETURN t;
    END $$;
  CREATE TABLE public._revocadas (id uuid);
  CREATE FUNCTION public._revoke_sessions(p_user uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ INSERT INTO public._revocadas VALUES (p_user) $$;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT ON storage.objects TO authenticated;
  CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
    SELECT (string_to_array(name, '/'))[1 : greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
`;

const db = new PGlite();
let ok = 0, mal = 0;
const check = (c, t, d) => { c ? ok++ : mal++; console.log((c ? '  ✓ ' : '  ✗ ') + t + (!c && d !== undefined ? ' → ' + JSON.stringify(d) : '')); };
const q = async (s, v) => (await db.query(s, v)).rows;
const one = async (s, v) => { const r = await q(s, v); return r[0] ? Object.values(r[0])[0] : undefined; };
const soy = async (uid) => { await db.query(`SELECT set_config('t.uid', $1, false)`, [uid || '']); };
const falla = async (s, v) => { try { await db.query(s, v); return null; } catch (e) { return e; } };
// Lo que ve la sesión de la app (rol authenticated, con RLS), no el dueño.
const comoSesion = async (s, v) => { await db.exec('SET ROLE authenticated'); try { return await q(s, v); } finally { await db.exec('RESET ROLE'); } };

const ORG = '00000000-0000-0000-0000-0000000000a1', ORG2 = '00000000-0000-0000-0000-0000000000a2';
const JEFE = '00000000-0000-0000-0000-00000000000a', JEFE2 = '00000000-0000-0000-0000-00000000000b';
const FINANZAS = '00000000-0000-0000-0000-0000000000f1', NUEVA = '00000000-0000-0000-0000-0000000000f2';
const CHOFER = '00000000-0000-0000-0000-0000000000d1', VIEJO = '00000000-0000-0000-0000-0000000000d2';
const LAURA = '00000000-0000-0000-0000-0000000000c1', FIN2 = '00000000-0000-0000-0000-0000000000f9';
const CANJES = '00000000-0000-0000-0000-0000000000d3', TRAMOS = '00000000-0000-0000-0000-0000000000d4';
const CARRO = '00000000-0000-0000-0000-0000000000e1', CARRO2 = '00000000-0000-0000-0000-0000000000e2';

console.log('\n0187 · el perfil nuevo');
await db.exec(ESQUEMA);
await db.exec(UP87);
await db.exec(UP87);
check((await one(`SELECT string_agg(enumlabel, ',' ORDER BY enumsortorder) FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'user_role'`)) === 'admin,driver,auxiliar,finanzas',
  'el enum queda admin, driver, auxiliar, finanzas (y correrla dos veces no falla)');

await db.exec(`
  INSERT INTO public.organizations (id, name) VALUES ('${ORG}', 'Rendio'), ('${ORG2}', 'Otra');
  INSERT INTO public.profiles (id, organization_id, role, full_name) VALUES
    ('${JEFE}', '${ORG}', 'admin', 'Julián Jefe'), ('${JEFE2}', '${ORG2}', 'admin', 'Jefe de Otra'),
    ('${NUEVA}', '${ORG}', 'driver', 'Sofía Nueva'), ('${CHOFER}', '${ORG}', 'driver', 'Carlos Conductor'),
    ('${VIEJO}', '${ORG}', 'driver', 'Conductor Con Historia'), ('${LAURA}', '${ORG}', 'auxiliar', 'Laura Tripulante'),
    ('${FIN2}', '${ORG2}', 'finanzas', 'Finanzas de Otra'),
    ('${CANJES}', '${ORG}', 'driver', 'Conductor Con Canjes'), ('${TRAMOS}', '${ORG}', 'driver', 'Conductor Con Tramos');
  INSERT INTO public.driver_profiles (profile_id) VALUES ('${NUEVA}'), ('${CHOFER}'), ('${VIEJO}'), ('${CANJES}'), ('${TRAMOS}');
  INSERT INTO public.shifts (driver_profile_id) SELECT id FROM public.driver_profiles WHERE profile_id = '${VIEJO}';
  INSERT INTO public.reward_redemptions (driver_profile_id) SELECT id FROM public.driver_profiles WHERE profile_id = '${CANJES}';
  INSERT INTO public.route_trip_legs (driver_id) SELECT id FROM public.driver_profiles WHERE profile_id = '${TRAMOS}';
  INSERT INTO public.vehicles (id, organization_id, internal_code, license_plate) VALUES
    ('${CARRO}', '${ORG}', 'C1', 'ABC123'), ('${CARRO2}', '${ORG2}', 'X1', 'ZZZ999');
`);

console.log('\n0188 · se aplica y es idempotente');
await db.exec(UP88);
await db.exec(UP88);
check((await one(`SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('payout_payees', 'payout_requests')`)) === 2, 'existen las dos tablas');
check((await one(`SELECT count(*)::int FROM pg_class WHERE relname IN ('payout_payees', 'payout_requests') AND relrowsecurity`)) === 2, 'las dos tienen RLS encendido');
check((await one(`SELECT public FROM storage.buckets WHERE id = 'payout-proofs'`)) === false, 'el bucket de comprobantes es privado');

console.log('\nLa cuenta de finanzas');
await soy(JEFE);
check(!(await falla(`SELECT public.admin_set_finanzas($1)`, [NUEVA])), 'el jefe convierte una cuenta de conductor recién creada');
check((await one(`SELECT role::text FROM public.profiles WHERE id = $1`, [NUEVA])) === 'finanzas', 'queda con perfil finanzas');
check((await one(`SELECT count(*)::int FROM public.driver_profiles WHERE profile_id = $1`, [NUEVA])) === 0, 'ya no tiene ficha de conductor');
check((await one(`SELECT count(*)::int FROM public._revocadas WHERE id = $1`, [NUEVA])) === 1, 'se le cierran las sesiones');
check((await one(`SELECT count(*)::int FROM public.audit_events WHERE event_type = 'role_changed' AND entity_id = $1`, [NUEVA])) === 1, 'queda en la bitácora');
check(!(await falla(`SELECT public.admin_set_finanzas($1)`, [NUEVA])), 'repetirlo no hace nada ni falla');
check(/ya trabajó como conductor/.test(((await falla(`SELECT public.admin_set_finanzas($1)`, [VIEJO])) || {}).message || ''), 'un conductor con turnos NO se convierte');
check((await one(`SELECT role::text FROM public.profiles WHERE id = $1`, [VIEJO])) === 'driver', '…y sigue siendo conductor con su ficha');
// Lo que se borraría callado (CASCADE) o quedaría suelto (SET NULL) también frena.
check(/ya trabajó como conductor/.test(((await falla(`SELECT public.admin_set_finanzas($1)`, [CANJES])) || {}).message || ''), 'uno que solo tiene canjes de recompensas (CASCADE) tampoco se convierte');
check((await one(`SELECT count(*)::int FROM public.reward_redemptions r JOIN public.driver_profiles d ON d.id = r.driver_profile_id WHERE d.profile_id = $1`, [CANJES])) === 1, '…y su canje sigue ahí, con su ficha');
check(/ya trabajó como conductor/.test(((await falla(`SELECT public.admin_set_finanzas($1)`, [TRAMOS])) || {}).message || ''), 'uno que solo tiene tramos de ruta (SET NULL) tampoco');
check((await one(`SELECT count(*)::int FROM public.route_trip_legs l JOIN public.driver_profiles d ON d.id = l.driver_id WHERE d.profile_id = $1`, [TRAMOS])) === 1, '…y su tramo sigue ligado a él');
check((await one(`SELECT count(*)::int FROM public.profiles WHERE id IN ($1, $2) AND role = 'driver'`, [CANJES, TRAMOS])) === 2, '…los dos siguen de conductores');
check(!!(await falla(`SELECT public.admin_set_finanzas($1)`, [LAURA])), 'un tripulante no se convierte');
check(!!(await falla(`SELECT public.admin_set_finanzas($1)`, [JEFE])), 'el jefe no se cambia a sí mismo');
check(!!(await falla(`SELECT public.admin_set_finanzas($1)`, [FIN2])), 'ni toca una cuenta de otra organización');
await soy(CHOFER);
check(!!(await falla(`SELECT public.admin_set_finanzas($1)`, [CHOFER])), 'un conductor no puede usar esa función');
await db.exec(`UPDATE public.profiles SET id = '${FINANZAS}' WHERE id = '${NUEVA}'`);

console.log('\nEl jefe pide pagos');
await soy(JEFE);
const pedir = async (o) => one(`SELECT public.admin_payout_request($1::jsonb)`, [JSON.stringify(o)]);
const arreglo = await pedir({ kind: 'repair', amount_cop: 250000, vehicle_id: CARRO, note: 'Cambio de pastas',
  payee: { name: 'Taller El Punto', pay_method: 'savings', bank: 'Bancolombia', account_number: '000 000 0000', holder_name: 'Taller El Punto', holder_doc: '900000000' } });
check(arreglo.status === 'pending' && arreglo.amount_cop === 250000 && arreglo.created === true, 'un arreglo con beneficiario nuevo queda pendiente');
check(arreglo.pay_to.account_number === '000 000 0000' && arreglo.pay_to.bank === 'Bancolombia', 'el pedido guarda a dónde se paga');
check(arreglo.vehicle && arreglo.vehicle.plate === 'ABC123', 'y el carro');
check(arreglo.requested_by_name === 'Julián Jefe', 'y quién lo pidió');
let e = await falla(`SELECT public.admin_payout_request($1::jsonb)`, [JSON.stringify({ kind: 'other', amount_cop: 10000, payee_id: arreglo.payee_id })]);
check(e && /Otro/.test(e.message), '«Otro» sin decir qué es NO se guarda', e && e.message);
e = await falla(`SELECT public.admin_payout_request($1::jsonb)`, [JSON.stringify({ kind: 'other', kind_note: ' x ', amount_cop: 10000, payee_id: arreglo.payee_id })]);
check(!!e, 'ni con una nota de una letra');
const otro = await pedir({ kind: 'other', kind_note: 'Parqueadero del aeropuerto', amount_cop: 18000, payee_id: arreglo.payee_id });
check(otro.kind_note === 'Parqueadero del aeropuerto', '«Otro» con su explicación sí');
e = await falla(`INSERT INTO public.payout_requests (organization_id, kind, payee_id, pay_to, amount_cop, requested_by) VALUES ($1, 'other', $2, '{}', 5, $3)`, [ORG, arreglo.payee_id, JEFE]);
check(e && /otro_dice_que/.test(e.message), 'lo mismo lo cuida la tabla, no solo la función', e && e.message);
for (const [malo, t] of [[{ kind: 'repair', amount_cop: 0, payee_id: arreglo.payee_id }, 'valor en cero'], [{ kind: 'repair', amount_cop: '12a', payee_id: arreglo.payee_id }, 'valor con letras'],
  [{ kind: 'repair', amount_cop: 5000 }, 'sin beneficiario'], [{ kind: 'viaje', amount_cop: 5000, payee_id: arreglo.payee_id }, 'tipo desconocido'],
  [{ kind: 'repair', amount_cop: 5000, payee_id: arreglo.payee_id, vehicle_id: CARRO2 }, 'carro de otra organización'],
  [{ kind: 'repair', amount_cop: 5000, source: 'delegation', payee_id: arreglo.payee_id }, 'origen delegada con otro tipo']]) {
  check(!!(await falla(`SELECT public.admin_payout_request($1::jsonb)`, [JSON.stringify(malo)])), 'rechaza: ' + t);
}
check((await one(`SELECT count(*)::int FROM public.payout_payees WHERE organization_id = $1`, [ORG])) === 1, 'el taller quedó guardado una sola vez');
const otraVez = await pedir({ kind: 'part', amount_cop: 90000, payee: { name: 'taller el punto' } });
check(otraVez.payee_id === arreglo.payee_id && otraVez.pay_to.account_number === '000 000 0000', 'pedirle otra vez por el nombre reusa su cuenta, sin borrarla');

console.log('\nLa delegada con valor');
const felix = { name: 'Félix R.', phone: '300 123 4567', pay_method: 'nequi', account_number: '3001234567' };
const d1 = await pedir({ kind: 'delegation', source: 'delegation', source_ref: '2026-11-28|C1|280', source_label: 'Vuelta de las 4:40 a. m.', service_date: '2026-11-28', amount_cop: 40000, payee: felix });
check(d1.created === true && d1.source === 'delegation', 'la delegada crea su pedido');
const d1b = await pedir({ kind: 'delegation', source: 'delegation', source_ref: '2026-11-28|C1|280', source_label: 'Vuelta de las 4:40 a. m.', service_date: '2026-11-28', amount_cop: 45000, payee: { name: 'Felix R', phone: '+57 3001234567' } });
check(d1b.created === false && d1b.id === d1.id && d1b.amount_cop === 45000, 'delegar otra vez la misma vuelta ACTUALIZA el pedido (no lo duplica)');
check(d1b.pay_to.account_number === '3001234567', 'y reconoce a la persona por el teléfono aunque venga con +57');
check((await one(`SELECT count(*)::int FROM public.payout_payees WHERE organization_id = $1`, [ORG])) === 2, 'sin crear un beneficiario repetido');
await db.exec(`
  INSERT INTO public.route_assignments (organization_id, planned_start_at, delegated_at, delegate_name, delegate_phone) VALUES
    ('${ORG}', '2026-11-28 04:40-05', now(), 'Félix R.', '3001234567'),
    ('${ORG}', '2026-11-28 22:00-05', now(), 'Félix R.', '300 123 4567'),
    ('${ORG}', '2026-11-29 02:30-05', now(), 'Marta L.', NULL),
    ('${ORG}', '2026-11-29 05:00-05', NULL, NULL, NULL),
    ('${ORG2}', '2026-11-28 04:40-05', now(), 'De Otra', '3110000000');
`);
let chk = await one(`SELECT public.admin_payout_delegations_check('2026-11-27', '2026-11-30')`);
check(chk.length === 2, 'el control encuentra dos descuadres', chk);
check(chk.some((x) => x.name === 'Félix R.' && x.day === '2026-11-28' && x.delegated === 2 && x.requested === 1), 'Félix: 2 delegadas el 28 y solo 1 pago pedido');
check(chk.some((x) => x.name === 'Marta L.' && x.delegated === 1 && x.requested === 0), 'Marta: 1 delegada sin pago pedido');
await pedir({ kind: 'delegation', source: 'delegation', source_ref: '2026-11-28|C1|1320', service_date: '2026-11-28', amount_cop: 50000, payee: felix });
const dm = await pedir({ kind: 'delegation', source: 'delegation', source_ref: '2026-11-29|C1|150', service_date: '2026-11-29', amount_cop: 40000, payee: { name: 'Marta L.' } });
chk = await one(`SELECT public.admin_payout_delegations_check('2026-11-27', '2026-11-30')`);
check(chk.length === 0, 'con los pagos pedidos, el control queda en cero', chk);
await db.exec(`DELETE FROM public.route_assignments WHERE delegate_name = 'Marta L.'`);
chk = await one(`SELECT public.admin_payout_delegations_check('2026-11-27', '2026-11-30')`);
check(chk.length === 1 && chk[0].delegated === 0 && chk[0].requested === 1, 'si la delegada desaparece, avisa que sobra un pago pedido', chk);

console.log('\nAnular');
const anulado = await one(`SELECT public.admin_payout_cancel($1, $2)`, [dm.id, 'La vuelta se devolvió']);
check(anulado.status === 'cancelled' && anulado.cancel_reason === 'La vuelta se devolvió' && anulado.cancelled_by_name === 'Julián Jefe', 'el jefe anula un pendiente y queda quién y por qué');
chk = await one(`SELECT public.admin_payout_delegations_check('2026-11-27', '2026-11-30')`);
check(chk.length === 0, 'el anulado deja de contar en el control');
const dm2 = await pedir({ kind: 'delegation', source: 'delegation', source_ref: '2026-11-29|C1|150', service_date: '2026-11-29', amount_cop: 40000, payee: { name: 'Marta L.' } });
check(dm2.created === true && dm2.id !== dm.id, 'la misma vuelta se puede volver a pedir después de anulada');
await one(`SELECT public.admin_payout_cancel($1, $2)`, [dm2.id, '']);

console.log('\nFinanzas ve y paga');
await soy(FINANZAS);
let ov = await one(`SELECT public.payout_overview()`);
check(ov.role === 'finanzas' && ov.pending.length === 5 && ov.paid.length === 0, 've los 5 pendientes', { p: ov.pending.length });
check(ov.cancelled.length === 0, 'no ve los anulados (eso es del jefe)');
check(ov.pending.every((r) => r.pay_to && r.pay_to.name), 'cada uno con a quién se le paga');
check((await comoSesion(`SELECT count(*)::int AS n FROM public.payout_requests`))[0].n === 7, 'por la tabla también lee los de su organización (5 pendientes + 2 anulados)');
check(!!(await falla(`SELECT public.admin_payout_request($1::jsonb)`, [JSON.stringify({ kind: 'repair', amount_cop: 5000, payee_id: arreglo.payee_id })])), 'finanzas NO pide pagos');
check(!!(await falla(`SELECT public.admin_payout_cancel($1, 'x')`, [arreglo.id])), 'ni anula');
check(!!(await falla(`SELECT public.admin_payout_save_payee($1::jsonb)`, [JSON.stringify({ id: arreglo.payee_id, name: 'Taller El Punto', account_number: '999' })])), 'ni cambia la cuenta de un beneficiario');
check(!!(await falla(`SELECT public.admin_payout_form()`)), 'ni abre el formulario del jefe');
check(!!(await falla(`SELECT public.admin_payout_delegations_check('2026-11-27', '2026-11-30')`)), 'ni ve el control de delegadas');
await db.exec('SET ROLE authenticated');
e = await falla(`UPDATE public.payout_requests SET status = 'paid'`);
const eIns = await falla(`INSERT INTO storage.objects (bucket_id, name) VALUES ('payout-proofs', '${ORG2}/pagos/ajeno.jpg')`);
const eOk = await falla(`INSERT INTO storage.objects (bucket_id, name) VALUES ('payout-proofs', '${ORG}/pagos/felix.jpg')`);
await db.exec('RESET ROLE');
check(!!e, 'no puede escribir directo en la tabla');
check(!!eIns, 'no sube comprobantes a la carpeta de otra organización');
check(!eOk, 'sí sube a la de la suya', eOk && eOk.message);

const idsFelix = ov.pending.filter((r) => r.pay_to.name === 'Félix R.').map((r) => r.id);
check(idsFelix.length === 2, 'Félix tiene dos delegadas por pagar');
e = await falla(`SELECT public.payout_mark_paid($1::uuid[], NULL, 'Ahorros', NULL)`, [idsFelix]);
check(e && /comprobante/.test(e.message), 'sin comprobante no deja marcar pagado', e && e.message);
e = await falla(`SELECT public.payout_mark_paid($1::uuid[], $2, 'Ahorros', NULL)`, [idsFelix, `${ORG}/pagos/no-existe.jpg`]);
check(e && /No encontré/.test(e.message), 'ni con un comprobante que no se subió');
e = await falla(`SELECT public.payout_mark_paid($1::uuid[], $2, 'Ahorros', NULL)`, [idsFelix, `${ORG2}/pagos/ajeno.jpg`]);
check(!!e, 'ni con uno de otra organización');
e = await falla(`SELECT public.payout_mark_paid($1::uuid[], $2, 'Ahorros', (now() + interval '3 days')::date)`, [idsFelix, `${ORG}/pagos/felix.jpg`]);
check(!!e, 'ni con una fecha futura');
const pago = await one(`SELECT public.payout_mark_paid($1::uuid[], $2, 'Ahorros ••• 0000', NULL)`, [idsFelix, `${ORG}/pagos/felix.jpg`]);
check(pago.paid === 2, 'las dos delegadas de Félix se pagan con UN comprobante');
check((await one(`SELECT count(DISTINCT payment_batch)::int FROM public.payout_requests WHERE id = ANY($1::uuid[])`, [idsFelix])) === 1, 'y quedan amarradas al mismo pago');
e = await falla(`SELECT public.payout_mark_paid($1::uuid[], $2, 'Ahorros', NULL)`, [idsFelix, `${ORG}/pagos/felix.jpg`]);
check(e && /ya no está pendiente/.test(e.message), 'no se paga dos veces lo mismo');
e = await falla(`SELECT public.payout_mark_paid($1::uuid[], NULL, 'Efectivo', NULL, true)`, [[otro.id]]);
check(!e, 'en efectivo se marca sin comprobante', e && e.message);
ov = await one(`SELECT public.payout_overview()`);
check(ov.pending.length === 2 && ov.paid.length === 3, 'quedan 2 pendientes y 3 pagados', { p: ov.pending.length, g: ov.paid.length });
check(ov.paid.every((r) => r.paid_by_name === 'Sofía Nueva' && r.paid_on), 'cada pagado dice quién pagó y qué día');
check((await one(`SELECT count(*)::int FROM public.audit_events WHERE event_type = 'payout_paid'`)) === 3, 'y queda en la bitácora');

console.log('\nEl jefe después');
await soy(JEFE);
e = await falla(`SELECT public.admin_payout_cancel($1, 'tarde')`, [idsFelix[0]]);
check(e && /ya se hizo/.test(e.message), 'un pago hecho no se anula');
e = await falla(`SELECT public.admin_payout_request($1::jsonb)`, [JSON.stringify({ kind: 'delegation', source: 'delegation', source_ref: '2026-11-28|C1|280', service_date: '2026-11-28', amount_cop: 40000, payee: felix })]);
check(e && /ya se hizo/.test(e.message), 'ni se vuelve a pedir una delegada ya pagada');
ov = await one(`SELECT public.payout_overview()`);
check(ov.role === 'admin' && ov.cancelled.length === 2, 'el jefe sí ve los anulados');
check(!(await falla(`SELECT public.payout_mark_paid($1::uuid[], $2, 'Ahorros', NULL)`, [[arreglo.id], `${ORG}/pagos/felix.jpg`])), 'y también puede marcar pagado');
const form = await one(`SELECT public.admin_payout_form()`);
check(form.payees.length === 3 && form.vehicles.length === 1 && form.vehicles[0].plate === 'ABC123', 'el formulario trae los beneficiarios y solo los carros de la organización');

console.log('\nQuién NO ve nada');
for (const [uid, quien] of [[CHOFER, 'un conductor'], [LAURA, 'una tripulante'], ['', 'alguien sin sesión']]) {
  await soy(uid);
  check(!!(await falla(`SELECT public.payout_overview()`)), quien + ' no abre la Caja');
  check((await comoSesion(`SELECT count(*)::int AS n FROM public.payout_requests`))[0].n === 0, quien + ' no lee los pagos');
  check((await comoSesion(`SELECT count(*)::int AS n FROM public.payout_payees`))[0].n === 0, quien + ' no lee las cuentas');
  check(!!(await falla(`SELECT public.payout_mark_paid($1::uuid[], NULL, 'x', NULL, true)`, [[otraVez.id]])), quien + ' no marca pagado');
}
await soy(JEFE2);
check((await one(`SELECT public.payout_overview()`)).pending.length === 0, 'el jefe de otra organización no ve los pagos de esta');
check((await comoSesion(`SELECT count(*)::int AS n FROM public.payout_requests`))[0].n === 0, 'ni por la tabla');
check(!!(await falla(`SELECT public.payout_mark_paid($1::uuid[], NULL, 'x', NULL, true)`, [[otraVez.id]])), 'ni puede marcarlos');
await db.exec(`UPDATE public.profiles SET is_active = false WHERE id = '${FINANZAS}'`);
await soy(FINANZAS);
check(!!(await falla(`SELECT public.payout_overview()`)), 'finanzas suspendida ya no abre la Caja');
check((await comoSesion(`SELECT count(*)::int AS n FROM public.payout_requests`))[0].n === 0, 'ni lee la tabla');
await db.exec(`UPDATE public.profiles SET is_active = true WHERE id = '${FINANZAS}'`);

console.log('\nDown');
await db.exec(DOWN88);
check((await one(`SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'payout%'`)) === 0, 'el down de la 0188 quita las tablas');
check((await one(`SELECT count(*)::int FROM pg_proc WHERE proname LIKE '%payout%' OR proname = 'admin_set_finanzas'`)) === 0, 'y todas las funciones');
check((await one(`SELECT count(*)::int FROM pg_policies WHERE policyname LIKE 'p_payout%'`)) === 0, 'y las políticas del bucket');
await db.exec(DOWN87);
check((await one(`SELECT count(*)::int FROM public.profiles WHERE role::text = 'finanzas' AND is_active`)) === 0, 'el down de la 0187 deja suspendidas las cuentas de finanzas');
await db.exec(UP88);
check((await one(`SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'payout%'`)) === 2, 'y la 0188 se puede volver a aplicar');

console.log(`\n${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
