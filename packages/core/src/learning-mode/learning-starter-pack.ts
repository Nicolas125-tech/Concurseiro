import type { MicroCard, MiniExercise } from './learning-mode.types';

export interface StarterOfflineLessonTemplate {
  readonly templateKey: string;
  readonly defaultCacheKey: string;
  readonly subjectKeywords: readonly string[];
  readonly topicKeywords: readonly string[];
  readonly title: string;
  readonly estimatedMinutes: number;
  readonly cards: readonly MicroCard[];
  readonly exercises: readonly MiniExercise[];
}

export const STARTER_OFFLINE_LESSONS: readonly StarterOfflineLessonTemplate[] = [
  {
    templateKey: 'adm-limpe',
    defaultCacheKey: 'starter:adm:limpe',
    subjectKeywords: ['administrativo', 'adm'],
    topicKeywords: ['principio', 'limpe', 'administracao'],
    title: 'Princípios da Administração Pública (LIMPE)',
    estimatedMinutes: 4,
    cards: [
      {
        id: 'starter-limpe-card-1',
        title: 'Núcleo do art. 37 da Constituição',
        body: 'Legalidade, Impessoalidade, Moralidade, Publicidade e Eficiência orientam toda a administração direta e indireta.',
      },
      {
        id: 'starter-limpe-card-2',
        title: 'Atenção à legalidade administrativa',
        body: 'Enquanto o particular pode fazer tudo o que a lei não proíbe, o agente público só age quando há previsão ou autorização legal.',
      },
    ],
    exercises: [
      {
        id: 'starter-limpe-ex-1',
        origin: 'learning_fixation',
        format: 'mcq_commented',
        prompt: 'Qual princípio proíbe promoção pessoal de autoridade com recursos públicos?',
        options: ['Impessoalidade', 'Eficiência', 'Publicidade', 'Autotutela'],
        correctAnswer: 'Impessoalidade',
        hint: 'Pense na finalidade pública acima do nome do gestor.',
        explanationDetailed:
          'Passo a passo: a impessoalidade exige que os atos sejam atribuídos ao órgão, e não ao agente público. Por isso, a publicidade oficial não pode usar nomes ou símbolos de promoção pessoal.',
        explanationConcise: 'Impessoalidade veda promoção pessoal (art. 37, §1º, CF).',
      },
      {
        id: 'starter-limpe-ex-2',
        origin: 'learning_fixation',
        format: 'true_false',
        prompt: 'A publicidade é a regra na Administração Pública, admitindo-se sigilo apenas nas hipóteses previstas em lei.',
        options: ['Certo', 'Errado'],
        correctAnswer: 'Certo',
        hint: 'Lembre-se do controle social e da segurança da sociedade e do Estado.',
        explanationDetailed:
          'Passo a passo: atos públicos devem ser divulgados para permitir controle externo e social. O sigilo só é legítimo em situações específicas, como intimidade ou segurança nacional.',
        explanationConcise: 'Publicidade é regra; sigilo é exceção legal.',
      },
      {
        id: 'starter-limpe-ex-3',
        origin: 'learning_fixation',
        format: 'fill_blank_chips',
        prompt: 'O princípio da ___ busca qualidade e economicidade nos serviços públicos.',
        chips: ['eficiência', 'omissão', 'sigilo'],
        correctAnswer: 'eficiência',
        hint: 'Foi incluído expressamente no art. 37 pela Emenda Constitucional 19/1998.',
        explanationDetailed:
          'Passo a passo: o princípio da eficiência impõe rendimento funcional, economia de recursos e atendimento adequado ao cidadão.',
        explanationConcise: 'Eficiência exige desempenho e economicidade.',
      },
    ],
  },
  {
    templateKey: 'const-direitos',
    defaultCacheKey: 'starter:const:direitos',
    subjectKeywords: ['constitucional', 'const'],
    topicKeywords: ['direito', 'fundamental', 'garantia', 'art. 5', 'principio'],
    title: 'Direitos e garantias fundamentais: visão essencial',
    estimatedMinutes: 3,
    cards: [
      {
        id: 'starter-const-card-1',
        title: 'Direitos vs. garantias',
        body: 'Direitos são bens protegidos pela Constituição (vida, liberdade, igualdade). Garantias são instrumentos que asseguram esses direitos (habeas corpus, mandado de segurança).',
      },
      {
        id: 'starter-const-card-2',
        title: 'Aplicação imediata',
        body: 'As normas definidoras de direitos e garantias fundamentais têm aplicação imediata (art. 5º, §1º, CF).',
      },
    ],
    exercises: [
      {
        id: 'starter-const-ex-1',
        origin: 'learning_fixation',
        format: 'true_false',
        prompt: 'Direitos fundamentais são absolutos e não admitem ponderação em casos concretos.',
        options: ['Certo', 'Errado'],
        correctAnswer: 'Errado',
        hint: 'Pense em situações em que dois direitos entram em tensão.',
        explanationDetailed:
          'Passo a passo: direitos fundamentais podem ser restringidos ou ponderados quando colidem com outros direitos ou interesses constitucionais, respeitando o núcleo essencial e a proporcionalidade.',
        explanationConcise: 'Não são absolutos: sujeitam-se à ponderação proporcional.',
      },
      {
        id: 'starter-const-ex-2',
        origin: 'learning_fixation',
        format: 'fill_blank_chips',
        prompt: 'O ___ protege a liberdade de locomoção contra ilegalidade ou abuso de poder.',
        chips: ['habeas corpus', 'habeas data', 'mandado de injunção'],
        correctAnswer: 'habeas corpus',
        hint: 'É o remédio voltado ao direito de ir e vir.',
        explanationDetailed:
          'Passo a passo: habeas corpus tutela a liberdade de locomoção; habeas data protege informações pessoais em bancos públicos; mandado de injunção supre omissão normativa.',
        explanationConcise: 'Habeas corpus protege a liberdade de locomoção.',
      },
    ],
  },
];

function normalizeKeywordText(value: string): string {
  return value
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function findStarterOfflineLesson(params: {
  readonly cacheKey?: string;
  readonly subjectName?: string;
  readonly topicName?: string;
  readonly starterLessons?: readonly StarterOfflineLessonTemplate[];
}): StarterOfflineLessonTemplate | null {
  const pool = params.starterLessons ?? STARTER_OFFLINE_LESSONS;
  if (params.cacheKey) {
    const exact = pool.find((item) => item.defaultCacheKey === params.cacheKey);
    if (exact) {
      return exact;
    }
  }

  const normalizedSubject = params.subjectName ? normalizeKeywordText(params.subjectName) : '';
  const normalizedTopic = params.topicName ? normalizeKeywordText(params.topicName) : '';

  for (const item of pool) {
    const topicHit =
      normalizedTopic.length > 0 &&
      item.topicKeywords.some((kw) => normalizedTopic.includes(kw));
    const subjectHit =
      normalizedSubject.length > 0 &&
      item.subjectKeywords.some((kw) => normalizedSubject.includes(kw));
    if (topicHit && subjectHit) {
      return item;
    }
  }

  if (normalizedSubject.length > 0) {
    const bySubject = pool.find((item) =>
      item.subjectKeywords.some((kw) => normalizedSubject.includes(kw)),
    );
    if (bySubject) {
      return bySubject;
    }
  }

  return null;
}
