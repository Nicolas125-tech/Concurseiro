import type {
  AccountId,
  ClockPort,
  EntityId,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import { stripControlChars } from '../syllabus-import/sanitize-untrusted-text';
import { computeQuestionContentHash } from './content-hash';
import {
  EXAM_PACKAGE_TITLE_MAX_LENGTH,
  OFFICIAL_META_MAX_LENGTH,
  QUESTION_ALTERNATIVE_LETTERS,
  QUESTION_ALTERNATIVE_MAX_LENGTH,
  QUESTION_ANSWER_STATUSES,
  QUESTION_FORMATS,
  QUESTION_LEVELS,
  QUESTION_MAX_YEAR,
  QUESTION_MIN_YEAR,
  QUESTION_STATEMENT_MAX_LENGTH,
  type ExamPackage,
  type OfficialExamMetadata,
  type Question,
  type QuestionAlternative,
  type QuestionAlternativeLetter,
  type QuestionAnswerStatus,
  type QuestionFormat,
  type QuestionLevel,
} from './question-bank.types';
import {
  buildExamPackageCanonicalKey,
  containsForbiddenPrototypeKey,
  hasDangerousHtmlOrScript,
  resolveTaxonomyKeys,
} from './taxonomy-normalizer';
import {
  BATCH_MAX_ITEMS,
  type BatchIngestIssue,
  type BatchIngestItemResult,
  type BatchIngestReport,
  type NormalizedQuestionTaxonomy,
  type TaxonomyAlias,
} from './taxonomy.types';

const ALTERNATIVE_LETTER_SET: ReadonlySet<string> = new Set(QUESTION_ALTERNATIVE_LETTERS);
const ANSWER_STATUS_SET: ReadonlySet<string> = new Set(QUESTION_ANSWER_STATUSES);
const FORMAT_SET: ReadonlySet<string> = new Set(QUESTION_FORMATS);
const LEVEL_SET: ReadonlySet<string> = new Set(QUESTION_LEVELS);

export interface IngestQuestionBatchInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly items: readonly unknown[];
  readonly aliases?: readonly TaxonomyAlias[];
  readonly previewOnly?: boolean;
  readonly defaultMetadata?: Partial<
    Pick<OfficialExamMetadata, 'title' | 'board' | 'agency' | 'role' | 'year' | 'level' | 'format'>
  >;
}

interface ValidatedBatchRow {
  readonly rowIndex: number;
  readonly statement: string;
  readonly taxonomy: NormalizedQuestionTaxonomy;
  readonly alternatives: readonly QuestionAlternative[];
  readonly officialAnswer?: string;
  readonly answerStatus: QuestionAnswerStatus;
  readonly level: QuestionLevel;
  readonly format: QuestionFormat;
  readonly packageTitle: string;
  readonly questionNumber?: number;
  readonly subjectId?: EntityId;
  readonly topicId?: EntityId;
  readonly contentHash: string;
}

function readCleanString(
  raw: unknown,
  field: string,
  rowIndex: number,
  maxLength: number,
  required: boolean,
  issues: BatchIngestIssue[],
): string | undefined {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim().length === 0)) {
    if (required) {
      issues.push({
        rowIndex,
        field,
        code: 'INVALID_SCHEMA',
        message: `Campo obrigatório ausente: ${field}.`,
      });
    }
    return undefined;
  }

  if (typeof raw !== 'string') {
    issues.push({
      rowIndex,
      field,
      code: 'INVALID_SCHEMA',
      message: `O campo "${field}" deve ser texto.`,
    });
    return undefined;
  }

  if (hasDangerousHtmlOrScript(raw)) {
    issues.push({
      rowIndex,
      field,
      code: 'XSS_REJECTED',
      message: `Conteúdo HTML ou script não permitido no campo "${field}".`,
    });
    return undefined;
  }

  const cleaned = stripControlChars(raw).trim();
  if (required && cleaned.length === 0) {
    issues.push({
      rowIndex,
      field,
      code: 'INVALID_SCHEMA',
      message: `Campo obrigatório ausente: ${field}.`,
    });
    return undefined;
  }
  if (cleaned.length > maxLength) {
    issues.push({
      rowIndex,
      field,
      code: 'INVALID_SCHEMA',
      message: `O campo "${field}" excede o limite de ${maxLength} caracteres.`,
    });
    return undefined;
  }
  return cleaned;
}

