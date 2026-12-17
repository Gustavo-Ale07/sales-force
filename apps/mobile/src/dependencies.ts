import { createPushPort, type PushPort } from "./push/push-registration";
import { createHttpAuth } from "./auth/http-auth";
import type { AuthPort } from "./auth/auth-port";
import { createDeviceConnectivity, type ConnectivityPort, type ConnectivityState } from "./connectivity/connectivity";
import { createMobileApiClient } from "./data/api";
import { createCustomerWritePort, type CustomerWritePort } from "./data/customer-write";
import { createSellerChangePort, type SellerChangePort } from "./data/seller-change";
import { createDashboardPort, type DashboardPort } from "./data/dashboard";
import { createOrderMailPort, type OrderMailPort } from "./data/order-mail";
import { createLearnPort } from "./data/learn";
import { createLearnLibrary, type LearnLibrary } from "./data/learn-library";
import { createExpoLearnIo } from "./data/learn-library-io";
import { createServerFiltersPort, type ServerFiltersPort } from "./data/server-filters";
import { createManagementPort, type ManagementPort } from "./data/management";
import { createPortfolioPort, type PortfolioPort } from "./data/portfolio";
import { createOwnerViewPort, type OwnerViewPort } from "./data/owner-view";
import { createOrderTemplatesPort, type OrderTemplatesPort } from "./data/order-templates";
import { createImportsPort, type ImportsPort } from "./data/imports";
import { createExpoImportFile, type ImportFilePort } from "./offline/import-file-expo";
import type { Repositories } from "./data/ports";
import { createRemoteRepositories, createRemoteShareLinkRepository } from "./data/remote-repositories";
import { createCustomerSharePort, type CustomerSharePort } from "./data/customer-share";
import { createExpoImageFileSystem } from "./images/expo-image-fs";
import { createLastChoiceStore, setLastChoiceStore } from "./data/last-choice";
import { createExpoOrderPdf } from "./offline/order-pdf-expo";
import type { OrderPdfPort } from "./offline/order-pdf";
import { fetch as expoFetch } from "expo/fetch";
import { createOfflineServices, type OfflineServices } from "./offline/services";
import type { StreamFetch } from "./offline/sync-events";
import { createProfilePhotoStore } from "./photo/profile-photo-store";
import { createProfilePhotoApi, createProfilePhotoService, type ProfilePhotoService } from "./photo/profile-photo";
import { detectPhotoPicker } from "./photo/photo-picker";
import type { SqlDatabase } from "@salesforce/mobile-db";
import { registerReloadFinalizer } from "./update/ota-update";
import { withServerCodeStream } from "./server/server-connection";

/** Everything the screens talk to. Each piece is a port, so tests and the future offline adapters plug in here. */
export interface AppDependencies {
  readonly auth: AuthPort;
  readonly repositories: Repositories;
  readonly connectivity: ConnectivityPort;
  /** On-device database services (cache, drafts, outbox, sync). Absent in online-only test setups. */
  readonly offline?: OfflineServices;
  /** "Compartilhar PDF" of an order (share sheet). Absent in test setups: the action is then hidden. */
  readonly orderPdf?: OrderPdfPort;
  /** Profile photo (view, upload, removal). "Trocar foto" is offered only when this build has a picker module. Absent in test setups. */
  readonly profilePhoto?: ProfilePhotoService;
  /** Online edit of a customer (`PATCH /customers/{code}`). Absent in test setups: the edit entry point is then hidden. */
  readonly customerWrite?: CustomerWritePort;
  /** Manager / administrator: swap of the customer's seller, confirmed by the ERP (online). Absent in test setups: the entry points are then hidden. */
  readonly sellerChange?: SellerChangePort;
  /** "Enviar para o cliente" (SHARE-1): link generation, share list, link list and revoke, online. Absent in test setups: the entry points are then hidden. */
  readonly customerShare?: CustomerSharePort;
  /** The site's Início counters, online. Absent in test setups: the section is then hidden. */
  readonly dashboard?: DashboardPort;
  /** Manager's "Gestão" panel, online and in memory only. Used only for an account with `managementPanel`. */
  readonly management?: ManagementPort;
  /** The seller's own "Carteira", online and in memory only. Used only for a seller account. */
  readonly portfolio?: PortfolioPort;
  /** "Visão do dono", online and in memory only. The server says who sees it. */
  readonly ownerView?: OwnerViewPort;
  /** The site's pedidos recorrentes (templates), online. Absent in test setups: the section is then hidden. */
  readonly orderTemplates?: OrderTemplatesPort;
  /** Push registration (RF-NOT-1). Needs a build that includes expo-notifications; absent or unavailable = no push. */
  readonly push?: PushPort;
  /** Spreadsheet import (items of a quotation, customers in batch), online. Absent in test setups: the entry points are then hidden. */
  readonly imports?: ImportsPort;
  /** The device's file chooser for the import. Absent in test setups. */
  readonly importFile?: ImportFilePort;
  /** Server-only list filters (online). Absent in test setups. */
  readonly serverFilters?: ServerFiltersPort;
  /** E-mail of the order by the Force (online). Absent in test setups: only the share list. */
  readonly orderMail?: OrderMailPort;
  /** "Aprender": lessons kept on the phone. Absent in test setups: the row is then hidden. */
  readonly learn?: LearnLibrary;
}

