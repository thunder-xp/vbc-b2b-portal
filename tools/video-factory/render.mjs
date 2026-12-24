import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import crypto from 'node:crypto';
import { cache, dir, run, read, file, mkdir, ffmpeg, probe } from './core.mjs';
import { composition } from './composition.mjs';
import { paths, subtitles } from './timeline.mjs';

export const segment = (item) => path.join(item.root, 'scene.mp4');
function signature(item) {
  const { root, audio, ...spec } = item;
  const hash = crypto.createHash('sha256').update(JSON.stringify({ ...spec, voiced: !!audio }));
  const frames = path.join(root, 'frames.json');
  for (const p of [
    frames,
    ...read(frames).map((f) => path.join(item.root, f.image)),
    ...[
      'composition.mjs',
      'render.mjs',
      'timeline.mjs',
      'assets/400444.webp',
      'assets/500014.webp',
      '../../public/brand/novotech-logo-light.webp',
    ].map((f) => path.join(dir, f)),
  ])
    hash.update(fs.readFileSync(p));
  return hash.digest('hex');
}
export async function render(item, preview = false) {
  const target = preview ? path.join(item.root, 'sample.mp4') : segment(item),
    stamp = target + '.key',
    key = signature(item);
  if (!preview && fs.existsSync(target) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === key) {
    console.log('Reuse', item.l, item.id);
    return;
  }
  const draw = await composition(item);
  const started = Date.now();
  const ff = spawn(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-s',
      '1920x1080',
      '-pixel_format',
      'rgba',
      '-framerate',
      preview ? '10' : '30',
      '-i',
      'pipe:0',
      '-an',
      ...(preview ? ['-vf', 'scale=960:540'] : []),
      '-c:v',
      'libx264',
      '-preset',
      preview ? 'ultrafast' : 'veryfast',
      '-crf',
      preview ? '20' : '15',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      target,
    ],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] },
  );
  const done = once(ff, 'close');
  ff.stdin.on('error', () => ff.kill());
  try {
    for (let frame = 0; frame < item.frames; frame += preview ? 3 : 1) {
      const pixels = draw(frame).data();
      // Skia reuses its surface. Wait for the pipe to consume it before drawing again.
      await new Promise((ok, fail) => ff.stdin.write(pixels, (err) => (err ? fail(err) : ok())));
    }
  } finally {
    ff.stdin.end();
  }
  const [code] = await done;
  if (code || (!preview && Number(probe(target).streams[0].nb_frames) !== item.frames))
    throw Error('Failed to encode ' + item.id);
  file(stamp, key);
  console.log(item.l, item.id, ((Date.now() - started) / 1000).toFixed(1) + 's');
}
export function assemble(l, items) {
  const dest = paths(l),
    cwd = path.join(cache, l);
  const voiced = items.filter((s) => s.audio);
  if (voiced.length && voiced.length !== items.length)
    throw Error('Incomplete narration. Supply every WAV or move partial takes outside narration.');
  subtitles(l, items);
  file(path.join(cwd, 'concat.txt'), items.map((s) => 'file ' + s.id + '/scene.mp4').join('\n') + '\n');
  mkdir(path.dirname(dest.main));
  mkdir(path.dirname(dest.small));
  const base = ['-hide_banner', '-loglevel', 'error', '-y'];
  const audio = [];
  if (voiced.length) {
    const stages = items.map(
      (s, i) =>
        '[' +
        (i + 1) +
        ':a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=' +
        (s.frames / 30).toFixed(6) +
        ',asetpts=PTS-STARTPTS[a' +
        i +
        ']',
    );
    audio.push(
      ...items.flatMap((s) => ['-i', s.audio]),
      '-filter_complex',
      stages.join(';') +
        ';' +
        items.map((_, i) => '[a' + i + ']').join('') +
        'concat=n=' +
        items.length +
        ':v=0:a=1,loudnorm=I=-16:LRA=7:TP=-1.8,aresample=48000[voice]',
      '-map',
      '0:v',
      '-map',
      '[voice]',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
    );
  }
  run(
    ffmpeg,
    [
      ...base,
      '-f',
      'concat',
      '-safe',
      '1',
      '-i',
      'concat.txt',
      ...audio,
      '-c:v',
      'copy',
      '-movflags',
      '+faststart',
      dest.main,
    ],
    { cwd },
  );
  run(ffmpeg, [
    ...base,
    '-i',
    dest.main,
    '-vf',
    'scale=1280:720:flags=lanczos',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '17',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    dest.small,
  ]);
}
