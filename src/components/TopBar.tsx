import { Menu, Sun, Moon, LogOut } from 'lucide-react';
import { DISPLAY_COLORS } from '../lib/displayStyles.ts';
import type { EnvironmentMode, NavSection } from '../types/megamanager.ts';

interface TopBarProps {
  activeSection: NavSection;
  userEmail: string;
  userRole: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  envFilter: 'all' | EnvironmentMode;
  onChangeEnvFilter: (env: 'all' | EnvironmentMode) => void;
  onOpenMobileNav: () => void;
  onSignOut: () => void;
}

const SECTION_TITLES: Record<NavSection, string> = {
  accounts: 'Accounts',
  verifications: 'Verification & KYC Management',
  integrations: 'Integration Management',
  emails: 'Email Connections',
  advertisements: 'Advertisements',
  campaigns: 'Campaigns',
  locations: 'US Locations',
  automation: 'Automation Engine',
  tokens: 'Token Management',
  logs: 'Activity Logs',
  reports: 'Reports & Exports',
  backend_db: 'Backend & Database Control',
  settings: 'Settings & Access Control',
};

export function TopBar({
  activeSection,
  userEmail,
  userRole,
  theme,
  onToggleTheme,
  envFilter,
  onChangeEnvFilter,
  onOpenMobileNav,
  onSignOut,
}: TopBarProps) {
  return (
    <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Open navigation menu"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-slate-400 dark:text-slate-500 hidden sm:inline whitespace-nowrap">
            Workspace
          </span>
          <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
          <h1 className="font-display font-semibold text-slate-900 dark:text-slate-100 truncate">
            {SECTION_TITLES[activeSection]}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <div
          className="hidden md:flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg"
          role="group"
          aria-label="Environment scope filter"
        >
          {(
            [
              { id: 'all', label: 'All Data' },
              { id: 'demo_sandbox', label: 'Demo Sandbox' },
              { id: 'production', label: 'Production' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeEnvFilter(opt.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                envFilter === opt.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 border-l border-slate-200 dark:border-slate-800 pl-3">
          <span className={`truncate max-w-[160px] ${DISPLAY_COLORS.email}`}>
            {userEmail}
          </span>
          <span aria-hidden="true">·</span>
          <span className={DISPLAY_COLORS.action}>{userRole}</span>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </div>
    </header>
  );
}
