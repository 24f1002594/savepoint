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
});