function validateAlternatives(
  raw: unknown,
  format: QuestionFormat,
  rowIndex: number,
  issues: BatchIngestIssue[],
): readonly QuestionAlternative[] {
  if (raw === undefined || raw === null) {
    if (format === 'cebraspe_tf') {
      return [
        { letter: 'C_TF', text: 'Certo' },
        { letter: 'E_TF', text: 'Errado' },
      ];
    }
    return [];
  }

  if (!Array.isArray(raw)) {
    issues.push({
      rowIndex,
      field: 'alternatives',
      code: 'INVALID_SCHEMA',
      message: 'As alternativas devem estar em uma lista válida.',
    });
    return [];
  }

  if (raw.length > 5) {
    issues.push({
      rowIndex,
      field: 'alternatives',
      code: 'INVALID_SCHEMA',
      message: 'Informe no máximo 5 alternativas por questão.',
    });
    return [];
  }

  const normalized: QuestionAlternative[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      issues.push({
        rowIndex,
        field: `alternatives[${i}]`,
        code: 'INVALID_SCHEMA',
        message: 'Cada alternativa deve informar letra e texto.',
      });
      continue;
    }
    const rec = entry as Record<string, unknown>;
    const rawLetter = typeof rec.letter === 'string' ? rec.letter.trim().toUpperCase() : '';
    if (!ALTERNATIVE_LETTER_SET.has(rawLetter)) {
      issues.push({
        rowIndex,
        field: `alternatives[${i}].letter`,
        code: 'INVALID_SCHEMA',
        message: 'Letra de alternativa inválida.',
      });
      continue;
    }
    const altText = readCleanString(
      rec.text,
      `alternatives[${i}].text`,
      rowIndex,
      QUESTION_ALTERNATIVE_MAX_LENGTH,
      true,
      issues,
    );
    if (altText) {
      normalized.push({ letter: rawLetter as QuestionAlternativeLetter, text: altText });
    }
  }

  if (normalized.length === 0 && format === 'cebraspe_tf' && issues.length === 0) {
    return [
      { letter: 'C_TF', text: 'Certo' },
      { letter: 'E_TF', text: 'Errado' },
    ];
  }
  return normalized;
}

function inferFormat(
  rawFormat: unknown,
  rawAlternatives: unknown,
  fallbackFormat?: QuestionFormat,
): QuestionFormat | undefined {
  if (rawFormat !== undefined && rawFormat !== null && String(rawFormat).trim().length > 0) {
    const candidate = String(rawFormat).trim();
    return FORMAT_SET.has(candidate) ? (candidate as QuestionFormat) : undefined;
  }

  if (Array.isArray(rawAlternatives)) {
    const hasTf = rawAlternatives.some(
      (entry) =>
        entry !== null &&
        typeof entry === 'object' &&
        'letter' in entry &&
        (entry.letter === 'C_TF' || entry.letter === 'E_TF'),
    );
    if (hasTf) {
      return 'cebraspe_tf';
    }
    if (rawAlternatives.length === 4) {
      return 'multiple_choice_4';
    }
    if (rawAlternatives.length >= 5) {
      return 'multiple_choice_5';
    }
  }

  return fallbackFormat ?? 'multiple_choice_5';
}

