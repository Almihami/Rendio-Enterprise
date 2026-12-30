// 30-dic-2026 (0210) · Ponerse al día sola NUNCA le daña lo que está haciendo a quien administra, ni borra la lista si falla la señal.
//   ANCHO=390 → en celular.   PARTE=1 (lo que tiene entre manos) · PARTE=2 (la señal y lo demás) · sin PARTE, todo.
import {mundo} from './mundo.mjs';
import {t,cuenta} from './dia.mjs';
const an=+(process.env.ANCHO||1440),P=process.env.PARTE||'12',F='z'+(an>500?'c':'m'),w=await mundo({ahora:'2026-12-23T07:30:00-05:00',ajustes:{asignacion_lista:true}}),{cei,bos,mar,lla,car,ori}=w.L;
const luis=await w.conductor('Luis Prueba','1',{turno:-60}),carlos=await w.conductor('Carlos Ríos','2',{turno:-60});await w.horario([luis,carlos]);
const v1=await w.vuelta({lle:'09:10',de:luis,gente:[{nombre:'Carla Queda',en:bos,hora:'08:30',vuelo:'AV8545',codigo:'82'},{nombre:'Gloria Queda',en:cei,hora:'08:30',vuelo:'AV8545',codigo:'83'},{nombre:'Hilda Queda',en:cei,hora:'08:30',vuelo:'AV8545',codigo:'89'}]});
const v2=await w.vuelta({lle:'12:40',de:carlos,gente:[{nombre:'Yesi Tarde',en:mar,hora:'12:05',vuelo:'AV9717',codigo:'84'}]});
const v3=await w.vuelta({sal:'10:00',de:luis,deben:'10:50',gente:[{nombre:'Pia Sale',en:car,hora:'11:00',eta:'10:00',codigo:'85'},{nombre:'Quin Sale',en:bos,hora:'11:05',eta:'10:25',codigo:'86'}]});
const v4=await w.vuelta({sal:'14:00',de:carlos,deben:'14:50',gente:[{nombre:'Rosa Tarde',en:lla,hora:'15:00',eta:'14:00',codigo:'87'}]});
const v5=await w.vuelta({sal:'10:30',de:carlos,deben:'11:00',gente:[{nombre:'Sol Sale',en:cei,hora:'11:10',eta:'10:30',codigo:'90'}]});
for(const [f,h] of [['AV8545','08:28'],['AV9717','12:05']])await w.vuelo(f,h);
await w.q("insert into route_published_days(organization_id,day,source) select id,'2026-12-23','tablero' from organizations limit 1 on conflict do nothing");
const j=await w.pagina(w.jefe,{ancho:an,alto:an>500?900:844,ir:'#/rutas'});await j.waitForSelector('.al-v[data-k]',{timeout:20000});await w.dormir(3000);
const ve=async(x)=>j.evaluate((x)=>{const c=[...document.querySelectorAll('.al-v[data-k]')].find(e=>e.innerText.includes(x));return c?[...c.querySelectorAll('.al-pe .al-nl b')].map(e=>e.innerText.split(' ')[0]).sort().join(', '):null},x);
const todo=()=>j.evaluate(()=>document.querySelector('#al-li').innerText.replace(/\s+/g,' ')),toast=()=>j.evaluate(()=>{const e=document.querySelector('#rv2-toast');return e&&!e.hidden?e.innerText:''});
const res=async(n)=>(await w.one("select r.id from reservations r join auxiliar_profiles a on a.id=r.auxiliar_profile_id join profiles p on p.id=a.profile_id where p.full_name=$1",[n])).id;
const pasa=async(n,ra)=>w.rpc(w.jefe,'admin_pasar_reserva',{p_reservation:await res(n),p_route:ra});
const tarda=async(f,ms=14000)=>{const a=performance.now();return (await w.espera(f,ms))?Math.round(performance.now()-a)/1000:null};
const fila=(x)=>j.locator('.al-v[data-k]',{hasText:x}).first();
if(P.includes('1')){
// 1. Tiene abierta la hora de una vuelta y la está cambiando.
await fila('Rosa Tarde').scrollIntoViewIfNeeded();await fila('Rosa Tarde').locator('[data-al=pan][data-p=hora]').first().click();await w.dormir(500);
const campo=j.locator('[data-al=horain]:visible').first();await campo.fill('14:2');await pasa('Gloria Queda',v2.ra);await w.dormir(9000);
t('con la hora a medio escribir, no se le toca nada',await campo.inputValue()==='14:2'&&/Gloria/.test(await ve('Carla Queda')),[await campo.inputValue().catch(()=>null),await ve('Carla Queda')]);await w.foto(j,F+'1-escribiendo');
await fila('Rosa Tarde').locator('[data-al=pan][data-p=hora]').first().click().catch(()=>{});await j.evaluate(()=>{const s=RendioAsignacionLista._st;if(s.pan){s.pan=null;RendioAsignacionLista.lista();RendioAsignacionLista.detalle()}});
t('al cerrarla se pone al día',await tarda(async()=>/Gloria/.test(await ve('Yesi Tarde')||''))!=null,await todo());
// 2. Panel de conductores olvidado abierto: al minuto sin tocar, ya no frena.
await fila('Rosa Tarde').locator('[data-al=pan][data-p=cond]').first().click();await w.dormir(400);await pasa('Hilda Queda',v2.ra);await w.dormir(6000);
t('con la lista de conductores abierta, espera',/Hilda/.test(await ve('Carla Queda')),await ve('Carla Queda'));await j.evaluate(()=>{RendioRutasV2._alDia.toque-=61000});
t('si se quedó abierta un minuto, se pone al día igual',await tarda(async()=>/Hilda/.test(await ve('Yesi Tarde')||''))!=null);
// 3. Tiene un cambio sin publicar.
const movida=await j.evaluate(()=>{const l=rt.lanes.find(x=>(rt.order[x.id]||[]).some(k=>rt.aux[k].n==='Quin Sale')),d=rt.lanes.find(x=>(rt.order[x.id]||[]).some(k=>rt.aux[k].n==='Sol Sale')),k=rt.order[l.id].find(k=>rt.aux[k].n==='Quin Sale');RendioRutasV2._mover(k,l.id,d.id);return RendioRutasV2._motor.cambiosPropios()});
await w.dormir(2500);t('(preparación) queda un cambio sin publicar',movida===true&&/Quin/.test(await ve('Sol Sale')),await ve('Sol Sale'));
await pasa('Gloria Queda',v1.ra);const dijo=await tarda(async()=>/se pone al día apenas publiques/i.test(await toast()));t('lo dice, una vez',dijo!=null,await toast());await w.foto(j,F+'2-pendiente');
await w.dormir(9000);t('no le borra el cambio ni insiste',/Quin/.test(await ve('Sol Sale'))&&!/publiques/.test(await toast()),[await ve('Sol Sale'),await toast()]);
await j.evaluate(()=>RendioRutasV2._motor.undo());t('al deshacerlo (o publicarlo) se pone al día',await tarda(async()=>/Gloria/.test(await ve('Carla Queda')||'')&&/Quin/.test(await ve('Pia Sale')||''))!=null,await todo());
// 4. Publica un cambio suyo de verdad mientras el otro jefe cambia otra cosa.
await j.evaluate(()=>{const l=rt.lanes.find(x=>(rt.order[x.id]||[]).some(k=>rt.aux[k].n==='Quin Sale')),d=rt.lanes.find(x=>(rt.order[x.id]||[]).some(k=>rt.aux[k].n==='Sol Sale')),k=rt.order[l.id].find(k=>rt.aux[k].n==='Quin Sale');RendioRutasV2._mover(k,l.id,d.id)});
await pasa('Hilda Queda',v1.ra);await w.dormir(2500);
await j.locator('[data-al=publicar]:visible').first().click();await w.dormir(1300);await j.locator('#rv2-sheet button:visible',{hasText:/Publicar/}).last().click();await w.dormir(1000);
console.log('  hoja:',await j.evaluate(()=>{const e=document.querySelector('#rv2-sheet');return e.hidden?'(cerrada)':e.innerText.replace(/\s+/g,' ').slice(0,300)}),'|',await toast());
{const dm=j.locator('#rv2-sheet button:visible',{hasText:/de todos modos/});if(await dm.count())await dm.last().click().catch(()=>{})}
const q=async(n)=>(await w.one("select (select string_agg(split_part(p.full_name,' ',1),', ' order by p.full_name) from route_stops z join reservations r on r.id=z.reservation_id join auxiliar_profiles a on a.id=r.auxiliar_profile_id join profiles p on p.id=a.profile_id where z.route_assignment_id=s.route_assignment_id) g from route_stops s where s.reservation_id=$1",[await res(n)])).g;
t('publica lo suyo y la pantalla trae lo del otro',await tarda(async()=>/Hilda/.test(await ve('Carla Queda')||'')&&/Quin/.test(await ve('Sol Sale')||'')&&!(await j.evaluate(()=>RendioRutasV2._motor.cambiosPropios())),16000)!=null,await todo());
const b1=await q('Quin Sale'),b2=await q('Hilda Queda');t('en la base quedaron los dos cambios',b1==='Quin, Sol'&&/Hilda/.test(b2)&&/Carla/.test(b2),[b1,b2]);
}
if(P.includes('2')){
// 5. Se va la señal.
await j.evaluate(()=>{window.__api={};for(const f of ['diaHuella','listRoutePlanning','getPublishedPlan']){__api[f]=Api[f];Api[f]=()=>Promise.reject(new Error('Failed to fetch'))}});
const antes=await todo();await pasa('Carla Queda',v2.ra);await w.dormir(9000);t('sin señal: la lista sigue ahí, igual',await todo()===antes,await todo());
await j.evaluate(()=>{Api.diaHuella=__api.diaHuella});await w.dormir(9000);t('vuelve a medias (falla al leer el día): sigue igual, no se borra',await todo()===antes,await todo());
await j.evaluate(()=>{Object.assign(Api,__api);window.dispatchEvent(new Event('online'))});t('vuelve la señal: se pone al día',await tarda(async()=>/Carla/.test(await ve('Yesi Tarde')||''))!=null,await todo());
// 6. Dos lecturas cruzadas: la del minuto, vieja, no deshace la nueva.
await j.evaluate(()=>{const o=Api.getPublishedPlan;let n=0;Api.getPublishedPlan=async function(){const r=await o.apply(this,arguments);if(n++===0)await new Promise(z=>setTimeout(z,7000));return r};window.__m=RendioRutasV2._refrescarFines()});await w.dormir(700);
console.log('  base:',JSON.stringify(await w.rpc(w.jefe,'admin_route_set_driver',{p_route:v2.ra,p_driver:luis.dp})).slice(0,300));const cs=async()=>j.evaluate(()=>[...document.querySelectorAll('.al-v[data-k]')].find(e=>e.innerText.includes('Yesi Tarde')).innerText);
t('se ve el conductor nuevo',await tarda(async()=>/Luis/.test(await cs()))!=null,await cs());await j.evaluate(()=>window.__m);await w.dormir(1200);t('la lectura vieja que llega tarde no lo devuelve',/Luis/.test(await cs()),await cs());
// 7. Otro día, sin nada: aparece lo que pidan.
await j.evaluate(()=>RendioRutasV2.cargarDia('2026-12-24'));await w.dormir(2500);t('un día vacío',!(await j.locator('.al-v[data-k]').count()));
await w.q("insert into reservations(auxiliar_profile_id,direction,required_arrival_at,pickup_address,pickup_latitude,pickup_longitude,residence_id,status_h2a) select auxiliar_profile_id,'home_to_airport','2026-12-24T15:00:00-05:00',pickup_address,pickup_latitude,pickup_longitude,residence_id,status_h2a from reservations where id=$1",[await res('Rosa Tarde')]).catch((e)=>console.log('  insertar:',e.message));
t('piden un traslado: el día deja de estar vacío solo',await tarda(async()=>j.evaluate(()=>rt.source==='live'&&rt.day==='2026-12-24'&&Object.values(rt.aux).some(a=>a.n==='Rosa Tarde')))!=null,await j.evaluate(()=>[rt.source,rt.day]));
}
cuenta();await w.fin();
