import {
  MILESTONE_KEYS,
  TOPIC_WEIGHT_LABELS,
  TOPIC_WEIGHT_VALUES,
  type ExamTopicLink,
  type TopicMilestones,
  type TopicWeight,
} from './syllabus.types';

export function getWeightNumericValue(weight: TopicWeight): number {
  return TOPIC_WEIGHT_VALUES[weight];
}

export function getWeightLabel(weight: TopicWeight): string {
  return TOPIC_WEIGHT_LABELS[weight];
}

export function countCompletedMilestones(milestones: TopicMilestones): number {
  let count = 0;
  for (const key of MILESTONE_KEYS) {
    if (milestones[key]) {
      count += 1;
    }
  }
  return count;
}

export function topicProgress(milestones: TopicMilestones): number {
  return (countCompletedMilestones(milestones) / MILESTONE_KEYS.length) * 100;
}

function computeWeightedProgress(
  links: readonly Pick<ExamTopicLink, 'weight' | 'milestones'>[],
): number {
  if (links.length === 0) {
    return 0;
  }
  let weightedSum = 0;
  let totalWeight = 0;
  for (const link of links) {
    const w = getWeightNumericValue(link.weight);
    weightedSum += topicProgress(link.milestones) * w;
    totalWeight += w;
  }
  if (totalWeight === 0) {
    return 0;
  }
  return Math.round(weightedSum / totalWeight);
}

export function subjectProgress(
  links: readonly Pick<ExamTopicLink, 'weight' | 'milestones'>[],
): number {
  return computeWeightedProgress(links);
}

export function examProgress(
  links: readonly Pick<ExamTopicLink, 'weight' | 'milestones' | 'deletedAt'>[],
): number {
  const activeLinks = links.filter((link) => !link.deletedAt);
  return computeWeightedProgress(activeLinks);
}

export function mergeMilestonesUnion(
  base: TopicMilestones,
  incoming: TopicMilestones,
): TopicMilestones {
  return {
    theory: base.theory || incoming.theory,
    questions: base.questions || incoming.questions,
    review1: base.review1 || incoming.review1,
    review2: base.review2 || incoming.review2,
    review3: base.review3 || incoming.review3,
  };
}
