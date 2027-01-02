export const STORAGE_SCHEMA_VERSION = 14;
export const DEFAULT_STORAGE_DB_NAME = 'guara_local_db';

export const DOMAIN_COLLECTIONS = [
  'app_settings',
  'exam_profiles',
  'subjects',
  'topics',
  'exam_topic_links',
  'session_logs',
  'xp_events',
  'activities',
  'ai_provider_configs',
  'ai_task_routes',
  'exam_packages',
  'shared_passages',
  'questions',
  'question_assets',
  'study_blocks',
  'question_attempts',
  'question_reports',
  'mock_exam_runs',
  'error_entries',
  'flashcard_decks',
  'flashcards',
  'learning_lesson_cache',
  'learning_progress',
  'taxonomy_aliases',
] as const;

export type DomainCollectionName = (typeof DOMAIN_COLLECTIONS)[number];

export const APPEND_ONLY_COLLECTIONS: ReadonlySet<DomainCollectionName> = new Set([
  'session_logs',
  'xp_events',
  'question_attempts',
]);

export const CANONICAL_KEY_COLLECTIONS: ReadonlySet<DomainCollectionName> = new Set([
  'questions',
  'subjects',
  'topics',
  'exam_topic_links',
]);

const DOMAIN_COLLECTION_SET: ReadonlySet<string> = new Set(DOMAIN_COLLECTIONS);

export const V1_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  app_settings: 'id, &[accountId+key], accountId, updatedAt',
  exam_profiles: 'id, accountId, status, updatedAt, [accountId+updatedAt]',
  subjects: 'id, accountId, updatedAt, [accountId+updatedAt]',
  topics: 'id, accountId, subjectId, updatedAt, [accountId+updatedAt]',
  exam_topic_links: 'id, accountId, examProfileId, topicId, updatedAt, [accountId+updatedAt]',
  session_logs: 'id, accountId, startedAt, &[accountId+idempotencyKey], [accountId+updatedAt]',
  xp_events: 'id, accountId, &[accountId+idempotencyKey], [accountId+updatedAt]',
  activities: 'id, accountId, status, createdAt, [accountId+updatedAt]',
  sync_outbox: 'id, accountId, status, idempotencyKey, createdAt, [accountId+status]',
  schema_migrations: 'version, appliedAt, checksum',
};

export const V2_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V1_STORE_DEFINITIONS,
  ai_provider_configs: 'id, accountId, kind, enabled, updatedAt, [accountId+updatedAt]',
  ai_task_routes: 'id, accountId, &[accountId+taskKey], updatedAt, [accountId+updatedAt]',
};

export const V3_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V2_STORE_DEFINITIONS,
  questions: 'id, accountId, &[accountId+canonicalKey], [accountId+sourcePackId], [accountId+updatedAt]',
};

export const V4_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V3_STORE_DEFINITIONS,
  subjects: 'id, accountId, &[accountId+canonicalKey], updatedAt, [accountId+updatedAt]',
  topics: 'id, accountId, subjectId, &[accountId+canonicalKey], updatedAt, [accountId+updatedAt]',
  exam_topic_links:
    'id, accountId, examProfileId, topicId, &[accountId+canonicalKey], [accountId+examProfileId], [accountId+topicId], updatedAt, [accountId+updatedAt]',
};

export const V5_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V4_STORE_DEFINITIONS,
  exam_packages:
    'id, accountId, [accountId+enabled], [accountId+board+year], updatedAt, [accountId+updatedAt]',
  shared_passages: 'id, accountId, [accountId+examPackageId], updatedAt, [accountId+updatedAt]',
  questions:
    'id, accountId, &[accountId+contentHash], &[accountId+canonicalKey], [accountId+sourcePackId], [accountId+examPackageId], [accountId+subjectId], [accountId+topicId], updatedAt, [accountId+updatedAt]',
  question_assets: 'id, accountId, &[accountId+objectKey], updatedAt, [accountId+updatedAt]',
};

export const V6_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V5_STORE_DEFINITIONS,
  study_blocks:
    'id, accountId, [accountId+examProfileId+plannedDate], [accountId+examProfileId+status], updatedAt',
};

