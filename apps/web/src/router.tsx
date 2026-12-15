import type { QueryClient } from "@tanstack/react-query";
import { canUseCommercial } from "@salesforce/contracts";
import { LoadingScreen, toast } from "@salesforce/ui";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  useRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import { AppShell } from "./components/app-shell";
import { ServerCodeGate } from "./components/server-code-gate";
import { NotFound, RouteError, RoutePending } from "./components/route-states";
import { useAppServices } from "./lib/app-context";
import { useFirstLoad } from "./lib/first-load";
import { sessionQueryOptions, type AuthClient } from "./lib/auth-client";
import { parseCustomersSearch, parseOrdersSearch, parseProductsSearch, parseReleaseQueueSearch } from "./lib/route-search";
import { isOperationsRole, OPERATIONS_HOME, OPERATIONS_PROFILE } from "./lib/operations-role";
import { safeRedirect } from "./lib/safe-redirect";
import { asInt } from "./lib/search-params";
import { parseManagementSearch } from "./lib/management";
import { LoginPage } from "./routes/login";
import { parseParametersSearch } from "./routes/parameters";
import { PHASE1_REMOVED_ROUTES } from "./lib/phase1";

export interface RouterContext {
  queryClient: QueryClient;
  authClient: AuthClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: ServerCodeGate,
  // Fallback outside the shell (e.g. a missing parent segment); normal unknown URLs hit `notFoundRoute` below.
  notFoundComponent: () => (
    <main id="conteudo" className="mx-auto max-w-lg p-6">
      <NotFound />
    </main>
  ),
});

/** Pathless layout: requires a session, renders the AppShell. The server re-checks every request. */
function AuthenticatedLayout() {
  const { authClient } = useAppServices();
  const queryClient = useQueryClient();
  const router = useRouter();
  const session = useQuery(sessionQueryOptions(authClient));
  const logout = useMutation({
    mutationFn: () => authClient.logout(),
    onSuccess: async () => {
      queryClient.clear();
      await router.navigate({ to: "/login" });
    },
    // The session may still be valid: stay signed in and say so instead of pretending to have left.
    onError: () => toast({ title: "Não foi possível encerrar a sessão", description: "Tente novamente.", tone: "danger" }),
  });
  const user = session.data ?? null;
  const [dismissed, setDismissed] = useState(false);
  const firstLoad = useFirstLoad(user !== null && !isOperationsRole(user.role) && canUseCommercial(user.role));
  return (
    <>
      <AppShell user={user} onLogout={() => logout.mutate()}>
        <Outlet />
      </AppShell>
      {firstLoad.needed && !dismissed ? (
        <LoadingScreen
          percent={firstLoad.percent}
          steps={firstLoad.steps}
          done={firstLoad.done}
          error={firstLoad.error}
          onRetry={firstLoad.retry}
          onDone={() => setDismissed(true)}
        />
      ) : null}
    </>
  );
}

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "_app",
  component: AuthenticatedLayout,
  errorComponent: RouteError,
  pendingComponent: RoutePending,
  beforeLoad: async ({ context, location }) => {
    const user = await context.queryClient.ensureQueryData(sessionQueryOptions(context.authClient));
    if (!user) {
      throw redirect({ to: "/login", search: { redirect: safeRedirect(location.href) } });
    }
    // ROLE-1: the technical profile has no commercial area; in Phase 1 (Integração hidden) it lands on the Início, which
    // shows a plain notice for it. Convenience only: the server denies every commercial route to it.
    if (isOperationsRole(user.role)) {
      if (location.pathname !== OPERATIONS_HOME && location.pathname !== OPERATIONS_PROFILE) throw redirect({ to: OPERATIONS_HOME });
      return;
    }
    const technicalPages = ["/", "/perfil"];
    if (!canUseCommercial(user.role) && !technicalPages.includes(location.pathname)) {
      throw redirect({ to: "/" });
    }
  },
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  staticData: { crumb: "Entrar" },
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const target = safeRedirect(search.redirect);
    return target ? { redirect: target } : {};
  },
  beforeLoad: async ({ context, search }) => {
    // Already signed in: skip the form. A failing session check (server unreachable) just shows the form.
    const user = await context.queryClient.ensureQueryData(sessionQueryOptions(context.authClient)).catch(() => null);
    if (user) throw redirect({ to: search.redirect ?? "/" });
  },
  component: LoginPage,
});

