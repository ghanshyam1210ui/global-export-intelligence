import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Bot, CalendarDays, Clock, Database, FileText, Heart, Mail, Search, Sparkles, Users } from 'lucide-react';
import { apiRequest } from '../lib/api';

interface OverviewData {
  global: { verifiedBuyers: number; marketOpportunityCount: number };
  personal: { myCrmBuyers: number; pendingVerification: number; highQualityBuyers: number; unreadNotifications: number; favoriteCount: number; upcomingFollowUps: number };
  metrics: {
    totalBuyers: number;
    verifiedBuyers: number;
    pendingVerification: number;
    highQualityBuyers: number;
    unreadNotifications: number;
  };
  countryDistribution: Array<{ country: string; count: number }>;
  industryDistribution: Array<{ industry: string; count: number }>;
  recentSearches: Array<{ id: string; productName: string; targetCountry: string; resultsCount: number; createdAt: string }>;
  recentAutomationRuns: Array<{
    id: string;
    status: string;
    discoveredCount: number;
    createdAt: string;
    automation: { name: string; productName: string; targetCountry: string };
  }>;
  emailStats: {
    totalCampaigns: number;
    totalSent: number;
    totalFailed: number;
    totalSkipped: number;
  };
  recentReports: Array<{ id: string; title: string; format: string; recordCount: number; createdAt: string }>;
}

export function OverviewPage() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<OverviewData>('/dashboard/overview')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load dashboard'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-sm text-slate-500">Loading real-time dashboard metrics...</div>;
  if (error || !data) return <div className="rounded-lg bg-rose-50 p-4 text-sm text-rose-700">{error || 'Unable to load dashboard'}</div>;

  const kpis = [
    { label: 'Shared Verified Buyers', value: data.global.verifiedBuyers, icon: Database, color: 'text-blue-600 bg-blue-50' },
    { label: 'My CRM Buyers', value: data.personal.myCrmBuyers, icon: Users, color: 'text-indigo-600 bg-indigo-50' },
    { label: 'My Pending Verification', value: data.personal.pendingVerification, icon: Clock, color: 'text-amber-600 bg-amber-50' },
    { label: 'My High-Quality Buyers (75+)', value: data.personal.highQualityBuyers, icon: Sparkles, color: 'text-violet-600 bg-violet-50' },
    { label: 'My Favorites', value: data.personal.favoriteCount, icon: Heart, color: 'text-rose-600 bg-rose-50' },
    { label: 'My Upcoming Follow-ups', value: data.personal.upcomingFollowUps, icon: CalendarDays, color: 'text-cyan-600 bg-cyan-50' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Export Intelligence Overview</h1>
        <p className="text-sm text-slate-500">Live PostgreSQL metrics across buyer discovery, verification, automation, and outreach.</p>
      </div>

      <p className="text-xs text-slate-500">Shared market intelligence: {data.global.marketOpportunityCount} market opportunities. CRM, follow-ups, and activity below are private to your account.</p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{kpi.label}</span>
                <span className={`rounded-lg p-2 ${kpi.color}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-3 text-3xl font-bold text-slate-900">{kpi.value}</div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Country-wise Buyer Distribution</h2>
          {data.countryDistribution.length === 0 ? (
            <div className="flex h-56 items-center justify-center text-sm text-slate-400">No buyers in database yet. Run Buyer Discovery or import CSV.</div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.countryDistribution}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="country" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#2563eb" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Industry-wise Buyer Distribution</h2>
          {data.industryDistribution.length === 0 ? (
            <div className="flex h-56 items-center justify-center text-sm text-slate-400">No industry distribution data yet.</div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.industryDistribution}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="industry" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#0d9488" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Search className="h-4 w-4 text-blue-600" />
            Recent Discovery Searches
          </div>
          {data.recentSearches.length === 0 ? (
            <p className="text-sm text-slate-400">No searches recorded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data.recentSearches.map((s) => (
                <li key={s.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-medium text-slate-800">{s.productName}</div>
                    <div className="text-xs text-slate-500">{s.targetCountry}</div>
                  </div>
                  <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                    {s.resultsCount} buyers
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Bot className="h-4 w-4 text-emerald-600" />
            Automation Activity
          </div>
          {data.recentAutomationRuns.length === 0 ? (
            <p className="text-sm text-slate-400">No automation runs executed yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data.recentAutomationRuns.map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-medium text-slate-800">{r.automation.name}</div>
                    <div className="text-xs text-slate-500">
                      {r.automation.productName} • {r.automation.targetCountry}
                    </div>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                    {r.status} ({r.discoveredCount})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Mail className="h-4 w-4 text-indigo-600" />
            Email Campaign Statistics
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Campaigns</div>
              <div className="text-xl font-bold text-slate-900">{data.emailStats.totalCampaigns}</div>
            </div>
            <div className="rounded-lg bg-emerald-50 p-3">
              <div className="text-xs text-emerald-700">Sent Confirmed</div>
              <div className="text-xl font-bold text-emerald-800">{data.emailStats.totalSent}</div>
            </div>
            <div className="rounded-lg bg-amber-50 p-3">
              <div className="text-xs text-amber-700">Skipped / Suppressed</div>
              <div className="text-xl font-bold text-amber-800">{data.emailStats.totalSkipped}</div>
            </div>
            <div className="rounded-lg bg-rose-50 p-3">
              <div className="text-xs text-rose-700">Failed</div>
              <div className="text-xl font-bold text-rose-800">{data.emailStats.totalFailed}</div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FileText className="h-4 w-4 text-violet-600" />
            Recent Reports
          </div>
          {data.recentReports.length === 0 ? (
            <p className="text-sm text-slate-400">No reports generated yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data.recentReports.map((rep) => (
                <li key={rep.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-medium text-slate-800">{rep.title}</div>
                    <div className="text-xs text-slate-500">{rep.recordCount} records</div>
                  </div>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    {rep.format}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
