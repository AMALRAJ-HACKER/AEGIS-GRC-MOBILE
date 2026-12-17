// Policy templates for SOC 2, the DPDP Act 2023 / DPDP Rules 2025 and the
// CERT-In Directions of 28 April 2022.
//
// `satisfies`: controls for which the approved policy is the document an
// auditor expects; it is linked to them as evidence when approved.
// `supports`: related controls where the policy helps but operating records
// are the real proof; shown, not linked.
// Text is original wording, not copied from any standard.

export interface PolicyTemplate {
  key: string;
  title: string;
  summary: string;
  frameworks: ('SOC 2' | 'DPDP' | 'CERT-In')[];
  satisfies: string[];
  supports: string[];
  body: string;
}

const HEADER = (purpose: string) => `**{{company_name}}**

| | |
|---|---|
| Owner | {{security_owner}} |
| Approved by | {{approver_title}} |
| Applies to | All employees, contractors and systems of {{company_name}} ({{brand_name}}) |
| Review | At least once a year, and after any significant change or incident |

## 1. Purpose

${purpose}`;

const FOOTER = `## Exceptions

Any exception to this policy must be requested in writing, risk-assessed, approved by {{approver_title}} or the policy owner, time-limited and recorded in the risk register.

## Enforcement

Breaching this policy may lead to disciplinary action, up to termination of employment or contract, and may be reported to the authorities where the law requires.`;

