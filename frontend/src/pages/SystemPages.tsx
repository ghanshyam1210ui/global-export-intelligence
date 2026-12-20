import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, Plug, RefreshCw, Shield } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export function NotificationsPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const [items, setItems] = useState<NotificationItem[]>([]);

  const load = async () => {
    const data = await apiRequest<NotificationItem[]>('/notifications');
    setItems(data);
  };

  useEffect(() => {
    void load();
  }, []);

  const markRead = async (id: string) => {
    await apiRequest(`/notifications/${id}/read`, { method: 'POST' });
    void load();
  };

  const markAllRead = async () => {
    await apiRequest('/notifications/read-all', { method: 'POST' });
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Notifications</h1>
          <p className="text-sm text-slate-500">Alerts for buyer discovery, verification, automation runs, reports, and campaigns.</p>
        </div>
        {canWrite && <button onClick={() => void markAllRead()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
          <CheckCheck className="h-4 w-4" />
          Mark All Read
        </button>}
      </div>

      <div className="space-y-2">
        {items.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
            <Bell className="mx-auto mb-2 h-6 w-6" />
            No notifications yet.
          </div>
        ) : (
          items.map((n) => (
            <div key={n.id} className={`flex items-start justify-between rounded-xl border p-4 ${n.isRead ? 'border-slate-200 bg-white' : 'border-blue-200 bg-blue-50/50'}`}>
              <div>
                <div className="text-sm font-semibold text-slate-900">{n.title}</div>
                <div className="text-xs text-slate-600">{n.message}</div>
                <div className="mt-1 text-[11px] text-slate-400">{new Date(n.createdAt).toLocaleString()}</div>
              </div>
              {!n.isRead && canWrite && (
                <button onClick={() => void markRead(n.id)} className="text-xs font-semibold text-blue-600 hover:underline">
                  Mark Read
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

interface IntegrationItem {
  providerKey: string;
  displayName: string;
  category: string;
  isConfigured: boolean;
  isConnected: boolean;
  lastTestedAt: string | null;
  lastError: string | null;
  gmailAccount?: { emailAddress: string; isConnected: boolean } | null;
}

export function IntegrationsPage() {
  const { user } = useAuth();
  const canManageGmail = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const canTestPlatform = user?.role === 'ADMIN';
  const [items, setItems] = useState<IntegrationItem[]>([]);
  const [gmailVerified, setGmailVerified] = useState<boolean | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);

  const load = async () => {
    try {
      setItems(await apiRequest<IntegrationItem[]>('/integrations'));
    } catch { setTestResult('Integrations could not be loaded. Refresh the page to retry.'); }
  };

  useEffect(() => {
    void load();
  }, []);

  const testConnection = async (providerKey: string) => {
    setChecking(providerKey);
    setTestResult(null);
    try {
      const res = await apiRequest<{ providerKey: string; ok: boolean; message: string }>(`/integrations/${providerKey}/test`, {
        method: 'POST',
      });
      if (providerKey === 'gmail_oauth') setGmailVerified(res.ok);
      setTestResult(res.message);
      void load();
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : 'Request failed. Please retry.');
    } finally { setChecking(null); }
  };

  const connectGmail = async () => {
    try {
      const res = await apiRequest<{ url: string }>('/integrations/gmail/auth-url');
      window.location.href = res.url;
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const disconnectGmail = async () => {
    try {
      await apiRequest('/integrations/gmail/disconnect', { method: 'POST' });
      setGmailVerified(null);
      setTestResult('Gmail disconnected.');
      void load();
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">External Integrations</h1>
        <p className="text-sm text-slate-500">Manage and test connections for Gemini AI, Gmail OAuth 2.0, PostgreSQL, Redis, and discovery providers.</p>
      </div>

      {testResult && <div role="status" className="rounded-lg bg-slate-100 p-3 text-sm text-slate-800">{testResult}</div>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {items.map((item) => (
          <div key={item.providerKey} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  <Plug className="h-4 w-4 text-blue-600" />
                  {item.displayName}
                </div>
                <div className="text-xs text-slate-500">{item.category}</div>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                <span className={`rounded-full px-2 py-0.5 ${item.isConfigured ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500'}`}>
                  {item.isConfigured ? 'Configured' : 'Not Configured'}
                </span>
                {item.providerKey === 'gmail_oauth' && item.isConnected ? (
                  <span className={`rounded-full px-2 py-0.5 ${gmailVerified ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                    {gmailVerified === null ? 'Linked · untested' : gmailVerified ? 'Account verified' : 'Check failed'}
                  </span>
                ) : <span className={`rounded-full px-2 py-0.5 ${item.isConnected ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                  {item.isConnected ? 'Connected' : 'Disconnected'}
                </span>}
              </div>
            </div>

            {item.providerKey !== 'gmail_oauth' && (
              <p className="text-xs text-slate-500">{item.lastTestedAt
                ? 'Last check ' + new Date(item.lastTestedAt).toLocaleString()
                : 'No connection check recorded'}</p>
            )}
            {item.gmailAccount?.isConnected && (
              <div className="text-xs text-emerald-700">Linked account · {item.gmailAccount.emailAddress}</div>
            )}
            {item.lastError && <div className="text-xs text-rose-600">{item.lastError}</div>}

            <div className="flex items-center gap-2 pt-1">
              {(item.providerKey === 'gmail_oauth' ? canManageGmail : canTestPlatform) && <button disabled={checking !== null} onClick={() => void testConnection(item.providerKey)} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50">
                <RefreshCw className="h-3.5 w-3.5" />
                {checking === item.providerKey ? 'Checking…' : 'Test Connection'}
              </button>}
              {canManageGmail && item.providerKey === 'gmail_oauth' && item.isConfigured && (
                item.gmailAccount?.isConnected ? (
                  <button onClick={() => void disconnectGmail()} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white">
                    Disconnect Gmail
                  </button>
                ) : (
                  <button onClick={() => void connectGmail()} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white">
                    Connect Gmail OAuth
                  </button>
                )
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function RecoveryCodePanel() {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<{ code: string; expiresAt: string } | null>(null);
  const [error, setError] = useState('');

  async function generate(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const saved = await apiRequest<{ code: string; expiresAt: string }>('/auth/recovery-code', {
        method: 'POST', body: JSON.stringify({ currentPassword: password }),
      });
      setRecovery(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare a recovery code.');
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm">
    <h2 className="font-bold text-slate-900">Offline recovery code</h2>
    <p className="text-xs text-slate-600">Use this once under Forgot password if you lose access. Generating a new code replaces the old one. Changing your password invalidates it.</p>
    {recovery ? <div className="space-y-2">
      <p>Save this privately in your password manager. It will not be shown again. Valid until {new Date(recovery.expiresAt).toLocaleDateString()}.</p>
      <code className="block select-all break-all rounded bg-slate-100 p-3">{recovery.code}</code>
      <button onClick={() => setRecovery(null)} className="font-medium text-blue-700">I saved it, hide code</button>
    </div> : <form onSubmit={generate} className="space-y-3">
      <input aria-label="Confirm current password for recovery" placeholder="Confirm current password" autoComplete="current-password" required type="password"
        value={password} onChange={e => setPassword(e.target.value)} className="w-full rounded-lg border px-3 py-2" />
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">{busy ? 'Preparing…' : 'Generate recovery code'}</button>
    </form>}
  </section>;
}

export function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [companyName, setCompanyName] = useState(user?.companyName || '');
  const [passwordRevision, setPasswordRevision] = useState(0);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [sessions, setSessions] = useState<Array<{ id: string; userAgent: string | null; ipAddress: string | null; isCurrent: boolean; createdAt: string }>>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadSessions = async () => {
    const s = await apiRequest<typeof sessions>('/auth/sessions');
    setSessions(s);
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, companyName: companyName || null }),
      });
      await refreshUser();
      setMsg('Profile updated.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to update profile');
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setPasswordRevision(n => n + 1);
      setMsg('Password updated successfully.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to update password');
    }
  };

  const revokeSession = async (id: string) => {
    await apiRequest(`/auth/sessions/${id}`, { method: 'DELETE' });
    void loadSessions();
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Account & Session Settings</h1>
        <p className="text-sm text-slate-500">Manage your exporter profile and active JWT sessions.</p>
      </div>

      {msg && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{msg}</div>}
      {err && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{err}</div>}

      <form onSubmit={handleSave} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-bold text-slate-900">Profile Details</h2>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Full Name</label>
          <input value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Company Name</label>
          <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
        </div>
        <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Save Changes</button>
      </form>

      <RecoveryCodePanel key={passwordRevision} />

      <form onSubmit={handlePasswordChange} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-bold text-slate-900">Change Password</h2>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Current Password</label>
          <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">New Password (min 8 characters)</label>
          <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
        </div>
        <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Update Password</button>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Active Sessions</h2>
        {sessions.map((s) => (
          <div key={s.id} className="flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
            <div>
              <div className="font-medium">{s.userAgent || 'Browser Session'} {s.isCurrent && <span className="text-blue-600">(Current)</span>}</div>
              <div className="text-slate-500">IP: {s.ipAddress || 'Unknown'} • {new Date(s.createdAt).toLocaleString()}</div>
            </div>
            {!s.isCurrent && (
              <button onClick={() => void revokeSession(s.id)} className="text-rose-600 hover:underline">Revoke</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminPage() {
  const [users, setUsers] = useState<Array<{ id: string; email: string; fullName: string; role: string; isActive: boolean }>>([]);
  const [system, setSystem] = useState<{
    health: { database: { ok: boolean }; redis: { ok: boolean }; uptimeSeconds: number; memoryMb: number };
    stats: { usersCount: number; buyersCount: number; analysesCount: number; failedRunsCount: number; reportsCount: number };
    auditLogs: Array<{ id: string; action: string; resource: string; createdAt: string; user?: { email: string } }>;
  } | null>(null);

  const load = async () => {
    const [u, s] = await Promise.all([
      apiRequest<typeof users>('/admin/users'),
      apiRequest<NonNullable<typeof system>>('/admin/system'),
    ]);
    setUsers(u);
    setSystem(s);
  };

  useEffect(() => {
    void load();
  }, []);

  const updateRole = async (id: string, role: string) => {
    await apiRequest(`/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Shield className="h-6 w-6 text-amber-600" />
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Admin Panel & System Monitoring</h1>
          <p className="text-sm text-slate-500">Role-based user management, system health, database statistics, and security audit logs.</p>
        </div>
      </div>

      {system && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <div className="rounded-xl border bg-white p-4 text-xs">
            <div className="text-slate-500">PostgreSQL</div>
            <div className="mt-1 text-base font-bold">{system.health.database.ok ? 'Healthy' : 'Down'}</div>
          </div>
          <div className="rounded-xl border bg-white p-4 text-xs">
            <div className="text-slate-500">Redis</div>
            <div className="mt-1 text-base font-bold">{system.health.redis.ok ? 'Connected' : 'Offline'}</div>
          </div>
          <div className="rounded-xl border bg-white p-4 text-xs">
            <div className="text-slate-500">Total Users</div>
            <div className="mt-1 text-base font-bold">{system.stats.usersCount}</div>
          </div>
          <div className="rounded-xl border bg-white p-4 text-xs">
            <div className="text-slate-500">AI Analyses</div>
            <div className="mt-1 text-base font-bold">{system.stats.analysesCount}</div>
          </div>
          <div className="rounded-xl border bg-white p-4 text-xs">
            <div className="text-slate-500">Failed Jobs</div>
            <div className="mt-1 text-base font-bold">{system.stats.failedRunsCount}</div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-bold">User & Role Management</h2>
        <div className="divide-y divide-slate-100 text-sm">
          {users.map((u) => (
            <div key={u.id} className="flex items-center justify-between py-2.5">
              <div>
                <div className="font-medium">{u.fullName}</div>
                <div className="text-xs text-slate-500">{u.email}</div>
              </div>
              <select value={u.role} onChange={(e) => void updateRole(u.id, e.target.value)} className="rounded border px-2 py-1 text-xs">
                <option value="ADMIN">ADMIN</option>
                <option value="MEMBER">MEMBER</option>
                <option value="VIEWER">VIEWER</option>
              </select>
            </div>
          ))}
        </div>
      </div>

      {system && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-bold">Recent Audit Logs</h2>
          <div className="divide-y divide-slate-100 text-xs">
            {system.auditLogs.map((log) => (
              <div key={log.id} className="flex items-center justify-between py-2">
                <span>
                  <strong>{log.action}</strong> on {log.resource} ({log.user?.email || 'system'})
                </span>
                <span className="text-slate-400">{new Date(log.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
