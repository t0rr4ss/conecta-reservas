'use client';
import { useEffect,useState } from 'react';
import { ArrowLeft, ShieldCheck, LockKeyhole } from 'lucide-react';
import { api, Button, Field, Form, Notice, Loading } from './ui';

export function AuthScreen({route}:{route:string}){
  const [setup,setSetup]=useState<boolean|null>(null),[stage,setStage]=useState(route==='convite'?'invite':route==='recuperar'?'recover':'login');
  const [email,setEmail]=useState(''),[name,setName]=useState(''),[password,setPassword]=useState(''),[bootstrap,setBootstrap]=useState(''),[code,setCode]=useState(''),[enrollment,setEnrollment]=useState(''),[secret,setSecret]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  useEffect(()=>{
    const fragment=window.location.hash.slice(1);
    if(fragment&&['convite','recuperar'].includes(route)){setSecret(fragment);window.history.replaceState(null,'',window.location.pathname);if(route==='recuperar')setStage('reset');}
    api('auth/setup').then(data=>{setSetup(data.needed);if(data.needed&&route==='acesso')setStage('setup');}).catch(e=>{setError(e.message);setSetup(false);});
  },[route]);
  async function submit(){
    setError('');setMessage('');setBusy(true);
    try{
      if(stage==='setup'){
        await api('auth/setup','POST',{email,name,password,...(bootstrap?{bootstrap}:{})});
        setSetup(false);setStage('login');setMessage('Administrador cadastrado. Entre para configurar a autenticação em duas etapas.');
      }else if(stage==='login'){
        const r=await api('auth/login','POST',{email,password});
        if(r.requiresMfa){setEnrollment(r.enrollment||'');setStage('mfa');setCode('');}
        else await enter();
      }else if(stage==='mfa'){
        await api('auth/mfa','POST',{code});await enter();
      }else if(stage==='invite'){
        const r=await api('auth/invite','POST',{token:secret,name,password});
        setMessage('Convite aceito. Acesse sua conta.');setEmail(r.email);setStage('login');
      }else if(stage==='recover'){
        const r=await api('auth/recover','POST',{email});setMessage(r.message);
      }else if(stage==='reset'){
        await api('auth/reset','POST',{token:secret,password});setStage('login');setMessage('Senha atualizada. Entre novamente.');
      }
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function enter(){const {actor}=await api('auth/session');if(!actor)throw new Error('Não foi possível validar a sessão.');window.location.assign(actor.platform_admin?'/admin':'/painel')}
  const texts:Record<string,[string,string,string]>={setup:['Configure a plataforma','Crie a primeira conta administrativa da Conecta Digital.','Criar administrador'],login:['Entre na sua conta','Acesse o painel com seu e-mail e senha.','Entrar no painel'],mfa:['Verifique sua identidade','Informe o código do seu aplicativo autenticador.','Confirmar acesso'],invite:['Aceite seu convite','Crie a senha ou utilize a conta existente.','Aceitar convite'],recover:['Recupere seu acesso','Informe o e-mail cadastrado para receber instruções.','Solicitar recuperação'],reset:['Crie uma nova senha','Escolha uma senha segura para recuperar o acesso.','Salvar nova senha']};
  const t=texts[stage];
  return <div className="auth-page"><aside className="auth-brand"><div className="brand"><img src="/conecta.svg" width="42" height="42" alt=""/><div><strong>conecta</strong><small>RESERVAS</small></div></div><div><h1>Seu atendimento<br/>em um só lugar.</h1><p>Agenda, mesas, profissionais e reservas da sua empresa.</p></div><footer>Conecta Digital · Plataforma de reservas</footer></aside><main className="auth-main"><div className="auth-box"><div className="brand auth-mobile-brand"><img src="/conecta.svg" width="34" height="34" alt=""/><div><strong>conecta</strong><small>RESERVAS</small></div></div>{setup===null?<Loading/>:<><h1>{t[0]}</h1><p>{t[1]}</p><Notice error={error} message={message}/><Form onSubmit={e=>{e.preventDefault();void submit()}}>
    {['setup','invite'].includes(stage)&&<Field label="Nome completo" value={name} onChange={setName} required/>}
    {['setup','login','recover'].includes(stage)&&<Field label="E-mail" type="email" value={email} onChange={setEmail} required placeholder="seu@email.com"/>}
    {['setup','login','invite','reset'].includes(stage)&&<Field label="Senha" value={password} onChange={setPassword} type="password" required placeholder={stage==='login'?'Digite sua senha':'Mínimo de 12 caracteres'}/>}
    {stage==='setup'&&<><Field label="Chave de implantação (se configurada)" value={bootstrap} onChange={setBootstrap} type="password"/><div className="policy">Configure uma senha longa e um aplicativo autenticador para proteger a conta administrativa.</div></>}
    {stage==='mfa'&&<>{enrollment&&<div className="stack"><div className="inline"><ShieldCheck size={22}/><strong>Configure a autenticação</strong></div><p>Adicione uma conta no Google Authenticator, Microsoft Authenticator ou outro aplicativo TOTP, utilizando a chave abaixo. Use intervalos de 30 segundos.</p><div className="secret">{enrollment}</div></div>}<Field label="Código de seis dígitos" value={code} onChange={v=>setCode(v.replace(/\D/g,'').slice(0,6))} required placeholder="000000"/></>}
    {stage==='login'&&<button type="button" className="text-button" onClick={()=>{setStage('recover');setError('')}}>Esqueci minha senha</button>}
    {stage==='invite'&&!secret&&<Notice error="Abra o link individual fornecido pelo administrador."/>}
    <Button type="submit" busy={busy} className="full" disabled={stage==='invite'&&!secret}>{t[2]}</Button>
    {stage==='setup'&&<a className="text-button" href="/entrar">Já tenho uma conta</a>}
    {stage!=='login'&&stage!=='setup'&&<Button secondary onClick={()=>{setStage('login');setError('')}}><ArrowLeft size={16}/> Voltar ao login</Button>}
  </Form><div className="public-links"><a href="/privacidade">Privacidade</a><a href="/termos">Termos de uso</a></div></>}</div></main></div>;
}
