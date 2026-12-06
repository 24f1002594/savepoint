# SavePoint — Easy-to-Speak Demo Script

- **Aligned Video:** [docs/SavePoint-Demo-Video.mp4](SavePoint-Demo-Video.mp4) (`3:44`, `1920x1080`, well under the `5:00` limit)
- **Aligned Slides:** [docs/SavePoint-Presentation.pptx](SavePoint-Presentation.pptx) / [docs/SavePoint-Presentation.pdf](SavePoint-Presentation.pdf)
- **Pacing:** ~450 simple, natural words (~125 WPM — relaxed and easy to speak clearly)

---

## Before You Hit Record
1. Play `docs/SavePoint-Demo-Video.mp4` full-screen and speak casually as the screen changes.
2. Take your time—every section has built-in pauses so you don't need to rush.

---

## 0:00 – 0:10 · Intro Card
> *(On screen: Title card — SavePoint, `SNH-7P6PKZ8J`)*

"Hi everyone, I’m Ravi Kumar, and this is SavePoint. If your internet drops or your battery dies in the middle of an online exam or long form, you usually lose your work and your exact spot on the page. SavePoint fixes that completely."

---

## 0:10 – 0:38 · Entry, Two-Device Demo & Pre-Test Form
> *(On screen: Sign-in light/dark toggle → `/demo` simulator → Candidate home → Pre-Test form → Start → State Inspector)*

"Instead of building autosave for just one form, we built one sync engine that powers three workflows in the same app. On the sign-in page, we have dark mode, one-click demo buttons, and a side-by-side two-device simulator at `/demo`.

Let's log in as a candidate. When you open a test, you first see the pre-test form to check your details and accept the rules. Once the test starts, I can click the Inspector button—or press Control-Period—to check live details like my device ID, session number, server time offset, and pending saves."

---

## 0:38 – 0:54 · How SavePoint Works Under the Hood
> *(On screen: Architecture & 8 State Types card)*

"Here is how it works. SavePoint saves your answers in the database field by field, while saving tiny screen snapshots of where you left off. Every keystroke is stored in the browser's IndexedDB right away, so we can restore all eight types of page state—not just typed text."

---

## 0:54 – 1:18 · Scene 1: Internet Drops Mid-Test
> *(On screen: Candidate answers Q1, jumps to Q4 & Q7, flags them, drops Offline, types answer, opens Inspector)*

"Now let's test this live. I answer Question 1, flag Questions 4 and 7 for review, and now suppose the Wi-Fi goes out. Right away, a clear offline banner pops up along with our ten-minute offline time bar. The timer keeps running accurately, and I can keep typing on Question 7 without losing anything. Opening the Inspector shows the new answer queued safely on this device."

---

## 1:18 – 2:01 · Scenes 2 & 3A: Dead Battery → Switching Devices
> *(On screen: Split screen — Left: Offline Phone | Right: Laptop logs in → Resume Card → Takeover modal → Q7 edit → Left comes online → Locked + Reconcile notice → Submit)*

"Now look at the split screen. On the left, pretend our phone battery died while still offline on Question 7. On the right, I sign in on a laptop. Right at the top is a Resume Card showing Question 7, flagged items, and exact time left.

When I click Resume, SavePoint asks me to confirm moving the session here. That locks the old phone and brings me straight back to Question 7 with my flags intact, where I type my final answer.

Watch what happens when the phone comes back online. It gets locked right away so old edits don't overwrite the laptop, syncs safely, and shows a clear message explaining what happened—zero silent data loss. Then the laptop submits the test."

---

## 2:01 – 2:18 · Scene 3B: Recruiter Audit Timeline
> *(On screen: Recruiter Audit Timeline scrolling through events & grading controls)*

"When we switch to the recruiter view, nothing is hidden. The Audit Timeline records every start, offline drop, and device switch with timestamps and device IDs. Recruiters can also check flagged questions and grade short answers here."

---

## 2:18 – 2:42 · Scene 4: Live Recruiter Control (`+15m` & End Test)
> *(On screen: Split screen — Left: Candidate | Right: Recruiter clicks `+15m` then `End` → Candidate `"Assessment closed"` → Result)*

"Recruiters can also control live tests in real time. Clicking `+15m` on the right pushes an instant alert and updates the student's timer on the left. And if the recruiter ends the test early, all saved answers are locked in, graded on the server—where answer keys stay hidden while the test is open—and shown cleanly on the result page."

---

## 2:42 – 3:00 · Scene 5A: Offline Tab Crash Recovery
> *(On screen: Candidate goes offline, types partial text, closes tab, reopens offline → Instant restore + Inspector)*

"What if the browser tab crashes while completely offline? Here I type half a sentence offline, close the tab right away, and reopen the page with zero internet. Thanks to the service worker and local storage, SavePoint opens straight back to Question 7 with my exact words in milliseconds."

---

## 3:00 – 3:22 · Scene 5B: Test Builder & 3-Way Conflict Merge
> *(On screen: Recruiter 4-step Test Builder → Competing edits → `/conflicts` 3-way merge)*

"Finally, here is our third workflow—the 4-step Recruiter Test Builder, which also saves drafts across steps and devices. And for profile or draft fields where two devices edit the same thing offline, SavePoint shows a simple three-way screen so you can pick which version to keep."

---

## 3:22 – 3:44 · Results & Thank You
> *(On screen: Closing Verified Metrics & Links card)*

"Everything is backed by automated tests in the repo: 22 unit tests, 9 end-to-end tests across two devices, 100% recovery across five offline tab crashes in 85 milliseconds median, and 8 to 17 millisecond delta sync—built safely on Node, Socket.IO, and PostgreSQL.

Thank you for watching—the code, video, and slides are linked in our GitHub repo!"
