import React, { Component, Suspense, lazy, useEffect, type ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { Toaster } from 'sonner';
import { getSimSlot, measureClockOffset } from '@/engine/clock/clock';
import { flushOutbox, refreshConflicts, refreshOutboxState } from '@/engine/outbox/outbox';
import { idbGetMeta, idbSetMeta } from '@/engine/store/idb';
import { useEngineStore, type AuthUser } from '@/engine/store/useEngineStore';
import { connectSocket, useOnlineLifecycle } from '@/engine/sync/socketClient';
import { InspectorDrawer } from '@/components/InspectorDrawer';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/controls';
import { SignInPage } from '@/features/auth/SignInPage';
import { CandidateHomePage } from '@/features/assessments/CandidateHomePage';
import { PreTestPage } from '@/features/assessments/PreTestPage';
import { AttemptPage } from '@/features/attempt/AttemptPage';
import { ResultPage } from '@/features/attempt/ResultPage';
import { ConflictsPage } from '@/features/conflicts/ConflictsPage';

// Lazy-load recruiter suite to keep candidate exam bundle lean
const RecruiterTestsPage = lazy(() =>
  import('@/features/recruiter/RecruiterTestsPage').then((m) => ({
    default: m.RecruiterTestsPage,
  }))
);
const TestBuilderPage = lazy(() =>
  import('@/features/recruiter/TestBuilderPage').then((m) => ({
    default: m.TestBuilderPage,
  }))
);
const RecruiterAttemptsPage = lazy(() =>
  import('@/features/recruiter/RecruiterAttemptsPage').then((m) => ({
    default: m.RecruiterAttemptsPage,
  }))
);
const RecruiterAttemptDetailPage = lazy(() =>
  import('@/features/recruiter/RecruiterAttemptDetailPage').then((m) => ({
    default: m.RecruiterAttemptDetailPage,
  }))
);
const DesignSystemPage = lazy(() =>
  import('@/features/docs/DesignSystemPage').then((m) => ({
    default: m.DesignSystemPage,
  }))
);
const JudgeDemoPage = lazy(() =>
  import('@/features/docs/JudgeDemoPage').then((m) => ({
    default: m.JudgeDemoPage,
  }))
);

class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-bg flex items-center justify-center p-4">
          <Card className="max-w-md w-full p-8 text-center space-y-4">
            <h1 className="type-h3 text-text">Something went wrong</h1>
            <p className="text-[14px] text-text-2">
              {this.state.message || 'An unexpected error occurred.'}
            </p>
            <Button onClick={() => window.location.reload()}>Reload page</Button>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}

