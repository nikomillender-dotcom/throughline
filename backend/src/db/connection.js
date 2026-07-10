// Persistence engine: embedded SQLite via Node's built-in node:sqlite
// (stable enough as of Node 22.5+/24.x, zero external dependency, zero
// server process to provision). See the report for the flagged deviation
// from backend-spec.md's suggested "Postgres is the sensible default": the
// spec explicitly delegates the storage engine choice ("Storage engine is
// your call"), and this reference implementation prioritizes zero-external-
// infrastructure demonstrability (curl and fixtures, no docker/DB server to
// stand up) to match the project's existing minimal-dependency culture.
// Every query lives behind the repository modules in this directory so a
// future swap to Postgres (for real multi-instance production scale) is a
// contained rewrite of db/*, not a rewrite of routes/services.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { applySchemaMigrationV2 } from "./schemaMigrationV2.js";
import { applySchemaMigrationV3 } from "./schemaMigrationV3.js";

const schemaPath = fileURLToPath(new URL("./schema.sql", import.meta.url));

let _db = null;

export function getDb() {
  if (_db) return _db;
  _db = new DatabaseSync(config.dbPath);
  _db.exec("PRAGMA journal_mode = WAL;");
  _db.exec("PRAGMA foreign_keys = ON;");
  const schema = fs.readFileSync(schemaPath, "utf8");
  _db.exec(schema);
  applySchemaMigrationV2(_db);
  applySchemaMigrationV3(_db);
  return _db;
}

/** Test-only: a fresh in-memory database, schema applied, nothing shared with the file-backed instance. */
export function openTestDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const schema = fs.readFileSync(schemaPath, "utf8");
  db.exec(schema);
  applySchemaMigrationV2(db);
  applySchemaMigrationV3(db);
  return db;
}

export function closeDb() {
  if (_db) {
    _db.close();
    _db = null;
  }
}
