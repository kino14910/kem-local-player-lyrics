import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { parseSync } from 'vite';
import pkg from '../package.json' with { type: 'json' };
import manifest from '../manifest.json' with { type: 'json' };

const root = new URL('../dist/', import.meta.url);
const shared = new Set([
  'svelte',
  'svelte/internal/client',
  'svelte/internal/disclose-version',
  'svelte/store',
  'svelte/reactivity',
]);

test('installs independently of any specific playback plugin ID', () => {
  assert.equal(manifest.id, 'local-lyrics');
  assert.equal(manifest.apiVersion, 1);
  assert.equal(manifest.host, './host.mjs');
  assert.equal(manifest.client.requires, undefined);
  assert.ok(
    pkg.files.includes('dist/') &&
      pkg.files.includes('host.mjs') &&
      pkg.files.includes('manifest.json') &&
      pkg.files.includes('config.json'),
  );
  assert.deepEqual(pkg.dependencies ?? {}, {});
});

test('ships one ESM entry with only KEM-shared bare imports', async () => {
  const files = new Set();
  async function list(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await list(new URL(entry.name + '/', dir));
      else files.add(new URL(entry.name, dir).href);
    }
  }
  await list(root);
  assert.ok(files.size > 1, 'music metadata parser must be split into chunks');

  const visited = new Set();
  const bare = new Set();
  async function visit(url) {
    // URL objects have reference identity; circular chunk graphs must be keyed
    // by their canonical href or traversal never terminates.
    const href = url.href;
    if (visited.has(href)) return;
    visited.add(href);
    const code = await readFile(url, 'utf8');
    const { module, errors } = parseSync(url.pathname, code);
    assert.deepEqual(errors, []);
    for (const ref of [
      ...module.staticImports.map((item) => item.moduleRequest.value),
      ...module.staticExports.flatMap((item) => item.entries.map((entry) => entry.moduleRequest?.value).filter(Boolean)),
      ...module.dynamicImports.map((item) => {
        const [statement] = parseSync(url.pathname, code.slice(item.moduleRequest.start, item.moduleRequest.end)).program.body;
        return statement.expression.value;
      }),
    ]) {
      if (ref.startsWith('./') || ref.startsWith('../')) await visit(new URL(ref, url));
      else {
        assert.ok(shared.has(ref), `Unsupported bare import ${ref}`);
        bare.add(ref);
      }
    }
    assert.ok(new TextEncoder().encode(code).byteLength < 4 * 1024 * 1024);
  }

  await visit(new URL('client.js', root));
  assert.deepEqual(visited, files);
  assert.ok(bare.has('svelte/internal/client'));
  for (const name of ['@kem/plugin-api', '@kem/client-api']) {
    assert.equal(bare.has(name), false, 'public API types must be erased');
  }
});

test('never exposes a global service bridge', async () => {
  const client = await readFile(new URL('client.js', root), 'utf8');
  assert.doesNotMatch(client, /globalThis\.kem|window\.kem(?:Lyrics|Desktop)|__KEM_LYRICS/);
});
