import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes,scryptSync } from 'node:crypto';
import * as OTPAuth from 'otpauth';
import type { Reservation } from '../src/server/domain';
import type { Actor } from '../src/server/auth';

const testDirectory=await mkdtemp(path.join(tmpdir(),'conecta-test-'));
process.env.APP_DATA_DIR=testDirectory;
delete process.env.DATABASE_URL;
delete process.env.APP_DEMO_MFA_SUPER_ADMIN_ONLY;
const dbModule=await import('../src/server/db');
const auth=await import('../src/server/auth');
const domain=await import('../src/server/domain');
const security=await import('../src/server/security');
const organizations=await import('../src/server/organizations');
const http=await import('../src/server/http');
let organizationA:string,organizationB:string,unitA:string,unitB:string;
let platformActor:Actor;
const date=new Date(Date.now()+48*3600000).toISOString().slice(0,10);
const input={date,time:'18:00',party:2,area:'',contact:{name:'Cliente Teste',email:'cliente@example.invalid',phone:''},notes:'',source:'web' as const,idempotencyKey:'test-booking-key-001'};
before(async()=>{
  await dbModule.migrate();
  const ids=await dbModule.transaction({scope:'system'},async db=>{
    const result:{organization:string;unit:string}[]=[];
    for(const slug of ['teste-a','teste-b']){
      const o=(await dbModule.first<{id:string}>(db,"INSERT INTO organizations(slug,name,status,settings) VALUES ($1,$1,'ACTIVE',$2::jsonb) RETURNING id",[slug,JSON.stringify({minLead:0,capacity:2,maxParty:2,step:30})]))!;
      const u=(await dbModule.first<{id:string}>(db,"INSERT INTO units(organization_id,slug,name,mode,hours) VALUES ($1,'centro','Centro','capacity',$2::jsonb) RETURNING id",[o.id,JSON.stringify(Array.from({length:7},(_,day)=>({day,start:'18:00',end:'23:00'})))]))!;
      result.push({organization:o.id,unit:u.id});
    }
    return result;
  });
  organizationA=ids[0].organization;unitA=ids[0].unit;organizationB=ids[1].organization;unitB=ids[1].unit;
});
after(async()=>{
  await dbModule.closeDatabase();
  const resolved=path.resolve(testDirectory),root=path.resolve(tmpdir());
  if(resolved.startsWith(root+path.sep)&&path.basename(resolved).startsWith('conecta-test-'))await rm(resolved,{recursive:true,force:true});
});

