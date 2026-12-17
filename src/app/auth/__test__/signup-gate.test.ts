import { describe, test, expect, vi } from 'vitest';
import { readFileSync } from 'fs';

// Mock the supabase client module (required for component import)
vi.mock('@/lib/supabase', () => ({
  createAuthBrowserClient: vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          single: vi.fn(),
        })),
      })),
    })),
    auth: {
      signUp: vi.fn(),
      signInWithPassword: vi.fn(),
      resetPasswordForEmail: vi.fn(),
    },
  })),
}));

// Import the component after mocking (to avoid import errors)
import LoginPage from '../login/page';

describe('Phase 6 invite-only signup gate', () => {
  const source =
    readFileSync('src/app/auth/login/page.tsx', 'utf-8') +
    readFileSync('src/app/auth/login/RequestAccessPanel.tsx', 'utf-8');

  test('sign-up tab label should be "Request access"', () => {
    // Check that the tab button text is "Request access"
    const hasRequestAccess = source.includes('Request access');
    expect(hasRequestAccess).toBe(true);
  });

  test('preflight asks the server, and never reads the allowlist from the browser', () => {
    // The allowlist is service-role only; the page must go through the
    // check-invite route (behaviour covered in api/__test__/allowlist.test.ts).
    expect(source.includes('/api/auth/check-invite')).toBe(true);
    expect(/\.from\(\s*['"`]allowed_emails['"`]\s*\)/.test(source)).toBe(false);
  });
});