export async function ingestQuestionBatchUseCase(
  input: IngestQuestionBatchInput,
): Promise<BatchIngestReport> {
  const previewOnly = input.previewOnly === true;

  if (input.items.length > BATCH_MAX_ITEMS) {
    const limitIssue: BatchIngestIssue = {
      rowIndex: 0,
      field: 'items',
      code: 'LIMIT_EXCEEDED',
      message: `O lote excede o limite máximo de ${BATCH_MAX_ITEMS} questões por importação.`,
    };
    return {
      totalRows: input.items.length,
      added: 0,
      duplicate: 0,
      invalid: input.items.length,
      previewOnly,
      examPackageIds: [],
      items: input.items.map((_, index) => ({
        rowIndex: index + 1,
        status: 'invalid',
        issues: [{ ...limitIssue, rowIndex: index + 1 }],
      })),
    };
  }

  if (input.items.length === 0) {
    return {
      totalRows: 0,
      added: 0,
      duplicate: 0,
      invalid: 0,
      previewOnly,
      examPackageIds: [],
      items: [],
    };
  }

  const [existingQuestions, existingPackages, storedAliases] = await Promise.all([
    input.storage.list<Question>('questions', { accountId: input.accountId }),
    input.storage.list<ExamPackage>('exam_packages', { accountId: input.accountId }),
    input.storage.list<TaxonomyAlias>('taxonomy_aliases', { accountId: input.accountId }),
  ]);

  // Garante isolamento estrito: ignora qualquer alias de outra conta ou excluído.
  const effectiveAliases: TaxonomyAlias[] = [
    ...(input.aliases ?? []).filter(
      (alias) => alias.accountId === input.accountId && !alias.deletedAt,
    ),
    ...storedAliases.filter((alias) => alias.accountId === input.accountId && !alias.deletedAt),
  ];

  const existingHashes = new Set<string>();
  for (const existing of existingQuestions) {
    if (existing.accountId !== input.accountId || existing.deletedAt) {
      continue;
    }
    if (typeof existing.contentHash === 'string' && existing.contentHash.length > 0) {
      existingHashes.add(existing.contentHash);
    }
    if (
      typeof existing.statement === 'string' &&
      typeof existing.board === 'string' &&
      typeof existing.agency === 'string' &&
      typeof existing.role === 'string' &&
      typeof existing.year === 'number'
    ) {
      const existingTax = resolveTaxonomyKeys(
        {
          board: existing.board,
          agency: existing.agency,
          role: existing.role,
          year: existing.year,
        },
        { accountId: input.accountId, aliases: effectiveAliases },
      );
      const canonicalExistingHash = await computeQuestionContentHash({
        statement: existing.statement,
        board: existingTax.board,
        boardKey: existingTax.boardKey,
        year: existingTax.year,
        agency: existingTax.agency,
        agencyKey: existingTax.agencyKey,
      });
      existingHashes.add(canonicalExistingHash);
    }
  }

  const packageByKey = new Map<string, ExamPackage>();
  for (const pkg of existingPackages) {
    if (pkg.accountId !== input.accountId || pkg.deletedAt) {
      continue;
    }
    const pkgTax = resolveTaxonomyKeys(
      {
        board: pkg.board,
        agency: pkg.agency,
        role: pkg.role,
        year: pkg.year,
      },
      { accountId: input.accountId, aliases: effectiveAliases },
    );
    packageByKey.set(buildExamPackageCanonicalKey(pkgTax, pkg.format), pkg);
  }

  const seenHashes = new Set<string>();
  const results: BatchIngestItemResult[] = [];
  const validToPersist: ValidatedBatchRow[] = [];
  let added = 0;
  let duplicate = 0;
  let invalid = 0;

  for (let i = 0; i < input.items.length; i += 1) {
    const rowIndex = i + 1;
    const rawItem = input.items[i];
    const issues: BatchIngestIssue[] = [];

    if (rawItem === null || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      invalid += 1;
      results.push({
        rowIndex,
        status: 'invalid',
        issues: [
          {
            rowIndex,
            field: 'row',
            code: 'INVALID_SCHEMA',
            message: 'Cada item do lote deve ser um objeto estruturado.',
          },
        ],
      });
      continue;
    }

    if (containsForbiddenPrototypeKey(rawItem)) {
      invalid += 1;
      results.push({
        rowIndex,
        status: 'invalid',
        issues: [
          {
            rowIndex,
            field: 'row',
            code: 'INVALID_SCHEMA',
            message: 'O item contém chaves não permitidas por segurança.',
          },
        ],
      });
      continue;
    }

    const rec = rawItem as Record<string, unknown>;

    if (rec.origin !== undefined && rec.origin !== 'real_exam') {
      issues.push({
        rowIndex,
        field: 'origin',
        code: 'INVALID_ORIGIN',
        message: 'O banco de provas aceita apenas questões reais de concurso.',
      });
    }

    const statement = readCleanString(
      rec.statement,
      'statement',
      rowIndex,
      QUESTION_STATEMENT_MAX_LENGTH,
      true,
      issues,
    );
    const board = readCleanString(
      rec.board ?? input.defaultMetadata?.board,
      'board',
      rowIndex,
      OFFICIAL_META_MAX_LENGTH,
      true,
      issues,
    );
    const agency = readCleanString(
      rec.agency ?? input.defaultMetadata?.agency,
      'agency',
      rowIndex,
      OFFICIAL_META_MAX_LENGTH,
      true,
      issues,
    );
    const role = readCleanString(
      rec.role ?? input.defaultMetadata?.role,
      'role',
      rowIndex,
      OFFICIAL_META_MAX_LENGTH,
      true,
      issues,
    );
    const subject = readCleanString(
      rec.subject,
      'subject',
      rowIndex,
      OFFICIAL_META_MAX_LENGTH,
      false,
      issues,
    );
    const topic = readCleanString(
      rec.topic,
      'topic',
      rowIndex,
      OFFICIAL_META_MAX_LENGTH,
      false,
      issues,
    );
    const customTitle = readCleanString(
      rec.title ?? input.defaultMetadata?.title,
      'title',
      rowIndex,
      EXAM_PACKAGE_TITLE_MAX_LENGTH,
      false,
      issues,
    );
    const subjectId = readCleanString(rec.subjectId, 'subjectId', rowIndex, 160, false, issues);
    const topicId = readCleanString(rec.topicId, 'topicId', rowIndex, 160, false, issues);

    const rawYear = rec.year ?? input.defaultMetadata?.year;
    const yearNum = typeof rawYear === 'number' ? rawYear : Number.NaN;
    if (!Number.isInteger(yearNum) || yearNum < QUESTION_MIN_YEAR || yearNum > QUESTION_MAX_YEAR) {
      issues.push({
        rowIndex,
        field: 'year',
        code: 'INVALID_SCHEMA',
        message: `Ano inválido: informe um número inteiro entre ${QUESTION_MIN_YEAR} e ${QUESTION_MAX_YEAR}.`,
      });
    }

    const rawStatus =
      rec.answerStatus !== undefined && String(rec.answerStatus).trim().length > 0
        ? String(rec.answerStatus).trim()
        : 'valid';
    if (!ANSWER_STATUS_SET.has(rawStatus)) {
      issues.push({
        rowIndex,
        field: 'answerStatus',
        code: 'INVALID_SCHEMA',
        message: 'Status de gabarito inválido. Use valid, annulled ou changed.',
      });
    }
    const answerStatus: QuestionAnswerStatus = ANSWER_STATUS_SET.has(rawStatus)
      ? (rawStatus as QuestionAnswerStatus)
      : 'valid';

    const rawLevel =
      rec.level !== undefined && String(rec.level).trim().length > 0
        ? String(rec.level).trim()
        : (input.defaultMetadata?.level ?? 'superior');
    if (!LEVEL_SET.has(rawLevel)) {
      issues.push({
        rowIndex,
        field: 'level',
        code: 'INVALID_SCHEMA',
        message: 'Nível inválido. Use medio ou superior.',
      });
    }
    const level: QuestionLevel = LEVEL_SET.has(rawLevel)
      ? (rawLevel as QuestionLevel)
      : 'superior';

    const resolvedFormat = inferFormat(
      rec.format,
      rec.alternatives,
      input.defaultMetadata?.format,
    );
    if (!resolvedFormat) {
      issues.push({
        rowIndex,
        field: 'format',
        code: 'INVALID_SCHEMA',
        message: 'Formato de questão inválido.',
      });
    }
    const format: QuestionFormat = resolvedFormat ?? 'multiple_choice_5';

    const alternatives = validateAlternatives(rec.alternatives, format, rowIndex, issues);

    const officialAnswer = readCleanString(
      rec.officialAnswer,
      'officialAnswer',
      rowIndex,
      10,
      false,
      issues,
    );
    if (answerStatus !== 'annulled' && !officialAnswer) {
      issues.push({
        rowIndex,
        field: 'officialAnswer',
        code: 'MISSING_ANSWER',
        message: 'Informe o gabarito oficial ou marque a questão como anulada.',
      });
    }

    let questionNumber: number | undefined;
    if (rec.questionNumber !== undefined && rec.questionNumber !== null && rec.questionNumber !== '') {
      const parsedNum = Number(rec.questionNumber);
      if (!Number.isInteger(parsedNum) || parsedNum < 1 || parsedNum > 500) {
        issues.push({
          rowIndex,
          field: 'questionNumber',
          code: 'INVALID_SCHEMA',
          message: 'Número da questão deve ser um inteiro entre 1 e 500.',
        });
      } else {
        questionNumber = parsedNum;
      }
    }

    if (issues.length > 0 || !statement || !board || !agency || !role) {
      invalid += 1;
      results.push({ rowIndex, status: 'invalid', issues });
      continue;
    }

    const taxonomy = resolveTaxonomyKeys(
      {
        board,
        agency,
        role,
        year: yearNum,
        ...(subject ? { subject } : {}),
        ...(topic ? { topic } : {}),
      },
      { accountId: input.accountId, aliases: effectiveAliases },
    );

    const contentHash = await computeQuestionContentHash({
      statement,
      board: taxonomy.board,
      boardKey: taxonomy.boardKey,
      year: taxonomy.year,
      agency: taxonomy.agency,
      agencyKey: taxonomy.agencyKey,
    });

    if (existingHashes.has(contentHash) || seenHashes.has(contentHash)) {
      duplicate += 1;
      results.push({
        rowIndex,
        status: 'duplicate',
        contentHash,
        taxonomy,
        issues: [],
      });
      continue;
    }

    seenHashes.add(contentHash);
    added += 1;
    results.push({
      rowIndex,
      status: 'added',
      contentHash,
      taxonomy,
      issues: [],
    });

    validToPersist.push({
      rowIndex,
      statement,
      taxonomy,
      alternatives,
      ...(answerStatus !== 'annulled' && officialAnswer ? { officialAnswer } : {}),
      answerStatus,
      level,
      format,
      packageTitle: customTitle ?? `${taxonomy.agency} ${taxonomy.role} ${taxonomy.year}`.slice(0, EXAM_PACKAGE_TITLE_MAX_LENGTH),
      ...(questionNumber !== undefined ? { questionNumber } : {}),
      ...(subjectId ? { subjectId } : {}),
      ...(topicId ? { topicId } : {}),
      contentHash,
    });
  }

  if (previewOnly || validToPersist.length === 0) {
    return {
      totalRows: input.items.length,
      added,
      duplicate,
      invalid,
      previewOnly,
      examPackageIds: [],
      items: results,
    };
  }

  const nowIso = input.clock.nowIso();
  const touchedPackageIds = new Set<EntityId>();
  const packagesToPut = new Map<EntityId, ExamPackage>();
  const questionsToPut: Question[] = [];

  for (const row of validToPersist) {
    const pkgKey = buildExamPackageCanonicalKey(row.taxonomy, row.format);
    let pkg = packageByKey.get(pkgKey);
    if (!pkg) {
      const pkgId = input.idGenerator.generate();
      pkg = {
        id: pkgId,
        accountId: input.accountId,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        revision: 1,
        title: row.packageTitle,
        board: row.taxonomy.board,
        year: row.taxonomy.year,
        agency: row.taxonomy.agency,
        role: row.taxonomy.role,
        level: row.level,
        format: row.format,
        source: 'manual',
        enabled: true,
        isRemovable: true,
        questionCount: 1,
      };
      packageByKey.set(pkgKey, pkg);
    } else {
      pkg = {
        ...pkg,
        questionCount: pkg.questionCount + 1,
        updatedAt: nowIso,
        revision: pkg.revision + 1,
      };
      packageByKey.set(pkgKey, pkg);
    }

    packagesToPut.set(pkg.id, pkg);
    touchedPackageIds.add(pkg.id);

    questionsToPut.push({
      id: input.idGenerator.generate(),
      accountId: input.accountId,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
      revision: 1,
      examPackageId: pkg.id,
      ...(row.questionNumber !== undefined ? { questionNumber: row.questionNumber } : {}),
      statement: row.statement,
      alternatives: row.alternatives,
      ...(row.officialAnswer !== undefined ? { officialAnswer: row.officialAnswer } : {}),
      answerStatus: row.answerStatus,
      board: row.taxonomy.board,
      boardKey: row.taxonomy.boardKey,
      year: row.taxonomy.year,
      agency: row.taxonomy.agency,
      agencyKey: row.taxonomy.agencyKey,
      role: row.taxonomy.role,
      roleKey: row.taxonomy.roleKey,
      ...(row.subjectId ? { subjectId: row.subjectId } : {}),
      ...(row.topicId ? { topicId: row.topicId } : {}),
      ...(row.taxonomy.subjectKey ? { subjectKey: row.taxonomy.subjectKey } : {}),
      ...(row.taxonomy.topicKey ? { topicKey: row.taxonomy.topicKey } : {}),
      assetIds: [],
      contentHash: row.contentHash,
      canonicalKey: `exam:${row.contentHash}`,
      origin: 'real_exam',
    });
  }

  if (packagesToPut.size > 0) {
    await input.storage.putMany('exam_packages', [...packagesToPut.values()]);
  }
  await input.storage.putMany('questions', questionsToPut);

  return {
    totalRows: input.items.length,
    added,
    duplicate,
    invalid,
    previewOnly: false,
    examPackageIds: [...touchedPackageIds],
    items: results,
  };
}
