#!/usr/bin/env node
'use strict';
const fs = require('fs');
const { auditHtml, auditUrl, compareUrls, checkContrast } = require('../src/lib');

const TOOLS = [
  { name: 'audit_accessibility', description: 'Fetch a public URL and audit its HTML for WCAG 2.1 AA accessibility issues (alt text, labels, headings, link names, contrast in inline styles, landmarks, zoom). Returns a 0-100 score, issues with WCAG references, and a prioritized fix plan. Automated static checks only; not a conformance certification.',
    inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'Public http/https URL to audit' } }, required: ['url'] } },
  { name: 'audit_html_accessibility', description: 'Audit a raw HTML string for WCAG 2.1 AA issues without fetching. Use for templates, components, or generated markup before shipping.',
    inputSchema: { type: 'object', properties: { html: { type: 'string' } }, required: ['html'] } },
  { name: 'check_contrast', description: 'Compute the WCAG contrast ratio between a foreground and background color (#hex, rgb(), or basic color name) and report AA/AAA pass or fail.',
    inputSchema: { type: 'object', properties: { foreground: { type: 'string' }, background: { type: 'string' }, large_text: { type: 'boolean', description: 'True for text >=18pt, or >=14pt bold' } }, required: ['foreground', 'background'] } },
  { name: 'compare_accessibility', description: 'Audit 2-5 public URLs and rank them by accessibility score. Useful for competitor or before/after comparisons.',
    inputSchema: { type: 'object', properties: { urls: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 5 } }, required: ['urls'] } },
];

async function callTool(name, args = {}) {
  switch (name) {
    case 'audit_accessibility': return auditUrl(args.url);
    case 'audit_html_accessibility': return auditHtml(String(args.html || ''));
    case 'check_contrast': return checkContrast(args);
    case 'compare_accessibility': return compareUrls(args.urls);
    default: throw new Error(`Unknown tool: ${name}`);
  }
}

async function runCli(argv) {
  const target = argv[0];
  const failOn = (argv.find(a => a.startsWith('--fail-on=')) || '').split('=')[1];
  let result;
  if (/^https?:\/\//.test(target)) result = await auditUrl(target);
  else result = auditHtml(fs.readFileSync(target, 'utf8'));
  console.log(JSON.stringify(result, null, 2));
  if (failOn) {
    const order = ['minor', 'moderate', 'serious', 'critical'];
    const hit = result.issues.some(i => order.indexOf(i.severity) >= order.indexOf(failOn));
    if (hit) process.exit(1);
  }
}

function runMcp() {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', async chunk => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      const reply = obj => process.stdout.write(JSON.stringify(obj) + '\n');
      if (msg.method === 'initialize') {
        reply({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'a11y-audit-mcp', version: '0.1.0' } } });
      } else if (msg.method === 'tools/list') {
        reply({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } });
      } else if (msg.method === 'tools/call') {
        try {
          const out = await callTool(msg.params.name, msg.params.arguments || {});
          reply({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] } });
        } catch (e) {
          reply({ jsonrpc: '2.0', id: msg.id, result: { isError: true, content: [{ type: 'text', text: `Error: ${e.message}` }] } });
        }
      } else if (msg.method === 'ping') {
        reply({ jsonrpc: '2.0', id: msg.id, result: {} });
      } else if (msg.id !== undefined && !String(msg.method || '').startsWith('notifications/')) {
        reply({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
      }
    }
  });
}

if (process.argv.length > 2) runCli(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(2); });
else runMcp();
