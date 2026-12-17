import { passesCopyMinimum } from "./ask-minimum";
import { placeOfCustomer } from "../data/minimum-order";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BackHandler, Keyboard, KeyboardAvoidingView, Pressable, StatusBar, StyleSheet, Text, View } from "react-native";
import { useConnectivity } from "../connectivity/use-connectivity";
import type { Account } from "../auth/auth-port";
import type { AppDependencies } from "../dependencies";
import type { CustomerListItem } from "../data/ports";
import { lineFromProduct, type EditorLine } from "../data/order-draft";
import { ProductImageProvider } from "../images/product-image-context";
import { evaluateOfflineAccess } from "../offline/session";
import { DeviceNoticeScreen } from "./device-notice-screen";
import { useSyncStatus } from "../offline/use-sync";
import { createLiveOrders } from "../offline/live-orders";
import { colors, HEADER_HEIGHT, spacing } from "../theme";
import { AppModalProvider, useAppModal } from "./app-modal";
import { usePushSetup } from "../push/use-push-setup";
import type { PushTarget } from "../push/push-registration";
import { ErrorActionsContext, useErrorPopup } from "./use-error-popup";
import { BottomNav, type MainTab } from "./bottom-nav";
import { BrandLogo, SplashView } from "./brand";
import { CustomerDetailScreen } from "./customer-detail-screen";
import { CustomerCreateScreen } from "./customer-create-screen";
import { useIcmsOptions } from "../data/icms-options";
import { useSellerChoices } from "./use-seller-choices";
import { CustomerEditScreen } from "./customer-edit-screen";
import { CustomerEditConflictWatcher } from "./customer-edit-conflict";
import { OrderTemplateFormScreen } from "./order-template-form-screen";
import { ImportScreen } from "./import-screen";
import { OrderTemplatesSection } from "./order-templates-section";
import { CustomersScreen } from "./customers-screen";
import { activityFromLocalOrders } from "./customer-cards";
import { SalesScreen } from "./sales-screen";
import { HomeScreen } from "./home-screen";
import { LoginScreen } from "./login-screen";
import { NewOrderScreen, type NewOrderControl } from "./new-order-screen";
import { ExitHint } from "./exit-hint";
import { EXIT_WINDOW_MS, resolveBack, type BackState } from "./back-navigation";
import { ProductsScreen } from "./products-screen";
import { appUpdateFlow, updateAvailable } from "../update/device-update";
import { ProfileScreen } from "./profile-screen";
import { SellerChangeScreen } from "./seller-change-screen";
import { Avatar, useProfilePhotoUri } from "./avatar";
import { QuarantineScreen } from "./quarantine-screen";
import { GoalsScreen } from "./goals-screen";
import { OrderCommissionContext } from "./management-order-commission";
import { OrderPdfContext } from "./order-readonly-screen";
import { LearnScreen } from "./learn-screen";
import { ManagementParametersScreen } from "./management-parameters-screen";
import { ManagementScreen } from "./management-screen";
import { SaleDetailScreen } from "./sale-detail-screen";
import { OrderMailContext } from "./send-order-button";
import { PortfolioScreen } from "./portfolio-screen";
import { isPhase1NotificationRef, showsImportKind, type Phase1Panel } from "../phase1";
import { NotificationsScreen } from "./notifications-screen";
import { NotificationBell, countUnread } from "./notification-bell";
import { HeaderSyncStatus } from "./sync-status";
import { SyncProgressOverlay } from "./sync-progress-overlay";
import { useInsets } from "./use-insets";
import { useKeyboardVisible } from "./use-keyboard-visible";
import { OverlayPanel, Underlay } from "./overlay-layer";
import { OwnerHome } from "./owner-home";
import { useOwnerAccess } from "./use-owner-access";

type Session =
  | { readonly phase: "checking" }
  | { readonly phase: "anonymous" }
  | { readonly phase: "authenticated"; readonly account: Account; readonly offlineEntry: boolean; /** Came from the login screen (not a reopened session). */ readonly freshLogin?: boolean };
type SalesView = "orders" | "newOrder";

/** Offline banner: lists and drafts come from the encrypted database on this device (MOB-6). */
export function OfflineNotice({ message = "Sem conexão. Exibindo os dados salvos neste aparelho." }: { message?: string }) {
  return (
    <View style={styles.offlineNotice} accessibilityRole="alert">
      <Text style={styles.offlineText}>{message}</Text>
    </View>
  );
}

/**
 * A tab body. It mounts on first visit and then stays mounted (hidden), so a cart, a scroll position or a
 * half-typed search survive moving between tabs.
 */
function Pane({ active, visited, children }: { active: boolean; visited: boolean; children: ReactNode }) {
  if (!visited) return null;
  return <View style={active ? styles.paneActive : styles.paneHidden}>{children}</View>;
}

/** The server marks who has the panel; a seller never gets it, whatever the flag says. */
function hasManagementPanel(account: Account): boolean {
  return account.managementPanel === true && account.role !== "seller";
}

/** Session gate + the signed-in shell (header, tab bodies, bottom navigation). Everything comes through `dependencies` (ports). */
export function Shell({ dependencies }: { dependencies: AppDependencies }) {
  return (
    <AppModalProvider>
      <ShellBody dependencies={dependencies} />
    </AppModalProvider>
  );
}