/** Downloads center: public on purpose (a phone opens it without signing in); it shows only the published app files. */
const downloadsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/downloads",
  staticData: { crumb: "Aplicativo" },
  component: lazyRouteComponent(() => import("./routes/downloads"), "DownloadsPage"),
});

/** Public customer page (SHARE-1): outside the session guard and the server-code gate; authorised by the link token alone. */
const publicShareRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/p/$token",
  staticData: { crumb: "Pedido" },
  component: lazyRouteComponent(() => import("./routes/public-share"), "PublicSharePage"),
});

/** Public order tracking: outside the session guard and the server-code gate; the code in the link is the only authority. */
const trackingHomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/acompanhar",
  staticData: { crumb: "Acompanhar pedido" },
  component: lazyRouteComponent(() => import("./routes/public-tracking"), "TrackingHomePage"),
});

const trackingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/acompanhar/$code",
  staticData: { crumb: "Acompanhar pedido" },
  component: lazyRouteComponent(() => import("./routes/public-tracking"), "TrackingPage"),
});

const dashboardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  staticData: { crumb: "Início" },
  component: lazyRouteComponent(() => import("./routes/dashboard"), "DashboardPage"),
});

const customersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/clientes",
  staticData: { crumb: "Clientes" },
  component: Outlet,
});
const customersIndexRoute = createRoute({
  getParentRoute: () => customersRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>) => parseCustomersSearch(search),
  component: lazyRouteComponent(() => import("./routes/customers-route"), "CustomersRoute"),
});
const customerDetailRoute = createRoute({
  getParentRoute: () => customersRoute,
  path: "$code",
  staticData: { crumb: (params) => `Cliente ${params.code ?? ""}`.trim() },
  component: lazyRouteComponent(() => import("./routes/customers-route"), "CustomerDetailRoute"),
});

const productsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/produtos",
  staticData: { crumb: "Catálogo" },
  validateSearch: (search: Record<string, unknown>) => parseProductsSearch(search),
  component: lazyRouteComponent(() => import("./routes/products-route"), "ProductsRoute"),
});

const ordersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/pedidos",
  staticData: { crumb: "Vendas" },
  component: Outlet,
});
const ordersIndexRoute = createRoute({
  getParentRoute: () => ordersRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>) => parseOrdersSearch(search),
  component: lazyRouteComponent(() => import("./routes/orders-route"), "OrdersRoute"),
});
const newOrderRoute = createRoute({
  getParentRoute: () => ordersRoute,
  path: "novo",
  staticData: { crumb: "Novo pedido" },
  validateSearch: (search: Record<string, unknown>): { customer?: number } => {
    const customer = asInt(search.customer, 0);
    return customer === undefined ? {} : { customer };
  },
  component: lazyRouteComponent(() => import("./routes/orders-route"), "NewOrderRoute"),
});
const orderDetailRoute = createRoute({
  getParentRoute: () => ordersRoute,
  path: "$id",
  staticData: { crumb: "Pedido" },
  component: lazyRouteComponent(() => import("./routes/orders-route"), "OrderRoute"),
});

const releaseQueueRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/aguardando-liberacao",
  staticData: { crumb: "Aguardando liberação" },
  // No role gate here: the server (listReleaseQueue) decides who sees which sector and the page shows its 403.
  validateSearch: (search: Record<string, unknown>) => parseReleaseQueueSearch(search),
  component: lazyRouteComponent(() => import("./routes/release-queue-route"), "ReleaseQueueRoute"),
});

const profileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/perfil",
  staticData: { crumb: "Perfil" },
  component: lazyRouteComponent(() => import("./routes/profile"), "ProfilePage"),
});

const LazyMetasPage = lazyRouteComponent(() => import("./routes/metas"), "MetasPage");
const LazyNotificacoesPage = lazyRouteComponent(() => import("./routes/notificacoes"), "NotificacoesPage");

