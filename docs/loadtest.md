# SavePoint Concurrency Load Test Report (`scripts/loadtest.mjs`)

Run against the production Node + Express 5 + Prisma server (`npm run start`) backed by local PostgreSQL 16 (single `SAVEPOINT`-isolated transaction per 25-op `/api/ops/batch` request, `apiWriteRateLimiter` keyed per `userId`).

> **Environment Note:** This run hit `http://localhost:4000` + local PostgreSQL (not an external Render + Neon instance). Remote deployment introduces WAN TLS RTT and Neon/PgBouncer connection-pool contention.

## Command Executed
```bash
BASE_URL=http://localhost:4000 CONCURRENCY=100 DURATION_SEC=60 node scripts/loadtest.mjs
```

## Raw Output
```text
SavePoint Load Test starting...
Target: http://localhost:4000 | Candidates: 100 | Duration: 60s | Batch: 25 ops/2000ms
Provisioned 100 concurrent attempts in 5260 ms

=== SAVEPOINT LOAD TEST SUMMARY ===
Target URL:           http://localhost:4000
Concurrent Users:     100
Elapsed Duration:     61.94 s
Total Batch Requests: 3000 (75000 ops)
Batch Throughput:     48.43 req/s (1210.8 ops/s)
p50 Latency:          56.1 ms
p95 Latency:          59.8 ms
p99 Latency:          67.9 ms
Max Latency:          94.0 ms
Error Rate:           0.00% (0/3000)
HTTP Status Counts:   {"200":3000}
First p95 > 1000ms:   Never exceeded 1000ms
```

## Bottleneck Analysis & Next Step
- **Measured capacity:** `100` concurrent candidates writing `1,210.8 ops/s` (`3,000` batches) stayed at `p95 = 59.8 ms` (`max = 94.0 ms`) with `0.00%` errors.
- **First bottleneck at higher cloud scale:** Managed Postgres connection pool saturation (default Prisma pool size vs concurrent `30 s` advisory-locked transactions) plus single-instance Socket.IO memory.
- **Next step:** Enable Neon/PgBouncer transaction pooling (`connection_limit`), wire `@socket.io/redis-adapter` + Redis rate-limit store across Node replicas, and re-run `scripts/loadtest.mjs` against the deployed Render URL.
