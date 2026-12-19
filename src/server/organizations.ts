import { z } from 'zod';
import { normalizeImage } from './image';
import { audit, first, transaction, type Database } from './db';
import { brandSchema, settingsSchema, settingsPatchSchema, hoursSchema, name, slug, email, phone, mode, uuid, role, type Organization, type Unit, getOrg, getUnit, lockOrg, rules, localToday, zonedTime, reservation, contactSchema, expire } from './domain';
import { fail, normalEmail, digest, token, hashPassword, verifyPassword, appOrigin } from './security';
import { type Actor, requireActor, requirePlatform, requireMembership, type Role } from './auth';

export const orgCreateSchema=z.object({
  name,slug:slug.min(3),legalName:z.string().trim().max(180).default(''),segment:z.string().trim().min(1).max(80),
  email:z.union([email,z.literal('')]).default(''),phone,
  unitName:name.default('Centro'),unitSlug:slug.default('centro'),address:z.string().max(250).default(''),
  mode,planId:uuid.optional()
}).strict();
export const orgPatchSchema=z.object({
  name:name.optional(),legalName:z.string().trim().max(180).optional(),segment:z.string().trim().min(1).max(80).optional(),
  email:z.union([email,z.literal('')]).optional(),phone:phone.optional(),brand:brandSchema.optional(),settings:settingsSchema.optional(),
  status:z.enum(['DRAFT','ACTIVE','SUSPENDED','ARCHIVED']).optional(),planId:uuid.optional(),
  subscriptionStatus:z.enum(['TRIAL','ACTIVE','PENDING','ENDED']).optional(),nextDue:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
}).strict();
export const unitSchema=z.object({name,slug,address:z.string().max(250).default(''),phone,timezone:z.string().max(80).default('America/Sao_Paulo'),
  mode,hours:hoursSchema,settings:settingsPatchSchema.default({}),active:z.boolean().default(true)}).strict();
export const resourceSchema=z.object({name,type:z.enum(['table','professional','room']),area:z.string().trim().max(100).default('Salão principal'),
  capacity:z.number().int().min(1).max(1000).default(1),minCapacity:z.number().int().min(1).max(1000).default(1),x:z.number().int().min(0).max(1000).default(40),y:z.number().int().min(0).max(1000).default(40),
  shape:z.enum(['rectangle','round']).default('rectangle'),active:z.boolean().default(true),hours:hoursSchema.nullable().default(null),
  serviceIds:z.array(uuid).max(100).default([]),userId:uuid.nullable().default(null)}).strict().refine(r=>r.minCapacity<=r.capacity,'Capacidade mínima maior que o total.');
export const serviceSchema=z.object({name,description:z.string().max(500).default(''),duration:z.number().int().min(5).max(600),
  buffer:z.number().int().min(0).max(180).default(0),priceCents:z.number().int().min(0).max(100000000).nullable().default(null),active:z.boolean().default(true),requiresRoom:z.boolean().default(false)}).strict();
export const invitationSchema=z.object({email,role,unitId:uuid.nullable().default(null)}).strict();

export function orgContext(actor:Actor|null,orgId:string,unitId?:string,roles?:Role[],platform=false){
  const user=requireActor(actor);
  if(platform&&user.platform_admin)return {user,context:{scope:'platform' as const,organization:orgId},member:null};
  const {membership}=requireMembership(user,orgId,unitId,roles);
  return {user,context:{scope:'tenant' as const,organization:orgId},member:membership};
}
const publicOrgFields='o.id,o.slug,o.name,o.legal_name,o.segment,o.email,o.phone,o.status,o.brand,o.settings,o.published_brand,o.created_at,o.updated_at';

