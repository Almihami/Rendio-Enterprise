// 0209 · En una llegada, al tripulante no se le dice a qué hora sale el carro — base LOCAL (PGlite).
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0209-pglite.mjs
// Corre los MISMOS casos con la base como está en producción (0001–0208) y con 0209 encima, y compara lo que
// le llega a cada uno. Gente FICTICIA; sin red. NO cubre: PostgREST, el JWT real ni la push de verdad.
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import path from 'node:path'; import { fileURLToPath } from 'node:url';
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { db } = await abrirBase({ hasta: 208 });
const q = async (s, p) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0];
let ok = 0; const fallas = [];
const t = (n, c, d = '') => { if (c) ok++; else fallas.push(n); console.log(`  ${c ? '✓' : '✗'} ${n}${!c && d !== '' ? ' → ' + JSON.stringify(d) : ''}`); };
const como = (u) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [u ? JSON.stringify({ sub: u, role: 'authenticated' }) : '']);
const man = (await one(`SELECT ((now() AT TIME ZONE 'America/Bogota')::date + 1)::text d`)).d;
const at = (h, d = man) => (h.length > 8 ? h : `${d}T${h}:00-05:00`);
const hm = (x) => x ? new Date(new Date(x).getTime() - 5 * 36e5).toISOString().slice(11, 16) : null;
const HORA = /\d{1,2}:\d{2}/;

async function mundo() {
  await como(null); await q(`SELECT set_config('rendio.no_acomodar','on',true)`);
  const fx = await fixtures(db);
  const jefe = await user(db, fx.org, 'admin', 'Jorge Jefe');
  const drv = async (n) => { const u = await user(db, fx.org, 'driver', n); return { u, dp: (await one(`INSERT INTO driver_profiles (profile_id) VALUES ($1) RETURNING id`, [u])).id }; };
  const LUIS = await drv('Luis Conductor'), CARLOS = await drv('Carlos Conductor');
  let n = 0;
  // tipo: 'aero' | 'rio_verde' (reserva) · 'tierra' · 'AV8520' (vuelo) · 'sal' (salida)
  const pide = async (nombre, h, tipo, casa = fx.olivar) => {
    const sal = tipo === 'sal', res = ['aero', 'rio_verde', 'movich'].includes(tipo) ? tipo : null, tierra = tipo === 'tierra', vuelo = !sal && !res && !tierra ? tipo : null;
    const u = await user(db, fx.org, 'auxiliar', nombre + ' Prueba ' + (++n)); const a = (await one(`INSERT INTO auxiliar_profiles (profile_id, residence_id) VALUES ($1,$2) RETURNING id`, [u, casa])).id;
    const { latitude: la, longitude: ln } = await one(`SELECT latitude, longitude FROM residences WHERE id=$1`, [casa]);
    const r = await one(`INSERT INTO reservations (auxiliar_profile_id, direction, status_a2h, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, notes, service_level, ground_ops, reserve_place)
      VALUES ($1,$2,$3,$4,$5::timestamptz,'Rionegro',$6,$7,$8,$9,'shared',$10,$11) RETURNING id`, [a, sal ? 'home_to_airport' : 'airport_to_home', sal ? null : 'scheduled', sal ? 'requested' : null, at(h), la, ln, casa, vuelo ? `Vuelo ${vuelo}.` : null, tierra, res]);
    return { nombre, u, a, rid: r.id };
  };
  const vuelta = async (dp, dir, h, paradas, x = {}) => {
    const id = (await one(`INSERT INTO route_assignments (driver_profile_id, direction, status, planned_start_at, plan_car, organization_id, pool, auto_created, deadline_at, manual_day) VALUES ($1,$2,'planned',$3::timestamptz,'Carro 1',$4,true,false,$5::timestamptz,$6::date) RETURNING id`,
      [dp, dir === 'lle' ? 'airport_to_home' : 'home_to_airport', at(h), fx.org, x.dl ? at(x.dl) : null, man])).id;
    let i = 0; for (const [p, e] of paradas) await q(`INSERT INTO route_stops (route_assignment_id, reservation_id, stop_order, estimated_arrival_at) VALUES ($1,$2,$3,$4::timestamptz)`, [id, p.rid, ++i, e ? at(e) : null]);
    for (const [p] of paradas) await q(`SELECT public.sync_calculated_pickup($1)`, [p.rid]);
    return id;
  };
  const limpia = () => q(`DELETE FROM notification_outbox`);
  const suena = async (u) => (await q(`SELECT title, body FROM notification_outbox WHERE profile_id=$1 ORDER BY created_at, title`, [u])).map((x) => (x.title + ' | ' + x.body).replace(/código es \d+/, 'código es NN'));
  const ra = (id) => one(`SELECT * FROM route_assignments WHERE id=$1`, [id]);
  const recogida = async (p) => hm((await one(`SELECT calculated_pickup_at c FROM reservations WHERE id=$1`, [p.rid])).c);
  const parada = async (p) => (await one(`SELECT id FROM route_stops WHERE reservation_id=$1`, [p.rid])).id;
  return { ...fx, jefe, LUIS, CARLOS, pide, vuelta, limpia, suena, ra, recogida, parada };
}
async function caso(fn) { await db.exec('BEGIN'); try { return await fn(await mundo()); } catch (e) { return { error: e.message + ' · ' + String(e.where || '').split('\n')[0] }; } finally { await db.exec('ROLLBACK'); await como(null); } }

