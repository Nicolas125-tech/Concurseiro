import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useNavigate,
} from '@tanstack/react-router';
import { Suspense, lazy, useEffect } from 'react';
import { GuaraLogo } from '@guara/design-system';
import {
  NotFoundPage,
  RouteErrorFallback,
  SettingsNotFoundPage,
} from './features/placeholders/NotFoundPage';
import { RoutePlaceholder } from './features/placeholders/RoutePlaceholder';
import {
  ROUTES_CATALOG,
  SETTINGS_CATEGORIES,
  ZEN_ALIAS_REDIRECTS,
  type RouteMeta,
  type SettingsCategoryMeta,
} from './lib/routes-catalog';
import { getLocalModeAccepted, storageAdapter } from './lib/storage-client';
import { AppShell } from './shell/AppShell';
import { useAppearanceStore } from './stores/appearance.store';
import { useUiStore } from './stores/ui.store';

const LazyWelcomeAccessPage = lazy(() => import('./features/access/WelcomeAccessPage'));
const LazySettingsLayout = lazy(() => import('./features/settings/SettingsLayout'));
const LazySettingsCategoryPage = lazy(
  () => import('./features/placeholders/SettingsCategoryPage'),
);
const LazyAppearanceSettingsPage = lazy(
  () => import('./features/settings-appearance/AppearanceSettingsPage'),
);
const LazyAiSettingsPage = lazy(
  () => import('./features/settings-ai/AiSettingsPage'),
);
const LazyProfileSettingsPage = lazy(
  () => import('./features/settings-local/ProfileSettingsPage'),
);
const LazyExamProfileSettingsPage = lazy(
  () => import('./features/settings-local/ExamProfileSettingsPage'),
);
const LazyDataBackupSettingsPage = lazy(
  () => import('./features/settings-local/DataBackupSettingsPage'),
);
const LazySystemAboutSettingsPage = lazy(
  () => import('./features/settings-local/SystemAboutSettingsPage'),
);
const LazyDeleteLocalDataPage = lazy(
  () => import('./features/settings-local/DeleteLocalDataPage'),
);
const LazyAccountClosedPage = lazy(
  () => import('./features/settings-local/AccountClosedPage'),
);
const LazyOnboardingExamStepPage = lazy(
  () => import('./features/onboarding/OnboardingExamStepPage'),
);
const LazyOnboardingRoutineStepPage = lazy(
  () => import('./features/onboarding/OnboardingRoutineStepPage'),
);
const LazyOnboardingModeStepPage = lazy(
  () => import('./features/onboarding/OnboardingModeStepPage'),
);
const LazySyllabusMasterDetailPage = lazy(
  () => import('./features/syllabus/SyllabusMasterDetailPage'),
);
const LazySubjectDetailPage = lazy(
  () => import('./features/syllabus/SubjectDetailPage'),
);
const LazyTopicDetailPage = lazy(
  () => import('./features/syllabus/TopicDetailPage'),
);
const LazyImportSyllabusPage = lazy(
  () => import('./features/syllabus-import/ImportSyllabusPage'),
);
const LazyWeeklyPlanPage = lazy(
  () => import('./features/study-plan/WeeklyPlanPage'),
);
const LazyExamBankPage = lazy(
  () => import('./features/question-bank/ExamBankPage'),
);
const LazyImportExamPdfPage = lazy(
  () => import('./features/question-bank/ImportExamPdfPage'),
);
const LazyRadarPlaceholderPage = lazy(
  () => import('./features/world/RadarPlaceholderPage'),
);
const LazyNewsPlaceholderPage = lazy(
  () => import('./features/world/NewsPlaceholderPage'),
);
const LazyMyExamsPage = lazy(
  () => import('./features/world/MyExamsPage'),
);
const LazyTodayPage = lazy(
  () => import('./features/dashboard/TodayPage'),
);
const LazyStudyHubOverviewPage = lazy(
  () => import('./features/questions-session/StudyHubOverviewPage'),
);
const LazyQuestionsFilterPage = lazy(
  () => import('./features/questions-session/QuestionsFilterPage'),
);
const LazyQuestionsZenSessionPage = lazy(
  () => import('./features/questions-session/QuestionsZenSessionPage'),
);
const LazyMockExamConfigPage = lazy(
  () => import('./features/mock-exam/MockExamConfigPage'),
);
const LazyMockExamZenPage = lazy(
  () => import('./features/mock-exam/MockExamZenPage'),
);
const LazyMockExamReportPage = lazy(
  () => import('./features/mock-exam/MockExamReportPage'),
);
const LazyReviewHubPage = lazy(
  () => import('./features/review/ReviewHubPage'),
);
const LazyGuidedReviewZenPage = lazy(
  () => import('./features/review/GuidedReviewZenPage'),
);
const LazyErrorNotebookPage = lazy(
  () => import('./features/review/ErrorNotebookPage'),
);
const LazyReviewNotFoundPage = lazy(
  () => import('./features/review/ReviewNotFoundPage'),
);
const LazyFlashcardsPage = lazy(
  () => import('./features/flashcards/FlashcardsPage'),
);
const LazyStudyFocusSettingsPage = lazy(
  () => import('./features/focus-timer/StudyFocusSettingsPage'),
);
const LazyPerformancePage = lazy(
  () => import('./features/dashboard/PerformancePage'),
);
const LazyLearnCatalogPage = lazy(
  () => import('./features/learning-mode/LearnCatalogPage'),
);
const LazyLearnZenPlayerPage = lazy(
  () => import('./features/learning-mode/LearnZenPlayerPage'),
);

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-48 items-center justify-center p-8 text-sm text-muted-foreground"
    >
      Carregando…
    </div>
  );
}

