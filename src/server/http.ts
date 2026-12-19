import { z, ZodError } from 'zod';
import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { first, transaction, audit } from './db';
import { AppError, fail, digest, token, requireOrigin, effectiveOrigin, rateLimit, readCookie, cookieOptions, normalEmail, cleanCsv, appOrigin } from './security';
import { actorFor, requireActor, requirePlatform, requireMembership, needsSetup, setupAdmin, login, pendingMfaUser, finishMfa, logout, resetPassword, STAFF_COOKIE, MFA_COOKIE, CUSTOMER_COOKIE, type Actor } from './auth';
import { name, email, password, slug, uuid, dateString, timeString, contactSchema, bookingSchema, locatePublic, publicConfig, publicAvailability, getOrg, getUnit, rules, available, localToday, zonedTime, lockOrg, expire, createBooking, createWaitlistEntry, changeStatus, archiveReservation, reschedule, reservation, customerView, customerSession, getCustomerSession, queueNotice, type Reservation, type Unit } from './domain';
import { adminOverview, createOrg, orgDetails, updateOrg, saveUnit, saveResource, saveService, membersFor, inviteMember, revokeMember, acceptInvite, uploadAsset, orgContext, orgCreateSchema, orgPatchSchema, unitSchema, resourceSchema, serviceSchema, invitationSchema } from './organizations';
import { mailAvailable, sendMail, processOutbox } from './notifications';

const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
function json(data:unknown,status=200){return Response.json(data,{status,headers});}
function sessionCookie(res:Response,key:string,value:string,maxAge:number){
  const options=cookieOptions(maxAge);
  res.headers.append('Set-Cookie',`${key}=${value}; Path=${options.path}; Max-Age=${options.maxAge}; HttpOnly; SameSite=Lax${options.secure?'; Secure':''}`);
  return res;
}
async function body(request:Request,maxBytes=64_000){
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')fail(415,'Formato de solicitação não aceito.');
  const length=Number(request.headers.get('content-length')||0);
  if(length>maxBytes)fail(413,'Solicitação muito grande.');
  const reader=request.body?.getReader();
  if(!reader)fail(400,'JSON inválido.');
  const chunks:Uint8Array[]=[];
  let received=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    received+=value.byteLength;
    if(received>maxBytes){void reader.cancel();fail(413,'Solicitação muito grande.');}
    chunks.push(value);
  }
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{fail(400,'JSON inválido.');}
}
const id=(value:string)=>uuid.parse(value);
const searchCriteria=z.object({date:dateString,party:z.coerce.number().int().min(1).max(1000).default(1),area:z.string().max(100).default(''),serviceId:uuid.optional(),resourceId:uuid.optional()});
const waitSchema=z.object({contact:contactSchema,party:z.number().int().min(1).max(1000).default(1),area:z.string().max(100).default(''),serviceId:uuid.optional(),accepted:z.boolean().optional()}).strict();
const publicBookingSchema=bookingSchema.extend({idempotencyKey:z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)});
async function limitPublicContact(contact:z.infer<typeof contactSchema>){
  const keys=[...(contact.email?['public-contact:email:'+normalEmail(contact.email)]:[]),...(contact.phone?['public-contact:phone:'+contact.phone.replace(/\D/g,'')]:[])];
  await rateLimit(keys,20,60*60*1000);
}

