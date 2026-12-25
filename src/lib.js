'use strict';
const dns = require('dns').promises;
const net = require('net');

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
  }
  const low = ip.toLowerCase();
  return low === '::1' || low.startsWith('fe80:') || low.startsWith('fc') || low.startsWith('fd') || low === '::';
}

async function assertPublicUrl(raw) {
  const u = new URL(raw);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http/https URLs are allowed');
  if (u.hostname === 'localhost' || u.hostname.endsWith('.local')) throw new Error('Blocked local hostname');
  if (net.isIP(u.hostname)) {
    if (isPrivateIp(u.hostname)) throw new Error('Blocked private IP address');
  } else {
    const addrs = await dns.lookup(u.hostname, { all: true });
    if (addrs.some(a => isPrivateIp(a.address))) throw new Error('Blocked hostname resolving to a private IP');
  }
  return u;
}

async function fetchHtml(rawUrl) {
  let url = await assertPublicUrl(rawUrl);
  for (let hop = 0; hop <= 5; hop++) {
    const res = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'a11y-audit-mcp/0.1 (+accessibility audit)' }, signal: AbortSignal.timeout(15000) });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Redirect without Location header');
      url = await assertPublicUrl(new URL(loc, url).href);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url.href}`);
    const text = (await res.text()).slice(0, 2_000_000);
    return { url: url.href, html: text };
  }
  throw new Error('Too many redirects');
}

// --- tiny HTML helpers (regex-based, zero dependencies) ---
function attrs(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const body = tag.replace(/^<\/?[a-zA-Z][^>\s]*/, '');
  let m;
  while ((m = re.exec(body))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}
function tags(html, name) {
  const re = new RegExp(`<${name}\\b[^>]*>`, 'gi');
  return [...html.matchAll(re)].map(m => ({ raw: m[0], attrs: attrs(m[0]), index: m.index }));
}
function stripTags(s) { return s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim(); }
function innerText(html, name) {
  const re = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'gi');
  return [...html.matchAll(re)].map(m => ({ text: stripTags(m[1]), raw: m[0], attrs: attrs(m[0].slice(0, m[0].indexOf('>') + 1)) }));
}

function parseColor(c) {
  if (!c) return null;
  c = c.trim().toLowerCase();
  const named = { white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', yellow: '#ffff00', orange: '#ffa500', purple: '#800080' };
  if (named[c]) c = named[c];
  let m = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map(x => x + x).join('');
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  }
  m = c.match(/^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}
function luminance([r, g, b]) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrastRatio(fg, bg) {
  const a = parseColor(fg), b = parseColor(bg);
  if (!a || !b) throw new Error(`Unparseable color: ${!a ? fg : bg} (use #hex, rgb(), or a basic color name)`);
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
}
function checkContrast({ foreground, background, large_text = false }) {
  const ratio = contrastRatio(foreground, background);
  const aa = large_text ? 3 : 4.5, aaa = large_text ? 4.5 : 7;
  return { foreground, background, ratio, large_text,
    wcag_aa: { required: aa, pass: ratio >= aa },
    wcag_aaa: { required: aaa, pass: ratio >= aaa },
    verdict: ratio >= aa ? 'Passes WCAG AA contrast' : `Fails WCAG AA: needs at least ${aa}:1, has ${ratio}:1` };
}

const SEV_POINTS = { critical: 12, serious: 7, moderate: 3, minor: 1 };

