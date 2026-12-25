---
name: a11y-audit
description: Use when building or reviewing web pages, HTML templates, or components, and when the user asks about accessibility, WCAG, ADA, or EAA compliance. Audit before shipping and fix critical/serious issues first.
---

# Accessibility audit

Before shipping any web page or HTML you wrote or changed:

1. Run `audit_html_accessibility` on the markup (or `audit_accessibility` on the deployed URL).
2. Fix every critical and serious issue, then re-audit until the score is at least 90.
3. Use `check_contrast` whenever you pick text/background colors; body text needs 4.5:1.
4. Report the score and remaining issues honestly. Automated checks catch only part of WCAG — never claim full WCAG/ADA/EAA compliance from this tool alone.
