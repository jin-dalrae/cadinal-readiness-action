import path from 'node:path';
import {
  getInput,
  getBooleanInput,
  getNumberInput,
  setOutput,
  appendSummary,
  logInfo,
  logNotice,
  logWarning,
  logError,
  readEventPayload,
} from './actions-io.mjs';
import { gradeDomain, gradeMcp } from './cadinal-api.mjs';
import { detectTargets } from './detect.mjs';
import { runLocalRepoScan } from './local-scan.mjs';
import { renderReadinessReport } from './format.mjs';
import { resolvePullRequestNumber, upsertPrComment } from './github-pr.mjs';

export async function run({ env = process.env, fetchImpl = fetch } = {}) {
  const inputDomain = getInput('domain', env);
  const inputMcpUrl = getInput('mcp-url', env);
  const autoDetect = getBooleanInput('auto-detect', true, env);
  const localScanMode = (getInput('local-scan', env) || 'auto').toLowerCase();
  const refresh = getBooleanInput('refresh', false, env);
  const listInDirectory = getBooleanInput('list-in-directory', true, env);
  const minScore = getNumberInput('min-score', env);
  const minMcpScore = getNumberInput('min-mcp-score', env);
  const minLocalScore = getNumberInput('min-local-score', env);
  const failOnSchemaDrift = getBooleanInput('fail-on-schema-drift', false, env);
  const shouldComment = getBooleanInput('comment', true, env);
  const commentMode = (getInput('comment-mode', env) || 'upsert').toLowerCase();
  const githubToken = getInput('github-token', env) || env.GITHUB_TOKEN || '';
  const apiBaseUrl = getInput('api-base-url', env) || 'https://cadinal.win';
  const workDir = path.resolve(env.GITHUB_WORKSPACE || process.cwd(), getInput('working-directory', env) || '.');

  if (!['auto', 'always', 'never'].includes(localScanMode)) {
    throw new Error(`Invalid local-scan value "${localScanMode}". Expected "auto", "always", or "never".`);
  }
  if (!['upsert', 'new'].includes(commentMode)) {
    throw new Error(`Invalid comment-mode value "${commentMode}". Expected "upsert" or "new".`);
  }

  const eventPayload = readEventPayload(env);
  let targetDomain = inputDomain;
  let targetMcpUrl = inputMcpUrl;
  const notices = [];

  if (autoDetect && (!targetDomain || !targetMcpUrl)) {
    const detected = detectTargets(workDir, eventPayload);
    if (!targetDomain && detected.domain) {
      targetDomain = detected.domain;
      logInfo(`Auto-detected domain "${targetDomain}" from ${detected.domainSource}`);
    }
    if (!targetMcpUrl && detected.mcpUrl) {
      targetMcpUrl = detected.mcpUrl;
      logInfo(`Auto-detected MCP endpoint "${targetMcpUrl}" from ${detected.mcpUrlSource}`);
    }
  }

  let domainResult = null;
  let mcpResult = null;
  let localResult = null;

  // Run live Cadinal API audits
  if (targetDomain) {
    logInfo(`Grading Agent-Readiness for ${targetDomain} via ${apiBaseUrl}...`);
    domainResult = await gradeDomain(targetDomain, { apiBaseUrl, refresh, fetchImpl });
    if (domainResult.rateLimitFallback) {
      notices.push(`Rate limit hit during fresh scan for \`${targetDomain}\`; showing latest cached Cadinal audit.`);
    }
    const a = domainResult.audit;
    logInfo(`Agent-Readiness (${a.domain}): ${a.score}/100 (${a.grade})`);
    setOutput('score', a.score, env);
    setOutput('grade', a.grade, env);
    setOutput('report-url', a.reportUrl, env);
    if (a.receiptUrl) setOutput('receipt-url', a.receiptUrl, env);
    setOutput('badge-url', a.badgeUrl, env);
    setOutput('badge-markdown', a.badgeMarkdown, env);
  }

  if (targetMcpUrl) {
    logInfo(`Cold-grading MCP server ${targetMcpUrl} via ${apiBaseUrl}...`);
    mcpResult = await gradeMcp(targetMcpUrl, { apiBaseUrl, refresh, listInDirectory, fetchImpl });
    if (mcpResult.rateLimitFallback) {
      notices.push(`Rate limit hit during fresh MCP scan for \`${targetMcpUrl}\`; showing latest cached Cadinal audit.`);
    }
    const a = mcpResult.audit;
    logInfo(`MCP Readiness (${a.endpointUrl}): ${a.score}/100 (${a.grade}), ${a.toolCount} tools`);
    setOutput('mcp-score', a.score, env);
    setOutput('mcp-grade', a.grade, env);
    setOutput('mcp-tool-count', a.toolCount, env);
    setOutput('mcp-schema-drifted', String(Boolean(a.schemaDriftedFromPrior)), env);
    setOutput('mcp-report-url', a.reportUrl, env);
    if (a.receiptUrl) setOutput('mcp-receipt-url', a.receiptUrl, env);
    setOutput('mcp-badge-url', a.badgeUrl, env);
  }

  const runLocal = localScanMode === 'always' || (localScanMode === 'auto' && !domainResult && !mcpResult);
  if (runLocal) {
    logInfo(`Running local repository Agent-Readiness scan in ${workDir}...`);
    localResult = runLocalRepoScan(workDir);
    logInfo(`Local Repo Readiness: ${localResult.score}/100 (${localResult.grade})`);
    setOutput('local-score', localResult.score, env);
    setOutput('local-grade', localResult.grade, env);
  }

  if (!domainResult && !mcpResult && !localResult) {
    logNotice('No domain or MCP endpoint configured/detected and local-scan is disabled. Nothing to report.');
    return { domainResult, mcpResult, localResult, commentResult: { status: 'skipped', reason: 'no_results' }, failures: [] };
  }

  const reportMarkdown = renderReadinessReport({ domainResult, mcpResult, localResult, notices });
  appendSummary(reportMarkdown, env);

  // Post or update PR comment
  let commentResult = { status: 'skipped', reason: 'disabled' };
  if (shouldComment) {
    const prNumber = resolvePullRequestNumber(eventPayload, env);
    const repository = env.GITHUB_REPOSITORY || '';
    const githubApiUrl = env.GITHUB_API_URL || 'https://api.github.com';
    commentResult = await upsertPrComment({
      token: githubToken,
      repository,
      prNumber,
      body: reportMarkdown,
      mode: commentMode,
      githubApiUrl,
      fetchImpl,
    });

    if (commentResult.status === 'created') {
      logInfo(`Posted PR comment #${commentResult.commentId}${commentResult.url ? ` (${commentResult.url})` : ''}`);
    } else if (commentResult.status === 'updated') {
      logInfo(`Updated PR comment #${commentResult.commentId}${commentResult.url ? ` (${commentResult.url})` : ''}`);
    } else if (commentResult.reason === 'http_403') {
      logWarning('Could not post PR comment (HTTP 403). Add "permissions: { pull-requests: write }" to your workflow (fork PRs receive read-only tokens).');
    } else if (commentResult.reason !== 'not_a_pull_request') {
      logNotice(`PR comment skipped (${commentResult.reason}). Report written to Job Summary.`);
    }
  }

  // Evaluate CI quality gates
  const failures = [];
  if (minScore !== null && domainResult?.audit && domainResult.audit.score < minScore) {
    failures.push(`Agent-Readiness score ${domainResult.audit.score}/100 is below min-score (${minScore}).`);
  }
  if (minMcpScore !== null && mcpResult?.audit && mcpResult.audit.score < minMcpScore) {
    failures.push(`MCP Readiness score ${mcpResult.audit.score}/100 is below min-mcp-score (${minMcpScore}).`);
  }
  if (minLocalScore !== null && localResult && localResult.score < minLocalScore) {
    failures.push(`Local Repository Readiness score ${localResult.score}/100 is below min-local-score (${minLocalScore}).`);
  }
  if (failOnSchemaDrift && mcpResult?.audit?.schemaDriftedFromPrior) {
    failures.push(`MCP server tools/list schema drifted from prior audit (sha256: ${mcpResult.audit.toolsSchemaSha256 || 'unknown'}).`);
  }

  if (failures.length > 0) {
    for (const msg of failures) logError(msg);
    throw new Error(failures.join(' '));
  }

  return { domainResult, mcpResult, localResult, commentResult, failures };
}

// Execute automatically when invoked directly by GitHub Actions (node src/index.mjs)
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  run().catch((err) => {
    logError(err?.message || String(err));
    process.exitCode = 1;
  });
}
