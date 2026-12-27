// 0205 · Operación nueva — verificación en la base LOCAL (PGlite). Sin red.
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0205-pglite.mjs
// Gente FICTICIA. Qué NO cubre: PostgREST y el JWT real, la app, el push de verdad.
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const MIG = path.join(AQUI, '..', 'supabase', 'migrations', '0205_operacion_nueva.sql');
const DOWN = path.join(AQUI, '..', 'down_migrations', '0205_operacion_nueva.down.sql');
const { db } = await abrirBase({ hasta: 204 });
const q = async (s, p) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0];
let ok = 0; const fallas = [];
const t = (n, c, d = '') => { if (c) ok++; else fallas.push(n); console.log(`  ${c ? '✓' : '✗'} ${n}${!c && d !== '' ? ' → ' + JSON.stringify(d) : ''}`); };
const como = (u) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [u ? JSON.stringify({ sub: u, role: 'authenticated' }) : '']);
const rpc = async (c, fn, ...a) => { await como(c.u); const r = (await one(`SELECT public.${fn}(${a.map((_, i) => '$' + (i + 1)).join(',')}) r`, a)).r; await como(null); return r; };
const falla = async (fn) => { await db.exec('SAVEPOINT z'); try { await fn(); await db.exec('RELEASE SAVEPOINT z'); return null; } catch (e) { await db.exec('ROLLBACK TO SAVEPOINT z'); await como(null); return e.message; } };
async function caso(n, fn) { console.log('\n' + n); await db.exec('BEGIN'); try { await fn(); } catch (e) { t('el caso corre sin romperse', false, e.message + ' ' + String(e.where || '').split('\n')[0]); } finally { await db.exec('ROLLBACK'); await como(null); } }

const n1 = await aplicar(db, MIG);
t(`0205 se aplica entera (${n1})`, n1 > 0); t('y dos veces', (await aplicar(db, MIG)) === n1);
const priv = async (rol, f) => (await one(`SELECT has_function_privilege($1,$2,'EXECUTE') ok`, [rol, f])).ok;
for (const f of ['driver_op_board()', 'driver_pase_opciones(uuid,uuid)', 'driver_pase_crear(uuid,uuid,uuid,uuid)', 'driver_pase_cancelar(uuid)', 'driver_pase_responder(uuid,boolean)', 'driver_llegada_pasar(uuid,uuid,uuid)', 'driver_llegada_ordenar(uuid,uuid[])', 'driver_vuelta_deshacer_inicio(uuid)'])
  t(`${f}: la app sí, anónimo no`, await priv('authenticated', 'public.' + f) && !(await priv('anon', 'public.' + f)));
for (const f of ['pase_vigente(public.vuelta_pases)', 'pase_texto(uuid,uuid)', 'pase_alcanza(uuid,uuid,uuid)', 'pase_dar_vuelta(uuid,uuid,text)']) t(`${f}: cerrada a la app`, !(await priv('authenticated', 'public.' + f)) && !(await priv('anon', 'public.' + f)));
t('la tabla de peticiones no se lee desde la app', (await one(`SELECT has_table_privilege('authenticated','public.vuelta_pases','SELECT') ok`)).ok === false);
t('los interruptores nacen apagados', await (async () => { const s = await one(`SELECT asignacion_lista a, operacion_nueva o FROM public.app_settings WHERE id='singleton'`); return s.a === false && s.o === false; })());

