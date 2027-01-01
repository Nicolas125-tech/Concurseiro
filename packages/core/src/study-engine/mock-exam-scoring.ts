import type { EntityId } from '../ports';
import type { ExamPackage, Question } from '../question-bank/question-bank.types';
import {
  MOCK_EXAM_PACING_ALERT_MULTIPLIER,
  type MockExamAnswer,
  type MockExamFormat,
  type MockExamPacingResult,
  type MockExamScore,
  type MockExamSubjectBreakdown,
} from './mock-exam.types';
import { normalizeAnswerOption } from './question-session.types';

function roundOneDecimal(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Number(value.toFixed(1));
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, roundOneDecimal(value)));
}

export function isCebraspeQuestion(
  question: Question,
  examPackage?: ExamPackage,
): boolean {
  if (examPackage?.format === 'cebraspe_tf') {
    return true;
  }
  return question.alternatives.some(
    (alternative) => alternative.letter === 'C_TF' || alternative.letter === 'E_TF',
  );
}

export function filterEligibleMockExamQuestions(params: {
  readonly questions: readonly Question[];
  readonly packages: readonly ExamPackage[];
  readonly format: MockExamFormat;
  readonly subjectIds: readonly EntityId[];
}): readonly Question[] {
  const activePackages = new Map<EntityId, ExamPackage>();
  for (const pkg of params.packages) {
    if (!pkg.deletedAt && pkg.enabled) {
      activePackages.set(pkg.id, pkg);
    }
  }

  const subjectFilter =
    params.subjectIds.length > 0 ? new Set<EntityId>(params.subjectIds) : null;

  const eligible: Question[] = [];
  for (const question of params.questions) {
    if (question.deletedAt || question.origin !== 'real_exam') {
      continue;
    }
    const pkg = activePackages.get(question.examPackageId);
    if (!pkg) {
      continue;
    }
    const cebraspe = isCebraspeQuestion(question, pkg);
    if (params.format === 'cebraspe' ? !cebraspe : cebraspe) {
      continue;
    }
    if (subjectFilter) {
      if (!question.subjectId || !subjectFilter.has(question.subjectId)) {
        continue;
      }
    }
    eligible.push(question);
  }

  eligible.sort((a, b) => {
    const byNum = (a.questionNumber ?? 9999) - (b.questionNumber ?? 9999);
    if (byNum !== 0) return byNum;
    const byCreated = a.createdAt.localeCompare(b.createdAt);
    return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id);
  });

  return eligible;
}

export function evaluateMockExamItemOutcome(
  question: Question,
  answer: MockExamAnswer | undefined,
): 'correct' | 'wrong' | 'blank' | 'annulled' {
  if (question.answerStatus === 'annulled') {
    return 'annulled';
  }
  if (!answer || answer.isBlank || !answer.selectedOption) {
    return 'blank';
  }
  const selected = normalizeAnswerOption(answer.selectedOption);
  const official = normalizeAnswerOption(question.officialAnswer);
  if (!selected || !official) {
    return 'blank';
  }
  return selected === official ? 'correct' : 'wrong';
}

export function scoreMockExam(params: {
  readonly format: MockExamFormat;
  readonly questions: readonly Question[];
  readonly answers: Readonly<Record<EntityId, MockExamAnswer>>;
  readonly cutoffScore?: number | null | undefined;
  readonly elapsedMs: number;
}): MockExamScore {
  const totalQuestions = params.questions.length;
  let answeredCount = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let blankCount = 0;
  let annulledCount = 0;

  for (const question of params.questions) {
    const answer = params.answers[question.id];
    const hasSelection = Boolean(answer && !answer.isBlank && answer.selectedOption);
    if (hasSelection) {
      answeredCount += 1;
    }
    const outcome = evaluateMockExamItemOutcome(question, answer);
    if (outcome === 'annulled') {
      annulledCount += 1;
    } else if (outcome === 'correct') {
      correctCount += 1;
    } else if (outcome === 'wrong') {
      wrongCount += 1;
    } else {
      blankCount += 1;
    }
  }

  const netScore =
    params.format === 'cebraspe' ? correctCount - wrongCount : correctCount;
  const nonAnnulledCount = Math.max(0, totalQuestions - annulledCount);
  const rawPercent = nonAnnulledCount > 0 ? (netScore / nonAnnulledCount) * 100 : 0;
  const netPercent = clampPercent(rawPercent);

  const hasCutoff =
    typeof params.cutoffScore === 'number' && Number.isFinite(params.cutoffScore);
  const cutoffDiff = hasCutoff
    ? roundOneDecimal(netPercent - (params.cutoffScore as number))
    : null;

  const safeElapsedMs =
    Number.isFinite(params.elapsedMs) && params.elapsedMs > 0 ? params.elapsedMs : 0;
  const avgSecondsPerQuestion =
    totalQuestions > 0 ? roundOneDecimal(safeElapsedMs / 1000 / totalQuestions) : 0;

  return {
    totalQuestions,
    answeredCount,
    correctCount,
    wrongCount,
    blankCount,
    annulledCount,
    netScore,
    netPercent,
    cutoffDiff,
    avgSecondsPerQuestion,
  };
}

