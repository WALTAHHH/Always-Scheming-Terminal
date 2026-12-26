import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getEmailConfig,
  isEmailConfigured,
  getDigestFooterAddress,
  getSiteUrl,
  generateDigestUnsubToken,
  buildDigestUnsubUrl,
  buildDigestUnsubHeaders,
  redactEmail,
  sendEmail,
  renderDigestSubject,
  renderDigestText,
  emailButton,
  renderDigestHtml,
  groupDigestAlerts,
  sortDigestAlerts,
  groupSortedDigestAlerts,
  digestItemMetaLine,
  digestItemReason,
  digestHeroTitle,
  renderDigestPreheader,
  clampHeadline,
  digestCtaLabel,
  buildDigestCtaUrl,
  DIGEST_HEADLINE_MAX,
  DIGEST_CTA_VIEW,
  DIGEST_CTA_FILTER,
  DIGEST_PER_COMPANY_MAX,
  DIGEST_TOTAL_MAX,
  DIGEST_VARIANT_A_MAX,
  safeDigestUrl,
  buildDigestCompanyUrl,
  formatDigestDate,
  digestMetaLine,
  digestRelevance,
  buildSampleDigestAlerts,
  clampStoryCount,
  DIGEST_TEST_DEFAULT_STORIES,
  DIGEST_TEST_MAX_STORIES,
  type DigestAlert,
  type DigestRenderInput,
} from './email';
import { buildDigestAlerts, type PendingAlertRow } from './alerts';
import { createHmac, randomBytes } from 'crypto';

// Keep the real `createHash` (used by `redactEmail` to produce a deterministic
// SHA-256 token); only stub the sources of randomness/HMAC used elsewhere.
vi.mock('crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('crypto')>();
  return { ...actual, createHmac: vi.fn(), randomBytes: vi.fn() };
});

const mockCreateHmac = vi.mocked(createHmac);
const mockRandomBytes = vi.mocked(randomBytes);

describe('email config', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    vi.clearAllMocks();
  });

  it('getEmailConfig returns null when RESEND_API_KEY missing', () => {
    process.env.RESEND_API_KEY = '';
    process.env.DIGEST_FROM = 'alerts@example.com';
    expect(getEmailConfig()).toBeNull();
  });

  it('getEmailConfig returns null when DIGEST_FROM missing', () => {
    process.env.RESEND_API_KEY = 're_123';
    process.env.DIGEST_FROM = '';
    expect(getEmailConfig()).toBeNull();
  });

  it('getEmailConfig returns config when both present', () => {
    process.env.RESEND_API_KEY = 're_123';
    process.env.DIGEST_FROM = 'alerts@example.com';
    expect(getEmailConfig()).toEqual({ apiKey: 're_123', from: 'alerts@example.com' });
  });

  it('isEmailConfigured true when config present', () => {
    process.env.RESEND_API_KEY = 're_123';
    process.env.DIGEST_FROM = 'alerts@example.com';
    expect(isEmailConfigured()).toBe(true);
  });

  it('isEmailConfigured false when config missing', () => {
    process.env.RESEND_API_KEY = '';
    expect(isEmailConfigured()).toBe(false);
  });

  it('getDigestFooterAddress returns empty string when unset', () => {
    delete process.env.DIGEST_FOOTER_ADDRESS;
    expect(getDigestFooterAddress()).toBe('');
  });

  it('getDigestFooterAddress returns trimmed value', () => {
    process.env.DIGEST_FOOTER_ADDRESS = '  123 Main St   ';
    expect(getDigestFooterAddress()).toBe('123 Main St');
  });

  it('getSiteUrl defaults to production origin', () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    expect(getSiteUrl()).toBe('https://terminal.always-scheming.com');
  });

  it('getSiteUrl strips trailing slash', () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://localhost:3000/';
    expect(getSiteUrl()).toBe('https://localhost:3000');
  });
});

describe('unsubscribe token helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DIGEST_UNSUB_SECRET = undefined;
    // reset env to original to avoid pollution from other tests
    process.env.NEXT_PUBLIC_SITE_URL = 'https://terminal.always-scheming.com';
  });

  it('generates deterministic HMAC token when secret set', () => {
    process.env.DIGEST_UNSUB_SECRET = 'my-secret';
    const mockDigest = vi.fn().mockReturnValue('abc123');
    const mockUpdate = vi.fn().mockReturnValue({ digest: mockDigest });
    mockCreateHmac.mockReturnValueOnce({ update: mockUpdate } as any);
    const token = generateDigestUnsubToken('user-1');
    expect(mockCreateHmac).toHaveBeenCalledWith('sha256', 'my-secret');
    expect(mockUpdate).toHaveBeenCalledWith('user-1');
    expect(mockDigest).toHaveBeenCalledWith('hex');
    expect(token).toBe('abc123');
  });

  it('generates random token when secret unset', () => {
    const hex = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    mockRandomBytes.mockReturnValueOnce(Buffer.from(hex, 'hex'));
    const token = generateDigestUnsubToken('user-1');
    expect(mockRandomBytes).toHaveBeenCalledWith(32);
    expect(token).toBe(hex);
  });

  it('buildDigestUnsubUrl constructs correct URL', () => {
    expect(buildDigestUnsubUrl('token123')).toBe('https://terminal.always-scheming.com/unsubscribe?token=token123');
    expect(buildDigestUnsubUrl('token123', 'https://example.com')).toBe('https://example.com/unsubscribe?token=token123');
  });

  it('buildDigestUnsubHeaders includes RFC 8058 headers', () => {
    const headers = buildDigestUnsubHeaders('token123', 'https://example.com');
    expect(headers).toEqual({
      'List-Unsubscribe': '<https://example.com/unsubscribe?token=token123>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });
});

describe('redactEmail', () => {
  it('replaces the local part with a deterministic 8-hex sha256 prefix and keeps the domain', () => {
    const out = redactEmail('alice@example.com');
    expect(out).toMatch(/^[0-9a-f]{8}@example\.com$/);
    // deterministic across calls
    expect(redactEmail('alice@example.com')).toBe(out);
  });

  it('stays distinguishable between recipients and domains', () => {
    expect(redactEmail('alice@example.com')).not.toBe(redactEmail('bob@example.com'));
    expect(redactEmail('alice@example.com')).not.toBe(redactEmail('alice@other.com'));
  });

  it('never leaks the local part and lowercases the domain', () => {
    const out = redactEmail('Alice.Smith@Example.COM');
    expect(out).not.toContain('alice');
    expect(out).not.toContain('smith');
    expect(out).toMatch(/^[0-9a-f]{8}@example\.com$/);
  });

  it('falls back to the bare hash for malformed addresses', () => {
    expect(redactEmail('not-an-email')).toMatch(/^[0-9a-f]{8}$/);
    expect(redactEmail('trailing@')).toMatch(/^[0-9a-f]{8}$/);
    expect(redactEmail('')).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('sendEmail', () => {
  it('passes an idempotency key on only when given one', async () => {
    const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response('{}'));
    const opts = { config: { apiKey: 'k', from: 'f' }, fetchImpl: fetchImpl as unknown as typeof fetch };
    const mail = { to: 'test@example.com', subject: 's', html: 'h' };
    await sendEmail({ ...mail, idempotencyKey: 'day-1' }, opts);
    await sendEmail(mail, opts);
    expect(fetchImpl.mock.calls.map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key'])).toEqual(['day-1', undefined]);
  });

  const mockFetch = vi.fn();
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.resetModules();
    global.fetch = mockFetch;
    vi.clearAllMocks();
    process.env.RESEND_API_KEY = 're_123';
    process.env.DIGEST_FROM = 'alerts@example.com';
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('returns skipped when Resend not configured', async () => {
    delete process.env.RESEND_API_KEY;
    const result = await sendEmail({ to: 'test@example.com', subject: 'Test', html: '<p>Hi</p>' });
    expect(result).toEqual({ ok: false, skipped: true });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns ok true with id on success', async () => {
    const mockResponse = {
      ok: true,
      json: vi.fn().mockResolvedValue({ id: 'msg_123' }),
    };
    mockFetch.mockResolvedValueOnce(mockResponse);
    const result = await sendEmail({
      to: 'test@example.com',
      subject: 'Test',
      html: '<p>Hi</p>',
      text: 'Hi',
      headers: { 'X-Custom': 'value' },
      replyTo: 'reply@example.com',
    });
    expect(mockFetch).toHaveBeenCalledWith('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer re_123',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'alerts@example.com',
        to: ['test@example.com'],
        subject: 'Test',
        html: '<p>Hi</p>',
        text: 'Hi',
        headers: { 'X-Custom': 'value' },
        reply_to: 'reply@example.com',
      }),
    });
    expect(result).toEqual({ ok: true, id: 'msg_123' });
  });

  it('returns ok false on non-2xx response', async () => {
    const mockResponse = {
      ok: false,
      status: 400,
      text: vi.fn().mockResolvedValue('Bad request'),
    };
    mockFetch.mockResolvedValueOnce(mockResponse);
    const result = await sendEmail({ to: 'test@example.com', subject: 'Test', html: '<p>Hi</p>' });
    expect(result).toEqual({ ok: false, error: 'resend_400', status: 400, detail: 'Bad request' });
  });

  it('returns ok false on fetch exception', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Network error'));
    const result = await sendEmail({ to: 'test@example.com', subject: 'Test', html: '<p>Hi</p>' });
    expect(result).toEqual({ ok: false, error: 'Network error' });
  });

  it('redacts the recipient in console.warn when Resend is not configured', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    delete process.env.RESEND_API_KEY;
    await sendEmail({ to: 'secret.user@example.com', subject: 'Test', html: '<p>Hi</p>' });
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0][0]);
    expect(logged).not.toContain('secret.user@example.com');
    expect(logged).toContain(redactEmail('secret.user@example.com'));
    warn.mockRestore();
  });

  it('redacts the recipient in console.error when Resend rejects the send', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: vi.fn().mockResolvedValue('boom'),
    });
    await sendEmail({ to: 'secret.user@example.com', subject: 'Test', html: '<p>Hi</p>' });
    expect(error).toHaveBeenCalledTimes(1);
    const logged = String(error.mock.calls[0][0]);
    expect(logged).not.toContain('secret.user@example.com');
    expect(logged).toContain(redactEmail('secret.user@example.com'));
    error.mockRestore();
  });

  it('redacts the recipient in console.error when the send throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch.mockRejectedValueOnce(new Error('Network error'));
    await sendEmail({ to: 'secret.user@example.com', subject: 'Test', html: '<p>Hi</p>' });
    expect(error).toHaveBeenCalledTimes(1);
    const logged = String(error.mock.calls[0][0]);
    expect(logged).not.toContain('secret.user@example.com');
    expect(logged).toContain(redactEmail('secret.user@example.com'));
    error.mockRestore();
  });

  it('uses injected config and fetch', async () => {
    const mockFetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 'injected' }),
    });
    const result = await sendEmail(
      { to: 'test@example.com', subject: 'Test', html: '<p>Hi</p>' },
      { config: { apiKey: 'custom', from: 'custom@example.com' }, fetchImpl: mockFetchImpl },
    );
    expect(mockFetchImpl).toHaveBeenCalledWith('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer custom',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'custom@example.com',
        to: ['test@example.com'],
        subject: 'Test',
        html: '<p>Hi</p>',
        text: undefined,
        headers: undefined,
        reply_to: undefined,
      }),
    });
    expect(result).toEqual({ ok: true, id: 'injected' });
  });
});

