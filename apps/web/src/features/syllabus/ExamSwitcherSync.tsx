import { useQuery, useQueryClient } from '@tanstack/react-query';
import { startTransition, useEffect } from 'react';
import type { StoragePort } from '@guara/core/ports';
import { DEFAULT_EXAM_OPTIONS, storageAdapter, type ExamOption } from '../../lib/storage-client';
import {
  activateExamProfile,
  fetchActiveExamProfileId,
  fetchActiveExamProfiles,
  resolveEffectiveActiveExamId,
  syllabusQueryKeys,
} from '../../lib/syllabus-client';
import { useUiStore } from '../../stores/ui.store';

export interface ExamSwitcherSyncProps {
  readonly storage?: StoragePort;
}

export function ExamSwitcherSync({ storage = storageAdapter }: ExamSwitcherSyncProps) {
  const accountId = useUiStore((state) => state.activeAccountId);
  const storeActiveExamId = useUiStore((state) => state.activeExamProfileId);
  const setActiveExamProfileId = useUiStore((state) => state.setActiveExamProfileId);
  const client = useQueryClient();

  const { data: profiles = [] } = useQuery({
    queryKey: syllabusQueryKeys.examProfiles(accountId),
    queryFn: () => fetchActiveExamProfiles(storage, accountId),
  });

  const { data: storedExamId = null } = useQuery({
    queryKey: syllabusQueryKeys.activeExamId(accountId),
    queryFn: () => fetchActiveExamProfileId(storage, accountId),
  });

  const activeProfiles = profiles.filter((profile) => profile.status === 'active');
  const options: readonly ExamOption[] =
    activeProfiles.length > 0
      ? activeProfiles.map((profile) => ({ id: profile.id, label: profile.name }))
      : DEFAULT_EXAM_OPTIONS;

  const effectiveActiveId = resolveEffectiveActiveExamId(
    profiles,
    storedExamId,
    storeActiveExamId,
  );
  const selectedValue = effectiveActiveId ?? options[0]?.id ?? 'geral';

  useEffect(() => {
    if (effectiveActiveId && effectiveActiveId !== storeActiveExamId) {
      setActiveExamProfileId(effectiveActiveId);
    } else if (!effectiveActiveId && activeProfiles.length === 0 && storeActiveExamId !== null) {
      setActiveExamProfileId(null);
    }
  }, [activeProfiles.length, effectiveActiveId, setActiveExamProfileId, storeActiveExamId]);

  function handleChange(nextExamId: string) {
    if (activeProfiles.length === 0) {
      return;
    }
    startTransition(() => {
      setActiveExamProfileId(nextExamId);
    });
    client.setQueryData(syllabusQueryKeys.activeExamId(accountId), nextExamId);
    void activateExamProfile(nextExamId, storage, accountId).catch(() => {
      void client.invalidateQueries({ queryKey: syllabusQueryKeys.activeExamId(accountId) });
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor="guara-exam-selector"
        className="px-1 text-xs font-semibold text-muted-foreground"
      >
        Concurso ativo
      </label>
      <select
        id="guara-exam-selector"
        aria-label="Selecionar concurso ativo"
        value={selectedValue}
        onChange={(event) => handleChange(event.target.value)}
        className="guara-native-select min-h-9 w-full px-2.5 text-sm font-medium"
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