function RequireAuth({
  children,
  role,
}: {
  children: ReactNode;
  role?: 'CANDIDATE' | 'RECRUITER';
}) {
  const { user, bootstrapped } = useEngineStore();
  if (!bootstrapped) {
    return (
      <div className="min-h-screen bg-bg p-8 max-w-[1200px] mx-auto space-y-6">
        <Skeleton className="h-12 w-48" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/signin" replace />;
  }
  if (role && user.role !== role) {
    return (
      <Navigate
        to={user.role === 'RECRUITER' ? '/recruiter/tests' : '/home'}
        replace
      />
    );
  }
  return <>{children}</>;
}

function AppBootstrap({ children }: { children: ReactNode }) {
  useOnlineLifecycle();
  const location = useLocation();
  const simOnline = useEngineStore((s) => s.online);
  const simEpoch = useEngineStore((s) => s.activeEpoch);
  const simOutboxCount = useEngineStore((s) => s.outboxItems.length);
  const simLastSyncAt = useEngineStore((s) => s.lastSyncAt);

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) return;
    const slot = getSimSlot();
    if (!slot) return;
    window.parent.postMessage(
      {
        type: 'savepoint:demo-telemetry',
        slot,
        path: location.pathname,
        online: simOnline,
        epoch: simEpoch,
        outboxCount: simOutboxCount,
        lastSyncAt: simLastSyncAt,
      },
      window.location.origin
    );
  }, [location.pathname, simOnline, simEpoch, simOutboxCount, simLastSyncAt]);

  useEffect(() => {
    let active = true;
    async function init() {
      const store = useEngineStore.getState();
      await refreshOutboxState();

      if (navigator.onLine) {
        try {
          const res = await fetch('/api/auth/refresh', {
            method: 'POST',
            credentials: 'include',
          });
          if (res.ok && active) {
            const data = (await res.json()) as {
              token: string | null;
              user: AuthUser | null;
            };
            if (data.token && data.user) {
              store.setAuth(data.token, data.user);
              store.setLastSyncAt(Date.now());
              await idbSetMeta('cachedUser', data.user);
              const offset = await measureClockOffset();
              if (offset !== null) store.setClockOffsetMs(offset);
              connectSocket();
              void flushOutbox();
              void refreshConflicts();
            }
          } else if (!res.ok && active) {
            const cached = await idbGetMeta<AuthUser>('cachedUser');
            if (cached) {
              store.setAuth(null, cached);
            }
          }
        } catch {
          // Fall back to cached user if network call fails
          const cached = await idbGetMeta<AuthUser>('cachedUser');
          if (cached && active) {
            store.setAuth(null, cached);
          }
        }
      } else {
        const cached = await idbGetMeta<AuthUser>('cachedUser');
        if (cached && active) {
          store.setAuth(null, cached);
        }
      }

      if (active) {
        store.setBootstrapped(true);
      }
    }

    void init();
    return () => {
      active = false;
    };
  }, []);

  return <>{children}</>;
}

export function App() {
  const user = useEngineStore((s) => s.user);

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <a href="#main-content" className="skip-to-content">
          Skip to main content
        </a>
        <AppBootstrap>
          <Suspense
            fallback={
              <div className="min-h-screen bg-bg p-8 max-w-[1200px] mx-auto space-y-6">
                <Skeleton className="h-10 w-56" />
                <Skeleton className="h-64 w-full" />
              </div>
            }
          >
            <Routes>
              <Route
                path="/signin"
                element={
                  user ? (
                    <Navigate
                      to={
                        user.role === 'RECRUITER' ? '/recruiter/tests' : '/home'
                      }
                      replace
                    />
                  ) : (
                    <SignInPage />
                  )
                }
              />

              <Route
                path="/home"
                element={
                  <RequireAuth role="CANDIDATE">
                    <CandidateHomePage />
                  </RequireAuth>
                }
              />
              <Route
                path="/pretest/:testId"
                element={
                  <RequireAuth role="CANDIDATE">
                    <PreTestPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/attempt/:attemptId"
                element={
                  <RequireAuth role="CANDIDATE">
                    <AttemptPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/result/:attemptId"
                element={
                  <RequireAuth role="CANDIDATE">
                    <ResultPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/conflicts"
                element={
                  <RequireAuth>
                    <ConflictsPage />
                  </RequireAuth>
                }
              />

              <Route
                path="/recruiter/tests"
                element={
                  <RequireAuth role="RECRUITER">
                    <RecruiterTestsPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/recruiter/builder/:draftId"
                element={
                  <RequireAuth role="RECRUITER">
                    <TestBuilderPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/recruiter/attempts"
                element={
                  <RequireAuth role="RECRUITER">
                    <RecruiterAttemptsPage />
                  </RequireAuth>
                }
              />
              <Route
                path="/recruiter/attempts/:attemptId"
                element={
                  <RequireAuth role="RECRUITER">
                    <RecruiterAttemptDetailPage />
                  </RequireAuth>
                }
              />
              <Route path="/docs/design" element={<DesignSystemPage />} />
              <Route path="/demo" element={<JudgeDemoPage />} />

              <Route
                path="*"
                element={
                  <Navigate
                    to={
                      user
                        ? user.role === 'RECRUITER'
                          ? '/recruiter/tests'
                          : '/home'
                        : '/signin'
                    }
                    replace
                  />
                }
              />
            </Routes>
          </Suspense>

          <InspectorDrawer />
          <Toaster position="bottom-right" richColors={false} />
        </AppBootstrap>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
