-- 0023_core_frameworks_trust.sql
-- Makes SOC 2, DPDP and CERT-In the three fully supported ("core") frameworks:
--   1) frameworks.support_level: core | preview
--   2) Per-control auditor content: evidence_guidance, review_frequency,
--      applicability_key (a scoping question that decides whether it applies)
--   3) Framework scoping: questions per framework, each org's answers, and
--      apply_framework_scope() which marks out-of-scope controls Not applicable
--      with a recorded reason (and restores them when the answer changes)
--   4) Not-applicable justification (na_reason) on assessments
--   5) Retires the duplicate legacy DPDP controls (DP-*, PR-*) and moves their
--      evidence links, tasks, risk links, status, notes and owner onto the
--      section-level control that replaces each one
-- Requires 0022. Safe to re-run.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1) Columns
-- ---------------------------------------------------------------------------
alter table public.frameworks add column if not exists support_level text not null default 'preview';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'frameworks_support_level_chk') then
    alter table public.frameworks add constraint frameworks_support_level_chk check (support_level in ('core', 'preview'));
  end if;
end $$;
update public.frameworks set support_level = 'core'
 where slug in ('soc2', 'dpdp-act', 'cert-in') and support_level <> 'core';

alter table public.framework_controls add column if not exists evidence_guidance text;
alter table public.framework_controls add column if not exists review_frequency text;
alter table public.framework_controls add column if not exists applicability_key text;
alter table public.framework_controls add column if not exists retired_at timestamptz;
alter table public.framework_controls add column if not exists superseded_by text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'framework_controls_review_frequency_chk') then
    alter table public.framework_controls add constraint framework_controls_review_frequency_chk
      check (review_frequency is null or review_frequency in ('continuous', 'quarterly', 'annual', 'event'));
  end if;
end $$;

alter table public.compliance_assessments add column if not exists na_reason text;
alter table public.compliance_assessments add column if not exists scope_prior_status control_status;

-- status_set_by gains 'scope' (set by apply_framework_scope)
alter table public.compliance_assessments drop constraint if exists compliance_assessments_status_set_by_chk;
alter table public.compliance_assessments add constraint compliance_assessments_status_set_by_chk
  check (status_set_by in ('manual', 'automation', 'scope'));

-- ---------------------------------------------------------------------------
-- 2) Scoping questions and answers
-- ---------------------------------------------------------------------------
create table if not exists public.framework_scope_questions (
  framework_id uuid not null references public.frameworks(id) on delete cascade,
  key text not null,
  question text not null,
  help text,
  sort int not null default 0,
  primary key (framework_id, key)
);
alter table public.framework_scope_questions enable row level security;
drop policy if exists framework_scope_questions_read on public.framework_scope_questions;
create policy framework_scope_questions_read on public.framework_scope_questions for select using (true);

create table if not exists public.framework_scopes (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  framework_id uuid not null references public.frameworks(id) on delete cascade,
  answers jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, framework_id)
);
alter table public.framework_scopes enable row level security;

create or replace function public.can_manage_scope(org_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organization_memberships
     where organization_id = org_id and user_id = auth.uid() and status = 'active'
       and role in ('super_admin', 'org_admin', 'grc_analyst')
  );
$$;

drop policy if exists framework_scopes_member_read on public.framework_scopes;
create policy framework_scopes_member_read on public.framework_scopes
  for select using (is_org_member(organization_id));
drop policy if exists framework_scopes_manage on public.framework_scopes;
create policy framework_scopes_manage on public.framework_scopes
  for all using (can_manage_scope(organization_id)) with check (can_manage_scope(organization_id));

