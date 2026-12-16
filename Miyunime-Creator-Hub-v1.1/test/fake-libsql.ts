import { DatabaseSync } from 'node:sqlite';
import type { LibsqlClientLike } from '../src/database.ts';

/**
 * Klien libSQL TIRUAN di atas node:sqlite, meniru bentuk API @libsql/client: execute({sql, args}) mengembalikan
 * { columns, rows (larik), rowsAffected, lastInsertRowid (bigint) }, dan batch() bersifat transaksi.
 * Sengaja ketat seperti klien asli: argumen undefined ditolak. Ini BUKAN Turso sungguhan: hanya menguji logika adapter kita.
 */
export function CreateFakeLibsql(options: { failOn?: RegExp } = {}) {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  const calls: string[] = [];
  const isRead = (sql: string) => /^\s*(SELECT|PRAGMA|WITH)/i.test(sql);
  const one = (sql: string, args: unknown[]) => {
    if (options.failOn?.test(sql)) throw new Error('kegagalan yang disengaja pada pernyataan ini');
    for (const a of args) if (a === undefined) throw new TypeError('argumen undefined tidak didukung klien libSQL');
    calls.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
    const statement = raw.prepare(sql);
    if (isRead(sql)) {
      const objects = statement.all(...(args as any[])) as Record<string, unknown>[];
      return { columns: objects[0] ? Object.keys(objects[0]) : [], rows: objects.map(o => Object.values(o)), rowsAffected: 0, lastInsertRowid: undefined };
    }
    const info = statement.run(...(args as any[]));
    return { columns: [], rows: [], rowsAffected: Number(info.changes), lastInsertRowid: BigInt(info.lastInsertRowid) };
  };
  const client: LibsqlClientLike & { Raw: DatabaseSync; Calls: string[] } = {
    Raw: raw,
    Calls: calls,
    async execute(stmt) {
      return one(stmt.sql, stmt.args);
    },
    async batch(stmts) {
      raw.exec('BEGIN');
      try {
        const results = stmts.map(s => one(s.sql, s.args));
        raw.exec('COMMIT');
        return results;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
    close() {},
  };
  return client;
}