const HOY = Date.now();
async function mundo() {
  await q(`SELECT set_config('rendio.no_acomodar','on',true)`);
  const fx = await fixtures(db), en = (m) => new Date(HOY + m * 60000).toISOString();
  const jefe = { u: await user(db, fx.org, 'admin', 'Julia Jefa') };
  const R = { olivar: [fx.olivar, 6.1523, -75.3781], llano: [fx.llano, 6.1175, -75.4152] };
  R.marinilla = [(await one(`INSERT INTO public.residences (organization_id,name,latitude,longitude,sector) VALUES ($1,'Torres de Marinilla',6.174,-75.334,'Marinilla') RETURNING id`, [fx.org])).id, 6.174, -75.334];
  let n = 0;
  const conductor = async (nombre, placa) => {
    const u = await user(db, fx.org, 'driver', nombre), dp = (await one(`INSERT INTO public.driver_profiles (profile_id) VALUES ($1) RETURNING id`, [u])).id;
    const veh = (await one(`INSERT INTO public.vehicles (organization_id,internal_code,license_plate) VALUES ($1,$2,$2) RETURNING id`, [fx.org, placa])).id;
    await q(`INSERT INTO public.shifts (organization_id,driver_id,vehicle_id,status,start_at) VALUES ($1,$2,$3,'active',$4::timestamptz)`, [fx.org, dp, veh, en(-120)]);
    return { u, dp, veh, nombre };
  };
  const persona = async (nombre, conj, dir, m, vuelo) => {
    const u = await user(db, fx.org, 'auxiliar', nombre + ' Prueba' + (++n)), a = (await one(`INSERT INTO public.auxiliar_profiles (profile_id,residence_id) VALUES ($1,$2) RETURNING id`, [u, R[conj][0]])).id;
    const r = (await one(`INSERT INTO public.reservations (auxiliar_profile_id,direction,status_h2a,status_a2h,required_arrival_at,pickup_address,pickup_latitude,pickup_longitude,residence_id,service_level,flight_code)
      VALUES ($1,$2,$3,$4,$5::timestamptz,$6,$7,$8,$9,'shared',$10) RETURNING id`, [a, dir, dir === 'home_to_airport' ? 'requested' : null, dir === 'airport_to_home' ? 'scheduled' : null, en(m), conj, R[conj][1], R[conj][2], R[conj][0], vuelo || null])).id;
    return { nombre, r, u };
  };
  const ruta = async (dir, m, o, ps) => {
    const ra = (await one(`INSERT INTO public.route_assignments (direction,status,planned_start_at,organization_id,pool,driver_profile_id,manual_day) VALUES ($1,'planned',$2::timestamptz,$3,$4,$5,(now() AT TIME ZONE 'America/Bogota')::date) RETURNING id`, [dir, en(m), fx.org, !!o.pool, o.dp || null])).id;
    const s = {}; let i = 0;
    for (const p of ps) s[p.p ? p.p.nombre : p.guest] = (await one(`INSERT INTO public.route_stops (route_assignment_id,reservation_id,stop_order,estimated_arrival_at,guest_name,guest_place) VALUES ($1,$2,$3,$4::timestamptz,$5,$6) RETURNING id`,
      [ra, p.p ? p.p.r : null, ++i, p.eta != null ? en(p.eta) : null, p.guest || null, p.guest ? 'Marinilla' : null])).id;
    await q(`SELECT public.route_sync_assigned($1)`, [ra]);
    return { ra, s };
  };
  const de = async (ra) => (await one(`SELECT driver_profile_id d, vehicle_id v, cedida_at c, status FROM public.route_assignments WHERE id=$1`, [ra])) || {};
  const av = async (c, like) => (await one(`SELECT count(*)::int n FROM public.notification_outbox WHERE profile_id=$1 AND title||' '||body ILIKE $2`, [c.u, like])).n;
  return { fx, en, jefe, conductor, persona, ruta, de, av };
}

await caso('1 · El tablero nuevo', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222');
  const p1 = await w.persona('Alicia', 'olivar', 'home_to_airport', 120), p2 = await w.persona('Beto', 'llano', 'home_to_airport', 125);
  const mia = await w.ruta('home_to_airport', 30, { dp: A.dp }, [{ p: p1, eta: 30 }]), libre = await w.ruta('home_to_airport', 35, {}, [{ p: p2, eta: 35 }]);
  const lejos = await w.ruta('home_to_airport', 400, {}, [{ guest: 'Ciro Invitado', eta: 400 }]);
  const b = await rpc(A, 'driver_op_board'), v = (id) => b.vueltas.find((x) => x.id === id);
  t('trae mi vuelta con barrio, hora y coordenada', v(mia.ra).mine && v(mia.ra).stops[0].place && v(mia.ra).stops[0].lat && v(mia.ra).stops[0].rid === p1.r, v(mia.ra));
  t('la que no tiene conductor choca con la mía y dice con cuál', v(libre.ra).tomar && v(libre.ra).tomar.libre === false && !!v(libre.ra).tomar.choca, v(libre.ra).tomar);
  t('…y dice que Bruno sí alcanza', v(libre.ra).tomar.otro && v(libre.ra).tomar.otro.nombre === 'Bruno', v(libre.ra).tomar);
  const el = v(lejos.ra);
  if (el) t('la de más tarde, sin cuenta: la alcanzo', el.tomar.libre === true && el.stops[0].name === 'Ciro Invitado', el);
  t('la mía no se ofrece a sí misma', v(mia.ra).tomar === null);
  t('un jefe no la lee', (await rpc(w.jefe, 'driver_op_board')).day === null);
});

