import { STUDY_ROUTINE_SETTING_KEY, type StudyRoutineSetting } from '../onboarding/onboarding.schema';
import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import { countCompletedMilestones } from '../syllabus/progress';
import type { ExamTopicLink, Subject, Topic } from '../syllabus/syllabus.types';
import {
  applyAiPlanOrder,
  computeWeeklyPlanSummary,
  generateWeeklyPlan,
  type PlanTopicCandidate,
} from './generate-weekly-plan';
import { completeStudyBlock, postponeStudyBlock, reopenStudyBlock } from './reschedule-block';
import {
  STUDY_PLAN_DEFAULT_DAILY_MINUTES,
  STUDY_PLAN_DEFAULT_STUDY_DAYS,
  STUDY_PLAN_MAX_IMPORT_ROWS,
  STUDY_PLAN_MAX_MINUTES,
  STUDY_PLAN_MAX_NOTES_LENGTH,
  STUDY_PLAN_MIN_MINUTES,
  addDaysToCivilDate,
  hasCsvFormulaPrefix,
  isValidCivilDate,
  sanitizeBlockTitle,
  stripWeekdayLabels,
  type StudyBlock,
  type StudyBlockSource,
  type StudyBlockWeight,
  type WeeklyPlanSummary,
} from './study-plan.types';

interface AppSettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

async function readStudyRoutine(
  storage: StoragePort,
  accountId: AccountId,
): Promise<{ readonly dailyMinutes: number; readonly studyDays: readonly number[] }> {
  const settings = await storage.list<AppSettingRecord>('app_settings', { accountId });
  const raw = settings.find((item) => item.key === STUDY_ROUTINE_SETTING_KEY)?.value;
  if (!raw) {
    return {
      dailyMinutes: STUDY_PLAN_DEFAULT_DAILY_MINUTES,
      studyDays: STUDY_PLAN_DEFAULT_STUDY_DAYS,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StudyRoutineSetting>;
    const dailyMinutes =
      typeof parsed.dailyMinutes === 'number' &&
      Number.isInteger(parsed.dailyMinutes) &&
      parsed.dailyMinutes >= STUDY_PLAN_MIN_MINUTES
        ? parsed.dailyMinutes
        : STUDY_PLAN_DEFAULT_DAILY_MINUTES;
    const studyDays = Array.isArray(parsed.studyDays)
      ? parsed.studyDays.filter(
          (item): item is number => typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 6,
        )
      : [...STUDY_PLAN_DEFAULT_STUDY_DAYS];
    return {
      dailyMinutes,
      studyDays: studyDays.length > 0 ? studyDays : STUDY_PLAN_DEFAULT_STUDY_DAYS,
    };
  } catch {
    return {
      dailyMinutes: STUDY_PLAN_DEFAULT_DAILY_MINUTES,
      studyDays: STUDY_PLAN_DEFAULT_STUDY_DAYS,
    };
  }
}

function sortStudyBlocks(blocks: readonly StudyBlock[]): StudyBlock[] {
  return [...blocks].sort(
    (a, b) =>
      a.plannedDate.localeCompare(b.plannedDate) ||
      a.orderIndex - b.orderIndex ||
      a.id.localeCompare(b.id),
  );
}

export function selectTodayStudyBlocks(
  blocks: readonly StudyBlock[],
  accountId: AccountId,
  examProfileId: EntityId,
  todayIso: string,
): readonly StudyBlock[] {
  const todayDate = todayIso.trim().slice(0, 10);
  if (!isValidCivilDate(todayDate)) {
    return [];
  }
  return sortStudyBlocks(
    blocks.filter(
      (block) =>
        !block.deletedAt &&
        block.accountId === accountId &&
        block.examProfileId === examProfileId &&
        block.plannedDate === todayDate &&
        block.status === 'pending',
    ),
  ).map((block) => ({
    ...block,
    title: stripWeekdayLabels(block.title) || block.title,
  }));
}

export async function getTodayStudyBlocksUseCase(
  storage: StoragePort,
  accountId: AccountId,
  examProfileId: EntityId,
  todayIso: string,
): Promise<readonly StudyBlock[]> {
  const allBlocks = await storage.list<StudyBlock>('study_blocks', { accountId });
  return selectTodayStudyBlocks(allBlocks, accountId, examProfileId, todayIso);
}

export async function listStudyBlocksForWeekUseCase(
  storage: StoragePort,
  accountId: AccountId,
  examProfileId: EntityId,
  weekStartDate: string,
): Promise<readonly StudyBlock[]> {
  if (!isValidCivilDate(weekStartDate)) {
    return [];
  }
  const weekEndDate = addDaysToCivilDate(weekStartDate, 6);
  const rows = await storage.list<StudyBlock>('study_blocks', { accountId });
  return sortStudyBlocks(
    rows.filter(
      (block) =>
        !block.deletedAt &&
        block.examProfileId === examProfileId &&
        block.plannedDate >= weekStartDate &&
        block.plannedDate <= weekEndDate,
    ),
  );
}

export interface GenerateWeeklyPlanUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly weekStartDate: string;
  readonly dailyMinutes?: number;
  readonly studyDays?: readonly number[];
  readonly replacePendingAutoBlocks?: boolean;
  readonly aiRefinement?: {
    readonly orderedBlockIds?: readonly string[];
    readonly notesById?: Readonly<Record<string, string>>;
  };
}