const CASOS = {
  // 28-dic, 12:12: Rita (reserva 14:00) y Tere (tierra 14:00) + Nubia (tierra 14:40).
  juntar: async (w) => { const jen = await w.pide('Rita', '14:00', 'aero'), jos = await w.pide('Tere', '14:00', 'tierra'), jul = await w.pide('Nubia', '14:40', 'tierra');
    const A = await w.vuelta(w.LUIS.dp, 'lle', '14:00', [[jen, '14:18'], [jos, '14:35']]); await w.vuelta(null, 'lle', '14:40', [[jul, '15:01']]); await w.limpia();
    await como(w.jefe); await q(`SELECT public.admin_pasar_reserva($1,$2)`, [jul.rid, A]);
    const r = { sale: hm((await w.ra(A)).planned_start_at), dentro: [await w.recogida(jen), await w.recogida(jos), await w.recogida(jul)], jen: await w.suena(jen.u), jos: await w.suena(jos.u), jul: await w.suena(jul.u), luis: await w.suena(w.LUIS.u) };
    // y si Nubia sale, la vuelta vuelve a las 14:00 (0176)
    await w.limpia(); await como(null); await q(`DELETE FROM route_stops WHERE reservation_id=$1`, [jul.rid]);
    return { ...r, vuelve: hm((await w.ra(A)).planned_start_at), jen2: await w.suena(jen.u), luis2: await w.suena(w.LUIS.u) }; },
  // «Cambiar hora» de una llegada suelta con reserva de hotel y conductor.
  cambiarHora: async (w) => { const p = await w.pide('Vera', '11:30', 'rio_verde'); const V = await w.vuelta(w.LUIS.dp, 'lle', '11:30', [[p, null]]); await w.limpia(); await como(w.jefe);
    const r = (await one(`SELECT public.admin_manual_route_set_times($1,'[]'::jsonb,$2::timestamptz) r`, [V, at('12:00')])).r;
    return { sale: hm((await w.ra(V)).planned_start_at), dentro: await w.recogida(p), avisados: r.notified, conductorAvisado: r.driver_notified, p: await w.suena(p.u), luis: await w.suena(w.LUIS.u) }; },
  // La ruta pegada: hotel, aeropuerto, tierra y vuelo.
  pegar: async (w) => { const P = [await w.pide('Vera', '11:30', 'rio_verde'), await w.pide('Nico', '12:00', 'aero'), await w.pide('Tere', '12:30', 'tierra'), await w.pide('Vale', '13:00', 'AV8520')]; await w.limpia(); await como(w.jefe);
    await q(`SELECT public.admin_manual_route_publish($1::date,$2::jsonb)`, [man, JSON.stringify(P.map((p, i) => ({ type: 'lle', start: at(['11:30', '12:00', '12:30', '13:20'][i]), stops: [{ reservation_id: p.rid, at: at(['11:30', '12:00', '12:30', '13:20'][i]) }] })))]);
    return { todo: [].concat(...await Promise.all(P.map((p) => w.suena(p.u)))) }; },
  // El recordatorio, 5 min antes de la hora de la vuelta.
  recordar: async (w) => { const ya = (await one(`SELECT (date_trunc('minute', now()) + interval '5 minutes')::text x`)).x; const o = {};
    for (const [k, tipo] of [['aero', 'aero'], ['hotel', 'rio_verde'], ['tierra', 'tierra'], ['vuelo', 'AV8520']]) { const p = await w.pide('Ana', ya, tipo); await w.vuelta(k === 'vuelo' ? w.CARLOS.dp : w.LUIS.dp, 'lle', ya, [[p, null]]); o[k] = p; }
    await w.limpia(); await q(`SELECT public.detect_trip_reminders()`); const r = {}; for (const k in o) r[k] = (await w.suena(o[k].u))[0] || ''; return r; },
  // Quien cambia su hora con la vuelta ya publicada (0134/0135) y quien pide tarde.
  reubicar: async (w) => { const p = await w.pide('Vera', '11:30', 'rio_verde'), g = await w.pide('Gina', '15:00', 'tierra'), v = await w.pide('Vale', '16:00', 'AV8520'); await w.vuelta(w.LUIS.dp, 'lle', '11:30', [[p, null]]);
    await q(`INSERT INTO route_published_days (organization_id, day, published_by, source) VALUES ($1,$2::date,$3,'tablero') ON CONFLICT DO NOTHING`, [w.org, man, w.jefe]); await w.limpia();
    await q(`UPDATE reservations SET required_arrival_at=$2::timestamptz WHERE id=$1`, [p.rid, at('12:30')]);
    const a = (await one(`SELECT public.reubicar_reserva($1) r`, [p.rid])).r, b = (await one(`SELECT public.reubicar_reserva($1,NULL,'pedido') r`, [g.rid])).r, c = (await one(`SELECT public.reubicar_reserva($1,NULL,'pedido') r`, [v.rid])).r;
    return { kinds: [a?.kind, b?.kind, c?.kind], hotel: await w.suena(p.u), tierra: await w.suena(g.u), vuelo: await w.suena(v.u) }; },
  // Delegar y devolver: llegada y salida.
  devolver: async (w) => { const g = await w.pide('Gina', '15:00', 'tierra'), s = await w.pide('Sol', '17:00', 'sal'); const L = await w.vuelta(null, 'lle', '15:00', [[g, null]]), S = await w.vuelta(null, 'sal', '16:00', [[s, '16:00']], { dl: '17:00' }); await como(w.jefe);
    for (const V of [L, S]) await q(`SELECT public.admin_route_set_delegated($1,true)`, [V]); await w.limpia(); for (const V of [L, S]) await q(`SELECT public.admin_route_set_delegated($1,false)`, [V]);
    return { lle: await w.suena(g.u), sal: await w.suena(s.u) }; },
  // Un conductor le pasa una persona a la llegada de otro.
  pasar: async (w) => { const a = await w.pide('Ana', '14:00', 'rio_verde'), b = await w.pide('Bea', '14:00', 'tierra'); const A = await w.vuelta(w.LUIS.dp, 'lle', '14:00', [[a, null]]), B = await w.vuelta(w.CARLOS.dp, 'lle', '14:20', [[b, null]]); await w.limpia(); await como(w.LUIS.u);
    await q(`SELECT public.driver_llegada_pasar($1,$2,$3)`, [A, await w.parada(a), B]); return { ana: await w.suena(a.u), carlos: await w.suena(w.CARLOS.u) }; },
  // Las SALIDAS no cambian en nada: pegar, juntar, cambiar hora y recordar.
  salidas: async (w) => { const a = await w.pide('Ana', '08:00', 'sal'), b = await w.pide('Bea', '08:10', 'sal', w.llano); await w.limpia(); await como(w.jefe);
    await q(`SELECT public.admin_manual_route_publish($1::date,$2::jsonb)`, [man, JSON.stringify([{ type: 'sal', deadline: at('08:00'), stops: [{ reservation_id: a.rid, at: at('07:00') }] }, { type: 'sal', deadline: at('08:10'), stops: [{ reservation_id: b.rid, at: at('07:10') }] }])]);
    const V = (await one(`SELECT route_assignment_id v FROM route_stops WHERE reservation_id=$1`, [a.rid])).v; await q(`SELECT public.admin_pasar_reserva($1,$2)`, [b.rid, V]);
    await q(`SELECT public.admin_manual_route_set_times($1,$2::jsonb,NULL,$3::timestamptz)`, [V, JSON.stringify([{ stop_id: await w.parada(a), at: at('07:05') }]), at('08:00')]);
    await como(null); await q(`UPDATE reservations SET calculated_pickup_at = now() + interval '5 minutes' WHERE id=$1`, [a.rid]); await q(`SELECT public.detect_trip_reminders()`);
    return { a: (await w.suena(a.u)).map((x) => x.replace(/a las \d+:\d+ [ap]\. m\./, 'a las H')).sort(), b: (await w.suena(b.u)).sort() }; },
};
const corre = async () => { const o = {}; for (const k in CASOS) { o[k] = await caso(CASOS[k]); if (o[k].error) console.log('  ! ' + k + ': ' + o[k].error); } return o; };
console.log('\n== ANTES (como está en producción) =='); const A = await corre();
await aplicar(db, '0209_sin_estimado_al_tripulante.sql');
console.log('\n== DESPUÉS (0209) =='); const D = await corre();
if (process.argv.includes('--ver')) console.log(JSON.stringify({ A, D }, null, 1));
const sinHora = (l) => l.every((x) => !HORA.test(x));

