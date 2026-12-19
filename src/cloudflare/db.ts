import { Client,neonConfig } from '@neondatabase/serverless';
import type { Database,Row } from '../server/db';

type Scope='system'|'auth'|'platform'|'tenant'|'public'|'customer'|'discovery';
type Context={scope:Scope;organization?:string};
export const dataDir='.data';
neonConfig.useSecureWebSocket=true;

export async function transaction<T>(context:Context,run:(db:Database)=>Promise<T>):Promise<T>{
  const url=process.env.DATABASE_URL;
  if(!url)throw new Error('DATABASE_URL ausente.');
  const client=new Client({connectionString:url,connectionTimeoutMillis:8000});
  try{
    await client.connect();
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE conecta_runtime; SET LOCAL search_path TO conecta, public;');
    await client.query("SELECT set_config('conecta.scope',$1,true),set_config('conecta.organization',$2,true)",[context.scope,context.organization||'']);
    const result=await run({query:async <R=Row>(sql:string,params:unknown[]=[])=>({rows:(await client.query(sql,params)).rows as R[]})});
    await client.query('COMMIT');
    return result;
  }catch(error){
    try{await client.query('ROLLBACK');}catch{}
    throw error;
  }finally{
    await client.end().catch(()=>{});
  }
}
export async function first<T>(db:Database,sql:string,params:unknown[]=[]):Promise<T|undefined>{return (await db.query<T>(sql,params)).rows[0];}
export async function audit(db:Database,organization:string|null,actor:string|null,action:string,object='',data:unknown={}){
  await db.query('INSERT INTO audit_logs(organization_id,actor_id,action,object_id,data) VALUES ($1,$2,$3,$4,$5::jsonb)',[organization,actor,action,object,JSON.stringify(data)]);
}
