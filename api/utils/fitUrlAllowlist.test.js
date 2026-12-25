import { describe, it, expect, vi, afterEach } from 'vitest';
import { assertAllowedGarminUrl, assertAllowedFitDownloadUrl } from './fitUrlAllowlist.js';
import { downloadAndParseFitFile } from './fitParser.js';

describe('fitUrlAllowlist', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('allows official HTTPS Garmin hosts', () => {
    expect(assertAllowedGarminUrl('https://apis.garmin.com/wellness-api/rest/activityFile?id=1').hostname)
      .toBe('apis.garmin.com');
    expect(assertAllowedGarminUrl('https://connectapi.garmin.com/file.fit').hostname)
      .toBe('connectapi.garmin.com');
  });

  it('allows official HTTPS Wahoo and COROS hosts for FIT downloads', () => {
    expect(assertAllowedFitDownloadUrl('https://cdn.wahooligan.com/workouts/123.fit').hostname)
      .toBe('cdn.wahooligan.com');
    expect(assertAllowedFitDownloadUrl('https://open.coros.com/v2/fit/abc.fit').hostname)
      .toBe('open.coros.com');
  });

  it('blocks non-HTTPS, credentials-in-URL, IP literals, and spoofed suffixes', () => {
    const blocked = [
      'http://apis.garmin.com/file.fit',
      'https://evil.com/file.fit',
      'https://garmin.com.evil.com/file.fit',
      'https://evilgarmin.com/file.fit',
      'https://apis.garmin.com@evil.com/file.fit',
      'https://user:pass@apis.garmin.com/file.fit',
      'https://169.254.169.254/latest/meta-data/',
      'https://127.0.0.1/internal',
      'not-a-url',
    ];
    for (const url of blocked) {
      expect(() => assertAllowedGarminUrl(url)).toThrow();
      expect(() => assertAllowedFitDownloadUrl(url)).toThrow();
    }
  });

  it('rejects non-Garmin allowlisted hosts in assertAllowedGarminUrl', () => {
    expect(() => assertAllowedGarminUrl('https://cdn.wahooligan.com/file.fit')).toThrow(/Disallowed Garmin URL host/);
  });

  it('prevents downloadAndParseFitFile from calling fetch on disallowed URLs', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await downloadAndParseFitFile('https://attacker.example/steal-token', 'secret-bearer-token');
    expect(result.error).toMatch(/Invalid download URL/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
