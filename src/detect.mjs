import fs from 'node:fs';
import path from 'node:path';
import { normalizeDomain, normalizeMcpUrl } from './cadinal-api.mjs';

const IGNORED_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  'github.com',
  'www.github.com',
  'gitlab.com',
  'bitbucket.org',
  'npmjs.com',
  'www.npmjs.com',
  'example.com',
  'example.org',
]);

function isPrivateOrIgnoredHost(host) {
  if (!host) return true;
  const lower = host.toLowerCase();
  if (IGNORED_HOSTS.has(lower)) return true;
  if (lower.endsWith('.local') || lower.endsWith('.localhost') || lower.endsWith('.internal')) return true;
  if (/^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(lower)) return true;
  return false;
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readTextSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return '';
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function pickPublicDomain(candidate) {
  const host = normalizeDomain(candidate);
  if (!host || isPrivateOrIgnoredHost(host)) return '';
  return host;
}

function pickPublicMcpUrl(candidate) {
  const url = normalizeMcpUrl(candidate);
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (isPrivateOrIgnoredHost(parsed.hostname)) return '';
    return url;
  } catch {
    return '';
  }
}

function extractMcpUrlFromJson(obj) {
  if (!obj || typeof obj !== 'object') return '';

  // Direct endpoint fields (e.g. .well-known/mcp.json, mcp.json)
  const directCandidates = [
    obj.endpoint,
    obj.mcpEndpoint,
    obj.url,
    obj.serverInfo?.url,
    obj.transport?.url,
    obj.transport?.endpoint,
  ];
  for (const c of directCandidates) {
    if (typeof c === 'string') {
      const valid = pickPublicMcpUrl(c);
      if (valid) return valid;
    }
  }

  // Official MCP Registry server.json: remotes: [{ type: "streamable-http", url: "https://..." }]
  if (Array.isArray(obj.remotes)) {
    for (const remote of obj.remotes) {
      if (remote && typeof remote.url === 'string') {
        const valid = pickPublicMcpUrl(remote.url);
        if (valid) return valid;
      }
    }
  }

  // mcpServers map (Cursor/Claude Desktop style)
  if (obj.mcpServers && typeof obj.mcpServers === 'object') {
    for (const server of Object.values(obj.mcpServers)) {
      if (server && typeof server.url === 'string') {
        const valid = pickPublicMcpUrl(server.url);
        if (valid) return valid;
      }
    }
  }

  return '';
}

export function detectTargets(workDir, eventPayload = null) {
  const result = {
    domain: '',
    domainSource: '',
    mcpUrl: '',
    mcpUrlSource: '',
  };

  // 1. Detect MCP endpoint URL from standard manifest locations
  const mcpFiles = [
    '.well-known/mcp.json',
    'public/.well-known/mcp.json',
    'mcp.json',
    'server.json',
    '.well-known/agent-card.json',
    'public/.well-known/agent-card.json',
    'agent.json',
  ];

  for (const rel of mcpFiles) {
    const data = readJsonSafe(path.join(workDir, rel));
    if (!data) continue;
    const foundMcp = extractMcpUrlFromJson(data);
    if (foundMcp && !result.mcpUrl) {
      result.mcpUrl = foundMcp;
      result.mcpUrlSource = rel;
      break;
    }
  }

  // 2. Detect public domain from CNAME, agent/server manifests, package.json, or GitHub repo homepage
  const cnamePaths = ['CNAME', 'public/CNAME', 'docs/CNAME'];
  for (const rel of cnamePaths) {
    const text = readTextSafe(path.join(workDir, rel)).trim().split(/\s+/)[0];
    const domain = pickPublicDomain(text);
    if (domain) {
      result.domain = domain;
      result.domainSource = rel;
      break;
    }
  }

  if (!result.domain) {
    const jsonSources = [
      { rel: '.well-known/agent-card.json', pick: (d) => d?.url || d?.provider?.url },
      { rel: 'public/.well-known/agent-card.json', pick: (d) => d?.url || d?.provider?.url },
      { rel: 'agent.json', pick: (d) => d?.url || d?.homepage || d?.provider?.url },
      { rel: 'server.json', pick: (d) => d?.websiteUrl || d?.homepage },
      { rel: 'package.json', pick: (d) => d?.homepage },
    ];
    for (const src of jsonSources) {
      const data = readJsonSafe(path.join(workDir, src.rel));
      if (!data) continue;
      const domain = pickPublicDomain(src.pick(data));
      if (domain) {
        result.domain = domain;
        result.domainSource = src.rel;
        break;
      }
    }
  }

  if (!result.domain && eventPayload?.repository?.homepage) {
    const domain = pickPublicDomain(eventPayload.repository.homepage);
    if (domain) {
      result.domain = domain;
      result.domainSource = 'repository.homepage';
    }
  }

  return result;
}