export async function adminOverview(actor:Actor|null){
  requirePlatform(actor);
  return transaction({scope:'platform'},async db=>{
    const organizations=(await db.query(`SELECT ${publicOrgFields},p.name AS plan_name,s.status AS subscription_status,s.next_due,
      (SELECT count(*)::int FROM units u WHERE u.organization_id=o.id) AS unit_count
      FROM organizations o LEFT JOIN subscriptions s ON s.organization_id=o.id LEFT JOIN plans p ON p.id=s.plan_id ORDER BY o.created_at DESC`)).rows;
    const metrics=await first(db,`SELECT (SELECT count(*)::int FROM organizations WHERE status='ACTIVE') AS active,
      (SELECT count(*)::int FROM organizations) AS total,(SELECT count(*)::int FROM units WHERE active) AS units,
      (SELECT count(*)::int FROM reservations WHERE created_at>=date_trunc('month',now())) AS reservations,
      (SELECT coalesce(sum(p.monthly_cents),0)::int FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.status='ACTIVE') AS revenue`);
    const chart=(await db.query("SELECT to_char(created_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS day,count(*)::int AS count FROM reservations WHERE created_at>=now()-interval '7 days' GROUP BY 1 ORDER BY 1")).rows;
    const plans=(await db.query('SELECT * FROM plans ORDER BY monthly_cents')).rows;
    const audits=(await db.query('SELECT a.id,a.action,a.object_id,a.created_at,o.name AS organization FROM audit_logs a LEFT JOIN organizations o ON o.id=a.organization_id ORDER BY a.created_at DESC LIMIT 100')).rows;
    return {organizations,metrics,chart,plans,audits,integrations:{email:Boolean(process.env.RESEND_API_KEY&&process.env.MAIL_FROM),whatsapp:Boolean(process.env.WHATSAPP_ACCESS_TOKEN&&process.env.WHATSAPP_PHONE_NUMBER_ID&&process.env.WHATSAPP_TEMPLATE_NAME&&process.env.WHATSAPP_API_VERSION)}};
  });
}
export async function createOrg(actor:Actor|null,input:z.infer<typeof orgCreateSchema>){
  const user=requirePlatform(actor);
  return transaction({scope:'platform'},async db=>{
    const plan=await first<{id:string}>(db,'SELECT id FROM plans WHERE active AND ($1::uuid IS NULL OR id=$1) ORDER BY monthly_cents LIMIT 1',[input.planId||null]);
    if(!plan)fail(400,'Plano inválido.');
    const org=await first<Organization>(db,`INSERT INTO organizations(slug,name,legal_name,segment,email,phone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,[input.slug,input.name,input.legalName,input.segment,input.email,input.phone]);
    const hours=input.mode==='service'?Array.from({length:6},(_,i)=>({day:i+1,start:'09:00',end:'18:00'})):Array.from({length:6},(_,i)=>({day:i===5?0:i+2,start:'18:00',end:'23:00'}));
    const unit=await first<Unit>(db,'INSERT INTO units(organization_id,slug,name,address,phone,mode,hours) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *',[org!.id,input.unitSlug,input.unitName,input.address,input.phone,input.mode,JSON.stringify(hours)]);
    await db.query('INSERT INTO subscriptions(organization_id,plan_id) VALUES ($1,$2)',[org!.id,plan!.id]);
    await audit(db,org!.id,user.id,'organization.created',org!.id);
    return {organization:org,unit};
  });
}
export async function orgDetails(actor:Actor|null,orgId:string,platform=true){
  const {context,member}=orgContext(actor,orgId,undefined,undefined,platform);
  return transaction(context,async db=>{
    const org=await getOrg(db,orgId);
    const all=(await db.query<Unit>('SELECT * FROM units WHERE organization_id=$1 ORDER BY name',[orgId])).rows;
    const units=member&&member.role!=='owner'?all.filter(unit=>member.unit_ids.includes(unit.id)):all;
    if(member&&member.role!=='owner')return {organization:{id:org.id,name:org.name,slug:org.slug,status:org.status,segment:org.segment},units,subscription:null};
    const subscription=await first(db,'SELECT s.*,p.name AS plan_name,p.modules,p.max_units,p.max_members FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.organization_id=$1',[orgId]);
    return {organization:org,units,subscription};
  });
}
export async function updateOrg(actor:Actor|null,orgId:string,input:z.infer<typeof orgPatchSchema>){
  const {context,user}=orgContext(actor,orgId,undefined,['owner'],true);
  if(!user.platform_admin&&(input.status||input.planId||input.subscriptionStatus||input.nextDue!==undefined))fail(403,'Alteração comercial restrita.');
  return transaction(context,async db=>{
    await lockOrg(db,orgId);
    const current=await getOrg(db,orgId);
    if(input.brand){
      for(const [id,kind] of [[input.brand.logoId,'logo'],[input.brand.coverId,'cover']]){
        if(id&&!await first(db,'SELECT id FROM assets WHERE id=$1 AND organization_id=$2 AND kind=$3',[id,orgId,kind]))fail(400,'Imagem inválida.');
      }
    }
    if(input.planId){
      const plan=await first<{max_units:number;max_members:number}>(db,'SELECT max_units,max_members FROM plans WHERE id=$1 AND active',[input.planId]);
      if(!plan)fail(400,'Plano inválido.');
      const counts=await first<{units:number;members:number}>(db,'SELECT (SELECT count(*)::int FROM units WHERE organization_id=$1 AND active) AS units,(SELECT count(*)::int FROM memberships WHERE organization_id=$1 AND active) AS members',[orgId]);
      if(counts!.units>plan!.max_units||counts!.members>plan!.max_members)fail(409,'A empresa excede os limites do novo plano.');
      await db.query('UPDATE subscriptions SET plan_id=$2 WHERE organization_id=$1',[orgId,input.planId]);
    }
    if(input.subscriptionStatus)await db.query('UPDATE subscriptions SET status=$2 WHERE organization_id=$1',[orgId,input.subscriptionStatus]);
    if(input.nextDue!==undefined)await db.query('UPDATE subscriptions SET next_due=$2 WHERE organization_id=$1',[orgId,input.nextDue]);
    let status=current.status;
    if(input.status==='ACTIVE'){
      const active=await first<{count:number}>(db,'SELECT count(*)::int AS count FROM units WHERE organization_id=$1 AND active',[orgId]);
      if(!active?.count)fail(409,'Cadastre uma unidade ativa.');
      const owner=await first(db,"SELECT 1 FROM memberships WHERE organization_id=$1 AND role='owner' AND active",[orgId]);
      if(!owner)fail(409,'O proprietário precisa aceitar o convite antes da publicação.');
      const units=(await db.query<Unit>('SELECT * FROM units WHERE organization_id=$1 AND active',[orgId])).rows;
      for(const unit of units){
        if(!unit.hours.length)fail(409,'Configure os horários da unidade '+unit.name+'.');
        if(unit.mode!=='capacity'&&!await first(db,'SELECT 1 FROM resources WHERE organization_id=$1 AND unit_id=$2 AND type=$3 AND active LIMIT 1',[orgId,unit.id,unit.mode==='table'?'table':'professional']))fail(409,'Cadastre recursos para '+unit.name+'.');
        if(unit.mode==='service'&&!await first(db,'SELECT 1 FROM services WHERE organization_id=$1 AND unit_id=$2 AND active LIMIT 1',[orgId,unit.id]))fail(409,'Cadastre serviços para '+unit.name+'.');
      }
      status='ACTIVE';
    }else if(input.status)status=input.status;
    const brand=input.brand||current.brand;
    const settings=input.settings||current.settings;
    const published=input.status==='ACTIVE'?brand:current.published_brand;
    const org=await first(db,`UPDATE organizations SET name=$2,legal_name=$3,segment=$4,email=$5,phone=$6,brand=$7::jsonb,settings=$8::jsonb,status=$9,published_brand=$10::jsonb,updated_at=now() WHERE id=$1 RETURNING *`,
      [orgId,input.name??current.name,input.legalName??current.legal_name,input.segment??current.segment,input.email??current.email,input.phone??current.phone,JSON.stringify(brand),JSON.stringify(settings),status,JSON.stringify(published)]);
    await audit(db,orgId,user.id,'organization.updated',orgId,{status});
    return org;
  });
}
export async function saveUnit(actor:Actor|null,orgId:string,unitId:string|null,input:z.infer<typeof unitSchema>){
  const {context,user}=orgContext(actor,orgId,unitId||undefined,['owner','manager'],true);
  try{new Intl.DateTimeFormat('pt-BR',{timeZone:input.timezone}).format();}catch{fail(400,'Fuso horário inválido.');}
  return transaction(context,async db=>{
    await lockOrg(db,orgId);
    if(unitId){
      const old=await getUnit(db,orgId,unitId);
      const current=await first(db,"SELECT 1 FROM reservations WHERE unit_id=$1 AND starts_at>now() AND status IN ('PENDING','CONFIRMED') LIMIT 1",[unitId]);
      if(current&&(!input.active||old.mode!==input.mode||old.timezone!==input.timezone))fail(409,'Resolva as reservas futuras antes de alterar a modalidade ou desativar a unidade.');
      if(old.mode==='service'&&input.mode!=='service'){
        const professional=await first(db,`SELECT 1 FROM memberships m JOIN membership_units mu ON mu.membership_id=m.id AND mu.organization_id=m.organization_id WHERE m.organization_id=$1 AND mu.unit_id=$2 AND m.active AND m.role='professional'
          UNION ALL SELECT 1 FROM invitations WHERE organization_id=$1 AND unit_id=$2 AND role='professional' AND status='PENDING' AND expires_at>now() LIMIT 1`,[orgId,unitId]);
        if(professional)fail(409,'Revogue acessos e convites de profissionais antes de alterar a modalidade da unidade.');
      }
      const result=await first(db,'UPDATE units SET name=$3,slug=$4,address=$5,phone=$6,timezone=$7,mode=$8,hours=$9::jsonb,settings=$10::jsonb,active=$11 WHERE organization_id=$1 AND id=$2 RETURNING *',[orgId,unitId,input.name,input.slug,input.address,input.phone,input.timezone,input.mode,JSON.stringify(input.hours),JSON.stringify(input.settings),input.active]);
      await audit(db,orgId,user.id,'unit.updated',unitId);return result;
    }
    if(!user.platform_admin)requireMembership(user,orgId,undefined,['owner']);
    const plan=await first<{max_units:number;count:number}>(db,'SELECT p.max_units,(SELECT count(*)::int FROM units WHERE organization_id=$1 AND active) AS count FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.organization_id=$1',[orgId]);
    if(plan&&plan.count>=plan.max_units)fail(409,'Limite de unidades do plano atingido.');
    const result=await first<{id:string}>(db,'INSERT INTO units(organization_id,name,slug,address,phone,timezone,mode,hours,settings,active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10) RETURNING *',[orgId,input.name,input.slug,input.address,input.phone,input.timezone,input.mode,JSON.stringify(input.hours),JSON.stringify(input.settings),input.active]);
    await audit(db,orgId,user.id,'unit.created',result!.id);return result;
  });
}
export async function saveResource(actor:Actor|null,orgId:string,unitId:string,id:string|null,input:z.infer<typeof resourceSchema>){
  const {context,user}=orgContext(actor,orgId,unitId,['owner','manager'],true);
  return transaction(context,async db=>{
    await lockOrg(db,orgId);const unit=await getUnit(db,orgId,unitId);
    for(const serviceId of input.serviceIds)if(!await first(db,'SELECT id FROM services WHERE organization_id=$1 AND unit_id=$2 AND id=$3',[orgId,unitId,serviceId]))fail(400,'Serviço inválido.');
    if(input.userId){
      if(input.type!=='professional'||unit.mode!=='service')fail(400,'A vinculação de um funcionário exige um recurso de agendamento profissional.');
      if(!await first(db,`SELECT m.id FROM memberships m JOIN membership_units mu ON mu.organization_id=m.organization_id AND mu.membership_id=m.id
        WHERE m.organization_id=$1 AND m.user_id=$2 AND m.active AND m.role='professional' AND mu.unit_id=$3`,[orgId,input.userId,unitId]))fail(400,'Profissional sem vínculo nesta unidade.');
    }
    let result:{id:string}|undefined;
    if(id){
      const old=await first<{type:string;capacity:number;name:string;user_id:string|null}>(db,'SELECT * FROM resources WHERE organization_id=$1 AND unit_id=$2 AND id=$3',[orgId,unitId,id]);
      if(!old)fail(404,'Recurso não encontrado.');
      if((!input.active||input.type!==old!.type||input.capacity<old!.capacity)&&await first(db,"SELECT 1 FROM allocations WHERE resource_id=$1 AND active AND upper(period)>now()",[id]))fail(409,'Resolva as reservas vinculadas antes de modificar este recurso.');
      if(input.userId&&input.userId!==old.user_id&&await first(db,`SELECT 1 FROM allocations a JOIN allocations other ON other.organization_id=a.organization_id AND other.active AND other.reservation_id<>a.reservation_id AND other.period && a.period
        WHERE a.organization_id=$1 AND a.unit_id=$2 AND a.resource_id=$3 AND a.active AND other.assigned_user_id=$4 LIMIT 1`,[orgId,unitId,id,input.userId]))fail(409,'O profissional possui outro compromisso no período.');
      result=await first(db,'UPDATE resources SET type=$4,name=$5,area=$6,capacity=$7,min_capacity=$8,x=$9,y=$10,shape=$11,active=$12,hours=$13::jsonb,user_id=$14 WHERE organization_id=$1 AND unit_id=$2 AND id=$3 RETURNING *',[orgId,unitId,id,input.type,input.name,input.area,input.capacity,input.minCapacity,input.x,input.y,input.shape,input.active,JSON.stringify(input.hours),input.userId]);
      if(input.userId!==old.user_id)await db.query('UPDATE allocations SET assigned_user_id=$4 WHERE organization_id=$1 AND unit_id=$2 AND resource_id=$3 AND active AND current_assignment',[orgId,unitId,id,input.userId]);
    }else result=await first(db,'INSERT INTO resources(organization_id,unit_id,type,name,area,capacity,min_capacity,x,y,shape,active,hours,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13) RETURNING *',[orgId,unitId,input.type,input.name,input.area,input.capacity,input.minCapacity,input.x,input.y,input.shape,input.active,JSON.stringify(input.hours),input.userId]);
    await db.query('DELETE FROM resource_services WHERE resource_id=$1',[result!.id]);
    for(const serviceId of input.serviceIds)await db.query('INSERT INTO resource_services(organization_id,resource_id,service_id) VALUES ($1,$2,$3)',[orgId,result!.id,serviceId]);
    await audit(db,orgId,user.id,id?'resource.updated':'resource.created',result!.id);return result;
  });
}
export async function saveService(actor:Actor|null,orgId:string,unitId:string,id:string|null,input:z.infer<typeof serviceSchema>){
  const {context,user}=orgContext(actor,orgId,unitId,['owner','manager'],true);
  return transaction(context,async db=>{
    await lockOrg(db,orgId);await getUnit(db,orgId,unitId);
    let result:{id:string}|undefined;
    if(id){
      result=await first(db,'UPDATE services SET name=$4,description=$5,duration=$6,buffer=$7,price_cents=$8,active=$9,requires_room=$10 WHERE organization_id=$1 AND unit_id=$2 AND id=$3 RETURNING *',[orgId,unitId,id,input.name,input.description,input.duration,input.buffer,input.priceCents,input.active,input.requiresRoom]);
    }else result=await first(db,'INSERT INTO services(organization_id,unit_id,name,description,duration,buffer,price_cents,active,requires_room) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',[orgId,unitId,input.name,input.description,input.duration,input.buffer,input.priceCents,input.active,input.requiresRoom]);
    if(!result)fail(404,'Serviço não encontrado.');
    await audit(db,orgId,user.id,id?'service.updated':'service.created',result!.id);return result;
  });
}
export async function membersFor(actor:Actor|null,orgId:string){
  const {context,member}=orgContext(actor,orgId,undefined,['owner','manager'],true);
  return transaction(context,async db=>{
    const members=(await db.query(`SELECT m.id,m.role,m.active,m.user_id,u.name,u.email,COALESCE((SELECT array_agg(mu.unit_id::text) FROM membership_units mu WHERE mu.membership_id=m.id
      AND (m.role<>'professional' OR EXISTS(SELECT 1 FROM units un WHERE un.id=mu.unit_id AND un.organization_id=mu.organization_id AND un.mode='service'))),'{}') AS unit_ids
      FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1
      AND (m.role<>'professional' OR EXISTS(SELECT 1 FROM membership_units mu JOIN units un ON un.id=mu.unit_id AND un.organization_id=mu.organization_id WHERE mu.membership_id=m.id AND un.mode='service')) ORDER BY u.name`,[orgId])).rows;
    const invites=(await db.query("SELECT id,email,role,unit_id,status,expires_at,created_at FROM invitations WHERE organization_id=$1 ORDER BY created_at DESC",[orgId])).rows;
    return {members:member?.role==='manager'?members.filter(m=>m.role==='owner'||(m.unit_ids as string[]).some(u=>member.unit_ids.includes(u))):members,invites:member?.role==='manager'?invites.filter(i=>member.unit_ids.includes(String(i.unit_id))):invites};
  });
}
export async function inviteMember(actor:Actor|null,orgId:string,input:z.infer<typeof invitationSchema>){
  const {context,user,member}=orgContext(actor,orgId,input.unitId||undefined,['owner','manager'],true);
  if(member?.role==='manager'&&(!input.unitId||!['professional','reception'].includes(input.role)))fail(403,'Permissão de convite insuficiente.');
  if(input.role!=='owner'&&!input.unitId)fail(400,'Selecione uma unidade.');
  if(input.role==='owner'&&!user.platform_admin)fail(403,'Convites de proprietário são exclusivos do Super Admin.');
  const raw=token(),href=appOrigin()+'/convite#'+raw;
  return transaction(context,async db=>{
    await lockOrg(db,orgId);
    if(input.unitId){
      const unit=await getUnit(db,orgId,input.unitId);
      if(input.role==='professional'&&(!unit.active||unit.mode!=='service'))fail(400,'O cargo Profissional está disponível somente para unidades de agendamento de serviços.');
    }
    const plan=await first<{max_members:number;count:number}>(db,'SELECT p.max_members,(SELECT count(*)::int FROM memberships WHERE organization_id=$1 AND active) AS count FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.organization_id=$1',[orgId]);
    if(plan&&plan.count>=plan.max_members)fail(409,'Limite de funcionários do plano atingido.');
    await db.query("UPDATE invitations SET status='REVOKED' WHERE organization_id=$1 AND email=$2 AND status='PENDING'",[orgId,normalEmail(input.email)]);
    const invite=await first<{id:string}>(db,"INSERT INTO invitations(organization_id,email,role,unit_id,token_hash,expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval '48 hours') RETURNING id",[orgId,normalEmail(input.email),input.role,input.unitId,digest(raw)]);
    // The invitation token is shown once and its secret is retained only as a digest.
    await audit(db,orgId,user.id,'invitation.created',invite!.id,{role:input.role});
    return {id:invite!.id,link:href};
  });
}
export async function acceptInvite(raw:string,userName:string,pass:string){
  const found=await transaction({scope:'auth'},db=>first<{id:string;email:string}>(db,"SELECT id,email FROM invitations WHERE token_hash=$1 AND status='PENDING' AND expires_at>now()",[digest(raw)]));
  if(!found)fail(400,'Convite inválido ou expirado.');
  const old=await transaction({scope:'auth'},db=>first<{id:string;password_hash:string;active:boolean}>(db,'SELECT id,password_hash,active FROM users WHERE email=$1',[found!.email]));
  if(old&&(!old.active||!await verifyPassword(pass,old.password_hash)))fail(401,'Use a senha da conta existente.');
  const hashed=old?null:await hashPassword(pass);
  return transaction({scope:'auth'},async db=>{
    const invite=await first<{id:string;email:string;organization_id:string;role:Role;unit_id:string|null}>(db,"SELECT * FROM invitations WHERE id=$1 AND token_hash=$2 AND status='PENDING' AND expires_at>now() FOR UPDATE",[found!.id,digest(raw)]);
    if(!invite)fail(400,'Convite inválido ou expirado.');
    if(invite.role==='professional'&&(!invite.unit_id||!await first(db,"SELECT 1 FROM units WHERE organization_id=$1 AND id=$2 AND active AND mode='service'",[invite.organization_id,invite.unit_id])))fail(400,'Este convite de profissional não está disponível para a modalidade da unidade.');
    await db.query('SELECT id FROM platform_state WHERE id=1 FOR UPDATE');
    const currentUser=await first<{id:string;password_hash:string;active:boolean}>(db,'SELECT id,password_hash,active FROM users WHERE email=$1 FOR UPDATE',[invite.email]);
    if(old&&(!currentUser||!currentUser.active||currentUser.id!==old.id||currentUser.password_hash!==old.password_hash))fail(401,'O acesso desta conta foi alterado. Entre novamente.');
    if(!old&&currentUser)fail(409,'Já existe uma conta para este e-mail. Use a senha da conta existente.');
    const limit=await first<{max_members:number;count:number}>(db,'SELECT p.max_members,(SELECT count(*)::int FROM memberships WHERE organization_id=$1 AND active) AS count FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.organization_id=$1',[invite!.organization_id]);
    if(limit&&limit.count>=limit.max_members)fail(409,'O plano da empresa atingiu o limite de funcionários.');
    let userId=old?.id;
    if(!userId)userId=(await first<{id:string}>(db,'INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id',[invite!.email,userName,hashed]))!.id;
    const current=await first<{id:string;role:string;active:boolean}>(db,'SELECT id,role,active FROM memberships WHERE organization_id=$1 AND user_id=$2',[invite!.organization_id,userId]);
    if(current?.active)fail(409,'Esta conta já possui vínculo com a empresa.');
    const member=await first<{id:string}>(db,`INSERT INTO memberships(organization_id,user_id,role,active) VALUES ($1,$2,$3,true)
      ON CONFLICT(organization_id,user_id) DO UPDATE SET role=excluded.role,active=true RETURNING id`,[invite!.organization_id,userId,invite!.role]);
    await db.query('DELETE FROM membership_units WHERE membership_id=$1',[member!.id]);
    if(invite!.unit_id)await db.query('INSERT INTO membership_units(organization_id,membership_id,unit_id) VALUES ($1,$2,$3)',[invite!.organization_id,member!.id,invite!.unit_id]);
    await db.query("UPDATE invitations SET status='ACCEPTED' WHERE id=$1",[invite!.id]);
    await audit(db,invite!.organization_id,userId!,'invitation.accepted',invite!.id);
    return {email:invite!.email};
  });
}
export async function revokeMember(actor:Actor|null,orgId:string,id:string,kind:'member'|'invite'){
  const {context,user,member}=orgContext(actor,orgId,undefined,['owner','manager'],true);
  return transaction(context,async db=>{
    await lockOrg(db,orgId);
    if(kind==='invite'){
      const row=await first<{role:string;unit_id:string|null}>(db,'SELECT role,unit_id FROM invitations WHERE organization_id=$1 AND id=$2',[orgId,id]);
      if(!row)fail(404,'Convite não encontrado.');
      if(member?.role==='manager'&&(!row!.unit_id||!member.unit_ids.includes(row!.unit_id)||!['professional','reception'].includes(row!.role)))fail(403,'Acesso negado.');
      await db.query("UPDATE invitations SET status='REVOKED' WHERE organization_id=$1 AND id=$2 AND status='PENDING'",[orgId,id]);
    }else{
      const row=await first<{user_id:string;role:Role}>(db,'SELECT user_id,role FROM memberships WHERE organization_id=$1 AND id=$2 AND active',[orgId,id]);
      if(!row)fail(404,'Vínculo não encontrado.');
      if(row!.role==='owner'&&!user.platform_admin)fail(403,'Acesso negado.');
      if(row!.role==='owner'&&!await first(db,"SELECT 1 FROM memberships WHERE organization_id=$1 AND role='owner' AND active AND id<>$2",[orgId,id]))fail(409,'Preserve ao menos um proprietário ativo.');
      if(member?.role==='manager'){
        if(!['professional','reception'].includes(row!.role))fail(403,'Acesso negado.');
        const units=(await db.query<{unit_id:string}>('SELECT unit_id FROM membership_units WHERE membership_id=$1',[id])).rows;
        if(!units.length||units.some(u=>!member.unit_ids.includes(u.unit_id)))fail(403,'Acesso negado.');
      }
      await db.query('UPDATE memberships SET active=false WHERE organization_id=$1 AND id=$2',[orgId,id]);
    }
    await audit(db,orgId,user.id,kind+'.revoked',id);return {done:true};
  });
}
export async function uploadAsset(actor:Actor|null,orgId:string,kind:'logo'|'cover',data:string){
  const {context,user}=orgContext(actor,orgId,undefined,['owner'],true);
  if(data.length>4000000||!/^[A-Za-z0-9+/=]+$/.test(data))fail(400,'Imagem inválida ou muito grande.');
  const input=Buffer.from(data,'base64');
  const jpeg=input.length>=3&&input[0]===255&&input[1]===216&&input[2]===255;
  const png=input.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const webp=input.toString('ascii',0,4)==='RIFF'&&input.toString('ascii',8,12)==='WEBP';
  if(!jpeg&&!png&&!webp)fail(400,'Envie JPG, PNG ou WebP.');
  let bytes:Buffer;
  try{bytes=await normalizeImage(input,kind);
  }catch{fail(400,'Não foi possível abrir esta imagem.');}
  return transaction(context,async db=>{
    const asset=await first<{id:string}>(db,"INSERT INTO assets(organization_id,kind,mime,contents) VALUES ($1,$2,'image/webp',$3) RETURNING id",[orgId,kind,bytes!]);
    await audit(db,orgId,user.id,'asset.uploaded',asset!.id,{kind});return asset;
  });
}
