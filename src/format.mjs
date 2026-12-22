export const COMMENT_MARKER = '<!-- cadinal-readiness-action -->';

const ACTION_REPO_URL = 'https://github.com/jin-dalrae/cadinal-readiness-action';
const CADINAL_GRADER_URL = 'https://cadinal.win/?view=grader';
const CADINAL_MCP_DIR_URL = 'https://cadinal.win/?view=mcp-directory';

function escapeMd(text) {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

function formatInt(num) {
  return Number(num || 0).toLocaleString('en-US');
}

function renderChecksTable(checks, targetColumnHeader = 'Path') {
  const lines = [
    `| Status | Check | ${targetColumnHeader} | Score | Detail |`,
    '| :---: | --- | --- | :---: | --- |',
  ];
  for (const c of checks || []) {
    const icon = c.passed ? '✅' : '❌';
    const target = escapeMd(c.path || c.method || '—');
    const scoreStr = `${c.points ?? 0}/${c.maxPoints ?? 0}`;
    lines.push(`| ${icon} | ${escapeMd(c.label || c.id)} | \`${target}\` | ${scoreStr} | ${escapeMd(c.detail || '')} |`);
  }
  return lines.join('\n');
}

export function renderReadinessReport({ domainResult = null, mcpResult = null, localResult = null, notices = [] }) {
  const sections = [];
  sections.push(COMMENT_MARKER);
  sections.push('### Cadinal Agent-Readiness & MCP Report');

  // Top live SVG badges
  const badges = [];
  if (domainResult?.audit?.badgeUrl && domainResult?.audit?.reportUrl) {
    badges.push(`[![Agent Readiness ${domainResult.audit.score}/100 (${domainResult.audit.grade})](${domainResult.audit.badgeUrl})](${domainResult.audit.reportUrl})`);
  }
  if (mcpResult?.audit?.badgeUrl && mcpResult?.audit?.reportUrl) {
    badges.push(`[![MCP Readiness ${mcpResult.audit.score}/100 (${mcpResult.audit.grade})](${mcpResult.audit.badgeUrl})](${mcpResult.audit.reportUrl})`);
  }
  if (badges.length > 0) {
    sections.push(badges.join(' '));
  }

  // Schema drift alert banner
  if (mcpResult?.audit?.schemaDriftedFromPrior) {
    sections.push(
      `> **⚠️ MCP Schema Drift Detected:** \`tools/list\` SHA-256 (\`${mcpResult.audit.toolsSchemaSha256 || 'unknown'}\`) changed compared to the prior verified audit for \`${escapeMd(mcpResult.audit.endpointUrl)}\`.`,
    );
  }

  // Summary table
  const summaryRows = [
    '| Audit | Target | Score | Grade | Key Metrics | Links |',
    '| --- | --- | :---: | :---: | --- | --- |',
  ];

  if (domainResult?.audit) {
    const a = domainResult.audit;
    const metrics = `${formatBytes(a.coldStartBytes)} (~${formatInt(a.estTokens)} tok)${domainResult.cached ? ' · cached' : ' · live'}`;
    const links = [`[Report](${a.reportUrl})`];
    if (a.receiptUrl) links.push(`[Receipt](${a.receiptUrl})`);
    summaryRows.push(
      `| **Agent-Readiness** | \`${escapeMd(a.domain)}\` | **${a.score}/100** | **${escapeMd(a.grade)}** | ${metrics} | ${links.join(' · ')} |`,
    );
  }

  if (mcpResult?.audit) {
    const a = mcpResult.audit;
    const driftTag = a.schemaDriftedFromPrior ? ' · ⚠️ drift' : '';
    const metrics = `${formatInt(a.toolCount)} tools · ${formatBytes(a.toolsListBytes)} (~${formatInt(a.estToolsTokens)} tok)${driftTag}`;
    const links = [`[Directory](${a.reportUrl})`];
    if (a.receiptUrl) links.push(`[Receipt](${a.receiptUrl})`);
    summaryRows.push(
      `| **MCP Inspector** | \`${escapeMd(a.endpointUrl)}\` | **${a.score}/100** | **${escapeMd(a.grade)}** | ${metrics} | ${links.join(' · ')} |`,
    );
  }

  if (localResult) {
    const metrics = `${formatBytes(localResult.totalBytes)} (~${formatInt(localResult.estTokens)} tok) · static repo scan`;
    summaryRows.push(
      `| **Repo Readiness** | \`workspace\` | **${localResult.score}/100** | **${escapeMd(localResult.grade)}** | ${metrics} | [Live Grader](${CADINAL_GRADER_URL}) |`,
    );
  }

  sections.push(summaryRows.join('\n'));

  // Collapsible check breakdowns
  if (domainResult?.audit?.checks?.length) {
    const a = domainResult.audit;
    const passedCount = a.checks.filter((c) => c.passed).length;
    sections.push(
      `<details>\n<summary>Agent-Readiness Checks (${passedCount}/${a.checks.length} passed · ${escapeMd(a.domain)})</summary>\n\n${renderChecksTable(a.checks, 'Path')}\n</details>`,
    );
  }

  if (mcpResult?.audit?.checks?.length) {
    const a = mcpResult.audit;
    const passedCount = a.checks.filter((c) => c.passed).length;
    const meta = [
      a.serverName ? `\`${escapeMd(a.serverName)}${a.serverVersion ? ` v${escapeMd(a.serverVersion)}` : ''}\`` : null,
      a.protocolVersion ? `MCP \`${escapeMd(a.protocolVersion)}\`` : null,
    ].filter(Boolean).join(' · ');
    const header = meta ? `${meta}\n\n` : '';
    sections.push(
      `<details>\n<summary>MCP Cold-Grade Checks (${passedCount}/${a.checks.length} passed · ${escapeMd(a.host || a.endpointUrl)})</summary>\n\n${header}${renderChecksTable(a.checks, 'Probe')}\n</details>`,
    );
  }

  if (localResult?.checks?.length) {
    const passedCount = localResult.checks.filter((c) => c.passed).length;
    sections.push(
      `<details>\n<summary>Local Repository Checks (${passedCount}/${localResult.checks.length} passed)</summary>\n\n${renderChecksTable(localResult.checks, 'File')}\n</details>`,
    );
  }

  // Top prioritized fixes
  const allFixes = [];
  if (domainResult?.audit?.fixes?.length) {
    for (const f of domainResult.audit.fixes) allFixes.push(`**Domain:** ${f}`);
  }
  if (mcpResult?.audit?.fixes?.length) {
    for (const f of mcpResult.audit.fixes) allFixes.push(`**MCP:** ${f}`);
  }
  if (localResult?.fixes?.length) {
    for (const f of localResult.fixes) allFixes.push(`**Repo:** ${f}`);
  }

  if (allFixes.length > 0) {
    const topFixes = allFixes.slice(0, 6).map((f) => `- ${f}`).join('\n');
    const fixKitHint = domainResult?.audit?.fixKit?.length
      ? `\n\n> Ready-to-drop Fix Kit files (${domainResult.audit.fixKit.map((k) => `\`${k.filename}\``).join(', ')}) are available in the [full interactive report](${domainResult.audit.reportUrl}).`
      : '';
    sections.push(`#### Recommended Fixes\n${topFixes}${fixKitHint}`);
  }

  // Copy-pasteable README badge snippet
  const badgeSnippets = [];
  if (domainResult?.audit?.badgeMarkdown) badgeSnippets.push(domainResult.audit.badgeMarkdown);
  if (mcpResult?.audit?.badgeMarkdown) badgeSnippets.push(mcpResult.audit.badgeMarkdown);
  if (badgeSnippets.length > 0) {
    sections.push(
      `<details>\n<summary>Add live badge to your README.md</summary>\n\n\`\`\`markdown\n${badgeSnippets.join('\n')}\n\`\`\`\n</details>`,
    );
  }

  if (notices.length > 0) {
    sections.push(notices.map((n) => `> _Note: ${n}_`).join('\n'));
  }

  sections.push(
    `---\n<sub>Powered by <a href="${CADINAL_GRADER_URL}">Cadinal Terminal</a> (<a href="${CADINAL_MCP_DIR_URL}">MCP Directory</a>) · Add this PR check to your repo with <a href="${ACTION_REPO_URL}"><code>cadinal-readiness-action</code></a></sub>`,
  );

  return sections.join('\n\n');
}
