import { useEffect,useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConectaRoutes } from '../components/routes';
import { api,Loading,Notice,type Entity } from '../components/ui';

function BrowserApp(){
  const pathname=window.location.pathname;
  const [root]=pathname.split('/').filter(Boolean);
  const isPrivate=root==='admin'||root==='painel';
  const [actor,setActor]=useState<Entity|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!isPrivate)return;
    api('auth/session').then(({actor})=>{
      if(!actor){window.location.replace('/acesso');return;}
      if(root==='admin'&&!actor.platform_admin){window.location.replace('/painel');return;}
      setActor(actor);
    }).catch(e=>setError(e.message));
  },[root,isPrivate]);
  if(isPrivate&&!actor)return <main className="auth-main">{error?<Notice error={error}/>:<Loading/>}</main>;
  return <ConectaRoutes pathname={pathname} initialActor={actor}/>;
}
createRoot(document.getElementById('root')!).render(<BrowserApp/>);
