import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { BackupXpEventRecord } from '../settings/local-settings.types';
import { getTodayCivilDate, isValidCivilDate, type StudyBlock } from '../study-plan/study-plan.types';
import { getTodayStudyBlocksUseCase } from '../study-plan/study-plan.use-cases';
import { buildDayClosingSummary, resolveDailyTrailState } from './daily-trail-engine';
import {
  ZERO_DAILY_LESSON_PORT,
  ZERO_DUE_REVIEWS_PORT,
  type DailyLessonSummaryPort,
  type DueReviewsSummaryPort,
} from './daily-trail.ports';
import {
  DAILY_TRAIL_STEP_KEYS,
  buildDailyTrailSettingKey,
  isDailyTrailStepKey,
  type DailyTrailState,
  type DailyTrailStepKey,
  type DayClosingSummary,
  type SessionLogLike,
} from './daily-trail.types';

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export type DailyTrailValidatorFn = (
  raw: unknown,
) => { readonly ok: true; readonly data: DailyTrailState } | { readonly ok: false };

const REVIEWS_READ_ERROR_MESSAGE =
  'Não foi possível verificar suas revisões vencidas agora. Você pode seguir pelas próximas etapas normalmente.';

function validateBasicTrailState(raw: unknown): raw is DailyTrailState {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const candidate = raw as Partial<DailyTrailState>;
  if (
    typeof candidate.accountId !== 'string' ||
    typeof candidate.examProfileId !== 'string' ||
    typeof candidate.civilDate !== 'string' ||
    !isValidCivilDate(candidate.civilDate) ||
    !isDailyTrailStepKey(candidate.currentStepKey) ||
    !Array.isArray(candidate.steps) ||
    candidate.steps.length !== DAILY_TRAIL_STEP_KEYS.length
  ) {
    return false;
  }
  return candidate.steps.every((step) => {
    if (!step || typeof step !== 'object') return false;
    return (
      isDailyTrailStepKey(step.key) &&
      (step.status === 'pending' || step.status === 'current' || step.status === 'completed')
    );
  });
}

async function readPersistedTrailState(params: {
  readonly storage: StoragePort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly civilDate: string;
  readonly validateState?: DailyTrailValidatorFn;
}): Promise<{
  readonly setting: AppSettingRecord | null;
  readonly state: DailyTrailState | null;
  readonly recoveredFromCorruption: boolean;
}> {
  const key = buildDailyTrailSettingKey(params.examProfileId, params.civilDate);
  const settings = await params.storage.list<AppSettingRecord>('app_settings', {
    accountId: params.accountId,
  });
  const setting = settings.find((item) => !item.deletedAt && item.key === key) ?? null;
  if (!setting) {
    return { setting: null, state: null, recoveredFromCorruption: false };
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(setting.value);
  } catch {
    return { setting, state: null, recoveredFromCorruption: true };
  }

  const parsed = params.validateState
    ? params.validateState(decoded)
    : validateBasicTrailState(decoded)
      ? ({ ok: true, data: decoded } as const)
      : ({ ok: false } as const);

  if (!parsed.ok) {
    return { setting, state: null, recoveredFromCorruption: true };
  }

  if (
    parsed.data.accountId !== params.accountId ||
    parsed.data.examProfileId !== params.examProfileId ||
    parsed.data.civilDate !== params.civilDate
  ) {
    return { setting, state: null, recoveredFromCorruption: true };
  }

  return { setting, state: parsed.data, recoveredFromCorruption: false };
}

function extractExplicitCompletedStepKeys(state: DailyTrailState | null): DailyTrailStepKey[] {
  if (!state) return [];
  return state.steps
    .filter((step) => step.status === 'completed' && !step.autoCompletedReason)
    .map((step) => step.key);
}

async function persistTrailState(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly existingSetting: AppSettingRecord | null;
  readonly state: DailyTrailState;
}): Promise<DailyTrailState> {
  const nowIso = params.clock.nowIso();
  const key = buildDailyTrailSettingKey(params.state.examProfileId, params.state.civilDate);
  const record: AppSettingRecord = {
    id: params.existingSetting?.id ?? params.idGenerator.generate(),
    accountId: params.state.accountId,
    createdAt: params.existingSetting?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (params.existingSetting?.revision ?? 0) + 1,
    key,
    value: JSON.stringify(params.state),
  };
  await params.storage.put('app_settings', record);
  return params.state;
}

export interface GetDailyTrailUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly dueReviewsPort?: DueReviewsSummaryPort;
  readonly dailyLessonPort?: DailyLessonSummaryPort;
  readonly validateState?: DailyTrailValidatorFn;
}

export interface GetDailyTrailUseCaseResult {
  readonly state: DailyTrailState;
  readonly todayBlocks: readonly StudyBlock[];
  readonly reviewsReadFailed: boolean;
  readonly reviewsError?: string;
  readonly recoveredFromCorruption: boolean;
}

