import type {
  StarterExamTemplate,
  StarterPublicPack,
  StarterSubjectSeed,
} from './starter-catalog.types';

const LINGUA_PORTUGUESA_CORE: StarterSubjectSeed = {
  key: 'lingua-portuguesa',
  name: 'Língua Portuguesa',
  weight: 'high',
  topics: [
    { key: 'interpretacao-de-texto', name: 'Compreensão e interpretação de textos', weight: 'high' },
    { key: 'concordancia-regencia', name: 'Concordância e regência', weight: 'high' },
    { key: 'crase-pontuacao', name: 'Emprego da crase e pontuação', weight: 'medium' },
  ],
};

const DIREITO_CONSTITUCIONAL_CORE: StarterSubjectSeed = {
  key: 'direito-constitucional',
  name: 'Direito Constitucional',
  weight: 'high',
  topics: [
    { key: 'direitos-fundamentais', name: 'Direitos e garantias fundamentais', weight: 'high' },
    { key: 'organizacao-do-estado', name: 'Organização político-administrativa', weight: 'medium' },
    { key: 'administracao-publica-cf', name: 'Administração pública na Constituição', weight: 'high' },
  ],
};

const DIREITO_ADMINISTRATIVO_CORE: StarterSubjectSeed = {
  key: 'direito-administrativo',
  name: 'Direito Administrativo',
  weight: 'high',
  topics: [
    { key: 'principios-e-atos', name: 'Princípios e atos administrativos', weight: 'high' },
    { key: 'licitacoes-contratos', name: 'Licitações e contratos administrativos', weight: 'high' },
    { key: 'poderes-administrativos', name: 'Poderes e responsabilidade civil do Estado', weight: 'medium' },
  ],
};

const RACIOCINIO_LOGICO_CORE: StarterSubjectSeed = {
  key: 'raciocinio-logico',
  name: 'Raciocínio Lógico',
  weight: 'medium',
  topics: [
    { key: 'logica-proposicional', name: 'Lógica proposicional e equivalências', weight: 'high' },
    { key: 'analise-combinatoria', name: 'Contagem e probabilidade', weight: 'medium' },
    { key: 'porcentagem-proporcao', name: 'Razão, proporção e porcentagem', weight: 'medium' },
  ],
};

const INFORMATICA_CORE: StarterSubjectSeed = {
  key: 'informatica',
  name: 'Informática',
  weight: 'medium',
  topics: [
    { key: 'redes-seguranca', name: 'Redes e segurança da informação', weight: 'high' },
    { key: 'planilhas-editores', name: 'Planilhas eletrônicas e editores de texto', weight: 'medium' },
    { key: 'sistemas-operacionais', name: 'Sistemas operacionais e organização de arquivos', weight: 'low' },
  ],
};