await caso('2 · Pasar la vuelta entera a un compañero, que acepta', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222'), C = await w.conductor('Ciro Tres', 'CCC333');
  const p1 = await w.persona('Alicia', 'olivar', 'home_to_airport', 120), L = await w.ruta('home_to_airport', 60, { dp: A.dp }, [{ p: p1, eta: 60 }, { guest: 'Invitada Prueba', eta: 70 }]);
  const op = await rpc(A, 'driver_pase_opciones', L.ra, null);
  t('opciones: los dos compañeros, libres', op.companeros.length === 2 && op.companeros.every((x) => x.libre) && op.llegadas.length === 0, op);
  const p = await rpc(A, 'driver_pase_crear', L.ra, null, B.dp, null);
  t('sigue siendo de Andrés mientras Bruno acepta', (await w.de(L.ra)).d === A.dp && !!(await w.de(L.ra)).c, p);
  t('a Bruno le llega el aviso; a Ciro no', (await w.av(B, 'Andrés te pasa una vuelta%')) === 1 && (await w.av(C, '%Andrés%')) === 0);
  const bb = await rpc(B, 'driver_op_board'), pb = bb.pases[0];
  t('Bruno la ve para responder, con hora y gente', bb.pases.length === 1 && pb.responde && pb.dirigido && pb.dueno === 'Andrés' && /Alicia, Invitada/.test(pb.quien), pb);
  t('Andrés la ve como suya, esperando a Bruno', (await rpc(A, 'driver_op_board')).pases[0].mio === true && (await rpc(A, 'driver_op_board')).pases[0].para === 'Bruno');
  t('Ciro no la ve ni la puede contestar', (await rpc(C, 'driver_op_board')).pases.length === 0 && /no es para ti/.test(await falla(() => rpc(C, 'driver_pase_responder', p.id, true))));
  await rpc(B, 'driver_pase_responder', p.id, true);
  const d = await w.de(L.ra);
  t('ahora es de Bruno, con su carro', d.d === B.dp && d.v === B.veh && d.c === null, d);
  t('la hora no cambió', Math.abs(Date.parse((await one(`SELECT estimated_arrival_at a FROM public.route_stops WHERE id=$1`, [L.s.Alicia])).a) - (HOY + 60 * 60000)) < 1000);
  t('se enteran Andrés, la tripulante y el jefe', (await w.av(A, 'Bruno aceptó%')) === 1 && (await w.av({ u: p1.u }, 'Te cambiamos el conductor%Bruno%')) === 1 && (await w.av(w.jefe, '%Bruno hace una vuelta de Andrés%')) === 1);
  t('ya no hay petición abierta', (await rpc(B, 'driver_op_board')).pases.length === 0 && /ya la aceptó/i.test(await falla(() => rpc(B, 'driver_pase_responder', p.id, true))));
});

await caso('3 · Al que pueda: el primero que acepta', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222'), C = await w.conductor('Ciro Tres', 'CCC333');
  const L = await w.ruta('home_to_airport', 60, { dp: A.dp }, [{ p: await w.persona('Alicia', 'olivar', 'home_to_airport', 120), eta: 60 }]);
  const p = await rpc(A, 'driver_pase_crear', L.ra, null, null, null);
  t('les avisa a los dos', p.avisados === 2, p);
  await rpc(B, 'driver_pase_responder', p.id, false);
  t('que Bruno diga no, no la cierra', (await rpc(C, 'driver_op_board')).pases.length === 1 && (await w.de(L.ra)).d === A.dp);
  await rpc(C, 'driver_pase_responder', p.id, true);
  t('Ciro la acepta y queda con ella', (await w.de(L.ra)).d === C.dp);
  t('Bruno llega tarde: se lo dice', /ya la aceptó/i.test(await falla(() => rpc(B, 'driver_pase_responder', p.id, true))));
});

