// La sugerencia de un aviso, en la app REAL (Chromium) con el día de prueba. Sin red, sin sesión.
import { chromium } from '/Users/harold/Documents/Rendio-Drivers/.e2e-tools/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
const R='/Users/harold/Documents/Rendio-Drivers/Proyect-avisos-1226/', APP=R+'rendio-turnos/', FIX=R+'rendio-backend/scripts/fixtures/rutas-v2-dia.js', PORT=5797;
const srv=spawn(process.execPath,['/Users/harold/Documents/Rendio-Drivers/.claude/serve.mjs',APP,String(PORT),'nosw'],{stdio:['ignore','pipe','pipe']});
await new Promise(r=>srv.stdout.on('data',d=>/localhost/.test(String(d))&&r()));
const INY=()=>{let real;window.RV2Fixture.instalarFetch(window);window.__c=[];Object.defineProperty(window,'Api',{configurable:true,get(){return real},set(v){
 Object.keys(v).forEach(k=>{const f=v[k];if(typeof f==='function'&&f.constructor&&f.constructor.name==='AsyncFunction')v[k]=async(...a)=>{try{return await f(...a)}catch(_){return null}}});
 v.getSettings=async()=>({route_traffic_factor:1});v.listDrivers=async()=>[];v.listAdmins=async()=>[];v.listDriverRules=async()=>[];window.RV2Fixture.instalar(v);
 v.dayPublished=async()=>window.__marca===undefined?null:window.__marca;
 v.pasarReserva=async(...a)=>{window.__c.push(['pasar',...a]);return {}};v.setVueltaDriver=async(...a)=>{window.__c.push(['conductor',...a]);return {notified:2}};real=v}})};
const b=await chromium.launch({channel:'chrome',headless:true});let ok=0,mal=0;const t=(n,c,d)=>{c?ok++:mal++;console.log(c?'  ✓':'  ✗',n,c?'':JSON.stringify(d))};
const errs=[];let RID='';
async function abrir(marca,limpio){const c=await b.newContext({viewport:{width:1440,height:900},locale:'es-CO',timezoneId:'America/Bogota'});await c.route('**/*',r=>r.request().url().startsWith(`http://localhost:${PORT}`)?r.continue():r.abort());
 await c.addInitScript({path:FIX});await c.addInitScript(INY);await c.addInitScript(m=>{window.__marca=m},marca);const p=await c.newPage();p.on('pageerror',e=>errs.push(e.message));
 await p.goto(`http://localhost:${PORT}/#preview-admin`);await p.waitForFunction(()=>document.querySelector('#app-shell.admin-shell')&&typeof window.setTab==='function');await p.evaluate(()=>window.setTab('routes'));await p.waitForSelector('#rv2-list .rv2-row');await p.waitForTimeout(400);await p.evaluate(()=>{try{state.profile=Object.assign({},state.profile,{role:'admin'})}catch(e){window.__sinState=e.message}});return{c,p}}
const real=x=>x.p.evaluate(()=>{const e=document.querySelector('#rv2-toast');return{c:window.__c.slice(),toast:e&&!e.hidden?e.innerText:'',carg:document.querySelector('#rv2-list .rv2-row')?0:1}});
const boton=x=>x.p.evaluate(()=>[...document.querySelectorAll('#routes-v2 button')].map(b=>b.innerText.trim()).filter(z=>/ublic/.test(z))[0]);
// Tocar el aviso con la app abierta = cambia el # y core.js lo atiende.
const toca=async(x,h,si)=>{let q=null;const f=async d=>{q=d.message();si?await d.accept():await d.dismiss()};x.p.on('dialog',f);await x.p.evaluate(h=>{window.__c.length=0;location.hash=h},h);const t0=Date.now();while(Date.now()-t0<(/no-existe/.test(h)?40000:15000)&&!q&&!(await real(x)).toast)await x.p.waitForTimeout(200);const ms=Date.now()-t0;await x.p.waitForTimeout(900);x.p.off('dialog',f);return{q,ms,...await real(x)}};
try{
 const L=await Promise.all([abrir(undefined),abrir(true),abrir(false),...[1,2,3,4,5].map(()=>abrir(true,true))]);const [A,B,C,...Q]=L;
 t('día sin la marca de Publicar: no dice «Plan publicado», dice «Publicar plan»',/Publicar plan/.test(await boton(C)),await boton(C));
 t('día publicado: dice lo de siempre',/Publicar cambios|Plan publicado/.test(await boton(B)),await boton(B));
 t('si no se pudo leer la marca: como antes',await boton(A)===await boton(B),await boton(A));
 console.log('state',await Q[0].p.evaluate(()=>window.__sinState||'ok'));
 RID=await Q[0].p.evaluate(()=>{const c=window.RV2Fixture.crew().aux;const k=Object.keys(c).find(k=>c[k].type==='lle');return c.K?c.K.reservationId:c[k].reservationId});console.log('RID',RID);
 const info=await Q[0].p.evaluate(()=>[...document.querySelectorAll('#rv2-list .rv2-row')].map(r=>r.innerText.replace(/\s+/g,' ').slice(0,90)));
 console.log(info.join('\n'), await boton(Q[0]));
 const r=await Promise.all([toca(Q[0],'#/rutas?pasa='+RID+'&a=ra-3',true),toca(Q[1],'#/rutas?pasa='+RID+'&a=ra-3',false),toca(Q[2],'#/rutas?vuelta=ra-3&cond=d3',true),toca(Q[3],'#/rutas?pasa='+RID+'&a=no-existe',true),toca(Q[4],'#/rutas',true)]);
 t('tocar el aviso: pregunta con nombre y hora, y la pasa',/^¿Pasar a .+ a la llegada de las \d\d:\d\d/.test(r[0].q||'')&&JSON.stringify(r[0].c)===JSON.stringify([['pasar',RID,'ra-3']]),r[0]);
 t('si dice que no: no se toca nada',!!r[1].q&&!r[1].c.length,r[1]);
 t('la otra: cambia el conductor de esa vuelta',/^¿Pasarle a .+ la llegada de las/.test(r[2].q||'')&&JSON.stringify(r[2].c)===JSON.stringify([['conductor','ra-3','d3']]),r[2]);
 t('si la vuelta ya no está: lo dice y no toca nada',!r[3].q&&!r[3].c.length&&/ya no aplica/.test(r[3].toast),r[3]);
 t('un aviso normal solo abre Asignación',!r[4].q&&!r[4].c.length,r[4]); console.log(r[0].q,'|',r[2].q);

}finally{console.log('errores',errs.slice(0,3));await b.close();srv.kill();}
process.exit(0);