export function calculatePacing(params: {
  readonly durationMs: number;
  readonly totalQuestions: number;
  readonly elapsedMs: number;
  readonly answeredCount: number;
}): MockExamPacingResult {
  const safeDurationMs =
    Number.isFinite(params.durationMs) && params.durationMs > 0 ? params.durationMs : 0;
  const safeTotal =
    Number.isFinite(params.totalQuestions) && params.totalQuestions > 0
      ? params.totalQuestions
      : 0;
  const safeElapsedMs =
    Number.isFinite(params.elapsedMs) && params.elapsedMs > 0 ? params.elapsedMs : 0;
  const safeAnswered =
    Number.isFinite(params.answeredCount) && params.answeredCount > 0
      ? params.answeredCount
      : 0;

  const targetSecondsPerQuestion =
    safeTotal > 0 && safeDurationMs > 0
      ? roundOneDecimal(safeDurationMs / 1000 / safeTotal)
      : 0;
  const currentAvgSecondsPerQuestion =
    safeAnswered > 0 && safeElapsedMs > 0
      ? roundOneDecimal(safeElapsedMs / 1000 / safeAnswered)
      : 0;

  const isAboveTarget =
    targetSecondsPerQuestion > 0 &&
    safeAnswered > 0 &&
    currentAvgSecondsPerQuestion >
      targetSecondsPerQuestion * MOCK_EXAM_PACING_ALERT_MULTIPLIER;

  return {
    targetSecondsPerQuestion,
    currentAvgSecondsPerQuestion,
    isAboveTarget,
  };
}

export function computeMockExamSubjectBreakdown(params: {
  readonly format: MockExamFormat;
  readonly questions: readonly Question[];
  readonly answers: Readonly<Record<EntityId, MockExamAnswer>>;
  readonly subjectNamesById: Readonly<Record<string, string>>;
}): readonly MockExamSubjectBreakdown[] {
  const groups = new Map<EntityId, Question[]>();
  for (const question of params.questions) {
    const key = question.subjectId ?? 'sem-materia';
    const list = groups.get(key) ?? [];
    list.push(question);
    groups.set(key, list);
  }

  const breakdown: MockExamSubjectBreakdown[] = [];
  for (const [subjectId, items] of groups.entries()) {
    const score = scoreMockExam({
      format: params.format,
      questions: items,
      answers: params.answers,
      elapsedMs: 0,
    });
    const subjectName =
      params.subjectNamesById[subjectId] ??
      (subjectId === 'sem-materia' ? 'Sem matéria vinculada' : 'Outras');
    breakdown.push({
      subjectId,
      subjectName,
      totalQuestions: score.totalQuestions,
      answeredCount: score.answeredCount,
      correctCount: score.correctCount,
      wrongCount: score.wrongCount,
      blankCount: score.blankCount,
      annulledCount: score.annulledCount,
      netScore: score.netScore,
      netPercent: score.netPercent,
    });
  }

  breakdown.sort((a, b) => a.subjectName.localeCompare(b.subjectName, 'pt-BR'));
  return breakdown;
}

export function getMockExamWrongQuestionIds(
  questions: readonly Question[],
  answers: Readonly<Record<EntityId, MockExamAnswer>>,
): readonly EntityId[] {
  const wrongIds: EntityId[] = [];
  for (const question of questions) {
    if (evaluateMockExamItemOutcome(question, answers[question.id]) === 'wrong') {
      wrongIds.push(question.id);
    }
  }
  return wrongIds;
}

export function formatTargetPaceLabel(durationMinutes: number, questionCount: number): string {
  if (
    !Number.isFinite(durationMinutes) ||
    !Number.isFinite(questionCount) ||
    durationMinutes <= 0 ||
    questionCount <= 0
  ) {
    return '—';
  }
  const totalSeconds = Math.round((durationMinutes * 60) / questionCount);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) {
    return `${seconds}s por questão`;
  }
  return `${minutes}m ${String(seconds).padStart(2, '0')}s por questão`;
}
