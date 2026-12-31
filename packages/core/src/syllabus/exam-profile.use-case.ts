import type {
  AccountId,
  ClockPort,
  EntityId,
  EntityRecord,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import type { ExamLevelOption, ExamProfileStatus, QuestionFormatOption } from '../settings/local-settings.types';
import {
  ACTIVE_EXAM_PROFILE_SETTING_KEY,
  EXAM_SUBJECTS_SETTING_PREFIX,
  isValidSyllabusIsoDate,
  type ExamProfile,
  type ExamTopicLink,
  type ScoringMode,
} from './syllabus.types';

const MAX_EXAM_NAME_LENGTH = 120;
const MAX_BOARD_LENGTH = 80;

interface SettingRecord extends EntityRecord {
  readonly key: string;
  readonly value: string;
}

export interface UpsertExamProfileInput {
  readonly name: string;
  readonly board?: string | undefined;
  readonly examDate?: string | null | undefined;
  readonly cutoffScore?: number | null | undefined;
  readonly scoringMode: ScoringMode;
  readonly level: ExamLevelOption;
  readonly status?: ExamProfileStatus | undefined;
  readonly category?: string | undefined;
  readonly questionFormat?: QuestionFormatOption | undefined;
  readonly targetExam?: string | undefined;
  readonly aiGuidelines?: string | undefined;
  readonly radarArea?: string | undefined;
  readonly radarKeywords?: readonly string[] | undefined;
}

export interface CreateExamProfileCommand {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly input: UpsertExamProfileInput;
}

export interface UpdateExamProfileCommand {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly input: UpsertExamProfileInput;
}

export interface ArchiveExamProfileCommand {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly archived: boolean;
}

export interface DeleteExamProfileCommand {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
}

export interface DeleteExamProfileResult {
  readonly deletedId: EntityId;
  readonly nextActiveExamProfileId: EntityId | null;
}

export interface SetActiveExamProfileCommand {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
}

function normalizeExamName(value: string): string {
  return value.trim().toLowerCase();
}

function validateExamProfileInput(input: UpsertExamProfileInput): void {
  const trimmedName = input.name.trim();
  if (trimmedName.length === 0) {
    throw new Error('Informe o nome do concurso.');
  }
  if (trimmedName.length > MAX_EXAM_NAME_LENGTH) {
    throw new Error(`O nome do concurso deve ter no máximo ${MAX_EXAM_NAME_LENGTH} caracteres.`);
  }

  const trimmedBoard = input.board?.trim() ?? '';
  if (trimmedBoard.length > MAX_BOARD_LENGTH) {
    throw new Error(`A banca deve ter no máximo ${MAX_BOARD_LENGTH} caracteres.`);
  }

  const rawDate = input.examDate?.trim() ?? '';
  if (rawDate.length > 0 && !isValidSyllabusIsoDate(rawDate)) {
    throw new Error('Informe uma data válida no formato AAAA-MM-DD.');
  }

  if (input.cutoffScore !== undefined && input.cutoffScore !== null) {
    if (
      !Number.isFinite(input.cutoffScore) ||
      input.cutoffScore < 0 ||
      input.cutoffScore > 100
    ) {
      throw new Error('A nota de corte deve estar entre 0 e 100.');
    }
  }
}

async function readSetting(
  storage: StoragePort,
  accountId: AccountId,
  key: string,
): Promise<SettingRecord | null> {
  const rows = await storage.list<SettingRecord>('app_settings', { accountId });
  return rows.find((item) => item.key === key) ?? null;
}

async function writeSetting(
  storage: StoragePort,
  idGenerator: IdGeneratorPort,
  accountId: AccountId,
  key: string,
  value: string,
  nowIso: string,
): Promise<void> {
  const existing = await readSetting(storage, accountId, key);
  const next: SettingRecord = {
    id: existing?.id ?? idGenerator.generate(),
    accountId,
    key,
    value,
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: (existing?.revision ?? 0) + 1,
  };
  await storage.put('app_settings', next);
}

function mapQuestionFormat(
  scoringMode: ScoringMode,
  requested?: QuestionFormatOption,
): QuestionFormatOption {
  if (requested) {
    return requested;
  }
  return scoringMode === 'cebraspe' ? 'cebraspe' : 'auto';
}

export async function getActiveExamProfileId(
  storage: StoragePort,
  accountId: AccountId,
): Promise<EntityId | null> {
  const setting = await readSetting(storage, accountId, ACTIVE_EXAM_PROFILE_SETTING_KEY);
  return setting && setting.value.trim().length > 0 ? setting.value : null;
}

export async function setActiveExamProfileUseCase(
  command: SetActiveExamProfileCommand,
): Promise<EntityId> {
  const { storage, clock, idGenerator, accountId, examProfileId } = command;
  const exam = await storage.getById<ExamProfile>('exam_profiles', accountId, examProfileId);
  if (!exam || exam.status !== 'active') {
    throw new Error('Concurso ativo não encontrado.');
  }
  await writeSetting(
    storage,
    idGenerator,
    accountId,
    ACTIVE_EXAM_PROFILE_SETTING_KEY,
    exam.id,
    clock.nowIso(),
  );
  return exam.id;
}

export async function createExamProfileUseCase(
  command: CreateExamProfileCommand,
): Promise<ExamProfile> {
  const { storage, clock, idGenerator, accountId, input } = command;
  validateExamProfileInput(input);

  const trimmedName = input.name.trim();
  const status = input.status ?? 'active';
  const existingExams = await storage.list<ExamProfile>('exam_profiles', { accountId });

  if (status === 'active') {
    const duplicate = existingExams.find(
      (exam) =>
        exam.status === 'active' && normalizeExamName(exam.name) === normalizeExamName(trimmedName),
    );
    if (duplicate) {
      throw new Error(`Já existe um concurso ativo chamado "${trimmedName}".`);
    }
  }

  const nowIso = clock.nowIso();
  const trimmedBoard = input.board?.trim();
  const trimmedDate = input.examDate?.trim() || null;
  const record: ExamProfile = {
    id: idGenerator.generate(),
    accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    name: trimmedName,
    category: input.category?.trim() || 'Geral',
    questionFormat: mapQuestionFormat(input.scoringMode, input.questionFormat),
    scoringMode: input.scoringMode,
    targetExam: input.targetExam?.trim() || trimmedName,
    level: input.level,
    aiGuidelines: input.aiGuidelines?.trim() || '',
    radarArea: input.radarArea?.trim() || input.category?.trim() || 'Geral',
    radarKeywords: (input.radarKeywords ?? []).map((kw) => kw.trim()).filter((kw) => kw.length > 0),
    ...(trimmedBoard ? { board: trimmedBoard } : {}),
    examDate: trimmedDate,
    ...(input.cutoffScore !== undefined ? { cutoffScore: input.cutoffScore } : {}),
    status,
  };

  return storage.put('exam_profiles', record);
}

export async function updateExamProfileUseCase(
  command: UpdateExamProfileCommand,
): Promise<ExamProfile> {
  const { storage, clock, accountId, examProfileId, input } = command;
  validateExamProfileInput(input);

  const existing = await storage.getById<ExamProfile>('exam_profiles', accountId, examProfileId);
  if (!existing) {
    throw new Error('Concurso não encontrado nesta conta.');
  }

  const trimmedName = input.name.trim();
  const nextStatus = input.status ?? existing.status;
  const allExams = await storage.list<ExamProfile>('exam_profiles', { accountId });

  if (nextStatus === 'active') {
    const duplicate = allExams.find(
      (exam) =>
        exam.id !== existing.id &&
        exam.status === 'active' &&
        normalizeExamName(exam.name) === normalizeExamName(trimmedName),
    );
    if (duplicate) {
      throw new Error(`Já existe um concurso ativo chamado "${trimmedName}".`);
    }
  }

  const trimmedBoard = input.board?.trim();
  const nextExamDate =
    input.examDate === undefined
      ? existing.examDate ?? null
      : input.examDate?.trim() || null;

  const updated: ExamProfile = {
    ...existing,
    updatedAt: clock.nowIso(),
    revision: existing.revision + 1,
    name: trimmedName,
    category: input.category?.trim() || existing.category,
    questionFormat: mapQuestionFormat(input.scoringMode, input.questionFormat),
    scoringMode: input.scoringMode,
    targetExam: input.targetExam?.trim() || existing.targetExam || trimmedName,
    level: input.level,
    aiGuidelines: input.aiGuidelines !== undefined ? input.aiGuidelines.trim() : existing.aiGuidelines,
    radarArea: input.radarArea !== undefined ? input.radarArea.trim() : existing.radarArea,
    radarKeywords:
      input.radarKeywords !== undefined
        ? input.radarKeywords.map((kw) => kw.trim()).filter((kw) => kw.length > 0)
        : existing.radarKeywords,
    examDate: nextExamDate,
    cutoffScore:
      input.cutoffScore === undefined ? (existing.cutoffScore ?? null) : input.cutoffScore,
    status: nextStatus,
  };

  if (trimmedBoard) {
    return storage.put('exam_profiles', { ...updated, board: trimmedBoard });
  }
  const withoutBoard: ExamProfile = {
    id: updated.id,
    accountId: updated.accountId,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
    deletedAt: updated.deletedAt ?? null,
    revision: updated.revision,
    name: updated.name,
    category: updated.category,
    questionFormat: updated.questionFormat,
    scoringMode: updated.scoringMode ?? input.scoringMode,
    targetExam: updated.targetExam,
    level: updated.level,
    aiGuidelines: updated.aiGuidelines,
    radarArea: updated.radarArea,
    radarKeywords: updated.radarKeywords,
    examDate: updated.examDate ?? null,
    cutoffScore: updated.cutoffScore ?? null,
    status: updated.status,
  };
  return storage.put('exam_profiles', withoutBoard);
}

export async function archiveExamProfileUseCase(
  command: ArchiveExamProfileCommand,
): Promise<ExamProfile> {
  const { storage, clock, accountId, examProfileId, archived } = command;
  const existing = await storage.getById<ExamProfile>('exam_profiles', accountId, examProfileId);
  if (!existing) {
    throw new Error('Concurso não encontrado nesta conta.');
  }

  const updated: ExamProfile = {
    ...existing,
    status: archived ? 'archived' : 'active',
    updatedAt: clock.nowIso(),
    revision: existing.revision + 1,
  };

  return storage.put('exam_profiles', updated);
}

export async function deleteExamProfileUseCase(
  command: DeleteExamProfileCommand,
): Promise<DeleteExamProfileResult> {
  const { storage, clock, idGenerator, accountId, examProfileId } = command;
  const existing = await storage.getById<ExamProfile>('exam_profiles', accountId, examProfileId);
  if (!existing) {
    throw new Error('Concurso não encontrado nesta conta.');
  }

  const nowIso = clock.nowIso();
  const [links, exams, currentActiveId, examSubjectsSetting] = await Promise.all([
    storage.list<ExamTopicLink>('exam_topic_links', { accountId }),
    storage.list<ExamProfile>('exam_profiles', { accountId }),
    getActiveExamProfileId(storage, accountId),
    readSetting(storage, accountId, `${EXAM_SUBJECTS_SETTING_PREFIX}${examProfileId}`),
  ]);

  // Soft-delete apenas no concurso e em seus vínculos — preserva matérias e tópicos compartilhados.
  await storage.softDelete('exam_profiles', accountId, examProfileId, nowIso);
  const ownedLinks = links.filter((link) => link.examProfileId === examProfileId);
  for (const link of ownedLinks) {
    await storage.softDelete('exam_topic_links', accountId, link.id, nowIso);
  }
  if (examSubjectsSetting) {
    await storage.softDelete('app_settings', accountId, examSubjectsSetting.id, nowIso);
  }

  let nextActiveExamProfileId: EntityId | null = currentActiveId;
  if (currentActiveId === examProfileId) {
    const remainingActive = exams
      .filter((exam) => exam.id !== examProfileId && exam.status === 'active')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    nextActiveExamProfileId = remainingActive[0]?.id ?? null;
    await writeSetting(
      storage,
      idGenerator,
      accountId,
      ACTIVE_EXAM_PROFILE_SETTING_KEY,
      nextActiveExamProfileId ?? '',
      nowIso,
    );
  }

  return {
    deletedId: examProfileId,
    nextActiveExamProfileId,
  };
}
