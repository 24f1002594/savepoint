import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const SCREENSHOTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../docs/screenshots'
);

test.describe('Design QA, 3-Way Merge, Keyboard Flow, Crash Benchmark & Screenshots', () => {
  test('three-way merge resolution, keyboard-only attempt flow, 5x crash recovery benchmark, and screenshots', async ({
    browser,
  }) => {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

    // --- 1. Sign-in screenshots (Light & Dark) + Design System page ---
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx1.addInitScript(() => {
      window.localStorage.setItem('savepoint-inspector', '1');
    });
    const page1 = await ctx1.newPage();
    await page1.goto('/signin');
    await page1.waitForTimeout(300);
    await page1.screenshot({ path: path.join(SCREENSHOTS_DIR, '01-signin-light.png') });

    await page1.getByRole('button', { name: /Switch to dark theme/i }).click();
    await page1.waitForTimeout(200);
    await page1.screenshot({ path: path.join(SCREENSHOTS_DIR, '02-signin-dark.png') });
    await page1.getByRole('button', { name: /Switch to light theme/i }).click();

    await page1.goto('/docs/design');
    await expect(page1.getByText('SavePoint Design System')).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOTS_DIR, '09-design-system.png') });

    // --- 2. Three-way conflict merge (`user-resolves`) across two contexts ---
    await page1.goto('/signin');
    await page1.getByTestId('demo-candidate-btn').click();
    await expect(page1).toHaveURL(/\/home/);

    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page2 = await ctx2.newPage();
    await page2.goto('/signin');
    await page2.getByTestId('demo-candidate-btn').click();
    await expect(page2).toHaveURL(/\/home/);

    // Both contexts open PreTest (both hydrate baseVersion of candidate_details.college)
    await page1.goto('/pretest/test-frontend-systems');
    await expect(page1.locator('#cand-college')).toBeVisible();
    await page2.goto('/pretest/test-frontend-systems');
    await expect(page2.locator('#cand-college')).toBeVisible();

    // Context 1 goes offline BEFORE Context 2's edit arrives so baseVersions diverge
    await ctx1.setOffline(true);

    // Context 2 edits college first while online (bumps server version)
    await page2.locator('#cand-college').fill('IIT Bombay');
    await page2.waitForTimeout(600);

    // Context 1 edits college divergently while offline, then comes back online -> triggers user-resolves conflict
    await page1.locator('#cand-college').fill('NIT Surathkal');
    await page1.waitForTimeout(450);
    await ctx1.setOffline(false);

    // StatePill enters needs_attention ("1 needs review")
    await expect(page1.getByTestId('state-pill')).toHaveAttribute(
      'data-state',
      'needs_attention',
      { timeout: 8000 }
    );
    await page1.getByTestId('state-pill').click();
    await page1.getByRole('button', { name: /Review & resolve/i }).click();
    await expect(page1).toHaveURL(/\/conflicts/);
    await expect(page1.getByTestId('merge-row')).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOTS_DIR, '05-three-way-merge.png') });

    // Resolve by clicking "Use this" on "This device"
    await page1.getByTestId('merge-row').getByRole('button', { name: 'Use this' }).first().click();
    await expect(page1.getByTestId('merge-row')).toBeHidden({ timeout: 5000 });
    await expect(page1.getByText('Resolved automatically & audit history')).toBeVisible();
    await expect(page1.getByTestId('state-pill')).toHaveAttribute('data-state', 'saved');

    // --- 3. Keyboard-only Attempt Flow + ARIA Verification + 200% Zoom ---
    await page1.goto('/pretest/test-frontend-systems');
    await page1.locator('#consent-check').click();
    await page1.getByTestId('start-assessment-btn').click();
    await expect(page1).toHaveURL(/\/attempt\//);
    const attemptUrl = page1.url();
    const attemptId = attemptUrl.split('/attempt/')[1].split('?')[0];

    // Check ARIA landmarks & roles
    await expect(page1.getByRole('timer')).toBeVisible();
    await expect(page1.getByRole('radiogroup')).toBeVisible();

    // Keyboard shortcuts: '2' selects option 2, 'f' flags, 'ArrowRight' moves to Q2
    await page1.keyboard.press('2');
    await expect(page1.getByRole('radio').nth(1)).toHaveAttribute('aria-checked', 'true');
    await page1.keyboard.press('f');
    await expect(page1.getByText('Flagged for review')).toBeVisible();
    await page1.keyboard.press('ArrowRight');
    await expect(page1.getByText(/Question 2 \/ 16/)).toBeVisible();

    // Navigator button aria-label check
    await expect(
      page1.getByRole('button', { name: 'Question 1, answered, flagged' })
    ).toBeVisible();

    // Capture Paged view on Q1 (shows answered + Selected badge) and verify List view toggle
    await page1.keyboard.press('ArrowLeft');
    await expect(page1.getByText(/Question 1 \/ 16/)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOTS_DIR, '04-attempt-exam-paged.png') });
    await page1.getByTestId('view-toggle-list').click();
    await expect(page1.getByTestId('list-view-container')).toBeVisible();
    await expect(page1.getByText(/Question 1 \/ 16/)).toBeVisible();
    await expect(page1.getByText(/Question 2 \/ 16/)).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOTS_DIR, '04b-attempt-exam-list.png') });
    await page1.getByTestId('view-toggle-paged').click();
    await expect(page1.getByTestId('list-view-container')).toBeHidden();
    await page1.keyboard.press('ArrowRight');
    await expect(page1.getByText(/Question 2 \/ 16/)).toBeVisible();

    // '?' opens shortcuts dialog
    await page1.keyboard.press('?');
    await expect(page1.getByText('Keyboard shortcuts')).toBeVisible();
    await page1.keyboard.press('Escape');

    // Navigate to Q7 (short text) and ensure typing 'f' and '1' inside textarea does NOT trigger shortcuts
    await page1.getByRole('button', { name: /Question 7/i }).click();
    const textarea = page1.locator('textarea').first();
    await textarea.focus();
    await page1.keyboard.type('f1rst crash recovery note', { delay: 10 });
    await expect(textarea).toHaveValue('f1rst crash recovery note');
    await expect(page1.getByText('Flagged for review')).toBeHidden();

    // Verify 200% zoom simulation (640px CSS width) has no horizontal overflow
    await page1.setViewportSize({ width: 640, height: 480 });
    const zoomOverflow = await page1.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    );
    expect(zoomOverflow).toBe(false);
    await page1.setViewportSize({ width: 1280, height: 800 });

    // Ensure PWA service worker is controlling the page before going offline
    await page1.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));

    // Capture offline attempt screenshot + State Inspector screenshot
    await ctx1.setOffline(true);
    await expect(page1.getByTestId('offline-attempt-banner')).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOTS_DIR, '04-attempt-exam-offline.png') });

    await page1.keyboard.press('Control+.');
    await expect(page1.getByText('State Inspector')).toBeVisible();
    await page1.screenshot({ path: path.join(SCREENSHOTS_DIR, '08-state-inspector.png') });
    await page1.keyboard.press('Escape');

    // --- 4. Repeated 5x Offline Crash Recovery Benchmark ---
    const crashRestoreTimesMs: number[] = [];
    let crashSuccesses = 0;
    let activePage = page1;

    for (let i = 1; i <= 5; i++) {
      const marker = `f1rst crash recovery note [iter-${i}]`;
      const ta = activePage.locator('textarea').first();
      await ta.fill(marker);
      await activePage.waitForTimeout(350);

      // Simulate sudden tab crash / close while offline
      await activePage.close();
      const reopened = await ctx1.newPage();
      const t0 = Date.now();
      await reopened.goto(attemptUrl);
      await expect(reopened.locator('textarea').first()).toHaveValue(marker);
      const elapsed = Date.now() - t0;
      crashRestoreTimesMs.push(elapsed);
      crashSuccesses += 1;
      activePage = reopened;
    }

    expect(crashSuccesses).toBe(5);
    await ctx1.setOffline(false);
    await activePage.waitForTimeout(700);

    // Screenshot Candidate Home with Resume Card on ctx2
    await page2.goto('/home');
    await expect(page2.getByTestId('resume-card')).toBeVisible();
    await page2.screenshot({ path: path.join(SCREENSHOTS_DIR, '03-candidate-home-resume.png') });

    // Takeover on ctx2 & submit so Recruiter Timeline shows rich events
    await page2.getByTestId('resume-here-btn').click();
    await page2.getByTestId('confirm-takeover-btn').click();
    await page2.getByRole('button', { name: /Review & submit/i }).first().click();
    await page2.getByTestId('open-submit-dialog-btn').click();
    await page2.getByTestId('confirm-submit-btn').click();
    await expect(page2).toHaveURL(new RegExp(`/result/${attemptId}`));

    // --- 5. Recruiter Screenshots ---
    const ctxR = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pageR = await ctxR.newPage();
    await pageR.goto('/signin');
    await pageR.getByTestId('demo-recruiter-btn').click();
    await expect(pageR).toHaveURL(/\/recruiter\/tests/);
    await pageR.screenshot({ path: path.join(SCREENSHOTS_DIR, '06-recruiter-tests.png') });

    await pageR.goto(`/recruiter/attempts/${attemptId}`);
    await expect(pageR.getByText('Audit Event Timeline')).toBeVisible();
    await pageR.screenshot({ path: path.join(SCREENSHOTS_DIR, '07-recruiter-timeline.png') });

    console.log('--- 5x CRASH RECOVERY BENCHMARK ---');
    console.log(`Recovery rate: ${crashSuccesses}/5 (${(crashSuccesses / 5) * 100}%)`);
    console.log(`Cold offline reload restore times (ms): ${crashRestoreTimesMs.join(', ')}`);

    // --- 6. R15 Responsive Width (360px & 768px) + Light/Dark + Accessibility Verification ---
    for (const width of [360, 768]) {
      const qaCtx = await browser.newContext({ viewport: { width, height: 800 } });
      const qaPage = await qaCtx.newPage();
      await qaPage.goto('/signin');
      for (const theme of ['light', 'dark'] as const) {
        if (theme === 'dark') {
          await qaPage.getByRole('button', { name: /Switch to dark theme/i }).click();
        }
        const overflow = await qaPage.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth
        );
        expect(overflow, `Unexpected horizontal overflow on /signin at ${width}px (${theme})`).toBe(false);
      }
      await qaPage.getByTestId('demo-candidate-btn').click();
      await expect(qaPage).toHaveURL(/\/home/);
      const homeOverflow = await qaPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(homeOverflow, `Unexpected horizontal overflow on /home at ${width}px`).toBe(false);
      await qaPage.goto('/demo');
      await expect(qaPage.getByTestId('demo-guided-checklist')).toBeVisible();
      await qaCtx.close();
    }

    await ctx1.close();
    await ctx2.close();
    await ctxR.close();
  });
});
