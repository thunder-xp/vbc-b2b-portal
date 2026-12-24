import { makePdf } from './pdf.mjs';
import { chromium } from 'playwright-core';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { repo, dir, cache, browserOptions, file } from './core.mjs';
const host = 'http://127.0.0.1:3139';
export async function session(browser, locale, mobile = false) {
  const token = crypto.randomUUID(),
    errors = [];
  const context = await browser.newContext({
    locale: locale === 'ru' ? 'ru-RU' : 'ro-RO',
    timezoneId: 'Europe/Chisinau',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 3 : 2,
    serviceWorkers: 'block',
    extraHTTPHeaders: { 'x-demo': token },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  page.on('pageerror', (err) => errors.push(err.stack?.slice(0, 480) || err.message));
  await context.route('**/*', async (r) => {
    const q = r.request(),
      u = new URL(q.url()),
      p = u.pathname;
    if (u.origin !== host || q.headers()['x-demo'] !== token) return r.abort();
    if (p === '/api/catalog/search')
      return r.fulfill({
        json: {
          success: true,
          data: await page.evaluate((q) => window.demo.search(q), u.searchParams.get('q') || ''),
        },
      });
    if (p === '/api/internal/access-risk/telemetry') return r.fulfill({ status: 204 });
    if (p.startsWith('/api/')) {
      errors.push('Unexpected request ' + p);
      return r.abort();
    }
    if (q.method() !== 'GET') return r.abort();
    if (q.resourceType() === 'document' && /^\/cabinet(\/|$)/.test(p))
      return r.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="${locale}"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><body><main id="demo"></main><script src="/app.js"></script></body></html>`,
      });
    if (/^\/app\.(css|js)$/.test(p))
      return r.fulfill({
        path: path.join(cache, p === '/app.js' ? 'app.bundle' : p),
        contentType: p === '/app.js' ? 'application/javascript' : 'text/css',
      });
    if (/^\/[a-zA-Z0-9_./-]+\.(webp|svg|png|jpg|woff2)$/.test(p) && !p.includes('..')) {
      const f = path.join(p.startsWith('/assets/') ? dir : path.join(repo, 'public'), p);
      if (fs.existsSync(f)) return r.fulfill({ path: f });
    }
    console.log('blocked', p);
    return r.abort();
  });
  await page.clock.setFixedTime(new Date('2026-12-24T11:00:00Z'));
  const go = async (route) => {
    await page.goto(host + '/cabinet' + route);
    await page
      .locator('[data-partner-content]')
      .waitFor({ state: 'attached', timeout: 1700 })
      .catch(() => {});
  };
  return { page, context, errors, go };
}

export async function shoot(browser, locale, id, mobile = false) {
  const { page, context, errors, go } = await session(browser, locale, mobile);
  const dest = path.join(cache, locale, id),
    ro = locale === 'ro',
    frames = [];
  const loc = (q) => page.locator(q).first(),
    match = (q) => page.getByText(q, { exact: true }).first();
  const body = loc('[data-partner-content]');
  const settle = async () => {
    await body.waitFor();
    await page.waitForTimeout(330);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        [...document.images]
          .filter((im) => im.getBoundingClientRect().top < innerHeight)
          .map((im) => im.decode()),
      );
      const text = document.querySelector('[data-partner-portal]').innerText;
      if (
        /NaN|undefined|@|https?:|[\w.+-]+@[\w.-]+/.test(text) ||
        (document.documentElement.lang === 'ro' && /[а-яё]/i.test(text))
      )
        throw Error('Check localization ' + text.slice(0, 200));
    });
    if (errors.length) throw Error(errors[0]);
  };
  const snap = async (name, target, zoom = 1, click = false) => {
    await settle();
    const box = target ? await target.boundingBox() : null;
    if (target && !box) throw Error('Missing focus ' + name);
    const image = (mobile ? 'mobile-' : '') + name + '.png';
    await page.screenshot({ path: path.join(dest, image), animations: 'disabled', caret: 'hide' });
    frames.push({ image, box, zoom, click, mobile });
  };
  const center = (el) => el.evaluate((n) => n.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const nav = async (link) => {
    await link.click();
    await page.waitForLoadState();
    await settle();
  };
  const sku = loc('a[title="DH-IPC-HDW2449T-S-IL"]');
  try {
    switch (id) {
      case 'intro':
      case 'final':
      case 'dashboard': {
        await go('');
        await snap('home');
        if (id === 'dashboard') {
          const hero = loc('[data-dashboard-workspace] a[href*="estimates/new"]');
          await snap('hero', hero, 1.22);
          await center(sku);
          await snap('picks', sku, 1.17);
        }
        if (id === 'final' && !mobile) frames.push(...(await shoot(browser, locale, id, true)));
        break;
      }
      case 'search': {
        await go('/catalog');
        const field = loc('form[role=search] input:visible');
        await snap('catalog', field, 1.06, true);
        await field.fill('HDW24');
        await snap('type', field, 1.45);
        await field.fill('DH-IPC-HDW2449T-S-IL');
        const hit = loc('form[role=search] a[href*="hdw2449"]');
        await hit.waitFor();
        await snap('model', hit, 1.56);
        await field.fill(ro ? 'Dahua 4 MP' : 'Dahua 4 Мп');
        await snap('spec', hit, 1.56, true);
        await nav(hit);
        await snap('detail', loc('[data-partner-content] img'), 1.17);
        await snap('stock', loc('[data-testid=product-overview-tab]'), 1.44);
        break;
      }
      case 'cart': {
        await go('/catalog');
        await settle();
        const btn = page.getByRole('button', { name: ro ? /în coș/i : /в корзину/i }).first();
        if (!mobile) {
          await snap('before', sku, 1.08);
          await sku.hover();
          await snap('hover', btn, 1.57, true);
          await btn.click();
        } else {
          await snap('touch', btn, 1, true);
          await btn.tap();
        }
        await page.waitForFunction(() => window.demo.state.sets[0][0] === 1);
        const cart = loc('a[href="/cabinet/cart"]:visible');
        await snap('added', cart, 1.16, true);
        await nav(cart);
        await snap('cart', loc('[data-cart-selector=manage]'), 1.18);
        if (!mobile) frames.push(...(await shoot(browser, locale, id, true)));
        break;
      }
      case 'repeat': {
        await go('/repeat-purchase');
        const toggle = loc('[data-smart-toggle]');
        await snap('history', toggle, 1.09, true);
        await toggle.click();
        const check = (i) => page.locator('[data-smart-row] input[type=checkbox]').nth(i);
        await snap('select', check(0), 1.37, true);
        for (const i of [0, 1, 2]) {
          await check(i).check();
          await snap('pick' + i, check(i), 1.37, i !== 2);
        }
        const checkCart = loc('[data-smart-check]:visible');
        await checkCart.click();
        await loc('[data-smart-preview]:visible').waitFor();
        await center(checkCart);
        await snap('basket', checkCart, 1.08);
        break;
      }
      case 'multi': {
        await go('/cart');
        const select = loc('[data-cart-selector=manage]');
        await snap('office', select, 1.18, true);
        for (const i of [1, 2]) {
          await select.selectOption({ index: i });
          await page.waitForFunction((i) => window.demo.state.active === i, i);
          await page.reload();
          await snap('cart' + i, select, 1.11, i === 1);
        }
        break;
      }
      case 'finance': {
        await go('/orders');
        await snap(
          'orders',
          page
            .locator('[data-partner-content] a:visible')
            .filter({ hasText: 'DEMO-003' })
            .first()
            .locator('span')
            .first(),
          1.25,
        );
        await go('/documents');
        await snap('documents', loc('[data-partner-content] h2'), 1.35);
        await go('/finance');
        await snap('finance', loc('[data-partner-content] h2'), 1.24);
        await go('');
        const rail = loc('[data-dashboard-rail]');
        await rail.evaluate((n) => n.scrollIntoView({ block: 'start' }));
        await snap('credit', rail.locator('section').first(), 1.24);
        break;
      }
      case 'estimate': {
        await go('');
        const create = loc('[data-dashboard-workspace] a[href*="estimates/new"]');
        await snap('new', create, 1.42, true);
        await nav(create);
        const title = await page.evaluate(() => window.demo.project);
        const name = loc('input[name=name]');
        await name.fill(title);
        const form = page.locator('form').filter({ has: name });
        await snap('project', form.locator('button[type=submit]').first(), 1.42, true);
        await nav(form.locator('button[type=submit]').first());
        if ((await page.evaluate(() => window.demo.state.project)) !== title) throw Error('Project name');
        const quick = loc('[data-testid=estimate-quick-add]'),
          search = loc('#estimate-quick-search');
        const add = async (q, n, shot) => {
          if (q) await search.fill(q);
          else await search.click();
          const item = loc('#estimate-quick-option-0');
          await item.waitFor();
          if (shot) await snap(shot, item, 1.42, true);
          await item.click();
          await quick.locator('input[type=number]').fill(String(n));
          await quick.locator('[type=submit]').click();
          await quick.locator('[type=submit]').waitFor({ state: 'hidden' });
        };
        for (const [i, q] of ['400444', '130237', '500014', '800105', '100039'].entries())
          await add(q, [4, 1, 1, 1, 10][i], !i ? 'equipment' : null);

        await snap('kit', loc('[data-section-key=equipment]'), 1.14);
        await page
          .locator('[role=group]')
          .filter({ hasText: ro ? /Lucrări/ : /Работы/ })
          .first()
          .locator('button')
          .nth(2)
          .click();
        await add(null, 4, 'works');
        const menu = loc('[data-testid=estimate-line-advanced] button');
        await center(menu);
        await menu.click();
        const select = loc('[role=dialog] select:has(option[value=markup])');
        await snap('method', select, 1.6, true);
        await select.selectOption('markup');
        const value = page.getByRole('spinbutton', { name: ro ? /Adaos/i : /Наценка/i }).first();
        await value.fill('20');
        await value.blur();
        await page.waitForFunction(() => window.demo.state.markup === 20);
        await snap('markup', value, 1.42);
        const link = loc('a[href$="/preview"]:visible');
        await center(link);
        await snap('total', link, 1.34, true);
        await nav(link);
        const label = match(ro ? 'Ofertă comercială' : 'Коммерческое предложение');
        await center(label);
        await snap('preview', label, 1.32);
        const proposal = await page.evaluate(() => window.demo.proposal());
        if (proposal.totals.total !== 9872) throw Error('Proposal total ' + proposal.totals.total);
        await makePdf(proposal, dest);
        frames.push({ image: 'pdf.png', zoom: 1, pdf: true });
        break;
      }
    }
    if (!mobile) {
      file(path.join(dest, 'frames.json'), frames);
      console.log(locale, id, frames.length);
    }
    return frames;
  } catch (e) {
    console.error(
      locale,
      id,
      mobile,
      errors[0] || '',
      (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-360),
    );
    await page.screenshot({ path: path.join(cache, id + '-error.png') }).catch(() => {});
    throw e;
  } finally {
    await context.close();
  }
}
export async function capture(locale, ids) {
  const browser = await chromium.launch(browserOptions);
  try {
    for (let n = 0; n < ids.length; n += 3) {
      const batch = await Promise.allSettled(ids.slice(n, n + 3).map((id) => shoot(browser, locale, id)));
      for (const b of batch)
        if (b.status === 'rejected') {
          console.error(b.reason.message.slice(0, 500));
          process.exitCode = 1;
        }
    }
  } finally {
    await browser.close();
  }
  if (process.exitCode) throw Error('Capture failed');
}