export async function getDailyTrailUseCase(
  input: GetDailyTrailUseCaseInput,
): Promise<GetDailyTrailUseCaseResult> {
  const civilDate = getTodayCivilDate(input.clock);
  const portInput = {
    accountId: input.accountId,
    examProfileId: input.examProfileId,
    civilDate,
  };

  const dueReviewsPort = input.dueReviewsPort ?? ZERO_DUE_REVIEWS_PORT;
  const dailyLessonPort = input.dailyLessonPort ?? ZERO_DAILY_LESSON_PORT;

  const [persisted, todayBlocks, reviewsOutcome, lessonCount] = await Promise.all([
    readPersistedTrailState({
      storage: input.storage,
      accountId: input.accountId,
      examProfileId: input.examProfileId,
      civilDate,
      ...(input.validateState ? { validateState: input.validateState } : {}),
    }),
    getTodayStudyBlocksUseCase(
      input.storage,
      input.accountId,
      input.examProfileId,
      civilDate,
    ),
    dueReviewsPort
      .getDueCount(portInput)
      .then((count) => ({ ok: true as const, count }))
      .catch(() => ({ ok: false as const })),
    dailyLessonPort.getPendingCount(portInput).catch(() => 0),
  ]);

  const reviewsReadFailed = !reviewsOutcome.ok;
  const dueReviewsCount = reviewsOutcome.ok ? reviewsOutcome.count : 0;
  const completedStepKeys = extractExplicitCompletedStepKeys(persisted.state);

  const state = resolveDailyTrailState({
    accountId: input.accountId,
    examProfileId: input.examProfileId,
    civilDate,
    dueReviewsCount,
    lessonPendingCount: lessonCount,
    questionsPendingCount: todayBlocks.length,
    completedStepKeys,
    ...(persisted.state?.completedAt ? { completedAt: persisted.state.completedAt } : {}),
    reviewsReadFailed,
  });

  return {
    state,
    todayBlocks,
    reviewsReadFailed,
    ...(reviewsReadFailed ? { reviewsError: REVIEWS_READ_ERROR_MESSAGE } : {}),
    recoveredFromCorruption: persisted.recoveredFromCorruption,
  };
}

export interface MarkTrailStepUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly stepKey: DailyTrailStepKey;
  readonly completed?: boolean;
  readonly dueReviewsCount?: number;
  readonly lessonPendingCount?: number;
  readonly questionsPendingCount?: number;
  readonly reviewsReadFailed?: boolean;
  readonly validateState?: DailyTrailValidatorFn;
}

export async function markTrailStepUseCase(
  input: MarkTrailStepUseCaseInput,
): Promise<DailyTrailState> {
  const civilDate = getTodayCivilDate(input.clock);
  const completed = input.completed ?? true;
  const persisted = await readPersistedTrailState({
    storage: input.storage,
    accountId: input.accountId,
    examProfileId: input.examProfileId,
    civilDate,
    ...(input.validateState ? { validateState: input.validateState } : {}),
  });

  const doneSet = new Set<DailyTrailStepKey>(extractExplicitCompletedStepKeys(persisted.state));
  if (completed) {
    doneSet.add(input.stepKey);
  } else {
    doneSet.delete(input.stepKey);
  }

  const nextCompletedAt =
    completed && input.stepKey === 'close_day'
      ? input.clock.nowIso()
      : !completed
        ? undefined
        : persisted.state?.completedAt;

  const nextState = resolveDailyTrailState({
    accountId: input.accountId,
    examProfileId: input.examProfileId,
    civilDate,
    dueReviewsCount: input.dueReviewsCount ?? 0,
    lessonPendingCount: input.lessonPendingCount ?? 0,
    questionsPendingCount: input.questionsPendingCount ?? 0,
    completedStepKeys: Array.from(doneSet),
    ...(nextCompletedAt ? { completedAt: nextCompletedAt } : {}),
    reviewsReadFailed: input.reviewsReadFailed ?? false,
  });

  return persistTrailState({
    storage: input.storage,
    clock: input.clock,
    idGenerator: input.idGenerator,
    existingSetting: persisted.setting,
    state: nextState,
  });
}

export interface GetDayClosingSummaryUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
}

export async function getDayClosingSummaryUseCase(
  input: GetDayClosingSummaryUseCaseInput,
): Promise<DayClosingSummary> {
  const civilDate = getTodayCivilDate(input.clock);
  const [sessionLogs, xpEvents] = await Promise.all([
    input.storage.list<SessionLogLike>('session_logs', { accountId: input.accountId }),
    input.storage.list<BackupXpEventRecord>('xp_events', { accountId: input.accountId }),
  ]);

  return buildDayClosingSummary({
    accountId: input.accountId,
    civilDate,
    sessionLogs,
    xpEvents,
  });
}

export interface CompleteDayUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly validateState?: DailyTrailValidatorFn;
}

export async function completeDayUseCase(
  input: CompleteDayUseCaseInput,
): Promise<{ readonly state: DailyTrailState; readonly summary: DayClosingSummary }> {
  const civilDate = getTodayCivilDate(input.clock);
  const nowIso = input.clock.nowIso();

  const [persisted, summary] = await Promise.all([
    readPersistedTrailState({
      storage: input.storage,
      accountId: input.accountId,
      examProfileId: input.examProfileId,
      civilDate,
      ...(input.validateState ? { validateState: input.validateState } : {}),
    }),
    getDayClosingSummaryUseCase({
      storage: input.storage,
      clock: input.clock,
      accountId: input.accountId,
    }),
  ]);

  const completedState = resolveDailyTrailState({
    accountId: input.accountId,
    examProfileId: input.examProfileId,
    civilDate,
    dueReviewsCount: 0,
    completedStepKeys: DAILY_TRAIL_STEP_KEYS,
    completedAt: nowIso,
  });

  await persistTrailState({
    storage: input.storage,
    clock: input.clock,
    idGenerator: input.idGenerator,
    existingSetting: persisted.setting,
    state: completedState,
  });

  return { state: completedState, summary };
}
