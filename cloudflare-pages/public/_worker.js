export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.hostname!=='conecta-reservas.pages.dev'){
      const target=new URL('https://conecta-reservas.pages.dev');
      target.pathname=url.pathname;
      target.search=url.search;
      if(request.method==='GET'||request.method==='HEAD')return Response.redirect(target,308);
      return new Response('Origem não autorizada.',{status:403,headers:{'Cache-Control':'no-store'}});
    }
    return env.RESERVAS.fetch(request);
  }
};
