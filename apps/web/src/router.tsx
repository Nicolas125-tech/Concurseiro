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
import { RoutePlaceholder } from './features/placeholders/RoutePlaceholder';
import {
  ROUTES_CATALOG,
  SETTINGS_CATEGORIES,
  ZEN_ALIAS_REDIRECTS,
  type RouteMeta,
  type SettingsCategoryMeta,
} from './lib/routes-catalog';
import { getLocalModeAccepted, storageAdapter } from './lib/storage-client';
import { readInitialTheme } from './lib/theme-utils';
import { AppShell } from './shell/AppShell';

const LazyWelcomeAccessPage = lazy(() => import('./features/access/WelcomeAccessPage'));
const LazySettingsLayout = lazy(() => import('./features/settings/SettingsLayout'));
const LazySettingsCategoryPage = lazy(
  () => import('./features/placeholders/SettingsCategoryPage'),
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
  useEffect(() => {
    document.documentElement.dataset.theme = readInitialTheme();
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
      (route.path.startsWith('/acesso/') || route.path.startsWith('/conta/')),
  ).map((route) => route.path),
);

const standaloneRoutes = ROUTES_CATALOG.filter((route) => STANDALONE_PATHS.has(route.path)).map(
  (route) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: route.path,
      component: () => <StandalonePlaceholder route={route} />,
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
    !STANDALONE_PATHS.has(route.path) &&
    !route.path.startsWith('/config/'),
).map((route) =>
  createRoute({
    getParentRoute: () => appLayoutRoute,
    path: route.path,
    component: () => <RoutePlaceholder route={route} />,
  }),
);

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
        <LazySettingsCategoryPage category={category} />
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
    ...zenAliasRoutes,
    settingsRoute.addChildren([settingsIndexRoute, ...settingsCategoryRoutes]),
  ]),
]);

export const router = createRouter({
  routeTree,
});
