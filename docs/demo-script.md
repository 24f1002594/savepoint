# SavePoint — Demo Speaking Script (Exact Video & Deck Flow)

- **Aligned Video:** [docs/SavePoint-Demo-Video.mp4](SavePoint-Demo-Video.mp4) (`3:44`, `1920x1080`, strictly under the `5:00` max cutoff)
- **Aligned Presentation:** [docs/SavePoint-Presentation.pptx](SavePoint-Presentation.pptx) (10 slides)
- **Word Count & Pacing:** ~500 spoken words (~135 WPM — relaxed, conversational student pace with breathing room between scenes)

---

## Speaking Tips Before Recording Voiceover
1. Play `docs/SavePoint-Demo-Video.mp4` cleanly and read along casually—don't rush; each pause in the video is sized so your voice lands right on the screen changes.
2. Focus on *what the judge is seeing right at that moment* rather than reading bullet points aloud.

---

## 0:00 – 0:10 · Intro Card (Slide 1)
> *(On screen: Title card — SavePoint, SNH-7P6PKZ8J)*  
"Hey everyone, I’m Ravi Kumar, and this is SavePoint. If you’ve ever taken an online exam or filled out a long multi-step form when your Wi-Fi drops or your battery dies, you know the pain—it loses your place, wipes unsaved work, and leaves you guessing whether anything actually went through. SavePoint fixes that."

---

## 0:10 – 0:38 · Entry, Two-Device Simulator & Workflow #2 (Slides 2–3)
> *(On screen: Sign-in light/dark toggle → `/demo` simulator → Candidate home → Pre-Test Intake form → Start → State Inspector)*  
"Instead of bolting basic autosave onto one screen, we built a reusable StateSync engine that powers three workflows in one app. On sign-in, you get dark mode, quick candidate and recruiter demo buttons, plus a built-in two-device judge simulator at `/demo`.

Let's hop in as a candidate. Opening an assessment first loads our pre-test intake form—that's workflow number two, capturing your profile and consent before starting. Once we start the test, I can tap the State Inspector button anytime—or hit Control-Period—to see our live device ID, session epoch, server clock offset, and outbox queue."

---

## 0:38 – 0:54 · Architecture & The 8 State Types (Slides 4–5)
> *(On screen: Architecture & 8 State Types card)*  
"Under the hood, SavePoint keeps things clean by splitting per-field versioned answers in PostgreSQL from tiny 0.64-kilobyte per-device UI snapshots. Every keystroke writes to IndexedDB right away and queues an idempotent operation with its base version and session epoch—so we restore all eight state types, not just raw text."

---

## 0:54 – 1:18 · Scene 1: Signal Drops Mid-Test (Slide 6)
> *(On screen: Candidate answers Q1, jumps to Q4 & Q7, flags them, drops Offline, types answer, opens Inspector)*  
"Here's Scene 1. Let's answer Question 1, flag Questions 4 and 7, and now imagine the Wi-Fi drops right here mid-test. Immediately we switch to a calm amber offline banner and an offline allowance bar—here, ten minutes. Notice the timer keeps counting using our calibrated server offset, and as I type on Question 7, nothing stalls. Opening the State Inspector shows those offline edits queued safely inside IndexedDB."

---

## 1:18 – 2:01 · Scenes 2 & 3A: Dead Battery → Takeover & Stale Device Reconcile (Slide 6)
> *(On screen: Side-by-side split — Left: Offline Phone (Epoch 1) | Right: Desktop signs in → Resume Card → Takeover modal → Epoch 2 edit → Left comes back online → Superseded + Reconcile toast → Submit & Result)*  
"Now look at the split screen. On the left, our phone battery effectively died while still offline with an unsent edit on Question 7. On the right, I sign in on a fresh laptop. Right at the top sits the Hero Resume Card—showing Question 7, flagged items, remaining server time, and active role permissions.

When I click Resume, SavePoint asks to confirm takeover—which atomically bumps the session epoch to two on the server. I land right back on Question 7 with my flags intact and type our final answer.

Now watch the left phone come back online. It gets locked by Socket.IO so stale tabs can't collide, flushes its queued edits, and shows a plain-language summary telling the user their stale draft didn't overwrite the newer session—zero silent data loss. Then the laptop submits cleanly to our server-side grader."

---

## 2:01 – 2:18 · Scene 3B: Recruiter Audit Event Timeline (Slide 7)
> *(On screen: Recruiter Audit Timeline scrolling through events & grading controls)*  
"Switching over to the recruiter view, nothing about that outage or device switch is hidden. The Audit Event Timeline logs every `STARTED`, `OFFLINE`, and `TAKEOVER` event with exact device IDs and session epochs—and recruiters can still inspect flags and grade short answers directly."

---

## 2:18 – 2:42 · Scene 4: Live Recruiter `+15m` Extend & End Test (Slide 7)
> *(On screen: Side-by-side split — Left: Candidate | Right: Recruiter clicks `+15m` then `End` → Candidate `Assessment closed` → Result)*  
"Here's live classroom control side-by-side. When the recruiter clicks `+15m` on the right, the candidate on the left immediately sees the toast and updated countdown over Socket.IO. And if the recruiter ends the window early, every saved answer is automatically locked in, scored on the server—where answer keys stay hidden until the test closes—and shown cleanly on the result page."

---

## 2:42 – 3:00 · Scene 5A: Offline Tab Crash Recovery (Slide 8)
> *(On screen: Candidate goes offline, types partial text, closes tab abruptly, reopens offline → Instant restore + Inspector)*  
"What if the browser tab crashes while completely offline? Here I type half a sentence offline, close the tab mid-edit, and reopen the URL with the network still disconnected. Thanks to our PWA service worker and IndexedDB snapshots, SavePoint brings me straight back to Question 7 with my exact partial text in milliseconds."

---

## 3:00 – 3:22 · Scene 5B: Workflow #3 (Test Builder) & 3-Way Merge (Slides 3 & 6)
> *(On screen: Recruiter 4-step Test Builder → `user-resolves` competing edits → `/conflicts` 3-way merge resolution)*  
"Finally, here's workflow number three—our 4-step Recruiter Test Builder, where each question syncs granularly across devices. And for collaborative or profile fields set to `user-resolves`, concurrent offline edits trigger an interactive three-way merge screen so users choose exactly which version to keep."

---

## 3:22 – 3:44 · Verified Benchmarks & Close (Slides 8–10)
> *(On screen: Closing Verified Metrics & Links card)*  
"Everything here is verified by tests in the repo: 22 unit tests across shared, server, and client outbox logic, 9 full Playwright two-device E2E specs, 100% recovery across five forced offline tab crashes in 85 milliseconds median, and 8 to 17 millisecond delta sync—all powered by stateless APIs and a single-transaction Postgres lock with savepoint isolation.

Thanks for watching—all code, architecture docs, and slides are linked in our GitHub repo!"
