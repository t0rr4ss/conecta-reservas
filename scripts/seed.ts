import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { transaction, first, dataDir, closeDatabase } from '../src/server/db';
import { hashPassword } from '../src/server/security';
import { createBooking, localToday } from '../src/server/domain';

async function main(){
  if(process.env.DATABASE_URL&&process.env.ALLOW_DEMO_SEED!=='1')throw new Error('A seed em um banco remoto de demonstração exige ALLOW_DEMO_SEED=1.');
  const accounts:{email:string;password:string;role:string}[]=[];
  const demo=await transaction({scope:'system'},async db=>{
    if(await first(db,"SELECT id FROM organizations WHERE slug='trattoria-aurora'"))return false;
    const plan=(await first<{id:string}>(db,"SELECT id FROM plans WHERE name='Completo'"))!;
    for(const item of [
      {slug:'trattoria-aurora',name:'Trattoria Aurora',segment:'Restaurante',mode:'table',brand:{primary:'#87442E',background:'#F6F0E8',headline:'Sua mesa, seu momento.',description:'Restaurante de demonstração',logoId:null,coverId:null}},
      {slug:'vertice',name:'Vértice Barbearia',segment:'Barbearia',mode:'service',brand:{primary:'#17372C',background:'#E9EEE9',headline:'Seu próximo horário.',description:'Barbearia de demonstração',logoId:null,coverId:null}}
    ]){
      const org=(await first<{id:string}>(db,"INSERT INTO organizations(slug,name,segment,status,brand,published_brand,settings) VALUES ($1,$2,$3,'ACTIVE',$4::jsonb,$4::jsonb,$5::jsonb) RETURNING id",[item.slug,item.name,item.segment,JSON.stringify(item.brand),JSON.stringify({minLead:0,waitlist:true,capacity:48,duration:90,step:30,maxDays:90,maxParty:12})]))!;
      const hours=Array.from({length:7},(_,day)=>({day,start:item.mode==='table'?'18:00':'09:00',end:item.mode==='table'?'23:00':'18:00'}));
      const unit=(await first<{id:string}>(db,"INSERT INTO units(organization_id,slug,name,address,mode,hours) VALUES ($1,'centro','Centro','Unidade demonstrativa',$2,$3::jsonb) RETURNING id",[org.id,item.mode,JSON.stringify(hours)]))!;
      await db.query("INSERT INTO subscriptions(organization_id,plan_id,status) VALUES ($1,$2,'ACTIVE')",[org.id,plan.id]);
      let receptionistId='';
      for(const role of ['owner','reception']){
        const email=(role==='owner'?'gestor':'recepcao')+'@'+item.slug+'.demo',password=randomBytes(18).toString('base64url')+'!9a';
        const u=(await first<{id:string}>(db,'INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id',[email,role==='owner'?'Marina Costa':'Recepção '+item.name,await hashPassword(password)]))!;
        const member=(await first<{id:string}>(db,'INSERT INTO memberships(organization_id,user_id,role) VALUES ($1,$2,$3) RETURNING id',[org.id,u.id,role]))!;
        if(role==='reception'){receptionistId=u.id;await db.query('INSERT INTO membership_units(organization_id,membership_id,unit_id) VALUES ($1,$2,$3)',[org.id,member.id,unit.id]);}
        accounts.push({email,password,role});
      }
      const serviceIds:string[]=[];
      if(item.mode==='table'){
        for(let i=0;i<12;i++)await db.query("INSERT INTO resources(organization_id,unit_id,type,name,area,capacity,x,y,shape) VALUES ($1,$2,'table',$3,$4,$5,$6,$7,$8)",[org.id,unit.id,'M'+String(i+1).padStart(2,'0'),i<8?'Salão principal':'Varanda',i%3===0?2:4,60+(i%4)*235,120+Math.floor(i/4)*250,i%3===0?'round':'rectangle']);
      }else{
        for(const [name,duration,price] of [['Corte masculino',45,4500],['Barba completa',30,3000],['Corte e barba',60,6500]] as const){const service=(await first<{id:string}>(db,'INSERT INTO services(organization_id,unit_id,name,duration,price_cents) VALUES ($1,$2,$3,$4,$5) RETURNING id',[org.id,unit.id,name,duration,price]))!;serviceIds.push(service.id)}
        for(const name of ['Rafael Costa','João Victor','Bruno Martins']){const r=(await first<{id:string}>(db,"INSERT INTO resources(organization_id,unit_id,type,name,area) VALUES ($1,$2,'professional',$3,'Barbearia') RETURNING id",[org.id,unit.id,name]))!;for(const serviceId of serviceIds)await db.query('INSERT INTO resource_services(organization_id,resource_id,service_id) VALUES ($1,$2,$3)',[org.id,r.id,serviceId]);}
      }
      const d=new Date(localToday('America/Sao_Paulo')+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);const date=d.toISOString().slice(0,10);
      for(let i=0;i<3;i++)await createBooking(db,org.id,unit.id,{date,time:item.mode==='table'?['18:00','19:00','20:00'][i]:['09:00','10:00','11:00'][i],party:item.mode==='table'?2+i:1,area:item.mode==='table'?'Salão principal':'',...(item.mode==='service'?{serviceId:serviceIds[i]}:{}),contact:{name:['Camila Ribeiro','Lucas Mendes','Ana Beatriz'][i],email:'cliente'+i+'@exemplo.invalid',phone:''},source:'reception',notes:'Demonstração',idempotencyKey:'seed-'+item.slug+'-'+i},receptionistId);
    }
    return true;
  });
  if(demo){
    await writeFile(path.join(dataDir,'demo-credentials.txt'),accounts.map(a=>a.role+'\n'+a.email+'\n'+a.password).join('\n\n'),{mode:0o600});
    console.log('Empresas demonstrativas criadas. Credenciais em '+path.join(dataDir,'demo-credentials.txt')+'.');
  }else console.log('Empresas demonstrativas já cadastradas.');
}
main().then(closeDatabase).catch(error=>{console.error(error.message);process.exitCode=1;});
