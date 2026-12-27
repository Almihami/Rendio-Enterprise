// Una llegada completa: vuelo tarde, JMC, códigos, «no llegó», salir, cambiar el orden en camino, dejar a cada quien.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia({ahora:'2026-12-23T06:20:00-05:00'}),{mar,cei,bos,lla}=w.L;
await w.q(`update route_assignments set driver_profile_id=null, vehicle_id=null where id in ($1,$2)`,[w.v1.ra,w.v2.ra]);
await w.q(`update route_assignments set driver_profile_id=$2, vehicle_id=$3, plan_vehicle_id=$3 where id=$1`,[w.l1.ra,w.luis.dp,w.luis.veh]);await w.q('select route_sync_assigned($1)',[w.l1.ra]);
const sid=(await w.one(`insert into route_stops(route_assignment_id,stop_order,guest_name,guest_place,guest_phone,guest_lat,guest_lng) values($1,3,'Teo Visita','Bosques del Norte','3000000077',6.166,-75.372) returning id`,[w.l1.ra])).id;
await w.vuelo('AV8520','06:02',{aterrizo:'06:01'});
const p=await w.abre(w.luis,{gps:[6.16,-75.41]});const st=async()=>(await w.q('select s.status,r.status_a2h h,s.stop_order o from route_stops s left join reservations r on r.id=s.reservation_id where route_assignment_id=$1 order by stop_order',[w.l1.ra])).map(x=>x.status+'/'+x.h).join(' ');
await w.foto(p,'60-llegada');console.log(await w.lista(p));
await w.gran(p);await w.dormir(1000);await w.foto(p,'61-vasajmc');t('Llegué a JMC',await w.bt(p)==='Llegué a JMC',await w.bt(p));
await p.context().setGeolocation({latitude:6.1715,longitude:-75.427,accuracy:10});await w.dormir(1500);await w.gran(p);await w.dormir(1500);await w.foto(p,'62-enjmc');console.log('aviso:',await w.av(p),'|',await w.bt(p),'|',await st());
await w.cod(p,'11');await w.dormir(1500);t('Ana a bordo con código',(await st()).startsWith('picked_up')||/on_board/.test(await st()),await st());await w.foto(p,'63-ana');console.log(await w.lista(p));
await w.toca(p,'.o-pie [data-o=no]');t('el Deshacer de Ana se quita al marcar a Bea',!/Ana/.test(await w.av(p)),await w.av(p));await w.espera(async()=>/Bea/.test(await w.av(p)));await w.foto(p,'64-bea-no');console.log('aviso:',await w.av(p),await st());
await w.toca(p,'[data-o=undo]');await w.espera(async()=>/Bea/.test(await w.bt(p)),6000);t('deshacer «no llegó»: vuelve a pedir su código',/Código de Bea/.test(await w.bt(p)),await w.bt(p));
await w.toca(p,'.o-pie [data-o=sin]');await w.espera(async()=>/Teo/.test(await w.bt(p)),6000);console.log('aviso:',await w.av(p),await w.bt(p));
t('Teo (sin cuenta): un botón, sin código',await w.bt(p)==='Teo a bordo',await w.bt(p));await w.foto(p,'65-teo');
await w.gran(p);await w.dormir(1200);t('Salir con los 3',await w.bt(p)==='Salir con los 3',await w.bt(p));await w.foto(p,'66-listos');
await w.gran(p);await w.dormir(1500);await w.foto(p,'67-camino');console.log('aviso:',await w.av(p),'|',await w.bt(p));console.log(await w.lista(p));
await w.dormir(8000);
// en camino: Teo primero
await p.locator('.opx button[data-as]').nth(2).focus();await p.keyboard.press('ArrowUp');await w.dormir(900);await p.keyboard.press('ArrowUp');await w.dormir(1200);await w.foto(p,'68-orden');
t('ahora lleva primero a Teo',await w.bt(p)==='Dejé a Teo',await w.bt(p));console.log('orden',(await w.q("select coalesce(guest_name,(select full_name from reservations r join auxiliar_profiles a on a.id=r.auxiliar_profile_id join profiles p on p.id=a.profile_id where r.id=reservation_id)) n from route_stops where route_assignment_id=$1 order by stop_order",[w.l1.ra])).map(x=>x.n).join());
await p.context().setGeolocation({latitude:6.166,longitude:-75.372,accuracy:10});await w.dormir(1300);await w.gran(p);await w.dormir(1000);console.log('aviso:',await w.av(p),'|',await w.bt(p));await w.foto(p,'69-teo-casa');
await w.dormir(8200);console.log(await st());
await p.context().setGeolocation({latitude:6.174,longitude:-75.334,accuracy:10});await w.dormir(1300);await w.gran(p);await w.dormir(600);console.log(await w.bt(p),await st());
await p.context().setGeolocation({latitude:6.158,longitude:-75.368,accuracy:10});await w.dormir(1300);if(/Dej/.test(await w.bt(p)))await w.gran(p);await w.dormir(1000);await w.foto(p,'70-fin');console.log('aviso:',await w.av(p),'|',await w.bt(p));await w.dormir(8500);console.log(await st());
t('todos en su casa',(await st()).split(' ').every(x=>x.startsWith('delivered')),await st());
cuenta();await w.fin();
