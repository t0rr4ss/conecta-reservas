import { requestContext } from './context';

export async function normalizeImage(input:Buffer,kind:'logo'|'cover'){
  const binding=requestContext.getStore()?.IMAGES;
  if(!binding)throw new Error('Serviço de imagens indisponível');
  const blob=new Blob([new Uint8Array(input)]);
  const meta=await binding.info(blob.stream());
  if(!meta.width||!meta.height||meta.width*meta.height>16_000_000)throw new Error('Dimensões inválidas');
  const result=await binding.input(blob.stream()).transform({width:kind==='logo'?512:1600,height:kind==='logo'?512:1000,fit:'scale-down'}).output({format:'image/webp',quality:85,anim:false});
  const response=result.response();
  if(!response.ok||response.headers.get('Content-Type')!=='image/webp')throw new Error('Formato inválido');
  return Buffer.from(await response.arrayBuffer());
}
