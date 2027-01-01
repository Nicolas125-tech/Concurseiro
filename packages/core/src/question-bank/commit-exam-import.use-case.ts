import type {
  AccountId,
  ClockPort,
  EntityId,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import {
  IMAGE_ALT_TEXT_MAX_LENGTH,
  IMAGE_MAX_BYTES,
  IMAGE_MAX_DIMENSION_PX,
  OBJECT_KEY_WEBP_REGEX,
  QUESTION_MAX_YEAR,
  QUESTION_MIN_YEAR,
  type CommitExamImportSummary,
  type ExamImportDraft,
  type ExamPackage,
  type Question,
  type QuestionAsset,
  type SharedPassage,
} from './question-bank.types';
import { classifyDraftQuestions } from './question-dedup';

export interface CommitExamImportInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly draft: ExamImportDraft;
  readonly existingPackageId?: EntityId;
}

function assertNonEmpty(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`Campo obrigatório ausente: ${label}.`);
  }
  return trimmed;
}

function validateDraftInMemory(draft: ExamImportDraft): void {
  const meta = draft.packageMeta;
  assertNonEmpty(meta.title, 'título do pacote');
  assertNonEmpty(meta.board, 'banca');
  assertNonEmpty(meta.agency, 'órgão');
  assertNonEmpty(meta.role, 'cargo');
  if (!Number.isInteger(meta.year) || meta.year < QUESTION_MIN_YEAR || meta.year > QUESTION_MAX_YEAR) {
    throw new Error(`Ano inválido: informe um valor entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`);
  }

  for (const asset of draft.assets) {
    if (asset.mimeType !== 'image/webp') {
      throw new Error('Somente imagens em formato image/webp são permitidas.');
    }
    if (!OBJECT_KEY_WEBP_REGEX.test(asset.objectKey)) {
      throw new Error('Chave de imagem inválida. Esperado hash SHA-256 seguido de .webp.');
    }
    if (asset.byteSize <= 0 || asset.byteSize > IMAGE_MAX_BYTES) {
      throw new Error('A imagem excede o limite máximo de 2 MB.');
    }
    if (asset.width <= 0 || asset.height <= 0 || asset.width > IMAGE_MAX_DIMENSION_PX || asset.height > IMAGE_MAX_DIMENSION_PX) {
      throw new Error(`A imagem excede o limite de ${IMAGE_MAX_DIMENSION_PX}×${IMAGE_MAX_DIMENSION_PX} px.`);
    }
    const alt = assertNonEmpty(asset.altText, 'texto alternativo da imagem');
    if (alt.length > IMAGE_ALT_TEXT_MAX_LENGTH) {
      throw new Error(`O texto alternativo deve ter no máximo ${IMAGE_ALT_TEXT_MAX_LENGTH} caracteres.`);
    }
  }

  for (const question of draft.questions) {
    if (!question.selected) {
      continue;
    }
    if (question.origin !== undefined && question.origin !== 'real_exam') {
      throw new Error('O banco de provas aceita apenas questões reais de concurso.');
    }
    assertNonEmpty(question.statement, 'enunciado da questão');
    assertNonEmpty(question.board, 'banca da questão');
    assertNonEmpty(question.agency, 'órgão da questão');
    assertNonEmpty(question.role, 'cargo da questão');
    if (
      !Number.isInteger(question.year) ||
      question.year < QUESTION_MIN_YEAR ||
      question.year > QUESTION_MAX_YEAR
    ) {
      throw new Error(`Ano inválido na questão: informe entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`);
    }
  }
}

