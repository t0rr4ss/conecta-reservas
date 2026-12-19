import assert from 'node:assert/strict';
import { readFile,mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';
import { Client } from 'pg';

const origin='https://conecta-reservas.pages.dev';
const credentials=(await readFile('.data/public-preview/demo-credentials.txt','utf8')).trim().split(/\r?\n\r?\n/).map(block=>block.split(/\r?\n/));
const reception=credentials.find(([role,email])=>role==='reception'&&email.includes('trattoria-aurora'));
assert.ok(reception,'Conta demonstrativa de recepção ausente');
await mkdir('test-results',{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const customer=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const employee=await browser.newContext({viewport:{width:1440,height:900}});
const request=customer.request;
const post=(context,path,data)=>context.request.post(origin+'/api/'+path,{headers:{origin},data});
let booking;
try{
  const setup=await request.get(origin+'/api/auth/setup');
  assert.equal(setup.status(),200);
  if((await setup.json()).needed){
    const denied=await post(customer,'auth/setup',{name:'Teste de segurança',email:'controle@example.invalid',password:'Teste-' + randomUUID() + '!9a',bootstrap:'invalido'});
    assert.equal(denied.status(),403,'Inicialização sem segredo deve falhar');
  }
  assert.equal((await request.get(origin+'/api/admin/overview')).status(),401);
  const csrf=await request.post(origin+'/api/auth/login',{headers:{origin:'https://example.invalid'},data:{email:'controle@example.invalid',password:'Teste'}});
  assert.equal(csrf.status(),403);
  console.log('OK: administração, chave de inicialização e origem das mutações protegidas.');
  const config=await (await request.get(origin+'/api/public/trattoria-aurora/centro')).json();
  const tomorrow=new Date(config.today+'T00:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+2);
  const date=tomorrow.toISOString().slice(0,10);
  const available=await request.get(`${origin}/api/public/trattoria-aurora/centro/availability?date=${date}&party=2`);
  assert.equal(available.status(),200);
  const slots=(await available.json()).slots;assert.ok(slots.length>0);
  const page=await customer.newPage();
  await page.goto(origin+'/r/trattoria-aurora/centro');
  await page.getByRole('heading',{name:'Reserve sua mesa'}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.screenshot({path:'test-results/cloudflare-reserva-mobile.png',fullPage:true});
  console.log('OK: página pública e disponibilidade PostgreSQL acessíveis no celular.');
  const name='Validação Cloudflare '+randomUUID().slice(0,8);
  const confirmed=await post(customer,'public/trattoria-aurora/centro/reservations',{date,time:slots[0],party:2,area:'',contact:{name,email:'teste-cloudflare@example.invalid',phone:''},notes:'Homologação',accepted:true,idempotencyKey:randomUUID()});
  assert.equal(confirmed.status(),201,'Reserva deve persistir no banco remoto');
  const result=await confirmed.json(); booking=result.reservation;
  const own=await request.get(origin+'/api/customer/reservation');assert.equal(own.status(),200);
  assert.equal((await own.json()).reservation.id,booking.id);
  const cookie=await customer.cookies();assert.ok(cookie.some(c=>c.name==='cr_customer'&&c.httpOnly&&c.secure&&c.sameSite==='Lax'));
  console.log('OK: reserva, sessão individual HTTPS e persistência verificadas.');
  const login=await post(employee,'auth/login',{email:reception[1],password:reception[2]});
  if(!login.ok())throw new Error(`Login demonstrativo recusado com HTTP ${login.status()}.`);
  const employeeSession=await employee.request.get(origin+'/api/auth/session');
  const {actor}=await employeeSession.json();assert.ok(actor&&!actor.platform_admin);
  assert.equal((await employee.request.get(origin+'/api/admin/overview')).status(),403);
  const databaseUrl=new URL(process.env.DATABASE_URL);
  for(const option of ['sslmode','sslcert','sslkey','sslrootcert'])databaseUrl.searchParams.delete(option);
  const database=new Client({connectionString:databaseUrl.toString(),ssl:{rejectUnauthorized:true}});
  let otherId;
  try{
    await database.connect();await database.query('BEGIN');
    await database.query('SET LOCAL ROLE conecta_runtime; SET LOCAL search_path TO conecta, public');
    await database.query("SELECT set_config('conecta.scope','system',true)");
    otherId=(await database.query("SELECT id FROM organizations WHERE slug='vertice'")).rows[0].id;
    await database.query('ROLLBACK');
  }finally{await database.end()}
  assert.equal((await employee.request.get(origin+'/api/org/'+otherId)).status(),403);
  const staffPage=await employee.newPage();await staffPage.goto(origin+'/painel');
  await staffPage.getByRole('heading',{name:'Olá, Recepção'}).waitFor();
  await staffPage.getByLabel('Data',{exact:true}).fill(date);
  await staffPage.getByText(name,{exact:true}).waitFor();
  await staffPage.screenshot({path:'test-results/cloudflare-operacao.png',fullPage:true});
  console.log('OK: recepção autenticada visualiza a reserva e não acessa outra empresa.');
  const cancel=await post(customer,'customer/reservation/cancel',{version:booking.version});
  assert.equal(cancel.status(),200);booking=undefined;
  console.log('OK: cancelamento da reserva de teste concluído.');
}finally{
  if(booking)await post(customer,'customer/reservation/cancel',{version:booking.version}).catch(()=>{});
  await browser.close();
}