export type GenerateWeeklyPlanUseCaseResult =
  | {
      readonly ok: true;
      readonly blocks: readonly StudyBlock[];
      readonly replacedCount: number;
      readonly summary: WeeklyPlanSummary;
    }
  | { readonly ok: false; readonly error: string };

export async function generateWeeklyPlanUseCase(
  input: GenerateWeeklyPlanUseCaseInput,
): Promise<GenerateWeeklyPlanUseCaseResult> {
  const { storage, clock, idGenerator, accountId, examProfileId, weekStartDate } = input;
  const nowIso = clock.nowIso();

  const [routine, subjects, topics, links, existingWeekBlocks] = await Promise.all([
    readStudyRoutine(storage, accountId),
    storage.list<Subject>('subjects', { accountId }),
    storage.list<Topic>('topics', { accountId }),
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
    listStudyBlocksForWeekUseCase(storage, accountId, examProfileId, weekStartDate),
  ]);

  const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
  const topicById = new Map(topics.map((topic) => [topic.id, topic]));
  const examLinks = links.filter((link) => link.examProfileId === examProfileId && !link.deletedAt);

  const candidates: PlanTopicCandidate[] = [];
  for (const link of examLinks) {
    const subject = subjectById.get(link.subjectId);
    const topic = topicById.get(link.topicId);
    if (!subject || !topic) continue;
    candidates.push({
      subjectId: subject.id,
      subjectName: subject.name,
      topicId: topic.id,
      topicName: topic.name,
      weight: link.weight,
      completedMilestones: countCompletedMilestones(link.milestones),
    });
  }

  const generated = generateWeeklyPlan({
    accountId,
    examProfileId,
    weekStartDate,
    dailyMinutes: input.dailyMinutes ?? routine.dailyMinutes,
    studyDays: input.studyDays ?? routine.studyDays,
    candidates,
    nowIso,
    idGenerator,
  });

  if (!generated.ok) {
    return generated;
  }

  const blocksToPersist =
    input.aiRefinement?.orderedBlockIds && input.aiRefinement.orderedBlockIds.length > 0
      ? applyAiPlanOrder(
          generated.blocks,
          input.aiRefinement.orderedBlockIds,
          input.aiRefinement.notesById,
        )
      : generated.blocks;

  let replacedCount = 0;
  const keptBlocks: StudyBlock[] = [];
  const shouldReplace = input.replacePendingAutoBlocks ?? true;

  for (const block of existingWeekBlocks) {
    if (
      shouldReplace &&
      block.status === 'pending' &&
      (block.source === 'generated_auto' || block.source === 'generated_ai')
    ) {
      await storage.softDelete('study_blocks', accountId, block.id, nowIso);
      replacedCount += 1;
    } else {
      keptBlocks.push(block);
    }
  }

  const savedBlocks = await storage.putMany('study_blocks', blocksToPersist);
  const finalWeekBlocks = sortStudyBlocks([...keptBlocks, ...savedBlocks]);

  return {
    ok: true,
    blocks: savedBlocks,
    replacedCount,
    summary: computeWeeklyPlanSummary(finalWeekBlocks, weekStartDate),
  };
}

export interface ImportPlanBlockDraft {
  readonly plannedDate: string;
  readonly subjectId: EntityId;
  readonly topicId?: EntityId;
  readonly title: string;
  readonly plannedMinutes: number;
  readonly weight: StudyBlockWeight;
  readonly notes?: string;
}

export interface ImportPlanBlocksUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly rows: readonly ImportPlanBlockDraft[];
}

