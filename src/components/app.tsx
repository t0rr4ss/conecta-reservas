'use client';
import { usePathname } from 'next/navigation';
import { ConectaRoutes } from './routes';
import { type Entity } from './ui';

export function ConectaApp({initialActor}:{initialActor:Entity|null}){
  return <ConectaRoutes pathname={usePathname()} initialActor={initialActor}/>;
}
