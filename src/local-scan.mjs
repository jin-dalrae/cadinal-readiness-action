import fs from 'node:fs';
import path from 'node:path';

const SEARCH_ROOTS = ['', 'public', 'static', 'docs', 'site', 'web/public', 'app/public'];

function gradeLetter(score) {
  if (score >= 95) return 'A+';
  if (score >= 85) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  if (score >= 45) return 'D';
  return 'F';
}

function findFirstExisting(workDir, relativeCandidates) {
  for (const root of SEARCH_ROOTS) {
    for (const rel of relativeCandidates) {
      const fullRel = root ? path.join(root, rel) : rel;
      const abs = path.join(workDir, fullRel);
      try {
        const stat = fs.statSync(abs);
        if (stat.isFile()) {
          return {
            relPath: fullRel.replace(/\\/g, '/'),
            absPath: abs,
            bytes: stat.size,
            content: fs.readFileSync(abs, 'utf8'),
          };
        }
      } catch {
        // ignore missing files
      }
    }
  }
  return null;
}

function isValidJson(content) {
  try {
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === 'object';
  } catch {
    return false;
  }
}

export function runLocalRepoScan(workDir) {
  const checks = [];
  const fixes = [];

  // 1. robots.txt AI Crawler Policy (15 pts)
  const robots = findFirstExisting(workDir, ['robots.txt']);
  if (robots) {
    const blocksAll = /user-agent:\s*\*\s*[\r\n]+disallow:\s*\/\s*($|[\r\n])/i.test(robots.content);
    const mentionsAiBots = /(gptbot|claudebot|anthropic-ai|perplexitybot|oai-searchbot)/i.test(robots.content);
    const points = blocksAll ? 5 : mentionsAiBots ? 15 : 10;
    const passed = !blocksAll;
    checks.push({
      id: 'robots',
      label: 'robots.txt AI Crawler Policy',
      path: robots.relPath,
      passed,
      points,
      maxPoints: 15,
      bytes: robots.bytes,
      detail: blocksAll
        ? `Found ${robots.relPath}, but Disallow: / blocks AI crawlers`
        : mentionsAiBots
          ? `Found ${robots.relPath} with explicit AI crawler directives`
          : `Found ${robots.relPath} (allows crawling; consider explicit GPTBot/ClaudeBot rules)`,
    });
    if (!passed) fixes.push(`Allow AI crawlers in ${robots.relPath} (remove global Disallow: /).`);
  } else {
    checks.push({
      id: 'robots',
      label: 'robots.txt AI Crawler Policy',
      path: 'robots.txt',
      passed: false,
      points: 0,
      maxPoints: 15,
      bytes: 0,
      detail: 'No robots.txt found in repository root or static directories',
    });
    fixes.push('Add a robots.txt explicitly allowing AI crawlers (GPTBot, ClaudeBot, PerplexityBot).');
  }

  // 2. llms.txt Concise Index (25 pts)
  const llms = findFirstExisting(workDir, ['llms.txt', 'llms-full.txt']);
  if (llms) {
    const hasHeading = /^#\s+\S/m.test(llms.content);
    const under50k = llms.bytes <= 50 * 1024;
    const points = hasHeading && under50k ? 25 : 15;
    checks.push({
      id: 'llms',
      label: 'llms.txt Concise Index',
      path: llms.relPath,
      passed: true,
      points,
      maxPoints: 25,
      bytes: llms.bytes,
      detail: hasHeading && under50k
        ? `Valid Markdown index at ${llms.relPath} (${(llms.bytes / 1024).toFixed(1)} KB)`
        : `Found ${llms.relPath} (${(llms.bytes / 1024).toFixed(1)} KB; keep structured with # headings and under 50 KB)`,
    });
    if (!under50k) fixes.push(`Trim ${llms.relPath} under 50 KB for fast agent cold-starts.`);
  } else {
    checks.push({
      id: 'llms',
      label: 'llms.txt Concise Index',
      path: 'llms.txt',
      passed: false,
      points: 0,
      maxPoints: 25,
      bytes: 0,
      detail: 'No llms.txt found',
    });
    fixes.push('Add /llms.txt summarizing your project, docs, and key endpoints in concise Markdown.');
  }

  // 3. Agent Skill / Instructions Manifest (15 pts)
  const skill = findFirstExisting(workDir, ['SKILL.md', 'skill.md', 'HEARTBEAT.md', 'heartbeat.md', 'AGENTS.md', 'CLAUDE.md']);
  if (skill) {
    checks.push({
      id: 'skill_heartbeat',
      label: 'Agent Skill / Instructions Manifest',
      path: skill.relPath,
      passed: true,
      points: 15,
      maxPoints: 15,
      bytes: skill.bytes,
      detail: `Found ${skill.relPath} (${(skill.bytes / 1024).toFixed(1)} KB)`,
    });
  } else {
    checks.push({
      id: 'skill_heartbeat',
      label: 'Agent Skill / Instructions Manifest',
      path: 'SKILL.md / AGENTS.md',
      passed: false,
      points: 0,
      maxPoints: 15,
      bytes: 0,
      detail: 'No SKILL.md, HEARTBEAT.md, AGENTS.md, or CLAUDE.md found',
    });
    fixes.push('Add SKILL.md or AGENTS.md so coding and autonomous agents know how to use your repo.');
  }

  // 4. A2A Agent Card (15 pts)
  const agentCard = findFirstExisting(workDir, ['.well-known/agent-card.json', '.well-known/agent.json', 'agent.json']);
  if (agentCard) {
    const valid = isValidJson(agentCard.content);
    checks.push({
      id: 'agent_card',
      label: 'A2A Agent Card',
      path: agentCard.relPath,
      passed: valid,
      points: valid ? 15 : 5,
      maxPoints: 15,
      bytes: agentCard.bytes,
      detail: valid ? `Valid JSON A2A card at ${agentCard.relPath}` : `${agentCard.relPath} is not valid JSON`,
    });
    if (!valid) fixes.push(`Fix invalid JSON syntax in ${agentCard.relPath}.`);
  } else {
    checks.push({
      id: 'agent_card',
      label: 'A2A Agent Card',
      path: '.well-known/agent-card.json',
      passed: false,
      points: 0,
      maxPoints: 15,
      bytes: 0,
      detail: 'No .well-known/agent-card.json or agent.json found',
    });
    fixes.push('Add /.well-known/agent-card.json for Agent-to-Agent (A2A) discovery.');
  }

  // 5. MCP Server Card / OpenAPI Manifest (15 pts)
  const mcpOrOpenApi = findFirstExisting(workDir, [
    '.well-known/mcp.json',
    'mcp.json',
    'server.json',
    'openapi.json',
    'openapi.yaml',
    'openapi.yml',
  ]);
  if (mcpOrOpenApi) {
    const isJsonFile = mcpOrOpenApi.relPath.endsWith('.json');
    const valid = isJsonFile ? isValidJson(mcpOrOpenApi.content) : mcpOrOpenApi.bytes > 0;
    checks.push({
      id: 'mcp_openapi',
      label: 'MCP Server Card / OpenAPI Spec',
      path: mcpOrOpenApi.relPath,
      passed: valid,
      points: valid ? 15 : 5,
      maxPoints: 15,
      bytes: mcpOrOpenApi.bytes,
      detail: valid
        ? `Valid discovery manifest at ${mcpOrOpenApi.relPath}`
        : `${mcpOrOpenApi.relPath} failed validation`,
    });
    if (!valid) fixes.push(`Fix invalid syntax in ${mcpOrOpenApi.relPath}.`);
  } else {
    checks.push({
      id: 'mcp_openapi',
      label: 'MCP Server Card / OpenAPI Spec',
      path: '.well-known/mcp.json / openapi.json',
      passed: false,
      points: 0,
      maxPoints: 15,
      bytes: 0,
      detail: 'No mcp.json, server.json, or OpenAPI specification found',
    });
    fixes.push('Publish /.well-known/mcp.json, server.json, or openapi.json for machine-readable tool discovery.');
  }

  // 6. XML Sitemap (5 pts)
  const sitemap = findFirstExisting(workDir, ['sitemap.xml']);
  if (sitemap) {
    const validXml = /<(urlset|sitemapindex)\b/i.test(sitemap.content);
    checks.push({
      id: 'sitemap',
      label: 'XML Sitemap',
      path: sitemap.relPath,
      passed: validXml,
      points: validXml ? 5 : 2,
      maxPoints: 5,
      bytes: sitemap.bytes,
      detail: validXml ? `Valid XML sitemap at ${sitemap.relPath}` : `Found ${sitemap.relPath} without <urlset>/<sitemapindex>`,
    });
  } else {
    checks.push({
      id: 'sitemap',
      label: 'XML Sitemap',
      path: 'sitemap.xml',
      passed: false,
      points: 0,
      maxPoints: 5,
      bytes: 0,
      detail: 'No sitemap.xml found',
    });
  }

  // 7. README.md Machine-Friendly Overview (10 pts)
  const readme = findFirstExisting(workDir, ['README.md', 'readme.md']);
  if (readme && readme.bytes >= 200) {
    const hasCodeBlock = /```/.test(readme.content);
    const points = hasCodeBlock ? 10 : 7;
    checks.push({
      id: 'readme_hygiene',
      label: 'README Quickstart & Context Hygiene',
      path: readme.relPath,
      passed: true,
      points,
      maxPoints: 10,
      bytes: readme.bytes,
      detail: hasCodeBlock
        ? `Found ${readme.relPath} with runnable code snippets (${(readme.bytes / 1024).toFixed(1)} KB)`
        : `Found ${readme.relPath} (add runnable quickstart code blocks for agents)`,
    });
  } else {
    checks.push({
      id: 'readme_hygiene',
      label: 'README Quickstart & Context Hygiene',
      path: 'README.md',
      passed: false,
      points: 0,
      maxPoints: 10,
      bytes: readme?.bytes || 0,
      detail: 'Missing or very short README.md (<200 bytes)',
    });
    fixes.push('Add a concise README.md with installation and runnable quickstart examples.');
  }

  const score = checks.reduce((sum, c) => sum + c.points, 0);
  const totalBytes = checks.reduce((sum, c) => sum + (c.bytes || 0), 0);

  return {
    score,
    grade: gradeLetter(score),
    totalBytes,
    estTokens: Math.round(totalBytes / 4),
    checks,
    fixes: fixes.slice(0, 5),
  };
}
