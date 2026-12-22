import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { normalizeDomain, normalizeMcpUrl, gradeDomain, gradeMcp } from '../src/cadinal-api.mjs';
import { detectTargets } from '../src/detect.mjs';
import { runLocalRepoScan } from '../src/local-scan.mjs';
import { renderReadinessReport, COMMENT_MARKER } from '../src/format.mjs';
import { resolvePullRequestNumber, upsertPrComment } from '../src/github-pr.mjs';
import { run } from '../src/index.mjs';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cadinal-action-test-'));
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

const SAMPLE_DOMAIN_PAYLOAD = {
  cached: false,
  audit: {
    id: 'audit-1234',
    domain: 'example.dev',
    score: 85,
    grade: 'A',
    coldStartBytes: 12400,
    estTokens: 3100,
    checks: [
      { id: 'robots', label: 'robots.txt AI Crawler Policy', path: '/robots.txt', passed: true, points: 15, maxPoints: 15, detail: 'Allows GPTBot & ClaudeBot' },
      { id: 'llms', label: 'llms.txt Concise Index', path: '/llms.txt', passed: false, points: 0, maxPoints: 25, detail: '404 Not Found' },
    ],
    fixes: ['Add /llms.txt concise index under 50 KB.'],
    fixKit: [{ filename: 'llms.txt', title: 'Starter llms.txt', content: '# example.dev' }],
    badgeUrl: 'https://cadinal.win/badge/readiness.svg?domain=example.dev',
    badgeMarkdown: '[![Agent Readiness 85/100 (A)](https://cadinal.win/badge/readiness.svg?domain=example.dev)](https://cadinal.win/?view=grader&domain=example.dev)',
    reportUrl: 'https://cadinal.win/?view=grader&domain=example.dev',
    receiptUrl: 'https://cadinal.win/api/v1/grade/audit/audit-1234',
  },
};

const SAMPLE_MCP_PAYLOAD = {
  cached: false,
  audit: {
    id: 'mcp-5678',
    endpointUrl: 'https://example.dev/mcp',
    host: 'example.dev',
    score: 92,
    grade: 'A',
    protocolVersion: '2025-03-26',
    serverName: 'example-mcp',
    serverVersion: '1.2.0',
    toolCount: 14,
    toolsListBytes: 18400,
    estToolsTokens: 4600,
    toolsSchemaSha256: 'abc123def456',
    schemaDriftedFromPrior: true,
    checks: [
      { id: 'mcp_initialize', label: 'JSON-RPC initialize Handshake', method: 'POST initialize', passed: true, points: 25, maxPoints: 25, detail: 'Negotiated MCP 2025-03-26' },
      { id: 'tools_list', label: 'tools/list Discovery', method: 'POST tools/list', passed: true, points: 25, maxPoints: 25, detail: '14 valid tools' },
    ],
    fixes: ['Add readOnlyHint annotations to read-only tools.'],
    badgeUrl: 'https://cadinal.win/badge/mcp.svg?url=https%3A%2F%2Fexample.dev%2Fmcp',
    badgeMarkdown: '[![MCP Readiness 92/100 (A)](https://cadinal.win/badge/mcp.svg?url=https%3A%2F%2Fexample.dev%2Fmcp)](https://cadinal.win/?view=mcp-directory&url=https%3A%2F%2Fexample.dev%2Fmcp)',
    reportUrl: 'https://cadinal.win/?view=mcp-directory&url=https%3A%2F%2Fexample.dev%2Fmcp',
    receiptUrl: 'https://cadinal.win/api/v1/grade-mcp/audit/mcp-5678',
  },
};

test('normalizeDomain and normalizeMcpUrl handle URLs and reject invalid inputs', () => {
  assert.equal(normalizeDomain('https://Cadinal.Win/docs?x=1'), 'cadinal.win');
  assert.equal(normalizeDomain('foxglove.dev'), 'foxglove.dev');
  assert.equal(normalizeDomain('localhost'), '');
  assert.equal(normalizeMcpUrl('https://cadinal.win/mcp#frag'), 'https://cadinal.win/mcp');
  assert.equal(normalizeMcpUrl('http://insecure.example.com/mcp'), '');
});

test('gradeDomain falls back to cached GET on 429 rate limit', async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, method: opts.method });
    if (opts.method === 'POST') return jsonResponse({ error: 'rate_limited', message: 'Too many requests' }, 429);
    return jsonResponse(SAMPLE_DOMAIN_PAYLOAD, 200);
  };

  const res = await gradeDomain('example.dev', { fetchImpl: mockFetch });
  assert.equal(res.rateLimitFallback, true);
  assert.equal(res.cached, true);
  assert.equal(res.audit.score, 85);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[1].method, 'GET');
});

