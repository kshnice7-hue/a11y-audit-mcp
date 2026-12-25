# A11y Audit MCP

Audit any web page or HTML for **WCAG 2.1 AA** accessibility issues — before your users, a regulator, or a plaintiff's lawyer finds them. Returns a 0–100 score, every issue with its WCAG reference, and a prioritized fix plan your AI agent can act on immediately.

Zero dependencies. No API key. Works as an MCP server, a Claude Code plugin, and a CLI/CI gate.

## Why

- The European Accessibility Act has been enforceable since June 2025, and US ADA website lawsuits keep climbing (3,117 federal filings in 2025).
- 95.9% of the top million home pages fail automated WCAG checks (WebAIM Million).
- Commercial tools charge for this: axe DevTools Pro is $60/user/month, Pope Tech starts at $25/month, WAVE API credits are $0.04 each.
- AI agents write a lot of HTML now — and ship inaccessible markup by default. This tool lets the agent check its own work.

## Install

### Claude Code plugin

```
/plugin marketplace add kshnice7-hue/a11y-audit-mcp
/plugin install a11y-audit@a11y-audit-marketplace
```

The bundled skill tells the agent to audit pages it builds and fix critical/serious issues before shipping.

### MCP server (any client)

```
claude mcp add a11y-audit -- npx -y a11y-audit-mcp
```

### CLI / CI gate

```
npx a11y-audit-mcp https://your-site.com --fail-on=serious
npx a11y-audit-mcp ./dist/index.html --fail-on=critical
```

Exit code 1 when an issue at or above the threshold is found — drop it into CI.

## Tools

| Tool | What it does |
|---|---|
| `audit_accessibility` | Fetch a public URL, audit its HTML, return score + issues + fix plan |
| `audit_html_accessibility` | Audit a raw HTML string (templates, components, generated markup) |
| `check_contrast` | WCAG contrast ratio for a color pair, AA/AAA pass/fail |
| `compare_accessibility` | Rank 2–5 URLs by accessibility score |

Checks include: missing `lang`, missing title, zoom-disabling viewport, image alt text (missing and placeholder), unlabeled form fields, nameless buttons/links, vague link text, heading structure, duplicate ids, positive tabindex, iframe titles, video captions, landmarks, skip links, and inline-style color contrast. URL fetching includes an SSRF guard (private/loopback addresses blocked).

## Honest scope

This is an automated static checker. It catches the issues that are mechanically detectable in HTML — a meaningful subset of WCAG, not all of it. It does **not** certify WCAG, ADA, or EAA compliance, and it is not legal advice. Keyboard flows, focus visibility, screen-reader behavior, and rendered contrast need manual testing with assistive technology. Anyone promising one-click compliance is selling something regulators have already fined.

## License

MIT