describe('digest rendering', () => {
  const sampleAlert: DigestAlert = {
    entityName: 'Apple Inc.',
    signalType: 'earnings',
    summary: 'Q4 revenue beat expectations',
    score: 0.85,
    url: 'https://example.com/article',
    createdAt: '2026-11-10T12:00:00Z',
  };

  const sampleAlert2: DigestAlert = {
    entityName: 'Microsoft',
    signalType: 'acquisition',
    summary: 'Acquired startup',
    score: 0.92,
    url: 'https://example.com/article2',
    createdAt: '2026-11-09T10:00:00Z',
  };

  it('groupDigestAlerts groups by entity and sorts', () => {
    const alerts = [sampleAlert2, sampleAlert];
    const groups = groupDigestAlerts(alerts);
    expect(groups).toHaveLength(2);
    expect(groups[0][0]).toBe('Apple Inc.');
    expect(groups[1][0]).toBe('Microsoft');
    // newest first within group
    expect(groups[0][1][0].summary).toBe('Q4 revenue beat expectations');
  });

  it('groupDigestAlerts filters out alerts missing entityName', () => {
    const invalidAlert = { ...sampleAlert, entityName: '' };
    const groups = groupDigestAlerts([invalidAlert]);
    expect(groups).toHaveLength(0);
  });

  it('renderDigestSubject pluralizes without the AST abbreviation', () => {
    expect(renderDigestSubject(0)).toBe('Your weekly watchlist digest — 0 updates');
    expect(renderDigestSubject(1)).toBe('Your weekly watchlist digest — 1 update');
    expect(renderDigestSubject(5)).toBe('Your weekly watchlist digest — 5 updates');
  });

  it('renderDigestText includes footer address when present', () => {
    const input: DigestRenderInput = {
      alerts: [sampleAlert],
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '123 Main St, City',
      siteUrl: 'https://example.com',
    };
    const text = renderDigestText(input);
    expect(text).toContain('123 Main St, City');
    expect(text).toContain('Unsubscribe: https://example.com/unsubscribe?token=xyz');
    expect(text).toContain('Manage your watchlist: https://example.com/profile');
  });

  it('renderDigestText omits footer address when empty', () => {
    const input: DigestRenderInput = {
      alerts: [sampleAlert],
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '',
      siteUrl: 'https://example.com',
    };
    const text = renderDigestText(input);
    expect(text).not.toContain('123 Main St');
    expect(text).toContain('Unsubscribe:');
  });

  it('renderDigestHtml includes footer address when present', () => {
    const input: DigestRenderInput = {
      alerts: [sampleAlert],
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '123 Main St, City',
      siteUrl: 'https://example.com',
    };
    const html = renderDigestHtml(input);
    expect(html).toContain('123 Main St, City');
    expect(html).toContain('<a href="https://example.com/unsubscribe?token=xyz"');
  });

  it('renderDigestHtml omits footer address when empty', () => {
    const input: DigestRenderInput = {
      alerts: [sampleAlert],
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '',
      siteUrl: 'https://example.com',
    };
    const html = renderDigestHtml(input);
    expect(html).not.toContain('123 Main St');
    expect(html).toContain('<a href="https://example.com/unsubscribe?token=xyz"');
  });

  it('renderDigestHtml escapes HTML entities', () => {
    const alertWithHtml: DigestAlert = {
      entityName: 'Company & Co.',
      signalType: 'acquisition',
      summary: 'Buy & sell > 100',
      score: 0.5,
      url: 'https://example.com/?q="test"',
      createdAt: null,
    };
    const input: DigestRenderInput = {
      alerts: [alertWithHtml],
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '',
      siteUrl: 'https://example.com',
    };
    const html = renderDigestHtml(input);
    expect(html).toContain('Company &amp; Co.');
    expect(html).toContain('Buy &amp; sell &gt; 100');
    expect(html).toContain('https://example.com/?q=&quot;test&quot;');
  });
});

