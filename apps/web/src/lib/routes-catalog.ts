export type RouteGroup =
  | 'Acesso'
  | 'Início guiado'
  | 'Hoje'
  | 'Estudar'
  | 'Revisar'
  | 'Edital'
  | 'Mundo'
  | 'Sistema'
  | 'Configurações';

export interface RouteMeta {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly group: RouteGroup;
  readonly description: string;
  readonly zen?: boolean;
  readonly primaryCta?: {
    readonly label: string;
    readonly to: string;
  };
  readonly secondaryCta?: {
    readonly label: string;
    readonly to: string;
  };
}

export interface SidebarNavItem {
  readonly id: string;
  readonly label: string;
  readonly to: string;
  readonly shortcut: string;
  readonly icon: 'home' | 'study' | 'review' | 'syllabus' | 'world' | 'stats' | 'settings';
}

export interface SettingsCategoryMeta {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly description: string;
}

export const ROUTES_CATALOG: readonly RouteMeta[] = [
  {
    id: 'T-01',
    path: '/acesso',
    title: 'Boas-vindas e acesso',
    group: 'Acesso',
    description: 'Escolha entrar, criar conta ou iniciar imediatamente no modo local neste dispositivo.',
  },
  {
    id: 'T-02',
    path: '/acesso/entrar',
    title: 'Entrar',
    group: 'Acesso',
    description: 'Acesso com conta conectada para sincronizar seu progresso entre dispositivos.',
    primaryCta: { label: 'Voltar para boas-vindas', to: '/acesso' },
  },
  {
    id: 'T-03',
    path: '/acesso/criar-conta',
    title: 'Criar conta',
    group: 'Acesso',
    description: 'Ativação de conta na nuvem ficará disponível quando a sincronização estiver conectada.',
    primaryCta: { label: 'Voltar para boas-vindas', to: '/acesso' },
  },
  {
    id: 'T-04',
    path: '/acesso/verificar-email',
    title: 'Verificação de e-mail',
    group: 'Acesso',
    description: 'Confirmação de endereço por código numérico para contas em nuvem.',
    primaryCta: { label: 'Voltar para boas-vindas', to: '/acesso' },
  },
  {
    id: 'T-05',
    path: '/acesso/recuperar',
    title: 'Recuperar senha',
    group: 'Acesso',
    description: 'Solicite um código de recuperação para contas conectadas.',
    primaryCta: { label: 'Voltar para entrar', to: '/acesso/entrar' },
  },
  {
    id: 'T-06',
    path: '/acesso/recuperar/codigo',
    title: 'Confirmar código',
    group: 'Acesso',
    description: 'Validação do código de recuperação enviado ao e-mail cadastrado.',
    primaryCta: { label: 'Voltar para recuperar', to: '/acesso/recuperar' },
  },
  {
    id: 'T-07',
    path: '/acesso/recuperar/nova-senha',
    title: 'Nova senha',
    group: 'Acesso',
    description: 'Definição de uma nova senha com opção de desconectar outros dispositivos.',
    primaryCta: { label: 'Voltar para entrar', to: '/acesso/entrar' },
  },
  {
    id: 'T-08',
    path: '/acesso/recuperar/concluido',
    title: 'Senha atualizada',
    group: 'Acesso',
    description: 'Confirmação de alteração de senha com retorno rápido ao acesso.',
    primaryCta: { label: 'Ir para entrar', to: '/acesso/entrar' },
  },
  {
    id: 'T-09',
    path: '/acesso/2fa',
    title: 'Verificação em dois fatores',
    group: 'Acesso',
    description: 'Confirmação adicional por código autenticador para proteção da conta.',
    primaryCta: { label: 'Voltar para entrar', to: '/acesso/entrar' },
  },
  {
    id: 'T-10',
    path: '/acesso/contas',
    title: 'Trocar de conta',
    group: 'Acesso',
    description: 'Alterne entre contas salvas neste dispositivo ou permaneça no modo local.',
    primaryCta: { label: 'Ir para Hoje', to: '/hoje' },
  },
  {
    id: 'T-11',
    path: '/acesso/reconectar',
    title: 'Reconectar sessão',
    group: 'Acesso',
    description: 'Reautentique sua sessão preservando todo o histórico salvo localmente.',
    primaryCta: { label: 'Continuar no modo local', to: '/hoje' },
  },
  {
    id: 'T-12',
    path: '/conta/sair',
    title: 'Sair da conta',
    group: 'Acesso',
    description: 'Confirmação segura de encerramento com verificação de pendências locais.',
    primaryCta: { label: 'Voltar para Hoje', to: '/hoje' },
  },
  {
    id: 'T-13',
    path: '/conta/excluir',
    title: 'Apagar dados locais',
    group: 'Acesso',
    description: 'Área de confirmação explícita para limpeza irreversível de registros.',
    primaryCta: { label: 'Voltar para Segurança', to: '/config/seguranca' },
  },
  {
    id: 'T-14',
    path: '/acesso/encerrado',
    title: 'Encerramento concluído',
    group: 'Acesso',
    description: 'Os dados foram encerrados com segurança e você pode recomeçar quando quiser.',
    primaryCta: { label: 'Ir para boas-vindas', to: '/acesso' },
  },
  {
    id: 'T-15',
    path: '/inicio-guiado/concurso',
    title: 'Escolher concurso',
    group: 'Início guiado',
    description: 'Selecione seu concurso ou edital inicial para organizar matérias e metas.',
    primaryCta: { label: 'Próximo passo: rotina', to: '/inicio-guiado/rotina' },
    secondaryCta: { label: 'Pular para Hoje', to: '/hoje' },
  },
  {
    id: 'T-16',
    path: '/inicio-guiado/rotina',
    title: 'Meta e rotina',
    group: 'Início guiado',
    description: 'Defina sua meta diária de estudo, dias da semana e referência de corte.',
    primaryCta: { label: 'Próximo passo: modo de uso', to: '/inicio-guiado/modo' },
    secondaryCta: { label: 'Pular para Hoje', to: '/hoje' },
  },
  {
    id: 'T-17',
    path: '/inicio-guiado/modo',
    title: 'Modo de uso',
    group: 'Início guiado',
    description: 'Comece no modo local ou configure provedores e sincronização quando preferir.',
    primaryCta: { label: 'Abrir Hoje', to: '/hoje' },
    secondaryCta: { label: 'Configurar IA', to: '/config/ia' },
  },
  {
    id: 'T-18',
    path: '/hoje',
    title: 'Hoje',
    group: 'Hoje',
    description: 'Seu ponto de partida diário com foco limpo, sem barras desnecessárias.',
    primaryCta: { label: 'Ir para Estudar', to: '/estudar' },
    secondaryCta: { label: 'Revisar pendências', to: '/revisar' },
  },
  {
    id: 'T-19',
    path: '/hoje/desempenho',
    title: 'Desempenho',
    group: 'Hoje',
    description: 'Acompanhamento de acertos, tempo líquido e constância dos últimos dias.',
    primaryCta: { label: 'Voltar para Hoje', to: '/hoje' },
  },
  {
    id: 'T-20',
    path: '/estudar',
    title: 'Estudar',
    group: 'Estudar',
    description: 'Acesso direto a lições, sessões de questões, simulados e explicação ativa.',
    primaryCta: { label: 'Abrir Questões', to: '/estudar/questoes' },
    secondaryCta: { label: 'Abrir Simulado', to: '/estudar/simulado' },
  },
  {
    id: 'T-21',
    path: '/estudar/aprender',
    title: 'Aprender',
    group: 'Estudar',
    description: 'Trilhas de micro-lições organizadas por matéria e prioridade.',
    primaryCta: { label: 'Iniciar lição em modo foco', to: '/estudar/aprender/sessao' },
  },
  {
    id: 'T-22',
    path: '/estudar/aprender/$licaoId',
    title: 'Sessão de Aprender',
    group: 'Estudar',
    description: 'Ambiente concentrado com barra mínima e cronômetro único.',
    zen: true,
  },
  {
    id: 'T-23',
    path: '/estudar/questoes',
    title: 'Questões',
    group: 'Estudar',
    description: 'Escolha filtros de matéria, banca e volume antes de entrar em modo foco.',
    primaryCta: { label: 'Iniciar sessão de questões', to: '/estudar/questoes/sessao' },
  },
  {
    id: 'T-24',
    path: '/estudar/questoes/sessao',
    title: 'Sessão de Questões',
    group: 'Estudar',
    description: 'Resolução focada com barra mínima e cronômetro único.',
    zen: true,
  },
  {
    id: 'T-25',
    path: '/estudar/simulado',
    title: 'Simulado',
    group: 'Estudar',
    description: 'Configure formato, quantidade de itens e duração antes da prova.',
    primaryCta: { label: 'Iniciar prova em modo foco', to: '/estudar/simulado/prova' },
  },
  {
    id: 'T-26',
    path: '/estudar/simulado/prova',
    title: 'Prova de Simulado',
    group: 'Estudar',
    description: 'Execução sem distrações com exatamente um cronômetro visível.',
    zen: true,
  },
  {
    id: 'T-27',
    path: '/estudar/simulado/boletim',
    title: 'Boletim de Simulados',
    group: 'Estudar',
    description: 'Resultado consolidado, ritmo por item e histórico de evolução.',
    primaryCta: { label: 'Configurar novo simulado', to: '/estudar/simulado' },
  },
  {
    id: 'T-28',
    path: '/estudar/sala-de-aula',
    title: 'Sala de Aula',
    group: 'Estudar',
    description: 'Pratique explicação ativa para identificar pontos que pedem reforço.',
    primaryCta: { label: 'Voltar para Estudar', to: '/estudar' },
  },
  {
    id: 'T-29',
    path: '/revisar',
    title: 'Revisar',
    group: 'Revisar',
    description: 'Central de revisões guiadas, cartões e caderno de erros.',
    primaryCta: { label: 'Iniciar revisão guiada', to: '/revisar/sessao' },
    secondaryCta: { label: 'Abrir Caderno de Erros', to: '/revisar/erros' },
  },
  {
    id: 'T-30',
    path: '/revisar/sessao',
    title: 'Revisão Guiada',
    group: 'Revisar',
    description: 'Fila única de revisões vencidas em tela limpa com cronômetro único.',
    zen: true,
  },
  {
    id: 'T-31',
    path: '/revisar/flashcards',
    title: 'Baralhos de Flashcards',
    group: 'Revisar',
    description: 'Organize cartões de revisão espaçada por matéria e tópico.',
    primaryCta: { label: 'Iniciar revisão guiada', to: '/revisar/sessao' },
  },
  {
    id: 'T-32',
    path: '/revisar/erros',
    title: 'Caderno de Erros',
    group: 'Revisar',
    description: 'Acompanhe erros registrados e transforme dúvidas em cartões de revisão.',
    primaryCta: { label: 'Voltar para Revisar', to: '/revisar' },
  },
  {
    id: 'T-33',
    path: '/edital',
    title: 'Edital',
    group: 'Edital',
    description: 'Visão organizada das matérias, pesos e progresso de cada tópico.',
    primaryCta: { label: 'Abrir Plano Semanal', to: '/edital/plano' },
    secondaryCta: { label: 'Banco de Provas', to: '/edital/provas' },
  },
  {
    id: 'T-34',
    path: '/edital/materia/$id',
    title: 'Detalhe da matéria',
    group: 'Edital',
    description: 'Ajuste de peso e acompanhamento dos tópicos da matéria selecionada.',
    primaryCta: { label: 'Voltar para Edital', to: '/edital' },
  },
  {
    id: 'T-35',
    path: '/edital/topico/$id',
    title: 'Detalhe do tópico',
    group: 'Edital',
    description: 'Marcos de estudo, anotações pessoais e atalhos rápidos para prática.',
    primaryCta: { label: 'Ir para Questões', to: '/estudar/questoes' },
  },
  {
    id: 'T-36',
    path: '/edital/importar',
    title: 'Importar edital',
    group: 'Edital',
    description: 'Envio e revisão editável de edital em PDF antes de salvar no banco local.',
    primaryCta: { label: 'Voltar para Edital', to: '/edital' },
  },
  {
    id: 'T-37',
    path: '/edital/plano',
    title: 'Plano semanal',
    group: 'Edital',
    description: 'Distribuição dos blocos diários de acordo com peso e disponibilidade.',
    primaryCta: { label: 'Voltar para Edital', to: '/edital' },
  },
  {
    id: 'T-38',
    path: '/edital/raio-x',
    title: 'Raio-X da banca',
    group: 'Edital',
    description: 'Síntese de incidência por banca a partir das provas catalogadas.',
    primaryCta: { label: 'Abrir Banco de Provas', to: '/edital/provas' },
  },
  {
    id: 'T-39',
    path: '/edital/provas',
    title: 'Banco de provas',
    group: 'Edital',
    description: 'Gerencie pacotes de provas e inicie a importação de novos arquivos PDF.',
    primaryCta: { label: 'Importar PDF de prova', to: '/edital/provas/importar-pdf' },
  },
  {
    id: 'T-40',
    path: '/edital/provas/importar-pdf',
    title: 'Importar PDF de prova',
    group: 'Edital',
    description: 'Revisão estruturada de enunciados e gabarito antes de salvar localmente.',
    primaryCta: { label: 'Voltar para Banco de Provas', to: '/edital/provas' },
  },
  {
    id: 'T-41',
    path: '/mundo',
    title: 'Radar de concursos',
    group: 'Mundo',
    description: 'Acompanhe oportunidades por área e organize os concursos do seu interesse.',
    primaryCta: { label: 'Ver Minhas Provas', to: '/mundo/minhas-provas' },
    secondaryCta: { label: 'Ver Atualidades', to: '/mundo/atualidades' },
  },
  {
    id: 'T-42',
    path: '/mundo/concurso/$id',
    title: 'Detalhe do concurso',
    group: 'Mundo',
    description: 'Resumo de banca, datas previstas e opção para adicionar ao seu edital.',
    primaryCta: { label: 'Voltar para Mundo', to: '/mundo' },
  },
  {
    id: 'T-43',
    path: '/mundo/atualidades',
    title: 'Atualidades',
    group: 'Mundo',
    description: 'Notas resumidas ligadas às matérias do seu estudo diário.',
    primaryCta: { label: 'Ver Minhas Provas', to: '/mundo/minhas-provas' },
  },
  {
    id: 'T-44',
    path: '/sistema/boas-vindas-desktop',
    title: 'Boas-vindas rápida',
    group: 'Sistema',
    description: 'Prévia do resumo compacto exibido ao iniciar o computador.',
    primaryCta: { label: 'Abrir Hoje', to: '/hoje' },
  },
  {
    id: 'T-45',
    path: '/mundo/minhas-provas',
    title: 'Minhas provas',
    group: 'Mundo',
    description: 'Lista das suas provas com datas e contagem regressiva organizada.',
    primaryCta: { label: 'Ir para Edital', to: '/edital' },
  },
  {
    id: 'C-01',
    path: '/config/perfil',
    title: 'Perfil',
    group: 'Configurações',
    description: 'Nome de exibição, fuso horário e dados básicos da conta.',
  },
  {
    id: 'C-02',
    path: '/config/seguranca',
    title: 'Segurança e senha',
    group: 'Configurações',
    description: 'Credenciais, verificação em dois fatores, sessões e limpeza de dados locais.',
  },
  {
    id: 'C-03',
    path: '/config/concursos',
    title: 'Concursos e metas',
    group: 'Configurações',
    description: 'Concursos ativos, datas de prova, banca padrão, pesos e rotina semanal.',
  },
  {
    id: 'C-04',
    path: '/config/estudo',
    title: 'Estudo e foco',
    group: 'Configurações',
    description: 'Preferências de foco, duração de ciclos, revisões e atalhos.',
  },
  {
    id: 'C-05',
    path: '/config/aparencia',
    title: 'Aparência e acessibilidade',
    group: 'Configurações',
    description: 'Tema, densidade visual, tamanho do texto, movimento reduzido e sons.',
  },
  {
    id: 'C-06',
    path: '/config/ia',
    title: 'IA e provedores',
    group: 'Configurações',
    description: 'Configuração de provedores locais ou externos e roteamento por tarefa.',
  },
  {
    id: 'C-07',
    path: '/config/plano',
    title: 'Plano e cobrança',
    group: 'Configurações',
    description: 'Detalhes de assinatura, faturas e gerenciamento de recursos conectados.',
  },
  {
    id: 'C-08',
    path: '/config/dados',
    title: 'Sincronização e dados',
    group: 'Configurações',
    description: 'Status local, fila de sincronização e cópia de segurança em arquivo.',
  },
  {
    id: 'C-09',
    path: '/config/sistema',
    title: 'Notificações e sistema',
    group: 'Configurações',
    description: 'Lembretes, integrações disponíveis, versão do aplicativo e privacidade.',
  },
];

