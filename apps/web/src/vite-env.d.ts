/// <reference types="vite/client" />

/** Product version per release channel (packages/contracts/product-version.json), injected by Vite. */
declare const __PRODUCT_VERSION__: { readonly staging: string; readonly production: string };
/** Short commit of the build (BUILD_SHA or git); empty when unknown. */
declare const __APP_COMMIT__: string;
