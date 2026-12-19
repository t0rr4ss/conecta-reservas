import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { actorFor, STAFF_COOKIE } from '@/server/auth';
import { ConectaApp } from '@/components/app';

export const dynamic='force-dynamic';
export default async function Page({params}:{params:Promise<{route?:string[]}>}){
  const route=(await params).route||[];
  const first=route[0];
  if(!first)redirect('/acesso');
  if(first==='admin'||first==='painel'){
    const store=await cookies();
    const actor=await actorFor(store.get(STAFF_COOKIE)?.value||null);
    if(!actor)redirect('/acesso');
    if(first==='admin'&&!actor.platform_admin)redirect('/painel');
    if(first==='painel'&&route[1]&&!actor.memberships.some(m=>m.organization_id===route[1]))redirect('/painel');
    return <ConectaApp initialActor={actor}/>;
  }
  return <ConectaApp initialActor={null}/>;
}