insert into public.framework_scope_questions (framework_id, key, question, help, sort)
select f.id, q.key, q.question, q.help, q.sort
from public.frameworks f
join (values
  ('soc2', 'soc2_availability', 'Is Availability in scope for your SOC 2 report?', 'Choose this if you make uptime or recovery commitments (SLAs) to customers. Adds A1.1–A1.3.', 10),
  ('soc2', 'soc2_confidentiality', 'Is Confidentiality in scope?', 'Choose this if customers entrust you with confidential business data (contracts, IP, financials). Adds C1.1–C1.2.', 20),
  ('soc2', 'soc2_processing_integrity', 'Is Processing Integrity in scope?', 'Choose this if customers rely on you to process transactions or calculations completely and accurately (payments, payroll, billing). Adds PI1.1–PI1.5.', 30),
  ('soc2', 'soc2_privacy', 'Is Privacy in scope?', 'Choose this if you collect personal information directly from individuals and want the report to cover it. Adds P1.1–P8.1.', 40),
  ('dpdp-act', 'dpdp_children', 'Do you process personal data of children (under 18)?', 'Triggers verifiable parental consent and the ban on tracking and targeted advertising (s.9).', 10),
  ('dpdp-act', 'dpdp_disability_guardian', 'Do you process data of persons with disability who act through a lawful guardian?', 'Requires the guardian''s verified consent (s.9(1), Rule 11).', 20),
  ('dpdp-act', 'dpdp_consent_manager', 'Do you collect or manage consent through a registered Consent Manager?', 'Only if you integrate a Board-registered Consent Manager (s.6(7)-(9)).', 30),
  ('dpdp-act', 'dpdp_sdf', 'Has the Central Government notified you as a Significant Data Fiduciary?', 'Adds DPO in India, independent data audit and periodic DPIA (s.10). Answer No unless notified.', 40),
  ('dpdp-act', 'dpdp_third_schedule', 'Are you a large e-commerce, online gaming or social media platform covered by the Third Schedule?', 'Third Schedule classes must erase data of inactive users after the specified period (Rule 8).', 50),
  ('dpdp-act', 'dpdp_cross_border', 'Is personal data stored, processed or accessed outside India?', 'Includes cloud regions, support teams and sub-processors abroad (s.16).', 60),
  ('cert-in', 'certin_infra_provider', 'Are you a data centre, VPS, cloud or VPN service provider?', 'These providers must keep validated subscriber records for 5 years (Direction vi).', 10),
  ('cert-in', 'certin_vasp', 'Are you a virtual asset service provider, exchange or custodian wallet provider?', 'These providers must keep KYC and transaction records for 5 years (Direction vii).', 20)
) as q(slug, key, question, help, sort) on q.slug = f.slug
on conflict (framework_id, key) do update
  set question = excluded.question, help = excluded.help, sort = excluded.sort;

-- ---------------------------------------------------------------------------
-- 3) Control content: evidence guidance, review frequency, applicability
-- ---------------------------------------------------------------------------
update public.framework_controls fc
   set evidence_guidance = v.evidence, review_frequency = v.freq, applicability_key = v.akey
  from public.frameworks f,