describe('digest reason copy — watchlist vs followed segments', () => {
  const input = (alerts: DigestAlert[]): DigestRenderInput => ({
    alerts,
    unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
    siteUrl: 'https://example.com',
  });
  const base: DigestAlert = {
    entityName: 'Acme Games',
    signalType: 'acquisition',
    summary: 'Acme Games acquires Pixel Forge',
    score: 0.9,
    url: 'https://example.com/story',
    createdAt: '2026-11-17T09:00:00.000Z',
  };

  it('digestItemReason: watchlist and legacy (no source) items read "On your watchlist"', () => {
    expect(digestItemReason({ ...base, source: 'watchlist' })).toBe('On your watchlist');
    expect(digestItemReason(base)).toBe('On your watchlist');
    expect(digestItemReason({ ...base, source: null })).toBe('On your watchlist');
  });

  it('digestItemReason: segment items read "Because you follow <segment>"', () => {
    expect(
      digestItemReason({ ...base, source: 'segment', segment: 'Platform Holders & Big Tech' }),
    ).toBe('Because you follow Platform Holders & Big Tech');
  });

  it('digestItemReason: a segment item with a blank/missing name falls back gracefully', () => {
    expect(digestItemReason({ ...base, source: 'segment', segment: '   ' })).toBe(
      'From a segment you follow',
    );
    expect(digestItemReason({ ...base, source: 'segment' })).toBe('From a segment you follow');
  });

  it('HTML shows a reason line per item and escapes "&" in the segment name', () => {
    const html = renderDigestHtml(
      input([
        { ...base, entityName: 'Acme Games', source: 'watchlist' },
        { ...base, entityName: 'Sony', source: 'segment', segment: 'Platform Holders & Big Tech' },
      ]),
    );
    expect(html).toContain('On your watchlist');
    expect(html).toContain('Because you follow Platform Holders &amp; Big Tech');
    // The raw, unescaped "&" must never reach the markup.
    expect(html).not.toContain('Because you follow Platform Holders & Big Tech');
  });

  it('plain text shows the literal "&" and both reason lines', () => {
    const text = renderDigestText(
      input([
        { ...base, entityName: 'Acme Games', source: 'watchlist' },
        { ...base, entityName: 'Sony', source: 'segment', segment: 'Platform Holders & Big Tech' },
      ]),
    );
    expect(text).toContain('On your watchlist');
    expect(text).toContain('Because you follow Platform Holders & Big Tech');
  });

  it('preheader mentions segments only when a segment-sourced item is present', () => {
    expect(renderDigestPreheader([{ ...base, source: 'watchlist' }])).not.toContain(
      'segments you follow',
    );
    expect(
      renderDigestPreheader([
        { ...base, entityName: 'Acme Games', source: 'watchlist' },
        { ...base, entityName: 'Sony', source: 'segment', segment: 'Platform Holders & Big Tech' },
      ]),
    ).toContain('Includes updates from segments you follow.');
  });

  it('HTML footer names the followed segments when segment items are present', () => {
    const html = renderDigestHtml(
      input([
        { ...base, entityName: 'Acme Games', source: 'watchlist' },
        { ...base, entityName: 'Sony', source: 'segment', segment: 'Platform Holders & Big Tech' },
      ]),
    );
    expect(html).toContain('you follow these segments: Platform Holders &amp; Big Tech');
  });

  it('HTML footer is segment-only when there are no watchlist items', () => {
    const html = renderDigestHtml(
      input([
        { ...base, entityName: 'Sony', source: 'segment', segment: 'Major Asian Publishers' },
      ]),
    );
    expect(html).toContain(
      'You get this because you follow these segments: Major Asian Publishers.',
    );
  });

  it('no regression: watchlist-only digests keep the original footer wording', () => {
    const html = renderDigestHtml(input([{ ...base, source: 'watchlist' }]));
    expect(html).toContain(
      'You get this because these companies are on your watchlist: Acme Games.',
    );
    expect(html).not.toContain('segments');
  });

  it('the admin sample set renders both reason variants', () => {
    const html = renderDigestHtml(input(buildSampleDigestAlerts('https://example.com')));
    expect(html).toContain('On your watchlist');
    expect(html).toContain('Because you follow Platform Holders &amp; Big Tech');
  });
});

describe('digest URL scheme allowlist', () => {
  const inputWithUrl = (url: string): DigestRenderInput => ({
    alerts: [
      {
        entityName: 'Acme',
        signalType: 'earnings',
        summary: 'Acme beats estimates',
        score: 0.9,
        url,
        createdAt: '2026-11-10T12:00:00Z',
      },
    ],
    unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
    footerAddress: '',
    siteUrl: 'https://example.com',
  });

  const hostileUrls = [
    'javascript:alert(document.domain)',
    'JavaScript:alert(1)',
    '  javascript:alert(1)  ',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'tel:+15555550100',
    '//evil.example/article',
    '/relative/path',
    'not a url',
  ];

  it('safeDigestUrl accepts absolute http and https URLs', () => {
    expect(safeDigestUrl('https://example.com/article')).toBe('https://example.com/article');
    expect(safeDigestUrl('http://example.com/article?a=1#b')).toBe(
      'http://example.com/article?a=1#b',
    );
    expect(safeDigestUrl('HTTPS://Example.com/Article')).toBe('HTTPS://Example.com/Article');
  });

  it('safeDigestUrl rejects disallowed schemes and non-absolute values', () => {
    for (const url of hostileUrls) {
      expect(safeDigestUrl(url), url).toBeNull();
    }
    expect(safeDigestUrl('')).toBeNull();
    expect(safeDigestUrl('   ')).toBeNull();
    expect(safeDigestUrl(null)).toBeNull();
    expect(safeDigestUrl(undefined)).toBeNull();
    expect(safeDigestUrl(42)).toBeNull();
    expect(safeDigestUrl({ toString: () => 'https://example.com' })).toBeNull();
  });

  it.each(hostileUrls)('renderDigestHtml drops the link for %j', (url) => {
    const html = renderDigestHtml(inputWithUrl(url));
    const lowered = html.toLowerCase();
    for (const marker of [
      'javascript:',
      'data:text/html',
      'vbscript:',
      'file:///etc/passwd',
      'tel:+1555',
      'evil.example',
      '/relative/path',
    ]) {
      expect(lowered).not.toContain(marker);
    }
    // Quiet fallback: the headline survives as plain text, with no anchor and no
    // "(link unavailable)" note leaking an internal failure to the reader.
    expect(html).toContain('Acme beats estimates');
    expect(html).not.toContain('(link unavailable)');
    expect(html).toContain('Unsubscribe');
  });

  it('renderDigestText omits a disallowed URL but keeps the summary and footer', () => {
    const text = renderDigestText(inputWithUrl('javascript:alert(1)'));
    expect(text).toContain('Acme beats estimates');
    expect(text).not.toContain('javascript:');
    expect(text).toContain('Unsubscribe: https://example.com/unsubscribe?token=xyz');
  });

  it('renderDigestText keeps allowed article URLs', () => {
    const text = renderDigestText(inputWithUrl('https://example.com/story?id=1'));
    expect(text).toContain('https://example.com/story?id=1');
  });

  it('renderDigestHtml keeps allowed links and still escapes them', () => {
    const html = renderDigestHtml(inputWithUrl('https://example.com/?q="x"&y=<z>'));
    expect(html).toContain('href="https://example.com/?q=&quot;x&quot;&amp;y=&lt;z&gt;"');
    expect(html).not.toContain('(link unavailable)');
  });

  it('a mixed digest renders the valid link and degrades only the hostile one', () => {
    const input: DigestRenderInput = {
      alerts: [
        {
          entityName: 'Acme',
          signalType: 'earnings',
          summary: 'Good article',
          score: 0.9,
          url: 'https://example.com/good',
          createdAt: '2026-11-10T12:00:00Z',
        },
        {
          entityName: 'Acme',
          signalType: 'news',
          summary: 'Hostile article',
          score: 0.8,
          url: 'javascript:alert(1)',
          createdAt: '2026-11-09T12:00:00Z',
        },
      ],
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '',
      siteUrl: 'https://example.com',
    };
    const html = renderDigestHtml(input);
    expect(html).toContain('href="https://example.com/good"');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('Hostile article');
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('(link unavailable)');
  });
});