await caso('4 · Cancelar, decir que no, y lo que ya cambió', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222'), C = await w.conductor('Ciro Tres', 'CCC333');
  const L = await w.ruta('home_to_airport', 60, { dp: A.dp }, [{ p: await w.persona('Alicia', 'olivar', 'home_to_airport', 120), eta: 60 }]);
  let p = await rpc(A, 'driver_pase_crear', L.ra, null, B.dp, null);
  await rpc(A, 'driver_pase_cancelar', p.id);
  t('«me la quedo»: se cierra y ya no se puede aceptar', (await w.de(L.ra)).c === null && !!(await falla(() => rpc(B, 'driver_pase_responder', p.id, true))) && (await w.de(L.ra)).d === A.dp);
  p = await rpc(A, 'driver_pase_crear', L.ra, null, B.dp, null);
  await rpc(B, 'driver_pase_responder', p.id, false);
  t('Bruno dice que no: Andrés se entera y sigue siendo suya', (await w.av(A, 'Bruno no puede%')) === 1 && (await w.de(L.ra)).d === A.dp);
  p = await rpc(A, 'driver_pase_crear', L.ra, null, B.dp, null);
  await q(`UPDATE public.route_assignments SET driver_profile_id=$2 WHERE id=$1`, [L.ra, C.dp]);      // un jefe se la dio a otro
  t('si un jefe la movió, no se puede aceptar ni aparece', (await rpc(B, 'driver_op_board')).pases.length === 0 && /ya cambió/.test(await falla(() => rpc(B, 'driver_pase_responder', p.id, true))) && (await w.de(L.ra)).d === C.dp);
  t('no puedo pasar la de otro', /./.test(await falla(() => rpc(A, 'driver_pase_crear', L.ra, L.s.Alicia, B.dp, null))));
  await q(`UPDATE public.app_settings SET reparto_conductor_toma=false`);
  t('con el permiso apagado: que lo pida a Coordinación', /Coordinación/.test(await falla(() => rpc(C, 'driver_pase_crear', L.ra, null, B.dp, null))));
});

await caso('5 · ¿Cambiamos?', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222');
  const LA = await w.ruta('airport_to_home', 60, { dp: A.dp }, [{ p: await w.persona('Alicia', 'olivar', 'airport_to_home', 40, 'AV1') }]);
  const LB = await w.ruta('airport_to_home', 80, { dp: B.dp }, [{ p: await w.persona('Beto', 'marinilla', 'airport_to_home', 60, 'AV2') }]);
  const p = await rpc(A, 'driver_pase_crear', LB.ra, null, null, LA.ra);
  const pb = (await rpc(B, 'driver_op_board')).pases[0];
  t('Bruno ve el cambio con las dos vueltas', pb.tipo === 'pide' && pb.responde && pb.cambio === LA.ra && pb.para === 'Andrés', pb);
  t('Andrés no se la puede aceptar solo', /no es para ti/.test(await falla(() => rpc(A, 'driver_pase_responder', p.id, true))));
  await rpc(B, 'driver_pase_responder', p.id, true);
  t('se cambiaron', (await w.de(LB.ra)).d === A.dp && (await w.de(LA.ra)).d === B.dp);
  const p2 = await rpc(B, 'driver_pase_crear', LB.ra, null, null, null);
  t('pedirla sin dar otra a cambio también llega', (await w.av(A, 'Bruno quiere hacer una vuelta tuya%')) === 1);
  await rpc(A, 'driver_pase_responder', p2.id, true);
  t('…y al aceptar queda con las dos', (await w.de(LB.ra)).d === B.dp && (await w.de(LA.ra)).d === B.dp);
});

