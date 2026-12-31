import type { EntityId, EntityRecord } from '../ports/storage.port';

export type StarterArea =
  | 'tribunais'
  | 'policial'
  | 'fiscal'
  | 'administrativo'
  | 'bancario';

export type StarterWeight = 'high' | 'medium' | 'low';

export interface StarterTopicSeed {
  readonly key: string;
  readonly name: string;
  readonly weight: StarterWeight;
}

export interface StarterSubjectSeed {
  readonly key: string;
  readonly name: string;
  readonly weight: StarterWeight;
  readonly topics: readonly StarterTopicSeed[];
}

export interface StarterExamTemplate {
  readonly id: string;
  readonly area: StarterArea;
  readonly label: string;
  readonly defaultBoard: string;
  readonly scoringMode: 'standard' | 'cebraspe';
  readonly level: 'medio' | 'superior';
  readonly summary: string;
  readonly subjects: readonly StarterSubjectSeed[];
}

export interface StarterSampleQuestion {
  readonly key: string;
  readonly area: StarterArea;
  readonly board: string;
  readonly year: number;
  readonly organ: string;
  readonly role: string;
  readonly subjectKey: string;
  readonly topicKey: string;
  readonly statement: string;
  readonly answerKey: string;
  readonly sourceUrl: string;
}

export interface StarterPublicPack {
  readonly id: 'starter-public-v1';
  readonly label: string;
  readonly description: string;
  readonly isRemovable: true;
  readonly items: readonly StarterSampleQuestion[];
}

export interface TopicMilestones {
  readonly theory: boolean;
  readonly questions: boolean;
  readonly review1: boolean;
  readonly review2: boolean;
  readonly review3: boolean;
}

export interface SubjectRecord extends EntityRecord {
  readonly canonicalKey: string;
  readonly name: string;
  readonly weight: StarterWeight;
}

export interface TopicRecord extends EntityRecord {
  readonly subjectId: EntityId;
  readonly canonicalKey: string;
  readonly name: string;
  readonly weight: StarterWeight;
}

export interface ExamTopicLinkRecord extends EntityRecord {
  readonly examProfileId: EntityId;
  readonly subjectId: EntityId;
  readonly topicId: EntityId;
  readonly canonicalKey: string;
  readonly weight: StarterWeight;
  readonly decoupled: boolean;
  readonly milestones: TopicMilestones;
}

export interface StarterQuestionRecord extends EntityRecord {
  readonly canonicalKey: string;
  readonly sourcePackId: string;
  readonly isRemovable: boolean;
  readonly area: StarterArea;
  readonly board: string;
  readonly year: number;
  readonly organ: string;
  readonly role: string;
  readonly subjectKey: string;
  readonly topicKey: string;
  readonly statement: string;
  readonly answerKey: string;
  readonly sourceUrl: string;
  readonly answerStatus: 'valid' | 'annulled' | 'changed';
}
