import { expect, test } from '@playwright/test';

test.describe('Security Fixes & Extended Rule Implementations', () => {
  test('blocks recruiter self-registration, enforces concurrency locks, auto-merges stale untouched answers, and supports recruiter flag override & manual grading', async ({
    browser,
    request,
  }) => {
    // 1. Public registration must block RECRUITER role escalation
    const escRes = await request.post('/api/auth/register', {
      data: {
        email: `attacker_${Date.now()}@savepoint.dev`,
        password: 'password123',
        name: 'Escalation Test',
        role: 'RECRUITER',
        deviceId: 'dev-sec-test',
      },
    });
    expect(escRes.status()).toBe(403);

    // 2. Candidate registration always yields CANDIDATE role
    const candEmail = `cand_${Date.now()}@savepoint.dev`;
    const regRes = await request.post('/api/auth/register', {
      data: {
        email: candEmail,
        password: 'password123',
        name: 'Security Candidate',
        deviceId: 'dev-cand-1',
      },
    });
    expect(regRes.status()).toBe(201);
    const regData = (await regRes.json()) as {
      token: string;
      user: { id: string; role: string };
    };
    expect(regData.user.role).toBe('CANDIDATE');

    // Candidate cannot access recruiter endpoints
    const forbiddenTests = await request.get('/api/recruiter/tests', {
      headers: { Authorization: `Bearer ${regData.token}` },
    });
    expect(forbiddenTests.status()).toBe(403);

    // 3. Concurrent ops on same user-resolves field serialize cleanly via DB advisory lock
    const [opResA, opResB] = await Promise.all([
      request.post('/api/ops/batch', {
        headers: { Authorization: `Bearer ${regData.token}` },
        data: {
          ops: [
            {
              opId: `race-a-${Date.now()}`,
              entityType: 'candidate_details',
              entityId: regData.user.id,
              fieldKey: 'college',
              value: 'College Alpha',
              baseVersion: 1,
              deviceId: 'dev-cand-1',
              epoch: 1,
              offlineMs: 0,
              clientTs: Date.now(),
            },
          ],
        },
      }),
      request.post('/api/ops/batch', {
        headers: { Authorization: `Bearer ${regData.token}` },
        data: {
          ops: [
            {
              opId: `race-b-${Date.now()}`,
              entityType: 'candidate_details',
              entityId: regData.user.id,
              fieldKey: 'college',
              value: 'College Beta',
              baseVersion: 1,
              deviceId: 'dev-cand-2',
              epoch: 1,
              offlineMs: 0,
              clientTs: Date.now(),
            },
          ],
        },
      }),
    ]);
    expect(opResA.status()).toBe(200);
    expect(opResB.status()).toBe(200);
    const bodyA = (await opResA.json()) as { results: Array<{ status: string }> };
    const bodyB = (await opResB.json()) as { results: Array<{ status: string }> };
    const statuses = [bodyA.results[0].status, bodyB.results[0].status].sort();
    expect(statuses).toEqual(['APPLIED', 'CONFLICT']);

    // 4. Older-device auto-merge for untouched field + late-answer flagging + recruiter override & manual grading
    const startRes = await request.post('/api/tests/test-frontend-systems/start', {
      headers: { Authorization: `Bearer ${regData.token}` },
      data: { deviceId: 'dev-cand-1' },
    });
    expect(startRes.status()).toBe(201);
    const startData = (await startRes.json()) as {
      attempt: { id: string; sessionEpoch: number };
    };
    const attemptId = startData.attempt.id;

    // Device 2 takes over -> epoch becomes 2
    const takeoverRes = await request.post(`/api/attempts/${attemptId}/takeover`, {
      headers: { Authorization: `Bearer ${regData.token}` },
      data: { deviceId: 'dev-cand-2', deviceLabel: 'Desktop Chrome' },
    });
    expect(takeoverRes.status()).toBe(200);

    // Device 1 (stale epoch 1) submits an answer to Q2 (which Device 2 never touched)
    // AND exceeds offline budget (650_000 ms > 600_000 ms) -> should auto-merge AND flag!
    const staleMergeRes = await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${regData.token}` },
      data: {
        ops: [
          {
            opId: `stale-untouched-${Date.now()}`,
            entityType: 'attempt',
            entityId: attemptId,
            fieldKey: 'answer.test-frontend-systems-q2',
            value:
              'Attaching a unique client-generated opId checked against a server ops log',
            baseVersion: 0,
            deviceId: 'dev-cand-1',
            epoch: 1,
            offlineMs: 650_000,
            clientTs: Date.now(),
          },
          {
            opId: `short-ans-${Date.now()}`,
            entityType: 'attempt',
            entityId: attemptId,
            fieldKey: 'answer.test-frontend-systems-q7',
            value: 'Per-field versioning handles structured forms cleanly.',
            baseVersion: 0,
            deviceId: 'dev-cand-2',
            epoch: 2,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(staleMergeRes.status()).toBe(200);
    const staleMergeData = (await staleMergeRes.json()) as {
      results: Array<{ status: string; flagged?: boolean }>;
    };
    expect(staleMergeData.results[0].status).toBe('APPLIED');
    expect(staleMergeData.results[0].flagged).toBe(true);

    // Submit attempt -> flagged Q2 excluded from default score (score = 0)
    const submitRes = await request.post(`/api/attempts/${attemptId}/submit`, {
      headers: { Authorization: `Bearer ${regData.token}` },
      data: { deviceId: 'dev-cand-2' },
    });
    expect(submitRes.status()).toBe(200);
    const submitData = (await submitRes.json()) as { score: number };
    expect(submitData.score).toBe(0);

    // Recruiter logs into UI, includes flagged Q2 (+2 marks) and grades short answer Q7 (+3 marks) -> score = 5
    const recCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const recPage = await recCtx.newPage();
    await recPage.goto('/signin');
    await recPage.getByTestId('demo-recruiter-btn').click();
    await expect(recPage).toHaveURL(/\/recruiter\/tests/);

    await recPage.goto(`/recruiter/attempts/${attemptId}`);
    await expect(recPage.getByTestId('recruiter-attempt-score')).toContainText('0 / 30');

    await recPage.getByTestId('include-flagged-test-frontend-systems-q2').click();
    await expect(recPage.getByTestId('recruiter-attempt-score')).toContainText('2 / 30');

    await recPage.getByTestId('grade-input-test-frontend-systems-q7').fill('3');
    await recPage.getByTestId('save-grade-test-frontend-systems-q7').click();
    await expect(recPage.getByTestId('recruiter-attempt-score')).toContainText('5 / 34');

    await expect(recPage.getByText('Recruiter flag decision')).toBeVisible();
    await expect(recPage.getByText('Short answer graded')).toBeVisible();

    // Cross-candidate IDOR check on /api/entities/attempt/:id must return 403
    const otherCandRes = await request.post('/api/auth/register', {
      data: {
        email: `other_${Date.now()}@savepoint.dev`,
        password: 'password123',
        name: 'Other Candidate',
        deviceId: 'dev-other-1',
      },
    });
    expect(otherCandRes.status()).toBe(201);
    const otherToken = ((await otherCandRes.json()) as { token: string }).token;

    const idorAttemptRes = await request.get(`/api/entities/attempt/${attemptId}`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    expect(idorAttemptRes.status()).toBe(403);

    const unknownEntityRes = await request.get('/api/entities/unknown_type/any_id', {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    expect(unknownEntityRes.status()).toBe(403);

    // Wildcard untrusted trycloudflare CORS origin must be rejected
    const evilCorsRes = await request.get('/api/health', {
      headers: { Origin: 'https://evil-attacker.trycloudflare.com' },
    });
    expect(evilCorsRes.headers()['access-control-allow-origin']).toBeUndefined();

    await recCtx.close();
  });

  test('enforces media auth, refresh token revocation, snapshot priority preservation, offline submission queue, and word-count warnings', async ({
    browser,
    request,
  }) => {
    // 1. Upload draft media as recruiter and verify access control
    const recLogin = await request.post('/api/auth/demo-login', {
      data: { role: 'RECRUITER', deviceId: 'sec-rec-media' },
    });
    expect(recLogin.status()).toBe(200);
    const { token: recToken } = (await recLogin.json()) as { token: string };

    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAYAAABpYH0BAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAlUlEQVRoge2W0QkDQRCFrq+UYulbjOkhB3ks+DENiDLv+XDszs8MnuCdVwIFkAC6rCgDCaAZyL1LoIQJoBnIPsUSJoCubeqJEEDXRjVjCKA3XUOaAJqB7FMsYQLo2qaeCAF0bVQzhgB60zWkCaAZyD7FEiaArm3qiRBA10Y1YwigN11DmgCagexTLGEC6Nqmngj/B/gF3jR5w3sYw3wAAAAASUVORK5CYII=';
    const uploadRes = await request.post('/api/recruiter/media', {
      headers: { Authorization: `Bearer ${recToken}` },
      data: { fileName: 'secret-draft.png', dataUrl: tinyPng },
    });
    expect(uploadRes.status()).toBe(201);
    const { asset } = (await uploadRes.json()) as { asset: { id: string } };

    // Fresh request context (no cookies/headers) must receive 401
    const unauthCtx = await browser.newContext();
    const unauthMediaRes = await unauthCtx.request.get(`/api/media/${asset.id}`);
    expect(unauthMediaRes.status()).toBe(401);

    // Registered candidate cannot read unlinked/draft recruiter diagram (403),
    // but can refresh once, replay fails on rotated token, and logout revokes refresh session
    const candEmail = `media_cand_${Date.now()}@savepoint.dev`;
    const candReg = await unauthCtx.request.post('/api/auth/register', {
      data: {
        email: candEmail,
        password: 'password123',
        name: 'Media Guard Candidate',
        deviceId: 'dev-media-guard',
      },
    });
    expect(candReg.status()).toBe(201);
    const { token: candToken } = (await candReg.json()) as {
      token: string;
    };

    const candDraftMedia = await unauthCtx.request.get(`/api/media/${asset.id}`, {
      headers: { Authorization: `Bearer ${candToken}` },
    });
    expect(candDraftMedia.status()).toBe(403);

    const ownerDraftMedia = await request.get(`/api/media/${asset.id}`, {
      headers: { Authorization: `Bearer ${recToken}` },
    });
    expect(ownerDraftMedia.status()).toBe(200);

    // Refresh works via cookie in unauthCtx, then logout revokes it
    const refreshOk = await unauthCtx.request.post('/api/auth/refresh');
    expect(((await refreshOk.json()) as { authenticated: boolean }).authenticated).toBe(true);
    await unauthCtx.request.post('/api/auth/logout');
    const refreshAfterLogout = await unauthCtx.request.post('/api/auth/refresh');
    expect(
      ((await refreshAfterLogout.json()) as { authenticated: boolean }).authenticated
    ).toBe(false);
    await unauthCtx.close();

    // 2. Snapshot isolation & priority: saving a pre_test snapshot must NOT erase active attempt snapshot
    const candLogin = await request.post('/api/auth/login', {
      data: {
        email: candEmail,
        password: 'password123',
        deviceId: 'dev-snap-1',
      },
    });
    const { token: snapToken } = (await candLogin.json()) as { token: string };

    const startRes = await request.post('/api/tests/test-frontend-systems/start', {
      headers: { Authorization: `Bearer ${snapToken}` },
      data: { deviceId: 'dev-snap-1' },
    });
    const { attempt } = (await startRes.json()) as { attempt: { id: string } };

    await request.put('/api/snapshots', {
      headers: { Authorization: `Bearer ${snapToken}` },
      data: {
        deviceId: 'dev-snap-1',
        workflow: 'attempt',
        entityId: attempt.id,
        step: 4,
        uiState: { route: `/attempt/${attempt.id}`, scrollY: 120 },
        transient: { testTitle: 'Frontend Systems & Resilient State' },
      },
    });
    await request.put('/api/snapshots', {
      headers: { Authorization: `Bearer ${snapToken}` },
      data: {
        deviceId: 'dev-snap-1',
        workflow: 'pre_test',
        entityId: 'test-distributed-backend',
        step: 0,
        uiState: { route: '/pretest/test-distributed-backend', scrollY: 0 },
        transient: { testTitle: 'Distributed Backend & Sync Architecture' },
      },
    });

    const latestRes = await request.get('/api/snapshots/latest?deviceId=dev-snap-2', {
      headers: { Authorization: `Bearer ${snapToken}` },
    });
    const latestJson = (await latestRes.json()) as {
      resumeCandidate: { snapshot: { workflow: string; entityId: string; step: number } } | null;
    };
    expect(latestJson.resumeCandidate?.snapshot.workflow).toBe('attempt');
    expect(latestJson.resumeCandidate?.snapshot.entityId).toBe(attempt.id);
    expect(latestJson.resumeCandidate?.snapshot.step).toBe(4);

    // 3. Offline submission queue + word-count validation warnings in UI
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto('/signin');
    await page.evaluate(
      async ({ email }) => {
        await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: 'password123', deviceId: 'dev-snap-browser' }),
        });
      },
      { email: candEmail }
    );
    await page.goto(`/attempt/${attempt.id}`);
    const takeoverBtn = page.getByTestId('confirm-takeover-btn');
    await expect(takeoverBtn).toBeVisible({ timeout: 5000 });
    await takeoverBtn.click();
    await expect(takeoverBtn).toBeHidden();

    // Answer Q7 (SHORT_TEXT, minWords: 12) with just 2 words -> warning must appear on submit dialog
    await page.getByRole('button', { name: /^Question 7,/ }).click();
    await page.locator('textarea').first().fill('Too short');
    await page.waitForTimeout(400);

    await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
    await ctx.setOffline(true);

    await page.getByRole('button', { name: /Review & submit/i }).first().click();
    await page.getByTestId('open-submit-dialog-btn').click();
    await expect(page.getByTestId('submit-validation-warnings')).toBeVisible();
    await expect(page.getByTestId('submit-validation-warnings')).toContainText('Q7');

    // Queue submission while offline
    await page.getByTestId('confirm-submit-btn').click();
    await expect(page.getByTestId('queued-submit-banner')).toBeVisible();

    // Come back online -> queued submission auto-finalizes and redirects to /result/:id
    await ctx.setOffline(false);
    await expect(page).toHaveURL(new RegExp(`/result/${attempt.id}`), { timeout: 10000 });
    await expect(page.getByTestId('result-score')).toBeVisible();

    // Reload ResultPage while offline -> must render cached result cleanly
    await ctx.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('result-score')).toBeVisible();

    // Offline /conflicts must NOT lie with "Everything is in sync"
    await page.goto('/conflicts');
    await expect(page.getByTestId('conflicts-offline-empty')).toBeVisible();
    await ctx.setOffline(false);

    // PreTestPage must restore from IDB cleanly when reloaded offline
    await page.goto('/pretest/test-product-engineering');
    await expect(page.getByText('Product Engineering & Resilient UX Craft')).toBeVisible();
    await ctx.setOffline(true);
    await page.reload();
    await expect(page.getByText('Product Engineering & Resilient UX Craft')).toBeVisible();
    await expect(page.getByTestId('pretest-offline-banner')).toBeVisible();
    await expect(page.getByTestId('start-assessment-btn')).toBeDisabled();
    await ctx.setOffline(false);
    await ctx.close();

    // 4. Granular question.<uid> conflict renders human-readable summary & /demo simulator loads both virtual devices
    const recDraftId = `sec_qdiff_${Date.now()}`;
    const recMeRes = await request.post('/api/auth/demo-login', {
      data: { role: 'RECRUITER', deviceId: 'sec-rec-q1' },
    });
    const { token: recQToken, user: recQUser } = (await recMeRes.json()) as {
      token: string;
      user: { id: string };
    };
    const qEntityId = `${recQUser.id}:${recDraftId}`;

    await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${recQToken}` },
      data: {
        ops: [
          {
            opId: `qdiff-a-${Date.now()}`,
            entityType: 'test_draft',
            entityId: qEntityId,
            fieldKey: 'question.q_alpha',
            value: {
              uid: 'q_alpha',
              type: 'INTEGER',
              difficulty: 'MEDIUM',
              marks: 2,
              prompt: 'Question version from Laptop A',
              correctInteger: 42,
            },
            baseVersion: 0,
            deviceId: 'sec-rec-q1',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });
    await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${recQToken}` },
      data: {
        ops: [
          {
            opId: `qdiff-b-${Date.now()}`,
            entityType: 'test_draft',
            entityId: qEntityId,
            fieldKey: 'question.q_alpha',
            value: {
              uid: 'q_alpha',
              type: 'INTEGER',
              difficulty: 'HARD',
              marks: 4,
              prompt: 'Question version from Tablet B',
              correctInteger: 99,
            },
            baseVersion: 0,
            deviceId: 'sec-rec-q2',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });

    const simCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const simPage = await simCtx.newPage();
    await simPage.goto('/signin');
    await simPage.getByTestId('demo-recruiter-btn').click();
    await expect(simPage).toHaveURL(/\/recruiter\/tests/);

    await simPage.goto('/conflicts');
    await expect(simPage.getByText('Question version from Laptop A')).toBeVisible();
    await expect(simPage.getByText('Question version from Tablet B')).toBeVisible();
    await expect(simPage.getByText('Expected integer: 99')).toBeVisible();
    // Test field-level sub-merge combining Laptop A prompt with Tablet B marks & expected value
    await simPage.getByTestId('open-question-submerge-btn').click();
    await expect(simPage.getByTestId('question-submerge-editor')).toBeVisible();
    await simPage.getByTestId('submerge-prompt-server').click();
    await simPage.getByTestId('submerge-marks-client').click();
    await simPage.getByTestId('save-question-submerge-btn').click();
    await expect(simPage.getByText(/Needs your decision/i)).toBeHidden();
    await expect(
      simPage.getByText(/\[INTEGER · HARD · 4 marks\]\s*Question version from Laptop A/i)
    ).toBeVisible();

    // Scalar conflict supports custom manual merge (choice: CUSTOM)
    await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${recQToken}` },
      data: {
        ops: [
          {
            opId: `tdiff-a-${Date.now()}`,
            entityType: 'test_draft',
            entityId: qEntityId,
            fieldKey: 'title',
            value: 'Title Device A',
            baseVersion: 0,
            deviceId: 'sec-rec-q1',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });
    await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${recQToken}` },
      data: {
        ops: [
          {
            opId: `tdiff-b-${Date.now()}`,
            entityType: 'test_draft',
            entityId: qEntityId,
            fieldKey: 'title',
            value: 'Title Device B',
            baseVersion: 0,
            deviceId: 'sec-rec-q2',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });

    await simPage.reload();
    await expect(simPage.getByTestId('open-custom-merge-btn')).toBeVisible();
    await simPage.getByTestId('open-custom-merge-btn').click();
    await simPage.locator('[data-testid^="custom-merge-input-"]').fill('Merged Custom Draft Title');
    await simPage.locator('[data-testid^="custom-merge-save-"]').click();
    await expect(simPage.getByText(/Needs your decision/i)).toBeHidden();
    await expect(simPage.getByText('Merged Custom Draft Title')).toBeVisible();

    await simCtx.close();

    // Check PWA manifest installability metadata (192, 512, maskable PNG icons)
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifestJson = (await manifestRes.json()) as {
      icons?: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };
    expect(manifestJson.icons?.some((i) => i.sizes === '192x192' && i.type === 'image/png')).toBe(true);
    expect(manifestJson.icons?.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);

    // Check Two-Device Judge Simulator (/demo) navigation from /signin and guided checklist
    const demoCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const demoPage = await demoCtx.newPage();
    await demoPage.goto('/signin');
    await expect(demoPage.getByTestId('open-two-device-demo-btn')).toBeVisible();
    await demoPage.getByTestId('open-two-device-demo-btn').click();
    await expect(demoPage).toHaveURL(/\/demo/);
    await expect(demoPage.getByText('Two-Device Live StateSync Simulator')).toBeVisible();
    await expect(demoPage.getByTestId('demo-guided-checklist')).toBeVisible();
    await expect(demoPage.getByTestId('sim-reset-both-btn')).toBeVisible();
    await expect(demoPage.getByTestId('sim-laptop-offline-btn')).toBeVisible();
    await expect(demoPage.getByTestId('sim-tablet-offline-btn')).toBeVisible();
    await expect(
      demoPage.frameLocator('iframe[title="Laptop A Simulator"]').getByTestId('demo-candidate-btn')
    ).toBeVisible();
    await expect(
      demoPage.frameLocator('iframe[title="Tablet B Simulator"]').getByTestId('demo-candidate-btn')
    ).toBeVisible();
    await demoPage.getByTestId('sim-laptop-offline-btn').click();
    await expect(demoPage.getByText('Simulated Offline')).toBeVisible();

    // Verify State Inspector is enabled by default & tappable from header without localStorage overrides
    await demoPage.goto('/signin');
    await demoPage.getByTestId('demo-candidate-btn').click();
    await expect(demoPage).toHaveURL(/\/home/);
    await expect(demoPage.getByTestId('header-inspector-btn')).toBeVisible();
    await demoPage.getByTestId('header-inspector-btn').click();
    await expect(demoPage.getByRole('dialog', { name: 'State Inspector' })).toBeVisible();
    await demoCtx.close();

    // 5. Server op payload validation, single-charge offline budget batching, maxAttempts=1 cap, and post-ENDED answer-key unlock
    const valCandEmail = `sec_rules_${Date.now()}@savepoint.dev`;
    const valRegRes = await request.post('/api/auth/register', {
      data: {
        email: valCandEmail,
        password: 'password123',
        name: 'Validation Rules Candidate',
        deviceId: 'dev-val-1',
      },
    });
    expect(valRegRes.status()).toBe(201);
    const { token: valCandToken } = (await valRegRes.json()) as { token: string };

    // Recruiter publishes a capped maxAttempts=1 test
    const rec2Res = await request.post('/api/auth/demo-login', {
      data: { role: 'RECRUITER', deviceId: 'sec-rec-cap' },
    });
    expect(rec2Res.status()).toBe(200);
    const { token: rec2Token } = (await rec2Res.json()) as { token: string };

    const cappedQuestions = Array.from({ length: 15 }, (_, idx) => ({
      type: 'SINGLE_CHOICE',
      prompt: `Validation Cap Question ${idx + 1} checking server integrity enforcement.`,
      options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
      correctOption: 'Alpha',
      marks: 2,
    }));
    const capCreateRes = await request.post('/api/recruiter/tests', {
      headers: { Authorization: `Bearer ${rec2Token}` },
      data: {
        title: `Capped Single-Attempt Exam ${Date.now()}`,
        roleTag: 'Backend',
        description: 'Tests maxAttempts=1 and post-ENDED key disclosure policy.',
        durationSec: 1800,
        offlineBudgetSec: 600,
        graceSec: 30,
        maxAttempts: 1,
        windowStart: new Date(Date.now() - 60_000).toISOString(),
        windowEnd: new Date(Date.now() + 86_400_000).toISOString(),
        questions: cappedQuestions,
      },
    });
    expect(capCreateRes.status()).toBe(201);
    const { test: capTest } = (await capCreateRes.json()) as {
      test: { id: string; questions: Array<{ id: string }> };
    };
    const capPubRes = await request.post(`/api/recruiter/tests/${capTest.id}/publish`, {
      headers: { Authorization: `Bearer ${rec2Token}` },
    });
    expect(capPubRes.status()).toBe(200);

    const capStart1 = await request.post(`/api/tests/${capTest.id}/start`, {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: { deviceId: 'dev-val-1' },
    });
    expect(capStart1.status()).toBe(201);
    const { attempt: capAttempt1 } = (await capStart1.json()) as {
      attempt: { id: string };
    };

    // Send 1 invalid foreign questionId + 1 forged option + 2 valid ops in one offline reconnect batch
    const valOpsRes = await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: {
        ops: [
          {
            opId: `invalid-qid-${Date.now()}`,
            entityType: 'attempt',
            entityId: capAttempt1.id,
            fieldKey: 'answer.nonexistent-question-id',
            value: 'Alpha',
            baseVersion: 0,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 2500,
            clientTs: Date.now(),
          },
          {
            opId: `invalid-opt-${Date.now()}`,
            entityType: 'attempt',
            entityId: capAttempt1.id,
            fieldKey: `answer.${capTest.questions[0].id}`,
            value: 'Forged Option Z',
            baseVersion: 0,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 2500,
            clientTs: Date.now(),
          },
          {
            opId: `valid-q1-${Date.now()}`,
            entityType: 'attempt',
            entityId: capAttempt1.id,
            fieldKey: `answer.${capTest.questions[0].id}`,
            value: 'Alpha',
            baseVersion: 0,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 3000,
            clientTs: Date.now(),
          },
          {
            opId: `valid-q2-${Date.now()}`,
            entityType: 'attempt',
            entityId: capAttempt1.id,
            fieldKey: `answer.${capTest.questions[1].id}`,
            value: 'Alpha',
            baseVersion: 0,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 2000,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(valOpsRes.status()).toBe(200);
    const valOpsData = (await valOpsRes.json()) as {
      results: Array<{ status: string; reason?: string }>;
    };
    expect(valOpsData.results[0].status).toBe('REJECTED');
    expect(valOpsData.results[1].status).toBe('REJECTED');
    expect(valOpsData.results[2].status).toBe('APPLIED');
    expect(valOpsData.results[3].status).toBe('APPLIED');

    // Total offline budget charged should equal sum of batch client offlineMs (2500+2500+3000+2000 = 10000ms) ONCE, not N*serverMeasured
    const attBeforeSubmit = await request.get(`/api/attempts/${capAttempt1.id}`, {
      headers: { Authorization: `Bearer ${valCandToken}` },
    });
    expect(attBeforeSubmit.status()).toBe(200);
    const attDetail = (await attBeforeSubmit.json()) as {
      attempt: { offlineUsedMs: number };
    };
    expect(attDetail.attempt.offlineUsedMs).toBe(10_000);

    // Submit attempt while test is still PUBLISHED -> evaluations withheld, retake rejected with 403
    const capSub = await request.post(`/api/attempts/${capAttempt1.id}/submit`, {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: { deviceId: 'dev-val-1' },
    });
    expect(capSub.status()).toBe(200);

    const resWhilePub = await request.get(`/api/attempts/${capAttempt1.id}`, {
      headers: { Authorization: `Bearer ${valCandToken}` },
    });
    expect(resWhilePub.status()).toBe(200);
    const resWhilePubJson = (await resWhilePub.json()) as { evaluations?: unknown };
    expect(resWhilePubJson.evaluations).toBeUndefined();

    const blockedRetake = await request.post(`/api/tests/${capTest.id}/start`, {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: { deviceId: 'dev-val-1' },
    });
    expect(blockedRetake.status()).toBe(403);

    // Recruiter ends test -> candidate GET /api/attempts/:id unlocks evaluations cleanly
    const endCapRes = await request.post(`/api/recruiter/tests/${capTest.id}/end`, {
      headers: { Authorization: `Bearer ${rec2Token}` },
    });
    expect(endCapRes.status()).toBe(200);

    const resAfterEnd = await request.get(`/api/attempts/${capAttempt1.id}`, {
      headers: { Authorization: `Bearer ${valCandToken}` },
    });
    expect(resAfterEnd.status()).toBe(200);
    const resAfterEndJson = (await resAfterEnd.json()) as {
      evaluations?: Record<string, { expectedAnswer: unknown }>;
    };
    expect(resAfterEndJson.evaluations).toBeTruthy();
    expect(Object.keys(resAfterEndJson.evaluations ?? {}).length).toBe(15);

    // 6. R1 per-op offline budget flagging (15-min outage on 10-min budget flags late ops ONLY, under-budget flags none)
    const r1StartRes = await request.post('/api/tests/test-frontend-systems/start', {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: { deviceId: 'dev-r1-check' },
    });
    expect(r1StartRes.status()).toBe(201);
    const { attempt: r1Attempt } = (await r1StartRes.json()) as {
      attempt: { id: string };
    };

    // Batch 1 (under budget: 300s < 600s) -> neither op flagged
    const underBudgetRes = await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: {
        ops: [
          {
            opId: `r1-under-1-${Date.now()}`,
            entityType: 'attempt',
            entityId: r1Attempt.id,
            fieldKey: 'answer.test-frontend-systems-q1',
            value:
              'IndexedDB supports asynchronous structured storage and larger quotas without blocking the main thread',
            baseVersion: 0,
            deviceId: 'dev-r1-check',
            epoch: 1,
            offlineMs: 120_000,
            offlineTotalAtOpMs: 120_000,
            clientTs: Date.now(),
          },
          {
            opId: `r1-under-2-${Date.now()}`,
            entityType: 'attempt',
            entityId: r1Attempt.id,
            fieldKey: 'answer.test-frontend-systems-q3',
            value:
              'Pair a short-lived access JWT in memory with an httpOnly multi-day refresh token validated for tokenType on /api/auth/refresh',
            baseVersion: 0,
            deviceId: 'dev-r1-check',
            epoch: 1,
            offlineMs: 180_000,
            offlineTotalAtOpMs: 300_000,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(underBudgetRes.status()).toBe(200);
    const underBudgetJson = (await underBudgetRes.json()) as {
      results: Array<{ status: string; flagged?: boolean }>;
    };
    expect(underBudgetJson.results[0].status).toBe('APPLIED');
    expect(underBudgetJson.results[1].status).toBe('APPLIED');
    expect(underBudgetJson.results[0].flagged).toBe(false);
    expect(underBudgetJson.results[1].flagged).toBe(false);

    // Batch 2 (preBatch = 300s, new outage 450s -> op1 at +150s (total 450s <= 600s), op2 at +450s (total 750s > 600s))
    const splitBudgetRes = await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: {
        ops: [
          {
            opId: `r1-early-${Date.now()}`,
            entityType: 'attempt',
            entityId: r1Attempt.id,
            fieldKey: 'answer.test-frontend-systems-q4',
            value: 'pagehide and visibilitychange',
            baseVersion: 0,
            deviceId: 'dev-r1-check',
            epoch: 1,
            offlineMs: 150_000,
            offlineTotalAtOpMs: 150_000,
            clientTs: Date.now(),
          },
          {
            opId: `r1-late-${Date.now()}`,
            entityType: 'attempt',
            entityId: r1Attempt.id,
            fieldKey: 'answer.test-frontend-systems-q5',
            value:
              'Safari may evict client-side script-writable storage after periods of inactivity, and server snapshots enable recovery on other devices',
            baseVersion: 0,
            deviceId: 'dev-r1-check',
            epoch: 1,
            offlineMs: 300_000,
            offlineTotalAtOpMs: 450_000,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(splitBudgetRes.status()).toBe(200);
    const splitJson = (await splitBudgetRes.json()) as {
      results: Array<{ status: string; flagged?: boolean; reason?: string }>;
    };
    expect(splitJson.results[0].status).toBe('APPLIED');
    expect(splitJson.results[1].status).toBe('APPLIED');
    expect(splitJson.results[0].flagged).toBe(false);
    expect(splitJson.results[1].flagged).toBe(true);
    expect(splitJson.results[1].reason).toContain('offline_budget_exceeded');

    // Batch 3: Candidate is now ONLINE (offlineMs = 0) after having already exceeded 10-min offline budget -> must NOT flag online answer!
    const onlineAfterOverBudgetRes = await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: {
        ops: [
          {
            opId: `r1-online-after-budget-${Date.now()}`,
            entityType: 'attempt',
            entityId: r1Attempt.id,
            fieldKey: 'answer.test-frontend-systems-q6',
            value:
              'Strictly in the server database, omitted from all candidate-facing payloads until submission/expiry',
            baseVersion: 0,
            deviceId: 'dev-r1-check',
            epoch: 1,
            offlineMs: 0,
            offlineTotalAtOpMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(onlineAfterOverBudgetRes.status()).toBe(200);
    const onlineAfterJson = (await onlineAfterOverBudgetRes.json()) as {
      results: Array<{ status: string; flagged?: boolean }>;
    };
    expect(onlineAfterJson.results[0].status).toBe('APPLIED');
    expect(onlineAfterJson.results[0].flagged).toBe(false);

    // R2 UI maxWords hard truncation + health DB verification
    const healthRes = await request.get('/api/ready');
    expect(healthRes.status()).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; db: string };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.db).toBe('connected');

    const r2Ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const r2Page = await r2Ctx.newPage();
    await r2Page.goto('/signin');
    await r2Page.evaluate(
      async ({ email }) => {
        await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: 'password123', deviceId: 'dev-r1-check' }),
        });
      },
      { email: valCandEmail }
    );
    await r2Page.goto(`/attempt/${r1Attempt.id}`);
    const r2TakeoverBtn = r2Page.getByTestId('confirm-takeover-btn');
    await expect(r2TakeoverBtn).toBeVisible({ timeout: 5000 });
    await r2TakeoverBtn.click();
    await expect(r2TakeoverBtn).toBeHidden();
    await r2Page.getByRole('button', { name: /^Question 7,/ }).click();
    const longPaste = Array.from({ length: 160 }, (_, idx) => `word${idx + 1}`).join(' ');
    await r2Page.locator('textarea').first().fill(longPaste);
    await expect(
      r2Page.getByTestId('word-counter-test-frontend-systems-q7')
    ).toContainText('120 words');
    await r2Page.waitForTimeout(450);

    // Force a REJECTED server response on Q7 and verify error UI surfaces & StatePill refuses "saved"
    await r2Page.route('**/api/ops/batch', async (route) => {
      const reqBody = JSON.parse(route.request().postData() || '{}') as {
        ops?: Array<{ opId: string; entityType: string; entityId: string; fieldKey: string }>;
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          results: (reqBody.ops ?? []).map((o) => ({
            opId: o.opId,
            entityType: o.entityType,
            entityId: o.entityId,
            fieldKey: o.fieldKey,
            status: 'REJECTED',
            appliedVersion: 0,
            reason: 'Forced test server rejection',
          })),
          serverTime: new Date().toISOString(),
        }),
      });
    });

    await r2Page.locator('textarea').first().fill('Valid short answer hitting forced server rejection.');
    await expect(
      r2Page.getByTestId('rejection-error-test-frontend-systems-q7')
    ).toContainText('Answer not saved: Forced test server rejection', { timeout: 5000 });
    await expect(r2Page.getByTestId('state-pill')).toHaveAttribute('data-state', 'error');

    await r2Page.unroute('**/api/ops/batch');
    await r2Page.locator('textarea').first().fill('Valid short answer accepted cleanly after retry.');
    await expect(
      r2Page.getByTestId('rejection-error-test-frontend-systems-q7')
    ).toBeHidden({ timeout: 5000 });
    await expect(r2Page.getByTestId('state-pill')).toHaveAttribute('data-state', 'saved', {
      timeout: 5000,
    });
    await r2Ctx.close();

    // 7. R3 Postgres SAVEPOINT isolation: a SQL UTF-8 null-byte error in op #2 rolls back ONLY op #2 while op #1 and op #3 still commit
    const meBeforeRes = await request.get('/api/auth/me', {
      headers: { Authorization: `Bearer ${valCandToken}` },
    });
    const meBeforeJson = (await meBeforeRes.json()) as {
      user: { id: string };
      detailFields: Array<{ fieldKey: string; version: number }>;
    };
    const verCollege = meBeforeJson.detailFields.find((f) => f.fieldKey === 'college')?.version ?? 1;
    const verBranch = meBeforeJson.detailFields.find((f) => f.fieldKey === 'branch')?.version ?? 1;
    const verName = meBeforeJson.detailFields.find((f) => f.fieldKey === 'name')?.version ?? 1;

    const savepointBatchRes = await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: {
        ops: [
          {
            opId: `sp-1-${Date.now()}`,
            entityType: 'candidate_details',
            entityId: meBeforeJson.user.id,
            fieldKey: 'college',
            value: 'Savepoint First Univ',
            baseVersion: verCollege,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
          {
            opId: `sp-2-null-${Date.now()}`,
            entityType: 'candidate_details',
            entityId: meBeforeJson.user.id,
            fieldKey: 'branch',
            value: 'Bad\u0000ByteBranch',
            baseVersion: verBranch,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
          {
            opId: `sp-3-${Date.now()}`,
            entityType: 'candidate_details',
            entityId: meBeforeJson.user.id,
            fieldKey: 'name',
            value: 'Savepoint Recovered Candidate',
            baseVersion: verName,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(savepointBatchRes.status()).toBe(200);
    const spJson = (await savepointBatchRes.json()) as {
      results: Array<{ status: string; reason?: string }>;
    };
    expect(spJson.results[0].status).toBe('APPLIED');
    expect(spJson.results[1].status).toBe('REJECTED');
    expect(spJson.results[1].reason).not.toMatch(/22P05|invalid byte sequence|prisma/i);
    expect(spJson.results[2].status).toBe('APPLIED');

    const meAfterRes = await request.get('/api/auth/me', {
      headers: { Authorization: `Bearer ${valCandToken}` },
    });
    const meAfterJson = (await meAfterRes.json()) as {
      user: { name: string; college: string | null };
    };
    expect(meAfterJson.user.college).toBe('Savepoint First Univ');
    expect(meAfterJson.user.name).toBe('Savepoint Recovered Candidate');

    // 8. Phase 1 Poison-Pill Guard: a single op triggering a non-whitelisted server error returns REJECTED,
    // and the next op in a subsequent request still commits APPLIED cleanly.
    const poisonRes = await request.post('/api/ops/batch?__testForcePoison=1', {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: {
        ops: [
          {
            opId: `poison-1-${Date.now()}`,
            entityType: 'candidate_details',
            entityId: meBeforeJson.user.id,
            fieldKey: 'branch',
            value: 'Poison Payload',
            baseVersion: verBranch,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(poisonRes.status()).toBe(200);
    const poisonJson = (await poisonRes.json()) as {
      results: Array<{ status: string; reason?: string }>;
    };
    expect(poisonJson.results[0].status).toBe('REJECTED');
    expect(poisonJson.results[0].reason).not.toMatch(/Synthetic|prisma|stack|error/i);

    const healthyFollowupRes = await request.post('/api/ops/batch', {
      headers: { Authorization: `Bearer ${valCandToken}` },
      data: {
        ops: [
          {
            opId: `poison-followup-${Date.now()}`,
            entityType: 'candidate_details',
            entityId: meBeforeJson.user.id,
            fieldKey: 'branch',
            value: 'Clean Post-Poison Branch',
            baseVersion: verBranch,
            deviceId: 'dev-val-1',
            epoch: 1,
            offlineMs: 0,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(healthyFollowupRes.status()).toBe(200);
    const followupJson = (await healthyFollowupRes.json()) as {
      results: Array<{ status: string }>;
    };
    expect(followupJson.results[0].status).toBe('APPLIED');
  });
});