(values
 -- SOC 2
 ('soc2','CC1.1','annual',null,'Code of conduct with signed acknowledgements from all staff; whistleblower/ethics reporting channel; record of how violations were handled.'),
 ('soc2','CC1.2','annual',null,'Board or advisory charter; minutes showing security and risk were discussed at least annually; list of independent members if any.'),
 ('soc2','CC1.3','annual',null,'Current org chart; job descriptions with security responsibilities; documented reporting line of the security owner.'),
 ('soc2','CC1.4','annual',null,'Hiring procedure with background checks; training records; annual performance review records for in-scope staff.'),
 ('soc2','CC1.5','annual',null,'Signed policy acknowledgements; disciplinary policy; performance objectives that include control duties.'),
 ('soc2','CC2.1','annual',null,'System description (boundaries, components, data flows); asset and data inventories; evidence that monitoring data is reviewed.'),
 ('soc2','CC2.2','annual',null,'Policies published on the intranet; onboarding security training; internal channel for reporting security concerns.'),
 ('soc2','CC2.3','annual',null,'Customer-facing security/trust page or terms describing commitments; SECURITY.md or security.txt; customer notification procedure.'),
 ('soc2','CC3.1','annual',null,'Documented service commitments and system requirements (SLAs, security commitments in contracts) used as risk objectives.'),
 ('soc2','CC3.2','annual',null,'Risk assessment performed in the audit period: scored risk register with owners and treatment decisions.'),
 ('soc2','CC3.3','annual',null,'Fraud risks (insider access, payment fraud, data theft) recorded in the risk assessment with mitigating controls.'),
 ('soc2','CC3.4','event',null,'Evidence that significant changes (new product, vendor, office, acquisition) triggered a risk review.'),
 ('soc2','CC4.1','quarterly',null,'Results of automated control monitoring and/or internal audit or self-assessment performed in the period.'),
 ('soc2','CC4.2','quarterly',null,'Deficiencies tracked as tasks with owners and due dates; escalation to management for overdue items.'),
 ('soc2','CC5.1','annual',null,'Risk-to-control mapping showing each significant risk is addressed by one or more controls.'),
 ('soc2','CC5.2','annual',null,'IT general controls documented for access, change management, operations and development.'),
 ('soc2','CC5.3','annual',null,'Approved policy set (information security, access, change, incident, vendor, BCP) with version and review dates.'),
 ('soc2','CC6.1','continuous',null,'MFA enforced on identity provider, cloud and source control (screenshots or automated check); RBAC design; encryption key management.'),
 ('soc2','CC6.2','continuous',null,'Access request and approval records for a sample of new joiners; MFA enrolment before access is granted.'),
 ('soc2','CC6.3','quarterly',null,'Quarterly user access reviews with sign-off; offboarding tickets showing same-day revocation; key rotation records.'),
 ('soc2','CC6.4','annual',null,'Office badge access lists and reviews; cloud provider SOC 2 report covering data centre physical security.'),
 ('soc2','CC6.5','event',null,'Device return and wipe records; certificates of data destruction; data deletion procedure.'),
 ('soc2','CC6.6','continuous',null,'Firewall/security group rules; no public storage or open admin ports (automated checks); WAF or DDoS protection configuration.'),
 ('soc2','CC6.7','continuous',null,'TLS configuration and HTTPS checks; encryption at rest settings for databases, storage and backups; restrictions on removable media.'),
 ('soc2','CC6.8','continuous',null,'EDR/anti-malware deployment report covering all endpoints; dependency vulnerability scanning; software installation restrictions.'),
 ('soc2','CC7.1','continuous',null,'Vulnerability scan reports and remediation within SLA; configuration baselines and drift monitoring.'),
 ('soc2','CC7.2','continuous',null,'Centralised logging (e.g. CloudTrail, SIEM) enabled; alert rules; sample of alerts reviewed.'),
 ('soc2','CC7.3','event',null,'Triage procedure; log of security events evaluated and whether they were declared incidents.'),
 ('soc2','CC7.4','annual',null,'Incident response plan; records of incidents handled in the period or a tabletop exercise if none occurred.'),
 ('soc2','CC7.5','annual',null,'Post-incident reviews with corrective actions; recovery steps documented and tested.'),
 ('soc2','CC8.1','continuous',null,'Branch protection and required PR review (automated check); sample of changes showing approval, testing and deployment records.'),
 ('soc2','CC9.1','annual',null,'Business continuity and disaster recovery plans; business impact analysis; insurance coverage where relevant.'),
 ('soc2','CC9.2','annual',null,'Vendor inventory with risk tiers; security reviews (SOC 2/ISO reports) for critical vendors; contracts with security terms.'),
 ('soc2','A1.1','quarterly','soc2_availability','Capacity monitoring dashboards and alerts; autoscaling configuration; capacity review records.'),
 ('soc2','A1.2','continuous','soc2_availability','Backup configuration and success logs; multi-AZ/redundancy design; environmental protections from the cloud provider report.'),
 ('soc2','A1.3','annual','soc2_availability','Disaster recovery or backup restore test performed in the period with results and fixes.'),
 ('soc2','C1.1','annual','soc2_confidentiality','Data classification policy; inventory of confidential data; access restrictions and encryption for it.'),
 ('soc2','C1.2','event','soc2_confidentiality','Retention schedule; records of secure deletion of confidential data at end of retention or contract.'),
 ('soc2','PI1.1','annual','soc2_processing_integrity','Processing specifications and data definitions communicated to users and staff.'),
 ('soc2','PI1.2','continuous','soc2_processing_integrity','Input validation rules; rejected-input handling; reconciliation of imported data.'),
 ('soc2','PI1.3','continuous','soc2_processing_integrity','Job monitoring and error alerts; evidence that processing errors are investigated and corrected.'),
 ('soc2','PI1.4','continuous','soc2_processing_integrity','Output reconciliations; access controls on report distribution.'),
 ('soc2','PI1.5','continuous','soc2_processing_integrity','Database integrity constraints; backup and restore evidence for stored processing data.'),
 ('soc2','P1.1','annual','soc2_privacy','Published privacy notice with version history.'),
 ('soc2','P2.1','continuous','soc2_privacy','Consent capture screens and consent records; opt-out mechanism.'),
 ('soc2','P3.1','annual','soc2_privacy','Data minimisation review of collection points; data inventory showing purpose per field.'),
 ('soc2','P3.2','continuous','soc2_privacy','Explicit consent records for sensitive data.'),
 ('soc2','P4.1','annual','soc2_privacy','Purpose register; access restrictions aligned with stated purposes.'),
 ('soc2','P4.2','annual','soc2_privacy','Retention schedule and evidence that purge jobs run.'),
 ('soc2','P4.3','event','soc2_privacy','Secure disposal records for personal information.'),
 ('soc2','P5.1','event','soc2_privacy','Access request log with response times; sample of completed requests.'),
 ('soc2','P5.2','event','soc2_privacy','Correction request log; evidence corrections reached processors.'),
 ('soc2','P6.1','annual','soc2_privacy','Sub-processor list; data processing agreements; disclosure approvals.'),
 ('soc2','P6.2','event','soc2_privacy','Log of authorised disclosures, including government and law-enforcement requests.'),
 ('soc2','P6.3','event','soc2_privacy','Privacy incident register.'),
 ('soc2','P6.4','annual','soc2_privacy','Privacy clauses in vendor contracts; periodic vendor privacy assessments.'),
 ('soc2','P6.5','annual','soc2_privacy','Contract clauses requiring vendors to report unauthorised disclosures within a set time.'),
 ('soc2','P6.6','event','soc2_privacy','Breach notification procedure and templates; copies of notifications sent, if any.'),
 ('soc2','P6.7','event','soc2_privacy','Ability to produce, per data subject, the list of third parties their data went to; sample report.'),
 ('soc2','P7.1','annual','soc2_privacy','Validation at data capture; periodic data quality review records.'),
 ('soc2','P8.1','event','soc2_privacy','Privacy inquiry and complaint log with resolution and response times.'),
 -- DPDP
 ('dpdp-act','DPDP-S4','annual',null,'Record of processing activities mapping each activity to consent or a s.7 legitimate use.'),
 ('dpdp-act','DPDP-S5','annual',null,'Current privacy notice (with version) itemising personal data and purposes, how to withdraw consent, exercise rights and complain to the Board.'),
 ('dpdp-act','DPDP-S5(2)','event',null,'Copy of the notice sent to existing users and delivery records (email/app logs).'),
 ('dpdp-act','DPDP-S5(3)','annual',null,'Screenshots of the notice and consent request with language options.'),
 ('dpdp-act','DPDP-S6(1)','continuous',null,'Consent screens showing granular, unticked, per-purpose choices; review confirming no bundled or forced consent.'),
 ('dpdp-act','DPDP-S6(4)','continuous',null,'Withdrawal option as easy as giving consent (screenshots); records showing processing stopped and processors were told.'),
 ('dpdp-act','DPDP-S6(7)','annual','dpdp_consent_manager','Agreement with a Board-registered Consent Manager and its registration number; integration records.'),
 ('dpdp-act','DPDP-S6(10)','continuous',null,'Consent ledger export: principal, notice version, purposes, timestamp and channel for a sample of users.'),
 ('dpdp-act','DPDP-S7','annual',null,'Register of processing that relies on legitimate uses, with the s.7 clause relied on and justification.'),
 ('dpdp-act','DPDP-S8(1)','annual',null,'Named privacy owner; privacy programme document covering in-house and processor processing.'),
 ('dpdp-act','DPDP-S8(2)','annual',null,'Signed data processing agreements with every Data Processor, covering instructions, safeguards and breach notice.'),
 ('dpdp-act','DPDP-S8(3)','annual',null,'Validation rules at capture; correction workflow; review step before data is used for decisions or disclosed.'),
 ('dpdp-act','DPDP-S8(4)','annual',null,'Privacy policies, privacy-by-design review records, staff training on personal data handling.'),
 ('dpdp-act','DPDP-S8(5)','continuous',null,'Rule 6 evidence: encryption/masking of personal data, access control and reviews, logging and monitoring, backups, and processor safeguards.'),
 ('dpdp-act','DPDP-S8(6)','annual',null,'Breach response procedure with Board and principal notification templates and 72-hour timeline; records of any breaches notified.'),
 ('dpdp-act','DPDP-S8(7)','quarterly',null,'Retention schedule by data category; purge job logs; processor deletion confirmations.'),
 ('dpdp-act','DPDP-S8(8)-TS','quarterly','dpdp_third_schedule','Inactivity erasure job configuration per Third Schedule class; sample 48-hour pre-erasure notices.'),
 ('dpdp-act','DPDP-S8(9)','annual',null,'Website/app screenshot showing DPO or contact person details.'),
 ('dpdp-act','DPDP-S8(10)','event',null,'Grievance channel; grievance log showing receipt and resolution dates within the prescribed period.'),
 ('dpdp-act','DPDP-S8-LOGS','annual',null,'Log retention configuration showing processing logs kept for at least one year.'),
 ('dpdp-act','DPDP-S9(1)','continuous','dpdp_children','Age-gating flow; parental verification method and records for a sample of child accounts.'),
 ('dpdp-act','DPDP-S9(1)-PWD','event','dpdp_disability_guardian','Guardian verification procedure and records.'),
 ('dpdp-act','DPDP-S9(3)','continuous','dpdp_children','Configuration showing tracking, profiling and ad targeting are disabled for child accounts.'),
 ('dpdp-act','DPDP-S10-DPO','annual','dpdp_sdf','DPO appointment letter showing India location and reporting line to the board.'),
 ('dpdp-act','DPDP-S10-AUDIT','annual','dpdp_sdf','Independent data auditor engagement letter and latest audit report.'),
 ('dpdp-act','DPDP-S10-DPIA','annual','dpdp_sdf','Latest DPIA report and actions taken.'),
 ('dpdp-act','DPDP-S11','event',null,'Access request workflow; sample responses with data summary and list of recipients.'),
 ('dpdp-act','DPDP-S12','event',null,'Correction/erasure request log with outcomes and processor propagation.'),
 ('dpdp-act','DPDP-S13','event',null,'Grievance log showing end-to-end handling and response timestamps.'),
 ('dpdp-act','DPDP-S14','event',null,'Nomination flow (screenshots) and verification procedure.'),
 ('dpdp-act','DPDP-S16','annual','dpdp_cross_border','Data residency map (regions, sub-processors abroad) checked against government-notified restrictions.'),
 ('dpdp-act','DPDP-RoPA','annual',null,'Record of processing activities with purposes, legal grounds, retention and recipients, reviewed in the last 12 months.'),
 -- CERT-In
 ('cert-in','CI-1','event',null,'Incident reporting procedure naming the 6-hour deadline; CERT-In incident form; reports submitted or a tabletop exercise if none.'),
 ('cert-in','CI-2','continuous',null,'Log retention settings showing 180 days rolling for all ICT systems (servers, network, cloud, applications).'),
 ('cert-in','CI-3','annual',null,'Point of Contact details submitted to CERT-In and the date they were last updated.'),
 ('cert-in','CI-4','continuous',null,'NTP configuration pointing to NIC/NPL or traceable servers on servers, network devices and cloud workloads.'),
 ('cert-in','CI-5','annual',null,'Mapping of Annexure I incident types to detection rules and incident categories.'),
 ('cert-in','CI-6','event',null,'Procedure for handling CERT-In directions and information requests; log of requests received and responses.'),
 ('cert-in','CI-7','continuous',null,'Evidence logs are stored in an India region and can be produced on request.'),
 ('cert-in','CI-8','continuous','certin_infra_provider','Subscriber record fields captured at registration and retention for 5 years after cancellation.'),
 ('cert-in','CI-9','continuous','certin_vasp','KYC and transaction record retention settings showing 5 years.')
) as v(slug, code, freq, akey, evidence)
where fc.framework_id = f.id and f.slug = v.slug and fc.control_id = v.code;

