import { NextRequest,NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';

export function proxy(request:NextRequest){
  const nonce=randomBytes(16).toString('base64');
  const dev=process.env.NODE_ENV==='development';
  const policy=[
    "default-src 'self'",
    dev?"script-src 'self' 'unsafe-inline' 'unsafe-eval'":`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    dev?"connect-src 'self' ws: wss:":"connect-src 'self'",
    "object-src 'none'","base-uri 'self'","form-action 'self'","frame-ancestors 'none'"
  ].join('; ');
  const requestHeaders=new Headers(request.headers);
  requestHeaders.set('x-nonce',nonce);
  requestHeaders.set('Content-Security-Policy',policy);
  const response=NextResponse.next({request:{headers:requestHeaders}});
  response.headers.set('Content-Security-Policy',policy);
  if(process.env.APP_ORIGIN?.startsWith('https:')||(process.env.VERCEL==='1'&&process.env.VERCEL_ENV!=='development'))response.headers.set('Strict-Transport-Security','max-age=31536000');
  return response;
}
export const config={matcher:['/((?!_next/static|_next/image|favicon.ico|.*\\.svg$|.*\\.woff2$).*)']};
