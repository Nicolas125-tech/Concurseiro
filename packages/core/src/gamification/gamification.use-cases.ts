import type { ErrorEntry } from '../error-notebook/error-notebook.types';
import type { Flashcard } from '../flashcards/flashcards.types';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import type { QuestionAttempt } from '../study-engine/question-session.types';
import { getTodayCivilDate, isValidCivilDate } from '../study-plan/study-plan.types';
import type { Subject } from '../syllabus/syllabus.types';
import {
  DAILY_QUESTIONS_GOAL_RANGE,
  DEFAULT_GAMIFICATION_PREFS,
  GAMIFICATION_PREFS_SETTING_KEY,
  WEEKLY_HOURS_GOAL_RANGE,
  WEEKLY_SHIELD_LIMIT_RANGE,
  XP_SOURCE_MAX_AMOUNTS,
  isXpSource,
  sanitizeGamificationPrefs,
  type GamificationPrefs,
  type GamificationSnapshot,
  type XpEvent,
  type XpSource,
} from './gamification.types';
import { computeSubjectMasteryBadges } from './mastery-badges';
import { evaluateMissions } from './missions';
import { evaluateDailyStreak } from './streak-shields';
import { calculateLevelFromXp, isValidXpAmount } from './xp-levels';

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export type GamificationValidationResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string };

async function readAppSettingRecord(
  storage: StoragePort,
  accountId: AccountId,
  key: string,
): Promise<AppSettingRecord | null> {
  const rows = await storage.list<AppSettingRecord>('app_settings', { accountId });
  return rows.find((item) => !item.deletedAt && item.key === key) ?? null;
}

function validateStrictPrefsCore(raw: unknown): GamificationValidationResult<GamificationPrefs> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Revise os valores informados antes de salvar.' };
  }
  const obj = raw as Record<string, unknown>;
  const { weeklyShieldLimit, dailyQuestionsGoal, weeklyHoursGoal } = obj;
  if (
    typeof weeklyShieldLimit !== 'number' ||
    !Number.isInteger(weeklyShieldLimit) ||
    weeklyShieldLimit < WEEKLY_SHIELD_LIMIT_RANGE.min ||
    weeklyShieldLimit > WEEKLY_SHIELD_LIMIT_RANGE.max
  ) {
    return {
      ok: false,
      error: `Escudos semanais deve ser um número inteiro entre ${WEEKLY_SHIELD_LIMIT_RANGE.min} e ${WEEKLY_SHIELD_LIMIT_RANGE.max}.`,
    };
  }
  if (
    typeof dailyQuestionsGoal !== 'number' ||
    !Number.isInteger(dailyQuestionsGoal) ||
    dailyQuestionsGoal < DAILY_QUESTIONS_GOAL_RANGE.min ||
    dailyQuestionsGoal > DAILY_QUESTIONS_GOAL_RANGE.max
  ) {
    return {
      ok: false,
      error: `Meta diária de questões deve ser um inteiro entre ${DAILY_QUESTIONS_GOAL_RANGE.min} e ${DAILY_QUESTIONS_GOAL_RANGE.max}.`,
    };
  }
  if (
    typeof weeklyHoursGoal !== 'number' ||
    !Number.isInteger(weeklyHoursGoal) ||
    weeklyHoursGoal < WEEKLY_HOURS_GOAL_RANGE.min ||
    weeklyHoursGoal > WEEKLY_HOURS_GOAL_RANGE.max
  ) {
    return {
      ok: false,
      error: `Meta semanal de horas deve ser um inteiro entre ${WEEKLY_HOURS_GOAL_RANGE.min} e ${WEEKLY_HOURS_GOAL_RANGE.max}.`,
    };
  }
  return {
    ok: true,
    data: {
      weeklyShieldLimit,
      dailyQuestionsGoal,
      weeklyHoursGoal,
    },
  };
}

