const DEFAULT_API_BASE = 'https://cadinal.win';
const DEFAULT_TIMEOUT_MS = 30_000;
const USER_AGENT = 'cadinal-readiness-action/1.0.0 (+https://github.com/jin-dalrae/cadinal-readiness-action)';

export function normalizeDomain(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (!parsed.hostname || !parsed.hostname.includes('.')) return '';
    return parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function normalizeMcpUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:') return '';
    if (!parsed.hostname || !parsed.hostname.includes('.')) return '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return '';
  }
}

async function fetchJsonWithTimeout(url, options = {}, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text.slice(0, 500) };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function extractApiError(data, status) {
  if (data && typeof data === 'object') {
    return data.message || data.error || `HTTP ${status}`;
  }
  return `HTTP ${status}`;
}

export async function gradeDomain(domainInput, options = {}) {
  const {
    apiBaseUrl = DEFAULT_API_BASE,
    refresh = false,
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  const domain = normalizeDomain(domainInput);
  if (!domain) {
    throw new Error(`Invalid public domain: "${domainInput}"`);
  }

  const base = apiBaseUrl.replace(/\/+$/, '');
  const postRes = await fetchJsonWithTimeout(
    `${base}/api/v1/grade`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain, ...(refresh ? { refresh: true } : {}) }),
    },
    fetchImpl,
    timeoutMs,
  );

  if (postRes.ok && postRes.data?.audit) {
    return { ...postRes.data, rateLimitFallback: false };
  }

  // On 429 rate limit, fall back to cached GET endpoint before failing
  if (postRes.status === 429) {
    const getRes = await fetchJsonWithTimeout(
      `${base}/api/v1/grade?domain=${encodeURIComponent(domain)}`,
      { method: 'GET' },
      fetchImpl,
      timeoutMs,
    );
    if (getRes.ok && getRes.data?.audit) {
      return { ...getRes.data, cached: true, rateLimitFallback: true };
    }
  }

  throw new Error(`Cadinal Agent-Readiness API failed (${postRes.status}): ${extractApiError(postRes.data, postRes.status)}`);
}

export async function gradeMcp(mcpUrlInput, options = {}) {
  const {
    apiBaseUrl = DEFAULT_API_BASE,
    refresh = false,
    listInDirectory = true,
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  const endpointUrl = normalizeMcpUrl(mcpUrlInput);
  if (!endpointUrl) {
    throw new Error(`Invalid public HTTPS MCP endpoint URL: "${mcpUrlInput}"`);
  }

  const base = apiBaseUrl.replace(/\/+$/, '');
  const body = {
    url: endpointUrl,
    ...(refresh ? { refresh: true } : {}),
    ...(listInDirectory === false ? { listInDirectory: false } : {}),
  };

  const postRes = await fetchJsonWithTimeout(
    `${base}/api/v1/grade-mcp`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    fetchImpl,
    timeoutMs,
  );

  if (postRes.ok && postRes.data?.audit) {
    return { ...postRes.data, rateLimitFallback: false };
  }

  if (postRes.status === 429) {
    const getRes = await fetchJsonWithTimeout(
      `${base}/api/v1/grade-mcp?url=${encodeURIComponent(endpointUrl)}`,
      { method: 'GET' },
      fetchImpl,
      timeoutMs,
    );
    if (getRes.ok && getRes.data?.audit) {
      return { ...getRes.data, cached: true, rateLimitFallback: true };
    }
  }

  throw new Error(`Cadinal MCP Inspector API failed (${postRes.status}): ${extractApiError(postRes.data, postRes.status)}`);
}
