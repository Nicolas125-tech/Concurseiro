import type { AiProviderKind, AiTaskKey } from '@guara/core';

export const PROVIDER_KIND_LABELS: Readonly<Record<AiProviderKind, string>> = {
  managed: 'IA inclusa',
  ollama: 'Ollama local',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  openrouter: 'OpenRouter',
  openai_compatible: 'OpenAI-compatible',
};

export const CONFIGURABLE_PROVIDER_KINDS: readonly AiProviderKind[] = [
  'ollama',
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
  'openai_compatible',
];

export const DEFAULT_MODEL_SUGGESTIONS: Readonly<Record<AiProviderKind, string>> = {
  managed: 'guara-inclusa',
  ollama: 'llama3.2',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-sonnet-latest',
  gemini: 'gemini-2.0-flash',
  openrouter: 'openai/gpt-4o-mini',
  openai_compatible: 'gpt-4o-mini',
};

export const TASK_KEY_META: readonly {
  readonly key: AiTaskKey;
  readonly label: string;
  readonly description: string;
}[] = [
  {
    key: 'syllabus_parse',
    label: 'Leitura de edital',
    description: 'Extrai matérias e tópicos do edital importado.',
  },
  {
    key: 'pdf_question_extract',
    label: 'Extração de provas em PDF',
    description: 'Organiza enunciados, alternativas e gabarito.',
  },
  {
    key: 'plan_generate',
    label: 'Geração de plano',
    description: 'Sugere blocos semanais equilibrados por peso.',
  },
  {
    key: 'learn_micro_lesson',
    label: 'Micro-lições',
    description: 'Cria explicações curtas e exercícios de fixação.',
  },
  {
    key: 'learn_reinforce',
    label: 'Reforço adaptativo',
    description: 'Ajusta revisão com base nos seus erros recentes.',
  },
  {
    key: 'explain_more',
    label: 'Explicar melhor',
    description: 'Aprofunda o comentário de uma questão sob demanda.',
  },
  {
    key: 'feynman_eval',
    label: 'Avaliação da explicação',
    description: 'Aponta lacunas na sua explicação ativa.',
  },
  {
    key: 'news_pill',
    label: 'Notas de atualidades',
    description: 'Resume fatos relevantes ligados ao seu edital.',
  },
];