function normalizeLegacyOrValidateXpEvent(
  raw: EntityRecord,
  accountId: AccountId,
  validator?: (candidate: unknown) => GamificationValidationResult<XpEvent>,
): XpEvent | null {
  if (!raw || typeof raw !== 'object' || raw.accountId !== accountId || raw.deletedAt) {
    return null;
  }

  const record = raw as unknown as Record<string, unknown>;
  const hasStructuredFields =
    'source' in record || 'amount' in record || 'civilDate' in record;

  if (hasStructuredFields) {
    if (validator) {
      const checked = validator(record);
      return checked.ok ? checked.data : null;
    }
    if (
      !isXpSource(record.source) ||
      !isValidXpAmount(record.source, record.amount) ||
      typeof record.civilDate !== 'string' ||
      !isValidCivilDate(record.civilDate) ||
      typeof record.idempotencyKey !== 'string' ||
      record.idempotencyKey.trim().length === 0
    ) {
      return null;
    }
    return record as unknown as XpEvent;
  }

  // Compatibilidade segura com registros legados { points, reason } de quick-log / backup C-08.
  const points = record.points;
  const createdAt = record.createdAt;
  const idempotencyKey = record.idempotencyKey;
  if (
    typeof points === 'number' &&
    Number.isFinite(points) &&
    Number.isInteger(points) &&
    points > 0 &&
    typeof createdAt === 'string' &&
    createdAt.length >= 10 &&
    isValidCivilDate(createdAt.slice(0, 10)) &&
    typeof idempotencyKey === 'string' &&
    idempotencyKey.trim().length > 0
  ) {
    const safeAmount = Math.min(XP_SOURCE_MAX_AMOUNTS.quick_log, points);
    return {
      id: raw.id,
      accountId: raw.accountId,
      createdAt,
      updatedAt: raw.updatedAt,
      deletedAt: raw.deletedAt ?? null,
      revision: raw.revision,
      source: 'quick_log',
      amount: safeAmount,
      civilDate: createdAt.slice(0, 10),
      idempotencyKey,
      points: safeAmount,
      reason: typeof record.reason === 'string' ? record.reason : 'quick_log',
    };
  }

  return null;
}

export interface GrantXpUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly source: XpSource;
  readonly amount: number;
  readonly idempotencyKey: string;
  readonly civilDate?: string;
  readonly referenceId?: EntityId;
}

export type GrantXpUseCaseResult =
  | { readonly ok: true; readonly event: XpEvent; readonly duplicated: boolean }
  | { readonly ok: false; readonly error: string };

export async function grantXpUseCase(
  input: GrantXpUseCaseInput,
): Promise<GrantXpUseCaseResult> {
  const accountId = input.accountId.trim();
  if (!accountId) {
    return { ok: false, error: 'Conta inválida para registrar XP.' };
  }
  if (!isXpSource(input.source)) {
    return { ok: false, error: 'Fonte de XP inválida.' };
  }
  if (!isValidXpAmount(input.source, input.amount)) {
    return {
      ok: false,
      error: `Quantidade de XP inválida para "${input.source}" (máximo: ${XP_SOURCE_MAX_AMOUNTS[input.source]}).`,
    };
  }
  const cleanKey = input.idempotencyKey.trim();
  if (!cleanKey || cleanKey.length > 200) {
    return { ok: false, error: 'Chave de idempotência inválida.' };
  }
  const civilDate = input.civilDate ?? getTodayCivilDate(input.clock);
  if (!isValidCivilDate(civilDate)) {
    return { ok: false, error: 'Data civil inválida para o evento de XP.' };
  }

  const nowIso = input.clock.nowIso();
  const cleanRef = input.referenceId?.trim();
  const draft: XpEvent = {
    id: input.idGenerator.generate(),
    accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    source: input.source,
    amount: input.amount,
    civilDate,
    ...(cleanRef ? { referenceId: cleanRef } : {}),
    idempotencyKey: cleanKey,
    points: input.amount,
    reason: input.source,
  };

  const saved = await input.storage.put('xp_events', draft);
  return {
    ok: true,
    event: saved,
    duplicated: saved.id !== draft.id,
  };
}

