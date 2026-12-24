import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ff from '@ffmpeg-installer/ffmpeg';
import fp from '@ffprobe-installer/ffprobe';
export const dir = path.dirname(fileURLToPath(import.meta.url)),
  repo = path.resolve(dir, '../..');
export const cache = path.join(dir, '.cache'),
  out = path.resolve(
    process.env.VIDEO_OUTPUT || path.join(os.homedir(), 'Documents/Novotech/Video-Factory/01-Presentation'),
  );
if (
  path.relative(repo, out).split(path.sep)[0] !== '..' &&
  !path.isAbsolute(path.relative(repo, out)) &&
  !fs.existsSync(path.join(dir, 'studio.json'))
)
  throw Error('Choose an output outside the checkout');
export const ffmpeg = process.env.FFMPEG || ff.path,
  ffprobe = process.env.FFPROBE || fp.path;
export const mkdir = (p) => (fs.mkdirSync(p, { recursive: true }), p);
export const file = (p, v) => {
  mkdir(path.dirname(p));
  fs.writeFileSync(p, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v, null, 2));
};
export const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
export function run(bin, args, opts = {}) {
  const r = spawnSync(bin, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 40e6, ...opts });
  if (r.status !== 0) throw Error(r.error?.message || r.stderr?.slice(-1500) || bin);
  return r.stdout;
}
export const probe = (f) =>
  JSON.parse(run(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]));
export const browserOptions = {
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-networking', '--disable-extensions', '--font-render-hinting=none'],
};
export const catalog = [
  ['400444', 'DH-IPC-HDW2449T-S-IL', 940, 4],
  ['130237', 'DHI-NVR2108HS-4KS3', 1640, 1],
  ['500014', 'DH-PFS3006-4ET-60', 920, 1],
  ['800105', 'ST2000VX016', 1350, 1],
  ['100039', 'Conector RJ-45', 5, 10],
  ['400448', 'DH-IPC-HFW2449S-S-IL', 1430, 2],
];
export async function assets() {
  for (const [sku, model] of catalog) {
    const dest = path.join(dir, 'assets', sku + '.webp');
    if (fs.existsSync(dest)) continue;
    const r = await fetch('https://www.nsd.md/api/public-retail/search?lang=ru&q=' + sku, {
      redirect: 'error',
    });
    const product = (await r.json()).data.find((p) => p.sku === sku && p.name === model);
    if (!product) throw Error('Missing public SKU ' + sku);
    const u = new URL(product.imageUrl);
    if (
      u.origin !== 'https://psfbmdfezgyruscqbqbn.supabase.co' ||
      !u.pathname.startsWith('/storage/v1/object/public/catalog-normalized-images/') ||
      u.search
    )
      throw Error('Unexpected image host');
    const img = await fetch(u, { redirect: 'error' });
    if (!img.ok || !img.headers.get('content-type').startsWith('image/')) throw Error('Photo ' + sku);
    file(dest, Buffer.from(await img.arrayBuffer()));
    console.log('Photo', model);
  }
  file(path.join(cache, 'products.json'), catalog);
}
