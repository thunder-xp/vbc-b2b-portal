import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { ffmpeg, probe, out, file, browserOptions } from './core.mjs';
import { plan, paths } from './timeline.mjs';

export const gallery = path.join(out, 'NOVOTECH-Video-Factory.html');
const rel = (f) => path.relative(out, f).replaceAll('\\', '/');
function media(f, items, width) {
  const { streams, format } = probe(f),
    v = streams.find((t) => t.codec_type === 'video'),
    a = streams.find((t) => t.codec_type === 'audio');
  const frames = items.reduce((sum, s) => sum + s.frames, 0);
  assert.equal(v.width, width);
  assert.equal(v.height, (width * 9) / 16);
  assert.equal(v.codec_name, 'h264');
  assert.equal(v.pix_fmt, 'yuv420p');
  assert.equal(v.r_frame_rate, '30/1');
  assert.equal(Number(v.nb_frames), frames);
  assert.ok(Math.abs(Number(format.duration) - frames / 30) < 0.12 && frames >= 2400 && frames <= 3150);
  assert.equal(!!a, !!items[0].audio);
  if (a) {
    assert.equal(a.codec_name, 'aac');
    assert.equal(a.sample_rate, '48000');
  }
  const bytes = fs.readFileSync(f);
  assert.ok(bytes.indexOf('moov') > 0 && bytes.indexOf('moov') < bytes.indexOf('mdat'));
  const args = [
    '-nostdin',
    '-hide_banner',
    '-nostats',
    '-xerror',
    '-i',
    f,
    '-vf',
    'blackdetect=d=0.03:pix_th=0.04,freezedetect=n=-65dB:d=1.5',
  ];
  if (a) args.push('-af', 'ebur128=peak=true');
  const result = spawnSync(ffmpeg, [...args, '-f', 'null', '-'], {
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 10e6,
  });
  assert.equal(result.status, 0, result.stderr.slice(-700));
  assert.doesNotMatch(result.stderr, /black_start:|freeze_start:/);
  if (a) {
    const info = result.stderr.split('Summary:').at(-1);
    assert.ok(
      Number(info.match(/Peak:\s+(-?[.\d]+)/)?.[1]) <= -1 &&
        Math.abs(Number(info.match(/I:\s+(-?[.\d]+)/)?.[1]) + 16) < 1.5,
      info,
    );
  }
  const r = { file: rel(f), seconds: frames / 30, MB: +(bytes.length / 1e6).toFixed(2), frames, voice: !!a };
  console.log(r);
  return r;
}
export function verify() {
  let sections = '';
  for (const l of ['ru', 'ro']) {
    const p = paths(l),
      items = plan(l);
    for (const img of [p.cover, p.sheet]) {
      const s = probe(img).streams[0];
      assert.equal(s.width, 1920);
      assert.equal(s.height, 1080);
    }
    for (const ext of ['srt', 'vtt']) {
      const content = fs
        .readFileSync(p.sub + '.' + ext, 'utf8')
        .trim()
        .replace(/^WEBVTT\s+/, '')
        .split('\n\n');
      const cues = items.flatMap((s) => s.captions);
      assert.equal(content.length, cues.length);
      for (const [i, t] of content.entries()) {
        const [num, stamp, ...lines] = t.split('\n');
        assert.equal(+num, i + 1);
        assert.ok(lines.length <= 2);
        assert.ok(stamp.includes(' --> '));
        assert.equal(lines.join('\n'), cues[i].t);
        if (l === 'ro') assert.doesNotMatch(t, /[а-яё]/i);
      }
    }
    let cards = '';
    for (const [n, f] of [p.main, p.small].entries()) {
      const r = media(f, items, n ? 1280 : 1920);
      cards += `<article><video controls preload="metadata" playsinline poster="${rel(p.cover)}" src="${r.file}"></video>
 <h3><a href="${r.file}">${n ? 'Telegram · 720p' : 'Full HD · 1080p'} ↗</a></h3>
 <p>${r.seconds.toFixed(1)} с · ${r.MB} МБ · ${r.voice ? 'С озвучкой' : 'Без звука'} · Вшитые субтитры</p></article>`;
    }
    sections += `<section><h2>${l === 'ru' ? 'Русский' : 'Română'}</h2><div>${cards}</div>
 <nav><a href="${rel(p.cover)}">Обложка</a><a href="${rel(p.sub)}.srt">SRT</a><a href="${rel(p.sub)}.vtt">WebVTT</a></nav>
 <details><summary>Контрольные кадры · 9 сцен</summary><a href="${rel(p.sheet)}"><img alt="9 сцен ${l}" src="${rel(p.sheet)}"></a></details></section>`;
  }
  file(
    gallery,
    `<!DOCTYPE html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>NOVOTECH B2B • Video Factory</title>
 <style>*{box-sizing:border-box}body{margin:0 auto;max-width:1550px;padding:4vw;color:#fff;background:linear-gradient(150deg,#082762,#05142f 56%);font:17px "Segoe UI",sans-serif}header{color:#ffd600;font-weight:700;letter-spacing:3px}h1{font-size:clamp(34px,5vw,77px);margin:8px 0 34px}h2{font-size:32px}div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,425px),1fr));gap:26px}article{min-width:0}img,video{width:100%;aspect-ratio:16/9;border-radius:12px;background:#082562}a{color:inherit;text-underline-offset:5px}h3{margin:15px 0 0}p{color:#bdd1f8;margin:8px 0}summary,nav{cursor:pointer;padding:15px 0;color:#ffdc38}nav{display:flex;gap:26px}section{border-top:1px solid #496389;padding-bottom:24px}img{margin-top:16px}</style>
 <header>VIDEO FACTORY &nbsp; / &nbsp; 01</header><h1>NOVOTECH B2B</h1>${sections}</html>`,
  );
}
export async function playback() {
  const b = await chromium.launch(browserOptions);
  try {
    const page = await b.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(pathToFileURL(gallery).href);
    assert.equal(await page.locator('video').count(), 4);
    await page.locator('video').evaluateAll(async (videos) => {
      for (const v of videos) {
        v.muted = true;
        await v.play();
        if (!v.videoWidth || !v.duration) throw Error('Decode');
        for (const time of [1, v.duration * 0.52, v.duration - 0.45]) {
          await new Promise((ok, fail) => {
            v.onseeked = ok;
            v.onerror = fail;
            v.currentTime = time;
          });
          await new Promise((ok) => v.requestVideoFrameCallback(ok));
        }
        v.pause();
      }
      for (const img of document.images) await img.decode();
    });
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.deepEqual(errors, []);
    console.log('Chrome playback OK', gallery);
  } finally {
    await b.close();
  }
}
