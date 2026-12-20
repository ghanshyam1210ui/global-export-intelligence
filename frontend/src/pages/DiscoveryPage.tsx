import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Globe2, History, Search, ShieldAlert, Sparkles, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface BuyerItem {
  city?: string | null;
  rawExtractedData?: { emailSource?: string; phoneSource?: string } | null;
  id: string;
  companyName: string;
  country: string;
  website: string | null;
  businessEmail: string | null;
  publicPhone: string | null;
  sourceUrl: string | null;
  buyerType?: string;
  verificationStatus?: string;
}

interface ClassifiedInfo {
  companyName: string | null;
  officialWebsite: string | null;
  entityType: string;
  buyerSuitability: string;
  confidenceScore: number | null;
  evidence: string;
  publicInfo: string[];
  missingInfo: string[];
  sourceUrl: string;
}

interface QualifiedDiscoveryItem {
  buyer: BuyerItem;
  classification: ClassifiedInfo;
  reviewStatus: 'QUALIFIED_BUYER' | 'POTENTIAL_BUYER_REVIEW';
}

interface ExcludedCandidate {
  title: string;
  companyName: string | null;
  sourceUrl: string;
  officialWebsite: string | null;
  entityType: string;
  buyerSuitability: string;
  confidenceScore: number | null;
  exclusionReason: string;
  evidence: string;
}

interface ClassificationFailure {
  sourceUrl: string;
  title: string;
  error: string;
}

interface DirectoryBuyerLead {
  title: string;
  buyerName: string | null;
  companyName: string | null;
  targetCountry: string;
  location: string | null;
  cityMatch: 'MATCHED' | 'NOT_CONFIRMED' | 'NOT_REQUESTED';
  quantity: string | null;
  requirement: string;
  postedAt: string;
  expiresAt: string | null;
  sourceDirectory: string;
  sourceUrl: string;
}

interface QueryDiagnostic {
  query: string;
  provider: string;
  rawHits: number;
  uniqueDomains: number;
  fetchAttempts: number;
  fetchSuccesses: number;
  fetchFailures: number;
  parseSuccesses: number;
  fetchStatuses: Record<string, number>;
  exclusionReasons: Record<string, number>;
  candidateTypes: Record<string, number>;
  importerEvidenceHits: number;
  countryMismatches: number;
  aiFailures: number;
  duplicateUrls: number;
  duplicateDomains: number;
  qualifiedImportersOrBuyers: number;
  potentialBuyingProspects: number;
  rfqOpportunities: number;
  databaseDuplicates: number;
}

interface DiscoveryDiagnostics {
  provider: string;
  licensedShipmentProvider: {
    provider: string;
    enabled: boolean;
    requested: boolean;
    queried: boolean;
    rawRows: number;
    accepted: number;
    rejectedMissingIdentity: number;
    rejectedNoShipmentEvidence: number;
    rejectedCountry: number;
    rejectedCity: number;
    requestCost: number;
    creditsRemaining: number | null;
    totalCompanies: number;
    errorCode: string | null;
    error: string | null;
  };
  queries: QueryDiagnostic[];
  rawHits: number;
  uniqueSearchUrls: number;
  uniqueCompanyDomains: number;
  fetchedPages: number;
  fetchSuccesses: number;
  fetchFailures: number;
  parseSuccesses: number;
  importerEvidenceHits: number;
  countryMismatches: number;
  classificationFailures: number;
  duplicateSearchUrls: number;
  duplicateDomains: number;
  databaseDuplicates: number;
  final: { qualified: number; potential: number; rfqs: number; excluded: number };
}
interface DiscoveryResult {
  search?: { status: string; buyerType?: string; city?: string; cityOnly?: boolean };
  providerUsed: string;
  duplicatesCount: number;
  errorMessage: string | null;
  buyers: BuyerItem[];
  qualifiedBuyers?: QualifiedDiscoveryItem[];
  potentialBuyers?: QualifiedDiscoveryItem[];
  excludedCandidates?: ExcludedCandidate[];
  directoryBuyerLeads?: DirectoryBuyerLead[];
  classificationFailures?: ClassificationFailure[];
  diagnostics?: DiscoveryDiagnostics;
  counts?: {
    rawSearchResults: number;
    qualifiedNewBuyers: number;
    potentialBuyersNeedingReview: number;
    totalSavedBuyers: number;
    excludedCount: number;
    duplicatesCount: number;
    classificationFailuresCount: number;
  };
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
  qualifiedCount?: number | null;
  potentialCount?: number | null;
  duplicatesCount: number;
  durationMs: number | null;
  createdAt: string;
}