export type ImportPlanBlocksUseCaseResult =
  | { readonly ok: true; readonly blocks: readonly StudyBlock[] }
  | { readonly ok: false; readonly error: string };

export async function importPlanBlocksUseCase(
  input: ImportPlanBlocksUseCaseInput,
): Promise<ImportPlanBlocksUseCaseResult> {
  if (input.rows.length === 0) {
    return { ok: false, error: 'Adicione ao menos uma linha válida antes de importar.' };
  }
  if (input.rows.length > STUDY_PLAN_MAX_IMPORT_ROWS) {
    return {
      ok: false,
      error: `Limite máximo de ${STUDY_PLAN_MAX_IMPORT_ROWS} blocos por importação.`,
    };
  }

  const nowIso = input.clock.nowIso();
  const existing = await input.storage.list<StudyBlock>('study_blocks', {
    accountId: input.accountId,
  });
  const nextOrderByDate = new Map<string, number>();
  for (const block of existing) {
    if (block.examProfileId !== input.examProfileId || block.deletedAt) continue;
    nextOrderByDate.set(
      block.plannedDate,
      Math.max(nextOrderByDate.get(block.plannedDate) ?? 0, block.orderIndex + 1),
    );
  }

  const records: StudyBlock[] = [];
  for (let i = 0; i < input.rows.length; i += 1) {
    const row = input.rows[i]!;
    if (!isValidCivilDate(row.plannedDate)) {
      return { ok: false, error: `Linha ${i + 1}: data inválida (${row.plannedDate}).` };
    }
    if (!row.subjectId.trim()) {
      return { ok: false, error: `Linha ${i + 1}: selecione uma matéria.` };
    }
    if (
      !Number.isInteger(row.plannedMinutes) ||
      row.plannedMinutes < STUDY_PLAN_MIN_MINUTES ||
      row.plannedMinutes > STUDY_PLAN_MAX_MINUTES
    ) {
      return {
        ok: false,
        error: `Linha ${i + 1}: duração deve estar entre ${STUDY_PLAN_MIN_MINUTES} e ${STUDY_PLAN_MAX_MINUTES} min.`,
      };
    }
    if (hasCsvFormulaPrefix(row.title.trim()) || (row.notes && hasCsvFormulaPrefix(row.notes.trim()))) {
      return {
        ok: false,
        error: `Linha ${i + 1}: remova prefixos de fórmula (=, +, -, @) antes de importar.`,
      };
    }
    const cleanTitle = sanitizeBlockTitle(row.title);
    if (!cleanTitle) {
      return { ok: false, error: `Linha ${i + 1}: informe um título para o bloco.` };
    }

    const orderIndex = nextOrderByDate.get(row.plannedDate) ?? 0;
    nextOrderByDate.set(row.plannedDate, orderIndex + 1);
    const cleanNotes = row.notes?.trim().slice(0, STUDY_PLAN_MAX_NOTES_LENGTH);

    records.push({
      id: input.idGenerator.generate(),
      accountId: input.accountId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      examProfileId: input.examProfileId,
      subjectId: row.subjectId.trim(),
      ...(row.topicId?.trim() ? { topicId: row.topicId.trim() } : {}),
      title: cleanTitle,
      plannedDate: row.plannedDate,
      plannedMinutes: row.plannedMinutes,
      weight: row.weight,
      status: 'pending',
      source: 'imported',
      orderIndex,
      ...(cleanNotes ? { notes: cleanNotes } : {}),
    });
  }

  const saved = await input.storage.putMany('study_blocks', records);
  return { ok: true, blocks: saved };
}

export interface SaveManualStudyBlockInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly blockId?: EntityId;
  readonly input: {
    readonly subjectId: EntityId;
    readonly topicId?: EntityId;
    readonly title: string;
    readonly plannedDate: string;
    readonly plannedMinutes: number;
    readonly weight: StudyBlockWeight;
    readonly notes?: string;
    readonly source?: StudyBlockSource;
  };
}

