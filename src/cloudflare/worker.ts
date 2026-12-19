import { dispatch } from '../server/http';
import { actorFor, STAFF_COOKIE } from '../server/auth';
import { appOrigin,readCookie } from '../server/security';
import { requestContext,type WorkerEnv } from './context';

const policy="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
function securityHeaders(response:Response){
  const result=new Response(response.body,response);
  result.headers.set('Content-Security-Policy',policy);
  result.headers.set('Strict-Transport-Security','max-age=31536000');
  result.headers.set('X-Frame-Options','DENY');
  result.headers.set('X-Content-Type-Options','nosniff');
  result.headers.set('Referrer-Policy','strict-origin-when-cross-origin');
  result.headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()');
  result.headers.set('X-Robots-Tag','noindex, nofollow');
  return result;
}
async function serve(request:Request,env:WorkerEnv){
  const url=new URL(request.url);
  if(url.origin!==appOrigin()){
    if(!['GET','HEAD'].includes(request.method))return Response.json({error:'Origem não autorizada.'},{status:403,headers:{'Cache-Control':'no-store'}});
    const target=new URL(appOrigin());
    target.pathname=url.pathname;
    target.search=url.search;
    return Response.redirect(target,308);
  }
  const segments=url.pathname.split('/').filter(Boolean);
  if(segments[0]==='api'){
    if(!['GET','POST','PATCH','DELETE','HEAD'].includes(request.method))return Response.json({error:'Método não permitido.'},{status:405,headers:{'Cache-Control':'no-store'}});
    return dispatch(request,segments.slice(1));
  }
  if(!['GET','HEAD'].includes(request.method))return new Response('Método não permitido.',{status:405});
  if(!segments.length)return Response.redirect(new URL('/acesso',url),302);
  if(segments[0]==='admin'||segments[0]==='painel'){
    const actor=await actorFor(readCookie(request,STAFF_COOKIE));
    if(!actor)return Response.redirect(new URL('/acesso',url),302);
    if(segments[0]==='admin'&&!actor.platform_admin)return Response.redirect(new URL('/painel',url),302);
    if(segments[0]==='painel'&&segments[1]&&!actor.memberships.some(m=>m.organization_id===segments[1]))return Response.redirect(new URL('/painel',url),302);
  }
  const response=await env.ASSETS.fetch(request);
  if(response.headers.get('Content-Type')?.startsWith('text/html')){
    const html=new Response(response.body,response);
    html.headers.set('Cache-Control','no-store');
    return html;
  }
  return response;
}
export default {
  async fetch(request:Request,env:WorkerEnv){
    try{return securityHeaders(await requestContext.run(env,()=>serve(request,env)));}
    catch{return securityHeaders(Response.json({error:'Não foi possível concluir a solicitação.'},{status:500,headers:{'Cache-Control':'no-store'}}));}
  }
};
