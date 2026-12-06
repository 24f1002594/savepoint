# SavePoint — 5-Minute Demo Video Script

**Target duration:** 4:40 – 5:00 max  
**Format:** Screen capture + concise voiceover (two browser windows side-by-side for multi-device scenes: Phone viewport on left, Desktop viewport on right)

---

## 0:00 – 0:30 · Problem Story
- **Visual:** Show `/signin` with the live cycling `StatePill`.
- **Voiceover:**
  > "Every timed online assessment has the same failure mode: a signal drop, a dead laptop battery, or a browser crash wipes out unsaved short answers, loses your question position, and leaves you guessing whether anything saved. Existing forms either do naive last-write-wins autosave or trust the client clock. SavePoint is a hiring assessment platform built on a deterministic StateSync engine that restores your exact working state—across devices, offline periods, and crashes—with server-owned time and a full audit trail."

## 0:30 – 1:00 · Architecture Overview
- **Visual:** Quick cut to `docs/architecture.md` diagram (or slide 3 of the deck), then open the **State Inspector (`Ctrl + .`)**.
- **Voiceover:**
  > "SavePoint separates per-field versioned entity data in PostgreSQL from per-device session snapshots. Every edit saves immediately to IndexedDB, queues an idempotent operation with a `baseVersion` and `session_epoch`, and syncs over REST and Socket.IO under a shared per-field policy registry: `user-resolves` for profile and builder drafts, `active-device-wins` for exam answers, and `server-authoritative` for deadlines and scores."

## 1:00 – 4:00 · Five Live Demo Scenes (~36 s each)

### Scene 1 (1:00 – 1:36) · Signal Drops Mid-Test
- **Action:** Candidate signs in via *"Try as candidate"*, starts *"Frontend Systems & State Architecture"*, jumps to Question 7 (short text), flags 2–3 questions, toggles **Offline** in DevTools.
- **Show:** Slim amber banner (*"You're offline. Your answers are saved on this device."*), `StatePill` shows `Offline · working locally` with the remaining **10:00 offline allowance** progress bar. Countdown continues cleanly; candidate keeps typing.

### Scene 2 (1:36 – 2:12) · Battery Dies → Resume on Second Device
- **Action:** Leave Device 1 offline/closed. Open Device 2 (Desktop) and sign in as the same candidate.
- **Show:** Hero **Resume Card** appears on Candidate Home: *"Question 7 of 10 · 3 flagged · Continue from another device"* with server-authoritative remaining time. Click **Resume here** → **Takeover Confirmation Dialog** increments `session_epoch` to `2`. Device 2 lands directly on Q7 with flags preserved.

### Scene 3 (2:12 – 2:48) · Old Device Returns With Offline Answers
- **Action:** Bring Device 1 back online.
- **Show:** Device 1 immediately receives the superseded notice (`epoch 1` vs `epoch 2`), flushes its queued offline ops, and records the conflict under `active-device-wins` without overwriting Device 2. Switch to Recruiter view → open the Attempt Detail **Audit Event Timeline** showing `STARTED`, `OFFLINE_END`, and `TAKEOVER` with epochs and device IDs.

### Scene 4 (2:48 – 3:24) · Recruiter Extends or Ends the Test
- **Action:** On Recruiter Tests (`/recruiter/tests`), click **+15m** on an active assessment, then click **End**.
- **Show:** Candidate receives live `test:extended` toast and updated countdown; when ended, candidate sees the plain-language **Assessment closed** dialog explaining exact saved answers submitted, followed by the calm **Result** screen (answer keys & explanations remain withheld while a test is open/published and unlock only once ended).

### Scene 5 (3:24 – 4:00) · Crash Recovery & State Inspector
- **Action:** On an active attempt, type a partial short answer while offline, close the tab abruptly, and reopen the URL offline.
- **Show:** Exact question, flags, and half-typed text restore immediately from IndexedDB + PWA service worker. Open **State Inspector (`Ctrl + .`)** to show live `Restore Time`, `Op Sync Latency`, `Snapshot Size`, `Clock Offset`, and `Session Epoch`.

## 4:00 – 4:40 · Measured Numbers
- **Visual:** Slide showing the measured Playwright + State Inspector telemetry table (from `README.md`).
- **Voiceover:** Cite the exact observed metrics: `5–8 ms` in-app restore, `< 150 ms` cold offline reload restore, `6–15 ms` delta op sync & reconciliation, `0.55 KB` snapshot payload, and `100%` (5/5) repeated offline crash recovery rate.

## 4:40 – 5:00 · Differentiators & Close
- **Voiceover:**
  > "Unlike generic form autosave or heavy rich-text CRDTs, SavePoint delivers deterministic per-field conflict resolution, server-owned deadlines and offline budgets, and an auditable timeline recruiters can trust. Thank you."
