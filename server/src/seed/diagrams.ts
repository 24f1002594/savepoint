import sharp from 'sharp';

function buildArchitectureSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="580" viewBox="0 0 1200 580">
  <rect width="1200" height="580" fill="#F8FAFC"/>
  <text x="48" y="54" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" fill="#0F172A">StateSync Web: Hybrid Offline-First &amp; Sync Architecture</text>
  <text x="48" y="82" font-family="Arial, Helvetica, sans-serif" font-size="15" fill="#475569">Layer separation between React UI, IndexedDB persistence, Workbox SW, and PostgreSQL row-locked engine</text>

  <!-- Client Box -->
  <rect x="48" y="114" width="520" height="418" rx="14" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2"/>
  <rect x="48" y="114" width="520" height="44" rx="14" fill="#EEF2FF"/>
  <text x="70" y="142" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" fill="#3730A3">CLIENT DEVICE (Browser / PWA)</text>

  <rect x="76" y="180" width="210" height="84" rx="10" fill="#F8FAFC" stroke="#94A3B8" stroke-width="1.5"/>
  <text x="92" y="210" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#0F172A">React + Zustand Store</text>
  <text x="92" y="232" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">UI step, scrollY, focus,</text>
  <text x="92" y="250" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">cursorStart/End, drafts</text>

  <rect x="326" y="180" width="214" height="84" rx="10" fill="#ECFDF5" stroke="#10B981" stroke-width="1.5"/>
  <text x="342" y="210" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#065F46">BroadcastChannel</text>
  <text x="342" y="232" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#047857">Same-device multi-tab</text>
  <text x="342" y="250" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#047857">duplicate guard</text>

  <rect x="76" y="302" width="210" height="96" rx="10" fill="#EFF6FF" stroke="#3B82F6" stroke-width="1.5"/>
  <text x="92" y="330" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#1E3A8A">IndexedDB Outbox</text>
  <text x="92" y="352" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#1D4ED8">opId + baseVersion +</text>
  <text x="92" y="370" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#1D4ED8">epoch + offlineMs</text>
  <text x="92" y="388" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#1D4ED8">(async, large quota)</text>

  <rect x="326" y="302" width="214" height="96" rx="10" fill="#FFFBEB" stroke="#F59E0B" stroke-width="1.5"/>
  <text x="342" y="330" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#92400E">SessionSnapshot Store</text>
  <text x="342" y="352" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#B45309">Captures workflow, step,</text>
  <text x="342" y="370" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#B45309">route, transient drafts</text>
  <text x="342" y="388" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#B45309">on idle &amp; pagehide</text>

  <rect x="76" y="424" width="464" height="80" rx="10" fill="#F1F5F9" stroke="#64748B" stroke-width="1.5"/>
  <text x="94" y="454" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#0F172A">Workbox Service Worker (App Shell + /api/media CacheFirst)</text>
  <text x="94" y="478" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">Serves cached SPA + diagrams offline; API mutations stay NetworkOnly + Outbox</text>

  <!-- Arrows -->
  <line x1="181" y1="264" x2="181" y2="302" stroke="#334155" stroke-width="2"/>
  <line x1="433" y1="264" x2="433" y2="302" stroke="#334155" stroke-width="2"/>
  <line x1="568" y1="250" x2="642" y2="250" stroke="#2563EB" stroke-width="3"/>
  <polygon points="642,243 656,250 642,257" fill="#2563EB"/>
  <text x="572" y="236" font-family="Arial, Helvetica, sans-serif" font-size="12" font-weight="700" fill="#1D4ED8">REST / WS</text>

  <line x1="656" y1="365" x2="582" y2="365" stroke="#059669" stroke-width="3"/>
  <polygon points="582,358 568,365 582,372" fill="#059669"/>
  <text x="574" y="350" font-family="Arial, Helvetica, sans-serif" font-size="12" font-weight="700" fill="#047857">Sync Events</text>

  <!-- Server Box -->
  <rect x="656" y="114" width="496" height="418" rx="14" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2"/>
  <rect x="656" y="114" width="496" height="44" rx="14" fill="#ECFDF5"/>
  <text x="678" y="142" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" fill="#065F46">AUTHORITATIVE SERVER &amp; POSTGRESQL</text>

  <rect x="684" y="180" width="440" height="84" rx="10" fill="#F8FAFC" stroke="#94A3B8" stroke-width="1.5"/>
  <text x="702" y="208" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#0F172A">Express API + Socket.IO + JWT Auth</text>
  <text x="702" y="230" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">POST /api/ops/batch  |  PUT /api/snapshots  |  /api/media/:id</text>
  <text x="702" y="248" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">Server clock cutoff: min(startedAt + duration, windowEnd) + grace</text>

  <rect x="684" y="286" width="440" height="104" rx="10" fill="#FEF2F2" stroke="#EF4444" stroke-width="1.5"/>
  <text x="702" y="314" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#991B1B">Transaction Lock + Policy Merge Engine</text>
  <text x="702" y="336" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#B91C1C">pg_advisory_xact_lock + Attempt FOR UPDATE + ops_log(opId)</text>
  <text x="702" y="356" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#B91C1C">Policies: active-device-wins | user-resolves | server-authoritative</text>
  <text x="702" y="376" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#B91C1C">Answer keys stripped from candidate endpoints during IN_PROGRESS</text>

  <rect x="684" y="410" width="440" height="94" rx="10" fill="#F1F5F9" stroke="#64748B" stroke-width="1.5"/>
  <text x="702" y="438" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#0F172A">PostgreSQL Tables (Prisma)</text>
  <text x="702" y="460" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">EntityField (versioned) | OpsLog (idempotent) | Conflict (3-way)</text>
  <text x="702" y="480" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">SessionSnapshot | AttemptEvent | MediaAsset (WebP sm/md/lg)</text>
