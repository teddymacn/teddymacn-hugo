#!/usr/bin/env node
// Build the single self-contained embed static/embeds/patchwork-cove.html from src/patchwork-cove.
// No external dependencies, no network, no runtime fetches.
// Usage: node src/patchwork-cove/build.mjs

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SRC_DIR, '../..');
const OUT_FILE = join(REPO_ROOT, 'static/embeds/patchwork-cove.html');
// The original classic embed is 118,951 B; the separate full Bob edition adds Bob-authored
// harbour assets (orca, lighthouse, crate, dock, ramp, rocks, buoys, palms, house, island props)
// as compact build-time data and has its own budget below.
const TARGET_BYTES = 160 * 1024;

export const CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; frame-src 'none'; media-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";

export function stripModuleSyntax(source) {
  let out = source;
  out = out.replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  out = out.replace(/^export\s+(?=(?:const|let|var|function|class|async)\b)/gm, '');
  out = out.replace(/^export\s*\{[^}]*\};?\s*$/gm, '');
  const leftover = out
    .split('\n')
    .filter((line) => /^\s*(?:import|export)\b/.test(line))
    .slice(0, 3)
    .join(' | ');
  if (leftover) throw new Error(`Unstripped module syntax: ${leftover}`);
  return out;
}

// Conservative whitespace/comment compaction outside strings and template literals. Keeps
// newlines (ASI-safe) and never renames or rewrites code; strings, template literals (GLSL)
// and regex-free game sources are preserved. Game modules contain no regex literals.
export function compactSource(source) {
  const isId = (c) => /[A-Za-z0-9_$]/.test(c);
  const isOp = (c) => '+-*/%<>=!?&|^~'.includes(c);
  let out = '', i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') { while (i < n && source[i] !== '\n') i++; continue; }
    if (c === '/' && source[i + 1] === '*') { i += 2; while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++; i += 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      const q = c; out += c; i++;
      while (i < n) {
        const d = source[i]; out += d; i++;
        if (d === '\\') { if (i < n) { out += source[i]; i++; } continue; }
        if (d === q) break;
      }
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      let j = i; while (j < n && (source[j] === ' ' || source[j] === '\t' || source[j] === '\r')) j++;
      const prev = out.length ? out[out.length - 1] : '\n';
      const next = source[j] || '';
      if (prev === '\n' || next === '\n' || next === '') { i = j; continue; }
      if ((isId(prev) && isId(next)) || (isOp(prev) && isOp(next))) out += ' ';
      i = j; continue;
    }
    if (c === '\n') { if (!out.endsWith('\n')) out += '\n'; i++; continue; }
    out += c; i++;
  }
  return out.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('//')).join('\n');
}

export function buildBundle() {
  const files = ['sim.mjs', 'bob/export/boat-art.mjs', 'render.mjs', 'main.mjs'];
  const parts = files.map((file) => {
    const raw = readFileSync(join(SRC_DIR, file), 'utf8');
    return `/*${file}*/\n${compactSource(stripModuleSyntax(raw))}`;
  });
  const bundle = parts.join('\n');
  if (/<\/script/i.test(bundle)) throw new Error('Bundle contains </script');
  return bundle;
}

export function buildHtml() {
  const template = readFileSync(join(SRC_DIR, 'template.html'), 'utf8');
  const token = '/*__GAME_SCRIPT__*/';
  if (!template.includes(token)) throw new Error('template.html is missing the script placeholder');
  if (!template.includes(`content="${CSP}"`)) throw new Error('template.html CSP meta does not match the required policy');
  const bundle = buildBundle();
  const html = template.replace(token, () => `(function () {\n"use strict";\n${bundle}\n})();`);
  if (/<script\b[^>]*\bsrc=/i.test(html)) throw new Error('Built HTML references an external script');
  if (/<link\b[^>]*\bhref=["']https?:/i.test(html)) throw new Error('Built HTML references an external stylesheet');
  return html;
}

export function build() {
  const html = buildHtml();
  mkdirSync(dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, html, 'utf8');
  return { path: OUT_FILE, bytes: Buffer.byteLength(html, 'utf8') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = build();
  const kb = (out.bytes / 1024).toFixed(1);
  console.log(`Built ${out.path} (${out.bytes} bytes, ${kb} KB)`);
  if (out.bytes > TARGET_BYTES) {
    console.warn(`Warning: bundle exceeds the ${(TARGET_BYTES / 1024).toFixed(0)} KB target`);
    process.exitCode = 1;
  }
}
