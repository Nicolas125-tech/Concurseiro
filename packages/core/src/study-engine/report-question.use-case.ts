import type {
  AccountId,
  ClockPort,
  EntityId,
  IdGeneratorPort,
  StoragePort,
} from '../ports';
import {
  QUESTION_REPORT_MAX_DETAILS_LENGTH,
  isQuestionReportReason,
  type QuestionReport,
  type QuestionReportReason,
} from './question-session.types';

function hasUnsafeControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
    ) {
      return true;
    }
  }
  return false;
}

export interface ReportQuestionUseCaseInput {
  readonly storage: StoragePort;
  readonly clock: ClockPort;
  readonly idGenerator: IdGeneratorPort;
  readonly accountId: AccountId;
  readonly questionId: EntityId;
  readonly reason: QuestionReportReason;
  readonly details?: string;
}

export type ReportQuestionUseCaseResult =
  | { readonly ok: true; readonly report: QuestionReport }
  | { readonly ok: false; readonly error: string };

export async function reportQuestionUseCase(
  input: ReportQuestionUseCaseInput,
): Promise<ReportQuestionUseCaseResult> {
  const questionId = input.questionId.trim();
  if (!questionId) {
    return { ok: false, error: 'Não foi possível identificar a questão para reporte.' };
  }

  if (!isQuestionReportReason(input.reason)) {
    return {
      ok: false,
      error: 'Selecione um dos 4 motivos obrigatórios para reportar a questão.',
    };
  }

  const trimmedDetails = input.details?.trim() ?? '';
  if (trimmedDetails.length > QUESTION_REPORT_MAX_DETAILS_LENGTH) {
    return {
      ok: false,
      error: `A observação deve ter no máximo ${QUESTION_REPORT_MAX_DETAILS_LENGTH} caracteres.`,
    };
  }

  if (trimmedDetails && hasUnsafeControlChars(trimmedDetails)) {
    return {
      ok: false,
      error: 'Remova caracteres de controle inválidos da observação.',
    };
  }

  const nowIso = input.clock.nowIso();
  const record: QuestionReport = {
    id: input.idGenerator.generate(),
    accountId: input.accountId,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
    revision: 1,
    questionId,
    reason: input.reason,
    ...(trimmedDetails ? { details: trimmedDetails } : {}),
    status: 'open',
  };

  const saved = await input.storage.put('question_reports', record);
  return { ok: true, report: saved };
}
