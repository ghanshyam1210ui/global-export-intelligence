import React, { useEffect, useState } from 'react';
import { Check, Mail, Plus, Send, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface Campaign {
  id: string;
  userId?: string | null;
  name: string;
  subject: string;
  status: string;
  totalTargets: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  createdAt: string;
}

interface Template {
  id: string;
  name: string;
  subject: string;
  bodyHtml: string;
}

interface BuyerOption {
  id: string;
  companyName: string;
  businessEmail: string | null;
  country: string;
}

export function CampaignsPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [buyers, setBuyers] = useState<BuyerOption[]>([]);
  const [selectedBuyers, setSelectedBuyers] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadAll = async () => {
    const [c, t, b] = await Promise.all([
      apiRequest<Campaign[]>('/campaigns'),
      apiRequest<Template[]>('/campaigns/templates'),
      apiRequest<{ items: BuyerOption[] }>('/buyers?pageSize=100'),
    ]);
    setCampaigns(c);
    setTemplates(t);
    setBuyers(b.items.filter((item) => Boolean(item.businessEmail)));
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const applyTemplate = (t: Template) => {
    setSubject(t.subject);
    setBodyHtml(t.bodyHtml);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await apiRequest('/campaigns', {
        method: 'POST',
        body: JSON.stringify({ name, subject, bodyHtml, buyerIds: selectedBuyers }),
      });
      setShowCreate(false);
      setName('');
      setSelectedBuyers([]);
      setMsg('Campaign created in PENDING_APPROVAL status.');
      void loadAll();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to create campaign');
    }
  };

  const handleApprove = async (id: string) => {
    setErr(null);
    try {
      await apiRequest(`/campaigns/${id}/approve`, { method: 'POST' });
      setMsg('Campaign approved. Ready for its owner to send via connected Gmail.');
      void loadAll();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to approve campaign');
    }
  };

  const handleSend = async (id: string) => {
    setErr(null);
    try {
      await apiRequest(`/campaigns/${id}/send`, { method: 'POST' });
      setMsg('Campaign sending completed.');
      void loadAll();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to send campaign');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Email Outreach Campaigns</h1>
          <p className="text-sm text-slate-500">Approval-gated Gmail OAuth 2.0 outreach with duplicate prevention and suppression checks.</p>
        </div>
        {canWrite && <button
          onClick={() => setShowCreate(!showCreate)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" />
          New Campaign
        </button>}
      </div>

      {msg && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{msg}</div>}
      {err && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{err}</div>}

      {showCreate && (
        <form onSubmit={handleCreate} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap gap-2">
            <span className="text-xs font-semibold text-slate-600">Load Template:</span>
            {templates.map((t) => (
              <button type="button" key={t.id} onClick={() => applyTemplate(t)} className="rounded bg-slate-100 px-2.5 py-1 text-xs font-medium hover:bg-slate-200">
                {t.name}
              </button>
            ))}
          </div>
          <input required placeholder="Campaign Name" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
          <input required placeholder="Email Subject" value={subject} onChange={(e) => setSubject(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" />
          <textarea required rows={5} placeholder="HTML Email Body (supports {{companyName}}, {{contactPerson}}, {{country}})" value={bodyHtml} onChange={(e) => setBodyHtml(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm font-mono" />
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-700">Select Target Buyers ({buyers.length} with email):</div>
            <div className="max-h-40 overflow-y-auto rounded-lg border p-2 space-y-1 text-xs">
              {buyers.length === 0 ? (
                <div className="text-slate-400">No buyers with business emails found.</div>
              ) : (
                buyers.map((b) => (
                  <label key={b.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedBuyers.includes(b.id)}
                      onChange={(e) =>
                        setSelectedBuyers((prev) => (e.target.checked ? [...prev, b.id] : prev.filter((id) => id !== b.id)))
                      }
                    />
                    <span className="font-medium">{b.companyName}</span>
                    <span className="text-slate-500">({b.businessEmail} — {b.country})</span>
                  </label>
                ))
              )}
            </div>
          </div>
          <button type="submit" disabled={selectedBuyers.length === 0} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            Create Campaign (Requires Approval)
          </button>
        </form>
      )}

      <div className="space-y-3">
        {campaigns.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
            <Mail className="mx-auto mb-2 h-6 w-6" />
            No email campaigns created yet.
          </div>
        ) : (
          campaigns.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5">
              <div>
                <div className="font-bold text-slate-900">{c.name}</div>
                <div className="text-xs text-slate-500">{c.subject}</div>
                <div className="mt-1 text-xs text-slate-600">
                  Targets: {c.totalTargets} • Sent: {c.sentCount} • Skipped: {c.skippedCount} • Failed: {c.failedCount}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold">{c.status}</span>
                {(c.status === 'PENDING_APPROVAL' || c.status === 'PAUSED') && user?.role === 'ADMIN' && c.userId !== user.id && (
                  <button onClick={() => void handleApprove(c.id)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white">
                    <Check className="h-3.5 w-3.5" />
                    Approve
                  </button>
                )}
                {c.status === 'APPROVED' && canWrite && c.userId === user?.id && (
                  <button onClick={() => void handleSend(c.id)} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white">
                    <Send className="h-3.5 w-3.5" />
                    Send Now
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        Outreach requires explicit campaign approval and a connected Gmail OAuth 2.0 account in Integrations. Unsubscribed addresses are automatically suppressed.
      </div>
    </div>
  );
}
