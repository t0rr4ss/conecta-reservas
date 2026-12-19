import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request } from '@playwright/test';
import { Client } from 'pg';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';

const origin='https://conecta-reservas.pages.dev';
const email='cloudflare-teste-'+randomUUID()+'@example.invalid';
const password='Teste-'+randomUUID()+'!9a';
const context=await request.newContext({baseURL:origin,extraHTTPHeaders:{origin}});
const post=(path,data)=>context.post('/api/'+path,{data});
let asset;
let organization;
try{
  const setup=await context.get('/api/auth/setup');
  if(!(await setup.json()).needed){console.log('Inicialização já realizada pelo responsável; teste de criação não executado.');}
  else{
    assert.equal((await post('auth/setup',{email,name:'Administrador temporário de homologação',password,bootstrap:process.env.BOOTSTRAP_TOKEN})).status(),201);
    const login=await post('auth/login',{email,password});assert.equal(login.status(),200);
    const mfa=await login.json();assert.equal(mfa.requiresMfa,true);assert.ok(mfa.enrollment);
    assert.equal((await context.get('/api/admin/overview')).status(),401);
    const otp=new OTPAuth.TOTP({secret:OTPAuth.Secret.fromBase32(mfa.enrollment),digits:6,period:30});
    assert.equal((await post('auth/mfa',{code:otp.generate()})).status(),200);
    const admin=await context.get('/api/admin/overview');assert.equal(admin.status(),200);
    const list=await admin.json();assert.equal(list.organizations.length,2);organization=list.organizations[0].id;
    assert.ok((await context.storageState()).cookies.some(c=>c.name==='cr_staff'&&c.secure&&c.httpOnly&&c.sameSite==='Lax'));
    console.log('OK: Super Admin inicializado com segredo, MFA e cookie HTTPS funcional.');
    const png=await QRCode.toBuffer('Teste de imagem Cloudflare',{width:128});
    const upload=await post('org/'+organization+'/asset',{kind:'logo',data:png.toString('base64')});
    assert.equal(upload.status(),201);asset=(await upload.json()).id;
    assert.equal((await post('org/'+organization+'/asset',{kind:'logo',data:Buffer.from('<svg/>').toString('base64')})).status(),400);
    console.log('OK: Cloudflare Images decodifica e reprocessa o PNG, e o SVG é recusado.');
    assert.equal((await post('auth/logout',{})).status(),200);
    assert.equal((await context.get('/api/admin/overview')).status(),401);
    console.log('OK: logout revoga a sessão administrativa.');
  }
}finally{
  const url=new URL(process.env.DATABASE_URL);
  for(const option of ['sslmode','sslcert','sslkey','sslrootcert'])url.searchParams.delete(option);
  const db=new Client({connectionString:url.toString(),ssl:{rejectUnauthorized:true}});
  try{
    await db.connect();await db.query('BEGIN');
    await db.query('SET LOCAL ROLE conecta_runtime; SET LOCAL search_path TO conecta, public;');
    await db.query("SELECT set_config('conecta.scope','system',true)");
    await db.query('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email=$1)',[email]);
    await db.query('UPDATE users SET active=false WHERE email=$1 AND platform_admin',[email]);
    if(asset&&organization)await db.query('DELETE FROM assets WHERE id=$1 AND organization_id=$2',[asset,organization]);
    await db.query('COMMIT');
  }catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}
  finally{await db.end();await context.dispose();}
  console.log('Conta temporária desativada e sessão removida.');
}
