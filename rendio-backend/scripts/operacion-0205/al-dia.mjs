// 30-dic-2026 (0210) · Asignación se pone al día sola apenas algo cambia. El caso: alguien cambió su vuelo a las 9:12, la base lo pasó
// de vuelta en el acto y la pantalla del jefe lo siguió mostrando en la de antes. Gente inventada.
//   ANCHO=390 → en celular.   HASTA=209 → la base sin 0210 (la pantalla mira la gente una vez por minuto).
import {mundo} from './mundo.mjs';
import {t,cuenta} from './dia.mjs';
const an=+(process.env.ANCHO||1440),F=an>500?'c':'m',hasta=process.env.HASTA?+process.env.HASTA:0;
const w=await mundo({ahora:'2026-12-23T07:30:00-05:00',ajustes:{asignacion_lista:true},...(hasta?{hasta}:{})}),{cei,bos,mar,lla,car,ori}=w.L;
const luis=await w.conductor('Luis Prueba','1',{turno:-60}),carlos=await w.conductor('Carlos Ríos','2',{turno:-60});await w.horario([luis,carlos]);
const v1=await w.vuelta({lle:'09:10',de:luis,gente:[{nombre:'Moncho Cambia',en:cei,hora:'08:25',vuelo:'AV8545',codigo:'81'},{nombre:'Carla Queda',en:bos,hora:'08:30',vuelo:'AV8545',codigo:'82'},{nombre:'Gloria Queda',en:cei,hora:'08:30',vuelo:'AV8545',codigo:'83'}]});
const v2=await w.vuelta({lle:'12:40',gente:[{nombre:'Yesi Tarde',en:bos,hora:'12:05',vuelo:'AV9717',codigo:'84'}]});
await w.q("update route_assignments set pool=true, para_tomar=true, status='planned', driver_profile_id=null where id=$1",[v2.ra]);
const v3=await w.vuelta({sal:'10:00',de:luis,deben:'10:50',gente:[{nombre:'Pia Sale',en:car,hora:'11:00',eta:'10:00',codigo:'85'},{nombre:'Quin Sale',en:bos,hora:'11:05',eta:'10:25',codigo:'86'}]});
const v4=await w.vuelta({sal:'14:00',de:carlos,deben:'14:50',gente:[{nombre:'Rosa Tarde',en:lla,hora:'15:00',eta:'14:00',codigo:'87'}]});
for(const [f,h] of [['AV8545','08:28'],['AV9717','12:05']])await w.vuelo(f,h);
await w.q("insert into route_published_days(organization_id,day,source) select id,'2026-12-23','tablero' from organizations limit 1 on conflict do nothing");
const j=await w.pagina(w.jefe,{ancho:an,alto:an>500?900:844,ir:'#/rutas'});
await j.waitForSelector('.al-v[data-k]',{timeout:20000});await w.dormir(2500);
// Cuántas veces lee cada cosa.
await j.evaluate(()=>{window.__lee={};for(const f of ['diaHuella','listRoutePlanning','getPublishedPlan']){const o=Api[f];if(!o)continue;__lee[f]=0;Api[f]=function(){__lee[f]++;return o.apply(this,arguments)}}});
const ve=async(x)=>j.evaluate((x)=>{const c=[...document.querySelectorAll('.al-v[data-k]')].find(e=>e.innerText.includes(x));return c?[...c.querySelectorAll('.al-pe .al-nl b')].map(e=>e.innerText.split(' ')[0]).join(', '):null},x);
const todo=()=>j.evaluate(()=>document.querySelector('#al-li').innerText.replace(/\s+/g,' '));
const abierta=()=>j.evaluate(()=>{const s=RendioAsignacionLista._st,x=s.sel&&s.ts.get(s.sel);return x?x.gente.map(p=>p.n.split(' ')[0]).join(', '):null});
// Vigía: ¿la pantalla se apagó, dijo «Cargando» o se quedó sin tarjetas en algún momento?
await j.evaluate(()=>{window.__feo=[];const li=document.querySelector('#al-li');new MutationObserver(()=>{if(li.classList.contains('al-carga'))__feo.push('apagada');if(!li.querySelector('.al-v'))__feo.push('vacía: '+li.innerText.slice(0,60))}).observe(li,{childList:true,attributes:true,subtree:true})});
const res=async(n)=>(await w.one("select r.id, p.id u from reservations r join auxiliar_profiles a on a.id=r.auxiliar_profile_id join profiles p on p.id=a.profile_id where p.full_name=$1",[n]));
const como=async(u,sql,v)=>{await w.q("select set_config('request.jwt.claims',$1,false), set_config('request.jwt.claim.sub',$2,false)",[JSON.stringify({sub:u,role:'authenticated'}),u]);try{return await w.one(sql,v)}finally{await w.q("select set_config('request.jwt.claims','',false), set_config('request.jwt.claim.sub','',false)")}};
const cambia=async(n,h,vuelo)=>{const x=await res(n);return (await como(x.u,'select auxiliar_change_flight($1,$2,$3::timestamptz,null) r',[x.id,vuelo||null,'2026-12-23T'+h+':00-05:00'])).r};
const tarda=async(f,ms=14000)=>{const a=performance.now();const ok=await w.espera(f,ms);return ok?Math.round(performance.now()-a)/1000:null};
const lee=(f)=>j.evaluate((f)=>__lee[f]||0,f),pesadas=()=>lee('listRoutePlanning'),latidos=()=>lee('diaHuella');
// 0. Quieta: solo pregunta, no relee.
{const a=await pesadas(),b=await latidos();await w.dormir(9000);const c=await pesadas()-a,d=await latidos()-b;if(!hasta){t('sin cambios: pregunta cada 4 s y no relee nada',c===0&&d>=2&&d<=3,[c,d])}else t('sin 0210: no insiste con una función que no existe',d<=1,d)}
await w.foto(j,F+'1-antes');
if(hasta){ // base vieja: el repaso del minuto
 await cambia('Moncho Cambia','12:05','AV9717');const antes=await ve('Carla Queda');await j.evaluate(()=>RendioRutasV2._refrescarFines());await w.dormir(1500);
 t('sin 0210, al repaso del minuto Moncho sale de la de las 9:10',/Moncho/.test(antes)&&!/Moncho/.test(await ve('Carla Queda')),[antes,await ve('Carla Queda')]);t('y aparece con su vuelo nuevo',/Moncho Cambia AV9717/.test(await todo()),await todo());cuenta();await w.fin();}
