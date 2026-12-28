// Copies the speech runtimes out of node_modules so the site hosts every byte of code itself
// (only the voice models come from Hugging Face). The version is in the path, so the offline
// cache can keep these files forever and an upgrade gets a new address.
import { cp, mkdir, readFile, rm } from 'node:fs/promises';

const version = async (name) =>
  JSON.parse(await readFile(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8')).version;
const from = (path) => new URL(`../node_modules/${path}`, import.meta.url);
const out = new URL('../public/runtime/', import.meta.url);

await rm(out, { recursive: true, force: true });

const ort = new URL(`ort-${await version('onnxruntime-web')}/`, out);
await mkdir(ort, { recursive: true });
for (const build of ['ort-wasm-simd-threaded', 'ort-wasm-simd-threaded.jspi']) {
  for (const ext of ['mjs', 'wasm']) await cp(from(`onnxruntime-web/dist/${build}.${ext}`), new URL(`${build}.${ext}`, ort));
}

const ucc = new URL(`uccharan-${await version('uccharan')}/`, out);
await mkdir(ucc, { recursive: true });
await cp(from('uccharan/dist/uccharan_wasm_bg.wasm'), new URL('uccharan.wasm', ucc));
for (const pack of ['en-us.ucd', 'kokoro-en-us.ucd']) await cp(from(`uccharan/data/${pack}`), new URL(pack, ucc));
