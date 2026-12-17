// Fills policy templates with company details.
//
//   {{key}}                  value, or [[Label]] when missing (submission is
//                            refused while any [[...]] remains)
//   {{#if key}}...{{/if}}    kept when the answer is true / non-empty
//   {{#unless key}}...{{/unless}}
// Blocks do not nest; templates are written flat.

export type FieldType = 'text' | 'email' | 'number' | 'boolean' | 'textarea';

export interface ProfileField {
  key: string;
  label: string;
  type: FieldType;
  help?: string;
  placeholder?: string;
  default?: string | number | boolean;
  group: 'Company' | 'People and contacts' | 'Systems and data' | 'Applicability';
  min?: number;
  max?: number;
}

export const PROFILE_FIELDS: ProfileField[] = [
  { key: 'company_name', label: 'Registered company name', type: 'text', group: 'Company', placeholder: 'Acme Technologies Private Limited' },
  { key: 'brand_name', label: 'Product or brand name', type: 'text', group: 'Company', placeholder: 'Acme' },
  { key: 'website', label: 'Website', type: 'text', group: 'Company', placeholder: 'https://acme.in' },
  { key: 'address', label: 'Registered address', type: 'textarea', group: 'Company' },
  { key: 'approver_title', label: 'Who approves policies (title)', type: 'text', group: 'People and contacts', default: 'Chief Executive Officer' },
  { key: 'security_owner', label: 'Security owner (name and title)', type: 'text', group: 'People and contacts', placeholder: 'Priya Nair, Head of Security' },
  { key: 'security_email', label: 'Security contact email', type: 'email', group: 'People and contacts', placeholder: 'security@acme.in' },
  { key: 'privacy_contact_name', label: 'Privacy / grievance contact (name and title)', type: 'text', group: 'People and contacts', help: 'The person who answers Data Principals’ questions and grievances (DPDP s.8(9), s.13).' },
  { key: 'privacy_contact_email', label: 'Privacy / grievance email', type: 'email', group: 'People and contacts', placeholder: 'privacy@acme.in' },
  { key: 'cert_in_poc_name', label: 'CERT-In Point of Contact (name and title)', type: 'text', group: 'People and contacts', help: 'Designated under CERT-In Direction (iii).' },
  { key: 'cert_in_poc_email', label: 'CERT-In Point of Contact email', type: 'email', group: 'People and contacts' },
  { key: 'cert_in_poc_phone', label: 'CERT-In Point of Contact phone', type: 'text', group: 'People and contacts' },
  { key: 'hosting', label: 'Where systems are hosted', type: 'text', group: 'Systems and data', placeholder: 'AWS, Mumbai region (ap-south-1)' },
  { key: 'data_categories', label: 'Personal data you collect', type: 'textarea', group: 'Systems and data', placeholder: 'Name, email, mobile number, billing address, payment status, device and usage logs' },
  { key: 'purposes', label: 'Why you collect it', type: 'textarea', group: 'Systems and data', placeholder: 'Create and secure accounts, provide the service, billing, customer support, legal compliance' },
  { key: 'processors', label: 'Data Processors / key vendors', type: 'textarea', group: 'Systems and data', placeholder: 'AWS (hosting), Razorpay (payments), Freshdesk (support), Google Workspace (email)' },
  { key: 'languages', label: 'Languages the notice is offered in', type: 'text', group: 'Systems and data', default: 'English and Hindi', help: 'English or any Eighth Schedule language, at the person’s choice (DPDP s.5(3)).' },
  { key: 'log_retention_days', label: 'Log retention (days)', type: 'number', group: 'Systems and data', default: 365, min: 180, help: 'CERT-In requires 180 days; the DPDP Rules require at least one year for logs of personal data processing.' },
  { key: 'backup_retention_days', label: 'Backup retention (days)', type: 'number', group: 'Systems and data', default: 35, min: 1 },
  { key: 'closure_erasure_days', label: 'Erase customer data this many days after account closure', type: 'number', group: 'Systems and data', default: 90, min: 0 },
  { key: 'response_days', label: 'Respond to rights requests and grievances within (days)', type: 'number', group: 'Systems and data', default: 30, min: 1, max: 90, help: 'The DPDP Rules cap grievance responses at 90 days.' },
  { key: 'access_review_frequency', label: 'Access reviews', type: 'text', group: 'Systems and data', default: 'quarterly' },
  { key: 'children', label: 'Children (under 18) may use the service', type: 'boolean', group: 'Applicability', default: false },
  { key: 'third_schedule', label: 'Third Schedule entity (large e-commerce, online gaming or social media platform)', type: 'boolean', group: 'Applicability', default: false },
  { key: 'consent_manager', label: 'You accept consent through a registered Consent Manager', type: 'boolean', group: 'Applicability', default: false },
  { key: 'cross_border', label: 'Personal data is processed outside India', type: 'boolean', group: 'Applicability', default: false },
];

export type Answers = Record<string, string | number | boolean | null | undefined>;

export function withDefaults(answers: Answers): Answers {
  const out: Answers = {};
  for (const f of PROFILE_FIELDS) out[f.key] = answers[f.key] ?? f.default ?? (f.type === 'boolean' ? false : '');
  return out;
}

const truthy = (v: unknown) => v === true || (typeof v === 'string' && v.trim() !== '' && v !== 'false') || (typeof v === 'number' && v !== 0);
const labelOf = (key: string) => PROFILE_FIELDS.find((f) => f.key === key)?.label ?? key.replace(/_/g, ' ');

export function renderTemplate(template: string, answers: Answers): string {
  const a = withDefaults(answers);
  let out = template.replace(/\{\{#(if|unless) ([a-z0-9_]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_m, kind: string, key: string, body: string) => {
    const on = truthy(a[key]);
    return (kind === 'if' ? on : !on) ? body : '';
  });
  out = out.replace(/\{\{([a-z0-9_]+)\}\}/g, (_m, key: string) => {
    const v = a[key];
    if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return `[[${labelOf(key)}]]`;
    return String(v).trim();
  });
  // Collapse blank lines left by removed blocks.
  return out.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function missingPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]))];
}

export function validateAnswers(answers: Answers): string[] {
  const errors: string[] = [];
  for (const f of PROFILE_FIELDS) {
    const v = answers[f.key];
    if (v === undefined || v === null || v === '') continue;
    if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v))) errors.push(`${f.label}: enter a valid email address.`);
    if (f.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) errors.push(`${f.label}: enter a number.`);
      else if (f.min !== undefined && n < f.min) errors.push(`${f.label}: at least ${f.min}.`);
      else if (f.max !== undefined && n > f.max) errors.push(`${f.label}: at most ${f.max}.`);
    }
  }
  return errors;
}
