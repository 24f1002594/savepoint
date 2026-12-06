import { expect, test } from '@playwright/test';

test.describe('SavePoint Two-Device & Offline StateSync E2E', () => {
  test('offline crash recovery, cross-device takeover, stale reconciliation, and recruiter timeline', async ({
    browser,
  }) => {
    // 1. Device A (Mobile Candidate) signs in, confirms details, starts assessment
    const contextA = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    await contextA.addInitScript(() => {
      window.localStorage.setItem('savepoint-inspector', '1');
    });
    const pageA = await contextA.newPage();

    const capturedApiPayloads: string[] = [];
    pageA.on('response', async (res) => {
      if (
        res.status() === 200 &&
        (res.url().includes('/api/tests') || res.url().includes('/api/attempts/'))
      ) {
        try {
          capturedApiPayloads.push(await res.text());
        } catch {
          // ignore
        }
      }
    });

    await pageA.goto('/');
    await pageA.getByTestId('demo-candidate-btn').click();
    await expect(pageA).toHaveURL(/\/home/);

    // Start seeded Product Engineering assessment
    await pageA
      .getByTestId('test-card-test-product-engineering')
      .getByRole('button', { name: /Review rules & start|Resume assessment/i })
      .click();

    if (pageA.url().includes('/pretest/')) {
      await pageA.locator('#consent-check').click();
      await pageA.getByTestId('start-assessment-btn').click();
    }

    await expect(pageA).toHaveURL(/\/attempt\//);
    const attemptUrl = pageA.url();
    const attemptId = attemptUrl.split('/attempt/')[1].split('?')[0];

    // Verify no 200 candidate API response ever leaks correctOption
    expect(capturedApiPayloads.length).toBeGreaterThan(0);
    for (const body of capturedApiPayloads) {
      expect(body).not.toContain('correctOption');
    }

    // Answer Q1 online, navigate to Q7 (short text question), flag it
    await pageA.getByRole('radio').first().click();
    await pageA.waitForTimeout(450);

    // Jump to Q7 via mobile navigator
    await pageA.getByRole('button', { name: /Open question navigator/i }).click();
    await pageA.getByRole('button', { name: /Question 7/i }).click();

    await pageA.getByRole('button', { name: /Flag/i }).click();

    // Ensure PWA service worker is controlling the page before testing offline reload
    await pageA.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));

    // 2. Simulate signal drop mid-test (Device A goes offline)
    await contextA.setOffline(true);
    await expect(pageA.getByTestId('offline-attempt-banner')).toBeVisible();

    const shortText = 'Per-field versioning avoids CRDT overhead for structured assessment forms.';
    const textarea = pageA.locator('textarea').first();
    await textarea.fill(shortText);
    await pageA.waitForTimeout(450);

    // 3. Simulate tab crash / close while offline, then reopen offline
    await pageA.close();
    const pageARecovered = await contextA.newPage();
    const restoreStart = Date.now();
    await pageARecovered.goto(attemptUrl);
    await expect(pageARecovered.locator('textarea').first()).toHaveValue(shortText);
    const restoreElapsedMs = Date.now() - restoreStart;

    // Verify offline banner & flagged badge survived crash recovery
    await expect(pageARecovered.getByTestId('offline-attempt-banner')).toBeVisible();
    await expect(pageARecovered.getByText('Flagged for review')).toBeVisible();

    // 4. Device B (Desktop) logs in as same candidate -> sees Resume Card -> takes over
    const contextB = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    await contextB.addInitScript(() => {
      window.localStorage.setItem('savepoint-inspector', '1');
    });
    const pageB = await contextB.newPage();
    await pageB.goto('/');
    await pageB.getByTestId('demo-candidate-btn').click();
    await expect(pageB).toHaveURL(/\/home/);

    // Resume card should appear on Device B with named restored state types & permissions
    await expect(pageB.getByTestId('resume-card')).toBeVisible();
    await expect(pageB.getByTestId('resume-restored-types')).toContainText(/Restored:/i);
    await expect(pageB.getByTestId('resume-restored-types')).toContainText(/offline used/i);
    await expect(pageB.getByTestId('resume-permissions')).toContainText(/role: candidate/i);
    await pageB.getByTestId('resume-here-btn').click();
    await expect(pageB).toHaveURL(/\/attempt\//);

    // Confirm takeover dialog on Device B
    await expect(pageB.getByTestId('takeover-dialog')).toBeVisible();
    await pageB.getByTestId('confirm-takeover-btn').click();
    await expect(pageB.getByTestId('takeover-dialog')).toBeHidden();

    // Device B answers Q7 on the new epoch
    await pageB.getByRole('button', { name: /Question 7/i }).click();
    const activeEpochAnswer = 'Final answer from Device B (epoch 2).';
    await pageB.locator('textarea').first().fill(activeEpochAnswer);
    await pageB.waitForTimeout(500);

    // 5. Device A comes back online -> receives superseded notice & flushes stale offline op + shows reconciliation summary
    const reconcileStart = Date.now();
    await contextA.setOffline(false);
    await expect(pageARecovered.getByTestId('takeover-dialog')).toBeVisible();
    await expect(pageARecovered.getByTestId('reconcile-summary-banner')).toBeVisible({
      timeout: 8000,
    });
    const reconcileElapsedMs = Date.now() - reconcileStart;

    // Device B submits the attempt
    await pageB.getByRole('button', { name: /Review & submit/i }).first().click();
    await pageB.getByTestId('open-submit-dialog-btn').click();
    await pageB.getByTestId('confirm-submit-btn').click();
    await expect(pageB).toHaveURL(new RegExp(`/result/${attemptId}`));
    await expect(pageB.getByTestId('result-score')).toBeVisible();

    // 6. Recruiter views the attempt timeline & sees TAKEOVER + OFFLINE_END + SUBMITTED
    const contextR = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const pageR = await contextR.newPage();
    await pageR.goto('/');
    await pageR.getByTestId('demo-recruiter-btn').click();
    await expect(pageR).toHaveURL(/\/recruiter\/tests/);

    await pageR.goto(`/recruiter/attempts/${attemptId}`);
    await expect(pageR.getByText('Audit Event Timeline')).toBeVisible();
    await expect(pageR.getByText('Device takeover')).toBeVisible();
    await expect(pageR.getByText('Attempt submitted')).toBeVisible();

    // Read State Inspector metrics from Device B and Device A before closing
    await pageB.keyboard.press('Control+.');
    await expect(pageB.getByText('State Inspector')).toBeVisible();
    const inspectorText = await pageB
      .getByRole('dialog', { name: 'State Inspector' })
      .innerText();

    await pageARecovered.getByRole('button', { name: 'Return home' }).click();
    await expect(pageARecovered).toHaveURL(/\/home/);
    await pageARecovered.keyboard.press('Control+.');
    await expect(pageARecovered.getByText('State Inspector')).toBeVisible();
    const deviceAInspectorText = await pageARecovered
      .getByRole('dialog', { name: 'State Inspector' })
      .innerText();

    console.log('--- MEASURED BENCHMARK TELEMETRY ---');
    console.log(`Cold Offline Reload Restore Time (E2E): ${restoreElapsedMs} ms`);
    console.log(`Offline-to-Online Reconnect + Revalidate (E2E): ${reconcileElapsedMs} ms`);
    console.log('Device B Inspector:\n' + inspectorText);
    console.log('Device A Inspector (after offline reconcile):\n' + deviceAInspectorText);

    await contextA.close();
    await contextB.close();
    await contextR.close();
  });
});
