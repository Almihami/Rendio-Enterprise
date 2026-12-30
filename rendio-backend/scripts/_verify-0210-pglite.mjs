// 0210 · La huella del día (admin_dia_huella) — base LOCAL (PGlite). Gente FICTICIA; sin red.
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/_verify-0210-pglite.mjs
// Cambia lo que tiene que cambiar, no cambia por lo demás, solo le contesta a un jefe y no escribe nada.
import { mundo } from './operacion-0205/mundo.mjs';
import { t, cuenta } from './operacion-0205/dia.mjs';
const w = await mundo({ ahora: '2026-12-23T07:30:00-05:00' }), { cei, bos, mar } = w.L;
const luis = await w.conductor('Luis Prueba', '1', { turno: -60 }), carlos = await w.conductor('Carlos Ríos', '2', { turno: -60 });
const v1 = await w.vuelta({ lle: '09:10', de: luis, gente: [{ nombre: 'Ana Uno', en: cei, hora: '08:25', vuelo: 'AV8545', codigo: '81' }, { nombre: 'Bea Dos', en: bos, hora: '08:30', vuelo: 'AV8545', codigo: '82' }] });
const v2 = await w.vuelta({ sal: '12:00', de: carlos, deben: '12:50', gente: [{ nombre: 'Cora Tres', en: mar, hora: '13:00', eta: '12:00', codigo: '83' }] });
const h = async (dia = '2026-12-23', quien = w.jefe) => { const x = await w.rpc(quien, 'admin_dia_huella', { p_day: dia }); return typeof x === 'string' ? JSON.parse(x) : x; };
let a = await h(); t('contesta dos códigos cortos', /^[0-9a-f]{32}$/.test(a.plan) && /^[0-9a-f]{32}$/.test(a.marcas), a);
const prueba = async (n, sql, v, plan, marcas) => { await w.q(sql, v); const b = await h(); t(n, (b.plan !== a.plan) === plan && (b.marcas !== a.marcas) === marcas, [a, b]); a = b; };
await prueba('sin cambios: igual', 'select 1', [], false, false);
const r1 = Object.values(v1.s)[0], r2 = Object.values(v2.s)[0];
await prueba('cambia la hora de una vuelta', "update route_assignments set planned_start_at=planned_start_at+interval '5 min' where id=$1", [v1.ra], true, false);
await prueba('cambia el conductor', 'update route_assignments set driver_profile_id=$2 where id=$1', [v1.ra, carlos.dp], true, false);
await prueba('se delega', "update route_assignments set delegated_at=now(), delegate_name='Fulano', driver_profile_id=null, vehicle_id=null where id=$1", [v2.ra], true, false);
await prueba('alguien pasa a otra vuelta', 'update route_stops set route_assignment_id=$2, stop_order=9 where reservation_id=$1', [r1.r, v2.ra], true, false);
await prueba('cambia su vuelo', "update reservations set flight_code='AV1', notes='Vuelo AV1', required_arrival_at=required_arrival_at+interval '1 hour' where id=$1", [r1.r], true, false);
await prueba('cancela', 'update reservations set cancelled_at=now() where id=$1', [r1.r], true, false);
await prueba('el conductor marca que llegó', "update route_stops set status='arrived', actual_arrival_at=now() where reservation_id=$1", [r2.r], false, true);
await prueba('publica el día', "insert into route_published_days(organization_id,day,source) select id,'2026-12-23','tablero' from organizations limit 1", [], true, false);
await prueba('cambia de quién es el apoyo', "insert into support_duty(organization_id,day,band,driver_profile_id) select id,'2026-12-23','am',$1 from organizations limit 1", [luis.dp], true, false);
await prueba('piden un traslado', "insert into reservations(auxiliar_profile_id,direction,required_arrival_at,pickup_address,pickup_latitude,pickup_longitude,status_h2a) select auxiliar_profile_id,'home_to_airport','2026-12-23T18:00:00-05:00',pickup_address,pickup_latitude,pickup_longitude,status_h2a from reservations where id=$1", [r2.r], true, true);   // con el día publicado el sistema le arma su vuelta: por eso también cambian las marcas
await prueba('la ubicación de los carros no la mueve', 'insert into driver_locations(driver_profile_id,latitude,longitude,recorded_at) values($1,6.1,-75.3,now())', [luis.dp], false, false);
const m0 = await h('2026-12-24'); await w.q("update route_assignments set planned_start_at=planned_start_at+interval '5 min' where id=$1", [v1.ra]); const m1 = await h('2026-12-24'); t('lo de hoy no mueve la de mañana', m0.plan === m1.plan);
const niega = async (q) => { try { await h('2026-12-23', q); return 'contestó'; } catch (e) { return e.message; } };
t('a un conductor no le contesta', /Solo un jefe/.test(await niega(luis)), await niega(luis)); t('a un tripulante tampoco', /Solo un jefe/.test(await niega({ u: r2.u, nombre: 'Cora' })), await niega({ u: r2.u, nombre: 'Cora' }));
const p = await w.one("select has_function_privilege('anon','admin_dia_huella(date)','EXECUTE') a, has_function_privilege('authenticated','admin_dia_huella(date)','EXECUTE') b, provolatile v from pg_proc where proname='admin_dia_huella'");
t('sin sesión nadie la llama y es de solo lectura', !p.a && p.b && p.v === 's', p);
cuenta(); await w.cerrar(); process.exit(0);
