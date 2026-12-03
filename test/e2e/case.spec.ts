import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const ORIGIN = 'http://127.0.0.1:4173';

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

/** Every request the page makes to anywhere but its own origin. */
function collectForeign(page: Page): string[] {
  const foreign: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== ORIGIN) foreign.push(r.url());
  });
  return foreign;
}

/** Title, tutorial skipped, case select, briefing, Start: the way a first-time player reaches the case. */
async function startFromTitle(page: Page): Promise<void> {
  await page.goto('/?test=1');
  await expect(page.getByRole('heading', { level: 1, name: 'Downtown' })).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Choose a case' })).toBeVisible();
  await page.getByRole('button', { name: 'Start The rule that ate the city' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The rule that ate the city' })).toBeVisible();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('banner')).toBeVisible();
  await page.evaluate(() => window.__downtown!.state().setPaused(true, 'user'));
}

/** Moves time straight to `tick` and leaves the run paused there; the test hook is used for time only. */
async function jumpTo(page: Page, tick: number): Promise<void> {
  await page.evaluate((target) => {
    const h = window.__downtown!;
    const now = h.state().snap!.tick;
    h.state().setPaused(false);
    if (target > now) {
      h.setSpeed((target - now) / (0.25 * 4));
      h.advance(250);
      h.setSpeed(1);
    }
    h.state().setPaused(true, 'user');
  }, tick);
}

const setRunning = (page: Page, on: boolean) =>
  page.evaluate((run) => window.__downtown!.state().setPaused(!run, 'user'), on);
const status = (page: Page) => page.evaluate(() => window.__downtown!.state().snap!.status);

test('edge-rule played to a win through the interface', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const foreign = collectForeign(page);
  await startFromTitle(page);

  // the orders deploy goes out at 68, the rules update at 80, and the edge runs out of CPU at 82
  await jumpTo(page, 90);
  const clueToast = page.getByRole('status').filter({ hasText: 'Clue found' });

  // look at the edge's graphs while the clock runs, until the clue is noted
  await page.getByRole('button', { name: 'Edge', exact: true }).click();
  const edge = page.getByRole('complementary', { name: /edge building/i });
  await expect(edge.getByRole('img', { name: /saturation/i })).toBeVisible();
  await setRunning(page, true);
  await expect(clueToast.filter({ hasText: /out of CPU/i })).toBeVisible({ timeout: 10_000 });
  await setRunning(page, false);
  await page.keyboard.press('Escape');
  await expect(edge).toHaveCount(0);

  // the city-wide change log shows the rules update
  const hud = page.getByRole('banner');
  await hud.getByRole('button', { name: /change log/i }).click();
  const changes = page.getByRole('complementary', { name: /change log/i });
  await expect(changes).toContainText('rules update 412');
  await expect(clueToast.filter({ hasText: /update 412/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(changes).toHaveCount(0);

  // ask the network teammate about the traffic
  await hud.getByRole('button', { name: /^team/i }).click();
  const chat = page.getByRole('complementary', { name: /team chat/i });
  await chat.getByRole('button', { name: /nadia/i }).click();
  await chat.getByRole('button', { name: 'Is this an attack? How is the traffic?' }).click();
  await expect(chat.getByRole('log', { name: /nadia/i })).toContainText('Volume is normal. Same sources as yesterday.');
  await expect(clueToast.filter({ hasText: /not look like an attack/i })).toBeVisible();

  // one honest update for the boss
  const honest = 'Many visitors are seeing errors. We are looking into it and will post again soon.';
  await chat.getByRole('button', { name: /ruth/i }).click();
  await chat.getByRole('button', { name: honest }).click();
  await expect(chat.getByRole('log', { name: /ruth/i }).getByRole('listitem').last()).toContainText(honest);

  // switch the filter off from the Filter building's Actions tab, and confirm
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const filter = page.getByRole('complementary', { name: /filter building/i });
  await filter.getByRole('tab', { name: 'Actions' }).click();
  await filter.getByRole('button', { name: /switch the filter off everywhere/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toHaveCount(0);

  // run time forward: the fix lands, the city holds steady, the run is won
  await jumpTo(page, 1200);
  await expect.poll(() => status(page)).toBe('won');
  await page.getByRole('button', { name: 'See debrief' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'You brought the city back' })).toBeVisible();
  const total = Number(await page.locator('.score-big').evaluate((el) => el.firstChild!.textContent));
  expect(total).toBeGreaterThan(70);

  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});

test('edge-rule left alone is lost', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const foreign = collectForeign(page);
  await startFromTitle(page);

  await jumpTo(page, 3600);
  await expect.poll(() => status(page)).toBe('lost');
  await page.getByRole('button', { name: 'See debrief' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The city went down' })).toBeVisible();

  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});

test('at 1280 px the HUD shows the whole case title with an action on its way', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await startFromTitle(page);
  await jumpTo(page, 240);
  const hud = page.getByRole('banner');
  // the clock is real time: 240 ticks at four a second is one minute, labelled in sight and in words
  const timer = hud.getByRole('timer', { name: 'Elapsed 1 minute 0 seconds' });
  await expect(timer).toHaveText(/^\s*Elapsed\s*1:00\s*$/);
  await expect(timer.getByText('Elapsed')).toBeVisible();
  await page.evaluate(() => window.__downtown!.state().act('rollback_rules'));
  // 300 ticks to land is 75 real seconds
  await expect(hud.getByRole('list', { name: /actions on their way/i }).getByText(/lands in/)).toHaveText(/lands in 1 min 15 s$/);
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const filter = page.getByRole('complementary', { name: /filter building/i });
  await filter.getByRole('tab', { name: 'Actions' }).click();
  await expect(filter.getByText('Takes 20 s to land', { exact: true })).toBeVisible();
  await expect(filter.getByText('Takes 1 min 15 s to land', { exact: true })).toBeVisible();
  await expect(filter.getByText(/In progress\. Lands in 1 min 15 s$/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(filter).toHaveCount(0);
  const title = hud.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('The rule that ate the city');
  const fit = await title.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);
  // with room to spare: system fonts differ in width from one machine to the next
  const spare = await page.evaluate(() => {
    const right = (sel: string) => document.querySelector(sel)!.getBoundingClientRect().right;
    return document.querySelector('.hud-buttons')!.getBoundingClientRect().left - right('header.hud .impact');
  });
  expect(spare).toBeGreaterThanOrEqual(60);
  // every control is still on screen, and still named in full
  for (const name of [/^team/i, /pause|resume/i, /hint, costs 3 points/i, /home view/i, /change log/i, /notebook/i, /settings/i]) {
    const box = await hud.getByRole('button', { name }).boundingBox();
    expect(box, String(name)).not.toBeNull();
    expect(box!.x + box!.width, String(name)).toBeLessThanOrEqual(1280);
  }
  // no text in the banner, the pending chip included, is smaller than 13 px
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('header.hud *')]
      .filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== ''))
      .map((el) => ({ text: el.textContent!.trim().slice(0, 30), px: parseFloat(getComputedStyle(el).fontSize) }))
      .filter((x) => x.px < 13),
  );
  expect(small).toEqual([]);
  expect(errors).toEqual([]);
});

test('graph readings are per real second: the edge\'s retries read four times the per-tick count', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = collectErrors(page);
  await startFromTitle(page);
  // well into the fault, when visitors retry against the full edge
  await jumpTo(page, 400);
  const perTick = await page.evaluate(() => window.__downtown!.state().snap!.nodes.edge!.retryArrivals);
  expect(perTick).toBeGreaterThan(1);
  const shown = new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(perTick * 4);
  await page.getByRole('button', { name: 'Edge', exact: true }).click();
  const edge = page.getByRole('complementary', { name: /edge building/i });
  // 120 readings, one a tick, at four ticks a second: the last 30 s
  await expect(edge.getByRole('img', { name: `Retries in, last 30 s: ${shown} rps` })).toBeVisible();
  await expect(edge.getByText('The last 30 s, 4 points a second.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('customer impact says when it is high and when it is critical, and the boss says so too', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await startFromTitle(page);
  const hud = page.getByRole('banner');
  const meter = hud.getByRole('meter', { name: 'Customer impact' });
  await jumpTo(page, 300);
  await expect(hud.getByText('customer impact')).toBeVisible();
  await expect(hud.getByText(/impact high|critical/)).toHaveCount(0);

  // left alone, impact passes half way about 620 ticks into the fault, and 80 percent about 1,000 ticks in
  await jumpTo(page, 800);
  await expect(hud.getByText('impact high', { exact: true })).toBeVisible();
  await expect(meter).toHaveAttribute('aria-valuetext', /, high$/);
  await expect(hud.locator('.impact-state svg')).toHaveCount(1);
  await jumpTo(page, 1180);
  await expect(hud.getByText('impact critical', { exact: true })).toBeVisible();
  await expect(meter).toHaveAttribute('aria-valuetext', /, critical$/);

  // Ruth sent one escalation for each
  await hud.getByRole('button', { name: /^team/i }).click();
  const chat = page.getByRole('complementary', { name: /team chat/i });
  await chat.getByRole('button', { name: /ruth/i }).click();
  const thread = chat.getByRole('log', { name: /ruth/i });
  await expect(thread.getByText('Customer impact is past half way', { exact: false })).toHaveCount(1);
  await expect(thread.getByText('Customer impact is over 80 percent', { exact: false })).toHaveCount(1);

  // after a late win the share stays high, and the label stays true: it names the level, not a trend
  await page.evaluate(() => {
    const s = window.__downtown!.state();
    s.start('edge-rule');
    window.__downtown!.state().setPaused(true, 'user');
  });
  await jumpTo(page, 800);
  await page.evaluate(() => window.__downtown!.state().act('filter_off'));
  await jumpTo(page, 1150);
  await expect.poll(() => status(page)).toBe('won');
  await expect(hud.getByText('impact high', { exact: true })).toBeVisible();
  await expect(meter).toHaveAttribute('aria-valuetext', /, high$/);
  expect(errors).toEqual([]);
});

test('the first case holds at least 30 frames per second', async ({ page }) => {
  // software rendering says nothing about real frame rates; HEADED=1 runs this on the real GPU
  test.skip(process.env.HEADED !== '1', 'needs HEADED=1 and a real GPU');
  test.setTimeout(60_000);
  await startFromTitle(page);
  await jumpTo(page, 90);
  await setRunning(page, true);
  await page.waitForTimeout(5_000);
  expect(await page.evaluate(() => window.__downtown!.fps())).toBeGreaterThanOrEqual(30);
});
