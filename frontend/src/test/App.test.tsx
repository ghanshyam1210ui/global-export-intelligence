import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('offers offline recovery, validates confirmation and returns to sign in', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async path => new Response(
      JSON.stringify(String(path).endsWith('/reset-password') ? { success: true, data: {} } : { success: true, data: null }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    render(<AuthProvider><AuthPage /></AuthProvider>);
    fireEvent.click(screen.getByText('Forgot password?'));
    fireEvent.click(await screen.findByText('Use a saved recovery code'));
    fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: 'placeholder-recovery-code' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'ExamplePassword1' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'ExamplePassword2' } });
    fireEvent.click(screen.getByText('Reset password'));
    expect(await screen.findByRole('alert')).toHaveTextContent('do not match');
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'ExamplePassword1' } });
    fireEvent.click(screen.getByText('Reset password'));
    expect(await screen.findByRole('status')).toHaveTextContent('Password updated');
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/reset-password'))).toHaveLength(1);
  });
});