function RootLayout() {
  const accountId = useUiStore((state) => state.activeAccountId);

  useEffect(() => {
    void useAppearanceStore.getState().hydrateFromStorage(accountId);
  }, [accountId]);

  useEffect(() => {
    if (typeof globalThis.matchMedia !== 'function') {
      return;
    }
    const colorQuery = globalThis.matchMedia('(prefers-color-scheme: dark)');
    const motionQuery = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = () => {
      useAppearanceStore.getState().syncSystemPreferences();
    };
    colorQuery.addEventListener('change', handleChange);
    motionQuery.addEventListener('change', handleChange);
    return () => {
      colorQuery.removeEventListener('change', handleChange);
      motionQuery.removeEventListener('change', handleChange);
    };
  }, []);

  return <Outlet />;
}

function BootRedirect() {
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    void getLocalModeAccepted(storageAdapter)
      .then((accepted) => {
        if (active) {
          void navigate({ to: accepted ? '/hoje' : '/acesso', replace: true });
        }
      })
      .catch(() => {
        if (active) {
          void navigate({ to: '/acesso', replace: true });
        }
      });
    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center gap-4 bg-background text-foreground">
      <GuaraLogo size="lg" />
      <p role="status" className="text-sm text-muted-foreground">
        Preparando ambiente…
      </p>
    </div>
  );
}

function StandalonePlaceholder({ route }: { readonly route: RouteMeta }) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3 sm:px-6">
        <GuaraLogo size="sm" />
      </header>
      <main id="conteudo-principal" tabIndex={-1} className="min-w-0 flex-1">
        <RoutePlaceholder route={route} />
      </main>
    </div>
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
  errorComponent: RouteErrorFallback,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: BootRedirect,
});

const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/acesso',
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyWelcomeAccessPage />
    </Suspense>
  ),
});

const STANDALONE_PATHS = new Set(
  ROUTES_CATALOG.filter(
    (route) =>
      route.path !== '/acesso' &&
      (route.path.startsWith('/acesso/') ||
        route.path.startsWith('/conta/') ||
        route.path.startsWith('/inicio-guiado/')),
  ).map((route) => route.path),
);

