// Quien apoya sin turno dice en qué carro va (0206) y el tripulante lo ve; el que tiene turno no pasa por aquí.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia({sinturno:true}),p=await w.pagina(w.luis);await p.waitForSelector('[data-oi=sin]',{timeout:20000});await w.dormir(800);
await w.toca(p,'[data-oi=sin]');await p.waitForSelector('.op-hoja [data-o=caflota], .op-hoja #op-ca-p',{timeout:12000});await w.dormir(600);
const hoja=()=>p.evaluate(()=>document.querySelector('.op-hoja')?.innerText.replace(/\n+/g,' | ')||''),aviso=async()=>(await w.q("select vehicle_txt v from public.trip_ctx((select reservation_id from route_stops where route_assignment_id=$1 order by stop_order limit 1))",[w.v1.ra]))[0]?.v;
console.log('hoja:',await hoja());await w.foto(p,'170-en-que-carro');t('pregunta en qué carro va',/En qué carro vas/.test(await hoja()));
if(await p.locator('[data-o=caform]').count())await w.toca(p,'[data-o=caform]');await w.dormir(400);await w.toca(p,'[data-o=caotro]');await w.dormir(900);t('sin placa no guarda y lo dice',/Revisa la placa/.test(await hoja()),await hoja());
await p.fill('#op-ca-p','abc 123');await p.fill('#op-ca-m','Mazda 2');await p.fill('#op-ca-c','Rojo');await w.foto(p,'171-otro-carro');await w.toca(p,'[data-o=caotro]');await w.dormir(1500);
t('se cierra la hoja y queda arriba',!(await hoja())&&/Mazda 2 rojo · ABC123/.test(await w.lista(p)),await w.lista(p));await w.foto(p,'172-con-carro');
const de=async(x)=>(await w.q('select v.license_plate p,v.brand b,v.color c,v.deleted_at is not null fuera from route_assignments r left join vehicles v on v.id=r.vehicle_id where r.id=$1',[x]))[0];
t('la vuelta quedó con ese carro',(await de(w.v1.ra)).p==='ABC123'&&(await de(w.v1.ra)).c==='Rojo',await de(w.v1.ra));t('no aparece en la flota',(await de(w.v1.ra)).fuera===true);t('el aviso al tripulante dice marca, color y placa',await aviso()==='Mazda 2 rojo · ABC123',await aviso());
const placaCarlos=(await de(w.c1.ra)).p;t('la de Carlos, en turno, sigue con el carro de su turno',!!placaCarlos&&placaCarlos!=='ABC123',placaCarlos);
// le asignan otra después: sale con el mismo carro
await w.q('update route_assignments set driver_profile_id=$2 where id=$1',[w.l1.ra,w.luis.dp]);t('la que le asignan después también',(await de(w.l1.ra)).p==='ABC123',await de(w.l1.ra));
// cambia por uno de la flota
await w.q("update vehicles set brand='Chevrolet', model='Sail', color='Gris' where license_plate like 'PRB%'");await p.reload();await w.dormir(2500);if(!await p.locator('.opx').count()){await w.toca(p,'[data-oi=sin]');}await p.waitForSelector('.opx .o-gb',{timeout:15000});await w.dormir(1200);t('no vuelve a preguntar',!(await hoja()),await hoja());
await w.toca(p,'[data-o=tab][data-k=mas]');await w.dormir(500);await w.foto(p,'173-mas-carro');await w.toca(p,'[data-o=carro]');await w.dormir(700);console.log('flota:',await hoja());await w.foto(p,'174-flota');t('dice quién lo tiene',/lo tiene Carlos/.test(await hoja()),await hoja());
await w.toca(p,'[data-o=caflota]');await w.dormir(1500);t('queda con el de la flota',/^PRB/.test((await de(w.v1.ra)).p)&&/Chevrolet Sail gris/.test(await w.lista(p)),[await de(w.v1.ra),await w.lista(p)]);
// abre turno: manda el del turno
const r=await w.q("select public.route_vehicle_from_shift($1, now()) v",[w.carlos.dp]);t('con turno manda el turno',!!r[0].v);
cuenta();await w.fin();
