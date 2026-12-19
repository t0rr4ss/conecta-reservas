import { z } from 'zod';
import { type Database, first, transaction, audit } from './db';
import { AppError, digest, fail, normalEmail, token } from './security';
import { randomBytes } from 'node:crypto';

export const uuid = z.string().uuid();
export const slug = z.string().min(2).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const email = z.string().trim().email().max(254);
export const name = z.string().trim().min(1).max(120);
export const password = z.string().min(12).max(128).refine(s => !/^(.)\1+$/.test(s) && !/^(password|senha|123456)/i.test(s),'Use uma senha forte.');
export const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{
  const date=new Date(value+'T00:00:00Z');
  return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value;
},'Data inválida.');
export const timeString = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const role = z.enum(['owner','manager','reception','professional']);
export const mode = z.enum(['table','capacity','service']);
const settingsObject = z.object({
  confirmation:z.enum(['automatic','manual']).default('automatic'),
  minLead:z.number().int().min(0).max(10080).default(60),
  maxDays:z.number().int().min(1).max(365).default(60),
  duration:z.number().int().min(5).max(600).default(90),
  buffer:z.number().int().min(0).max(180).default(0),
  step:z.number().int().min(5).max(120).default(30),
  capacity:z.number().int().min(1).max(10000).default(48),
  minParty:z.number().int().min(1).max(1000).default(1),
  maxParty:z.number().int().min(1).max(1000).default(12),
  cancelHours:z.number().int().min(0).max(168).default(2),
  pendingMinutes:z.number().int().min(5).max(1440).default(30),
  waitlist:z.boolean().default(true),
  tolerance:z.number().int().min(0).max(180).default(15),
  arrivalsLimit:z.number().int().min(0).max(1000).default(0),
  reminderHours:z.number().int().min(0).max(168).default(24)
});
export const settingsSchema=settingsObject.refine(s=>s.minParty<=s.maxParty,'Limites de pessoas inválidos.');
export const settingsPatchSchema=settingsObject.partial();
export const brandSchema = z.object({
  primary:z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#087B5B'),
  background:z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#F6F0E8'),
  headline:z.string().trim().max(160).default(''),
  description:z.string().trim().max(500).default(''),
  logoId:uuid.nullable().default(null),
  coverId:uuid.nullable().default(null)
});
export const hoursSchema=z.array(z.object({day:z.number().int().min(0).max(6),start:timeString,end:timeString}).strict()).max(28);
export const phone=z.string().trim().max(40).regex(/^[\d+().\s-]*$/).default('');
export const contactSchema=z.object({name,email:z.union([email,z.literal('')]).default(''),phone}).strict()
  .refine(v=>{
    const digits=v.phone.replace(/\D/g,'');
    return v.phone?digits.length>=7&&digits.length<=15:Boolean(v.email);
  },'Informe um telefone válido ou e-mail.');
export const bookingSchema=z.object({
  date:dateString,time:timeString,party:z.number().int().min(1).max(1000).default(1),
  area:z.string().trim().max(100).default(''),serviceId:uuid.optional(),resourceId:uuid.optional(),
  contact:contactSchema,notes:z.string().trim().max(500).default(''),
  source:z.enum(['web','reception','phone','whatsapp','waitlist']).default('web'),
  accepted:z.boolean().optional(),
  idempotencyKey:z.string().min(16).max(128)
}).strict();
export type BookingInput=z.infer<typeof bookingSchema>;
export type Settings=z.infer<typeof settingsSchema>;
export type Brand=z.infer<typeof brandSchema>;
export type Unit={id:string;organization_id:string;name:string;slug:string;address:string;phone:string;timezone:string;mode:z.infer<typeof mode>;active:boolean;hours:z.infer<typeof hoursSchema>;settings:Partial<Settings>};
export type Organization={id:string;slug:string;name:string;legal_name:string;segment:string;email:string;phone:string;status:string;brand:Brand;settings:Settings;published_brand:Brand|null};
type Resource={id:string;type:string;name:string;area:string;capacity:number;min_capacity:number;hours:Unit['hours']|null;user_id:string|null;active:boolean};
type Service={id:string;name:string;duration:number;buffer:number;price_cents:number|null;requires_room:boolean;active:boolean};
type Busy={reservation_id:string;unit_id:string;starts_at:string|Date;occupied_until:string|Date;party:number;area:string;resource_id:string|null;user_id:string|null};
type Block={starts_at:string|Date;ends_at:string|Date;resource_id:string|null};
export const activeStatuses=['PENDING','CONFIRMED','ARRIVED','IN_PROGRESS'] as const;

