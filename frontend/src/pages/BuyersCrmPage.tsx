import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Plus, Sparkles, Star, Trash2, Upload, X } from 'lucide-react';
import { apiRequest, downloadFile } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface Buyer {
  id: string;
  companyName: string;
  website: string | null;
  country: string;
  city: string | null;
  industry: string | null;
  buyerType: string;
  productsHandled: string[];
  businessEmail: string | null;
  publicPhone: string | null;
  contactPerson: string | null;
  verificationStatus: string;
  verificationNotes: string | null;
  aiScore: number | null;
  aiCategory: string | null;
  rawExtractedData?: { emailSource?: string; phoneSource?: string; evidenceProvenance?: { requestedCity?: string }; classification?: { reviewStatus?: string; evidence?: string } } | null;
  crm?: { id: string } | null;
  isFavorite: boolean;
  tags: string[];
  segment: string | null;
  sourceUrl: string | null;
}

interface BuyerDetail extends Buyer {
  notes: Array<{ id: string; content: string; createdAt: string; user?: { fullName: string } }>;
  activities: Array<{ id: string; action: string; description: string; createdAt: string }>;
  aiAnalyses: Array<{
    id: string;
    overallScore: number;
    scoreBand: string;
    buyerSummary: string;
    businessProfile: string;
    compatibilityAnalysis: string;
    recommendedNextAction: string;
    verifiedFacts: string[];
    publiclyDiscoveredInfo: string[];
    aiGeneratedAnalysis: string[];
    unverifiedInfo: string[];
    missingInformation: string[];
    createdAt: string;
  }>;
}

interface PublicContacts {
  emails: string[];
  phones: string[];
  emailSource?: string;
  phoneSource?: string;
  httpStatus: number | null;
}

function SourceLink({ url, label }: { url?: string | null; label: string }) {
  return url && /^https?:\/\//i.test(url) ? <a href={url} rel="noreferrer" target="_blank" className="ml-1 text-blue-700 underline">{label}</a> : null;
}

function ContactLookup({ website }: { website: string }) {
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<PublicContacts | null>(null);
  const [error, setError] = useState(false);
  async function check() {
    setLoading(true);
    setError(false);
    setInfo(null);
    try {
      const data = await apiRequest<PublicContacts>('/discovery/extract', { method: 'POST', body: JSON.stringify({ url: website }) });
      if (!data.httpStatus || data.httpStatus >= 400) setError(true);
      else setInfo(data);
    } catch { setError(true); } finally { setLoading(false); }
  }
  return <section className="space-y-2 text-xs">
    <button type="button" disabled={loading} onClick={() => void check()} className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 font-semibold text-blue-800">
      {loading ? 'Checking website…' : 'Check public contacts'}
    </button>
    {error && <p role="alert">The company site could not be read. <SourceLink url={website} label="Open website" /></p>}
    {info && <div role="status" className="space-y-1 break-words rounded-lg bg-blue-50 p-3">
      <p className="font-medium">Website lookup · review before use · no saved changes</p>
      <p>{info.emails.join(', ') || 'No public email found'}<SourceLink url={info.emailSource} label="Email source" /></p>
      <p>{info.phones.join(', ') || 'No public phone found'}<SourceLink url={info.phoneSource} label="Phone source" /></p>
    </div>}
  </section>;
}

