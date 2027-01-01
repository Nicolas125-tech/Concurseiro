import type { AccountId, EntityId, IdGeneratorPort, IsoTimestamp } from '../ports';
import { TOPIC_WEIGHT_VALUES } from '../syllabus/syllabus.types';
import {
  STUDY_PLAN_MAX_MINUTES,
  STUDY_PLAN_MIN_MINUTES,
  addDaysToCivilDate,
  getCivilDayOfWeek,
  isValidCivilDate,
  sanitizeBlockTitle,
  type StudyBlock,
  type StudyBlockWeight,
  type WeeklyPlanSummary,
} from './study-plan.types';

export interface PlanTopicCandidate {
  readonly subjectId: EntityId;
  readonly subjectName: string;
  readonly topicId?: EntityId;
  readonly topicName: string;
  readonly weight: StudyBlockWeight;
  readonly completedMilestones: number;
}

export interface GenerateWeeklyPlanInput {
  readonly accountId: AccountId;
  readonly examProfileId: EntityId;
  readonly weekStartDate: string;
  readonly dailyMinutes: number;
  readonly studyDays: readonly number[];
  readonly candidates: readonly PlanTopicCandidate[];
  readonly nowIso: IsoTimestamp;
  readonly idGenerator: IdGeneratorPort;
}

export type GenerateWeeklyPlanResult =
  | { readonly ok: true; readonly blocks: readonly StudyBlock[] }
  | { readonly ok: false; readonly error: string };

const WEIGHT_PRIORITY_ORDER: Readonly<Record<StudyBlockWeight, number>> = {
  high: 0,
  medium: 1,
  low: 2,
};

function chooseDefaultBaseSlot(dailyMinutes: number): number {
  if (dailyMinutes < 90) {
    return 30;
  }
  if (dailyMinutes < 120) {
    return 45;
  }
  return 60;
}

function buildDailyDurations(dailyMinutes: number): number[] {
  const base = chooseDefaultBaseSlot(dailyMinutes);
  const slots: number[] = [];
  let remaining = dailyMinutes;

  while (remaining >= STUDY_PLAN_MIN_MINUTES) {
    if (remaining <= base) {
      slots.push(remaining);
      break;
    }
    const afterBase = remaining - base;
    if (afterBase < STUDY_PLAN_MIN_MINUTES) {
      if (remaining <= STUDY_PLAN_MAX_MINUTES) {
        slots.push(remaining);
      } else {
        const half = Math.floor(remaining / 2);
        slots.push(Math.min(STUDY_PLAN_MAX_MINUTES, half));
        const rest = remaining - Math.min(STUDY_PLAN_MAX_MINUTES, half);
        if (rest >= STUDY_PLAN_MIN_MINUTES) {
          slots.push(rest);
        }
      }
      break;
    }
    slots.push(base);
    remaining = afterBase;
  }

  return slots;
}

function buildBlockTitle(candidate: PlanTopicCandidate): string {
  const subject = sanitizeBlockTitle(candidate.subjectName);
  const topic = sanitizeBlockTitle(candidate.topicName);
  if (!topic || topic.toLowerCase() === subject.toLowerCase()) {
    return subject || 'Bloco de estudo';
  }
  if (!subject) {
    return topic;
  }
  return sanitizeBlockTitle(`${subject}: ${topic}`);
}

