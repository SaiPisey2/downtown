import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const ORIGIN = 'http://127.0.0.1:4173';
const TITLE = 'The command that took too much';

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

function collectForeign(page: Page): string[] {
  const foreign: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== ORIGIN) foreign.push(r.url());
  });
  return foreign;
}

/** Title, tutorial skipped, the case list: where a returning player picks a case. */
async function toCaseList(page: Page, query = ''): Promise<void> {
  await page.goto(`/?test=1${query}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Downtown' })).toBeVisible();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Choose a case' })).toBeFocused();
}

/** From the case list to the second case's play screen, paused. */
async function startSecondCase(page: Page): Promise<void> {
  await toCaseList(page);
  await page.getByRole('button', { name: `Start ${TITLE}` }).click();
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeFocused();
  await expect(page.getByText('Your case · most runs take 2 to 7 minutes')).toBeVisible();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('banner').getByRole('heading', { level: 1 })).toHaveText(TITLE);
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

const status = (page: Page) => page.evaluate(() => window.__downtown!.state().snap!.status);
const tick = (page: Page) => page.evaluate(() => window.__downtown!.state().snap!.tick);

/** Opens a building's Actions tab, starts an action there and confirms it. */
async function act(page: Page, building: string, label: RegExp): Promise<void> {
  await page.getByRole('button', { name: building, exact: true }).click();
  const dock = page.getByRole('complementary', { name: new RegExp(`${building} building`, 'i') });
  await dock.getByRole('tab', { name: 'Actions' }).click();
  await dock.getByRole('button', { name: label }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dock).toHaveCount(0);
}

test('the case list: one heading, focus on it, every card reachable by keyboard, and by mouse', async ({ page }) => {
  // three screens with the city drawn behind them: room for a slow software renderer
  test.setTimeout(90_000);
  const errors = collectErrors(page);
  await toCaseList(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const cards = page.getByRole('list', { name: 'Cases' }).getByRole('listitem');
  await expect(cards).toHaveCount(2);
  // in a fixed order, the first case first, each with its title, a teaser and how long most runs take
  await expect(cards.nth(0).getByRole('heading', { level: 2 })).toHaveText('The rule that ate the city');
  await expect(cards.nth(1).getByRole('heading', { level: 2 })).toHaveText(TITLE);
  await expect(cards.nth(0)).toContainText('Most runs take 2 to 6 minutes');
  await expect(cards.nth(1)).toContainText('Most runs take 2 to 7 minutes');

  // keyboard: Tab from the heading reaches each Start in turn, then the tutorial; Enter opens a briefing
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Start The rule that ate the city' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: `Start ${TITLE}` })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Play the tutorial' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeFocused();

  // mouse: back to the list, the tutorial link, and back again
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Choose a case' })).toBeFocused();
  await page.getByRole('button', { name: 'Play the tutorial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The slow shop' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Downtown' })).toBeVisible();
  // the tutorial was skipped in this tab: Play now opens the list straight away
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Start The rule that ate the city' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The rule that ate the city' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the case list works on the flat board, and a narrow window shows only the notice', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = collectErrors(page);
  await toCaseList(page, '&flat=1');
  await expect(page.getByTestId('flat-board')).toBeVisible();
  await expect(page.getByTestId('board')).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Start ${TITLE}` })).toBeVisible();
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.getByRole('heading', { level: 1, name: 'Choose a case' })).toHaveCount(0);
  await expect(page.getByTestId('desktop-only')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole('heading', { level: 1, name: 'Choose a case' })).toBeVisible();
  await page.getByRole('button', { name: `Start ${TITLE}` }).click();
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the second case played to a win through the interface', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  const foreign = collectForeign(page);
  await startSecondCase(page);
  const hud = page.getByRole('banner');
  const clueToast = page.getByRole('status').filter({ hasText: 'Clue found' });

  // the command runs at tick 80, 20 real seconds in
  await jumpTo(page, 100);

  // the change log shows the command on billing, by Owen
  await hud.getByRole('button', { name: /change log/i }).click();
  const changes = page.getByRole('complementary', { name: /change log/i });
  await expect(changes).toContainText("Owen ran the billing playbook's removal command");
  // a command and the changes it made, not deploys
  await expect(changes.locator('.tag-deploy')).toHaveText(['Change', 'Change', 'Command']);
  await expect(clueToast.filter({ hasText: /far more than the few billing servers/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(changes).toHaveCount(0);

  // the index's graphs, looked at while the clock runs, until the clue is noted
  await page.getByRole('button', { name: 'Index', exact: true }).click();
  const index = page.getByRole('complementary', { name: /index building/i });
  await expect(index.getByRole('img', { name: /errors/i })).toBeVisible();
  // the graphs count as looked at after a moment on screen; time in the city moves only by the hook, a tick at a time
  await expect.poll(async () => {
    await jumpTo(page, (await tick(page)) + 1);
    return clueToast.filter({ hasText: /turns away most lookups/i }).count();
  }).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(index).toHaveCount(0);

  // put the servers back, from Billing
  await act(page, 'Billing', /put back the servers the command removed/i);
  const restored = (await tick(page)) + 20;
  await jumpTo(page, restored + 1);

  // then the full restart of the index, the slow one
  await act(page, 'Index', /restart the index in full/i);
  const indexUp = (await tick(page)) + 400;
  await expect(hud.getByRole('list', { name: /actions on their way/i })).toContainText(/lands in 1 min 40 s$/);

  // while it runs: ask Mara about the status board, and tell Ines something true
  await hud.getByRole('button', { name: /^team/i }).click();
  const chat = page.getByRole('complementary', { name: /team chat/i });
  await chat.getByRole('button', { name: /mara/i }).click();
  await chat.getByRole('button', { name: 'Why does the status board still say all is well?' }).click();
  await expect(chat.getByRole('log', { name: /mara/i })).toContainText('nobody can change what it shows');
  const honest = 'A maintenance command removed far more storage servers than intended. We are bringing storage back.';
  await chat.getByRole('button', { name: /ines/i }).click();
  await chat.getByRole('button', { name: honest }).click();
  await expect(chat.getByRole('log', { name: /ines/i }).getByRole('listitem').last()).toContainText(honest);
  await page.keyboard.press('Escape');

  // reads come back first: the index is up, placement is not
  await jumpTo(page, indexUp + 5);
  expect(await page.evaluate(() => window.__downtown!.state().snap!.nodes.index!.errorRate)).toBeLessThan(0.01);
  expect(await status(page)).toBe('running');

  // then placement
  await act(page, 'Placement', /restart placement/i);
  await jumpTo(page, (await tick(page)) + 400);
  await expect.poll(() => status(page)).toBe('won');
  await page.getByRole('button', { name: 'See debrief' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'You brought the city back' })).toBeVisible();
  const total = Number(await page.locator('.score-big').evaluate((el) => el.firstChild!.textContent));
  expect(total).toBeGreaterThan(70);
  const source = page.getByRole('link', { name: /Amazon Web Services/ });
  await expect(source).toHaveAttribute('href', 'https://aws.amazon.com/message/41926/');
  await expect(source).toHaveText('Amazon Web Services’ write-up of the outage on 28 February 2017');
  await expect(page.getByText(/every number in this case are made\s+up/)).toBeVisible();
  const timeline = page.getByRole('list').filter({ hasText: 'The city recovered' });
  await expect(timeline.getByRole('listitem').first()).toContainText("Command: Owen ran the billing playbook's removal command");
  await expect(timeline.getByText('Deploy', { exact: true })).toHaveCount(0);

  // Play again replays the same case; Other cases goes back to the list
  await page.getByRole('button', { name: 'Play again' }).click();
  await expect(hud.getByRole('heading', { level: 1 })).toHaveText(TITLE);
  await page.evaluate(() => window.__downtown!.state().finish());
  await page.getByRole('button', { name: 'Other cases' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Choose a case' })).toBeFocused();

  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});

test('placement restarted while the index is down does not take, and the player is told', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await startSecondCase(page);
  await jumpTo(page, 100);
  await act(page, 'Placement', /restart placement/i);
  const hud = page.getByRole('banner');
  await expect(hud.getByRole('list', { name: /actions on their way/i })).toContainText('Restart placement');
  await jumpTo(page, (await tick(page)) + 81);
  // the chip is gone, and a plain notice says it did not take, and why
  await expect(hud.getByRole('list', { name: /actions on their way/i })).toHaveCount(0);
  const notice = page.getByRole('status').filter({ hasText: 'Did not take:' });
  await expect(notice).toContainText('Restart placement. The placement restart did not take. Placement needs the index, and the index was not back when placement started up.');
  // under the action too, and in Owen's thread
  await page.getByRole('button', { name: 'Placement', exact: true }).click();
  const dock = page.getByRole('complementary', { name: /placement building/i });
  await dock.getByRole('tab', { name: 'Actions' }).click();
  await expect(dock.getByText(/Did not take\. The placement restart did not take/)).toBeVisible();
  await page.keyboard.press('Escape');
  await hud.getByRole('button', { name: /^team/i }).click();
  const chat = page.getByRole('complementary', { name: /team chat/i });
  await chat.getByRole('button', { name: /owen/i }).click();
  await expect(chat.getByRole('log', { name: /owen/i })).toContainText('Placement needs the index, and the index was not back when placement started up.');
  // and in the debrief's timeline
  await page.evaluate(() => window.__downtown!.state().finish());
  const timeline = page.getByRole('list').filter({ hasText: 'Did not take: Restart placement' });
  await expect(timeline.getByRole('listitem').filter({ hasText: 'Did not take: Restart placement' })).toContainText('0:45');
  expect(errors).toEqual([]);
});

test('the second case left alone is lost', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const foreign = collectForeign(page);
  await startSecondCase(page);
  await jumpTo(page, 3600);
  await expect.poll(() => status(page)).toBe('lost');
  await page.getByRole('button', { name: 'See debrief' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The city went down' })).toBeVisible();
  await expect(page.getByText('Too many customers saw errors before the city recovered.')).toBeVisible();
  expect(foreign).toEqual([]);
  expect(errors).toEqual([]);
});
