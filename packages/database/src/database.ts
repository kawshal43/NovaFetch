import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { MIGRATIONS } from './migrations.js';

export type SqlParam = string | number | bigint | Uint8Array | null;

export class NovaFetchDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private txDepth = 0;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.configurePragmas();
    this.applyMigrations();
  }

  private configurePragmas(): void {
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }
  }

  private applyMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations')
      .all() as Array<{ version: number }>;
    const appliedSet = new Set(appliedRows.map((r) => Number(r.version)));

    for (const migration of MIGRATIONS) {
      if (appliedSet.has(migration.version)) continue;
      this.transaction(() => {
        this.db.exec(migration.sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, new Date().toISOString());
      });
    }
  }

  public getSchemaVersion(): number {
    const row = this.db
      .prepare('SELECT MAX(version) as version FROM schema_migrations')
      .get() as { version: number | null } | undefined;
    return Number(row?.version ?? 0);
  }

  public transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      const sp = `nf_sp_${++this.txDepth}`;
      this.db.exec(`SAVEPOINT ${sp};`);
      try {
        const result = fn();
        this.db.exec(`RELEASE SAVEPOINT ${sp};`);
        return result;
      } catch (err) {
        try {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${sp};`);
          this.db.exec(`RELEASE SAVEPOINT ${sp};`);
        } catch {}
        throw err;
      } finally {
        this.txDepth = Math.max(0, this.txDepth - 1);
      }
    }
    this.db.exec('BEGIN IMMEDIATE;');
    this.txDepth = 1;
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback errors if connection already closed
      }
      throw err;
    } finally {
      this.txDepth = 0;
    }
  }

  public integrityCheck(): { ok: boolean; details: string } {
    const row = this.db.prepare('PRAGMA integrity_check;').get() as { integrity_check: string } | undefined;
    const details = row?.integrity_check ?? 'unknown';
    return { ok: details.toLowerCase() === 'ok', details };
  }

  public vacuum(): void {
    this.db.exec('VACUUM;');
  }

  public close(): void {
    this.db.close();
  }
}