/** Parâmetros (admin and manager): tabs Metas, Descontos and Geral. A seller who opens it sees "Acesso negado"; the server enforces every call. */
const forceSettingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/parametros",
  staticData: { crumb: "Parâmetros" },
  validateSearch: (search: Record<string, unknown>) => parseParametersSearch(search),
  component: lazyRouteComponent(() => import("./routes/parameters"), "ParametersPage"),
});

/** Former screens, now tabs of Parâmetros. */
const sellerDiscountRulesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/descontos-representante",
  beforeLoad: () => {
    throw redirect({ to: "/parametros", search: { aba: "descontos" } });
  },
});

/**
 * Routes outside Phase 1 (registry `PHASE1_REMOVED_ROUTES`: Tarefas, the old Configurações, device approval that the
 * server code replaced): the screens stay in the code, the address only sends the visitor to the Início.
 */
const removedRoutes = PHASE1_REMOVED_ROUTES.map((path) =>
  createRoute({
    getParentRoute: () => appRoute,
    path,
    beforeLoad: () => {
      throw redirect({ to: "/" });
    },
  }),
);

const metasRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/metas",
  staticData: { crumb: "Metas" },
  // Manager and administrator work on the goals inside Parâmetros; a seller keeps the page with their own result.
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData(sessionQueryOptions(context.authClient));
    if (user && (user.role === "admin" || user.role === "manager")) throw redirect({ to: "/parametros", search: { aba: "metas" } });
  },
  component: LazyMetasPage,
});

const notificacoesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/notificacoes",
  staticData: { crumb: "Notificações" },
  component: LazyNotificacoesPage,
});

/** Gestão: the page itself refuses an account without `managementPanel`; the server enforces every call. */
const managementRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/gestao",
  staticData: { crumb: "Gestão" },
  validateSearch: (search: Record<string, unknown>) => parseManagementSearch(search),
  component: lazyRouteComponent(() => import("./routes/management"), "ManagementPage"),
});

/**
 * Dev-only kitchen sink with synthetic data. Registered only when `import.meta.env.DEV`, so it is absent from
 * production builds. Outside the session guard on purpose (it shows no user data) and rendered in the shell without a user.
 */
const devRoutes = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/_design",
        staticData: { crumb: "Design system" },
        component: lazyRouteComponent(() => import("./routes/design"), "DesignRoute"),
      }),
    ]
  : [];

/** Unknown URLs: session-guarded and rendered inside the shell (anonymous visitors are sent to the login). */
const notFoundRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "$",
  staticData: { crumb: "Não encontrada" },
  component: NotFound,
});

// "Aguardando liberação" left the menu for every profile (owner 2026-12-03): the screen and its route stay in the code, the address
// goes to the Início (registry `PHASE1_REMOVED_ROUTES`), like Tarefas. The situation filter in Vendas replaces it.
void releaseQueueRoute;

const appChildren = [
  dashboardRoute,
  notFoundRoute,
  customersRoute.addChildren([customersIndexRoute, customerDetailRoute]),
  productsRoute,
  ordersRoute.addChildren([ordersIndexRoute, newOrderRoute, orderDetailRoute]),
  profileRoute,
  forceSettingsRoute,
  sellerDiscountRulesRoute,
  ...removedRoutes,
  metasRoute,
  notificacoesRoute,
  managementRoute,
];

const routeTree = rootRoute.addChildren([
  loginRoute,
  downloadsRoute,
  publicShareRoute,
  trackingHomeRoute,
  trackingRoute,
  appRoute.addChildren(appChildren),
  ...devRoutes,
]);

export function createAppRouter(context: RouterContext, options: { history?: RouterHistory } = {}) {
  return createRouter({
    routeTree,
    context,
    history: options.history,
    defaultPreload: "intent",
    defaultPendingMs: 300,
    defaultPendingMinMs: 300,
    defaultNotFoundComponent: NotFound,
    // Router scroll restoration persists positions in sessionStorage; the app keeps nothing in web storage.
    scrollRestoration: false,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
