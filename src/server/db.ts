import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { Pool, type PoolClient } from 'pg';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export type Row = Record<string, unknown>;
export interface Database {
  query<T = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
type Scope = 'system' | 'auth' | 'platform' | 'tenant' | 'public' | 'customer' | 'discovery';
type Context = { scope: Scope; organization?: string };
type Engine = { pg?: Pool; local?: PGlite };

const globalDb = globalThis as typeof globalThis & {
  conectaEngine?: Promise<Engine>;
  conectaReady?: Promise<void>;
};

export const dataDir = path.resolve(process.env.APP_DATA_DIR || '.data');

async function engine(): Promise<Engine> {
  if (!globalDb.conectaEngine) {
    globalDb.conectaEngine = (async () => {
      if (process.env.DATABASE_URL) {
        const url = new URL(process.env.DATABASE_URL);
        const local = ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
        for(const option of ['sslmode','sslcert','sslkey','sslrootcert'])url.searchParams.delete(option);
        const pool = new Pool({connectionString:url.toString(),ssl:local?undefined:{rejectUnauthorized:true,...(process.env.DATABASE_CA?{ca:process.env.DATABASE_CA}: {})}, max:4, connectionTimeoutMillis:8000, idleTimeoutMillis:10000});
        return { pg: pool };
      }
      if (process.env.NODE_ENV === 'production' && process.env.ALLOW_LOCAL_DB !== '1') {
        throw new Error('DATABASE_URL é obrigatório no ambiente de produção.');
      }
      await mkdir(dataDir, { recursive: true });
      return { local: await PGlite.create(path.join(dataDir, 'postgres'), { extensions: { btree_gist } }) };
    })();
  }
  return globalDb.conectaEngine;
}

async function rawTransaction<T>(run: (db: Database, multi: (sql: string) => Promise<unknown>) => Promise<T>): Promise<T> {
  const connection = await engine();
  if (connection.local) {
    return connection.local.transaction(async tx => run(tx as Database, sql => tx.exec(sql)));
  }
  const client: PoolClient = await connection.pg!.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client as Database, sql => client.query(sql));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function migrate() {
  const files = (await readdir(path.join(process.cwd(), 'migrations'))).filter(f => /^[0-9]+/.test(f) && f.endsWith('.sql')).sort();
  if (!files.length) throw new Error('Nenhuma migration encontrada.');
  await rawTransaction(async (db, multi) => {
    await multi('CREATE SCHEMA IF NOT EXISTS conecta; CREATE TABLE IF NOT EXISTS conecta.migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());');
    await db.query('SELECT pg_advisory_xact_lock(92374621)');
    for (const file of files) {
      const seen = await db.query('SELECT version FROM conecta.migrations WHERE version=$1', [file]);
      if (seen.rows.length) continue;
      const sql = await readFile(path.join(process.cwd(), 'migrations', file), 'utf8');
      await multi(sql);
      await db.query('INSERT INTO conecta.migrations(version) VALUES ($1)', [file]);
    }
  });
}

async function ready() {
  if (!globalDb.conectaReady) {
    globalDb.conectaReady = process.env.DATABASE_URL
      ? Promise.resolve()
      : migrate();
  }
  await globalDb.conectaReady;
}

export async function transaction<T>(context: Context, run: (db: Database) => Promise<T>): Promise<T> {
  await ready();
  return rawTransaction(async (db, multi) => {
    await multi('SET LOCAL ROLE conecta_runtime; SET LOCAL search_path TO conecta, public;');
    await db.query("SELECT set_config('conecta.scope',$1,true),set_config('conecta.organization',$2,true)", [context.scope, context.organization || '']);
    return run(db);
  });
}

export async function first<T>(db: Database, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await db.query<T>(sql, params)).rows[0];
}

export async function audit(db: Database, organization: string | null, actor: string | null, action: string, object: string = '', data: unknown = {}) {
  await db.query('INSERT INTO audit_logs(organization_id,actor_id,action,object_id,data) VALUES ($1,$2,$3,$4,$5::jsonb)',
    [organization, actor, action, object, JSON.stringify(data)]);
}

export async function closeDatabase() {
  const connection = await globalDb.conectaEngine;
  await connection?.local?.close();
  await connection?.pg?.end();
  delete globalDb.conectaEngine;
  delete globalDb.conectaReady;
}
