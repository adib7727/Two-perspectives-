// A tiny stand-in for Cloudflare D1, built on Node's built-in SQLite.
// It lets us run the real server code on a laptop without Cloudflare.
import { DatabaseSync } from "node:sqlite";

export function makeD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");

  class Statement {
    constructor(sql, params = []) {
      this.sql = sql;
      this.params = params;
    }
    bind(...params) {
      return new Statement(this.sql, params);
    }
    async run() {
      const r = sqlite.prepare(this.sql).run(...this.params);
      return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
    }
    async first() {
      const row = sqlite.prepare(this.sql).get(...this.params);
      return row ? { ...row } : null;
    }
    async all() {
      const rows = sqlite.prepare(this.sql).all(...this.params);
      return { success: true, results: rows.map((r) => ({ ...r })) };
    }
  }

  return {
    prepare: (sql) => new Statement(sql),
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
