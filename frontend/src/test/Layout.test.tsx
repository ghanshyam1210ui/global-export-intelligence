import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Layout } from '../components/Layout';

const { mockUseAuth } = vi.hoisted(() => ({ mockUseAuth: vi.fn() }));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../lib/api', () => ({
  apiRequest: vi.fn().mockResolvedValue([]),
}));

describe('Layout mobile navigation', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({
      user: {
        id: 'member-1',
        email: 'member@example.test',
        fullName: 'Test Member',
        role: 'MEMBER',
      },
      logout: vi.fn(),
    });
  });

  it('opens the mobile drawer and closes it after navigation', () => {
    render(
      <MemoryRouter>
        <Layout />
      </MemoryRouter>,
    );

    const openButton = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(openButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(openButton);
    expect(screen.getByRole('button', { name: 'Close navigation menu' }))
      .toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('link', { name: /Buyer Discovery/i }));
    expect(screen.getByRole('button', { name: 'Open navigation menu' }))
      .toHaveAttribute('aria-expanded', 'false');
  });
});
