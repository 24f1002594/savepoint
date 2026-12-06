import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Bookmark, Moon, Sun } from 'lucide-react';
import { z } from 'zod';
import { apiFetch } from '@/engine/api';
import { measureClockOffset } from '@/engine/clock/clock';
import { idbSetMeta } from '@/engine/store/idb';
import {
  useEngineStore,
  type AuthUser,
  type PillSyncState,
} from '@/engine/store/useEngineStore';
import { connectSocket } from '@/engine/sync/socketClient';
import { getTheme, setTheme } from '@/lib/utils';
import { StatePill } from '@/components/StatePill';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const DEMO_STATES: PillSyncState[] = [
  'saved',
  'saving',
  'offline',
  'syncing',
  'saved',
];

const formSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  name: z.string().optional(),
});

type FormValues = z.infer<typeof formSchema>;

export function SignInPage() {
  const navigate = useNavigate();
  const { deviceId, deviceLabel, setAuth, setClockOffsetMs, setLastSyncAt } =
    useEngineStore();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [demoStep, setDemoStep] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [theme, setLocalTheme] = useState<'light' | 'dark'>(() => getTheme());

  useEffect(() => {
    const id = setInterval(() => {
      setDemoStep((s) => (s + 1) % DEMO_STATES.length);
    }, 2200);
    return () => clearInterval(id);
  }, []);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { email: '', password: '', name: '' },
  });

  const completeSignIn = async (data: { token: string; user: AuthUser }) => {
    await idbSetMeta('cachedUser', data.user);
    setAuth(data.token, data.user);
    setLastSyncAt(Date.now());
    connectSocket();
    void measureClockOffset().then((offset) => {
      if (offset !== null) setClockOffsetMs(offset);
    });
    navigate(data.user.role === 'RECRUITER' ? '/recruiter/tests' : '/home', {
      replace: true,
    });
  };

  const onSubmit = async (values: FormValues) => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const data = await apiFetch<{ token: string; user: AuthUser }>(
        endpoint,
        {
          method: 'POST',
          body: JSON.stringify({
            ...values,
            ...(mode === 'register'
              ? { name: values.name || values.email.split('@')[0] }
              : {}),
            deviceId,
            deviceLabel,
          }),
        },
        false
      );
      await completeSignIn(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async (demoRole: 'CANDIDATE' | 'RECRUITER') => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>(
        '/api/auth/demo-login',
        {
          method: 'POST',
          body: JSON.stringify({ role: demoRole, deviceId, deviceLabel }),
        },
        false
      );
      await completeSignIn(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Demo sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    setLocalTheme(next);
  };

  return (
    <div className="min-h-screen bg-bg flex flex-col">
      <header className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 py-3.5 sm:py-5 flex items-center justify-between">
        <div className="flex items-center gap-2 sm:gap-2.5">
          <span className="flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-control bg-accent text-white">
            <Bookmark className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
          </span>
          <span className="text-[15px] sm:text-[16px] font-semibold tracking-tight text-text">
            SavePoint
          </span>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-control border border-border bg-surface text-text-2 hover:text-text cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4" strokeWidth={1.75} />
          ) : (
            <Moon className="h-4 w-4" strokeWidth={1.75} />
          )}
        </button>
      </header>

      <main
        id="main-content"
        className="mx-auto flex-1 w-full max-w-[1200px] px-4 sm:px-6 py-4 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-12 items-center"
      >
        <div className="lg:col-span-7 space-y-3 sm:space-y-6">
          <div className="inline-flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="text-[12px] sm:text-[13px] font-medium text-text-3">
              Live state indicator
            </span>
            <StatePill demoState={DEMO_STATES[demoStep]} />
          </div>

          <h1 className="type-display text-text max-w-xl">
            Assessments that never lose your place.
          </h1>

          <p className="text-[14px] sm:text-[18px] leading-5 sm:leading-7 text-text-2 max-w-lg">
            Keep typing through dropped signal, switch devices mid-test with
            server-authoritative time, and review an auditable trail of every
            state change.
          </p>
        </div>

        <div className="lg:col-span-5">
          <Card className="p-4 sm:p-8 rounded-dialog shadow-md space-y-4 sm:space-y-6">
            <div>
              <h2 className="type-h3 text-text">
                {mode === 'login' ? 'Sign in to SavePoint' : 'Create a candidate account'}
              </h2>
              <p className="mt-1 text-[13px] sm:text-[14px] text-text-2">
                {mode === 'login'
                  ? 'Continue your assessment or review candidate attempts.'
                  : 'Register as a candidate to take assigned assessments.'}
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                <Button
                  variant="secondary"
                  disabled={submitting}
                  onClick={() => void handleDemoLogin('CANDIDATE')}
                  data-testid="demo-candidate-btn"
                  className="px-2.5 sm:px-4 text-[12px] sm:text-[14px]"
                >
                  Try as candidate
                </Button>
                <Button
                  variant="secondary"
                  disabled={submitting}
                  onClick={() => void handleDemoLogin('RECRUITER')}
                  data-testid="demo-recruiter-btn"
                  className="px-2.5 sm:px-4 text-[12px] sm:text-[14px]"
                >
                  Try as recruiter
                </Button>
              </div>
              <Button
                variant="secondary"
                disabled={submitting}
                onClick={() => navigate('/demo')}
                data-testid="open-two-device-demo-btn"
                className="w-full text-[13px] sm:text-[14px] border-accent/40 text-accent hover:bg-accent-soft"
              >
                Open two-device demo
              </Button>
            </div>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-border" />
              <span className="mx-3 shrink text-[12px] text-text-3">
                or with email
              </span>
              <div className="flex-grow border-t border-border" />
            </div>

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {mode === 'register' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="name"
                    className="block text-[14px] font-medium text-text"
                  >
                    Full name
                  </label>
                  <Input
                    id="name"
                    placeholder="Riya Sharma"
                    {...register('name')}
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="email"
                  className="block text-[14px] font-medium text-text"
                >
                  Email
                </label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="candidate@savepoint.dev"
                  {...register('email')}
                />
                {errors.email && (
                  <p className="text-[13px] text-state-error-fg">
                    {errors.email.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="password"
                  className="block text-[14px] font-medium text-text"
                >
                  Password
                </label>
                <Input
                  id="password"
                  type="password"
                  autoComplete={
                    mode === 'login' ? 'current-password' : 'new-password'
                  }
                  placeholder="••••••••"
                  {...register('password')}
                />
                {errors.password && (
                  <p className="text-[13px] text-state-error-fg">
                    {errors.password.message}
                  </p>
                )}
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-control bg-state-error-bg px-3 py-2.5 text-[13px] text-state-error-fg"
                >
                  {errorMsg}
                </div>
              )}

              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={submitting}
              >
                {submitting
                  ? 'Signing in…'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </Button>
            </form>

            <div className="text-center text-[13px] text-text-2">
              {mode === 'login' ? (
                <>
                  New here?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setErrorMsg(null);
                    }}
                    className="font-medium text-accent hover:underline cursor-pointer"
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setErrorMsg(null);
                    }}
                    className="font-medium text-accent hover:underline cursor-pointer"
                  >
                    Sign in
                  </button>
                </>
              )}
              <div className="mt-2 pt-2 border-t border-border/60">
                <button
                  type="button"
                  onClick={() => navigate('/demo')}
                  className="text-[12px] text-text-3 hover:text-accent hover:underline cursor-pointer"
                  data-testid="open-judge-demo-btn"
                >
                  Open Two-Device Split Simulator (/demo)
                </button>
              </div>
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}