export async function getGamificationPrefsUseCase(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly validator?: (raw: unknown) => GamificationValidationResult<GamificationPrefs>;
}): Promise<GamificationPrefs> {
  const setting = await readAppSettingRecord(
    params.storage,
    params.accountId,
    GAMIFICATION_PREFS_SETTING_KEY,
  );
  if (!setting) {
    return { ...DEFAULT_GAMIFICATION_PREFS };
  }
  try {
    const decoded: unknown = JSON.parse(setting.value);
    if (params.validator) {
      const checked = params.validator(decoded);
      if (checked.ok) {
        return checked.data;
      }
      return sanitizeGamificationPrefs(decoded);
    }
    return sanitizeGamificationPrefs(decoded);
  } catch {
    return { ...DEFAULT_GAMIFICATION_PREFS };
  }
}

export async function saveGamificationPrefsUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly prefs: unknown;
  readonly validator?: (raw: unknown) => GamificationValidationResult<GamificationPrefs>;
}): Promise<
  | { readonly ok: true; readonly prefs: GamificationPrefs }
  | { readonly ok: false; readonly error: string }
> {
  const check = params.validator
    ? params.validator(params.prefs)
    : validateStrictPrefsCore(params.prefs);
  if (!check.ok) {
    return check;
  }

  const existing = await readAppSettingRecord(
    params.storage,
    params.accountId,
    GAMIFICATION_PREFS_SETTING_KEY,
  );
  const nowIso = params.clock.nowIso();
  const record: AppSettingRecord = {
    id: existing?.id ?? params.idGenerator.generate(),
    accountId: params.accountId,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    key: GAMIFICATION_PREFS_SETTING_KEY,
    value: JSON.stringify(check.data),
  };
  await params.storage.put('app_settings', record);
  return { ok: true, prefs: check.data };
}

export interface GetGamificationSnapshotUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly validateXpEvent?: (raw: unknown) => GamificationValidationResult<XpEvent>;
  readonly validatePrefs?: (raw: unknown) => GamificationValidationResult<GamificationPrefs>;
}

