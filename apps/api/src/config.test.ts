import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { csvCell } from './services/planning.service.js';

const base = { JWT_ACCESS_SECRET: 'a-real-random-secret-with-enough-length-1234' };

describe('loadConfig', () => {
  it('rejects short secrets', () => {
    expect(() => loadConfig({ JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('refuses placeholder secrets and insecure cookies in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', COOKIE_SECURE: 'true', JWT_ACCESS_SECRET: 'dev-only-placeholder-rejected-in-production' }),
    ).toThrow(/placeholder/);
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
    expect(loadConfig({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(true);
  });

  it('does not trust proxy headers unless configured', () => {
    expect(loadConfig(base).TRUST_PROXY_HOPS).toBe(0);
  });
});

describe('csvCell', () => {
  it('quotes separators and neutralises spreadsheet formulas', () => {
    expect(csvCell('n12')).toBe('n12');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
  });
});
