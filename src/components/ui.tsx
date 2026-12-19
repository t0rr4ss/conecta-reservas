'use client';
import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { Check, ChevronRight, LoaderCircle, X, AlertCircle, ChevronDown, Search, Menu, LogOut, Bell, Plus } from 'lucide-react';

export type Entity=Record<string, any>;
export async function api<T=any>(path:string,method='GET',payload?:unknown):Promise<T>{
  const response=await fetch('/api/'+path,{method,credentials:'same-origin',cache:'no-store',...(payload!==undefined?{headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||'Não foi possível concluir a solicitação.');
  return data as T;
}
export const brl=(cents:unknown)=>Number(cents||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
export const money=(cents:unknown)=>brl(Number(cents||0)/100);
export const statusLabels:Record<string,string>={ACTIVE:'Ativa',DRAFT:'Em implantação',SUSPENDED:'Suspensa',ARCHIVED:'Arquivada',TRIAL:'Teste',PENDING:'Pendente',CONFIRMED:'Confirmada',ARRIVED:'Chegou',IN_PROGRESS:'Em atendimento',COMPLETED:'Concluída',CANCELLED:'Cancelada',NO_SHOW:'Faltou',EXPIRED:'Expirada',WAITING:'Aguardando',CALLED:'Chamado',ATTENDED:'Atendido',LEFT:'Desistiu',SENT:'Enviada',QUEUED:'Na fila',UNCONFIGURED:'Canal pendente',FAILED:'Falhou',ACCEPTED:'Aceito',REVOKED:'Revogado',ENDED:'Encerrada'};
export const roleLabels:Record<string,string>={owner:'Proprietário',manager:'Gerente',reception:'Recepcionista',professional:'Profissional'};
export const modeLabels:Record<string,string>={table:'Restaurante por mesas',capacity:'Reserva por capacidade',service:'Agendamento de serviços'};
export function Badge({status}:{status:string}){
  const tone=['ACTIVE','CONFIRMED','COMPLETED','ATTENDED','SENT','ACCEPTED'].includes(status)?'green':['PENDING','DRAFT','TRIAL','ARRIVED','WAITING','CALLED','QUEUED','UNCONFIGURED'].includes(status)?'amber':['CANCELLED','NO_SHOW','SUSPENDED','FAILED','EXPIRED','REVOKED'].includes(status)?'red':status==='IN_PROGRESS'?'blue':'gray';
  return <span className={'badge '+tone}><i/>{statusLabels[status]||status}</span>;
}
export function Button({children,onClick,secondary=false,danger=false,type='button',busy=false,disabled=false,className=''}:{children:ReactNode;onClick?:()=>void;secondary?:boolean;danger?:boolean;type?:'button'|'submit';busy?:boolean;disabled?:boolean;className?:string}){
  return <button type={type} className={'button '+(secondary?'secondary ':'')+(danger?'danger ':'')+className} onClick={onClick} disabled={busy||disabled}>{busy?<LoaderCircle className="spin" size={17}/>:null}{children}</button>;
}
export function Field({label,value,onChange,type='text',placeholder,required=false, min,max,step,disabled=false}:{label:string;value:string|number;onChange:(value:string)=>void;type?:string;placeholder?:string;required?:boolean;min?:number|string;max?:number|string;step?:number|string;disabled?:boolean}){
  return <label className="field"><span>{label}{required?' *':''}</span><input type={type} value={value??''} onChange={e=>onChange(e.target.value)} placeholder={placeholder} required={required} min={min} max={max} step={step} disabled={disabled}/></label>;
}
export function Select({label,value,onChange,options,required=false,disabled=false}:{label:string;value:string|number;onChange:(value:string)=>void;options:{value:string|number;label:string}[];required?:boolean;disabled?:boolean}){
  return <label className="field"><span>{label}{required?' *':''}</span><span className="select-wrap"><select value={value??''} onChange={e=>onChange(e.target.value)} required={required} disabled={disabled}>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select><ChevronDown size={15}/></span></label>;
}
export function Textarea({label,value,onChange}:{label:string;value:string;onChange:(value:string)=>void}){return <label className="field"><span>{label}</span><textarea rows={3} value={value} onChange={e=>onChange(e.target.value)}/></label>}
export function Panel({title,description,children,className='',actions}:{title:string;description?:string;children:ReactNode;className?:string;actions?:ReactNode}){return <section className={'panel '+className}><header className="panel-heading"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div>{actions}</header>{children}</section>}
export function PageTitle({title,description,actions}:{title:string;description?:string;actions?:ReactNode}){return <div className="page-title"><div><h1>{title}</h1>{description&&<p>{description}</p>}</div><div className="actions">{actions}</div></div>}
export function Metric({label,value,detail}:{label:string;value:ReactNode;detail?:string}){return <div className="metric"><span>{label}</span><strong>{value}</strong><small>{detail||'Dados registrados'}</small></div>}
export function Empty({title='Nenhum registro encontrado',description='Os registros serão exibidos conforme forem cadastrados.'}:{title?:string;description?:string}){return <div className="empty"><div className="empty-icon"><Search size={24}/></div><strong>{title}</strong><p>{description}</p></div>}
export function Notice({error,message}:{error?:string;message?:string}){return error||message?<div role={error?'alert':'status'} className={'notice '+(error?'error':'success')}>{error?<AlertCircle size={19}/>:<Check size={19}/>}<span>{error||message}</span></div>:null}
export function Loading(){return <div className="loading" role="status"><LoaderCircle className="spin" size={25}/> Carregando dados...</div>}
export function Avatar({name}:{name:string}){return <span className="avatar">{name.trim().split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'CR'}</span>}
export function Table({heads,rows}:{heads:string[];rows:ReactNode[][]}){return <div className="table-wrap"><table><thead><tr>{heads.map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table>{!rows.length&&<Empty/>}</div>}
export function Modal({title,description,children,onClose}:{title:string;description?:string;children:ReactNode;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;const previous=document.activeElement as HTMLElement|null;dialog?.showModal();return()=>{dialog?.close();previous?.focus();};},[]);
  return <dialog className="modal" ref={ref} onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===ref.current)onClose()}}><div className="modal-content"><header><div><h2>{title}</h2>{description&&<p>{description}</p>}</div><button className="icon-button" aria-label="Fechar" onClick={onClose}><X size={22}/></button></header>{children}</div></dialog>;
}
export function Form({onSubmit,children}:{onSubmit:(e:FormEvent)=>void;children:ReactNode}){return <form onSubmit={onSubmit} className="form">{children}</form>}
export function BarChart({values,labels}:{values:number[];labels:string[]}){
  const max=Math.ceil(Math.max(1,...values)/3)*3;
  return <div className="chart" aria-label="Gráfico de registros"><div className="chart-grid"><span>{max}</span><span>{max*2/3}</span><span>{max/3}</span><span>0</span></div><div className="chart-bars">{values.map((v,i)=><div className="chart-column" key={i}><div className="chart-bar-wrap"><div className="chart-bar" style={{height:v/max*100+'%'}} title={v+' registros'}/></div><span>{labels[i]}</span></div>)}</div></div>;
}
export type NavItem={label:string;key:string;icon:React.ComponentType<{size?:number}>};
export function Shell({title,nav,active,onNavigate,actor,children,organization,onLogout,selector}:{title:string;nav:NavItem[];active:string;onNavigate:(key:string)=>void;actor:Entity;children:ReactNode;organization?:string;onLogout:()=>void;selector?:ReactNode}){
  const [open,setOpen]=useState(false);
  return <div className="shell"><a className="skip" href="#conteudo">Pular para o conteúdo</a><button className={'backdrop '+(open?'visible':'')} aria-label="Fechar navegação" onClick={()=>setOpen(false)}/><aside className={'sidebar '+(open?'open':'')}><div className="brand"><img src="/conecta.svg" alt="" width="34" height="34"/><div><strong>conecta</strong><small>RESERVAS</small></div></div>{selector||<div className="sidebar-label">{title}</div>}<nav aria-label="Navegação principal">{nav.map(item=><button key={item.key} className={'nav-item '+(active===item.key?'active':'')} onClick={()=>{onNavigate(item.key);setOpen(false)}} aria-current={active===item.key?'page':undefined}><item.icon size={19}/><span>{item.label}</span></button>)}</nav><div className="sidebar-bottom"><Avatar name={actor.name||'Conecta'}/><div><strong>{actor.name}</strong><small>{actor.platform_admin?'Super Admin':organization||'Equipe'}</small></div><button className="icon-button" aria-label="Sair" onClick={onLogout}><LogOut size={18}/></button></div></aside><div className="shell-body"><header className="topbar"><button className="icon-button mobile-menu" aria-label="Abrir navegação" onClick={()=>setOpen(true)}><Menu size={24}/></button><div className="breadcrumb">{title}<ChevronRight size={15}/><b>{nav.find(n=>n.key===active)?.label||'Visão geral'}</b></div><div className="topbar-right"><span className="top-label">{organization||'Conecta Digital'}</span><Bell size={20}/><Avatar name={actor.name||'Conecta'}/></div></header><main id="conteudo" className="main-content">{children}</main></div></div>;
}
export const dateLabel=(value:string,zone='America/Sao_Paulo')=>new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'short',year:'numeric',timeZone:zone}).format(new Date(value));
export const timeLabel=(value:string,zone='America/Sao_Paulo')=>new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:zone}).format(new Date(value));
export function dayLocal(){const d=new Date();return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(d)}
