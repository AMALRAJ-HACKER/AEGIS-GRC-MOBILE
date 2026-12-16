-- 0022_complete_framework_content.sql
-- Completes the control content of the seven catalog frameworks, which until now
-- carried only 3-10 sample controls each:
--   * ISO/IEC 27001:2022     — clauses 4-10 (24) + all 93 Annex A controls
--   * NIST CSF 2.0           — all 106 subcategories
--   * SOC 2 TSC (2017, rev. 2022 points of focus) — all 61 criteria (CC, A, C, PI, P)
--   * DPDP Act 2023 + DPDP Rules 2025 — Data Fiduciary obligations by section
--   * CERT-In Directions 2022 (28 Apr 2022, s.70B(6) IT Act)
--   * RBI Cyber Security Framework (2016) Annex 1 baseline + IT Governance Master Direction 2023
--   * UGC IT / cyber hygiene advisories for Higher Education Institutions
--
-- Existing rows are left untouched (on conflict do nothing) so assessments,
-- evidence and check links keep pointing at the same control ids.
-- Orgs that already activated one of these frameworks get not_started
-- assessments for the new controls (section 8).
-- Descriptions paraphrase the source standards; they are not verbatim copies.
-- Safe to re-run.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1) ISO/IEC 27001:2022
-- ---------------------------------------------------------------------------
insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
 -- ISMS requirements (clauses 4-10). Prefixed "Cl." so they never collide with Annex A ids.
 ('Cl.4.1','Understanding the organization and its context','Determine internal and external issues relevant to the ISMS purpose and outcomes','ISMS Clauses','Document a context analysis (e.g. PESTLE/SWOT) and review it at management review.'),
 ('Cl.4.2','Needs and expectations of interested parties','Identify interested parties, their information security requirements and which are addressed by the ISMS','ISMS Clauses','Maintain an interested-parties register incl. regulators (DPDP Board, CERT-In), customers, staff.'),
 ('Cl.4.3','Determining the scope of the ISMS','Define the boundaries and applicability of the ISMS, including interfaces and dependencies','ISMS Clauses','Publish a scope statement covering locations, products, teams, cloud tenants and exclusions.'),
 ('Cl.4.4','Information security management system','Establish, implement, maintain and continually improve the ISMS','ISMS Clauses','Keep an ISMS manual mapping each clause to owners, procedures and records.'),
 ('Cl.5.1','Leadership and commitment','Top management demonstrates leadership and commitment to the ISMS','ISMS Clauses','Record management sign-off on policy, objectives and resourcing; minutes of leadership reviews.'),
 ('Cl.5.2','Information security policy','Top management establishes an information security policy appropriate to the organization','ISMS Clauses','Approved top-level policy with objectives framework, communicated to staff and available to parties.'),
 ('Cl.5.3','Organizational roles, responsibilities and authorities','Assign and communicate responsibilities and authorities for ISMS roles','ISMS Clauses','RACI covering ISMS owner/CISO, risk owners, control owners and internal audit.'),
 ('Cl.6.1.1','Actions to address risks and opportunities — general','Plan actions to address risks and opportunities affecting ISMS outcomes','ISMS Clauses','Integrate ISMS risks and opportunities into the risk register and objectives plan.'),
 ('Cl.6.1.2','Information security risk assessment','Define and apply a repeatable risk assessment process with acceptance criteria','ISMS Clauses','Documented methodology (likelihood x impact), risk owners, consistent and comparable results.'),
 ('Cl.6.1.3','Information security risk treatment','Select treatment options and controls; produce a Statement of Applicability','ISMS Clauses','Risk treatment plan approved by risk owners; SoA justifying inclusion/exclusion of all 93 Annex A controls.'),
 ('Cl.6.2','Information security objectives and planning','Establish measurable security objectives and plans to achieve them','ISMS Clauses','Objectives with owners, resources, deadlines and KPIs tracked on the dashboard.'),
 ('Cl.6.3','Planning of changes','Carry out changes to the ISMS in a planned manner','ISMS Clauses','Change log for ISMS scope, policy and process changes with impact assessment.'),
 ('Cl.7.1','Resources','Determine and provide the resources needed for the ISMS','ISMS Clauses','Budget and headcount for security approved and reviewed annually.'),
 ('Cl.7.2','Competence','Ensure people doing ISMS work are competent and keep evidence of competence','ISMS Clauses','Role competence matrix, training records, certifications.'),
 ('Cl.7.3','Awareness','People are aware of the policy, their contribution and implications of non-conformance','ISMS Clauses','Onboarding and annual awareness with completion tracking.'),
 ('Cl.7.4','Communication','Determine internal and external communications relevant to the ISMS','ISMS Clauses','Communication plan: what, when, with whom, who communicates.'),
 ('Cl.7.5','Documented information','Create, update and control documented information required by the ISMS','ISMS Clauses','Document control: versioning, approval, access, retention and disposal.'),
 ('Cl.8.1','Operational planning and control','Plan, implement and control processes needed to meet ISMS requirements','ISMS Clauses','Operate procedures as documented; control outsourced processes.'),
 ('Cl.8.2','Information security risk assessment (operation)','Perform risk assessments at planned intervals and on significant change','ISMS Clauses','Annual and change-triggered risk assessments with retained results.'),
 ('Cl.8.3','Information security risk treatment (operation)','Implement the risk treatment plan and retain results','ISMS Clauses','Track treatment actions as tasks to closure; record residual risk acceptance.'),
 ('Cl.9.1','Monitoring, measurement, analysis and evaluation','Evaluate information security performance and ISMS effectiveness','ISMS Clauses','Defined metrics, measurement frequency and owners; reported to management.'),
 ('Cl.9.2','Internal audit','Conduct internal audits at planned intervals against the ISMS and the standard','ISMS Clauses','Audit programme, independent auditors, reports and follow-up of findings.'),
 ('Cl.9.3','Management review','Top management reviews the ISMS at planned intervals','ISMS Clauses','Minutes covering required inputs (audit results, risks, objectives, feedback) and decisions.'),
 ('Cl.10.1','Continual improvement','Continually improve the suitability, adequacy and effectiveness of the ISMS','ISMS Clauses','Improvement register fed by audits, incidents, metrics and reviews.'),
 ('Cl.10.2','Nonconformity and corrective action','React to nonconformities, determine root causes and take corrective action','ISMS Clauses','Corrective action log with root cause, action, owner and effectiveness check.'),
 -- Annex A.5 — Organizational controls
 ('A.5.1','Policies for information security','Management direction for information security','Governance','Document, approve, publish ISMS policies, review annually.'),
 ('A.5.2','Information security roles and responsibilities','Define and allocate information security roles according to organizational needs','Governance','Role descriptions for CISO, asset owners and control owners; record assignments.'),
 ('A.5.3','Segregation of duties','Separate conflicting duties and areas of responsibility','Governance','Identify toxic role combinations (e.g. request/approve/deploy) and enforce in IAM.'),
 ('A.5.4','Management responsibilities','Management requires all personnel to apply security per policy and procedures','Governance','Managers attest to team policy adherence; security in performance objectives.'),
 ('A.5.5','Contact with authorities','Establish and maintain contact with relevant authorities','Governance','Contact list for CERT-In, Data Protection Board, sector regulator, police cyber cell.'),
 ('A.5.6','Contact with special interest groups','Maintain contact with security forums and professional associations','Governance','Membership of ISACs, CERT-In advisories, vendor security mailing lists.'),
 ('A.5.7','Threat intelligence','Collect and analyse information about threats to produce threat intelligence','Threat Management','Subscribe to feeds (CERT-In, vendor advisories); triage into risk and vulnerability processes.'),
 ('A.5.8','Information security in project management','Integrate information security into project management','Governance','Security requirements and risk review gates in the project lifecycle.'),
 ('A.5.9','Inventory of information and other associated assets','Maintain asset inventory including cloud assets','Asset Management','Asset register with owners, classification, review cadence.'),
 ('A.5.10','Acceptable use of information and other associated assets','Identify, document and implement rules for acceptable use','Asset Management','Acceptable use policy acknowledged by all staff and contractors.'),
 ('A.5.11','Return of assets','Personnel and other parties return organizational assets on change or termination','Asset Management','Offboarding checklist covering laptops, tokens, badges and data.'),
 ('A.5.12','Classification of information','Classify information according to security needs (CIA, legal requirements)','Data Protection','Classification scheme (e.g. Public/Internal/Confidential/Restricted) incl. personal data.'),
 ('A.5.13','Labelling of information','Label information in line with the classification scheme','Data Protection','Document headers, DLP labels, metadata tags on storage.'),
 ('A.5.14','Information transfer','Rules and agreements for all types of information transfer','Data Protection','Approved channels, encryption in transit, transfer agreements with third parties.'),
 ('A.5.15','Access control','Control access to information assets','Access Control','Role-based access, least privilege, access review quarterly.'),
 ('A.5.16','Identity management','Manage identities through lifecycle','Access Control','SSO, joiner-mover-leaver process, unique IDs.'),
 ('A.5.17','Authentication information','Control allocation and management of authentication information','Access Control','Password policy, secrets vault, MFA enrolment, secure initial credential delivery.'),
 ('A.5.18','Access rights','Provision, review, modify and remove access rights per policy','Access Control','Ticketed approvals, quarterly reviews, same-day revocation on exit.'),
 ('A.5.19','Information security in supplier relationships','Manage security risks of supplier products and services','Supplier Management','Supplier inventory with risk tiering and due-diligence questionnaires.'),
 ('A.5.20','Addressing information security within supplier agreements','Agree security requirements with each supplier','Supplier Management','Security, confidentiality, breach-notice and audit clauses in contracts/DPAs.'),
 ('A.5.21','Managing information security in the ICT supply chain','Manage risks of the ICT products and services supply chain','Supplier Management','SBOMs, provenance checks, sub-processor flow-down requirements.'),
 ('A.5.22','Monitoring, review and change management of supplier services','Regularly monitor, review and manage change in supplier security practices','Supplier Management','Annual supplier reviews, SOC 2/ISO report collection, change notifications.'),
 ('A.5.23','Information security for use of cloud services','Processes for acquiring, using, managing and exiting cloud services','Cloud Security','Cloud usage policy, shared-responsibility matrix, exit plan per provider.'),
 ('A.5.24','Information security incident management planning and preparation','Plan and prepare incident management processes, roles and responsibilities','Incident Management','Incident response plan, on-call rota, contact lists, playbooks.'),
 ('A.5.25','Assessment and decision on information security events','Assess events and decide whether to classify them as incidents','Incident Management','Severity matrix and triage criteria; record decisions.'),
 ('A.5.26','Response to information security incidents','Respond to incidents according to documented procedures','Incident Management','Containment, eradication, recovery steps; regulatory reporting (CERT-In 6h, DPDP).'),
 ('A.5.27','Learning from information security incidents','Use knowledge from incidents to strengthen controls','Incident Management','Post-incident reviews with tracked corrective actions.'),
 ('A.5.28','Collection of evidence','Identify, collect, acquire and preserve evidence related to security events','Incident Management','Forensic procedure, chain of custody, log preservation.'),
 ('A.5.29','Information security during disruption','Maintain information security at an appropriate level during disruption','Business Continuity','Security requirements embedded in BCP; tested during exercises.'),
 ('A.5.30','ICT readiness for business continuity','Plan, implement, maintain and test ICT readiness for continuity objectives','Business Continuity','BIA with RTO/RPO; DR plans tested at least annually.'),
 ('A.5.31','Legal, statutory, regulatory and contractual requirements','Compliance with laws','Compliance','Maintain legal register including DPDP, CERT-In, RBI.'),
 ('A.5.32','Intellectual property rights','Implement procedures to protect intellectual property rights','Compliance','Software licence management; IP clauses in employment and supplier contracts.'),
 ('A.5.33','Protection of records','Protect records from loss, destruction, falsification and unauthorized access','Compliance','Records retention schedule, immutable storage for regulated records.'),
 ('A.5.34','Privacy and protection of PII','Meet requirements for preservation of privacy and protection of personal data','Privacy','DPDP programme: notices, consent, rights handling, RoPA, DPIAs.'),
 ('A.5.35','Independent review of information security','Independently review the approach to managing information security','Compliance','Internal audit or external assessment at planned intervals and on significant change.'),
 ('A.5.36','Compliance with policies, rules and standards for information security','Regularly review compliance with security policies and standards','Compliance','Control self-assessments, automated checks, exceptions register.'),
 ('A.5.37','Documented operating procedures','Document operating procedures and make them available to those who need them','Operations','Runbooks for backups, deployments, access provisioning, incident handling.'),
 -- Annex A.6 — People controls
 ('A.6.1','Screening','Background verification of candidates prior to joining and on an ongoing basis','HR Security','Identity, education and employment checks proportional to role and risk, per local law.'),
 ('A.6.2','Terms and conditions of employment','Employment agreements state personnel and organizational security responsibilities','HR Security','Security and confidentiality obligations in offer letters and contracts.'),
 ('A.6.3','Information security awareness, education and training','Personnel receive appropriate awareness, education and training','HR Security','Annual awareness, phishing simulations, role-based training with tracking.'),
 ('A.6.4','Disciplinary process','Formal disciplinary process for policy violations','HR Security','Documented and communicated disciplinary policy covering security breaches.'),
 ('A.6.5','Responsibilities after termination or change of employment','Define and enforce security duties that remain valid after exit or role change','HR Security','Exit reminders of confidentiality obligations; access adjusted on role change.'),
 ('A.6.6','Confidentiality or non-disclosure agreements','NDAs reflecting protection needs are signed and reviewed','HR Security','NDA templates for staff, contractors and third parties; periodic review.'),
 ('A.6.7','Remote working','Security measures for personnel working remotely','HR Security','Remote work policy, VPN/ZTNA, managed devices, secure home-working guidance.'),
 ('A.6.8','Information security event reporting','Mechanism for personnel to report observed or suspected security events promptly','Incident Management','Easy reporting channel (email/Slack/form), no-blame culture, acknowledgement SLA.'),
 -- Annex A.7 — Physical controls
 ('A.7.1','Physical security perimeters','Define and use security perimeters to protect areas with information assets','Physical Security','Defined secure zones for offices and server rooms.'),
 ('A.7.2','Physical entry','Secure areas protected by appropriate entry controls and access points','Physical Security','Badge access, visitor logs, periodic access list review.'),
 ('A.7.3','Securing offices, rooms and facilities','Design and implement physical security for offices, rooms and facilities','Physical Security','Locked rooms for network gear; restricted signage.'),
 ('A.7.4','Physical security monitoring','Continuously monitor premises for unauthorized physical access','Physical Security','CCTV with retention, intrusion alarms, guard patrols.'),
 ('A.7.5','Protecting against physical and environmental threats','Protect against natural disasters, attacks and accidents','Physical Security','Fire suppression, flood detection, site risk assessment.'),
 ('A.7.6','Working in secure areas','Security measures for working in secure areas','Physical Security','Rules for escorted access, no unattended visitors, no photography.'),
 ('A.7.7','Clear desk and clear screen','Clear desk rules for papers/media and clear screen rules for facilities','Physical Security','Auto screen-lock, locked storage, clean-desk spot checks.'),
 ('A.7.8','Equipment siting and protection','Site equipment securely and protect it','Physical Security','Racks in controlled rooms, protection from environmental hazards.'),
 ('A.7.9','Security of assets off-premises','Protect assets taken off-site','Physical Security','Full-disk encryption, travel guidance, lost-device reporting.'),
 ('A.7.10','Storage media','Manage storage media through acquisition, use, transport and disposal','Physical Security','Encrypted removable media, restrictions on USB, media disposal records.'),
 ('A.7.11','Supporting utilities','Protect facilities from power failures and utility disruptions','Physical Security','UPS, generator, redundant connectivity; tested periodically.'),
 ('A.7.12','Cabling security','Protect power and data cables from interception, interference or damage','Physical Security','Cable management, conduits, labelled patch panels.'),
 ('A.7.13','Equipment maintenance','Maintain equipment correctly for availability, integrity and confidentiality','Physical Security','Maintenance schedules and records; supervised vendor maintenance.'),
 ('A.7.14','Secure disposal or re-use of equipment','Verify storage media is wiped or destroyed before disposal or re-use','Physical Security','Certified data wiping/destruction with certificates retained.'),
 -- Annex A.8 — Technological controls
 ('A.8.1','User endpoint devices','Protect information stored on, processed by or accessible via endpoint devices','Endpoint Security','MDM, disk encryption, EDR, OS patching on all laptops and mobiles.'),
 ('A.8.2','Privileged access rights','Restrict and manage allocation and use of privileged access rights','Access Control','PAM, just-in-time admin, separate admin accounts, privileged session logging.'),
 ('A.8.3','Information access restriction','Restrict access to information and systems per access control policy','Access Control','Application-level RBAC, row-level security, need-to-know enforcement.'),
 ('A.8.4','Access to source code','Manage read and write access to source code, tools and libraries','Secure Development','Repository permissions, branch protection, CODEOWNERS.'),
 ('A.8.5','Secure authentication','Implement secure authentication technologies and procedures','Access Control','MFA for all users, phishing-resistant MFA for admins, lockout and session timeouts.'),
 ('A.8.6','Capacity management','Monitor and adjust resource use against current and expected capacity','Operations','Capacity dashboards, alerts, autoscaling, quarterly capacity review.'),
 ('A.8.7','Protection against malware','Implement malware protection supported by user awareness','Endpoint Security','EDR/anti-malware on endpoints and servers, email attachment scanning.'),
 ('A.8.8','Management of technical vulnerabilities','Identify and remediate vulnerabilities','Vulnerability Management','Vulnerability scanning, patch SLAs by severity.'),
 ('A.8.9','Configuration management','Establish, document, implement, monitor and review secure configurations','Operations','Hardening baselines (CIS), infrastructure as code, drift detection.'),
 ('A.8.10','Information deletion','Data retention and deletion','Data Protection','Define retention schedule and secure deletion per DPDP Sec 8.'),
 ('A.8.11','Data masking','Use data masking per access control policy and legal requirements','Data Protection','Mask/tokenise personal data in non-production and in UI where full value is not needed.'),
 ('A.8.12','Data leakage prevention','Prevent unauthorized disclosure','Data Protection','DLP controls, classification, labeling.'),
 ('A.8.13','Information backup','Maintain and regularly test backups of information, software and systems','Business Continuity','Automated encrypted backups, off-site/immutable copies, restore tests.'),
 ('A.8.14','Redundancy of information processing facilities','Implement sufficient redundancy to meet availability requirements','Business Continuity','Multi-AZ deployments, failover testing.'),
 ('A.8.15','Logging','Record events and generate logs','Monitoring','Centralized logs, tamper protection, 365-day retention (CERT-In: 180 days).'),
 ('A.8.16','Monitoring activities','Detect anomalous behaviour','Monitoring','SIEM/alerting, use of AI for anomaly detection with review.'),
 ('A.8.17','Clock synchronization','Synchronize clocks of information processing systems to approved time sources','Monitoring','NTP to NIC/NPL servers (CERT-In Direction i) across all systems.'),
 ('A.8.18','Use of privileged utility programs','Restrict and tightly control utility programs that can override controls','Access Control','Allow-list admin utilities; log their use.'),
 ('A.8.19','Installation of software on operational systems','Securely manage software installation on operational systems','Operations','Approved software catalogue, deployment via pipelines only.'),
 ('A.8.20','Networks security','Secure, manage and control networks and network devices','Network Security','Firewalls, secure device configs, network diagrams kept current.'),
 ('A.8.21','Security of network services','Identify, implement and monitor security mechanisms and service levels of network services','Network Security','SLAs and security requirements for ISPs, CDN, DNS providers.'),
 ('A.8.22','Segregation of networks','Segregate groups of services, users and systems in networks','Network Security','VPC/VLAN segmentation, separate prod/non-prod and guest networks.'),
 ('A.8.23','Web filtering','Manage access to external websites to reduce exposure to malicious content','Network Security','DNS/web filtering blocking malicious and unapproved categories.'),
 ('A.8.24','Use of cryptography','Define and implement rules for effective use of cryptography and key management','Cryptography','Crypto standard (TLS 1.2+, AES-256), KMS, key rotation and ownership.'),
 ('A.8.25','Secure development life cycle','Establish rules for secure development of software and systems','Secure Development','Secure SDLC policy: threat modelling, code review, SAST/DAST gates.'),
 ('A.8.26','Application security requirements','Identify, specify and approve security requirements when developing or acquiring applications','Secure Development','Security requirements checklist (OWASP ASVS) per feature/procurement.'),
 ('A.8.27','Secure system architecture and engineering principles','Establish and apply secure engineering principles','Secure Development','Documented principles (defence in depth, zero trust, least privilege) and design reviews.'),
 ('A.8.28','Secure coding','Apply secure coding principles to software development','Secure Development','Secure coding standard, linters, SAST, dependency scanning.'),
 ('A.8.29','Security testing in development and acceptance','Define and implement security testing processes in the development life cycle','Secure Development','Automated security tests in CI; pentest before major releases.'),
 ('A.8.30','Outsourced development','Direct, monitor and review outsourced system development','Secure Development','Contractual secure-coding requirements, code review and acceptance testing.'),
 ('A.8.31','Separation of development, test and production environments','Separate and secure development, testing and production environments','Secure Development','Separate accounts/projects; no production data in dev without masking.'),
 ('A.8.32','Change management','Subject changes to information processing facilities and systems to change management','Change Management','PR approvals, change records, rollback plans, emergency change process.'),
 ('A.8.33','Test information','Appropriately select, protect and manage test information','Secure Development','Synthetic or masked test data; approval for any production data use.'),
 ('A.8.34','Protection of information systems during audit testing','Plan and agree audit tests involving operational systems','Compliance','Read-only auditor access, scheduled testing windows, management approval.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'iso27001'
on conflict (framework_id, control_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2) NIST Cybersecurity Framework 2.0 — 106 subcategories
-- ---------------------------------------------------------------------------
insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
 -- GOVERN — Organizational Context
 ('GV.OC-01','Mission informs risk management','The organizational mission is understood and informs cybersecurity risk management','Governance','Link security objectives to mission statements and business priorities.'),
 ('GV.OC-02','Stakeholder expectations','Internal and external stakeholders and their cybersecurity expectations are understood and considered','Governance','Stakeholder register with security requirements (customers, regulators, staff).'),
 ('GV.OC-03','Legal and regulatory requirements','Legal, regulatory and contractual cybersecurity requirements, including privacy, are understood and managed','Governance','Obligations register: DPDP, CERT-In, sector rules, contractual SLAs.'),
 ('GV.OC-04','Critical services for stakeholders','Critical objectives, capabilities and services that stakeholders depend on are understood and communicated','Governance','Service catalogue with criticality tiers and customer commitments.'),
 ('GV.OC-05','Organizational dependencies','Outcomes, capabilities and services the organization depends on are understood and communicated','Governance','Dependency map of suppliers, cloud providers and internal platforms.'),
 -- GOVERN — Risk Management Strategy
 ('GV.RM-01','Risk management process','Establish and perform risk management','Governance','Risk criteria, register, treatment plans, review cadence.'),
 ('GV.RM-02','Risk appetite and tolerance','Risk appetite and risk tolerance statements are established, communicated and maintained','Governance','Board-approved risk appetite statement with measurable tolerances.'),
 ('GV.RM-03','Integration with enterprise risk','Cybersecurity risk activities and outcomes are included in enterprise risk management','Governance','Cyber risks reported in the ERM register and committee packs.'),
 ('GV.RM-04','Risk response direction','Strategic direction describing appropriate risk response options is established and communicated','Governance','Guidance on when to accept, mitigate, transfer or avoid risk.'),
 ('GV.RM-05','Risk communication lines','Lines of communication for cybersecurity risks, including supplier risks, are established','Governance','Escalation paths from risk owners to leadership and board.'),
 ('GV.RM-06','Standard risk method','A standardized method for calculating, documenting, categorizing and prioritizing risks is established','Governance','Single scoring model (likelihood x impact) used across teams.'),
 ('GV.RM-07','Positive risks','Strategic opportunities (positive risks) are characterized and included in risk discussions','Governance','Record opportunities alongside threats in risk reviews.'),
 -- GOVERN — Roles, Responsibilities and Authorities
 ('GV.RR-01','Leadership accountability','Leadership is accountable for cybersecurity risk and fosters a risk-aware, ethical, improving culture','Governance','Named executive owner; security in leadership objectives.'),
 ('GV.RR-02','Roles and authorities','Cybersecurity roles, responsibilities and authorities are established, communicated, understood and enforced','Governance','RACI for security functions; published org chart.'),
 ('GV.RR-03','Adequate resources','Adequate resources are allocated commensurate with risk strategy, roles and policies','Governance','Security budget tied to risk register priorities.'),
 ('GV.RR-04','Security in HR practices','Cybersecurity is included in human resources practices','Governance','Screening, onboarding training, exit procedures.'),
 -- GOVERN — Policy
 ('GV.PO-01','Cybersecurity policy established','Policy for managing cybersecurity risks is established, communicated and enforced','Governance','Approved policy set published to all staff.'),
 ('GV.PO-02','Policy review','Policy is reviewed, updated, communicated and enforced to reflect changes in requirements, threats and technology','Governance','Annual policy review with version history.'),
 -- GOVERN — Oversight
 ('GV.OV-01','Strategy outcomes reviewed','Risk strategy outcomes are reviewed to inform and adjust strategy and direction','Governance','Quarterly leadership review of security KPIs.'),
 ('GV.OV-02','Strategy coverage reviewed','The risk strategy is reviewed and adjusted to cover organizational requirements and risks','Governance','Gap analysis against framework and regulatory changes.'),
 ('GV.OV-03','Performance evaluated','Cybersecurity risk management performance is evaluated and reviewed for needed adjustments','Governance','Metrics, audits and maturity assessments feed improvement plans.'),
 -- GOVERN — Cybersecurity Supply Chain Risk Management
 ('GV.SC-01','C-SCRM program','A supply chain risk management program, strategy, objectives, policies and processes are established','Governance','Third-party risk policy and process approved by stakeholders.'),
 ('GV.SC-02','Supplier roles','Cybersecurity roles for suppliers, customers and partners are established, communicated and coordinated','Governance','Shared responsibility matrices in supplier contracts.'),
 ('GV.SC-03','C-SCRM integration','Supply chain risk management is integrated into cybersecurity and enterprise risk processes','Governance','Supplier risks scored in the main risk register.'),
 ('GV.SC-04','Supplier criticality','Suppliers are known and prioritized by criticality','Governance','Vendor inventory with criticality tiers.'),
 ('GV.SC-05','Supplier contract requirements','Supply chain cybersecurity requirements are integrated into contracts and agreements','Governance','Security, breach notice and audit clauses; DPAs.'),
 ('GV.SC-06','Supplier due diligence','Planning and due diligence reduce risks before entering supplier relationships','Governance','Pre-contract security questionnaires and report review.'),
 ('GV.SC-07','Supplier risk monitoring','Supplier and third-party risks are understood, recorded, assessed, responded to and monitored over the relationship','Governance','Periodic reassessment and continuous monitoring of critical vendors.'),
 ('GV.SC-08','Suppliers in incident response','Relevant suppliers are included in incident planning, response and recovery','Governance','Supplier contacts in IR plan; joint exercises with critical vendors.'),
 ('GV.SC-09','Supply chain practices monitored','Supply chain security practices are integrated and monitored across the product and service lifecycle','Governance','SBOM review, vendor performance metrics.'),
 ('GV.SC-10','Post-relationship provisions','C-SCRM plans include provisions for activities after a partnership or agreement ends','Governance','Offboarding: access revocation, data return/deletion certificates.'),
 -- IDENTIFY — Asset Management
 ('ID.AM-01','Asset identification','Inventory hardware, software and data assets','Identify','CMDB, data discovery, ownership mapping.'),
 ('ID.AM-02','Software and services inventory','Inventories of software, services and systems managed by the organization are maintained','Identify','SaaS and software inventory incl. versions and owners.'),
 ('ID.AM-03','Network data flows','Representations of authorized network communication and data flows are maintained','Identify','Network and data flow diagrams kept current.'),
 ('ID.AM-04','Supplier services inventory','Inventories of services provided by suppliers are maintained','Identify','Vendor service catalogue linked to contracts.'),
 ('ID.AM-05','Asset prioritization','Assets are prioritized based on classification, criticality, resources and mission impact','Identify','Criticality and classification fields on each asset.'),
 ('ID.AM-07','Data inventory','Inventories of data and metadata for designated data types are maintained','Identify','Data map / RoPA covering personal and regulated data.'),
 ('ID.AM-08','Asset lifecycle','Systems, hardware, software, services and data are managed throughout their life cycles','Identify','Procurement-to-disposal lifecycle with EOL tracking.'),
 -- IDENTIFY — Risk Assessment
 ('ID.RA-01','Vulnerabilities identified','Vulnerabilities in assets are identified, validated and recorded','Identify','Scanning, pentests and bug reports logged in one tracker.'),
 ('ID.RA-02','Threat intelligence received','Cyber threat intelligence is received from information sharing forums and sources','Identify','CERT-In advisories, ISAC and vendor feeds.'),
 ('ID.RA-03','Threats identified','Internal and external threats to the organization are identified and recorded','Identify','Threat register / threat models for key systems.'),
 ('ID.RA-04','Impact and likelihood','Potential impacts and likelihoods of threats exploiting vulnerabilities are identified and recorded','Identify','Scored risk entries with rationale.'),
 ('ID.RA-05','Inherent risk prioritization','Threats, vulnerabilities, likelihoods and impacts are used to understand inherent risk and prioritize response','Identify','Risk heat map driving treatment priority.'),
 ('ID.RA-06','Risk responses','Risk responses are chosen, prioritized, planned, tracked and communicated','Identify','Treatment plans as tracked tasks with owners.'),
 ('ID.RA-07','Changes and exceptions','Changes and exceptions are managed, assessed for risk impact, recorded and tracked','Identify','Exception register with expiry and compensating controls.'),
 ('ID.RA-08','Vulnerability disclosure','Processes for receiving, analyzing and responding to vulnerability disclosures are established','Identify','security.txt / SECURITY.md, triage SLA, researcher communication.'),
 ('ID.RA-09','Hardware and software integrity','Authenticity and integrity of hardware and software are assessed before acquisition and use','Identify','Signed artefacts, trusted sources, checksum verification.'),
 ('ID.RA-10','Critical supplier assessment','Critical suppliers are assessed prior to acquisition','Identify','Security due diligence before contract signature.'),
 -- IDENTIFY — Improvement
 ('ID.IM-01','Improvements from evaluations','Improvements are identified from evaluations','Identify','Audit and assessment findings feed the improvement backlog.'),
 ('ID.IM-02','Improvements from tests and exercises','Improvements are identified from security tests and exercises, including with suppliers','Identify','Tabletop, DR and pentest lessons tracked to closure.'),
 ('ID.IM-03','Improvements from operations','Improvements are identified from execution of operational processes and activities','Identify','Retrospectives and operational metrics review.'),
 ('ID.IM-04','Incident and continuity plans maintained','Incident response and other operational cybersecurity plans are established, communicated, maintained and improved','Identify','Annual review of IR, BCP and DR plans.'),
 -- PROTECT — Identity Management, Authentication and Access Control
 ('PR.AA-01','Identities and credentials managed','Identities and credentials for users, services and hardware are managed','Protect','Central IdP, service account inventory, credential rotation.'),
 ('PR.AA-02','Identity proofing','Identities are proofed and bound to credentials based on context','Protect','Verified onboarding before account issue.'),
 ('PR.AA-03','Authentication','Users, services and hardware are authenticated','Protect','MFA for users, mTLS/keys for services, device certificates.'),
 ('PR.AA-04','Identity assertions protected','Identity assertions are protected, conveyed and verified','Protect','Signed SAML/OIDC tokens, short token lifetimes.'),
 ('PR.AA-05','Access management','Manage authorisation and authentication','Protect','MFA, PAM, privileged access reviews.'),
 ('PR.AA-06','Physical access','Physical access to assets is managed, monitored and enforced commensurate with risk','Protect','Badge systems, visitor logs, data centre access lists.'),
 -- PROTECT — Awareness and Training
 ('PR.AT-01','General awareness training','Personnel receive awareness and training to perform general tasks with cybersecurity risks in mind','Protect','Annual training and phishing simulations.'),
 ('PR.AT-02','Specialized role training','Individuals in specialized roles receive role-relevant security training','Protect','Secure coding for engineers, IR training for on-call, privacy for support.'),
 -- PROTECT — Data Security
 ('PR.DS-01','Data at rest','Confidentiality, integrity and availability of data at rest are protected','Protect','Encryption at rest, access control, integrity checks.'),
 ('PR.DS-02','Data in transit','Confidentiality, integrity and availability of data in transit are protected','Protect','TLS 1.2+ everywhere, HSTS, encrypted internal traffic.'),
 ('PR.DS-10','Data in use','Confidentiality, integrity and availability of data in use are protected','Protect','Memory protections, least-privilege runtime, masking in UIs.'),
 ('PR.DS-11','Backups','Backups of data are created, protected, maintained and tested','Protect','Immutable encrypted backups with periodic restore tests.'),
 -- PROTECT — Platform Security
 ('PR.PS-01','Configuration management','Configuration management practices are established and applied','Protect','Hardened baselines, IaC, drift detection.'),
 ('PR.PS-02','Software maintenance','Software is maintained, replaced and removed commensurate with risk','Protect','Patch SLAs, EOL software removal.'),
 ('PR.PS-03','Hardware maintenance','Hardware is maintained, replaced and removed commensurate with risk','Protect','Hardware refresh cycle, secure disposal.'),
 ('PR.PS-04','Log generation','Log records are generated and made available for continuous monitoring','Protect','Audit logging enabled on all systems and shipped to SIEM.'),
 ('PR.PS-05','Unauthorized software prevented','Installation and execution of unauthorized software are prevented','Protect','Application allow-listing, MDM restrictions.'),
 ('PR.PS-06','Secure software development','Secure development practices are integrated and monitored throughout the SDLC','Protect','SAST/DAST/SCA in CI, code review, threat modelling.'),
 -- PROTECT — Technology Infrastructure Resilience
 ('PR.IR-01','Network protection','Networks and environments are protected from unauthorized logical access and usage','Protect','Segmentation, firewalls, zero-trust access.'),
 ('PR.IR-02','Environmental threats','Technology assets are protected from environmental threats','Protect','Cloud region selection, DC environmental controls.'),
 ('PR.IR-03','Resilience mechanisms','Mechanisms achieve resilience requirements in normal and adverse situations','Protect','Redundancy, failover, chaos testing.'),
 ('PR.IR-04','Capacity','Adequate resource capacity to ensure availability is maintained','Protect','Capacity monitoring and autoscaling.'),
 -- DETECT — Continuous Monitoring
 ('DE.CM-01','Network monitoring','Networks and network services are monitored to find potentially adverse events','Detect','Flow logs, IDS, DNS monitoring.'),
 ('DE.CM-02','Physical environment monitoring','The physical environment is monitored to find potentially adverse events','Detect','CCTV, access alarms.'),
 ('DE.CM-03','Personnel and usage monitoring','Personnel activity and technology usage are monitored to find potentially adverse events','Detect','UEBA, admin activity alerts.'),
 ('DE.CM-06','External provider monitoring','External service provider activities and services are monitored for adverse events','Detect','Vendor access logging, SaaS audit logs.'),
 ('DE.CM-09','Computing environment monitoring','Hardware, software, runtime environments and their data are monitored for adverse events','Detect','EDR, cloud security posture monitoring, file integrity monitoring.'),
 -- DETECT — Adverse Event Analysis
 ('DE.AE-02','Event analysis','Potentially adverse events are analyzed to better understand associated activities','Detect','SOC triage procedures and playbooks.'),
 ('DE.AE-03','Event correlation','Information is correlated from multiple sources','Detect','SIEM correlation rules across logs.'),
 ('DE.AE-04','Impact and scope estimated','The estimated impact and scope of adverse events are understood','Detect','Impact assessment step in triage.'),
 ('DE.AE-06','Event information shared','Information on adverse events is provided to authorized staff and tools','Detect','Alert routing to on-call and ticketing.'),
 ('DE.AE-07','Threat intel in analysis','Threat intelligence and contextual information are integrated into analysis','Detect','IOC enrichment in SIEM.'),
 ('DE.AE-08','Incident declaration','Incidents are declared when adverse events meet defined incident criteria','Detect','Documented incident declaration criteria and authority.'),
 -- RESPOND — Incident Management
 ('RS.MA-01','Incident response process','Manage incidents per plan','Respond','IR plan, on-call rota, tabletop exercises.'),
 ('RS.MA-02','Incident triage','Incident reports are triaged and validated','Respond','Triage checklist and validation steps.'),
 ('RS.MA-03','Incident categorization','Incidents are categorized and prioritized','Respond','Severity levels with response SLAs.'),
 ('RS.MA-04','Incident escalation','Incidents are escalated or elevated as needed','Respond','Escalation matrix to leadership, legal and regulators.'),
 ('RS.MA-05','Recovery criteria','Criteria for initiating incident recovery are applied','Respond','Defined hand-off from response to recovery.'),
 -- RESPOND — Incident Analysis
 ('RS.AN-03','Root cause analysis','Analysis establishes what took place during an incident and its root cause','Respond','Post-incident RCA with timeline.'),
 ('RS.AN-06','Investigation records','Investigation actions are recorded and record integrity and provenance preserved','Respond','Incident journal in tamper-evident system.'),
 ('RS.AN-07','Incident data preserved','Incident data and metadata are collected with integrity and provenance preserved','Respond','Forensic collection and chain of custody.'),
 ('RS.AN-08','Incident magnitude','An incident magnitude is estimated and validated','Respond','Scope of affected systems, records and users documented.'),
 -- RESPOND — Incident Response Reporting and Communication
 ('RS.CO-02','Stakeholder notification','Internal and external stakeholders are notified of incidents','Respond','Notification templates; CERT-In 6h and DPDP breach intimation.'),
 ('RS.CO-03','Information sharing','Information is shared with designated internal and external stakeholders','Respond','Pre-approved sharing with customers, partners and authorities.'),
 -- RESPOND — Incident Mitigation
 ('RS.MI-01','Containment','Incidents are contained','Respond','Containment playbooks (isolate host, revoke credentials).'),
 ('RS.MI-02','Eradication','Incidents are eradicated','Respond','Remove malware/persistence, patch exploited weakness.'),
 -- RECOVER — Incident Recovery Plan Execution
 ('RC.RP-01','Recovery plan executed','The recovery portion of the incident response plan is executed once initiated','Recover','Recovery runbooks linked from IR plan.'),
 ('RC.RP-02','Recovery actions','Recovery actions are selected, scoped, prioritized and performed','Recover','Prioritized restoration order by service criticality.'),
 ('RC.RP-03','Backup integrity verified','Integrity of backups and restoration assets is verified before restoration','Recover','Scan and checksum backups before restore.'),
 ('RC.RP-04','Post-incident norms','Critical functions and risk management are considered to establish post-incident operational norms','Recover','Define degraded-mode operations and acceptance criteria.'),
 ('RC.RP-05','Restoration verified','Integrity of restored assets is verified, services restored and normal status confirmed','Recover','Post-restore validation tests and monitoring.'),
 ('RC.RP-06','Recovery end declared','End of recovery is declared based on criteria and incident documentation is completed','Recover','Closure criteria and final incident report.'),
 -- RECOVER — Incident Recovery Communication
 ('RC.CO-03','Recovery progress communicated','Recovery activities and progress are communicated to designated stakeholders','Recover','Status updates on a defined cadence.'),
 ('RC.CO-04','Public updates','Public updates on recovery are shared using approved methods and messaging','Recover','Status page and approved press statements.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'nist-csf'
on conflict (framework_id, control_id) do nothing;

-- ---------------------------------------------------------------------------
-- 3) SOC 2 Trust Services Criteria — all 61 criteria
-- ---------------------------------------------------------------------------
insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
 -- CC1 Control Environment
 ('CC1.1','Control environment and integrity','Demonstrate integrity and ethical values','Governance','Code of conduct, board oversight, whistleblowing.'),
 ('CC1.2','Board independence and oversight','The board is independent of management and oversees internal control','Governance','Board/committee charter, security briefings recorded in minutes.'),
 ('CC1.3','Structures, reporting lines and authorities','Management establishes structures, reporting lines, authorities and responsibilities','Governance','Org chart, role descriptions, security function reporting line.'),
 ('CC1.4','Commitment to competence','The entity attracts, develops and retains competent individuals','Governance','Hiring criteria, training plans, performance reviews.'),
 ('CC1.5','Accountability','Individuals are held accountable for their internal control responsibilities','Governance','Policy acknowledgements, disciplinary policy, objectives with control duties.'),
 -- CC2 Communication and Information
 ('CC2.1','Quality information','The entity obtains or generates and uses relevant, quality information to support internal control','Communication','Asset and data inventories, reliable logs and reports feeding control operation.'),
 ('CC2.2','Internal communication','The entity internally communicates objectives and responsibilities for internal control','Communication','Policies on intranet, onboarding, security channel, reporting mechanisms.'),
 ('CC2.3','Communication with external parties','Communicate with external parties about matters affecting internal control','Communication','Publish a vulnerability disclosure policy (SECURITY.md, security.txt) with a monitored contact.'),
 -- CC3 Risk Assessment
 ('CC3.1','Suitable objectives','The entity specifies objectives clearly enough to identify and assess related risks','Risk Assessment','Documented security and service commitments and system requirements.'),
 ('CC3.2','Risk identification and analysis','The entity identifies and analyzes risks to achieving its objectives','Risk Assessment','Annual risk assessment with scored register and owners.'),
 ('CC3.3','Fraud risk','The entity considers the potential for fraud in assessing risks','Risk Assessment','Fraud scenarios (insider, payment, data theft) in the risk register.'),
 ('CC3.4','Significant change','The entity identifies and assesses changes that could significantly affect internal control','Risk Assessment','Risk review triggered by new products, vendors, acquisitions, org change.'),
 -- CC4 Monitoring Activities
 ('CC4.1','Ongoing and separate evaluations','The entity performs ongoing and/or separate evaluations of internal control','Monitoring of Controls','Automated control checks plus periodic internal audits.'),
 ('CC4.2','Deficiency communication','The entity evaluates and communicates control deficiencies to responsible parties in time','Monitoring of Controls','Findings tracked as tasks with owners and due dates; escalated to leadership.'),
 -- CC5 Control Activities
 ('CC5.1','Control activities selected','The entity selects and develops control activities that mitigate risks','Control Activities','Risk-to-control mapping in the control register.'),
 ('CC5.2','Technology general controls','The entity selects and develops general controls over technology','Control Activities','IT general controls for access, change, operations and SDLC.'),
 ('CC5.3','Policies and procedures','The entity deploys control activities through policies and procedures','Control Activities','Approved policy set with procedures and owners.'),
 -- CC6 Logical and Physical Access Controls
 ('CC6.1','Logical access security','Restrict logical access to systems and data','Access Control','Enforce MFA on cloud accounts, IAM users, and source control.'),
 ('CC6.2','User registration and access provisioning','Authorize and verify user access before granting credentials','Access Control','Require 2FA/MFA for all organization accounts and users.'),
 ('CC6.3','Access removal and credential rotation','Modify or revoke access and rotate credentials regularly','Access Control','Rotate active IAM access keys at least every 90 days.'),
 ('CC6.4','Physical access','The entity restricts physical access to facilities and protected assets to authorized personnel','Access Control','Office badge access; rely on cloud provider SOC reports for data centres.'),
 ('CC6.5','Asset disposal','The entity discontinues logical and physical protections only after data can no longer be recovered','Access Control','Certified device wiping and data deletion records.'),
 ('CC6.6','Security against external threats','Restrict network and storage boundaries against unauthorized external access','Network & Storage','Enable S3 Public Access Block and block public SSH (0.0.0.0/0:22).'),
 ('CC6.7','Data transmission and encryption at rest','Protect stored and transmitted data using encryption','Data Protection','Enable default EBS and S3 encryption and restrict public bucket access.'),
 ('CC6.8','Malicious software prevention','The entity prevents or detects unauthorized or malicious software','Access Control','EDR on endpoints, dependency scanning, restricted software installation.'),
 -- CC7 System Operations
 ('CC7.1','Configuration and vulnerability management','Detect and prevent unauthorized configuration changes','Infrastructure','Restrict public ingress rules and monitor security configurations.'),
 ('CC7.2','System monitoring','Monitor systems for anomalies and security events','Monitoring','Enable multi-region CloudTrail logging across the AWS account.'),
 ('CC7.3','Security event evaluation','The entity evaluates security events to determine whether they are incidents','Incident Response','Triage procedure with severity criteria and documented decisions.'),
 ('CC7.4','Incident response','The entity responds to identified security incidents with a defined program','Incident Response','IR plan with roles, containment, communication and regulatory notification.'),
 ('CC7.5','Incident recovery','The entity identifies, develops and implements activities to recover from incidents','Incident Response','Recovery runbooks, post-incident reviews, lessons learned.'),
 -- CC8 Change Management
 ('CC8.1','Change management','Authorise, test and track changes before production merge','Change','Require branch protection and at least 1 PR approval on default branch.'),
 -- CC9 Risk Mitigation
 ('CC9.1','Business disruption risk mitigation','The entity identifies and develops risk mitigation activities for potential business disruptions','Risk Mitigation','BCP/DR plans, cyber insurance, tested recovery.'),
 ('CC9.2','Vendor and partner risk','The entity assesses and manages risks associated with vendors and business partners','Risk Mitigation','Vendor due diligence, contracts with security terms, annual review.'),
 -- A1 Availability
 ('A1.1','Capacity management','The entity maintains, monitors and evaluates processing capacity to meet availability objectives','Availability','Capacity dashboards, alerts and autoscaling.'),
 ('A1.2','Environmental protections and recovery infrastructure','The entity manages environmental protections, software, backups and recovery infrastructure','Availability','Multi-AZ design, automated backups, monitored backup jobs.'),
 ('A1.3','Recovery plan testing','The entity tests recovery plan procedures supporting system recovery','Availability','At least annual DR test with documented results.'),
 -- C1 Confidentiality
 ('C1.1','Confidential information identified and protected','The entity identifies and maintains confidential information to meet confidentiality objectives','Confidentiality','Data classification, access restriction, encryption of confidential data.'),
 ('C1.2','Confidential information disposal','The entity disposes of confidential information to meet confidentiality objectives','Confidentiality','Retention schedule and verified secure deletion.'),
 -- PI1 Processing Integrity
 ('PI1.1','Processing specifications','The entity obtains or generates and communicates information about processing objectives and definitions','Processing Integrity','Documented data definitions and processing specifications.'),
 ('PI1.2','Input controls','System inputs are complete and accurate in line with processing objectives','Processing Integrity','Input validation, required fields, reconciliation of imports.'),
 ('PI1.3','Processing controls','System processing is complete, accurate and timely in line with objectives','Processing Integrity','Job monitoring, error handling, idempotent processing.'),
 ('PI1.4','Output controls','System output is complete, accurate, distributed only to intended parties and timely','Processing Integrity','Output reconciliation, access-controlled report delivery.'),
 ('PI1.5','Stored data integrity','Inputs, items in processing and outputs are stored completely, accurately and timely','Processing Integrity','Database constraints, integrity checks, backups.'),
 -- P Privacy
 ('P1.1','Privacy notice','The entity provides notice to data subjects about its privacy practices','Privacy','Published privacy notice covering purposes, retention, rights and contact.'),
 ('P2.1','Choice and consent','The entity communicates choices and obtains consent for collection, use, retention and disclosure','Privacy','Consent capture and records; opt-out mechanisms.'),
 ('P3.1','Collection limited to objectives','Personal information is collected consistent with privacy objectives','Privacy','Data minimization review for each form and integration.'),
 ('P3.2','Explicit consent for sensitive collection','Explicit consent is obtained where required before collecting personal information','Privacy','Explicit opt-in for sensitive data with recorded consent.'),
 ('P4.1','Use limited to objectives','Personal information is used only for the purposes identified in the notice','Privacy','Purpose registry and access restrictions by purpose.'),
 ('P4.2','Retention','Personal information is retained consistent with privacy objectives','Privacy','Retention schedule enforced by automated purge jobs.'),
 ('P4.3','Disposal','Personal information is securely disposed of consistent with privacy objectives','Privacy','Secure deletion with logged evidence.'),
 ('P5.1','Data subject access','Data subjects can access their stored personal information for review','Privacy','Self-service export or access request workflow with SLA.'),
 ('P5.2','Correction and amendment','Data subjects can correct or amend their personal information','Privacy','Correction request workflow and propagation to processors.'),
 ('P6.1','Disclosure to third parties','Personal information is disclosed to third parties only for identified purposes and with consent','Privacy','Sub-processor list, DPAs, disclosure approvals.'),
 ('P6.2','Record of authorized disclosures','The entity keeps complete, accurate and timely records of authorized disclosures','Privacy','Disclosure log including regulator and law-enforcement requests.'),
 ('P6.3','Record of unauthorized disclosures','The entity records detected or reported unauthorized disclosures, including breaches','Privacy','Privacy incident register.'),
 ('P6.4','Third-party privacy commitments','The entity obtains privacy commitments from vendors and third parties with access to personal information','Privacy','Privacy clauses in vendor contracts; periodic assessment.'),
 ('P6.5','Third-party breach notification','Vendors and third parties notify the entity of unauthorized disclosures','Privacy','Contractual breach-notice timelines for processors.'),
 ('P6.6','Breach notification to data subjects','The entity notifies affected data subjects of breaches as required','Privacy','Breach notification procedure and templates (DPDP: each affected Data Principal).'),
 ('P6.7','Accounting of disclosures','The entity provides data subjects an accounting of disclosures on request','Privacy','Ability to report which third parties received a data subject''s data.'),
 ('P7.1','Data quality','The entity collects and maintains accurate, up-to-date, complete and relevant personal information','Privacy','Validation at capture, periodic data quality review.'),
 ('P8.1','Inquiries, complaints and disputes','The entity handles privacy inquiries, complaints and disputes','Privacy','Grievance channel with tracked responses and resolution times.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'soc2'
on conflict (framework_id, control_id) do nothing;

-- ---------------------------------------------------------------------------
-- 4) Digital Personal Data Protection Act, 2023 + DPDP Rules, 2025
--    Legacy rows DP-1/7/8/12 and PR-A..D stay; these add the section-level
--    obligations they did not cover. Ids follow "DPDP-S<section>".
-- ---------------------------------------------------------------------------
insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
 ('DPDP-S4','Lawful grounds for processing','Process personal data only for a lawful purpose with consent or for a certain legitimate use (s.4)','Lawful Processing','Map every processing activity to consent or a s.7 legitimate use in the RoPA.'),
 ('DPDP-S5','Notice contents','Notice states the personal data and purpose, how to exercise rights and how to complain to the Board (s.5, Rule 3)','Notice','Itemised, standalone notice in plain language; link to rights and grievance channels.'),
 ('DPDP-S5(2)','Notice for legacy personal data','Give notice for personal data processed on consent before the Act commenced (s.5(2))','Notice','Send notices to existing users; record delivery.'),
 ('DPDP-S5(3)','Notice language options','Offer the notice and consent request in English or any Eighth Schedule language (s.5(3))','Notice','Language selector on notice and consent screens for supported languages.'),
 ('DPDP-S6(1)','Valid consent','Consent is free, specific, informed, unconditional, unambiguous, by clear affirmative action and limited to necessary data (s.6(1))','Consent','No pre-ticked boxes or bundled consent; granular per-purpose toggles.'),
 ('DPDP-S6(4)','Withdrawal of consent','Withdrawing consent is as easy as giving it; processing and processor processing stop within reasonable time (s.6(4)-(6))','Consent','One-click withdrawal; propagate to processors; stop processing and record timestamp.'),
 ('DPDP-S6(7)','Consent Managers','Where used, consent is managed through a Consent Manager registered with the Board (s.6(7)-(9), Rule 4)','Consent','Integrate only registered Consent Managers; keep interoperability records.'),
 ('DPDP-S6(10)','Proof of notice and consent','The Data Fiduciary must be able to prove notice was given and consent obtained (s.6(10))','Consent','Immutable consent ledger: who, what notice version, purposes, timestamp, channel.'),
 ('DPDP-S7','Legitimate uses register','Document processing that relies on a legitimate use instead of consent (s.7)','Lawful Processing','Register of s.7 uses (voluntary provision, employment, legal obligation, emergencies) with justification.'),
 ('DPDP-S8(1)','Accountability for processing','The Data Fiduciary is responsible for compliance, including processing by its Data Processors (s.8(1))','Accountability','Named privacy owner; compliance programme covering processors.'),
 ('DPDP-S8(2)','Data Processor contracts','Engage Data Processors only under a valid contract (s.8(2), Rule 6)','Accountability','DPAs with processing instructions, security safeguards and breach notice obligations.'),
 ('DPDP-S8(3)','Accuracy and completeness','Ensure completeness, accuracy and consistency where data drives decisions about a Data Principal or is disclosed (s.8(3))','Data Quality','Validation at capture; correction flows; review before automated decisions.'),
 ('DPDP-S8(4)','Technical and organisational measures','Implement appropriate technical and organisational measures for compliance (s.8(4))','Security','Privacy-by-design reviews, policies, access governance, training.'),
 ('DPDP-S8(5)','Reasonable security safeguards (Rule 6)','Encryption/masking/tokenisation, access control, logging and monitoring, backups and processor safeguards to prevent breach (Rule 6)','Security','Implement Rule 6 measures; retain logs to detect and investigate breaches. Penalty up to Rs 250 crore for failure.'),
 ('DPDP-S8(6)','Breach intimation to Board and Data Principals','Intimate each affected Data Principal and the Board without delay; detailed report to the Board within 72 hours (s.8(6), Rule 7)','Breach Notification','Breach playbook with templates for principals and Board. Penalty up to Rs 200 crore for failure to notify.'),
 ('DPDP-S8(7)','Erasure when purpose is served','Erase personal data, and have processors erase it, once consent is withdrawn or the specified purpose is no longer served, unless law requires retention (s.8(7))','Retention','Retention schedule per data category; automated purge jobs; processor deletion confirmations.'),
 ('DPDP-S8(8)-TS','Third Schedule inactivity erasure','Large e-commerce, online gaming and social media fiduciaries erase data after the Third Schedule inactivity period, with 48 hours prior notice (s.8(8), Rule 8)','Retention','Inactivity jobs per Third Schedule class; pre-erasure notice to the user.'),
 ('DPDP-S8(9)','Published contact for queries','Publish business contact information of the DPO or a person able to answer Data Principal questions (s.8(9), Rule 9)','Accountability','Contact on website/app and in every response to a rights request.'),
 ('DPDP-S8(10)','Grievance redressal mechanism','Establish an effective grievance redressal mechanism (s.8(10), Rule 14)','Data Rights','Grievance channel; resolve within the period the Rules set (not exceeding 90 days).'),
 ('DPDP-S8-LOGS','Minimum retention of logs and processing records','Retain personal data, traffic data and logs of processing for at least one year for specified purposes (Rule 6/8, Seventh Schedule)','Retention','Retain processing logs for one year unless another law requires longer, then delete.'),
 ('DPDP-S9(1)','Verifiable parental consent','Obtain verifiable consent of a parent before processing personal data of a child (under 18) (s.9(1), Rule 10)','Children','Age gating; parental identity/age verification via reliable details or DigiLocker tokens.'),
 ('DPDP-S9(1)-PWD','Consent for persons with disability','Obtain consent of the lawful guardian for a person with disability who has one (s.9(1), Rule 11)','Children','Guardian verification workflow.'),
 ('DPDP-S9(3)','No tracking or targeted ads to children','Do not track, behaviourally monitor or target advertising at children, or process data likely to harm them (s.9(2)-(3))','Children','Disable profiling and ad targeting for child accounts. Penalty up to Rs 200 crore.'),
 ('DPDP-S10-DPO','SDF: Data Protection Officer in India','A Significant Data Fiduciary appoints a DPO based in India reporting to the board (s.10(2)(a))','Significant Data Fiduciary','Applies if notified as SDF; DPO is the point of contact for grievances.'),
 ('DPDP-S10-AUDIT','SDF: independent data audit','A Significant Data Fiduciary appoints an independent data auditor (s.10(2)(b), Rule 13)','Significant Data Fiduciary','Annual independent audit; share significant observations with the Board.'),
 ('DPDP-S10-DPIA','SDF: periodic DPIA','A Significant Data Fiduciary conducts periodic Data Protection Impact Assessments (s.10(2)(c), Rule 13)','Significant Data Fiduciary','Annual DPIA; verify algorithmic software does not risk Data Principal rights.'),
 ('DPDP-S11','Right to access information','Provide a summary of personal data processed, processing activities and recipients on request (s.11)','Data Rights','Access-request workflow returning data summary and list of fiduciaries/processors shared with.'),
 ('DPDP-S12','Right to correction and erasure','Correct, complete, update or erase personal data on request (s.12)','Data Rights','Correction/erasure workflow propagated to processors; record outcome.'),
 ('DPDP-S13','Right of grievance redressal','Data Principals can raise grievances and must exhaust them before approaching the Board (s.13)','Data Rights','Track grievances end to end with response timestamps.'),
 ('DPDP-S14','Right to nominate','Data Principals can nominate a person to exercise their rights on death or incapacity (s.14)','Data Rights','Nomination capture and verification flow.'),
 ('DPDP-S16','Cross-border transfer restrictions','Transfer personal data outside India only to countries not restricted by Central Government notification (s.16, Rule 15)','Cross-Border','Data residency map; check transfers against government-notified restrictions.'),
 ('DPDP-RoPA','Record of processing activities','Maintain an inventory of personal data, purposes, grounds, retention and recipients to evidence compliance','Accountability','RoPA reviewed at least annually and on new processing.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'dpdp-act'
on conflict (framework_id, control_id) do nothing;

-- ---------------------------------------------------------------------------
-- 5) CERT-In Directions under s.70B(6) of the IT Act (28 April 2022)
-- ---------------------------------------------------------------------------
-- The legacy CI-3 title said "KYA — Know Your Customers" but described the point of contact.
update framework_controls fc
   set title = 'Designated Point of Contact',
       description = 'Designate a Point of Contact to interface with CERT-In and keep the details current (Direction iii)',
       implementation_guidance = 'Nominate CISO/CIO as PoC, submit details in the CERT-In format, update on any change.'
  from frameworks f
 where fc.framework_id = f.id and f.slug = 'cert-in' and fc.control_id = 'CI-3'
   and fc.title like 'KYA%';

-- The legacy CI-2 bundled clock sync into log retention; clock sync is now CI-4.
update framework_controls fc
   set description = 'Maintain logs of all ICT systems securely for a rolling period of 180 days (Direction v)'
  from frameworks f
 where fc.framework_id = f.id and f.slug = 'cert-in' and fc.control_id = 'CI-2'
   and fc.description like 'Synchronise%';

insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
 ('CI-4','Clock synchronisation to NIC/NPL NTP','Connect all ICT systems to the NTP servers of NIC or NPL, or servers traceable to them (Direction i)','Logging','Configure NTP on servers, network devices and cloud workloads; monitor drift.'),
 ('CI-5','Annexure I incident coverage','Detect and report all incident types in Annexure I (scanning, compromise, defacement, malware, DDoS, data breach/leak, phishing, attacks on cloud, IoT, payment and AI/ML systems, etc.)','Incident Reporting','Map detection rules and IR categories to each Annexure I incident type.'),
 ('CI-6','Act on CERT-In orders and information requests','Take action, provide information or assistance when CERT-In directs, in the format and timeline specified (Direction iv)','Governance','Process for receiving, logging and responding to CERT-In requests.'),
 ('CI-7','Logs kept within Indian jurisdiction','Maintain ICT system logs securely within Indian jurisdiction and provide them to CERT-In on request (Direction v)','Logging','Store a copy of required logs in an India region; documented retrieval procedure.'),
 ('CI-8','Subscriber records for DC/VPS/cloud/VPN providers','Data centres, VPS, cloud and VPN providers keep validated subscriber records for 5 years after cancellation (Direction vi)','Customer Records','Retain names, hire period, IPs allotted, registration email/IP/timestamp, purpose, address and ownership pattern. Applies only to these provider types.'),
 ('CI-9','KYC and transaction records for virtual asset providers','Virtual asset service providers, exchanges and custodian wallet providers keep KYC and transaction records for 5 years (Direction vii)','Customer Records','Applies only to virtual asset businesses; retain KYC and financial transaction records.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'cert-in'
on conflict (framework_id, control_id) do nothing;

-- ---------------------------------------------------------------------------
-- 6) RBI Cyber Security Framework for Banks (2 June 2016) — Annex 1 baseline
--    controls + main circular, plus the Master Direction on IT Governance,
--    Risk, Controls and Assurance Practices (7 Nov 2023).
-- ---------------------------------------------------------------------------
insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
 -- Main circular
 ('RBI-CCMP','Cyber Crisis Management Plan','Board-approved CCMP to detect, respond to, recover from and contain cyber incidents','Incident Response','CCMP aligned to CERT-In guidance; tested and reviewed periodically.'),
 ('RBI-ARCH','Security-conducive IT architecture','IT architecture designed to support security measures, reviewed by the IT Strategy Committee','Governance','Architecture reviews with security sign-off; documented network zones.'),
 ('RBI-SOC','Security Operations Centre','Establish a SOC for continuous surveillance and timely detection of threats','Monitoring','24x7 SOC (in-house or managed) with defined use cases and metrics.'),
 ('RBI-GAP','Gap assessment against the framework','Assess gaps against the framework and report progress to the Board and RBI','Governance','Gap assessment with remediation plan and timelines.'),
 ('RBI-IND','Cyber security preparedness indicators','Define and measure cyber security preparedness indicators reviewed by the Board','Governance','KRIs/KPIs reported to the Board risk committee.'),
 ('RBI-SHARE','Information sharing and collaboration','Share threat information and participate in collaborative forums (CERT-In, IDRBT, IB-CART)','Governance','Membership and regular intelligence exchange recorded.'),
 -- Annex 1 — Baseline Cyber Security and Resilience Requirements
 ('RBI-A1.1','Inventory management of business IT assets','Maintain an up-to-date inventory of hardware, software and information assets with criticality','Asset Management','CMDB with owner, location, classification and business criticality.'),
 ('RBI-A1.2','Preventing execution of unauthorised software','Maintain an authorised software list and prevent installation or execution of unauthorised software','Endpoint Security','Application allow-listing and centralised software deployment.'),
 ('RBI-A1.3','Environmental controls','Protect critical facilities with environmental controls (power, fire, cooling, physical access)','Physical Security','DC environmental monitoring, UPS/DG, fire suppression, access logs.'),
 ('RBI-A1.4','Network management and security','Maintain network diagrams, segment networks and protect perimeter and internal traffic','Network Security','Firewalls, IPS, NAC, segmentation of critical systems.'),
 ('RBI-A1.5','Secure configuration','Document and apply secure configuration baselines for all systems and devices','Technical','Hardening standards (CIS), periodic configuration audits.'),
 ('RBI-A1.6','Application security life cycle','Embed security in design, development, testing and deployment of applications','Secure Development','Secure SDLC with source code review and security testing before go-live.'),
 ('RBI-A1.7','Patch, vulnerability and change management','Manage patches, vulnerabilities and changes under documented, risk-based processes','Vulnerability Management','Patch SLAs by severity, CAB approvals, emergency change procedure.'),
 ('RBI-A1.8','User access control and management','Provide access on need-to-know and least privilege with periodic review','Access Control','Access reviews, PAM, MFA for privileged and remote access.'),
 ('RBI-A1.9','Authentication framework for customers','Apply strong, risk-based authentication for customer channels','Customer Security','Multi-factor authentication for digital banking transactions.'),
 ('RBI-A1.10','Secure mail and messaging systems','Secure e-mail and messaging against spoofing, phishing and data leakage','Network Security','SPF/DKIM/DMARC, mail gateway filtering, encryption.'),
 ('RBI-A1.11','Vendor risk management','Manage security risks from vendors and outsourced service providers','Supplier Management','Due diligence, contractual security terms, right to audit, periodic review.'),
 ('RBI-A1.12','Removable media','Control the use of removable media','Endpoint Security','Block USB storage by default; encrypted approved media only.'),
 ('RBI-A1.13','Advanced real-time threat defence','Deploy capabilities to defend against advanced and zero-day threats in real time','Monitoring','EDR, sandboxing, threat intelligence integration.'),
 ('RBI-A1.14','Anti-phishing','Detect and take down phishing sites and protect customers and staff from phishing','Customer Security','Anti-phishing/brand monitoring service, takedown process, staff simulations.'),
 ('RBI-A1.15','Data leak prevention strategy','Implement a strategy to prevent leakage of business and customer data','Data Protection','DLP across endpoints, email and cloud; data classification.'),
 ('RBI-A1.16','Maintenance, monitoring and analysis of audit logs','Collect, retain and analyse audit logs to detect incidents','Monitoring','Centralised SIEM with retention and regular review.'),
 ('RBI-A1.17','Audit log settings','Configure systems to log events with sufficient detail for investigation','Monitoring','Logging standard defining events, fields and time sync.'),
 ('RBI-A1.18','VA/PT and red team exercises','Conduct vulnerability assessments, penetration tests and red team exercises periodically','Vulnerability Management','Risk-based VA/PT schedule; red team on critical systems; track closure.'),
 ('RBI-A1.19','Incident response and management','Detect, respond to, report and recover from incidents with defined procedures','Incident Response','IR procedures linked to CCMP and RBI reporting.'),
 ('RBI-A1.20','Risk-based transaction monitoring','Monitor transactions on a risk basis to detect fraud','Fraud Management','Fraud risk management system with real-time alerts.'),
 ('RBI-A1.21','Metrics','Define and report metrics to measure effectiveness of the security programme','Governance','Monthly security metrics to senior management.'),
 ('RBI-A1.22','Forensics','Maintain forensic capability (in-house or retained) to investigate incidents','Incident Response','Forensic readiness, retained forensic partner, evidence handling.'),
 ('RBI-A1.23','User, employee and management awareness','Run cyber security awareness for staff, management and the Board','Awareness','Role-based training including Board-level sessions.'),
 ('RBI-A1.24','Customer education and awareness','Educate customers on cyber security and safe banking practices','Customer Security','Campaigns on phishing, OTP sharing and fraud reporting.'),
 -- Master Direction on IT Governance, Risk, Controls and Assurance Practices (2023)
 ('RBI-MD-ITSC','IT Strategy Committee of the Board','Board-level IT Strategy Committee oversees IT strategy, risk and resources','Governance','Charter, meeting minutes and reviews of IT and cyber risk.'),
 ('RBI-MD-ITSTEER','IT Steering Committee','Senior management IT Steering Committee oversees IT projects and operations','Governance','Committee charter, regular meetings, project oversight records.'),
 ('RBI-MD-BCP','Business continuity and disaster recovery','Maintain BCP/DR with defined RTO/RPO and regular DR drills for critical systems','Business Continuity','DR drills per Master Direction frequency; documented results and fixes.'),
 ('RBI-MD-ISA','Information systems audit','Conduct risk-based IS audits with an independent IS audit function','Audit','Annual IS audit plan approved by the Audit Committee; track findings.'),
 ('RBI-MD-ITSM','IT service management','Implement IT service management processes for incidents, problems, changes and capacity','Operations','ITSM tooling with SLAs and periodic review.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'rbi-csf'
on conflict (framework_id, control_id) do nothing;

-- ---------------------------------------------------------------------------
-- 7) UGC IT / cyber hygiene for Higher Education Institutions.
--    UGC has no single numbered control catalogue: these consolidate UGC
--    advisories with CERT-In and MeitY guidance that HEIs are asked to follow.
-- ---------------------------------------------------------------------------
insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
 ('U2','Acceptable use policy for campus IT','Rules for staff and student use of campus network, devices, email and software','Governance','Signed AUP at enrolment/joining; published on the institution website.'),
 ('U3','Campus network security','Secure campus wired and Wi-Fi networks','Network Security','Authenticated Wi-Fi (802.1X), firewall, segmented student/admin/lab networks.'),
 ('U5','Identity and access for academic systems','Control access to ERP, LMS, exam and admission systems','Access Control','Unique IDs, MFA for staff and admins, role-based access, timely deprovisioning.'),
 ('U7','Institutional website security','Secure and maintain the institutional website and portals','Application Security','HTTPS, patched CMS, periodic security audit by CERT-In empanelled auditor, GIGW alignment.'),
 ('U8','Official email and communication','Use institution-managed email for official communication and secure it','Communication','Institution domain email with SPF/DKIM/DMARC and MFA.'),
 ('U9','Backup and recovery of academic records','Back up and protect academic, exam and financial records','Business Continuity','Regular encrypted backups, off-site copy, restore tests; records synced to NAD/DigiLocker where applicable.'),
 ('U10','Cyber hygiene awareness','Run regular cyber hygiene awareness for students and staff, e.g. Cyber Jaagrookta Diwas','Awareness','Monthly awareness activity (first Wednesday) with attendance records.'),
 ('U11','Software licensing and patching','Use licensed software and keep systems patched','Technical','Licence register, patch schedule, removal of unsupported OS in labs.'),
 ('U12','Log retention and clock sync','Retain ICT logs for 180 days and synchronise clocks per CERT-In Directions','Monitoring','NTP to NIC/NPL; central log storage within India.'),
 ('U13','Vendor and EdTech data sharing','Control sharing of student data with EdTech and service vendors','Data Protection','Contracts with data protection terms; share minimum data; DPDP parental consent for minors.'),
 ('U14','IT committee and cyber security officer','Appoint a responsible officer and committee for IT and cyber security','Governance','Named nodal officer, terms of reference, periodic reporting to the governing body.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'ugc-it'
on conflict (framework_id, control_id) do nothing;

-- ---------------------------------------------------------------------------
-- 8) Give orgs that already activated a catalog framework assessments for
--    the controls added above (mirrors activateFramework in the clients).
-- ---------------------------------------------------------------------------
insert into compliance_assessments (organization_id, control_id, status)
select distinct ca.organization_id, fc_new.id, 'not_started'::control_status
from compliance_assessments ca
join framework_controls fc_old on fc_old.id = ca.control_id
join frameworks f on f.id = fc_old.framework_id
join framework_controls fc_new on fc_new.framework_id = f.id
where f.slug in ('iso27001','nist-csf','soc2','dpdp-act','cert-in','rbi-csf','ugc-it')
on conflict (organization_id, control_id) do nothing;
