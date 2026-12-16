import { DatabaseSync } from 'node:sqlite';
import { ContentTable, SchemaStatements, UserEmailIndex, type Db, type Row, type RunResult, type Statement } from './database.ts';

/**
 * Database lama (fitur 1 dan 2) hanya mengenal DRAFT, SCHEDULED, UPLOADED. SQLite tidak bisa mengubah CHECK,
 * jadi tabel Content dibangun ulang dengan data yang sama agar database yang sudah ada tetap bisa dipakai.
 */
export function MigrateContentStatus(db: DatabaseSync): boolean {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'Content'").get() as { sql: string } | undefined;
  if (!row || row.sql.includes("'SUBMITTED'")) return false;
  db.exec('BEGIN');
  try {
    db.exec('DROP INDEX IF EXISTS IdxContentUser');
    db.exec('ALTER TABLE Content RENAME TO ContentOld');
    db.exec(ContentTable);
    db.exec(`INSERT INTO Content (Id, UserId, Title, Caption, Format, Status, ScheduledAt, InstagramLink, UploadedAt, CreatedAt)
             SELECT Id, UserId, Title, Caption, Format, Status, ScheduledAt, InstagramLink, UploadedAt, CreatedAt FROM ContentOld`);
    db.exec('DROP TABLE ContentOld');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return true;
}

function EnsureColumn(db: DatabaseSync, table: string, column: string, type: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some(c => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

export function OpenDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  // Tunggu sampai 5 detik bila berkas sedang dikunci proses lain (mis. seed berjalan saat server melayani permintaan).
  db.exec('PRAGMA busy_timeout = 5000');
  MigrateContentStatus(db);
  for (const statement of SchemaStatements) db.exec(statement);
  // Database lama belum punya kolom login dan tautan draft. ALTER TABLE ... ADD COLUMN aman dan tidak menghapus data.
  EnsureColumn(db, 'User', 'Email', 'TEXT');
  EnsureColumn(db, 'User', 'PasswordHash', 'TEXT');
  EnsureColumn(db, 'Content', 'LinkDraft', 'TEXT');
  db.exec(UserEmailIndex);
  return db;
}

/** Adaptasi DatabaseSync (sinkron) ke antarmuka Db yang async. Dipakai untuk lokal dan tes. */
export class SqliteDb implements Db {
  Raw: DatabaseSync;
  constructor(raw: DatabaseSync) {
    this.Raw = raw;
  }
  private Bind(args: unknown[]): any[] {
    return args.map(a => (a === undefined ? null : a));
  }
  async get<T = Row>(sql: string, ...args: unknown[]): Promise<T | undefined> {
    return this.Raw.prepare(sql).get(...this.Bind(args)) as T | undefined;
  }
  async all<T = Row>(sql: string, ...args: unknown[]): Promise<T[]> {
    return this.Raw.prepare(sql).all(...this.Bind(args)) as T[];
  }
  async run(sql: string, ...args: unknown[]): Promise<RunResult> {
    const info = this.Raw.prepare(sql).run(...this.Bind(args));
    return { changes: Number(info.changes), lastInsertRowid: Number(info.lastInsertRowid) };
  }
  async batch(statements: Statement[]): Promise<void> {
    this.Raw.exec('BEGIN IMMEDIATE');
    try {
      for (const s of statements) this.Raw.prepare(s.sql).run(...this.Bind(s.args ?? []));
      this.Raw.exec('COMMIT');
    } catch (error) {
      this.Raw.exec('ROLLBACK');
      throw error;
    }
  }
}
