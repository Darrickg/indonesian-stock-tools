"use strict";

// One small interface over node-postgres (Supabase) and PGlite (tests):
//   db.query(sql, params) -> { rows }
//   db.exec(sql)          -> multi-statement script, no params
//   db.tx(async (q) => ...) -> runs in a transaction; q has query/exec/tx
//                              (q.tx nests as a savepoint)
//   db.close()

// Query handle inside a transaction. tx() on it is a savepoint, so code that
// opens its own transaction also runs inside a bigger one (a whole ingest run).
function inTx(handle, depth = 1) {
  return {
    query: (sql, params) => handle.query(sql, params),
    exec: (sql) => handle.exec ? handle.exec(sql) : handle.query(sql),
    async tx(fn) {
      const name = `sp${depth}`;
      await handle.query(`savepoint ${name}`);
      try {
        const result = await fn(inTx(handle, depth + 1));
        await handle.query(`release savepoint ${name}`);
        return result;
      } catch (err) {
        await handle.query(`rollback to savepoint ${name}`).catch(() => {});
        throw err;
      }
    },
  };
}

async function connectPg(connectionString) {
  const { Pool } = require("pg");
  const pool = new Pool({
    connectionString,
    max: 3,
    ssl: /supabase\.(co|com)/.test(connectionString) ? { rejectUnauthorized: false } : undefined,
  });
  // BIGINT and NUMERIC come back as strings by default; this data fits in doubles.
  const types = require("pg").types;
  types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
  types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
  types.setTypeParser(1082, (v) => v); // DATE stays "YYYY-MM-DD"

  const wrap = (client) => ({
    query: (sql, params) => client.query(sql, params),
    exec: (sql) => client.query(sql),
  });
  return {
    kind: "pg",
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await fn(inTx(client));
        await client.query("commit");
        return result;
      } catch (err) {
        await client.query("rollback").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function connectPglite() {
  const { PGlite, types } = await import("@electric-sql/pglite");
  const parsers = {
    [types.INT8]: (v) => Number(v),
    [types.NUMERIC]: (v) => Number(v),
    [types.DATE]: (v) => v,
  };
  const db = new PGlite({ parsers });
  const wrap = (handle) => ({
    query: (sql, params) => handle.query(sql, params),
    exec: (sql) => handle.exec(sql),
  });
  return {
    kind: "pglite",
    ...wrap(db),
    tx: (fn) => db.transaction((tx) => fn(inTx(tx))),
    close: () => db.close(),
  };
}

async function connect(url = process.env.SUPABASE_DB_URL) {
  if (!url) {
    throw new Error("SUPABASE_DB_URL is not set");
  }
  return url === "pglite" ? connectPglite() : connectPg(url);
}

// Multi-row insert in chunks. rows: array of arrays matching cols.
async function insertMany(q, table, cols, rows, suffix = "") {
  const perRow = cols.length;
  const chunk = Math.max(1, Math.floor(30000 / perRow));
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params = [];
    const values = part.map((row) => {
      const slots = row.map((v) => {
        params.push(v);
        return `$${params.length}`;
      });
      return `(${slots.join(",")})`;
    });
    await q.query(`insert into ${table} (${cols.join(",")}) values ${values.join(",")} ${suffix}`, params);
  }
}

module.exports = { connect, insertMany };
