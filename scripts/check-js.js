'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const roots = ['dist-electron', 'web', 'dist'];
const ignored = new Set(['node_modules', 'release', '.git']);
const files = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && full.endsWith('.js')) files.push(full);
  }
}

for (const relative of roots) {
  const full = path.join(root, relative);
  if (fs.existsSync(full)) walk(full);
}

let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed++;
    process.stderr.write(`\n[SYNTAX ERROR] ${path.relative(root, file)}\n`);
    process.stderr.write(result.stderr || result.stdout || 'Unknown syntax error\n');
  }
}

if (failed) {
  process.stderr.write(`\n${failed} of ${files.length} JavaScript files failed syntax validation.\n`);
  process.exit(1);
}

console.log(`Syntax validation passed for ${files.length} JavaScript files.`);
