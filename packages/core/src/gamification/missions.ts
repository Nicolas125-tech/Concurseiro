import type { ErrorEntry } from '../error-notebook/error-notebook.types';
import type { Flashcard } from '../flashcards/flashcards.types';
import type { AccountId } from '../ports';
import type { BackupSessionLogRecord } from '../settings/local-settings.types';
import type { QuestionAttempt } from '../study-engine/question-session.types';
import {
  addDaysToCivilDate,
  getWeekStartDate,
  isValidCivilDate,
} from '../study-plan/study-plan.types';
import type { GamificationPrefs, MissionProgress, XpEvent } from './gamification.types';
import { getIsoWeekKey } from './streak-shields';

const FOCUS_ONLY_MODES = new Set(['pomodoro', 'free_study', 'free_work', 'manual_external']);

function extractCivilDate(iso: string | undefined): string | null {
  if (typeof iso !== 'string' || iso.length < 10) {
    return null;
  }
  const datePart = iso.slice(0, 10);
  return isValidCivilDate(datePart) ? datePart : null;
}

function getSessionStudyMinutes(log: BackupSessionLogRecord): number {
  if (log.mode === 'free_work' || log.focusCategory === 'work') {
    return 0;
  }
  if (
    typeof log.durationMinutes === 'number' &&
    Number.isFinite(log.durationMinutes) &&
    log.durationMinutes > 0
  ) {
    return Math.round(log.durationMinutes);
  }
  if (
    typeof log.durationSeconds === 'number' &&
    Number.isFinite(log.durationSeconds) &&
    log.durationSeconds > 0
  ) {
    return Math.round(log.durationSeconds / 60);
  }
  return 0;
}

function isStandaloneQuestionLog(log: BackupSessionLogRecord): boolean {
  if (log.mode && FOCUS_ONLY_MODES.has(log.mode)) {
    return false;
  }
  if (
    log.idempotencyKey.startsWith('question-session:') ||
    log.idempotencyKey.startsWith('mock-exam-log:')
  ) {
    return false;
  }
  return typeof log.totalQuestions === 'number' && Number.isFinite(log.totalQuestions) && log.totalQuestions > 0;
}

export interface EvaluateMissionsInput {
  readonly accountId: AccountId;
  readonly todayCivilDate: string;
  readonly prefs: GamificationPrefs;
  readonly sessionLogs: readonly BackupSessionLogRecord[];
  readonly questionAttempts: readonly QuestionAttempt[];
  readonly errorEntries: readonly ErrorEntry[];
  readonly flashcards: readonly Flashcard[];
  readonly xpEvents: readonly XpEvent[];
}

export function buildMissionIdempotencyKey(periodKey: string, missionId: string): string {
  return `mission:${periodKey}:${missionId}`;
}