describe('digest item deep links + source/date meta line', () => {
  const alert: DigestAlert = {
    entityName: 'Acme Games',
    signalType: 'acquisition',
    summary: 'Acme Games acquires Pixel Forge.',
    score: 0.93,
    url: 'https://news.example.com/story',
    createdAt: '2026-11-17T09:00:00.000Z',
    sourceName: 'The Game Business',
  };

  const input: DigestRenderInput = {
    alerts: [alert],
    unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
    footerAddress: '',
    siteUrl: 'https://example.com',
  };

  it('buildDigestCompanyUrl encodes the entity name and pins the scheme to https', () => {
    expect(buildDigestCompanyUrl('Acme Games', 'https://example.com')).toBe(
      'https://example.com/?company=Acme%20Games',
    );
    // trailing slash on the origin is normalised away
    expect(buildDigestCompanyUrl('Acme Games', 'https://example.com/')).toBe(
      'https://example.com/?company=Acme%20Games',
    );
    // reserved characters are URI-encoded, not emitted raw
    expect(buildDigestCompanyUrl('A & B/C?"#<x>', 'https://example.com')).toBe(
      'https://example.com/?company=A%20%26%20B%2FC%3F%22%23%3Cx%3E',
    );
    // a non-https origin yields no link rather than an insecure one
    expect(buildDigestCompanyUrl('Acme Games', 'http://example.com')).toBeNull();
    expect(buildDigestCompanyUrl('Acme Games', 'ftp://example.com')).toBeNull();
  });

  it('formatDigestDate renders a stable UTC short date', () => {
    expect(formatDigestDate('2026-11-17T23:30:00.000Z')).toBe('Nov 17');
    expect(formatDigestDate('2026-01-02T00:00:00.000Z')).toBe('Jan 2');
    expect(formatDigestDate(null)).toBeNull();
    expect(formatDigestDate('not-a-date')).toBeNull();
  });

  it('digestMetaLine joins source and date, tolerating a missing half', () => {
    expect(digestMetaLine(alert)).toBe('The Game Business · Nov 17');
    expect(digestMetaLine({ ...alert, sourceName: null })).toBe('Nov 17');
    expect(digestMetaLine({ ...alert, createdAt: null })).toBe('The Game Business');
    expect(digestMetaLine({ ...alert, sourceName: '  ', createdAt: null })).toBeNull();
  });

  it('links the company heading to the drawer deep link (accent, bold, not underlined)', () => {
    const html = renderDigestHtml(input);
    expect(html).toContain(
      '<a href="https://example.com/?company=Acme%20Games" class="c-acc" style="color:#77c4d9;font-weight:700;text-decoration:none;-webkit-text-decoration:none;">Acme Games</a>',
    );
  });

  it('links the summary to the article URL in a new tab', () => {
    const html = renderDigestHtml(input);
    expect(html).toContain(
      'href="https://news.example.com/story" target="_blank" rel="noopener noreferrer"',
    );
  });

  it('renders the muted source · date meta line without a relevance figure', () => {
    const html = renderDigestHtml(input);
    expect(html).toContain('The Game Business · Nov 17');
    expect(html).toContain('font-size:11px;line-height:15px;color:#9ca3af');
    expect(html).not.toContain('Relevance');
    expect(html).not.toContain('>93</span>');
  });

  it('escapes a hostile entity name inside the deep link and the heading', () => {
    const html = renderDigestHtml({
      ...input,
      alerts: [{ ...alert, entityName: '<img src=x onerror=alert(1)>' }],
    });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('onerror=alert(1)>');
    // raw angle brackets are percent-encoded in the href, escaped in the text
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('renders the deep link and meta line in the text part too', () => {
    const text = renderDigestText(input);
    expect(text).toContain('https://example.com/?company=Acme%20Games');
    expect(text).toContain('The Game Business · Nov 17');
    expect(text).toContain('https://news.example.com/story');
  });

  it('sample alerts carry a source/date meta line and point their links at the site root', () => {
    const samples = buildSampleDigestAlerts('https://terminal.example.com/');
    expect(samples).toHaveLength(3);
    for (const s of samples) {
      expect(s.sourceName).toBeTruthy();
      expect(s.url.startsWith('https://terminal.example.com/')).toBe(true);
      expect(digestMetaLine(s)).toMatch(/· Nov \d+/);
    }
    expect(digestMetaLine(samples[0])).toBe('The Game Business · Nov 17');
  });

  it('sample alerts carry ticker/isPublic (one public, one private) and a numeric relevance', () => {
    const samples = buildSampleDigestAlerts('https://terminal.example.com');
    expect(samples.length).toBeGreaterThanOrEqual(3);

    // Every sample carries the reader-facing relevance as a 0-100 integer.
    for (const s of samples) {
      expect(Number.isInteger(s.relevance)).toBe(true);
      expect(s.relevance).toBe(Math.round(s.score * 100));
    }

    // At least one public company with a ticker, and at least one private.
    const publicWithTicker = samples.filter(
      (s) => s.isPublic === true && typeof s.ticker === 'string' && s.ticker.length > 0,
    );
    const privateCos = samples.filter((s) => s.isPublic === false);
    expect(publicWithTicker.length).toBeGreaterThanOrEqual(1);
    expect(privateCos.length).toBeGreaterThanOrEqual(1);

    // Mixed signal types across the sample week.
    expect(new Set(samples.map((s) => s.signalType)).size).toBeGreaterThanOrEqual(2);

    // Content title + publication date are present so card 2 can render the
    // headline and the "Source · Mon DD" meta line without recomputing them.
    for (const s of samples) {
      expect(s.title).toBeTruthy();
      expect(s.publishedAt).toBeTruthy();
      expect(formatDigestDate(s.publishedAt)).not.toBeNull();
    }
  });
});

describe('digestRelevance', () => {
  it('rounds score*100 to a 0-100 integer', () => {
    expect(digestRelevance(0.93)).toBe(93);
    expect(digestRelevance(0.88)).toBe(88);
    expect(digestRelevance(0.005)).toBe(1);
    expect(digestRelevance(0)).toBe(0);
    expect(digestRelevance(1)).toBe(100);
  });

  it('clamps out-of-range and non-finite scores', () => {
    expect(digestRelevance(1.4)).toBe(100);
    expect(digestRelevance(-0.2)).toBe(0);
    expect(digestRelevance(Number.NaN)).toBe(0);
    expect(digestRelevance(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('digest redesign v2 — layout, truncation, escaping', () => {
  const mk = (over: Partial<DigestAlert> & { entityName: string }): DigestAlert => ({
    signalType: 'acquisition',
    summary: 'A headline',
    score: 0.9,
    url: 'https://example.com/a',
    createdAt: '2026-11-17T09:00:00.000Z',
    sourceName: 'The Verge',
    ...over,
  });

  const inputOf = (alerts: DigestAlert[]): DigestRenderInput => ({
    alerts,
    unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
    footerAddress: '',
    siteUrl: 'https://example.com',
  });

  // Ten stories across five companies, mixed signal types, mirroring the
  // 10-story Variant B mockup.
  const tenStories = (): DigestAlert[] => [
    mk({ entityName: 'Acme Games', signalType: 'acquisition', relevance: 93, summary: 'Acme Games acquires Pixel Forge for $120M in a cash-and-stock deal.', createdAt: '2026-11-17T09:00:00.000Z', sourceName: 'The Game Business', isPublic: false }),
    mk({ entityName: 'Northstar Interactive', signalType: 'fundraising', relevance: 88, summary: 'Northstar Interactive raises a $45M Series B led by Horizon Ventures.', createdAt: '2026-11-16T09:00:00.000Z', sourceName: 'PocketGamer.biz', isPublic: false }),
    mk({ entityName: 'Acme Games', signalType: 'product_launch', relevance: 84, summary: 'Acme Games opens its Pixel Forge studio pipeline with a first-party title slated for spring 2027 and more to follow.', createdAt: '2026-11-18T09:00:00.000Z', sourceName: 'GamesIndustry.biz', isPublic: false }),
    mk({ entityName: 'Cobalt Studios', signalType: 'layoffs', relevance: 81, summary: 'Cobalt Studios cuts 80 roles as its live-service project winds down.', createdAt: '2026-11-15T09:00:00.000Z', sourceName: 'GamesIndustry.biz', isPublic: false }),
    mk({ entityName: 'Kestrel Games', signalType: 'earnings', relevance: 79, summary: 'Kestrel Games reports Q3 bookings up 12% year on year and raises full-year guidance.', createdAt: '2026-11-17T10:00:00.000Z', sourceName: 'Business Wire', ticker: 'KSTR', isPublic: true }),
    mk({ entityName: 'Acme Games', signalType: 'leadership', relevance: 71, summary: 'Acme Games names a new CFO from Vector Entertainment.', createdAt: '2026-11-14T09:00:00.000Z', sourceName: 'The Game Business', isPublic: false }),
    mk({ entityName: 'Acme Games', signalType: 'regulatory', relevance: 66, summary: 'Regulators open a review of Acme Games loot-box disclosures in two EU markets.', createdAt: '2026-11-13T09:00:00.000Z', sourceName: 'Eurogamer', isPublic: false }),
    mk({ entityName: 'Halcyon Digital', signalType: 'product_launch', relevance: 62, summary: 'Halcyon Digital ships cloud saves to its three top titles.', createdAt: '2026-11-10T09:00:00.000Z', sourceName: 'Pocket Gamer', isPublic: false }),
    mk({ entityName: 'Northstar Interactive', signalType: 'platform_change', relevance: 58, summary: 'Northstars storefront partner changes revenue-share terms for mid-size publishers from January.', createdAt: '2026-11-12T09:00:00.000Z', sourceName: 'PocketGamer.biz', isPublic: false }),
    mk({ entityName: 'Halcyon Digital', signalType: 'macro', relevance: 52, summary: 'Halcyon Digital flags currency headwinds in its European revenue outlook.', createdAt: '2026-11-11T09:00:00.000Z', sourceName: 'Financial Times', isPublic: false }),
  ];

  const noopenerCount = (html: string) => (html.match(/rel="noopener noreferrer"/g) ?? []).length;

  it('uses the full product name as the header wordmark and never the bare AST', () => {
    const html = renderDigestHtml(inputOf(buildSampleDigestAlerts('https://example.com')));
    expect(html).toContain(
      '<span class="c-brand" style="color:#6decb9;font-weight:700;">Always Scheming Terminal</span>',
    );
    expect(html).toContain('WEEKLY DIGEST');
    expect(html).not.toMatch(/>\s*AST\s*</);
    expect(html).not.toContain('AST weekly');
    expect(renderDigestText(inputOf(buildSampleDigestAlerts('https://example.com')))).not.toContain(
      'AST',
    );
  });

  it("uses the Terminal's mono typography and drops the AI-looking sans default", () => {
    const html = renderDigestHtml(inputOf(buildSampleDigestAlerts('https://example.com')));
    // The whole digest inherits JetBrains Mono (the app's UI face) with system
    // monospace fallbacks — the same stack the Terminal renders in.
    expect(html).toContain(
      "font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,'Courier New',monospace",
    );
    // The outer wrapper table carries the family so every row inherits it.
    expect(html).toMatch(
      /class="c-txt" style="width:100%;max-width:600px;font-family:'JetBrains Mono'/,
    );
    // No system-ui / Segoe / Inter-style default remains anywhere.
    expect(html).not.toContain('sans-serif');
    expect(html).not.toContain('Segoe UI');
    expect(html).not.toContain('system-ui');
    // The web font loads from Google Fonts exactly as layout.tsx does; clients
    // that strip it (Gmail) fall back to the system monospace stack above.
    expect(html).toContain(
      '<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">',
    );
  });

  it('moves the signal chip to the bottom-right of each story row (Variant A)', () => {
    const html = renderDigestHtml(inputOf(buildSampleDigestAlerts('https://example.com')));
    // Chip is no longer inline before the headline.
    expect(html).not.toMatch(/<p style="margin:0;font-size:15px;line-height:21px;"><span class="chip-/);
    // It sits in a right-aligned, nowrap cell on the meta row.
    expect(html).toMatch(
      /<td align="right" style="padding-left:8px;white-space:nowrap;vertical-align:middle;"><span class="chip-/,
    );
    expect(html).toContain('The Game Business · Nov 17');
  });

  it('moves the signal chip to the bottom-right of each story row (Variant B)', () => {
    const html = renderDigestHtml(inputOf(tenStories()));
    expect(html).not.toMatch(/<p style="margin:0;font-size:15px;line-height:21px;"><span class="chip-/);
    expect(html).toMatch(
      /<td align="right" style="padding-left:8px;white-space:nowrap;vertical-align:middle;"><span class="chip-/,
    );
    expect(html).not.toContain('Relevance');
  });

  it('HTML snapshot — 3-story sample renders Variant A (grouped)', () => {
    const html = renderDigestHtml(inputOf(buildSampleDigestAlerts('https://example.com')));
    expect(html).not.toContain('MOST RELEVANT FIRST');
    expect(html).toMatchSnapshot();
  });

  it('HTML snapshot — 10-story sample renders Variant B (flat)', () => {
    const html = renderDigestHtml(inputOf(tenStories()));
    expect(html).toContain('MOST RELEVANT FIRST');
    expect(html).toMatchSnapshot();
  });

  it('selects Variant A at <= 8 stories and Variant B above 8', () => {
    const eight = Array.from({ length: DIGEST_VARIANT_A_MAX }, (_, i) =>
      mk({ entityName: `Co ${i}`, relevance: 90 - i, url: `https://example.com/${i}` }),
    );
    const nine = Array.from({ length: DIGEST_VARIANT_A_MAX + 1 }, (_, i) =>
      mk({ entityName: `Co ${i}`, relevance: 90 - i, url: `https://example.com/${i}` }),
    );
    expect(renderDigestHtml(inputOf(eight))).not.toContain('MOST RELEVANT FIRST');
    expect(renderDigestHtml(inputOf(nine))).toContain('MOST RELEVANT FIRST');
  });

  it('computes the hero line and the week label', () => {
    const html = renderDigestHtml(inputOf(buildSampleDigestAlerts('https://example.com')));
    expect(html).toContain('3 updates across 3 companies this week');
    expect(html).toContain('Week of Nov 16 &middot; most relevant first');
    expect(digestHeroTitle(1, 1)).toBe('1 update across 1 company this week');
  });

  it('orders stories by relevance desc, then newest, then company name', () => {
    const alerts = [
      mk({ entityName: 'Zeta', relevance: 50, createdAt: '2026-01-01T00:00:00.000Z' }),
      mk({ entityName: 'Alpha', relevance: 50, createdAt: '2026-01-02T00:00:00.000Z' }),
      mk({ entityName: 'Alpha', relevance: 50, createdAt: '2026-01-01T00:00:00.000Z' }),
      mk({ entityName: 'Beta', relevance: 99, createdAt: '2026-01-01T00:00:00.000Z' }),
    ];
    const order = sortDigestAlerts(alerts).map((a) => `${a.entityName}:${a.createdAt}`);
    expect(order[0]).toBe('Beta:2026-01-01T00:00:00.000Z');
    // same relevance -> newest first, then company name asc
    expect(order[1]).toBe('Alpha:2026-01-02T00:00:00.000Z');
    expect(order[2]).toBe('Alpha:2026-01-01T00:00:00.000Z');
    expect(order[3]).toBe('Zeta:2026-01-01T00:00:00.000Z');
    // grouping preserves the flat order: Beta's top story, then Alpha, then Zeta
    expect(groupSortedDigestAlerts(alerts).map(([e]) => e)).toEqual(['Beta', 'Alpha', 'Zeta']);
  });

  it('clamps at 85/86 chars on a word boundary', () => {
    expect(DIGEST_HEADLINE_MAX).toBe(85);
    // Exactly 85 chars is untouched, no ellipsis.
    const exactly = 'x'.repeat(DIGEST_HEADLINE_MAX);
    expect(clampHeadline(exactly)).toBe(exactly);
    // 86 chars clamps. A word that straddles the boundary is dropped whole.
    const long = 'Word '.repeat(40).trim(); // 199 chars
    const clamped = clampHeadline(long);
    expect(clamped.length).toBeLessThanOrEqual(DIGEST_HEADLINE_MAX);
    expect(clamped.endsWith('…')).toBe(true);
    expect(clamped).not.toContain('  ');
    expect(clamped).not.toMatch(/\s…$/);
    // 86 chars with a breakable space: cut at the last space before 85.
    const sentence = `${'a'.repeat(80)} bbbbb`; // 86 chars
    expect(clampHeadline(sentence)).toBe(`${'a'.repeat(80)}…`);
    // Short input is untouched, no ellipsis.
    expect(clampHeadline('Short headline')).toBe('Short headline');
  });

  it('never splits a surrogate pair or a literal HTML entity when clamping', () => {
    // 83 ASCII + emoji (2 code units) + more => 89 chars; the cut at 84 lands
    // exactly between the surrogate halves, so the emoji must be dropped whole.
    const emoji = `${'a'.repeat(83)}😀tail`;
    const clamped = clampHeadline(emoji);
    expect(clamped).toBe(`${'a'.repeat(83)}…`);
    expect(clamped).not.toContain('\uFFFD');
    // A literal entity must not be cut mid-way.
    const entity = `${'b'.repeat(80)}&amp; more`;
    const entityClamped = clampHeadline(entity);
    expect(entityClamped).not.toMatch(/&(?:[a-z]*)$/);
    expect(entityClamped.endsWith('…')).toBe(true);
  });

  it('caps a company at 3 stories then links the overflow (Variant A)', () => {
    const five = Array.from({ length: 5 }, (_, i) =>
      mk({ entityName: 'Acme Games', relevance: 90 - i, url: `https://example.com/${i}`, createdAt: `2026-11-1${i}T09:00:00.000Z` }),
    );
    const html = renderDigestHtml(inputOf(five));
    expect(noopenerCount(html)).toBe(DIGEST_PER_COMPANY_MAX);
    expect(html).toContain('+2 more Acme Games updates in Terminal');
  });

  it('caps the whole digest at 15 stories then links See all N (Variant B)', () => {
    const twenty = Array.from({ length: 20 }, (_, i) =>
      mk({ entityName: `Co ${i}`, relevance: 100 - i, url: `https://example.com/${i}` }),
    );
    const html = renderDigestHtml(inputOf(twenty));
    expect(noopenerCount(html)).toBe(DIGEST_TOTAL_MAX);
    expect(html).toContain('See all 20 updates');
  });

  it('renders the preheader from the top story', () => {
    const pre = renderDigestPreheader(buildSampleDigestAlerts('https://example.com'));
    expect(pre).toContain('Acme Games acquires Pixel Forge');
    expect(pre).toContain('Also:');
  });

  it('escapes <script>, quotes and & in summary, entity and source', () => {
    const html = renderDigestHtml(
      inputOf([
        mk({
          entityName: '<script>Acme</script>',
          summary: 'A & B <script>alert(1)</script> "quoted"',
          sourceName: 'Q"uote & <b>bold</b>',
        }),
      ]),
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('</script>');
    expect(html).toContain('&lt;script&gt;Acme&lt;/script&gt;');
    expect(html).toContain('A &amp; B &lt;script&gt;alert(1)&lt;/script&gt; &quot;quoted&quot;');
    expect(html).toContain('Q&quot;uote &amp; &lt;b&gt;bold&lt;/b&gt;');
  });

  it('never puts javascript:, data: or http: article URLs in an href', () => {
    for (const url of [
      'javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD4=',
      'http://insecure.example/article',
    ]) {
      const html = renderDigestHtml(inputOf([mk({ entityName: 'Acme', url })]));
      expect(html).not.toMatch(/href="(?:javascript:|data:|http:\/\/)/i);
      expect(html).toContain('A headline');
    }
  });

  it('keeps both layouts under the ~102KB Gmail clip', () => {
    const longSummary = `${'long headline text '.repeat(12)}`;
    const eight = Array.from({ length: 8 }, (_, i) =>
      mk({ entityName: `Company ${i}`, summary: longSummary, relevance: 90 - i, url: `https://example.com/${i}` }),
    );
    const twenty = Array.from({ length: 20 }, (_, i) =>
      mk({ entityName: `Company ${i % 6}`, summary: longSummary, relevance: 100 - i, url: `https://example.com/${i}` }),
    );
    expect(renderDigestHtml(inputOf(eight)).length).toBeLessThan(100 * 1024);
    expect(renderDigestHtml(inputOf(twenty)).length).toBeLessThan(100 * 1024);
  });

  it('keeps the unsubscribe URL and RFC 8058 headers unchanged', () => {
    expect(buildDigestUnsubHeaders('tok', 'https://example.com')).toEqual({
      'List-Unsubscribe': '<https://example.com/unsubscribe?token=tok>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    const html = renderDigestHtml(inputOf([mk({ entityName: 'Acme' })]));
    expect(html).toContain('href="https://example.com/unsubscribe?token=xyz"');
  });
});

describe('digest no-underline affordances + link contrast', () => {
  const anchors = (html: string) => [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  const FOOTER = /href="https:\/\/example\.com\/(profile|unsubscribe)/;

  const aInput = (alerts: DigestAlert[]): DigestRenderInput => ({
    alerts,
    unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
    footerAddress: '1 Terminal Way, Neo Baku',
    siteUrl: 'https://example.com',
  });

  const story = (over: Partial<DigestAlert> & { entityName: string }): DigestAlert => ({
    signalType: 'acquisition',
    summary: 'A headline',
    score: 0.9,
    url: 'https://news.example.com/story',
    createdAt: '2026-11-17T09:00:00.000Z',
    sourceName: 'The Verge',
    ...over,
  });

  it('headline link is primary-weight, not underlined, with a nowrap accent arrow', () => {
    const html = renderDigestHtml(aInput([story({ entityName: 'Acme Games' })]));
    expect(html).toContain(
      '<a href="https://news.example.com/story" target="_blank" rel="noopener noreferrer" class="c-txt" style="color:#d4d4d4;text-decoration:none;-webkit-text-decoration:none;font-weight:600;font-size:15px;line-height:21px;">',
    );
    expect(html).toContain(
      '<span class="c-acc" style="color:#77c4d9;white-space:nowrap;">&nbsp;&#8599;</span>',
    );
  });

  it('underlines ONLY the footer links — never headlines/company/button (Variant A)', () => {
    const html = renderDigestHtml(aInput(buildSampleDigestAlerts('https://example.com')));
    const tags = anchors(html);
    const underlined = tags.filter((t) => /text-decoration:underline/.test(t));
    expect(underlined).toHaveLength(2);
    for (const t of underlined) expect(t).toMatch(FOOTER);
    for (const t of tags.filter((t) => !FOOTER.test(t))) {
      expect(t).toContain('text-decoration:none');
    }
  });

  it('drops the underline on the +N more overflow link (Variant A)', () => {
    const five = Array.from({ length: 5 }, (_, i) =>
      story({
        entityName: 'Acme Games',
        relevance: 90 - i,
        url: `https://news.example.com/${i}`,
        createdAt: `2026-11-1${i}T09:00:00.000Z`,
      }),
    );
    const html = renderDigestHtml(aInput(five));
    expect(html).toContain('+2 more Acme Games updates in Terminal');
    const tags = anchors(html);
    const underlined = tags.filter((t) => /text-decoration:underline/.test(t));
    expect(underlined).toHaveLength(2);
    for (const t of underlined) expect(t).toMatch(FOOTER);
    for (const t of tags.filter((t) => !FOOTER.test(t))) {
      expect(t).toContain('text-decoration:none');
    }
  });

  it('underlines ONLY the footer links across 15 ranked rows + See all (Variant B)', () => {
    const twenty = Array.from({ length: 20 }, (_, i) =>
      story({
        entityName: `Co ${i}`,
        relevance: 100 - i,
        url: `https://news.example.com/${i}`,
      }),
    );
    const html = renderDigestHtml(aInput(twenty));
    expect(html).toContain('See all 20 updates');
    const tags = anchors(html);
    const underlined = tags.filter((t) => /text-decoration:underline/.test(t));
    expect(underlined).toHaveLength(2);
    for (const t of underlined) expect(t).toMatch(FOOTER);
    for (const t of tags.filter((t) => !FOOTER.test(t))) {
      expect(t).toContain('text-decoration:none');
    }
  });

  it('footer Manage watchlist / Unsubscribe links keep the underline', () => {
    const html = renderDigestHtml(aInput(buildSampleDigestAlerts('https://example.com')));
    expect(html).toContain(
      'class="c-acc u" style="color:#77c4d9;text-decoration:underline;-webkit-text-decoration:underline;">Manage watchlist</a>',
    );
    expect(html).toContain(
      'class="c-acc u" style="color:#77c4d9;text-decoration:underline;-webkit-text-decoration:underline;">Unsubscribe</a>',
    );
  });

  it('keeps the footer postal address quiet, last and resistant to auto-link styling', () => {
    const html = renderDigestHtml(aInput(buildSampleDigestAlerts('https://example.com')));
    expect(html).toContain('class="c-addr gmail-hide"');
    expect(html).toContain('font-size:11px;line-height:15px;color:#4a4a55');
    expect(html).toContain('x-apple-data-detectors="false"');
    expect(html).toContain('a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;');
    expect(html).toContain('.gmail-hide{color:inherit !important;text-decoration:none !important;}');
    // Light-theme override stays deliberately low contrast.
    expect(html).toContain('.c-addr{color:#9a9aa5 !important;}');
    // Address is the final line, after the Manage/Unsubscribe links.
    const addressAt = html.indexOf('1 Terminal Way, Neo Baku');
    const linksAt = html.indexOf('Manage watchlist');
    expect(addressAt).toBeGreaterThan(linksAt);
    expect(html.slice(addressAt)).toContain('</td></tr>');
  });

  // WCAG 2.x relative-luminance contrast helper.
  const chan = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = (hex: string) => {
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
  };
  const contrast = (a: string, b: string) => {
    const la = lum(a);
    const lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };

  it('the accent + primary link colours meet WCAG AA (>= 4.5) on both themes', () => {
    const cases: [string, string, string][] = [
      ['accent link on dark page', '#77c4d9', '#0a0a0f'],
      ['accent link on dark card', '#77c4d9', '#1e1e1e'],
      ['accent link on light card', '#0e7490', '#ffffff'],
      ['accent link on light page', '#0e7490', '#f4f5f7'],
      ['button text', '#ffffff', '#0e7490'],
      ['primary headline on dark', '#d4d4d4', '#0a0a0f'],
      ['primary headline on light', '#1a1a1a', '#ffffff'],
    ];
    for (const [label, fg, bg] of cases) {
      expect(contrast(fg, bg), label).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('the email button', () => {
  it('is white on dark teal inline, with no theme classes that could turn it pale', () => {
    const html = emailButton('https://t.example/?a=1&amp;b=2', 'Read & go');
    expect(html).toContain('href="https://t.example/?a=1&amp;b=2"');
    expect(html).toContain('Read &amp; go');
    expect(html).toMatch(/background:#0e7490;/);
    expect(html).toMatch(/color:#ffffff;/);
    expect(html).not.toContain('#77c4d9');
  });
});

describe('digest CTA — value-led copy + allowlisted destination', () => {
  const mk = (over: Partial<DigestAlert> & { entityName: string }): DigestAlert => ({
    signalType: 'acquisition',
    summary: 'A headline',
    score: 0.9,
    relevance: 90,
    url: 'https://news.example.com/story',
    createdAt: '2026-11-17T09:00:00.000Z',
    ...over,
  });
  const inputOf = (alerts: DigestAlert[], siteUrl = 'https://example.com'): DigestRenderInput => ({
    alerts,
    unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
    footerAddress: '',
    siteUrl,
  });

  it('computes plural, singular and one-company labels', () => {
    expect(digestCtaLabel(3, ['Acme', 'Beta', 'Cobalt'])).toBe('Catch up on 3 updates');
    expect(digestCtaLabel(1, ['Acme', 'Beta'])).toBe('Catch up on 1 update');
    expect(digestCtaLabel(5, ['Acme Games'])).toBe("See what's new at Acme Games");
    expect(digestCtaLabel(1, ['Acme Games'])).toBe("See what's new at Acme Games");
  });

  it('renders the computed label in the primary CTA', () => {
    const html = renderDigestHtml(
      inputOf([
        mk({ entityName: 'Acme' }),
        mk({ entityName: 'Beta' }),
        mk({ entityName: 'Cobalt' }),
      ]),
    );
    expect(html).toContain('Catch up on 3 updates &rarr;');
    expect(html).not.toContain('Open in Terminal');

    const one = renderDigestHtml(inputOf([mk({ entityName: 'Acme' })]));
    expect(one).toContain('See what&#39;s new at Acme &rarr;');

    const oneStoryTwoCos = renderDigestHtml(
      inputOf([mk({ entityName: 'Acme' }), mk({ entityName: 'Beta' })]),
    );
    expect(oneStoryTwoCos).toContain('Catch up on 2 updates &rarr;');
  });

  it('points both CTAs at the allowlisted Signals/Watchlist destination', () => {
    const html = renderDigestHtml(
      inputOf(Array.from({ length: 20 }, (_, i) => mk({ entityName: `Co ${i}` }))),
    );
    const href = 'https://example.com/?view=signals&amp;filter=watchlist';
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain('See all 20 updates &rarr;');
    // No other query params are ever emitted.
    expect(buildDigestCtaUrl('https://example.com')).toBe(
      'https://example.com/?view=signals&filter=watchlist',
    );
    expect(DIGEST_CTA_VIEW).toBe('signals');
    expect(DIGEST_CTA_FILTER).toBe('watchlist');
  });

  it('falls back to the site root for a non-https origin', () => {
    expect(buildDigestCtaUrl('http://example.com')).toBeNull();
    const html = renderDigestHtml(inputOf([mk({ entityName: 'Acme' })], 'http://example.com'));
    expect(html).toContain('href="http://example.com/"');
    expect(html).not.toContain('view=signals');
  });

  it('keeps the text/plain CTA wording in sync', () => {
    const text = renderDigestText(
      inputOf([
        mk({ entityName: 'Acme' }),
        mk({ entityName: 'Beta' }),
        mk({ entityName: 'Cobalt' }),
      ]),
    );
    expect(text).toContain('Catch up on 3 updates');
    expect(text).toContain('https://example.com/?view=signals&filter=watchlist');
  });
});

describe('buildSampleDigestAlerts — larger, varied sets (admin digest test)', () => {
  const SITE = 'https://terminal.example.com';

  it('defaults to 3 and clamps the requested count to 1..40', () => {
    expect(buildSampleDigestAlerts(SITE)).toHaveLength(DIGEST_TEST_DEFAULT_STORIES);
    expect(buildSampleDigestAlerts(SITE)).toHaveLength(3);

    for (const [input, expected] of [
      [0, 1],
      [1, 1],
      [3, 3],
      [8, 8],
      [9, 9],
      [15, 15],
      [25, 25],
      [40, 40],
      [41, 40],
      [999, 40],
      [-5, 1],
      [3.7, 3],
      ['25', 25],
      ['abc', 3],
    ] as [unknown, number][]) {
      expect(buildSampleDigestAlerts(SITE, input as number)).toHaveLength(expected);
    }
  });

  it('clampStoryCount handles garbage and defaults', () => {
    expect(clampStoryCount(undefined)).toBe(3);
    expect(clampStoryCount(null)).toBe(3);
    expect(clampStoryCount('')).toBe(3);
    expect(clampStoryCount('nope')).toBe(3);
    expect(clampStoryCount(Number.NaN)).toBe(3);
    expect(clampStoryCount('12')).toBe(12);
    expect(clampStoryCount('12abc')).toBe(3);
    expect(clampStoryCount(40.9)).toBe(40);
    expect(clampStoryCount(DIGEST_TEST_MAX_STORIES + 50)).toBe(DIGEST_TEST_MAX_STORIES);
  });

  it('is deterministic — the same request renders byte-identical stories', () => {
    expect(buildSampleDigestAlerts(SITE, 25)).toEqual(buildSampleDigestAlerts(SITE, 25));
    // …and a larger set shares the exact prefix of the smaller one.
    const small = buildSampleDigestAlerts(SITE, 8);
    const big = buildSampleDigestAlerts(SITE, 25);
    expect(big.slice(0, 8)).toEqual(small);
  });

  it('sample stories are realistic headlines without a SAMPLE prefix', () => {
    for (const a of buildSampleDigestAlerts(SITE, 40)) {
      expect(a.summary).not.toContain('SAMPLE');
      expect(a.summary.length).toBeGreaterThanOrEqual(20);
      expect(a.url).toContain('https://terminal.example.com');
      expect(a.sourceName).toBeTruthy();
      expect(formatDigestDate(a.publishedAt ?? a.createdAt)).not.toBeNull();
      expect(Number.isInteger(a.relevance)).toBe(true);
    }
  });

  it('mixes public (ticker) and private companies and spans all signal types (incl. unknown/other)', () => {
    const samples = buildSampleDigestAlerts(SITE, 40);
    expect(samples.some((s) => s.isPublic === true && !!s.ticker)).toBe(true);
    expect(samples.some((s) => s.isPublic === false)).toBe(true);
    const types = new Set(samples.map((s) => s.signalType));
    expect(types.has('unknown')).toBe(true);
    expect(types.has('other')).toBe(true);
    expect(types.size).toBeGreaterThanOrEqual(8);
  });

  it('includes long (>110 char), short, and nasty (quotes/&/angles/emoji/non-latin) headlines', () => {
    const samples = buildSampleDigestAlerts(SITE, 40);
    const raw = samples.map((s) => s.summary);
    expect(raw.some((s) => s.length > DIGEST_HEADLINE_MAX)).toBe(true);
    expect(raw.some((s) => s.length <= 40)).toBe(true);
    expect(raw.some((s) => s.includes('&') && s.includes('<') && s.includes('"'))).toBe(true);
    expect(raw.some((s) => /[\u{1F300}-\u{1FAFF}]/u.test(s))).toBe(true);
    expect(raw.some((s) => /[^\x00-\x7F]/.test(s))).toBe(true);
  });

  it('selects Variant A at 8 stories and Variant B at 9 (via the sample set)', () => {
    const inputOf = (alerts: DigestAlert[]): DigestRenderInput => ({
      alerts,
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '',
      siteUrl: 'https://example.com',
    });
    expect(renderDigestHtml(inputOf(buildSampleDigestAlerts('https://example.com', 8)))).not.toContain(
      'MOST RELEVANT FIRST',
    );
    expect(renderDigestHtml(inputOf(buildSampleDigestAlerts('https://example.com', 9)))).toContain(
      'MOST RELEVANT FIRST',
    );
  });

  it('drives the 3-per-company cap + "+N more" at 8 stories (Variant A)', () => {
    const html = renderDigestHtml({
      alerts: buildSampleDigestAlerts('https://example.com', 8),
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '',
      siteUrl: 'https://example.com',
    });
    expect(html).toMatch(/\+1 more Acme Games update in Terminal/);
  });

  it('drives the 15-story cap + "See all N" at 25 and 40 (Variant B)', () => {
    const inputOf = (n: number): DigestRenderInput => ({
      alerts: buildSampleDigestAlerts('https://example.com', n),
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '',
      siteUrl: 'https://example.com',
    });
    expect(renderDigestHtml(inputOf(25))).toContain('See all 25 updates');
    expect(renderDigestHtml(inputOf(40))).toContain('See all 40 updates');
  });

  it('escapes the nasty sample headlines (no raw markup reaches the HTML)', () => {
    const html = renderDigestHtml({
      alerts: buildSampleDigestAlerts('https://example.com', 40),
      unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
      footerAddress: '',
      siteUrl: 'https://example.com',
    });
    expect(html).toContain('&lt;non-binding&gt;');
    expect(html).toContain('&amp;');
    expect(html).not.toContain('<non-binding>');
    // The `&`-bearing + non-latin company names are escaped / preserved safely.
    expect(html).toContain('Kite &amp; Reel');
    expect(html).toContain('九龍互動');
    expect(html).not.toMatch(/<script/i);
  });
});

// ---------------------------------------------------------------------------
// Card t_890dd507 — segment-sourced digest items keep their reason after fan-out.
//
// Talib's QA card (t_6eea0a49) found that the reason tag was stripped at fan-out,
// so segment items rendered as "On your watchlist". This exercises the full
// read-back path: a persisted `alert_events` row (source/segment, migration 024)
// → `buildDigestAlerts` → the rendered reason copy.
// ---------------------------------------------------------------------------
describe('segment-aware digest integration (t_890dd507)', () => {
  const entities = [{ id: 'ent-1', canonical_name: 'Sony' }];
  const signals = [{ id: 'sig-1', summary: 'Sony acquires a studio', content_id: 'c-1' }];
  const content = [
    { id: 'c-1', url: 'https://example.com/story', source_name: 'The Game Business' },
  ];

  /** A pending alert row as read back from `alert_events` after fan-out. */
  const row = (over: Partial<PendingAlertRow> = {}): PendingAlertRow => ({
    id: 'al-1',
    user_id: 'u1',
    signal_id: 'sig-1',
    entity_id: 'ent-1',
    signal_type: 'acquisition',
    score: 0.9,
    created_at: '2026-11-17T09:00:00.000Z',
    ...over,
  });

  const input = (alerts: DigestAlert[]): DigestRenderInput => ({
    alerts,
    unsubscribeUrl: 'https://example.com/unsubscribe?token=xyz',
    siteUrl: 'https://example.com',
  });

  it('carries a persisted segment source/segment onto the rendered item', () => {
    const out = buildDigestAlerts(
      [row({ source: 'segment', segment: 'Platform Holders & Big Tech' })],
      entities,
      signals,
      content,
    );
    expect(out[0].source).toBe('segment');
    expect(out[0].segment).toBe('Platform Holders & Big Tech');
    expect(digestItemReason(out[0])).toBe('Because you follow Platform Holders & Big Tech');

    const html = renderDigestHtml(input(out));
    expect(html).toContain('Because you follow Platform Holders &amp; Big Tech');
    expect(html).not.toContain('On your watchlist');
    expect(renderDigestText(input(out))).toContain(
      'Because you follow Platform Holders & Big Tech',
    );
  });

  it('treats a persisted watchlist source as "On your watchlist"', () => {
    const out = buildDigestAlerts(
      [row({ source: 'watchlist', segment: null })],
      entities,
      signals,
      content,
    );
    expect(out[0].source).toBe('watchlist');
    expect(out[0].segment).toBeNull();
    expect(digestItemReason(out[0])).toBe('On your watchlist');
  });

  it('legacy rows written before the tag existed (no source) render unchanged', () => {
    const out = buildDigestAlerts([row()], entities, signals, content);
    expect(out[0].source).toBe('watchlist');
    expect(out[0].segment).toBeNull();
    const html = renderDigestHtml(input(out));
    expect(html).toContain('On your watchlist');
    expect(html).not.toContain('segments');
  });

  it('a mixed digest labels each item by its own persisted source', () => {
    const out = buildDigestAlerts(
      [
        row({ id: 'al-w', source: 'watchlist', segment: null }),
        row({
          id: 'al-s',
          entity_id: 'ent-1',
          source: 'segment',
          segment: 'Major Western Publishers',
        }),
      ],
      entities,
      signals,
      content,
    );
    const html = renderDigestHtml(input(out));
    expect(html).toContain('On your watchlist');
    expect(html).toContain('Because you follow Major Western Publishers');
  });
});

describe('digest agent call to action', () => {
  const alerts = buildSampleDigestAlerts('https://example.com');
  const input: DigestRenderInput = {
    alerts,
    unsubscribeUrl: 'https://terminal.example.com/unsubscribe?token=t',
    siteUrl: 'https://terminal.example.com',
  };

  it('closes the HTML digest with a card pointing at the MCP server, a key and the setup guide, before the footer', () => {
    const html = renderDigestHtml(input);
    expect(html).toContain('Dig deeper: point your agent here.');
    expect(html).toContain('https://terminal.example.com/api/mcp');
    expect(html).toContain('href="https://terminal.example.com/profile#plan"');
    expect(html).toContain('href="https://terminal.example.com/llms.txt"');
    expect(html.indexOf('point your agent here')).toBeLessThan(html.indexOf('Manage watchlist'));
  });

  it('uses a company from this digest in the example question, escaped', () => {
    const html = renderDigestHtml(input);
    const first = [...new Set(alerts.map((a) => a.entityName))].sort((a, b) => a.localeCompare(b))[0];
    expect(html).toContain(`going on with ${first}?`);
    const tricky = renderDigestHtml({
      ...input,
      alerts: [{ ...alerts[0], entityName: '<b>Evil & Co</b>' }],
    });
    expect(tricky).not.toContain('<b>Evil');
    expect(tricky).toContain('&lt;b&gt;Evil &amp; Co&lt;/b&gt;');
  });

  it('carries the same call to action in the plain-text part', () => {
    const text = renderDigestText(input);
    expect(text).toContain('Dig deeper: point your agent here.');
    expect(text).toContain('MCP server: https://terminal.example.com/api/mcp');
    expect(text).toContain('API key: https://terminal.example.com/profile#plan');
    expect(text.indexOf('point your agent here')).toBeLessThan(text.indexOf('Unsubscribe:'));
  });
});