// 1. EL CASO. Con la tarjeta de las 14:00 abierta y la lista bajada.
await j.locator('.al-v[data-k]',{hasText:'Rosa Tarde'}).first().locator('.al-hr').first().click();await w.dormir(700);if(an<=500){await j.keyboard.press('Escape');await w.dormir(400)}
const ab0=await abierta();await w.dormir(1700);
const r=await cambia('Moncho Cambia','12:05','AV9717');console.log('  la base:',JSON.stringify(r).slice(0,160));
// (la base decide si va con Yesi o en una suya; aquí importa que la pantalla lo muestre donde quedó)
const nuevo=()=>j.evaluate(()=>[...document.querySelectorAll('.al-v[data-k]')].some(e=>/Moncho Cambia\s+AV9717/.test(e.innerText.replace(/\s+/g,' '))&&!/Carla/.test(e.innerText)));
const s1=await tarda(nuevo);t('EL CASO: cambió su vuelo y sale solo en su vuelta nueva',s1!=null,await todo());console.log('  tardó',s1,'s');t('en menos de 8 segundos',s1!=null&&s1<8,s1);
t('ya no está en la de las 9:10',await ve('Carla Queda')==='Carla, Gloria'||await ve('Carla Queda')==='Gloria, Carla',await ve('Carla Queda'));
t('la tarjeta abierta sigue siendo la misma',(await abierta())===ab0&&/Rosa/.test(ab0),[ab0,await abierta()]);
const am=await tarda(()=>j.evaluate(()=>[...document.querySelectorAll('.al-pe.al-cam')].some(e=>/Moncho/.test(e.innerText))),6000);t('y sale de amarillo «Cambió su hora» de una vez',am!=null);await w.foto(j,F+'2-moncho-paso');
// 2. El otro jefe, en otro aparato, pasa a alguien de una llegada a otra.
const j2=w.jefe;const g=await res('Gloria Queda');await w.rpc(j2,'admin_pasar_reserva',{p_reservation:g.id,p_route:v2.ra});
const s2=await tarda(async()=>/Gloria/.test(await ve('Yesi Tarde')||''));t('otro jefe pasa a Gloria desde otro aparato: aquí se ve',s2!=null&&!/Gloria/.test(await ve('Carla Queda')||''),await todo());console.log('  tardó',s2,'s');
// 3. Otro jefe cambia el conductor y sale el aviso de qué cambió.
await w.rpc(j2,'admin_route_set_driver',{p_route:v4.ra,p_driver:luis.dp}).catch(async(e)=>console.log('  set_driver:',e.message));
const s3=await tarda(()=>j.evaluate(()=>{const c=[...document.querySelectorAll('.al-v[data-k]')].find(e=>e.innerText.includes('Rosa Tarde'));return /Luis/.test(c.innerText)}));t('otro jefe cambia el conductor: se ve',s3!=null,await todo());const av=await j.evaluate(()=>(document.querySelector('#rv2-toast')||{}).innerText||'');console.log('  aviso:',av);t('dice qué cambió, en palabras',/^Cambió la de las 14:00 quedó con Luis\.$|^Cambió: la salida de las 14:00 quedó con Luis\.$/.test(av.trim()),av);
// 4. Alguien cancela y alguien pide.
{const q=await res('Quin Sale');await w.q("update reservations set cancelled_at=now() where id=$1",[q.id]);const s=await tarda(async()=>!/Quin/.test(await todo()));t('cancela: sale solo de su vuelta y Pia sigue',s!=null&&await ve('Pia Sale')==='Pia',await todo())}
{const n=await w.vuelta({sal:'08:40',de:luis,deben:'09:20',gente:[{nombre:'Nora Nueva',en:ori,hora:'09:30',eta:'08:40',codigo:'88'}]});const s=await tarda(async()=>/Nora/.test(await todo()));t('aparece una vuelta nueva antes que las demás',s!=null);t('y la abierta sigue siendo la de Rosa',(await abierta())===ab0,await abierta())}
// 5. Lo que marca el conductor.
{const a=await pesadas();await w.q("update route_stops set status='delivered', actual_arrival_at=now(), actual_pickup_at=now(), actual_dropoff_at=now() where route_assignment_id=$1",[v1.ra]);const s=await tarda(async()=>/Carla Queda.{0,90}Terminada/.test(await todo()),12000);t('el conductor termina: dice «Terminada»',s!=null,await todo());t('para eso no relee los pedidos',await pesadas()===a,await pesadas()-a)}
await w.foto(j,F+'3-al-final');
const feo=await j.evaluate(()=>window.__feo);t('en todo este rato nunca se apagó ni quedó vacía',!feo.length,feo.slice(0,4));
// 6. Lo que quedó solo es LO MISMO que al recargar a mano.
const solo=await todo(),fs=await j.evaluate(()=>rtFirmaPlan());await j.evaluate(()=>RendioRutasV2.cargarDia('2026-12-23'));await w.dormir(2500);const mano=await todo(),fm=await j.evaluate(()=>rtFirmaPlan());
t('la lista queda igual que recargando a mano',solo===mano,[solo,mano]);t('y el plan por dentro también',fs===fm,[fs,fm]);
cuenta();await w.fin();