await caso('6 · Pasar a una sola persona de una salida, y la vuelta en curso', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222');
  const p1 = await w.persona('Alicia', 'olivar', 'home_to_airport', 120), p2 = await w.persona('Beto', 'llano', 'home_to_airport', 125);
  const L = await w.ruta('home_to_airport', 5, { dp: A.dp }, [{ p: p1, eta: 5 }, { p: p2, eta: 20 }]);
  await rpc(A, 'driver_set_reservation_status', p1.r, 'on_board');
  t('a quien ya va a bordo no se le suelta', /ya va en el carro/.test(await falla(() => rpc(A, 'driver_pase_crear', L.ra, L.s.Alicia, B.dp, null))));
  let p = await rpc(A, 'driver_pase_crear', L.ra, L.s.Beto, B.dp, null);
  const r = await rpc(B, 'driver_pase_responder', p.id, true);
  const s = await one(`SELECT rs.route_assignment_id ra, rs.estimated_arrival_at a, x.driver_profile_id d, r.status_h2a st FROM public.route_stops rs JOIN public.route_assignments x ON x.id=rs.route_assignment_id JOIN public.reservations r ON r.id=rs.reservation_id WHERE rs.reservation_id=$1`, [p2.r]);
  t('Beto queda en una vuelta de Bruno, a su misma hora', s.ra === r.route && s.d === B.dp && Math.abs(Date.parse(s.a) - (HOY + 20 * 60000)) < 1000 && s.st === 'assigned', s);
  t('Andrés sigue con Alicia', (await one(`SELECT count(*)::int n FROM public.route_stops WHERE route_assignment_id=$1`, [L.ra])).n === 1);
  p = await rpc(A, 'driver_pase_crear', L.ra, null, B.dp, null);
  await rpc(B, 'driver_pase_responder', p.id, true);
  t('en curso y con gente a bordo: pasa entera y Bruno la puede seguir marcando', (await w.de(L.ra)).d === B.dp && (await falla(() => rpc(B, 'driver_set_reservation_status', p1.r, 'delivered'))) === null);
  t('a quien va a bordo se le dice quién termina', (await w.av({ u: p1.u }, '%Tu viaje lo termina Bruno%')) === 1);
});

await caso('7 · Una persona a otra llegada, y el orden de las casas', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222');
  const a = await w.persona('Alicia', 'olivar', 'airport_to_home', 20, 'AV1'), b = await w.persona('Beto', 'llano', 'airport_to_home', 25, 'AV2'), c = await w.persona('Caro', 'marinilla', 'airport_to_home', 26, 'AV3'), d = await w.persona('Dora', 'olivar', 'airport_to_home', 55, 'AV4');
  const L = await w.ruta('airport_to_home', 45, { dp: A.dp }, [{ p: a, eta: 60 }, { p: b, eta: 70 }, { p: c, eta: 90 }]), M = await w.ruta('airport_to_home', 75, { dp: B.dp }, [{ p: d }]), antes = await w.ruta('airport_to_home', 1, {}, [{ guest: 'Temprano X' }]);
  const op = await rpc(A, 'driver_pase_opciones', L.ra, L.s.Caro);
  t('para Caro ofrece la llegada de Bruno; no la que sale antes de que aterrice', op.llegadas.some((x) => x.id === M.ra && x.driver === 'Bruno') && !op.llegadas.some((x) => x.id === antes.ra), op.llegadas);
  t('ordenar: Caro, Alicia, Beto', (await rpc(A, 'driver_llegada_ordenar', L.ra, [L.s.Caro, L.s.Alicia, L.s.Beto])).orden.length === 3);
  const o = await q(`SELECT id, stop_order, estimated_arrival_at a FROM public.route_stops WHERE route_assignment_id=$1 ORDER BY stop_order`, [L.ra]);
  t('…queda en ese orden y las horas de cada puesto se conservan', o.map((x) => x.id).join() === [L.s.Caro, L.s.Alicia, L.s.Beto].join() && Date.parse(o[0].a) < Date.parse(o[1].a) && Date.parse(o[1].a) < Date.parse(o[2].a), o);
  t('si falta alguien en la lista, no la toca', /cambió/.test(await falla(() => rpc(A, 'driver_llegada_ordenar', L.ra, [L.s.Caro, L.s.Alicia]))));
  t('Bruno no ordena la de Andrés', /no es tuya/.test(await falla(() => rpc(B, 'driver_llegada_ordenar', L.ra, [L.s.Alicia, L.s.Caro, L.s.Beto]))));
  const S = await w.ruta('home_to_airport', 60, { dp: A.dp }, [{ guest: 'Uno Y', eta: 60 }, { guest: 'Dos Y', eta: 65 }]);
  t('en una salida no se puede', /salidas/.test(await falla(() => rpc(A, 'driver_llegada_ordenar', S.ra, [S.s['Dos Y'], S.s['Uno Y']]))));
  const r = await rpc(A, 'driver_llegada_pasar', L.ra, L.s.Caro, M.ra);
  t('Caro pasa a la de Bruno', r.driver === 'Bruno' && (await one(`SELECT route_assignment_id x FROM public.route_stops WHERE reservation_id=$1`, [c.r])).x === M.ra, r);
  t('se enteran Caro, Bruno y el jefe', (await w.av({ u: c.u }, 'Cambió tu recogida%Bruno%')) === 1 && (await w.av(B, 'Entró Caro%')) === 1 && (await w.av(w.jefe, '%pasó a Caro%')) === 1);
});

