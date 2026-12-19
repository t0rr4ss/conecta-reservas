'use client';
import { AuthScreen } from './auth-ui';
import { Admin } from './admin';
import { Operator } from './operator';
import { PublicBooking,CustomerManage,Legal } from './public';
import { type Entity } from './ui';

export function ConectaRoutes({pathname,initialActor}:{pathname:string;initialActor:Entity|null}){
  const [root,org,unit,view]=pathname.split('/').filter(Boolean);
  if(root==='admin'&&initialActor)return <Admin actor={initialActor}/>;
  if(root==='painel'&&initialActor)return <Operator actor={initialActor}/>;
  if(root==='r'&&org)return <PublicBooking orgSlug={org} unitSlug={unit} view={view||'reservation'}/>;
  if(root==='acompanhar')return <CustomerManage/>;
  if(root==='privacidade'||root==='termos')return <Legal type={root}/>;
  return <AuthScreen route={root||'acesso'}/>;
}
