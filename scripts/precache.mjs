// Lists the built files for the service worker: small ones are saved up front, the large
// speech runtimes when they are first used.
import { readdir, stat, writeFile } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('//', '/').slice(dist.pathname.length));
const precache = ['./'];
const onDemand = [];
for (const file of files) {
  if (['index.html', 'sw.js', 'precache.json'].includes(file)) continue;
  const { size } = await stat(new URL(file, dist));
  (size < 500_000 ? precache : onDemand).push(file);
}
await writeFile(new URL('precache.json', dist), JSON.stringify({ precache, onDemand }));