await caso('8 · «La inicié por error»', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111');
  const p1 = await w.persona('Alicia', 'olivar', 'home_to_airport', 120), L = await w.ruta('home_to_airport', 60, { dp: A.dp }, [{ p: p1, eta: 60 }]);
  await rpc(A, 'driver_set_reservation_status', p1.r, 'en_route'); await rpc(A, 'driver_route_started', L.ra);
  t('al iniciar se avisó', (await w.av(w.jefe, '%inició una vuelta%')) === 1);
  await rpc(A, 'driver_vuelta_deshacer_inicio', L.ra);
  t('el pedido vuelve a «asignado»', (await one(`SELECT status_h2a s FROM public.reservations WHERE id=$1`, [p1.r])).s === 'assigned');
  await rpc(A, 'driver_set_reservation_status', p1.r, 'en_route'); await rpc(A, 'driver_route_started', L.ra);
  t('al iniciarla de verdad, los avisos vuelven a salir', (await w.av(w.jefe, '%inició una vuelta%')) === 2, await w.av(w.jefe, '%inició una vuelta%'));
  await rpc(A, 'driver_set_reservation_status', p1.r, 'on_board');
  t('con gente marcada ya no se deshace', /gente marcada/.test(await falla(() => rpc(A, 'driver_vuelta_deshacer_inicio', L.ra))));
});

await caso('9 · «Avisarle a Carlos»', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222');
  const p1 = await w.persona('Alicia', 'olivar', 'home_to_airport', 120), L = await w.ruta('home_to_airport', 60, {}, [{ p: p1, eta: 60 }]);
  const r = await rpc(A, 'driver_avisar_libre', L.ra, B.dp);
  t('le llega a Bruno, dice quién y cuál', r.para === 'Bruno' && r.avisado === true && (await w.av(B, 'Falta conductor%Andrés dice que tú alcanzas%Alicia%')) === 1, r);
  await rpc(A, 'driver_avisar_libre', L.ra, B.dp);
  t('tocarlo dos veces no manda dos', (await w.av(B, 'Falta conductor%')) === 1);
  t('la vuelta sigue sin conductor hasta que él la tome', (await w.de(L.ra)).d === null);
  t('a uno mismo no', /turno/.test(await falla(() => rpc(A, 'driver_avisar_libre', L.ra, A.dp))));
  await q(`UPDATE public.route_assignments SET driver_profile_id=$2 WHERE id=$1`, [L.ra, B.dp]);
  t('si ya tiene conductor, lo dice', /ya tiene quien/.test(await falla(() => rpc(A, 'driver_avisar_libre', L.ra, B.dp))));
});

await caso('10 · Dos tocan «La hago yo» a la vez', async () => {
  const w = await mundo(), A = await w.conductor('Andrés Uno', 'AAA111'), B = await w.conductor('Bruno Dos', 'BBB222');
  const p1 = await w.persona('Alicia', 'olivar', 'home_to_airport', 120), L = await w.ruta('home_to_airport', 60, {}, [{ p: p1, eta: 60 }]);
  await rpc(A, 'driver_tomar_libre', L.ra);
  t('el primero se queda con ella', (await w.de(L.ra)).d === A.dp);
  t('al segundo le dicen quién la tomó', /Andrés la acaba de tomar/.test(await falla(() => rpc(B, 'driver_tomar_libre', L.ra))));
  t('y sigue siendo del primero', (await w.de(L.ra)).d === A.dp);
  t('si el primero la vuelve a tocar, no pasa nada', (await rpc(A, 'driver_tomar_libre', L.ra)).ya === true);
  t('los jefes se enteran una sola vez', (await w.av(w.jefe, '%tomó%')) + (await w.av(w.jefe, '%hace%')) <= 1);
});

await aplicar(db, DOWN);
t('el reverso quita todo', (await one(`SELECT to_regclass('public.vuelta_pases') x`)).x === null && (await one(`SELECT count(*)::int n FROM pg_proc WHERE proname LIKE 'driver_pase_%' OR proname LIKE 'pase_%'`)).n === 0);
t('y se puede volver a aplicar', (await aplicar(db, MIG)) === n1);
console.log(`\n${ok} bien, ${fallas.length} mal${fallas.length ? ':\n - ' + fallas.join('\n - ') : ''}`);
process.exit(fallas.length ? 1 : 0);
