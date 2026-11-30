import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

// KEM injects these through its import map; everything else must be bundled.
const sharedModules = new Set([
  'svelte',
  'svelte/internal/client',
  'svelte/internal/disclose-version',
  'svelte/store',
  'svelte/reactivity',
]);

const BUDGET_BYTES = 4 * 1024 * 1024;

function checkClientOutput(): Plugin {
  return {
    name: 'kem-lyrics-client-output',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const entry = bundle['client.js'];
        if (entry?.type !== 'chunk' || !entry.isEntry || !entry.exports.includes('default')) {
          this.error('Expected client.js to be an ESM entry with a default export.');
        }
        let bytes = 0;
        for (const file of Object.values(bundle)) {
          if (file.type !== 'chunk' || !file.fileName.endsWith('.js')) continue;
          for (const id of [...file.imports, ...file.dynamicImports]) {
            if (!Object.hasOwn(bundle, id) && !sharedModules.has(id)) {
              this.error(`Unsupported KEM client import ${JSON.stringify(id)} in ${file.fileName}.`);
            }
          }
          bytes += new TextEncoder().encode(file.code).byteLength;
        }
        if (bytes > BUDGET_BYTES) {
          this.error(`Lyrics client output exceeds the 4 MiB budget (${bytes} bytes).`);
        }
      },
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [tailwindcss(), svelte({ compilerOptions: { runes: true, css: 'injected' } }), checkClientOutput()],
  publicDir: false,
  resolve: { dedupe: ['svelte'] },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    lib: {
      entry: 'src/client.ts',
      formats: ['es'],
      fileName: () => 'client.js',
    },
    rolldownOptions: {
      external: (id) => sharedModules.has(id),
      output: { chunkFileNames: 'chunks/[name]-[hash].js' },
    },
  },
});