const iso=(value:string|Date)=>new Date(value).toISOString();
function timeDate(date:string,time:string){return Date.parse(date+'T'+time+':00Z')}
function addDays(date:string,days:number){const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)}
function localParts(ms:number,timezone:string) {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ms));
  const get=(type:string)=>parts.find(p=>p.type===type)?.value;
  return {date:`${get('year')}-${get('month')}-${get('day')}`,time:`${get('hour')}:${get('minute')}`};
}
export function zonedTime(date:string,time:string,timezone:string):number {
  const target=timeDate(date,time);
  if(!Number.isFinite(target)||new Date(target).toISOString().slice(0,10)!==date) fail(400,'Data inválida.');
  let candidate=target;
  for(let i=0;i<4;i++){
    const parts=localParts(candidate,timezone);
    const difference=target-timeDate(parts.date,parts.time);
    if(!difference) return candidate;
    candidate+=difference;
  }
  fail(400,'Horário local indisponível.');
}
export function localToday(timezone:string){return localParts(Date.now(),timezone).date}
function clockMinutes(value:string){const [h,m]=value.split(':').map(Number);return h*60+m}
function overlaps(a:number,b:number,c:number,d:number){return a<d && b>c}
function intervals(hours: Unit['hours'],date:string,timezone:string) {
  const output:{start:number;end:number}[]=[];
  for(const day of [addDays(date,-1),date]){
    const weekday=new Date(day+'T00:00:00Z').getUTCDay();
    for(const h of hours.filter(x=>x.day===weekday)){
      try {
        const start=zonedTime(day,h.start,timezone);
        const end=zonedTime(clockMinutes(h.end)<=clockMinutes(h.start)?addDays(day,1):day,h.end,timezone);
        if(end>start)output.push({start,end});
      } catch { /* A local time skipped by a timezone transition is unavailable. */ }
    }
  }
  return output;
}
export async function getOrg(db:Database,id:string){const o=await first<Organization>(db,'SELECT * FROM organizations WHERE id=$1',[id]);if(!o)fail(404,'Empresa não encontrada.');return o!}
export async function getUnit(db:Database,orgId:string,id:string){const unit=await first<Unit>(db,'SELECT * FROM units WHERE id=$1 AND organization_id=$2',[id,orgId]);if(!unit)fail(404,'Unidade não encontrada.');return unit!}
export function rules(org:Organization,unit:Unit){return settingsSchema.parse({...org.settings,...unit.settings})}

export async function locatePublic(orgSlug:string,unitSlug?:string){
  return transaction({scope:'discovery'},async db=>{
    const org=await first<Organization>(db,"SELECT * FROM organizations WHERE slug=$1 AND status='ACTIVE'",[orgSlug]);
    if(!org)fail(404,'Esta empresa está indisponível para reservas.');
    const units=(await db.query<Unit>('SELECT * FROM units WHERE organization_id=$1 AND active ORDER BY name',[org!.id])).rows;
    const unit=unitSlug?units.find(u=>u.slug===unitSlug):units[0];
    if(!unit)fail(404,'Unidade indisponível.');
    return {org:org!,units,unit:unit!};
  });
}

export async function publicConfig(orgSlug:string,unitSlug?:string){
  const found=await locatePublic(orgSlug,unitSlug);
  return transaction({scope:'public',organization:found.org.id},async db=>{
    const {org,unit,units}=found;
    const r=rules(org,unit);
    const subscription=await first<{modules:Record<string,boolean>}>(db,'SELECT p.modules FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.organization_id=$1',[org.id]);
    const resources=(await db.query<{id:string;name:string;type:string;area:string}>(`SELECT id,name,type,area FROM resources WHERE organization_id=$1 AND unit_id=$2 AND active ORDER BY name`,[org.id,unit.id])).rows;
    const services=(await db.query<Service>('SELECT id,name,description,duration,price_cents,buffer FROM services WHERE organization_id=$1 AND unit_id=$2 AND active ORDER BY name',[org.id,unit.id])).rows;
    const eligibility=(await db.query<{resource_id:string;service_id:string}>('SELECT resource_id,service_id FROM resource_services WHERE organization_id=$1',[org.id])).rows;
    return {organization:{slug:org.slug,name:org.name,segment:org.segment,phone:org.phone,brand:org.published_brand||org.brand},
      unit:{slug:unit.slug,name:unit.name,address:unit.address,phone:unit.phone,timezone:unit.timezone,mode:unit.mode,hours:unit.hours},
      units:units.map(u=>({slug:u.slug,name:u.name})),
      settings:{...r,waitlist:r.waitlist && Boolean(subscription?.modules.waitlist)},services,
      professionals:resources.filter(x=>x.type==='professional').map(r=>({...r,serviceIds:eligibility.filter(e=>e.resource_id===r.id).map(e=>e.service_id)})),
      areas:[...new Set(resources.filter(x=>x.type==='table').map(x=>x.area))],today:localToday(unit.timezone)};
  });
}

