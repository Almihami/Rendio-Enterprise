// Una cuenta de jefe solo funciona en los aparatos aprobados (0208): correo y clave buenos, otro aparato → nada.
import {dia,t,cuenta} from './dia.mjs';import {user} from '../_local-fixtures.mjs';
const WIN='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',IP='Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1';
const w=await dia({ajustes:{asignacion_lista:true}}),D={u:await user(w.db,w.fx.org,'admin','Hernan Dueno'),nombre:'Hernan Dueno'};
const org=w.fx.org,correo=async(u)=>(await w.one('select email from profiles where id=$1',[u])).email,pone=(si)=>w.q('select jefe_aparatos_encender($1,$2) r',[org,si]).then((r)=>r[0].r,(e)=>({error:e.message}));
const como=(u,ses,s)=>w.manda(u,{...s,ses}),est=(p)=>p.evaluate(()=>({espera:!!document.querySelector('#screen-aparato'),dentro:!document.querySelector('#app-shell').classList.contains('hidden'),tx:(document.querySelector('#screen-aparato')||{}).innerText||''}));
const tablas=(await w.q("select table_name t from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1")).map(x=>x.t);
const ve=async(u,ses)=>{const o={};for(const n of tablas){const r=await como(u,ses,{t:n,op:'select',sel:'*',count:true,head:true});const c=(r.data||{}).count??r.count;if(!r.error&&c)o[n]=c}return o};
const abreJefe=async(p)=>{await p.waitForFunction(()=>!document.querySelector('#app-shell').classList.contains('hidden'),null,{timeout:15000});await w.dormir(1500)};
const personal=async(p)=>{await p.evaluate(()=>setTab('workers'));await p.waitForSelector('#pc-detail .detail',{timeout:15000});await w.dormir(700)};
// ── 1. Con el candado apagado nada cambia, pero los aparatos se van anotando
await w.q('insert into jefe_aparatos_ajuste(organization_id,aprueba) values($1,$2)',[org,D.u]);
const j=await w.pagina(w.jefe,{ancho:390,alto:844,ua:IP}),h=await w.pagina(D,{ancho:1360,alto:900});await abreJefe(j);await abreJefe(h);
t('apagado: los dos jefes entran como siempre',(await est(j)).dentro&&(await est(h)).dentro);
t('no deja encender si quien aprueba no tiene aparato aprobado',/por fuera/.test((await pone(true)).error||''));
await personal(h);await w.foto(h,'ap-1-anotados');
t('quien aprueba ve los dos aparatos anotados',await h.locator('#pc-ap .usr-pw-row').count()===2,await h.locator('#pc-ap').innerText().catch(()=>''));
await personal(j);t('al otro jefe no le sale ninguna lista',await j.locator('#pc-ap .usr-pw-row').count()===0&&!/Aparatos autorizados/.test(await j.locator('#pc-detail').innerText()));
for(let i=0;i<2;i++){await h.locator('#pc-ap [data-ap=si]').first().click();await w.dormir(900)}
t('los aprueba y el aviso desaparece',await h.locator('#pc-ap .usr-pw-row').count()===0);
// Los avisos: el del aparato aprobado queda; el de un computador viejo se va al encender.
const sub=(u,ses,e)=>como(u,ses,{t:'push_subscriptions',op:'insert',v:{profile_id:u,endpoint:e,p256dh:'x',auth:'y',user_agent:'prueba'}});
await sub(w.jefe.u,j.ses,'https://a/bueno');await w.q("insert into push_subscriptions(profile_id,endpoint,p256dh,auth) values($1,'https://a/viejo','x','y')",[w.jefe.u]);
const antes=await ve(w.jefe.u,j.ses),on=await pone(true);t('se enciende y quita solo los avisos del computador viejo',on.encendido===true&&on.avisos_quitados===1&&(await w.q("select endpoint e from push_subscriptions where profile_id=$1",[w.jefe.u])).map(x=>x.e).join()==='https://a/bueno',JSON.stringify(on));
// ── 2. Mismo correo y clave, otro computador
const x=await w.pagina(w.jefe,{ancho:1360,alto:820,ua:WIN,fuera:true});const entra=async(p,c)=>{await p.waitForSelector('#login-email',{state:'visible',timeout:15000});await p.fill('#login-email',c);await p.fill('#login-password','la-clave-buena');await p.click('#login-submit')};
await entra(x,await correo(w.jefe.u));await x.waitForSelector('#screen-aparato',{timeout:15000});await w.dormir(400);await w.foto(x,'ap-2-otro-computador');let e=await est(x);const cod=(await w.one("select codigo c from jefe_aparatos where estado='espera'")).c;
t('entra con la clave buena desde otro computador: no pasa',e.espera&&!e.dentro&&e.tx.includes(cod),JSON.stringify(e));
await x.reload();await x.waitForSelector('#screen-aparato',{timeout:15000});t('si recarga, tampoco',!(await est(x)).dentro);
const v=await ve(w.jefe.u,x.ses);console.log('  · lo que lee por debajo:',JSON.stringify(v),' · aprobado lee',Object.keys(antes).length,'tablas');
const PUB=['app_settings','aux_points_rewards','driver_rules','holidays','route_leg_times','route_zone_times','route_zones'];
t('por debajo tampoco: ni gente, ni vueltas, ni cobros',Object.keys(v).every(k=>PUB.includes(k)),JSON.stringify(v));t('el aprobado sí lee',antes.profiles>5&&antes.route_assignments>0);
const falla=async(u,ses,rpc,args)=>{const r=await como(u,ses,{rpc,args});return r.error?r.error.message:JSON.stringify(r.data)};
const ra=w.v2.ra,f1=await como(w.jefe.u,x.ses,{t:'route_assignments',op:'update',v:{driver_profile_id:null},f:[['eq','id',ra]],dev:true});t('no puede cambiar una vuelta',!!f1.error||!(f1.data||[]).length);
t('no puede cambiar la clave del jefe',/no está autorizado/.test(await falla(w.jefe.u,x.ses,'change_my_password',{p_current:'a',p_new:'b'})));
t('no puede ponerse a recibir los avisos',!!(await sub(w.jefe.u,x.ses,'https://a/otro')).error);
t('no puede suspender ni sacar a nadie',/./.test(await falla(w.jefe.u,x.ses,'admin_set_status',{p_target:w.luis.u,p_action:'suspend',p_reason:'x'}))&&(await w.one('select is_active a from profiles where id=$1',[w.luis.u])).a!==false);
const idx=(await w.one("select id from jefe_aparatos where estado='espera'")).id;t('no se puede aprobar solo',/otra persona/.test(await falla(w.jefe.u,x.ses,'jefe_aparato_decidir',{p_id:idx,p_aprobar:true})));
t('ni el otro jefe puede aprobarlo',/otra persona/.test(await falla(w.jefe.u,j.ses,'jefe_aparato_decidir',{p_id:idx,p_aprobar:true})));
await como(D.u,'11111111-1111-4111-8111-111111111111',{rpc:'jefe_aparato_entrar',args:{p_llave:'z'.repeat(40),p_nombre:'Otro'}});t('ni con la cuenta de quien aprueba, desde un aparato nuevo',/otra persona/.test(await falla(D.u,'11111111-1111-4111-8111-111111111111','jefe_aparato_decidir',{p_id:idx,p_aprobar:true})));
// ── 3. El aviso y la aprobación
const av=await w.avisos(D,'%aparato nuevo%');t('a quien aprueba le llegó un aviso, uno solo por aparato',av.filter(a=>a.body.includes(cod)).length===1,JSON.stringify(av));console.log('  · aviso:',av[0]?.title,'|',av[0]?.body);
const hm=await w.pagina(D,{ancho:390,alto:844,ua:IP,ses:h.ses,guardado:{'rendio.aparato':await h.evaluate(()=>localStorage.getItem('rendio.aparato'))},ir:'#/workers'});await abreJefe(hm);await hm.waitForSelector('#pc-ap .usr-pw-row',{timeout:15000});await w.dormir(900);await w.foto(hm,'ap-3-aviso-en-el-celular');
await personal(h);await w.foto(h,'ap-4-aviso-en-el-computador');
const j2=await w.pagina(w.jefe,{ancho:390,alto:844,ua:IP,ses:j.ses});await abreJefe(j2);t('el celular aprobado sigue igual',(await est(j2)).dentro);
await h.locator('#pc-ap .usr-pw-row',{hasText:cod}).locator('[data-ap=si]').click();await x.waitForFunction(()=>!document.querySelector('#screen-aparato')&&!document.querySelector('#app-shell').classList.contains('hidden'),null,{timeout:25000}).catch(()=>{});t('al aprobarlo, entra solo sin volver a poner la clave',(await est(x)).dentro);
// ── 4. Sacarlo
await h.evaluate((u)=>{state._pcSel=u;renderWorkers()},w.jefe.u);await h.waitForSelector('#pc-detail .ap-q',{timeout:9000});await w.dormir(500);await h.locator('#pc-detail .ap-f').first().scrollIntoViewIfNeeded();await w.foto(h,'ap-5-ficha');h.on('dialog',d=>d.accept());
await h.locator('#pc-detail .ap-f',{hasText:'Windows'}).locator('.ap-q').click();await w.dormir(1200);t('lo saca: se le cierra la sesión',(await w.one('select count(*)::int n from auth.sessions where id=$1',[x.ses])).n===0);
const v2=await ve(w.jefe.u,x.ses);t('y desde ese momento no lee nada',!v2.profiles&&!v2.route_assignments&&!v2.reservations,JSON.stringify(v2));
await x.reload();await x.waitForSelector('#screen-aparato',{timeout:15000});await w.foto(x,'ap-6-no-aprobado');t('si vuelve a entrar le dice que no',/No se aprobó/.test((await est(x)).tx));
// ── 5. Salir y volver a entrar en el aparato aprobado no pide nada
await j.evaluate(()=>Api.signOut());await j.reload();await entra(j,await correo(w.jefe.u));await abreJefe(j);t('el jefe sale y vuelve a entrar en su celular: pasa derecho',(await est(j)).dentro&&!(await est(j)).espera);
// ── 6. Conductores y tripulantes, con el candado encendido
const p=await w.abre(w.luis);t('el conductor entra igual',/./.test(await w.lista(p)));t('y no se le pide nada del aparato',!(await p.evaluate(()=>window.__pedidos)).some(z=>/aparato/.test(z)));
const tr=await w.one("select p.id u,p.full_name nombre from profiles p join auxiliar_profiles a on a.profile_id=p.id where p.organization_id=$1 limit 1",[org]),pa=await w.pagina(tr);await pa.waitForFunction(()=>!document.querySelector('#auxiliar-root').classList.contains('hidden'),null,{timeout:15000}).catch(()=>{});t('el tripulante entra igual y sin pedidos de aparato',await pa.evaluate(()=>!document.querySelector('#auxiliar-root').classList.contains('hidden')&&!(window.__pedidos||[]).some(z=>/aparato/.test(z))));
// ── 7. Finanzas: la misma puerta
const A={u:await user(w.db,org,'finanzas','Sofia Finanzas'),nombre:'Sofia Finanzas'},AND='Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';
const fz=await w.pagina(A,{ancho:390,alto:844,ua:AND});await fz.waitForSelector('#screen-aparato',{timeout:15000});await w.dormir(300);await w.foto(fz,'ap-7-finanzas');t('finanzas en un celular sin aprobar: espera',!(await fz.evaluate(()=>!document.querySelector('#finanzas-root').classList.contains('hidden'))));
const vf=await ve(A.u,fz.ses);t('y por debajo no lee pagos, cobros ni gente',Object.keys(vf).every(k=>PUB.includes(k)),JSON.stringify(vf));t('ni puede ver los pagos ni marcarlos',/permiso/i.test(await falla(A.u,fz.ses,'payout_overview',{}))||/null|\[\]/.test(await falla(A.u,fz.ses,'payout_overview',{})),await falla(A.u,fz.ses,'payout_overview',{}));
await personal(h);await h.locator('#pc-ap .usr-pw-row',{hasText:'Sofia'}).locator('[data-ap=si]').click();await fz.waitForFunction(()=>!document.querySelector('#finanzas-root').classList.contains('hidden'),null,{timeout:25000}).catch(()=>{});t('al aprobarlo, finanzas entra a su pantalla',await fz.evaluate(()=>!document.querySelector('#finanzas-root').classList.contains('hidden')&&!document.querySelector('#screen-aparato')));
await h.evaluate((u)=>{state._pcSel=u;renderWorkers()},D.u);await h.waitForSelector('#pc-detail .ap-f',{timeout:9000});await w.dormir(500);t('y su celular sale en la ficha de quien aprueba, con Quitar',await h.locator('#pc-detail .ap-f',{hasText:'Sofia · Celular Android'}).locator('.ap-q').count()===1,await h.locator('#pc-detail').innerText());
t('se apaga y todo vuelve a como estaba',(await pone(false)).encendido===false&&Object.keys(await ve(w.jefe.u,x.ses)).length>=Object.keys(antes).length-1);
cuenta();await w.fin();
