import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DiscoveryPage } from '../pages/DiscoveryPage';

const mockUseAuth = vi.fn();

vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

describe('DiscoveryPage UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockUseAuth.mockReturnValue({
      user: { id: 'u2', email: 'member@gei.local', fullName: 'Member', role: 'MEMBER' },
    });
  });

  it('labels history column as Qualified Buyers and hides Admin Audit for MEMBER', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const { rerender } = render(<DiscoveryPage mode="discovery" />);
    expect(screen.queryByText(/Administrator Read-Only Discovery Audit/i)).not.toBeInTheDocument();

    rerender(<DiscoveryPage mode="history" />);
    await waitFor(() => {
      expect(screen.getByText('Qualified Buyers')).toBeInTheDocument();
    });
  });

  it('displays qualified, potential review, excluded, and failed discovery results for ADMIN', async () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'u1', email: 'admin@gei.local', fullName: 'Admin', role: 'ADMIN' },
    });
    const fetchMock = vi.spyOn(window, 'fetch');
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            providerUsed: 'serper',
            duplicatesCount: 1,
            errorMessage: null,
            buyers: [
              { id: 'b1', companyName: 'Nordic Spice Importers GmbH', country: 'Germany', website: 'https://nordicspice.example', businessEmail: null, publicPhone: null, sourceUrl: 'https://nordicspice.example' },
              { id: 'b2', companyName: 'Alpine Food Distributors AG', country: 'Germany', website: 'https://alpinefoods.example', businessEmail: 'buy@alpinefoods.example', publicPhone: null, sourceUrl: 'https://alpinefoods.example' },
            ],
            qualifiedBuyers: [
              {
                buyer: { id: 'b1', companyName: 'Nordic Spice Importers GmbH', country: 'Germany', website: 'https://nordicspice.example', businessEmail: null, publicPhone: null, sourceUrl: 'https://nordicspice.example' },
                classification: { companyName: 'Nordic Spice Importers GmbH', officialWebsite: 'https://nordicspice.example', entityType: 'IMPORTER', buyerSuitability: 'BUYER', confidenceScore: 92, evidence: 'Imports bulk spices.', publicInfo: [], missingInfo: [], sourceUrl: 'https://nordicspice.example' },
                reviewStatus: 'QUALIFIED_BUYER',
              },
            ],
            potentialBuyers: [
              {
                buyer: { id: 'b2', companyName: 'Alpine Food Distributors AG', country: 'Germany', website: 'https://alpinefoods.example', businessEmail: 'buy@alpinefoods.example', publicPhone: null, sourceUrl: 'https://alpinefoods.example' },
                classification: { companyName: 'Alpine Food Distributors AG', officialWebsite: 'https://alpinefoods.example', entityType: 'DISTRIBUTOR', buyerSuitability: 'POTENTIAL_BUYER', confidenceScore: 74, evidence: 'Wholesale distributor.', publicInfo: [], missingInfo: [], sourceUrl: 'https://alpinefoods.example' },
                reviewStatus: 'POTENTIAL_BUYER_REVIEW',
              },
            ],
            excludedCandidates: [
              { title: 'Directory Listing', companyName: null, sourceUrl: 'https://directory.example/turmeric', officialWebsite: null, entityType: 'DIRECTORY', buyerSuitability: 'NOT_A_BUYER', confidenceScore: 95, exclusionReason: 'Excluded: B2B directory or third-party listing page.', evidence: 'Directory listing.' },
            ],
            classificationFailures: [
              { title: 'Timeout Site', sourceUrl: 'https://timeout.example', error: 'Gemini API request timed out.' },
            ],
          },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    render(<DiscoveryPage mode="discovery" />);
    fireEvent.change(screen.getByPlaceholderText('e.g., Organic Turmeric Powder'), { target: { value: 'Turmeric' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., United States, Germany, UAE'), { target: { value: 'Germany' } });
    fireEvent.click(screen.getByRole('button', { name: /Run Discovery/i }));

    await waitFor(() => {
      expect(screen.getByText(/Saved 2 candidates via/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Newly Qualified Buyer Candidates \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Potential Buyers Needing Review \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Excluded Suppliers, Directories & Non-Buyers \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Classification Failures — Not Saved \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Administrator Read-Only Discovery Audit/i)).toBeInTheDocument();
  });

  it('shows a failed search separately from a valid empty result', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValueOnce(Response.json({ data: {
      search: { status: 'FAILED' }, buyers: [], duplicatesCount: 0, providerUsed: 'serper',
      errorMessage: 'Provider unavailable',
    } }));
    render(<DiscoveryPage />);
    fireEvent.change(screen.getByPlaceholderText('e.g., Organic Turmeric Powder'), { target: { value: 'Cotton bags' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., United States, Germany, UAE'), { target: { value: 'USA' } });
    fireEvent.click(screen.getByRole('button', { name: /Run Discovery/i }));
    expect(await screen.findByText(/Discovery could not finish/)).toBeInTheDocument();
    expect(screen.queryByText(/No new qualified importers/)).not.toBeInTheDocument();
  });

  it('explains zero importer results as insufficient evidence rather than absence of buyers', async () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'u1', email: 'admin@gei.local', fullName: 'Admin', role: 'ADMIN' },
    });
    const fetchMock = vi.spyOn(window, 'fetch');
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            providerUsed: 'serper',
            duplicatesCount: 0,
            errorMessage: null,
            buyers: [],
            qualifiedBuyers: [],
            potentialBuyers: [],
            excludedCandidates: [],
            directoryBuyerLeads: [],
            classificationFailures: [],
          },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    render(<DiscoveryPage mode="discovery" />);
    fireEvent.change(screen.getByPlaceholderText('e.g., Organic Turmeric Powder'), { target: { value: 'Indian Cotton Tote Bags' } });
    fireEvent.change(screen.getByPlaceholderText('e.g., United States, Germany, UAE'), { target: { value: 'United States' } });
    fireEvent.click(screen.getByRole('button', { name: /Run Discovery/i }));

    await waitFor(() => {
      expect(screen.getByText(/No new qualified importers via serper/i)).toBeInTheDocument();
    });
    expect(
      screen.getByText(/The sources checked did not show enough evidence/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Discovered 0 new buyers/i)).not.toBeInTheDocument();
  });

});
