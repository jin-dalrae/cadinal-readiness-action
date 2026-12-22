import { COMMENT_MARKER } from './format.mjs';

const DEFAULT_GITHUB_API = 'https://api.github.com';
const USER_AGENT = 'cadinal-readiness-action/1.0.0';

export function resolvePullRequestNumber(eventPayload, env = process.env) {
  if (eventPayload?.pull_request?.number) {
    return Number(eventPayload.pull_request.number);
  }
  if (eventPayload?.issue?.pull_request && eventPayload?.issue?.number) {
    return Number(eventPayload.issue.number);
  }
  const ref = String(env.GITHUB_REF || '');
  const m = /^refs\/pull\/(\d+)\//.exec(ref);
  if (m) return Number(m[1]);
  return null;
}

export async function upsertPrComment({
  token,
  repository,
  prNumber,
  body,
  mode = 'upsert',
  githubApiUrl = DEFAULT_GITHUB_API,
  fetchImpl = fetch,
}) {
  if (!token) {
    return { status: 'skipped', reason: 'missing_token' };
  }
  if (!repository || !repository.includes('/')) {
    return { status: 'skipped', reason: 'missing_repository' };
  }
  if (!prNumber) {
    return { status: 'skipped', reason: 'not_a_pull_request' };
  }

  const base = githubApiUrl.replace(/\/+$/, '');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': USER_AGENT,
    'Content-Type': 'application/json',
  };

  let existingId = null;

  if (mode === 'upsert') {
    for (let page = 1; page <= 5; page++) {
      const listUrl = `${base}/repos/${repository}/issues/${prNumber}/comments?per_page=100&page=${page}`;
      const listRes = await fetchImpl(listUrl, { method: 'GET', headers });
      if (listRes.status === 403 || listRes.status === 404) {
        return { status: 'skipped', reason: `http_${listRes.status}` };
      }
      if (!listRes.ok) {
        throw new Error(`Failed to list PR comments (HTTP ${listRes.status})`);
      }
      const comments = await listRes.json();
      if (!Array.isArray(comments) || comments.length === 0) break;

      const match = comments.find((c) => typeof c?.body === 'string' && c.body.includes(COMMENT_MARKER));
      if (match?.id) {
        existingId = match.id;
        break;
      }
      if (comments.length < 100) break;
    }
  }

  if (existingId) {
    const patchRes = await fetchImpl(`${base}/repos/${repository}/issues/comments/${existingId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ body }),
    });
    if (patchRes.status === 403 || patchRes.status === 404) {
      return { status: 'skipped', reason: `http_${patchRes.status}` };
    }
    if (!patchRes.ok) {
      throw new Error(`Failed to update PR comment #${existingId} (HTTP ${patchRes.status})`);
    }
    const updated = await patchRes.json();
    return { status: 'updated', commentId: updated?.id || existingId, url: updated?.html_url || '' };
  }

  const postRes = await fetchImpl(`${base}/repos/${repository}/issues/${prNumber}/comments`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ body }),
  });
  if (postRes.status === 403 || postRes.status === 404) {
    return { status: 'skipped', reason: `http_${postRes.status}` };
  }
  if (!postRes.ok) {
    throw new Error(`Failed to create PR comment (HTTP ${postRes.status})`);
  }
  const created = await postRes.json();
  return { status: 'created', commentId: created?.id || null, url: created?.html_url || '' };
}
