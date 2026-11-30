#!/usr/bin/env node
"use strict";
// Syntax-check the site's ES modules (app/**/*.js) without running them.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..", "app");
const files = [];
(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".js") && f !== "flag-text.js") files.push(p);
  }
})(root);
let failed = 0;
for (const file of files) {
  const r = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: fs.readFileSync(file), encoding: "utf8" });
  if (r.status !== 0) {
    failed += 1;
    console.error(`${path.relative(process.cwd(), file)}:\n${r.stderr}`);
  }
}
if (failed) process.exit(1);
console.log(`app modules ok (${files.length})`);