export function generateWeeklyPlan(input: GenerateWeeklyPlanInput): GenerateWeeklyPlanResult {
  if (!isValidCivilDate(input.weekStartDate)) {
    return {
      ok: false,
      error: 'Informe uma data inicial de semana válida (AAAA-MM-DD).',
    };
  }

  if (!Number.isInteger(input.dailyMinutes) || input.dailyMinutes < STUDY_PLAN_MIN_MINUTES) {
    return {
      ok: false,
      error: `A meta diária deve ser um número inteiro a partir de ${STUDY_PLAN_MIN_MINUTES} minutos.`,
    };
  }

  const validStudyDays = Array.from(new Set(input.studyDays)).filter(
    (day) => Number.isInteger(day) && day >= 0 && day <= 6,
  );
  if (validStudyDays.length === 0) {
    return {
      ok: false,
      error: 'Selecione ao menos um dia da semana na rotina para gerar o plano.',
    };
  }

  if (input.candidates.length === 0) {
    return {
      ok: false,
      error:
        'Nenhum tópico encontrado no edital ativo. Cadastre ou importe matérias e tópicos em Edital antes de gerar o plano.',
    };
  }

  const studyDaySet = new Set(validStudyDays);
  const orderedCandidates = [...input.candidates].sort((a, b) => {
    const byWeight = WEIGHT_PRIORITY_ORDER[a.weight] - WEIGHT_PRIORITY_ORDER[b.weight];
    if (byWeight !== 0) return byWeight;
    const byMilestones = a.completedMilestones - b.completedMilestones;
    if (byMilestones !== 0) return byMilestones;
    const bySubject = a.subjectName.localeCompare(b.subjectName, 'pt-BR');
    if (bySubject !== 0) return bySubject;
    return a.topicName.localeCompare(b.topicName, 'pt-BR');
  });

  const presentWeights = new Set<StudyBlockWeight>(orderedCandidates.map((item) => item.weight));
  const tierAssignedMinutes: Record<StudyBlockWeight, number> = {
    high: 0,
    medium: 0,
    low: 0,
  };
  const candidateAssignedCount = new Map<string, number>();
  const subjectAssignedCount = new Map<string, number>();

  const candidateKey = (c: PlanTopicCandidate) => `${c.subjectId}::${c.topicId ?? c.topicName}`;

  const pickNextCandidate = (
    slotMinutes: number,
    previousSubjectId: EntityId | null,
  ): PlanTopicCandidate => {
    const hasDifferentSubject =
      previousSubjectId !== null &&
      orderedCandidates.some((item) => item.subjectId !== previousSubjectId);

    const pool = hasDifferentSubject
      ? orderedCandidates.filter((item) => item.subjectId !== previousSubjectId)
      : orderedCandidates;

    // Pick weight tier closest to proportional target 3:2:1 among available tiers in pool.
    let bestWeight: StudyBlockWeight | null = null;
    let bestRatio = Number.POSITIVE_INFINITY;
    for (const weight of ['high', 'medium', 'low'] as const) {
      if (!presentWeights.has(weight)) continue;
      if (!pool.some((item) => item.weight === weight)) continue;
      const ratio =
        (tierAssignedMinutes[weight] + slotMinutes * 0.5) / TOPIC_WEIGHT_VALUES[weight];
      if (ratio < bestRatio - 1e-9) {
        bestRatio = ratio;
        bestWeight = weight;
      }
    }

    const tierPool = bestWeight ? pool.filter((item) => item.weight === bestWeight) : pool;

    let selected = tierPool[0] ?? orderedCandidates[0]!;
    for (const candidate of tierPool) {
      const selCount = candidateAssignedCount.get(candidateKey(selected)) ?? 0;
      const candCount = candidateAssignedCount.get(candidateKey(candidate)) ?? 0;
      if (candCount < selCount) {
        selected = candidate;
        continue;
      }
      if (candCount > selCount) continue;

      if (candidate.completedMilestones < selected.completedMilestones) {
        selected = candidate;
        continue;
      }
      if (candidate.completedMilestones > selected.completedMilestones) continue;

      const selSubjCount = subjectAssignedCount.get(selected.subjectId) ?? 0;
      const candSubjCount = subjectAssignedCount.get(candidate.subjectId) ?? 0;
      if (candSubjCount < selSubjCount) {
        selected = candidate;
      }
    }

    return selected;
  };

  const dailyDurations = buildDailyDurations(input.dailyMinutes);
  const blocks: StudyBlock[] = [];

  for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
    const plannedDate = addDaysToCivilDate(input.weekStartDate, dayOffset);
    const dayOfWeek = getCivilDayOfWeek(plannedDate);
    if (!studyDaySet.has(dayOfWeek)) {
      continue;
    }

    let previousSubjectId: EntityId | null = null;
    let dayMinutesUsed = 0;

    for (let slotIndex = 0; slotIndex < dailyDurations.length; slotIndex += 1) {
      const rawMinutes = dailyDurations[slotIndex];
      if (rawMinutes === undefined) continue;
      const remaining = input.dailyMinutes - dayMinutesUsed;
      const plannedMinutes = Math.min(rawMinutes, remaining);
      if (plannedMinutes < STUDY_PLAN_MIN_MINUTES) break;

      const chosen = pickNextCandidate(plannedMinutes, previousSubjectId);
      const key = candidateKey(chosen);

      tierAssignedMinutes[chosen.weight] += plannedMinutes;
      candidateAssignedCount.set(key, (candidateAssignedCount.get(key) ?? 0) + 1);
      subjectAssignedCount.set(
        chosen.subjectId,
        (subjectAssignedCount.get(chosen.subjectId) ?? 0) + 1,
      );
      previousSubjectId = chosen.subjectId;
      dayMinutesUsed += plannedMinutes;

      blocks.push({
        id: input.idGenerator.generate(),
        accountId: input.accountId,
        createdAt: input.nowIso,
        updatedAt: input.nowIso,
        deletedAt: null,
        revision: 1,
        examProfileId: input.examProfileId,
        subjectId: chosen.subjectId,
        ...(chosen.topicId ? { topicId: chosen.topicId } : {}),
        title: buildBlockTitle(chosen),
        plannedDate,
        plannedMinutes,
        weight: chosen.weight,
        status: 'pending',
        source: 'generated_auto',
        orderIndex: slotIndex,
      });
    }
  }

  return { ok: true, blocks };
}

