import { expect, test } from '@playwright/test';

// Valid 80x40 PNG image (generated via sharp) for upload & WebP conversion testing
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAYAAABpYH0BAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAlUlEQVRoge2W0QkDQRCFrq+UYulbjOkhB3ks+DENiDLv+XDszs8MnuCdVwIFkAC6rCgDCaAZyL1LoIQJoBnIPsUSJoCubeqJEEDXRjVjCKA3XUOaAJqB7FMsYQLo2qaeCAF0bVQzhgB60zWkCaAZyD7FEiaArm3qiRBA10Y1YwigN11DmgCagexTLGEC6Nqmngj/B/gF3jR5w3sYw3wAAAAASUVORK5CYII=';

test.describe('Part 7: Assessment Module, Diagrams, Multi-Type Scoring & Validation', () => {
  test('enforces >=30m and >=15Q server validation, validates & optimizes images, scores all 4 question types, and renders diagrams offline/online', async ({
    browser,
    request,
  }) => {
    const recLogin = await request.post('/api/auth/demo-login', {
      data: { role: 'RECRUITER', deviceId: 'e2e-part7-rec' },
    });
    expect(recLogin.status()).toBe(200);
    const { token: recToken } = (await recLogin.json()) as { token: string };

    // 1. Server validation rejects < 30 min duration
    const shortDurRes = await request.post('/api/recruiter/tests', {
      headers: { Authorization: `Bearer ${recToken}` },
      data: {
        title: 'Invalid Short Duration',
        roleTag: 'QA',
        description: 'Should fail validation',
        durationSec: 900,
        windowStart: new Date().toISOString(),
        windowEnd: new Date(Date.now() + 86400_000).toISOString(),
        questions: [
          {
            type: 'SINGLE_CHOICE',
            prompt: 'Valid prompt question',
            options: ['A', 'B', 'C', 'D'],
            correctOption: 'A',
            marks: 2,
          },
        ],
      },
    });
    expect(shortDurRes.status()).toBe(400);

    // 2. Server validation rejects publishing with < 15 questions, while allowing draft save
    const draftRes = await request.post('/api/recruiter/tests', {
      headers: { Authorization: `Bearer ${recToken}` },
      data: {
        title: `Draft Under 15Q ${Date.now()}`,
        roleTag: 'Architect',
        description: 'Draft saved with 1 question first',
        durationSec: 1800,
        windowStart: new Date().toISOString(),
        windowEnd: new Date(Date.now() + 86400_000).toISOString(),
        publish: false,
        questions: [
          {
            type: 'INTEGER',
            prompt: 'What is 10 + 20?',
            correctInteger: 30,
            marks: 2,
          },
        ],
      },
    });
    expect(draftRes.status()).toBe(201);
    const { test: createdDraft } = (await draftRes.json()) as {
      test: { id: string };
    };

    const failPublishRes = await request.post(
      `/api/recruiter/tests/${createdDraft.id}/publish`,
      { headers: { Authorization: `Bearer ${recToken}` } }
    );
    expect(failPublishRes.status()).toBe(400);

    // 3. Rejects invalid non-image / fake SVG uploads and optimizes valid PNG -> WebP variants
    const invalidImgRes = await request.post('/api/recruiter/media', {
      headers: { Authorization: `Bearer ${recToken}` },
      data: {
        fileName: 'exploit.svg',
        dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      },
    });
    expect(invalidImgRes.status()).toBe(400);

    const validImgRes = await request.post('/api/recruiter/media', {
      headers: { Authorization: `Bearer ${recToken}` },
      data: {
        fileName: 'architecture-sample.png',
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
      },
    });
    expect(validImgRes.status()).toBe(201);
    const { asset } = (await validImgRes.json()) as {
      asset: { id: string; url: string };
    };

    const webpRes = await request.get(`${asset.url}?w=480`);
    expect(webpRes.status()).toBe(200);
    expect(webpRes.headers()['content-type']).toBe('image/webp');

    // 4. Candidate takes the 16-question sample assessment (all 4 types + diagrams + word counter)
    const candEmail = `part7_cand_${Date.now()}@savepoint.dev`;
    const regRes = await request.post('/api/auth/register', {
      data: {
        email: candEmail,
        password: 'password123',
        name: 'Part7 Candidate',
        deviceId: 'part7-cand-dev',
      },
    });
    expect(regRes.status()).toBe(201);

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();

    const capturedBodies: string[] = [];
    page.on('response', async (resp) => {
      if (resp.url().includes('/api/attempts/') && resp.status() === 200) {
        try {
          capturedBodies.push(await resp.text());
        } catch {
          // ignore
        }
      }
    });

    await page.goto('/signin');
    await page.locator('#email').fill(candEmail);
    await page.locator('#password').fill('password123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/home/);

    await page
      .getByTestId('test-card-test-frontend-systems')
      .getByRole('button', { name: /Review rules & start|Resume assessment/i })
      .click();
    await page.locator('#consent-check').click();
    await page.getByTestId('start-assessment-btn').click();
    await expect(page).toHaveURL(/\/attempt\//);
    await expect(page.getByRole('timer')).toBeVisible();

    // Ensure no answer keys or explanations leak in question JSON during active attempt
    expect(capturedBodies.length).toBeGreaterThan(0);
    for (const body of capturedBodies) {
      expect(body).not.toContain('"correctOption":');
      expect(body).not.toContain('"correctOptions":');
      expect(body).not.toContain('"correctInteger":');
      const parsed = JSON.parse(body) as {
        attempt?: { test?: { questions?: Array<Record<string, unknown>> } };
        evaluations?: unknown;
      };
      expect(parsed.evaluations).toBeUndefined();
      for (const q of parsed.attempt?.test?.questions ?? []) {
        expect('correctOption' in q).toBe(false);
        expect('correctOptions' in q).toBe(false);
        expect('correctInteger' in q).toBe(false);
        expect('explanation' in q).toBe(false);
      }
    }

    // Q1: verify technical architecture diagram loads cleanly and answer Single Choice
    const diagramImg = page.locator('img[alt*="StateSync"]').first();
    await expect(diagramImg).toBeVisible();
    await expect
      .poll(
        () =>
          diagramImg.evaluate(
            (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
          ),
        { timeout: 10_000 }
      )
      .toBe(true);
    await page.getByRole('radio').first().click();

    // Q8: Multi-Select MCQ (select all 3 correct checkboxes -> +3 marks)
    await page.getByRole('button', { name: /Question 8/i }).click();
    await page.getByRole('checkbox').nth(0).click();
    await page.getByRole('checkbox').nth(1).click();
    await page.getByRole('checkbox').nth(2).click();

    // Q13: Integer question (correct integer = 30 -> +2 marks)
    await page.getByRole('button', { name: /Question 13/i }).click();
    const intInput = page.locator('#integer-answer-test-frontend-systems-q13');
    await intInput.fill('30');

    // Q7: Short Text with live word counter & offline recovery
    await page.getByRole('button', { name: /Question 7/i }).click();
    const textAns =
      'Per-field versioning handles independent answers without CRDT merge overhead across offline sessions.';
    await page.locator('textarea').first().fill(textAns);
    await expect(
      page.getByTestId('word-counter-test-frontend-systems-q7')
    ).toContainText('12 words');
    await page.waitForTimeout(450);

    // Go offline, reload offline, verify restored answers & reconnect -> submit
    await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
    await ctx.setOffline(true);
    await page.reload();
    await expect(page.locator('textarea').first()).toHaveValue(textAns);
    await expect(
      page.getByTestId('word-counter-test-frontend-systems-q7')
    ).toContainText('12 words');

    await ctx.setOffline(false);
    await page.waitForTimeout(500);

    // Submit & verify auto-graded score across Single (2) + Multi (3) + Integer (2) = 7 / 30
    await page.getByRole('button', { name: /Review & submit/i }).first().click();
    await page.getByTestId('open-submit-dialog-btn').click();
    await page.getByTestId('confirm-submit-btn').click();
    await expect(page).toHaveURL(/\/result\//);
    await expect(page.getByTestId('result-score')).toContainText('7 / 30');
    await expect(page.getByTestId('answer-key-withheld-notice')).toBeVisible();
    await expect(page.getByText('Question review & explanations')).toBeHidden();

    // 5. Retake the same assessment multiple times (Attempt #2) and verify independent answers & preservation
    await page.getByTestId('retake-assessment-btn').click();
    await expect(page).toHaveURL(/\/pretest\/test-frontend-systems/);
    await expect(page.getByTestId('start-assessment-btn')).toContainText('Attempt #2');
    await page.locator('#consent-check').click();
    await page.getByTestId('start-assessment-btn').click();
    await expect(page).toHaveURL(/\/attempt\//);
    await expect(page.getByText('Attempt #2')).toBeVisible();

    // Only answer Q1 in Attempt #2 -> score = 2 / 30 (Attempt #1 remains 7 / 30)
    await page.getByRole('radio').first().click();
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: /Review & submit/i }).first().click();
    await page.getByTestId('open-submit-dialog-btn').click();
    await page.getByTestId('confirm-submit-btn').click();
    await expect(page).toHaveURL(/\/result\//);
    await expect(page.getByTestId('result-score')).toContainText('2 / 30');
    await expect(page.getByText('Attempt #2')).toBeVisible();

    // Also verify "Attempt again" appears on Candidate Home
    await page.getByRole('button', { name: 'Back to assessments' }).first().click();
    await expect(page).toHaveURL(/\/home/);
    await expect(page.getByTestId('retake-test-test-frontend-systems')).toBeVisible();
    await expect(page.getByText(/2 attempts/i).first()).toBeVisible();

    await ctx.close();
  });

  test('supports offline recruiter test builder editing, reconnect sync, and two-device draft conflict resolution', async ({
    browser,
    request,
  }) => {
    const draftSlug = `draft_off_${Date.now()}`;
    const recCtx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const recPage1 = await recCtx1.newPage();
    await recPage1.goto('/signin');
    await recPage1.getByTestId('demo-recruiter-btn').click();
    await expect(recPage1).toHaveURL(/\/recruiter\/tests/);

    await recPage1.goto(`/recruiter/builder/${draftSlug}`);
    await recPage1.locator('#builder-title').fill('Online Draft Title');
    await recPage1.waitForTimeout(450);

    // Ensure SW controls page, go offline, edit description & advance to Step 2
    await recPage1.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
    await recCtx1.setOffline(true);
    await recPage1.locator('#builder-desc').fill('Offline draft description preserved in IDB');
    await recPage1.waitForTimeout(450);

    // Reload while offline -> verify draft title & offline description restored
    await recPage1.reload();
    await expect(recPage1.locator('#builder-title')).toHaveValue('Online Draft Title');
    await expect(recPage1.locator('#builder-desc')).toHaveValue(
      'Offline draft description preserved in IDB'
    );

    // Come back online -> verify outbox flushes cleanly
    await recCtx1.setOffline(false);
    await expect(recPage1.getByTestId('state-pill')).toHaveAttribute('data-state', 'saved', {
      timeout: 8000,
    });

    // Simulate second recruiter device making a divergent edit on the same draft title
    const recLogin = await request.post('/api/auth/demo-login', {
      data: { role: 'RECRUITER', deviceId: 'builder-dev-b' },
    });
    const { token: recToken, user: recUser } = (await recLogin.json()) as {
      token: string;
      user: { id: string };
    };

    const conflictRes = await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${recToken}` },
      data: {
        ops: [
          {
            opId: `builder-conflict-${Date.now()}`,
            entityType: 'test_draft',
            entityId: `${recUser.id}:${draftSlug}`,
            fieldKey: 'title',
            value: 'Tablet B Competing Title',
            baseVersion: 0,
            deviceId: 'builder-dev-b',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(conflictRes.status()).toBe(200);
    const conflictData = (await conflictRes.json()) as {
      results: Array<{ status: string }>;
    };
    expect(conflictData.results[0].status).toBe('CONFLICT');

    // Recruiter resolves the test_draft conflict cleanly in UI
    await recPage1.goto('/conflicts');
    await expect(recPage1.getByText('Assessment title')).toBeVisible();
    await recPage1.getByRole('button', { name: 'Use this' }).first().click();
    await expect(recPage1.getByText(/Needs your decision/i)).toBeHidden();
    await expect(
      recPage1.getByText(/user-resolves · (client_chosen|server_chosen)/i)
    ).toBeVisible();

    await recCtx1.close();
  });
});
