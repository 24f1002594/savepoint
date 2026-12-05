import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CloudOff,
  Laptop,
  RefreshCw,
  Smartphone,
  Wifi,
} from 'lucide-react';
import { Badge } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export function JudgeDemoPage() {
  const navigate = useNavigate();
  const laptopRef = useRef<HTMLIFrameElement | null>(null);
  const tabletRef = useRef<HTMLIFrameElement | null>(null);

  const [laptopOffline, setLaptopOffline] = useState(false);
  const [tabletOffline, setTabletOffline] = useState(false);

  const toggleDeviceOffline = (slot: 'laptop' | 'tablet') => {
    const isLaptop = slot === 'laptop';
    const nextOffline = isLaptop ? !laptopOffline : !tabletOffline;
    if (isLaptop) setLaptopOffline(nextOffline);
    else setTabletOffline(nextOffline);

    const frame = isLaptop ? laptopRef.current : tabletRef.current;
    frame?.contentWindow?.postMessage(
      { type: 'savepoint:sim-offline', offline: nextOffline },
      window.location.origin
    );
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
    reloadDeviceFrame('laptop');
    reloadDeviceFrame('tablet');
  };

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

      <div className="border-b border-border bg-surface-2 px-4 sm:px-6 py-2.5 text-[12px] text-text-2 flex flex-wrap items-center gap-x-6 gap-y-1">
        <span>
          <strong className="text-text">1.</strong> Click <em>Try as candidate</em> on <strong>Laptop A</strong> and start an assessment
        </span>
        <span>
          <strong className="text-text">2.</strong> Click <em>Drop Offline</em> on Laptop A and answer Q1–Q2
        </span>
        <span>
          <strong className="text-text">3.</strong> Click <em>Try as candidate</em> on <strong>Tablet B</strong> → resume exact question &amp; take over epoch
        </span>
        <span>
          <strong className="text-text">4.</strong> Reconnect Laptop A → verify outbox sync &amp; untouched-answer auto-merge
        </span>
      </div>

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
