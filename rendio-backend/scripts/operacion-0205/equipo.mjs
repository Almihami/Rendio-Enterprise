// El equipo: Todas, tomar, avisarle a otro, pasar, aceptar, cancelar, reorden, vuelta nueva.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia(),[p,c]=await Promise.all([w.abre(w.luis),w.abre(w.carlos)]);const de=async(ra)=>(await w.one('select driver_profile_id d from route_assignments where id=$1',[ra])).d;
await w.toca(p,'[data-o=ver][data-k=todas]');await w.dormir(900);await w.foto(p,'40-todas');console.log(await w.lista(p));
await w.toca(p,`.o-w[data-aid="${w.l1.ra}"]`);await w.dormir(500);await w.foto(p,'41-sinconductor');console.log(await w.lista(p));
const ve=await p.locator('[data-o=avisale]').count(),to=await p.locator('[data-o=tomo]').count();console.log({ve,to});
if(ve){await w.toca(p,'[data-o=avisale]');await w.dormir(900);console.log('aviso:',await w.av(p));await w.foto(p,'42-avisado')}
await w.toca(p,'[data-o=tomo]');await w.dormir(1800);console.log('aviso:',await w.av(p));await w.foto(p,'43-tomada');t('la tomó Luis',await de(w.l1.ra)===w.luis.dp);
console.log(await w.lista(p));
// reordenar la llegada tomada
await w.toca(p,`.o-w[data-aid="${w.l1.ra}"]`);await w.dormir(500);await w.foto(p,'44-llegada');
const h=p.locator('.opx button[data-as]');console.log('punticos',await h.count());
{const a=await h.nth(0).boundingBox(),b=await h.nth(1).boundingBox();await p.mouse.move(a.x+10,a.y+20);await p.mouse.down();await p.mouse.move(a.x+10,a.y+40,{steps:4});await p.mouse.move(a.x+10,b.y+34,{steps:6});await w.foto(p,'45-arrastre');await p.mouse.up();await w.dormir(1200)}
await w.foto(p,'46-orden');console.log('aviso:',await w.av(p));t('orden en la base',(await w.q('select coalesce(p.full_name,guest_name) n from route_stops s left join reservations r on r.id=s.reservation_id left join auxiliar_profiles a on a.id=r.auxiliar_profile_id left join profiles p on p.id=a.profile_id where route_assignment_id=$1 order by stop_order',[w.l1.ra])).map(x=>x.n).join()==='Bea Seis,Ana Cinco');
// soltar toda la vuelta a Carlos
await w.toca(p,`.o-v[data-aid="${w.l1.ra}"] [data-o=soltar]`);await w.dormir(1200);await w.foto(p,'47-soltar');
await p.locator('.op-hoja [data-o=sq]').nth(1).click();await w.dormir(1200);await w.foto(p,'48-soltar-uno');console.log(await p.evaluate(()=>document.querySelector('.op-hoja').innerText.replace(/\n+/g,' | ')));
await p.locator('.op-hoja [data-o=sq]').nth(0).click();await w.dormir(300);await p.locator('.op-hoja [data-o=para]',{hasText:'Carlos'}).click();await w.dormir(1200);console.log('aviso:',await w.av(p));await w.foto(p,'49-esperando');
t('sigue siendo de Luis',await de(w.l1.ra)===w.luis.dp);
await c.evaluate(()=>DriverOp._t.trae());await w.dormir(900);await w.foto(c,'50-tira');await w.toca(c,'[data-o=pase]');await w.dormir(500);await w.foto(c,'51-pase');await w.toca(c,'[data-o=pase-si]');await w.dormir(1800);await w.foto(c,'52-aceptada');console.log('carlos:',await w.av(c));
t('ahora es de Carlos',await de(w.l1.ra)===w.carlos.dp);
await p.evaluate(()=>DriverOp._t.trae());await w.dormir(1500);console.log('luis:',await w.av(p));await w.foto(p,'53-luis');console.log(await w.lista(p));
// vuelta nueva de un jefe
const nv=await w.vuelta({sal:'05:50',de:w.luis,deben:'06:30',gente:[{nombre:'Karla Diez',en:w.L.cei,hora:'06:40',eta:'05:50'},{nombre:'William Once',en:w.L.bos,hora:'06:45',eta:'06:00'},{nombre:'Julia Doce',en:w.L.ori,hora:'06:40',eta:'06:10'}]});
await p.evaluate(()=>DriverRutas._m.vivoTick());await w.dormir(1500);await w.foto(p,'54-nueva');console.log(await p.evaluate(()=>document.querySelector('#rt-push-host')?.innerText));
cuenta();await w.fin();