/** Production composition: online adapters over the API at `baseUrl` (already including the API base path). */
export function createAppDependencies(baseUrl: string, db: SqlDatabase): AppDependencies {
  let offlineServices: OfflineServices | undefined;
  // An update restarts the app: stop the synchronization and close the local database first (no lock left for the new bundle).
  registerReloadFinalizer(async () => {
    await offlineServices?.prepareForReload?.();
  });
  const api = createMobileApiClient(baseUrl);
  const remote = createRemoteRepositories(api);
  const connectivity = createDeviceConnectivity();
  // The sync engine tells "no internet" from "Force server not answering" with the device's own state (kept for the app's life).
  let internet: ConnectivityState = "unknown";
  void connectivity.getState().then((state) => {
    internet = state;
  }).catch(() => undefined);
  connectivity.subscribe((state) => {
    internet = state;
  });
  // Images (thumbnails, own photo) carry the code's key but a 401 there never counts as a rejected code.
  const mediaApi = createMobileApiClient(baseUrl, { quietRejection: true });
  const photoApi = createProfilePhotoApi(api, mediaApi);
  // Last carrier / negotiation type / TOP the seller chose (codes only), kept in app-private storage.
  setLastChoiceStore(createLastChoiceStore(createExpoImageFileSystem("preferences")));
  const profilePhoto = createProfilePhotoService({
    api: photoApi,
    store: createProfilePhotoStore({ fs: createExpoImageFileSystem("profile-photo"), fetchPhoto: (signal) => photoApi.fetch(signal) }),
    picker: detectPhotoPicker(),
  });
  return {
    profilePhoto,
    customerWrite: createCustomerWritePort(api),
    sellerChange: createSellerChangePort(api),
    dashboard: createDashboardPort(api),
    serverFilters: createServerFiltersPort(api),
    orderMail: createOrderMailPort(api),
    learn: createLearnLibrary({ port: createLearnPort(api), io: createExpoLearnIo(baseUrl) }),
    management: createManagementPort(api),
    portfolio: createPortfolioPort(api),
    ownerView: createOwnerViewPort(api),
    customerShare: createCustomerSharePort(createRemoteShareLinkRepository(api), baseUrl),
    orderTemplates: createOrderTemplatesPort(api),
    push: createPushPort(api),
    imports: createImportsPort(api),
    importFile: createExpoImportFile(),
    auth: createHttpAuth(api, (config) => {
      // App parameters of the Force configuration: kept for the next offline start.
      void offlineServices?.session.rememberOfflineMaxDays(config.offlineMaxDays).catch(() => undefined);
      if (config.defaultPriceTableCode !== undefined) void offlineServices?.session.rememberDefaultPriceTable?.(config.defaultPriceTableCode).catch(() => undefined);
    }),
    repositories: remote,
    connectivity,
    orderPdf: createExpoOrderPdf(),
    offline: (offlineServices = createOfflineServices({
      db,
      api,
      remote,
      imageFileSystem: createExpoImageFileSystem(),
      mediaApi,
      internetState: () => internet,
      baseUrl,
      // No logger exists in the app yet: the line carries counts and hashes only, never records.
      onMirrorMismatch: (message) => console.warn(message),
      // `expo/fetch` streams the response body (the global fetch of React Native does not).
      // The stream carries the server code's key too (a guard 401 is caught by the ordinary API calls).
      fetchStream: withServerCodeStream((url, init) => expoFetch(url, init as never) as unknown as ReturnType<StreamFetch>) as unknown as StreamFetch,
    })),
  };
}