export function evaluateMissions(input: EvaluateMissionsInput): readonly MissionProgress[] {
  const { accountId, todayCivilDate, prefs } = input;
  if (!isValidCivilDate(todayCivilDate)) {
    return [];
  }

  const weekStart = getWeekStartDate(todayCivilDate);
  const weekEnd = addDaysToCivilDate(weekStart, 6);
  const isoWeekKey = getIsoWeekKey(todayCivilDate);

  const claimedKeys = new Set<string>();
  for (const event of input.xpEvents) {
    if (!event.deletedAt && event.accountId === accountId) {
      claimedKeys.add(event.idempotencyKey);
    }
  }

  let todayQuestions = 0;
  let weeklyStudyMinutes = 0;
  const activeDatesThisWeek = new Set<string>();

  for (const log of input.sessionLogs) {
    if (log.deletedAt || log.accountId !== accountId) {
      continue;
    }
    const date = extractCivilDate(log.startedAt);
    if (!date) {
      continue;
    }
    const studyMinutes = getSessionStudyMinutes(log);
    const isStudyActivity = log.mode !== 'free_work' && log.focusCategory !== 'work';
    if (isStudyActivity && date >= weekStart && date <= weekEnd) {
      weeklyStudyMinutes += studyMinutes;
      activeDatesThisWeek.add(date);
    }
    if (date === todayCivilDate && isStandaloneQuestionLog(log)) {
      todayQuestions += Math.floor(log.totalQuestions);
    }
  }

  for (const attempt of input.questionAttempts) {
    if (attempt.deletedAt || attempt.accountId !== accountId) {
      continue;
    }
    const date = extractCivilDate(attempt.createdAt);
    if (!date) {
      continue;
    }
    if (date === todayCivilDate) {
      todayQuestions += 1;
    }
    if (date >= weekStart && date <= weekEnd) {
      activeDatesThisWeek.add(date);
    }
  }

  let todayReviews = 0;
  for (const entry of input.errorEntries) {
    if (entry.deletedAt || entry.accountId !== accountId) {
      continue;
    }
    const date = extractCivilDate(entry.lastReviewedAt);
    if (!date) {
      continue;
    }
    if (date === todayCivilDate) {
      todayReviews += 1;
    }
    if (date >= weekStart && date <= weekEnd) {
      activeDatesThisWeek.add(date);
    }
  }

  for (const card of input.flashcards) {
    if (card.deletedAt || card.accountId !== accountId) {
      continue;
    }
    const date = extractCivilDate(card.sm2?.lastReviewedAt);
    if (!date) {
      continue;
    }
    if (date === todayCivilDate) {
      todayReviews += 1;
    }
    if (date >= weekStart && date <= weekEnd) {
      activeDatesThisWeek.add(date);
    }
  }

  const dailyQuestionsTarget = Math.max(1, prefs.dailyQuestionsGoal);
  const weeklyMinutesTarget = Math.max(60, prefs.weeklyHoursGoal * 60);

  const specs: readonly {
    readonly id: string;
    readonly period: 'daily' | 'weekly';
    readonly periodKey: string;
    readonly title: string;
    readonly description: string;
    readonly current: number;
    readonly target: number;
    readonly rewardXp: number;
  }[] = [
    {
      id: 'daily_questions',
      period: 'daily',
      periodKey: todayCivilDate,
      title: `Responder ${dailyQuestionsTarget} questões`,
      description: 'Meta diária somando sessões reais e registros rápidos.',
      current: todayQuestions,
      target: dailyQuestionsTarget,
      rewardXp: 40,
    },
    {
      id: 'daily_review',
      period: 'daily',
      periodKey: todayCivilDate,
      title: 'Revisar 3 itens hoje',
      description: 'Conclua revisões no Caderno de Erros ou em Flashcards.',
      current: todayReviews,
      target: 3,
      rewardXp: 30,
    },
    {
      id: 'weekly_hours',
      period: 'weekly',
      periodKey: isoWeekKey,
      title: `Somar ${prefs.weeklyHoursGoal}h de estudo`,
      description: 'Horas líquidas acumuladas na semana atual (sem contar trabalho).',
      current: weeklyStudyMinutes,
      target: weeklyMinutesTarget,
      rewardXp: 100,
    },
    {
      id: 'weekly_active_days',
      period: 'weekly',
      periodKey: isoWeekKey,
      title: 'Estudar em 4 dias da semana',
      description: 'Constância semanal com sessões, questões ou revisões.',
      current: activeDatesThisWeek.size,
      target: 4,
      rewardXp: 80,
    },
  ];

  return specs.map((spec) => {
    const safeCurrent = Math.max(0, Math.floor(spec.current));
    const progressPercent = Math.min(100, Math.floor((safeCurrent / spec.target) * 100));
    const idempotencyKey = buildMissionIdempotencyKey(spec.periodKey, spec.id);
    const completed = safeCurrent >= spec.target;
    return {
      id: spec.id,
      period: spec.period,
      periodKey: spec.periodKey,
      title: spec.title,
      description: spec.description,
      current: safeCurrent,
      target: spec.target,
      progressPercent,
      rewardXp: spec.rewardXp,
      idempotencyKey,
      completed,
      claimed: claimedKeys.has(idempotencyKey),
    };
  });
}
