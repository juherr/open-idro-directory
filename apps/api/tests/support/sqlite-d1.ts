import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);

export interface Statement {
  sql: string;
  params: SQLInputValue[];
}

/** An in-memory SQLite database with every migration applied. */
export function migratedDatabase() {
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
  }
  return db;
}

/** A D1 binding over `node:sqlite` that records the statements it runs. */
export function recordingD1(db: DatabaseSync, statements: Statement[]) {
  const statement = (sql: string, params: SQLInputValue[]) => ({
    bind: (...args: SQLInputValue[]) => statement(sql, args),
    async all() {
      statements.push({ sql, params });
      return { results: db.prepare(sql).all(...params), success: true, meta: {} };
    },
    async first() {
      statements.push({ sql, params });
      return db.prepare(sql).get(...params) ?? null;
    },
  });
  return { prepare: (sql: string) => statement(sql, []) } as unknown as D1Database;
}
