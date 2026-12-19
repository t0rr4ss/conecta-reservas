import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { chromium } from '@playwright/test';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';

const origin='http://127.0.0.1:3101';
const directory=path.resolve('.data','smoke-'+randomUUID());
const artifacts=path.resolve('test-results');
await mkdir(directory,{recursive:true});
await mkdir(artifacts,{recursive:true});
const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3101'],{
  env:{...process.env,APP_DATA_DIR:directory,APP_ORIGIN:origin,ALLOW_LOCAL_DB:'1',NEXT_TELEMETRY_DISABLED:'1',DATABASE_URL:''},stdio:['ignore','pipe','pipe']
});
let serverLog='';
child.stdout.on('data',data=>serverLog+=String(data));
child.stderr.on('data',data=>serverLog+=String(data));
let browser;
const password='Local-test-'+randomUUID()+'!9a';
function check(condition,description){assert.ok(condition,description);console.log('OK:',description)}
async function waitServer(){
  for(let i=0;i<60;i++){
    if(child.exitCode!==null)throw new Error('Servidor finalizou: '+serverLog.slice(-1000));
    try{const r=await fetch(origin+'/api/auth/setup',{signal:AbortSignal.timeout(3000)});if(r.ok)return}catch{}
    await new Promise(resolve=>setTimeout(resolve,800));
  }
  throw new Error('Servidor não ficou disponível: '+serverLog.slice(-1000));
}
async function post(context,endpoint,body){const r=await context.request.post(origin+'/api/'+endpoint,{data:body,headers:{origin}});return r}
try{
  await waitServer();
  browser=await chromium.launch({channel:'chrome',headless:true});
  const administrator=await browser.newContext({viewport:{width:1440,height:1000}});
  const page=await administrator.newPage();
  page.on('pageerror',error=>console.log('Erro de página:',error.message));
  const anonymous=await browser.newContext();
  check((await anonymous.request.get(origin+'/api/admin/overview')).status()===401,'API do Super Admin recusa visitante');
  check((await anonymous.request.post(origin+'/api/auth/login',{headers:{origin:'https://origem-invalida.example'},data:{email:'x@example.invalid',password:'password'}})).status()===403,'POST de origem externa é recusado');
  check((await anonymous.request.get(origin+'/api/customer/reservation')).status()===401,'Reserva individual recusa sessão ausente');
  await page.goto(origin+'/acesso');
  await page.getByRole('heading',{name:'Configure a plataforma'}).waitFor();
  await page.getByLabel('Nome completo').fill('Administrador de teste');
  await page.getByLabel('E-mail').fill('admin-smoke@example.invalid');
  await page.getByLabel('Senha',{exact:false}).first().fill(password);
  await page.getByRole('button',{name:'Criar administrador'}).click();
  await page.getByRole('heading',{name:'Entre na sua conta'}).waitFor();
  await page.getByRole('button',{name:'Entrar no painel'}).click();
  await page.getByRole('heading',{name:'Verifique sua identidade'}).waitFor();
  const secret=(await page.locator('.secret').innerText()).trim();
  const otp=new OTPAuth.TOTP({secret:OTPAuth.Secret.fromBase32(secret),digits:6,period:30});
  await page.getByLabel('Código de seis dígitos').fill(otp.generate());
  await page.getByRole('button',{name:'Confirmar acesso'}).click();
  await page.waitForURL('**/admin',{timeout:20000});
  await page.getByRole('heading',{name:'Visão geral'}).waitFor();
  check(true,'Super Admin criado e autenticado com MFA pelo navegador');
  const hdr=await administrator.request.get(origin+'/api/admin/overview');
  const securityHeaders=hdr.headers();
  check(['content-security-policy','x-frame-options','x-content-type-options','referrer-policy','permissions-policy'].every(key=>Boolean(securityHeaders[key])),'Cabeçalhos de segurança presentes na resposta administrativa');
  check(securityHeaders['cache-control']==='no-store','Resposta administrativa não é armazenada em cache');

  const initial=await (await administrator.request.get(origin+'/api/admin/overview')).json();
  const complete=initial.plans.find(p=>p.name==='Completo');
  await page.getByRole('button',{name:'Nova empresa'}).click();
  await page.getByLabel('Nome comercial').pressSequentially('Restaurante de Teste');
  check(await page.getByLabel('Identificador público').inputValue()==='restaurante-de-teste','Identificador acompanha a digitação do nome');
  await page.getByLabel('Identificador público').fill('restaurante-teste');
  await page.getByLabel('Razão social').fill('Restaurante Teste');
  await page.getByLabel('Endereço',{exact:true}).fill('Endereço ilustrativo');
  await page.getByLabel('Modalidade').selectOption('capacity');
  await page.getByLabel('Plano').selectOption(complete.id);
  const responsePromise=page.waitForResponse(r=>r.url()===origin+'/api/admin/organizations'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Cadastrar e configurar'}).click();
  const newCompany=await responsePromise;
  check(newCompany.status()===201,'Cadastro autorizado de empresa e unidade');
  const created=await newCompany.json();
  const org=created.organization.id,unit=created.unit.id;
  const picture=(await QRCode.toBuffer('Teste',{width:128})).toString('base64');
  const asset=await post(administrator,'org/'+org+'/asset',{kind:'logo',data:picture});
  check(asset.status()===201,'Imagem PNG válida é reprocessada pelo servidor');
  check((await post(administrator,'org/'+org+'/asset',{kind:'logo',data:Buffer.from('<svg></svg>').toString('base64')})).status()===400,'Arquivo SVG é recusado no upload de imagem');
  check((await post(administrator,'org/'+org+'/asset',{kind:'logo',data:picture.slice(0,32)})).status()===400,'Imagem corrompida é recusada');
  const invitation=await post(administrator,'org/'+org+'/invitations',{email:'owner-smoke@example.invalid',role:'owner',unitId:null});
  check(invitation.status()===201,'Convite individual de proprietário');
  const invite=await invitation.json();
  const ownerContext=await browser.newContext();
  const ownerPage=await ownerContext.newPage();
  await ownerPage.goto(invite.link);
  await ownerPage.getByRole('heading',{name:'Aceite seu convite'}).waitFor();
  await ownerPage.getByLabel('Nome completo').fill('Proprietária Teste');
  await ownerPage.getByLabel('Senha').fill(password);
  await ownerPage.getByRole('button',{name:'Aceitar convite'}).click();
  await ownerPage.getByText('Convite aceito. Acesse sua conta.').waitFor();
  const publish=await administrator.request.patch(origin+'/api/org/'+org,{headers:{origin},data:{status:'ACTIVE'}});
  check(publish.ok(),'Empresa é publicada após aceite do proprietário');
  const qrcode=await administrator.request.get(origin+'/api/org/'+org+'/units/'+unit+'/qr');
  check(qrcode.ok()&&qrcode.headers()['content-type']==='image/png','QR Code gerado para a empresa publicada');
  const config=await (await anonymous.request.get(origin+'/api/public/restaurante-teste/centro')).json();
  const next=new Date(config.today+'T00:00:00Z');next.setUTCDate(next.getUTCDate()+2);
  while(!config.unit.hours.some(h=>h.day===next.getUTCDay()))next.setUTCDate(next.getUTCDate()+1);
  const date=next.toISOString().slice(0,10);
  const publicContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const publicPage=await publicContext.newPage();
  await publicPage.goto(origin+'/r/restaurante-teste/centro');
  await publicPage.getByRole('heading',{name:'Reserve sua mesa'}).waitFor();
  const dayName=new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
  if(date.slice(0,7)!==config.today.slice(0,7))await publicPage.getByRole('button',{name:'Próximo mês'}).click();
  await publicPage.getByRole('button',{name:dayName,exact:true}).click();
  await publicPage.getByRole('button',{name:'18:00',exact:true}).waitFor();
  await publicPage.getByRole('button',{name:'18:00',exact:true}).click();
  await publicPage.screenshot({path:path.join(artifacts,'reserva-mobile.png'),fullPage:true});
  await publicPage.getByRole('button',{name:'Continuar'}).click();
  await publicPage.getByLabel('Nome completo').fill('Cliente de Teste');
  await publicPage.getByLabel('E-mail').fill('cliente-smoke@example.invalid');
  await publicPage.getByRole('button',{name:'Continuar'}).click();
  await publicPage.getByRole('checkbox').check();
  await publicPage.getByRole('button',{name:'Confirmar reserva'}).click();
  await publicPage.getByRole('heading',{name:'Sua reserva está confirmada!'}).waitFor();
  check(true,'Reserva móvel persistida e confirmada pelo fluxo completo');
  await publicPage.getByRole('link',{name:'Gerenciar meu compromisso'}).click();
  await publicPage.getByRole('heading',{name:'Meu compromisso'}).waitFor();
  await publicPage.getByText('Cliente de Teste',{exact:false}).waitFor();
  check(true,'Titular consulta a própria reserva via sessão individual');
  const customerData=await (await publicContext.request.get(origin+'/api/customer/reservation')).json();
  const invitation2=await (await post(administrator,'org/'+org+'/invitations',{email:'recepcao-smoke@example.invalid',role:'reception',unitId:unit})).json();
  const employee=await browser.newContext({viewport:{width:1440,height:1000}});
  const accepted=await post(employee,'auth/invite',{token:new URL(invitation2.link).hash.slice(1),name:'Recepcionista Teste',password});
  check(accepted.ok(),'Funcionário aceita convite persistente');
  const login=await post(employee,'auth/login',{email:'recepcao-smoke@example.invalid',password});
  check(login.ok(),'Funcionário autenticado sem privilégio de plataforma');
  check((await employee.request.get(origin+'/api/admin/overview')).status()===403,'Funcionário não acessa administração global');
  const employeePage=await employee.newPage();
  await employeePage.goto(origin+'/painel');
  await employeePage.getByRole('heading',{name:'Olá, Recepcionista'}).waitFor();
  await employeePage.getByLabel('Data',{exact:true}).fill(date);
  await employeePage.getByText('Cliente de Teste',{exact:true}).waitFor();
  await employeePage.screenshot({path:path.join(artifacts,'painel-operacional.png'),fullPage:true});
  check(true,'Recepção enxerga a reserva registrada na unidade');
  const second=(await post(administrator,'admin/organizations',{name:'Outra Empresa',slug:'outra-empresa',legalName:'',segment:'Restaurante',email:'',phone:'',unitName:'Centro',unitSlug:'centro',address:'',mode:'capacity',planId:complete.id})).json();
  const other=await second;
  check((await employee.request.get(origin+'/api/org/'+other.organization.id)).status()===403,'Acesso direto à outra empresa é recusado');
  const canceled=await post(publicContext,'customer/reservation/cancel',{version:customerData.reservation.version});
  check(canceled.ok(),'Cancelamento autenticado pelo cliente');
  const after=await (await administrator.request.get(origin+'/api/admin/overview')).json();
  check(after.organizations.length===2,'Dados persistidos e agregados no Super Admin');
  await page.getByRole('button',{name:'Visão geral',exact:true}).click();
  await page.getByText('Outra Empresa',{exact:true}).first().waitFor();
  await page.screenshot({path:path.join(artifacts,'super-admin.png'),fullPage:true});
  console.log('Teste navegador concluído.');
}catch(error){console.error(error.message);if(browser){for(const context of browser.contexts()){for(const page of context.pages()){if(!page.isClosed())await page.screenshot({path:path.join(artifacts,'falha-'+randomUUID()+'.png'),fullPage:true}).catch(()=>{});}}}process.exitCode=1;}
finally{
  await browser?.close();
  child.kill();
  await new Promise(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',resolve);setTimeout(resolve,3000).unref();});
  const root=path.resolve('.data');
  if(directory.startsWith(root+path.sep)&&path.basename(directory).startsWith('smoke-'))await rm(directory,{recursive:true,force:true}).catch(()=>{});
}
