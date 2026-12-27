// 0207 · El caso del 27-dic: se publica con salidas SIN conductor, alguien cambia su hora en la app y la vuelta se quedaba en la hora vieja.
// Ahora la vuelta se corre, los jefes se enteran y esa persona sale en amarillo en las dos pantallas.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia({ahora:'2026-12-23T03:40:00-05:00',ajustes:{asignacion_lista:true}}),{cei,bos,ori,car}=w.L;
const borr=(x)=>w.q("update route_assignments set driver_profile_id=null, vehicle_id=null, status='draft' where id=$1",[x]);
const u=await w.vuelta({sal:'14:00',de:w.luis,deben:'14:50',gente:[{nombre:'Lina Sola',en:car,hora:'15:00',eta:'14:00',codigo:'61'}]});
const dos=await w.vuelta({sal:'14:40',de:w.luis,deben:'15:20',gente:[{nombre:'Pia Doble',en:cei,hora:'15:30',eta:'14:40',codigo:'62'},{nombre:'Quin Doble',en:bos,hora:'15:35',eta:'14:50',codigo:'63'}]});
for(const v of [u,dos])await borr(v.ra);
const org=(await w.one('select id from organizations limit 1')).id,pub=(d,h)=>w.q("insert into route_published_days(organization_id,day,source,created_at) values($1,$2,'tablero',now()-make_interval(hours=>$3)) on conflict do nothing",[org,d,h]);
const pid=async(n)=>w.one("select r.id, p.id u from reservations r join auxiliar_profiles a on a.id=r.auxiliar_profile_id join profiles p on p.id=a.profile_id where p.full_name=$1",[n]);
const cambia=async(n,h,vuelo)=>{const x=await pid(n);await w.q("select set_config('request.jwt.claims',$1,false), set_config('request.jwt.claim.sub',$2,false)",[JSON.stringify({sub:x.u,role:'authenticated'}),x.u]);
 try{return (await w.one('select auxiliar_change_flight($1,$2,$3::timestamptz,null) r',[x.id,vuelo||null,'2026-12-23T'+h+':00-05:00'])).r}finally{await w.q("select set_config('request.jwt.claims','',false), set_config('request.jwt.claim.sub','',false)")}};
