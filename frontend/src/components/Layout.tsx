import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Globe2,
  History,
  LayoutDashboard,
  LogOut,
  Mail,
  Plug,
  Search,
  Settings,
  Shield,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';

const navItems = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/discovery', label: 'Buyer Discovery', icon: Search },
  { to: '/extraction', label: 'Data Extraction', icon: Globe2 },
  { to: '/buyers', label: 'Buyer Database', icon: Database },
  { to: '/verification', label: 'Buyer Verification', icon: CheckCircle2 },
  { to: '/ai-intelligence', label: 'AI Intelligence', icon: Sparkles },
  { to: '/search-history', label: 'Search History', icon: History },
  { to: '/automation', label: 'Automation Center', icon: Bot },
  { to: '/campaigns', label: 'Email Campaigns', icon: Mail },
  { to: '/market-intelligence', label: 'Market Intelligence', icon: BarChart3 },
  { to: '/reports', label: 'Reports', icon: FileSpreadsheet },
  { to: '/notifications', label: 'Notifications', icon: Bell },
  { to: '/integrations', label: 'Integrations', icon: Plug },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function Layout() {
  const { user, logout } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    apiRequest<Array<{ isRead: boolean }>>('/notifications')
      .then((list) => setUnreadCount(list.filter((n) => !n.isRead).length))
      .catch(() => {});
  }, []);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-900 text-slate-100">
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white font-bold">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">GLOBAL EXPORT</div>
            <div className="text-[11px] font-medium text-blue-400">INTELLIGENCE (GEI)</div>
          </div>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`
                }
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.to === '/notifications' && unreadCount > 0 && (
                  <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    {unreadCount}
                  </span>
                )}
              </NavLink>
            );
          })}

          {user?.role === 'ADMIN' && (
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                `mt-2 flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-600 text-white'
                    : 'text-amber-300 hover:bg-slate-800 hover:text-amber-200'
                }`
              }
            >
              <Shield className="h-4 w-4 shrink-0" />
              Admin Panel
            </NavLink>
          )}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <div className="mb-3">
            <div className="truncate text-sm font-semibold text-white">{user?.fullName}</div>
            <div className="truncate text-xs text-slate-400">{user?.email}</div>
            <span className="mt-1 inline-block rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-blue-300">
              {user?.role}
            </span>
          </div>
          <button
            onClick={() => void logout()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6 lg:p-8">
        <Outlet />
      </main>
    </div>
  );
}