test('gradeMcp sends listInDirectory=false when requested', async () => {
  let receivedBody = null;
  const mockFetch = async (_url, opts) => {
    receivedBody = JSON.parse(opts.body);
    return jsonResponse(SAMPLE_MCP_PAYLOAD, 200);
  };

  const res = await gradeMcp('https://example.dev/mcp', { listInDirectory: false, fetchImpl: mockFetch });
  assert.equal(res.audit.score, 92);
  assert.equal(receivedBody.listInDirectory, false);
  assert.equal(receivedBody.url, 'https://example.dev/mcp');
});

test('detectTargets discovers domain and mcp-url from repo files and skips github.com', () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ homepage: 'https://github.com/org/repo' }));
    fs.writeFileSync(path.join(dir, 'CNAME'), 'docs.robotics.dev\n');
    fs.writeFileSync(
      path.join(dir, 'server.json'),
      JSON.stringify({ remotes: [{ type: 'streamable-http', url: 'https://mcp.robotics.dev/mcp' }] }),
    );

    const detected = detectTargets(dir);
    assert.equal(detected.domain, 'docs.robotics.dev');
    assert.equal(detected.domainSource, 'CNAME');
    assert.equal(detected.mcpUrl, 'https://mcp.robotics.dev/mcp');
    assert.equal(detected.mcpUrlSource, 'server.json');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runLocalRepoScan scores empty vs fully-equipped repo accurately', () => {
  const emptyDir = makeTempDir();
  const fullDir = makeTempDir();
  try {
    const emptyRes = runLocalRepoScan(emptyDir);
    assert.equal(emptyRes.score, 0);
    assert.equal(emptyRes.grade, 'F');
    assert.ok(emptyRes.fixes.length > 0);

    fs.mkdirSync(path.join(fullDir, 'public', '.well-known'), { recursive: true });
    fs.writeFileSync(path.join(fullDir, 'public', 'robots.txt'), 'User-agent: GPTBot\nAllow: /\nUser-agent: *\nAllow: /\n');
    fs.writeFileSync(path.join(fullDir, 'public', 'llms.txt'), '# My Robotics Project\n\nConcise docs.\n');
    fs.writeFileSync(path.join(fullDir, 'SKILL.md'), '# Skill\nRun `npm test`.\n');
    fs.writeFileSync(path.join(fullDir, 'public', '.well-known', 'agent-card.json'), JSON.stringify({ name: 'bot' }));
    fs.writeFileSync(path.join(fullDir, 'public', '.well-known', 'mcp.json'), JSON.stringify({ endpoint: 'https://example.dev/mcp' }));
    fs.writeFileSync(path.join(fullDir, 'public', 'sitemap.xml'), '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>');
    fs.writeFileSync(path.join(fullDir, 'README.md'), `# Project\n\n${'Detailed docs. '.repeat(20)}\n\n\`\`\`bash\nnpm test\n\`\`\`\n`);

    const fullRes = runLocalRepoScan(fullDir);
    assert.equal(fullRes.score, 100);
    assert.equal(fullRes.grade, 'A+');
    assert.equal(fullRes.fixes.length, 0);
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
    fs.rmSync(fullDir, { recursive: true, force: true });
  }
});

test('renderReadinessReport includes marker, badges, drift warning, checks, fixes, and viral footer', () => {
  const md = renderReadinessReport({
    domainResult: SAMPLE_DOMAIN_PAYLOAD,
    mcpResult: SAMPLE_MCP_PAYLOAD,
  });

  assert.ok(md.includes(COMMENT_MARKER));
  assert.ok(md.includes('https://cadinal.win/badge/readiness.svg?domain=example.dev'));
  assert.ok(md.includes('https://cadinal.win/badge/mcp.svg?url=https%3A%2F%2Fexample.dev%2Fmcp'));
  assert.ok(md.includes('MCP Schema Drift Detected'));
  assert.ok(md.includes('85/100'));
  assert.ok(md.includes('92/100'));
  assert.ok(md.includes('cadinal-readiness-action'));
  assert.ok(md.includes('Fix Kit'));
});

