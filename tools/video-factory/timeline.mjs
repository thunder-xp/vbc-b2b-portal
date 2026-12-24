import path from 'node:path';
import fs from 'node:fs';
import { dir, cache, out, read, probe, file } from './core.mjs';
export const scenes = read(path.join(dir, 'scenes.json'));
export const shots = {
  intro: [0],
  dashboard: [0, 0.36, 0.68],
  search: [0, 0.105, 0.17, 0.34, 0.5, 0.715],
  cart: [0, 0.095, 0.257, 0.39, 0.61, 0.785, 0.858],
  repeat: [0, 0.26, 0.39, 0.485, 0.565, 0.699],
  estimate: [0, 0.1, 0.215, 0.3, 0.405, 0.505, 0.605, 0.69, 0.79, 0.875],
  multi: [0, 0.33, 0.655],
  finance: [0, 0.245, 0.47, 0.765],
  final: [0],
};
export const keys = [0.47, 0.18, 0.79, 0.75, 0.86, 0.93, 0.43, 0.58, 0.77];
export const name = (l) => 'NOVOTECH-B2B-Presentation-' + l.toUpperCase();
export function paths(l) {
  const code = l.toUpperCase(),
    n = name(l);
  return {
    main: path.join(out, code, n + '-1080p.mp4'),
    small: path.join(out, 'Telegram', n + '-Telegram.mp4'),
    cover: path.join(out, 'Covers', 'NOVOTECH-B2B-Cover-' + code + '.png'),
    sheet: path.join(out, 'Preview', n + '-Scenes.png'),
    sub: path.join(out, 'Subtitles', n),
  };
}
export function plan(l) {
  const i = Number(l === 'ro');
  return scenes.map(([id, ...s], index) => {
    const root = path.join(cache, l, id),
      track = path.join(dir, 'narration', l, id + '.wav');
    const audio = fs.existsSync(track) ? track : null;
    const seconds = audio ? Number(probe(audio).format.duration) + 0.24 : s[i];
    const frames = Math.round(seconds * 30),
      lines = s[4 + i].split('|');
    const groups = lines.length === 5 ? [1, 2, 2] : lines.length === 4 ? [2, 2] : [1, 2];
    const phrases = groups.map((n) => lines.splice(0, n).join('\n'));
    const captions = [];
    let start = 0;
    const weights =
        id === 'estimate'
          ? [0.205, 0.49, 0.305]
          : id === 'dashboard'
            ? [0.36, 0.64]
            : phrases.map((t) => Math.pow(t.length, 0.68)),
      sum = weights.reduce((a, b) => a + b);
    for (const [j, t] of phrases.entries()) {
      const end = j === phrases.length - 1 ? frames : Math.round(start + (weights[j] * frames) / sum);
      captions.push({ start, end, t });
      start = end;
    }
    return { id, index, l, title: s[2 + i], root, audio, frames, captions };
  });
}
function timestamp(f, sep) {
  return new Date(Math.round((f * 1000) / 30)).toISOString().slice(11, 23).replace('.', sep);
}
export function subtitles(l, items) {
  for (const ext of ['srt', 'vtt']) {
    const v = ext === 'vtt',
      stamp = (f) => timestamp(f, v ? '.' : ',');
    let offset = 0,
      i = 0,
      txt = v ? 'WEBVTT\n\n' : '';
    for (const item of items) {
      for (const { start, end, t } of item.captions) {
        txt += ++i + '\n' + stamp(start + offset) + ' --> ' + stamp(end + offset) + '\n' + t + '\n\n';
      }
      offset += item.frames;
    }
    file(paths(l).sub + '.' + ext, txt);
  }
}