export async function saveManualStudyBlockUseCase(
  params: SaveManualStudyBlockInput,
): Promise<StudyBlock> {
  const { storage, clock, idGenerator, accountId, examProfileId, blockId, input } = params;
  const nowIso = clock.nowIso();

  if (!isValidCivilDate(input.plannedDate)) {
    throw new Error('Informe uma data válida no formato AAAA-MM-DD.');
  }
  if (!input.subjectId.trim()) {
    throw new Error('Selecione uma matéria para o bloco.');
  }
  if (
    !Number.isInteger(input.plannedMinutes) ||
    input.plannedMinutes < STUDY_PLAN_MIN_MINUTES ||
    input.plannedMinutes > STUDY_PLAN_MAX_MINUTES
  ) {
    throw new Error(
      `A duração do bloco deve estar entre ${STUDY_PLAN_MIN_MINUTES} e ${STUDY_PLAN_MAX_MINUTES} minutos.`,
    );
  }
  const cleanTitle = sanitizeBlockTitle(input.title);
  if (!cleanTitle) {
    throw new Error('Informe um título para o bloco de estudo.');
  }

  const existing = blockId
    ? await storage.getById<StudyBlock>('study_blocks', accountId, blockId)
    : null;
  if (existing && existing.examProfileId !== examProfileId) {
    throw new Error('Bloco não pertence ao concurso ativo.');
  }

  let orderIndex = existing?.orderIndex ?? 0;
  if (!existing || existing.plannedDate !== input.plannedDate) {
    const allBlocks = await storage.list<StudyBlock>('study_blocks', { accountId });
    const sameDay = allBlocks.filter(
      (item) =>
        !item.deletedAt &&
        item.examProfileId === examProfileId &&
        item.plannedDate === input.plannedDate &&
        item.id !== existing?.id,
    );
    orderIndex = sameDay.reduce((max, item) => Math.max(max, item.orderIndex + 1), 0);
  }

  const cleanNotes = input.notes?.trim().slice(0, STUDY_PLAN_MAX_NOTES_LENGTH);

  const record: StudyBlock = {
    id: existing?.id ?? idGenerator.generate(),
    accountId,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
    examProfileId,
    subjectId: input.subjectId.trim(),
    ...(input.topicId?.trim() ? { topicId: input.topicId.trim() } : {}),
    title: cleanTitle,
    plannedDate: input.plannedDate,
    plannedMinutes: input.plannedMinutes,
    weight: input.weight,
    status: existing?.status ?? 'pending',
    source: existing?.source ?? input.source ?? 'manual',
    orderIndex,
    ...(cleanNotes ? { notes: cleanNotes } : {}),
    ...(existing?.completedAt ? { completedAt: existing.completedAt } : {}),
    ...(existing?.postponedFromDate ? { postponedFromDate: existing.postponedFromDate } : {}),
  };

  return storage.put('study_blocks', record);
}

async function loadOwnedBlock(
  storage: StoragePort,
  accountId: AccountId,
  examProfileId: EntityId,
  blockId: EntityId,
): Promise<StudyBlock> {
  const existing = await storage.getById<StudyBlock>('study_blocks', accountId, blockId);
  if (!existing || existing.examProfileId !== examProfileId) {
    throw new Error('Bloco de estudo não encontrado para este concurso.');
  }
  return existing;
}

export async function completeStudyBlockUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly blockId: EntityId;
}): Promise<StudyBlock> {
  const existing = await loadOwnedBlock(
    params.storage,
    params.accountId,
    params.examProfileId,
    params.blockId,
  );
  return params.storage.put('study_blocks', completeStudyBlock(existing, params.clock.nowIso()));
}

export async function reopenStudyBlockUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly blockId: EntityId;
}): Promise<StudyBlock> {
  const existing = await loadOwnedBlock(
    params.storage,
    params.accountId,
    params.examProfileId,
    params.blockId,
  );
  return params.storage.put('study_blocks', reopenStudyBlock(existing, params.clock.nowIso()));
}

export async function postponeStudyBlockUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly blockId: EntityId;
  readonly studyDays?: readonly number[];
  readonly targetDate?: string;
  readonly mode?: 'move' | 'archive';
}): Promise<StudyBlock> {
  const existing = await loadOwnedBlock(
    params.storage,
    params.accountId,
    params.examProfileId,
    params.blockId,
  );
  const studyDays = params.studyDays ?? (await readStudyRoutine(params.storage, params.accountId)).studyDays;
  const updated = postponeStudyBlock(existing, {
    studyDays,
    ...(params.targetDate ? { targetDate: params.targetDate } : {}),
    ...(params.mode ? { mode: params.mode } : {}),
    nowIso: params.clock.nowIso(),
  });
  return params.storage.put('study_blocks', updated);
}

export async function deleteStudyBlockUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly blockId: EntityId;
}): Promise<void> {
  await loadOwnedBlock(params.storage, params.accountId, params.examProfileId, params.blockId);
  await params.storage.softDelete(
    'study_blocks',
    params.accountId,
    params.blockId,
    params.clock.nowIso(),
  );
}
