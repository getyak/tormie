#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
let bytes = '';
for await (const chunk of process.stdin) bytes += chunk;
const input = JSON.parse(bytes); const path = process.env.TORMIE_FIXTURE_VAULT;
if (!path) process.exit(1);
if (input.action === 'save') { writeFileSync(path, JSON.stringify(input.value), { mode: 0o600 }); console.log(JSON.stringify({ ok: true })); }
else if (input.action === 'read') console.log(JSON.stringify({ ok: true, value: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null }));
else if (input.action === 'clear') { if (existsSync(path)) unlinkSync(path); console.log(JSON.stringify({ ok: true })); }
else process.exit(1);