function auditHtml(html, url = null) {
  const issues = [];
  const add = (id, severity, wcag, message, fix, count = 1, examples = []) =>
    issues.push({ id, severity, wcag, message, fix, count, ...(examples.length ? { examples: examples.slice(0, 3) } : {}) });
  const clean = html.replace(/<!--[\s\S]*?-->/g, '');

  const htmlTag = tags(clean, 'html')[0];
  if (!htmlTag || !htmlTag.attrs.lang) add('html-lang', 'serious', '3.1.1 Language of Page', 'The <html> element has no lang attribute; screen readers cannot pick the right pronunciation.', 'Add lang="en" (or the page language) to <html>.');

  const title = innerText(clean, 'title')[0];
  if (!title || !title.text) add('document-title', 'serious', '2.4.2 Page Titled', 'Page has no <title>.', 'Add a descriptive <title>.');

  for (const meta of tags(clean, 'meta')) {
    if ((meta.attrs.name || '').toLowerCase() === 'viewport') {
      const c = (meta.attrs.content || '').toLowerCase();
      if (/user-scalable\s*=\s*no/.test(c) || /maximum-scale\s*=\s*1(\.0)?\b/.test(c))
        add('meta-viewport-zoom', 'serious', '1.4.4 Resize Text', 'Viewport meta disables zoom (user-scalable=no or maximum-scale=1).', 'Remove user-scalable=no / maximum-scale so users can zoom to 200%.');
    }
  }

  const imgs = tags(clean, 'img');
  const noAlt = imgs.filter(t => !('alt' in t.attrs) && t.attrs.role !== 'presentation' && t.attrs['aria-hidden'] !== 'true');
  if (noAlt.length) add('image-alt', 'critical', '1.1.1 Non-text Content', `${noAlt.length} image(s) have no alt attribute.`, 'Add descriptive alt text, or alt="" for purely decorative images.', noAlt.length, noAlt.map(t => t.attrs.src || t.raw.slice(0, 80)));
  const badAlt = imgs.filter(t => 'alt' in t.attrs && /^(image|picture|photo|img|graphic)\.?$/i.test(t.attrs.alt.trim()));
  if (badAlt.length) add('image-alt-quality', 'moderate', '1.1.1 Non-text Content', `${badAlt.length} image(s) have placeholder alt text like "image".`, 'Describe the content/purpose, not the medium.', badAlt.length);

  const labelFors = new Set(tags(clean, 'label').map(t => t.attrs.for).filter(Boolean));
  const inputs = [...tags(clean, 'input'), ...tags(clean, 'select'), ...tags(clean, 'textarea')]
    .filter(t => !['hidden', 'submit', 'button', 'reset', 'image'].includes((t.attrs.type || '').toLowerCase()));
  const unlabeled = inputs.filter(t => !(t.attrs.id && labelFors.has(t.attrs.id)) && !t.attrs['aria-label'] && !t.attrs['aria-labelledby'] && !t.attrs.title);
  if (unlabeled.length) add('form-label', 'critical', '1.3.1 / 3.3.2 Labels or Instructions', `${unlabeled.length} form field(s) have no associated label or aria-label.`, 'Pair each field with <label for="..."> or aria-label. Placeholder alone is not a label.', unlabeled.length, unlabeled.map(t => t.attrs.name || t.attrs.id || t.attrs.type || 'field'));

  const buttons = innerText(clean, 'button').filter(b => !b.text && !b.attrs['aria-label'] && !b.attrs.title);
  const inputBtns = tags(clean, 'input').filter(t => ['button', 'submit'].includes((t.attrs.type || '').toLowerCase()) && !t.attrs.value && !t.attrs['aria-label']);
  if (buttons.length + inputBtns.length) add('button-name', 'critical', '4.1.2 Name, Role, Value', `${buttons.length + inputBtns.length} button(s) have no accessible name.`, 'Give every button visible text or an aria-label.', buttons.length + inputBtns.length);

  const links = innerText(clean, 'a');
  const emptyLinks = links.filter(l => !l.text && !l.attrs['aria-label'] && !l.attrs.title);
  if (emptyLinks.length) add('link-name', 'serious', '2.4.4 Link Purpose', `${emptyLinks.length} link(s) have no accessible name.`, 'Add link text or aria-label describing the destination.', emptyLinks.length, emptyLinks.map(l => l.attrs.href || ''));
  const vague = links.filter(l => /^(click here|here|more|read more|link|this)$/i.test(l.text));
  if (vague.length) add('link-purpose', 'moderate', '2.4.4 Link Purpose', `${vague.length} link(s) use vague text ("click here" / "read more").`, 'Make link text describe the destination out of context.', vague.length, vague.map(l => l.text));

  const headings = [...clean.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map(m => ({ level: Number(m[1]), text: stripTags(m[2]) }));
  if (!headings.some(h => h.level === 1)) add('heading-h1', 'moderate', '1.3.1 / 2.4.6 Headings', 'Page has no <h1>.', 'Add one <h1> naming the page topic.');
  let skips = 0;
  for (let i = 1; i < headings.length; i++) if (headings[i].level > headings[i - 1].level + 1) skips++;
  if (skips) add('heading-order', 'moderate', '1.3.1 Info and Relationships', `Heading levels skip ${skips} time(s) (e.g. h2 followed by h4).`, 'Nest headings in order without skipping levels.', skips);
  const emptyHeadings = headings.filter(h => !h.text);
  if (emptyHeadings.length) add('heading-empty', 'moderate', '2.4.6 Headings and Labels', `${emptyHeadings.length} heading(s) are empty.`, 'Remove empty headings or give them text.', emptyHeadings.length);

  const ids = [...clean.matchAll(/\bid\s*=\s*"([^"]+)"/gi)].map(m => m[1]);
  const dup = [...new Set(ids.filter((v, i) => ids.indexOf(v) !== i))];
  if (dup.length) add('duplicate-id', 'moderate', '4.1.1 Parsing', `Duplicate id attribute(s): ${dup.slice(0, 3).join(', ')}.`, 'Make ids unique; duplicates break label/aria references.', dup.length, dup);

  const posTab = [...clean.matchAll(/\btabindex\s*=\s*"?([1-9]\d*)/gi)];
  if (posTab.length) add('tabindex-positive', 'moderate', '2.4.3 Focus Order', `${posTab.length} element(s) use positive tabindex, hijacking tab order.`, 'Use tabindex="0" or "-1" and rely on DOM order.', posTab.length);

  const iframes = tags(clean, 'iframe').filter(t => !t.attrs.title);
  if (iframes.length) add('iframe-title', 'serious', '4.1.2 Name, Role, Value', `${iframes.length} iframe(s) have no title.`, 'Add a title describing the embedded content.', iframes.length);

  const videos = innerText(clean, 'video').filter(v => !/<track\b[^>]*kind\s*=\s*"(captions|subtitles)"/i.test(v.raw));
  if (videos.length) add('video-captions', 'serious', '1.2.2 Captions', `${videos.length} <video> element(s) have no captions/subtitles track.`, 'Add <track kind="captions"> with a WebVTT file.', videos.length);

  if (!/<main\b/i.test(clean) && !/role\s*=\s*"main"/i.test(clean))
    add('landmark-main', 'minor', '1.3.1 / 2.4.1 Bypass Blocks', 'No <main> landmark found.', 'Wrap primary content in <main> so assistive tech can jump to it.');
  if (!/href\s*=\s*"#[^"]*"\s*[^>]*>\s*(skip|jump)/i.test(clean))
    add('skip-link', 'minor', '2.4.1 Bypass Blocks', 'No "skip to content" link detected.', 'Add a skip link as the first focusable element.');

  // inline-style contrast pairs
  const contrastFails = [];
  for (const m of clean.matchAll(/style\s*=\s*"([^"]*)"/gi)) {
    const style = m[1];
    const fg = (style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i) || [])[1];
    const bg = (style.match(/background(?:-color)?\s*:\s*([^;]+)/i) || [])[1];
    if (fg && bg) {
      try { const r = contrastRatio(fg.trim(), bg.trim()); if (r < 4.5) contrastFails.push(`${fg.trim()} on ${bg.trim()} = ${r}:1`); } catch { /* ignore unparseable */ }
    }
  }
  if (contrastFails.length) add('color-contrast-inline', 'serious', '1.4.3 Contrast (Minimum)', `${contrastFails.length} inline style(s) pair text/background colors below 4.5:1.`, 'Darken text or lighten background until contrast is at least 4.5:1 (3:1 for large text).', contrastFails.length, contrastFails);

  const deduction = issues.reduce((s, i) => s + SEV_POINTS[i.severity] * Math.min(i.count, 5), 0);
  const score = Math.max(0, 100 - deduction);
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 55 ? 'C' : score >= 35 ? 'D' : 'F';
  const counts = {};
  for (const i of issues) counts[i.severity] = (counts[i.severity] || 0) + i.count;
  const priority = [...issues].sort((a, b) => SEV_POINTS[b.severity] - SEV_POINTS[a.severity]);
  return {
    ...(url ? { url } : {}),
    score, grade,
    summary: issues.length === 0
      ? 'No issues found by automated static checks. This is not a WCAG conformance certification; manual testing with assistive technology is still required.'
      : `${issues.length} issue type(s), ${Object.values(counts).reduce((a, b) => a + b, 0)} occurrence(s). Automated static checks catch only part of WCAG; manual testing is still required.`,
    counts_by_severity: counts,
    issues: priority,
    fix_plan: priority.map((i, n) => `${n + 1}. [${i.severity}] ${i.fix}`),
  };
}

async function auditUrl(url) {
  const { url: finalUrl, html } = await fetchHtml(url);
  return auditHtml(html, finalUrl);
}

async function compareUrls(urls) {
  if (!Array.isArray(urls) || urls.length < 2 || urls.length > 5) throw new Error('Provide 2-5 URLs');
  const results = [];
  for (const u of urls) {
    try { const r = await auditUrl(u); results.push({ url: r.url, score: r.score, grade: r.grade, counts_by_severity: r.counts_by_severity, top_issues: r.issues.slice(0, 3).map(i => i.id) }); }
    catch (e) { results.push({ url: u, error: e.message }); }
  }
  results.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return { ranking: results };
}

module.exports = { auditHtml, auditUrl, compareUrls, checkContrast, contrastRatio, isPrivateIp };
