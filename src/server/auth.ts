import * as OTPAuth from 'otpauth';
import { first, transaction, audit, type Database } from './db';
import { AppError, appOrigin, decrypt, digest, encrypt, fail, hashPassword, matchingSecret, normalEmail, token, verifyPassword } from './security';

export type Role = 'owner' | 'manager' | 'reception' | 'professional';
export type Membership = {
  id: string; organization_id: string; role: Role; name: string; slug: string;
  status: string; unit_ids: string[];
};
export type Actor = {
  id: string; email: string; name: string; platform_admin: boolean; memberships: Membership[];
};
type UserRow = {id: string; email: string; name: string; platform_admin: boolean; active: boolean; password_hash: string; mfa_secret: string | null; mfa_last_counter: string | number | null};
const SESSION_SECONDS = 12 * 3600;
const MFA_SECONDS = 600;
export const STAFF_COOKIE = 'cr_staff';
export const MFA_COOKIE = 'cr_mfa';
export const CUSTOMER_COOKIE = 'cr_customer';

async function memberships(db: Database, id: string): Promise<Membership[]> {
  return (await db.query<Membership>(`
    SELECT m.id,m.organization_id,m.role,o.name,o.slug,o.status,
    COALESCE((SELECT array_agg(mu.unit_id::text) FROM membership_units mu WHERE mu.membership_id=m.id
      AND (m.role<>'professional' OR EXISTS(SELECT 1 FROM units un WHERE un.organization_id=m.organization_id AND un.id=mu.unit_id AND un.active AND un.mode='service'))),'{}') AS unit_ids
    FROM memberships m JOIN organizations o ON o.id=m.organization_id
    WHERE m.user_id=$1 AND m.active AND o.status <> 'ARCHIVED'
    AND (m.role<>'professional' OR EXISTS(SELECT 1 FROM membership_units mu JOIN units un ON un.id=mu.unit_id AND un.organization_id=mu.organization_id WHERE mu.membership_id=m.id AND un.active AND un.mode='service'))
    ORDER BY o.name
  `, [id])).rows;
}
function privileged(user: Pick<Actor, 'platform_admin'|'memberships'>) {
  return user.platform_admin || (process.env.APP_DEMO_MFA_SUPER_ADMIN_ONLY!=='1' && user.memberships.some(m => ['owner','manager'].includes(m.role)));
}
async function issueSession(db: Database, userId: string, kind: 'full'|'mfa', verified: boolean, secret?: string) {
  const raw = token();
  const maxAge = kind === 'full' ? SESSION_SECONDS : MFA_SECONDS;
  await db.query('INSERT INTO sessions(token_hash,user_id,kind,expires_at,mfa_verified,pending_secret) VALUES ($1,$2,$3,$4,$5,$6)',
    [digest(raw), userId, kind, new Date(Date.now() + maxAge * 1000).toISOString(), verified, secret ? await encrypt(secret) : null]);
  return { token: raw, maxAge };
}
export async function actorFor(raw: string | null): Promise<Actor | null> {
  if (!raw) return null;
  return transaction({ scope: 'auth' }, async db => {
    const row = await first<UserRow & {mfa_verified:boolean}>(db, `
      SELECT u.*,s.mfa_verified FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.kind='full' AND s.expires_at>now() AND u.active
    `, [digest(raw)]);
    if (!row) return null;
    const actor = { id: row.id, email: row.email, name: row.name, platform_admin: row.platform_admin, memberships: await memberships(db,row.id) };
    if (privileged(actor) && !row.mfa_verified) return null;
    return actor;
  });
}
export async function needsSetup() {
  return transaction({ scope:'auth' }, async db => {
    const user = await first(db, 'SELECT id FROM users WHERE platform_admin AND active LIMIT 1');
    return !user;
  });
}
export async function setupAdmin(email: string, name: string, password: string, bootstrap: string | undefined) {
  if ((process.env.DATABASE_URL||appOrigin().startsWith('https:')||process.env.BOOTSTRAP_TOKEN) && (!process.env.BOOTSTRAP_TOKEN || !matchingSecret(bootstrap||'',process.env.BOOTSTRAP_TOKEN))) {
    fail(403, 'Inicialização indisponível.');
  }
  const hashed = await hashPassword(password);
  return transaction({ scope:'auth' }, async db => {
    await db.query('SELECT id FROM platform_state WHERE id=1 FOR UPDATE');
    if (await first(db,'SELECT id FROM users WHERE platform_admin AND active LIMIT 1')) fail(409,'O administrador já foi configurado.');
    const row = await first<{id:string}>(db,'INSERT INTO users(email,name,password_hash,platform_admin) VALUES ($1,$2,$3,true) RETURNING id',
      [normalEmail(email),name.trim(),hashed]);
    await audit(db,null,row!.id,'platform.setup');
    return { created: true };
  });
}
const dummyPasswordHash = 'scrypt-v2$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
export async function login(email: string,password: string) {
  const user = await transaction({scope:'auth'},db => first<UserRow>(db,'SELECT * FROM users WHERE email=$1 AND active',[normalEmail(email)]));
  const valid = await verifyPassword(password,user?.password_hash || dummyPasswordHash);
  if (!user || !valid) fail(401,'E-mail ou senha inválidos.','INVALID_LOGIN');
  const upgraded=user.password_hash.startsWith('scrypt$')?await hashPassword(password):null;
  return transaction({scope:'auth'},async db => {
    const fresh = await first<UserRow>(db,'SELECT * FROM users WHERE id=$1 AND active FOR UPDATE',[user!.id]);
    if (!fresh || fresh.password_hash !== user!.password_hash) fail(401,'E-mail ou senha inválidos.');
    if(upgraded)await db.query('UPDATE users SET password_hash=$2 WHERE id=$1',[fresh.id,upgraded]);
    const member = await memberships(db,fresh!.id);
    if (privileged({platform_admin:fresh!.platform_admin,memberships:member})) {
      const enrollment = fresh!.mfa_secret ? undefined : new OTPAuth.Secret({size:20}).base32;
      const session = await issueSession(db,fresh!.id,'mfa',false,enrollment);
      return { ...session, requiresMfa:true, enrollment, email:fresh!.email };
    }
    await audit(db,null,fresh!.id,'auth.login');
    return { ...(await issueSession(db,fresh!.id,'full',false)), requiresMfa:false, enrollment:undefined };
  });
}
export async function pendingMfaUser(raw:string|null){
  if(!raw)return null;
  return transaction({scope:'auth'},async db=>{
    const session=await first<{user_id:string}>(db,"SELECT user_id FROM sessions WHERE token_hash=$1 AND kind='mfa' AND expires_at>now()",[digest(raw)]);
    return session?.user_id||null;
  });
}
export async function finishMfa(pendingToken: string | null, code: string) {
  if (!pendingToken) fail(401,'A sessão de verificação expirou.');
  return transaction({scope:'auth'},async db => {
    const row = await first<UserRow & {pending_secret:string|null}>(db,`
      SELECT u.*,s.pending_secret FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.kind='mfa' AND s.expires_at>now() AND u.active FOR UPDATE OF u,s
    `,[digest(pendingToken!)]);
    if(!row) fail(401,'A sessão de verificação expirou.');
    const encrypted = row!.mfa_secret || row!.pending_secret;
    if(!encrypted) fail(401,'Verificação indisponível.');
    const secret = await decrypt(encrypted!);
    const totp = new OTPAuth.TOTP({issuer:'Conecta Reservas',label:row!.email,algorithm:'SHA1',digits:6,period:30,secret:OTPAuth.Secret.fromBase32(secret)});
    const delta = totp.validate({token:code,window:1});
    if(delta===null) fail(401,'Código de verificação inválido.');
    const counter = Math.floor(Date.now()/30000) + delta!;
    if(row!.mfa_last_counter !== null && counter <= Number(row!.mfa_last_counter)) fail(401,'Aguarde o próximo código do aplicativo.');
    await db.query('UPDATE users SET mfa_secret=$2,mfa_last_counter=$3 WHERE id=$1',[row!.id,encrypted,counter]);
    await db.query('DELETE FROM sessions WHERE token_hash=$1',[digest(pendingToken!)]);
    await audit(db,null,row!.id,'auth.mfa');
    return issueSession(db,row!.id,'full',true);
  });
}
export async function logout(raw:string|null) {
  if(raw) await transaction({scope:'auth'},db=>db.query('DELETE FROM sessions WHERE token_hash=$1',[digest(raw)]));
}
export async function resetPassword(raw:string,password:string){
  const hashed=await hashPassword(password);
  const tokenHash=digest(raw);
  return transaction({scope:'auth'},async db=>{
    const candidate=await first<{user_id:string}>(db,'SELECT user_id FROM password_resets WHERE token_hash=$1 AND expires_at>now() AND consumed_at IS NULL',[tokenHash]);
    if(!candidate)fail(400,'Link inválido ou expirado.');
    const user=await first<{id:string}>(db,'SELECT id FROM users WHERE id=$1 AND active FOR UPDATE',[candidate.user_id]);
    if(!user)fail(400,'Link inválido ou expirado.');
    const challenge=await first(db,'SELECT 1 FROM password_resets WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() AND consumed_at IS NULL FOR UPDATE',[tokenHash,user.id]);
    if(!challenge)fail(400,'Link inválido ou expirado.');
    await db.query('UPDATE users SET password_hash=$2 WHERE id=$1',[user.id,hashed]);
    await db.query('UPDATE password_resets SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL',[user.id]);
    await db.query('DELETE FROM sessions WHERE user_id=$1',[user.id]);
    await audit(db,null,user.id,'auth.password_reset');
    return {success:true};
  });
}
export function requireActor(actor: Actor|null): Actor {
  if(!actor) throw new AppError(401,'Entre na sua conta para continuar.','AUTH_REQUIRED');
  return actor;
}
export function requirePlatform(actor: Actor|null): Actor {
  const user=requireActor(actor);
  if(!user.platform_admin) fail(403,'Acesso restrito à administração.');
  return user;
}
export function requireMembership(actor: Actor|null, orgId:string, unitId?:string, roles?:Role[]) {
  const user = requireActor(actor);
  const m = user.memberships.find(item=>item.organization_id===orgId);
  if(!m || (roles && !roles.includes(m.role))) fail(403,'Acesso à empresa não autorizado.');
  if(unitId && m!.role!=='owner' && !m!.unit_ids.includes(unitId)) fail(403,'Acesso à unidade não autorizado.');
  return {actor:user,membership:m!};
}