interface ExtractedMeta {
  emailSource?: string;
  phoneSource?: string;
  url: string;
  title: string | null;
  description: string | null;
  emails: string[];
  phones: string[];
  linkedinUrl: string | null;
  httpStatus: number | null;
  error?: string;
}

interface AuditReport {
  readOnly: true;
  generatedAt: string;
  totalInspected: number;
  flaggedCount: number;
  byCategory: Record<string, number>;
  records: Array<{
    buyerId: string;
    companyName: string;
    website: string | null;
    sourceUrl: string | null;
    sourceProvider: string | null;
    verificationStatus: string;
    buyerType: string;
    country: string;
    suggestedCategory: string;
    flags: string[];
    recommendedAction: string;
  }>;
}

function ContactSources({ data }: { data: BuyerItem['rawExtractedData'] }) {
  return <div className="flex gap-3 text-xs text-blue-700">
    {data?.emailSource && /^https?:\/\//i.test(data.emailSource) && <a href={data.emailSource} target="_blank" rel="noreferrer" className="underline">Email source</a>}
    {data?.phoneSource && /^https?:\/\//i.test(data.phoneSource) && <a href={data.phoneSource} target="_blank" rel="noreferrer" className="underline">Phone source</a>}
  </div>;
}

export function DiscoveryPage({ mode = 'discovery' }: { mode?: 'discovery' | 'extraction' | 'history' }) {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'MEMBER';
  const isAdmin = user?.role === 'ADMIN';
  const [productName, setProductName] = useState('');
  const [productCategory, setProductCategory] = useState('');
  const [targetCountry, setTargetCountry] = useState('');
  const [cityOnly, setCityOnly] = useState(false);
  const [targetCity, setTargetCity] = useState('');
  const [buyerType, setBuyerType] = useState('IMPORTER');
  const [industry, setIndustry] = useState('');
  const [keywords, setKeywords] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<DiscoveryResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [extractUrl, setExtractUrl] = useState('');
  const [extracted, setExtracted] = useState<ExtractedMeta | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [history, setHistory] = useState<SearchHistoryItem[]>([]);

  const [auditLoading, setAuditLoading] = useState(false);
  const [auditReport, setAuditReport] = useState<AuditReport | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  const loadHistory = async () => {
    setHistoryError(false);
    setHistoryLoading(true);
    try {
      const items = await apiRequest<SearchHistoryItem[]>('/discovery/history');
      setHistory(items);
    } catch {
      setHistoryError(true);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'history') void loadHistory();
  }, [mode]);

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
          targetCity: targetCity.trim() || undefined,
          cityOnly: Boolean(targetCity.trim() && cityOnly),
          buyerType,
          industry: industry || undefined,
          keywords: keywords
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        }),
      });
      setResult({ ...data, search: { status: data.search?.status ?? 'COMPLETED', buyerType, city: targetCity.trim(), cityOnly } });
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

  const handleRunAudit = async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const report = await apiRequest<AuditReport>('/discovery/audit');
      setAuditReport(report);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Failed to load discovery audit report');
    } finally {
      setAuditLoading(false);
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
            <ContactSources data={extracted} />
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
          <p className="text-sm text-slate-500">Saved records include qualified candidates and prospects awaiting review. Older searches may only have a total.</p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Target Market</th>
                <th className="px-4 py-3">Buyer Type</th>
                <th className="px-4 py-3">Provider</th>
                <th className="px-4 py-3">Saved</th>
                <th className="px-4 py-3">Qualified Buyers</th>
                <th className="px-4 py-3">Needs review</th>
                <th className="px-4 py-3">Duplicates</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {historyError || historyLoading ? (
                <tr><td colSpan={10} className="p-5 text-center">
                  {historyError ? <span role="alert">Could not load searches. <button className="text-blue-700 underline" onClick={() => void loadHistory()}>Retry</button></span> : 'Loading searches…'}
                </td></tr>
              ) : history.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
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
                    <td className="px-4 py-3">{h.qualifiedCount ?? '—'}</td>
                    <td className="px-4 py-3">{h.potentialCount ?? '—'}</td>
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

  const qualifiedItems = result?.qualifiedBuyers ?? [];
  const importerSearch = result?.search?.buyerType === 'IMPORTER';
  const failed = result?.search?.status === 'FAILED';
  const potentialItems = result?.potentialBuyers ?? [];
  const excludedItems = result?.excludedCandidates ?? [];
  const directoryLeadItems = result?.directoryBuyerLeads ?? [];
  const failedItems = result?.classificationFailures ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">International Buyer Discovery</h1>
        <p className="text-sm text-slate-500">Discover genuine importers, wholesalers, and distributors using AI-backed entity classification, evidence thresholds, and automatic deduplication.</p>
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
            onChange={(e) => { setTargetCity(e.target.value); if (!e.target.value.trim()) setCityOnly(false); }}
            placeholder="e.g., Chicago, Hamburg, Dubai"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {targetCity.trim() && (
            <div className="mt-2 space-y-1 text-xs text-slate-600">
              <label className="flex items-center gap-2 font-medium text-slate-800">
                <input type="checkbox" checked={cityOnly} onChange={e => setCityOnly(e.target.checked)} />
                Only this city
              </label>
              <p>{cityOnly ? 'Require local address or company location evidence before saving.' : 'Also include country-wide results. Unconfirmed cities are flagged.'}</p>
            </div>
          )}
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
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Sparkles className="h-4 w-4 text-blue-600" />
                {failed
                  ? 'Discovery could not finish. Please retry.'
                  : qualifiedItems.length === 0 && importerSearch
                    ? `No new qualified importers via ${result.providerUsed}`
                    : `Saved ${result.buyers.length} candidates via ${result.providerUsed}`}

              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                  {qualifiedItems.length} qualified
                </span>
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-700">
                  {potentialItems.length} potential review
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
                  {excludedItems.length} excluded
                </span>
                <span className="rounded-full bg-sky-50 px-2.5 py-0.5 font-medium text-sky-700">
                  {directoryLeadItems.length} RFQ opportunities
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-600">
                  {result.duplicatesCount} duplicates skipped
                </span>
                {failedItems.length > 0 && (
                  <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">
                    {failedItems.length} classification failures
                  </span>
                )}
              </div>
            </div>

            {result.search?.city && (
              <p className="text-sm text-slate-700">
                {result.search.cityOnly ? 'City only' : 'Country-wide search'} · {result.buyers.filter(b => b.city?.toLowerCase() === result.search?.city?.toLowerCase()).length} of {result.buyers.length} saved records have location evidence for {result.search.city}.
              </p>
            )}
            {result.errorMessage && (
              <div className="rounded bg-amber-50 p-2 text-xs text-amber-800">{result.errorMessage}</div>
            )}

            {!failed && failedItems.length > 0 && (
              <p className="text-sm text-amber-800">Partial results. Some sources could not be classified. Retry later to check those sources.</p>
            )}
            {!failed && result.duplicatesCount > 0 && !result.buyers.length && (
              <p className="text-sm">Matching records already exist. <a href="/buyers" className="text-blue-700 underline">Open Buyer Database</a></p>
            )}
            {!failed && !failedItems.length && !result.duplicatesCount && importerSearch && qualifiedItems.length === 0 && potentialItems.length === 0 && directoryLeadItems.length === 0 && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                The sources checked did not show enough evidence of importing or purchasing. Try the product name without its origin or a city filter. Choose Distributor or Wholesaler if you also want to review purchasing prospects.
              </div>
            )}

            {isAdmin && result.diagnostics && (
              <details className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <summary className="cursor-pointer font-semibold text-slate-800">Search diagnostics (administrator)</summary>
                <div className="mt-3 grid grid-cols-2 gap-2 text-slate-600 sm:grid-cols-4">
                  <div>Raw hits: <strong>{result.diagnostics.rawHits}</strong></div>
                  <div>Unique URLs: <strong>{result.diagnostics.uniqueSearchUrls}</strong></div>
                  <div>Fetched pages: <strong>{result.diagnostics.fetchedPages}</strong></div>
                  <div>Parsed pages: <strong>{result.diagnostics.parseSuccesses}</strong></div>
                  <div>Import evidence: <strong>{result.diagnostics.importerEvidenceHits}</strong></div>
                  <div>Country mismatches: <strong>{result.diagnostics.countryMismatches}</strong></div>
                  <div>AI failures: <strong>{result.diagnostics.classificationFailures}</strong></div>
                  <div>DB duplicates: <strong>{result.diagnostics.databaseDuplicates}</strong></div>
                </div>
                <div className="mt-3 rounded-md border border-slate-200 bg-white p-3">
                  <p className="font-semibold text-slate-700">Licensed shipment data provider</p>
                  <p className="mt-1 text-slate-600">
                    {result.diagnostics.licensedShipmentProvider.requested
                      ? result.diagnostics.licensedShipmentProvider.enabled
                        ? `Configured and enabled${result.diagnostics.licensedShipmentProvider.queried ? ` · queried · ${result.diagnostics.licensedShipmentProvider.rawRows} raw rows · ${result.diagnostics.licensedShipmentProvider.accepted} accepted · ${result.diagnostics.licensedShipmentProvider.requestCost} credits used` : ' · no API call recorded'}`
                        : 'Not enabled or not configured · no paid API request was made'
                      : 'Not applicable to this buyer type or target country'}
                  </p>
                  {result.diagnostics.licensedShipmentProvider.error && <p className="mt-1 text-amber-800">{result.diagnostics.licensedShipmentProvider.error}</p>}
                  {result.diagnostics.licensedShipmentProvider.enabled && result.diagnostics.licensedShipmentProvider.queried && result.diagnostics.licensedShipmentProvider.creditsRemaining !== null && <p className="mt-1 text-slate-500">Provider credits remaining: {result.diagnostics.licensedShipmentProvider.creditsRemaining}</p>}
                  <p className="mt-1 text-[11px] text-slate-500">Shipment evidence is source-attributed; company verification, website and contact details remain pending unless separately established.</p>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[900px] text-left">
                    <thead className="border-b border-slate-200 text-slate-500"><tr><th className="py-2 pr-2">Query</th><th className="py-2 pr-2">Hits</th><th className="py-2 pr-2">Domains</th><th className="py-2 pr-2">Fetch OK / failed</th><th className="py-2 pr-2">Importer evidence</th><th className="py-2 pr-2">Country mismatch</th><th className="py-2 pr-2">AI failures</th><th className="py-2 pr-2">Duplicates</th><th className="py-2 pr-2">Prospects / RFQs</th></tr></thead>
                    <tbody className="divide-y divide-slate-200">
                      {result.diagnostics.queries.map((query, index) => (
                        <tr key={`${index}-${query.query}`}>
                          <td className="max-w-[260px] py-2 pr-2">{query.query}</td>
                          <td className="py-2 pr-2">{query.rawHits}</td>
                          <td className="py-2 pr-2">{query.uniqueDomains}</td>
                          <td className="py-2 pr-2">{query.fetchSuccesses} / {query.fetchFailures}</td>
                          <td className="py-2 pr-2">{query.importerEvidenceHits}</td>
                          <td className="py-2 pr-2">{query.countryMismatches}</td>
                          <td className="py-2 pr-2">{query.aiFailures}</td>
                          <td className="py-2 pr-2">{query.duplicateUrls + query.duplicateDomains + query.databaseDuplicates}</td>
                          <td className="py-2 pr-2">{query.potentialBuyingProspects} / {query.rfqOpportunities}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-[11px] text-slate-500">Fetch status and exclusion reason details are retained in the stored search diagnostics. No provider keys or secret values are recorded.</p>
              </details>
            )}

            {directoryLeadItems.length > 0 && (
              <div className="space-y-2">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-sky-700">
                  <Globe2 className="h-4 w-4" />
                  Buyer RFQ Opportunities ({directoryLeadItems.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Public purchase requests from trade directories. These are not verified company buyers; company/contact details may be hidden by the directory and these records are not saved to your Buyer CRM.
                </p>
                <div className="divide-y divide-sky-100 rounded-lg border border-sky-200 bg-sky-50/30">
                  {directoryLeadItems.map((lead) => (
                    <div key={lead.sourceUrl} className="space-y-1.5 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-slate-900">{lead.title}</div>
                        <a href={lead.sourceUrl} target="_blank" rel="noreferrer" className="font-medium text-blue-600 hover:underline">
                          Open RFQ
                        </a>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-600">
                        <span>Country: {lead.targetCountry}</span>
                        {lead.location && <span>Location: {lead.location}</span>}
                        {!lead.location && lead.cityMatch === 'NOT_CONFIRMED' && <span>Target city not confirmed</span>}
                        {lead.buyerName && <span>Buyer: {lead.buyerName}</span>}
                        {lead.companyName && <span>Company: {lead.companyName}</span>}
                        {!lead.companyName && <span>Company: Not publicly disclosed</span>}
                        {lead.quantity && <span>Quantity: {lead.quantity}</span>}
                        <span>Posted: {new Date(lead.postedAt).toLocaleDateString(undefined, { timeZone: 'UTC' })}</span>
                        {lead.expiresAt && <span>Expires: {new Date(lead.expiresAt).toLocaleDateString(undefined, { timeZone: 'UTC' })}</span>}
                      </div>
                      <p className="line-clamp-3 text-slate-700">{lead.requirement}</p>
                      <div className="text-[11px] text-slate-400">Source: {lead.sourceDirectory} · RFQ is unverified until independently confirmed.</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {qualifiedItems.length > 0 && (
              <div className="space-y-2">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  Newly Qualified Buyer Candidates ({qualifiedItems.length})
                </h2>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-100">
                  {qualifiedItems.map(({ buyer, classification }) => (
                    <div key={buyer.id} className="flex flex-col justify-between gap-2 p-3 sm:flex-row sm:items-center">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">{buyer.companyName}</span>
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                            {classification.entityType}
                          </span>
                          {classification.confidenceScore === null ? (
                  <span className="text-[11px] text-slate-500">Shipment evidence · no AI confidence score</span>
                ) : classification.confidenceScore > 0 && (
                            <span className="text-[11px] text-slate-500">
                              Confidence: {classification.confidenceScore}/100
                            </span>
                          )}
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                            PENDING
                          </span>
                        </div>
                        <div className="text-xs text-slate-500">
                          {buyer.city ? buyer.city + ', ' : ''}{buyer.country} • {buyer.businessEmail || 'No public email'} • {buyer.publicPhone || 'No public phone'}
                        </div>
                        {result.search?.city && !buyer.city && <p className="text-xs font-medium text-amber-800">Country-wide match · {result.search.city} location unconfirmed</p>}
                        <ContactSources data={buyer.rawExtractedData} />
                        {classification.evidence && (
                          <p className="mt-1 text-xs text-slate-600">{classification.evidence}</p>
                        )}
                      </div>
                      {buyer.website && (
                        <a href={buyer.website} target="_blank" rel="noreferrer" className="text-xs font-medium text-blue-600 hover:underline">
                          {buyer.website}
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {potentialItems.length > 0 && (
              <div className="space-y-2">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-700">
                  <AlertTriangle className="h-4 w-4" />
                  Potential Buyers Needing Review ({potentialItems.length})
                </h2>
                <div className="divide-y divide-amber-100 rounded-lg border border-amber-200 bg-amber-50/30">
                  {potentialItems.map(({ buyer, classification }) => (
                    <div key={buyer.id} className="flex flex-col justify-between gap-2 p-3 sm:flex-row sm:items-center">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">{buyer.companyName}</span>
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                            {classification.entityType} • POTENTIAL_BUYER
                          </span>
                          <span className="text-[11px] text-slate-500">
                            Confidence: {classification.confidenceScore}/100
                          </span>
                        </div>
                        <div className="text-xs text-slate-500">
                          {buyer.city ? buyer.city + ', ' : ''}{buyer.country} • {buyer.businessEmail || 'No public email'} • {buyer.publicPhone || 'No public phone'}
                        </div>
                        {result.search?.city && !buyer.city && <p className="text-xs font-medium text-amber-800">Country-wide match · {result.search.city} location unconfirmed</p>}
                        <ContactSources data={buyer.rawExtractedData} />
                        {classification.evidence && (
                          <p className="mt-1 text-xs text-slate-600">{classification.evidence}</p>
                        )}
                      </div>
                      {buyer.website && (
                        <a href={buyer.website} target="_blank" rel="noreferrer" className="text-xs font-medium text-blue-600 hover:underline">
                          {buyer.website}
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {excludedItems.length > 0 && (
              <div className="space-y-2">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <XCircle className="h-4 w-4" />
                  Excluded Suppliers, Directories & Non-Buyers ({excludedItems.length})
                </h2>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
                  {excludedItems.map((item, idx) => (
                    <div key={`${item.sourceUrl}-${idx}`} className="p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-slate-800">
                          {item.companyName || item.title}
                          <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                            {item.entityType}
                          </span>
                          <span className="ml-1 text-[11px] text-slate-500">
                            {item.confidenceScore === null ? 'No AI confidence score' : `(${item.confidenceScore}/100)`}
                          </span>
                        </div>
                        <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                          Source URL
                        </a>
                      </div>
                      <div className="mt-1 font-medium text-rose-700">{item.exclusionReason}</div>
                      {item.evidence && <div className="mt-0.5 text-slate-500">{item.evidence}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {failedItems.length > 0 && (
              <div className="space-y-2">
                <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-rose-700">
                  <ShieldAlert className="h-4 w-4" />
                  Classification Failures — Not Saved ({failedItems.length})
                </h2>
                <div className="divide-y divide-rose-100 rounded-lg border border-rose-200 bg-rose-50/40">
                  {failedItems.map((f, idx) => (
                    <div key={`${f.sourceUrl}-${idx}`} className="p-3 text-xs">
                      <div className="font-semibold text-slate-800">{f.title}</div>
                      <div className="text-rose-700">{f.error}</div>
                      <a href={f.sourceUrl} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                        {f.sourceUrl}
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {isAdmin && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Administrator Read-Only Discovery Audit</h2>
              <p className="text-xs text-slate-500">
                Inspect existing unverified/pending buyer records to flag likely suppliers, directories, or data providers without modifying production data.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunAudit}
              disabled={auditLoading}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {auditLoading ? 'Auditing...' : 'Run Read-Only Audit'}
            </button>
          </div>

          {auditError && <div className="rounded bg-rose-50 p-2 text-xs text-rose-700">{auditError}</div>}

          {auditReport && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                <span>Inspected: <strong>{auditReport.totalInspected}</strong></span>
                <span>Flagged: <strong className="text-amber-700">{auditReport.flaggedCount}</strong></span>
                <span>Directories: <strong>{auditReport.byCategory.DIRECTORY ?? 0}</strong></span>
                <span>Data Providers: <strong>{auditReport.byCategory.DATA_PROVIDER ?? 0}</strong></span>
                <span>Suppliers/Mfrs: <strong>{auditReport.byCategory.SUPPLIER_OR_MANUFACTURER ?? 0}</strong></span>
              </div>

              {auditReport.records.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="px-3 py-2">Company</th>
                        <th className="px-3 py-2">Provider</th>
                        <th className="px-3 py-2">Suggested Category</th>
                        <th className="px-3 py-2">Recommended Action</th>
                        <th className="px-3 py-2">Flags</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {auditReport.records.map((rec) => (
                        <tr key={rec.buyerId}>
                          <td className="px-3 py-2 font-medium text-slate-900">{rec.companyName}</td>
                          <td className="px-3 py-2 font-mono">{rec.sourceProvider || 'unknown'}</td>
                          <td className="px-3 py-2">{rec.suggestedCategory}</td>
                          <td className="px-3 py-2">{rec.recommendedAction}</td>
                          <td className="px-3 py-2 text-slate-600">{rec.flags.join(' ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
