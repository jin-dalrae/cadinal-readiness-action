# Cadinal Agent-Readiness & MCP GitHub Action

[![Agent Readiness](https://cadinal.win/badge/readiness.svg?domain=cadinal.win)](https://cadinal.win/?view=grader&domain=cadinal.win)
[![MCP Readiness](https://cadinal.win/badge/mcp.svg?url=https%3A%2F%2Fcadinal.win%2Fmcp)](https://cadinal.win/?view=mcp-directory&url=https%3A%2F%2Fcadinal.win%2Fmcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-orange.svg)](LICENSE)

Automatically comment live **Agent-Readiness** (`robots.txt`, `llms.txt`, `SKILL.md`, A2A `agent-card.json`, OpenAPI, SSR token budget) and **MCP Server Inspector** (`initialize`, `tools/list` token tax, safety annotations, `toolsSchemaSha256` drift detection) scores on every Pull Request — powered by **[Cadinal Terminal](https://cadinal.win)**.

- **Zero API keys required** — calls Cadinal Terminal's public grading endpoints (`https://cadinal.win/api/v1/grade` and `/api/v1/grade-mcp`)
- **Zero runtime dependencies** — pure Node 24, runs in ~2 seconds with no `npm install`
- **Non-spammy PR comments** — updates a single comment in place on every push (`upsert` mode) and writes to the GitHub Job Summary
- **Optional CI quality gates** — fail PRs on score regressions (`min-score`, `min-mcp-score`) or unexpected MCP tool schema drift (`fail-on-schema-drift`)
- **Works pre-deploy too** — auto-detects `domain` and `mcp-url` from repo manifests (`CNAME`, `package.json`, `mcp.json`, `server.json`, `agent.json`) and falls back to a static local repository scan when no live endpoint is configured

---

## Quick Start (30 seconds)

Create `.github/workflows/cadinal-readiness.yml` in your repository:

```yaml
name: Agent & MCP Readiness

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  readiness:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: jin-dalrae/cadinal-readiness-action@v1
        with:
          domain: your-domain.com              # optional: live Agent-Readiness grade
          mcp-url: https://your-domain.com/mcp # optional: live MCP cold-grade
```

### Zero-Config Mode

Omit both `domain` and `mcp-url` — the action automatically detects them from `CNAME`, `package.json` (`homepage`), `mcp.json`, `server.json`, or `.well-known/agent-card.json`. If neither is found, it runs a static local repository readiness scan so PRs still get instant feedback.

```yaml
      - uses: jin-dalrae/cadinal-readiness-action@v1
```

### CI Quality Gate + MCP Schema Drift Guard

```yaml
      - uses: jin-dalrae/cadinal-readiness-action@v1
        with:
          domain: your-domain.com
          mcp-url: https://your-domain.com/mcp
          min-score: 80
          min-mcp-score: 85
          fail-on-schema-drift: true
```

---

## Example PR Comment

> ### Cadinal Agent-Readiness & MCP Report
>
> [![Agent Readiness 100/100 (A+)](https://cadinal.win/badge/readiness.svg?domain=cadinal.win)](https://cadinal.win/?view=grader&domain=cadinal.win) [![MCP Readiness 96/100 (A+)](https://cadinal.win/badge/mcp.svg?url=https%3A%2F%2Fcadinal.win%2Fmcp)](https://cadinal.win/?view=mcp-directory&url=https%3A%2F%2Fcadinal.win%2Fmcp)
>
> | Audit | Target | Score | Grade | Key Metrics | Links |
> | --- | --- | :---: | :---: | --- | --- |
> | **Agent-Readiness** | `cadinal.win` | **100/100** | **A+** | 11.6 KB (~2,975 tok) · live | [Report](https://cadinal.win/?view=grader&domain=cadinal.win) |
> | **MCP Inspector** | `https://cadinal.win/mcp` | **96/100** | **A+** | 70 tools · 52.0 KB (~13,300 tok) | [Directory](https://cadinal.win/?view=mcp-directory&url=https%3A%2F%2Fcadinal.win%2Fmcp) |
>
> Plus expandable per-check tables, prioritized fixes, 1-click Fix Kit links, and copy-pasteable README badges.

---

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `domain` | `''` | Public HTTPS domain or URL to grade for Agent-Readiness (e.g. `foxglove.dev`). |
| `mcp-url` | `''` | Public HTTPS Streamable HTTP MCP endpoint URL to cold-grade (e.g. `https://cadinal.win/mcp`). |
| `auto-detect` | `'true'` | Auto-detect `domain` and `mcp-url` from `CNAME`, `package.json`, `mcp.json`, `server.json`, `agent.json`, or repo homepage. |
| `local-scan` | `'auto'` | Static local repo scan: `'auto'` (when no live target is set), `'always'`, or `'never'`. |
| `refresh` | `'false'` | Force a fresh live scan instead of using the 1-hour cache (rate-limited to 6 fresh scans / 10 min per IP; automatically falls back to cache on `429`). |
| `list-in-directory` | `'true'` | Allow graded MCP endpoints to appear in the public [Cadinal Live MCP Directory](https://cadinal.win/?view=mcp-directory). |
| `min-score` | `''` | Minimum Agent-Readiness score (`0–100`) to pass CI. |
| `min-mcp-score` | `''` | Minimum MCP Readiness score (`0–100`) to pass CI. |
| `min-local-score` | `''` | Minimum local repo readiness score (`0–100`) to pass CI. |
| `fail-on-schema-drift` | `'false'` | Fail CI if the MCP server `tools/list` SHA-256 drifted from the prior audit. |
| `comment` | `'true'` | Post or update a PR comment with the scorecard. |
| `comment-mode` | `'upsert'` | `'upsert'` (update existing Cadinal comment in place) or `'new'` (always post a new comment). |
| `github-token` | `${{ github.token }}` | GitHub token with `pull-requests: write` permission. |
| `api-base-url` | `'https://cadinal.win'` | Cadinal Terminal API origin. |
| `working-directory` | `'.'` | Directory to inspect for `auto-detect` and `local-scan`. |

## Outputs

| Output | Description |
| --- | --- |
| `score` / `grade` | Live Agent-Readiness score (`0–100`) and letter grade (`A+`–`F`). |
| `report-url` / `receipt-url` | Interactive report URL and immutable UUID audit receipt URL. |
| `badge-url` / `badge-markdown` | Live SVG badge URL and ready-to-paste README Markdown. |
| `mcp-score` / `mcp-grade` | Live Cold-Grade MCP Inspector score (`0–100`) and letter grade. |
| `mcp-tool-count` | Number of tools advertised by `tools/list`. |
| `mcp-schema-drifted` | `'true'` if `toolsSchemaSha256` changed since the prior audit, else `'false'`. |
| `mcp-report-url` / `mcp-receipt-url` / `mcp-badge-url` | MCP Directory report, immutable receipt, and live SVG badge URLs. |
| `local-score` / `local-grade` | Local repository static readiness score and grade (when `local-scan` runs). |

---

## Development

```bash
npm test
```

## Links

- **Agent-Readiness Index & Grader:** https://cadinal.win/?view=grader
- **Live Cold-Grade MCP Directory:** https://cadinal.win/?view=mcp-directory
- **Cadinal Terminal MCP & Skill:** https://github.com/jin-dalrae/cadinal-terminal-mcp
