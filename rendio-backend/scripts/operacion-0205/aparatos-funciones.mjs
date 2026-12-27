// Todas las funciones que puede llamar un usuario, una por una: con una cuenta de jefe en un aparato sin aprobar no se
// puede obtener nada que no obtenga también una cuenta vacía. (Con argumentos vacíos; cada llamada se deshace.)
import {dia,t,cuenta} from './dia.mjs';import {user} from '../_local-fixtures.mjs';
const w=await dia(),org=w.fx.org,D=await user(w.db,org,'admin','Hernan Dueno'),nadie='22222222-2222-4222-8222-222222222222';
await w.q('insert into jefe_aparatos_ajuste(organization_id,aprueba) values($1,$2)',[org,D]);
const si='33333333-3333-4333-8333-333333333333',no='44444444-4444-4444-8444-444444444444';
for(const [u,s] of [[D,'55555555-5555-4555-8555-555555555555'],[w.jefe.u,si]]){await w.manda(u,{ses:s,rpc:'jefe_aparato_entrar',args:{p_llave:s+s,p_nombre:'Bueno'}})}
await w.q("update jefe_aparatos set estado='aprobado'");await w.q('select jefe_aparatos_encender($1,true)',[org]);
await w.manda(w.jefe.u,{ses:no,rpc:'jefe_aparato_entrar',args:{p_llave:no+no,p_nombre:'Ajeno'}});
const F=await w.q("select p.proname n,(select coalesce(string_agg('NULL::'||format_type(x,null),',' order by o),'') from unnest(p.proargtypes) with ordinality y(x,o)) a from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind='f' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'EXECUTE') order by 1");
const prueba=async(u,ses,f)=>{let r;await w.db.transaction(async(tx)=>{await tx.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:u,role:'authenticated',session_id:ses})]);await tx.exec("set local role authenticated; set local statement_timeout='5s'");
  try{r=JSON.stringify((await tx.query(`select to_jsonb(x) j from public.${f.n}(${f.a}) x`)).rows.map(z=>z.j))}catch(e){r='✗ '+e.message}await tx.rollback()}).catch(()=>{});return r};
const vacio=(r)=>/^✗/.test(r)||/^\[(null|false|\[\]|\{\}|0|)*\]$/.test(r);let dif=[],jefe=0;
for(const f of F){const a=await prueba(w.jefe.u,no,f),b=await prueba(nadie,nadie,f),c=await prueba(w.jefe.u,si,f);if(!vacio(c))jefe++;if(!vacio(a)&&a!==b)dif.push(f.n+' → '+a.slice(0,200))}
console.log(`  · ${F.length} funciones; al jefe en su aparato le contestan con datos ${jefe}`);dif.forEach(x=>console.log('  · distinta:',x));
const PASA=['jefe_aparato_entrar','crew_request_now','mark_my_welcome_seen'];  // su propia espera, la hora, y su propia bienvenida
t('desde el aparato ajeno ninguna le da nada que no le dé a cualquiera',dif.every(x=>PASA.some(p=>x.startsWith(p+' '))),dif.length);
cuenta();await w.fin();