export const SIDEBAR_NAV_ITEMS: readonly SidebarNavItem[] = [
  { id: 'T-18', label: 'Hoje', to: '/hoje', shortcut: '1', icon: 'home' },
  { id: 'T-20', label: 'Estudar', to: '/estudar', shortcut: '2', icon: 'study' },
  { id: 'T-29', label: 'Revisar', to: '/revisar', shortcut: '3', icon: 'review' },
  { id: 'T-33', label: 'Edital', to: '/edital', shortcut: '4', icon: 'syllabus' },
  { id: 'T-41', label: 'Mundo', to: '/mundo', shortcut: '5', icon: 'world' },
  { id: 'T-19', label: 'Desempenho', to: '/hoje/desempenho', shortcut: '6', icon: 'stats' },
  { id: 'C-01', label: 'Configurações', to: '/config/perfil', shortcut: '7', icon: 'settings' },
];

export const SETTINGS_CATEGORIES: readonly SettingsCategoryMeta[] = [
  {
    id: 'C-01',
    path: '/config/perfil',
    label: 'Perfil',
    description: 'Nome de exibição, fuso horário e dados básicos da conta.',
  },
  {
    id: 'C-02',
    path: '/config/seguranca',
    label: 'Segurança e senha',
    description: 'Credenciais, verificação em dois fatores, sessões e limpeza de dados locais.',
  },
  {
    id: 'C-03',
    path: '/config/concursos',
    label: 'Concursos e metas',
    description: 'Concursos ativos, datas de prova, banca padrão, pesos e rotina semanal.',
  },
  {
    id: 'C-04',
    path: '/config/estudo',
    label: 'Estudo e foco',
    description: 'Preferências de foco, duração de ciclos, revisões e atalhos.',
  },
  {
    id: 'C-05',
    path: '/config/aparencia',
    label: 'Aparência e acessibilidade',
    description: 'Tema, densidade visual, tamanho do texto, movimento reduzido e sons.',
  },
  {
    id: 'C-06',
    path: '/config/ia',
    label: 'IA e provedores',
    description: 'Configuração de provedores locais ou externos e roteamento por tarefa.',
  },
  {
    id: 'C-07',
    path: '/config/plano',
    label: 'Plano e cobrança',
    description: 'Detalhes de assinatura, faturas e gerenciamento de recursos conectados.',
  },
  {
    id: 'C-08',
    path: '/config/dados',
    label: 'Sincronização e dados',
    description: 'Status local, fila de sincronização e cópia de segurança em arquivo.',
  },
  {
    id: 'C-09',
    path: '/config/sistema',
    label: 'Notificações e sistema',
    description: 'Lembretes, integrações disponíveis, versão do aplicativo e privacidade.',
  },
];

