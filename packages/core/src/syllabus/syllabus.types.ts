import type { EntityId } from '../ports/storage.port';
import type {
  ExamTopicLinkRecord,
  StarterWeight,
  SubjectRecord,
  TopicMilestones,
  TopicRecord,
} from '../onboarding/starter-catalog.types';
import type { ExamProfileRecord } from '../settings/local-settings.types';

export type TopicWeight = StarterWeight;
export type { TopicMilestones };

export type ScoringMode = 'standard' | 'cebraspe';

export const ACTIVE_EXAM_PROFILE_SETTING_KEY = 'active_exam_profile';
export const EXAM_SUBJECTS_SETTING_PREFIX = 'syllabus_exam_subjects:';

export const MILESTONE_KEYS = [
  'theory',
  'questions',
  'review1',
  'review2',
  'review3',
] as const;

export type MilestoneKey = (typeof MILESTONE_KEYS)[number];

export const MILESTONE_LABELS: Readonly<Record<MilestoneKey, string>> = {
  theory: 'Teoria',
  questions: 'Questões',
  review1: 'Rev. 1',
  review2: 'Rev. 2',
  review3: 'Rev. 3',
};

export const TOPIC_WEIGHT_VALUES: Readonly<Record<TopicWeight, number>> = {
  high: 3,
  medium: 2,
  low: 1,
};

export const TOPIC_WEIGHT_LABELS: Readonly<Record<TopicWeight, string>> = {
  high: 'Alta',
  medium: 'Média',
  low: 'Baixa',
};

export interface ExamProfile extends ExamProfileRecord {
  readonly scoringMode?: ScoringMode;
  readonly cutoffScore?: number | null;
}

export interface Subject extends SubjectRecord {
  readonly key?: string;
}

export interface Topic extends TopicRecord {
  readonly key?: string;
}

export interface ExamTopicLink extends ExamTopicLinkRecord {
  readonly notes?: string;
}

export interface TopicSnapshotItem {
  readonly link: ExamTopicLink;
  readonly topic: Topic;
  readonly progress: number;
  readonly completedMilestones: number;
  readonly sharedExamCount: number;
  readonly sharedExamNames: readonly string[];
}

export interface SubjectSnapshotItem {
  readonly subject: Subject;
  readonly weight: TopicWeight;
  readonly progress: number;
  readonly topics: readonly TopicSnapshotItem[];
}

export interface ExamSyllabusSnapshot {
  readonly examProfile: ExamProfile;
  readonly examProgress: number;
  readonly totalTopics: number;
  readonly completedTopics: number;
  readonly subjects: readonly SubjectSnapshotItem[];
}

export interface TopicDetailSnapshot {
  readonly examProfile: ExamProfile;
  readonly subject: Subject;
  readonly topic: Topic;
  readonly link: ExamTopicLink;
  readonly progress: number;
  readonly completedMilestones: number;
  readonly sharedExamCount: number;
  readonly sharedExamNames: readonly string[];
}

export interface CatalogTopicSuggestion {
  readonly subjectId: EntityId;
  readonly subjectKey: string;
  readonly subjectName: string;
  readonly topicId: EntityId;
  readonly topicKey: string;
  readonly topicName: string;
  readonly weight: TopicWeight;
}

export function createEmptyMilestones(): TopicMilestones {
  return {
    theory: false,
    questions: false,
    review1: false,
    review2: false,
    review3: false,
  };
}

export function normalizeSlugKey(value: string): string {
  return value
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function resolveScoringMode(
  exam: Pick<ExamProfile, 'scoringMode' | 'questionFormat'>,
): ScoringMode {
  if (exam.scoringMode === 'cebraspe' || exam.scoringMode === 'standard') {
    return exam.scoringMode;
  }
  return exam.questionFormat === 'cebraspe' ? 'cebraspe' : 'standard';
}

export function getSubjectCanonicalKey(subject: Pick<Subject, 'canonicalKey' | 'key' | 'name'>): string {
  return subject.canonicalKey || subject.key || normalizeSlugKey(subject.name);
}

export function getTopicCanonicalKey(
  subjectKey: string,
  topic: Pick<Topic, 'canonicalKey' | 'key' | 'name'>,
): string {
  if (topic.canonicalKey) {
    return topic.canonicalKey;
  }
  const slug = topic.key || normalizeSlugKey(topic.name);
  return `${subjectKey}:${slug}`;
}

export function isValidSyllabusIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}
