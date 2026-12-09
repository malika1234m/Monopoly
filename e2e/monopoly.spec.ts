import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';

test.describe('Monopoly Global Multiplayer Platform — Complete E2E Journeys', () => {
  test('Create an account, sign out, and sign back in', async ({ page }) => {
    const suffix = randomBytes(5).toString('hex');
    const username = `Player_${suffix}`;
    const email = `${suffix}@example.test`;
    const password = randomBytes(16).toString('hex');

    await page.goto('/');
    const signIn = page.getByTestId('nav-signin-btn');
    const modal = page.getByTestId('auth-modal');
    const profile = page.getByRole('link', { name: `Profile for ${username}` });

    await signIn.click();
    await modal.getByRole('button', { name: 'Create Account', exact: true }).click();
    await modal.locator('input[type=text]').fill(username);
    await modal.locator('input[type=email]').fill(email);
    await modal.locator('input[type=password]').fill(password);
    await modal.getByTestId('auth-submit-btn').click();
    await expect(profile).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(profile).toBeHidden();
    await signIn.click();
    await modal.getByRole('button', { name: 'Sign In', exact: true }).click();
    await modal.locator('input[type=text]').fill(email);
    await modal.locator('input[type=password]').fill(password);
    await modal.getByTestId('auth-submit-btn').click();
    await expect(profile).toBeVisible();
  });

  test('A temporary session lookup failure recovers without signing the player out', async ({ page }) => {
    await page.goto('/');
    const authenticated = page.waitForResponse((response) =>
      response.url().endsWith('/api/v1/auth/me') && response.ok());
    await page.getByTestId('hero-play-now-btn').click();
    await authenticated;
    await expect(page).toHaveURL(/\/lobby/);
    const profile = page.getByRole('link', { name: /Profile for Tycoon_/ });
    await expect(profile).toBeVisible();
    const originalName = await profile.getAttribute('aria-label');
    await page.route('**/api/v1/auth/me', (route) => route.fulfill({
      status: 503,
      json: { error: 'authentication temporarily unavailable' },
    }), { times: 1 });

    const unavailable = page.waitForResponse((response) =>
      response.url().endsWith('/api/v1/auth/me') && response.status() === 503);
    await page.reload();
    await unavailable;
    await expect(profile).toHaveAttribute('aria-label', originalName ?? '');
  });

  test('Landing page -> Guest Play Now -> Solo AI Match -> Roll Dice -> Buy/Auction -> Inspect Deed -> Refresh Reconnect', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 860 });
    await page.goto('/');

    await expect(page.getByText('Claim the Skyline.')).toBeVisible();
    await page.getByTestId('hero-play-now-btn').click();

    await expect(page).toHaveURL(/\/lobby/);
    await expect(page.getByText('Monopoly Exchange Lobby')).toBeVisible();

    // Use one opponent so auctions finish within the test's time budget.
    await page.getByRole('combobox').filter({
      has: page.getByRole('option', { name: '1 AI', exact: true }),
    }).selectOption('1');
    await page.getByTestId('play-ai-btn').click();
    await expect(page).toHaveURL(/\/match\/m_/);
    const board = page.getByTestId('monopoly-board');
    await expect(board).toBeVisible();
    await expect(board.locator('[data-kind="street"] img')).toHaveCount(22);

    // Wait for our turn and roll dice (AI turns play fast at 250ms if AI goes first)
    const dice = page.getByTestId('board-roll-dice');
    await expect(dice).toBeEnabled({ timeout: 20_000 });
    await dice.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('board-dice-result')).toHaveText(/Rolled [1-6] \+ [1-6] = \d+/);

    // After rolling, inspect space 1 (Spice Alley) on the board
    const spiceAlley = board.getByRole('button', { name: /Spice Alley, Sri Lanka, \$60/ });
    await spiceAlley.click();
    await expect(page.getByRole('heading', { name: 'Spice Alley' }).first()).toBeVisible();
    await expect(page.getByText('Sri Lanka · Old Quarter').first()).toBeVisible();

    // Resolve the auction before opening the trade dialog.
    const auctionBtn = page.getByTestId('decline-property-btn');
    if (await auctionBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
      await auctionBtn.click();
      const auction = page.getByTestId('auction-modal');
      await expect(auction).toBeVisible();
      await auction.getByTestId('auction-pass-btn').click();
      await expect(auction).toBeHidden();
    }

    // Open Trade Studio modal and verify it opens cleanly
    const tradeBtn = page.getByTestId('open-trade-btn');
    if (await tradeBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      await tradeBtn.click();
      await expect(page.getByTestId('trade-modal')).toBeVisible();
      await page.getByRole('button', { name: 'Close', exact: true }).click();
    }

    // Browser refresh mid-game must seamlessly preserve state & reconnect!
    const matchUrl = page.url();
    await page.reload();
    await expect(page).toHaveURL(matchUrl);
    await expect(page.getByTestId('monopoly-board')).toBeVisible();
    await expect(page.getByTestId('players-roster')).toBeVisible();
  });

  test('Two real players in separate browser contexts match via Global Public Quick Match and sync dice rolls live', async ({
    browser,
  }) => {
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const p1 = await ctx1.newPage();
    const p2 = await ctx2.newPage();

    try {
      // Player 1 enters as Guest via Landing -> Lobby
      await p1.goto('/');
      await p1.getByTestId('hero-play-now-btn').click();
      await expect(p1).toHaveURL(/\/lobby/);

      // Player 2 enters as Guest via Landing -> Lobby
      await p2.goto('/');
      await p2.getByTestId('hero-play-now-btn').click();
      await expect(p2).toHaveURL(/\/lobby/);

      // Both press Quick Match in the public global queue
      await p1.getByTestId('quick-match-btn').click();
      await expect(p1.getByTestId('matchmaking-status-banner')).toBeVisible();

      await p2.getByTestId('quick-match-btn').click();

      // Both players automatically land in the exact same real-time match URL!
      await expect(p1).toHaveURL(/\/match\/m_/, { timeout: 15_000 });
      await expect(p2).toHaveURL(/\/match\/m_/, { timeout: 15_000 });
      expect(p1.url()).toBe(p2.url());

      await expect(p1.getByTestId('monopoly-board')).toBeVisible();
      await expect(p2.getByTestId('monopoly-board')).toBeVisible();

      // Determine whose turn it is, roll dice, and verify the other player receives the event live!
      const p1CanRoll = await p1.getByTestId('roll-dice-btn').isVisible({ timeout: 2500 }).catch(() => false);
      const roller = p1CanRoll ? p1 : p2;
      const observer = p1CanRoll ? p2 : p1;

      await expect(observer.getByTestId('board-roll-dice')).toBeDisabled();
      await roller.getByTestId('board-roll-dice').click();
      await expect(observer.getByTestId('event-log')).toContainText('rolled', { timeout: 8000 });

      const roll = roller.getByTestId('board-dice-result');
      await expect(roll).toHaveText(/Rolled [1-6] \+ [1-6] = \d+/);
      await expect(observer.getByTestId('board-dice-result')).toHaveText(await roll.innerText());
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  test.describe('Touch gameplay', () => {
    test.use({ hasTouch: true, reducedMotion: 'reduce' });

    test('Mobile viewport (390x844) and Tablet viewport (768x1024) render cleanly with usable board and navigation', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      await expect(page.getByTestId('hero-play-now-btn')).toBeVisible();
      await page.getByTestId('hero-play-now-btn').click();
      await expect(page).toHaveURL(/\/lobby/);

      await page.getByTestId('play-ai-btn').click();
      await expect(page).toHaveURL(/\/match\/m_/);
      await expect(page.getByTestId('monopoly-board')).toBeVisible();

      const dice = page.getByTestId('board-roll-dice');
      await expect(dice).toBeEnabled();
      await dice.tap();
      await expect(page.getByTestId('board-dice-result')).toHaveText(/Rolled [1-6] \+ [1-6] = \d+/);
      await expect(dice.locator('[data-value]')).toHaveCount(2);
      const animationDuration = await dice.locator('.table-die-tumble').first().evaluate(
        (die) => parseFloat(getComputedStyle(die).animationDuration),
      );
      expect(animationDuration).toBeLessThan(0.01);

      // Ensure no horizontal page overflow on mobile
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(4);

      await page.getByRole('button', { name: /Spice Alley, Sri Lanka, \$60/ }).tap();
      await expect(page.getByRole('heading', { name: 'Spice Alley' }).filter({ visible: true })).toBeVisible();
      await page.getByRole('button', { name: 'Close deed inspector' }).tap();

      // Navigate to Leaderboard & Profile on Tablet viewport
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.goto('/leaderboard');
      await expect(page.getByText('Global Leaderboard')).toBeVisible();

      await page.goto('/profile');
      await expect(page.getByText('Player Identity')).toBeVisible();
    });
  });
});