export const ZEN_ALIAS_REDIRECTS: readonly { readonly from: string; readonly to: string }[] = [
  { from: '/aprender/sessao', to: '/estudar/aprender/sessao' },
  { from: '/estudar/simulado/ativo', to: '/estudar/simulado/prova' },
  { from: '/revisar/guiada', to: '/revisar/sessao' },
];

export function isZenRoute(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (
    normalized === '/estudar/questoes/sessao' ||
    normalized === '/estudar/simulado/prova' ||
    normalized === '/estudar/simulado/ativo' ||
    normalized === '/revisar/sessao' ||
    normalized === '/revisar/guiada' ||
    normalized === '/aprender/sessao'
  ) {
    return true;
  }
  return normalized.startsWith('/estudar/aprender/') && normalized.length > '/estudar/aprender/'.length;
}

export function getZenExitPath(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized.startsWith('/estudar/aprender/') || normalized === '/aprender/sessao') {
    return '/estudar/aprender';
  }
  if (normalized.startsWith('/estudar/questoes')) {
    return '/estudar/questoes';
  }
  if (normalized.startsWith('/estudar/simulado')) {
    return '/estudar/simulado';
  }
  if (normalized.startsWith('/revisar')) {
    return '/revisar';
  }
  return '/hoje';
}