const standaloneRoutes = ROUTES_CATALOG.filter((route) => STANDALONE_PATHS.has(route.path)).map(
  (route) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: route.path,
      component: () => {
        if (route.path === '/inicio-guiado/concurso') {
          return (
            <Suspense fallback={<RouteLoadingFallback />}>
              <LazyOnboardingExamStepPage />
            </Suspense>
          );
        }
        if (route.path === '/inicio-guiado/rotina') {
          return (
            <Suspense fallback={<RouteLoadingFallback />}>
              <LazyOnboardingRoutineStepPage />
            </Suspense>
          );
        }
        if (route.path === '/inicio-guiado/modo') {
          return (
            <Suspense fallback={<RouteLoadingFallback />}>
              <LazyOnboardingModeStepPage />
            </Suspense>
          );
        }
        if (route.path === '/conta/excluir') {
          return (
            <Suspense fallback={<RouteLoadingFallback />}>
              <LazyDeleteLocalDataPage />
            </Suspense>
          );
        }
        if (route.path === '/acesso/encerrado') {
          return (
            <Suspense fallback={<RouteLoadingFallback />}>
              <LazyAccountClosedPage />
            </Suspense>
          );
        }
        return <StandalonePlaceholder route={route} />;
      },
    }),
);

const appLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app-layout',
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});

const appContentRoutes = ROUTES_CATALOG.filter(
  (route) =>
    route.path !== '/acesso' &&
    route.path !== '/estudar/aprender' &&
    route.path !== '/estudar/aprender/$licaoId' &&
    route.path !== '/estudar/simulado/prova' &&
    route.path !== '/estudar/simulado/boletim' &&
    route.path !== '/revisar' &&
    route.path !== '/revisar/sessao' &&
    route.path !== '/revisar/erros' &&
    route.path !== '/revisar/flashcards' &&
    !STANDALONE_PATHS.has(route.path) &&
    !route.path.startsWith('/config/'),
).map((route) =>
  createRoute({
    getParentRoute: () => appLayoutRoute,
    path: route.path,
    component: () => {
      if (route.path === '/hoje') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyTodayPage />
          </Suspense>
        );
      }
      if (route.path === '/hoje/desempenho') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyPerformancePage />
          </Suspense>
        );
      }
      if (route.path === '/estudar') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyStudyHubOverviewPage />
          </Suspense>
        );
      }
      if (route.path === '/estudar/questoes') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyQuestionsFilterPage />
          </Suspense>
        );
      }
      if (route.path === '/estudar/questoes/sessao') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyQuestionsZenSessionPage />
          </Suspense>
        );
      }
      if (route.path === '/estudar/simulado') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyMockExamConfigPage />
          </Suspense>
        );
      }
      if (route.path === '/edital') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazySyllabusMasterDetailPage />
          </Suspense>
        );
      }
      if (route.path === '/edital/materia/$id') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazySubjectDetailPage />
          </Suspense>
        );
      }
      if (route.path === '/edital/topico/$id') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyTopicDetailPage />
          </Suspense>
        );
      }
      if (route.path === '/edital/importar') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyImportSyllabusPage />
          </Suspense>
        );
      }
      if (route.path === '/edital/plano') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyWeeklyPlanPage />
          </Suspense>
        );
      }
      if (route.path === '/edital/provas') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyExamBankPage />
          </Suspense>
        );
      }
      if (route.path === '/edital/provas/importar-pdf') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyImportExamPdfPage />
          </Suspense>
        );
      }
      if (route.path === '/mundo') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyRadarPlaceholderPage />
          </Suspense>
        );
      }
      if (route.path === '/mundo/atualidades') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyNewsPlaceholderPage />
          </Suspense>
        );
      }
      if (route.path === '/mundo/minhas-provas') {
        return (
          <Suspense fallback={<RouteLoadingFallback />}>
            <LazyMyExamsPage />
          </Suspense>
        );
      }
      return <RoutePlaceholder route={route} />;
    },
  }),
);

const mockExamZenRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/estudar/simulado/prova',
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.id === 'string' && search.id.trim().length > 0
      ? { id: search.id.trim() }
      : {}),
  }),
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyMockExamZenPage />
    </Suspense>
  ),
});

const mockExamReportRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/estudar/simulado/boletim',
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.id === 'string' && search.id.trim().length > 0
      ? { id: search.id.trim() }
      : {}),
  }),
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyMockExamReportPage />
    </Suspense>
  ),
});

const learnCatalogRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/estudar/aprender',
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.topicId === 'string' && search.topicId.trim().length > 0
      ? { topicId: search.topicId.trim() }
      : {}),
  }),
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyLearnCatalogPage />
    </Suspense>
  ),
});

const learnZenPlayerRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/estudar/aprender/$licaoId',
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyLearnZenPlayerPage />
    </Suspense>
  ),
});

const reviewRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/revisar',
  notFoundComponent: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyReviewNotFoundPage />
    </Suspense>
  ),
  component: () => <Outlet />,
});

const reviewIndexRoute = createRoute({
  getParentRoute: () => reviewRoute,
  path: '/',
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyReviewHubPage />
    </Suspense>
  ),
});

const reviewSessionRoute = createRoute({
  getParentRoute: () => reviewRoute,
  path: '/sessao',
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyGuidedReviewZenPage />
    </Suspense>
  ),
});

const reviewErrorsRoute = createRoute({
  getParentRoute: () => reviewRoute,
  path: '/erros',
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.id === 'string' && search.id.trim().length > 0
      ? { id: search.id.trim() }
      : {}),
  }),
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyErrorNotebookPage />
    </Suspense>
  ),
});

const reviewFlashcardsRoute = createRoute({
  getParentRoute: () => reviewRoute,
  path: '/flashcards',
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.deckId === 'string' && search.deckId.trim().length > 0
      ? { deckId: search.deckId.trim() }
      : {}),
  }),
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazyFlashcardsPage />
    </Suspense>
  ),
});

const zenAliasRoutes = ZEN_ALIAS_REDIRECTS.map((alias) =>
  createRoute({
    getParentRoute: () => appLayoutRoute,
    path: alias.from,
    beforeLoad: () => {
      throw redirect({ to: alias.to, replace: true });
    },
  }),
);

const settingsRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/config',
  notFoundComponent: SettingsNotFoundPage,
  component: () => (
    <Suspense fallback={<RouteLoadingFallback />}>
      <LazySettingsLayout />
    </Suspense>
  ),
});

const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/config/perfil', replace: true });
  },
});

const settingsCategoryRoutes = SETTINGS_CATEGORIES.map((category: SettingsCategoryMeta) =>
  createRoute({
    getParentRoute: () => settingsRoute,
    path: category.path.replace('/config/', ''),
    component: () => (
      <Suspense fallback={<RouteLoadingFallback />}>
        {category.id === 'C-01' ? (
          <LazyProfileSettingsPage />
        ) : category.id === 'C-03' ? (
          <LazyExamProfileSettingsPage />
        ) : category.id === 'C-04' ? (
          <LazyStudyFocusSettingsPage />
        ) : category.id === 'C-05' ? (
          <LazyAppearanceSettingsPage />
        ) : category.id === 'C-06' ? (
          <LazyAiSettingsPage />
        ) : category.id === 'C-08' ? (
          <LazyDataBackupSettingsPage />
        ) : category.id === 'C-09' ? (
          <LazySystemAboutSettingsPage />
        ) : (
          <LazySettingsCategoryPage category={category} />
        )}
      </Suspense>
    ),
  }),
);

const routeTree = rootRoute.addChildren([
  indexRoute,
  welcomeRoute,
  ...standaloneRoutes,
  appLayoutRoute.addChildren([
    ...appContentRoutes,
    learnCatalogRoute,
    learnZenPlayerRoute,
    reviewRoute.addChildren([
      reviewIndexRoute,
      reviewSessionRoute,
      reviewErrorsRoute,
      reviewFlashcardsRoute,
    ]),
    mockExamZenRoute,
    mockExamReportRoute,
    ...zenAliasRoutes,
    settingsRoute.addChildren([settingsIndexRoute, ...settingsCategoryRoutes]),
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultNotFoundComponent: NotFoundPage,
});
