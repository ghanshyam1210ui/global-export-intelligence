import React, { useEffect, useState } from 'react';
import { Globe2, History, Search, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface DiscoveryResult {
  providerUsed: string;
  duplicatesCount: number;
  errorMessage: string | null;
  buyers: Array<{
    id: string;
    companyName: string;
    country: string;
    website: string | null;
    businessEmail: string | null;
    publicPhone: string | null;
    sourceUrl: string | null;
  }>;
}

interface SearchHistoryItem {
  id: string;
  productName: string;
  targetCountry: string;
  targetCity: string | null;
  buyerType: string | null;
  provider: string;
  status: string;
  resultsCount: number;
  duplicatesCount: number;
  durationMs: number | null;
  createdAt: string;
}

interface ExtractedMeta {
  url: string;
  title: string | null;
  description: string | null;
  emails: string[];
  phones: string[];
  linkedinUrl: string | null;
  httpStatus: number | null;
  error?: string;
}

export function DiscoveryPage({ mode = 'discovery' }: { mode?: 'discovery' | 'extraction' | 'history' }) {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const [productName, setProductName] = useState('');
  const [productCategory, setProductCategory] = useState('');
  const [targetCountry, setTargetCountry] = useState('');
  const [targetCity, setTargetCity] = useState('');
  const [buyerType, setBuyerType] = useState('IMPORTER');
  const [industry, setIndustry] = useState('');
  const [keywords, setKeywords] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<DiscoveryResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [extractUrl, setExtractUrl] = useState('');
  const [extracted, setExtracted] = useState<ExtractedMeta | null>(null);
  const [history, setHistory] = useState<SearchHistoryItem[]>([]);

  const loadHistory = async () => {
    try {
      const items = await apiRequest<SearchHistoryItem[]>('/discovery/history');
      setHistory(items);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  const handleDiscovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const data = await apiRequest<DiscoveryResult>('/discovery/search', {
        method: 'POST',
        body: JSON.stringify({
          productName,
          productCategory: productCategory || undefined,
          targetCountry,
          targetCity: targetCity || undefined,
          buyerType,
          industry: industry || undefined,
          keywords: keywords
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        }),
      });
      setResult(data);
      void loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery failed');
    } finally {
      setLoading(false);
    }
  };

  const handleExtract = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setExtracted(null);
    try {
      const data = await apiRequest<ExtractedMeta>('/discovery/extract', {
        method: 'POST',
        body: JSON.stringify({ url: extractUrl }),
      });
      setExtracted(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Extraction failed');
    } finally {
      setLoading(false);
    }
  };

  if (mode === 'extraction') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Website Data Extraction</h1>
          <p className="text-sm text-slate-500">Extract publicly available company metadata, emails, phone numbers, and LinkedIn links from an official website.</p>
        </div>

        {canWrite && <form onSubmit={handleExtract} className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row">
          <input
            type="url"
            required
            value={extractUrl}
            onChange={(e) => setExtractUrl(e.target.value)}
            placeholder="https://company-website.com"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Globe2 className="h-4 w-4" />
            {loading ? 'Extracting...' : 'Extract Metadata'}
          </button>
        </form>}

        {error && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

        {extracted && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 text-sm">
            <div><span className="font-semibold">Title:</span> {extracted.title || 'N/A'}</div>
            <div><span className="font-semibold">HTTP Status:</span> {extracted.httpStatus ?? 'Unreachable'}</div>
            <div><span className="font-semibold">Description:</span> {extracted.description || 'N/A'}</div>
            <div><span className="font-semibold">Public Emails:</span> {extracted.emails.length ? extracted.emails.join(', ') : 'None found'}</div>
            <div><span className="font-semibold">Public Phones:</span> {extracted.phones.length ? extracted.phones.join(', ') : 'None found'}</div>
            <div><span className="font-semibold">LinkedIn:</span> {extracted.linkedinUrl || 'None found'}</div>
            {extracted.error && <div className="text-rose-600">Error: {extracted.error}</div>}
          </div>
        )}
      </div>
    );
  }

  if (mode === 'history') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Discovery Search History</h1>
          <p className="text-sm text-slate-500">Your discovery search history, visible only in your workspace.</p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Target Market</th>
                <th className="px-4 py-3">Buyer Type</th>
                <th className="px-4 py-3">Provider</th>
                <th className="px-4 py-3">Results</th>
                <th className="px-4 py-3">Duplicates</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    <History className="mx-auto mb-2 h-6 w-6" />
                    No discovery searches yet.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">{h.productName}</td>
                    <td className="px-4 py-3">{h.targetCountry}{h.targetCity ? `, ${h.targetCity}` : ''}</td>
                    <td className="px-4 py-3 text-xs">{h.buyerType || 'ALL'}</td>
                    <td className="px-4 py-3 text-xs font-mono">{h.provider}</td>
                    <td className="px-4 py-3 font-semibold text-blue-700">{h.resultsCount}</td>
                    <td className="px-4 py-3 text-slate-500">{h.duplicatesCount}</td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold">{h.status}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{new Date(h.createdAt).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">International Buyer Discovery</h1>
        <p className="text-sm text-slate-500">Discover genuine importers, wholesalers, and distributors using configured web discovery providers with automatic deduplication.</p>
      </div>

      {canWrite && <form onSubmit={handleDiscovery} className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-6 md:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Product Name *</label>
          <input
            type="text"
            required
            value={productName}
            onChange={(e) => setProductName(e.target.value)}
            placeholder="e.g., Organic Turmeric Powder"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Product Category</label>
          <input
            type="text"
            value={productCategory}
            onChange={(e) => setProductCategory(e.target.value)}
            placeholder="e.g., Spices & Herbs"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Target Country *</label>
          <input
            type="text"
            required
            value={targetCountry}
            onChange={(e) => setTargetCountry(e.target.value)}
            placeholder="e.g., United States, Germany, UAE"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Target City</label>
          <input
            type="text"
            value={targetCity}
            onChange={(e) => setTargetCity(e.target.value)}
            placeholder="e.g., Chicago, Hamburg, Dubai"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Buyer Type</label>
          <select
            value={buyerType}
            onChange={(e) => setBuyerType(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="IMPORTER">Importer</option>
            <option value="WHOLESALER">Wholesaler</option>
            <option value="DISTRIBUTOR">Distributor</option>
            <option value="RETAILER">Retailer</option>
            <option value="MANUFACTURER">Manufacturer</option>
            <option value="TRADING_COMPANY">Trading Company</option>
            <option value="PROCUREMENT_COMPANY">Procurement Company</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Industry</label>
          <input
            type="text"
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
            placeholder="e.g., Food & Beverage"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-slate-700">Keywords (comma-separated)</label>
          <input
            type="text"
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            placeholder="bulk supplier, B2B, wholesale distributor"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Search className="h-4 w-4" />
            {loading ? 'Discovering Buyers...' : 'Run Discovery'}
          </button>
        </div>
      </form>}

      {error && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

      {result && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Sparkles className="h-4 w-4 text-blue-600" />
              Discovered {result.buyers.length} new buyers via <span className="font-mono">{result.providerUsed}</span>
            </div>
            <span className="text-xs text-slate-500">{result.duplicatesCount} duplicates skipped</span>
          </div>
          {result.errorMessage && <div className="rounded bg-amber-50 p-2 text-xs text-amber-800">{result.errorMessage}</div>}
          <div className="divide-y divide-slate-100">
            {result.buyers.map((b) => (
              <div key={b.id} className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center">
                <div>
                  <div className="font-semibold text-slate-900">{b.companyName}</div>
                  <div className="text-xs text-slate-500">
                    {b.country} • {b.businessEmail || 'No public email'} • {b.publicPhone || 'No public phone'}
                  </div>
                </div>
                {b.website && (
                  <a href={b.website} target="_blank" rel="noreferrer" className="text-xs font-medium text-blue-600 hover:underline">
                    {b.website}
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