export function getZenTitle(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized.startsWith('/estudar/aprender/') || normalized === '/aprender/sessao') {
    return 'Sessão de Aprender';
  }
  if (normalized.startsWith('/estudar/questoes')) {
    return 'Sessão de Questões';
  }
  if (normalized.startsWith('/estudar/simulado')) {
    return 'Prova de Simulado';
  }
  if (normalized.startsWith('/revisar')) {
    return 'Revisão Guiada';
  }
  return 'Modo foco';
}

export function getRouteMetaByPath(pathname: string): RouteMeta | undefined {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return ROUTES_CATALOG.find((route) => {
    if (route.path === normalized) {
      return true;
    }
    if (route.path.includes('$')) {
      const prefix = route.path.slice(0, route.path.indexOf('$'));
      return normalized.startsWith(prefix) && normalized.length > prefix.length;
    }
    return false;
  });
}

export function resolveQuickLaunchPath(pathTemplate: string): string {
  return pathTemplate
    .replace('$licaoId', 'sessao')
    .replace('$id', 'geral');
}

const DEFAULT_QUICK_LAUNCH_PATHS: readonly string[] = [
  '/hoje',
  '/estudar',
  '/estudar/questoes',
  '/revisar',
  '/edital',
  '/mundo',
  '/hoje/desempenho',
  '/config/perfil',
];

export function filterQuickLaunchRoutes(query: string): readonly RouteMeta[] {
  const trimmed = query.trim().toLowerCase();
  const navigable = ROUTES_CATALOG.filter((route) => !route.path.startsWith('/acesso/recuperar/'));
  if (trimmed.length === 0) {
    return DEFAULT_QUICK_LAUNCH_PATHS.map((path) =>
      navigable.find((route) => route.path === path),
    ).filter((route): route is RouteMeta => route !== undefined);
  }
  return navigable
    .filter(
      (route) =>
        route.title.toLowerCase().includes(trimmed) ||
        route.group.toLowerCase().includes(trimmed) ||
        route.path.toLowerCase().includes(trimmed) ||
        route.description.toLowerCase().includes(trimmed),
    )
    .slice(0, 8);
}