export function BuyersCrmPage({ mode = 'crm' }: { mode?: 'crm' | 'verification' | 'ai' }) {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const isAdmin = user?.role === 'ADMIN';
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [countryFilter, setCountryFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedBuyer, setSelectedBuyer] = useState<BuyerDetail | null>(null);
  const [newNote, setNewNote] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [form, setForm] = useState({ companyName: '', country: '', website: '', businessEmail: '', industry: '', buyerType: 'IMPORTER' });
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(true);
  const requestId = useRef(0);
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const loadBuyers = async () => {
    const id = ++requestId.current;
    setBusy(true);
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (search) params.set('search', search);
    if (countryFilter) params.set('country', countryFilter);
    if (mode === 'verification') params.set('verificationStatus', 'PENDING');
    if (mode === 'ai') params.set('sortBy', 'aiScore');
    try {
      const res = await apiRequest<{ items: Buyer[]; pagination: { total: number } }>(`/buyers?${params.toString()}`);
      if (id !== requestId.current) return;
      setTotal(res.pagination.total);
      setBuyers(res.items);
      if (!res.items.length && page > 1) setPage(Math.max(1, Math.ceil(res.pagination.total / pageSize)));
    } catch (err) {
      if (id !== requestId.current) return;
      setBuyers([]);
      setTotal(0);
      setErrorMsg(err instanceof Error ? err.message : 'Could not load records.');
    } finally {
      if (id === requestId.current) setBusy(false);
    }
  };

  useEffect(() => {
    setSelectedIds([]);
    setErrorMsg(null);
    setBusy(true);
    const timer = window.setTimeout(() => void loadBuyers(), 150);
    return () => {
      requestId.current++;
      window.clearTimeout(timer);
    };
  }, [mode, search, countryFilter, page]);

  const openDetail = async (id: string) => {
    try {
      const detail = await apiRequest<BuyerDetail>(`/buyers/${id}`);
      setSelectedBuyer(detail);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const handleAddBuyer = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await apiRequest('/buyers', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setShowAddModal(false);
      setForm({ companyName: '', country: '', website: '', businessEmail: '', industry: '', buyerType: 'IMPORTER' });
      setStatusMsg('Buyer added to CRM.');
      void loadBuyers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add buyer');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      if (!window.confirm('Remove this buyer from your CRM?')) return;
      await apiRequest(`/buyers/${id}`, { method: 'DELETE' });
      if (selectedBuyer?.id === id) setSelectedBuyer(null);
      setSelectedIds([]);
      void loadBuyers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const handleVerify = async (id: string) => {
    setErrorMsg(null);
    try {
      await apiRequest(`/buyers/${id}/verify`, { method: 'POST' });
      setStatusMsg('Verification completed.');
      void loadBuyers();
      if (selectedBuyer?.id === id) void openDetail(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed');
    }
  };

  const handleAnalyzeAI = async (id: string) => {
    setErrorMsg(null);
    try {
      await apiRequest(`/buyers/${id}/analyze`, { method: 'POST', body: JSON.stringify({}) });
      setStatusMsg('Gemini AI analysis saved.');
      void loadBuyers();
      if (selectedBuyer?.id === id) void openDetail(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI analysis failed');
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const file = e.target.files?.[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRequest<{ imported: number; duplicates: number; skipped: number }>('/buyers/import/csv', {
        method: 'POST',
        body: fd,
      });
      setStatusMsg(`Imported ${res.imported} buyers (${res.duplicates} duplicates, ${res.skipped} incomplete rows).`);
      void loadBuyers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    try {
      e.preventDefault();
      if (!selectedBuyer || !newNote.trim()) return;
      await apiRequest(`/buyers/${selectedBuyer.id}/notes`, {
        method: 'POST',
        body: JSON.stringify({ content: newNote }),
      });
      setNewNote('');
      void openDetail(selectedBuyer.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const toggleFavorite = async (buyer: Buyer) => {
    try {
      await apiRequest(`/buyers/${buyer.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isFavorite: !buyer.isFavorite }),
      });
      void loadBuyers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const handleBulkAction = async (action: string) => {
    try {
      if (selectedIds.length === 0) return;
      if (action === 'DELETE' && !window.confirm('Remove selected records from your CRM?')) return;
      const result = await apiRequest<{ affected: number }>('/buyers/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds, action }),
      });
      setStatusMsg(`${result.affected} CRM records updated.`);
      setSelectedIds([]);
      void loadBuyers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  const title =
    mode === 'verification'
      ? 'Buyer Verification Queue'
      : mode === 'ai'
        ? 'AI Buyer Intelligence & Scoring'
        : 'Buyer CRM Database';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-500">{total} total records in PostgreSQL</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWrite && <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <Upload className="h-3.5 w-3.5" />
            Import CSV
            <input type="file" accept=".csv" className="hidden" onChange={handleCsvUpload} />
          </label>}
          {canWrite && <button
            onClick={() => void downloadFile('/buyers/export/csv', 'gei_buyers.csv').catch(err => setErrorMsg(err.message))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>}
          {canWrite && <button
            onClick={() => { setErrorMsg(null); setShowAddModal(true); }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Buyer
          </button>}
        </div>
      </div>

      {statusMsg && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{statusMsg}</div>}
      {!showAddModal && !selectedBuyer && errorMsg && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{errorMsg}</div>}

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => { setPage(1); setSearch(e.target.value); }}
          placeholder="Search company, email, contact..."
          className="w-64 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />
        <input
          type="text"
          value={countryFilter}
          onChange={(e) => { setPage(1); setCountryFilter(e.target.value); }}
          placeholder="Filter by country..."
          className="w-48 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />
        {canWrite && selectedIds.length > 0 && (
          <div className="flex items-center gap-2">
            {isAdmin && <button onClick={() => void handleBulkAction('VERIFY')} className="rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white">
              Verify Selected ({selectedIds.length})
            </button>}
            <button onClick={() => void handleBulkAction('DELETE')} className="rounded bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white">
              Remove from CRM
            </button>
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
            <tr>
              <th className="px-3 py-3">
                {canWrite && <input
                  type="checkbox"
                  checked={buyers.length > 0 && selectedIds.length === buyers.length}
                  onChange={(e) => setSelectedIds(e.target.checked ? buyers.map((b) => b.id) : [])}
                />}
              </th>
              <th className="px-3 py-3">Company</th>
              <th className="px-3 py-3">Country</th>
              <th className="px-3 py-3">Type</th>
              <th className="px-3 py-3">Email</th>
              <th className="px-3 py-3">Verification</th>
              <th className="px-3 py-3">AI Score</th>
              <th className="px-3 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {buyers.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  {busy ? 'Loading buyers…' : 'No matching buyer records found.'}
                </td>
              </tr>
            ) : (
              buyers.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50">
                  <td className="px-3 py-3">
                    {canWrite && <input
                      type="checkbox"
                      checked={selectedIds.includes(b.id)}
                      onChange={(e) =>
                        setSelectedIds((prev) => (e.target.checked ? [...prev, b.id] : prev.filter((id) => id !== b.id)))
                      }
                    />}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      {canWrite && <button onClick={() => void toggleFavorite(b)} className="text-amber-500">
                        <Star className={`h-4 w-4 ${b.isFavorite ? 'fill-amber-400' : 'text-slate-300'}`} />
                      </button>}
                      <button onClick={() => void openDetail(b.id)} className="font-semibold text-blue-700 hover:underline text-left">
                        {b.companyName}
                      </button>
                    </div>
                  </td>
                  <td className="px-3 py-3">{b.country}</td>
                  <td className="px-3 py-3 text-xs">{b.buyerType}</td>
                  <td className="px-3 py-3 text-xs">{b.businessEmail || '—'}</td>
                  <td className="px-3 py-3">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold">{b.verificationStatus}</span>
                    {b.rawExtractedData?.classification?.reviewStatus === 'POTENTIAL_BUYER_REVIEW' &&
                      <div className="mt-1 text-xs text-amber-800">Prospect for review</div>}
                  </td>
                  <td className="px-3 py-3 font-semibold">{b.aiScore !== null ? `${b.aiScore}/100` : '—'}</td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      {isAdmin && <button onClick={() => void handleVerify(b.id)} title="Verify shared buyer" className="text-emerald-600 hover:text-emerald-800">
                        <CheckCircle2 className="h-4 w-4" />
                      </button>}
                      {canWrite && <button onClick={() => void handleAnalyzeAI(b.id)} title="Gemini AI Score" className="text-violet-600 hover:text-violet-800">
                        <Sparkles className="h-4 w-4" />
                      </button>}
                      {canWrite && b.crm && <button onClick={() => void handleDelete(b.id)} title="Remove from my CRM" className="text-rose-600 hover:text-rose-800">
                        <Trash2 className="h-4 w-4" />
                      </button>}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {pages > 1 && <div className="flex items-center justify-between text-sm">
        <button disabled={busy || page === 1} onClick={() => setPage(page - 1)} className="rounded border bg-white px-3 py-2 disabled:opacity-40">Previous</button>
        <span aria-live="polite">Page {page} of {pages}</span>
        <button disabled={busy || page >= pages} onClick={() => setPage(page + 1)} className="rounded border bg-white px-3 py-2 disabled:opacity-40">Next</button>
      </div>}

      {showAddModal && canWrite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleAddBuyer} className="w-full max-w-md space-y-3 rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Add Buyer to CRM</h2>
              <button type="button" onClick={() => setShowAddModal(false)}><X className="h-5 w-5" /></button>
            </div>
            {errorMsg && <div role="alert" className="text-sm text-rose-700">{errorMsg}</div>}
            <input required placeholder="Company Name *" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} className="w-full rounded-lg border px-3 py-2 text-sm" />
            <input required placeholder="Country *" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="w-full rounded-lg border px-3 py-2 text-sm" />
            <input placeholder="Website URL" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className="w-full rounded-lg border px-3 py-2 text-sm" />
            <input placeholder="Business Email" value={form.businessEmail} onChange={(e) => setForm({ ...form, businessEmail: e.target.value })} className="w-full rounded-lg border px-3 py-2 text-sm" />
            <input placeholder="Industry" value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} className="w-full rounded-lg border px-3 py-2 text-sm" />
            <select value={form.buyerType} onChange={(e) => setForm({ ...form, buyerType: e.target.value })} className="w-full rounded-lg border px-3 py-2 text-sm">
              <option value="IMPORTER">Importer</option>
              <option value="WHOLESALER">Wholesaler</option>
              <option value="DISTRIBUTOR">Distributor</option>
              <option value="TRADING_COMPANY">Trading Company</option>
            </select>
            <button type="submit" className="w-full rounded-lg bg-blue-600 py-2 text-sm font-semibold text-white">Save Buyer</button>
          </form>
        </div>
      )}

      {selectedBuyer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
          <div className="h-full w-full max-w-xl overflow-y-auto bg-white p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-xl font-bold text-slate-900">{selectedBuyer.companyName}</h2>
                <p className="text-xs text-slate-500">{selectedBuyer.city ? selectedBuyer.city + ', ' : ''}{selectedBuyer.country} • {selectedBuyer.buyerType}</p>
              </div>
              <button onClick={() => setSelectedBuyer(null)}><X className="h-5 w-5" /></button>
            </div>

            {errorMsg && <div role="alert" className="text-sm text-rose-700">{errorMsg}</div>}
            <div className="flex gap-2">
              {isAdmin && <button onClick={() => void handleVerify(selectedBuyer.id)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white">
                Run Verification
              </button>}
              {canWrite && <button onClick={() => void handleAnalyzeAI(selectedBuyer.id)} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white">
                Run Gemini AI Analysis
              </button>}
            </div>

            <div className="rounded-lg bg-slate-50 p-4 text-xs space-y-1.5">
              {!selectedBuyer.city && selectedBuyer.rawExtractedData?.evidenceProvenance?.requestedCity && <p className="text-amber-800">Country-wide match · {selectedBuyer.rawExtractedData.evidenceProvenance.requestedCity} location unconfirmed</p>}
              <div><strong>Email</strong> {selectedBuyer.businessEmail || 'N/A'} <SourceLink url={selectedBuyer.rawExtractedData?.emailSource} label="Source" /></div>
              <div><strong>Phone</strong> {selectedBuyer.publicPhone || 'N/A'} <SourceLink url={selectedBuyer.rawExtractedData?.phoneSource} label="Source" /></div>
              <div><strong>Website:</strong> {selectedBuyer.website || 'N/A'}</div>
              <div><strong>Verification:</strong> {selectedBuyer.verificationStatus} {selectedBuyer.verificationNotes ? `(${selectedBuyer.verificationNotes})` : ''}</div>
              {selectedBuyer.rawExtractedData?.classification?.evidence && (
                <div><strong>Discovery assessment</strong> {selectedBuyer.rawExtractedData.classification.evidence}</div>
              )}
              <div><strong>Source URL:</strong> {selectedBuyer.sourceUrl || 'Manual/CSV'}</div>
            </div>

            {canWrite && selectedBuyer.website && <ContactLookup key={selectedBuyer.id} website={selectedBuyer.website} />}
            {selectedBuyer.aiAnalyses[0] && (
              <div className="rounded-lg border border-violet-200 bg-violet-50/50 p-4 space-y-2 text-xs">
                <div className="font-bold text-violet-900">
                  AI Score: {selectedBuyer.aiAnalyses[0].overallScore}/100 ({selectedBuyer.aiAnalyses[0].scoreBand})
                </div>
                <p className="text-slate-700">{selectedBuyer.aiAnalyses[0].buyerSummary}</p>
                <div><strong>Recommended Next Action:</strong> {selectedBuyer.aiAnalyses[0].recommendedNextAction}</div>
                <div><strong>Verified Facts:</strong> {selectedBuyer.aiAnalyses[0].verifiedFacts.join('; ') || 'None'}</div>
                <div><strong>Unverified Info:</strong> {selectedBuyer.aiAnalyses[0].unverifiedInfo.join('; ') || 'None'}</div>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-sm font-semibold">CRM Notes</h3>
              {canWrite && <form onSubmit={handleAddNote} className="flex gap-2">
                <input value={newNote} onChange={(e) => setNewNote(e.target.value)} placeholder="Add follow-up note..." className="flex-1 rounded-lg border px-3 py-1.5 text-sm" />
                <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">Add</button>
              </form>}
              <div className="space-y-2">
                {selectedBuyer.notes.map((n) => (
                  <div key={n.id} className="rounded bg-slate-50 p-2.5 text-xs">
                    <div>{n.content}</div>
                    <div className="mt-1 text-[10px] text-slate-400">{new Date(n.createdAt).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