export async function commitExamImportUseCase(
  input: CommitExamImportInput,
): Promise<CommitExamImportSummary> {
  // Fase 1: validação integral e deduplicação em memória antes de qualquer gravação.
  validateDraftInMemory(input.draft);

  const selectedDraftQuestions = input.draft.questions.filter((q) => q.selected);
  if (selectedDraftQuestions.length === 0) {
    return {
      examPackageId: null,
      added: 0,
      skippedDuplicates: 0,
      passagesCreated: 0,
      assetsCreated: 0,
    };
  }

  const [existingQuestions, existingAssets, existingPackage] = await Promise.all([
    input.storage.list<Question>('questions', { accountId: input.accountId }),
    input.storage.list<QuestionAsset>('question_assets', { accountId: input.accountId }),
    input.existingPackageId
      ? input.storage.getById<ExamPackage>('exam_packages', input.accountId, input.existingPackageId)
      : Promise.resolve(null),
  ]);

  const classified = await classifyDraftQuestions({
    accountId: input.accountId,
    draftQuestions: selectedDraftQuestions,
    existingQuestions,
  });

  const newItems = classified.items.filter((item) => item.dedupStatus === 'new');
  if (newItems.length === 0) {
    return {
      examPackageId: existingPackage?.id ?? null,
      added: 0,
      skippedDuplicates: classified.duplicateCount,
      passagesCreated: 0,
      assetsCreated: 0,
    };
  }

  const nowIso = input.clock.nowIso();
  const assetByObjectKey = new Map<string, QuestionAsset>();
  for (const existing of existingAssets) {
    assetByObjectKey.set(existing.objectKey, existing);
  }

  const referencedPassageTempIds = new Set<string>();
  const referencedAssetTempIds = new Set<string>();

  for (const item of newItems) {
    if (item.question.sharedPassageTempId) {
      referencedPassageTempIds.add(item.question.sharedPassageTempId);
    }
    for (const assetTempId of item.question.assetTempIds) {
      referencedAssetTempIds.add(assetTempId);
    }
  }
  for (const passage of input.draft.passages) {
    if (referencedPassageTempIds.has(passage.tempId)) {
      for (const assetTempId of passage.assetTempIds) {
        referencedAssetTempIds.add(assetTempId);
      }
    }
  }

  // Fase 2: persistência escopada por accountId.
  const assetIdByTempId = new Map<string, EntityId>();
  const newAssetsToSave: QuestionAsset[] = [];

  for (const draftAsset of input.draft.assets) {
    if (!referencedAssetTempIds.has(draftAsset.tempId)) {
      continue;
    }
    const existing = assetByObjectKey.get(draftAsset.objectKey);
    if (existing) {
      assetIdByTempId.set(draftAsset.tempId, existing.id);
      continue;
    }
    const record: QuestionAsset = {
      id: input.idGenerator.generate(),
      accountId: input.accountId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      objectKey: draftAsset.objectKey,
      mimeType: 'image/webp',
      byteSize: draftAsset.byteSize,
      width: draftAsset.width,
      height: draftAsset.height,
      altText: draftAsset.altText.trim(),
    };
    assetByObjectKey.set(record.objectKey, record);
    assetIdByTempId.set(draftAsset.tempId, record.id);
    newAssetsToSave.push(record);
  }

  const packageId = existingPackage?.id ?? input.idGenerator.generate();
  const packageRecord: ExamPackage = existingPackage
    ? {
        ...existingPackage,
        questionCount: existingPackage.questionCount + newItems.length,
        updatedAt: nowIso,
        revision: existingPackage.revision + 1,
      }
    : {
        id: packageId,
        accountId: input.accountId,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        revision: 1,
        title: input.draft.packageMeta.title.trim(),
        board: input.draft.packageMeta.board.trim(),
        year: input.draft.packageMeta.year,
        agency: input.draft.packageMeta.agency.trim(),
        role: input.draft.packageMeta.role.trim(),
        level: input.draft.packageMeta.level,
        format: input.draft.packageMeta.format,
        source: input.draft.packageMeta.source,
        enabled: true,
        isRemovable: true,
        questionCount: newItems.length,
      };

  const passageIdByTempId = new Map<string, EntityId>();
  const newPassagesToSave: SharedPassage[] = [];
  for (const draftPassage of input.draft.passages) {
    if (!referencedPassageTempIds.has(draftPassage.tempId)) {
      continue;
    }
    const content = draftPassage.content.trim();
    if (!content) {
      continue;
    }
    const passageId = input.idGenerator.generate();
    passageIdByTempId.set(draftPassage.tempId, passageId);
    const passageAssetIds = draftPassage.assetTempIds
      .map((tempId) => assetIdByTempId.get(tempId))
      .filter((id): id is EntityId => id !== undefined);
    newPassagesToSave.push({
      id: passageId,
      accountId: input.accountId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      examPackageId: packageId,
      ...(draftPassage.title?.trim() ? { title: draftPassage.title.trim() } : {}),
      content,
      assetIds: passageAssetIds,
    });
  }

  const newQuestionsToSave: Question[] = newItems.map(({ question, contentHash }) => {
    const sharedPassageId = question.sharedPassageTempId
      ? passageIdByTempId.get(question.sharedPassageTempId)
      : undefined;
    const assetIds = question.assetTempIds
      .map((tempId) => assetIdByTempId.get(tempId))
      .filter((id): id is EntityId => id !== undefined);
    const officialAnswer =
      question.answerStatus === 'annulled'
        ? undefined
        : question.officialAnswer?.trim() || undefined;

    return {
      id: input.idGenerator.generate(),
      accountId: input.accountId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      examPackageId: packageId,
      ...(sharedPassageId ? { sharedPassageId } : {}),
      ...(question.questionNumber !== undefined ? { questionNumber: question.questionNumber } : {}),
      statement: question.statement.trim(),
      alternatives: question.alternatives.map((alt) => ({
        letter: alt.letter,
        text: alt.text.trim(),
      })),
      ...(officialAnswer !== undefined ? { officialAnswer } : {}),
      answerStatus: question.answerStatus,
      board: question.board.trim(),
      year: question.year,
      agency: question.agency.trim(),
      role: question.role.trim(),
      ...(question.subjectId ? { subjectId: question.subjectId } : {}),
      ...(question.topicId ? { topicId: question.topicId } : {}),
      assetIds,
      contentHash,
      canonicalKey: `exam:${contentHash}`,
      origin: 'real_exam',
    };
  });

  if (newAssetsToSave.length > 0) {
    await input.storage.putMany('question_assets', newAssetsToSave);
  }
  await input.storage.put('exam_packages', packageRecord);
  if (newPassagesToSave.length > 0) {
    await input.storage.putMany('shared_passages', newPassagesToSave);
  }
  await input.storage.putMany('questions', newQuestionsToSave);

  return {
    examPackageId: packageId,
    added: newQuestionsToSave.length,
    skippedDuplicates: classified.duplicateCount,
    passagesCreated: newPassagesToSave.length,
    assetsCreated: newAssetsToSave.length,
  };
}

export async function toggleExamPackageEnabledUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly packageId: EntityId;
  readonly enabled: boolean;
}): Promise<ExamPackage> {
  const existing = await params.storage.getById<ExamPackage>(
    'exam_packages',
    params.accountId,
    params.packageId,
  );
  if (!existing) {
    throw new Error('Pacote de prova não encontrado.');
  }
  const updated: ExamPackage = {
    ...existing,
    enabled: params.enabled,
    updatedAt: params.clock.nowIso(),
    revision: existing.revision + 1,
  };
  return params.storage.put('exam_packages', updated);
}

export async function removeExamPackageUseCase(params: {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly accountId: AccountId;
  readonly packageId: EntityId;
}): Promise<void> {
  const existing = await params.storage.getById<ExamPackage>(
    'exam_packages',
    params.accountId,
    params.packageId,
  );
  if (!existing) {
    return;
  }
  if (!existing.isRemovable) {
    throw new Error('Este pacote não pode ser removido.');
  }

  const deletedAt = params.clock.nowIso();
  const [questions, passages] = await Promise.all([
    params.storage.list<Question>('questions', { accountId: params.accountId }),
    params.storage.list<SharedPassage>('shared_passages', { accountId: params.accountId }),
  ]);

  for (const question of questions) {
    if (question.examPackageId === params.packageId) {
      await params.storage.softDelete('questions', params.accountId, question.id, deletedAt);
    }
  }
  for (const passage of passages) {
    if (passage.examPackageId === params.packageId) {
      await params.storage.softDelete('shared_passages', params.accountId, passage.id, deletedAt);
    }
  }
  await params.storage.softDelete('exam_packages', params.accountId, params.packageId, deletedAt);
}
