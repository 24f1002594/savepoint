import { useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Bookmark,
  ClipboardList,
  FilePlus2,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
  Users,
} from 'lucide-react';
import { apiFetch } from '@/engine/api';
import { idbClearUserCache } from '@/engine/store/idb';
import { useEngineStore } from '@/engine/store/useEngineStore';
import { disconnectSocket } from '@/engine/sync/socketClient';
import { isInspectorEnabled } from '@/lib/debugFlags';
import { cn, getTheme, setTheme } from '@/lib/utils';
import { StatePill } from '@/components/StatePill';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/overlays';

export function RecruiterShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { user, setAuth, inspectorOpen, setInspectorOpen, pendingConflictsCount } =
    useEngineStore();
  const inspectorEnabled = isInspectorEnabled();
  const [collapsed, setCollapsed] = useState(false);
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
      // Ignore offline error
    }
    disconnectSocket();
    await idbClearUserCache();
    setAuth(null, null);
    navigate('/signin');
  };

  const initials = (user?.name || 'R')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <div className="min-h-screen bg-bg flex">
      {/* Collapsible Linear-like Left Sidebar */}
      <aside
        className={cn(
          'hidden md:flex flex-col border-r border-border bg-surface transition-all duration-150 shrink-0',
          collapsed ? 'w-16' : 'w-60'
        )}
      >
        <div className="h-14 border-b border-border px-4 flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate('/recruiter/tests')}
            className="flex items-center gap-2.5 overflow-hidden cursor-pointer"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-accent text-white">
              <Bookmark className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            {!collapsed && (
              <span className="text-[15px] font-semibold text-text truncate">
                SavePoint
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-control p-1 text-text-3 hover:text-text hover:bg-surface-2 cursor-pointer"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
        </div>

        <nav className="flex-1 p-2.5 space-y-1" aria-label="Recruiter navigation">
          <SidebarLink
            to="/recruiter/tests"
            icon={<ClipboardList className="h-4 w-4 shrink-0" strokeWidth={1.75} />}
            label="Tests"
            collapsed={collapsed}
          />
          <SidebarLink
            to="/recruiter/attempts"
            icon={<Users className="h-4 w-4 shrink-0" strokeWidth={1.75} />}
            label="Attempts"
            collapsed={collapsed}
          />
          <SidebarLink
            to="/recruiter/builder/new"
            icon={<FilePlus2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />}
            label="Test Builder"
            collapsed={collapsed}
          />
        </nav>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 border-b border-border bg-bg/85 backdrop-blur-md px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 md:hidden min-w-0">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-accent text-white">
              <Bookmark className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <nav className="flex items-center gap-2 text-[13px] sm:text-[14px]">
              <NavLink
                to="/recruiter/tests"
                className={({ isActive }) =>
                  isActive ? 'font-semibold text-text' : 'text-text-2'
                }
              >
                Tests
              </NavLink>
              <NavLink
                to="/recruiter/attempts"
                className={({ isActive }) =>
                  isActive ? 'font-semibold text-text' : 'text-text-2'
                }
              >
                Attempts
              </NavLink>
            </nav>
          </div>

          <div className="hidden md:block text-[13px] font-medium text-text-3">
            Recruiter Workspace
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <StatePill />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="flex h-8 w-8 items-center justify-center rounded-control border border-border bg-surface text-text-2 hover:text-text cursor-pointer"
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
                  aria-label="Recruiter account menu"
                  className="flex h-8 w-8 items-center justify-center rounded-pill border border-border bg-surface text-[12px] font-semibold text-text cursor-pointer"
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
        </header>

        <main id="main-content" className="flex-1 p-3.5 sm:p-6 max-w-[1200px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

function SidebarLink({
  to,
  icon,
  label,
  collapsed,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  collapsed: boolean;
}) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-2.5 rounded-control px-2.5 py-2 text-[14px] font-medium transition-colors',
          isActive
            ? 'bg-accent-soft text-accent'
            : 'text-text-2 hover:bg-surface-2 hover:text-text',
          collapsed && 'justify-center px-0'
        )
      }
      title={collapsed ? label : undefined}
    >
      {icon}
      {!collapsed && <span className="truncate">{label}</span>}
    </NavLink>
  );
}
