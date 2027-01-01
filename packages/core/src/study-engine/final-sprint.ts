import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { ExamProfileStatus } from '../settings/local-settings.types';
import { classifyExamCountdown } from '../world/exam-countdown';

export const FINAL_SPRINT_THRESHOLD_DAYS = 15;
export const FINAL_SPRINT_MANUAL_SETTING_PREFIX = 'final_sprint_manual:';

export type FinalSprintMode = 'auto' | 'manual' | 'off';

export interface FinalSprintStatus {
  readonly active: boolean;
  readonly mode: FinalSprintMode;
  readonly daysRemaining: number | null;
  readonly label: string;
}

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export function buildFinalSprintSettingKey(examProfileId: EntityId): string {
  return `${FINAL_SPRINT_MANUAL_SETTING_PREFIX}${examProfileId}`;
}

export function parseFinalSprintManualValue(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') {
    return false;
  }
  return raw.trim() === 'true';
}

export function resolveFinalSprintStatus(
  examDate: string | null | undefined,
  todayIso: string,
  manualEnabled: boolean,
  status: ExamProfileStatus = 'active',
): FinalSprintStatus {
  if (status === 'archived') {
    return {
      active: false,
      mode: 'off',
      daysRemaining: null,
      label: 'Reta Final desligada',
    };
  }

  const countdown = classifyExamCountdown(examDate, todayIso, status);

  if (countdown.kind === 'final_sprint') {
    const days = countdown.daysRemaining ?? 1;
    return {
      active: true,
      mode: 'auto',
      daysRemaining: days,
      label: days === 1 ? 'Reta Final · 1 dia' : `Reta Final · ${days} dias`,
    };
  }

  if (countdown.kind === 'today') {
    return {
      active: true,
      mode: 'auto',
      daysRemaining: 0,
      label: 'Reta Final · Hoje',
    };
  }

  if (countdown.kind === 'past') {
    return {
      active: false,
      mode: 'off',
      daysRemaining: countdown.daysRemaining,
      label: 'Reta Final desligada',
    };
  }

  const daysRemaining = countdown.kind === 'upcoming' ? countdown.daysRemaining : null;
  if (manualEnabled) {
    return {
      active: true,
      mode: 'manual',
      daysRemaining,
      label: 'Reta Final (manual)',
    };
  }

  return {
    active: false,
    mode: 'off',
    daysRemaining,
    label: 'Reta Final desligada',
  };
}

export async function getFinalSprintManualEnabledUseCase(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
}): Promise<boolean> {
  const key = buildFinalSprintSettingKey(params.examProfileId);
  const rows = await params.storage.list<AppSettingRecord>('app_settings', {
    accountId: params.accountId,
  });
  const setting = rows.find((item) => !item.deletedAt && item.key === key);
  return parseFinalSprintManualValue(setting?.value);
}

export async function setFinalSprintManualEnabledUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly enabled: boolean;
}): Promise<boolean> {
  const key = buildFinalSprintSettingKey(params.examProfileId);
  const nowIso = params.clock.nowIso();
  const rows = await params.storage.list<AppSettingRecord>('app_settings', {
    accountId: params.accountId,
  });
  const existing = rows.find((item) => !item.deletedAt && item.key === key);
  const record: AppSettingRecord = {
    id: existing?.id ?? params.idGenerator.generate(),
    accountId: params.accountId,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    key,
    value: params.enabled ? 'true' : 'false',
  };
  await params.storage.put('app_settings', record);
  return params.enabled;
}
