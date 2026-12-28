// 28-dic-2026 (Julián) · A quien llega de reserva, de tierra o de un hotel no se le dice la hora de salida del carro: solo la que dio.
// El caso: tres del aeropuerto a las 14:00, 14:00 y 14:40; el jefe las junta y la vuelta queda a las 14:40. Gente inventada.
//   APP_VIEJA=<carpeta rendio-turnos> HASTA=208 → la versión anterior, para la foto de «antes».
import {mundo} from './mundo.mjs';
import {t,cuenta} from './dia.mjs';
const antes=!!process.env.APP_VIEJA,X=antes?{app:process.env.APP_VIEJA}:{},pre=antes?'antes':'ahora';
const w=await mundo({ahora:'2026-12-23T12:00:00-05:00',ajustes:{asignacion_lista:true},...(process.env.HASTA?{hasta:+process.env.HASTA}:{})}),{cei,bos,mar,lla}=w.L;
const luis=await w.conductor('Luis Prueba','1',{turno:-60});await w.horario([luis]);
const v1=await w.vuelta({lle:'14:00',de:luis,gente:[{nombre:'Rita Reserva',en:cei,hora:'14:00',codigo:'21'}]});
const v2=await w.vuelta({lle:'14:40',de:luis,gente:[{nombre:'Tere Tierra',en:mar,hora:'14:40',codigo:'22'}]});
const v3=await w.vuelta({lle:'15:10',de:luis,gente:[{nombre:'Hugo Hotel',en:lla,hora:'15:10',codigo:'23'}]});
const v4=await w.vuelta({lle:'16:30',de:luis,gente:[{nombre:'Vera Vuelo',en:bos,hora:'16:00',vuelo:'AV8520',codigo:'24'}]});await w.vuelo('AV8520','16:00');
const R=(v)=>Object.values(v.s)[0];
await w.q("update reservations set reserve_place='aero', flight_code=null where id=$1",[R(v1).r]);
await w.q("update reservations set reserve_place='rio_verde', flight_code=null where id=$1",[R(v3).r]);
await w.q("update reservations set ground_ops=true, flight_code=null where id=$1",[R(v2).r]);
await w.q("insert into route_published_days(organization_id,day,source) select id,'2026-12-23','tablero' from organizations limit 1 on conflict do nothing");
await w.q('delete from notification_outbox');
const per={rita:{u:R(v1).u,nombre:'Rita Reserva'},tere:{u:R(v2).u,nombre:'Tere Tierra'},hugo:{u:R(v3).u,nombre:'Hugo Hotel'},vera:{u:R(v4).u,nombre:'Vera Vuelo'}};
// El jefe junta a Rita con Tere, como hoy.
const jr=await w.rpc(w.jefe,'admin_pasar_reserva',{p_reservation:R(v1).r,p_route:v2.ra}).catch(e=>({error:e.message}));console.log('  juntar:',JSON.stringify(jr).slice(0,200));
const ar=await w.avisos(per.rita);console.log('  a Rita le llega:',ar.map(x=>x.title+' — '+x.body));
const ld=await w.avisos(luis);console.log('  a Luis le llega:',ld.map(x=>x.title+' — '+x.body));
const cal=(await w.one("select to_char(calculated_pickup_at at time zone 'America/Bogota','HH24:MI') h from reservations where id=$1",[R(v1).r])).h;t('por dentro la vuelta quedó 14:40 (igual que siempre)',cal==='14:40',cal);
if(!antes){t('a Rita no le llega ninguna hora',!ar.some(x=>/14:40|Cambió la hora/.test(x.title+x.body)),ar)}
const txt=(p)=>p.evaluate(()=>{const e=document.querySelector('.rx-pass');return e?e.innerText.replace(/\n+/g,' | '):'(sin pase) '+document.body.innerText.replace(/\n+/g,' | ').slice(0,300)});
const corta=(p)=>p.evaluate(()=>[...document.querySelectorAll('.rx-pass *, .rxv *')].filter(e=>e.children.length===0&&e.offsetParent&&getComputedStyle(e).overflow==='hidden'&&e.scrollWidth>e.clientWidth+1).map(e=>e.textContent.trim().slice(0,60)));
const abre=async(c,n,x={})=>{const p=await w.pagina(c,{...X,...x});await p.waitForSelector('.rx-pass',{timeout:15000}).catch(()=>{});await w.dormir(900);
 for(let i=0;i<4;i++){const b=p.locator('button:visible',{hasText:/^(Ahora no|Cerrar|Omitir|Saltar|Entendido|Más tarde|Listo)$/}).first();if(!(await b.count()))break;await b.click().catch(()=>{});await w.dormir(400)}
 await w.foto(p,pre+'-'+n);return p};
const [r,te]=await Promise.all([abre(per.rita,'1-rita'),abre(per.tere,'2-tere')]);const [h,ve]=await Promise.all([abre(per.hugo,'3-hugo'),abre(per.vera,'4-vera')]);
const T={rita:await txt(r),tere:await txt(te),hugo:await txt(h),vera:await txt(ve)};console.log(T);
if(!antes){
 t('Rita ve la suya, 14:00, y no 14:40',/14:00/.test(T.rita)&&!/14:40/.test(T.rita)&&/JMC/.test(T.rita),T.rita);
 t('Tere (tierra) ve la que dio',/Sales del aeropuerto \| 14:40/.test(T.tere)&&!/recogemos/i.test(T.tere),T.tere);
 t('Hugo ve 15:10 y dónde lo esperan',/15:10/.test(T.hugo)&&/Río Verde/.test(T.hugo),T.hugo);
 t('Vera (en vuelo) igual que antes: la hora de su vuelo',/16:00/.test(T.vera)&&!/16:30/.test(T.vera),T.vera);
 for(const [n,p] of [['Rita',r],['Tere',te],['Hugo',h]])t('nada cortado: '+n,(await corta(p)).length===0,await corta(p));
}
// El viaje abierto.
await r.evaluate((id)=>window.Auxiliar.openTrip(id),R(v1).r);await w.dormir(1500);await w.foto(r,pre+'-5-rita-viaje');
const tv=await r.evaluate(()=>document.body.innerText.replace(/\n+/g,' | '));console.log('  viaje de Rita:',tv.slice(0,500));t('se abrió el viaje',/CÓDIGO DE ENCUENTRO/i.test(tv),tv.slice(0,200));if(!antes)t('en el viaje tampoco sale 14:40',!/14:40/.test(tv)&&/14:00/.test(tv),tv.slice(0,400));
// Pantalla angosta.
if(!antes){const a=await abre(per.hugo,'6-hugo-320',{ancho:320,alto:640});t('en un celular angosto nada cortado',(await corta(a)).length===0,await corta(a))}
// Jefe y conductor siguen viendo las 14:40.
const [j,c]=await Promise.all([w.pagina(w.jefe,{...X,ancho:390,alto:844,ir:'#/rutas'}),w.pagina(luis,X)]);
await j.waitForSelector('.al-v[data-k]',{timeout:20000}).catch(()=>{});await c.waitForSelector('.opx .o-gb, .opx .o-cof',{timeout:20000}).catch(()=>{});await w.dormir(1500);
const tj=await j.evaluate(()=>document.body.innerText.replace(/\n+/g,' | ')),tc=await w.lista(c);t('el jefe sigue viendo 14:40',/14:40/.test(tj),tj.slice(0,300));t('el conductor sigue viendo 14:40',/14:40/.test(tc),tc.slice(0,300));await w.foto(j,pre+'-7-jefe');await w.foto(c,pre+'-8-conductor');
cuenta();await w.fin();
