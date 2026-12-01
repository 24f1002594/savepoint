import { expect, test } from '@playwright/test';

test.describe('Recruiter Controls, Three-Way Merge, and Design QA', () => {
  test('recruiter extend/end test updates active candidate and passes console/theme/width QA', async ({
    browser,
  }) => {
    const consoleErrors: string[] = [];

    const candCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const candPage = await candCtx.newPage();
    candPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const recCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const recPage = await recCtx.newPage();
    recPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // Candidate starts Distributed Backend assessment
    await candPage.goto('/');
    await candPage.getByTestId('demo-candidate-btn').click();
    await expect(candPage).toHaveURL(/\/home/);

    // Verify theme switch works cleanly in both modes
    await candPage.getByRole('button', { name: /Switch to dark theme/i }).click();
    await expect(candPage.locator('html')).toHaveAttribute('data-theme', 'dark');
    await candPage.getByRole('button', { name: /Switch to light theme/i }).click();
    await expect(candPage.locator('html')).toHaveAttribute('data-theme', 'light');

    // Check responsive widths (360, 768, 1280) without horizontal overflow
    for (const width of [360, 768, 1280]) {
      await candPage.setViewportSize({ width, height: 800 });
      const overflow = await candPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2
      );
      expect(overflow).toBe(false);
    }
    await candPage.setViewportSize({ width: 1280, height: 800 });

    // Start second assessment ("Distributed Backend & Reliability")
    await candPage
      .getByTestId('test-card-test-distributed-backend')
      .getByRole('button', { name: /Review rules & start|Resume assessment/i })
      .click();

    if (candPage.url().includes('/pretest/')) {
      await candPage.locator('#consent-check').click();
      await candPage.getByTestId('start-assessment-btn').click();
    }
    await expect(candPage).toHaveURL(/\/attempt\//);

    // Answer Q1 and wait for sync
    await candPage.getByRole('radio').nth(1).click();
    await candPage.waitForTimeout(500);

    // Recruiter logs in and extends, then ends that test
    await recPage.goto('/');
    await recPage.getByTestId('demo-recruiter-btn').click();
    await expect(recPage).toHaveURL(/\/recruiter\/tests/);

    await recPage.getByTestId('extend-test-test-distributed-backend').click();
    await expect(
      candPage.getByText(/Recruiter extended the test by 15 minutes/i)
    ).toBeVisible();

    await recPage.getByTestId('end-test-test-distributed-backend').click();
    await recPage.getByTestId('confirm-end-test-btn').click();

    await expect(candPage.getByTestId('revalidation-dialog')).toBeVisible();
    await expect(candPage.getByTestId('revalidation-dialog')).toContainText(
      /1 saved answers were submitted/i
    );
    await candPage.getByTestId('view-result-btn').click();
    await expect(candPage.getByTestId('result-score')).toBeVisible();

    expect(consoleErrors).toEqual([]);

    await candCtx.close();
    await recCtx.close();
  });
});
