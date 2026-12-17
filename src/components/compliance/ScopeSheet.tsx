import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { PressableButton } from '@/components/motion/PressableButton';
import { fetchFrameworkScope, saveFrameworkScope } from '@/services/api';
import { fmtDate } from '@/lib/format';
import { colors } from '@/lib/design-tokens';
import { Body, ErrorText, Muted, Toggle } from './kit';

/** Scoping questions: answering "no" marks the related controls Not applicable, with the reason recorded. */
export function ScopeSheet({ visible, onClose, orgId, frameworkId }: { visible: boolean; onClose: () => void; orgId: string; frameworkId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['frameworkScope', orgId, frameworkId], queryFn: () => fetchFrameworkScope(orgId, frameworkId), enabled: visible });
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (q.data) setAnswers(Object.fromEntries(q.data.questions.map((x) => [x.key, q.data!.answers[x.key] ?? true])));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => saveFrameworkScope(orgId, frameworkId, answers),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['controls'] });
      qc.invalidateQueries({ queryKey: ['fwStats'] });
      qc.invalidateQueries({ queryKey: ['frameworkScope', orgId, frameworkId] });
    },
  });
  const questions = q.data?.questions ?? [];
  return (
    <BottomSheet visible={visible} onClose={onClose} title="What applies to you?">
      <View style={{ gap: 12 }}>
        {q.isLoading ? <Muted>Loading…</Muted> : questions.length === 0 ? (
          <Muted>This framework has no scoping questions — mark individual controls Not applicable with a reason instead.</Muted>
        ) : (
          <>
            <Muted>Unticking a question marks its controls Not applicable, with your answer recorded as the reason. Ticking it again restores them.</Muted>
            {questions.map((x) => (
              <Toggle key={x.key} label={x.question} help={x.help ?? undefined} value={answers[x.key] ?? true} onChange={(v) => setAnswers({ ...answers, [x.key]: v })} />
            ))}
            {q.data?.answeredAt ? <Muted>Last saved {fmtDate(q.data.answeredAt)}</Muted> : null}
            <ErrorText error={save.error} />
            {save.isSuccess && save.data ? (
              <Body style={{ color: colors.emerald, fontSize: 13 }}>Saved: {save.data.marked_not_applicable} marked not applicable, {save.data.restored} restored.</Body>
            ) : null}
            <PressableButton title="Save scope" loading={save.isPending} onPress={() => save.mutate()} />
          </>
        )}
      </View>
    </BottomSheet>
  );
}
