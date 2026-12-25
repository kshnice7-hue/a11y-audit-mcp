'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const path = require('path');
const { auditHtml, checkContrast, contrastRatio, isPrivateIp } = require('../src/lib');

const BAD = `<html><head><meta name="viewport" content="width=device-width, user-scalable=no"></head>
<body><h2>Welcome</h2><h4>Sub</h4><img src="hero.png"><img src="x.png" alt="image">
<form><input type="text" name="email" placeholder="Email"></form>
<button></button><a href="/pricing"></a><a href="/x">click here</a>
<iframe src="https://example.com/embed"></iframe>
<p style="color:#999999;background-color:#ffffff">faint</p>
<div id="a"></div><span id="a"></span><div tabindex="3"></div></body></html>`;

const GOOD = `<!DOCTYPE html><html lang="en"><head><title>Accessible page</title>
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><a href="#main">Skip to content</a><main id="main"><h1>Hello</h1><h2>Section</h2>
<img src="team.jpg" alt="Our support team in the Seoul office">
<form><label for="email">Email</label><input id="email" type="email"></form>
<button>Save changes</button><a href="/pricing">See pricing plans</a>
<p style="color:#111111;background-color:#ffffff">readable</p></main></body></html>`;

test('bad page scores low and flags critical issues', () => {
  const r = auditHtml(BAD);
  assert.ok(r.score < 55, `score ${r.score}`);
  const ids = r.issues.map(i => i.id);
  for (const id of ['html-lang', 'document-title', 'meta-viewport-zoom', 'image-alt', 'form-label', 'button-name', 'link-name', 'iframe-title', 'color-contrast-inline', 'duplicate-id', 'tabindex-positive'])
    assert.ok(ids.includes(id), `missing ${id}`);
  assert.ok(r.fix_plan.length >= 5);
});

test('good page scores 100 with no issues', () => {
  const r = auditHtml(GOOD);
  assert.strictEqual(r.score, 100);
  assert.strictEqual(r.issues.length, 0);
});

test('contrast math matches WCAG reference values', () => {
  assert.strictEqual(contrastRatio('#000000', '#ffffff'), 21);
  assert.strictEqual(contrastRatio('#ffffff', '#ffffff'), 1);
  const fail = checkContrast({ foreground: '#999999', background: '#ffffff' });
  assert.strictEqual(fail.wcag_aa.pass, false);
  const pass = checkContrast({ foreground: '#111111', background: 'white' });
  assert.strictEqual(pass.wcag_aa.pass, true);
});

test('SSRF guard classifies private IPs', () => {
  assert.ok(isPrivateIp('127.0.0.1') && isPrivateIp('10.0.0.5') && isPrivateIp('192.168.1.1') && isPrivateIp('::1'));
  assert.ok(!isPrivateIp('8.8.8.8'));
});

test('MCP stdio roundtrip: initialize, tools/list, tools/call', async () => {
  const proc = spawn('node', [path.join(__dirname, '..', 'bin', 'a11y-audit.js')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  proc.stdout.setEncoding('utf8');
  const done = new Promise(resolve => {
    proc.stdout.on('data', d => {
      for (const line of d.split('\n')) if (line.trim()) lines.push(JSON.parse(line));
      if (lines.length >= 3) resolve();
    });
  });
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'check_contrast', arguments: { foreground: '#000', background: '#fff' } } }) + '\n');
  await done;
  proc.kill();
  assert.strictEqual(lines[0].result.serverInfo.name, 'a11y-audit-mcp');
  assert.strictEqual(lines[1].result.tools.length, 4);
  assert.match(lines[2].result.content[0].text, /21/);
});