test('setup, senha com hash, MFA obrigatório e revogação de sessão',async()=>{
  await auth.setupAdmin('admin@example.invalid','Admin Teste','Senha-forte-aleatoria-2026!',undefined);
  await assert.rejects(auth.setupAdmin('other@example.invalid','Outro','Senha-forte-aleatoria-2026!',undefined));
  const result=await auth.login('admin@example.invalid','Senha-forte-aleatoria-2026!');
  assert.equal(result.requiresMfa,true);assert.ok(result.enrollment);
  assert.equal(await auth.actorFor(result.token),null);
  const otp=new OTPAuth.TOTP({secret:OTPAuth.Secret.fromBase32(result.enrollment!),digits:6,period:30});
  const session=await auth.finishMfa(result.token,otp.generate());
  const actor=await auth.actorFor(session.token);assert.equal(actor?.platform_admin,true);
  platformActor=actor!;
  await assert.rejects(auth.finishMfa(result.token,otp.generate()));
  await auth.logout(session.token);assert.equal(await auth.actorFor(session.token),null);
});
test('janela de login limita a sexta tentativa por conta e origem',async()=>{
  for(let i=0;i<5;i++)await security.rateLimit(['test-login-account','test-origin'],5);
  await assert.rejects(security.rateLimit(['test-login-account','other-origin'],5),(e:unknown)=>(e as {status:number}).status===429);
  await assert.rejects(security.rateLimit(['other-account','test-origin'],5),(e:unknown)=>(e as {status:number}).status===429);
  const refused=await dbModule.transaction({scope:'system'},db=>dbModule.first(db,'SELECT bucket FROM rate_buckets WHERE bucket=$1',[security.digest('other-account')]));
  assert.equal(refused,undefined);
});
test('duas solicitações concorrentes da última vaga confirmam somente uma',async()=>{
  const attempt=(idempotencyKey:string)=>dbModule.transaction({scope:'public',organization:organizationA},db=>domain.createBooking(db,organizationA,unitA,{...input,idempotencyKey},null));
  const results=await Promise.allSettled([attempt('test-booking-key-001'),attempt('test-booking-key-002')]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const successful=results.find(x=>x.status==='fulfilled') as PromiseFulfilledResult<Reservation>;
  const key=results[0].status==='fulfilled'?'test-booking-key-001':'test-booking-key-002';
  const duplicate=await attempt(key);assert.equal(duplicate.id,successful.value.id);
  const otherUnit=await dbModule.transaction({scope:'system'},async db=>(await dbModule.first<{id:string}>(db,"INSERT INTO units(organization_id,slug,name,mode) VALUES ($1,'outra','Outra','capacity') RETURNING id",[organizationA]))!.id);
  await assert.rejects(dbModule.transaction({scope:'public',organization:organizationA},db=>domain.createBooking(db,organizationA,otherUnit,{...input,idempotencyKey:key},null)),/alterada/);
  await assert.rejects(dbModule.transaction({scope:'tenant',organization:organizationA},db=>domain.createBooking(db,organizationA,unitA,{...input,idempotencyKey:key},platformActor.id)),/alterada/);
  await assert.rejects(dbModule.transaction({scope:'tenant',organization:organizationA},db=>domain.archiveReservation(db,organizationA,unitA,duplicate.id,duplicate.version,platformActor.id)));
  const blocked=await dbModule.transaction({scope:'public',organization:organizationA},async db=>domain.available(db,await domain.getOrg(db,organizationA),await domain.getUnit(db,organizationA,unitA),input));
  assert.ok(!blocked.includes('18:00'));
  const changed=await dbModule.transaction({scope:'tenant',organization:organizationA},db=>domain.changeStatus(db,organizationA,duplicate.id,'CANCELLED','11111111-1111-4111-8111-111111111111',duplicate.version));
  assert.equal(changed.status,'CANCELLED');
  const reopened=await dbModule.transaction({scope:'public',organization:organizationA},async db=>domain.available(db,await domain.getOrg(db,organizationA),await domain.getUnit(db,organizationA,unitA),input));
  assert.ok(reopened.includes('18:00'));
  assert.equal(changed.archived_at,null);
  await assert.rejects(dbModule.transaction({scope:'tenant',organization:organizationA},db=>domain.archiveReservation(db,organizationA,unitB,changed.id,changed.version,platformActor.id)));
  await dbModule.transaction({scope:'tenant',organization:organizationA},db=>domain.archiveReservation(db,organizationA,unitA,changed.id,changed.version,platformActor.id));
  const archived=await dbModule.transaction({scope:'tenant',organization:organizationA},db=>domain.reservation(db,organizationA,changed.id));
  assert.equal(archived.status,'CANCELLED');assert.ok(archived.archived_at);
  const visible=await dbModule.transaction({scope:'tenant',organization:organizationA},db=>db.query('SELECT id FROM reservations WHERE id=$1 AND archived_at IS NULL',[changed.id]));
  assert.equal(visible.rows.length,0);
});
test('RLS impede consulta e alteração em outra organização',async()=>{
  await dbModule.transaction({scope:'tenant',organization:organizationA},async db=>{
    assert.equal((await db.query('SELECT id FROM units WHERE organization_id=$1',[organizationB])).rows.length,0);
    assert.equal((await db.query('UPDATE units SET name=$2 WHERE id=$1 RETURNING id',[unitB,'Indevido'])).rows.length,0);
  });
  await assert.rejects(dbModule.transaction({scope:'tenant',organization:organizationA},db=>db.query("INSERT INTO resources(organization_id,unit_id,type,name) VALUES ($1,$2,'table','Indevida')",[organizationB,unitB])));
});
test('requisição fora do intervalo ofertado é rejeitada e dados são validados',async()=>{
  await assert.rejects(dbModule.transaction({scope:'public',organization:organizationB},db=>domain.createBooking(db,organizationB,unitB,{...input,time:'18:07',idempotencyKey:'outside-slot-key-01'},null)));
  assert.throws(()=>domain.bookingSchema.parse({...input,party:-2}));
  assert.throws(()=>domain.dateString.parse('2026-02-30'));
  assert.throws(()=>domain.contactSchema.parse({name:'Teste',email:'',phone:'---'}));
  assert.throws(()=>security.requireOrigin(new Request('http://127.0.0.1:3100',{method:'POST',headers:{origin:'https://evil.example'}})));
  assert.equal(security.cleanCsv('=SUM(A1:A3)'),'"\'=SUM(A1:A3)"');
});

test('hash legado é atualizado e recuperação invalida todos os links anteriores e sessões',async()=>{
  const password='Teste-antigo-forte-2026!',salt=randomBytes(16);
  const oldHash=`scrypt$${salt.toString('base64')}$${scryptSync(password,salt,64,{N:32768,r:8,p:1,maxmem:96*1024*1024}).toString('base64')}`;
  const account=await dbModule.transaction({scope:'system'},async db=>(await dbModule.first<{id:string}>(db,'INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id',['legado@example.invalid','Conta Teste',oldHash]))!);
  const login=await auth.login('legado@example.invalid',password);assert.ok(await auth.actorFor(login.token));
  const upgraded=await dbModule.transaction({scope:'system'},db=>dbModule.first<{password_hash:string}>(db,'SELECT password_hash FROM users WHERE id=$1',[account.id]));
  assert.ok(upgraded?.password_hash.startsWith('scrypt-v2$'));
  const firstToken=security.token(),secondToken=security.token();
  await dbModule.transaction({scope:'system'},async db=>{
    for(const token of [firstToken,secondToken])await db.query("INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '20 minutes')",[security.digest(token),account.id]);
  });
  await auth.resetPassword(firstToken,'Teste-novo-forte-2026!');
  assert.equal(await auth.actorFor(login.token),null);
  await assert.rejects(auth.resetPassword(secondToken,'Teste-outro-forte-2026!'),/expirado/);
  await assert.rejects(auth.login('legado@example.invalid',password));
  const newLogin=await auth.login('legado@example.invalid','Teste-novo-forte-2026!');
  assert.ok(await auth.actorFor(newLogin.token));await auth.logout(newLogin.token);
});

test('limites HTTP protegem entrada de login malformada e MFA por conta entre sessões',async()=>{
  process.env.APP_TRUST_PROXY='1';
  const pendingA=await auth.login('admin@example.invalid','Senha-forte-aleatoria-2026!');
  const pendingB=await auth.login('admin@example.invalid','Senha-forte-aleatoria-2026!');
  const origin='http://127.0.0.1:3100';
  const attempt=(route:string,ip:string,body:string,cookie='')=>http.dispatch(new Request(origin+'/api/auth/'+route,{method:'POST',headers:{origin,'content-type':'application/json','x-real-ip':ip,cookie},body}),['auth',route]);
  try{
    for(let i=0;i<5;i++)assert.equal((await attempt('login','192.0.2.101','{')).status,400);
    assert.equal((await attempt('login','192.0.2.101','{')).status,429);
    for(let i=0;i<5;i++)assert.equal((await attempt('mfa','192.0.2.'+(i+10),JSON.stringify({code:'abc'}),'cr_mfa='+(i%2?pendingA.token:pendingB.token))).status,422);
    assert.equal((await attempt('mfa','192.0.2.200',JSON.stringify({code:'abc'}),'cr_mfa='+pendingA.token)).status,429);
  }finally{delete process.env.APP_TRUST_PROXY;await auth.logout(pendingA.token);await auth.logout(pendingB.token);}
});

test('profissional anterior perde acesso quando um compromisso é atribuído a outro',async()=>{
  const hash=await security.hashPassword('Teste-profissional-2026!');
  const fixture=await dbModule.transaction({scope:'system'},async db=>{
    const unit=(await dbModule.first<{id:string}>(db,"INSERT INTO units(organization_id,slug,name,mode,hours) VALUES ($1,'profissionais','Profissionais','service',$2::jsonb) RETURNING id",[organizationB,JSON.stringify(Array.from({length:7},(_,day)=>({day,start:'18:00',end:'23:00'})))]))!;
    const service=(await dbModule.first<{id:string}>(db,"INSERT INTO services(organization_id,unit_id,name,duration) VALUES ($1,$2,'Serviço',30) RETURNING id",[organizationB,unit.id]))!;
    const people=[];
    for(const letter of ['a','b']){
      const user=(await dbModule.first<{id:string}>(db,'INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id',[`atribuido-${letter}@example.invalid`,letter,hash]))!;
      const member=(await dbModule.first<{id:string}>(db,"INSERT INTO memberships(organization_id,user_id,role) VALUES ($1,$2,'professional') RETURNING id",[organizationB,user.id]))!;
      await db.query('INSERT INTO membership_units(organization_id,membership_id,unit_id) VALUES ($1,$2,$3)',[organizationB,member.id,unit.id]);
      const resource=(await dbModule.first<{id:string}>(db,"INSERT INTO resources(organization_id,unit_id,type,name,user_id) VALUES ($1,$2,'professional',$3,$4) RETURNING id",[organizationB,unit.id,letter,user.id]))!;
      await db.query('INSERT INTO resource_services(organization_id,resource_id,service_id) VALUES ($1,$2,$3)',[organizationB,resource.id,service.id]);
      people.push({userId:user.id,resourceId:resource.id});
    }
    return {unit:unit.id,service:service.id,people};
  });
  const book=await dbModule.transaction({scope:'public',organization:organizationB},db=>domain.createBooking(db,organizationB,fixture.unit,{...input,time:'18:00',party:1,serviceId:fixture.service,resourceId:fixture.people[1].resourceId,idempotencyKey:'professional-reassignment-regression'},null));
  const moved=await dbModule.transaction({scope:'tenant',organization:organizationB},db=>domain.reschedule(db,organizationB,book.id,date,'18:30',book.version,platformActor.id));
  assert.deepEqual(moved.resource_ids,[fixture.people[0].resourceId]);
  const active=await dbModule.transaction({scope:'tenant',organization:organizationB},db=>db.query<{assigned_user_id:string}>('SELECT assigned_user_id FROM allocations WHERE reservation_id=$1 AND current_assignment',[book.id]));
  assert.deepEqual(active.rows.map(row=>row.assigned_user_id),[fixture.people[0].userId]);
  for(const [letter,expected] of [['a',200],['b',403]] as const){
    const authResult=await auth.login(`atribuido-${letter}@example.invalid`,'Teste-profissional-2026!');
    const apiPath=['org',organizationB,'units',fixture.unit,'reservations',book.id];
    const response=await http.dispatch(new Request('http://127.0.0.1:3100/api/'+apiPath.join('/'),{headers:{cookie:'cr_staff='+authResult.token}}),apiPath);
    assert.equal(response.status,expected);await auth.logout(authResult.token);
  }
});

test('fila rejeita unidades desativadas, quantidades fora do limite e ausência de consentimento',async()=>{
  await dbModule.transaction({scope:'system'},async db=>{
    const p=(await dbModule.first<{id:string}>(db,"SELECT id FROM plans WHERE name='Completo'"))!;
    await db.query('INSERT INTO subscriptions(organization_id,plan_id) VALUES ($1,$2)',[organizationB,p.id]);
  });
  const contact={name:'Teste da fila',email:'fila@example.invalid',phone:''};
  const join=(party:number,accepted:boolean)=>dbModule.transaction({scope:'public',organization:organizationB},db=>domain.createWaitlistEntry(db,organizationB,unitB,{contact,party,area:'',accepted},true));
  await assert.rejects(join(3,true),/limites/);
  await assert.rejects(join(2,false),/políticas/);
  await dbModule.transaction({scope:'system'},db=>db.query('UPDATE units SET active=false WHERE id=$1',[unitB]));
  await assert.rejects(join(2,true),/indisponível/);
  await dbModule.transaction({scope:'system'},db=>db.query('UPDATE units SET active=true WHERE id=$1',[unitB]));
  const entry=await join(2,true);assert.ok(entry.id);
});
test('convites e vínculos de profissionais exigem unidade de agendamento de serviços',async()=>{
  await assert.rejects(organizations.inviteMember(platformActor,organizationA,{email:'profissional-invalido@example.invalid',role:'professional',unitId:unitA}),/agendamento de serviços/);
  const serviceUnit=await dbModule.transaction({scope:'system'},async db=>(await dbModule.first<{id:string}>(db,"INSERT INTO units(organization_id,slug,name,mode) VALUES ($1,'servicos','Serviços','service') RETURNING id",[organizationA]))!.id);
  const invite=await organizations.inviteMember(platformActor,organizationA,{email:'profissional@example.invalid',role:'professional',unitId:serviceUnit});
  await organizations.acceptInvite(new URL(invite.link).hash.slice(1),'Profissional Teste','Teste-profissional-2026!');
  const result=await auth.login('profissional@example.invalid','Teste-profissional-2026!');
  const actor=await auth.actorFor(result.token);
  assert.equal(actor?.memberships[0].role,'professional');assert.deepEqual(actor?.memberships[0].unit_ids,[serviceUnit]);
  assert.throws(()=>auth.requireMembership(actor,organizationA,unitA));
  const unit=await dbModule.transaction({scope:'system'},db=>domain.getUnit(db,organizationA,serviceUnit));
  await assert.rejects(organizations.saveUnit(platformActor,organizationA,serviceUnit,{...unit,mode:'capacity',settings:unit.settings}),/Revogue acessos/);
  const pending=await organizations.inviteMember(platformActor,organizationA,{email:'profissional-pendente@example.invalid',role:'professional',unitId:serviceUnit});
  await dbModule.transaction({scope:'system'},db=>db.query("UPDATE units SET mode='capacity' WHERE id=$1",[serviceUnit]));
  await assert.rejects(organizations.acceptInvite(new URL(pending.link).hash.slice(1),'Profissional Teste','Teste-profissional-2026!'),/modalidade/);
  assert.equal((await auth.actorFor(result.token))?.memberships.length,0);
  await auth.logout(result.token);
});
test('modo de demonstração dispensa MFA da empresa, preservando MFA do Super Admin',async()=>{
  const pass='Teste-gerente-forte-2026!';
  const hash=await security.hashPassword(pass);
  await dbModule.transaction({scope:'system'},async db=>{
    const user=(await dbModule.first<{id:string}>(db,'INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id',['gerente@example.invalid','Gerente Teste',hash]))!;
    const member=(await dbModule.first<{id:string}>(db,"INSERT INTO memberships(organization_id,user_id,role) VALUES ($1,$2,'manager') RETURNING id",[organizationA,user.id]))!;
    await db.query('INSERT INTO membership_units(organization_id,membership_id,unit_id) VALUES ($1,$2,$3)',[organizationA,member.id,unitA]);
  });
  const standard=await auth.login('gerente@example.invalid',pass);assert.equal(standard.requiresMfa,true);await auth.logout(standard.token);
  process.env.APP_DEMO_MFA_SUPER_ADMIN_ONLY='1';
  let demoToken:string|undefined;
  try{
    const demo=await auth.login('gerente@example.invalid',pass);assert.equal(demo.requiresMfa,false);demoToken=demo.token;
    assert.equal((await auth.actorFor(demo.token))?.memberships[0]?.role,'manager');
    const platform=await auth.login('admin@example.invalid','Senha-forte-aleatoria-2026!');assert.equal(platform.requiresMfa,true);await auth.logout(platform.token);
  }finally{delete process.env.APP_DEMO_MFA_SUPER_ADMIN_ONLY;}
  assert.equal(await auth.actorFor(demoToken??null),null);await auth.logout(demoToken??null);
});