export const V7_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V6_STORE_DEFINITIONS,
  question_attempts:
    'id, accountId, &[accountId+idempotencyKey], [accountId+examProfileId+questionId], [accountId+subjectId], createdAt',
  question_reports: 'id, accountId, [accountId+questionId], [accountId+status], createdAt',
};

export const V8_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V7_STORE_DEFINITIONS,
  mock_exam_runs:
    'id, accountId, &[accountId+idempotencyKey], [accountId+examProfileId+status], [accountId+examProfileId+startedAt], updatedAt',
};

export const V9_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V8_STORE_DEFINITIONS,
  error_entries:
    'id, accountId, &[accountId+idempotencyKey], [accountId+status+nextReviewDate], [accountId+subjectId+topicId], [accountId+reason], updatedAt',
};

export const V10_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V9_STORE_DEFINITIONS,
  flashcard_decks: 'id, accountId, [accountId+subjectId], updatedAt',
  flashcards:
    'id, accountId, &[accountId+idempotencyKey], [accountId+deckId], [accountId+topicId], [accountId+nextReviewDate], updatedAt',
};

export const V11_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V10_STORE_DEFINITIONS,
  session_logs:
    'id, accountId, startedAt, &[accountId+idempotencyKey], [accountId+subjectId], [accountId+startedAt], [accountId+updatedAt], mode',
};

export const V12_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V11_STORE_DEFINITIONS,
  xp_events:
    'id, accountId, &[accountId+idempotencyKey], [accountId+source], [accountId+civilDate], [accountId+updatedAt], createdAt',
};

export const V13_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V12_STORE_DEFINITIONS,
  learning_lesson_cache:
    'id, accountId, &[accountId+cacheKey], [accountId+topicId], [accountId+kind], createdAt',
  learning_progress:
    'id, accountId, &[accountId+topicId], [accountId+masteryLevel], updatedAt',
};

export const V14_STORE_DEFINITIONS: Readonly<Record<string, string>> = {
  ...V13_STORE_DEFINITIONS,
  questions:
    'id, accountId, &[accountId+contentHash], &[accountId+canonicalKey], [accountId+sourcePackId], [accountId+examPackageId], [accountId+subjectId], [accountId+topicId], [accountId+boardKey+year], [accountId+agencyKey], [accountId+roleKey], [accountId+answerStatus], [accountId+subjectKey+topicKey], updatedAt, [accountId+updatedAt]',
  taxonomy_aliases:
    'id, accountId, &[accountId+dimension+aliasKey], [accountId+dimension+canonicalKey], updatedAt',
};

export function assertDomainCollection(collection: string): DomainCollectionName {
  if (!DOMAIN_COLLECTION_SET.has(collection)) {
    throw new Error(`Coleção de armazenamento desconhecida: "${collection}".`);
  }
  return collection as DomainCollectionName;
}

export function getStoreDefinitionsForVersion(
  version: number,
): Readonly<Record<string, string>> {
  if (version < 1) {
    throw new Error(`Versão de schema inválida: ${version}.`);
  }
  if (version === 1) {
    return V1_STORE_DEFINITIONS;
  }
  if (version === 2) {
    return V2_STORE_DEFINITIONS;
  }
  if (version === 3) {
    return V3_STORE_DEFINITIONS;
  }
  if (version === 4) {
    return V4_STORE_DEFINITIONS;
  }
  if (version === 5) {
    return V5_STORE_DEFINITIONS;
  }
  if (version === 6) {
    return V6_STORE_DEFINITIONS;
  }
  if (version === 7) {
    return V7_STORE_DEFINITIONS;
  }
  if (version === 8) {
    return V8_STORE_DEFINITIONS;
  }
  if (version === 9) {
    return V9_STORE_DEFINITIONS;
  }
  if (version === 10) {
    return V10_STORE_DEFINITIONS;
  }
  if (version === 11) {
    return V11_STORE_DEFINITIONS;
  }
  if (version === 12) {
    return V12_STORE_DEFINITIONS;
  }
  if (version === 13) {
    return V13_STORE_DEFINITIONS;
  }
  return V14_STORE_DEFINITIONS;
}
