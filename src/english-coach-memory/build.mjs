#!/usr/bin/env node
// Build self-contained inline bundles for the two English-coach memory widgets.
// No external dependencies, no network, no runtime fetches.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SRC_DIR, '../..');
const OUT_DIR = join(REPO_ROOT, 'static/embeds');

const CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; frame-src 'none'; media-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";

function stripModuleSyntax(source) {
  let out = source;
  out = out.replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  out = out.replace(/^export\s+(?=(?:const|let|var|function|class|async)\b)/gm, '');
  out = out.replace(/^export\s*\{[^}]*\};?\s*$/gm, '');
  if (/\b(?:import|export)\b/.test(out.replace(/\/\/.*$/gm, ''))) {
    const leftover = out
      .split('\n')
      .filter((line) => /^\s*(?:import|export)\b/.test(line))
      .slice(0, 3)
      .join(' | ');
    if (leftover) throw new Error(`Unstripped module syntax: ${leftover}`);
  }
  return out;
}

function buildBundle(widget) {
  const files = [
    'fixture.mjs',
    'engine.mjs',
    'ui-shared.mjs',
    widget === 'compare' ? 'ui-compare.mjs' : 'ui-lifecycle.mjs',
  ];
  const parts = files.map((file) => {
    const raw = readFileSync(join(SRC_DIR, file), 'utf8');
    return `/* ---- ${file} ---- */\n${stripModuleSyntax(raw)}`;
  });
  const bundle = parts.join('\n\n');
  if (/<\/script/i.test(bundle)) throw new Error('Bundle contains </script');
  return bundle;
}

function buildHtml({ widget, title }) {
  const css = readFileSync(join(SRC_DIR, 'styles.css'), 'utf8');
  const bundle = buildBundle(widget);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="data:,">
<title>${title}</title>
<style>
${css}
</style>
</head>
<body>
<div id="app"></div>
<noscript>This offline widget needs JavaScript enabled to run the deterministic simulation. It makes no network requests.</noscript>
<script>
(function () {
"use strict";
${bundle}
})();
</script>
</body>
</html>
`;
}

export const BUILT_FILES = {
  compare: {
    widget: 'compare',
    title: 'How does the coach remember? — offline deterministic simulation',
    path: join(OUT_DIR, 'english-coach-memory-compare.html'),
  },
  lifecycle: {
    widget: 'lifecycle',
    title: 'Can the coach really forget? — offline deterministic simulation',
    path: join(OUT_DIR, 'english-coach-memory-lifecycle.html'),
  },
};

export function buildWidget(kind) {
  const spec = BUILT_FILES[kind];
  if (!spec) throw new Error(`Unknown widget: ${kind}`);
  const html = buildHtml(spec);
  mkdirSync(dirname(spec.path), { recursive: true });
  writeFileSync(spec.path, html, 'utf8');
  return { path: spec.path, bytes: Buffer.byteLength(html, 'utf8') };
}

export function buildAll() {
  return {
    compare: buildWidget('compare'),
    lifecycle: buildWidget('lifecycle'),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = buildAll();
  console.log(`Built ${out.compare.path} (${out.compare.bytes} bytes)`);
  console.log(`Built ${out.lifecycle.path} (${out.lifecycle.bytes} bytes)`);
}