export const POLICY_TEMPLATES: PolicyTemplate[] = [
  {
    key: 'information-security',
    title: 'Information Security Policy',
    summary: 'The top-level policy: security objectives, responsibilities and the rules every other policy builds on.',
    frameworks: ['SOC 2', 'DPDP', 'CERT-In'],
    satisfies: ['CC5.3'],
    supports: ['CC1.1', 'CC1.3', 'CC1.5', 'CC2.2', 'CC3.2', 'DPDP-S8(4)', 'DPDP-S8(5)'],
    body: `${HEADER('This policy sets out how {{company_name}} protects the confidentiality, integrity and availability of its information and of the personal data entrusted to it, and how it meets its obligations under the Information Technology Act, 2000, the CERT-In Directions of 28 April 2022 and the Digital Personal Data Protection Act, 2023 and its Rules.')}

## 2. Objectives

- Protect customer and company information from unauthorised access, change, loss or disclosure.
- Keep services available at the levels committed to customers.
- Take reasonable security safeguards to prevent personal data breaches.
- Detect, respond to and report security incidents within the timelines the law sets.
- Meet the commitments made to customers and the requirements of applicable law.

## 3. Roles and responsibilities

- **{{approver_title}}** approves this policy set, provides resources and is accountable for security.
- **{{security_owner}}** owns the security programme: risk assessment, controls, monitoring, incident response and reporting to management at least quarterly.
- **System and data owners** keep the controls for their systems working and their evidence current.
- **All staff and contractors** follow these policies, complete security training when they join and every year, and report suspected incidents immediately to {{security_email}}.

## 4. Policy set

This policy is supported by: Access Control; Incident Response; Logging, Monitoring and Clock Synchronisation; Data Retention and Erasure; Vendor and Data Processor Management; Data Principal Rights and Grievance Procedure; and the Privacy Notice. Each is owned, approved and reviewed at least annually.

## 5. Core rules

1. **Risk management.** Security risks are identified, scored and assigned an owner and treatment at least once a year and when significant changes occur.
2. **Asset inventory.** Systems, data stores and devices that hold company or customer data are recorded with an owner.
3. **Access.** Access follows least privilege, needs approval, uses unique accounts with multi-factor authentication and is reviewed {{access_review_frequency}}.
4. **Data protection.** Personal and confidential data is encrypted in transit and at rest, masked or tokenised where practical, and kept only as long as needed.
5. **Secure development and change.** Changes to production are reviewed, tested and approved; dependencies and infrastructure are scanned for vulnerabilities and fixed by severity.
6. **Monitoring.** Security-relevant logs are collected, protected and retained as set out in the logging standard; system clocks are synchronised.
7. **Endpoints.** Company devices use full-disk encryption, screen lock, supported operating systems and malware protection.
8. **Suppliers.** Vendors who handle our data are assessed before use and bound by written contracts with security and confidentiality terms.
9. **Continuity.** Critical data is backed up, backups are tested, and recovery plans are maintained.
10. **People.** Staff sign confidentiality terms and acknowledge these policies when they join and when they change materially.

## 6. Confidentiality and acceptable use

Company systems are for business use. Staff must not share credentials, disable security controls, move company or customer data to personal accounts or devices, or install unapproved software that handles company data.

## 7. Compliance and review

Compliance with this policy is checked through continuous monitoring, periodic control reviews and internal or external audits. Findings are tracked to closure.

${FOOTER}
`,
  },
  {
    key: 'access-control',
    title: 'Access Control Policy',
    summary: 'Joiners, movers and leavers, least privilege, MFA, privileged access and periodic access reviews.',
    frameworks: ['SOC 2', 'DPDP'],
    satisfies: ['CC5.3'],
    supports: ['CC6.1', 'CC6.2', 'CC6.3', 'DPDP-S8(5)'],
    body: `${HEADER('This policy makes sure that only authorised people and services can reach {{company_name}} systems and data, with no more access than their role needs.')}

## 2. Principles

- **Least privilege and need to know.** Access is granted for a business need and limited to what the role requires.
- **Unique identity.** Every person and service uses its own account; shared accounts are not permitted except approved break-glass accounts.
- **Multi-factor authentication** is required for email, source code, cloud consoles, production systems, administrative tools and remote access.
- **Segregation of duties.** The person who requests access does not approve it; no one can approve their own production change.

## 3. Joiners, movers and leavers

1. Access is requested through the ticketing system and approved by the person's manager and the system owner.
2. When someone changes role, access no longer needed is removed within 5 working days.
3. When someone leaves, all access is disabled by the end of their last working day (immediately for involuntary exits), company devices are returned and wiped, and shared secrets they knew are rotated.

## 4. Privileged access

- Administrative and production access is limited to named people approved by {{security_owner}}.
- Privileged sessions use separate administrative accounts or just-in-time elevation and are logged.
- Root and break-glass credentials are stored in a password manager or vault, protected by MFA, and every use is reviewed.

## 5. Authentication

- Passwords are at least 12 characters, not reused, and stored in an approved password manager; single sign-on is used where available.
- API keys, tokens and secrets are kept in a secrets manager, never in source code, and rotated at least yearly or immediately if exposed.

## 6. Access reviews

System owners review user and privileged access {{access_review_frequency}}. Inappropriate access is removed within 5 working days and the review is recorded with its date, reviewer and outcome.

## 7. Customer and personal data

Access to production personal data is limited to staff who need it to provide or support the service, is logged, and is reviewed as part of the access review. Personal data is not copied to non-production environments unless masked.

${FOOTER}
`,
  },
  {
    key: 'incident-response',
    title: 'Incident Response Policy',
    summary: 'Detect, triage, contain and recover — and report to CERT-In within 6 hours and to the Data Protection Board and affected people for personal data breaches.',
    frameworks: ['SOC 2', 'DPDP', 'CERT-In'],
    satisfies: ['CC5.3', 'CC7.3', 'CC7.4', 'CI-1', 'CI-5', 'CI-6', 'DPDP-S8(6)', 'P6.6'],
    supports: ['CC7.5', 'CI-3', 'P6.3', 'P6.5'],
    body: `${HEADER('This policy sets out how {{company_name}} detects, handles and reports security incidents and personal data breaches, including the mandatory reporting to CERT-In under the Directions of 28 April 2022 and to the Data Protection Board of India and affected Data Principals under the DPDP Act, 2023 and Rule 7 of the DPDP Rules, 2025.')}

## 2. Definitions

- **Security event:** an observable occurrence that may affect security.
- **Incident:** an event that compromises, or is likely to compromise, the confidentiality, integrity or availability of systems or data, including every type listed in Annexure I of the CERT-In Directions.
- **Personal data breach:** any unauthorised processing, accidental disclosure, acquisition, sharing, use, alteration, destruction or loss of access to personal data that compromises its confidentiality, integrity or availability.

## 3. Roles

- **Incident lead:** {{security_owner}}, or a deputy they name; coordinates the response and decisions.
- **CERT-In Point of Contact:** {{cert_in_poc_name}} ({{cert_in_poc_email}}, {{cert_in_poc_phone}}), who sends reports to and receives directions from CERT-In.
- **Privacy contact:** {{privacy_contact_name}} ({{privacy_contact_email}}), who handles notifications to the Data Protection Board and Data Principals.
- **{{approver_title}}:** informed of every high or critical incident; approves external communications.

## 4. Reporting an incident

Anyone who notices a suspected incident must report it immediately to {{security_email}} and must not try to investigate on their own. Every incident is logged in the AEGIS incident register at once; **the time it is noticed is the time of detection, and the reporting clocks start then.**

## 5. Response process

1. **Triage** — confirm the incident, classify its type (Annexure I) and severity, and decide whether personal data is involved.
2. **Contain** — limit the damage: isolate systems, revoke credentials, block indicators, preserve evidence (logs, images, timelines).
3. **Report** — meet the deadlines in section 6.
4. **Eradicate and recover** — remove the cause, restore from known-good state, monitor for recurrence.
5. **Review** — within 10 working days of closure, record the root cause, what worked, and the actions to prevent recurrence. An incident is not closed until the root cause and every required report are recorded.

## 6. Mandatory reporting

### 6.1 CERT-In — within 6 hours

Every incident of a type listed in Annexure I of the CERT-In Directions is reported to CERT-In **within 6 hours of being noticed**, by the CERT-In Point of Contact, by email to incident@cert-in.org.in or through the reporting channels published on cert-in.org.in. A report is sent with the facts known at the time and updated as more is learned. Annexure I includes, among others: targeted scanning of critical systems; compromise of critical systems or data; unauthorised access to IT systems or data; website defacement or malicious code on websites; malicious code such as ransomware; attacks on servers and network devices; identity theft, spoofing and phishing; denial-of-service attacks; attacks on critical infrastructure and on applications such as e-commerce; data breaches and data leaks; attacks on IoT devices, digital payment systems and cloud systems; malicious and fake mobile apps; unauthorised access to social media accounts; and attacks affecting AI/ML, blockchain and other emerging technologies.

### 6.2 Personal data breach — Data Protection Board and Data Principals

When personal data is involved, the privacy contact:

1. **Without delay**, informs each affected Data Principal in clear and plain language of: what happened (nature, extent, timing and location), the likely consequences for them, what {{company_name}} is doing to reduce the risk, what they can do to protect themselves, and who to contact.
2. **Without delay**, sends the Data Protection Board a description of the breach, including its nature, extent, timing, location and likely impact.
3. **Within 72 hours** of becoming aware (or any longer period the Board allows), sends the Board a detailed report: updated facts; the circumstances and reasons for the breach; mitigation measures taken or proposed; any findings about the person who caused it; remedial measures to prevent recurrence; and a report on the intimations sent to Data Principals.

### 6.3 Customers and others

Customers are notified as required by contract. Law enforcement and sector regulators are informed where the law requires.

## 7. Directions and information requests from CERT-In

Any direction or request for information from CERT-In is routed to the CERT-In Point of Contact, logged, and answered within the time CERT-In specifies, with {{approver_title}} informed.

## 8. Readiness

- This policy and the contact details in it are reviewed at least once a year.
- The response process is tested at least once a year with a tabletop exercise if no real incident occurred.
- Logs needed for investigation are kept as set out in the logging standard.

${FOOTER}
`,
  },
  {
    key: 'logging-monitoring',
    title: 'Logging, Monitoring and Clock Synchronisation Standard',
    summary: 'What is logged, how long it is kept (CERT-In 180 days in India; DPDP one year) and NTP sync with NIC/NPL.',
    frameworks: ['SOC 2', 'DPDP', 'CERT-In'],
    satisfies: ['CC5.3'],
    supports: ['CC7.2', 'CI-2', 'CI-4', 'CI-7', 'DPDP-S8-LOGS', 'DPDP-S8(5)'],
    body: `${HEADER('This standard defines which events {{company_name}} logs, how logs are protected and retained, and how system clocks are synchronised, to support incident detection and investigation and to meet CERT-In Directions (i) and (v) and the DPDP Rules, 2025.')}

## 2. What is logged

All information and communication technology systems log, at a minimum:

- authentication and authorisation events (successful and failed sign-ins, MFA, privilege changes);
- administrative actions and configuration changes;
- access to and changes of personal and confidential data in production;
- security tool alerts (endpoint, network, cloud security services);
- network and firewall events, DNS and web/application server access logs;
- cloud control-plane activity (for example AWS CloudTrail) in every region and account.

Logs record the date and time, the system, the account or source, the action and its outcome. Logs must not contain passwords, secrets or full payment card numbers.

## 3. Retention and location

- Logs are kept for **{{log_retention_days}} days**. This meets the CERT-In requirement to keep logs for a rolling period of 180 days and the DPDP requirement to keep logs of personal data processing for at least one year.
- Logs required under the CERT-In Directions are maintained **within Indian jurisdiction**. Current hosting: {{hosting}}.
- Logs are provided to CERT-In when it asks, through the CERT-In Point of Contact.

## 4. Protection

Logs are sent to a central store where they are protected from change and deletion (write-once or restricted-delete settings), access is limited to named security staff, and access to logs is itself logged.

## 5. Monitoring and alerting

Security-relevant events are reviewed through automated alerts, with alerts triaged within one working day (immediately for high severity) and escalated under the Incident Response Policy.

## 6. Clock synchronisation

All systems synchronise their clocks with the Network Time Protocol servers of the National Informatics Centre (samay1.nic.in, samay2.nic.in) or the National Physical Laboratory (time.nplindia.org), or with sources traceable to them. Cloud services that use the provider's time service must be traceable to these sources. Clock drift is monitored.

${FOOTER}
`,
  },
  {
    key: 'data-retention',
    title: 'Data Retention and Erasure Policy',
    summary: 'How long each kind of data is kept, erasure when the purpose ends, the Third Schedule 3-year rule, and secure disposal.',
    frameworks: ['SOC 2', 'DPDP', 'CERT-In'],
    satisfies: ['CC5.3', 'DPDP-S8(7)', 'C1.2', 'P4.2', 'P4.3', 'CC6.5'],
    supports: ['DPDP-S8(8)-TS', 'DPDP-S8-LOGS', 'CI-2', 'DPDP-S6(4)'],
    body: `${HEADER('This policy sets how long {{company_name}} keeps information, and how it erases personal data once it is no longer needed, as required by section 8(7) of the DPDP Act, 2023 and Rule 8 of the DPDP Rules, 2025.')}

## 2. Principles

- Personal data is kept only as long as needed for the purpose it was collected for, or as long as a law requires.
- Personal data is erased when the Data Principal withdraws consent, or as soon as it is reasonable to assume the purpose is no longer being served — whichever is earlier — unless a law requires it to be kept.
- When personal data is erased, Data Processors holding it are told to erase it too.

## 3. Retention schedule

- **Customer account data:** while the account is active, then erased or anonymised within **{{closure_erasure_days}} days** of account closure.
- **Logs (security and processing logs):** {{log_retention_days}} days (at least 180 days for CERT-In and at least one year for DPDP processing logs).
- **Backups:** {{backup_retention_days}} days, after which they are overwritten; erased data is not restored from backups into live systems.
- **Billing and tax records:** for the period the tax and company laws require.
- **Support tickets:** for the life of the account plus {{closure_erasure_days}} days.
- **Employee records:** for the period employment and tax laws require after employment ends.
- **Records of consent and of requests from Data Principals:** for as long as needed to show compliance.

{{#if third_schedule}}
## 4. Inactive users (Third Schedule)

{{company_name}} is in a class of Data Fiduciary listed in the Third Schedule of the DPDP Rules. Personal data of a user who has not used the service or exercised their rights for **three years** is erased, unless it must be kept to comply with law. The user is told **at least 48 hours before** erasure that their data will be erased unless they log in or otherwise contact us.
{{/if}}

## 5. Minimum retention for lawful purposes

Personal data, the related traffic data and other logs of processing are kept for at least one year from the processing, as the DPDP Rules require for the purposes listed in their Seventh Schedule, after which they are erased unless another law requires longer retention.

## 6. Secure disposal

- Electronic data is deleted using methods that prevent recovery (cryptographic erasure or the provider's secure deletion).
- Devices are wiped or physically destroyed before reuse or disposal, with a record or certificate kept.
- Paper is shredded.

## 7. Responsibilities

System owners apply this schedule to their systems, automate deletion where possible, and confirm at each periodic review that deletion jobs are running.

${FOOTER}
`,
  },
  {
    key: 'privacy-notice',
    title: 'Privacy Notice',
    summary: 'The public notice required before collecting personal data: what you collect, why, rights, withdrawal and how to complain.',
    frameworks: ['SOC 2', 'DPDP'],
    satisfies: ['DPDP-S5', 'P1.1', 'DPDP-S8(9)'],
    supports: ['DPDP-S5(3)', 'DPDP-S6(1)', 'DPDP-S6(4)', 'P2.1', 'DPDP-S16'],
    body: `# Privacy Notice — {{brand_name}}

This notice explains how **{{company_name}}** ("we") processes your personal data when you use {{brand_name}} ({{website}}), under the Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025. It is available in {{languages}}.

## The personal data we collect

{{data_categories}}

## Why we use it

We use this personal data only to: {{purposes}}. We collect only what is necessary for these purposes. Where we rely on your consent, we ask for it separately for each purpose, and you can choose which purposes you agree to.

## Withdrawing consent

You can withdraw your consent at any time, as easily as you gave it, from your account settings or by writing to {{privacy_contact_email}}. Withdrawal does not affect processing already done. After you withdraw, we and our Data Processors stop processing your personal data for that purpose within a reasonable time, unless the law requires or allows us to keep it.{{#if consent_manager}} You can also give, manage and withdraw consent through a Consent Manager registered with the Data Protection Board.{{/if}}

## Who we share it with

We share personal data only with Data Processors that help us provide the service, under written contracts that require them to protect it and use it only on our instructions: {{processors}}. We may also disclose personal data where the law requires.

{{#if cross_border}}
## Processing outside India

Some of our Data Processors process personal data outside India. We transfer personal data only to countries not restricted by the Government of India and with safeguards required by law.
{{/if}}

{{#if children}}
## Children

If you are under 18, we need verifiable consent from your parent or lawful guardian before processing your personal data. We do not track or monitor the behaviour of children, or show them targeted advertising.
{{/if}}

## How long we keep it

We keep personal data only as long as needed for the purposes above or as the law requires, then erase it. Accounts that are closed are erased within {{closure_erasure_days}} days, except records we must keep by law.

## How we protect it

We use reasonable security safeguards, including encryption, access controls, monitoring and logging, to prevent personal data breaches. If a breach affects you, we will tell you without delay.

## Your rights

You can:

- **access** a summary of your personal data and how it is processed, and the identities of others we have shared it with;
- **correct, complete or update** it, or ask us to **erase** it when it is no longer needed;
- **nominate** another person to exercise your rights if you die or become incapable;
- **raise a grievance** about how we handle your personal data.

To exercise your rights, write to {{privacy_contact_email}} or use the privacy options in your account. We verify your identity before acting and respond within {{response_days}} days.

## Contact and complaints

{{privacy_contact_name}} — {{privacy_contact_email}}
{{company_name}}, {{address}}

If you are not satisfied with our response to your grievance, you may complain to the Data Protection Board of India.

## Changes

We will tell you about material changes to this notice before they take effect.
`,
  },
  {
    key: 'data-principal-rights',
    title: 'Data Principal Rights and Grievance Procedure',
    summary: 'How access, correction, erasure, nomination, consent withdrawal and grievances are received, verified and answered on time.',
    frameworks: ['SOC 2', 'DPDP'],
    satisfies: ['CC5.3', 'DPDP-S8(10)', 'DPDP-S13', 'P8.1'],
    supports: ['DPDP-S11', 'DPDP-S12', 'DPDP-S14', 'DPDP-S6(4)', 'P5.1', 'P5.2'],
    body: `${HEADER('This procedure sets out how {{company_name}} handles requests from Data Principals exercising their rights under sections 11 to 14 of the DPDP Act, 2023, withdrawals of consent under section 6(4), and grievances, within the time set by Rule 14 of the DPDP Rules, 2025.')}

## 2. Channels

Requests can be made by email to {{privacy_contact_email}}, through the privacy options in the product, or by any other channel a customer uses to contact us. Staff who receive a request through another channel forward it to the privacy contact the same day. The channels are published in the Privacy Notice.

## 3. Logging

Every request is logged in the AEGIS Data Principal request register on the day it arrives, with its type, the channel, the date received and the due date. The register keeps a permanent history of each step.

## 4. Verifying identity

Before disclosing or changing personal data we confirm the request comes from the Data Principal or a person lawfully acting for them (a parent or guardian, or a nominee), using information we already hold. We ask only for what is needed to verify.

## 5. Handling each type of request

- **Access (s.11):** provide a summary of the personal data we process and the processing activities, the identities of the Data Fiduciaries and Data Processors we have shared it with and a description of what was shared.
- **Correction, completion and update (s.12):** correct inaccurate or misleading data, complete incomplete data and update it, then confirm.
- **Erasure (s.12):** erase the personal data unless keeping it is necessary for the purpose or required by law; if we refuse, explain why.
- **Withdrawal of consent (s.6(4)):** stop the processing that relied on consent within a reasonable time.
- **Nomination (s.14):** record the nominee and verify the nominee when they later act.
- **Grievance (s.13):** investigate and respond with the outcome and the reasons.

For corrections, erasure and withdrawals, the Data Processors holding the data are instructed to act as well, and this is recorded.

## 6. Timelines

We respond to every request and grievance within **{{response_days}} days** of receipt, and never later than the 90 days the DPDP Rules allow for grievances. Requests at risk of missing their due date are escalated to {{approver_title}}.

## 7. Closing a request

A request is closed only with a recorded outcome: what was done, or why the request was refused and on what legal ground. The reply tells the Data Principal they may complain to the Data Protection Board of India if not satisfied with how their grievance was handled.

## 8. Reporting

The privacy contact reports the number of requests, any overdue requests and the on-time rate to management at least quarterly.

${FOOTER}
`,
  },
  {
    key: 'vendor-management',
    title: 'Vendor and Data Processor Management Policy',
    summary: 'Assessing vendors before use, written processing contracts, ongoing review and offboarding.',
    frameworks: ['SOC 2', 'DPDP'],
    satisfies: ['CC5.3', 'CC9.2'],
    supports: ['DPDP-S8(2)', 'P6.4', 'P6.5', 'DPDP-S16'],
    body: `${HEADER('This policy makes sure vendors that access {{company_name}} systems or process its data — including Data Processors under the DPDP Act, 2023 — are chosen, contracted and monitored so that our security and privacy obligations are met.')}

## 2. Inventory

All vendors that store, process or can access company or personal data are recorded in the vendor register with their owner, the data and systems involved, their criticality and the date of their last review. Current key vendors: {{processors}}.

## 3. Before engaging a vendor

1. The business owner describes the service and the data it will involve.
2. {{security_owner}} assesses the vendor in proportion to the risk: security questionnaire, independent reports (such as SOC 2 Type II or ISO/IEC 27001 certificates), data location and sub-processors.
3. High-risk issues are resolved or accepted by {{approver_title}} before signing.

## 4. Contracts

Every vendor that processes personal data on our behalf does so **only under a written contract** that requires it to:

- process the data only on our documented instructions and for the agreed purpose;
- protect it with reasonable security safeguards, including encryption and access control;
- keep it confidential and limit access to staff who need it;
- tell us about any personal data breach without delay, so we can meet our own reporting deadlines;
- help us respond to Data Principal requests;
- engage sub-processors only with our agreement and on equivalent terms;
- erase or return the data at the end of the contract, or when we ask;
- allow us to verify compliance.

## 5. Ongoing review

Critical vendors are reviewed at least once a year (high-risk vendors more often): updated independent reports, incidents, changes in service or data location. Results are recorded in the vendor register.

## 6. Offboarding

When a vendor relationship ends, access is revoked, company data is returned or erased and confirmation is obtained and recorded.

${FOOTER}
`,
  },
];

export const templateByKey = (key: string) => POLICY_TEMPLATES.find((t) => t.key === key) ?? null;
