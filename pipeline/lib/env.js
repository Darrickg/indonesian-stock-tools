"use strict";

const fs = require("fs");
const path = require("path");

// Load KEY=VALUE pairs from the repo's .env into process.env (existing values win).
function loadEnv(file = path.join(__dirname, "..", "..", ".env")) {
  if (!fs.existsSync(file)) {
    return;
  }
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) {
      continue;
    }
    if (process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
    }
  }
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable ${name}`);
  }
  return value;
}

module.exports = { loadEnv, requireEnv };
