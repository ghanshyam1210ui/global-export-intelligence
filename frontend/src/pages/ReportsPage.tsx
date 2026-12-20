import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Trash2 } from 'lucide-react';
import { apiRequest, downloadFile } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface ReportItem {
  id: string;
  title: string;
  reportType: string;
  format: string;
  fileName: string;
  fileSizeBytes: number;
  recordCount: number;
  createdAt: string;
}

const REPORT_TYPES = [
  'BUYER_DISCOVERY',
  'VERIFIED_BUYERS',
  'COUNTRY_WISE',
  'PRODUCT_WISE',
  'AI_INTELLIGENCE',
  'MARKET_INTELLIGENCE',
  'AUTOMATION_EXECUTION',
  'EMAIL_CAMPAIGN',
];

export function ReportsPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const [error, setError] = useState<string | null>(null);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [reportType, setReportType] = useState('BUYER_DISCOVERY');
  const [format, setFormat] = useState('PDF');
  const [title, setTitle] = useState('');
  const [country, setCountry] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    try {
      const data = await apiRequest<ReportItem[]>('/reports');
      setReports(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiRequest('/reports/generate', {
        method: 'POST',
        body: JSON.stringify({
          reportType,
          format,
          title: title || undefined,
          country: country || undefined,
        }),
      });
      setTitle('');
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report generation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      if (!window.confirm('Delete this report and its stored file?')) return;
      await apiRequest(`/reports/${id}`, { method: 'DELETE' });
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed. Please retry.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Report Generation Engine</h1>
        <p className="text-sm text-slate-500">Generate downloadable PDF, Excel (XLSX), and CSV reports directly from live PostgreSQL records.</p>
      </div>

      {error && <div role="alert" className="text-sm text-rose-700">{error}</div>}
      {canWrite && <form onSubmit={handleGenerate} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 md:grid-cols-5">
        <select value={reportType} onChange={(e) => setReportType(e.target.value)} className="rounded-lg border px-3 py-2 text-sm">
          {REPORT_TYPES.map((rt) => (
            <option key={rt} value={rt}>{rt.replace(/_/g, ' ')}</option>
          ))}
        </select>
        <select value={format} onChange={(e) => setFormat(e.target.value)} className="rounded-lg border px-3 py-2 text-sm">
          <option value="PDF">PDF Document</option>
          <option value="XLSX">Excel (.xlsx)</option>
          <option value="CSV">CSV (.csv)</option>
        </select>
        <input placeholder="Custom Title (Optional)" value={title} onChange={(e) => setTitle(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
        <input placeholder="Country Filter (Optional)" value={country} onChange={(e) => setCountry(e.target.value)} className="rounded-lg border px-3 py-2 text-sm" />
        <button type="submit" disabled={loading} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {loading ? 'Generating...' : 'Generate Report'}
        </button>
      </form>}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
            <tr>
              <th className="px-4 py-3">Title</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Format</th>
              <th className="px-4 py-3">Records</th>
              <th className="px-4 py-3">Generated</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {reports.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  <FileSpreadsheet className="mx-auto mb-2 h-6 w-6" />
                  No reports generated yet.
                </td>
              </tr>
            ) : (
              reports.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-medium">{r.title}</td>
                  <td className="px-4 py-3 text-xs">{r.reportType}</td>
                  <td className="px-4 py-3 font-semibold">{r.format}</td>
                  <td className="px-4 py-3">{r.recordCount}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{new Date(r.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-3 flex items-center gap-3">
                    <button onClick={() => void downloadFile(`/reports/${r.id}/download`, r.fileName).catch(err => setError(err.message))} className="inline-flex items-center gap-1 text-blue-600 hover:underline text-xs font-semibold">
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </button>
                    {canWrite && <button onClick={() => void handleDelete(r.id)} className="text-rose-600 hover:text-rose-800">
                      <Trash2 className="h-4 w-4" />
                    </button>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