console.log('\nLo del 28-dic');
t('ANTES: a Rita le llegaba «hacia las 14:40»', A.juntar.jen.some((x) => /hacia las 14:40/.test(x)), A.juntar);
t('ahora a Rita y a Tere no les llega nada', D.juntar.jen.length === 0 && D.juntar.jos.length === 0, D.juntar);
t('a Nubia, que cambió de vuelta, le dicen dónde y con quién, sin hora', D.juntar.jul.length === 1 && sinHora(D.juntar.jul) && /en JMC, te lleva/.test(D.juntar.jul[0]), D.juntar.jul);
t('la vuelta sigue saliendo a las 14:40 y por dentro las tres tienen esa hora', D.juntar.sale === '14:40' && D.juntar.dentro.join() === '14:40,14:40,14:40' && A.juntar.sale === '14:40', D.juntar);
t('al conductor le llega exactamente lo mismo que antes, con la hora', D.juntar.luis.length === 1 && HORA.test(D.juntar.luis[0]) && D.juntar.luis.join() === A.juntar.luis.join(), [A.juntar.luis, D.juntar.luis]);
t('si Nubia sale, la vuelta vuelve a las 14:00; se entera el conductor, no la tripulante', D.juntar.vuelve === '14:00' && D.juntar.jen2.length === 0 && D.juntar.luis2.join() === A.juntar.luis2.join() && D.juntar.luis2.length === 1 && A.juntar.jen2.length === 1, D.juntar);
console.log('\n«Cambiar hora» de una llegada suelta');
t('queda en la hora nueva y el conductor se entera igual', D.cambiarHora.sale === '12:00' && D.cambiarHora.dentro === '12:00' && D.cambiarHora.conductorAvisado === true && D.cambiarHora.luis.join() === A.cambiarHora.luis.join() && D.cambiarHora.luis.length === 1, D.cambiarHora);
t('a la tripulante ya no le llega (antes sí)', A.cambiarHora.p.length === 1 && D.cambiarHora.p.length === 0 && D.cambiarHora.avisados === 0, [A.cambiarHora, D.cambiarHora]);
console.log('\nRuta pegada');
t('los cuatro reciben su aviso, ninguno con hora', D.pegar.todo.length === 4 && sinHora(D.pegar.todo), D.pegar);
t('cada uno con su lugar: hotel, JMC, JMC y «cuando aterrices»', /Hotel Río Verde/.test(D.pegar.todo[0]) && /en JMC/.test(D.pegar.todo[1]) && /en JMC/.test(D.pegar.todo[2]) && /Cuando aterrices/.test(D.pegar.todo[3]), D.pegar);
t('al que llega en vuelo le dice lo mismo que antes', D.pegar.todo[3] === A.pegar.todo[3], D.pegar);
console.log('\nRecordatorio');
t('reserva en el aeropuerto, hotel y tierra: sin hora y con su lugar', sinHora([D.recordar.aero, D.recordar.hotel, D.recordar.tierra]) && /en JMC/.test(D.recordar.aero) && /Hotel Río Verde/.test(D.recordar.hotel) && /Cuando termines/.test(D.recordar.aero) && /Cuando salgas/.test(D.recordar.tierra), D.recordar);
t('ya no les dice «avión»', ['aero', 'hotel', 'tierra'].every((k) => !/avión|✈️/.test(D.recordar[k])) && /avión/.test(A.recordar.hotel), D.recordar);
t('al que llega en vuelo, igual que antes', D.recordar.vuelo === A.recordar.vuelo && !!D.recordar.vuelo, D.recordar);
console.log('\nCambia su hora o pide tarde');
t('hace lo mismo que antes', D.reubicar.kinds.join() === A.reubicar.kinds.join() && D.reubicar.kinds.every(Boolean), [A.reubicar.kinds, D.reubicar.kinds]);
t('hotel y tierra: su lugar, sin hora (antes le decía JMC al del hotel)', D.reubicar.hotel.length > 0 && sinHora([...D.reubicar.hotel, ...D.reubicar.tierra]) && D.reubicar.hotel.some((x) => /Hotel Río Verde/.test(x)) && D.reubicar.tierra.length > 0, D.reubicar);
t('el que llega en vuelo, igual que antes', D.reubicar.vuelo.join() === A.reubicar.vuelo.join() && D.reubicar.vuelo.length > 0, D.reubicar);
console.log('\nDelegar y pasar');
t('«vuelve con Rendio»: sin hora en la llegada, con hora en la salida', sinHora(D.devolver.lle) && D.devolver.lle.length === 1 && D.devolver.sal.join() === A.devolver.sal.join() && HORA.test(D.devolver.sal[0]), D.devolver);
t('un conductor pasa a alguien: con quién y dónde, sin hora; al otro conductor, lo mismo', D.pasar.ana.length === 1 && sinHora(D.pasar.ana) && /Carlos en el Hotel Río Verde/.test(D.pasar.ana[0]) && D.pasar.carlos.join() === A.pasar.carlos.join() && D.pasar.carlos.length === 1, D.pasar);
console.log('\nSalidas');
t('las salidas dicen exactamente lo mismo que antes', !D.salidas.error && JSON.stringify(D.salidas) === JSON.stringify(A.salidas) && D.salidas.a.length >= 3 && D.salidas.b.length >= 2, [A.salidas, D.salidas]);
console.log('\nDevolver');
await aplicar(db, path.join(AQUI, '..', 'down_migrations/0209_sin_estimado_al_tripulante.down.sql')); const R = await corre();
const plano = (o) => JSON.stringify(o).replace(/a las \d+:\d+ [ap]\. m\./g, 'a las H');
t('con la reversa todo vuelve a como estaba', plano(R) === plano(A));
console.log(`\n${ok} bien, ${fallas.length} mal${fallas.length ? ': ' + fallas.join(' · ') : ''}`); process.exit(fallas.length ? 1 : 0);
