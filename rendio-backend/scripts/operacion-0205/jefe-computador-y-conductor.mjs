// El jefe en su computador y Luis en el celular, al mismo tiempo, contra la misma base.
import {dia,t,cuenta} from './dia.mjs';
const w=await dia({ajustes:{asignacion_lista:true}}),[j,p]=await Promise.all([w.pagina(w.jefe,{ancho:1440,alto:900,ir:'#/rutas'}),w.abre(w.luis)]);
await j.waitForSelector('.al-v[data-k]',{timeout:20000});await w.dormir(2500);await w.foto(j,'200-jefe');
const fila=(tx)=>j.locator('.al-v[data-k]',{hasText:tx}).first();const vivo=async()=>{await p.evaluate(async()=>{await DriverRutas._m.vivoTick();await DriverOp._t.trae()});await w.dormir(900)};
const de=async(ra)=>(await w.one('select driver_profile_id d from route_assignments where id=$1',[ra]))?.d;const tx=async(s)=>(await j.locator(s).first().innerText().catch(()=>'')).replace(/\n+/g,' | ');
console.log('fila Ana:',(await fila('Ana Cinco').innerText()).replace(/\n+/g,' | '));
// 1. cambiar conductor de la de las 07:00 (Luis → Dani)
await fila('Fabio Cuatro').locator('button',{hasText:'Cambiar conductor'}).click();await w.dormir(900);await w.foto(j,'201-cond');console.log('panel:',await tx('.al-pan, .al-p, [data-al=cond]'));
await j.locator('[data-al=cond]',{hasText:'Dani'}).first().click();await w.dormir(900);await w.foto(j,'202-cond2');console.log('botones:',await j.evaluate(()=>[...document.querySelectorAll('[data-al=condya],[data-al=condlista]')].map(b=>b.dataset.al+': '+b.innerText)));
const ya=j.locator('[data-al=condya]').first();if(await ya.count()){await ya.click();await w.dormir(2500)}
console.log('toast:',await tx('.rv2-toast, #rv2-toast'));await w.foto(j,'203-cond3');t('en la base la hace Dani',await de(w.v2.ra)===w.dani.dp,await de(w.v2.ra));
await vivo();console.log('luis:',await w.av(p));t('a Luis le dicen que ahora la hace Dani',/07:00.*Dani/.test(await w.av(p)),await w.av(p));t('ya no la tiene en su lista',!/Fabio/.test(await w.lista(p)));
// 2. cambiar la hora de la de las 04:50
await fila('Alicia Uno').locator('button',{hasText:'Cambiar hora'}).click();await w.dormir(900);await w.foto(j,'204-hora');console.log('campos:',await j.evaluate(()=>[...document.querySelectorAll('.al-v input, .al-det input')].map(i=>i.type+' '+i.value+' '+JSON.stringify(i.dataset))));
const h=j.locator('input[data-al=horain]');await h.nth(0).fill('04:55');await h.nth(0).blur();await w.dormir(500);await w.foto(j,'205-hora2');console.log('botones hora:',await j.evaluate(()=>[...document.querySelectorAll('.al-v button,.al-ta button')].filter(b=>/ora|Guardar|Listo/.test(b.innerText)&&b.offsetParent).map(b=>b.dataset.al+': '+b.innerText)));
await j.locator('[data-al=horaok]').first().click().catch(e=>console.log('sin horaok'));await w.dormir(1500);console.log('toast:',await tx('.rv2-toast, #rv2-toast'));await w.foto(j,'206-hora3');console.log((await fila('Alicia Uno').innerText()).replace(/\n+/g,' | '));
// 3. arrastrar a Juan (05:10) a la de las 04:30 de Carlos
await fila('Mario Siete').scrollIntoViewIfNeeded();await w.dormir(400);const a=await j.locator('.al-v [data-al], .al-v .al-pe, .al-v .al-g',{hasText:'Juan Tres'}).first().boundingBox(),b=await fila('Mario Siete').boundingBox();console.log(a&&1,b&&1);
await j.mouse.move(a.x+12,a.y+a.height/2);await j.mouse.down();await j.mouse.move(a.x+20,a.y-10,{steps:5});await j.mouse.move(b.x+b.width/2,b.y+60,{steps:14});await w.dormir(500);await w.foto(j,'207-arrastra');await j.mouse.up();await w.dormir(1500);console.log('toast:',await tx('.rv2-toast, #rv2-toast'));await w.foto(j,'208-solto');console.log((await fila('Mario Siete').innerText()).replace(/\n+/g,' | '));
await j.locator('button:visible',{hasText:'Deshacer'}).first().click();await w.dormir(1200);t('deshacer: Juan vuelve con Luis',/Juan Tres/.test(await fila('Alicia Uno').innerText()));
// 4. publicar
console.log('publicar:',await j.evaluate(()=>[...document.querySelectorAll('button')].filter(b=>/Publicar/.test(b.innerText)&&b.offsetParent).map(b=>b.id+' '+b.dataset.al+' '+b.innerText+' '+b.disabled)));
await j.locator('button:visible',{hasText:'Publicar'}).first().click();await w.dormir(1500);await w.foto(j,'209-publicar');console.log('hoja:',(await tx('#rv2-sheet')).slice(0,900));
await j.locator('#rv2-sheet button:visible',{hasText:/Publicar/}).last().click().catch(e=>console.log(e.message.slice(0,200)));await w.dormir(5000);await w.foto(j,'210-publicado');console.log('toast:',await tx('.rv2-toast, #rv2-toast'),'| hoja:',(await tx('#rv2-sheet')).slice(0,400));
console.log('base:',await w.q("select r.planned_start_at at time zone 'America/Bogota' h,p.full_name d,r.direction,(select string_agg(coalesce(pp.full_name,s.guest_name)||' '||coalesce(to_char(s.estimated_arrival_at at time zone 'America/Bogota','HH24:MI'),'—'),', ' order by s.stop_order) from route_stops s left join reservations x on x.id=s.reservation_id left join auxiliar_profiles a on a.id=x.auxiliar_profile_id left join profiles pp on pp.id=a.profile_id where s.route_assignment_id=r.id) g from route_assignments r left join driver_profiles dp on dp.id=r.driver_profile_id left join profiles p on p.id=dp.profile_id order by 1"));
await vivo();console.log('luis:',await w.av(p));await w.foto(p,'211-luis');console.log(await w.lista(p));
t('cambio de hora: «Cambió tu vuelta», no «nueva»',/Cambió tu vuelta: salida 04:55/.test(await w.av(p)),await w.av(p));t('sigue diciendo «Deben estar 05:30»',/Deben estar 05:30|Debe estar 05:30/.test(await w.lista(p)));t('ya no dice «falta publicar»',!/falta publicar/.test(await tx('.al-ls, #routes-v2')));
// 5. Luis arranca y recoge a Alicia: el jefe lo ve en su lista y ya no la puede mover
await w.gran(p);await w.dormir(8600);await p.context().setGeolocation({latitude:6.158,longitude:-75.368,accuracy:10});await w.dormir(1300);await w.gran(p);await w.dormir(1200);await w.cod(p,'42');await w.espera(async()=>/Luz/.test(await w.bt(p)));await w.dormir(1500);
await j.evaluate(()=>RendioRutasV2._motor.cargarDia(rt.day));await w.dormir(3000);await w.foto(j,'212-encurso');const f5=(await fila('Alicia Uno').innerText()).replace(/\n+/g,' | ');console.log(f5);t('el jefe ve la vuelta en curso y a Alicia recogida',/En curso/i.test(f5)&&/recogido/i.test(f5),f5);
cuenta();await w.fin();