-- ---------------------------------------------------------------------------
-- 4) Retire duplicate legacy DPDP controls and carry their work forward
-- ---------------------------------------------------------------------------
update public.framework_controls fc
   set retired_at = coalesce(fc.retired_at, now()), superseded_by = v.replacement
  from public.frameworks f,
(values
 ('DP-1','DPDP-S6(1)'), ('PR-A','DPDP-S5'), ('DP-7','DPDP-S8(7)'), ('DP-8','DPDP-S11'),
 ('PR-C','DPDP-S12'), ('DP-12','DPDP-S8(5)'), ('PR-B','DPDP-RoPA'), ('PR-D','DPDP-S8(6)')
) as v(code, replacement)
where fc.framework_id = f.id and f.slug = 'dpdp-act' and fc.control_id = v.code;

do $$
declare
  r record;
  v_new uuid;
begin
  perform set_config('aegis.automation', 'on', true);
  for r in
    select ca.*, nc.id as new_control_id
      from compliance_assessments ca
      join framework_controls oc on oc.id = ca.control_id and oc.retired_at is not null and oc.superseded_by is not null
      join framework_controls nc on nc.framework_id = oc.framework_id and nc.control_id = oc.superseded_by
  loop
    insert into compliance_assessments (organization_id, control_id, status)
    values (r.organization_id, r.new_control_id, 'not_started')
    on conflict (organization_id, control_id) do nothing;
    select id into v_new from compliance_assessments
     where organization_id = r.organization_id and control_id = r.new_control_id;

    insert into evidence_control_links (evidence_id, control_assessment_id)
    select evidence_id, v_new from evidence_control_links where control_assessment_id = r.id
    on conflict do nothing;
    insert into risk_control_links (risk_id, control_assessment_id)
    select risk_id, v_new from risk_control_links where control_assessment_id = r.id
    on conflict do nothing;
    update tasks set linked_control_id = v_new where linked_control_id = r.id;

    -- Carry progress forward only where the replacement has none of its own.
    update compliance_assessments n
       set status = case when n.status = 'not_started' then r.status else n.status end,
           implementation_notes = coalesce(n.implementation_notes, r.implementation_notes),
           owner_id = coalesce(n.owner_id, r.owner_id),
           updated_at = now()
     where n.id = v_new;
  end loop;
  perform set_config('aegis.automation', 'off', true);
