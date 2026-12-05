import { expect, test } from '@playwright/test';

test.describe('Public Deployment Full Hackathon Audit', () => {
  test('verifies public WSS, multi-tab BroadcastChannel guard, 4-step Test Builder, and deadline expiry enforcement', async ({
    browser,
    request,
  }) => {
    const consoleErrors: string[] = [];

    // 1. Recruiter uses 4-step Test Builder to create & publish a short-window test
    const recCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await recCtx.addInitScript(() => {
      window.localStorage.setItem('savepoint-inspector', '1');
    });
    const recPage = await recCtx.newPage();
    recPage.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });

    await recPage.goto('/signin');
    await recPage.getByTestId('demo-recruiter-btn').click();
    await expect(recPage).toHaveURL(/\/recruiter\/tests/);

    // Verify Socket.IO connects cleanly over public HTTPS/WSS in State Inspector
    await recPage.keyboard.press('Control+.');
    await expect(recPage.getByRole('dialog', { name: 'State Inspector' })).toContainText(
      'connected'
    );
    await recPage.keyboard.press('Escape');

    // Open 4-step Test Builder
    await recPage.getByRole('button', { name: /New assessment/i }).click();
    await expect(recPage).toHaveURL(/\/recruiter\/builder\//);

    const createdTitle = `Public Audit Test ${Date.now()}`;
    await recPage.getByPlaceholder(/Frontend Reliability Screening/i).fill(createdTitle);
    await recPage.getByPlaceholder(/Frontend Engineer/i).fill('QA Systems');
    await recPage
      .getByPlaceholder(/Briefly describe what this assessment evaluates/i)
      .fill('End-to-end public deployment verification test.');
    await recPage.getByRole('button', { name: 'Next' }).click();
    for (let i = 0; i < 14; i++) {
      await recPage.getByTestId('add-question-btn').click();
      await recPage
        .getByTestId(`builder-question-${i + 1}`)
        .locator('textarea')
        .first()
        .fill(`Audit verification question ${i + 2}`);
    }
    await recPage.getByRole('button', { name: 'Next' }).click();
    await recPage.getByRole('button', { name: 'Next' }).click();
    await recPage.getByRole('button', { name: /Publish assessment/i }).click();
    await expect(recPage).toHaveURL(/\/recruiter\/tests/);
    await expect(recPage.getByText(createdTitle)).toBeVisible();

    // 2. Candidate sees published test, opens Attempt, and triggers Multi-Tab BroadcastChannel guard
    const candCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const candPage1 = await candCtx.newPage();
    candPage1.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });

    await candPage1.goto('/signin');
    await candPage1.getByTestId('demo-candidate-btn').click();
    await expect(candPage1).toHaveURL(/\/home/);
    await expect(candPage1.getByText(createdTitle)).toBeVisible();

    await candPage1
      .locator('div', { hasText: createdTitle })
      .getByRole('button', { name: /Review rules & start/i })
      .first()
      .click();

    await candPage1.locator('#consent-check').click();
    await candPage1.getByTestId('start-assessment-btn').click();
    await expect(candPage1).toHaveURL(/\/attempt\//);
    const attemptUrl = candPage1.url();

    // Open same attempt in a second tab within the same browser context -> BroadcastChannel guard triggers
    const candPage2 = await candCtx.newPage();
    await candPage2.goto(attemptUrl);
    await expect(
      candPage2.getByText('Already open in another tab')
    ).toBeVisible();
    await candPage2.close();

    // 3. Verify deadline enforcement via API: create a 60s test with 0s grace whose windowEnd is 2s away
    const recLogin = await request.post('/api/auth/demo-login', {
      data: { role: 'RECRUITER', deviceId: 'audit-rec' },
    });
    const { token: recToken } = (await recLogin.json()) as { token: string };

    const candReg = await request.post('/api/auth/register', {
      data: {
        email: `deadline_cand_${Date.now()}@savepoint.dev`,
        password: 'password123',
        name: 'Deadline Candidate',
        deviceId: 'audit-cand',
      },
    });
    const { token: candToken } = (await candReg.json()) as { token: string };

    const shortTestRes = await request.post('/api/recruiter/tests', {
      headers: { Authorization: `Bearer ${recToken}` },
      data: {
        title: `Expiry Audit ${Date.now()}`,
        roleTag: 'Systems',
        description: 'Short window deadline test',
        durationSec: 1800,
        windowStart: new Date(Date.now() - 5000).toISOString(),
        windowEnd: new Date(Date.now() + 2500).toISOString(),
        offlineBudgetSec: 60,
        graceSec: 0,
        publish: true,
        questions: Array.from({ length: 15 }, (_, idx) => ({
          type: 'SINGLE_CHOICE',
          difficulty: 'EASY',
          prompt: `Window expiry check Q${idx + 1}: 1 + 1 = ?`,
          options: ['1', '2', '3', '4'],
          correctOption: '2',
          marks: 2,
        })),
      },
    });
    expect(shortTestRes.status()).toBe(201);
    const { test: shortTest } = (await shortTestRes.json()) as {
      test: { id: string };
    };

    const startShort = await request.post(`/api/tests/${shortTest.id}/start`, {
      headers: { Authorization: `Bearer ${candToken}` },
      data: { deviceId: 'audit-cand' },
    });
    expect(startShort.status()).toBe(201);
    const { attempt: shortAttempt } = (await startShort.json()) as {
      attempt: { id: string };
    };

    // Wait 3.2s so windowEnd + graceSec (0s) elapses, then submit -> must mark EXPIRED
    await candPage1.waitForTimeout(3200);
    const lateSubmit = await request.post(`/api/attempts/${shortAttempt.id}/submit`, {
      headers: { Authorization: `Bearer ${candToken}` },
      data: { deviceId: 'audit-cand' },
    });
    expect(lateSubmit.status()).toBe(200);
    const lateSubmitData = (await lateSubmit.json()) as {
      expired: boolean;
      attempt: { status: string };
    };
    expect(lateSubmitData.expired).toBe(true);
    expect(lateSubmitData.attempt.status).toBe('EXPIRED');

    // End the temporary test created for audit
    await request.post(`/api/recruiter/tests/${shortTest.id}/end`, {
      headers: { Authorization: `Bearer ${recToken}` },
    });
    const recTestsRes = await request.get('/api/recruiter/tests', {
      headers: { Authorization: `Bearer ${recToken}` },
    });
    const recTestsData = (await recTestsRes.json()) as {
      tests: Array<{ id: string; title: string }>;
    };
    const pubTest = recTestsData.tests.find((t) => t.title === createdTitle);
    if (pubTest) {
      await request.post(`/api/recruiter/tests/${pubTest.id}/end`, {
        headers: { Authorization: `Bearer ${recToken}` },
      });
    }

    expect(consoleErrors).toEqual([]);

    await candCtx.close();
    await recCtx.close();
  });
});
