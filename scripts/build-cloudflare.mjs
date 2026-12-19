import { build } from 'esbuild';
import { mkdir,copyFile,cp,writeFile } from 'node:fs/promises';
import path from 'node:path';

const destination='.cloudflare-dist/public';
await mkdir(destination,{recursive:true});
await cp('public',destination,{recursive:true});
await copyFile('src/app/globals.css',`${destination}/app.css`);
await writeFile(`${destination}/index.html`, `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Conecta Reservas</title><meta name="description" content="Plataforma de reservas e agendamentos da Conecta Digital."><link rel="icon" href="/conecta.svg"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
await Promise.all([
  build({entryPoints:['src/cloudflare/client.tsx'],outfile:`${destination}/app.js`,bundle:true,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',minify:true,define:{'process.env.NODE_ENV':'"production"'}}),
  build({entryPoints:['src/cloudflare/worker.ts'],outfile:'.cloudflare-dist/worker.mjs',bundle:true,format:'esm',platform:'node',target:'es2022',packages:'external',plugins:[{
    name:'cloudflare-adapters',setup(builder){
      builder.onResolve({filter:/^\.\/(db|image)$/},args=>{
        if(path.dirname(args.importer)!==path.resolve('src/server'))return;
        return {path:path.resolve('src/cloudflare',args.path.slice(2)+'.ts')};
      });
    }
  }]})
]);
console.log('Aplicação Cloudflare preparada.');