async function handle(request:Request,segments:string[]){
  const method=request.method,url=new URL(request.url),[root,second,third,fourth,fifth,sixth,seventh]=segments;
  const origin=effectiveOrigin(request);
  if(method!=='GET'&&method!=='HEAD')requireOrigin(request);
  if(root==='auth'){
    if(second==='setup'&&method==='GET'){
      await rateLimit(['setup-status:'+origin],120);
      return json({needed:await needsSetup()});
    }
    if(second==='setup'&&method==='POST'){
      await rateLimit(['setup:'+origin],5);
      const input=z.object({email,name,password,bootstrap:z.string().max(200).optional()}).strict().parse(await body(request));
      return json(await setupAdmin(input.email,input.name,input.password,input.bootstrap),201);
    }
    if(second==='login'&&method==='POST'){
      await rateLimit(['login:origin:'+origin],5);
      const input=z.object({email,password:z.string().min(1).max(128)}).strict().parse(await body(request));
      await rateLimit(['login:account:'+normalEmail(input.email)],5);
      const result=await login(input.email,input.password);
      const response=json({requiresMfa:result.requiresMfa,enrollment:result.enrollment});
      return sessionCookie(response,result.requiresMfa?MFA_COOKIE:STAFF_COOKIE,result.token,result.maxAge);
    }
    if(second==='mfa'&&method==='POST'){
      const raw=readCookie(request,MFA_COOKIE);
      await rateLimit(['mfa:origin:'+origin,'mfa:session:'+String(raw)],5);
      const userId=await pendingMfaUser(raw);
      if(userId)await rateLimit(['mfa:account:'+userId],5);
      const input=z.object({code:z.string().regex(/^\d{6}$/)}).strict().parse(await body(request));
      const result=await finishMfa(raw,input.code);
      const response=sessionCookie(json({success:true}),STAFF_COOKIE,result.token,result.maxAge);
      return sessionCookie(response,MFA_COOKIE,'',0);
    }
    if(second==='session'&&method==='GET'){
      await rateLimit(['staff-session:'+origin],120);
      return json({actor:await actorFor(readCookie(request,STAFF_COOKIE))});
    }
    if(second==='logout'&&method==='POST'){
      await logout(readCookie(request,STAFF_COOKIE));await logout(readCookie(request,MFA_COOKIE));
      return sessionCookie(sessionCookie(json({success:true}),STAFF_COOKIE,'',0),MFA_COOKIE,'',0);
    }
    if(second==='invite'&&method==='POST'){
      await rateLimit(['invite:'+origin],10);
      const input=z.object({token:z.string().min(40).max(100),name,password}).strict().parse(await body(request));
      return json(await acceptInvite(input.token,input.name,input.password));
    }
    if(second==='recover'&&method==='POST'){
      await rateLimit(['recover:'+origin],3);
      const input=z.object({email}).strict().parse(await body(request));
      await rateLimit(['recover:'+normalEmail(input.email)],3);
      if(mailAvailable()){
        const raw=token();
        const user=await transaction({scope:'auth'},async db=>{
          const u=await first<{id:string;email:string}>(db,'SELECT id,email FROM users WHERE email=$1 AND active FOR UPDATE',[normalEmail(input.email)]);
          if(u)await db.query("INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '20 minutes')",[digest(raw),u.id]);
          return u;
        });
        if(user)try{await sendMail(user.email,'Recuperação de acesso','Use o link individual: '+appOrigin()+'/recuperar#'+raw);}catch{/* response stays generic */}
      }
      return json({message:'Se a conta e o canal estiverem disponíveis, você receberá um link de recuperação.'});
    }
    if(second==='reset'&&method==='POST'){
      await rateLimit(['reset:'+origin],5);
      const input=z.object({token:z.string().min(40).max(100),password}).strict().parse(await body(request));
      return json(await resetPassword(input.token,input.password));
    }
  }

  if(root==='public'&&second){
    const orgSlug=slug.parse(second),unitSlug=third?slug.parse(third):undefined;
    if(method==='GET'&&!fourth){
      await rateLimit(['public-config:'+origin],120);
      return json(await publicConfig(orgSlug,unitSlug));
    }
    if(fourth==='availability'&&method==='GET'&&unitSlug){
      await rateLimit(['availability:'+origin],120);
      return json({slots:await publicAvailability(orgSlug,unitSlug,searchCriteria.parse(Object.fromEntries(url.searchParams)))});
    }
    if(fourth==='reservations'&&method==='POST'&&unitSlug){
      await rateLimit(['booking:'+origin],12);
      const input=publicBookingSchema.parse(await body(request));
      if(!input.accepted)fail(400,'Confirme a leitura das políticas antes de reservar.');
      await limitPublicContact(input.contact);
      const {org,unit}=await locatePublic(orgSlug,unitSlug);
      const result=await transaction({scope:'public',organization:org.id},async db=>{
        const r=await createBooking(db,org.id,unit.id,{...input,source:'web'},null);
        const raw=await customerSession(db,org.id,r.id,null);
        return {reservation:customerView(r),raw};
      });
      return sessionCookie(json({reservation:result.reservation},201),CUSTOMER_COOKIE,result.raw,30*86400);
    }
    if(fourth==='waitlist'&&method==='POST'&&unitSlug){
      await rateLimit(['waitlist:'+origin],10);
      const input=waitSchema.parse(await body(request)),{org,unit}=await locatePublic(orgSlug,unitSlug);
      if(!input.accepted)fail(400,'Confirme a leitura das políticas antes de entrar na fila.');
      await limitPublicContact(input.contact);
      const result=await transaction({scope:'public',organization:org.id},async db=>{
        const entry=await createWaitlistEntry(db,org.id,unit.id,input,true);
        return {entry,raw:await customerSession(db,org.id,null,entry.id)};
      });
      return sessionCookie(json({entry:result.entry},201),CUSTOMER_COOKIE,result.raw,30*86400);
    }
    if(fourth==='access'&&method==='POST'&&unitSlug){
      await rateLimit(['customer-access:'+origin],5);
      const input=z.object({code:z.string().trim().max(40),email}).strict().parse(await body(request));
      const {org,unit}=await locatePublic(orgSlug,unitSlug);
      if(mailAvailable()){
        const raw=token();
        const found=await transaction({scope:'public',organization:org.id},async db=>{
          const r=await first<{id:string;email:string}>(db,'SELECT r.id,c.email FROM reservations r JOIN customers c ON c.id=r.customer_id WHERE r.organization_id=$1 AND r.unit_id=$2 AND r.code=$3 AND c.email=$4',[org.id,unit.id,input.code.toUpperCase(),normalEmail(input.email)]);
          if(r)await db.query("INSERT INTO access_challenges(token_hash,organization_id,reservation_id,expires_at) VALUES ($1,$2,$3,now()+interval '20 minutes')",[digest(raw),org.id,r.id]);
          return r;
        });
        if(found)try{await sendMail(found.email,'Gerencie sua reserva','Seu link individual: '+appOrigin()+'/acompanhar#'+raw);}catch{/* generic response */}
      }
      return json({message:'Se os dados estiverem corretos e o canal configurado, você receberá um link por e-mail.'});
    }
    if(fourth==='asset'&&fifth&&method==='GET'&&unitSlug){
      await rateLimit(['public-asset:'+origin],180);
      const assetId=id(fifth),{org}=await locatePublic(orgSlug,unitSlug);
      const brand=org.published_brand||org.brand;
      if(![brand.logoId,brand.coverId].includes(assetId))fail(404,'Imagem não disponível.');
      const asset=await transaction({scope:'public',organization:org.id},db=>first<{contents:Uint8Array;mime:string}>(db,'SELECT contents,mime FROM assets WHERE organization_id=$1 AND id=$2',[org.id,assetId]));
      if(!asset)fail(404,'Imagem não disponível.');
      return new Response(new Uint8Array(asset!.contents) as BodyInit,{headers:{'Content-Type':asset!.mime,'Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'}});
    }
  }
  if(root==='customer'){
    if(second==='verify'&&method==='POST'){
      await rateLimit(['verify-client:'+origin],8);
      const input=z.object({token:z.string().min(40).max(100)}).strict().parse(await body(request));
      const raw=await transaction({scope:'auth'},async db=>{
        const c=await first<{organization_id:string;reservation_id:string}>(db,'SELECT organization_id,reservation_id FROM access_challenges WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now() FOR UPDATE',[digest(input.token)]);
        if(!c)fail(401,'Link de acesso inválido ou expirado.');
        await db.query('UPDATE access_challenges SET consumed_at=now() WHERE token_hash=$1',[digest(input.token)]);
        return customerSession(db,c!.organization_id,c!.reservation_id,null);
      });
      return sessionCookie(json({verified:true}),CUSTOMER_COOKIE,raw,30*86400);
    }
    await rateLimit(['customer-session:'+origin],120);
    const session=await getCustomerSession(readCookie(request,CUSTOMER_COOKIE));
    const context={scope:'customer' as const,organization:session.organization_id};
    if(second==='reservation'&&method==='GET'){
      if(!session.reservation_id)fail(404,'Reserva não encontrada.');
      return json(await transaction(context,async db=>{
        const r=await reservation(db,session.organization_id,session.reservation_id!);
        const org=await getOrg(db,session.organization_id),unit=await getUnit(db,session.organization_id,r.unit_id);
        return {reservation:customerView(r),organization:{name:org.name,slug:org.slug,brand:org.published_brand||org.brand},unit:{name:unit.name,slug:unit.slug,timezone:unit.timezone},cancelHours:rules(org,unit).cancelHours};
      }));
    }
    if(second==='reservation'&&third==='cancel'&&method==='POST'){
      if(!session.reservation_id)fail(404,'Reserva não encontrada.');
      const input=z.object({version:z.number().int().positive()}).strict().parse(await body(request));
      return json({reservation:customerView(await transaction(context,db=>changeStatus(db,session.organization_id,session.reservation_id!,'CANCELLED',null,input.version)))});
    }
    if(second==='reservation'&&third==='reschedule'&&method==='POST'){
      if(!session.reservation_id)fail(404,'Reserva não encontrada.');
      const input=z.object({date:dateString,time:timeString,version:z.number().int().positive()}).strict().parse(await body(request));
      return json({reservation:customerView(await transaction(context,db=>reschedule(db,session.organization_id,session.reservation_id!,input.date,input.time,input.version,null)))});
    }
    if(second==='waitlist'&&method==='GET'){
      if(!session.waitlist_id)fail(404,'Entrada não encontrada.');
      return json(await transaction(context,async db=>{
        const entry=await first<{id:string;code:string;status:string;party:number;created_at:string;unit_id:string;called_until:string|null}>(db,'SELECT id,code,status,party,created_at,unit_id,called_until FROM waitlist_entries WHERE organization_id=$1 AND id=$2',[session.organization_id,session.waitlist_id]);
        if(!entry)fail(404,'Entrada não encontrada.');
        const rank=await first<{position:number}>(db,"SELECT count(*)::int+1 AS position FROM waitlist_entries WHERE unit_id=$1 AND status='WAITING' AND created_at<$2",[entry!.unit_id,entry!.created_at]);
        return {entry,position:entry!.status==='WAITING'?rank?.position||1:null};
      }));
    }
    if(second==='waitlist'&&third==='leave'&&method==='POST'){
      if(!session.waitlist_id)fail(404,'Entrada não encontrada.');
      return json(await transaction(context,async db=>{
        await lockOrg(db,session.organization_id);
        const entry=await first<{reservation_id:string|null;status:string}>(db,'SELECT reservation_id,status FROM waitlist_entries WHERE id=$1 FOR UPDATE',[session.waitlist_id]);
        if(!entry||!['WAITING','CALLED'].includes(entry.status))fail(409,'Entrada já encerrada.');
        if(entry!.reservation_id){const r=await reservation(db,session.organization_id,entry!.reservation_id);if(r.status==='PENDING'){
          await db.query("UPDATE reservations SET status='CANCELLED',version=version+1,updated_at=now(),hold_until=NULL WHERE id=$1",[r.id]);
          await db.query('UPDATE allocations SET active=false WHERE reservation_id=$1',[r.id]);
          await db.query("UPDATE outbox SET status='CANCELLED' WHERE reservation_id=$1 AND kind='reminder' AND status='QUEUED'",[r.id]);
          await db.query("INSERT INTO reservation_events(organization_id,reservation_id,action,detail) VALUES ($1,$2,'CANCELLED',$3::jsonb)",[session.organization_id,r.id,JSON.stringify({previous:'PENDING',reason:'Cliente saiu da fila'})]);
          await audit(db,session.organization_id,null,'reservation.status',r.id,{status:'CANCELLED'});
        }}
        await db.query("UPDATE waitlist_entries SET status='LEFT',updated_at=now() WHERE id=$1",[session.waitlist_id]);return {success:true};
      }));
    }
  }
  const actor=await actorFor(readCookie(request,STAFF_COOKIE));
  if(root==='admin'){
    requirePlatform(actor);
    if(second==='overview'&&method==='GET')return json(await adminOverview(actor));
    if(second==='organizations'&&method==='POST'&&!third)return json(await createOrg(actor,orgCreateSchema.parse(await body(request))),201);
    if(second==='plans'&&method==='POST'){
      const input=z.object({name,monthlyCents:z.number().int().min(0).max(100000000),maxUnits:z.number().int().min(1).max(1000),maxMembers:z.number().int().min(1).max(10000),modules:z.object({waitlist:z.boolean(),reports:z.boolean(),whatsapp:z.boolean()})}).strict().parse(await body(request));
      return json(await transaction({scope:'platform'},async db=>{const p=await first(db,'INSERT INTO plans(name,monthly_cents,max_units,max_members,modules) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING *',[input.name,input.monthlyCents,input.maxUnits,input.maxMembers,JSON.stringify(input.modules)]);await audit(db,null,actor!.id,'plan.created');return p;}),201);
    }
    if(second==='notifications'&&method==='POST')return json(await processOutbox());
  }
  if(root==='org'&&second){
    const orgId=id(second);
    if(!third&&method==='GET')return json(await orgDetails(actor,orgId));
    if(!third&&method==='PATCH')return json(await updateOrg(actor,orgId,orgPatchSchema.parse(await body(request))));
    if(third==='members'&&method==='GET')return json(await membersFor(actor,orgId));
    if(third==='invitations'&&method==='POST'){
      const input=invitationSchema.parse(await body(request));
      const invitation=await inviteMember(actor,orgId,input);
      let sent=false;
      if(mailAvailable())try{sent=await sendMail(input.email,'Convite Conecta Reservas','Seu convite individual: '+invitation.link,'invite-'+invitation.id)}catch{}
      return json({...invitation,sent},201);
    }
    if((third==='members'||third==='invitations')&&fourth&&method==='DELETE')return json(await revokeMember(actor,orgId,id(fourth),third==='members'?'member':'invite'));
    if(third==='asset'&&method==='POST'){
      orgContext(actor,orgId,undefined,['owner'],true);
      const input=z.object({kind:z.enum(['logo','cover']),data:z.string().max(4000000)}).strict().parse(await body(request,4_500_000));
      return json(await uploadAsset(actor,orgId,input.kind,input.data),201);
    }
    if(third==='units'){
      if(!fourth&&method==='POST')return json(await saveUnit(actor,orgId,null,unitSchema.parse(await body(request))),201);
      if(fourth){
        const unitId=id(fourth);
        if(fifth==='qr'&&method==='GET'){
          const {context}=orgContext(actor,orgId,unitId,['owner','manager','reception'],true);
          const link=await transaction(context,async db=>{const org=await getOrg(db,orgId),unit=await getUnit(db,orgId,unitId);if(org.status!=='ACTIVE'||!unit.active)fail(409,'Publique a unidade antes de gerar o QR Code.');return appOrigin()+'/r/'+org.slug+'/'+unit.slug+(url.searchParams.get('fila')==='1'?'/fila':'');});
          const png=await QRCode.toBuffer(link,{type:'png',width:600,margin:3,errorCorrectionLevel:'M'});
          return new Response(new Uint8Array(png) as BodyInit,{headers:{...headers,'Content-Type':'image/png','Content-Disposition':'attachment; filename="conecta-reservas.png"'}});
        }
        if(!fifth&&method==='PATCH')return json(await saveUnit(actor,orgId,unitId,unitSchema.parse(await body(request))));
        if(fifth==='config'&&method==='GET'){
          const {context}=orgContext(actor,orgId,unitId,['owner','manager'],true);
          return json(await transaction(context,async db=>({
            unit:await getUnit(db,orgId,unitId),
            resources:(await db.query("SELECT *,COALESCE((SELECT array_agg(service_id::text) FROM resource_services WHERE resource_id=resources.id),'{}') AS service_ids FROM resources WHERE organization_id=$1 AND unit_id=$2 ORDER BY name",[orgId,unitId])).rows,
            services:(await db.query('SELECT * FROM services WHERE organization_id=$1 AND unit_id=$2 ORDER BY name',[orgId,unitId])).rows
          })));
        }
        if(fifth==='resources'&&(method==='POST'||method==='PATCH'))return json(await saveResource(actor,orgId,unitId,sixth?id(sixth):null,resourceSchema.parse(await body(request))));
        if(fifth==='services'&&(method==='POST'||method==='PATCH'))return json(await saveService(actor,orgId,unitId,sixth?id(sixth):null,serviceSchema.parse(await body(request))));
        const operational=['snapshot','availability','reservations','waitlist','reports','blocks','combinations'];
        if(fifth&&operational.includes(fifth)){
          const configOnly=['blocks','combinations'].includes(fifth),access=orgContext(actor,orgId,unitId,configOnly?['owner','manager']:undefined,configOnly);
          const {context,user,member}=access;
          if(fifth==='snapshot'&&method==='GET')return json(await transaction(context,async db=>{
            const org=await getOrg(db,orgId),unit=await getUnit(db,orgId,unitId),day=dateString.parse(url.searchParams.get('date')||localToday(unit.timezone));
            const lower=zonedTime(day,'00:00',unit.timezone),next=new Date(day+'T00:00:00Z');next.setUTCDate(next.getUTCDate()+1);
            const upper=zonedTime(next.toISOString().slice(0,10),'00:00',unit.timezone);
            const rows=(await db.query<{id:string}>("SELECT id FROM reservations WHERE organization_id=$1 AND unit_id=$2 AND archived_at IS NULL AND starts_at<$4 AND occupied_until>$3 ORDER BY starts_at",[orgId,unitId,new Date(lower).toISOString(),new Date(upper).toISOString()])).rows;
            const professional=member?.role==='professional';
            const canManage=member?.role==='owner'||member?.role==='manager';
            const reservations:Reservation[]=[];
            for(const row of rows){
              if(professional&&!await first(db,'SELECT 1 FROM allocations WHERE organization_id=$1 AND reservation_id=$2 AND assigned_user_id=$3 AND current_assignment',[orgId,row.id,user.id]))continue;
              reservations.push(await reservation(db,orgId,row.id));
            }
            const resources=professional?[]:(await db.query('SELECT *,COALESCE((SELECT array_agg(service_id::text) FROM resource_services WHERE resource_id=resources.id),\'{}\') AS service_ids FROM resources WHERE organization_id=$1 AND unit_id=$2 ORDER BY name',[orgId,unitId])).rows;
            const services=professional?[]:(await db.query('SELECT * FROM services WHERE organization_id=$1 AND unit_id=$2 ORDER BY name',[orgId,unitId])).rows;
            const blocks=canManage?(await db.query('SELECT * FROM blocks WHERE organization_id=$1 AND unit_id=$2 AND ends_at>now()-interval \'7 days\' ORDER BY starts_at',[orgId,unitId])).rows:[];
            const list=member?.role==='professional'?[]:(await db.query('SELECT w.*,c.name AS customer_name,c.email,c.phone FROM waitlist_entries w JOIN customers c ON c.id=w.customer_id WHERE w.organization_id=$1 AND w.unit_id=$2 ORDER BY w.created_at DESC LIMIT 100',[orgId,unitId])).rows;
            const clients=member?.role==='professional'?[]:(await db.query(`SELECT c.id,c.name,c.email,c.phone,count(r.id)::int AS visits,max(r.starts_at) AS last_visit,
              count(r.id) FILTER(WHERE r.status='NO_SHOW')::int AS no_shows FROM customers c JOIN reservations r ON r.customer_id=c.id AND r.unit_id=$2 WHERE c.organization_id=$1 GROUP BY c.id ORDER BY last_visit DESC LIMIT 200`,[orgId,unitId])).rows;
            const plan=await first<{modules:Record<string,boolean>}>(db,'SELECT p.modules FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.organization_id=$1',[orgId]);
            const report=canManage?await first(db,`SELECT count(*)::int AS total,count(*) FILTER(WHERE status='COMPLETED')::int AS completed,count(*) FILTER(WHERE status='NO_SHOW')::int AS no_show,count(*) FILTER(WHERE status='CANCELLED')::int AS cancelled FROM reservations WHERE organization_id=$1 AND unit_id=$2 AND starts_at>=now()-interval '30 days'`,[orgId,unitId]):null;
            const combos=canManage?(await db.query('SELECT c.id,c.name,array_agg(cm.resource_id::text) AS resource_ids FROM table_combinations c JOIN combination_members cm ON cm.combination_id=c.id WHERE c.organization_id=$1 AND c.unit_id=$2 GROUP BY c.id',[orgId,unitId])).rows:[];
            return {organization:{id:org.id,name:org.name,slug:org.slug,status:org.status},unit,day,settings:rules(org,unit),reservations,resources,services,blocks,waitlist:list,clients,report,notifications:[],combos,modules:plan?.modules||{},role:member?.role};
          }));
          if(fifth==='availability'&&method==='GET')return json({slots:await transaction(context,async db=>available(db,await getOrg(db,orgId),await getUnit(db,orgId,unitId),searchCriteria.parse(Object.fromEntries(url.searchParams)),true))});
          if(fifth==='reservations'&&!sixth&&method==='POST'){
            requireMembership(actor,orgId,unitId,['owner','manager','reception']);
            const input=bookingSchema.parse(await body(request));
            return json(await transaction(context,db=>createBooking(db,orgId,unitId,input,user.id)),201);
          }
          if(fifth==='reservations'&&sixth&&seventh==='archive'&&method==='POST'){
            requireMembership(actor,orgId,unitId,['owner','manager','reception']);
            const input=z.object({version:z.number().int().positive()}).strict().parse(await body(request));
            return json(await transaction(context,db=>archiveReservation(db,orgId,unitId,id(sixth),input.version,user.id)));
          }
          if(fifth==='reservations'&&sixth&&!seventh){
            const rid=id(sixth);
            const input=method==='PATCH'?z.object({status:z.enum(['CONFIRMED','ARRIVED','IN_PROGRESS','COMPLETED','CANCELLED','NO_SHOW']).optional(),version:z.number().int().positive(),reason:z.string().max(300).optional(),date:dateString.optional(),time:timeString.optional()}).strict().parse(await body(request)):null;
            return json(await transaction(context,async db=>{
              const r=await reservation(db,orgId,rid);if(r.unit_id!==unitId)fail(404,'Reserva não encontrada.');
              if(member?.role==='professional'){
                if(!await first(db,'SELECT 1 FROM allocations WHERE organization_id=$1 AND reservation_id=$2 AND assigned_user_id=$3 AND current_assignment',[orgId,r.id,user.id]))fail(403,'Reserva não autorizada.');
                if(input&&(!input.status||!['ARRIVED','IN_PROGRESS','COMPLETED'].includes(input.status)))fail(403,'Alteração não autorizada.');
              }
              if(method==='GET')return {reservation:r,events:(await db.query('SELECT action,detail,created_at FROM reservation_events WHERE reservation_id=$1 ORDER BY created_at DESC',[rid])).rows};
              if(input?.date&&input.time)return reschedule(db,orgId,rid,input.date,input.time,input.version,user.id);
              if(input?.status)return changeStatus(db,orgId,rid,input.status,user.id,input.version,input.reason);
              fail(400,'Informe a alteração desejada.');
            }));
          }
          if(fifth==='waitlist'&&!sixth&&method==='POST'){
            requireMembership(actor,orgId,unitId,['owner','manager','reception']);
            const input=waitSchema.parse(await body(request));
            return json(await transaction(context,db=>createWaitlistEntry(db,orgId,unitId,input,false)),201);
          }
          if(fifth==='waitlist'&&sixth&&method==='PATCH'){
            requireMembership(actor,orgId,unitId,['owner','manager','reception']);
            const entryId=id(sixth),input=z.object({action:z.enum(['call','attend','cancel'])}).strict().parse(await body(request));
            return json(await transaction(context,async db=>{
              await lockOrg(db,orgId);await expire(db,orgId);
              const w=await first<{id:string;status:string;party:number;area:string;reservation_id:string|null;service_id:string|null;customer_name:string;email:string;phone:string}>(db,'SELECT w.*,c.name AS customer_name,c.email,c.phone FROM waitlist_entries w JOIN customers c ON c.id=w.customer_id WHERE w.id=$1 AND w.unit_id=$2 AND w.organization_id=$3 FOR UPDATE OF w',[entryId,unitId,orgId]);
              if(!w)fail(404,'Entrada não encontrada.');
              if(input.action==='call'){
                if(w!.status!=='WAITING')fail(409,'A entrada já foi chamada.');
                const org=await getOrg(db,orgId),unit=await getUnit(db,orgId,unitId),date=localToday(unit.timezone),criteria={date,party:w!.party,area:w!.area,serviceId:w!.service_id||undefined};
                const slots=await available(db,org,unit,criteria,true);
                if(!slots.length)fail(409,'Nenhuma vaga disponível no turno atual.');
                const r=await createBooking(db,orgId,unitId,{...criteria,time:slots[0],contact:{name:w!.customer_name,email:w!.email,phone:w!.phone},source:'waitlist',notes:'Origem: fila de espera',idempotencyKey:'waitlist-'+entryId},user.id,true);
                await db.query("UPDATE waitlist_entries SET status='CALLED',reservation_id=$2,called_until=now()+interval '10 minutes',updated_at=now() WHERE id=$1",[entryId,r.id]);
                await db.query("UPDATE reservations SET hold_until=now()+interval '10 minutes' WHERE id=$1",[r.id]);
                await queueNotice(db,orgId,r.id,w!,'waitlist.called',{code:r.code,status:'CHAMADO',startsAt:r.starts_at});
              }else if(input.action==='attend'){
                if(w!.status!=='CALLED'||!w!.reservation_id)fail(409,'Chame o cliente antes de atender.');
                const r=await reservation(db,orgId,w!.reservation_id!);
                if(r.status!=='PENDING')fail(409,'A oferta expirou.');
                const confirmed=await changeStatus(db,orgId,r.id,'CONFIRMED',user.id,r.version);
                await changeStatus(db,orgId,r.id,'ARRIVED',user.id,confirmed.version);
                await db.query("UPDATE waitlist_entries SET status='ATTENDED',updated_at=now() WHERE id=$1",[entryId]);
              }else{
                if(!['WAITING','CALLED'].includes(w!.status))fail(409,'Entrada já encerrada.');
                if(w!.reservation_id){const r=await reservation(db,orgId,w!.reservation_id);if(r.status==='PENDING')await changeStatus(db,orgId,r.id,'CANCELLED',user.id,r.version);}
                await db.query("UPDATE waitlist_entries SET status='CANCELLED',updated_at=now() WHERE id=$1",[entryId]);
              }
              return {success:true};
            }));
          }
          if(fifth==='blocks'&&method==='POST'){
            const b=z.object({date:dateString,start:timeString,end:timeString,reason:z.string().max(200).default(''),resourceId:uuid.nullable().default(null)}).strict().parse(await body(request));
            return json(await transaction(context,async db=>{
              await lockOrg(db,orgId);const unit=await getUnit(db,orgId,unitId),start=zonedTime(b.date,b.start,unit.timezone),end=zonedTime(b.date,b.end,unit.timezone);
              if(end<=start)fail(400,'Horário final deve ser posterior.');
              if(b.resourceId&&!await first(db,'SELECT id FROM resources WHERE id=$1 AND unit_id=$2',[b.resourceId,unitId]))fail(400,'Recurso inválido.');
              if(await first(db,`SELECT 1 FROM reservations r LEFT JOIN allocations a ON a.reservation_id=r.id AND a.active WHERE r.unit_id=$1 AND r.status IN ('PENDING','CONFIRMED','ARRIVED','IN_PROGRESS') AND r.starts_at<$3 AND r.occupied_until>$2 AND ($4::uuid IS NULL OR a.resource_id=$4) LIMIT 1`,[unitId,new Date(start).toISOString(),new Date(end).toISOString(),b.resourceId]))fail(409,'Há reservas no período informado.');
              return first(db,'INSERT INTO blocks(organization_id,unit_id,resource_id,starts_at,ends_at,reason) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',[orgId,unitId,b.resourceId,new Date(start).toISOString(),new Date(end).toISOString(),b.reason]);
            }),201);
          }
          if(fifth==='blocks'&&sixth&&method==='DELETE')return json(await transaction(context,async db=>{await lockOrg(db,orgId);await db.query('DELETE FROM blocks WHERE organization_id=$1 AND unit_id=$2 AND id=$3',[orgId,unitId,id(sixth)]);return{success:true};}));
          if(fifth==='combinations'&&method==='POST'){
            const input=z.object({name,resourceIds:z.array(uuid).min(2).max(10)}).strict().parse(await body(request));
            return json(await transaction(context,async db=>{
              await lockOrg(db,orgId);
              for(const resourceId of new Set(input.resourceIds))if(!await first(db,"SELECT id FROM resources WHERE id=$1 AND unit_id=$2 AND type='table' AND active",[resourceId,unitId]))fail(400,'Mesa inválida.');
              const c=await first<{id:string}>(db,'INSERT INTO table_combinations(organization_id,unit_id,name) VALUES ($1,$2,$3) RETURNING id',[orgId,unitId,input.name]);
              for(const resourceId of new Set(input.resourceIds))await db.query('INSERT INTO combination_members(organization_id,combination_id,resource_id) VALUES ($1,$2,$3)',[orgId,c!.id,resourceId]);
              return c;
            }),201);
          }
          if(fifth==='combinations'&&sixth&&method==='DELETE')return json(await transaction(context,async db=>{await lockOrg(db,orgId);await db.query('DELETE FROM table_combinations WHERE organization_id=$1 AND unit_id=$2 AND id=$3',[orgId,unitId,id(sixth)]);return{success:true};}));
          if(fifth==='reports'&&method==='GET'){
            requireMembership(actor,orgId,unitId,['owner','manager']);
            const rows=await transaction(context,db=>db.query('SELECT r.code,r.starts_at,r.party,r.status,c.name,c.email,c.phone FROM reservations r JOIN customers c ON c.id=r.customer_id WHERE r.organization_id=$1 AND r.unit_id=$2 ORDER BY starts_at DESC LIMIT 10000',[orgId,unitId]));
            const csv=['Código,Horário,Pessoas,Estado,Cliente,E-mail,Telefone',...rows.rows.map(r=>[r.code,r.starts_at,r.party,r.status,r.name,r.email,r.phone].map(cleanCsv).join(','))].join('\r\n');
            return new Response('\uFEFF'+csv,{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="reservas.csv"'}});
          }
        }
      }
    }
  }
  fail(404,'Rota não encontrada.');
}

export async function dispatch(request:Request,path:string[]){
  try{return await handle(request,path);}
  catch(error){
    if(error instanceof AppError){const response=json({error:error.message,code:error.code},error.status);if(error.status===429)response.headers.set('Retry-After','60');return response;}
    if(error instanceof ZodError)return json({error:error.issues[0]?.message||'Dados inválidos.',code:'VALIDATION'},422);
    const code=(error as {code?:string})?.code;
    if(code==='23505')return json({error:'Este registro já existe.',code:'CONFLICT'},409);
    if(code==='23P01')return json({error:'O horário acabou de ficar indisponível.',code:'UNAVAILABLE'},409);
    if(code==='23503'||code==='23514')return json({error:'Os dados selecionados não são válidos para esta operação.',code:'CONSTRAINT'},400);
    const correlation=randomUUID();
    console.error('Falha na operação',correlation,code||'internal');
    return json({error:'Não foi possível concluir a operação.',reference:correlation},500);
  }
}
