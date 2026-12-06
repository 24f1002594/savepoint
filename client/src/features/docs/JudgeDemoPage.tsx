import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  Clock,
  CloudOff,
  Copy,
  Flame,
  Laptop,
  RefreshCw,
  ServerCrash,
  Smartphone,
  Wifi,
} from 'lucide-react';
import { Badge } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { isInspectorEnabled } from '@/lib/debugFlags';

export function JudgeDemoPage() {
  const navigate = useNavigate();
  const laptopRef = useRef<HTMLIFrameElement | null>(null);
  const tabletRef = useRef<HTMLIFrameElement | null>(null);

  const [laptopOffline, setLaptopOffline] = useState(false);
  const [tabletOffline, setTabletOffline] = useState(false);
  const [drop30SecRemaining, setDrop30SecRemaining] = useState(0);
  const dropTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [checklist, setChecklist] = useState({
    laptopStarted: false,
    laptopDroppedOffline: false,
    tabletResumed: false,
    laptopReconciled: false,
  });

  useEffect(() => {
    return () => {
      if (dropTimerRef.current) clearInterval(dropTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      const msg = ev.data as {
        type?: string;
        slot?: string;
        path?: string;
        online?: boolean;
        epoch?: number;
        outboxCount?: number;
        lastSyncAt?: number | null;
      };
      if (msg?.type !== 'savepoint:demo-telemetry') return;

      setChecklist((prev) => {
        const next = { ...prev };
        if (msg.slot === 'laptop') {
          if (msg.path?.startsWith('/attempt/')) {
            next.laptopStarted = true;
          }
          if (msg.online === false) {
            next.laptopDroppedOffline = true;
          }
          if (
            prev.laptopDroppedOffline &&
            msg.online === true &&
            (msg.outboxCount ?? 0) === 0 &&
            Boolean(msg.lastSyncAt)
          ) {
            next.laptopReconciled = true;
          }
        }
        if (msg.slot === 'tablet' && msg.path?.startsWith('/attempt/') && (msg.epoch ?? 1) >= 2) {
          next.tabletResumed = true;
        }
        return next;
      });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const setSlotOffline = (slot: 'laptop' | 'tablet', offline: boolean) => {
    if (slot === 'laptop') setLaptopOffline(offline);
    else setTabletOffline(offline);

    const frame = slot === 'laptop' ? laptopRef.current : tabletRef.current;
    frame?.contentWindow?.postMessage(
      { type: 'savepoint:sim-offline', offline },
      window.location.origin
    );
  };

  const toggleDeviceOffline = (slot: 'laptop' | 'tablet') => {
    const nextOffline = slot === 'laptop' ? !laptopOffline : !tabletOffline;
    setSlotOffline(slot, nextOffline);
  };

  const triggerDrop30sAndRestore = () => {
    if (dropTimerRef.current) clearInterval(dropTimerRef.current);
    setSlotOffline('laptop', true);
    setDrop30SecRemaining(30);
    dropTimerRef.current = setInterval(() => {
      setDrop30SecRemaining((prev) => {
        if (prev <= 1) {
          if (dropTimerRef.current) clearInterval(dropTimerRef.current);
          dropTimerRef.current = null;
          setSlotOffline('laptop', false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const sendFaultToLaptop = (type: 'savepoint:sim-force-503' | 'savepoint:sim-skew-clock') => {
    laptopRef.current?.contentWindow?.postMessage({ type }, window.location.origin);
  };

  const openDuplicateTabGuard = () => {
    let targetPath = '/home';
    try {
      const href = laptopRef.current?.contentWindow?.location?.pathname;
      if (href && href.startsWith('/')) {
        targetPath = href;
      }
    } catch {
      targetPath = '/home';
    }
    const url = `${targetPath}${targetPath.includes('?') ? '&' : '?'}sim=laptop`;
    window.open(url, '_blank', 'noopener');
  };

  const reloadDeviceFrame = (slot: 'laptop' | 'tablet') => {
    const frame = slot === 'laptop' ? laptopRef.current : tabletRef.current;
    if (!frame) return;
    if (slot === 'laptop') setLaptopOffline(false);
    else setTabletOffline(false);
    frame.src = `/signin?sim=${slot}`;
  };

  const resetBothSimulators = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // Non-fatal
    }
    setChecklist({
      laptopStarted: false,
      laptopDroppedOffline: false,
      tabletResumed: false,
      laptopReconciled: false,
    });
    reloadDeviceFrame('laptop');
    reloadDeviceFrame('tablet');
  };

  const guidedSteps = [
    {
      key: 'laptopStarted' as const,
      num: 1,
      label: 'Laptop A signed in & started attempt',
    },
    {
      key: 'laptopDroppedOffline' as const,
      num: 2,
      label: 'Laptop A offline (local edits queued)',
    },
    {
      key: 'tabletResumed' as const,
      num: 3,
      label: 'Tablet B resumed & took over epoch',
    },
    {
      key: 'laptopReconciled' as const,
      num: 4,
      label: 'Laptop A reconnected & reconciled',
    },
  ];

  return (
    <div className="min-h-screen bg-bg flex flex-col">
      <header className="border-b border-border bg-surface px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate('/signin')}
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </Button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[16px] font-semibold text-text">
                Two-Device Live StateSync Simulator
              </h1>
              <Badge tone="accent">Judge Mode</Badge>
            </div>
            <p className="text-[12px] text-text-2">
              Isolated IndexedDB, device IDs, epochs, and offline states sharing the signed-in user session (use the same role in both panes).
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void resetBothSimulators()}
          data-testid="sim-reset-both-btn"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Sign out &amp; reset both panes</span>
        </Button>
      </header>

      <div
        data-testid="demo-guided-checklist"
        aria-label="Live two-device telemetry checklist"
        className="border-b border-border bg-surface-2 px-4 sm:px-6 py-2.5 text-[12px] flex flex-wrap items-center gap-2.5 sm:gap-3"
      >
        {guidedSteps.map((step) => {
          const done = checklist[step.key];
          return (
            <span
              key={step.key}
              aria-checked={done}
              className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-1 transition-colors ${
                done
                  ? 'border-state-saved-fg/40 bg-state-saved-bg text-state-saved-fg font-medium'
                  : 'border-border bg-surface text-text-2'
              }`}
            >
              {done ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
              ) : (
                <Circle className="h-3.5 w-3.5 shrink-0 text-text-3" strokeWidth={1.75} />
              )}
              <span>
                {step.num}. {step.label}
              </span>
            </span>
          );
        })}
      </div>

      {isInspectorEnabled() && (
        <div
          data-testid="break-it-panel"
          className="border-b border-border bg-surface px-4 sm:px-6 py-2 text-[12px] flex flex-wrap items-center gap-2"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold text-text mr-1">
            <Flame className="h-3.5 w-3.5 text-state-attention-fg" />
            <span>Break It (Laptop A):</span>
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={drop30SecRemaining > 0}
            onClick={triggerDrop30sAndRestore}
            data-testid="break-drop-30s-btn"
          >
            <CloudOff className="h-3.5 w-3.5" />
            <span>
              {drop30SecRemaining > 0
                ? `Auto-restoring in ${drop30SecRemaining}s`
                : 'Drop 30s & auto-restore'}
            </span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => sendFaultToLaptop('savepoint:sim-force-503')}
            data-testid="break-force-503-btn"
          >
            <ServerCrash className="h-3.5 w-3.5" />
            <span>Force next batch 503 once</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => sendFaultToLaptop('savepoint:sim-skew-clock')}
            data-testid="break-skew-clock-btn"
          >
            <Clock className="h-3.5 w-3.5" />
            <span>Skew clock +5m</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={openDuplicateTabGuard}
            data-testid="break-dup-tab-btn"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Open duplicate tab guard</span>
          </Button>
        </div>
      )}

      <main
        id="main-content"
        className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 p-4 max-w-[1600px] w-full mx-auto"
      >
        {/* Device A: Laptop */}
        <section className="flex flex-col rounded-dialog border border-border bg-surface shadow-sm overflow-hidden min-h-[680px]">
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border bg-surface-2">
            <div className="flex items-center gap-2">
              <Laptop className="h-4 w-4 text-accent" />
              <span className="text-[13px] font-semibold text-text">
                Device A · Laptop A (Chrome)
              </span>
              <Badge tone={laptopOffline ? 'offline' : 'saved'}>
                {laptopOffline ? 'Simulated Offline' : 'Online'}
              </Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant={laptopOffline ? 'primary' : 'secondary'}
                onClick={() => toggleDeviceOffline('laptop')}
                data-testid="sim-laptop-offline-btn"
              >
                {laptopOffline ? (
                  <>
                    <Wifi className="h-3.5 w-3.5" />
                    <span>Reconnect</span>
                  </>
                ) : (
                  <>
                    <CloudOff className="h-3.5 w-3.5" />
                    <span>Drop Offline</span>
                  </>
                )}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => reloadDeviceFrame('laptop')}
                aria-label="Reset Laptop A frame"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <iframe
            ref={laptopRef}
            title="Laptop A Simulator"
            src="/signin?sim=laptop"
            className="flex-1 w-full bg-bg border-0"
          />
        </section>

        {/* Device B: Tablet */}
        <section className="flex flex-col rounded-dialog border border-border bg-surface shadow-sm overflow-hidden min-h-[680px]">
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-border bg-surface-2">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-accent" />
              <span className="text-[13px] font-semibold text-text">
                Device B · Tablet B (Safari)
              </span>
              <Badge tone={tabletOffline ? 'offline' : 'saved'}>
                {tabletOffline ? 'Simulated Offline' : 'Online'}
              </Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant={tabletOffline ? 'primary' : 'secondary'}
                onClick={() => toggleDeviceOffline('tablet')}
                data-testid="sim-tablet-offline-btn"
              >
                {tabletOffline ? (
                  <>
                    <Wifi className="h-3.5 w-3.5" />
                    <span>Reconnect</span>
                  </>
                ) : (
                  <>
                    <CloudOff className="h-3.5 w-3.5" />
                    <span>Drop Offline</span>
                  </>
                )}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => reloadDeviceFrame('tablet')}
                aria-label="Reset Tablet B frame"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <iframe
            ref={tabletRef}
            title="Tablet B Simulator"
            src="/signin?sim=tablet"
            className="flex-1 w-full bg-bg border-0"
          />
        </section>
      </main>
    </div>
  );
}