test('upsertPrComment creates new comment when none exists and updates existing comment in-place', async () => {
  const calls = [];
  const createFetch = async (url, opts) => {
    calls.push({ url, method: opts.method });
    if (opts.method === 'GET') return jsonResponse([], 200);
    return jsonResponse({ id: 101, html_url: 'https://github.com/org/repo/pull/7#issuecomment-101' }, 201);
  };

  const created = await upsertPrComment({
    token: 'ghs_test',
    repository: 'org/repo',
    prNumber: 7,
    body: `${COMMENT_MARKER}\nHello`,
    fetchImpl: createFetch,
  });
  assert.equal(created.status, 'created');
  assert.equal(created.commentId, 101);

  const updateCalls = [];
  const updateFetch = async (url, opts) => {
    updateCalls.push({ url, method: opts.method });
    if (opts.method === 'GET') {
      return jsonResponse([{ id: 55, body: `prev ${COMMENT_MARKER}` }], 200);
    }
    return jsonResponse({ id: 55, html_url: 'https://github.com/org/repo/pull/7#issuecomment-55' }, 200);
  };

  const updated = await upsertPrComment({
    token: 'ghs_test',
    repository: 'org/repo',
    prNumber: 7,
    body: `${COMMENT_MARKER}\nUpdated`,
    fetchImpl: updateFetch,
  });
  assert.equal(updated.status, 'updated');
  assert.equal(updated.commentId, 55);
  assert.equal(updateCalls[1].method, 'PATCH');
});

test('upsertPrComment skips gracefully on HTTP 403 (fork PR read-only token)', async () => {
  const forbiddenFetch = async () => jsonResponse({ message: 'Resource not accessible by integration' }, 403);
  const res = await upsertPrComment({
    token: 'ghs_readonly',
    repository: 'org/repo',
    prNumber: 9,
    body: 'test',
    fetchImpl: forbiddenFetch,
  });
  assert.equal(res.status, 'skipped');
  assert.equal(res.reason, 'http_403');
});

test('resolvePullRequestNumber extracts PR number from payload or GITHUB_REF', () => {
  assert.equal(resolvePullRequestNumber({ pull_request: { number: 42 } }, {}), 42);
  assert.equal(resolvePullRequestNumber(null, { GITHUB_REF: 'refs/pull/19/merge' }), 19);
  assert.equal(resolvePullRequestNumber(null, { GITHUB_REF: 'refs/heads/main' }), null);
});

test('end-to-end run() writes outputs, summary, posts PR comment, and enforces quality gates', async () => {
  const dir = makeTempDir();
  const outputFile = path.join(dir, 'github_output.txt');
  const summaryFile = path.join(dir, 'github_summary.md');
  const eventFile = path.join(dir, 'event.json');
  fs.writeFileSync(outputFile, '');
  fs.writeFileSync(summaryFile, '');
  fs.writeFileSync(eventFile, JSON.stringify({ pull_request: { number: 12 } }));

  const mockFetch = async (url, opts) => {
    if (url.includes('/api/v1/grade-mcp')) return jsonResponse(SAMPLE_MCP_PAYLOAD, 200);
    if (url.includes('/api/v1/grade')) return jsonResponse(SAMPLE_DOMAIN_PAYLOAD, 200);
    if (url.includes('/issues/12/comments') && opts.method === 'GET') return jsonResponse([], 200);
    if (url.includes('/issues/12/comments') && opts.method === 'POST') {
      return jsonResponse({ id: 777, html_url: 'https://github.com/org/repo/pull/12#issuecomment-777' }, 201);
    }
    throw new Error(`Unexpected fetch: ${opts.method} ${url}`);
  };

  try {
    const env = {
      INPUT_DOMAIN: 'example.dev',
      'INPUT_MCP-URL': 'https://example.dev/mcp',
      'INPUT_GITHUB-TOKEN': 'ghs_fake',
      'INPUT_MIN-SCORE': '80',
      'INPUT_MIN-MCP-SCORE': '90',
      GITHUB_REPOSITORY: 'org/repo',
      GITHUB_EVENT_PATH: eventFile,
      GITHUB_OUTPUT: outputFile,
      GITHUB_STEP_SUMMARY: summaryFile,
      GITHUB_WORKSPACE: dir,
    };

    const res = await run({ env, fetchImpl: mockFetch });
    assert.equal(res.commentResult.status, 'created');
    assert.equal(res.domainResult.audit.score, 85);
    assert.equal(res.mcpResult.audit.score, 92);

    const outputs = fs.readFileSync(outputFile, 'utf8');
    assert.ok(outputs.includes('score=85'));
    assert.ok(outputs.includes('grade=A'));
    assert.ok(outputs.includes('mcp-score=92'));
    assert.ok(outputs.includes('mcp-schema-drifted=true'));

    const summary = fs.readFileSync(summaryFile, 'utf8');
    assert.ok(summary.includes('Cadinal Agent-Readiness & MCP Report'));

    // Quality gate failure when fail-on-schema-drift is true
    await assert.rejects(
      () => run({
        env: { ...env, 'INPUT_FAIL-ON-SCHEMA-DRIFT': 'true', INPUT_COMMENT: 'false' },
        fetchImpl: mockFetch,
      }),
      /schema drifted/i,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
