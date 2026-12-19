import { transaction, first } from './db';
import { appOrigin } from './security';

type Job={id:string;organization_id:string;reservation_id:string|null;channel:'email'|'whatsapp';recipient:string;kind:string;payload:Record<string,unknown>;attempts:number};
export function mailAvailable(){return Boolean(process.env.RESEND_API_KEY&&process.env.MAIL_FROM)}
export async function sendMail(to:string,subject:string,message:string,idempotencyKey?:string){
  if(!mailAvailable())return false;
  const result=await fetch('https://api.resend.com/emails',{method:'POST',headers:{
    Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json',
    ...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})
  },body:JSON.stringify({from:process.env.MAIL_FROM,to:[to],subject,text:message}),redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!result.ok)throw new Error('email_provider');
  return true;
}
async function sendWhatsApp(job:Job){
  const {WHATSAPP_ACCESS_TOKEN,WHATSAPP_PHONE_NUMBER_ID,WHATSAPP_API_VERSION,WHATSAPP_TEMPLATE_NAME}=process.env;
  if(!WHATSAPP_ACCESS_TOKEN||!WHATSAPP_PHONE_NUMBER_ID||!WHATSAPP_API_VERSION||!WHATSAPP_TEMPLATE_NAME)return false;
  if(!/^v\d+\.\d+$/.test(WHATSAPP_API_VERSION)||!/^\d+$/.test(WHATSAPP_PHONE_NUMBER_ID))return false;
  const number=job.recipient.replace(/\D/g,'');
  const to=number.length===10||number.length===11?'55'+number:number;
  const result=await fetch(`https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`,{
    method:'POST',headers:{Authorization:'Bearer '+WHATSAPP_ACCESS_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify({messaging_product:'whatsapp',to,type:'template',template:{name:WHATSAPP_TEMPLATE_NAME,language:{code:'pt_BR'},
      components:[{type:'body',parameters:[{type:'text',text:String(job.payload.code||'')},{type:'text',text:String(job.payload.status||'')}]}]}}),
    redirect:'error',signal:AbortSignal.timeout(12000)
  });
  if(!result.ok)throw new Error('whatsapp_provider');
  return true;
}
export async function processOutbox(){
  const jobs=await transaction({scope:'system'},async db=>{
    // Expired processing claims are reconcilable; email uses a stable provider idempotency key.
    await db.query("UPDATE outbox SET status='FAILED' WHERE status='PROCESSING' AND available_at<now()-interval '10 minutes'");
    const selection=(await db.query<Job>("SELECT * FROM outbox WHERE status='QUEUED' AND available_at<=now() ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED")).rows;
    for(const job of selection)await db.query("UPDATE outbox SET status='PROCESSING',attempts=attempts+1,available_at=now() WHERE id=$1",[job.id]);
    return selection;
  });
  let sent=0;
  for(const job of jobs){
    let status='UNCONFIGURED';
    try{
      if(job.kind==='reminder'){
        const valid=await transaction({scope:'system'},db=>first(db,"SELECT 1 FROM reservations WHERE id=$1 AND organization_id=$2 AND status='CONFIRMED' AND version=$3 AND starts_at>now()",[job.reservation_id,job.organization_id,job.payload.version]));
        if(!valid){await transaction({scope:'system'},db=>db.query("UPDATE outbox SET status='CANCELLED' WHERE id=$1",[job.id]));continue;}
      }
      const message=`Reserva ${job.payload.code||''}. Situação: ${job.payload.status||''}. ${job.payload.startsAt?new Date(String(job.payload.startsAt)).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}):''}. Acesse ${appOrigin()} para acompanhar.`;
      const delivered=job.channel==='email'?await sendMail(job.recipient,'Atualização de reserva',message,'conecta-'+job.id):await sendWhatsApp(job);
      if(delivered){status='SENT';sent++}
    }catch{status='FAILED'}
    await transaction({scope:'system'},db=>db.query('UPDATE outbox SET status=$2 WHERE id=$1',[job.id,status]));
  }
  return {processed:jobs.length,sent};
}