function ShellBody({ dependencies }: { dependencies: AppDependencies }) {
  const { auth, connectivity, offline } = dependencies;
  const errors = useErrorPopup();
  const insets = useInsets();
  const keyboardVisible = useKeyboardVisible();
  const [session, setSession] = useState<Session>({ phase: "checking" });
  /** M-18: a full-screen notice shown instead of the login form until the seller acts. */
  const [notice, setNotice] = useState<"locked" | null>(null);
  const [tab, setTab] = useState<MainTab>("home");
  const [visited, setVisited] = useState<ReadonlySet<MainTab>>(() => new Set<MainTab>(["home"]));
  const [salesView, setSalesView] = useState<SalesView>("orders");
  const [salesReset, setSalesReset] = useState(0);
  /** Bumped when an order's number or stage was refreshed behind the list (post-confirmation follow-up). */
  const [salesRefresh, setSalesRefresh] = useState(0);
  /** "Ver pedido" on the post-confirmation screen: the sales list opens this order's detail once per `nonce`. */
  const [openSaleRequest, setOpenSaleRequest] = useState<{ localId: string; nonce: number } | null>(null);
  /** Bumped when a tab is left: its screen remounts on its initial screen (nothing of it is kept). */
  const [epochs, setEpochs] = useState<Readonly<Record<MainTab, number>>>({ home: 0, customers: 0, sales: 0, catalog: 0, management: 0, profile: 0 });
  const [saleDetailOpen, setSaleDetailOpen] = useState(false);
  const [exitHint, setExitHint] = useState(false);
  const exitArmedAt = useRef<number | null>(null);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const orderControl = useRef<NewOrderControl | null>(null);
  const [resumeLocalId, setResumeLocalId] = useState<string | null>(null);
  const [quarantineOpen, setQuarantineOpen] = useState(false);
  const [panel, setPanel] = useState<Phase1Panel | null>(null);
  /** "Carteira" over the Clientes tab; unmounted when closed, so nothing of it is kept. */
  const [portfolioOpen, setPortfolioOpen] = useState(false);
  const [quarantinedCount, setQuarantinedCount] = useState(0);
  const [quarantineTick, setQuarantineTick] = useState(0);
  const [customerDetail, setCustomerDetail] = useState<CustomerListItem | null>(null);
  /** The customer form open over the Clientes tab; one at a time. */
  const [customerForm, setCustomerForm] = useState<{ kind: "create" } | { kind: "edit"; customer: CustomerListItem } | { kind: "template"; customer: CustomerListItem } | { kind: "seller"; customers: readonly { code: number; name: string }[] } | { kind: "import"; importKind: "order_items" | "customers" } | null>(null);
  const [customerFlags, setCustomerFlags] = useState({ create: false, edit: false });
  const [startRequest, setStartRequest] = useState<{ nonce: number; customer: Pick<CustomerListItem, "code" | "name">; lines?: readonly EditorLine[]; quotation?: boolean } | null>(null);
  const connectivityState = useConnectivity(connectivity);
  const account = session.phase === "authenticated" ? session.account : null;
  // One set of services per signed-in account: cache-backed reads, local drafts and the sync manager.
  const photoService = dependencies.profilePhoto;
  const photoUri = useProfilePhotoUri(photoService?.store, account?.id ?? "", account?.photoVersion, connectivityState !== "offline");
  const services = useMemo(() => (account !== null && offline !== undefined ? offline.forAccount(account) : null), [account, offline]);
  const repositories = services?.repositories ?? dependencies.repositories;
  const icmsOptions = useIcmsOptions();
  const customerWriter = dependencies.customerWrite;
  const loadActiveSellers = useMemo(() => (customerWriter?.activeSellers === undefined ? undefined : () => customerWriter.activeSellers!()), [customerWriter]);
  const sellerChangePort = dependencies.sellerChange;
  const canChangeSeller = sellerChangePort !== undefined && loadActiveSellers !== undefined && (account?.role === "manager" || account?.role === "admin");
  // "Gestão": only for an account the server marked. Otherwise the tab does not exist, nothing is mounted and nothing is requested.
  const managementPort = account !== null && hasManagementPanel(account) ? dependencies.management : undefined;
  // "Carteira": a seller's own portfolio only. Any other profile gets no entry and requests nothing.
  const portfolioPort = account?.role === "seller" ? dependencies.portfolio : undefined;
  const customerRepository = repositories.customers;
  const loadLocalSellers = useMemo(() => (customerRepository.sellers === undefined ? undefined : () => customerRepository.sellers!()), [customerRepository]);
  const sellerChoices = useSellerChoices({
    isSeller: (account?.sellerCodes.length ?? 0) > 0,
    enabled: customerForm?.kind === "create" || customerDetail?.pending?.needsSeller === true,
    ...(loadActiveSellers === undefined ? {} : { loadActive: loadActiveSellers }),
    ...(loadLocalSellers === undefined ? {} : { loadLocal: loadLocalSellers }),
  });
  // RT-1: opening the orders list or one order's detail asks the server to re-read the open orders (cap and cooldown in the engine).
  const ordersAreaKey = tab === "sales" && salesView === "orders" ? `orders:${saleDetailOpen}` : undefined;
  const syncStatus = useSyncStatus(services?.sync ?? null, connectivityState, session.phase === "authenticated" && session.freshLogin === true, services?.openEvents, ordersAreaKey);
  const liveOrders = useMemo(() => createLiveOrders(services?.sync), [services?.sync]);
  const customerActivity = useMemo(() => (services === null ? undefined : activityFromLocalOrders(services.localOrders)), [services]);
  const clearResume = useCallback(() => setResumeLocalId(null), []);
  const clearStart = useCallback(() => setStartRequest(null), []);
  const [editRequest, setEditRequest] = useState<{ nonce: number; orderId: string } | null>(null);
  const clearEdit = useCallback(() => setEditRequest(null), []);
  // Retained (quarantined) orders: re-counted whenever the sync counters move or the seller changes them.
  const localOrdersForCount = services?.localOrders ?? null;
  useEffect(() => {
    if (localOrdersForCount === null) return undefined;
    let current = true;
    localOrdersForCount
      .countQuarantined()
      .then((count) => current && setQuarantinedCount(count))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [localOrdersForCount, syncStatus.needsAttention, syncStatus.pending, syncStatus.phase, quarantineTick]);
  // Entry points of the customer forms follow the flags of the last sync (re-read whenever a sync moves).
  const pendingCustomers = services?.pendingCustomers ?? null;
  useEffect(() => {
    if (pendingCustomers === null) return undefined;
    let current = true;
    void Promise.all([pendingCustomers.creationAvailable(), pendingCustomers.editAvailable?.() ?? Promise.resolve(false)])
      .then(([create, edit]) => current && setCustomerFlags({ create, edit }))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [pendingCustomers, syncStatus.phase, syncStatus.pending, syncStatus.needsAttention]);
  // Unread notifications (the bell's badge): counted from the device cache, only the types of the current phase.
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  // Tasks and notifications: read the server lists and send what was done offline whenever the device is online with a session.
  useEffect(() => {
    if (services === null || connectivityState === "offline") return;
    void services.tasks?.sync().catch(() => undefined);
    const port = services.notifications;
    if (port === undefined) return;
    void port
      .refresh()
      .then(() => port.list())
      .then((found) => setUnreadNotifications(countUnread(found)))
      .catch(() => undefined);
  }, [services, connectivityState, syncStatus.phase]);
  // Opening or closing the notification centre changes what was read: count again from the device cache.
  useEffect(() => {
    const port = services?.notifications;
    if (port === undefined) return;
    let current = true;
    void port
      .list()
      .then((found) => {
        if (current) setUnreadNotifications(countUnread(found));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [services, panel]);
  const push = dependencies.push;
  // Push (owner 2026-12-03): the token is registered for the signed-in account (the Force's own explanation comes before the system dialog)
  // and removed on sign-out. A tap on a push is kept here until the account's services are ready (a cold start opens the app first).
  const modalApi = useAppModal();
  const pushSetup = usePushSetup({ push, accountId: services === null ? null : (account?.id ?? null), online: connectivityState !== "offline", show: modalApi.show });
  const pushTarget = useRef<PushTarget | null>(null);
  const [pushTick, setPushTick] = useState(0);
  useEffect(
    () =>
      push === undefined
        ? undefined
        : push.onOpen((target) => {
            pushTarget.current = target;
            setPushTick((n) => n + 1);
          }),
    [push],
  );
  const closeQuarantine = useCallback(() => setQuarantineOpen(false), []);
  const quarantineChanged = useCallback(() => setQuarantineTick((n) => n + 1), []);
  const learnLibrary = dependencies.learn;
  const accountId = account?.id;
  const accountRole = account?.role;
  const signedOut = session.phase === "anonymous";
  const online = connectivityState !== "offline";
  // "Visão do dono": who was granted gets it as the Início. The answer is held in memory only.
  const ownerPort = dependencies.ownerView;
  const owner = useOwnerAccess(ownerPort, accountId ?? null, online, tab === "home");
  const ownerHomePort = owner.access?.granted === true ? ownerPort : undefined;
  /** "Abrir o mapa" of the owner view: Gestão opens on "Regiões" once. */
  const [openRegions, setOpenRegions] = useState(false);
  const clearRegions = useCallback(() => setOpenRegions(false), []);
  // "Aprender": lessons follow the account (Wi-Fi download in the background); any end of session takes the manager lessons away.
  useEffect(() => {
    if (learnLibrary === undefined) return;
    if (signedOut) void learnLibrary.leave().catch(() => undefined);
    else if (accountId !== undefined && accountRole !== undefined) {
      void learnLibrary
        .use({ id: accountId, role: accountRole })
        .then(() => (online ? learnLibrary.sync() : undefined))
        .catch(() => undefined);
    }
  }, [learnLibrary, signedOut, accountId, accountRole, online]);
  const syncNow = useCallback(() => {
    void services?.sync.sync("manual");
    void learnLibrary?.sync();
  }, [services, learnLibrary]);
  const cancelSync = useCallback(() => {
    services?.sync.cancel?.();
  }, [services]);

  const tabRef = useRef<MainTab>(tab);
  tabRef.current = tab;
  /** Leaving a tab closes whatever was open in it: the next visit starts on its initial screen. */
  const resetTab = useCallback((left: MainTab) => {
    setEpochs((current) => ({ ...current, [left]: current[left] + 1 }));
    if (left === "customers") {
      setCustomerDetail(null);
      setCustomerForm(null);
    }
    if (left === "sales") {
      setSalesView("orders");
      setSaleDetailOpen(false);
    }
    if (left === "profile") setQuarantineOpen(false);
  }, []);
  const selectTab = useCallback(
    (next: MainTab) => {
      const left = tabRef.current;
      // A panel opened over a tab (Metas, Notificações, Quarentena) never survives a tap on the bar: every tap lands on the tab itself.
      setPanel(null);
      setPortfolioOpen(false);
      setQuarantineOpen(false);
      const show = () => {
        setTab(next);
        setVisited((current) => (current.has(next) ? current : new Set(current).add(next)));
      };
      // Tapping the current tab again also returns it to its first screen (an order being typed asks first, like any other exit).
      const order = left === "sales" ? orderControl.current : null;
      if (order === null) {
        resetTab(left);
        show();
        return;
      }
      // An order with unsaved content asks first ("Descartar o pedido?"); the tab changes only once the wizard closed (saved or discarded).
      void order.requestLeave().then((closed) => {
        if (!closed) return;
        resetTab(left);
        show();
      });
    },
    [resetTab],
  );

  /**
   * Opens an order by the id the server knows (push tap, notification centre): the local row is looked up; an order not on the device yet
   * is read from the server first. Still unknown (offline, no longer in scope) = the Vendas list.
   */
  const openOrderByServerId = useCallback(
    async (serverId: string) => {
      const localOrders = services?.localOrders;
      let localId = (await localOrders?.findByRemoteId?.(serverId).catch(() => null)) ?? null;
      if (localId === null && liveOrders !== undefined) {
        await liveOrders.refreshOrders().catch(() => false);
        localId = (await localOrders?.findByRemoteId?.(serverId).catch(() => null)) ?? null;
      }
      setCustomerDetail(null);
      if (localId !== null) setOpenSaleRequest({ localId, nonce: Date.now() });
      setSalesView("orders");
      setSalesReset((n) => n + 1);
      selectTab("sales");
    },
    [services, liveOrders, selectTab],
  );
  useEffect(() => {
    const target = pushTarget.current;
    if (target === null || services === null) return;
    pushTarget.current = null;
    setPortfolioOpen(false);
    if (target.refType === "order") void openOrderByServerId(target.refId);
    // The owner view is the Início of who was granted it.
    else if (target.refType === "owner_view") selectTab("home");
    // A target outside Phase 1 (e.g. a task) goes to the Início.
    else if (isPhase1NotificationRef(target.refType)) setPanel("notifications");
    else {
      setPanel(null);
      setTab("home");
    }
  }, [pushTick, services, openOrderByServerId, selectTab]);

  // Panels over the tab bodies. Whatever is under the topmost one is hidden (overlay-layer.tsx).
  const quarantineShown = quarantineOpen && services !== null;
  const goalsShown = panel === "goals" && services?.goals !== undefined;
  const notificationsShown = panel === "notifications" && services?.notifications !== undefined;
  const portfolioShown = portfolioOpen && portfolioPort !== undefined;
  const learnShown = panel === "learn" && dependencies.learn !== undefined;
  const bodyCovered = quarantineShown || goalsShown || notificationsShown || portfolioShown || learnShown;
  // A search box left focused underneath would keep the keyboard open and receive the typing.
  useEffect(() => {
    if (bodyCovered) Keyboard.dismiss();
  }, [bodyCovered, panel]);

  // Android Back: ONE resolver (back-navigation.ts) decides; this only carries out its answer.
  const syncOverlayOn = syncStatus.phase === "syncing" && (syncStatus.steps ?? null) !== null;
  const backState = useRef<Omit<BackState, "now"> & { panelOpen?: boolean }>({ overlay: "none", tab, wizardOpen: false, saleDetailOpen: false, customerDetailOpen: false, exitArmedAt: null });
  backState.current = {
    // A panel opened from the header sits over the quarantine: Back closes what is on top.
    overlay: syncOverlayOn ? "sync" : panel !== null || portfolioOpen ? "panel" : quarantineOpen ? "quarantine" : "none",
    tab,
    panelOpen: panel !== null,
    wizardOpen: salesView === "newOrder",
    saleDetailOpen,
    customerDetailOpen: customerDetail !== null,
    exitArmedAt: exitArmedAt.current,
  };
  const authenticated = session.phase === "authenticated";
  useEffect(() => {
    if (!authenticated) return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      const now = Date.now();
      const action = resolveBack({ ...backState.current, exitArmedAt: exitArmedAt.current, now });
      switch (action.type) {
        case "ignore":
          break;
        case "close_quarantine":
          setQuarantineOpen(false);
          break;
        case "close_panel":
          // Notifications or goals opened from the header sit over the Carteira: the top one closes first.
          if (backState.current.panelOpen === true) setPanel(null);
          else setPortfolioOpen(false);
          break;
        case "wizard_back":
          orderControl.current?.back();
          break;
        case "close_customer_detail":
          setCustomerDetail(null);
          break;
        case "close_sale_detail":
          setSalesReset((n) => n + 1);
          setSaleDetailOpen(false);
          break;
        case "go_home":
          selectTab("home");
          break;
        case "arm_exit":
          exitArmedAt.current = now;
          setExitHint(true);
          if (exitTimer.current !== null) clearTimeout(exitTimer.current);
          exitTimer.current = setTimeout(() => {
            exitArmedAt.current = null;
            setExitHint(false);
          }, EXIT_WINDOW_MS);
          break;
        case "exit_app":
          BackHandler.exitApp();
          break;
      }
      return true;
    });
    return () => subscription.remove();
  }, [authenticated, selectTab]);
  useEffect(
    () => () => {
      if (exitTimer.current !== null) clearTimeout(exitTimer.current);
    },
    [],
  );

  useEffect(() => {
    let active = true;
    auth
      .getSession()
      .then((found) => {
        if (!active) return;
        if (found === null) {
          // The server says there is no session: the remembered account stops opening the app offline. Unsent orders stay.
          void offline?.session.forget().catch(() => undefined);
          setSession({ phase: "anonymous" });
          return;
        }
        // Online authentication: remember the account (non-secret fields) for the offline gate.
        void offline?.session.remember(found).catch(() => undefined);
        setSession({ phase: "authenticated", account: found, offlineEntry: false });
      })
      .catch(async () => {
        // Could not reach the server. With a remembered account inside the offline window the seller keeps working
        // on the local data (AUTH-2 PROPOSED: 7 days); otherwise show the login form, which reports the real problem.
        let access: ReturnType<typeof evaluateOfflineAccess> = { allowed: false, reason: "none" };
        try {
          access = evaluateOfflineAccess((await offline?.session.load()) ?? null, new Date());
        } catch {
          // an unreadable remembered session is the same as none
        }
        if (active && !access.allowed && access.reason === "expired") setNotice("locked");
        if (active) setSession(access.allowed ? { phase: "authenticated", account: access.session.account, offlineEntry: true } : { phase: "anonymous" });
      });
    return () => {
      active = false;
    };
  }, [auth, offline]);

  /** The photo changed or was removed: the session account carries the new version (the remembered offline record is not touched). */
  const photoChanged = useCallback((version: string | null) => {
    setSession((current) => (current.phase === "authenticated" ? { ...current, account: { ...current.account, photoVersion: version } } : current));
  }, []);

  const expire = useCallback(() => {
    // Forced sign-out (expired or revoked session): the token is removed while the server can still be asked; offline or already refused, it is skipped.
    void push?.unregister();
    void offline?.session.forget().catch(() => undefined);
    setPortfolioOpen(false);
    setSession({ phase: "anonymous" });
  }, [push, offline]);
  // Fixing actions every error popup can offer: the sync panel lives in Perfil; an expired session goes back to sign-in.
  const errorActions = useMemo(() => ({ go_sync: () => selectTab("profile"), sign_in: expire }), [selectTab, expire]);
  // Commission of an open order: exists only with the management panel, so a seller's order screens have nothing to ask with.
  const [simulateOrderId, setSimulateOrderId] = useState<string | null>(null);
  const clearSimulate = useCallback(() => setSimulateOrderId(null), []);
  const orderCommission = useMemo(
    () =>
      managementPort === undefined
        ? null
        : {
            load: managementPort.orderCommission,
            offline: connectivityState === "offline",
            simulate: (orderId: string) => {
              setSimulateOrderId(orderId);
              selectTab("management");
            },
            onUnauthenticated: expire,
          },
    [managementPort, connectivityState, selectTab, expire],
  );

  /**
   * Explicit sign-out. A failed server logout is never swallowed: the session may still be valid on the server, so the
   * seller is told and STAYS signed in (retry or cancel). There is deliberately no "leave anyway" path: it would look like
   * a sign-out while the server session is still open. Drafts and the outbox are never deleted by
   * a sign-out; the downloaded cache is cleared only when nothing is unsent (owner 2026-11-13).
   */
  async function signOut() {
    await dependencies.push?.unregister();
    try {
      await auth.logout();
    } catch (error) {
      // The session may still be open on the server: say so, keep the seller signed in, offer to retry. The seller stays signed in, so keeps the push.
      void dependencies.push?.register();
      errors.report(
        error,
        { retry: () => void signOut() },
        {
          title: "Não foi possível sair",
          message: "Sua sessão no servidor pode continuar aberta. Tente de novo com internet. Seus pedidos salvos não serão apagados.",
        },
      );
      return;
    }
    await leaveDevice();
  }

  async function leaveDevice() {
    // Forget the remembered account; drafts and unsent orders stay on the device for the next sign-in.
    await offline?.session.forget().catch(() => undefined);
    // Nothing unsent: the downloaded cache goes too. Something unsent: everything stays, isolated per account (the warning was shown before).
    if (account !== null) await offline?.endSession(account.id).catch(() => undefined);
    // Thumbnails are a cache of the signed-in account's catalog: gone with the sign-out (they are re-fetchable).
    await services?.productImages?.purge().catch(() => undefined);
    await photoService?.store.purge().catch(() => undefined);
    setQuarantineOpen(false);
    setPortfolioOpen(false);
    setTab("home");
    setVisited(new Set<MainTab>(["home"]));
    setSalesView("orders");
    setCustomerDetail(null);
    setCustomerForm(null);
    setStartRequest(null);
    setSession({ phase: "anonymous" });
  }

  if (session.phase === "checking") return <SplashView />;

  if (session.phase === "anonymous" && notice !== null) return <DeviceNoticeScreen kind={notice} onAction={() => setNotice(null)} />;

  if (session.phase === "anonymous") {
    return (
      <LoginScreen
        auth={auth}
        connectivity={connectivityState}
        onAuthenticated={(signedIn) => {
          void offline?.session.remember(signedIn).catch(() => undefined);
          // A forced sign-out keeps the current tab: an account without the panel never lands on "Gestão".
          if (!hasManagementPanel(signedIn)) setTab((current) => (current === "management" ? "home" : current));
          setSession({ phase: "authenticated", account: signedIn, offlineEntry: false, freshLogin: true });
        }}
      />
    );
  }

  /**
   * Opens the order wizard in Vendas. From another tab it goes through `selectTab`; already in Vendas it must NOT: tapping the current
   * tab means "back to its first screen" and would close the wizard in the same batch that opens it (the flash back to the list).
   */
  const showOrderWizard = () => {
    setSalesView("newOrder");
    if (tabRef.current === "sales") setPanel(null);
    else selectTab("sales");
  };
  const openDraft = (localId: string) => {
    setResumeLocalId(localId);
    showOrderWizard();
  };
  /** "Editar" on an order already sent (EDIT-1): the wizard loads the server order live. */
  const editSentOrder = (orderId: string) => {
    setEditRequest({ nonce: Date.now(), orderId });
    showOrderWizard();
  };
  const startOrderFor = (picked: CustomerListItem) => {
    setStartRequest({ nonce: Date.now(), customer: { code: picked.code, name: picked.name } });
    showOrderWizard();
  };
  /** Duplicate: a new order with the same customer and items at today's list price; never the same identifiers (the save makes new ones). */
  const duplicateSale = (localId: string) => {
    const local = services?.localOrders;
    if (local === undefined) return;
    void (async () => {
      try {
        const opened = await local.open(localId);
        if (opened === null) return;
        const lines = await Promise.all(
          opened.lines.map(async (line, index) => {
            try {
              const product = await repositories.products.get(line.productCode);
              return { ...lineFromProduct(product, `copy-${index}`), quantityText: line.quantityText };
            } catch {
              // Product not in this device's catalog any more: keep the line without a price ("Sem preço"), never the old one.
              return { ...line, key: `copy-${index}`, discountText: "", price: { state: "none" as const, tableCode: null, versionId: null, noPriceReason: "no_price_row" as const } };
            }
          }),
        );
        const passes = await passesCopyMinimum({
          isSeller: session?.account.role === "seller",
          lines,
          modal: modalApi,
          configuration: () => repositories.orders.getEntryConfiguration(),
          rules: async () => (await local.minimumOrderRules?.()) ?? null,
          place: () => placeOfCustomer(repositories.customers, opened.draft.customerCode),
        });
        if (!passes) return;
        setStartRequest({ nonce: Date.now(), customer: { code: opened.draft.customerCode, name: opened.draft.customerName }, lines });
        setSalesView("newOrder");
        selectTab("sales");
      } catch (error) {
        errors.report(error, { retry: () => duplicateSale(localId) }, { title: "Não foi possível duplicar" });
      }
    })();
  };
  const syncView = {
    status: syncStatus,
    connectivity: connectivityState,
    onSyncNow: syncNow,
    ...(services === null ? {} : { quarantinedCount, onOpenQuarantine: () => setQuarantineOpen(true) }),
  };

  return (
    <View style={styles.flex}>
      <StatusBar barStyle="light-content" />
      <View style={[styles.header, { paddingTop: insets.top, height: insets.top + HEADER_HEIGHT }]}>
        <Pressable onPress={() => selectTab("home")} accessibilityRole="button" accessibilityLabel="Ir para o Início" hitSlop={8} testID="header-logo">
          <BrandLogo height={24} />
        </Pressable>
        <View style={styles.headerSpacer} />
        {services !== null && <HeaderSyncStatus {...syncView} />}
        {services?.notifications !== undefined && (
          <NotificationBell unread={unreadNotifications} onPress={() => setPanel("notifications")} />
        )}
        <Pressable onPress={() => selectTab("profile")} accessibilityRole="button" accessibilityLabel="Abrir perfil" hitSlop={8} testID="header-avatar">
          <Avatar name={session.account.displayName} size={32} uri={photoUri} onNavy />
        </Pressable>
      </View>
      {connectivityState === "offline" && (
        <OfflineNotice
          message={session.offlineEntry ? "Modo offline: você entrou com a sessão salva neste aparelho." : "Sem conexão. Exibindo os dados salvos neste aparelho."}
        />
      )}
      {/* Android is edge-to-edge: the window no longer resizes for the keyboard, so the body avoids it itself. */}
      <ErrorActionsContext.Provider value={errorActions}>
      <OrderMailContext.Provider value={connectivityState === "offline" ? undefined : dependencies.orderMail}>
      <SyncProgressOverlay status={syncStatus} onRetry={syncNow} {...(services?.sync.cancel === undefined ? {} : { onCancel: cancelSync })} />
      <ProductImageProvider store={services?.productImages ?? null} online={connectivityState !== "offline"}>
      <OrderCommissionContext.Provider value={orderCommission}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={styles.flex}>
          <Underlay covered={bodyCovered} testID="shell-body">
          {/* Not a Pane: mounted only while on screen, so the figures are dropped from memory on leaving. */}
          {ownerHomePort !== undefined && tab === "home" && (
            <View style={styles.paneActive}>
              <OwnerHome
                key={`${session.account.id}:${epochs.home}`}
                ownerView={ownerHomePort}
                online={online}
                covered={bodyCovered}
                onUnauthenticated={expire}
                onForbidden={owner.refresh}
                {...(managementPort === undefined
                  ? {}
                  : {
                      onOpenMap: () => {
                        setOpenRegions(true);
                        selectTab("management");
                      },
                    })}
              />
            </View>
          )}
          <Pane active={tab === "home"} visited={visited.has("home") && ownerHomePort === undefined}>
            <HomeScreen
              account={session.account}
              active={tab === "home"}
              repositories={repositories}
              localOrders={services?.localOrders ?? null}
              syncStatus={syncStatus}
              connectivity={connectivityState}
              onNewOrder={() => {
                setSalesView("newOrder");
                selectTab("sales");
              }}
              {...(dependencies.dashboard !== undefined ? { dashboard: dependencies.dashboard } : {})}
              {...(services?.goals !== undefined ? { goals: services.goals, onOpenGoals: () => setPanel("goals") } : {})}
              {...(services === null ? {} : { onSyncNow: syncNow })}
            />
          </Pane>
          <Pane active={tab === "customers"} visited={visited.has("customers")}>
            <View style={customerDetail === null && customerForm === null ? styles.paneActive : styles.paneHidden}>
              <CustomersScreen
                key={epochs.customers}
                customers={repositories.customers}
                onUnauthenticated={expire}
                connectivity={connectivityState}
                {...(dependencies.serverFilters !== undefined ? { serverFilters: dependencies.serverFilters } : {})}
                onOpen={setCustomerDetail}
                {...(customerActivity !== undefined ? { activity: customerActivity } : {})}
                {...(portfolioPort !== undefined ? { onOpenPortfolio: () => setPortfolioOpen(true) } : {})}
                showSeller={session.account.role === "manager" || session.account.role === "admin"}
                {...(canChangeSeller ? { onChangeSeller: (picked: readonly { code: number; name: string }[]) => setCustomerForm({ kind: "seller", customers: picked }) } : {})}
                {...(dependencies.dashboard !== undefined ? { dashboard: dependencies.dashboard } : {})}
                {...(dependencies.customerShare !== undefined ? { customerShare: dependencies.customerShare } : {})}
                {...(customerFlags.create && pendingCustomers !== null ? { onCreate: () => setCustomerForm({ kind: "create" }) } : {})}
                {...(dependencies.imports !== undefined && dependencies.importFile !== undefined ? { onImport: (importKind: "order_items" | "customers") => (showsImportKind(importKind) ? setCustomerForm({ kind: "import", importKind }) : setTab("home")) } : {})}
                {...(pendingCustomers !== null
                  ? {
                      onDiscardPending: (picked: CustomerListItem) => {
                        const key = picked.pending?.clientRequestId;
                        if (key === undefined) return;
                        void pendingCustomers
                          .discard(key)
                          .catch(() => undefined)
                          .finally(() => setEpochs((current) => ({ ...current, customers: current.customers + 1 })));
                      },
                    }
                  : {})}
              />
            </View>
            {customerDetail !== null && customerForm === null && (
              <CustomerDetailScreen
                customer={customerDetail}
                customers={repositories.customers}
                connectivity={connectivityState}
                onBack={() => setCustomerDetail(null)}
                onNewOrder={startOrderFor}
                {...(dependencies.customerShare !== undefined ? { customerShare: dependencies.customerShare } : {})}
                {...(pendingCustomers !== null && sellerChoices !== null && customerDetail.pending?.needsSeller === true
                  ? {
                      sellers: sellerChoices,
                      onAssignSeller: async (sellerCode: number) => {
                        await pendingCustomers.assignSeller(customerDetail.pending!.clientRequestId, sellerCode);
                        setCustomerDetail((current) => (current === null || current.pending === undefined ? current : { ...current, sellerCode, pending: { ...current.pending, needsSeller: false } }));
                        setEpochs((current) => ({ ...current, customers: current.customers + 1 }));
                      },
                    }
                  : {})}
                {...(services?.localOrders !== undefined ? { localOrders: services.localOrders, onRepeatLast: (localId: string) => { setCustomerDetail(null); duplicateSale(localId); }, onOpenOrder: (localId: string) => { setCustomerDetail(null); setOpenSaleRequest({ localId, nonce: Date.now() }); setSalesView("orders"); setSalesReset((n) => n + 1); selectTab("sales"); } } : {})}
                {...(canChangeSeller && connectivityState !== "offline" ? { onChangeSeller: (picked: CustomerListItem) => setCustomerForm({ kind: "seller", customers: [{ code: picked.code, name: picked.name }] }) } : {})}
                {...(customerFlags.edit && dependencies.customerWrite !== undefined ? { onEdit: (picked: CustomerListItem) => setCustomerForm({ kind: "edit", customer: picked }) } : {})}
                {...(dependencies.orderTemplates !== undefined
                  ? {
                      templatesSection: (
                        <OrderTemplatesSection
                          customerCode={customerDetail.code}
                          templates={dependencies.orderTemplates}
                          products={repositories.products}
                          orders={repositories.orders}
                          onCreate={() => setCustomerForm({ kind: "template", customer: customerDetail })}
                          onUse={(lines, _template, quotation) => {
                            setStartRequest({ nonce: Date.now(), customer: { code: customerDetail.code, name: customerDetail.name }, lines, ...(quotation ? { quotation: true } : {}) });
                            setCustomerDetail(null);
                            setSalesView("newOrder");
                            selectTab("sales");
                          }}
                        />
                      ),
                    }
                  : {})}
              />
            )}
            {customerForm?.kind === "create" && pendingCustomers !== null && (
              <CustomerCreateScreen
                icmsOptions={icmsOptions}
                sellers={sellerChoices}
                {...(services?.addresses === undefined ? {} : { addresses: services.addresses })}
                onSave={async (request) => {
                  const result = await pendingCustomers.submit(request, { online: connectivityState !== "offline" });
                  setCustomerForm(null);
                  setEpochs((current) => ({ ...current, customers: current.customers + 1 }));
                  // Created at once: its ficha opens with the Sankhya code. Pending: back to the list, which shows the discreet indicator.
                  if (result.kind === "sent") {
                    setCustomerDetail({
                      code: result.customerCode,
                      name: request.name,
                      tradeName: request.tradeName,
                      document: null,
                      active: true,
                      blocked: false,
                      sellerCode: request.sellerCode ?? account?.sellerCodes[0] ?? null,
                      sellerName: null,
                      priceTableCode: null,
                    });
                  }
                }}
                onClose={() => {
                  setCustomerForm(null);
                  setEpochs((current) => ({ ...current, customers: current.customers + 1 }));
                }}
              />
            )}
            {customerForm?.kind === "template" && dependencies.orderTemplates !== undefined && (
              <OrderTemplateFormScreen
                customerCode={customerForm.customer.code}
                customerName={customerForm.customer.name}
                templates={dependencies.orderTemplates}
                products={repositories.products}
                orders={repositories.orders}
                onUnauthenticated={expire}
                onSaved={() => setCustomerForm(null)}
                onClose={() => setCustomerForm(null)}
              />
            )}
            {customerForm?.kind === "import" && showsImportKind(customerForm.importKind) && dependencies.imports !== undefined && dependencies.importFile !== undefined && (
              <ImportScreen
                kind={customerForm.importKind}
                imports={dependencies.imports}
                files={dependencies.importFile}
                customers={repositories.customers}
                online={connectivityState !== "offline"}
                onUnauthenticated={expire}
                onClose={() => {
                  setCustomerForm(null);
                  setEpochs((current) => ({ ...current, customers: current.customers + 1 }));
                }}
              />
            )}
            {customerForm?.kind === "seller" && sellerChangePort !== undefined && loadActiveSellers !== undefined && (
              <SellerChangeScreen
                customers={customerForm.customers}
                port={sellerChangePort}
                loadSellers={loadActiveSellers}
                onClose={() => setCustomerForm(null)}
                onChanged={() => {
                  setCustomerDetail(null);
                  setEpochs((current) => ({ ...current, customers: current.customers + 1 }));
                }}
              />
            )}
            <CustomerEditConflictWatcher port={pendingCustomers} tick={`${syncStatus.phase}:${syncStatus.pending}:${syncStatus.needsAttention}`} />
            {customerForm?.kind === "edit" && dependencies.customerWrite !== undefined && (
              <CustomerEditScreen
                customerName={customerForm.customer.name}
                code={customerForm.customer.code}
                writer={dependencies.customerWrite}
                currentPriceTableCode={customerForm.customer.priceTableCode ?? null}
                {...(services?.addresses === undefined ? {} : { addresses: services.addresses })}
                {...(pendingCustomers?.queueEdit !== undefined
                  ? {
                      queueOffline: (body) => {
                        const { clientRequestId: _id, ...changes } = body;
                        return pendingCustomers.queueEdit!(customerForm.customer.code, customerForm.customer.name, changes, (customerForm.customer as { contactVersion?: string }).contactVersion ?? null);
                      },
                    }
                  : {})}
                connectivity={connectivityState}
                canChoosePriceVersion={session.account.role === "manager" || session.account.role === "admin"}
                onClose={() => setCustomerForm(null)}
              />
            )}
          </Pane>
          <Pane active={tab === "sales"} visited={visited.has("sales")}>
            {(salesView === "newOrder" || services === null) && (
            <View style={styles.paneActive}>
              <NewOrderScreen
                enforceDiscountLimit={session.account.role === "seller"}
                controlRef={orderControl}
                {...(dependencies.orderPdf !== undefined ? { orderPdf: dependencies.orderPdf } : {})}
                repositories={repositories}
                onUnauthenticated={expire}
                {...(services === null
                  ? {}
                  : {
                      localOrders: services.localOrders,
                      resumeLocalId,
                      onResumeConsumed: clearResume,
                      onExit: () => {
                        setSalesView("orders");
                        setSalesReset((n) => n + 1);
                      },
                      onViewOrder: (localId: string) => {
                        // The read-only detail of the confirmed order, inside the sales list.
                        setOpenSaleRequest({ localId, nonce: Date.now() });
                        setSalesView("orders");
                        setSalesReset((n) => n + 1);
                      },
                      onGoHome: () => selectTab("home"),
                      onOrderUpdated: () => setSalesRefresh((n) => n + 1),
                    })}
                startRequest={startRequest}
                connectivity={connectivityState}
                {...(dependencies.customerShare !== undefined ? { customerShare: dependencies.customerShare } : {})}
                onStartConsumed={clearStart}
                editRequest={editRequest}
                onEditConsumed={clearEdit}
                {...(dependencies.orderTemplates !== undefined ? { templates: dependencies.orderTemplates } : {})}
              />
            </View>
            )}
            {services !== null && (
              <View style={salesView === "orders" ? styles.paneActive : styles.paneHidden}>
                <SalesScreen
                  key={epochs.sales}
                  {...(dependencies.serverFilters !== undefined ? { serverFilters: dependencies.serverFilters } : {})}
                  enforceDiscountLimit={session.account.role === "seller"}
                  onDetailChange={setSaleDetailOpen}
                  localOrders={services.localOrders}
                  customers={repositories.customers}
                  products={repositories.products}
                  orders={repositories.orders}
                  {...(dependencies.orderPdf !== undefined ? { orderPdf: dependencies.orderPdf } : {})}
                  syncStatus={syncStatus}
                  connectivity={connectivityState}
                  onUnauthenticated={expire}
                  onNewSale={() => setSalesView("newOrder")}
                  onContinue={openDraft}
                  onDuplicate={duplicateSale}
                  onEdit={editSentOrder}
                  onSyncNow={syncNow}
                  resetSignal={salesReset}
                  refreshSignal={salesRefresh}
                  openRequest={openSaleRequest}
                  active={tab === "sales" && salesView === "orders"}
                  {...(liveOrders !== undefined ? { live: liveOrders } : {})}
                />
              </View>
            )}
          </Pane>
          <Pane active={tab === "catalog"} visited={visited.has("catalog")}>
            <ProductsScreen key={epochs.catalog} products={repositories.products} customers={repositories.customers} onUnauthenticated={expire} connectivity={connectivityState} />
          </Pane>
          {/* Not a Pane: mounted only while on screen, so the panel's figures are dropped from memory on leaving and never read in the background. */}
          {managementPort !== undefined && tab === "management" && (
            <View style={styles.paneActive}>
              <OrderPdfContext.Provider value={dependencies.orderPdf}>
              <ManagementScreen key={`${session.account.id}:${epochs.management}`} management={managementPort}
                onUnauthenticated={expire}
                orders={repositories.orders}
                lookup={{
                  customers: async (search) =>
                    (await repositories.customers.list({ search, page: 1, pageSize: 30 })).items.map((item) => ({ code: item.code, label: item.name })),
                  products: async (search) =>
                    (await repositories.products.list({ search, page: 1, pageSize: 30 })).items.map((item) => ({ code: item.code, label: item.description })),
                }}
                simulateOrderId={simulateOrderId}
                onSimulateConsumed={clearSimulate}
                openRegions={openRegions}
                onRegionsConsumed={clearRegions}
                {...(services === null
                  ? {}
                  : {
                      localOrders: services.localOrders,
                      renderOrder: (localId: string, onBack: () => void) => (
                        <SaleDetailScreen
                          enforceDiscountLimit={session.account.role === "seller"}
                          localId={localId}
                          backLabel="Gestão"
                          localOrders={services.localOrders}
                          connectivity={connectivityState}
                          orders={repositories.orders}
                          customers={repositories.customers}
                          {...(dependencies.orderPdf !== undefined ? { orderPdf: dependencies.orderPdf } : {})}
                          onBack={onBack}
                          onChanged={() => setSalesRefresh((n) => n + 1)}
                          onContinue={openDraft}
                          onDuplicate={duplicateSale}
                          onEdit={editSentOrder}
                          onSyncNow={syncNow}
                          {...(liveOrders !== undefined ? { live: liveOrders } : {})}
                          revision={syncStatus.dataRevision ?? 0}
                        />
                      ),
                    })}
              />
              </OrderPdfContext.Provider>
            </View>
          )}
          <Pane active={tab === "profile"} visited={visited.has("profile")}>
            <ProfileScreen
              key={epochs.profile}
              account={session.account}
              {...syncView}
              {...(photoService === undefined ? {} : { photo: { service: photoService, uri: photoUri, onChanged: photoChanged } })}
              {...(updateAvailable() ? { updateFlow: appUpdateFlow } : {})}
              onSignOut={() => void signOut()}
              {...(dependencies.learn !== undefined ? { onOpenLearn: () => setPanel("learn") } : {})}
              {...(managementPort !== undefined && session.account.role === "manager" ? { onOpenParameters: () => setPanel("parameters") } : {})}
              {...(pushSetup.canOffer ? { onEnableNotifications: pushSetup.offer } : {})}
              {...(account !== null && offline !== undefined ? { loadUnsent: () => offline.unsentWork(account.id) } : {})}
              {...(ownerPort !== undefined && owner.access?.granted === true
                ? { ownerDigest: { enabled: owner.access.digestEnabled, save: async (enabled: boolean) => owner.update(await ownerPort.setDigest(enabled)) } }
                : {})}
            />
          </Pane>
          </Underlay>
          {portfolioShown && (
            <OverlayPanel covered={quarantineShown || goalsShown || notificationsShown}>
              <PortfolioScreen portfolio={portfolioPort} onBack={() => setPortfolioOpen(false)} onUnauthenticated={expire} />
            </OverlayPanel>
          )}
          {quarantineOpen && services !== null && (
            <OverlayPanel covered={goalsShown || notificationsShown} testID="shell-quarantine">
              <QuarantineScreen localOrders={services.localOrders} onBack={closeQuarantine} onChanged={quarantineChanged} />
            </OverlayPanel>
          )}
          {learnShown && dependencies.learn !== undefined && (
            <OverlayPanel>
              <LearnScreen learn={dependencies.learn} offline={connectivityState === "offline"} onBack={() => setPanel(null)} onUnauthenticated={expire} />
            </OverlayPanel>
          )}
          {panel === "parameters" && managementPort !== undefined && session.account.role === "manager" && (
            <OverlayPanel>
              <ManagementParametersScreen management={managementPort} onBack={() => setPanel(null)} onUnauthenticated={expire} />
            </OverlayPanel>
          )}
          {panel === "goals" && services?.goals !== undefined && (
            <OverlayPanel>
              <GoalsScreen goals={services.goals} onBack={() => setPanel(null)} />
            </OverlayPanel>
          )}
          {panel === "notifications" && services?.notifications !== undefined && (
            <OverlayPanel>
              <NotificationsScreen
                notifications={services.notifications}
                onBack={() => setPanel(null)}
                onOpenTarget={(target) => {
                  setPanel(null);
                  if (target.refType === "order") void openOrderByServerId(target.refId);
                  // The device cache types predate this target; the column is plain text.
                  else if (String(target.refType) === "owner_view") selectTab("home");
                }}
              />
            </OverlayPanel>
          )}
        </View>
        {exitHint && <ExitHint bottom={(keyboardVisible ? 0 : 56 + insets.bottom) + spacing.md} />}
        {!keyboardVisible && <BottomNav active={tab} onSelect={selectTab} badges={{ sales: syncStatus.awaitingOrders ?? 0 }} management={managementPort !== undefined} />}
      </KeyboardAvoidingView>
      </OrderCommissionContext.Provider>
      </ProductImageProvider>
      </OrderMailContext.Provider>
      </ErrorActionsContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  paneActive: { flex: 1 },
  paneHidden: { display: "none" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.navy,
    paddingHorizontal: spacing.lg,
  },
  headerSpacer: { flex: 1 },
  offlineNotice: { backgroundColor: colors.errorBackground, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  offlineText: { color: colors.text, fontSize: 13 },
});
