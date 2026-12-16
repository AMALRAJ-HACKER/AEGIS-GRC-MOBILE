-- 0019_easy_setup_checks.sql
-- Registers the easy-setup automated checks used by the Automated Checks page:
--   * source 'domain'          — zero-setup DNS / HTTPS / exposure checks (9)
--   * source 'github_security' — GitHub repository security hygiene (9)
-- Evaluators live in src/lib/checkEngine/catalog.ts (ids must match).
-- Numbered 0019 so it doesn't collide with either the web or mobile migration series.
-- Safe to re-run.

-- Resolve unqualified table names in public, whatever the SQL Editor's search_path is.
set search_path = public, extensions;

-- SOC 2 control referenced by the new checks that 0013 did not seed.
insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
  ('CC2.3','Communication with external parties','Communicate with external parties about matters affecting internal control','Communication','Publish a vulnerability disclosure policy (SECURITY.md, security.txt) with a monitored contact.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'soc2'
on conflict (framework_id, control_id) do nothing;

insert into controls_checks (id, version, source, title, description, linked_control_ids)
values
  -- Domain (zero setup)
  ('dom-https-valid',       1, 'domain', 'Website served over valid HTTPS', 'The site answers on HTTPS with a certificate browsers trust.', array['CC6.7']),
  ('dom-http-redirect',     1, 'domain', 'HTTP redirects to HTTPS', 'Plain-HTTP requests are permanently redirected to HTTPS.', array['CC6.7']),
  ('dom-hsts',              1, 'domain', 'HSTS enforced (>= 180 days)', 'Strict-Transport-Security stops browsers from downgrading to HTTP.', array['CC6.7']),
  ('dom-security-headers',  1, 'domain', 'Browser security headers set', 'Content-Security-Policy, X-Content-Type-Options and clickjacking protection are present.', array['CC6.6']),
  ('dom-spf',               1, 'domain', 'SPF record restricts email senders', 'A single SPF record ending in -all or ~all limits who can send mail as the domain.', array['CC6.6']),
  ('dom-dmarc',             1, 'domain', 'DMARC enforced (quarantine/reject)', 'DMARC tells receivers to quarantine or reject spoofed email.', array['CC6.6']),
  ('dom-dnssec',            1, 'domain', 'DNSSEC enabled', 'DNS answers for the domain are cryptographically signed.', array['CC6.6']),
  ('dom-security-txt',      1, 'domain', 'Vulnerability disclosure contact published', '/.well-known/security.txt (RFC 9116) tells researchers how to report issues.', array['CC2.3']),
  ('dom-no-exposed-files',  1, 'domain', 'No exposed .git or .env files', 'Source control metadata and environment files are not publicly downloadable.', array['CC6.1']),
  -- GitHub security hygiene
  ('gh-secret-scanning',        1, 'github_security', 'Secret scanning enabled', 'GitHub scans commits for leaked credentials.', array['CC6.1','CC7.1']),
  ('gh-push-protection',        1, 'github_security', 'Secret push protection enabled', 'Pushes that contain secrets are blocked before they land.', array['CC6.1']),
  ('gh-dependabot-alerts',      1, 'github_security', 'Dependabot vulnerability alerts enabled', 'GitHub alerts on dependencies with known vulnerabilities.', array['CC7.1']),
  ('gh-no-critical-vulns',      1, 'github_security', 'No open critical/high dependency vulnerabilities', 'No open Dependabot alerts of critical or high severity.', array['CC7.1']),
  ('gh-dependabot-config',      1, 'github_security', 'Automated dependency updates configured', '.github/dependabot.yml keeps dependencies patched automatically.', array['CC7.1','CC8.1']),
  ('gh-security-policy',        1, 'github_security', 'Security policy (SECURITY.md) published', 'Documents a private channel for reporting vulnerabilities.', array['CC2.3']),
  ('gh-codeowners',             1, 'github_security', 'CODEOWNERS defined', 'Every change has an accountable reviewer.', array['CC8.1']),
  ('gh-force-push-blocked',     1, 'github_security', 'Force pushes blocked on default branch', 'History on the default branch cannot be rewritten.', array['CC8.1']),
  ('gh-actions-readonly-token', 1, 'github_security', 'GitHub Actions token read-only by default', 'Workflows get a read-only GITHUB_TOKEN unless they request more.', array['CC6.1','CC8.1'])
on conflict (id) do update set
  version = excluded.version,
  source = excluded.source,
  title = excluded.title,
  description = excluded.description,
  linked_control_ids = excluded.linked_control_ids,
  is_active = true,
  updated_at = now();