export const STARTER_EXAM_TEMPLATES: readonly StarterExamTemplate[] = [
  {
    id: 'starter-tribunais',
    area: 'tribunais',
    label: 'Tribunais',
    defaultBoard: 'FCC',
    scoringMode: 'standard',
    level: 'superior',
    summary: 'Base curricular para técnico e analista judiciário com foco jurídico e português.',
    subjects: [
      LINGUA_PORTUGUESA_CORE,
      DIREITO_CONSTITUCIONAL_CORE,
      DIREITO_ADMINISTRATIVO_CORE,
      {
        key: 'direito-processual-civil',
        name: 'Direito Processual Civil',
        weight: 'high',
        topics: [
          { key: 'normas-fundamentais-cpc', name: 'Normas fundamentais e jurisdição', weight: 'high' },
          { key: 'atos-e-prazos-processuais', name: 'Atos, comunicação e prazos processuais', weight: 'high' },
          { key: 'recursos-civeis', name: 'Noções de tutela e recursos', weight: 'medium' },
        ],
      },
      {
        key: 'direito-civil',
        name: 'Direito Civil',
        weight: 'medium',
        topics: [
          { key: 'lindb-e-pessoas', name: 'Lei de Introdução e pessoas naturais', weight: 'medium' },
          { key: 'negocio-juridico', name: 'Fatos e negócios jurídicos', weight: 'high' },
          { key: 'obrigacoes-contratos', name: 'Noções de obrigações e contratos', weight: 'medium' },
        ],
      },
    ],
  },
  {
    id: 'starter-policial',
    area: 'policial',
    label: 'Policial',
    defaultBoard: 'Cebraspe',
    scoringMode: 'cebraspe',
    level: 'superior',
    summary: 'Matriz para carreiras policiais com penal, processo penal, constitucional e informática.',
    subjects: [
      LINGUA_PORTUGUESA_CORE,
      DIREITO_CONSTITUCIONAL_CORE,
      DIREITO_ADMINISTRATIVO_CORE,
      {
        key: 'direito-penal',
        name: 'Direito Penal',
        weight: 'high',
        topics: [
          { key: 'aplicacao-lei-penal', name: 'Aplicação da lei penal e teoria do crime', weight: 'high' },
          { key: 'crimes-contra-administracao', name: 'Crimes contra a administração pública', weight: 'high' },
          { key: 'crimes-contra-pessoa-patrimonio', name: 'Crimes contra a pessoa e o patrimônio', weight: 'medium' },
        ],
      },
      {
        key: 'direito-processual-penal',
        name: 'Direito Processual Penal',
        weight: 'high',
        topics: [
          { key: 'inquerito-policial', name: 'Inquérito policial e ação penal', weight: 'high' },
          { key: 'provas-processo-penal', name: 'Provas no processo penal', weight: 'high' },
          { key: 'prisoes-cautelares', name: 'Prisão em flagrante, preventiva e temporária', weight: 'medium' },
        ],
      },
      INFORMATICA_CORE,
    ],
  },
  {
    id: 'starter-fiscal',
    area: 'fiscal',
    label: 'Fiscal',
    defaultBoard: 'FGV',
    scoringMode: 'standard',
    level: 'superior',
    summary: 'Estrutura inicial para área fiscal unindo tributário, contabilidade, auditoria e direito.',
    subjects: [
      LINGUA_PORTUGUESA_CORE,
      DIREITO_CONSTITUCIONAL_CORE,
      DIREITO_ADMINISTRATIVO_CORE,
      {
        key: 'direito-tributario',
        name: 'Direito Tributário',
        weight: 'high',
        topics: [
          { key: 'sistema-tributario-nacional', name: 'Princípios e limitações ao poder de tributar', weight: 'high' },
          { key: 'obrigacao-credito-tributario', name: 'Obrigação e crédito tributário', weight: 'high' },
          { key: 'suspensao-extincao-exclusao', name: 'Suspensão, extinção e exclusão do crédito', weight: 'high' },
        ],
      },
      {
        key: 'contabilidade-geral',
        name: 'Contabilidade Geral',
        weight: 'high',
        topics: [
          { key: 'patrimonio-balanco', name: 'Patrimônio e balanço patrimonial', weight: 'high' },
          { key: 'dre-lancamentos', name: 'Escrituração e demonstração do resultado', weight: 'high' },
          { key: 'cpc-estoques-imobilizado', name: 'Avaliação de estoques e ativo imobilizado', weight: 'medium' },
        ],
      },
      RACIOCINIO_LOGICO_CORE,
    ],
  },
  {
    id: 'starter-administrativo',
    area: 'administrativo',
    label: 'Administrativo',
    defaultBoard: 'Cebraspe',
    scoringMode: 'standard',
    level: 'medio',
    summary: 'Plano essencial para cargos administrativos com gestão pública, redação oficial e lógica.',
    subjects: [
      LINGUA_PORTUGUESA_CORE,
      DIREITO_CONSTITUCIONAL_CORE,
      DIREITO_ADMINISTRATIVO_CORE,
      {
        key: 'administracao-geral-publica',
        name: 'Administração Geral e Pública',
        weight: 'high',
        topics: [
          { key: 'processo-administrativo-gestao', name: 'Planejamento, organização, direção e controle', weight: 'high' },
          { key: 'gestao-de-pessoas', name: 'Gestão de pessoas e desempenho', weight: 'medium' },
          { key: 'governanca-atendimento', name: 'Governança e qualidade no atendimento', weight: 'medium' },
        ],
      },
      RACIOCINIO_LOGICO_CORE,
      INFORMATICA_CORE,
    ],
  },
  {
    id: 'starter-bancario',
    area: 'bancario',
    label: 'Bancário',
    defaultBoard: 'Cesgranrio',
    scoringMode: 'standard',
    level: 'medio',
    summary: 'Matriz inicial para instituições financeiras com conhecimentos bancários e matemática financeira.',
    subjects: [
      LINGUA_PORTUGUESA_CORE,
      {
        key: 'conhecimentos-bancarios',
        name: 'Conhecimentos Bancários',
        weight: 'high',
        topics: [
          { key: 'sistema-financeiro-nacional', name: 'Estrutura do Sistema Financeiro Nacional', weight: 'high' },
          { key: 'politica-monetaria-cambio', name: 'Política monetária, câmbio e juros', weight: 'high' },
          { key: 'produtos-servicos-bancarios', name: 'Produtos, crédito e prevenção à lavagem de dinheiro', weight: 'medium' },
        ],
      },
      {
        key: 'matematica-financeira',
        name: 'Matemática Financeira',
        weight: 'high',
        topics: [
          { key: 'juros-simples-compostos', name: 'Juros simples e compostos', weight: 'high' },
          { key: 'sistemas-amortizacao', name: 'Sistemas de amortização Price e SAC', weight: 'medium' },
          { key: 'taxas-equivalentes', name: 'Taxas nominais, efetivas e equivalentes', weight: 'medium' },
        ],
      },
      {
        key: 'vendas-negociacao',
        name: 'Atendimento e Negociação',
        weight: 'medium',
        topics: [
          { key: 'tecnicas-vendas-servicos', name: 'Técnicas de vendas e relacionamento', weight: 'medium' },
          { key: 'codigo-defesa-consumidor', name: 'Noções de proteção ao consumidor bancário', weight: 'medium' },
        ],
      },
      INFORMATICA_CORE,
    ],
  },
];

export const STARTER_PUBLIC_SAMPLE_PACK: StarterPublicPack = {
  id: 'starter-public-v1',
  label: 'Pacote inicial de questões públicas',
  description:
    'Habilita o vínculo do pacote público oficial removível. Nenhum item de terceiros é pré-embutido neste modo local.',
  isRemovable: true,
  items: [],
};

export function findStarterTemplateById(id: string): StarterExamTemplate | undefined {
  return STARTER_EXAM_TEMPLATES.find((template) => template.id === id);
}
