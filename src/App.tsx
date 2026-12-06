import React, { useState } from 'react';
import {
  Bot,
  Flame,
  Inbox,
  LayoutDashboard,
  Mail,
  Menu,
  Moon,
  Pause,
  Play,
  Send,
  Settings,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { OutreachProvider, useOutreach } from './context/OutreachContext';
import { DashboardView } from './components/DashboardView';
import { AssistantView } from './components/AssistantView';
import { CampaignsView } from './components/CampaignsView';
import { AccountsView } from './components/AccountsView';
import { InboxView } from './components/InboxView';
import { ContactsView } from './components/ContactsView';
import { SettingsView } from './components/SettingsView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { NavSection } from './types/outreach';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'assistant', label: 'AI Assistant', icon: Bot },
  { id: 'campaigns', label: 'Campaigns', icon: Send },
  { id: 'accounts', label: 'Sender Accounts', icon: Mail },
  { id: 'inbox', label: 'Unified Inbox', icon: Inbox },
  { id: 'contacts', label: 'Contacts', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const VIEW_TITLES: Record<NavSection, string> = {
  dashboard: 'Dashboard',
  assistant: 'AI Command Assistant',
  campaigns: 'Campaigns',
  accounts: 'Sender Accounts',
  inbox: 'Unified Inbox',
  contacts: 'Contacts & Leads',
  settings: 'Settings',
};

function WorkspaceShell() {
  const {
    activeNav,
    setActiveNav,
    theme,
    toggleTheme,
    inboxThreads,
    queueStatus,
    queueJobs,
    countdownSeconds,
    toggleQueuePauseResume,
    toasts,
    dismissToast,
    setSelectedThreadId,
  } = useOutreach();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const unreadCount = inboxThreads.filter((t) => t.unread).length;
  const queuedCount = queueJobs.filter((j) => j.status === 'queued' || j.status === 'sending').length;

  const handleNavClick = (id: NavSection) => {
    setActiveNav(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar (248px) */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[248px] shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <button
            type="button"
            onClick={() => handleNavClick('dashboard')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <Send className="w-3.5 h-3.5" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Dmail
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500"
            aria-label="Close navigation menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full min-h-[44px] lg:min-h-0 flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'inbox' && unreadCount > 0 && (
                  <span className="font-mono tabular-nums text-xs font-semibold text-blue-600 dark:text-blue-400">
                    {unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          {queuedCount > 0 && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {queueStatus === 'running' ? 'Queue Active' : 'Queue Paused'}
                </span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {queuedCount} left
                </span>
              </div>
              <button
                type="button"
                onClick={toggleQueuePauseResume}
                className="w-full py-2 px-2.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium flex items-center justify-center gap-1.5"
              >
                {queueStatus === 'running' ? (
                  <>
                    <Pause className="w-3 h-3" />
                    Pause ({countdownSeconds}s)
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3" />
                    Resume Queue
                  </>
                )}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
          >
            <span>{theme === 'light' ? 'Light Theme' : 'Dark Theme'}</span>
            {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-8 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-50 truncate">
              {VIEW_TITLES[activeNav]}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden sm:block">
              <PWAInstallButton variant="compact" />
            </div>
            {queuedCount > 0 && (
              <button
                type="button"
                onClick={toggleQueuePauseResume}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  queueStatus === 'running'
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                }`}
              >
                {queueStatus === 'running' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {queueStatus === 'running' ? `Pause (${countdownSeconds}s)` : 'Resume Queue'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveNav('campaigns')}
              className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              New Campaign
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {activeNav === 'dashboard' && <DashboardView />}
          {activeNav === 'assistant' && <AssistantView />}
          {activeNav === 'campaigns' && <CampaignsView />}
          {activeNav === 'accounts' && <AccountsView />}
          {activeNav === 'inbox' && <InboxView />}
          {activeNav === 'contacts' && <ContactsView />}
          {activeNav === 'settings' && <SettingsView />}
        </main>
      </div>

      <OfflineIndicator />

      {/* Toast & Hot Buyer Visual Alerts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 w-[340px] max-w-[calc(100vw-2rem)]">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`rounded-xl p-4 shadow-lg border text-xs ${
                toast.tone === 'hot_buyer'
                  ? 'bg-emerald-950 text-emerald-50 border-emerald-700'
                  : toast.tone === 'error'
                    ? 'bg-red-950 text-red-50 border-red-800'
                    : toast.tone === 'warning'
                      ? 'bg-amber-950 text-amber-50 border-amber-800'
                      : 'bg-slate-900 dark:bg-slate-800 text-white border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  {toast.tone === 'hot_buyer' && <Flame className="w-4 h-4 text-emerald-400 shrink-0" />}
                  <span>{toast.title}</span>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="text-white/60 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="mt-1 text-white/85 leading-relaxed">{toast.message}</p>
              {toast.threadId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedThreadId(toast.threadId!);
                    setActiveNav('inbox');
                    dismissToast(toast.id);
                  }}
                  className="mt-2.5 inline-flex items-center gap-1 font-semibold text-emerald-300 hover:underline"
                >
                  Open Hot Buyer Thread →
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <OutreachProvider>
      <WorkspaceShell />
    </OutreachProvider>
  );
}
