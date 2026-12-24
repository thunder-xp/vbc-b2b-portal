import path from 'node:path';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { run, ffmpeg, ffprobe, dir, out, browserOptions } from './core.mjs';
import { bundle } from './bundle.mjs';
import { capture } from './capture.mjs';
import { plan, scenes, paths } from './timeline.mjs';
import { sheet } from './composition.mjs';
import { render, assemble } from './render.mjs';
import { verify, playback } from './verify.mjs';

const [command, ...args] = process.argv.slice(2);
const opt = (k) => args.find((a) => a.startsWith('--' + k + '='))?.split('=')[1];
const locales = args.includes('--all') ? ['ru', 'ro'] : [opt('locale') || 'ru'];
const ids = scenes.map((s) => s[0]);
const part = opt('id');
const portable = fs.existsSync(path.join(dir, 'studio.json'));
if (
  !['doctor', 'capture', 'preview', 'render', 'verify', 'scene'].includes(command) ||
  locales.some((l) => !['ru', 'ro'].includes(l)) ||
  new Set(ids).size !== ids.length ||
  ids.some((i) => !/^[a-z0-9-]+$/.test(i)) ||
  ((part || command === 'scene') && !ids.includes(part))
)
  throw Error('Check command / locale / id in README');
if (command === 'doctor') {
  for (const bin of [ffmpeg, ffprobe]) console.log(run(bin, ['-version']).split('\n')[0]);
  run('pdftoppm', ['-v']);
  const encoders = run(ffmpeg, ['-encoders']);
  for (const n of ['libx264', 'aac']) if (!encoders.includes(n)) throw Error(n);
  const b = await chromium.launch(browserOptions);
  console.log('Chrome', b.version());
  await b.close();
  for (const f of portable
    ? ['.cache/app.css', '.cache/app.bundle', '.cache/pdf.bundle']
    : [
        '../../node_modules/react/package.json',
        '../../node_modules/pdfmake/package.json',
        '../../app/(partner)/cabinet/page.tsx',
      ])
    fs.accessSync(path.join(dir, f));

  console.log('Node', process.version, 'Mode', portable ? 'offline' : 'source', 'Output', out);
} else if (command === 'verify') {
  verify();
  await playback();
} else {
  let built = portable;
  for (const l of locales) {
    const items = plan(l);
    const missing = items.filter((s) => !fs.existsSync(path.join(s.root, 'frames.json'))).map((s) => s.id);
    const needed = command === 'capture' || command === 'scene' ? (part ? [part] : ids) : missing;
    if (needed.length) {
      if (!built) {
        await bundle();
        built = true;
      }
      await capture(l, needed);
    }
    if (command === 'capture') continue;
    if (command === 'scene') {
      await render(items.find((s) => s.id === part));
      continue;
    }
    if (command === 'preview') {
      await sheet(l, items);
      const sample = items.find((s) => s.id === (part || 'search'));
      await render(sample, true);
      const f = path.join(out, 'Preview', l + '-' + sample.id + '.mp4');
      fs.copyFileSync(path.join(sample.root, 'sample.mp4'), f);
      console.log(paths(l).sheet, f);
      continue;
    }
    for (const s of items) await render(s);
    assemble(l, items);
    await sheet(l, items);
    console.log(paths(l).main);
  }
}
