// Strict URL host allowlists for outbound server fetches that carry OAuth
// Bearer tokens (Garmin / Wahoo FIT downloads and Garmin callbackURL pulls).
// Prevents SSRF and Bearer-token exfiltration via untrusted webhook URLs.

const GARMIN_ALLOWED_SUFFIXES = ['.garmin.com'];
const GARMIN_ALLOWED_EXACT = new Set(['garmin.com']);

const FIT_DOWNLOAD_ALLOWED_SUFFIXES = [
  '.garmin.com',
  '.wahooligan.com',
  '.wahoofitness.com',
  '.coros.com',
];
const FIT_DOWNLOAD_ALLOWED_EXACT = new Set([
  'garmin.com',
  'wahooligan.com',
  'wahoofitness.com',
  'coros.com',
]);

function parseAndValidateHttpsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('URL is required');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Malformed URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Disallowed URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL must not contain credentials');
  }
  return parsed;
}

function matchesHostList(hostname, exactSet, suffixes) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (exactSet.has(host)) return true;
  return suffixes.some((suffix) => host.endsWith(suffix));
}

/**
 * Validate that a URL points to an official HTTPS Garmin host before sending
 * a user's Garmin OAuth Bearer token.
 *
 * @param {string} rawUrl
 * @returns {URL}
 */
export function assertAllowedGarminUrl(rawUrl) {
  const parsed = parseAndValidateHttpsUrl(rawUrl);
  if (!matchesHostList(parsed.hostname, GARMIN_ALLOWED_EXACT, GARMIN_ALLOWED_SUFFIXES)) {
    throw new Error(`Disallowed Garmin URL host: ${parsed.hostname}`);
  }
  return parsed;
}

/**
 * Validate that a FIT file download URL points to an allowlisted HTTPS
 * device-provider host before attaching an OAuth Bearer token.
 *
 * @param {string} rawUrl
 * @returns {URL}
 */
export function assertAllowedFitDownloadUrl(rawUrl) {
  const parsed = parseAndValidateHttpsUrl(rawUrl);
  if (!matchesHostList(parsed.hostname, FIT_DOWNLOAD_ALLOWED_EXACT, FIT_DOWNLOAD_ALLOWED_SUFFIXES)) {
    throw new Error(`Disallowed FIT download host: ${parsed.hostname}`);
  }
  return parsed;
}