end $$;

-- ---------------------------------------------------------------------------
-- 5) apply_framework_scope: save answers, mark out-of-scope controls N/A
--    with a reason, and restore controls that come back into scope.
--    Unanswered questions count as in scope.
-- ---------------------------------------------------------------------------
create or replace function public.apply_framework_scope(p_org uuid, p_framework uuid, p_answers jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_na int := 0;
  v_restored int := 0;
begin
  if not can_manage_scope(p_org) then
    raise exception 'Only administrators and GRC analysts can change framework scope' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_answers, '{}'::jsonb)) <> 'object' then
    raise exception 'answers must be a JSON object';
  end if;

  insert into framework_scopes (organization_id, framework_id, answers, updated_by, updated_at)
  values (p_org, p_framework, coalesce(p_answers, '{}'::jsonb), auth.uid(), now())
  on conflict (organization_id, framework_id)
  do update set answers = excluded.answers, updated_by = excluded.updated_by, updated_at = now();

  perform set_config('aegis.automation', 'on', true);

  with out_of_scope as (
    select fc.id, q.question
      from framework_controls fc
      join framework_scope_questions q on q.framework_id = fc.framework_id and q.key = fc.applicability_key
     where fc.framework_id = p_framework
       and fc.retired_at is null
       and p_answers ? fc.applicability_key
       and lower(p_answers ->> fc.applicability_key) = 'false'
  )
  update compliance_assessments ca
     set scope_prior_status = ca.status,
         status = 'not_applicable',
         status_set_by = 'scope',
         na_reason = 'Out of scope: answered "No" to "' || o.question || '"',
         updated_at = now()
    from out_of_scope o
   where ca.organization_id = p_org and ca.control_id = o.id and ca.status <> 'not_applicable';
  get diagnostics v_na = row_count;

  update compliance_assessments ca
     set status = coalesce(ca.scope_prior_status, 'not_started'),
         scope_prior_status = null,
         status_set_by = 'manual',
         na_reason = null,
         updated_at = now()
    from framework_controls fc
   where ca.organization_id = p_org
     and ca.control_id = fc.id
     and fc.framework_id = p_framework
     and ca.status = 'not_applicable'
     and ca.status_set_by = 'scope'
     and not (fc.applicability_key is not null
              and p_answers ? fc.applicability_key
              and lower(p_answers ->> fc.applicability_key) = 'false');
  get diagnostics v_restored = row_count;

  perform set_config('aegis.automation', 'off', true);

  insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
  values (p_org, auth.uid(), 'framework_scope_updated', 'framework', p_framework,
          jsonb_build_object('answers', p_answers, 'marked_not_applicable', v_na, 'restored', v_restored));

  return jsonb_build_object('marked_not_applicable', v_na, 'restored', v_restored);
end;
$$;

grant execute on function public.apply_framework_scope(uuid, uuid, jsonb) to authenticated;
grant execute on function public.can_manage_scope(uuid) to authenticated;
