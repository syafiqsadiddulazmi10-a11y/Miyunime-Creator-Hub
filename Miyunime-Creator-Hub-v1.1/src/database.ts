import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Lapisan akses database yang SELALU async, supaya kode aplikasi sama persis untuk dua tujuan:
 *  - lokal/tes: SQLite berkas lewat node:sqlite (SqliteDb di db.ts)
 *  - Vercel (serverless): Turso/libSQL lewat HTTP (LibsqlDb di bawah). Disk Vercel tidak permanen, jadi SQLite berkas tidak bisa dipakai.
 * Dialek SQL tetap SQLite, jadi query tidak berubah.
 */
export type Row = Record<string, any>;
export type Statement = { sql: string; args?: unknown[] };
export type RunResult = { changes: number; lastInsertRowid: number };

export interface Db {
  get<T = Row>(sql: string, ...args: unknown[]): Promise<T | undefined>;
  all<T = Row>(sql: string, ...args: unknown[]): Promise<T[]>;
  run(sql: string, ...args: unknown[]): Promise<RunResult>;
  /** Semua pernyataan berhasil atau tidak satu pun (atomik). */
  batch(statements: Statement[]): Promise<void>;
}

export const ContentStatuses = "'DRAFT', 'SUBMITTED', 'REVISION', 'APPROVED', 'SCHEDULED', 'UPLOADED'";

export const ContentTable = `
    CREATE TABLE Content (
      Id INTEGER PRIMARY KEY AUTOINCREMENT,
      UserId INTEGER NOT NULL REFERENCES User(Id),
      Title TEXT NOT NULL,
      Caption TEXT,
      Format TEXT NOT NULL CHECK (Format IN ('FEED', 'REELS', 'STORY', 'CAROUSEL')),
      Status TEXT NOT NULL CHECK (Status IN (${ContentStatuses})),
      ScheduledAt TEXT,
      InstagramLink TEXT,
      UploadedAt TEXT,
      CreatedAt TEXT NOT NULL,
      LinkDraft TEXT
    )`;

/** Skema satu-satunya sumber kebenaran untuk SQLite dan Turso. Semua idempoten (IF NOT EXISTS). */
export const SchemaStatements: string[] = [
  `CREATE TABLE IF NOT EXISTS User (
      Id INTEGER PRIMARY KEY AUTOINCREMENT,
      Name TEXT NOT NULL,
      Role TEXT NOT NULL CHECK (Role IN ('ADMIN', 'CREATOR')),
      InstagramHandle TEXT,
      Email TEXT,
      PasswordHash TEXT
    )`,
  `CREATE TABLE IF NOT EXISTS Quota (
      Id INTEGER PRIMARY KEY AUTOINCREMENT,
      UserId INTEGER NOT NULL REFERENCES User(Id),
      PeriodType TEXT NOT NULL CHECK (PeriodType IN ('WEEKLY', 'MONTHLY')),
      TargetCount INTEGER NOT NULL CHECK (TargetCount > 0),
      StartDate TEXT NOT NULL,
      EndDate TEXT NOT NULL
    )`,
  ContentTable.replace('CREATE TABLE Content', 'CREATE TABLE IF NOT EXISTS Content').trim(),
  'CREATE INDEX IF NOT EXISTS IdxContentUser ON Content (UserId, Status)',
  `CREATE TABLE IF NOT EXISTS ContentReview (
      Id INTEGER PRIMARY KEY AUTOINCREMENT,
      ContentId INTEGER NOT NULL REFERENCES Content(Id) ON DELETE CASCADE,
      ReviewerId INTEGER NOT NULL REFERENCES User(Id),
      Decision TEXT NOT NULL CHECK (Decision IN ('APPROVED', 'REVISION')),
      Comment TEXT,
      CreatedAt TEXT NOT NULL
    )`,
  'CREATE INDEX IF NOT EXISTS IdxReviewContent ON ContentReview (ContentId)',
  `CREATE TABLE IF NOT EXISTS Session (
      Token TEXT PRIMARY KEY,
      UserId INTEGER NOT NULL REFERENCES User(Id) ON DELETE CASCADE,
      ExpiresAt TEXT NOT NULL
    )`,
  `CREATE TABLE IF NOT EXISTS ActivityLog (
      Id INTEGER PRIMARY KEY AUTOINCREMENT,
      UserId INTEGER REFERENCES User(Id),
      Action TEXT NOT NULL,
      Target TEXT NOT NULL,
      CreatedAt TEXT NOT NULL
    )`,
  'CREATE INDEX IF NOT EXISTS IdxActivityUser ON ActivityLog (UserId, Id)',
  // Pembatas login disimpan di database (bukan memori) karena instance serverless saling terpisah dan cepat berganti.
  `CREATE TABLE IF NOT EXISTS LoginAttempt (
      Key TEXT PRIMARY KEY,
      Count INTEGER NOT NULL,
      Since INTEGER NOT NULL
    )`,
];

