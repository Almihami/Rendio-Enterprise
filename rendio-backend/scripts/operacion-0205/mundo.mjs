import { mkdirSync } from 'node:fs';
import { abrirMundo } from '../_app-local.mjs';
export const O=(process.env.FOTOS||'').replace(/\/?$/,'/');if(process.env.FOTOS)mkdirSync(O,{recursive:true});
export async function mundo(o={}){
 const w=await abrirMundo({ahora:'2026-12-23T04:10:00-05:00',dia:'2026-12-23',...o,ajustes:{operacion_nueva:true,flight_api_enabled:true,...(o.ajustes||{})}});
 w.L={cei:await w.lugar('Ceibal',6.158,-75.368,'Rionegro'),bos:await w.lugar('Bosques del Norte',6.166,-75.372,'Rionegro'),ori:await w.lugar('Origen del Lago',6.15,-75.386,'Rionegro'),car:await w.lugar('El Carmen',6.0837,-75.3341,'El Carmen'),mar:await w.lugar('Torres de Marinilla',6.174,-75.334,'Marinilla'),lla:await w.lugar('Llanogrande Real',6.1175,-75.4152,'Llanogrande')};
 w.foto=async(p,n)=>{await w.dormir(350);if(!process.env.FOTOS)return;await p.screenshot({path:O+n+'.png'})};
 w.horario=async(gente)=>{const d={_names:Object.fromEntries(gente.map(g=>[g.u,g.nombre]))};for(const k of ['mon','tue','wed','thu','fri','sat','sun'])d[k]={morning:gente.map(g=>g.u),afternoon:[]};await w.q(`INSERT INTO public.weekly_schedules (week_start_date,published,data) VALUES ('2026-12-21',true,$1)`,[JSON.stringify(d)]).catch(e=>console.log('horario',e.message))};
 w.toca=async(p,s,t=6000)=>{const l=p.locator(s).first();await l.waitFor({state:'visible',timeout:t});await l.click({timeout:t})};
 w.bt=(p)=>p.locator('.opx .o-pie .o-gb, .opx .o-cof span').first().innerText({timeout:8000}).catch(()=>'(sin botón)');
 w.lista=(p)=>p.evaluate(()=>{const r=document.querySelector('.opx');return r?r.innerText.replace(/\n+/g,' | '):'(sin operación)'});
 w.jpg=Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=','base64');
 w.png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/PXHfwAJygPrcRkZ+QAAAABJRU5ErkJggg==','base64');
 w.espera=async(f,ms=12000)=>{const h=performance.now()+ms;for(;;){const r=await f();if(r)return r;if(performance.now()>h)return r;await w.dormir(150)}};
 w.inspecciona=async(p,o={})=>{const W='#shift-wizard ',f=(n)=>o.fotos?w.foto(p,o.fotos+n):null;
  await w.toca(p,'#driver-home-op .o-gb');await p.waitForSelector(W+'.op-lista');await w.dormir(500);await f('1-lista');
  await w.toca(p,W+'#sf-next');await p.waitForFunction(()=>/Hacer la revisi/.test(document.querySelector('#shift-wizard #sf-next')?.textContent||''),null,{timeout:9000});await f('2-lista');
  await w.toca(p,W+'#sf-next');await f('3-revision');await w.toca(p,W+'#sf-all-ok');await w.toca(p,W+'#sf-next');await f('4-fotos');
  const n=await p.locator(W+'[data-slot]').count();for(let i=0;i<n;i++){const [fc]=await Promise.all([p.waitForEvent('filechooser'),p.locator(W+'[data-slot]').nth(i).click()]);await fc.setFiles({name:'a.png',mimeType:'image/png',buffer:w.png});await p.waitForFunction((k)=>document.querySelectorAll('#shift-wizard [data-slot] img').length>k,i,{timeout:5000})}
  await w.toca(p,W+'#sf-next');await p.fill(W+'#sf-km',o.km||'150');await f('5-km');await w.toca(p,W+'#sf-next');await w.dormir(500);await f('6-novedades');
  await w.toca(p,W+'#sf-next');await w.dormir(300);await p.check(W+'#sf-sign');await f('7-firma');await w.toca(p,W+'#sf-confirm');};
 w.fin=async()=>{console.log('ERRORES',w.errores.length?w.errores:'ninguno');await Promise.race([w.cerrar(),w.dormir(3000)]);process.exit(0)};
 return w;
}
