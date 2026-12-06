import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bookmark,
  LogOut,
  Moon,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { apiFetch } from '@/engine/api';
import { idbClearUserCache } from '@/engine/store/idb';
import { useEngineStore } from '@/engine/store/useEngineStore';
import { disconnectSocket } from '@/engine/sync/socketClient';
import { isInspectorEnabled } from '@/lib/debugFlags';
import { getTheme, setTheme } from '@/lib/utils';
import { StatePill } from './StatePill';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/overlays';

export function AppHeader() {
  const navigate = useNavigate();
  const { user, setAuth, inspectorOpen, setInspectorOpen, pendingConflictsCount } =
    useEngineStore();
  const inspectorEnabled = isInspectorEnabled();
  const [theme, setLocalTheme] = useState<'light' | 'dark'>(() => getTheme());

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    setLocalTheme(next);
  };

  const handleSignOut = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' }, false);
    } catch {
      // Ignore offline logout error
    }
    disconnectSocket();
    await idbClearUserCache();
    setAuth(null, null);
    navigate('/signin');
  };

  const initials = (user?.name || 'U')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-bg/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 sm:h-16 max-w-[1200px] items-center justify-between px-3 sm:px-6">
        <button
          type="button"
          onClick={() =>
            navigate(user?.role === 'RECRUITER' ? '/recruiter/tests' : '/home')
          }
          className="flex items-center gap-2 sm:gap-2.5 text-left cursor-pointer"
        >
          <span className="flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-control bg-accent text-white">
            <Bookmark className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
          </span>
          <span className="text-[15px] sm:text-[16px] font-semibold tracking-tight text-text">
            SavePoint
          </span>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          <StatePill />

          {inspectorEnabled && (
            <button
              type="button"
              onClick={() => setInspectorOpen(!inspectorOpen)}
              aria-label="Toggle State Inspector"
              data-testid="header-inspector-btn"
              className="flex h-8 sm:h-9 items-center gap-1.5 rounded-control border border-border bg-surface px-2 sm:px-2.5 text-[12px] sm:text-[13px] font-medium text-text-2 hover:text-text hover:border-border-strong cursor-pointer"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="hidden md:inline">Inspector</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-control border border-border bg-surface text-text-2 hover:text-text hover:border-border-strong cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <Moon className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Account menu"
                className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-pill border border-border bg-surface text-[12px] sm:text-[13px] font-semibold text-text hover:border-border-strong cursor-pointer"
              >
                {initials}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <div className="px-2.5 py-2">
                <div className="text-[14px] font-medium text-text truncate">
                  {user?.name}
                </div>
                <div className="text-[12px] text-text-3 truncate">
                  {user?.email}
                </div>
              </div>
              <DropdownMenuSeparator />
              {inspectorEnabled && (
                <DropdownMenuItem onClick={() => setInspectorOpen(!inspectorOpen)}>
                  <SlidersHorizontal className="h-4 w-4 text-text-2" strokeWidth={1.75} />
                  <span>{inspectorOpen ? 'Hide' : 'Show'} State Inspector</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => navigate('/conflicts')}>
                <ShieldAlert className="h-4 w-4 text-text-2" strokeWidth={1.75} />
                <span>
                  Conflict Review{pendingConflictsCount > 0 ? ` (${pendingConflictsCount})` : ''}
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void handleSignOut()}>
                <LogOut className="h-4 w-4 text-text-2" strokeWidth={1.75} />
                <span>Sign out</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