/** Dibuat terpisah: pada database SQLite lama kolom Email baru ada setelah ALTER TABLE. */
export const UserEmailIndex = 'CREATE UNIQUE INDEX IF NOT EXISTS IdxUserEmail ON User (lower(Email))';

export async function EnsureSchema(db: Db): Promise<void> {
  await db.batch([...SchemaStatements, UserEmailIndex].map(sql => ({ sql })));
}

/** Bentuk minimal klien @libsql/client yang dipakai. Dibuat sebagai antarmuka agar bisa diuji dengan klien tiruan. */
export interface LibsqlClientLike {
  execute(stmt: { sql: string; args: unknown[] }): Promise<{ columns: string[]; rows: any[]; rowsAffected: number; lastInsertRowid?: bigint | number }>;
  batch(stmts: { sql: string; args: unknown[] }[], mode?: string): Promise<unknown[]>;
  close?(): void;
}

const Plain = (value: unknown): unknown => (typeof value === 'bigint' ? Number(value) : value === undefined ? null : value);

export class LibsqlDb implements Db {
  Client: LibsqlClientLike;
  constructor(client: LibsqlClientLike) {
    this.Client = client;
  }
  async get<T = Row>(sql: string, ...args: unknown[]): Promise<T | undefined> {
    return (await this.all<T>(sql, ...args))[0];
  }
  async all<T = Row>(sql: string, ...args: unknown[]): Promise<T[]> {
    const result = await this.Client.execute({ sql, args: args.map(Plain) });
    return result.rows.map(row => Object.fromEntries(result.columns.map((column, i) => [column, Plain(row[i])]))) as T[];
  }
  async run(sql: string, ...args: unknown[]): Promise<RunResult> {
    const result = await this.Client.execute({ sql, args: args.map(Plain) });
    return { changes: Number(result.rowsAffected ?? 0), lastInsertRowid: Number(result.lastInsertRowid ?? 0) };
  }
  async batch(statements: Statement[]): Promise<void> {
    await this.Client.batch(statements.map(s => ({ sql: s.sql, args: (s.args ?? []).map(Plain) })), 'write');
  }
}

export type DbHandle = { Db: Db; Description: string; Close: () => Promise<void> };
type LibsqlLoader = () => Promise<{ createClient: (config: { url: string; authToken?: string }) => LibsqlClientLike }>;

const Hostname = (url: string): string => {
  try {
    return new URL(url.replace(/^libsql:/, 'https:')).host;
  } catch {
    return 'turso';
  }
};

/**
 * Memilih database dari variabel lingkungan:
 *  - TURSO_DATABASE_URL (+ TURSO_AUTH_TOKEN): Turso/libSQL (dipakai di Vercel)
 *  - selain itu: SQLite berkas DATABASE_FILE (bawaan data/miyunime.db), untuk lokal dan tes.
 * Di Vercel tanpa TURSO_DATABASE_URL sengaja GAGAL KERAS: SQLite di disk Vercel hilang tiap instance, data akan lenyap diam-diam.
 */
export async function OpenDbFromEnv(
  env: Record<string, string | undefined> = process.env,
  loadLibsql: LibsqlLoader = () => import('@libsql/client/web') as any,
): Promise<DbHandle> {
  const url = env.TURSO_DATABASE_URL?.trim();
  if (url) {
    const { createClient } = await loadLibsql();
    // Turso memberi URL libsql://. Di serverless dipakai HTTP (https://) di host yang sama: tanpa koneksi WebSocket yang tahan lama.
    const client = createClient({ url: url.replace(/^libsql:/i, 'https:'), authToken: env.TURSO_AUTH_TOKEN?.trim() || undefined });
    const db = new LibsqlDb(client);
    await EnsureSchema(db);
    return { Db: db, Description: `Turso (${Hostname(url)})`, Close: async () => client.close?.() };
  }
  if (env.VERCEL) {
    throw new Error('TURSO_DATABASE_URL belum diatur di Vercel. SQLite berkas tidak bisa dipakai di Vercel; atur TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN di Project Settings.');
  }
  const { OpenDatabase, SqliteDb } = await import('./db.ts');
  const file = env.DATABASE_FILE ?? 'data/miyunime.db';
  mkdirSync(dirname(file), { recursive: true });
  const raw = OpenDatabase(file);
  return { Db: new SqliteDb(raw), Description: file, Close: async () => raw.close() };
}
