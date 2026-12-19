import { createHash, randomBytes, scrypt, timingSafeEqual, createCipheriv, createDecipheriv } from 'node:crypto';
import { isIP } from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataDir, first, transaction } from './db';

function derive(password:string,salt:Buffer,parallelization:number):Promise<Buffer> {
  return new Promise((resolve,reject)=>scrypt(password,salt,64,{N:32768,r:8,p:parallelization,maxmem:96*1024*1024},(error,key)=>error?reject(error):resolve(key)));
}
export class AppError extends Error {
  constructor(public status: number, message: string, public code = 'ERROR') { super(message); }
}
export function fail(status: number, message: string, code?: string): never { throw new AppError(status, message, code); }
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export const normalEmail = (value: string) => value.trim().toLowerCase();
export function matchingSecret(value:string,expected:string){
  return timingSafeEqual(Buffer.from(digest(value),'hex'),Buffer.from(digest(expected),'hex'));
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const result = await derive(password, salt,3);
  return `scrypt-v2$${salt.toString('base64')}$${result.toString('base64')}`;
}
export async function verifyPassword(password: string, encoded: string) {
  const [format, salt, hash] = encoded.split('$');
  if (!['scrypt','scrypt-v2'].includes(format) || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  if (expected.length !== 64) return false;
  const decodedSalt=Buffer.from(salt,'base64');
  if(decodedSalt.length!==16)return false;
  const result = await derive(password,decodedSalt,format==='scrypt-v2'?3:1);
  const valid=timingSafeEqual(expected,result);
  if(format==='scrypt'&&!valid)await derive(password,decodedSalt,2);
  return valid;
}
let keyPromise: Promise<Buffer> | undefined;
function encryptionKey() {
  if (!keyPromise) keyPromise = (async () => {
    if (process.env.APP_ENCRYPTION_KEY) {
      const key = Buffer.from(process.env.APP_ENCRYPTION_KEY, 'base64');
      if (key.length !== 32) throw new Error('APP_ENCRYPTION_KEY inválida.');
      return key;
    }
    if (process.env.DATABASE_URL) throw new Error('Configure APP_ENCRYPTION_KEY no ambiente.');
    await mkdir(dataDir, { recursive: true });
    const keyPath = path.join(dataDir, 'encryption.key');
    try { return await readFile(keyPath); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      try { await writeFile(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' }); }
      catch (writeError) { if ((writeError as NodeJS.ErrnoException).code !== 'EEXIST') throw writeError; }
      return readFile(keyPath);
    }
  })();
  return keyPromise;
}
export async function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(b => b.toString('base64')).join('.');
}
export async function decrypt(value: string) {
  const [iv, tag, data] = value.split('.').map(s => Buffer.from(s, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', await encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function appOrigin() {
  if(process.env.APP_ORIGIN)return process.env.APP_ORIGIN;
  if(process.env.VERCEL==='1'&&process.env.VERCEL_ENV!=='development'){
    const domain=process.env.VERCEL_ENV==='production'?(process.env.VERCEL_PROJECT_PRODUCTION_URL||process.env.VERCEL_URL):process.env.VERCEL_URL;
    if(domain)return 'https://'+domain;
  }
  return 'http://127.0.0.1:3100';
}
export function requireOrigin(request: Request) {
  const origins = new Set([appOrigin()]);
  if(process.env.VERCEL==='1'&&process.env.VERCEL_ENV!=='development'&&process.env.VERCEL_URL)origins.add('https://'+process.env.VERCEL_URL);
  if (appOrigin()==='http://127.0.0.1:3100'&&!process.env.DATABASE_URL) origins.add('http://localhost:3100');
  const origin = request.headers.get('origin');
  if (!origin || !origins.has(origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
    fail(403, 'Origem não autorizada.', 'ORIGIN');
  }
}
export function effectiveOrigin(request: Request) {
  if(process.env.APP_CLOUDFLARE==='1'){
    const address=request.headers.get('cf-connecting-ip');
    return address&&isIP(address)?address:'direct';
  }
  if(process.env.VERCEL==='1'&&process.env.VERCEL_ENV!=='development'){
    const address=request.headers.get('x-vercel-forwarded-for')?.split(',').at(-1)?.trim();
    return address&&isIP(address)?address:'direct';
  }
  if (process.env.APP_TRUST_PROXY === '1') {
    const trusted = request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
    if (trusted && isIP(trusted)) return trusted;
  }
  return 'direct';
}
export function readCookie(request: Request, name: string) {
  const value = request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(name + '='))?.slice(name.length + 1);
  return value && /^[A-Za-z0-9_-]{40,100}$/.test(value) ? value : null;
}
export const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: appOrigin().startsWith('https:'),
  sameSite: 'lax' as const,
  path: '/',
  maxAge
});

export async function rateLimit(keys: string[], maximum: number, windowMs = 60000) {
  await transaction({ scope: 'auth' }, async db => {
    const now = Date.now();
    const entries: { key: string; attempts: number[] }[] = [];
    for (const value of [...new Set(keys.map(digest))].sort()) {
      await db.query('INSERT INTO rate_buckets(bucket) VALUES ($1) ON CONFLICT DO NOTHING', [value]);
      const row = await first<{ attempts: number[] }>(db, 'SELECT attempts FROM rate_buckets WHERE bucket=$1 FOR UPDATE', [value]);
      const attempts = (row?.attempts || []).filter(t => t > now - windowMs);
      entries.push({ key: value, attempts });
    }
    // Reverter a transação evita criar buckets ilimitados em solicitações bloqueadas.
    if(entries.some(e=>e.attempts.length>=maximum))fail(429,'Muitas tentativas. Aguarde um minuto e tente novamente.','RATE_LIMIT');
    for (const entry of entries) {
      await db.query('UPDATE rate_buckets SET attempts=$2::jsonb,updated_at=now() WHERE bucket=$1', [entry.key, JSON.stringify([...entry.attempts, now])]);
    }
  });
}

export function cleanCsv(value: unknown) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
