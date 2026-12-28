import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const version = (name: string): string =>
  JSON.parse(readFileSync(new URL(`./node_modules/${name}/package.json`, import.meta.url), 'utf8')).version;

const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  // Relative paths, so the site works at https://<name>.github.io/<any-repo-name>/
  base: './',
  define: {
    __ORT_DIR__: JSON.stringify(`runtime/ort-${version('onnxruntime-web')}/`),
    __UCC_DIR__: JSON.stringify(`runtime/uccharan-${version('uccharan')}/`),
    __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ')),
  },
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', 'module', 'browser', 'development|production'] },
  optimizeDeps: { exclude: ['phonon-tts', 'onnxruntime-web', 'uccharan'] },
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1500, rollupOptions: { input: ['index.html', 'studio.html', 'test.html'] } },
  server: { headers: isolation },
  preview: { headers: isolation },
});