</svg>`;
}

function buildTakeoverSequenceSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="540" viewBox="0 0 1200 540">
  <rect width="1200" height="540" fill="#F8FAFC"/>
  <text x="48" y="52" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" fill="#0F172A">Cross-Device Takeover, Session Epoch &amp; Offline Budget Trace</text>
  <text x="48" y="80" font-family="Arial, Helvetica, sans-serif" font-size="15" fill="#475569">Scenario: Laptop A goes offline at t=0s, Tablet B takes over, Laptop A reconnects later</text>

  <!-- Actors -->
  <rect x="80" y="106" width="220" height="44" rx="8" fill="#EEF2FF" stroke="#4F46E5" stroke-width="2"/>
  <text x="122" y="134" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" fill="#3730A3">Laptop A (Epoch 1)</text>

  <rect x="490" y="106" width="220" height="44" rx="8" fill="#ECFDF5" stroke="#059669" stroke-width="2"/>
  <text x="536" y="134" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" fill="#065F46">Server (PostgreSQL)</text>

  <rect x="900" y="106" width="220" height="44" rx="8" fill="#FFFBEB" stroke="#D97706" stroke-width="2"/>
  <text x="942" y="134" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" fill="#92400E">Tablet B (Epoch 2)</text>

  <line x1="190" y1="150" x2="190" y2="500" stroke="#94A3B8" stroke-width="2" stroke-dasharray="6,4"/>
  <line x1="600" y1="150" x2="600" y2="500" stroke="#94A3B8" stroke-width="2" stroke-dasharray="6,4"/>
  <line x1="1010" y1="150" x2="1010" y2="500" stroke="#94A3B8" stroke-width="2" stroke-dasharray="6,4"/>

  <!-- Step 1 -->
  <rect x="74" y="176" width="232" height="54" rx="8" fill="#FEF3C7" stroke="#F59E0B"/>
  <text x="88" y="198" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700" fill="#92400E">1. Offline on Laptop A</text>
  <text x="88" y="218" font-family="Arial, Helvetica, sans-serif" font-size="12" fill="#78350F">Queues Q3=&quot;A1&quot;, Q4=&quot;B2&quot; in IDB</text>

  <!-- Step 2 -->
  <line x1="1010" y1="252" x2="612" y2="252" stroke="#059669" stroke-width="2.5"/>
  <polygon points="612,246 600,252 612,258" fill="#059669"/>
  <text x="640" y="242" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700" fill="#065F46">2. POST /takeover -&gt; epoch increments 1 -&gt; 2</text>

  <!-- Step 3 -->
  <line x1="1010" y1="306" x2="612" y2="306" stroke="#2563EB" stroke-width="2.5"/>
  <polygon points="612,300 600,306 612,312" fill="#2563EB"/>
  <text x="640" y="296" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700" fill="#1E40AF">3. Tablet B edits Q3=&quot;C3&quot; (v2, touched in Epoch 2)</text>

  <!-- Step 4 -->
  <line x1="190" y1="370" x2="588" y2="370" stroke="#DC2626" stroke-width="2.5"/>
  <polygon points="588,364 600,370 588,376" fill="#DC2626"/>
  <text x="206" y="360" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700" fill="#991B1B">4. Laptop A reconnects (Epoch 1): flushes Q3=&quot;A1&quot; &amp; Q4=&quot;B2&quot;</text>

  <!-- Server outcome -->
  <rect x="442" y="400" width="520" height="90" rx="10" fill="#FFFFFF" stroke="#0F172A" stroke-width="1.5"/>
  <text x="462" y="426" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#0F172A">Server Reconciliation Outcome:</text>
  <text x="462" y="448" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#B91C1C">• Q3 (touched by Epoch 2): CONFLICT (active-device-wins) -&gt; Keeps &quot;C3&quot;, logs Q3=&quot;A1&quot;</text>
  <text x="462" y="470" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#047857">• Q4 (untouched in Epoch 2): APPLIED (auto-merged) -&gt; Saves &quot;B2&quot; cleanly</text>
</svg>`;
}

function buildConflictMatrixSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="520" viewBox="0 0 1200 520">
  <rect width="1200" height="520" fill="#F8FAFC"/>
  <text x="48" y="52" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" fill="#0F172A">Per-Field Conflict Resolution Policy Registry</text>
  <text x="48" y="80" font-family="Arial, Helvetica, sans-serif" font-size="15" fill="#475569">Shared policy rules evaluated identically on server and client</text>

  <!-- Card 1 -->
  <rect x="48" y="114" width="348" height="350" rx="14" fill="#FFFFFF" stroke="#F59E0B" stroke-width="2"/>
  <rect x="48" y="114" width="348" height="48" rx="14" fill="#FFFBEB"/>
  <text x="72" y="145" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="700" fill="#92400E">1. user-resolves</text>
  <text x="72" y="192" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#0F172A">Fields:</text>
  <text x="72" y="216" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">• candidate_details (name, college, branch)</text>
  <text x="72" y="238" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">• test_draft (title, questions, rules)</text>
  <text x="72" y="280" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#0F172A">Divergent baseVersion Behavior:</text>
  <text x="72" y="304" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">Creates PENDING 3-way merge record</text>
  <text x="72" y="324" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">(Original / This device / Other device).</text>
  <text x="72" y="344" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">Equal values auto-converge silently.</text>

  <!-- Card 2 -->
  <rect x="426" y="114" width="348" height="350" rx="14" fill="#FFFFFF" stroke="#10B981" stroke-width="2"/>
  <rect x="426" y="114" width="348" height="48" rx="14" fill="#ECFDF5"/>
  <text x="450" y="145" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="700" fill="#065F46">2. active-device-wins</text>
  <text x="450" y="192" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#0F172A">Fields:</text>
  <text x="450" y="216" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">• attempt answer.&lt;questionId&gt;</text>
  <text x="450" y="238" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">• attempt flag.&lt;questionId&gt;</text>
  <text x="450" y="280" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#0F172A">Stale Epoch Behavior:</text>
  <text x="450" y="304" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">Keeps newer epoch answer for touched</text>
  <text x="450" y="324" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">fields; auto-merges untouched fields;</text>
  <text x="450" y="344" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">logs overridden value in conflict audit.</text>

  <!-- Card 3 -->
  <rect x="804" y="114" width="348" height="350" rx="14" fill="#FFFFFF" stroke="#EF4444" stroke-width="2"/>
  <rect x="804" y="114" width="348" height="48" rx="14" fill="#FEF2F2"/>
  <text x="828" y="145" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="700" fill="#991B1B">3. server-authoritative</text>
  <text x="828" y="192" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#0F172A">Fields:</text>
  <text x="828" y="216" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">• attempt deadline_at</text>
  <text x="828" y="238" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">• attempt status &amp; score</text>
  <text x="828" y="280" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="700" fill="#0F172A">Tamper Prevention:</text>
  <text x="828" y="304" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">All client mutations to these keys are</text>
  <text x="828" y="324" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">strictly REJECTED with authoritative</text>
  <text x="828" y="344" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#475569">serverValue returned in OpsLog.</text>
</svg>`;
}

export async function renderSeedDiagramPng(
  kind: 'architecture' | 'takeover' | 'conflict'
): Promise<Buffer> {
  const svg =
    kind === 'architecture'
      ? buildArchitectureSvg()
      : kind === 'takeover'
        ? buildTakeoverSequenceSvg()
        : buildConflictMatrixSvg();
  return sharp(Buffer.from(svg)).png().toBuffer();
}