export function computeWeeklyPlanSummary(
  blocks: readonly StudyBlock[],
  weekStartDate: string,
): WeeklyPlanSummary {
  const weekEndDate = isValidCivilDate(weekStartDate)
    ? addDaysToCivilDate(weekStartDate, 6)
    : weekStartDate;

  let totalPlannedMinutes = 0;
  let completedMinutes = 0;
  let pendingBlocks = 0;
  let completedBlocks = 0;
  let postponedBlocks = 0;

  for (const block of blocks) {
    if (block.deletedAt) continue;
    if (block.plannedDate < weekStartDate || block.plannedDate > weekEndDate) continue;

    totalPlannedMinutes += block.plannedMinutes;
    if (block.status === 'completed') {
      completedBlocks += 1;
      completedMinutes += block.plannedMinutes;
    } else if (block.status === 'postponed') {
      postponedBlocks += 1;
    } else {
      pendingBlocks += 1;
    }
  }

  const completionPercent =
    totalPlannedMinutes > 0
      ? Math.min(100, Math.round((completedMinutes / totalPlannedMinutes) * 100))
      : 0;

  return {
    weekStartDate,
    totalPlannedMinutes,
    completedMinutes,
    pendingBlocks,
    completedBlocks,
    postponedBlocks,
    completionPercent,
  };
}

export function applyAiPlanOrder(
  blocks: readonly StudyBlock[],
  orderedBlockIds: readonly string[],
  notesById?: Readonly<Record<string, string>>,
): readonly StudyBlock[] {
  const validIds = new Set(blocks.map((block) => block.id));
  const rank = new Map<string, number>();
  let index = 0;
  for (const id of orderedBlockIds) {
    if (validIds.has(id) && !rank.has(id)) {
      rank.set(id, index);
      index += 1;
    }
  }

  if (rank.size === 0) {
    return blocks;
  }

  const byDate = new Map<string, StudyBlock[]>();
  for (const block of blocks) {
    const group = byDate.get(block.plannedDate) ?? [];
    group.push(block);
    byDate.set(block.plannedDate, group);
  }

  const reordered: StudyBlock[] = [];
  for (const date of Array.from(byDate.keys()).sort()) {
    const group = byDate.get(date) ?? [];
    group.sort((a, b) => {
      const rankA = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rankB = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (rankA !== rankB) return rankA - rankB;
      return a.orderIndex - b.orderIndex;
    });
    for (let i = 0; i < group.length; i += 1) {
      const item = group[i]!;
      const rawNote = notesById?.[item.id]?.trim();
      const safeNote = rawNote ? sanitizeBlockTitle(rawNote) : undefined;
      reordered.push({
        ...item,
        source: 'generated_ai',
        orderIndex: i,
        ...(safeNote ? { notes: safeNote } : item.notes ? { notes: item.notes } : {}),
      });
    }
  }

  return reordered;
}
