import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { Pool } from 'pg';

if (!process.env.DATABASE_URL_UNPOOLED || !process.env.DATABASE_URL) {
  throw new Error('Informe as conexões do banco de homologação em um arquivo de ambiente privado.');
}

const cloudflare=process.env.PREVIEW_PLATFORM==='cloudflare';
const directory = cloudflare?'.data/cloudflare-preview':'.data/public-preview';
const role = cloudflare?'conecta_cf':'conecta_app';
const password = randomBytes(32).toString('hex');
const encryptionKey = process.env.APP_ENCRYPTION_KEY||randomBytes(32).toString('base64');
const bootstrap = randomBytes(32).toString('base64url');

function pool(connection) {
  const url = new URL(connection);
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) url.searchParams.delete(key);
  return new Pool({ connectionString: url.toString(), ssl: { rejectUnauthorized: true }, max: 1 });
}

const owner = pool(process.env.DATABASE_URL_UNPOOLED);
let runtime;
try {
  const existing = await owner.query('SELECT rolname FROM pg_roles WHERE rolname=$1', [role]);
  if (existing.rowCount) throw new Error('A role de teste já existe. Preserve as credenciais previamente geradas.');

  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    // O nome da role é fixo e a senha foi gerada como hexadecimal no servidor.
    await client.query(`CREATE ROLE ${role} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`);
    await client.query(`GRANT conecta_runtime TO ${role}`);
    await client.query(`DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO ${role}',current_database()); END $$;`);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const login = new URL(process.env.DATABASE_URL);
  login.username = role;
  login.password = password;

  await mkdir(directory, { recursive: true });
  await writeFile(`${directory}/runtime.env`, `DATABASE_URL=${login.toString()}\nAPP_ENCRYPTION_KEY=${encryptionKey}\nBOOTSTRAP_TOKEN=${bootstrap}\n`, { flag: 'wx', mode: 0o600 });
  await writeFile(`${directory}/admin-bootstrap.txt`, bootstrap + '\n', { flag: 'wx', mode: 0o600 });

  runtime = pool(login.toString());
  const connection = await runtime.connect();
  try {
    const { rows: [permissions] } = await connection.query('SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname=current_user');
    if (permissions.rolname !== role || permissions.rolsuper || permissions.rolbypassrls || permissions.rolcreaterole || permissions.rolcreatedb) throw new Error('Role de aplicação com privilégios inesperados.');
    await connection.query('BEGIN');
    await connection.query('SET LOCAL ROLE conecta_runtime; SET LOCAL search_path TO conecta, public;');
    await connection.query("SELECT set_config('conecta.scope','system',true),set_config('conecta.organization','',true)");
    const { rows: [result] } = await connection.query('SELECT count(*)::int AS total FROM organizations');
    await connection.query('ROLLBACK');
    if (result.total !== (cloudflare?2:0)) throw new Error('O banco de homologação contém uma quantidade inesperada de empresas.');
    console.log('Role restrita criada e conexão PostgreSQL por TLS verificada.');
  } finally {
    connection.release();
  }
} finally {
  await owner.end();
  await runtime?.end();
}
