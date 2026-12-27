// El jefe mueve cosas mientras Luis maneja: vuelta nueva, persona que entra, hora que cambia, una que le quitan, la que va haciendo cambia de gente.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia(),p=await w.abre(w.luis);const vivo=async()=>{await p.evaluate(async()=>{await DriverRutas._m.vivoTick();await DriverOp._t.trae()});await w.dormir(900)};
await w.toca(p,'[data-o=ver][data-k=todas]');await w.dormir(700);await w.foto(p,'100-todas');console.log(await w.lista(p));t('Bea sale con la hora nueva y el atraso',/06:25 Bea \(AV9314\).*Bea llega 15 min tarde/.test(await w.lista(p)));
await w.toca(p,'[data-o=ver][data-k=mias]');await w.gran(p);await w.dormir(9000);
// está en el chat cuando le entra una vuelta nueva
await w.toca(p,'[data-o=tab][data-k=chat]');await w.dormir(900);await w.foto(p,'101-chat');console.log(await w.lista(p));
const nv=await w.vuelta({sal:'05:50',de:w.luis,deben:'06:30',gente:[{nombre:'Karla Diez',en:w.L.cei,hora:'06:40',eta:'05:50'},{nombre:'William Once',en:w.L.bos,hora:'06:45',eta:'06:00'},{nombre:'Julia Doce',en:w.L.ori,hora:'06:40',eta:'06:10'}]});
await vivo();await w.foto(p,'102-nueva-fija');const fijo=()=>p.evaluate(()=>document.querySelector('#rt-push-host')?.innerText.replace(/\n+/g,' | ')||'');console.log('fijo:',await fijo());t('vuelta nueva: aviso fijo arriba',/Vuelta nueva para ti · 05:50/.test(await fijo()));
await w.dormir(9000);t('sigue ahí a los 9 s',/05:50/.test(await fijo()));await w.toca(p,'#rt-push-host .rx-push.fijo');await w.dormir(800);await w.foto(p,'103-ver-nueva');console.log(await w.lista(p));t('al tocarlo abre esa vuelta',/Karla/.test(await w.lista(p)));t('el botón sigue siendo el de la vuelta en curso',await w.bt(p)==='Llegué donde Alicia',await w.bt(p));
// le quitan la de las 07:00 y se la dan a Dani
await w.q('update route_assignments set driver_profile_id=$2, vehicle_id=$3 where id=$1',[w.v2.ra,w.dani.dp,w.dani.veh]);await w.q('select route_sync_assigned($1)',[w.v2.ra]);await vivo();console.log('aviso:',await w.av(p));await w.foto(p,'104-quitada');t('le dicen quién la tiene',/Dani/.test(await w.av(p)),await w.av(p));
// a la que va haciendo le quitan a Juan
await w.q("delete from route_stops where id=$1",[w.v1.s.Juan.stop]).catch(e=>console.log(e.message));await vivo();console.log('aviso:',await w.av(p));const l=await w.lista(p);console.log(l);t('Juan ya no sale en la que va haciendo',!/Juan/.test(l));t('sigue yendo por Alicia',await w.bt(p)==='Llegué donde Alicia',await w.bt(p));
// borran la vuelta que va haciendo
await w.q('delete from route_stops where route_assignment_id=$1',[w.v1.ra]);await w.q('delete from route_assignments where id=$1',[w.v1.ra]).catch(e=>console.log(e.message));await vivo();await vivo();console.log('aviso:',await w.av(p));await w.foto(p,'105-borrada');console.log(await w.lista(p),await w.bt(p));
cuenta();await w.fin();
