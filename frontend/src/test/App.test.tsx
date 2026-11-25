import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { AuthPage } from '../pages/AuthPage';
import { AuthProvider } from '../context/AuthContext';

describe('AuthPage UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, error: { message: 'Unauthorized' } }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });

  it('renders Global Export Intelligence sign-in form', async () => {
    render(
      <AuthProvider>
        <AuthPage />
      </AuthProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText('Global Export Intelligence')).toBeInTheDocument();
    });
    expect(screen.getAllByRole('button', { name: 'Sign In' }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByPlaceholderText('exporter@company.in')).toBeInTheDocument();
  });
});