type Criteria={date:string;party:number;area:string;serviceId?:string;resourceId?:string};
type AvailabilityData={org:Organization;unit:Unit;settings:Settings;service:Service|undefined;resources:Resource[];eligible:Set<string>;combos:string[][];busy:Busy[];blocks:Block[];unitIntervals:{start:number;end:number}[];duration:number;buffer:number};
async function availabilityData(db:Database,org:Organization,unit:Unit,input:Criteria,exclude?:string):Promise<AvailabilityData>{
  const settings=rules(org,unit);
  if(!unit.active||org.status!=='ACTIVE')fail(409,'Reservas indisponíveis nesta empresa.');
  const today=localToday(unit.timezone);
  if(input.date<today||input.date>addDays(today,settings.maxDays))fail(400,'Data fora do período de reservas.');
  if(unit.mode!=='service'&&(input.party<settings.minParty||input.party>settings.maxParty))fail(400,'Quantidade de pessoas fora dos limites.');
  const service=unit.mode==='service'?await first<Service>(db,'SELECT * FROM services WHERE id=$1 AND organization_id=$2 AND unit_id=$3 AND active',[input.serviceId||null,org.id,unit.id]):undefined;
  if(unit.mode==='service'&&!service)fail(400,'Selecione um serviço válido.');
  const resources=(await db.query<Resource>('SELECT * FROM resources WHERE organization_id=$1 AND unit_id=$2 AND active ORDER BY capacity,name',[org.id,unit.id])).rows;
  const eligible=new Set((await db.query<{resource_id:string}>('SELECT resource_id FROM resource_services WHERE organization_id=$1 AND service_id=$2',[org.id,service?.id||null])).rows.map(e=>e.resource_id));
  const combos=(await db.query<{ids:string[]}>('SELECT array_agg(cm.resource_id::text) AS ids FROM table_combinations c JOIN combination_members cm ON cm.combination_id=c.id WHERE c.organization_id=$1 AND c.unit_id=$2 GROUP BY c.id',[org.id,unit.id])).rows.map(c=>c.ids);
  const lower=zonedTime(input.date,'00:00',unit.timezone);
  const upper=zonedTime(addDays(input.date,2),'00:00',unit.timezone);
  const busy=(await db.query<Busy>(`SELECT r.id AS reservation_id,r.unit_id,r.starts_at,r.occupied_until,r.party,r.area,a.resource_id,a.assigned_user_id AS user_id
    FROM reservations r LEFT JOIN allocations a ON a.reservation_id=r.id AND a.active
    WHERE r.organization_id=$1 AND r.status IN ('PENDING','CONFIRMED','ARRIVED','IN_PROGRESS')
    AND (r.status<>'PENDING' OR r.hold_until IS NULL OR r.hold_until>now())
    AND r.starts_at<$3 AND r.occupied_until>$2 AND ($4::uuid IS NULL OR r.id<>$4)
    AND (r.unit_id=$5 OR a.assigned_user_id IS NOT NULL)`,[org.id,new Date(lower).toISOString(),new Date(upper).toISOString(),exclude||null,unit.id])).rows;
  // Capacity uses one row per reservation in capacity mode (one null-resource allocation).
  const blocks=(await db.query<Block>('SELECT starts_at,ends_at,resource_id FROM blocks WHERE organization_id=$1 AND unit_id=$2 AND starts_at<$4 AND ends_at>$3',[org.id,unit.id,new Date(lower).toISOString(),new Date(upper).toISOString()])).rows;
  return {org,unit,settings,service,resources,eligible,combos,busy,blocks,unitIntervals:intervals(unit.hours,input.date,unit.timezone),duration:service?.duration||settings.duration,buffer:service?.buffer??settings.buffer};
}
function allocation(data:AvailabilityData,input:Criteria,start:number,manual=false):string[]|null{
  const end=start+(data.duration+data.buffer)*60000;
  if(!manual&&start<Date.now()+data.settings.minLead*60000)return null;
  if(start<Date.now()-60000)return null;
  if(!data.unitIntervals.some(i=>start>=i.start&&end<=i.end&&(start-i.start)%(data.settings.step*60000)===0))return null;
  if(data.blocks.some(b=>!b.resource_id&&overlaps(start,end,+new Date(b.starts_at),+new Date(b.ends_at))))return null;
  const free=(resource:Resource)=>{
    if(resource.hours&&!intervals(resource.hours,input.date,data.unit.timezone).some(i=>start>=i.start&&end<=i.end))return false;
    return !data.blocks.some(b=>b.resource_id===resource.id&&overlaps(start,end,+new Date(b.starts_at),+new Date(b.ends_at)))&&
      !data.busy.some(b=>(b.resource_id===resource.id||(resource.user_id&&resource.user_id===b.user_id))&&overlaps(start,end,+new Date(b.starts_at),+new Date(b.occupied_until)));
  };
  if(data.unit.mode!=='service'){
    const overlapping=data.busy.filter(b=>b.unit_id===data.unit.id&&overlaps(start,end,+new Date(b.starts_at),+new Date(b.occupied_until)));
    const relevant=[...new Map(overlapping.map(b=>[b.reservation_id,b])).values()];
    const points=[start,...relevant.map(b=>Math.max(start,+new Date(b.starts_at)))];
    if(points.some(p=>relevant.filter(b=>+new Date(b.starts_at)<=p&&+new Date(b.occupied_until)>p).reduce((sum,b)=>sum+b.party,0)+input.party>data.settings.capacity))return null;
    if(data.settings.arrivalsLimit&&relevant.filter(b=>+new Date(b.starts_at)===start).reduce((sum,b)=>sum+b.party,0)+input.party>data.settings.arrivalsLimit)return null;
    if(data.unit.mode==='capacity')return [];
  }
  if(data.unit.mode==='table'){
    const tables=data.resources.filter(r=>r.type==='table'&&(!input.area||input.area===r.area)&&free(r));
    const candidates=tables.filter(t=>t.capacity>=input.party&&t.min_capacity<=input.party&&(!input.resourceId||input.resourceId===t.id)).map(t=>({ids:[t.id],capacity:t.capacity}));
    if(!input.resourceId)for(const combo of data.combos){
      const members=combo.map(id=>tables.find(t=>t.id===id));
      if(members.every(Boolean)){
        const capacity=members.reduce((sum,t)=>sum+t!.capacity,0);
        if(capacity>=input.party)candidates.push({ids:combo,capacity});
      }
    }
    candidates.sort((a,b)=>a.ids.length-b.ids.length||a.capacity-b.capacity||a.ids.join().localeCompare(b.ids.join()));
    return candidates[0]?.ids||null;
  }
  const professional=data.resources.find(r=>r.type==='professional'&&data.eligible.has(r.id)&&(!input.resourceId||r.id===input.resourceId)&&free(r));
  if(!professional)return null;
  if(data.service?.requires_room){
    const room=data.resources.find(r=>r.type==='room'&&free(r));
    return room?[professional.id,room.id]:null;
  }
  return [professional.id];
}
export async function available(db:Database,org:Organization,unit:Unit,input:Criteria,manual=false){
  const d=await availabilityData(db,org,unit,input);
  const slots=new Set<string>();
  for(const interval of d.unitIntervals){
    for(let ts=interval.start;ts+(d.duration+d.buffer)*60000<=interval.end;ts+=d.settings.step*60000){
      const local=localParts(ts,unit.timezone);
      if(local.date!==input.date)continue;
      if(allocation(d,input,ts,manual)!==null)slots.add(local.time);
    }
  }
  return [...slots].sort();
}
export async function publicAvailability(orgSlug:string,unitSlug:string,input:Criteria){
  const {org,unit}=await locatePublic(orgSlug,unitSlug);
  return transaction({scope:'public',organization:org.id},db=>available(db,org,unit,input));
}
export async function lockOrg(db:Database,orgId:string){await db.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE',[orgId]);}
export async function expire(db:Database,orgId:string,unitId?:string){
  const expired=await db.query<{id:string}>(`UPDATE reservations SET status='EXPIRED',version=version+1,updated_at=now()
    WHERE organization_id=$1 AND ($2::uuid IS NULL OR unit_id=$2) AND status='PENDING' AND hold_until<now() RETURNING id`,[orgId,unitId||null]);
  for(const r of expired.rows){
    await db.query('UPDATE allocations SET active=false WHERE reservation_id=$1',[r.id]);
    await db.query("INSERT INTO reservation_events(organization_id,reservation_id,action) VALUES ($1,$2,'EXPIRED')",[orgId,r.id]);
    await db.query("UPDATE waitlist_entries SET status='EXPIRED',updated_at=now() WHERE reservation_id=$1 AND status='CALLED'",[r.id]);
  }
}
export async function customer(db:Database,orgId:string,contact:z.infer<typeof contactSchema>){
  const e=normalEmail(contact.email||''),p=contact.phone.replace(/[^\d+]/g,'');
  const match=await first<{id:string}>(db,'SELECT id FROM customers WHERE organization_id=$1 AND email=$2 AND phone=$3 AND name=$4 LIMIT 1',[orgId,e,p,contact.name]);
  if(match)return match.id;
  return (await first<{id:string}>(db,'INSERT INTO customers(organization_id,name,email,phone) VALUES ($1,$2,$3,$4) RETURNING id',[orgId,contact.name,e,p]))!.id;
}
function code(prefix:string){return prefix+'-'+randomBytes(5).toString('hex').toUpperCase()}
type WaitlistInput={contact:z.infer<typeof contactSchema>;party:number;area:string;serviceId?:string;accepted?:boolean};
export async function createWaitlistEntry(db:Database,orgId:string,unitId:string,input:WaitlistInput,publicRequest:boolean){
  await lockOrg(db,orgId);
  const org=await getOrg(db,orgId),unit=await getUnit(db,orgId,unitId),settings=rules(org,unit);
  const plan=await first<{modules:Record<string,boolean>}>(db,'SELECT p.modules FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.organization_id=$1',[orgId]);
  if(org.status!=='ACTIVE'||!unit.active||!settings.waitlist||!plan?.modules.waitlist)fail(409,'A fila está indisponível.');
  if(publicRequest&&!input.accepted)fail(400,'Confirme a leitura das políticas antes de entrar na fila.');
  if(unit.mode==='service'){
    if(!input.serviceId||!await first(db,'SELECT id FROM services WHERE organization_id=$1 AND unit_id=$2 AND id=$3 AND active',[orgId,unitId,input.serviceId]))fail(400,'Selecione um serviço válido.');
  }else if(input.party<settings.minParty||input.party>settings.maxParty){
    fail(400,'Quantidade de pessoas fora dos limites.');
  }
  if(unit.mode==='table'&&input.area&&!await first(db,"SELECT id FROM resources WHERE organization_id=$1 AND unit_id=$2 AND area=$3 AND type='table' AND active LIMIT 1",[orgId,unitId,input.area]))fail(400,'Ambiente inválido.');
  const clientId=await customer(db,orgId,input.contact);
  return (await first<{id:string;code:string;status:string}>(db,`INSERT INTO waitlist_entries(organization_id,unit_id,customer_id,code,party,area,service_id,accepted_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $8 THEN now() ELSE NULL END) RETURNING id,code,status`,[orgId,unitId,clientId,code('FILA'),unit.mode==='service'?1:input.party,input.area,unit.mode==='service'?input.serviceId:null,publicRequest]))!;
}
export async function queueNotice(db:Database,orgId:string,reservationId:string|null,contact:{email:string;phone:string},kind:string,payload:unknown,availableAt=new Date().toISOString()){
  if(contact.email)await db.query('INSERT INTO outbox(organization_id,reservation_id,channel,recipient,kind,payload,available_at) VALUES ($1,$2,\'email\',$3,$4,$5::jsonb,$6)',[orgId,reservationId,contact.email,kind,JSON.stringify(payload),availableAt]);
  if(contact.phone)await db.query('INSERT INTO outbox(organization_id,reservation_id,channel,recipient,kind,payload,available_at) VALUES ($1,$2,\'whatsapp\',$3,$4,$5::jsonb,$6)',[orgId,reservationId,contact.phone,kind,JSON.stringify(payload),availableAt]);
}
export type Reservation={id:string;organization_id:string;unit_id:string;customer_id:string;code:string;service_id:string|null;party:number;area:string;starts_at:string;ends_at:string;occupied_until:string;status:string;source:string;notes:string;version:number;archived_at:string|null;customer_name:string;email:string;phone:string;service_name:string|null;resources:string[];resource_ids:string[]};
export async function reservation(db:Database,orgId:string,id:string){
  const row=await first<Reservation>(db,`SELECT r.*,c.name AS customer_name,c.email,c.phone,s.name AS service_name,
    COALESCE((SELECT array_agg(rs.name ORDER BY rs.name) FROM allocations a JOIN resources rs ON rs.id=a.resource_id WHERE a.reservation_id=r.id AND a.current_assignment),'{}') AS resources,
    COALESCE((SELECT array_agg(a.resource_id::text) FROM allocations a WHERE a.reservation_id=r.id AND a.current_assignment AND a.resource_id IS NOT NULL),'{}') AS resource_ids
    FROM reservations r JOIN customers c ON c.id=r.customer_id LEFT JOIN services s ON s.id=r.service_id WHERE r.organization_id=$1 AND r.id=$2`,[orgId,id]);
  if(!row)fail(404,'Reserva não encontrada.');
  return row!;
}
async function insertAllocations(db:Database,orgId:string,unitId:string,reservationId:string,allocated:string[],resources:Resource[],start:number,end:number){
  for(const resourceId of allocated.length?allocated:[null]){
    const assignedUser=resources.find(r=>r.id===resourceId&&r.type==='professional')?.user_id||null;
    await db.query("INSERT INTO allocations(organization_id,unit_id,reservation_id,resource_id,period,assigned_user_id) VALUES ($1,$2,$3,$4,tstzrange($5,$6,'[)'),$7)",[orgId,unitId,reservationId,resourceId,new Date(start).toISOString(),new Date(end).toISOString(),assignedUser]);
  }
}
export async function createBooking(db:Database,orgId:string,unitId:string,input:BookingInput,actorId:string|null,forcePending=false){
  await lockOrg(db,orgId);
  await expire(db,orgId);
  const org=await getOrg(db,orgId),unit=await getUnit(db,orgId,unitId);
  const key=digest(input.idempotencyKey),requestHash=digest(JSON.stringify(input));
  const existing=await first<{request_hash:string;reservation_id:string;unit_id:string;actor_id:string|null}>(db,`SELECT i.request_hash,i.reservation_id,r.unit_id,e.actor_id FROM idempotency i
    JOIN reservations r ON r.organization_id=i.organization_id AND r.id=i.reservation_id
    JOIN reservation_events e ON e.organization_id=r.organization_id AND e.reservation_id=r.id AND e.action='CREATED'
    WHERE i.organization_id=$1 AND i.key_hash=$2 LIMIT 1`,[orgId,key]);
  if(existing){
    if(existing.request_hash!==requestHash||existing.unit_id!==unitId||existing.actor_id!==actorId)fail(409,'A solicitação foi alterada. Tente novamente.');
    return reservation(db,orgId,existing.reservation_id);
  }
  const d=await availabilityData(db,org,unit,input);
  const start=zonedTime(input.date,input.time,unit.timezone);
  const resources=allocation(d,input,start,Boolean(actorId));
  if(resources===null)fail(409,'O horário está indisponível. Escolha outro.','UNAVAILABLE');
  const end=start+d.duration*60000,occupied=end+d.buffer*60000;
  const customerId=await customer(db,orgId,input.contact);
  const status=forcePending||(!actorId&&d.settings.confirmation==='manual')?'PENDING':'CONFIRMED';
  const hold=status==='PENDING'?new Date(Date.now()+d.settings.pendingMinutes*60000).toISOString():null;
  const id=(await first<{id:string}>(db,`INSERT INTO reservations(organization_id,unit_id,customer_id,code,service_id,party,area,starts_at,ends_at,occupied_until,status,source,notes,hold_until)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,[orgId,unitId,customerId,code(unit.mode==='service'?'AGD':'RES'),d.service?.id||null,unit.mode==='service'?1:input.party,input.area,new Date(start).toISOString(),new Date(end).toISOString(),new Date(occupied).toISOString(),status,actorId?input.source:'web',input.notes,hold]))!.id;
  await insertAllocations(db,orgId,unitId,id,resources,d.resources,start,occupied);
  await db.query('INSERT INTO idempotency(organization_id,key_hash,request_hash,reservation_id) VALUES ($1,$2,$3,$4)',[orgId,key,requestHash,id]);
  await db.query("INSERT INTO reservation_events(organization_id,reservation_id,actor_id,action) VALUES ($1,$2,$3,'CREATED')",[orgId,id,actorId]);
  const result=await reservation(db,orgId,id);
  if(input.accepted)await db.query("UPDATE reservations SET accepted_at=now(),policy_version='1' WHERE id=$1",[id]);
  await queueNotice(db,orgId,id,input.contact,'reservation.created',{code:result.code,name:org.name,status:result.status,startsAt:iso(result.starts_at)});
  const reminder=start-d.settings.reminderHours*3600000;
  if(d.settings.reminderHours&&reminder>Date.now())await queueNotice(db,orgId,id,input.contact,'reminder',{code:result.code,status:'CONFIRMED',startsAt:iso(result.starts_at),version:1},new Date(reminder).toISOString());
  await audit(db,orgId,actorId,'reservation.created',id,{status});
  return result;
}
export const customerView=(r:Reservation)=>({id:r.id,code:r.code,status:r.status,party:r.party,area:r.area,starts_at:iso(r.starts_at),ends_at:iso(r.ends_at),service_name:r.service_name,resource_ids:r.resource_ids,resources:r.resources,customer_name:r.customer_name,version:r.version});
export async function customerSession(db:Database,orgId:string,reservationId:string|null,waitlistId:string|null){
  const raw=token();
  await db.query('INSERT INTO customer_sessions(token_hash,organization_id,reservation_id,waitlist_id,expires_at) VALUES ($1,$2,$3,$4,$5)',[digest(raw),orgId,reservationId,waitlistId,new Date(Date.now()+30*86400000).toISOString()]);
  return raw;
}
export async function getCustomerSession(raw:string|null){
  if(!raw)fail(401,'Verifique seu acesso para consultar este compromisso.');
  const session=await transaction({scope:'auth'},db=>first<{organization_id:string;reservation_id:string|null;waitlist_id:string|null}>(db,'SELECT organization_id,reservation_id,waitlist_id FROM customer_sessions WHERE token_hash=$1 AND expires_at>now()',[digest(raw!)]));
  if(!session)fail(401,'A sessão de acompanhamento expirou.');
  return session!;
}
const transitions:Record<string,string[]>={PENDING:['CONFIRMED','CANCELLED','EXPIRED'],CONFIRMED:['ARRIVED','CANCELLED','NO_SHOW'],ARRIVED:['IN_PROGRESS','CANCELLED'],IN_PROGRESS:['COMPLETED']};
export async function changeStatus(db:Database,orgId:string,id:string,status:string,actorId:string|null,version:number,reason=''){
  await lockOrg(db,orgId);await expire(db,orgId);
  const r=await reservation(db,orgId,id);
  if(r.version!==version)fail(409,'A reserva foi atualizada. Recarregue os dados.');
  if(!transitions[r.status]?.includes(status))fail(409,'Esta alteração não é permitida no estado atual.');
  if(!actorId){
    const unit=await getUnit(db,orgId,r.unit_id),org=await getOrg(db,orgId);
    if(status!=='CANCELLED'||+new Date(r.starts_at)-Date.now()<rules(org,unit).cancelHours*3600000)fail(403,'O prazo de cancelamento online terminou.');
  }
  if(status==='NO_SHOW'){
    const unit=await getUnit(db,orgId,r.unit_id),org=await getOrg(db,orgId);
    if(Date.now()<+new Date(r.starts_at)+rules(org,unit).tolerance*60000)fail(400,'A tolerância de atraso ainda está vigente.');
  }
  await db.query('UPDATE reservations SET status=$2,version=version+1,updated_at=now(),hold_until=NULL WHERE id=$1',[id,status]);
  if(['CANCELLED','NO_SHOW','EXPIRED','COMPLETED'].includes(status))await db.query('UPDATE allocations SET active=false WHERE reservation_id=$1',[id]);
  await db.query("UPDATE outbox SET status='CANCELLED' WHERE reservation_id=$1 AND status='QUEUED' AND kind='reminder'",[id]);
  await db.query('INSERT INTO reservation_events(organization_id,reservation_id,actor_id,action,detail) VALUES ($1,$2,$3,$4,$5::jsonb)',[orgId,id,actorId,status,JSON.stringify({previous:r.status,reason})]);
  await queueNotice(db,orgId,id,r,'reservation.updated',{code:r.code,status,startsAt:iso(r.starts_at)});
  if(status==='CONFIRMED'){
    const config=rules(await getOrg(db,orgId),await getUnit(db,orgId,r.unit_id));
    const reminder=+new Date(r.starts_at)-config.reminderHours*3600000;
    if(config.reminderHours&&reminder>Date.now())await queueNotice(db,orgId,id,r,'reminder',{code:r.code,status,startsAt:iso(r.starts_at),version:r.version+1},new Date(reminder).toISOString());
  }
  await audit(db,orgId,actorId,'reservation.status',id,{status});
  return reservation(db,orgId,id);
}
export async function archiveReservation(db:Database,orgId:string,unitId:string,id:string,version:number,actorId:string){
  await lockOrg(db,orgId);
  const r=await reservation(db,orgId,id);
  if(r.unit_id!==unitId)fail(404,'Reserva não encontrada.');
  if(r.status!=='CANCELLED')fail(409,'Somente reservas canceladas podem ser retiradas da lista.');
  if(r.archived_at)return {success:true};
  if(r.version!==version)fail(409,'A reserva foi atualizada. Recarregue os dados.');
  await db.query('UPDATE reservations SET archived_at=now(),version=version+1,updated_at=now() WHERE organization_id=$1 AND unit_id=$2 AND id=$3',[orgId,unitId,id]);
  await db.query("INSERT INTO reservation_events(organization_id,reservation_id,actor_id,action) VALUES ($1,$2,$3,'ARCHIVED')",[orgId,id,actorId]);
  await audit(db,orgId,actorId,'reservation.archived',id);
  return {success:true};
}
export async function reschedule(db:Database,orgId:string,id:string,date:string,time:string,version:number,actorId:string|null){
  await lockOrg(db,orgId);await expire(db,orgId);
  const r=await reservation(db,orgId,id),org=await getOrg(db,orgId),unit=await getUnit(db,orgId,r.unit_id);
  if(r.version!==version||!['CONFIRMED','PENDING'].includes(r.status))fail(409,'Esta reserva não pode ser reagendada.');
  if(!actorId&&+new Date(r.starts_at)-Date.now()<rules(org,unit).cancelHours*3600000)fail(403,'O prazo de alteração online terminou.');
  const input={date,party:r.party,area:r.area,serviceId:r.service_id||undefined};
  const d=await availabilityData(db,org,unit,input,id),start=zonedTime(date,time,unit.timezone),allocated=allocation(d,input,start,Boolean(actorId));
  if(allocated===null)fail(409,'O novo horário está indisponível.');
  const end=start+d.duration*60000,occupied=end+d.buffer*60000;
  await db.query('UPDATE allocations SET active=false,current_assignment=false WHERE reservation_id=$1',[id]);
  await insertAllocations(db,orgId,unit.id,id,allocated!,d.resources,start,occupied);
  const nextStatus=!actorId&&d.settings.confirmation==='manual'?'PENDING':'CONFIRMED';
  const hold=nextStatus==='PENDING'?new Date(Date.now()+d.settings.pendingMinutes*60000).toISOString():null;
  await db.query('UPDATE reservations SET starts_at=$2,ends_at=$3,occupied_until=$4,status=$5,hold_until=$6,version=version+1,updated_at=now() WHERE id=$1',[id,new Date(start).toISOString(),new Date(end).toISOString(),new Date(occupied).toISOString(),nextStatus,hold]);
  await db.query("UPDATE outbox SET status='CANCELLED' WHERE reservation_id=$1 AND status='QUEUED' AND kind='reminder'",[id]);
  await db.query("INSERT INTO reservation_events(organization_id,reservation_id,actor_id,action,detail) VALUES ($1,$2,$3,'RESCHEDULED',$4::jsonb)",[orgId,id,actorId,JSON.stringify({previous:iso(r.starts_at),date,time})]);
  await queueNotice(db,orgId,id,r,'reservation.rescheduled',{code:r.code,status:nextStatus,startsAt:new Date(start).toISOString()});
  const reminder=start-d.settings.reminderHours*3600000;
  if(d.settings.reminderHours&&reminder>Date.now())await queueNotice(db,orgId,id,r,'reminder',{code:r.code,status:'CONFIRMED',startsAt:new Date(start).toISOString(),version:r.version+1},new Date(reminder).toISOString());
  return reservation(db,orgId,id);
}
