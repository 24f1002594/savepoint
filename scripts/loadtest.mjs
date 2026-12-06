#!/usr/bin/env node
/**
 * SavePoint Concurrency Load Test (Phase 2)
 * Simulates N concurrent candidates signing up, starting an attempt,
 * and sending 25-op POST /api/ops/batch flushes every 2s for 60s.
 *
 * Usage:
 *   BASE_URL=http://localhost:4000 CONCURRENCY=100 DURATION_SEC=60 node scripts/loadtest.mjs
 */

const BASE_URL = (process.env.BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const CONCURRENCY = Number(process.env.CONCURRENCY || 100);
const DURATION_SEC = Number(process.env.DURATION_SEC || 60);
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 2000);
const OPS_PER_BATCH = 25;
const TEST_ID = process.env.TEST_ID || 'test-frontend-systems';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, ok: res.ok, json };
}

async function setupCandidate(index, runTag) {
  const email = `lt_${runTag}_${index}@savepoint.dev`;
  const deviceId = `lt-dev-${runTag}-${index}`;

  const reg = await fetchJson(`${BASE_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: `Load Candidate ${index}`,
      email,
      password: 'password123',
      deviceId,
      deviceLabel: 'LoadTest Client',
    }),
  });
  if (!reg.ok || !reg.json?.token) {
    throw new Error(`Register failed (${reg.status}): ${JSON.stringify(reg.json)}`);
  }

  const token = reg.json.token;
  const start = await fetchJson(`${BASE_URL}/api/tests/${TEST_ID}/start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ deviceId }),
  });
  if (!start.ok || !start.json?.attempt?.id) {
    throw new Error(`Start failed (${start.status}): ${JSON.stringify(start.json)}`);
  }

  let questions = start.json.attempt.test?.questions;
  if (!questions) {
    const attemptDetail = await fetchJson(`${BASE_URL}/api/attempts/${start.json.attempt.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    questions = attemptDetail.json?.attempt?.test?.questions;
  }
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error(`Failed to fetch test questions for ${start.json.attempt.id}`);
  }

  return {
    index,
    token,
    deviceId,
    attemptId: start.json.attempt.id,
    questions,
    versions: new Map(),
  };
}

async function main() {
  console.log(`SavePoint Load Test starting...`);
  console.log(`Target: ${BASE_URL} | Candidates: ${CONCURRENCY} | Duration: ${DURATION_SEC}s | Batch: ${OPS_PER_BATCH} ops/${INTERVAL_MS}ms`);

  const readyCheck = await fetchJson(`${BASE_URL}/api/ready`);
  if (!readyCheck.ok) {
    throw new Error(`Target /api/ready failed (${readyCheck.status})`);
  }

  const runTag = Date.now().toString(36);
  const setupStart = performance.now();

  // Stagger registration in waves of 20 so setup itself is smooth
  const sessions = [];
  for (let i = 0; i < CONCURRENCY; i += 20) {
    const wave = [];
    for (let j = i; j < Math.min(i + 20, CONCURRENCY); j += 1) {
      wave.push(setupCandidate(j, runTag));
    }
    sessions.push(...(await Promise.all(wave)));
  }
  const setupMs = Math.round(performance.now() - setupStart);
  console.log(`Provisioned ${sessions.length} concurrent attempts in ${setupMs} ms`);

  const latencies = [];
  const statusCounts = new Map();
  let totalBatches = 0;
  let totalOps = 0;
  let failedBatches = 0;
  let firstP95Over1sWindow = null;

  const endAt = Date.now() + DURATION_SEC * 1000;
  const benchStart = performance.now();

  // Monitor 5-second rolling p95 windows
  const windowLatencies = [];
  const windowTimer = setInterval(() => {
    if (windowLatencies.length === 0) return;
    const sorted = [...windowLatencies].sort((a, b) => a - b);
    const wp95 = percentile(sorted, 95);
    const elapsedSec = Math.round((performance.now() - benchStart) / 1000);
    if (wp95 > 1000 && !firstP95Over1sWindow) {
      firstP95Over1sWindow = `${elapsedSec}s (p95=${wp95.toFixed(1)} ms)`;
    }
    windowLatencies.length = 0;
  }, 5000);

  await Promise.all(
    sessions.map(async (sess, idx) => {
      // Spread initial tick evenly over 2s interval to avoid artificial 0ms lockstep spike
      await new Promise((r) => setTimeout(r, (idx % 20) * (INTERVAL_MS / 20)));
      let tick = 0;
      while (Date.now() < endAt) {
        const tickStart = performance.now();
        tick += 1;
        const ops = [];
        for (let k = 0; k < OPS_PER_BATCH; k += 1) {
          const q = sess.questions[(tick + k) % sess.questions.length];
          const fieldKey = `answer.${q.id}`;
          const baseVersion = sess.versions.get(fieldKey) ?? 0;
          const value =
            q.type === 'SHORT_TEXT'
              ? `Load test response tick ${tick} op ${k} for concurrency benchmark validation.`
              : q.type === 'INTEGER'
                ? tick + k
                : q.type === 'MULTI_CHOICE'
                  ? [q.options?.[0] ?? 'A']
                  : q.options?.[0] ?? 'A';
          ops.push({
            opId: `lt-${runTag}-${sess.index}-${tick}-${k}`,
            entityType: 'attempt',
            entityId: sess.attemptId,
            fieldKey,
            value,
            baseVersion,
            deviceId: sess.deviceId,
            epoch: 1,
            offlineMs: 0,
            offlineTotalAtOpMs: 0,
            clientTs: Date.now(),
          });
        }

        try {
          const res = await fetchJson(`${BASE_URL}/api/ops/batch`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${sess.token}`,
            },
            body: JSON.stringify({ ops }),
          });
          const elapsed = performance.now() - tickStart;
          latencies.push(elapsed);
          windowLatencies.push(elapsed);
          totalBatches += 1;
          totalOps += ops.length;
          statusCounts.set(res.status, (statusCounts.get(res.status) ?? 0) + 1);
          if (!res.ok) {
            failedBatches += 1;
          } else if (Array.isArray(res.json?.results)) {
            for (const item of res.json.results) {
              if (item.appliedVersion > (sess.versions.get(item.fieldKey) ?? 0)) {
                sess.versions.set(item.fieldKey, item.appliedVersion);
              }
            }
          }
        } catch {
          const elapsed = performance.now() - tickStart;
          latencies.push(elapsed);
          windowLatencies.push(elapsed);
          totalBatches += 1;
          totalOps += ops.length;
          failedBatches += 1;
          statusCounts.set('ERR', (statusCounts.get('ERR') ?? 0) + 1);
        }

        const spent = performance.now() - tickStart;
        const sleepMs = Math.max(0, INTERVAL_MS - spent);
        if (sleepMs > 0 && Date.now() < endAt) {
          await new Promise((r) => setTimeout(r, sleepMs));
        }
      }
    })
  );

  clearInterval(windowTimer);
  const actualDurationSec = (performance.now() - benchStart) / 1000;
  const sorted = [...latencies].sort((a, b) => a - b);
  const p50 = percentile(sorted, 50);
  const p95 = percentile(sorted, 95);
  const p99 = percentile(sorted, 99);
  const maxMs = sorted[sorted.length - 1] ?? 0;
  const rps = totalBatches / actualDurationSec;
  const opsPerSec = totalOps / actualDurationSec;
  const errRate = totalBatches > 0 ? (failedBatches / totalBatches) * 100 : 0;

  console.log('\n=== SAVEPOINT LOAD TEST SUMMARY ===');
  console.log(`Target URL:           ${BASE_URL}`);
  console.log(`Concurrent Users:     ${CONCURRENCY}`);
  console.log(`Elapsed Duration:     ${actualDurationSec.toFixed(2)} s`);
  console.log(`Total Batch Requests: ${totalBatches} (${totalOps} ops)`);
  console.log(`Batch Throughput:     ${rps.toFixed(2)} req/s (${opsPerSec.toFixed(1)} ops/s)`);
  console.log(`p50 Latency:          ${p50.toFixed(1)} ms`);
  console.log(`p95 Latency:          ${p95.toFixed(1)} ms`);
  console.log(`p99 Latency:          ${p99.toFixed(1)} ms`);
  console.log(`Max Latency:          ${maxMs.toFixed(1)} ms`);
  console.log(`Error Rate:           ${errRate.toFixed(2)}% (${failedBatches}/${totalBatches})`);
  console.log(`HTTP Status Counts:   ${JSON.stringify(Object.fromEntries(statusCounts))}`);
  console.log(`First p95 > 1000ms:   ${firstP95Over1sWindow ?? 'Never exceeded 1000ms'}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