export async function getGamificationSnapshotUseCase(
  input: GetGamificationSnapshotUseCaseInput,
): Promise<GamificationSnapshot> {
  const { storage, clock, accountId } = input;
  const civilDate = getTodayCivilDate(clock);

  const [
    rawXpEvents,
    sessionLogs,
    questionAttempts,
    errorEntries,
    flashcards,
    subjects,
    prefs,
  ] = await Promise.all([
    storage.list<EntityRecord>('xp_events', { accountId }),
    storage.list<BackupSessionLogRecord>('session_logs', { accountId }),
    storage.list<QuestionAttempt>('question_attempts', { accountId }),
    storage.list<ErrorEntry>('error_entries', { accountId }),
    storage.list<Flashcard>('flashcards', { accountId }),
    storage.list<Subject>('subjects', { accountId }),
    getGamificationPrefsUseCase({
      storage,
      accountId,
      ...(input.validatePrefs ? { validator: input.validatePrefs } : {}),
    }),
  ]);

  const validXpEvents: XpEvent[] = [];
  let corruptedEventsCount = 0;
  let totalXp = 0;
  let todayXp = 0;
  const activeDates = new Set<string>();

  for (const raw of rawXpEvents) {
    if (raw && typeof raw === 'object' && raw.deletedAt) {
      continue;
    }
    const event = normalizeLegacyOrValidateXpEvent(raw, accountId, input.validateXpEvent);
    if (!event) {
      corruptedEventsCount += 1;
      continue;
    }
    validXpEvents.push(event);
    totalXp += event.amount;
    if (event.civilDate === civilDate) {
      todayXp += event.amount;
    }
    activeDates.add(event.civilDate);
  }

  for (const log of sessionLogs) {
    if (log.deletedAt || log.accountId !== accountId) {
      continue;
    }
    if (log.mode === 'free_work' || log.focusCategory === 'work') {
      continue;
    }
    const date = typeof log.startedAt === 'string' ? log.startedAt.slice(0, 10) : '';
    if (isValidCivilDate(date)) {
      activeDates.add(date);
    }
  }

  for (const attempt of questionAttempts) {
    if (attempt.deletedAt || attempt.accountId !== accountId) {
      continue;
    }
    const date = typeof attempt.createdAt === 'string' ? attempt.createdAt.slice(0, 10) : '';
    if (isValidCivilDate(date)) {
      activeDates.add(date);
    }
  }

  for (const entry of errorEntries) {
    if (entry.deletedAt || entry.accountId !== accountId || !entry.lastReviewedAt) {
      continue;
    }
    const date = entry.lastReviewedAt.slice(0, 10);
    if (isValidCivilDate(date)) {
      activeDates.add(date);
    }
  }

  for (const card of flashcards) {
    if (card.deletedAt || card.accountId !== accountId || !card.sm2?.lastReviewedAt) {
      continue;
    }
    const date = card.sm2.lastReviewedAt.slice(0, 10);
    if (isValidCivilDate(date)) {
      activeDates.add(date);
    }
  }

  const level = calculateLevelFromXp(totalXp);
  const streak = evaluateDailyStreak({
    activeDates,
    todayCivilDate: civilDate,
    weeklyShieldLimit: prefs.weeklyShieldLimit,
  });
  const missions = evaluateMissions({
    accountId,
    todayCivilDate: civilDate,
    prefs,
    sessionLogs,
    questionAttempts,
    errorEntries,
    flashcards,
    xpEvents: validXpEvents,
  });
  const badges = computeSubjectMasteryBadges({
    accountId,
    subjects,
    questionAttempts,
    sessionLogs,
  });

  const recentXpEvents = [...validXpEvents]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .slice(0, 10);

  return {
    accountId,
    civilDate,
    level,
    streak,
    missions,
    badges,
    prefs,
    recentXpEvents,
    totalEventsCount: validXpEvents.length,
    todayXp,
    corruptedEventsCount,
  };
}

export async function claimMissionBonusUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly missionId: string;
  readonly validateXpEvent?: (raw: unknown) => GamificationValidationResult<XpEvent>;
  readonly validatePrefs?: (raw: unknown) => GamificationValidationResult<GamificationPrefs>;
}): Promise<
  | { readonly ok: true; readonly event: XpEvent; readonly alreadyClaimed: boolean }
  | { readonly ok: false; readonly error: string }
> {
  const snapshot = await getGamificationSnapshotUseCase({
    storage: params.storage,
    clock: params.clock,
    accountId: params.accountId,
    ...(params.validateXpEvent ? { validateXpEvent: params.validateXpEvent } : {}),
    ...(params.validatePrefs ? { validatePrefs: params.validatePrefs } : {}),
  });

  const mission = snapshot.missions.find((item) => item.id === params.missionId);
  if (!mission) {
    return { ok: false, error: 'Meta não encontrada.' };
  }
  if (!mission.completed) {
    return { ok: false, error: 'Conclua esta meta antes de resgatar o bônus.' };
  }

  const granted = await grantXpUseCase({
    storage: params.storage,
    clock: params.clock,
    idGenerator: params.idGenerator,
    accountId: params.accountId,
    source: 'mission_bonus',
    amount: mission.rewardXp,
    civilDate: snapshot.civilDate,
    referenceId: mission.id,
    idempotencyKey: mission.idempotencyKey,
  });

  if (!granted.ok) {
    return granted;
  }

  return {
    ok: true,
    event: granted.event,
    alreadyClaimed: granted.duplicated,
  };
}
