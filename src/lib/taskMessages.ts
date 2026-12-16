export const AI_UNAVAILABLE = 'AI service unavailable. Please try again later.';

const demoMarker = /\[DEMO\s*[—–-]\s*AI service unavailable\]/gi;

export function cleanTaskText(text: string): string {
  return text.replace(demoMarker, '').trim();
}

export function requireAIAnswer(data: unknown): { answer: string; sources: string[] } {
  const response = data as { answer?: unknown; error?: unknown; is_demo?: unknown; sources?: unknown } | null;
  const answer = typeof response?.answer === 'string' ? response.answer.trim() : '';
  if (!answer || response?.error || response?.is_demo || /^AI service unavailable\b/i.test(answer) || /\[DEMO(?:\]|\s*[—–-])/i.test(answer)) {
    throw new Error(AI_UNAVAILABLE);
  }
  const sources = Array.isArray(response?.sources)
    ? response.sources.filter((s): s is string => typeof s === 'string')
    : [];
  return { answer, sources };
}

// Also group rows returned by older databases, before computing unread totals.
interface NotificationRow {
  id: string;
  type: string;
  user_id: string;
  organization_id: string | null;
  resource_id: string | null;
  is_read: boolean;
  occurrence_count?: number;
}

export function groupOverdue<T extends NotificationRow>(rows: T[]) {
  const groups = new Map<string, T & { occurrence_count: number; ids: string[] }>();
  const output: Array<T & { occurrence_count: number; ids: string[] }> = [];
  for (const row of rows) {
    const key = row.type === 'task_overdue' && row.resource_id
      ? JSON.stringify([row.organization_id, row.user_id, row.resource_id])
      : null;
    const existing = key && groups.get(key);
    if (existing) {
      existing.occurrence_count += row.occurrence_count ?? 1;
      existing.is_read = existing.is_read && row.is_read;
      existing.ids.push(row.id);
    } else {
      const item = { ...row, occurrence_count: row.occurrence_count ?? 1, ids: [row.id] };
      if (key) groups.set(key, item);
      output.push(item);
    }
  }
  return output;
}
