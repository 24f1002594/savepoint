import { expect, test } from '@playwright/test';

test.describe('P0/P1 Cross-Device Position, Review Stage, and Recruiter Builder Resume', () => {
  test('restores exact question & focus on Device B, restores Review stage, and resumes Recruiter Test Builder across devices', async ({
    browser,
    request,
  }) => {
    // 1. Register a fresh candidate on Device A, navigate to Q7, type draft
    const uniqueEmail = `p0_cand_${Date.now()}@savepoint.dev`;
    const devACtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const devA = await devACtx.newPage();
    await devA.goto('/signin');
    await devA.getByRole('button', { name: 'Create an account' }).click();
    await devA.locator('#name').fill('Cross Device Candidate');
    await devA.locator('#email').fill(uniqueEmail);
    await devA.locator('#password').fill('password123');
    await devA.getByRole('button', { name: 'Create account' }).click();
    await expect(devA).toHaveURL(/\/home/);

    await devA
      .getByTestId('test-card-test-frontend-systems')
      .getByRole('button', { name: /Review rules & start|Resume assessment/i })
      .click();
    await expect(devA).toHaveURL(/\/(pretest|attempt)\//);

    if (devA.url().includes('/pretest/')) {
      await devA.locator('#consent-check').click();
      await devA.getByTestId('start-assessment-btn').click();
    }
    await expect(devA).toHaveURL(/\/attempt\//);
    const attemptUrl = devA.url();

    // Jump to Q7 and type partial short answer
    await devA.getByRole('button', { name: /Open question navigator/i }).click();
    await devA.getByRole('button', { name: /Question 7/i }).click();
    await expect(devA.getByText(/Question 7 \/ 16/)).toBeVisible();

    const partialDraft = 'Draft started on Device A at Q7';
    const taA = devA.locator('textarea').first();
    await taA.focus();
    await taA.fill(partialDraft);
    await taA.blur();
    await expect(devA.getByTestId('state-pill')).toHaveAttribute('data-state', 'saved', {
      timeout: 8000,
    });

    // 2. Device B signs in as same candidate -> clicks Resume here -> confirms takeover -> MUST land directly on Q7 with Device A's draft!
    const devBCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const devB = await devBCtx.newPage();
    await devB.goto('/signin');
    await devB.locator('#email').fill(uniqueEmail);
    await devB.locator('#password').fill('password123');
    await devB.getByRole('button', { name: 'Sign in' }).click();
    await expect(devB).toHaveURL(/\/home/);

    await expect(devB.getByTestId('resume-card')).toContainText('Question 7 of 16');
    await devB.getByTestId('resume-here-btn').click();
    await expect(devB).toHaveURL(/\/attempt\//);
    await devB.getByTestId('confirm-takeover-btn').click();

    await expect(devB.getByText(/Question 7 \/ 16/)).toBeVisible();
    await expect(devB.locator('textarea').first()).toHaveValue(partialDraft);

    // 3. Enter Review & submit stage on Device B -> reload -> must restore directly on Review stage
    await devB.getByRole('button', { name: /Review & submit/i }).first().click();
    await expect(devB.getByText('Review and submit')).toBeVisible();
    await devB.waitForTimeout(500);

    await devB.reload();
    await expect(devB.getByText('Review and submit')).toBeVisible();

    // Submit and verify snapshot cleared on /home
    await devB.getByTestId('open-submit-dialog-btn').click();
    await devB.getByTestId('confirm-submit-btn').click();
    await expect(devB).toHaveURL(/\/result\//);
    await devB.goto('/home');
    await expect(devB.getByTestId('resume-card')).toBeHidden();

    // 4. Recruiter on Laptop A starts Test Builder, advances to Step 2 (Questions), edits prompt -> Tablet B resumes on Step 2!
    const recACtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const recA = await recACtx.newPage();
    await recA.goto('/signin');
    await recA.getByTestId('demo-recruiter-btn').click();
    await expect(recA).toHaveURL(/\/recruiter\/tests/);

    await recA.getByRole('button', { name: /New assessment/i }).click();
    await expect(recA).toHaveURL(/\/recruiter\/builder\//);

    const draftTitle = 'Cross-Device Builder Draft';
    await recA.getByPlaceholder(/Frontend Reliability Screening/i).fill(draftTitle);
    await recA.getByPlaceholder(/Frontend Engineer/i).fill('Platform Engineer');
    await recA
      .getByPlaceholder(/Briefly describe what this assessment evaluates/i)
      .fill('Testing cross-device builder workflow continuity.');
    await recA.waitForTimeout(500);

    // Advance to Step 2 (Questions)
    await recA.getByRole('button', { name: 'Next' }).click();
    await expect(recA.getByRole('tab', { name: '2. Questions' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    const customPrompt = 'Explain optimistic concurrency across devices.';
    await recA.getByPlaceholder(/question prompt/i).first().fill(customPrompt);
    await recA.waitForTimeout(450);
    await expect(recA.getByTestId('state-pill')).toHaveAttribute('data-state', 'saved', {
      timeout: 8000,
    });
    await recACtx.close();

    // Tablet B opens Recruiter Tests -> sees Resume Card with "Step 2 of 4" -> lands on Step 2 with customPrompt!
    const recBCtx = await browser.newContext({ viewport: { width: 768, height: 1024 } });
    const recB = await recBCtx.newPage();
    await recB.goto('/signin');
    await recB.getByTestId('demo-recruiter-btn').click();
    await expect(recB).toHaveURL(/\/recruiter\/tests/);

    await expect(recB.getByTestId('resume-card')).toBeVisible();
    await expect(recB.getByTestId('resume-card')).toContainText(draftTitle);
    await expect(recB.getByTestId('resume-card')).toContainText('Step 2 of 4');
    await recB.getByTestId('resume-here-btn').click();

    await expect(recB).toHaveURL(/\/recruiter\/builder\//);
    await expect(recB.getByRole('tab', { name: '2. Questions' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(recB.getByPlaceholder(/question prompt/i).first()).toHaveValue(
      customPrompt
    );

    // Save draft & clean up builder draft (publish requires 15+ questions)
    await recB.getByRole('button', { name: 'Next' }).click();
    await recB.getByRole('button', { name: 'Next' }).click();
    await recB.getByRole('button', { name: /Save as draft/i }).click();
    await expect(recB).toHaveURL(/\/recruiter\/tests/);

    // 5. Verify test_draft scoping blocks accessing another recruiter's draft ID
    const recLogin = await request.post('/api/auth/demo-login', {
      data: { role: 'RECRUITER', deviceId: 'sec-rec' },
    });
    const { token: recToken } = (await recLogin.json()) as { token: string };
    const forbiddenDraft = await request.get(
      '/api/entities/test_draft/other-recruiter-id:new',
      {
        headers: { Authorization: `Bearer ${recToken}` },
      }
    );
    expect(forbiddenDraft.status()).toBe(403);

    await devACtx.close();
    await devBCtx.close();
    await recBCtx.close();
    void attemptUrl;
  });
});
