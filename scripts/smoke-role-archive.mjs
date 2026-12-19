import assert from 'node:assert/strict';
import { readFile,mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';

const origin='https://conecta-reservas.pages.dev';
const credentials=await readFile('.data/cloudflare-preview/trattoria-centro-todos-os-perfis.txt','utf8');
const accounts=new Map([...credentials.matchAll(/E-mail: ([^\r\n]+)\r?\nSenha: ([^\r\n]+)/g)].map(([,email,password])=>[email,password]));
await mkdir('test-results',{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const owner=await browser.newContext({viewport:{width:1440,height:1000}});
const manager=await browser.newContext();
const staff=await browser.newContext({viewport:{width:1440,height:1000}});
const former=await browser.newContext();
const customer=await browser.newContext();
const post=(ctx,path,data)=>ctx.request.post(origin+'/api/'+path,{headers:{origin},data});
async function login(ctx,email){
  const password=accounts.get(email);assert.ok(password);
  const response=await post(ctx,'auth/login',{email,password});
  assert.equal(response.status(),200);
  const data=await response.json();assert.equal(data.requiresMfa,false);
  return (await (await ctx.request.get(origin+'/api/auth/session')).json()).actor;
}
let created;
let staffBase;
try{
  const proprietor=await login(owner,'proprietario.trattoria@demo.invalid');
  assert.equal(proprietor.memberships[0].role,'owner');assert.equal(proprietor.platform_admin,false);
  const managerActor=await login(manager,'gerente.trattoria@demo.invalid');
  assert.equal(managerActor.memberships[0].role,'manager');
  const receipt=await login(staff,'trattoria.centro@demo.invalid');
  assert.equal(receipt.memberships[0].role,'reception');
  const membership=receipt.memberships[0];
  staffBase=`org/${membership.organization_id}/units/${membership.unit_ids[0]}`;
  const rejected=await post(owner,`org/${membership.organization_id}/invitations`,{email:'profissional-bloqueado-'+randomUUID()+'@example.invalid',role:'professional',unitId:membership.unit_ids[0]});
  assert.equal(rejected.status(),400);
  const ownerPage=await owner.newPage();await ownerPage.goto(origin+'/painel');
  await ownerPage.getByRole('heading',{name:'Olá, Proprietário'}).waitFor();
  await ownerPage.getByRole('button',{name:'Equipe',exact:true}).click();
  await ownerPage.getByRole('button',{name:'Convidar funcionário'}).click();
  const roles=await ownerPage.getByLabel('Função').locator('option').allTextContents();
  assert.ok(roles.includes('Recepcionista'));assert.ok(!roles.includes('Profissional'));
  console.log('OK: proprietário e gerente entram sem MFA e cargo Profissional não aparece para restaurante; API recusa convite direto.');
  const professionalEmail='profissional.trattoria@demo.invalid';
  if(accounts.has(professionalEmail)){
    const denied=await post(former,'auth/login',{email:professionalEmail,password:accounts.get(professionalEmail)});
    assert.equal(denied.status(),401);
    console.log('OK: conta profissional removida da Trattoria já não autentica.');
  }

  const config=await (await customer.request.get(origin+'/api/public/trattoria-aurora/centro')).json();
  const day=new Date(config.today+'T00:00:00Z');day.setUTCDate(day.getUTCDate()+3);
  const date=day.toISOString().slice(0,10);
  const slots=(await (await customer.request.get(`${origin}/api/public/trattoria-aurora/centro/availability?date=${date}&party=2`)).json()).slots;
  assert.ok(slots.length);
  const name='Teste retirada '+randomUUID().slice(0,8);
  const booking=await post(customer,'public/trattoria-aurora/centro/reservations',{date,time:slots[0],party:2,area:'',contact:{name,email:'retirada-teste@example.invalid',phone:''},notes:'Homologação',accepted:true,idempotencyKey:randomUUID()});
  assert.equal(booking.status(),201);created=(await booking.json()).reservation;
  assert.equal((await post(staff,`${staffBase}/reservations/${created.id}/archive`,{version:created.version})).status(),409);

  const page=await staff.newPage();await page.goto(origin+'/painel');
  await page.getByRole('heading',{name:'Olá, Trattoria'}).waitFor();
  await page.getByRole('button',{name:'Agenda',exact:true}).click();
  await page.getByLabel('Dia',{exact:true}).fill(date);
  const row=page.getByRole('row').filter({hasText:name});
  await row.getByRole('button',{name:'Abrir'}).click();
  await page.getByRole('button',{name:'Cancelar reserva'}).click();
  await row.getByText('Cancelada',{exact:true}).waitFor();
  await row.getByRole('button',{name:'Retirar da lista'}).waitFor();
  await page.screenshot({path:'test-results/reserva-cancelada-na-lista.png',fullPage:true});
  page.once('dialog',dialog=>dialog.accept());
  await row.getByRole('button',{name:'Retirar da lista'}).click();
  await row.waitFor({state:'hidden'});
  await page.getByText('Reserva retirada da lista.',{exact:true}).waitFor();
  await page.screenshot({path:'test-results/reserva-retirada-da-lista.png',fullPage:true});

  const detail=await staff.request.get(origin+'/api/'+staffBase+'/reservations/'+created.id);
  assert.equal(detail.status(),200);
  const retained=(await detail.json()).reservation;
  assert.equal(retained.status,'CANCELLED');assert.ok(retained.archived_at);
  const own=await customer.request.get(origin+'/api/customer/reservation');
  assert.equal((await own.json()).reservation.status,'CANCELLED');
  created=undefined;
  console.log('OK: reserva continua na agenda quando cancelada, sai somente pelo botão e histórico permanece disponível.');
}finally{
  if(created&&staffBase){
    const result=await staff.request.get(origin+'/api/'+staffBase+'/reservations/'+created.id).catch(()=>null);
    if(result?.ok()){
      const r=(await result.json()).reservation;
      if(r.status!=='CANCELLED')await post(customer,'customer/reservation/cancel',{version:r.version}).catch(()=>{});
      const fresh=await staff.request.get(origin+'/api/'+staffBase+'/reservations/'+created.id).catch(()=>null);
      if(fresh?.ok()){const item=(await fresh.json()).reservation;if(item.status==='CANCELLED'&&!item.archived_at)await post(staff,staffBase+'/reservations/'+created.id+'/archive',{version:item.version}).catch(()=>{});}
    }
  }
  for(const ctx of [owner,manager,staff,former])await post(ctx,'auth/logout',{}).catch(()=>{});
  await browser.close();
}
