"use strict";

const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "migrations");

// Apply pipeline/migrations/*.sql in name order, each once.
async function migrate(db, log = () => {}) {
  await db.exec(`create table if not exists schema_migrations (
    version text primary key,
    applied_at timestamptz not null default now()
  )`);
  const applied = new Set((await db.query("select version from schema_migrations")).rows.map((r) => r.version));
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    if (applied.has(file)) {
      continue;
    }
    const sql = fs.readFileSync(path.join(DIR, file), "utf8");
    await db.tx(async (q) => {
      await q.exec(sql);
      await q.query("insert into schema_migrations (version) values ($1)", [file]);
    });
    log(`applied migration ${file}`);
  }
}

module.exports = { migrate };
