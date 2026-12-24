import path from 'node:path';
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { read, repo, dir, file } from './core.mjs';
import { shots, keys, paths } from './timeline.mjs';

const white = '#ffffff',
  ink = '#071a45',
  blue = '#074fe5',
  yellow = '#ffd600';
const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(v, max));
const ease = (t) => ((t = clamp(t)), t * t * (3 - 2 * t));
const mix = (a, b, t) => a + (b - a) * t;
const asset = (f) => loadImage(path.join(dir, f));
const fontDir = path.join(process.env.WINDIR || 'C:/Windows', 'Fonts');
for (const [f, n] of [
  ['segoeui', 'UI'],
  ['segoeuib', 'Strong'],
])
  if (!GlobalFonts.registerFromPath(path.join(fontDir, f + '.ttf'), n)) throw Error('Missing Segoe UI');
function block(c, x, y, w, h, r, color) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = color;
  c.fill();
}
function label(c, t, x, y, size, color = white, align = 'left', max = 1800, font = 'Strong') {
  c.textBaseline = 'middle';
  c.textAlign = align;
  c.fillStyle = color;
  c.font = size + 'px ' + font;
  c.fillText(t, x, y, max);
}
function crop(c, x, y, w, h, r) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.clip();
}
function pointer(c, x, y, t, touch) {
  const k = clamp(t * 2.7);
  c.save();
  c.translate(x, y);
  if (k > 0 && k < 1) {
    c.beginPath();
    c.arc(0, 0, (touch ? 30 : 16) + 30 * k, 0, Math.PI * 2);
    c.fillStyle = 'rgba(255,214,0,' + 0.43 * (1 - k) + ')';
    c.fill();
    c.strokeStyle = yellow;
    c.lineWidth = 5 * (1 - k);
    c.stroke();
  }
  if (!touch) {
    c.scale(1 - 0.17 * Math.sin(k * Math.PI), 1 - 0.17 * Math.sin(k * Math.PI));
    c.beginPath();
    c.moveTo(0, 0);
    for (const [u, v] of [
      [5, 37],
      [14, 28],
      [23, 44],
      [31, 40],
      [22, 24],
      [35, 22],
    ])
      c.lineTo(u, v);
    c.closePath();
    c.fillStyle = ink;
    c.fill();
    c.strokeStyle = white;
    c.lineJoin = 'round';
    c.lineWidth = 3;
    c.stroke();
  }
  c.restore();
}
const views = {
  dashboard: [
    [720, 285, 1440],
    [860, 296, 1160],
    [849, 405, 1180],
  ],
  search: [
    [720, 310, 1440],
    [622, 180, 838],
    [616, 176, 830],
    [616, 176, 830],
    [649, 374, 841],
    [840, 569, 1200],
  ],
  cart: [
    [720, 300, 1440],
    [742, 373, 980],
    [943, 191, 995],
    [833, 397, 1214],
  ],
  repeat: [
    [831, 338, 1210],
    [734, 393, 960],
    [734, 393, 960],
    [734, 393, 960],
    [741, 432, 980],
    [845, 508, 1190],
  ],
  estimate: [
    [1074, 408, 727],
    [776, 330, 970],
    [851, 305, 1180],
    [850, 632, 1180],
    [851, 323, 1180],
    [871, 639, 875],
    [954, 504, 950],
    [1000, 708, 880],
    [846, 398, 905],
  ],
  multi: [
    [837, 372, 1205],
    [837, 370, 1205],
    [837, 370, 1205],
  ],
  finance: [
    [844, 429, 1192],
    [807, 475, 1090],
    [851, 352, 1180],
    [844, 337, 1192],
  ],
};
function devices(c, screen, phone, x, y, w) {
  const h = w * 0.625;
  block(c, x - 18, y - 18, w + 36, h + 36, 30, '#06122c');
  block(c, x - 13, y - 13, w + 26, h + 26, 26, '#182c50');
  c.save();
  crop(c, x, y, w, h, 14);
  c.drawImage(screen, x, y, w, h);
  c.restore();
  block(c, x - 83, y + h + 12, w + 166, 26, 13, '#c4d6ef');
  block(c, x + w * 0.39, y + h + 12, w * 0.22, 10, 5, '#819bc4');
  if (phone) handset(c, phone, x + w - 189, y + 166, 266);
}
function handset(c, img, x, y, w) {
  const h = (w * 844) / 390;
  block(c, x - 14, y - 14, w + 28, h + 28, 44, '#849dc3');
  block(c, x - 11, y - 11, w + 22, h + 22, 41, '#061330');
  c.save();
  crop(c, x, y, w, h, 31);
  c.drawImage(img, x, y, w, h);
  c.restore();
}
export async function composition(item) {
  const { id, l, root, frames, title, index } = item,
    ro = l === 'ro',
    time = shots[id];
  const list = read(path.join(root, 'frames.json'));
  if (list.length !== (id === 'final' ? 2 : time.length)) throw Error('Shot count ' + id);
  const images = await Promise.all(list.map((s) => loadImage(path.join(root, s.image))));
  const brand = await loadImage(path.join(repo, 'public/brand/novotech-logo-light.webp'));
  const opening = id === 'intro' || id === 'final',
    final = id === 'final';
  const [camera, network] = opening
    ? await Promise.all([asset('assets/400444.webp'), asset('assets/500014.webp')])
    : [];
  const canvas = createCanvas(1920, 1080),
    c = canvas.getContext('2d');
  const grad = c.createLinearGradient(0, 1080, 1800, 0);
  grad.addColorStop(0, '#051636');
  grad.addColorStop(0.52, opening ? '#09358e' : '#082562');
  grad.addColorStop(1, blue);
  const demo = ro ? 'Date demonstrative' : 'Демонстрационные данные';
  function cover(t, reveal) {
    c.save();
    c.fillStyle = '#ffffff0b';
    c.beginPath();
    c.arc(1570, 349, 805 + 50 * t, 0, 7);
    c.fill();
    c.fillStyle = '#6eb5ff16';
    c.beginPath();
    c.arc(1550, 383, 609 + 25 * t, 0, 7);
    c.fill();
    c.drawImage(brand, 79, 56, 210, 210);
    label(c, 'B2B', 322, 160, 103);
    block(c, 94, 351, 78, 9, 4, yellow);
    const words = ro
      ? ['Mai mult timp', 'pentru afacerea', 'dumneavoastră']
      : ['Больше времени', 'для вашего', 'бизнеса'];
    for (const [i, s] of words.entries())
      label(c, s, 90, 443 + i * 99, 82, i === 2 ? yellow : white, 'left', 701);
    c.save();
    c.globalAlpha = reveal;
    devices(
      c,
      images[0],
      final ? images[1] : null,
      849 - 16 * t + 90 * (1 - reveal),
      174 - 10 * t,
      938 + 22 * t,
    );
    c.restore();
    if (final) {
      block(c, 90, 767, 625, 98, 19, yellow);
      label(c, 'www.nsd.md/cabinet', 403, 811, 49, ink, 'center');
    } else {
      c.save();
      c.shadowColor = '#00143788';
      c.shadowBlur = 28;
      c.shadowOffsetY = 18;
      c.drawImage(network, 1164, 518 - 9 * t, 612, 612);
      c.drawImage(camera, 760 - 21 * t, 528 - 12 * t, 449, 449);
      c.restore();
    }
    label(c, demo, final ? 1510 : 1823, 917, 24, '#c3d9ff', 'right', 550, 'UI');
    c.restore();
  }
  function panel(j, t, elapsed, remain) {
    const s = list[j],
      im = images[j],
      box = s.box;
    const x = 48,
      y = 110,
      w = 1824,
      h = 806;
    c.save();
    if (s.pdf) {
      const width = 1230 + 14 * t;
      block(c, 960 - width / 2 - 15, y, width + 30, h, 18, white);
      c.save();
      crop(c, 960 - width / 2, y + 5, width, h - 10, 15);
      c.drawImage(im, 960 - width / 2, y - 24 - 6 * t, width, (width * im.height) / im.width);
      c.restore();
      label(c, 'PDF', 159, 474, 58, white, 'center');
      block(c, 105, 535, 108, 7, 3, yellow);
      c.restore();
      return;
    }
    const phone = s.mobile;
    if (phone) {
      const px = 368,
        py = 122,
        pw = 360;
      handset(c, im, px, py, pw);
      const z = 1.14 + 0.024 * t,
        scale = z * 1.95;
      const cy = j === 4 ? 462 : j === 5 ? 690 : 324;
      c.save();
      crop(c, 909, 178, 857, 671, 30);
      c.drawImage(
        im,
        899,
        Math.min(178, Math.max(849 - 844 * scale, 510 - cy * scale)),
        390 * scale,
        844 * scale,
      );
      c.restore();
      if (box && s.click)
        pointer(
          c,
          px + ((box.x + box.width * 0.5) * pw) / 390,
          py + ((box.y + box.height * 0.52) * pw) / 390,
          0.31 - remain,
          true,
        );
      c.restore();
      return;
    }
    const prev = Math.max(0, j - 1),
      camera = views[id][j];
    const smooth =
      (id === 'search' && [1, 2, 3, 5].includes(j)) ||
      (id === 'cart' && j === 1) ||
      (id === 'repeat' && [2, 3, 4, 5].includes(j)) ||
      id === 'multi' ||
      (id === 'dashboard' && j === 1);
    const [cx, cy, width] = camera.map((v, k) =>
      smooth ? mix(views[id][prev][k], v, ease(elapsed / 0.55)) : v,
    );
    const z =
        (w / width) * (1 + 0.022 * (smooth ? ease(elapsed / 0.55) * t + (1 - ease(elapsed / 0.55)) : t)),
      left = x - clamp(cx * z - w * 0.5, 0, 1440 * z - w),
      top = y - clamp(cy * z - h * 0.5, 0, 900 * z - h);
    crop(c, x, y, w, h, 22);
    c.drawImage(im, left, top, 1440 * z, 900 * z);
    if (
      box &&
      box.height < 180 &&
      id !== 'finance' &&
      id !== 'multi' &&
      (s.click || (id === 'estimate' && j === 6) || (id === 'dashboard' && j === 1))
    ) {
      const u = left + box.x * z,
        v = top + box.y * z,
        bw = box.width * z,
        bh = box.height * z;
      const opacity = ease(elapsed / 0.28) * ease(remain / 0.13);
      c.save();
      c.globalAlpha = opacity;
      c.beginPath();
      c.rect(x, y, w, h);
      c.roundRect(u - 9, v - 9, bw + 18, bh + 18, 12);
      c.fillStyle = '#061d491c';
      c.fill('evenodd');
      c.beginPath();
      c.roundRect(u - 8, v - 8, bw + 16, bh + 16, 12);
      c.strokeStyle = box.width < 60 ? blue : '#ffcc00';
      c.lineWidth = 4;
      c.stroke();
      c.restore();
    }
    if (
      box &&
      (s.click ||
        id === 'repeat' ||
        id === 'multi' ||
        (id === 'cart' && j === 0) ||
        (id === 'search' && j < 4))
    ) {
      const a = id === 'repeat' && j > 1 && j < 5 ? 1 : ease(elapsed / 0.53),
        u = left + (box.x + box.width * 0.63) * z,
        v = top + (box.y + box.height * 0.6) * z;
      const target = list[j + 1]?.box;
      const next = id === 'repeat' && j >= 2 && j < 4 ? ease((0.66 - remain) * 1.6) : 0;
      const px = mix(u, target ? left + (target.x + target.width / 2) * z : u, next);
      const py = mix(v, target ? top + (target.y + target.height / 2) * z : v, next);
      pointer(
        c,
        px + (1 - a) * (px > 1000 ? -152 : 152),
        py + (1 - a) * 95,
        s.click ? 0.32 - remain : -1,
        false,
      );
    }
    c.restore();
  }
  return (frame, poster = false) => {
    const t = frame / frames,
      sec = frame / 30;
    c.fillStyle = grad;
    c.fillRect(0, 0, 1920, 1080);
    if (opening) cover(ease(t), poster || final ? 1 : ease((sec - 0.2) / 1.2));
    else {
      const j = time.findLastIndex((a) => a <= t),
        elapsed = sec - (time[j] * frames) / 30,
        remain = (((time[j + 1] ?? 1) - t) * frames) / 30;
      c.drawImage(brand, 51, 2, 108, 108);
      block(c, 189, 33, 5, 45, 2, yellow);
      label(c, title, 226, 50, 43, white, 'left', 1120);
      label(c, demo, 1864, 53, 28, '#e0ecff', 'right', 470, 'UI');
      const progress = (t - time[j]) / ((time[j + 1] ?? 1) - time[j]);
      const continuous =
        id === 'multi' ||
        (id === 'repeat' && j > 1 && j < 5) ||
        (id === 'search' && [1, 2, 3, 5].includes(j));
      if (j && elapsed < 0.185 && !continuous) {
        panel(j - 1, 1, 1, 0);
        c.save();
        c.globalAlpha = ease(elapsed / 0.185);
        panel(j, progress, elapsed, remain);
        c.restore();
      } else panel(j, progress, elapsed, remain);
    }
    if (!poster) {
      const text = item.captions.find((x) => frame >= x.start && frame < x.end).t.split('\n');
      if (opening) {
        c.fillStyle = '#04133199';
        c.fillRect(0, 940, 1920, 140);
      }
      for (const [i, s] of text.entries())
        label(c, s, 960, 997 + (i - (text.length - 1) * 0.5) * 61, 49, white, 'center', 1740);
      block(c, 0, 1073, 1920, 7, 0, '#548ada55');
      block(c, 0, 1073, (1920 * (index + t)) / 9, 7, 0, yellow);
      if (!opening && (frame < 7 || frames - frame < 7)) {
        c.fillStyle = 'rgba(20,73,170,' + 0.25 * (1 - Math.min(frame, frames - frame) / 7) + ')';
        c.fillRect(0, 0, 1920, 1080);
      }
    }
    return canvas;
  };
}
export async function sheet(l, items) {
  const grid = createCanvas(1920, 1080),
    g = grid.getContext('2d');
  for (const item of items) {
    const draw = await composition(item);
    if (item.index === 0) file(paths(l).cover, draw(24, true).toBuffer('image/png'));
    g.drawImage(
      draw(Math.round(keys[item.index] * item.frames)),
      (item.index % 3) * 640,
      Math.floor(item.index / 3) * 360,
      640,
      360,
    );
  }
  file(paths(l).sheet, grid.toBuffer('image/png'));
}