const donde=async(n)=>w.one("select ra.id, ra.status s, ra.driver_profile_id d, to_char(ra.planned_start_at at time zone 'America/Bogota','HH24:MI') sale, to_char(ra.deadline_at at time zone 'America/Bogota','HH24:MI') lim, to_char(s.estimated_arrival_at at time zone 'America/Bogota','HH24:MI') rec from route_stops s join route_assignments ra on ra.id=s.route_assignment_id where s.reservation_id=$1",[(await pid(n)).id]);
const marca=async(n)=>(await w.one('select cambio_de_hora($1) m',[(await pid(n)).id])).m;
const av=async(l)=>w.q("select o.title,o.body,p.role from notification_outbox o join profiles p on p.id=o.profile_id where o.dedupe_key like $1",[l]).catch(async()=>w.q("select o.title,o.body from notification_outbox o where o.dedupe_key like $1",[l]));
const otras=async()=>JSON.stringify(await w.q("select ra.id,ra.planned_start_at,ra.driver_profile_id,ra.status,(select string_agg(s.id::text||s.stop_order||coalesce(s.estimated_arrival_at::text,'-'),',' order by s.stop_order) from route_stops s where s.route_assignment_id=ra.id) x from route_assignments ra where ra.id<>all($1) order by 1",[[u.ra,dos.ra,w.v2.ra]]));
// Sin publicar: igual que siempre.
const s0=await cambia('Lina Sola','15:10');t('sin publicar: se guarda y nadie se mueve (igual que antes)',s0.mode==='updated'&&(await donde('Lina Sola')).sale==='14:00'&&!(await marca('Lina Sola')),[s0,await donde('Lina Sola')]);
await pub('2026-12-23',0);await w.pasan(1);t('lo que cambió antes de publicar no se marca',!(await marca('Lina Sola')));
const h0=await otras();
// 1. Iba sola: su misma vuelta se corre.
const a=await cambia('Lina Sola','21:00'),da=await donde('Lina Sola');console.log('  ',JSON.stringify(a).slice(0,300),da);
t('iba sola: su misma vuelta pasa a la hora nueva',da.id===u.ra&&da.lim==='21:00'&&da.sale>'19:30'&&da.sale<'20:45'&&da.rec===da.sale,da);t('sigue sin conductor (lo pone un jefe)',da.d===null&&da.s==='draft');
const ja=await av('cambiohora:%');t('a los jefes les suena UNA vez, con la recogida y lo que falta',ja.length===1&&/Lina/.test(ja[0].title)&&/21:00|9:00/.test(ja[0].title)&&/falta ponerle conductor/.test(ja[0].body),ja);console.log('  aviso:',ja[0]&&ja[0].title,'—',ja[0]&&ja[0].body);
t('nadie más se movió',await otras()===h0);
// 2. Iba con otra y todavía cabe: no se toca.
const b=await cambia('Pia Doble','15:35'),db=await donde('Pia Doble');t('iba con otra y cabe: todo igual',db.id===dos.ra&&db.rec==='14:40',[b,db]);
// 3. Ya no cabe: sale de ahí y la otra queda como estaba.
const q0=await donde('Quin Doble'),c=await cambia('Pia Doble','22:00'),dc=await donde('Pia Doble'),q1=await donde('Quin Doble');console.log('  ',JSON.stringify(c).slice(0,300),dc);
t('ya no cabe: pasa a otra vuelta a su hora',!!dc&&dc.id!==dos.ra&&dc.sale>'20:00',dc);t('la compañera queda como estaba',JSON.stringify(q0)===JSON.stringify(q1),[q0,q1]);
// 4. Con conductor: lo de siempre, y ahora con la marca.
const d=await cambia('Fabio Cuatro','08:45'),dd=await donde('Fabio Cuatro');console.log('  ',JSON.stringify(d).slice(0,200),dd);t('con conductor sigue igual que siempre: se corre y sigue con Luis',dd.id===w.v2.ra&&dd.d===w.luis.dp&&dd.sale>'07:20',dd);
t('por esa no les suena a los jefes por falta de conductor',!(await av('cambiohora:%')).some((x)=>/Fabio/.test(x.title)));
const m=await marca('Fabio Cuatro');t('la marca dice de qué hora a cuál',!!m&&new Date(m.antes).toISOString()==='2026-12-23T13:05:00.000Z'&&new Date(m.ahora).toISOString()==='2026-12-23T13:45:00.000Z',m);
t('nadie llama la función directo por la API',!(await w.one("select has_function_privilege('authenticated','cambio_de_hora(uuid)','EXECUTE') x")).x&&!(await w.one("select has_function_privilege('anon','cambio_de_hora(uuid)','EXECUTE') x")).x);
const lz=await cambia('Luz Dos','05:40');console.log('  Luz:',JSON.stringify(lz).slice(0,260),await donde('Luz Dos'),await marca('Luz Dos'));
// Las pantallas: jefe en computador y celular, conductor normal, angosto y de noche.
const [j,p]=await Promise.all([w.pagina(w.jefe,{ancho:1440,alto:900,ir:'#/rutas'}),w.abre(w.luis)]);await j.waitForSelector('.al-v[data-k]',{timeout:20000});
await j.waitForSelector('.al-pe.al-cam',{timeout:9000}).catch(()=>{});await w.dormir(600);const jm=()=>j.evaluate(()=>[...document.querySelectorAll('.al-pe.al-cam')].map((e)=>({t:e.innerText.replace(/\n+/g,' | '),bg:getComputedStyle(e).backgroundColor,cab:[...e.querySelectorAll('.al-cam1')].every((x)=>x.scrollWidth<=x.clientWidth+1)})));
const J=await jm();console.log('  jefe:',J.map((x)=>x.t));t('el jefe los ve en amarillo con la línea pequeña',J.length>=3&&J.some((x)=>/Fabio.*Cambió su hora: 0?8:05 → 0?8:45/.test(x.t))&&J.every((x)=>x.cab),J);t('a los demás no',!J.some((x)=>/Alicia|Quin|Mario/.test(x.t)));
await j.locator('.al-v[data-k]',{hasText:'Fabio Cuatro'}).first().scrollIntoViewIfNeeded();await j.locator('.al-v[data-k] .al-hr',{hasText:dd.sale}).first().click().catch(()=>{});await w.dormir(900);await w.foto(j,'210-cambio-jefe');
t('en el detalle dice además cuándo lo cambió',/Cambió su hora: 0?8:05 → 0?8:45 · \d+:\d\d/.test(await j.evaluate(()=>document.querySelector('.al-ta')?.innerText||'')),await j.evaluate(()=>(document.querySelector('.al-ta')?.innerText||'').slice(0,500)));
const pm=(x)=>x.evaluate(()=>[...document.querySelectorAll('.opx .cam')].filter((e)=>e.matches('.o-pe,.o-wl>span')).map((e)=>{const r=e.getBoundingClientRect(),c=e.querySelector('.o-cam');return{t:e.innerText.replace(/\n+/g,' | '),v:r.left>=0&&r.right<=innerWidth&&c.scrollWidth<=c.clientWidth+1}}));
const P=await pm(p);await w.foto(p,'211-cambio-conductor');console.log('  conductor:',P.map((x)=>x.t));t('Luis ve en amarillo a Fabio y a Luz',P.some((x)=>/Fabio.*Cambió su hora: presentación 0?8:05.* → 0?8:45/.test(x.t))&&P.some((x)=>/Luz/.test(x.t))&&P.every((x)=>x.v),P);
await w.toca(p,'[data-o=ver][data-k=todas]');await w.dormir(900);await w.foto(p,'212-cambio-todas');t('en «Todas» también',(await pm(p)).length>=3,await pm(p));await w.toca(p,'[data-o=ver][data-k=mias]');
await p.setViewportSize({width:320,height:700});await w.dormir(700);await w.foto(p,'213-cambio-320');t('en 320 px cabe',(await pm(p)).every((x)=>x.v),await pm(p));await p.setViewportSize({width:390,height:844});
await j.setViewportSize({width:390,height:844});await w.dormir(1200);await j.locator('.al-pe.al-cam',{hasText:'Fabio'}).first().scrollIntoViewIfNeeded().catch(()=>{});await w.foto(j,'214-cambio-jefe-celu');const K=await jm();t('al jefe en el celular le cabe',K.length>=3&&K.every((x)=>x.cab),K);
await p.evaluate(()=>document.querySelector('#driver-ruta-ui, .rx-phone')?.classList.add('night'));await w.dormir(300);await w.foto(p,'215-cambio-noche');
// Al recogerla, se quita.
await w.pasan(62);await w.dormir(600);await w.gran(p);await w.dormir(8600);await p.context().setGeolocation({latitude:6.158,longitude:-75.368,accuracy:10});await w.dormir(1500);await w.gran(p);await w.dormir(1200);await w.cod(p,'42');await w.dormir(1800);
await p.context().setGeolocation({latitude:6.166,longitude:-75.372,accuracy:10});await w.dormir(1500);t('mientras va por Luz sigue marcada',(await pm(p)).some((x)=>/Luz/.test(x.t)),await pm(p));await w.gran(p);await w.dormir(1200);await w.cod(p,'17');await w.dormir(1800);
t('a bordo: se quita el amarillo',!(await pm(p)).some((x)=>/Luz/.test(x.t)),await pm(p));
// Si vuelve a la hora que tenía, no hay marca.
await cambia('Lina Sola','15:10');t('si vuelve a la hora que tenía, se quita sola',!(await marca('Lina Sola'))&&(await donde('Lina Sola')).sale<'15:00',await donde('Lina Sola'));
cuenta();await w.fin();
