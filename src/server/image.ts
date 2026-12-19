import sharp from 'sharp';

export async function normalizeImage(input:Buffer,kind:'logo'|'cover'){
  const pipeline=sharp(input,{limitInputPixels:16_000_000});
  const meta=await pipeline.metadata();
  if(!['jpeg','png','webp'].includes(meta.format||''))throw new Error('Formato inválido');
  return pipeline.rotate().resize({width:kind==='logo'?512:1600,height:kind==='logo'?512:1000,fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();
}
